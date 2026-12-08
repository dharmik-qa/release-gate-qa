/**
 * Pure types. This file imports nothing and must stay that way —
 * it is the vocabulary every other layer agrees on.
 */

// ---------------------------------------------------------------- provenance

/**
 * How we know a fact. Facts layer, they never overwrite: a `confirmed` fact
 * sits on top of an `observed` one, and both remain readable.
 */
export type Provenance = 'observed' | 'inferred' | 'declared' | 'confirmed';

export interface Fact<T> {
  value: T;
  provenance: Provenance;
  /** Where this came from — a URL, a ticket id, a PR ref, a human name. */
  source: string;
  at: string; // ISO timestamp
  /** 0..1. Below `core/config` uncertaintyThreshold we ask instead of asserting. */
  confidence: number;
}

// ------------------------------------------------------------------ platform

export type Platform = 'web' | 'ios' | 'android';
export type EnvName = 'local' | 'staging';
/** `prod` is deliberately absent from EnvName. It is never a test target. */

// ------------------------------------------------------------------- session

export interface Session {
  readonly platform: Platform;
  readonly persona: string;
  goto(path: string): Promise<void>;
  url(): Promise<string>;
  title(): Promise<string>;
  screenshot(label: string): Promise<string>;
  close(): Promise<void>;
}

export interface Driver {
  readonly platform: Platform;
  open(opts: DriverOpenOptions): Promise<Session>;
}

export interface DriverOpenOptions {
  engagement: string;
  persona: string;
  baseUrl: string;
  storageStatePath?: string;
  headless?: boolean;
  /**
   * IANA zone for the browser context, e.g. 'America/New_York'. Booking and
   * scheduling surfaces render times in the viewer's zone, so a timezone-
   * dependent assertion must pin it instead of inheriting the host's.
   */
  timezoneId?: string;
}

// ---------------------------------------------------------------------- test

/**
 * `dev_evidence` is deliberately NOT `passed`.
 *
 * Some acceptance criteria cannot be exercised from QA's position at all —
 * a database row, a queue, a migration, a provider webhook. the process's rule
 * is: if QA cannot test it and the developer has already put evidence on the
 * ticket, that criterion closes on the developer's evidence, cited. If QA
 * CAN test it, QA tests it; developer evidence never substitutes.
 *
 * Keeping it a separate status is the whole point. A reader of the QA comment
 * must be able to see which criteria QA observed and which were accepted on
 * someone else's word, and the weekly report must be able to count them apart.
 */
export type CaseStatus = 'passed' | 'failed' | 'blocked' | 'not_run' | 'na' | 'dev_evidence';

/** The six coverage directions. Every module must be covered in all six. */
export type Direction =
  | 'happy_path'
  | 'negative_path'
  | 'edge_case'
  | 'role_boundary'
  | 'ui_ux'
  | 'integration';

export type Priority = 'P1' | 'P2' | 'P3' | 'P4';

export interface TestStep {
  id: string;
  /** Must begin with an actor verb — enforced by the quality gate. */
  text: string;
  /** The observable outcome. Never "works" / "as expected" — gate-enforced. */
  expect: string;
  /** Acceptance criterion this step proves, e.g. "AC-1" or "QA-3". */
  ac: string;
  /** Where the step came from, e.g. "Ticket QA step 3" or "derived". */
  src: string;
}

export interface TestCase {
  id: string;
  title: string;
  direction: Direction;
  priority: Priority;
  module: string;
  personas: string[];
  steps: TestStep[];
  /** The real URL/form/action this was derived from. Never invented. */
  derivedFrom: string;
  tags: string[];
}

export interface Suite {
  name: string;
  platforms: Platform[];
  cases: TestCase[];
}

// -------------------------------------------------------------------- result

export interface Evidence {
  kind: 'screenshot' | 'console' | 'network' | 'http' | 'trace' | 'note';
  ref: string;
  at: string;
  /** Always post-redaction. Secrets never reach this field. */
  detail?: string;
}

export interface CaseResult {
  caseId: string;
  status: CaseStatus;
  /** Required when status is `not_run` or `blocked`: the exact prerequisite. */
  reason?: string;
  /** Recovery paths attempted before giving up. */
  attempts?: string[];
  evidence: Evidence[];
  startedAt: string;
  endedAt: string;
  durationMs: number;
}

export interface RunResult {
  runId: string;
  engagement: string;
  env: EnvName;
  platform: Platform;
  startedAt: string;
  endedAt: string;
  results: CaseResult[];
  /** Non-zero if any case failed/blocked — CI reads this. */
  exitCode: number;
}

// ------------------------------------------------------------------ findings

export type Severity = 'critical' | 'high' | 'medium' | 'low' | 'info';
export type Verdict = 'CONFIRMED' | 'LIKELY' | 'NOT_CONFIRMED';

export interface Finding {
  id: string;
  title: string;
  severity: Severity;
  /** Priority is tracked separately from severity, per the Senior QA spec. */
  priority: Priority;
  verdict: Verdict;
  module: string;
  description: string;
  reproSteps: string[];
  expected: string;
  actual: string;
  /** attempts/results — flakiness is reported, never hidden. */
  reproducibility: string;
  evidence: Evidence[];
  /** Only when supported by real inspection; labelled hypothesis otherwise. */
  suspectedCode?: string;
  userImpact: string;
  fixDirection?: string;
  retestCases: string[];
}

// -------------------------------------------------------------------- verdict

export type TicketVerdict = 'PASS' | 'FAIL' | 'INCOMPLETE';
export type ReleaseVerdict = 'READY' | 'NOT_READY' | 'INSUFFICIENT_EVIDENCE';

export interface CoverageCount {
  passed: number;
  failed: number;
  blocked: number;
  notRun: number;
  na: number;
  applicable: number;
}
