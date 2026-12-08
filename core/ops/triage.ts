/**
 * Stage 1 of the process: INTAKE & TRIAGE.
 *
 * Every ticket in "Ready for QA" lands in exactly ONE bucket:
 *
 *   A  TESTABLE NOW              ACs clear, build deployed, login known
 *   B  NEEDS INFO                missing build / login / data / evidence
 *   C  BLOCKED                   approval, env down, not deployed
 *   D  EVIDENCE-ONLY             no screen to exercise; check for one first
 *
 * The rule that makes the process work is "exactly ONE bucket". A ticket that
 * matches several signals is resolved by precedence, not by appearing twice:
 * C beats B beats D beats A, because a blocked ticket cannot be chased and a
 * ticket missing its build cannot be declared non-testable.
 *
 * This layer never invents a reason. Every bucket decision carries the
 * sentence that justified it and the evidence it was read from.
 */

import type { ReadTicket } from '../ticketqa/ticket.ts';

export type Bucket = 'A' | 'B' | 'C' | 'D';

export const BUCKET_LABEL: Record<Bucket, string> = {
  A: 'TESTABLE NOW',
  B: 'NEEDS INFO',
  C: 'BLOCKED',
  D: 'EVIDENCE-ONLY / NON-TESTABLE',
};

/** Precedence, highest first. A ticket takes the first bucket it qualifies for. */
const PRECEDENCE: Bucket[] = ['C', 'B', 'D', 'A'];

export interface TriageEntry {
  ticketId: string;
  url: string;
  title: string;
  bucket: Bucket;
  /** The sentence that justified the bucket. Never blank. */
  reason: string;
  /** For B: the exact asks. For C: what unblocks it. Empty for A and D. */
  asks: string[];
  /** For B and C: who owes the answer. Resolved by the follow-up engine. */
  owner?: string;
  priority?: string;
  /** Working days this ticket has sat in Ready for QA, if known. */
  ageDays?: number;
  /** True when the ticket arrived back from QA Rejected. */
  returned: boolean;
  /** True when the ticket is newly in the column since the last triage. */
  isNew: boolean;
}

export interface TriageResult {
  engagement: string;
  at: string;
  entries: TriageEntry[];
  counts: Record<Bucket, number>;
  /** Ids present yesterday and gone today, with where they went if known. */
  left: string[];
  /** Ready for QA total — the number the whole system drives to zero. */
  readyForQa: number;
}

/** Signals that a ticket needs an approval or a closed environment. */
const BLOCKED_SIGNALS = [
  'needs approval', 'awaiting approval', 'needs sign-off', 'production write',
  'env down', 'environment down', 'staging down', 'not deployed',
  'blocked by', 'waiting on', 'cannot deploy', 'infra down',
];

/**
 * Decide the single bucket for one already-read ticket.
 *
 * `readTicket` has done the hard reading — classification, needsInfo,
 * prod references. This function maps that onto the process's four columns
 * and nothing more, so the two layers cannot disagree about a ticket.
 */
export function bucketOf(rt: ReadTicket, opts: {
  deployedBuild?: string;
  returned?: boolean;
  isNew?: boolean;
  ageDays?: number;
} = {}): TriageEntry {
  const t = rt.ticket;
  const haystack = [
    t.description,
    ...t.comments.map((c) => c.body),
  ].join('\n').toLowerCase();

  const candidates = new Map<Bucket, { reason: string; asks: string[] }>();

  // ---- C: blocked ------------------------------------------------------
  const blockedHit = BLOCKED_SIGNALS.find((s) => haystack.includes(s));
  if (blockedHit) {
    candidates.set('C', {
      reason: `Ticket text contains "${blockedHit}" — it cannot be run until that is cleared.`,
      asks: [`Clear: ${blockedHit}`],
    });
  }

  // ---- B: needs info ---------------------------------------------------
  // An unanswered question QA already asked on the card is the strongest
  // needs-info signal there is, and the ticket reader does not look for it:
  // it reads the description for testability, not the thread for a stalled
  // conversation. A ticket whose last QA question never got a reply is not
  // testable no matter how clean its acceptance criteria look.
  const unanswered = lastUnansweredQaQuestion(t.comments);
  if (unanswered) {
    candidates.set('B', {
      reason: `QA asked a question on ${unanswered.at.slice(0, 10)} and nobody answered it.`,
      asks: [unanswered.question],
    });
  }

  if (!candidates.has('B') && (rt.classification === 'needs_answer' || rt.needsInfo.length > 0)) {
    candidates.set('B', {
      reason: rt.needsInfo.length
        ? `Cannot start: ${rt.needsInfo.length} open question(s) on the card.`
        : rt.classificationReason,
      asks: rt.needsInfo.slice(),
    });
  }

  // ---- D: evidence-only ------------------------------------------------
  if (rt.classification === 'not_testable') {
    candidates.set('D', {
      reason: `${rt.classificationReason} Check for a screen before accepting this — twice it had one.`,
      asks: [],
    });
  }

  // ---- A: testable now -------------------------------------------------
  if (rt.classification === 'runnable' || rt.classification === 'partly') {
    candidates.set('A', {
      reason: rt.classification === 'partly'
        ? `Runnable from the QA side except where noted: ${rt.classificationReason}`
        : `ACs readable and ${rt.steps.length} step(s) available from ${rt.stepSource}.`,
      asks: [],
    });
  }

  const bucket = PRECEDENCE.find((b) => candidates.has(b)) ?? 'B';
  const picked = candidates.get(bucket) ?? {
    reason: 'No classification signal found — treated as needing info rather than assumed testable.',
    asks: ['Confirm the acceptance criteria and which build carries this change.'],
  };

  return {
    ticketId: t.id,
    url: t.url,
    title: t.title,
    bucket,
    reason: picked.reason,
    asks: picked.asks,
    priority: t.priority,
    ageDays: opts.ageDays,
    returned: opts.returned ?? false,
    isNew: opts.isNew ?? false,
  };
}


/**
 * The last question QA asked in the thread, if nobody replied after it.
 *
 * "Nobody replied" is deliberately simple: any comment by a different author
 * after the question counts as an answer. Judging whether a reply actually
 * answered the question is not something this layer can do honestly, and
 * guessing wrong in the strict direction parks testable tickets.
 */
function lastUnansweredQaQuestion(
  comments: Array<{ author: string; at: string; body: string }>,
): { question: string; at: string } | undefined {
  for (let i = comments.length - 1; i >= 0; i--) {
    const c = comments[i]!;
    if (!/^qa\b|\bqa\b/i.test(c.author)) continue;
    if (!c.body.includes('?')) continue;
    const answered = comments.slice(i + 1).some((later) => later.author !== c.author);
    if (answered) return undefined;
    const q = c.body
      .split(/(?<=\?)\s+/)
      .find((seg) => seg.includes('?')) ?? c.body;
    return { question: q.trim(), at: c.at };
  }
  return undefined;
}

/** Yesterday's triage, for the new / came-back / left diff the process asks for. */
export interface PriorTriage {
  ids: string[];
}

export function triage(
  engagement: string,
  read: ReadTicket[],
  prior: PriorTriage | undefined,
  meta: Record<string, { returned?: boolean; ageDays?: number }> = {},
): TriageResult {
  const priorIds = new Set(prior?.ids ?? []);
  const entries = read.map((rt) => {
    const m = meta[rt.ticket.id] ?? {};
    return bucketOf(rt, {
      returned: m.returned,
      ageDays: m.ageDays,
      isNew: prior ? !priorIds.has(rt.ticket.id) : false,
    });
  });

  const counts: Record<Bucket, number> = { A: 0, B: 0, C: 0, D: 0 };
  for (const e of entries) counts[e.bucket]++;

  const nowIds = new Set(entries.map((e) => e.ticketId));
  const left = [...priorIds].filter((id) => !nowIds.has(id));

  return {
    engagement,
    at: new Date().toISOString(),
    entries,
    counts,
    left,
    readyForQa: entries.length,
  };
}

/**
 * Work order inside bucket A: Blocker/High first, then oldest in the column.
 * This is the process's rule verbatim — it exists so the deep-work block never
 * starts with whatever is at the top of the screen.
 */
const PRIORITY_RANK: Record<string, number> = {
  blocker: 0, critical: 0, highest: 0, p0: 0,
  high: 1, p1: 1,
  medium: 2, p2: 2, normal: 2,
  low: 3, p3: 3, lowest: 4, p4: 4,
};

export function workOrder(entries: TriageEntry[]): TriageEntry[] {
  return entries
    .filter((e) => e.bucket === 'A')
    .slice()
    .sort((a, b) => {
      const ra = PRIORITY_RANK[(a.priority ?? '').toLowerCase()] ?? 2;
      const rb = PRIORITY_RANK[(b.priority ?? '').toLowerCase()] ?? 2;
      if (ra !== rb) return ra - rb;
      return (b.ageDays ?? 0) - (a.ageDays ?? 0); // oldest first
    });
}
