/**
 * The operating-layer CLI commands.
 *
 * These implement the six stages of the process as day-to-day verbs:
 *
 *   qa triage      stage 1 — read the column, bucket A/B/C/D, diff vs yesterday
 *   qa followup    the engine — batch asks per developer, escalate at 48 h
 *   qa close       stage 5 — record a ticket outcome, gated, draft the comment
 *   qa suites      stage 3/6 — library health, suite membership, promotion plan
 *   qa week        the rhythm — today's plan, or the compressed start
 *   qa report      Thursday sync — one screen per product, targets met/missed
 *   qa guardrails  the six rules, checked against real artifacts
 *
 * Every one of them reads and writes `engagements/<name>/ops/state.json`, so
 * a day builds on the day before instead of starting from a blank sheet.
 */

import { readFileSync, writeFileSync, mkdirSync, existsSync, readdirSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { readTicket, type Ticket } from '../ticketqa/ticket.ts';
import { triage, workOrder, BUCKET_LABEL, type Bucket } from './triage.ts';
import { asksFrom, batch, escalations, isSlotTime, SLOTS_IST, ESCALATE_AFTER_HOURS, type OpenAsk } from './followup.ts';
import { validateTags, weeklyRegressionSuite, automationBacklog, automationCoverage, promote, SUITE_NAME, type LibraryCase } from './suites.ts';
import { validateOutcome, qaComment, weeklyReport, type TicketOutcome } from './metrics.ts';
import { GUARDRAILS, auditArtifact, checkLeases } from './guardrails.ts';
import { OpsStore, weekOf, type OpsState } from './state.ts';
import { WEEK, DEEP_BLOCKS, compressedPlan, dayPlan, RAMP } from './cadence.ts';

export interface Ctx {
  root: string;
  name: string;
  flag: (n: string, d?: string) => string | undefined;
  has: (n: string) => boolean;
  log: (s?: string) => void;
  fail: (m: string) => never;
  engagement: { safety: { prodToStaging: Record<string, string>; prodHosts: string[] } };
}

function store(ctx: Ctx): { s: OpsStore; st: OpsState } {
  const s = OpsStore.for(ctx.root, ctx.name);
  return { s, st: s.load(ctx.name) };
}

function outDir(ctx: Ctx, sub: string): string {
  const d = resolve(ctx.root, 'engagements', ctx.name, 'ops', sub);
  mkdirSync(d, { recursive: true });
  return d;
}

const today = (): string => new Date().toISOString().slice(0, 10);

// ------------------------------------------------------------------ triage

export async function cmdTriage(ctx: Ctx): Promise<void> {
  const file = ctx.flag('file');
  if (!file) ctx.fail('usage: qa triage <name> --file tickets.json');
  const raw = JSON.parse(readFileSync(resolve(file!), 'utf8')) as {
    tickets: Record<string, Ticket>;
    order?: string[];
    assignees?: Record<string, string>;
    meta?: Record<string, { returned?: boolean; ageDays?: number }>;
  };
  const ids = raw.order ?? Object.keys(raw.tickets);

  const read = ids.map((id) => {
    const t = raw.tickets[id];
    if (!t) ctx.fail(`Ticket ${id} is not in the supplied file.`);
    return readTicket(t!, {
      prodToStaging: ctx.engagement.safety.prodToStaging,
      prodHosts: ctx.engagement.safety.prodHosts,
    });
  });

  const { s, st } = store(ctx);
  const prior = s.previous(st);
  const result = triage(ctx.name, read, prior ? { ids: prior.entries.map((e) => e.ticketId) } : undefined, raw.meta ?? {});

  ctx.log(`# Triage — ${ctx.name} — ${today()}`);
  ctx.log('');
  ctx.log(`Ready for QA: ${result.readyForQa}`);
  if (prior) {
    const nw = result.entries.filter((e) => e.isNew).map((e) => e.ticketId);
    ctx.log(`  new since last triage : ${nw.length ? nw.join(', ') : 'none'}`);
    ctx.log(`  left the column       : ${result.left.length ? result.left.join(', ') : 'none'}`);
  } else {
    ctx.log('  (first triage — no diff available yet)');
  }
  ctx.log('');

  for (const b of ['A', 'B', 'C', 'D'] as Bucket[]) {
    const list = result.entries.filter((e) => e.bucket === b);
    ctx.log(`${b}  ${BUCKET_LABEL[b]} — ${list.length}`);
    for (const e of list) {
      ctx.log(`   ${e.ticketId.padEnd(14)} ${e.title.slice(0, 56)}`);
      ctx.log(`      why: ${e.reason}`);
      for (const a of e.asks) ctx.log(`      ask: ${a}`);
    }
    ctx.log('');
  }

  const order = workOrder(result.entries);
  if (order.length) {
    ctx.log('Work order for the deep blocks (Blocker/High first, then oldest):');
    order.forEach((e, i) => ctx.log(`  ${i + 1}. ${e.ticketId}  ${e.title.slice(0, 54)}  [${e.priority ?? 'unset'}]`));
    ctx.log('');
  }

  // Raise asks for B and C, merging with anything already open.
  const fresh = asksFrom(result.entries, raw.assignees ?? {});
  const openKey = (a: OpenAsk): string => `${a.ticketId}::${a.ask}`;
  const existing = new Map(st.asks.map((a) => [openKey(a), a]));
  for (const a of fresh) if (!existing.has(openKey(a))) st.asks.push(a);

  st.triages.push(result);
  if (!st.weekStart || st.weekStart.weekOf !== weekOf()) {
    st.weekStart = { weekOf: weekOf(), readyForQa: result.readyForQa };
  }
  s.save(st);

  const esc = escalations(st.asks);
  if (esc.length) {
    ctx.log(`${esc.length} ask(s) past the ${ESCALATE_AFTER_HOURS} h clock — run: qa followup ${ctx.name}`);
  }
  ctx.log(`state: engagements/${ctx.name}/ops/state.json`);
}

// ---------------------------------------------------------------- followup

export async function cmdFollowup(ctx: Ctx): Promise<void> {
  const { s, st } = store(ctx);
  const open = st.asks.filter((a) => !a.answeredAt);

  if (ctx.flag('answered')) {
    const id = ctx.flag('answered')!;
    let n = 0;
    for (const a of st.asks) {
      if (a.ticketId === id && !a.answeredAt) { a.answeredAt = new Date().toISOString(); n++; }
    }
    s.save(st);
    ctx.log(`${n} ask(s) on ${id} marked answered — re-run qa triage to move it back to bucket A.`);
    return;
  }

  if (!open.length) { ctx.log('No open asks. Nothing to chase.'); return; }

  const now = new Date();
  if (!isSlotTime(now)) {
    ctx.log(`Note: it is not a follow-up slot (${SLOTS_IST.join(' / ')} IST). Drafts are written anyway; send them at the slot, not inside a deep block.`);
    ctx.log('');
  }

  const batches = batch(open);
  const dir = outDir(ctx, 'followups');
  const stamp = today();

  for (const b of batches) {
    const p = join(dir, `${stamp}-${b.owner.replace(/[^a-z0-9]+/gi, '-')}.md`);
    const body = [
      `# Follow-up — ${b.owner} — ${stamp}`,
      '', '## Slack (one message, paste as-is)', '', '```', b.slack, '```', '',
      '## Asana comments (one per ticket, so the record lives on the card)', '',
      ...b.asanaComments.flatMap((c) => [`### ${c.ticketId} — ${c.ticketUrl}`, '', '```', c.body, '```', '']),
    ].join('\n');
    const audit = auditArtifact(body, st.leases);
    if (!audit.ok) {
      ctx.log(`REFUSED to write ${b.owner}'s draft — guardrail violation:`);
      for (const v of audit.violations) ctx.log(`   ${v.guardrail}: ${v.detail}`);
      continue;
    }
    writeFileSync(p, body);
    for (const a of b.asks) a.chasedAt.push(now.toISOString());
    ctx.log(`${b.owner.padEnd(16)} ${b.asks.length} ask(s) across ${new Set(b.asks.map((x) => x.ticketId)).size} ticket(s)  -> ${p}`);
  }

  const esc = escalations(st.asks, now);
  if (esc.length) {
    ctx.log('');
    ctx.log(`ESCALATE — past ${ESCALATE_AFTER_HOURS} h with no answer:`);
    for (const e of esc) {
      ctx.log(`  ${e.ticketId}  owner ${e.owner}  open ${e.hoursOpen} h`);
      ctx.log(`     ${e.action}`);
    }
    ctx.log('These go to the Blocked column and into Thursday’s report.');
  }

  s.save(st);
  ctx.log('');
  ctx.log('Nothing was sent. Paste the drafts at the slot.');
}

// ------------------------------------------------------------------- close

export async function cmdClose(ctx: Ctx): Promise<void> {
  const file = ctx.flag('file');
  if (!file) ctx.fail('usage: qa close <name> --file outcome.json  (or --file outcomes.json with {"outcomes":[...]})');
  const raw = JSON.parse(readFileSync(resolve(file!), 'utf8'));
  const outcomes: TicketOutcome[] = Array.isArray(raw) ? raw : raw.outcomes ?? [raw];

  const { s, st } = store(ctx);
  const dir = outDir(ctx, 'qa-comments');
  let refused = 0;

  for (const o of outcomes) {
    const problems = validateOutcome(o, resolve(ctx.root, 'engagements', ctx.name));
    if (problems.length) {
      refused++;
      ctx.log(`${o.ticketId}  REFUSED`);
      for (const p of problems) ctx.log(`     ${p.problem}`);
      continue;
    }
    const comment = qaComment(o);
    const audit = auditArtifact(comment, st.leases);
    if (!audit.ok) {
      refused++;
      ctx.log(`${o.ticketId}  REFUSED — guardrail violation`);
      for (const v of audit.violations) ctx.log(`     ${v.guardrail}: ${v.detail}`);
      continue;
    }
    const p = join(dir, `${o.ticketId.replace(/[^a-z0-9._-]+/gi, '-')}.md`);
    writeFileSync(p, `# ${o.ticketId} — ${o.title}\n\n${o.url}\n\nMove to: **${o.disposition === 'PASS' ? 'Final review' : o.disposition === 'FAIL' ? 'QA Rejected' : 'Blocked'}**\n\n---\n\n${comment}\n`);
    st.outcomes = st.outcomes.filter((x) => x.ticketId !== o.ticketId);
    st.outcomes.push({ ...o, closedAt: o.closedAt ?? new Date().toISOString() });
    ctx.log(`${o.ticketId.padEnd(14)} ${o.disposition.padEnd(8)} -> ${p}`);
  }

  s.save(st);
  ctx.log('');
  ctx.log(`${outcomes.length - refused} closed, ${refused} refused.`);
  if (refused) ctx.log('Refusals are the "never report a result nobody ran" guardrail. Record the missing runs, then re-run.');
  ctx.log('Comments are drafts. Nothing was posted.');
}

// ------------------------------------------------------------------ suites

export async function cmdSuites(ctx: Ctx): Promise<void> {
  const { s, st } = store(ctx);

  const file = ctx.flag('import');
  if (file) {
    const lib = JSON.parse(readFileSync(resolve(file), 'utf8')) as LibraryCase[];
    const problems = validateTags(lib);
    if (problems.length) {
      ctx.log(`Import refused — ${problems.length} case(s) missing required tags:`);
      for (const p of problems.slice(0, 20)) ctx.log(`  ${p.caseId}: missing ${p.missing.join(', ')}`);
      ctx.log('\nEvery case needs Product · Module · Priority · Type · Automatable · Ticket id.');
      process.exitCode = 1;
      return;
    }
    st.library = lib;
    s.save(st);
    ctx.log(`Imported ${lib.length} cases.`);
  }

  const lib = st.library;
  if (!lib.length) {
    ctx.log('Library is empty. Import it with: qa suites <name> --import library.json');
    return;
  }

  const reg = weeklyRegressionSuite(lib);
  const cov = automationCoverage(lib);
  const backlog = automationBacklog(lib);

  ctx.log(`# Library — ${ctx.name}`);
  ctx.log('');
  ctx.log(`${lib.length} cases across ${new Set(lib.map((c) => c.tags.module)).size} modules`);
  ctx.log('');
  ctx.log(`${SUITE_NAME['ticket-runs']}: ${lib.length} (cleared as tickets close)`);
  ctx.log(`${SUITE_NAME.automation}: ${lib.filter((c) => c.tags.automatable === 'yes').length} automatable, ${lib.filter((c) => c.tags.scriptId).length} scripted`);
  ctx.log(`${SUITE_NAME['weekly-regression']}: ${reg.length} curated P0/P1`);
  ctx.log('');
  ctx.log(`Automation coverage: ${cov.automated}/${cov.totalRegression} = ${cov.pct}%  (target 40% by wk 4, 70% end Q1)`);
  ctx.log('');

  if (backlog.length) {
    ctx.log('Automation backlog, ranked by manual minutes saved per week:');
    backlog.slice(0, 10).forEach((c, i) =>
      ctx.log(`  ${String(i + 1).padStart(2)}. ${String(c.minutesSavedPerWeek).padStart(4)} min/wk  ${c.caseId.padEnd(12)} ${c.title.slice(0, 48)}  [${c.module}]`));
    ctx.log('');
  }

  const passed = st.outcomes.filter((o) => o.disposition === 'PASS').map((o) => o.ticketId);
  if (passed.length) {
    const plan = promote({ lib, passedTicketIds: passed });
    ctx.log(`Promotion plan from ${passed.length} passed ticket(s):`);
    ctx.log(`  -> regression suite : ${plan.toRegression.length} case(s)`);
    ctx.log(`  -> automation queue : ${plan.toAutomation.length} case(s)`);
    if (plan.toRetire.length) ctx.log(`  -> retire           : ${plan.toRetire.length} case(s)`);
    const p = join(outDir(ctx, 'promotion'), `${today()}.json`);
    writeFileSync(p, JSON.stringify(plan, null, 2));
    ctx.log(`  wrote ${p}`);
    ctx.log('  (a plan, not a mutation — promotion changes the shared library, so it stays reviewed)');
  }
}

// -------------------------------------------------------------------- week

export async function cmdWeek(ctx: Ctx): Promise<void> {
  const { st } = store(ctx);

  if (ctx.has('compressed') || ctx.has('start-now')) {
    const hours = Number(ctx.flag('hours-per-day', '6'));
    const plan = compressedPlan({ hoursPerDay: hours, done: st.rampDone });
    ctx.log('# Compressed start — the ramp folded into consecutive working days');
    ctx.log('');
    ctx.log(`Budget ${hours} h/day. Assisted steps are costed at 40% because they run while you test.`);
    ctx.log('');
    for (const d of plan) {
      ctx.log(`${d.label}  (~${d.hours} h hands-on)`);
      for (const s of d.steps) ctx.log(`   ${s.assisted ? '[assisted]' : '[you]     '} ${s.what}`);
      ctx.log('');
    }
    const left = RAMP.filter((r) => !st.rampDone.includes(r.id) && !plan.some((d) => d.steps.includes(r)));
    if (left.length) {
      ctx.log('Unplaced (prerequisite not satisfiable yet):');
      for (const r of left) ctx.log(`   ${r.what}  — needs ${r.needs.join(', ')}`);
      ctx.log('');
    }
    ctx.log(`Mark progress: qa week ${ctx.name} --done <step-id>`);
    ctx.log(`Step ids: ${RAMP.map((r) => r.id).join(', ')}`);
    return;
  }

  if (ctx.flag('done')) {
    const { s, st: st2 } = store(ctx);
    const id = ctx.flag('done')!;
    if (!RAMP.some((r) => r.id === id)) ctx.fail(`Unknown ramp step "${id}". Known: ${RAMP.map((r) => r.id).join(', ')}`);
    if (!st2.rampDone.includes(id)) st2.rampDone.push(id);
    s.save(st2);
    ctx.log(`marked done: ${id}  (${st2.rampDone.length}/${RAMP.length})`);
    return;
  }

  const d = dayPlan();
  ctx.log(`# ${today()} — ${d ? `${d.day} · ${d.title}` : 'weekend (no plan)'}`);
  ctx.log('');
  if (d) {
    for (const b of d.blocks) ctx.log(`  ${b.at}  ${b.what}${b.minutes ? `  (${b.minutes} min)` : ''}`);
    ctx.log('');
    ctx.log(`Deep blocks: ${DEEP_BLOCKS.join('  and  ')} — no follow-ups inside them.`);
  } else {
    ctx.log('  Steady-state week:');
    for (const w of WEEK) ctx.log(`   ${w.day}  ${w.title}`);
  }
}

// ------------------------------------------------------------------ report

export async function cmdReport(ctx: Ctx): Promise<void> {
  const { st } = store(ctx);
  const latest = st.triages[st.triages.length - 1];
  const wk = weekOf();
  const inWeek = st.outcomes.filter((o) => weekOf(new Date(o.closedAt)) === wk);

  // Ready for QA "now" is the last triage MINUS whatever has been closed
  // since it ran. Reading the triage count raw makes the headline target
  // unreachable: a week where every ticket was closed still reports the
  // Monday number, because nothing decrements it on close.
  const closedSince = new Set(
    st.outcomes
      .filter((o) => !latest || new Date(o.closedAt) >= new Date(latest.at))
      .map((o) => o.ticketId),
  );
  const stillOpenIds = (latest?.entries ?? [])
    .map((e) => e.ticketId)
    .filter((id) => !closedSince.has(id));
  const stillOpen = latest ? stillOpenIds.length : 0;

  const regFile = ctx.flag('regression');
  const regression = regFile ? JSON.parse(readFileSync(resolve(regFile), 'utf8')) : undefined;

  const rep = weeklyReport({
    product: ctx.flag('product', ctx.name)!,
    weekOf: wk,
    readyForQaStart: st.weekStart?.readyForQa ?? latest?.readyForQa ?? 0,
    outcomes: inWeek,
    stillOpen,
    regression,
    automation: automationCoverage(st.library),
    manualRegressionHours: ctx.flag('manual-hours') ? Number(ctx.flag('manual-hours')) : undefined,
    followUpMinutesPerDay: ctx.flag('followup-minutes') ? Number(ctx.flag('followup-minutes')) : undefined,
    asks: [],
  });

  const L: string[] = [];
  L.push(`# Thursday sync — ${rep.product} — week of ${rep.weekOf}`, '');
  L.push(`**Ready for QA:** ${rep.readyForQaStart} at start of week → **${rep.readyForQaNow}** now  (target 0)`, '');
  L.push(`**Tickets:** ${rep.passed} passed · ${rep.rejected} rejected · ${rep.blocked.length} blocked`, '');
  if (rep.onDevEvidence) {
    L.push(
      `_${rep.onDevEvidence} of the passed ticket(s) closed with at least one criterion accepted on ` +
      `developer evidence rather than verified by QA._`,
      '',
    );
  }
  if (rep.blocked.length) {
    L.push('Blocked, with owner and the exact ask:', '');
    for (const b of rep.blocked) L.push(`- **${b.ticketId}** — owner **${b.owner}** — ${b.ask}`);
    L.push('');
  }
  L.push(`**Average days in Ready for QA:** ${rep.avgDaysInColumn ?? 'not recorded'}`, '');
  if (rep.regression) {
    L.push(`**Wednesday regression:** ${rep.regression.casesRun} cases run, ${rep.regression.passPct}% pass, ${rep.regression.flaky} flaky`);
    const bugs = Object.entries(rep.regression.newBugsBySeverity).map(([k, v]) => `${v} ${k}`).join(', ');
    L.push(`New bugs by severity: ${bugs || 'none'}`, '');
  } else {
    L.push('**Wednesday regression:** not recorded this week.', '');
  }
  L.push(`**Automation coverage:** ${rep.automation.automated}/${rep.automation.totalRegression} regression cases = **${rep.automation.pct}%**`, '');
  L.push('## Targets', '');
  for (const t of rep.targets) L.push(`- ${t.met ? '✅' : '❌'} ${t.name} — target ${t.target}, actual ${t.actual}`);
  L.push('');
  const open = st.asks.filter((a) => !a.answeredAt);
  if (open.length) {
    L.push('## Asks for the team', '');
    const byOwner = new Map<string, OpenAsk[]>();
    for (const a of open) byOwner.set(a.owner, [...(byOwner.get(a.owner) ?? []), a]);
    for (const [owner, list] of byOwner) {
      L.push(`- **${owner}** — ${new Set(list.map((x) => x.ticketId)).size} ticket(s): ${[...new Set(list.map((x) => x.ticketId))].join(', ')}`);
    }
    L.push('');
  }
  L.push('---', '', '_Every number above is derived from recorded case results. Nothing is claimed that nobody ran._');

  const body = L.join('\n');
  const p = join(outDir(ctx, 'reports'), `${wk}-${ctx.name}.md`);
  writeFileSync(p, body);
  ctx.log(body);
  ctx.log('');
  ctx.log(`wrote ${p}`);
}

// -------------------------------------------------------------- guardrails

export async function cmdGuardrails(ctx: Ctx): Promise<void> {
  const { st } = store(ctx);
  ctx.log(`# Guardrails — ${ctx.name}`, );
  ctx.log('');
  for (const g of GUARDRAILS) {
    ctx.log(`• ${g.rule}`);
    ctx.log(`    enforced by: ${g.enforcedBy}`);
  }
  ctx.log('');

  const leaseProblems = checkLeases(st.leases);
  ctx.log(`Shared-fixture leases: ${st.leases.filter((l) => !l.releasedAt).length} held, ${leaseProblems.length} problem(s)`);
  for (const p of leaseProblems) ctx.log(`   ${p.fixture}: ${p.problem}`);
  ctx.log('');

  const scan = ctx.flag('scan');
  if (scan) {
    const dir = resolve(scan);
    if (!existsSync(dir)) ctx.fail(`No such path: ${dir}`);
    const files = readdirSync(dir, { recursive: true, encoding: 'utf8' })
      .filter((f) => /\.(md|txt|json|csv|html)$/i.test(f));
    let bad = 0;
    for (const f of files) {
      const p = join(dir, f);
      let text = '';
      try { text = readFileSync(p, 'utf8'); } catch { continue; }
      const a = auditArtifact(text, st.leases);
      if (!a.ok) {
        bad++;
        ctx.log(`${p}`);
        for (const v of a.violations) ctx.log(`   ${v.guardrail}: ${v.detail}`);
      }
    }
    ctx.log(`scanned ${files.length} artifact(s), ${bad} with violations`);
    if (bad) process.exitCode = 1;
  } else {
    ctx.log('Scan real artifacts with: qa guardrails <name> --scan engagements/<name>');
  }
}
