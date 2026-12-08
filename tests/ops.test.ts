/**
 * Operating-layer tests.
 *
 * Three of these are regression tests for bugs found while wiring the process
 * up, and they are marked as such: a ticket written "AC-1 ..." lost its
 * acceptance criteria entirely, an unanswered QA question did not stop a
 * ticket being called testable, and the compressed plan invented idle days.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { readTicket, type Ticket } from '../core/ticketqa/ticket.ts';
import { bucketOf, triage, workOrder } from '../core/ops/triage.ts';
import { asksFrom, batch, escalations, resolveOwner, ESCALATE_AFTER_HOURS } from '../core/ops/followup.ts';
import { validateOutcome, qaComment, weeklyReport, type TicketOutcome } from '../core/ops/metrics.ts';
import { validateTags, weeklyRegressionSuite, automationBacklog, automationCoverage, promote, type LibraryCase } from '../core/ops/suites.ts';
import { checkLeases, checkNoSecrets, checkStripeMode, auditArtifact } from '../core/ops/guardrails.ts';
import { compressedPlan, RAMP } from '../core/ops/cadence.ts';

const SAFETY = { prodToStaging: {}, prodHosts: [] as string[] };

function ticket(p: Partial<Ticket>): Ticket {
  return {
    id: 'T-1', url: 'https://example.invalid/1', title: 'A ticket',
    description: '', comments: [], attachments: [], section: 'Ready for QA',
    ...p,
  };
}

// ---------------------------------------------------------------- triage

test('REGRESSION: "AC-1 ..." labelled criteria are parsed, not dropped', () => {
  const t = ticket({
    description: 'Acceptance Criteria\nAC-1 Export produces a CSV.\nAC-2 Filters apply to the export.',
  });
  const r = readTicket(t, SAFETY);
  assert.equal(r.criteria.length, 2, 'both labelled ACs must survive parsing');
  assert.equal(r.criteria[0]!.text, 'Export produces a CSV.');
  assert.notEqual(r.classification, 'needs_answer');
});

test('bullet and decimal criteria still parse (the label fix did not replace them)', () => {
  const bullets = readTicket(ticket({ description: 'Acceptance Criteria\n- One thing is true.\n- Another thing is true.' }), SAFETY);
  assert.equal(bullets.criteria.length, 2);
  const decimal = readTicket(ticket({ description: 'Acceptance Criteria\n1. One thing is true.\n2. Another thing is true.' }), SAFETY);
  assert.equal(decimal.criteria.length, 2);
});

test('REGRESSION: an unanswered QA question keeps a ticket out of bucket A', () => {
  const t = ticket({
    description: 'Acceptance Criteria\nAC-1 A valid promo reduces the total.',
    comments: [{ author: 'QA', at: '2026-11-12T10:00:00Z', body: 'Which staging account has promo codes seeded?' }],
  });
  const e = bucketOf(readTicket(t, SAFETY));
  assert.equal(e.bucket, 'B');
  assert.equal(e.asks[0], 'Which staging account has promo codes seeded?');
});

test('a QA question that someone answered does not block the ticket', () => {
  const t = ticket({
    description: 'Acceptance Criteria\nAC-1 A valid promo reduces the total.',
    comments: [
      { author: 'QA', at: '2026-11-12T10:00:00Z', body: 'Which account has promo codes?' },
      { author: 'Dev A', at: '2026-11-12T11:00:00Z', body: 'Use promo-staging@example.invalid.' },
    ],
  });
  assert.equal(bucketOf(readTicket(t, SAFETY)).bucket, 'A');
});

test('a ticket lands in exactly one bucket, and blocked outranks needs-info', () => {
  const t = ticket({
    description: 'Acceptance Criteria\nAC-1 Something is true.',
    comments: [
      { author: 'QA', at: '2026-11-11T09:00:00Z', body: 'Which build is this on?' },
      { author: 'Dev B', at: '2026-11-11T10:00:00Z', body: 'This needs approval from the release owner first.' },
    ],
  });
  const e = bucketOf(readTicket(t, SAFETY));
  assert.equal(e.bucket, 'C', 'a blocked ticket cannot usefully be chased');
});

test('work order is Blocker/High first, then oldest in the column', () => {
  const mk = (id: string, priority: string, ageDays: number) =>
    ({ ticketId: id, url: '', title: id, bucket: 'A' as const, reason: '', asks: [], priority, ageDays, returned: false, isNew: false });
  const order = workOrder([mk('old-high', 'High', 9), mk('blocker', 'Blocker', 1), mk('new-high', 'High', 2)]);
  assert.deepEqual(order.map((o) => o.ticketId), ['blocker', 'old-high', 'new-high']);
});

test('triage diffs against the previous run', () => {
  const read = [readTicket(ticket({ id: 'T-2', description: 'Acceptance Criteria\nAC-1 True.' }), SAFETY)];
  const r = triage('eng', read, { ids: ['T-1'] });
  assert.equal(r.entries[0]!.isNew, true);
  assert.deepEqual(r.left, ['T-1'], 'a ticket that vanished from the column is reported');
});

// -------------------------------------------------------------- followup

test('escalation topics route to the escalation owner regardless of assignee', () => {
  assert.equal(
    resolveOwner({ title: 'pricing change', asks: [], reason: '' }, 'Dev B',
      { escalateTopics: ['pricing', 'production'], escalateTo: 'Release Owner' }),
    'Release Owner',
  );
  assert.equal(resolveOwner({ title: 'Leads export', asks: [], reason: '' }, 'Dev B'), 'Dev B');
});

test('one message per developer, carrying every one of their tickets', () => {
  const entries = [
    { ticketId: 'A-1', url: 'u1', title: 'One', bucket: 'B' as const, reason: 'r', asks: ['Need a login'], returned: false, isNew: false },
    { ticketId: 'A-2', url: 'u2', title: 'Two', bucket: 'B' as const, reason: 'r', asks: ['Need test data'], returned: false, isNew: false },
  ];
  const b = batch(asksFrom(entries, { 'A-1': 'Dev A', 'A-2': 'Dev A' }));
  assert.equal(b.length, 1, 'both tickets belong to one message');
  assert.match(b[0]!.slack, /A-1/);
  assert.match(b[0]!.slack, /A-2/);
  assert.equal(b[0]!.asanaComments.length, 2, 'but each card still gets its own comment');
});

test('asks escalate only after the 48 hour clock', () => {
  const now = new Date('2026-11-13T12:00:00Z');
  const fresh = [{ ticketId: 'A-1', ticketUrl: '', ticketTitle: '', ask: 'a', owner: 'Dev A', raisedAt: '2026-11-13T00:00:00Z', chasedAt: [] }];
  assert.equal(escalations(fresh, now).length, 0);
  const stale = [{ ...fresh[0]!, raisedAt: '2026-11-10T00:00:00Z' }];
  const esc = escalations(stale, now);
  assert.equal(esc.length, 1);
  assert.ok(esc[0]!.hoursOpen >= ESCALATE_AFTER_HOURS);
  assert.match(esc[0]!.action, /Blocked/);
});

test('an answered ask is never chased again', () => {
  const asks = [{ ticketId: 'A-1', ticketUrl: '', ticketTitle: '', ask: 'a', owner: 'Dev A', raisedAt: '2026-11-01T00:00:00Z', chasedAt: [], answeredAt: '2026-11-02T00:00:00Z' }];
  assert.equal(batch(asks).length, 0);
  assert.equal(escalations(asks, new Date('2026-11-13T00:00:00Z')).length, 0);
});

// --------------------------------------------------------------- metrics

test('PASS is refused when any acceptance criterion was never run', () => {
  const o: TicketOutcome = {
    ticketId: 'T-1', url: '', title: '', disposition: 'PASS', closedAt: '',
    acResults: [{ ac: 'AC-1', status: 'not_run', evidence: [] }],
  };
  assert.match(validateOutcome(o)[0]!.problem, /never run/);
});

test('PASS is refused when a criterion failed', () => {
  const o: TicketOutcome = {
    ticketId: 'T-1', url: '', title: '', disposition: 'PASS', closedAt: '',
    acResults: [{ ac: 'AC-1', status: 'failed', evidence: ['shot.png'] }],
  };
  // Assert the specific refusal, not the count: this outcome can legitimately
  // trip more than one rule, and an exact-count assertion breaks whenever a
  // new guardrail is added.
  const probs = validateOutcome(o);
  assert.ok(probs.some((x) => /failed AC/.test(x.problem)), 'the failed-AC rule did not fire');
});

test('BLOCKED without an owner and an ask is refused', () => {
  const o: TicketOutcome = {
    ticketId: 'T-1', url: '', title: '', disposition: 'BLOCKED', closedAt: '',
    acResults: [{ ac: 'AC-1', status: 'blocked', evidence: [] }],
  };
  assert.equal(validateOutcome(o).length, 2);
});

test('a clean PASS validates and its comment is laid out by AC', () => {
  const o: TicketOutcome = {
    ticketId: 'T-1', url: '', title: '', disposition: 'PASS', closedAt: '',
    acResults: [{ ac: 'AC-1', status: 'passed', note: 'Grid rendered', evidence: ['s1.png'] }],
  };
  assert.deepEqual(validateOutcome(o), []);
  const c = qaComment(o);
  assert.match(c, /\*\*AC-1\*\*/);
  assert.match(c, /Result: Passed/);
  assert.match(c, /Final review/);
});

test('the weekly report marks targets met or missed from recorded results only', () => {
  const rep = weeklyReport({
    product: 'P', weekOf: '2026-11-09', readyForQaStart: 9, stillOpen: 0,
    outcomes: [{ ticketId: 'T-1', url: '', title: '', disposition: 'PASS', closedAt: '2026-11-13T00:00:00Z', daysInColumn: 1, acResults: [{ ac: 'AC-1', status: 'passed', evidence: [] }] }],
    automation: { automated: 5, totalRegression: 10, pct: 50 },
  });
  assert.equal(rep.passed, 1);
  assert.equal(rep.targets.find((t) => t.name.startsWith('Ready for QA'))!.met, true);
  assert.equal(rep.targets.find((t) => t.name.startsWith('Regression automated'))!.met, true);
});

// ---------------------------------------------------------------- suites

function libCase(p: Partial<LibraryCase['tags']> & { id: string }, manualMinutes = 10, runsPerWeek = 1): LibraryCase {
  return {
    case: { id: p.id, title: `Case ${p.id}`, direction: 'happy_path', priority: p.priority ?? 'P1', module: p.module ?? 'Billing', personas: [], steps: [], derivedFrom: '', tags: [] },
    tags: { product: 'Acme', module: 'Billing', priority: 'P1', type: 'functional', automatable: 'yes', ticketId: 'T-1', regression: false, ...p },
    manualMinutes, runsPerWeek,
  };
}

test('a case missing any mandatory tag cannot enter the library', () => {
  const bad = libCase({ id: 'C-1' });
  bad.tags.module = '';
  assert.deepEqual(validateTags([bad])[0]!.missing, ['module']);
});

test('the weekly regression suite is curated P0/P1 only', () => {
  const lib = [
    libCase({ id: 'C-1', priority: 'P1', regression: true }),
    libCase({ id: 'C-3', priority: 'P3', regression: true }),
  ];
  assert.deepEqual(weeklyRegressionSuite(lib).map((c) => c.case.id), ['C-1']);
});

test('the automation backlog is ranked by manual minutes saved per week', () => {
  const lib = [
    libCase({ id: 'small' }, 5, 1),
    libCase({ id: 'big' }, 30, 4),
  ];
  const b = automationBacklog(lib);
  assert.equal(b[0]!.caseId, 'big');
  assert.equal(b[0]!.minutesSavedPerWeek, 120);
});

test('an already-scripted case leaves the backlog and counts as coverage', () => {
  const lib = [libCase({ id: 'C-1', regression: true, scriptId: 'spec-1' })];
  assert.equal(automationBacklog(lib).length, 0);
  assert.equal(automationCoverage(lib).pct, 100);
});

test('promotion sends a passed ticket’s reusable cases to the regression suite', () => {
  const lib = [libCase({ id: 'C-1', ticketId: 'T-9', priority: 'P1' })];
  const plan = promote({ lib, passedTicketIds: ['T-9'] });
  assert.deepEqual(plan.toRegression, ['C-1']);
});

test('a regression bug with no case proposes one, so it is caught next time', () => {
  const plan = promote({
    lib: [], passedTicketIds: [],
    regressionBugs: [{ id: 'B-1', title: 'Totals wrong on refund', module: 'Billing', hadCase: false }],
  });
  assert.equal(plan.bugDerived.length, 1);
  assert.match(plan.bugDerived[0]!.proposedTitle, /Totals wrong on refund/);
});

// ------------------------------------------------------------ guardrails

test('a shared fixture held by two testers is a violation', () => {
  const p = checkLeases([
    { fixture: 'SharedTenant', heldBy: 'A', since: '', restorePlan: 'x' },
    { fixture: 'SharedTenant', heldBy: 'B', since: '', restorePlan: 'x' },
  ]);
  assert.equal(p.length, 1);
  assert.match(p[0]!.problem, /one tester at a time/);
});

test('releasing a fixture without recording the restore is a violation', () => {
  const p = checkLeases([{ fixture: 'SharedTenant', heldBy: 'A', since: '', restorePlan: 'reset seed', releasedAt: 'now' }]);
  assert.match(p[0]!.problem, /no restore recorded/);
});

test('live Stripe keys and livemode are caught', () => {
  assert.equal(checkStripeMode('sk_live_abcdefgh12345678').length, 1);
  assert.equal(checkStripeMode('livemode: true').length, 1);
  assert.equal(checkStripeMode('sk_test_abcdefgh12345678').length, 0);
});

test('secrets are never written into a draft, and the sample is redacted', () => {
  const hits = checkNoSecrets('password: hunter2000');
  assert.equal(hits.length, 1);
  assert.ok(!hits[0]!.sample.includes('hunter2000'));
});

test('an artifact carrying a secret fails the audit', () => {
  assert.equal(auditArtifact('all good here').ok, true);
  assert.equal(auditArtifact('ghp_abcdefghijklmnopqrstuvwxyz').ok, false);
});

// --------------------------------------------------------------- cadence

test('REGRESSION: the compressed plan fills each day instead of inventing idle ones', () => {
  const plan = compressedPlan({ hoursPerDay: 6 });
  assert.ok(plan.length <= 5, `four weeks must compress to days, got ${plan.length}`);
  const placed = plan.flatMap((d) => d.steps.length);
  assert.ok(placed[0]! > 1, 'day one carries more than a single step');
});

test('the compressed plan places every ramp step exactly once, prerequisites first', () => {
  const plan = compressedPlan({ hoursPerDay: 6 });
  const ids = plan.flatMap((d) => d.steps.map((s) => s.id));
  assert.equal(ids.length, RAMP.length, 'no step is silently dropped');
  assert.equal(new Set(ids).size, RAMP.length, 'no step is scheduled twice');
  for (const d of plan) {
    for (const s of d.steps) {
      for (const n of s.needs) {
        const needDay = plan.findIndex((x) => x.steps.some((y) => y.id === n));
        assert.ok(needDay <= d.dayOffset, `${s.id} runs before its prerequisite ${n}`);
      }
    }
  }
});

test('completed ramp steps drop out of the plan', () => {
  const full = compressedPlan({ hoursPerDay: 6 });
  const partial = compressedPlan({ hoursPerDay: 6, done: ['access', 'export'] });
  const ids = partial.flatMap((d) => d.steps.map((s) => s.id));
  assert.ok(!ids.includes('access'));
  assert.ok(ids.length < full.flatMap((d) => d.steps).length);
});

test('the secret scanner still catches real inline credentials', () => {
  assert.equal(checkNoSecrets('password: Tr0ub4dor&3xK').length, 1);
  assert.equal(checkNoSecrets('api_key = a8f3c91de44b7206').length, 1);
  // A GitHub token matches both the token pattern and the inline-credential
  // pattern. Reporting it twice is correct — both rules genuinely apply —
  // so the property that matters is that it is caught at all.
  assert.ok(checkNoSecrets('token: ghp_abcdefghijklmnopqrst').length >= 1);
});

test('REGRESSION: pointers to where a credential lives are not flagged', () => {
  // These are good practice, and flagging them 139 times is how a scanner
  // gets ignored. A scanner nobody reads enforces nothing.
  assert.deepEqual(checkNoSecrets('password: STAGING-ACCESS.md'), []);
  assert.deepEqual(checkNoSecrets('Password: shared'), []);
  assert.deepEqual(checkNoSecrets('password: see vault'), []);
  assert.deepEqual(checkNoSecrets('api_key: ${SOME_API_KEY}'), []);
  assert.deepEqual(checkNoSecrets('token: REDACTED'), []);
});

// --------------------------------------------------------------------------
// Real-world acceptance-criteria formats, written as sample data.
//
// Asana flattens a rich-text list into bare indented lines, and teams
// write the heading as "Done when:" with the first item on the SAME line.
// Before this was handled, a ticket with three plain criteria parsed as
// zero and was classified `partly` with no steps — which `qa runbook` then
// refused as "ticket has no steps", so triage and runbook disagreed.
// --------------------------------------------------------------------------

const asanaStyle = (desc: string): Ticket => ({
  id: 'T-1', url: 'https://example.invalid/t/1', title: 'iOS: Sign in with Apple',
  description: desc, comments: [], attachments: [], section: 'Ready for QA',
  priority: 'Blocker',
});

const readIt = (desc: string) =>
  readTicket(asanaStyle(desc), { prodToStaging: {}, prodHosts: [] });

test('"Done when:" counts as an acceptance-criteria heading', () => {
  const rt = readIt('Problem: x\n\nDone when:    Users can sign in with Apple\n    "Hide My Email" works\n');
  assert.equal(rt.criteria.length, 2);
  assert.equal(rt.criteria[0]!.text, 'Users can sign in with Apple');
});

test('bare indented lines under an AC heading are criteria', () => {
  const rt = readIt('Done when:\n    New users can sign in\n    Returning users can sign in\n    Deleting revokes access\n');
  assert.equal(rt.criteria.length, 3);
  assert.equal(rt.criteria[2]!.text, 'Deleting revokes access');
});

test('criteria on the heading line itself are not lost', () => {
  const rt = readIt('Done when:    The only criterion\n');
  assert.deepEqual(rt.criteria.map((c) => c.text), ['The only criterion']);
});

test('indented criteria yield derived steps, so runbook and triage agree', () => {
  const rt = readIt('Problem: x\n\nDone when:    A happens\n    B happens\n');
  assert.equal(rt.classification, 'runnable');
  assert.equal(rt.stepSource, 'derived_from_ac');
  assert.equal(rt.steps.length, 2);
  assert.equal(bucketOf(rt).bucket, 'A');
});

test('an indented paragraph with no AC heading is NOT read as criteria', () => {
  const rt = readIt('Problem: x\n\n    Just an indented note, not a criterion at all.\n');
  assert.equal(rt.criteria.length, 0);
});

test('a blank line ends the indented criteria list', () => {
  const rt = readIt('Done when:\n    Only this one\n\n    A later indented note\n');
  assert.deepEqual(rt.criteria.map((c) => c.text), ['Only this one']);
});

test('bulleted criteria still win over the indented fallback', () => {
  const rt = readIt('Acceptance criteria:\n- First\n- Second\n');
  assert.deepEqual(rt.criteria.map((c) => c.text), ['First', 'Second']);
});

// --------------------------------------------------------------------------
// "Ready for QA = 0" is the headline target of the whole board, so the
// weekly report must count a closed ticket as gone from the column. Reading
// the last triage count raw made the target unreachable: a week in which
// every ticket was closed still reported Monday's number.
// --------------------------------------------------------------------------

test('a closed ticket no longer counts as open in the weekly report', () => {
  const closed: TicketOutcome = {
    ticketId: 'T-1', url: 'u', title: 't', disposition: 'PASS',
    acResults: [{ ac: 'AC-1', status: 'passed', evidence: ['e.png'] }],
    daysInColumn: 1, closedAt: '2026-11-16T10:00:00.000Z',
  };
  const rep = weeklyReport({
    product: 'P', weekOf: '2026-11-16', readyForQaStart: 1,
    outcomes: [closed], stillOpen: 0,
    automation: { automated: 0, totalRegression: 0, pct: 0 },
  });
  assert.equal(rep.readyForQaNow, 0);
  assert.equal(rep.targets.find((t) => t.name.startsWith('Ready for QA'))?.met, true);
});

test('an open ticket still counts against the target', () => {
  const rep = weeklyReport({
    product: 'P', weekOf: '2026-11-16', readyForQaStart: 2,
    outcomes: [], stillOpen: 2,
    automation: { automated: 0, totalRegression: 0, pct: 0 },
  });
  assert.equal(rep.targets.find((t) => t.name.startsWith('Ready for QA'))?.met, false);
});

// --------------------------------------------------------------------------
// A representative Asana PRD template, written as sample data.
//
// Its sections are BARE CAPITALS with no Markdown marker, so the only
// section terminator (`/^#{1,4}\s/`) never matched and the AC scan ran to
// the end of the ticket: 3 real criteria became 16, swallowing OUT OF SCOPE,
// EVIDENCE REQUIRED, SEQUENCING and SOURCE. Three of the false criteria were
// things the ticket explicitly said NOT to do, and a close would have
// demanded recorded results for all sixteen.
// --------------------------------------------------------------------------

const prdTicket = `DELIVERY SCOPE
Add approved acquisition-source filters to the admin analytics surface.

ACCEPTANCE CRITERIA
- [ ] The admin can compare funnel stages by source and totals reconcile exactly.
- [ ] Low-volume data is represented honestly and no raw click identifier is exposed.
- [ ] Staging evidence covers producer, persistence, API, UI and tenant isolation.

OUT OF SCOPE
- Opportunistic refactors, adjacent feature expansion.
- Rebuilding behavior already verified on current main.

EVIDENCE REQUIRED
- Link the merged PR or commit and identify the affected modules.

SEQUENCING / DEPENDENCIES
- This ticket blocks PRD-1002; the PRD remains open until it passes.
`;

test('a BARE CAPITALS heading ends the acceptance-criteria section', () => {
  const rt = readIt(prdTicket);
  assert.equal(rt.criteria.length, 3);
  assert.match(rt.criteria[2]!.text, /tenant isolation/);
});

test('OUT OF SCOPE items are never read as criteria', () => {
  const rt = readIt(prdTicket);
  const all = rt.criteria.map((c) => c.text).join(' | ');
  assert.ok(!/Opportunistic refactors/.test(all), 'out-of-scope leaked in');
  assert.ok(!/merged PR/.test(all), 'evidence-required leaked in');
  assert.ok(!/blocks PRD-1002/.test(all), 'sequencing leaked in');
});

test('"blocks PRD-1002" does not make the ticket itself blocked', () => {
  // The ticket blocks something else; nothing blocks it. The BLOCKED_SIGNALS
  // list matches "blocked by", not "blocks", and that distinction matters.
  const rt = readIt(prdTicket);
  assert.notEqual(bucketOf(rt).bucket, 'C');
});

test('an all-caps sentence is not mistaken for a section heading', () => {
  const rt = readIt('ACCEPTANCE CRITERIA\n- [ ] First criterion here.\nTHIS IS SHOUTED PROSE, NOT A HEADING, AND IT RUNS LONG.\n- [ ] Second criterion here.\n');
  assert.equal(rt.criteria.length, 2);
});

test('a mixed-case heading still ends the section', () => {
  const rt = readIt('ACCEPTANCE CRITERIA\n- [ ] Only this one.\n\n## Out of scope\n- Not a criterion.\n');
  assert.deepEqual(rt.criteria.map((c) => c.text), ['Only this one.']);
});

// --------------------------------------------------------------------------
// A "How to test" section written as PROSE, followed by "## Not done".
//
// parseNumbered only broke at a later heading once it had collected
// something, so a prose section never closed and the scan harvested the next
// section's bullets instead: two known LIMITATIONS were read as the ticket's
// test steps and attributed to the engineer's comment.
// --------------------------------------------------------------------------

const proseHowToTest = (): Ticket => ({
  id: 'T-2', url: 'u', title: 'Analytics by source',
  description: 'ACCEPTANCE CRITERIA\n- [ ] Totals reconcile by source.\n',
  comments: [{
    author: 'dev-a', at: '2026-11-12T18:30:00.000Z',
    body: '## How to test\nFollow the S3 handoff. For the analytics view: Website > Analytics, by source.\n\n## Not done\n- No privacy threshold applies to the Leads Source menu.\n- Physical phones: outstanding for QA.',
  }],
  attachments: [], section: 'Ready for QA', priority: 'High',
});

test('a "Not done" list is never harvested as test steps', () => {
  const rt = readTicket(proseHowToTest(), { prodToStaging: {}, prodHosts: [] });
  const text = rt.steps.map((s) => s.text).join(' | ');
  assert.ok(!/privacy threshold/i.test(text), 'a known limitation became a step');
  assert.ok(!/physical phones/i.test(text), 'a known limitation became a step');
});

test('steps fall back to the ACs, honestly labelled, when none are authored', () => {
  const rt = readTicket(proseHowToTest(), { prodToStaging: {}, prodHosts: [] });
  assert.equal(rt.stepSource, 'derived_from_ac');
  assert.equal(rt.steps.length, 1);
  assert.match(rt.steps[0]!.src, /derived from acceptance criteria/);
});

// --------------------------------------------------------------------------
// Evidence must be a FILE, not a filename.
//
// The gate was fooled in exactly this way: an outcome named screenshots
// lifted from a developer's comment, claimed PASS on two ACs, and was
// written into a paste-ready Asana comment. No such files existed and
// nobody had run anything. Checking a result is *recorded* is not the same
// as checking something was *run*.
// --------------------------------------------------------------------------

test('a passed AC citing a nonexistent file is refused', () => {
  const o: TicketOutcome = {
    ticketId: 'T-9', url: 'u', title: 't', disposition: 'PASS',
    acResults: [{ ac: 'AC-1', status: 'passed', evidence: ['does-not-exist.png'] }],
    closedAt: '2026-11-16T00:00:00.000Z',
  };
  const probs = validateOutcome(o, '/tmp/definitely-not-here-9f3a');
  assert.equal(probs.length, 1);
  assert.match(probs[0]!.problem, /does not exist/);
  assert.match(probs[0]!.problem, /A filename is not evidence/);
});

test('a passed AC with no evidence at all is refused', () => {
  const o: TicketOutcome = {
    ticketId: 'T-9', url: 'u', title: 't', disposition: 'PASS',
    acResults: [{ ac: 'AC-1', status: 'passed', evidence: [] }],
    closedAt: '2026-11-16T00:00:00.000Z',
  };
  assert.match(validateOutcome(o)[0]!.problem, /no evidence/);
});

test('a failed AC also needs evidence — a FAIL is a claim too', () => {
  const o: TicketOutcome = {
    ticketId: 'T-9', url: 'u', title: 't', disposition: 'FAIL', severity: 'high',
    acResults: [{ ac: 'AC-1', status: 'failed', evidence: [] }],
    closedAt: '2026-11-16T00:00:00.000Z',
  };
  assert.ok(validateOutcome(o).some((p) => /no evidence/.test(p.problem)));
});

test('a blocked or not-run AC needs no evidence', () => {
  const o: TicketOutcome = {
    ticketId: 'T-9', url: 'u', title: 't', disposition: 'BLOCKED',
    blockedOwner: 'Dev A', unblockAsk: 'share the API response',
    acResults: [
      { ac: 'AC-1', status: 'blocked', evidence: [] },
      { ac: 'AC-2', status: 'not_run', evidence: [] },
    ],
    closedAt: '2026-11-16T00:00:00.000Z',
  };
  assert.deepEqual(validateOutcome(o, '/tmp/nope-7c1b'), []);
});

test('an http(s) evidence link is not checked against the filesystem', () => {
  const o: TicketOutcome = {
    ticketId: 'T-9', url: 'u', title: 't', disposition: 'PASS',
    acResults: [{ ac: 'AC-1', status: 'passed', evidence: ['https://example.invalid/run/1'] }],
    closedAt: '2026-11-16T00:00:00.000Z',
  };
  assert.deepEqual(validateOutcome(o, '/tmp/nope-7c1b'), []);
});

// --------------------------------------------------------------------------
// The developer-evidence rule.
//
// QA tests everything QA can reach. A criterion genuinely outside QA's reach
// (a database row, a queue, a migration, a provider webhook) may close on the
// developer's evidence already on the ticket — but it is recorded as
// `dev_evidence`, never as `passed`, and it must carry BOTH the reason QA
// cannot test it AND a citation. Otherwise the status is just a quieter way
// of passing something nobody checked.
// --------------------------------------------------------------------------

const devEvidenceOutcome = (over: Partial<TicketOutcome['acResults'][number]> = {}): TicketOutcome => ({
  ticketId: 'T-DE', url: 'u', title: 't', disposition: 'PASS',
  closedAt: '2026-11-16T00:00:00.000Z',
  acResults: [
    { ac: 'AC-1', status: 'passed', note: 'seen in the UI', evidence: ['shot.png'] },
    {
      ac: 'AC-2', status: 'dev_evidence', evidence: [],
      qaCannotTestBecause: 'The persistence layer is not reachable from the coach portal.',
      devEvidence: "Dev A's 15 Nov comment: real-database tests 26/26 (by-source and ingest).",
      ...over,
    },
  ],
});

test('a dev_evidence criterion does NOT block a PASS', () => {
  assert.deepEqual(validateOutcome(devEvidenceOutcome()), []);
});

test('dev_evidence without a reason is refused', () => {
  const probs = validateOutcome(devEvidenceOutcome({ qaCannotTestBecause: '   ' }));
  assert.ok(probs.some((p) => /does not say why QA cannot test it/.test(p.problem)));
});

test('dev_evidence without a citation is refused', () => {
  const probs = validateOutcome(devEvidenceOutcome({ devEvidence: '' }));
  assert.ok(probs.some((p) => /cites none/.test(p.problem)));
});

test('dev_evidence needs no evidence file of its own', () => {
  // The artifact belongs to the developer, not to QA, so the file-existence
  // check must not fire on the dev_evidence criterion. (AC-1 is dropped here
  // so the assertion isolates AC-2: a QA `passed` row legitimately DOES need
  // a real file, which is a different rule, covered by its own test.)
  const o = devEvidenceOutcome();
  o.acResults = o.acResults.filter((a) => a.ac === 'AC-2');
  const probs = validateOutcome(o, '/tmp/nope-4a2c');
  assert.deepEqual(probs, [], 'dev_evidence must not be asked for a QA artifact');
});

test('not_run still blocks a PASS — dev_evidence is not a loophole', () => {
  const o = devEvidenceOutcome();
  o.acResults.push({ ac: 'AC-3', status: 'not_run', evidence: [] });
  assert.ok(validateOutcome(o).some((p) => /never run/.test(p.problem)));
});

test('the comment never calls developer evidence "Passed"', () => {
  const c = qaComment(devEvidenceOutcome());
  assert.match(c, /AC-1[\s\S]*Passed \(verified by QA\)/);
  assert.match(c, /Accepted on developer evidence — not verified by QA/);
  assert.ok(!/AC-2[\s\S]*Result: Passed$/m.test(c), 'AC-2 must not read as a plain pass');
});

test('the comment states the split in its first lines, and cites the source', () => {
  const c = qaComment(devEvidenceOutcome());
  assert.match(c, /1 of 2 criteria verified by QA/);
  assert.match(c, /1 accepted on developer evidence/);
  assert.match(c, /QA cannot test this: The persistence layer/);
  assert.match(c, /Developer evidence: Dev A's 15 Nov comment/);
});

test('a fully QA-verified comment says nothing about developer evidence', () => {
  const clean: TicketOutcome = {
    ticketId: 'T-OK', url: 'u', title: 't', disposition: 'PASS',
    acResults: [{ ac: 'AC-1', status: 'passed', evidence: ['a.png'] }],
    closedAt: '2026-11-16T00:00:00.000Z',
  };
  const c = qaComment(clean);
  assert.ok(!/developer evidence/i.test(c));
});

test('the weekly report counts tickets that leaned on developer evidence', () => {
  const rep = weeklyReport({
    product: 'P', weekOf: '2026-11-16', readyForQaStart: 1,
    outcomes: [devEvidenceOutcome()], stillOpen: 0,
    automation: { automated: 0, totalRegression: 0, pct: 0 },
  });
  assert.equal(rep.passed, 1);
  assert.equal(rep.onDevEvidence, 1);
});
