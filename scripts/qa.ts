#!/usr/bin/env -S npx tsx
/**
 * The single CLI. Every capability in the system is reachable from here.
 */

import { writeFileSync, mkdirSync, existsSync, readFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import {
  ROOT, getEngagement, listEngagements, optionalSecret, manifest, quarantinedEngagements,
} from '../core/config/index.ts';
import { AuditTrail } from '../core/safety/audit.ts';
import { SafetyGuard } from '../core/safety/guard.ts';
import { classifyUrl } from '../core/safety/environment.ts';
import { PlaywrightDriver } from '../core/drivers/playwright/index.ts';
import { crawl } from '../core/discovery/crawler.ts';
import { buildAppMap } from '../core/testcasegen/appMap.ts';
import { synthesize, validateCoverage } from '../core/testcasegen/synthesize.ts';
import { toBrowserStackCsv, toMarkdown } from '../core/testcasegen/export.ts';
import { runAllProbes } from '../core/bughunt/probes.ts';
import { KnowledgeGraph } from '../core/graph/store.ts';
import { newRunId } from '../core/runner/ids.ts';
import { readTicket } from '../core/ticketqa/ticket.ts';
import { FileTrackerAdapter, CommentDrafts } from '../core/integrations/asana/adapter.ts';
import { buildRunbookHtml, type RunbookData, type RunbookTicket } from '../core/runbook/build.ts';
import { runGate, formatGate } from '../core/runbook/gate.ts';
import { buildNotTestableComment } from '../core/ticketqa/comment.ts';
import {
  cmdTriage, cmdFollowup, cmdClose, cmdSuites, cmdWeek, cmdReport, cmdGuardrails,
  type Ctx,
} from '../core/ops/commands.ts';

const argv = process.argv.slice(2);
const cmd = argv[0] ?? 'help';

function flag(name: string, dflt?: string): string | undefined {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1]!.startsWith('--') ? argv[i + 1] : dflt;
}
function has(name: string): boolean { return argv.includes(`--${name}`); }
function need(name: string): string {
  const v = flag(name);
  if (!v) { fail(`--${name} is required`); }
  return v!;
}
function fail(msg: string): never { console.error(`error: ${msg}`); process.exit(2); }
function log(s = ''): void { console.log(s); }

function makeGuard(name: string, runId: string): SafetyGuard {
  const e = getEngagement(name);
  return new SafetyGuard({
    policy: {
      stagingHosts: e.safety.stagingHosts,
      prodHosts: e.safety.prodHosts,
      lookOnlyHosts: e.safety.lookOnlyHosts,
      allowProdReadOnlyGet: e.safety.allowProdReadOnlyGet,
    },
    audit: new AuditTrail(resolve(ROOT, '.audit', `${name}.ndjson`)),
    rateLimitPerMinute: e.safety.rateLimitPerMinute,
    killSwitchAfter5xx: e.safety.killSwitchAfter5xx,
    destructiveApproved: has('approve-destructive'),
    runId,
  });
}

/** Bridge the CLI's helpers into the operating layer, which owns no argv. */
function opsCtx(): Ctx {
  const name = argv[1];
  if (!name) fail(`usage: qa ${cmd} <engagement> [flags]`);
  const e = getEngagement(name!);
  return {
    root: ROOT,
    name: name!,
    flag, has, log, fail,
    engagement: { safety: { prodToStaging: e.safety.prodToStaging, prodHosts: e.safety.prodHosts } },
  };
}

async function main(): Promise<void> {
  switch (cmd) {
    case 'list': return cmdList();
    case 'doctor': return cmdDoctor();
    case 'init': return cmdInit();
    case 'check-url': return cmdCheckUrl();
    case 'discover': return await cmdDiscover();
    case 'generate': return await cmdGenerate();
    case 'probe': return await cmdProbe();
    case 'tickets': return await cmdTickets();
    case 'runbook': return await cmdRunbook();
    case 'release-gate': return await cmdReleaseGate();

    // ---- operating layer (the process's six stages, as daily verbs) ----
    case 'triage': return await cmdTriage(opsCtx());
    case 'followup': return await cmdFollowup(opsCtx());
    case 'close': return await cmdClose(opsCtx());
    case 'suites': return await cmdSuites(opsCtx());
    case 'week': return await cmdWeek(opsCtx());
    case 'report': return await cmdReport(opsCtx());
    case 'guardrails': return await cmdGuardrails(opsCtx());
    // A mistyped subcommand must not exit 0. A script running `qa discovr`
    // would otherwise report success having done nothing at all.
    default:
      cmdHelp();
      if (cmd && cmd !== 'help' && cmd !== '--help' && cmd !== '-h') {
        log(`\nunknown command: ${cmd}`);
        process.exit(2);
      }
      return;
  }
}

function cmdHelp(): void {
  log(`qa — QA-System-2026

  qa list                                 every configured engagement
  qa doctor                               check config, secrets, drivers, safety policy
  qa init <name> --url <staging-url>      scaffold an engagement (staging URL only)
  qa check-url <url> --engagement <name>  what the safety policy says about a URL

  qa discover <name> [--persona p] [--start-path /] [--max-pages 40] [--max-depth 3]
  qa generate <name> [--product "Name"]   app-map -> 6-direction cases -> md/json/csv
  qa probe <name> [--jwt <token>]         read-only security probes

  qa tickets <name> --file tickets.json   read tickets, classify, draft QA comments
  qa runbook <name> --file tickets.json [--out runbook.html]
  qa release-gate <name>                  combined verdict across the latest artifacts

 Operating layer — the daily loop:
  qa triage <name> --file tickets.json    bucket Ready for QA into A/B/C/D + diff vs yesterday
  qa followup <name>                      batch asks per developer; escalate at 48 h
                                          (--answered <ticketId> clears a ticket's asks)
  qa close <name> --file outcomes.json    record PASS/FAIL/BLOCKED, gated, draft the QA comment
  qa suites <name> [--import library.json]  library health, suite membership, promotion plan
  qa week <name> [--compressed]           today's plan, or the ramp folded into days from today
                                          (--done <step-id> marks a ramp step complete)
  qa report <name> [--regression r.json]  Thursday sync: one screen, targets met/missed
  qa guardrails <name> [--scan <dir>]     the six rules, checked against real artifacts

Flags: --headed  --approve-destructive  --out <path>

Staging only. Production is never logged into or written to.`);
}

function cmdList(): void {
  const names = listEngagements();
  if (!names.length) return log('No engagements. Run: qa init <name> --url <staging-url>');
  for (const n of names) {
    const e = getEngagement(n);
    log(`${n.padEnd(20)} platforms=${e.platforms.join(',')}  staging=${e.targets.web?.baseUrl ?? '(no web target)'}`);
  }
  reportQuarantine();
}

/** A quarantined engagement is unusable but must never be invisible. */
function reportQuarantine(): void {
  const q = quarantinedEngagements();
  if (!q.size) return;
  log('');
  log(`${q.size} engagement(s) QUARANTINED — unusable until their config is fixed:`);
  for (const [name, why] of q) {
    log(`  ${name}`);
    for (const line of why.split('\n')) log(`    ${line.trim()}`);
  }
  log('  The other engagements are unaffected and still run.');
}

function cmdDoctor(): void {
  let problems = 0;
  log('QA-System-2026 doctor\n');

  let names: string[] = [];
  try { names = listEngagements(); log(`config: OK (${names.length} engagement(s))`); }
  catch (e) { log(`config: FAIL — ${(e as Error).message}`); process.exit(1); }

  log(`uncertainty threshold: ${manifest().defaults.uncertaintyThreshold}`);
  const q = quarantinedEngagements();
  if (q.size) {
    problems += q.size;
    log('');
    log(`QUARANTINED (${q.size}) — these engagements failed to load and cannot run:`);
    for (const [name, why] of q) {
      log(`  ${name}`);
      for (const line of why.split('\n')) log(`    ${line.trim()}`);
    }
  }
  log('');

  for (const n of names) {
    const e = getEngagement(n);
    log(`${n}`);
    log(`  staging hosts : ${e.safety.stagingHosts.join(', ')}`);
    log(`  prod hosts    : ${e.safety.prodHosts.join(', ') || '(none declared)'}`);
    if (!e.safety.prodHosts.length) {
      log('    WARN: no prod hosts declared — the prod-reference classifier has nothing to catch');
      problems += 1;
    }
    log(`  prod read-only: ${e.safety.allowProdReadOnlyGet ? 'GET allowed for triage (no creds, no writes)' : 'fully blocked'}`);
    log(`  rate budget   : ${e.safety.rateLimitPerMinute}/min, kill switch after ${e.safety.killSwitchAfter5xx}x 5xx`);

    for (const [role, p] of Object.entries(e.personas)) {
      const u = optionalSecret(p.userVar), pw = optionalSecret(p.passVar);
      log(`  persona ${role.padEnd(12)} ${u ? 'user OK' : `MISSING ${p.userVar}`} / ${pw ? 'pass OK' : `MISSING ${p.passVar}`}`);
      if (!u || !pw) problems += 1;
    }
    if (e.targets.web) {
      const d = classifyUrl(e.targets.web.baseUrl, {
        stagingHosts: e.safety.stagingHosts, prodHosts: e.safety.prodHosts,
        lookOnlyHosts: e.safety.lookOnlyHosts, allowProdReadOnlyGet: e.safety.allowProdReadOnlyGet,
      });
      log(`  baseUrl check : ${d.kind}${d.kind !== 'staging' ? ` — ${('reason' in d) ? d.reason : ''}` : ' ✓'}`);
      if (d.kind !== 'staging') problems += 1;
    }
    log('');
  }

  log(problems ? `${problems} problem(s) found.` : 'No problems found.');
  process.exit(problems ? 1 : 0);
}

function cmdInit(): void {
  const name = argv[1];
  if (!name) fail('usage: qa init <name> --url <staging-url>');
  const url = need('url');
  let host: string;
  try { host = new URL(url).hostname; } catch { fail(`--url is not a valid URL: ${url}`); }

  if (/^(www\.)?[a-z0-9-]+\.[a-z]{2,}$/i.test(host!) && !/staging|stage|test|dev|qa|preview/i.test(host!)) {
    log(`warning: "${host}" does not look like a staging hostname.`);
    log(`         This system never tests production. Continuing — but check config/engagements.json.`);
  }

  const p = resolve(ROOT, 'config/engagements.json');
  const m = existsSync(p)
    ? JSON.parse(readFileSync(p, 'utf8'))
    : { engagements: {}, defaults: { uncertaintyThreshold: 0.6 } };

  const UP = name!.toUpperCase().replace(/[^A-Z0-9]+/g, '_');
  m.engagements[name!] = {
    name,
    platforms: ['web'],
    targets: { web: { baseUrl: url, loginPath: '/login' } },
    personas: {
      member: { role: 'member', userVar: `${UP}_MEMBER_USER`, passVar: `${UP}_MEMBER_PASS`, capabilities: [] },
    },
    safety: {
      stagingHosts: [host!],
      prodHosts: [],
      lookOnlyHosts: [],
      allowProdReadOnlyGet: true,
      rateLimitPerMinute: 60,
      killSwitchAfter5xx: 5,
      prodToStaging: {},
    },
    tracker: { kind: 'none', sections: {} },
    repo: { kind: 'none' },
    evidenceRoot: 'evidence',
  };

  mkdirSync(resolve(ROOT, 'config'), { recursive: true });
  writeFileSync(p, JSON.stringify(m, null, 2) + '\n', 'utf8');

  const envEx = resolve(ROOT, 'config/.env.example');
  const add = `\n# ${name}\n${UP}_MEMBER_USER=\n${UP}_MEMBER_PASS=\n`;
  writeFileSync(envEx, (existsSync(envEx) ? readFileSync(envEx, 'utf8') : '') + add, 'utf8');

  // The engagement's own isolated workspace. Every artifact this project ever
  // produces stays inside this directory, so two products never share state.
  const home = resolve(ROOT, 'engagements', name!);
  for (const sub of ['testcases', 'evidence', 'qa-drafts', 'security-reports', 'ops']) {
    mkdirSync(resolve(home, sub), { recursive: true });
  }
  const readme = resolve(home, 'README.md');
  if (!existsSync(readme)) {
    writeFileSync(readme, [
      `# ${name}`,
      '',
      `Staging: ${url}`,
      '',
      'Everything this engagement produces lives in this directory and nowhere',
      'else. The shared core never reads another engagement\'s state.',
      '',
      '| Folder | Holds |',
      '|---|---|',
      '| `testcases/` | generated + curated cases |',
      '| `evidence/` | screenshots, ndjson, junit |',
      '| `qa-drafts/` | QA comments awaiting a human to post |',
      '| `security-reports/` | read-only probe output |',
      '| `ops/` | triage history, asks, outcomes, ramp progress |',
      '',
      '## Next',
      '',
      '```bash',
      `qa doctor`,
      `qa discover ${name}`,
      `qa generate ${name} --product "${name}"`,
      '```',
      '',
    ].join('\n'), 'utf8');
  }

  log(`Created engagement "${name}".`);
  log(`  1. Add ${UP}_MEMBER_USER / ${UP}_MEMBER_PASS to config/.env`);
  log(`  2. List production hostnames under safety.prodHosts so they can be blocked`);
  log(`  3. qa doctor`);
}

function cmdCheckUrl(): void {
  const url = argv[1];
  if (!url) fail('usage: qa check-url <url> --engagement <name>');
  const e = getEngagement(need('engagement'));
  const d = classifyUrl(url, {
    stagingHosts: e.safety.stagingHosts, prodHosts: e.safety.prodHosts,
    lookOnlyHosts: e.safety.lookOnlyHosts, allowProdReadOnlyGet: e.safety.allowProdReadOnlyGet,
  }, flag('method', 'GET'));
  log(`${d.kind.toUpperCase()}  ${url}`);
  if ('reason' in d && d.reason) log(`  ${d.reason}`);
  process.exit(d.kind === 'denied' ? 1 : 0);
}

async function login(session: { goto: (p: string) => Promise<void>; page: unknown }, e: ReturnType<typeof getEngagement>, role: string): Promise<boolean> {
  const p = e.personas[role];
  if (!p) return false;
  const user = optionalSecret(p.userVar), pass = optionalSecret(p.passVar);
  if (!user || !pass) {
    log(`  persona ${role}: credentials missing (${p.userVar}/${p.passVar}) — continuing signed out`);
    return false;
  }
  await session.goto(e.targets.web!.loginPath);
  const page = session.page as {
    fill: (s: string, v: string) => Promise<void>;
    click: (s: string) => Promise<void>;
    waitForLoadState: (s: string) => Promise<void>;
  };
  try {
    await page.fill('input[type="email"], input[name="email"], input[name="username"]', user);
    await page.fill('input[type="password"], input[name="password"]', pass);
    await page.click('button[type="submit"], input[type="submit"], button:has-text("Sign in"), button:has-text("Log in")');
    await page.waitForLoadState('networkidle');
    return true;
  } catch (err) {
    log(`  persona ${role}: login failed — ${(err as Error).message}`);
    return false;
  }
}

async function cmdDiscover(): Promise<void> {
  const name = argv[1]; if (!name) fail('usage: qa discover <name>');
  const e = getEngagement(name);
  if (!e.targets.web) fail(`${name} has no web target`);
  const runId = newRunId();
  const guard = makeGuard(name, runId);
  const driver = new PlaywrightDriver(guard, resolve(ROOT, e.evidenceRoot));

  const roles = flag('persona') ? [flag('persona')!] : ['anonymous', ...Object.keys(e.personas)];
  const out: unknown[] = [];

  for (const role of roles) {
    log(`crawling as ${role}...`);
    const s = await driver.open({
      engagement: name, persona: role, baseUrl: e.targets.web.baseUrl,
      headless: !has('headed'),
    });
    try {
      if (role !== 'anonymous') await login(s as never, e, role);
      const r = await crawl(s, guard, {
        startPath: flag('start-path', '/')!,
        maxPages: Number(flag('max-pages', '40')),
        maxDepth: Number(flag('max-depth', '3')),
        baseUrl: e.targets.web.baseUrl,
      });
      log(`  ${r.pages.length} pages, ${r.blocked.length} blocked, ${r.skipped.length} skipped`);
      out.push(r);
    } finally { await s.close(); }
  }

  const dir = resolve(ROOT, 'engagements', name, '.discovery');
  mkdirSync(dir, { recursive: true });
  const p = join(dir, 'crawl.json');
  writeFileSync(p, JSON.stringify(out, null, 2), 'utf8');
  log(`\nwrote ${p}`);

  // A site that is down still "crawls": the browser renders an error page and
  // it counts as one page. Say so plainly, rather than letting a failed run
  // read as a thin one.
  const crawled = (out as Array<{ pages: unknown[] }>).reduce((n, c) => n + c.pages.length, 0);
  const distinct = new Set(
    (out as Array<{ pages: Array<{ path: string }> }>).flatMap((c) => c.pages.map((pg) => pg.path)),
  );
  if (crawled === 0 || distinct.size <= 1) {
    log('');
    log(`WARNING: discovery found only ${distinct.size} distinct route(s).`);
    log('         That usually means the site was unreachable, the login failed,');
    log('         or --start-path is wrong — not that the site is this small.');
    log(`         Check ${e.targets.web.baseUrl} is up and reachable from here.`);
  }

  const graph = await KnowledgeGraph.open(resolve(ROOT, 'graph', `${name}.db`));
  if (graph.available) {
    for (const c of out as Array<{ persona: string; pages: Array<{ url: string; path: string; title: string }> }>) {
      for (const pg of c.pages) {
        const id = `route:${pg.path}`;
        graph.upsertNode({ id, kind: 'route', engagement: name, label: pg.path });
        graph.assert(id, 'title', {
          value: pg.title, provenance: 'observed',
          source: pg.url, at: new Date().toISOString(), confidence: 1,
        }, runId);
        graph.sight(id, runId, true);
      }
    }
    const drifted = graph.drift(name, runId);
    if (drifted.length) {
      log(`\ndrift: ${drifted.length} route(s) seen before but absent now:`);
      for (const d of drifted.slice(0, 10)) log(`  ${d.label}`);
    }
  } else {
    log('(knowledge graph unavailable — better-sqlite3 not installed; discovery still written to disk)');
  }
}

async function cmdGenerate(): Promise<void> {
  const name = argv[1]; if (!name) fail('usage: qa generate <name>');
  const e = getEngagement(name);
  const crawlPath = resolve(ROOT, 'engagements', name, '.discovery', 'crawl.json');
  if (!existsSync(crawlPath)) fail(`No discovery data. Run: qa discover ${name}`);

  const crawls = JSON.parse(readFileSync(crawlPath, 'utf8'));
  const map = buildAppMap(name, e.targets.web?.baseUrl ?? '', crawls);
  const cases = synthesize(map);
  const cov = validateCoverage(map, cases);

  const dir = resolve(ROOT, 'engagements', name, '.testcasegen');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'app-map.json'), JSON.stringify(map, null, 2), 'utf8');
  writeFileSync(join(dir, 'testcases.json'), JSON.stringify(cases, null, 2), 'utf8');
  writeFileSync(join(dir, 'testcases.md'), toMarkdown(map, cases, cov), 'utf8');
  writeFileSync(join(dir, 'export.csv'), toBrowserStackCsv(cases, flag('product', name)!), 'utf8');

  log(`${map.modules.length} modules, ${map.stats.pages} pages, ${cases.length} cases`);
  log(`coverage: ${cov.complete ? 'all six directions on every module ✓' : 'INCOMPLETE'}`);
  if (!cov.complete) {
    for (const m of cov.byModule.filter((x) => x.missing.length)) {
      log(`  ${m.module}: missing ${m.missing.join(', ')}`);
    }
  }
  if (map.gaps.length) { log('\ngaps:'); for (const g of map.gaps) log(`  - ${g}`); }
  log(`\nwrote ${dir}/{app-map.json,testcases.json,testcases.md,export.csv}`);
}

async function cmdProbe(): Promise<void> {
  const name = argv[1]; if (!name) fail('usage: qa probe <name>');
  const e = getEngagement(name);
  if (!e.targets.web) fail(`${name} has no web target`);
  const guard = makeGuard(name, newRunId());

  const { findings, notRun } = await runAllProbes(guard, e.targets.web.baseUrl, flag('jwt'));

  const dir = resolve(ROOT, 'engagements', name, 'security-reports');
  mkdirSync(dir, { recursive: true });
  const date = new Date().toISOString().slice(0, 10);

  const L = [`# ${name} — security probe report`, '', `Target: \`${e.targets.web.baseUrl}\` · ${date}`, ''];
  if (findings.length) {
    L.push(`## ${findings.length} finding(s)`, '');
    for (const f of findings) {
      L.push(`### ${f.id} — ${f.title}`, '');
      L.push(`**${f.verdict}** · severity ${f.severity} · priority ${f.priority}`, '');
      L.push(f.description, '');
      L.push(`- Expected: ${f.expected}`, `- Actual: ${f.actual}`, `- Impact: ${f.userImpact}`);
      if (f.fixDirection) L.push(`- Fix direction: ${f.fixDirection}`);
      L.push('', '```', ...f.evidence.map((x) => x.detail ?? x.ref), '```', '');
    }
  } else { L.push('No findings from the automated probes.', ''); }
  if (notRun.length) {
    L.push('## Not run', '');
    for (const nr of notRun) L.push(`- \`${nr.probe}\`: ${nr.reason}`);
    L.push('');
  }
  L.push('## Scope', '', 'These probes catch common misconfigurations. They are not a penetration test:');
  L.push('business-logic flaws (IDOR chains, auth-bypass sequences, SSRF) need a human or an LLM');
  L.push('session using `methodology/bughunt/`.');

  const p = join(dir, `probe-report-${date}.md`);
  writeFileSync(p, L.join('\n') + '\n', 'utf8');
  log(`${findings.length} finding(s), ${notRun.length} probe(s) not run`);
  for (const f of findings) log(`  ${f.verdict.padEnd(14)} ${f.severity.padEnd(8)} ${f.title}`);
  log(`\nwrote ${p}`);
}

function readTickets(name: string) {
  const e = getEngagement(name);
  const file = need('file');
  const tracker = new FileTrackerAdapter(resolve(file));
  return { e, tracker };
}

async function cmdTickets(): Promise<void> {
  const name = argv[1]; if (!name) fail('usage: qa tickets <name> --file tickets.json');
  const { e, tracker } = readTickets(name);
  const ids: string[] = JSON.parse(readFileSync(resolve(need('file')), 'utf8')).order
    ?? Object.keys(JSON.parse(readFileSync(resolve(need('file')), 'utf8')).tickets);

  const drafts = new CommentDrafts(resolve(ROOT, 'engagements', name, 'qa-drafts'));
  const index: Array<{ id: string; title: string; verdict: string; path: string }> = [];
  const counts: Record<string, number> = {};

  for (const id of ids) {
    const t = await tracker.getTicket(id);
    const r = readTicket(t, {
      prodToStaging: e.safety.prodToStaging, prodHosts: e.safety.prodHosts,
    });
    counts[r.classification] = (counts[r.classification] ?? 0) + 1;

    log(`${t.id}  ${r.classification.padEnd(13)} ${t.title.slice(0, 54)}`);
    log(`    ${r.classificationReason}`);
    for (const pr of r.prodRefs) {
      log(`    prod ref [${pr.kind}] ${pr.url} -> ${pr.action.do}`);
    }
    for (const q of r.needsInfo) log(`    needs-info: ${q}`);

    if (r.classification === 'not_testable') {
      const c = buildNotTestableComment({
        why: r.classificationReason,
        commentCount: t.comments.length,
        attachmentCount: t.attachments.length,
        runDate: new Date().toISOString().slice(0, 10),
        build: null,
        criteria: r.criteria.map((x) => ({
          ac: x.ac, covers: x.text.slice(0, 80),
          whyNot: 'QA has no screen or access to exercise it',
        })),
        engineeringEvidence: t.attachments.map((a) => a.name),
        next: 'Engineering to attach evidence, then move the ticket to final review.',
      });
      index.push({ id: t.id, title: t.title, verdict: 'NOT QA-TESTABLE', path: drafts.write(t.id, t.url, c) });
    }
  }

  log('');
  for (const [k, v] of Object.entries(counts)) log(`${k}: ${v}`);
  if (index.length) log(`\ndrafts: ${drafts.index(index)}`);
  log('\nNothing was posted. Drafts are for a human to review and paste.');
}

async function cmdRunbook(): Promise<void> {
  const name = argv[1]; if (!name) fail('usage: qa runbook <name> --file tickets.json');
  const { e, tracker } = readTickets(name);
  const raw = JSON.parse(readFileSync(resolve(need('file')), 'utf8'));
  const ids: string[] = raw.order ?? Object.keys(raw.tickets);

  const tickets: Record<string, RunbookTicket> = {};
  for (const id of ids) {
    const t = await tracker.getTicket(id);
    const r = readTicket(t, { prodToStaging: e.safety.prodToStaging, prodHosts: e.safety.prodHosts });
    const notTestable = r.classification === 'not_testable';
    tickets[id] = {
      id: t.id, title: t.title, url: t.url,
      product: raw.product ?? name, section: t.section, priority: t.priority ?? 'unset',
      classification: r.classification,
      classificationReason: r.classificationReason,
      steps: notTestable
        ? [{ id: `${t.id}-NT`, text: 'Needs-info: not QA-testable — post the prepared comment', expect: 'The comment is posted on the ticket', ac: 'AC-0', src: 'classification' }]
        : r.steps,
      criteria: r.criteria,
      needsInfo: r.needsInfo,
      prodNotes: r.prodRefs.map((p) =>
        `Production URL ${p.url} classified as "${p.kind}" (${(p.confidence * 100).toFixed(0)}% confidence). ` +
        (p.action.do === 'test_staging_equivalent' ? `Test ${p.action.stagingUrl} instead.`
          : p.action.do === 'mark_not_run' ? `Mark NOT RUN: ${p.action.reason}`
          : p.action.do === 'ask' ? `ASK FIRST: ${p.action.question}`
          : `Ignore: ${p.action.reason}`)),
      ...(notTestable ? {
        readyComment: buildNotTestableComment({
          why: r.classificationReason, commentCount: t.comments.length,
          attachmentCount: t.attachments.length,
          runDate: new Date().toISOString().slice(0, 10), build: null,
          criteria: r.criteria.map((x) => ({ ac: x.ac, covers: x.text.slice(0, 80), whyNot: 'QA has no screen or access to exercise it' })),
          engineeringEvidence: t.attachments.map((a) => a.name),
          next: 'Engineering to attach evidence, then move the ticket to final review.',
        }),
      } : {}),
    };
  }

  const journeys = raw.journeys ?? [{
    id: 'J1', title: `${raw.product ?? name} — all tickets`, product: raw.product ?? name,
    tickets: ids, tag: 'Mostly' as const,
    reason: 'No journey plan supplied; one journey holds every ticket.',
    prereqs: ['Staging only. Never sign in to production.'],
  }];

  const data: RunbookData = {
    title: raw.title ?? `${raw.product ?? name} QA runbook`,
    storageKey: raw.storageKey ?? `qa2026-${name}-${new Date().toISOString().slice(0, 10)}`,
    generatedAt: new Date().toISOString(),
    stagingHosts: e.safety.stagingHosts,
    prodHosts: e.safety.prodHosts,
    journeys, tickets,
  };

  const issues = runGate(data);
  log(formatGate(issues));
  if (issues.some((i) => i.severity === 'error')) {
    log('\nRunbook not written — fix the errors above.');
    process.exit(1);
  }

  const out = resolve(flag('out', join(ROOT, 'engagements', name, `runbook.html`))!);
  mkdirSync(resolve(out, '..'), { recursive: true });
  writeFileSync(out, buildRunbookHtml(data), 'utf8');
  const steps = Object.values(tickets).reduce((n, t) => n + t.steps.length, 0);
  log(`\n${Object.keys(tickets).length} tickets, ${journeys.length} journeys, ${steps} steps`);
  log(`wrote ${out}`);
}

async function cmdReleaseGate(): Promise<void> {
  const name = argv[1]; if (!name) fail('usage: qa release-gate <name>');
  const dir = resolve(ROOT, 'engagements', name);
  const covPath = join(dir, '.testcasegen', 'app-map.json');
  const secDir = join(dir, 'security-reports');

  log(`# Release gate — ${name}\n`);
  let ready = true;

  if (!existsSync(covPath)) {
    log('coverage   : INSUFFICIENT EVIDENCE — no app map. Run qa discover + qa generate.');
    ready = false;
  } else {
    const map = JSON.parse(readFileSync(covPath, 'utf8'));
    log(`coverage   : ${map.modules.length} modules, ${map.stats.pages} pages crawled`);

    // An empty app map is not thin coverage — it is a failed run. A site that
    // was down crawls "successfully" with zero modules, and without this the
    // gate would read that absence of findings as absence of problems.
    if (!map.modules.length || !map.stats.pages) {
      log('             EMPTY — nothing was discovered. The site was likely unreachable,');
      log('             the login failed, or the start path was wrong. This is a failed');
      log('             run, not a clean one.');
      ready = false;
    }
    if (map.gaps?.length) { ready = false; for (const g of map.gaps) log(`             gap: ${g}`); }
  }

  if (!existsSync(secDir)) {
    log('security   : INSUFFICIENT EVIDENCE — no probe report. Run qa probe.');
    ready = false;
  } else {
    log('security   : probe report present');
  }

  log('');
  log(ready
    ? 'RECOMMENDATION: READY — limited to the scope actually tested above.'
    : 'RECOMMENDATION: INSUFFICIENT EVIDENCE — required coverage is missing. This is not a pass.');
  process.exit(ready ? 0 : 1);
}

main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
