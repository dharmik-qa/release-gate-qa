/**
 * The recovery ladder.
 *
 * One unavailable check never stops the run. Up to two materially different
 * permitted recovery paths per failure, then the affected checks are marked
 * NOT RUN with the exact missing prerequisite and what was tried. No loops,
 * no invented passes.
 */

export type FailureKind =
  | 'local_install' | 'repo_unavailable' | 'tracker_unavailable'
  | 'browser_unavailable' | 'session_expired' | 'app_timeout'
  | 'selector_broken' | 'data_collision' | 'build_mismatch' | 'irreducible';

export interface RecoveryPath {
  describe: string;
  /** What the resulting evidence can legitimately support. */
  supports: string;
}

export const LADDER: Record<FailureKind, RecoveryPath[]> = {
  local_install: [
    { describe: 'Test the supplied staging site directly instead of booting locally', supports: 'Deployed behaviour, independent of local setup' },
    { describe: 'Run existing repo tests with the staging base URL', supports: 'Deployed behaviour via the project\'s own assertions' },
  ],
  repo_unavailable: [
    { describe: 'Continue ticket-driven UI testing without source', supports: 'Runtime results; source analysis unavailable' },
    { describe: 'Use linked PR/CI output if reachable', supports: 'Change context, not fresh execution' },
  ],
  tracker_unavailable: [
    { describe: 'Use the user-supplied ticket text', supports: 'Only supplied or explicitly inferred requirements' },
    { describe: 'Continue accessible checks and mark criterion provenance', supports: 'Partial coverage with provenance stated' },
  ],
  browser_unavailable: [
    { describe: 'Discover any other permitted browser tooling', supports: 'Full UI coverage if one is found' },
    { describe: 'Fall back to authorised HTTP/API checks', supports: 'API results only; UI checks remain unexecuted' },
  ],
  session_expired: [
    { describe: 'Re-run the supported sign-in flow with the provided test identity', supports: 'Authenticated coverage after successful sign-in' },
    { describe: 'Continue public, signed-out cases meanwhile', supports: 'Unauthenticated coverage only' },
  ],
  app_timeout: [
    { describe: 'Hit a lightweight page or health endpoint to separate cold start from outage', supports: 'Whether the app or the runner failed' },
    { describe: 'Retry once with a bounded wait, preserving timestamps', supports: 'Transient vs persistent failure' },
  ],
  selector_broken: [
    { describe: 'Re-observe the rendered UI and relocate by accessible role or test id', supports: 'The same assertion, never a weakened one' },
    { describe: 'Retry once against the re-observed locator', supports: 'Confirms whether the UI changed or the element is gone' },
  ],
  data_collision: [
    { describe: 'Generate a fresh uniquely run-prefixed fixture', supports: 'A clean run; record the fixture id' },
    { describe: 'Verify ownership before any cleanup', supports: 'Safe teardown without touching shared data' },
  ],
  build_mismatch: [
    { describe: 'Inspect deployment metadata and visible behaviour', supports: 'Describe tested-build uncertainty; never infer the fix is deployed' },
  ],
  irreducible: [],
};

export interface RecoveryOutcome {
  recovered: boolean;
  attempts: string[];
  /** Set when recovery failed: the exact missing prerequisite. */
  prerequisite?: string;
  /** What the evidence gathered can legitimately support. */
  supports?: string;
}

/**
 * Try up to two paths. `attempt` returns true when the check can proceed.
 */
export async function recover(
  kind: FailureKind,
  attempt: (path: RecoveryPath) => Promise<boolean>,
): Promise<RecoveryOutcome> {
  const paths = LADDER[kind].slice(0, 2);
  const attempts: string[] = [];

  for (const p of paths) {
    attempts.push(p.describe);
    let ok = false;
    try { ok = await attempt(p); } catch (e) {
      attempts[attempts.length - 1] += ` — failed: ${(e as Error).message}`;
      continue;
    }
    if (ok) return { recovered: true, attempts, supports: p.supports };
  }

  return {
    recovered: false,
    attempts,
    prerequisite: prerequisiteFor(kind),
    supports: 'No execution evidence for the affected checks',
  };
}

function prerequisiteFor(kind: FailureKind): string {
  const map: Record<FailureKind, string> = {
    local_install: 'A reachable staging URL, or a working local environment',
    repo_unavailable: 'Read access to the repository or the linked PR',
    tracker_unavailable: 'Tracker access, or the ticket text supplied directly',
    browser_unavailable: 'A working browser automation tool',
    session_expired: 'Valid test-account credentials for this environment',
    app_timeout: 'A responsive staging deployment',
    selector_broken: 'A stable locator — ask engineering for a data-testid',
    data_collision: 'An unused fixture, or exclusive access to the shared one',
    build_mismatch: 'Confirmation of which build is deployed to staging',
    irreducible: 'Stated on the affected check',
  };
  return map[kind];
}
