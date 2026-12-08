# Security testing

`core/bughunt/probes.ts` runs five read-only checks and grades every finding
**CONFIRMED** (a real HTTP response backs it, quoted as evidence),
**LIKELY** (a real signal needing human judgement) or **NOT_CONFIRMED**.
Nothing is asserted without evidence.

| Probe | Detects |
|---|---|
| `security_headers` | Missing CSP/HSTS/X-Frame-Options/etc., and weak CSP (unsafe-inline, unsafe-eval, wildcard) |
| `cors` | Reflected-Origin and wildcard-with-credentials misconfiguration |
| `jwt_structure` | `alg=none`, missing `exp`, sensitive claims in the payload |
| `open_redirect` | Unvalidated redirect via common parameter names |
| `cookie_flags` | Missing Secure / HttpOnly / SameSite |

```bash
qa probe <engagement>
qa probe <engagement> --jwt "eyJhbGciOi..."
```

**Scope, honestly stated:** these catch common misconfigurations. They are
not a penetration test. Business-logic vulnerabilities — IDOR chains,
auth-bypass sequences, SSRF, privilege escalation through a workflow — need
a human or an LLM session reasoning about this specific application. The
probes are a fast first pass, not a substitute for an assessment.

## Authorisation

Run these only against a target you are authorised to test. Every request
goes through `SafetyGuard`, so production hosts are limited to
unauthenticated GET and unknown hosts are refused outright — but that is a
safety net, not permission.

## Role-boundary coverage

The synthesiser already generates role-boundary cases from observed crawl
refusals, direct-URL access, unauthenticated access and cross-persona IDOR
pairs. Those are generated from real evidence (which personas were actually
refused which modules), so they are a better starting point than a generic
checklist.
