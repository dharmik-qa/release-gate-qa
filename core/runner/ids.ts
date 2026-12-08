/** Run ids and fixture tags. Every fixture is run-prefixed so cleanup is safe. */

export function newRunId(): string {
  const d = new Date();
  const stamp = d.toISOString().replace(/[-:T]/g, '').slice(0, 15);
  return `${stamp}-${Math.random().toString(36).slice(2, 7)}`;
}

/** A fixture name nobody else will collide with, and cleanup can recognise. */
export function fixtureTag(runId: string, label: string): string {
  return `qa2026-${runId}-${label.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}`;
}

export function isOurFixture(name: string, runId?: string): boolean {
  return runId ? name.startsWith(`qa2026-${runId}-`) : name.startsWith('qa2026-');
}
