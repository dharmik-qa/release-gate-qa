/**
 * Redaction. Runs on everything that reaches a report, an audit line, or a
 * screenshot caption. Secrets never leave the process in readable form.
 */

const PATTERNS: Array<[RegExp, string]> = [
  [/\b(eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})\b/g, '[REDACTED:jwt]'],
  [/\b(sk_(?:live|test)_[A-Za-z0-9]{8,})\b/g, '[REDACTED:stripe-key]'],
  [/\b(gh[pousr]_[A-Za-z0-9]{20,})\b/g, '[REDACTED:github-token]'],
  [/\b(AKIA[0-9A-Z]{16})\b/g, '[REDACTED:aws-key]'],
  // Generic key=value secrets. Runs AFTER the labelled patterns above so a
  // Stripe/GitHub/AWS key keeps its specific label instead of becoming a
  // bare [REDACTED].
  [/(?<=(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key)["'\s:=]{1,8})(?!\[REDACTED)\S+/gi, '[REDACTED]'],
  // Credential headers: redact the ENTIRE value, including a "Bearer <token>"
  // scheme prefix. Redacting only the first word would leave the token exposed.
  [/((?:authorization|cookie|set-cookie)["'\s]*[:=]\s*)[^\n\r]+/gi, '$1[REDACTED]'],
  [/\b\d{4}[ -]?\d{4}[ -]?\d{4}[ -]?\d{4}\b/g, '[REDACTED:card]'],
];

export function redact(input: string): string {
  let out = input;
  for (const [re, rep] of PATTERNS) out = out.replace(re, rep);
  return out;
}

export function redactDeep<T>(value: T): T {
  if (typeof value === 'string') return redact(value) as unknown as T;
  if (Array.isArray(value)) return value.map(redactDeep) as unknown as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = /password|secret|token|cookie|authorization|api[_-]?key/i.test(k)
        ? '[REDACTED]'
        : redactDeep(v);
    }
    return out as unknown as T;
  }
  return value;
}
