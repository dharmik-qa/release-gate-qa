import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyProdReference, extractUrls } from '../core/safety/prodReference.ts';

const stagingFor = (u: string) => u.replace('app.live.com', 'staging.live.com');

test('production-specific language marks the ticket NOT RUN', () => {
  const v = classifyProdReference({
    ticketText: 'This only happens on production. Customer reported it at https://app.live.com/orders with real customer data.',
    prodUrl: 'https://app.live.com/orders',
    stagingEquivalent: stagingFor,
  });
  assert.equal(v.kind, 'production_specific');
  assert.equal(v.action.do, 'mark_not_run');
});

test('a URL that just names the product routes to staging', () => {
  const v = classifyProdReference({
    ticketText: 'Update the header on the site at https://app.live.com/home so it matches the new design.',
    prodUrl: 'https://app.live.com/home',
    stagingEquivalent: stagingFor,
  });
  assert.equal(v.kind, 'product_reference');
  assert.equal(v.action.do, 'test_staging_equivalent');
  if (v.action.do === 'test_staging_equivalent') {
    assert.equal(v.action.stagingUrl, 'https://staging.live.com/home');
  }
});

test('parity wording is recognised', () => {
  const v = classifyProdReference({
    ticketText: 'Staging behaves differently from production at https://app.live.com/x — check parity.',
    prodUrl: 'https://app.live.com/x',
    stagingEquivalent: stagingFor,
  });
  assert.equal(v.kind, 'parity_comparison');
});

test('ambiguous references ask rather than guess', () => {
  const v = classifyProdReference({
    ticketText: 'See https://app.live.com/thing',
    prodUrl: 'https://app.live.com/thing',
    stagingEquivalent: stagingFor,
  });
  assert.equal(v.kind, 'ambiguous');
  assert.equal(v.action.do, 'ask');
});

test('urls are extracted and de-duplicated', () => {
  const u = extractUrls('see https://a.com/x and https://a.com/x plus https://b.com/y.');
  assert.deepEqual(u.sort(), ['https://a.com/x', 'https://b.com/y']);
});

test('"match the live site" is a product reference, not a production-only bug', () => {
  const v = classifyProdReference({
    ticketText: 'Update the profile screen. Match the live site at https://app.live.com/profile for spacing.',
    prodUrl: 'https://app.live.com/profile',
    stagingEquivalent: stagingFor,
  });
  assert.equal(v.kind, 'product_reference');
  assert.equal(v.action.do, 'test_staging_equivalent');
});

test('a strong signal still wins over product-reference wording', () => {
  const v = classifyProdReference({
    ticketText: 'The site at https://app.live.com/x breaks, but only with real customer data in production.',
    prodUrl: 'https://app.live.com/x',
    stagingEquivalent: stagingFor,
  });
  assert.equal(v.kind, 'production_specific');
});
