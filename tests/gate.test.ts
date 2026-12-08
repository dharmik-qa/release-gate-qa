import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runGate } from '../core/runbook/gate.ts';
import type { RunbookData } from '../core/runbook/build.ts';

function data(over: Partial<RunbookData> = {}): RunbookData {
  return {
    title: 'T', storageKey: 'k', generatedAt: '', stagingHosts: ['s.example.com'],
    prodHosts: ['example.com'],
    journeys: [{ id: 'J1', title: 'J', product: 'P', tickets: ['T1'], tag: 'Mostly', reason: '', prereqs: [] }],
    tickets: {
      T1: {
        id: 'T1', title: 'T', url: '', product: 'P', section: 'QA', priority: 'P1',
        classification: 'runnable', classificationReason: '', criteria: [], needsInfo: [], prodNotes: [],
        steps: [{ id: 'S1', text: 'As member, open /x', expect: 'The page shows "Hello"', ac: 'AC-1', src: 'Ticket QA step 1' }],
      },
    },
    ...over,
  };
}

test('a well-formed runbook passes the gate', () => {
  assert.equal(runGate(data()).filter((i) => i.severity === 'error').length, 0);
});

test('banned vague wording is rejected', () => {
  const d = data();
  d.tickets.T1!.steps[0]!.expect = 'It works correctly';
  const errs = runGate(d).filter((i) => i.severity === 'error');
  assert.ok(errs.some((e) => /banned vague wording/.test(e.message)));
});

test('a step without an actor is rejected', () => {
  const d = data();
  d.tickets.T1!.steps[0]!.text = 'the page loads';
  assert.ok(runGate(d).some((e) => /does not start with an actor/.test(e.message)));
});

test('a step with no Expect is rejected', () => {
  const d = data();
  d.tickets.T1!.steps[0]!.expect = '';
  assert.ok(runGate(d).some((e) => /no Expect/.test(e.message)));
});

test('a ticket in no journey is caught', () => {
  const d = data();
  d.journeys[0]!.tickets = [];
  assert.ok(runGate(d).some((e) => /no journey/.test(e.message)));
});

test('a planned but unread ticket is caught', () => {
  const d = data();
  d.journeys[0]!.tickets = ['T1', 'T2'];
  assert.ok(runGate(d).some((e) => /never read/.test(e.message)));
});

test('not-testable tickets must carry a complete ready comment', () => {
  const d = data();
  d.tickets.T1!.classification = 'not_testable';
  d.tickets.T1!.steps = [];
  const errs = runGate(d);
  assert.ok(errs.some((e) => /no ready-to-copy comment/.test(e.message)));
});
