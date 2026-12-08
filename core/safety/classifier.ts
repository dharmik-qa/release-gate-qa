/**
 * Three-tier action classifier. Every action a driver is about to take is
 * classified before it happens.
 */

export type ActionTier =
  /** Read-only. Navigation, reading, screenshots. Always allowed in scope. */
  | 'safe'
  /** Changes disposable test data. Allowed on staging with run-prefixed fixtures. */
  | 'reversible'
  /** Irreversible, external, or money/message-sending. Requires sign-off. */
  | 'destructive';

export interface ActionDescriptor {
  kind: 'navigate' | 'click' | 'fill' | 'submit' | 'upload' | 'api';
  /** Accessible label, button text, or endpoint. */
  target: string;
  url?: string;
  method?: string;
}

const DESTRUCTIVE_LABELS = [
  'delete account', 'close account', 'deactivate', 'cancel subscription',
  'delete workspace', 'delete organisation', 'delete organization',
  'remove all', 'purge', 'reset all', 'wipe',
  'pay', 'checkout', 'confirm payment', 'subscribe', 'upgrade plan',
  'send invite', 'invite', 'send email', 'send sms', 'send notification',
  'publish', 'deploy', 'merge', 'transfer ownership',
];

const REVERSIBLE_LABELS = [
  'create', 'add', 'new', 'save', 'update', 'edit', 'rename',
  'archive', 'duplicate', 'draft', 'upload',
];

export function classifyAction(a: ActionDescriptor): {
  tier: ActionTier;
  reason: string;
} {
  const label = `${a.target}`.toLowerCase();

  if (a.kind === 'navigate' || a.kind === 'click') {
    const d = DESTRUCTIVE_LABELS.find((x) => label.includes(x));
    if (d) return { tier: 'destructive', reason: `label matches "${d}"` };
  }

  if (a.method && ['DELETE'].includes(a.method.toUpperCase())) {
    return { tier: 'destructive', reason: 'HTTP DELETE' };
  }

  const d2 = DESTRUCTIVE_LABELS.find((x) => label.includes(x));
  if (d2) return { tier: 'destructive', reason: `label matches "${d2}"` };

  if (a.kind === 'navigate') return { tier: 'safe', reason: 'navigation' };

  const r = REVERSIBLE_LABELS.find((x) => label.includes(x));
  if (r) return { tier: 'reversible', reason: `label matches "${r}"` };

  if (a.kind === 'fill') return { tier: 'safe', reason: 'typing into a field changes nothing until submit' };
  if (a.kind === 'submit' || a.kind === 'upload') {
    return { tier: 'reversible', reason: `${a.kind} on a disposable fixture` };
  }
  if (a.method && ['POST', 'PUT', 'PATCH'].includes(a.method.toUpperCase())) {
    return { tier: 'reversible', reason: `HTTP ${a.method}` };
  }

  return { tier: 'safe', reason: 'no mutating signal' };
}
