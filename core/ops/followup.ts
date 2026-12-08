/**
 * The FOLLOW-UP ENGINE: "batch it, don't chase all day".
 *
 * The process's complaint is specific — follow-ups eat the testing day. The
 * cure is not "chase less", it is: collect every ask, group them by the one
 * person who can answer, and emit ONE message per developer at two fixed
 * slots. Nothing is sent from inside a deep-work block.
 *
 * Two hard rules from the process, both enforced here rather than remembered:
 *   - one message per developer, listing ALL their tickets and the exact ask
 *   - no answer in 48 h -> the ticket moves to Blocked with the owner named,
 *     and it appears in Thursday's report
 *
 * Like every other writeback in this system, this layer DRAFTS. It never
 * sends. The drafts land on disk for a human to paste.
 */

import type { TriageEntry } from './triage.ts';

/** The two fixed slots, IST. Outside these, asks queue rather than send. */
export const SLOTS_IST = ['12:00', '17:15'] as const;

/** Escalation clock. 48 working hours with no answer -> Blocked. */
export const ESCALATE_AFTER_HOURS = 48;

export interface OpenAsk {
  ticketId: string;
  ticketUrl: string;
  ticketTitle: string;
  /** The exact ask, in one sentence a developer can act on. */
  ask: string;
  /** Who owes the answer. */
  owner: string;
  /** When this ask was first raised. */
  raisedAt: string;
  /** Each time it was chased. Length drives escalation, not guesswork. */
  chasedAt: string[];
  /** Set once answered, which returns the ticket to triage as bucket A. */
  answeredAt?: string;
}

export interface FollowUpBatch {
  owner: string;
  /** One message per owner, ready to paste into Slack. */
  slack: string;
  /** The same ask per ticket, so the record lives on the card too. */
  asanaComments: Array<{ ticketId: string; ticketUrl: string; body: string }>;
  asks: OpenAsk[];
}

export interface EscalationNotice {
  ticketId: string;
  ticketUrl: string;
  owner: string;
  ask: string;
  hoursOpen: number;
  /** What to do now: the process says Blocked column, owner named. */
  action: string;
}

/**
 * Ownership.
 *
 * By default a ticket belongs to whoever is named on the card. Most teams
 * also have an escalation owner for a few sensitive topics — production
 * writes, pricing — where the assignee cannot decide alone. Declare those
 * per engagement rather than hardcoding a person: a name baked into shared
 * code is wrong for every other team that clones this.
 */
export interface OwnershipPolicy {
  /** Lowercase substrings that route a ticket to `escalateTo`. */
  escalateTopics?: string[];
  /** Who those topics go to. Required if `escalateTopics` is set. */
  escalateTo?: string;
}

export function resolveOwner(
  entry: Pick<TriageEntry, 'title' | 'asks' | 'reason'>,
  cardAssignee: string | undefined,
  policy: OwnershipPolicy = {},
): string {
  const { escalateTopics = [], escalateTo } = policy;
  if (escalateTo && escalateTopics.length) {
    const hay = [entry.title, entry.reason, ...entry.asks].join(' ').toLowerCase();
    if (escalateTopics.some((t) => hay.includes(t.toLowerCase()))) return escalateTo;
  }
  return cardAssignee ?? 'UNASSIGNED';
}

/** Turn triaged B/C tickets into open asks, one per question. */
export function asksFrom(
  entries: TriageEntry[],
  assignees: Record<string, string> = {},
  now = new Date(),
  policy: OwnershipPolicy = {},
): OpenAsk[] {
  const out: OpenAsk[] = [];
  for (const e of entries) {
    if (e.bucket !== 'B' && e.bucket !== 'C') continue;
    const owner = resolveOwner(e, assignees[e.ticketId], policy);
    const asks = e.asks.length ? e.asks : [e.reason];
    for (const ask of asks) {
      out.push({
        ticketId: e.ticketId,
        ticketUrl: e.url,
        ticketTitle: e.title,
        ask,
        owner,
        raisedAt: now.toISOString(),
        chasedAt: [],
      });
    }
  }
  return out;
}

/**
 * The Needs-info template. Deliberately short: a developer should be able to
 * answer it without opening anything. Each line is one ticket and one ask.
 */
export function batch(open: OpenAsk[]): FollowUpBatch[] {
  const byOwner = new Map<string, OpenAsk[]>();
  for (const a of open) {
    if (a.answeredAt) continue;
    const list = byOwner.get(a.owner) ?? [];
    list.push(a);
    byOwner.set(a.owner, list);
  }

  const batches: FollowUpBatch[] = [];
  for (const [owner, asks] of [...byOwner].sort((x, y) => x[0].localeCompare(y[0]))) {
    const byTicket = new Map<string, OpenAsk[]>();
    for (const a of asks) {
      const l = byTicket.get(a.ticketId) ?? [];
      l.push(a);
      byTicket.set(a.ticketId, l);
    }

    const lines: string[] = [
      `Hi ${owner} — QA is blocked on ${byTicket.size} ticket(s). Each needs one answer from you:`,
      '',
    ];
    for (const [ticketId, list] of byTicket) {
      const first = list[0]!;
      lines.push(`• *${ticketId}* — ${first.ticketTitle}`);
      for (const a of list) lines.push(`    ↳ ${a.ask}`);
      if (first.ticketUrl) lines.push(`    ${first.ticketUrl}`);
    }
    lines.push('');
    lines.push(
      `No answer in ${ESCALATE_AFTER_HOURS} h and these move to Blocked with your name on them, and appear in Thursday's report.`,
    );

    const asanaComments = [...byTicket].map(([ticketId, list]) => ({
      ticketId,
      ticketUrl: list[0]!.ticketUrl,
      body: [
        '**QA — needs info before this can be tested**',
        '',
        ...list.map((a) => `- ${a.ask}`),
        '',
        `Owner: ${owner}. No answer in ${ESCALATE_AFTER_HOURS} h → Blocked, named in the weekly report.`,
      ].join('\n'),
    }));

    batches.push({ owner, slack: lines.join('\n'), asanaComments, asks });
  }
  return batches;
}

/** Hours between two instants, as the escalation clock counts them. */
function hoursBetween(a: string, b: Date): number {
  return (b.getTime() - new Date(a).getTime()) / 36e5;
}

/**
 * Anything past the 48 h clock. the process's rule is mechanical, so this is
 * too: it reports, it does not decide to forgive.
 */
export function escalations(open: OpenAsk[], now = new Date()): EscalationNotice[] {
  return open
    .filter((a) => !a.answeredAt)
    .map((a) => ({ a, h: hoursBetween(a.raisedAt, now) }))
    .filter(({ h }) => h >= ESCALATE_AFTER_HOURS)
    .map(({ a, h }) => ({
      ticketId: a.ticketId,
      ticketUrl: a.ticketUrl,
      owner: a.owner,
      ask: a.ask,
      hoursOpen: Math.floor(h),
      action: `Move to Blocked, owner ${a.owner}, unblock ask: ${a.ask}`,
    }));
}

/** Is it a slot time? Used to warn when a batch is drafted mid-block. */
export function isSlotTime(now: Date, toleranceMin = 20): boolean {
  const ist = new Date(now.getTime() + (5.5 * 60 - now.getTimezoneOffset()) * 60000);
  const mins = ist.getHours() * 60 + ist.getMinutes();
  return SLOTS_IST.some((s) => {
    const [h, m] = s.split(':').map(Number);
    return Math.abs(mins - (h! * 60 + m!)) <= toleranceMin;
  });
}
