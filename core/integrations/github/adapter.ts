/**
 * Repository adapter. Supplies change context — routes touched, validation
 * added, tests present — so coverage is built from the real diff rather than
 * guessed from the ticket title.
 *
 * Read-only. There is no method here that merges, pushes, or edits CI.
 */

export interface ChangedFile {
  path: string;
  additions: number;
  deletions: number;
  /** Unified diff hunk text, when available. */
  patch?: string;
}

export interface PullRequest {
  number: number;
  title: string;
  body: string;
  headSha: string;
  baseRef: string;
  files: ChangedFile[];
  /** CI conclusion if known — context, never a substitute for execution. */
  checksConclusion?: 'success' | 'failure' | 'pending' | 'unknown';
}

export interface RepoAdapter {
  readonly kind: string;
  getPullRequest(ref: string): Promise<PullRequest>;
}

export class McpRepoAdapter implements RepoAdapter {
  readonly kind = 'mcp-github';
  constructor(private readonly fetchPr: (ref: string) => Promise<PullRequest>) {}
  getPullRequest(ref: string): Promise<PullRequest> { return this.fetchPr(ref); }
}

/**
 * Derive likely-affected routes from a diff. Inference, not observation —
 * the caller records it with `provenance: 'inferred'` and it only ever
 * decides WHAT to test, never what is correct.
 */
export function inferAffectedRoutes(pr: PullRequest): Array<{ route: string; why: string }> {
  const out: Array<{ route: string; why: string }> = [];
  for (const f of pr.files) {
    const p = f.path.replace(/\\/g, '/');

    // Next.js / Remix / SvelteKit style route files
    let m = p.match(/(?:^|\/)(?:app|pages|routes)\/(.+?)\/?(?:page|index|\+page|route)\.[tj]sx?$/);
    if (m?.[1]) {
      out.push({ route: '/' + m[1].replace(/\(.*?\)\//g, '').replace(/\[(\w+)\]/g, ':$1'), why: `route file ${p}` });
      continue;
    }
    // Express-ish router files
    m = p.match(/(?:^|\/)(?:api|server|controllers?)\/(.+?)\.[tj]s$/);
    if (m?.[1]) {
      out.push({ route: '/api/' + m[1], why: `server file ${p}` });
      continue;
    }
    // Components: affected routes unknown, flag for a human
    if (/\.(tsx|jsx|vue|svelte)$/.test(p) && /components?\//.test(p)) {
      out.push({ route: '(unknown — shared component)', why: `component ${p} may affect several routes` });
    }
  }
  return dedupe(out);
}

function dedupe(a: Array<{ route: string; why: string }>): Array<{ route: string; why: string }> {
  const seen = new Set<string>();
  return a.filter((x) => (seen.has(x.route) ? false : (seen.add(x.route), true)));
}
