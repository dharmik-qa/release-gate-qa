/**
 * Durable operating state.
 *
 * The process's daily diff ("new / came back from Rejected / left"), the 48-hour
 * follow-up clock and the week-over-week Ready-for-QA trend all need yesterday
 * to still exist. Nothing in the testing layer persists that, so this does.
 *
 * Plain JSON on disk, one file per engagement, appended history. No database:
 * the data is small, a human has to be able to read it during a sync, and the
 * knowledge-graph dependency is optional on this machine.
 */

import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { TriageResult } from './triage.ts';
import type { OpenAsk } from './followup.ts';
import type { LibraryCase } from './suites.ts';
import type { TicketOutcome } from './metrics.ts';
import type { FixtureLease } from './guardrails.ts';

export interface OpsState {
  engagement: string;
  /** Every triage, newest last. The diff reads the previous entry. */
  triages: TriageResult[];
  /** Every ask ever raised. Answered ones stay, for the follow-up time metric. */
  asks: OpenAsk[];
  /** The case library mirror, so suites and coverage work offline. */
  library: LibraryCase[];
  /** Closed tickets, which feed the weekly report. */
  outcomes: TicketOutcome[];
  leases: FixtureLease[];
  /** Ramp step ids already completed, so the compressed plan shrinks. */
  rampDone: string[];
  /** Ready-for-QA count at the start of the current week. */
  weekStart?: { weekOf: string; readyForQa: number };
}

function empty(engagement: string): OpsState {
  return { engagement, triages: [], asks: [], library: [], outcomes: [], leases: [], rampDone: [] };
}

export class OpsStore {
  constructor(private readonly path: string) {
    mkdirSync(dirname(path), { recursive: true });
  }

  static for(root: string, engagement: string): OpsStore {
    return new OpsStore(join(root, 'engagements', engagement, 'ops', 'state.json'));
  }

  load(engagement: string): OpsState {
    if (!existsSync(this.path)) return empty(engagement);
    try {
      const s = JSON.parse(readFileSync(this.path, 'utf8')) as OpsState;
      // Tolerate a file written by an older shape rather than losing the week.
      return { ...empty(engagement), ...s };
    } catch {
      return empty(engagement);
    }
  }

  save(state: OpsState): void {
    writeFileSync(this.path, JSON.stringify(state, null, 2));
  }

  /** The previous triage, for today's diff. */
  previous(state: OpsState): TriageResult | undefined {
    return state.triages[state.triages.length - 1];
  }
}

/** ISO date of the Monday on or before `d` — the week key used in reports. */
export function weekOf(d: Date = new Date()): string {
  const x = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const dow = x.getUTCDay() || 7;
  x.setUTCDate(x.getUTCDate() - (dow - 1));
  return x.toISOString().slice(0, 10);
}
