import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ticketVerdict, releaseVerdict, countCoverage, reconcileFlake } from '../core/ticketqa/verdict.ts';
import type { Finding, CaseResult } from '../core/contracts/index.ts';

test('a confirmed failure makes the ticket FAIL even with not-run checks', () => {
  const v = ticketVerdict([
    { ac: 'AC-1', required: true, status: 'passed' },
    { ac: 'AC-2', required: true, status: 'failed' },
    { ac: 'AC-3', required: true, status: 'not_run', reason: 'no fixture' },
  ]);
  assert.equal(v.verdict, 'FAIL');
});

test('an unexecuted required criterion makes it INCOMPLETE, not PASS', () => {
  const v = ticketVerdict([
    { ac: 'AC-1', required: true, status: 'passed' },
    { ac: 'AC-2', required: true, status: 'not_run', reason: 'no test account' },
  ]);
  assert.equal(v.verdict, 'INCOMPLETE');
});

test('PASS needs every applicable required criterion to pass', () => {
  const v = ticketVerdict([
    { ac: 'AC-1', required: true, status: 'passed' },
    { ac: 'AC-2', required: true, status: 'passed' },
    { ac: 'AC-3', required: false, status: 'not_run' },
    { ac: 'AC-4', required: true, status: 'na' },
  ]);
  assert.equal(v.verdict, 'PASS');
});

test('no required criteria is INCOMPLETE, never PASS', () => {
  assert.equal(ticketVerdict([]).verdict, 'INCOMPLETE');
});

test('coverage counts exclude N/A from applicable', () => {
  const c = countCoverage([
    { ac: '1', required: true, status: 'passed' },
    { ac: '2', required: true, status: 'na' },
    { ac: '3', required: true, status: 'blocked' },
  ]);
  assert.equal(c.applicable, 2);
  assert.equal(c.na, 1);
});

const stopper: Finding = {
  id: 'F1', title: 'Auth bypass', severity: 'critical', priority: 'P1', verdict: 'CONFIRMED',
  module: 'auth', description: '', reproSteps: [], expected: '', actual: '',
  reproducibility: '1/1', evidence: [], userImpact: '', retestCases: [],
};

test('a confirmed critical finding blocks the release', () => {
  const r = releaseVerdict([{ id: 'T1', verdict: 'PASS' }], [stopper]);
  assert.equal(r.verdict, 'NOT_READY');
});

test('incomplete tickets yield INSUFFICIENT EVIDENCE, not READY', () => {
  const r = releaseVerdict([{ id: 'T1', verdict: 'INCOMPLETE' }], []);
  assert.equal(r.verdict, 'INSUFFICIENT_EVIDENCE');
});

test('nothing tested is never READY', () => {
  assert.equal(releaseVerdict([], []).verdict, 'INSUFFICIENT_EVIDENCE');
});

test('all passing with no stoppers is READY', () => {
  assert.equal(releaseVerdict([{ id: 'T1', verdict: 'PASS' }], []).verdict, 'READY');
});

test('a retry that passes does not erase the first failure', () => {
  const base = { caseId: 'C1', evidence: [], startedAt: '', endedAt: '', durationMs: 1 };
  const first: CaseResult = { ...base, status: 'failed', reason: 'boom' };
  const retry: CaseResult = { ...base, status: 'passed' };
  const r = reconcileFlake(first, retry);
  assert.equal(r.status, 'failed');
  assert.match(r.reason!, /Intermittent/);
});
