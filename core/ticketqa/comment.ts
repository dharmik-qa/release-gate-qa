/**
 * The QA comment, in the exact layout the runbook prescribes.
 *
 * Labelled by acceptance criterion, never by step id. No placeholders left
 * in the output — `assertNoPlaceholders` fails the build rather than
 * posting a comment with an unfilled angle bracket in it.
 */

import type { Evidence, TicketVerdict } from '../contracts/index.ts';
import type { CriterionResult } from './verdict.ts';
import { countCoverage } from './verdict.ts';
import { redact } from '../safety/redact.ts';

export interface CommentInput {
  verdict: TicketVerdict;
  /** One line on what was and was not covered. */
  coverageLine: string;
  /** What was tested and where, plus the build named on the ticket. */
  testedLine: string;
  criteria: CriterionResult[];
  /** What each criterion actually showed — real text or numbers. */
  observed: Record<string, string>;
  evidence: Evidence[];
  /** Who does what next so the ticket can move. */
  next: string;
  totalSteps: number;
}

export function buildQaComment(i: CommentInput): string {
  const c = countCoverage(i.criteria);
  const by = (s: CriterionResult['status']) => i.criteria.filter((x) => x.status === s);

  const L: string[] = [];
  L.push(`Validation: ${i.verdict} - ${i.coverageLine}`);
  L.push(`Tested: ${i.testedLine}`);
  L.push('Passed:');
  L.push('');
  const passed = by('passed');
  if (passed.length) {
    for (const p of passed) L.push(`* ${p.ac}: ${i.observed[p.ac] ?? 'passed'}`);
  } else {
    L.push('* None.');
  }
  L.push('');

  const failed = by('failed');
  if (failed.length) {
    L.push('Failed:');
    L.push('');
    for (const f of failed) L.push(`* ${f.ac}: ${i.observed[f.ac] ?? f.reason ?? 'failed'}`);
    L.push('');
  }

  const blocked = by('blocked');
  if (blocked.length) {
    L.push('Blocked:');
    L.push('');
    for (const b of blocked) L.push(`* ${b.ac}: ${b.reason ?? 'blocked'}`);
    L.push('');
  }

  L.push('Not run:');
  L.push('');
  const notRun = by('not_run');
  if (notRun.length) {
    for (const nr of notRun) L.push(`* ${nr.ac}: ${nr.reason ?? 'not executed'}`);
  } else {
    L.push('* None.');
  }
  L.push('');

  L.push(
    `Result: ${c.passed} passed, ${c.failed} failed, ${c.blocked} blocked, ` +
    `${c.na} N/A, ${c.notRun} not run, out of ${i.totalSteps} steps.`,
  );
  L.push('Evidence:');
  L.push('');
  if (i.evidence.length) {
    for (const e of i.evidence) L.push(`* ${e.kind}: ${e.ref}${e.detail ? ` — ${e.detail}` : ''}`);
  } else {
    L.push('* None captured.');
  }
  L.push('');
  L.push(`Next: ${i.next}`);

  return redact(L.join('\n'));
}

export interface NotTestableInput {
  why: string;
  commentCount: number;
  attachmentCount: number;
  runDate: string;
  build: string | null;
  criteria: Array<{ ac: string; covers: string; whyNot: string }>;
  engineeringEvidence: string[];
  next: string;
}

export function buildNotTestableComment(i: NotTestableInput): string {
  const L: string[] = [];
  L.push(`Validation: NOT QA-TESTABLE - ${i.why}.`);
  L.push(
    `Tested: Review of the ticket description, all ${i.commentCount} comments and ` +
    `${i.attachmentCount} attachments on ${i.runDate}. ` +
    `Build named on the ticket: ${i.build ?? 'none named'}.`,
  );
  L.push('Passed:');
  L.push('');
  L.push('* None. QA has no screen or access to exercise this change.');
  L.push('');
  L.push('Not run:');
  L.push('');
  for (const c of i.criteria) L.push(`* ${c.ac}: ${c.covers} - ${c.whyNot}.`);
  L.push('');
  L.push(
    `Result: 0 of ${i.criteria.length} acceptance checks run by QA; ` +
    `acceptance rests on engineering evidence.`,
  );
  L.push('Evidence:');
  L.push('');
  if (i.engineeringEvidence.length) {
    for (const e of i.engineeringEvidence) L.push(`* ${e}`);
  } else {
    L.push('* None attached to the card.');
  }
  L.push('');
  L.push(`Next: ${i.next}`);
  return redact(L.join('\n'));
}

/** No angle-bracket placeholder may survive into a posted comment. */
export function assertNoPlaceholders(comment: string): void {
  const m = comment.match(/<[^>\n]{2,60}>/g);
  if (m) {
    throw new Error(
      `QA comment still contains unfilled placeholder(s): ${m.join(', ')}. ` +
      `Fill them before posting.`,
    );
  }
}
