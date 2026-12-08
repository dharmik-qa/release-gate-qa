import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyUrl, stripCredentials, isDestructivePath } from '../core/safety/environment.ts';
import { classifyAction } from '../core/safety/classifier.ts';
import { redact } from '../core/safety/redact.ts';

const policy = {
  stagingHosts: ['staging.example.com', '*.staging.example.com'],
  prodHosts: ['example.com', 'www.example.com'],
  lookOnlyHosts: ['partner.staging.example.com'],
  allowProdReadOnlyGet: true,
};

test('staging host is allowed', () => {
  assert.equal(classifyUrl('https://staging.example.com/dash', policy).kind, 'staging');
});

test('wildcard staging subdomain is allowed', () => {
  assert.equal(classifyUrl('https://api.staging.example.com/v1', policy).kind, 'staging');
});

test('prod GET is read-only, never plain staging', () => {
  const d = classifyUrl('https://example.com/pricing', policy, 'GET');
  assert.equal(d.kind, 'prod_readonly');
});

test('prod POST is denied', () => {
  const d = classifyUrl('https://example.com/api/users', policy, 'POST');
  assert.equal(d.kind, 'denied');
  assert.match(d.reason, /writes to prod are never permitted/);
});

test('prod destructive path is denied even on GET', () => {
  assert.equal(classifyUrl('https://example.com/account/delete', policy, 'GET').kind, 'denied');
});

test('prod is fully denied when read-only is off', () => {
  const strict = { ...policy, allowProdReadOnlyGet: false };
  assert.equal(classifyUrl('https://example.com/', strict, 'GET').kind, 'denied');
});

test('unknown host is denied by default', () => {
  assert.equal(classifyUrl('https://somewhere-else.net/', policy).kind, 'denied');
});

test('look-only host rejects mutations', () => {
  assert.equal(classifyUrl('https://partner.staging.example.com/x', policy, 'POST').kind, 'denied');
  assert.equal(classifyUrl('https://partner.staging.example.com/x', policy, 'GET').kind, 'staging');
});

test('credential headers are stripped', () => {
  const out = stripCredentials({ Authorization: 'Bearer x', Cookie: 'a=b', Accept: 'text/html' });
  assert.deepEqual(out, { Accept: 'text/html' });
});

test('destructive paths are recognised', () => {
  assert.ok(isDestructivePath('https://s.example.com/logout'));
  assert.ok(isDestructivePath('https://s.example.com/items/3/delete'));
  assert.ok(!isDestructivePath('https://s.example.com/items/3'));
});

test('destructive actions are classified', () => {
  assert.equal(classifyAction({ kind: 'click', target: 'Delete account' }).tier, 'destructive');
  assert.equal(classifyAction({ kind: 'click', target: 'Save draft' }).tier, 'reversible');
  assert.equal(classifyAction({ kind: 'navigate', target: '/dashboard' }).tier, 'safe');
  assert.equal(classifyAction({ kind: 'api', target: '/x', method: 'DELETE' }).tier, 'destructive');
});

test('secrets are redacted', () => {
  assert.match(redact('password: hunter2'), /\[REDACTED\]/);
  assert.match(redact('token sk_live_abcdefgh1234'), /\[REDACTED:stripe-key\]/);
  assert.match(redact('card 4242 4242 4242 4242'), /\[REDACTED:card\]/);
  assert.ok(!redact('Authorization: Bearer abc.def.ghi').includes('abc.def.ghi'));
});
