import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildAppMap } from '../core/testcasegen/appMap.ts';
import { synthesize, validateCoverage, DIRECTIONS } from '../core/testcasegen/synthesize.ts';
import { toBrowserStackCsv } from '../core/testcasegen/export.ts';
import type { CrawlResult } from '../core/discovery/crawler.ts';

const crawls: CrawlResult[] = [
  {
    persona: 'member', startedAt: '', endedAt: '', blocked: [], skipped: [],
    pages: [{
      url: 'https://s.example.com/settings', path: '/settings', title: 'Settings',
      status: 'ok', headings: ['Settings'], links: [], hasTestIds: true,
      forms: [{
        name: 'profile', selector: '#profile', action: '/api/profile', method: 'POST',
        submitLabel: 'Save',
        fields: [
          { name: 'email', type: 'email', required: true, label: 'Email', locator: '[name="email"]' },
          { name: 'bio', type: 'text', required: false, label: 'Bio', locator: '[name="bio"]' },
        ],
      }],
      actions: [{ label: 'Save', role: 'button', locator: '#save', href: null }],
    }],
  },
  {
    persona: 'viewer', startedAt: '', endedAt: '',
    blocked: [{ url: 'https://s.example.com/settings', reason: '403' }],
    skipped: [], pages: [],
  },
];

test('app map derives modules from real crawl data', () => {
  const m = buildAppMap('x', 'https://s.example.com', crawls);
  assert.equal(m.modules.length, 1);
  assert.equal(m.modules[0]!.prefix, '/settings');
  assert.deepEqual(m.modules[0]!.reachableBy, ['member']);
  assert.deepEqual(m.modules[0]!.blockedFor, ['viewer']);
});

test('all six directions are generated for every module', () => {
  const m = buildAppMap('x', 'https://s.example.com', crawls);
  const cases = synthesize(m);
  const cov = validateCoverage(m, cases);
  assert.equal(cov.complete, true, `missing: ${JSON.stringify(cov.byModule)}`);
  for (const d of DIRECTIONS) {
    assert.ok(cases.some((c) => c.direction === d), `no case for ${d}`);
  }
});

test('every case cites where it came from', () => {
  const m = buildAppMap('x', 'https://s.example.com', crawls);
  for (const c of synthesize(m)) {
    assert.ok(c.derivedFrom.length > 0, `${c.id} has no derivedFrom`);
    for (const s of c.steps) assert.ok(s.src.length > 0, `${s.id} has no src`);
  }
});

test('an observed refusal becomes a role-boundary case', () => {
  const m = buildAppMap('x', 'https://s.example.com', crawls);
  const rb = synthesize(m).filter((c) => c.direction === 'role_boundary');
  assert.ok(rb.some((c) => c.personas.includes('viewer')));
});

test('csv export escapes quotes and newlines', () => {
  const m = buildAppMap('x', 'https://s.example.com', crawls);
  const csv = toBrowserStackCsv(synthesize(m), 'Prod');
  assert.match(csv.split('\n')[0]!, /^Title,Folder Path/);
  assert.ok(csv.includes('"'));
});

test('IDOR cases are never built on the anonymous persona', () => {
  const withAnon: CrawlResult[] = [
    { persona: 'anonymous', startedAt: '', endedAt: '', blocked: [], skipped: [],
      pages: [{ url: 'https://s.example.com/x', path: '/x', title: 'X', status: 'ok',
        headings: [], links: [], hasTestIds: false, forms: [], actions: [] }] },
    { persona: 'member', startedAt: '', endedAt: '', blocked: [], skipped: [],
      pages: [{ url: 'https://s.example.com/x', path: '/x', title: 'X', status: 'ok',
        headings: [], links: [], hasTestIds: false, forms: [], actions: [] }] },
  ];
  const m = buildAppMap('x', 'https://s.example.com', withAnon);
  const idor = synthesize(m).filter((c) => c.tags.includes('idor'));
  for (const c of idor) {
    assert.ok(!c.personas.includes('anonymous'), `${c.id} builds IDOR on anonymous`);
  }
});

test('a form-less module still gets negative-path coverage', () => {
  const bare: CrawlResult[] = [{
    persona: 'member', startedAt: '', endedAt: '', blocked: [], skipped: [],
    pages: [{ url: 'https://s.example.com/about', path: '/about', title: 'About',
      status: 'ok', headings: ['About'], links: [], hasTestIds: false, forms: [], actions: [] }],
  }];
  const m = buildAppMap('x', 'https://s.example.com', bare);
  const cov = validateCoverage(m, synthesize(m));
  assert.equal(cov.complete, true, JSON.stringify(cov.byModule));
});
