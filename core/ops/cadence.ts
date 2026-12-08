/**
 * The weekly rhythm and the compressed start.
 *
 * Setup is an ordered list of capabilities, not calendar dates:
 * `compressedPlan()` folds the one-time setup into day 1 while keeping the
 * order, because a regression suite cannot run before the library is deduped.
 */

export type Weekday = 'MON' | 'TUE' | 'WED' | 'THU' | 'FRI';

export interface DayPlan {
  day: Weekday;
  title: string;
  blocks: Array<{ at: string; what: string; minutes?: number }>;
}

/** The steady-state week, exactly as the process draws it. */
export const WEEK: DayPlan[] = [
  {
    day: 'MON',
    title: 'Triage + write',
    blocks: [
      { at: '09:30', what: 'Triage all boards into A/B/C/D', minutes: 20 },
      { at: '10:30', what: 'Deep block 1 — write cases for new tickets' },
      { at: '12:00', what: 'Follow-up batch', minutes: 20 },
      { at: '14:30', what: 'Deep block 2 — add last week’s passes to the regression suite' },
      { at: '17:15', what: 'Follow-up batch', minutes: 20 },
    ],
  },
  {
    day: 'TUE',
    title: 'Manual ticket testing',
    blocks: [
      { at: '09:30', what: 'Triage', minutes: 20 },
      { at: '10:30', what: 'Deep block 1 — manual ticket testing' },
      { at: '12:00', what: 'Follow-up batch', minutes: 20 },
      { at: '14:30', what: 'Deep block 2 — fix automation broken in the last run' },
      { at: '17:00', what: 'FREEZE the Wednesday regression suite' },
      { at: '17:15', what: 'Follow-up batch', minutes: 20 },
    ],
  },
  {
    day: 'WED',
    title: 'Regression day',
    blocks: [
      { at: '08:00', what: 'Automated regression run, all 3 products' },
      { at: '10:00', what: 'Triage failures: real bug or flaky', minutes: 30 },
      { at: '10:30', what: 'Manual regression — non-automated P0/P1 only, ≤ 2 h' },
      { at: '12:00', what: 'Follow-up batch', minutes: 20 },
      { at: '14:30', what: 'Log bugs, then ticket testing' },
      { at: '17:15', what: 'Follow-up batch', minutes: 20 },
    ],
  },
  {
    day: 'THU',
    title: 'Sync',
    blocks: [
      { at: '09:00', what: 'Generate the weekly report (drafted from BrowserStack + Asana)' },
      { at: '10:00', what: 'Weekly sync update' },
      { at: '10:30', what: 'Deep block — ticket testing' },
      { at: '12:00', what: 'Follow-up batch', minutes: 20 },
      { at: '14:30', what: 'Deep block 2 — ticket testing' },
      { at: '17:15', what: 'Follow-up batch', minutes: 20 },
    ],
  },
  {
    day: 'FRI',
    title: 'Hygiene',
    blocks: [
      { at: '09:30', what: 'Triage', minutes: 20 },
      { at: '10:30', what: 'Dedupe new cases; retire stale cases' },
      { at: '12:00', what: 'Follow-up batch', minutes: 20 },
      { at: '14:30', what: 'Automate the top 3–5 backlog cases' },
      { at: '16:30', what: 'Plan next week' },
    ],
  },
];

export const DEEP_BLOCKS = ['10:30–13:00', '14:30–17:00'] as const;

/**
 * The ramp, as capabilities rather than dates. `blocks` names what must be
 * true before the step can start — this is the ordering that survives
 * compression.
 */
export interface RampStep {
  id: string;
  what: string;
  /** Prerequisite step ids. */
  needs: string[];
  /** Rough hands-on cost, to budget a compressed day honestly. */
  hours: number;
  /** Can this run unattended / be drafted by Claude while you test? */
  assisted: boolean;
}

export const RAMP: RampStep[] = [
  { id: 'access', what: 'Ask for BrowserStack Test Management + Automate access and API key', needs: [], hours: 0.25, assisted: false },
  { id: 'export', what: 'Export every BrowserStack case per project (CSV)', needs: ['access'], hours: 0.5, assisted: false },
  { id: 'cluster', what: 'Cluster near-duplicate cases by title + steps on the export', needs: ['export'], hours: 1, assisted: true },
  { id: 'canonical', what: 'Keep one canonical case per behaviour, merge steps, ARCHIVE the rest (never delete)', needs: ['cluster'], hours: 2, assisted: true },
  { id: 'refile', what: 'Re-file into module folders; set Priority + Automatable tags', needs: ['canonical'], hours: 1.5, assisted: true },
  { id: 'suite3', what: 'Build Suite ③: curated P0/P1 per module only', needs: ['refile'], hours: 1, assisted: true },
  { id: 'triage', what: 'Triage all boards into A/B/C/D', needs: [], hours: 1, assisted: true },
  { id: 'followup', what: 'Start the follow-up engine (two slots, one message per developer)', needs: ['triage'], hours: 0.5, assisted: true },
  { id: 'cases', what: 'Write cases for every bucket-A ticket, highest priority first', needs: ['triage', 'refile'], hours: 4, assisted: true },
  { id: 'regression1', what: 'First Wednesday regression (mostly manual)', needs: ['suite3'], hours: 2, assisted: false },
  { id: 'report1', what: 'First Thursday report', needs: ['regression1', 'triage'], hours: 0.5, assisted: true },
  { id: 'smoke', what: 'Smoke on every staging deploy', needs: ['access'], hours: 1, assisted: false },
  { id: 'automate-p0', what: 'Automate the top P0 flow per product (sign-in, booking, billing)', needs: ['suite3', 'smoke'], hours: 6, assisted: false },
  { id: 'steady', what: 'Steady state: measure column age, regression time, automation %', needs: ['report1', 'automate-p0'], hours: 0.5, assisted: true },
];

export interface CompressedDay {
  dayOffset: number;
  label: string;
  steps: RampStep[];
  hours: number;
}

/**
 * Fold the ramp into consecutive working days starting today, respecting
 * prerequisites and a daily budget. Assisted steps are allowed to overlap
 * the budget slightly because they run while you test — but the function
 * never pretends a day holds more unassisted work than hours exist.
 */
export function compressedPlan(opts: {
  startDay?: Weekday;
  hoursPerDay?: number;
  /** Steps already done, by id. */
  done?: string[];
} = {}): CompressedDay[] {
  const budget = opts.hoursPerDay ?? 6;
  const done = new Set(opts.done ?? []);
  const remaining = RAMP.filter((s) => !done.has(s.id));
  const placed = new Set(done);
  const days: CompressedDay[] = [];

  let guard = 0;
  while (remaining.length && guard++ < 200) {
    const day: CompressedDay = {
      dayOffset: days.length,
      label: days.length === 0 ? 'Today' : `Day ${days.length + 1}`,
      steps: [],
      hours: 0,
    };

    // Readiness is re-checked after every placement, not once per day. A step
    // unblocked by something placed this morning is available this afternoon;
    // deferring it to tomorrow would invent idle days, which is the opposite
    // of what a compressed start is for.
    const doneToday = new Set<string>();
    let progressed = true;
    while (progressed) {
      progressed = false;
      for (const s of remaining.slice()) {
        if (!s.needs.every((n) => placed.has(n) || doneToday.has(n))) continue;
        const cost = s.assisted ? s.hours * 0.4 : s.hours;
        // A single step larger than the budget still gets its own day rather
        // than being dropped — the plan must stay complete to be honest.
        if (day.steps.length && day.hours + cost > budget) continue;
        day.steps.push(s);
        day.hours = Math.round((day.hours + cost) * 10) / 10;
        doneToday.add(s.id);
        remaining.splice(remaining.indexOf(s), 1);
        progressed = true;
      }
    }

    if (!day.steps.length) break; // unsatisfiable prerequisite — caller reports
    for (const s of day.steps) placed.add(s.id);
    days.push(day);
  }
  return days;
}

/** Today's plan from the steady-state week. */
export function dayPlan(d: Date = new Date()): DayPlan | null {
  const map: Record<number, Weekday> = { 1: 'MON', 2: 'TUE', 3: 'WED', 4: 'THU', 5: 'FRI' };
  const wd = map[d.getDay()];
  return wd ? WEEK.find((w) => w.day === wd) ?? null : null;
}
