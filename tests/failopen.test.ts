/**
 * The gate must fail CLOSED.
 *
 * A release gate that answers READY when it has no evidence is worse than no
 * gate at all, because it launders an absence of findings into an absence of
 * problems. These tests cover the empty-set paths that produced exactly that:
 * a staging site that was down crawled "successfully" with zero modules, and
 * `[].every(...)` reported that all six directions were covered.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateCoverage } from '../core/testcasegen/synthesize.ts';
import type { AppMap } from '../core/testcasegen/appMap.ts';

const emptyMap = { modules: [], stats: { pages: 0 } } as unknown as AppMap;

test('zero modules is never complete coverage', () => {
  const r = validateCoverage(emptyMap, []);
  assert.equal(r.complete, false, 'an empty crawl must not report complete coverage');
});

test('modules with zero cases are never complete coverage', () => {
  const map = {
    modules: [{ name: 'Home', pages: [] }],
    stats: { pages: 1 },
  } as unknown as AppMap;
  const r = validateCoverage(map, []);
  assert.equal(r.complete, false, 'a module with no cases cannot be fully covered');
});

test('a real module missing a direction is still caught', () => {
  const map = {
    modules: [{ name: 'Home', pages: [] }],
    stats: { pages: 1 },
  } as unknown as AppMap;
  const cases = [
    { module: 'Home', direction: 'happy' },
    { module: 'Home', direction: 'negative' },
  ] as unknown as Parameters<typeof validateCoverage>[1];
  const r = validateCoverage(map, cases);
  assert.equal(r.complete, false);
  assert.ok(r.byModule[0]!.missing.length > 0, 'missing directions must be reported');
});
