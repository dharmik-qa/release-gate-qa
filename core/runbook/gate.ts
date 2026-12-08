/**
 * The runbook quality gate.
 *
 * A step that says "verify it works" is not a test. The gate rejects vague
 * language outright, so the runbook cannot ship with steps nobody can
 * actually mark pass or fail.
 */

import type { TestStep } from '../contracts/index.ts';
import type { RunbookData } from './build.ts';

/** Words that make a step unmarkable. */
export const BANNED = [
  'works', 'correctly', 'properly', 'as expected',
  'verify it', 'looks right', 'should be fine', 'no issues',
];

/** Every step must start by naming who is acting. */
const ACTOR_RE = /^(as |after |open |in a |in the |signed out|signed in|click|fill|needs-info)/i;

export interface GateIssue {
  severity: 'error' | 'warning';
  where: string;
  message: string;
}

export function runGate(data: RunbookData): GateIssue[] {
  const issues: GateIssue[] = [];
  const stepIds = new Set<string>();
  const ticketIds = new Set<string>();

  for (const j of data.journeys) {
    for (const tid of j.tickets) {
      if (ticketIds.has(tid)) {
        issues.push({ severity: 'error', where: `journey ${j.id}`, message: `ticket ${tid} appears in more than one journey` });
      }
      ticketIds.add(tid);
      if (!data.tickets[tid]) {
        issues.push({ severity: 'error', where: `journey ${j.id}`, message: `ticket ${tid} is planned but was never read` });
      }
    }
  }

  for (const [tid, t] of Object.entries(data.tickets)) {
    if (!ticketIds.has(tid)) {
      issues.push({ severity: 'error', where: tid, message: 'ticket was read but is in no journey' });
    }

    if (t.classification === 'not_testable') {
      if (!t.readyComment) {
        issues.push({ severity: 'error', where: tid, message: 'not-testable ticket has no ready-to-copy comment' });
      } else {
        const ph = t.readyComment.match(/<[^>\n]{2,60}>/g);
        if (ph) issues.push({ severity: 'error', where: tid, message: `ready comment has placeholders: ${ph.join(', ')}` });
        for (const sec of ['Validation:', 'Tested:', 'Passed:', 'Not run:', 'Result:', 'Evidence:', 'Next:']) {
          if (!t.readyComment.includes(sec)) {
            issues.push({ severity: 'error', where: tid, message: `ready comment is missing the "${sec}" section` });
          }
        }
      }
      if (t.steps.length > 1) {
        issues.push({ severity: 'error', where: tid, message: 'not-testable tickets get one step, not invented ones' });
      }
      continue;
    }

    if (!t.steps.length) {
      issues.push({ severity: 'error', where: tid, message: 'ticket has no steps' });
    }

    for (const s of t.steps) {
      issues.push(...checkStep(tid, s, stepIds));
    }
  }

  return issues;
}

function checkStep(tid: string, s: TestStep, seen: Set<string>): GateIssue[] {
  const out: GateIssue[] = [];
  const where = `${tid} / ${s.id}`;

  if (seen.has(s.id)) out.push({ severity: 'error', where, message: 'duplicate step id' });
  seen.add(s.id);

  if (!ACTOR_RE.test(s.text.trim())) {
    out.push({ severity: 'error', where, message: `step does not start with an actor: "${s.text.slice(0, 60)}"` });
  }
  if (!s.expect?.trim()) {
    out.push({ severity: 'error', where, message: 'step has no Expect' });
  }
  if (!s.ac?.trim()) {
    out.push({ severity: 'error', where, message: 'step has no AC label' });
  }
  if (!s.src?.trim()) {
    out.push({ severity: 'error', where, message: 'step does not record where it came from' });
  }

  const hay = `${s.text} ${s.expect}`.toLowerCase();
  for (const b of BANNED) {
    if (hay.includes(b)) {
      out.push({ severity: 'error', where, message: `banned vague wording "${b}" — say what is actually seen` });
    }
  }
  if (s.expect?.startsWith('NEEDS-EXPECT:')) {
    out.push({ severity: 'warning', where, message: 'expectation could not be derived from the ticket — ask the author' });
  }
  return out;
}

export function formatGate(issues: GateIssue[]): string {
  const errors = issues.filter((i) => i.severity === 'error');
  const warnings = issues.filter((i) => i.severity === 'warning');
  if (!issues.length) return 'QUALITY GATE: clean';
  const L: string[] = [];
  if (errors.length) {
    L.push(`QUALITY GATE: ${errors.length} error(s)`);
    for (const e of errors) L.push(`  ERROR  ${e.where}: ${e.message}`);
  }
  if (warnings.length) {
    L.push(`${warnings.length} warning(s)`);
    for (const w of warnings) L.push(`  WARN   ${w.where}: ${w.message}`);
  }
  if (!errors.length) L.push('QUALITY GATE: clean (warnings only)');
  return L.join('\n');
}
