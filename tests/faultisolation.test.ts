/**
 * Fault isolation in the config loader.
 *
 * The manifest used to be parsed all-or-nothing, so one product's malformed
 * block made EVERY command fail for EVERY product. That actually happened: a
 * single ios target written in web shape took down every engagement at once.
 *
 * A broken engagement must now disable itself and nothing else — while a
 * SAFETY violation must still never be tolerated, merely contained.
 *
 * These tests build their own engagements rather than relying on whatever a
 * given clone happens to have configured, so they pass in any checkout.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, copyFileSync, rmSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CONFIG = resolve(ROOT, 'config/engagements.json');
const BACKUP = resolve(ROOT, 'config/.engagements.faulttest.bak');

const GOOD = 'FaultProbeGood_QA';
const BAD = 'FaultProbeBad_QA';

/** A minimal, valid engagement pointing at an unroutable test domain. */
function engagement(host: string) {
  return {
    name: 'probe',
    platforms: ['web'],
    targets: { web: { baseUrl: `https://${host}`, loginPath: '/login' } },
    personas: {},
    safety: {
      stagingHosts: [host],
      prodHosts: ['prod.faultprobe.test'],
      lookOnlyHosts: [],
      allowProdReadOnlyGet: true,
      rateLimitPerMinute: 60,
      killSwitchAfter5xx: 5,
      prodToStaging: {},
    },
    tracker: { kind: 'none', sections: {} },
    repo: { kind: 'none' },
    evidenceRoot: 'evidence',
  };
}

type Run = { out: string; code: number };

function qa(args: string[]): Run {
  try {
    return {
      out: execFileSync('npx', ['tsx', 'scripts/qa.ts', ...args], {
        cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
      }),
      code: 0,
    };
  } catch (err) {
    const e = err as { status?: number; stdout?: string; stderr?: string };
    return { out: (e.stdout ?? '') + (e.stderr ?? ''), code: e.status ?? 1 };
  }
}

/** Adds our own engagements, runs the body, then restores the real config. */
function withProbeConfig(
  mutate: (engagements: Record<string, unknown>) => void,
  body: () => void,
): void {
  copyFileSync(CONFIG, BACKUP);
  try {
    const m = JSON.parse(readFileSync(CONFIG, 'utf8')) as { engagements: Record<string, unknown> };
    m.engagements[GOOD] = engagement('staging.faultprobe.test');
    mutate(m.engagements);
    writeFileSync(CONFIG, JSON.stringify(m, null, 2) + '\n', 'utf8');
    body();
  } finally {
    copyFileSync(BACKUP, CONFIG);
    rmSync(BACKUP, { force: true });
  }
}

test('one malformed engagement quarantines itself, the rest keep working', () => {
  withProbeConfig(
    (e) => {
      // The exact shape of the real-world break: an ios target written as a
      // web target, which the schema rejects.
      const broken = engagement('staging.broken.test') as Record<string, unknown>;
      broken.targets = { ios: { baseUrl: 'testflight', loginPath: '/login' } };
      e[BAD] = broken;
    },
    () => {
      const r = qa(['list']);
      assert.equal(r.code, 0, 'qa list must still succeed with one broken engagement');
      assert.match(r.out, /QUARANTINED/, 'the broken engagement must be announced, not hidden');
      assert.ok(r.out.includes(BAD), 'the broken engagement must be named');
      assert.ok(r.out.includes(GOOD), 'a healthy engagement must be unaffected');
    },
  );
});

test('using a quarantined engagement fails loudly and says why', () => {
  withProbeConfig(
    (e) => {
      const broken = engagement('staging.broken.test') as Record<string, unknown>;
      broken.targets = { ios: { baseUrl: 'testflight' } };
      e[BAD] = broken;
    },
    () => {
      const r = qa(['check-url', 'https://example.com', '--engagement', BAD]);
      assert.notEqual(r.code, 0, 'a quarantined engagement must not silently work');
      assert.match(r.out, /quarantined/i);
      assert.match(r.out, /capabilities/, 'the error must name the actual cause');
    },
  );
});

test('a safety violation quarantines the engagement — it is never tolerated', () => {
  withProbeConfig(
    (e) => {
      // baseUrl points at a host this same engagement declares as production.
      const unsafe = engagement('prod.faultprobe.test') as Record<string, unknown>;
      e[BAD] = unsafe;
    },
    () => {
      const r = qa(['list']);
      assert.match(r.out, /QUARANTINED/);
      assert.ok(r.out.includes(BAD));
      // Containment must not become permission: it must be unusable.
      const used = qa(['check-url', 'https://prod.faultprobe.test', '--engagement', BAD]);
      assert.notEqual(used.code, 0, 'a prod-targeting engagement must never be usable');
    },
  );
});

test('config is restored after the fault-isolation tests', () => {
  assert.ok(!existsSync(BACKUP), 'temp backup must be cleaned up');
  const r = qa(['list']);
  assert.equal(r.code, 0);
  assert.ok(!r.out.includes(GOOD), 'probe engagements must not leak into the real config');
  assert.ok(!r.out.includes('QUARANTINED'), 'no engagement should be quarantined in the real config');
});

// ---------------------------------------------------------------------------
// Workspace isolation.
//
// These live in the same FILE as the fault-isolation tests on purpose:
// `node --test` runs separate files in PARALLEL, and both suites mutate
// config/engagements.json. Split across two files they raced and failed
// intermittently (~1 run in 3). Same file = sequential = deterministic.
// ---------------------------------------------------------------------------

const NAME = '__IsolationProbe_QA';
const ENVEX = resolve(ROOT, 'config/.env.example');

function cleanup(): void {
  rmSync(resolve(ROOT, 'engagements', NAME), { recursive: true, force: true });
  if (existsSync(CONFIG)) {
    const m = JSON.parse(readFileSync(CONFIG, 'utf8'));
    if (m.engagements?.[NAME]) {
      delete m.engagements[NAME];
      writeFileSync(CONFIG, JSON.stringify(m, null, 2) + '\n', 'utf8');
    }
  }
  if (existsSync(ENVEX)) {
    const up = NAME.toUpperCase().replace(/[^A-Z0-9]+/g, '_');
    writeFileSync(
      ENVEX,
      readFileSync(ENVEX, 'utf8').replace(
        new RegExp(`\\n# ${NAME}\\n${up}_MEMBER_USER=\\n${up}_MEMBER_PASS=\\n`), ''),
      'utf8',
    );
  }
}

test('init gives a new product its own isolated workspace, not just a config entry', () => {
  cleanup();
  try {
    qa(['init', NAME, '--url', 'https://staging.isolation-probe.test']);

    // Regression: init used to report success while creating no directory at
    // all, so a teammate's very first command left a half-provisioned project.
    const home = resolve(ROOT, 'engagements', NAME);
    for (const sub of ['testcases', 'evidence', 'qa-drafts', 'security-reports', 'ops']) {
      assert.ok(existsSync(resolve(home, sub)), `missing ${sub}/ — engagement is not self-contained`);
    }
    assert.ok(existsSync(resolve(home, 'README.md')), 'engagement has no README');

    const m = JSON.parse(readFileSync(CONFIG, 'utf8'));
    assert.equal(m.engagements[NAME].safety.stagingHosts[0], 'staging.isolation-probe.test');
  } finally {
    cleanup();
  }
});

test('the shared core hardcodes no engagement name', () => {
  // If core/ ever branches on a specific product, "same core, separate
  // behaviour" stops being true. Config is the only place names may appear.
  //
  // Demo engagements are excluded: `example-app` and `fixture-app` are part
  // of the system itself, not someone's product.
  const names = Object.keys(
    JSON.parse(readFileSync(CONFIG, 'utf8')).engagements as Record<string, unknown>,
  ).filter((n) => n !== 'example-app' && n !== 'fixture-app');

  // A fresh clone configures only the demo engagements, so there may be
  // nothing to look for. Guard it: `grep -E ''` matches EVERY line, which
  // would fail this test against a perfectly clean core.
  if (!names.length) return;

  // grep exits 1 when it matches nothing — that is the passing case here.
  let hits = '';
  try {
    hits = execFileSync('grep', ['-rl', '-E', names.join('|'), 'core'], {
      cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  } catch (err) {
    const e = err as { status?: number; stdout?: string };
    if (e.status !== 1) throw err;
    hits = (e.stdout ?? '').trim();
  }
  assert.equal(hits, '', `core/ references a specific engagement:\n${hits}`);
});

test('core/ does not hardcode the demo engagement names either', () => {
  // The guard above skips when only demos are configured, so check the demos
  // explicitly — otherwise a fresh clone would assert nothing at all.
  let hits = '';
  try {
    hits = execFileSync('grep', ['-rlE', 'example-app|fixture-app', 'core'], {
      cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  } catch (err) {
    const e = err as { status?: number; stdout?: string };
    if (e.status !== 1) throw err;
    hits = (e.stdout ?? '').trim();
  }
  assert.equal(hits, '', `core/ references a demo engagement by name:\n${hits}`);
});
