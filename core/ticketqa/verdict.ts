/**
 * Verdict rules, from the Senior QA agent spec, as code rather than prose.
 *
 *   PASS       every applicable required criterion passed
 *   FAIL       any confirmed failure — even if other checks are NOT RUN
 *   INCOMPLETE no failure, but a required criterion was not executed
 *
 * Ticket verdict and release recommendation are deliberately separate.
 */

import type {
  CaseResult, CaseStatus, CoverageCount, Finding,
  ReleaseVerdict, TicketVerdict,
} from '../contracts/index.ts';

export interface CriterionResult {
  ac: string;
  required: boolean;
  status: CaseStatus;
  reason?: string;
}

export function countCoverage(results: CriterionResult[]): CoverageCount {
  const c: CoverageCount = { passed: 0, failed: 0, blocked: 0, notRun: 0, na: 0, applicable: 0 };
  for (const r of results) {
    if (r.status === 'na') { c.na += 1; continue; }
    c.applicable += 1;
    if (r.status === 'passed') c.passed += 1;
    else if (r.status === 'failed') c.failed += 1;
    else if (r.status === 'blocked') c.blocked += 1;
    else c.notRun += 1;
  }
  return c;
}

export function ticketVerdict(results: CriterionResult[]): {
  verdict: TicketVerdict;
  rationale: string;
} {
  const failed = results.filter((r) => r.status === 'failed');
  if (failed.length) {
    return {
      verdict: 'FAIL',
      rationale:
        `${failed.length} criterion/criteria failed (${failed.map((f) => f.ac).join(', ')}). ` +
        `A confirmed failure makes the ticket FAIL regardless of unexecuted checks.`,
    };
  }
  const unexecuted = results.filter(
    (r) => r.required && (r.status === 'not_run' || r.status === 'blocked'),
  );
  if (unexecuted.length) {
    return {
      verdict: 'INCOMPLETE',
      rationale:
        `No failures, but ${unexecuted.length} required criterion/criteria were not executed ` +
        `(${unexecuted.map((u) => `${u.ac}: ${u.reason ?? 'no reason recorded'}`).join('; ')}).`,
    };
  }
  const required = results.filter((r) => r.required && r.status !== 'na');
  if (!required.length) {
    return {
      verdict: 'INCOMPLETE',
      rationale: 'No required criteria were identified for this ticket — nothing to pass.',
    };
  }
  return {
    verdict: 'PASS',
    rationale: `All ${required.length} applicable required criteria passed.`,
  };
}

/** Release recommendation, scoped strictly to what was actually tested. */
export function releaseVerdict(
  tickets: Array<{ id: string; verdict: TicketVerdict }>,
  findings: Finding[],
): { verdict: ReleaseVerdict; rationale: string } {
  const stoppers = findings.filter(
    (f) => (f.severity === 'critical' || f.severity === 'high') && f.verdict === 'CONFIRMED',
  );
  if (stoppers.length) {
    return {
      verdict: 'NOT_READY',
      rationale:
        `${stoppers.length} confirmed release-stopping defect(s): ` +
        stoppers.map((s) => `${s.id} ${s.title} (${s.severity})`).join('; '),
    };
  }
  const failing = tickets.filter((t) => t.verdict === 'FAIL');
  if (failing.length) {
    return {
      verdict: 'NOT_READY',
      rationale: `${failing.length} ticket(s) FAIL: ${failing.map((t) => t.id).join(', ')}`,
    };
  }
  const incomplete = tickets.filter((t) => t.verdict === 'INCOMPLETE');
  if (incomplete.length) {
    return {
      verdict: 'INSUFFICIENT_EVIDENCE',
      rationale:
        `${incomplete.length} ticket(s) INCOMPLETE (${incomplete.map((t) => t.id).join(', ')}). ` +
        `Required coverage is missing; this is not a pass.`,
    };
  }
  if (!tickets.length) {
    return { verdict: 'INSUFFICIENT_EVIDENCE', rationale: 'No tickets were tested.' };
  }
  return {
    verdict: 'READY',
    rationale:
      `All ${tickets.length} tested ticket(s) PASS and no unresolved release-stopping ` +
      `defect remains. Scope: only what was tested — see coverage.`,
  };
}

/** A retry that passes never erases the first failure. */
export function reconcileFlake(first: CaseResult, retry: CaseResult): CaseResult {
  if (first.status === 'failed' && retry.status === 'passed') {
    return {
      ...first,
      status: 'failed',
      reason:
        `Intermittent: failed on attempt 1, passed on retry. Reported as FAIL — ` +
        `flakiness is a defect, not a pass.`,
      attempts: [...(first.attempts ?? []), 'attempt 1: failed', 'attempt 2: passed'],
      evidence: [...first.evidence, ...retry.evidence],
    };
  }
  return retry;
}
