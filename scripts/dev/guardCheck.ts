import { SafetyGuard } from '../../core/safety/guard.ts';
import { AuditTrail } from '../../core/safety/audit.ts';

async function main() {
  const guard = new SafetyGuard({
    policy: { stagingHosts: ['127.0.0.1'], prodHosts: ['app.example.com'], lookOnlyHosts: [], allowProdReadOnlyGet: true },
    audit: new AuditTrail('.audit/runtime-test.ndjson'),
    rateLimitPerMinute: 100, killSwitchAfter5xx: 5, destructiveApproved: false, runId: 'test-run',
  });

  try { await guard.fetch('https://app.example.com/api/x', { method: 'POST' }); console.log('FAIL: prod POST allowed'); }
  catch (e) { console.log('prod POST          ->', (e as Error).name); }

  try { await guard.fetch('https://evil.net/'); console.log('FAIL: unknown host allowed'); }
  catch (e) { console.log('unknown host       ->', (e as Error).name); }

  try { guard.checkAction({ kind: 'click', target: 'Delete account' }); console.log('FAIL: destructive allowed'); }
  catch (e) { console.log('destructive click  ->', (e as Error).name); }

  try { guard.checkNavigation('http://127.0.0.1:4599/logout'); console.log('FAIL: logout allowed'); }
  catch (e) { console.log('logout navigation  ->', (e as Error).name); }

  const r = await guard.fetch('http://127.0.0.1:4599/');
  console.log('staging GET        ->', r.status);

  const pr = await guard.fetch('https://example.com/', {
    headers: { Authorization: 'Bearer secret-token', Accept: 'text/html' },
  }).catch((e) => e as Error);
  console.log('unlisted prod host ->', pr instanceof Error ? pr.name : 'allowed');
}
main();
