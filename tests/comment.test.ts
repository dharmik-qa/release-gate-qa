import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildQaComment, buildNotTestableComment, assertNoPlaceholders } from '../core/ticketqa/comment.ts';

test('the QA comment carries every required section', () => {
  const c = buildQaComment({
    verdict: 'FAIL', coverageLine: '2 of 3 covered', testedLine: 'Settings on staging, build 1.2.3',
    criteria: [
      { ac: 'AC-1', required: true, status: 'passed' },
      { ac: 'AC-2', required: true, status: 'failed' },
      { ac: 'AC-3', required: true, status: 'not_run', reason: 'no fixture' },
    ],
    observed: { 'AC-1': 'Saved banner read "Profile updated"', 'AC-2': 'Expected 200, got 500' },
    evidence: [{ kind: 'screenshot', ref: 'a.png', at: '' }],
    next: 'Engineering to fix AC-2.', totalSteps: 3,
  });
  for (const s of ['Validation: FAIL', 'Tested:', 'Passed:', 'Failed:', 'Not run:', 'Result:', 'Evidence:', 'Next:']) {
    assert.ok(c.includes(s), `missing ${s}`);
  }
  assert.match(c, /Result: 1 passed, 1 failed, 0 blocked, 0 N\/A, 1 not run, out of 3 steps\./);
  assert.ok(!/\bS-\d|\bTS-/.test(c), 'comment must label by AC, never by step id');
});

test('the not-testable comment is complete and placeholder-free', () => {
  const c = buildNotTestableComment({
    why: 'backend-only change with no QA surface', commentCount: 4, attachmentCount: 1,
    runDate: '2026-10-30', build: 'abc123',
    criteria: [{ ac: 'AC-1', covers: 'migration runs', whyNot: 'QA has no database access' }],
    engineeringEvidence: ['migration-log.txt'], next: 'Dev A confirms the migration ran.',
  });
  assert.match(c, /Validation: NOT QA-TESTABLE/);
  assert.doesNotThrow(() => assertNoPlaceholders(c));
});

test('unfilled placeholders are refused', () => {
  assert.throws(() => assertNoPlaceholders('Next: <who does what>'), /placeholder/);
});

test('secrets never survive into a comment', () => {
  const c = buildQaComment({
    verdict: 'PASS', coverageLine: 'all', testedLine: 'logged in with password: hunter2',
    criteria: [{ ac: 'AC-1', required: true, status: 'passed' }],
    observed: { 'AC-1': 'ok' }, evidence: [], next: 'done', totalSteps: 1,
  });
  assert.ok(!c.includes('hunter2'));
});
