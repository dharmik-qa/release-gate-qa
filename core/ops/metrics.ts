/**
 * Stage 5 (CLOSE THE TICKET) and the THURSDAY SYNC numbers.
 *
 * The process's hardest guardrail lives here: "Never report a result nobody
 * recorded." So every number this module produces is derived from recorded
 * case results — there is no path that accepts a hand-typed pass count, and
 * a case with no recorded result is counted as `notRun`, never as a pass.
 */

import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { CaseStatus, Severity } from '../contracts/index.ts';

export type Disposition = 'PASS' | 'FAIL' | 'BLOCKED';

/** Where each disposition sends the ticket. Straight from the process. */
export const DESTINATION: Record<Disposition, string> = {
  PASS: 'Final review',
  FAIL: 'QA Rejected',
  BLOCKED: 'Blocked (named owner + exact unblock ask)',
};

/** Some trackers label their rejections. Severity is NOT priority — kept apart. */
export type IssueLabel = 'Bug' | 'Data issue' | 'Product suggestion';

export interface TicketOutcome {
  ticketId: string;
  url: string;
  title: string;
  disposition: Disposition;
  /** Per-AC results. The QA comment is generated from exactly this. */
  acResults: Array<{
    ac: string;
    status: CaseStatus;
    note?: string;
    evidence: string[];
    /**
     * `dev_evidence` only: why this criterion is outside what QA can exercise.
     * Required, because "QA couldn't test it" is a claim that needs a reason.
     */
    qaCannotTestBecause?: string;
    /**
     * `dev_evidence` only: where the developer's evidence actually is — a
     * comment date, a commit, a test run, a file. Required: an uncited
     * acceptance is indistinguishable from a guess.
     */
    devEvidence?: string;
  }>;
  /** FAIL only. */
  severity?: Severity;
  priority?: string;
  issueLabel?: IssueLabel;
  /** BLOCKED only — both required, because "blocked" with no owner is noise. */
  blockedOwner?: string;
  unblockAsk?: string;
  /** Working days the ticket sat in Ready for QA. */
  daysInColumn?: number;
  closedAt: string;
}

export interface OutcomeProblem { ticketId: string; problem: string }

/**
 * Close-out gate. A ticket cannot be closed with a shape the process forbids:
 * no PASS without a recorded result per AC, no BLOCKED without an owner and
 * an ask, no FAIL without a severity.
 */
export function validateOutcome(
  o: TicketOutcome,
  /**
   * When given, every evidence path on a passed or failed AC must resolve to
   * a file that actually exists under this directory.
   *
   * This exists because the gate was fooled: an outcome can name
   * `A1-sources.png` and claim PASS while no such file was ever produced.
   * Checking the result is recorded is not the same as checking something
   * was run, and a filename is not evidence — the file is.
   */
  evidenceRoot?: string,
): OutcomeProblem[] {
  const p: OutcomeProblem[] = [];
  if (!o.acResults.length) {
    p.push({ ticketId: o.ticketId, problem: 'No AC results recorded — nothing was run, so nothing can be claimed.' });
  }
  if (o.disposition === 'PASS') {
    // `dev_evidence` does NOT block a PASS — that is the point of the rule.
    // `not_run` and `failed` still do.
    const unrun = o.acResults.filter((a) => a.status === 'not_run');
    if (unrun.length) {
      p.push({
        ticketId: o.ticketId,
        problem: `PASS claimed while ${unrun.length} AC(s) were never run: ${unrun.map((a) => a.ac).join(', ')}.`,
      });
    }
    const failed = o.acResults.filter((a) => a.status === 'failed');
    if (failed.length) {
      p.push({ ticketId: o.ticketId, problem: `PASS claimed with ${failed.length} failed AC(s).` });
    }
  }
  if (o.disposition === 'FAIL' && !o.severity) {
    p.push({ ticketId: o.ticketId, problem: 'FAIL needs a severity (severity is not priority).' });
  }
  if (o.disposition === 'BLOCKED') {
    if (!o.blockedOwner) p.push({ ticketId: o.ticketId, problem: 'BLOCKED needs a named owner.' });
    if (!o.unblockAsk) p.push({ ticketId: o.ticketId, problem: 'BLOCKED needs the exact unblock ask.' });
  }

  // ---- dev_evidence: the "QA cannot test this" escape hatch, policed ----
  //
  // The rule: QA tests everything QA can reach. Only a criterion genuinely
  // outside QA's reach may close on the developer's evidence, and then only
  // with the reason stated and the evidence cited. Without both, this status
  // would just be a quieter way of passing something nobody checked.
  for (const a of o.acResults) {
    if (a.status !== 'dev_evidence') continue;
    if (!a.qaCannotTestBecause?.trim()) {
      p.push({
        ticketId: o.ticketId,
        problem: `${a.ac} is accepted on developer evidence but does not say why QA cannot test it. State the reason or test it.`,
      });
    }
    if (!a.devEvidence?.trim()) {
      p.push({
        ticketId: o.ticketId,
        problem: `${a.ac} is accepted on developer evidence but cites none. Point at the comment, commit, run or file.`,
      });
    }
  }

  // A claimed observation needs an artifact behind it.
  for (const a of o.acResults) {
    if (a.status !== 'passed' && a.status !== 'failed') continue;
    if (!a.evidence.length) {
      p.push({
        ticketId: o.ticketId,
        problem: `${a.ac} is marked ${a.status} with no evidence — a result with nothing to look at cannot be reported.`,
      });
      continue;
    }
    if (!evidenceRoot) continue;
    for (const e of a.evidence) {
      if (/^https?:\/\//i.test(e)) continue;  // a link is checked by a human
      if (!existsSync(resolve(evidenceRoot, e))) {
        p.push({
          ticketId: o.ticketId,
          problem: `${a.ac} cites evidence that does not exist: ${e}. A filename is not evidence.`,
        });
      }
    }
  }
  return p;
}

/** The QA comment layout the process fixes, by AC. Drafted, never posted. */
export function qaComment(o: TicketOutcome): string {
  const L: string[] = [];
  L.push(`**QA — ${o.disposition}**`, '');

  // Say up front how many criteria QA actually verified. A PASS that leans on
  // developer evidence must declare it in the first line, not bury it per-AC.
  const byQa = o.acResults.filter((a) => a.status === 'passed').length;
  const byDev = o.acResults.filter((a) => a.status === 'dev_evidence').length;
  if (byDev) {
    L.push(
      `${byQa} of ${o.acResults.length} criteria verified by QA. ` +
      `${byDev} accepted on developer evidence because QA cannot exercise them (cited per criterion below).`,
      '',
    );
  }
  for (const a of o.acResults) {
    const mark = a.status === 'passed' ? 'Passed (verified by QA)'
      : a.status === 'failed' ? 'FAILED'
      : a.status === 'blocked' ? 'Blocked'
      : a.status === 'dev_evidence' ? 'Accepted on developer evidence — not verified by QA'
      : a.status === 'na' ? 'N/A' : 'Not run';
    L.push(`**${a.ac}**`);
    L.push(`- Validation: ${a.note ?? '(see steps)'}`);
    L.push(`- Result: ${mark}`);
    if (a.status === 'dev_evidence') {
      L.push(`- QA cannot test this: ${a.qaCannotTestBecause}`);
      L.push(`- Developer evidence: ${a.devEvidence}`);
    }
    if (a.evidence.length) L.push(`- Evidence: ${a.evidence.join(', ')}`);
    L.push('');
  }
  if (o.disposition === 'FAIL') {
    L.push(`Severity: ${o.severity}${o.issueLabel ? ` · Label: ${o.issueLabel}` : ''}`);
    L.push(`Next: moving to ${DESTINATION.FAIL}.`);
  } else if (o.disposition === 'BLOCKED') {
    L.push(`Blocked on: ${o.unblockAsk}`);
    L.push(`Owner: ${o.blockedOwner}`);
    L.push(`Next: ${DESTINATION.BLOCKED}.`);
  } else {
    L.push(`Next: moving to ${DESTINATION.PASS}.`);
  }
  return L.join('\n');
}

// --------------------------------------------------------------- weekly roll-up

export interface RegressionRun {
  at: string;
  casesRun: number;
  passed: number;
  failed: number;
  /** Failures triaged as flaky rather than real bugs. Reported, not hidden. */
  flaky: number;
  newBugsBySeverity: Partial<Record<Severity, number>>;
}

export interface WeeklyReport {
  /** Passed tickets carrying at least one developer-evidence criterion. */
  onDevEvidence: number;
  product: string;
  weekOf: string;
  readyForQaStart: number;
  readyForQaNow: number;
  passed: number;
  rejected: number;
  blocked: Array<{ ticketId: string; owner: string; ask: string }>;
  avgDaysInColumn: number | null;
  regression?: RegressionRun & { passPct: number };
  automation: { automated: number; totalRegression: number; pct: number };
  asks: Array<{ who: string; what: string; by: string }>;
  /** Target checks, so the sync reads as met / missed rather than opinion. */
  targets: Array<{ name: string; target: string; actual: string; met: boolean }>;
}

export const TARGETS = {
  readyForQaEndOfWeek: 0,
  maxDaysInColumn: 2,
  maxFollowUpMinutesPerDay: 45,
  maxManualRegressionHours: 2,
  automationPctWeek4: 40,
  automationPctEndQ1: 70,
} as const;

export function weeklyReport(input: {
  product: string;
  weekOf: string;
  readyForQaStart: number;
  outcomes: TicketOutcome[];
  stillOpen: number;
  regression?: RegressionRun;
  automation: { automated: number; totalRegression: number; pct: number };
  asks?: Array<{ who: string; what: string; by: string }>;
  manualRegressionHours?: number;
  followUpMinutesPerDay?: number;
}): WeeklyReport {
  const passed = input.outcomes.filter((o) => o.disposition === 'PASS').length;
  // Tickets that closed with at least one criterion on developer evidence.
  // Surfaced in the sync so "passed" is never read as "QA checked all of it".
  const onDevEvidence = input.outcomes.filter(
    (o) => o.disposition === 'PASS' && o.acResults.some((a) => a.status === 'dev_evidence'),
  ).length;
  const rejected = input.outcomes.filter((o) => o.disposition === 'FAIL').length;
  const blocked = input.outcomes
    .filter((o) => o.disposition === 'BLOCKED')
    .map((o) => ({
      ticketId: o.ticketId,
      owner: o.blockedOwner ?? 'UNASSIGNED',
      ask: o.unblockAsk ?? '(no ask recorded)',
    }));

  const ages = input.outcomes.map((o) => o.daysInColumn).filter((d): d is number => typeof d === 'number');
  const avgDays = ages.length ? Math.round((ages.reduce((a, b) => a + b, 0) / ages.length) * 10) / 10 : null;

  const reg = input.regression
    ? {
        ...input.regression,
        passPct: input.regression.casesRun
          ? Math.round((input.regression.passed / input.regression.casesRun) * 100)
          : 0,
      }
    : undefined;

  const targets: WeeklyReport['targets'] = [
    {
      name: 'Ready for QA = 0 at week end',
      target: '0',
      actual: String(input.stillOpen),
      met: input.stillOpen === TARGETS.readyForQaEndOfWeek,
    },
    {
      name: 'Ticket age in column ≤ 2 working days',
      target: '≤ 2',
      actual: avgDays === null ? 'not recorded' : String(avgDays),
      met: avgDays !== null && avgDays <= TARGETS.maxDaysInColumn,
    },
  ];
  if (typeof input.followUpMinutesPerDay === 'number') {
    targets.push({
      name: 'Follow-ups ≤ 45 min a day',
      target: '≤ 45 min',
      actual: `${input.followUpMinutesPerDay} min`,
      met: input.followUpMinutesPerDay <= TARGETS.maxFollowUpMinutesPerDay,
    });
  }
  if (typeof input.manualRegressionHours === 'number') {
    targets.push({
      name: 'Manual regression ≤ 2 h',
      target: '≤ 2 h',
      actual: `${input.manualRegressionHours} h`,
      met: input.manualRegressionHours <= TARGETS.maxManualRegressionHours,
    });
  }
  targets.push({
    name: 'Regression automated (40% by wk 4, 70% end Q1)',
    target: '≥ 40%',
    actual: `${input.automation.pct}%`,
    met: input.automation.pct >= TARGETS.automationPctWeek4,
  });

  return {
    onDevEvidence,
    product: input.product,
    weekOf: input.weekOf,
    readyForQaStart: input.readyForQaStart,
    readyForQaNow: input.stillOpen,
    passed,
    rejected,
    blocked,
    avgDaysInColumn: avgDays,
    regression: reg,
    automation: input.automation,
    asks: input.asks ?? [],
    targets,
  };
}
