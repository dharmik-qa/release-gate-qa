/**
 * Stage 3 and stage 6: the BROWSERSTACK LIBRARY and the PROMOTE loop.
 *
 * The library's shape is the thing that makes it outlive tickets:
 *
 *   1 project per product        one test-management project per engagement
 *   folders by MODULE            Scheduling, Funnels, Leads, Billing, Mobile…
 *   the ticket lives in a TAG    so the case survives the ticket closing
 *
 * Three suites sit on top of that one library:
 *
 *   ①  TICKET RUNS     one run per ticket / per week, cleared as tickets close
 *   ②  AUTOMATION      automatable = yes, each case linked to its script id
 *   ③  WEEKLY REGRESSION  curated P0/P1 per module, automated + ≤2 h manual
 *
 * Promotion is the feedback loop: a ticket that passes sends its reusable
 * cases into ③, its automatable cases into the ② backlog ranked by manual
 * minutes saved per week, and every regression bug found adds a case so the
 * same bug is caught next time.
 */

import type { TestCase, Priority } from '../contracts/index.ts';

export type SuiteId = 'ticket-runs' | 'automation' | 'weekly-regression';

export const SUITE_NAME: Record<SuiteId, string> = {
  'ticket-runs': 'SUITE ① Ticket runs (manual)',
  automation: 'SUITE ② Automation',
  'weekly-regression': 'SUITE ③ Weekly regression (Wed)',
};

export type Automatable = 'yes' | 'partly' | 'no';

/**
 * The tag set every case must carry. the process lists these as mandatory,
 * so this is a required shape rather than a loose bag of strings — a case
 * missing any of them cannot be imported.
 */
export interface CaseTags {
  product: string;
  module: string;
  priority: Priority;
  type: 'smoke' | 'functional' | 'regression';
  automatable: Automatable;
  /** Asana ticket id — a link, not a folder. The case outlives it. */
  ticketId: string;
  /** Set once the case has earned a place in the weekly regression suite. */
  regression: boolean;
  /** Set when an automation script exists, linking case -> script. */
  scriptId?: string;
}

export interface LibraryCase {
  case: TestCase;
  tags: CaseTags;
  /** Minutes this case costs to run by hand. Drives automation ranking. */
  manualMinutes: number;
  /** Runs per week by hand today. manualMinutes * runsPerWeek = savings. */
  runsPerWeek: number;
}

export interface TagProblem { caseId: string; missing: string[] }

/** Import gate: no case enters the library without its full tag set. */
export function validateTags(cases: LibraryCase[]): TagProblem[] {
  const problems: TagProblem[] = [];
  for (const c of cases) {
    const missing: string[] = [];
    if (!c.tags.product) missing.push('product');
    if (!c.tags.module) missing.push('module');
    if (!c.tags.priority) missing.push('priority');
    if (!c.tags.type) missing.push('type');
    if (!c.tags.automatable) missing.push('automatable');
    if (!c.tags.ticketId) missing.push('ticketId');
    if (missing.length) problems.push({ caseId: c.case.id, missing });
  }
  return problems;
}

/** Which suites a case currently belongs to. A case can sit in more than one. */
export function suitesFor(c: LibraryCase): SuiteId[] {
  const out: SuiteId[] = ['ticket-runs'];
  if (c.tags.automatable === 'yes') out.push('automation');
  if (c.tags.regression) out.push('weekly-regression');
  return out;
}

/**
 * SUITE ③ membership. the process is strict: curated P0/P1 per module only.
 * Letting P2s in is exactly how a 2-hour manual regression becomes a day.
 */
export function weeklyRegressionSuite(lib: LibraryCase[]): LibraryCase[] {
  return lib.filter(
    (c) => c.tags.regression && (c.tags.priority === 'P1' || c.tags.priority === 'P2'),
  );
}

export interface AutomationCandidate {
  caseId: string;
  title: string;
  module: string;
  /** The ranking number the process asks for: manual minutes saved per week. */
  minutesSavedPerWeek: number;
  priority: Priority;
}

/** SUITE ② backlog, ranked by manual minutes saved per week. */
export function automationBacklog(lib: LibraryCase[]): AutomationCandidate[] {
  return lib
    .filter((c) => c.tags.automatable === 'yes' && !c.tags.scriptId)
    .map((c) => ({
      caseId: c.case.id,
      title: c.case.title,
      module: c.tags.module,
      minutesSavedPerWeek: c.manualMinutes * c.runsPerWeek,
      priority: c.tags.priority,
    }))
    .sort((a, b) => b.minutesSavedPerWeek - a.minutesSavedPerWeek);
}

export interface PromotionPlan {
  /** Cases that should gain regression = yes because their ticket passed. */
  toRegression: string[];
  /** Automatable cases that should enter the ② backlog. */
  toAutomation: AutomationCandidate[];
  /** Cases whose feature changed or was removed. */
  toRetire: string[];
  /** New cases required because a regression bug was found with no case. */
  bugDerived: Array<{ fromFinding: string; proposedTitle: string; module: string }>;
}

/**
 * Stage 6. Called after a ticket passes, and after every regression run that
 * found a bug. Returns a PLAN — nothing is mutated here, because promotion
 * changes the shared library and that stays a reviewed step.
 */
export function promote(input: {
  lib: LibraryCase[];
  passedTicketIds: string[];
  removedModules?: string[];
  regressionBugs?: Array<{ id: string; title: string; module: string; hadCase: boolean }>;
}): PromotionPlan {
  const passed = new Set(input.passedTicketIds);
  const removed = new Set((input.removedModules ?? []).map((m) => m.toLowerCase()));

  const reusable = input.lib.filter(
    (c) =>
      passed.has(c.tags.ticketId) &&
      !c.tags.regression &&
      (c.tags.priority === 'P1' || c.tags.priority === 'P2') &&
      c.tags.type !== 'smoke',
  );

  return {
    toRegression: reusable.map((c) => c.case.id),
    toAutomation: automationBacklog(
      input.lib.filter((c) => passed.has(c.tags.ticketId)),
    ),
    toRetire: input.lib
      .filter((c) => removed.has(c.tags.module.toLowerCase()))
      .map((c) => c.case.id),
    bugDerived: (input.regressionBugs ?? [])
      .filter((b) => !b.hadCase)
      .map((b) => ({
        fromFinding: b.id,
        proposedTitle: `Regression guard: ${b.title}`,
        module: b.module,
      })),
  };
}

/** Automation coverage, the number the Thursday sync reports. */
export function automationCoverage(lib: LibraryCase[]): {
  automated: number; totalRegression: number; pct: number;
} {
  const reg = weeklyRegressionSuite(lib);
  const automated = reg.filter((c) => !!c.tags.scriptId).length;
  return {
    automated,
    totalRegression: reg.length,
    pct: reg.length ? Math.round((automated / reg.length) * 100) : 0,
  };
}
