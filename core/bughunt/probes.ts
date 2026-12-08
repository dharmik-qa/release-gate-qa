/**
 * Read-only security probes.
 *
 * Every finding is CONFIRMED (a real HTTP response backs it, quoted),
 * LIKELY (a real signal needing human judgement), or NOT_CONFIRMED.
 * Nothing is asserted without evidence.
 *
 * These catch common misconfigurations. They are a fast first pass, not a
 * penetration test — business-logic flaws (IDOR chains, auth-bypass
 * sequences, SSRF) need `methodology/bughunt/`.
 */

import type { Finding, Verdict } from '../contracts/index.ts';
import type { SafetyGuard } from '../safety/guard.ts';
import { redact } from '../safety/redact.ts';

let n = 0;
const fid = () => `SEC-${String(++n).padStart(3, '0')}`;

function headerLines(h: Headers): string {
  const out: string[] = [];
  h.forEach((v, k) => out.push(`${k}: ${v}`));
  return out.join('\n');
}

const REQUIRED_HEADERS: Array<[string, string]> = [
  ['content-security-policy', 'controls which scripts may run — absent means XSS has no second line of defence'],
  ['strict-transport-security', 'forces HTTPS — absent allows an SSL-strip downgrade'],
  ['x-content-type-options', 'stops MIME sniffing'],
  ['x-frame-options', 'stops clickjacking via framing (or use CSP frame-ancestors)'],
  ['referrer-policy', 'stops full URLs leaking to third parties'],
];

export async function probeSecurityHeaders(guard: SafetyGuard, baseUrl: string): Promise<Finding[]> {
  const res = await guard.fetch(baseUrl);
  const missing = REQUIRED_HEADERS.filter(([h]) => !res.headers.get(h));
  const csp = res.headers.get('content-security-policy');
  const out: Finding[] = [];

  if (missing.length) {
    out.push({
      id: fid(),
      title: `Missing security headers: ${missing.map(([h]) => h).join(', ')}`,
      severity: missing.length >= 3 ? 'medium' : 'low',
      priority: 'P3',
      verdict: 'CONFIRMED',
      module: 'platform',
      description: missing.map(([h, why]) => `\`${h}\` — ${why}`).join('\n'),
      reproSteps: [`curl -sI ${baseUrl}`],
      expected: `Response carries ${missing.map(([h]) => h).join(', ')}`,
      actual: `Those headers are absent. Status ${res.status}.`,
      reproducibility: '1/1',
      evidence: [{
        kind: 'http', ref: baseUrl, at: new Date().toISOString(),
        detail: redact(`HTTP ${res.status}\n` + headerLines(res.headers)),
      }],
      userImpact: 'Weakens defence-in-depth; raises the impact of any XSS or MITM.',
      fixDirection: 'Set the headers at the edge (CDN or reverse proxy) so every route inherits them.',
      retestCases: ['re-run probe_security_headers'],
    });
  }

  if (csp && /unsafe-inline|unsafe-eval|\*/.test(csp)) {
    out.push({
      id: fid(),
      title: 'Content-Security-Policy contains an unsafe directive',
      severity: 'medium',
      priority: 'P3',
      verdict: 'CONFIRMED',
      module: 'platform',
      description: 'The CSP allows inline script, eval, or a wildcard source, which largely negates it.',
      reproSteps: [`curl -sI ${baseUrl} | grep -i content-security-policy`],
      expected: 'CSP without unsafe-inline, unsafe-eval or wildcard sources',
      actual: `CSP: ${csp}`,
      reproducibility: '1/1',
      evidence: [{ kind: 'http', ref: baseUrl, at: new Date().toISOString(), detail: redact(csp) }],
      userImpact: 'An injected script would execute despite the CSP being present.',
      fixDirection: 'Move to nonce- or hash-based script allowlisting.',
      retestCases: ['re-run probe_security_headers'],
    });
  }
  return out;
}

export async function probeCors(guard: SafetyGuard, baseUrl: string): Promise<Finding[]> {
  const evil = 'https://evil.example.com';
  const res = await guard.fetch(baseUrl, { headers: { Origin: evil } });
  const allow = res.headers.get('access-control-allow-origin');
  const creds = res.headers.get('access-control-allow-credentials');
  if (!allow) return [];

  const reflected = allow === evil;
  const wildcardWithCreds = allow === '*' && creds === 'true';
  if (!reflected && !wildcardWithCreds) return [];

  const verdict: Verdict = reflected && creds === 'true' ? 'CONFIRMED' : 'LIKELY';
  return [{
    id: fid(),
    title: reflected
      ? 'CORS reflects an arbitrary Origin'
      : 'CORS allows a wildcard origin with credentials',
    severity: creds === 'true' ? 'high' : 'medium',
    priority: creds === 'true' ? 'P1' : 'P3',
    verdict,
    module: 'platform',
    description:
      `The server answered a request carrying \`Origin: ${evil}\` with ` +
      `\`Access-Control-Allow-Origin: ${allow}\`` +
      (creds === 'true' ? ' and `Access-Control-Allow-Credentials: true`.' : '.') +
      (creds === 'true'
        ? ' Any origin can therefore read authenticated responses from this endpoint.'
        : ' Credentials are not allowed, so impact is limited to unauthenticated data.'),
    reproSteps: [`curl -s -H "Origin: ${evil}" -I ${baseUrl}`],
    expected: 'The Origin is not reflected, or credentials are disallowed',
    actual: `Access-Control-Allow-Origin: ${allow}; Access-Control-Allow-Credentials: ${creds ?? 'unset'}`,
    reproducibility: '1/1',
    evidence: [{
      kind: 'http', ref: baseUrl, at: new Date().toISOString(),
      detail: redact(`Origin: ${evil}\n-> ${res.status}\nACAO: ${allow}\nACAC: ${creds}`),
    }],
    userImpact: creds === 'true'
      ? 'A malicious page could read a signed-in user\'s data cross-origin.'
      : 'Unauthenticated responses are readable cross-origin.',
    fixDirection: 'Allowlist specific origins; never reflect the request Origin when credentials are enabled.',
    retestCases: ['re-run probe_cors'],
  }];
}

export function probeJwt(token: string): Finding[] {
  const parts = token.split('.');
  if (parts.length !== 3) return [];
  const out: Finding[] = [];
  const dec = (s: string) => {
    try { return JSON.parse(Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')); }
    catch { return null; }
  };
  const header = dec(parts[0]!) as { alg?: string } | null;
  const payload = dec(parts[1]!) as Record<string, unknown> | null;

  if (header?.alg && /^none$/i.test(header.alg)) {
    out.push(mkJwt('JWT accepts alg=none', 'critical', 'P1', 'CONFIRMED',
      'The token header declares `alg: none`, meaning the signature is not verified.',
      'A signed algorithm such as RS256 or HS256', `alg: ${header.alg}`,
      'Anyone can mint a token for any user — full authentication bypass.'));
  }
  if (payload && payload['exp'] === undefined) {
    out.push(mkJwt('JWT has no exp claim', 'high', 'P2', 'CONFIRMED',
      'The payload carries no `exp`, so the token never expires.',
      'An `exp` claim bounding the token lifetime', 'no exp claim present',
      'A leaked token stays valid forever; logout cannot truly revoke it.'));
  }
  if (payload) {
    const sensitive = Object.keys(payload).filter((k) =>
      /password|secret|ssn|card|cvv|token|private/i.test(k));
    if (sensitive.length) {
      out.push(mkJwt(`JWT payload carries sensitive claims: ${sensitive.join(', ')}`, 'medium', 'P2', 'CONFIRMED',
        'JWT payloads are base64, not encrypted — anyone holding the token can read these.',
        'Only non-sensitive identifiers in the payload', `claims: ${sensitive.join(', ')}`,
        'Sensitive values are readable by anyone who obtains the token.'));
    }
  }
  return out;
}

function mkJwt(
  title: string, severity: Finding['severity'], priority: Finding['priority'],
  verdict: Verdict, description: string, expected: string, actual: string, userImpact: string,
): Finding {
  return {
    id: fid(), title, severity, priority, verdict, module: 'auth',
    description, reproSteps: ['Decode the JWT header and payload (base64url)'],
    expected, actual, reproducibility: '1/1',
    evidence: [{ kind: 'note', ref: 'jwt-structure', at: new Date().toISOString(), detail: redact(actual) }],
    userImpact, fixDirection: 'Verify the algorithm server-side against an allowlist; set a short exp; keep payloads non-sensitive.',
    retestCases: ['re-run probe_jwt'],
  };
}

export async function probeOpenRedirect(guard: SafetyGuard, baseUrl: string): Promise<Finding[]> {
  const params = ['redirect', 'redirect_uri', 'next', 'url', 'return', 'returnUrl', 'continue', 'dest'];
  const target = 'https://evil.example.com/';
  const out: Finding[] = [];

  for (const p of params) {
    const u = new URL(baseUrl);
    u.searchParams.set(p, target);
    let res: Response;
    try { res = await guard.fetch(u.toString()); } catch { continue; }
    const loc = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && loc && loc.startsWith(target)) {
      out.push({
        id: fid(),
        title: `Open redirect via \`${p}\``,
        severity: 'medium', priority: 'P2', verdict: 'CONFIRMED', module: 'platform',
        description: `\`${p}\` is used as a redirect destination without validation.`,
        reproSteps: [`curl -sI "${u.toString()}"`],
        expected: 'The redirect is refused or constrained to a same-origin path',
        actual: `HTTP ${res.status} with Location: ${loc}`,
        reproducibility: '1/1',
        evidence: [{ kind: 'http', ref: u.toString(), at: new Date().toISOString(), detail: redact(`${res.status} -> ${loc}`) }],
        userImpact: 'Lends the domain\'s credibility to a phishing link.',
        fixDirection: 'Allowlist redirect destinations, or accept only relative paths.',
        retestCases: ['re-run probe_open_redirect'],
      });
      break; // one confirmed instance is enough to raise it
    }
  }
  return out;
}

export async function probeCookieFlags(guard: SafetyGuard, baseUrl: string): Promise<Finding[]> {
  const res = await guard.fetch(baseUrl);
  const raw = typeof (res.headers as { getSetCookie?: () => string[] }).getSetCookie === 'function'
    ? (res.headers as unknown as { getSetCookie: () => string[] }).getSetCookie()
    : (res.headers.get('set-cookie') ? [res.headers.get('set-cookie')!] : []);
  if (!raw.length) return [];

  const bad = raw.filter((c) => {
    const l = c.toLowerCase();
    return !l.includes('secure') || !l.includes('httponly') || !l.includes('samesite');
  });
  if (!bad.length) return [];

  const names = bad.map((c) => c.split('=')[0]!.trim());
  return [{
    id: fid(),
    title: `Cookies missing security flags: ${names.join(', ')}`,
    severity: 'medium', priority: 'P2', verdict: 'CONFIRMED', module: 'platform',
    description: 'One or more cookies lack Secure, HttpOnly or SameSite.',
    reproSteps: [`curl -sI ${baseUrl} | grep -i set-cookie`],
    expected: 'Every session cookie carries Secure; HttpOnly; SameSite=Lax or Strict',
    actual: bad.map((c) => redact(c.split(';')[0] + '; ' + c.split(';').slice(1).join(';'))).join('\n'),
    reproducibility: '1/1',
    evidence: [{ kind: 'http', ref: baseUrl, at: new Date().toISOString(), detail: redact(bad.join('\n')) }],
    userImpact: 'Without HttpOnly a cookie is readable by injected script; without Secure it can cross plaintext; without SameSite it rides CSRF requests.',
    fixDirection: 'Set all three flags on every session cookie.',
    retestCases: ['re-run probe_cookie_flags'],
  }];
}

export async function runAllProbes(
  guard: SafetyGuard, baseUrl: string, jwt?: string,
): Promise<{ findings: Finding[]; notRun: Array<{ probe: string; reason: string }> }> {
  const findings: Finding[] = [];
  const notRun: Array<{ probe: string; reason: string }> = [];
  const probes: Array<[string, () => Promise<Finding[]>]> = [
    ['security_headers', () => probeSecurityHeaders(guard, baseUrl)],
    ['cors', () => probeCors(guard, baseUrl)],
    ['open_redirect', () => probeOpenRedirect(guard, baseUrl)],
    ['cookie_flags', () => probeCookieFlags(guard, baseUrl)],
  ];
  for (const [name, fn] of probes) {
    try { findings.push(...(await fn())); }
    catch (e) { notRun.push({ probe: name, reason: (e as Error).message }); }
  }
  if (jwt) findings.push(...probeJwt(jwt));
  else notRun.push({ probe: 'jwt_structure', reason: 'no token supplied (pass --jwt)' });
  return { findings, notRun };
}
