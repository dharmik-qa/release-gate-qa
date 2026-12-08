/**
 * The only file in the system that reads `process.env` or parses
 * `config/.env`. Enforced by `eslint.config.js`.
 *
 * Config carries env var NAMES, never values. A manifest that contained a
 * password would be a bug the schema rejects.
 */

import { readFileSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const HERE = dirname(fileURLToPath(import.meta.url));
export const ROOT = resolve(HERE, '../..');

// ----------------------------------------------------------------- .env load

let envLoaded = false;
function loadEnv(): void {
  if (envLoaded) return;
  envLoaded = true;
  const p = resolve(ROOT, 'config/.env');
  if (!existsSync(p)) return;
  for (const raw of readFileSync(p, 'utf8').split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq < 0) continue;
    const key = line.slice(0, eq).trim();
    const val = line.slice(eq + 1).trim().replace(/^["']|["']$/g, '');
    if (!(key in process.env)) process.env[key] = val;
  }
}

/** Read a secret by env var name. Throws with the name, never the value. */
export function secret(name: string): string {
  loadEnv();
  const v = process.env[name];
  if (!v) {
    throw new Error(
      `Missing secret: ${name}. Add it to config/.env (local) or your CI secret store. ` +
      `Never commit it.`,
    );
  }
  return v;
}

export function optionalSecret(name: string): string | undefined {
  loadEnv();
  return process.env[name] || undefined;
}

// ------------------------------------------------------------------- schemas

/** Rejects anything that looks like an inlined secret rather than a var name. */
const EnvVarName = z.string().regex(
  /^[A-Z][A-Z0-9_]*$/,
  'must be an ENV VAR NAME (UPPER_SNAKE_CASE), not a value — secrets never live in config',
);

const PersonaSchema = z.object({
  role: z.string(),
  userVar: EnvVarName,
  passVar: EnvVarName,
  /** Human note on what this persona can do. Drives role-boundary cases. */
  capabilities: z.array(z.string()).default([]),
});

const TargetSchema = z.object({
  /** Staging base URL. A production URL here fails validation below. */
  baseUrl: z.string().url(),
  loginPath: z.string().default('/login'),
});

const EngagementSchema = z.object({
  name: z.string(),
  platforms: z.array(z.enum(['web', 'ios', 'android'])).min(1),
  targets: z.object({
    web: TargetSchema.optional(),
    ios: z.object({ capabilities: z.record(z.string(), z.unknown()) }).optional(),
    android: z.object({ capabilities: z.record(z.string(), z.unknown()) }).optional(),
  }),
  personas: z.record(z.string(), PersonaSchema).default({}),
  safety: z.object({
    stagingHosts: z.array(z.string()).min(1),
    prodHosts: z.array(z.string()).default([]),
    lookOnlyHosts: z.array(z.string()).default([]),
    allowProdReadOnlyGet: z.boolean().default(true),
    rateLimitPerMinute: z.number().int().positive().default(60),
    killSwitchAfter5xx: z.number().int().positive().default(5),
    /** prod host -> staging host, used by the prod-reference classifier. */
    prodToStaging: z.record(z.string(), z.string()).default({}),
  }),
  tracker: z.object({
    kind: z.enum(['asana', 'none']).default('none'),
    projectId: z.string().optional(),
    sections: z.record(z.string(), z.string()).default({}),
  }).default({ kind: 'none', sections: {} }),
  repo: z.object({
    kind: z.enum(['github', 'none']).default('none'),
    slug: z.string().optional(),
    /** Where staging logins are documented, for Needs-info steps. */
    accessDoc: z.string().optional(),
  }).default({ kind: 'none' }),
  evidenceRoot: z.string().default('evidence'),
});

export type Engagement = z.infer<typeof EngagementSchema>;
export type Persona = z.infer<typeof PersonaSchema>;

const ManifestSchema = z.object({
  engagements: z.record(z.string(), EngagementSchema),
  /** Global defaults merged under each engagement's own safety block. */
  defaults: z.object({
    uncertaintyThreshold: z.number().min(0).max(1).default(0.6),
  }).default({ uncertaintyThreshold: 0.6 }),
});

// ------------------------------------------------------------------ accessors

let cached: z.infer<typeof ManifestSchema> | null = null;
let quarantined: Map<string, string> = new Map();

/**
 * Engagements that failed to load, mapped to why.
 *
 * These are *quarantined*, not silently dropped: they cannot be used, every
 * command surfaces them, and `qa doctor` reports each one. The point is that
 * one product's broken config disables that product — not the other ten.
 */
export function quarantinedEngagements(): ReadonlyMap<string, string> {
  manifest();
  return quarantined;
}

export function manifest(): z.infer<typeof ManifestSchema> {
  if (cached) return cached;
  const p = resolve(ROOT, 'config/engagements.json');
  if (!existsSync(p)) {
    throw new Error(`No config/engagements.json. Run \`qa init <name> --url <staging-url>\` first.`);
  }

  const raw: unknown = JSON.parse(readFileSync(p, 'utf8'));

  // The manifest's own shape must be sound — if `engagements` is not even an
  // object there is nothing to isolate, so that is still a hard failure.
  const shell = z.object({
    engagements: z.record(z.string(), z.unknown()),
    defaults: ManifestSchema.shape.defaults,
  }).safeParse(raw);
  if (!shell.success) {
    throw new Error(`config/engagements.json is invalid:\n${formatZod(shell.error)}`);
  }

  // Validate each engagement on its own, so a typo in one product's block
  // cannot take down every other product's commands. This exact failure has
  // happened: a malformed ios target in one engagement broke all eleven.
  const good: Record<string, Engagement> = {};
  const bad = new Map<string, string>();

  for (const [name, block] of Object.entries(shell.data.engagements)) {
    const one = EngagementSchema.safeParse(block);
    if (!one.success) {
      bad.set(name, formatZod(one.error).trim());
      continue;
    }
    try {
      // A safety violation is never tolerated, not even in quarantine — but it
      // disables only the offending engagement.
      assertStagingOnly(name, one.data);
    } catch (err) {
      bad.set(name, (err as Error).message);
      continue;
    }
    good[name] = one.data;
  }

  if (!Object.keys(good).length && bad.size) {
    throw new Error(
      `No usable engagement in config/engagements.json — all ${bad.size} failed to load:\n` +
      [...bad].map(([n, why]) => `  ${n}: ${why}`).join('\n'),
    );
  }

  quarantined = bad;
  cached = { engagements: good, defaults: shell.data.defaults };
  return cached;
}

export function getEngagement(name: string): Engagement {
  const m = manifest();
  const e = m.engagements[name];
  if (!e) {
    const why = quarantined.get(name);
    if (why) {
      throw new Error(
        `Engagement "${name}" is quarantined — its config failed to load:\n${why}\n` +
        `Fix config/engagements.json, then run \`qa list\` to confirm.`,
      );
    }
    throw new Error(
      `Unknown engagement "${name}". Known: ${Object.keys(m.engagements).join(', ') || '(none)'}`,
    );
  }
  return e;
}

export function listEngagements(): string[] {
  return Object.keys(manifest().engagements);
}

export function uncertaintyThreshold(): number {
  return manifest().defaults.uncertaintyThreshold;
}

/**
 * A configured test target may never be a production host. This is checked
 * at load time so a bad manifest cannot even be used, let alone run.
 */
function assertStagingOnly(name: string, e: Engagement): void {
  const web = e.targets.web;
  if (!web) return;
  const host = new URL(web.baseUrl).hostname.toLowerCase();
  const prod = e.safety.prodHosts.map((h) => h.toLowerCase());
  if (prod.some((p) => host === p || (p.startsWith('*.') && host.endsWith(p.slice(1))))) {
    throw new Error(
      `Engagement "${name}" has baseUrl ${web.baseUrl}, whose host is listed in prodHosts. ` +
      `Production is never a test target. Point baseUrl at staging.`,
    );
  }
  if (!e.safety.stagingHosts.length) {
    throw new Error(`Engagement "${name}" has no stagingHosts — every host would be denied.`);
  }
}

function formatZod(err: z.ZodError): string {
  return err.issues.map((i) => `  ${i.path.join('.') || '(root)'}: ${i.message}`).join('\n');
}
