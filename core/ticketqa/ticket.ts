/**
 * Ticket model and reader rules.
 *
 * Steps come from the ticket's OWN test path, in its order, in its words.
 * When a ticket has no test path we derive from acceptance criteria and
 * label every derived step as such. We never write steps from the title.
 */

import type { TestStep } from '../contracts/index.ts';
import { classifyProdReference, extractUrls, type ProdRefVerdict } from '../safety/prodReference.ts';
import { hostOf } from '../safety/environment.ts';

export type TicketClass =
  /** Every step can be run from the QA side. */
  | 'runnable'
  /** Some steps need evidence QA cannot produce (API log, DB read). */
  | 'partly'
  /** No screen QA can exercise. Gets a ready-to-post comment, no fake steps. */
  | 'not_testable'
  /** Missing a build, a login, a fixture, or an answer. */
  | 'needs_answer';

export interface TicketComment {
  author: string;
  at: string;
  body: string;
}

export interface Ticket {
  id: string;
  url: string;
  title: string;
  description: string;
  /** EVERY comment, not just the latest — answers live mid-thread. */
  comments: TicketComment[];
  attachments: Array<{ name: string; url?: string }>;
  section: string;
  priority?: string;
  parentId?: string;
  parentDescription?: string;
}

export interface ReadTicket {
  ticket: Ticket;
  classification: TicketClass;
  /** Why it was classified that way — always stated. */
  classificationReason: string;
  steps: TestStep[];
  /** Criteria in ticket order: AC-1..n, or QA-1..n from the QA section. */
  criteria: Array<{ ac: string; text: string; required: boolean }>;
  /** Production URLs found, and what the classifier decided about each. */
  prodRefs: ProdRefVerdict[];
  /** Questions that must be answered before this ticket can be run. */
  needsInfo: string[];
  /** Where the steps came from, for the run summary. */
  stepSource: 'ticket_qa_section' | 'engineer_comment' | 'derived_from_ac' | 'none';
}

/**
 * A QA/how-to-test heading. Deliberately does NOT match "Acceptance
 * Criteria" — those are the criteria a step proves, not the steps
 * themselves, and conflating them makes derived steps look authored.
 */
const QA_SECTION_RE =
  /^#{0,4}\s*(qa|qa steps|how to test|test plan|testing|click path|steps to test|validation steps)\b[:\s]*$/im;

const NOT_TESTABLE_SIGNALS = [
  'backend only', 'infra only', 'no ui change', 'internal refactor',
  'migration only', 'config change', 'dependency bump', 'ci only',
  'logging only', 'no user-facing change',
];

const NEEDS_ANSWER_SIGNALS = [
  'not deployed', 'not yet deployed', 'pending deploy', 'awaiting deploy',
  'need credentials', 'no test account', 'blocked by', 'waiting on',
];

/** Everything the reader considers, as one blob: description + all comments. */
export function fullText(t: Ticket): string {
  return [
    t.title, t.description, t.parentDescription ?? '',
    ...t.comments.map((c) => `[${c.author} ${c.at}] ${c.body}`),
  ].join('\n\n');
}

export interface ReadOptions {
  /** prod host -> staging host, from engagement config. */
  prodToStaging: Record<string, string>;
  prodHosts: string[];
}

export function readTicket(t: Ticket, opts: ReadOptions): ReadTicket {
  const text = fullText(t);
  const lower = text.toLowerCase();
  const needsInfo: string[] = [];

  // --- production references -------------------------------------------
  const prodRefs: ProdRefVerdict[] = [];
  const stagingFor = (url: string): string | null => {
    const h = hostOf(url);
    const mapped = opts.prodToStaging[h];
    if (!mapped) return null;
    try { const u = new URL(url); u.hostname = mapped; return u.toString(); } catch { return null; }
  };
  for (const url of extractUrls(text)) {
    const h = hostOf(url);
    const isProd = opts.prodHosts.some(
      (p) => h === p.toLowerCase() || (p.startsWith('*.') && h.endsWith(p.slice(1).toLowerCase())),
    );
    if (!isProd) continue;
    const v = classifyProdReference({ ticketText: text, prodUrl: url, stagingEquivalent: stagingFor });
    prodRefs.push(v);
    if (v.action.do === 'ask') needsInfo.push(v.action.question);
  }

  // --- attachments claimed but absent ----------------------------------
  if (/attach(ed|ment)/i.test(text) && t.attachments.length === 0) {
    needsInfo.push(
      'A comment refers to an attachment, but no file is on the card. ' +
      'Ask for the evidence — a claim of attached evidence is not evidence.',
    );
  }

  // --- deployment state -------------------------------------------------
  const deploySignal = NEEDS_ANSWER_SIGNALS.find((s) => lower.includes(s));
  if (deploySignal) {
    needsInfo.push(`Ticket says "${deploySignal}". Which build is currently on staging?`);
  }

  // --- steps ------------------------------------------------------------
  const { steps, source } = extractSteps(t);

  // --- criteria ---------------------------------------------------------
  const criteria = extractCriteria(t, steps);

  // --- classification ---------------------------------------------------
  let classification: TicketClass;
  let reason: string;

  if (deploySignal || needsInfo.some((q) => /which build|credential|test account/i.test(q))) {
    classification = 'needs_answer';
    reason = `Blocked on an answer: ${needsInfo[0] ?? deploySignal}`;
  } else if (steps.length === 0) {
    const sig = NOT_TESTABLE_SIGNALS.find((s) => lower.includes(s));
    // A ticket called non-testable may still have a screen. Check first.
    //
    // The TITLE is excluded deliberately: titles name UI nouns ("Add export
    // button") even for pure backend work, and the brief forbids deriving
    // anything from the title. Only the body and comments count as evidence
    // that a QA-exercisable surface exists.
    const bodyAndComments = [
      t.description,
      t.parentDescription ?? '',
      ...t.comments.map((c) => c.body),
    ].join('\n');
    const mentionsScreen =
      /\b(page|screen|button|modal|form|dialog|dashboard|view|tab)\b/i.test(bodyAndComments);
    if (sig && !mentionsScreen) {
      classification = 'not_testable';
      reason = `No QA-exercisable surface: ticket states "${sig}" and names no screen, page or control.`;
    } else if (mentionsScreen) {
      classification = 'partly';
      reason =
        'No explicit test path, but the ticket names a UI surface — ' +
        'derive steps from the acceptance criteria rather than marking it not-testable.';
    } else if (criteria.length) {
      // No test path and no named screen, but the ticket DOES state acceptance
      // criteria. That is enough to derive steps from, which is what the
      // branch above already does for UI surfaces. Asking "how do I test
      // this?" when the ticket lists what must be true is how a runnable
      // ticket ends up parked in Needs-info for days.
      classification = 'partly';
      reason =
        `No explicit test path, but the ticket states ${criteria.length} acceptance ` +
        'criterion(s) — derive steps from them and confirm the surface while testing.';
    } else {
      classification = 'needs_answer';
      reason = 'No test path, no acceptance criteria and no named UI surface. Ask how to test this.';
      needsInfo.push('The ticket gives no way to test it. What should QA exercise, and where?');
    }
  } else if (/\b(api log|database|db query|server log|cron|webhook delivery)\b/i.test(lower)) {
    classification = 'partly';
    reason = 'Some criteria need evidence QA cannot produce from the UI (logs, database, webhooks).';
  } else {
    classification = 'runnable';
    reason = `Has ${steps.length} runnable step(s) from ${source.replace(/_/g, ' ')}.`;
  }

  return {
    ticket: t,
    classification,
    classificationReason: reason,
    steps,
    criteria,
    prodRefs,
    needsInfo: [...new Set(needsInfo)],
    stepSource: source,
  };
}

function extractSteps(t: Ticket): { steps: TestStep[]; source: ReadTicket['stepSource'] } {
  // 1. The ticket's own QA section wins.
  const body = `${t.description}\n\n${t.parentDescription ?? ''}`;
  const fromBody = parseNumbered(body, QA_SECTION_RE);
  if (fromBody.length) {
    return {
      steps: fromBody.map((s, i) => mk(s, `AC-${i + 1}`, `Ticket QA step ${i + 1}`)),
      source: 'ticket_qa_section',
    };
  }

  // 2. Otherwise the LATEST engineer comment that explains how to test.
  const testy = t.comments
    .filter((c) => QA_SECTION_RE.test(c.body) || /how to test|to test this|test steps/i.test(c.body))
    .sort((a, b) => a.at.localeCompare(b.at));
  const latest = testy[testy.length - 1];
  if (latest) {
    const parsed = parseNumbered(latest.body, QA_SECTION_RE);
    if (parsed.length) {
      return {
        steps: parsed.map((s, i) => mk(s, `AC-${i + 1}`, `${latest.author} comment ${latest.at.slice(0, 10)}`)),
        source: 'engineer_comment',
      };
    }
  }

  // 3. Last resort: derive from acceptance criteria, labelled derived.
  const acs = parseAcceptanceCriteria(body);
  if (acs.length) {
    return {
      steps: acs.map((a, i) => mk(a, `AC-${i + 1}`, 'derived from acceptance criteria')),
      source: 'derived_from_ac',
    };
  }
  return { steps: [], source: 'none' };
}

function mk(text: string, ac: string, src: string): TestStep {
  const t = text.trim();
  // The gate requires an actor verb. Prefix only when one is absent.
  const hasActor = /^(as |after |open |in a |signed out|signed in|click|fill|navigate|needs-info)/i.test(t);
  return {
    id: `TS-${Math.random().toString(36).slice(2, 8)}`,
    text: hasActor ? t : `As the test persona, ${t.charAt(0).toLowerCase()}${t.slice(1)}`,
    expect: deriveExpect(t),
    ac,
    src,
  };
}

/**
 * Turn a step into an observable expectation. When the step does not state
 * one we say so explicitly rather than writing "works" — the quality gate
 * bans vague expectations outright.
 */
function deriveExpect(step: string): string {
  const m = step.match(/\b(?:should|must|expect(?:ed)?(?: to)?|verify that|confirm that)\s+(.+)$/i);
  if (m?.[1]) return m[1].replace(/[.;]$/, '').trim();
  return `NEEDS-EXPECT: the ticket does not state an observable outcome for this step — ask the author what should be seen`;
}

/**
 * Parse a numbered/bulleted list under a heading.
 *
 * `requireHeading` matters: a QA section must actually be present to count
 * as one. Without it an "Acceptance Criteria" list would be read as an
 * authored test path, and derived steps would be mislabelled as the
 * ticket's own.
 */
/**
 * Does this line end the section we are reading?
 *
 * A Markdown heading is the easy case. The hard case is the Asana PRD
 * template, which writes its headings as bare capitals with no marker at all:
 *
 *     ACCEPTANCE CRITERIA
 *     - [ ] The admin can compare funnel stages by source.
 *     OUT OF SCOPE
 *     - Opportunistic refactors, adjacent feature expansion.
 *
 * With only the Markdown rule, the acceptance-criteria scan ran to the end of
 * the ticket and swallowed OUT OF SCOPE, EVIDENCE REQUIRED, SEQUENCING and
 * SOURCE as criteria — turning 3 real ACs into 16, three of which were things
 * the ticket explicitly said NOT to do. A close would then demand recorded
 * results for all 16.
 *
 * An all-caps line is treated as a heading only when it carries no list
 * marker and no sentence-ending punctuation, so a shouted bullet or a
 * one-line sentence in caps is not mistaken for a section break.
 */
function isSectionBreak(line: string): boolean {
  if (/^#{1,4}\s/.test(line)) return true;
  if (/^(?:\d+[.)]|[-*])\s/.test(line)) return false;       // a list item
  if (!/[A-Z]/.test(line)) return false;                     // no capitals
  if (/[a-z]/.test(line)) return false;                      // mixed case
  if (/[.?!,;:]$/.test(line)) return false;                  // a sentence
  const words = line.trim().split(/\s+/);
  return words.length <= 6 && line.trim().length >= 3;
}

function parseNumbered(text: string, sectionRe: RegExp, requireHeading = true): string[] {
  const lines = text.split('\n');
  const start = lines.findIndex((l) => sectionRe.test(l.trim()));
  if (start < 0 && requireHeading) return [];
  const slice = start >= 0 ? lines.slice(start + 1) : lines;
  const out: string[] = [];
  for (const raw of slice) {
    const l = raw.trim();
    if (!l) { if (out.length) continue; else continue; }
    // Once we are inside a named section, the NEXT heading ends it — whether
    // or not anything has been collected yet. Requiring `out.length` here
    // meant a section whose body is prose (a "How to test" written as a
    // paragraph) never closed, so the scan walked on and harvested the
    // bullets of whatever section came next: a "## Not done" list of known
    // limitations was read as the ticket's test steps.
    if (start >= 0 && isSectionBreak(l)) break;
    // Three list shapes, because tickets use all three and a missed shape
    // silently costs the ticket its acceptance criteria:
    //   "1. ..." / "2) ..."      decimal
    //   "- ..." / "* [ ] ..."    bullet, optionally a checkbox
    //   "AC-1 ..." / "AC1: ..."  labelled, which carries no bullet at all
    const m = l.match(
      /^(?:\d+[.)]\s+|[-*]\s+(?:\[[ x]\]\s*)?|(?:AC|QA)[-\s]?\d+\s*[:.)]?\s+)(.+)$/i,
    );
    if (m?.[1]) out.push(m[1].trim());
    else if (out.length && /^[a-z]/.test(l)) out[out.length - 1] += ' ' + l;
  }
  return out.filter((s) => s.length > 3);
}

/**
 * Headings that introduce acceptance criteria. "Done when" is included
 * because that is the phrasing the Asana boards actually use, and a ticket
 * whose criteria are not found is silently classified as having none.
 */
const AC_HEADING_RE =
  /^#{0,4}\s*(acceptance criteria|ac|requirements|definition of done|done when|dod)\b\s*:?\s*(.*)$/im;

/**
 * Criteria written as bare indented lines under a heading, which is what
 * Asana produces when a rich-text list is flattened to plain text:
 *
 *     Done when:    New and returning users can sign in with Apple
 *         "Hide My Email" works
 *
 * No bullet, no number, no AC-n label — so `parseNumbered` cannot see them.
 * This reads them only when they sit under a recognised AC heading, so an
 * ordinary indented paragraph elsewhere in a ticket is not mistaken for a
 * criterion. Trailing text on the heading line itself is the first item.
 */
function parseIndentedCriteria(text: string): string[] {
  const lines = text.split('\n');
  const idx = lines.findIndex((l) => AC_HEADING_RE.test(l));
  if (idx < 0) return [];

  const out: string[] = [];
  const tail = lines[idx]!.match(AC_HEADING_RE)?.[2]?.trim();
  if (tail && tail.length > 3) out.push(tail);

  for (const raw of lines.slice(idx + 1)) {
    if (!raw.trim()) break;                       // blank line ends the list
    if (!/^\s/.test(raw)) break;                  // unindented line ends it
    if (/^#{1,4}\s/.test(raw.trim())) break;      // next heading ends it
    const l = raw.trim().replace(/^(?:\d+[.)]\s*|[-*]\s*(?:\[[ x]\]\s*)?)/, '');
    if (l.length > 3) out.push(l);
  }
  return out;
}

function parseAcceptanceCriteria(text: string): string[] {
  // An AC list is often the whole ticket body with no heading at all, so
  // here the fallback scan is legitimate.
  const listed = parseNumbered(text, AC_HEADING_RE, false);
  if (listed.length) return listed;
  // Nothing matched a list shape — the criteria may be bare indented lines.
  return parseIndentedCriteria(text);
}

function extractCriteria(
  t: Ticket, steps: TestStep[],
): Array<{ ac: string; text: string; required: boolean }> {
  const acs = parseAcceptanceCriteria(`${t.description}\n${t.parentDescription ?? ''}`);
  if (acs.length) {
    return acs.map((a, i) => ({ ac: `AC-${i + 1}`, text: a, required: true }));
  }
  // No AC list: number the criteria by the QA step order, as the brief says.
  const seen = new Set<string>();
  return steps
    .filter((s) => (seen.has(s.ac) ? false : (seen.add(s.ac), true)))
    .map((s) => ({ ac: s.ac, text: s.text, required: true }));
}
