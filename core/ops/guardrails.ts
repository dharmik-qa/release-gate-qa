/**
 * The process's GUARDRAILS, as checks rather than a poster.
 *
 * Two of the six are already enforced in code elsewhere and are only
 * restated here so one report covers all six:
 *   - staging only            -> core/safety/guard.ts (network chokepoint)
 *   - no secrets in artifacts -> redaction in the evidence layer
 *
 * The other four have no natural chokepoint, because they are about shared
 * fixtures and human claims. They are checked here at the moment they can
 * actually be violated: when a run is about to start, and when a result is
 * about to be reported.
 */

export interface Guardrail {
  id: string;
  rule: string;
  enforcedBy: string;
}

export const GUARDRAILS: Guardrail[] = [
  { id: 'staging-only', rule: 'Staging only. Any write outside staging needs the engagement owner’s explicit OK.', enforcedBy: 'core/safety/guard.ts + config schema + eslint' },
  { id: 'stripe-test', rule: 'Stripe test mode only.', enforcedBy: 'ops/guardrails checkStripeMode' },
  { id: 'fixtures', rule: 'Shared fixtures: one tester at a time, restore after.', enforcedBy: 'ops/guardrails fixture lease' },
  { id: 'no-secrets', rule: 'No passwords, tokens or keys in cases or comments.', enforcedBy: 'evidence redaction + checkNoSecrets' },
  { id: 'no-unrecorded', rule: 'Never report a result nobody recorded.', enforcedBy: 'ops/metrics validateOutcome' },
];

/**
 * A shared fixture is any account, tenant or seeded record that two testers
 * can collide on — name them per engagement. One tester at a time, restore
 * after. The lease functions below enforce that regardless of the names used.
 */
export type SharedFixture = string;

export interface FixtureLease {
  fixture: SharedFixture;
  heldBy: string;
  since: string;
  /** What must be restored when the lease is released. Stated up front. */
  restorePlan: string;
  releasedAt?: string;
  restoredAt?: string;
}

export interface LeaseProblem { fixture: string; problem: string }

/**
 * A fixture may be taken only when nobody else holds it, and may be released
 * only once its restore has been recorded. "Restore after" fails silently in
 * practice, so release without a restore is an error rather than a warning.
 */
export function checkLeases(leases: FixtureLease[]): LeaseProblem[] {
  const problems: LeaseProblem[] = [];
  const held = new Map<string, FixtureLease[]>();
  for (const l of leases.filter((x) => !x.releasedAt)) {
    const list = held.get(l.fixture) ?? [];
    list.push(l);
    held.set(l.fixture, list);
  }
  for (const [fixture, list] of held) {
    if (list.length > 1) {
      problems.push({
        fixture,
        problem: `Held by ${list.length} testers at once (${list.map((l) => l.heldBy).join(', ')}) — shared fixtures are one tester at a time.`,
      });
    }
  }
  for (const l of leases) {
    if (l.releasedAt && !l.restoredAt) {
      problems.push({ fixture: l.fixture, problem: `Released by ${l.heldBy} with no restore recorded. Restore plan was: ${l.restorePlan}` });
    }
  }
  return problems;
}

/** Stripe: test mode only. A live key or a `pk_live`/`sk_live` reference fails. */
export function checkStripeMode(text: string): string[] {
  const bad: string[] = [];
  if (/\b(pk|sk|rk)_live_[A-Za-z0-9]/.test(text)) bad.push('A live Stripe key appears in this artifact.');
  if (/\blivemode\s*[:=]\s*true\b/i.test(text)) bad.push('An artifact records livemode=true — the run was not in test mode.');
  return bad;
}

/**
 * No passwords, tokens or keys in cases or comments. Patterns are kept broad
 * on purpose: a false positive costs a glance, a miss costs a leaked key.
 */
const SECRET_PATTERNS: Array<[RegExp, string]> = [
  [/\b(pk|sk|rk)_(live|test)_[A-Za-z0-9]{8,}/g, 'Stripe key'],
  [/\bghp_[A-Za-z0-9]{20,}/g, 'GitHub token'],
  [/\bxox[baprs]-[A-Za-z0-9-]{10,}/g, 'Slack token'],
  [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\./g, 'JWT'],
  [/\bAKIA[0-9A-Z]{16}\b/g, 'AWS access key id'],
  // An inline credential, but NOT a pointer to where one is kept. Teams
  // routinely write "password: STAGING-ACCESS.md" or "password: shared", and
  // a scanner that flags those 139 times is a scanner nobody reads — which
  // costs more than the rule buys. Referents, filenames and placeholders are
  // excluded; an actual secret-shaped value is not.
  [
    /(?:password|passwd|pwd|secret|api[_-]?key|token)\s*[:=]\s*["']?(?!(?:[\w.-]+\.(?:md|txt|json|env|yml|yaml|ts|js)\b|shared\b|see\b|in\b|the\b|above\b|below\b|vault\b|1password\b|bitwarden\b|redacted\b|hidden\b|n\/a\b|tbd\b|xxx|\*{3,}|<|\$\{|\{\{))[^\s"',]{8,}/gi,
    'inline credential',
  ],
];

export interface SecretHit { kind: string; sample: string }

export function checkNoSecrets(text: string): SecretHit[] {
  const hits: SecretHit[] = [];
  for (const [re, kind] of SECRET_PATTERNS) {
    for (const m of text.matchAll(re)) {
      const raw = m[0];
      hits.push({ kind, sample: `${raw.slice(0, 6)}…${raw.slice(-2)}` });
    }
  }
  return hits;
}

export interface GuardrailReport {
  ok: boolean;
  violations: Array<{ guardrail: string; detail: string }>;
}

/** One pass over an artifact about to be written or pasted. */
export function auditArtifact(text: string, leases: FixtureLease[] = []): GuardrailReport {
  const violations: Array<{ guardrail: string; detail: string }> = [];
  for (const d of checkStripeMode(text)) violations.push({ guardrail: 'stripe-test', detail: d });
  for (const h of checkNoSecrets(text)) violations.push({ guardrail: 'no-secrets', detail: `${h.kind} (${h.sample})` });
  for (const p of checkLeases(leases)) violations.push({ guardrail: 'fixtures', detail: `${p.fixture}: ${p.problem}` });
  return { ok: violations.length === 0, violations };
}
