import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readTicket, type Ticket } from '../core/ticketqa/ticket.ts';

const opts = { prodToStaging: { 'app.live.com': 'staging.live.com' }, prodHosts: ['app.live.com'] };

function tk(over: Partial<Ticket> = {}): Ticket {
  return {
    id: 'T1', url: 'https://tracker/T1', title: 'Add export button',
    description: '', comments: [], attachments: [], section: 'Ready for QA', ...over,
  };
}

test('steps come from the ticket QA section, in its order and words', () => {
  const r = readTicket(tk({
    description: '## QA\n1. Open the Reports page\n2. Click Export and the file should download as CSV',
  }), opts);
  assert.equal(r.stepSource, 'ticket_qa_section');
  assert.equal(r.steps.length, 2);
  assert.match(r.steps[0]!.src, /Ticket QA step 1/);
  assert.match(r.steps[1]!.expect, /download as CSV/);
});

test('the latest engineer comment wins when the ticket has no QA section', () => {
  const r = readTicket(tk({
    comments: [
      { author: 'A', at: '2026-01-01', body: 'How to test\n1. Old path' },
      { author: 'B', at: '2026-02-01', body: 'How to test\n1. Open /new and it should show the banner' },
    ],
  }), opts);
  assert.equal(r.stepSource, 'engineer_comment');
  assert.match(r.steps[0]!.text, /\/new/);
  assert.match(r.steps[0]!.src, /B comment/);
});

test('acceptance criteria are used only as a last resort, and labelled derived', () => {
  const r = readTicket(tk({ description: '## Acceptance Criteria\n- The button must be visible' }), opts);
  assert.equal(r.stepSource, 'derived_from_ac');
  assert.match(r.steps[0]!.src, /derived/);
});

test('steps are never written from the title alone', () => {
  const r = readTicket(tk({ description: 'Some prose with no steps and no criteria.' }), opts);
  assert.equal(r.steps.length, 0);
  assert.equal(r.stepSource, 'none');
});

test('a ticket naming a screen is partly testable, never not-testable', () => {
  const r = readTicket(tk({ description: 'Internal refactor, no UI change. The settings page should still render.' }), opts);
  assert.equal(r.classification, 'partly');
});

test('a genuine backend-only ticket is not-testable', () => {
  const r = readTicket(tk({ description: 'Dependency bump only. Internal refactor, no user-facing change.' }), opts);
  assert.equal(r.classification, 'not_testable');
});

test('a production URL that names the product routes to staging', () => {
  const r = readTicket(tk({
    description: '## QA\n1. Open the site at https://app.live.com/reports and the table should render',
  }), opts);
  assert.equal(r.prodRefs.length, 1);
  assert.equal(r.prodRefs[0]!.action.do, 'test_staging_equivalent');
});

test('a production-only bug is marked NOT RUN', () => {
  const r = readTicket(tk({
    description: 'Only happens on production with real customer data: https://app.live.com/orders',
  }), opts);
  assert.equal(r.prodRefs[0]!.action.do, 'mark_not_run');
});

test('a claimed attachment that is absent becomes a needs-info question', () => {
  const r = readTicket(tk({
    description: '## QA\n1. Open /x and it should match the screenshot',
    comments: [{ author: 'A', at: '2026-01-01', body: 'Evidence attached.' }],
  }), opts);
  assert.ok(r.needsInfo.some((q) => /no file is on the card/.test(q)));
});

test('not-deployed tickets need an answer before running', () => {
  const r = readTicket(tk({ description: 'Not yet deployed.\n## QA\n1. Open /x and it should load' }), opts);
  assert.equal(r.classification, 'needs_answer');
  assert.ok(r.needsInfo.some((q) => /Which build/.test(q)));
});

test('every comment is read, not just the latest', () => {
  const r = readTicket(tk({
    description: '## QA\n1. Open /x and it should load',
    comments: [
      { author: 'A', at: '2026-01-01', body: 'See https://app.live.com/only-on-prod — only happens on production.' },
      { author: 'B', at: '2026-02-01', body: 'ack' },
    ],
  }), opts);
  assert.ok(r.prodRefs.length > 0, 'prod URL buried mid-thread must still be found');
});
