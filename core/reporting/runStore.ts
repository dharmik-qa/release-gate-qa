/** Evidence store: one folder per run, ndjson + json + junit. */

import { mkdirSync, writeFileSync, appendFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { CaseResult, RunResult } from '../contracts/index.ts';
import { redactDeep } from '../safety/redact.ts';

export class RunStore {
  readonly dir: string;

  constructor(evidenceRoot: string, engagement: string, readonly runId: string) {
    this.dir = resolve(evidenceRoot, engagement, 'runs', runId);
    mkdirSync(join(this.dir, 'screenshots'), { recursive: true });
  }

  append(r: CaseResult): void {
    appendFileSync(join(this.dir, 'results.ndjson'), JSON.stringify(redactDeep(r)) + '\n', 'utf8');
  }

  finish(run: RunResult): void {
    writeFileSync(join(this.dir, 'results.json'), JSON.stringify(redactDeep(run), null, 2), 'utf8');
    writeFileSync(join(this.dir, 'junit.xml'), junit(run), 'utf8');
  }

  write(name: string, content: string): string {
    const p = join(this.dir, name);
    mkdirSync(resolve(p, '..'), { recursive: true });
    writeFileSync(p, content, 'utf8');
    return p;
  }
}

function junit(run: RunResult): string {
  const fails = run.results.filter((r) => r.status === 'failed').length;
  const skips = run.results.filter((r) => r.status === 'not_run' || r.status === 'na').length;
  const esc = (s: string) => s.replace(/[<>&"']/g, (c) =>
    ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' }[c]!));
  const cases = run.results.map((r) => {
    const t = (r.durationMs / 1000).toFixed(3);
    if (r.status === 'failed') {
      return `    <testcase name="${esc(r.caseId)}" time="${t}"><failure message="${esc(r.reason ?? 'failed')}"/></testcase>`;
    }
    if (r.status === 'not_run' || r.status === 'na' || r.status === 'blocked') {
      return `    <testcase name="${esc(r.caseId)}" time="${t}"><skipped message="${esc(r.reason ?? r.status)}"/></testcase>`;
    }
    return `    <testcase name="${esc(r.caseId)}" time="${t}"/>`;
  }).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<testsuites>
  <testsuite name="${esc(run.engagement)}" tests="${run.results.length}" failures="${fails}" skipped="${skips}">
${cases}
  </testsuite>
</testsuites>
`;
}
