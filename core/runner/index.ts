/**
 * The runner. One runner for every platform — a second one would mean two
 * sources of truth for what a result means.
 *
 * A case that cannot run is NOT RUN with a reason, never a silent pass.
 */

import type {
  CaseResult, Platform, RunResult, Session, TestCase,
} from '../contracts/index.ts';
import type { RunStore } from '../reporting/runStore.ts';
import { reconcileFlake } from '../ticketqa/verdict.ts';

export interface RunnerOptions {
  engagement: string;
  platform: Platform;
  runId: string;
  store: RunStore;
  /** Re-run a failing case once with fresh state. The first failure stands. */
  retryFailures: boolean;
  grep?: string;
  tag?: string;
}

export type CaseBody = (session: Session, c: TestCase) => Promise<void>;

export async function runCases(
  cases: TestCase[],
  openSession: (persona: string) => Promise<Session>,
  body: CaseBody,
  o: RunnerOptions,
): Promise<RunResult> {
  const startedAt = new Date().toISOString();
  const results: CaseResult[] = [];

  const selected = cases.filter((c) => {
    if (o.tag && !c.tags.includes(o.tag)) return false;
    if (o.grep && !new RegExp(o.grep, 'i').test(c.title)) return false;
    return true;
  });

  for (const c of selected) {
    const first = await runOne(c, openSession, body, o);
    if (first.status === 'failed' && o.retryFailures) {
      const retry = await runOne(c, openSession, body, o);
      results.push(reconcileFlake(first, retry));
    } else {
      results.push(first);
    }
    o.store.append(results[results.length - 1]!);
  }

  const bad = results.some((r) => r.status === 'failed' || r.status === 'blocked');
  const run: RunResult = {
    runId: o.runId, engagement: o.engagement, env: 'staging', platform: o.platform,
    startedAt, endedAt: new Date().toISOString(), results, exitCode: bad ? 1 : 0,
  };
  o.store.finish(run);
  return run;
}

async function runOne(
  c: TestCase,
  openSession: (persona: string) => Promise<Session>,
  body: CaseBody,
  _o: RunnerOptions,
): Promise<CaseResult> {
  const t0 = Date.now();
  const startedAt = new Date().toISOString();
  let session: Session | null = null;

  try {
    session = await openSession(c.personas[0] ?? 'anonymous');
    await body(session, c);
    const shot = await session.screenshot(`${c.id}-pass`).catch(() => null);
    return done('passed', undefined, shot);
  } catch (e) {
    const msg = (e as Error).message;
    const shot = session ? await session.screenshot(`${c.id}-fail`).catch(() => null) : null;
    // A safety refusal is not a product failure — it is blocked, with why.
    const blocked = /SafetyViolation|Kill switch|blocked/i.test(msg);
    return done(blocked ? 'blocked' : 'failed', msg, shot);
  } finally {
    await session?.close().catch(() => {});
  }

  function done(
    status: CaseResult['status'], reason: string | undefined, shot: string | null,
  ): CaseResult {
    return {
      caseId: c.id, status, reason,
      evidence: shot ? [{ kind: 'screenshot', ref: shot, at: new Date().toISOString() }] : [],
      startedAt, endedAt: new Date().toISOString(), durationMs: Date.now() - t0,
    };
  }
}
