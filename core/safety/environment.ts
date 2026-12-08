/**
 * Environment policy. The single place that decides whether a URL may be
 * touched at all, and in what way.
 *
 * The rule the whole system is built around: **staging is the only test
 * target.** Production is never logged into, never written to, never
 * mutated. A narrow, audited exception allows unauthenticated GET for
 * triage only (see `ProdAccess`), because tickets routinely reference a
 * production URL when they mean "the product", and QA needs to be able to
 * look without being able to touch.
 */

export type UrlDisposition =
  | { kind: 'staging'; url: string }
  | { kind: 'prod_readonly'; url: string; reason: string }
  | { kind: 'denied'; url: string; reason: string };

export interface EnvironmentPolicy {
  /** Hostnames that are legitimate test targets. */
  stagingHosts: string[];
  /** Hostnames known to be production. Never written to, never logged into. */
  prodHosts: string[];
  /** Tenants that are look-only even on staging (e.g. awaiting approval). */
  lookOnlyHosts: string[];
  /** Permit unauthenticated GET against prodHosts for triage. */
  allowProdReadOnlyGet: boolean;
}

/** URL path fragments that indicate a state-changing action. */
const DESTRUCTIVE_PATH_PATTERNS = [
  'logout', 'signout', 'sign-out', 'delete', 'remove', 'destroy',
  'cancel-subscription', 'unsubscribe', 'pay', 'checkout', 'purchase',
  'charge', 'refund', 'invite', 'reset-password', 'deactivate',
  'close-account', 'transfer', 'publish', 'deploy', 'merge',
];

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
}

function hostMatches(host: string, patterns: string[]): boolean {
  return patterns.some((p) => {
    const pat = p.toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    if (pat.startsWith('*.')) {
      const suffix = pat.slice(1); // ".example.com"
      return host === pat.slice(2) || host.endsWith(suffix);
    }
    return host === pat;
  });
}

/**
 * Classify a URL against the policy. This is called before every single
 * HTTP request and every navigation — there is no code path that reaches
 * the network without passing through here.
 */
export function classifyUrl(
  url: string,
  policy: EnvironmentPolicy,
  method = 'GET',
): UrlDisposition {
  const host = hostOf(url);
  if (!host) return { kind: 'denied', url, reason: 'unparseable URL' };

  // Production is checked FIRST. A host that appears in both lists is
  // treated as production — the safe reading always wins.
  if (hostMatches(host, policy.prodHosts)) {
    if (!policy.allowProdReadOnlyGet) {
      return { kind: 'denied', url, reason: `production host ${host} — prod access disabled` };
    }
    if (MUTATING_METHODS.has(method.toUpperCase())) {
      return { kind: 'denied', url, reason: `${method} against production host ${host} — writes to prod are never permitted` };
    }
    if (isDestructivePath(url)) {
      return { kind: 'denied', url, reason: `destructive path against production host ${host}` };
    }
    return {
      kind: 'prod_readonly',
      url,
      reason: `unauthenticated GET for triage only against ${host}; no credentials attached, no writes`,
    };
  }

  if (hostMatches(host, policy.lookOnlyHosts)) {
    if (MUTATING_METHODS.has(method.toUpperCase())) {
      return { kind: 'denied', url, reason: `${host} is look-only — ${method} requires explicit approval` };
    }
    return { kind: 'staging', url };
  }

  if (hostMatches(host, policy.stagingHosts)) {
    return { kind: 'staging', url };
  }

  return {
    kind: 'denied',
    url,
    reason: `host ${host} is in neither the staging allowlist nor the production list — unknown hosts are denied by default`,
  };
}

export function isDestructivePath(url: string): boolean {
  let path: string;
  try {
    const u = new URL(url);
    path = (u.pathname + u.search).toLowerCase();
  } catch {
    path = url.toLowerCase();
  }
  return DESTRUCTIVE_PATH_PATTERNS.some((p) => path.includes(p));
}

/**
 * Headers that must never be sent to a production host, even on a GET.
 * A read-only triage fetch is anonymous by construction.
 */
export const CREDENTIAL_HEADERS = [
  'authorization', 'cookie', 'x-api-key', 'x-auth-token',
  'x-csrf-token', 'x-session-id', 'proxy-authorization',
];

export function stripCredentials(headers: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) {
    if (!CREDENTIAL_HEADERS.includes(k.toLowerCase())) out[k] = v;
  }
  return out;
}
