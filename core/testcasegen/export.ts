/** Exporters: BrowserStack Test Management CSV, and human-readable markdown. */

import type { TestCase } from '../contracts/index.ts';
import type { AppMap } from './appMap.ts';
import type { CoverageReport } from './synthesize.ts';

function csvCell(s: string): string {
  const v = s.replace(/\r?\n/g, '\n');
  return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

/**
 * BrowserStack Test Management import format. Folder Path groups by
 * product/module so the suite lands in a readable tree.
 */
export function toBrowserStackCsv(cases: TestCase[], productName: string): string {
  const header = [
    'Title', 'Folder Path', 'Description', 'Preconditions',
    'Steps', 'Expected Result', 'Priority', 'Test Case Type',
    'Automation Status', 'Tags',
  ];
  const rows = cases.map((c) => [
    c.title,
    `${productName}/${c.module}/${directionFolder(c.direction)}`,
    `Derived from: ${c.derivedFrom}`,
    c.personas.length ? `Signed in as: ${c.personas.join(' / ')}` : 'None',
    c.steps.map((s, i) => `${i + 1}. ${s.text}`).join('\n'),
    c.steps.map((s, i) => `${i + 1}. ${s.expect}`).join('\n'),
    c.priority,
    directionFolder(c.direction),
    'Not Automated',
    c.tags.join(','),
  ]);
  return [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\n') + '\n';
}

function directionFolder(d: string): string {
  return d.split('_').map((w) => w[0]!.toUpperCase() + w.slice(1)).join(' ');
}

export function toMarkdown(map: AppMap, cases: TestCase[], cov: CoverageReport): string {
  const L: string[] = [];
  L.push(`# ${map.engagement} — generated test suite`, '');
  L.push(`Target: \`${map.baseUrl}\` · Generated ${map.generatedAt}`, '');
  L.push(`${cases.length} cases across ${map.modules.length} modules, ${map.personas.length} personas.`, '');

  L.push('## Coverage', '');
  L.push('| Module | Happy | Negative | Edge | Role | UI/UX | Integration | Complete |');
  L.push('|---|---|---|---|---|---|---|---|');
  for (const m of cov.byModule) {
    L.push(
      `| ${m.module} | ${m.counts.happy_path} | ${m.counts.negative_path} | ${m.counts.edge_case} | ` +
      `${m.counts.role_boundary} | ${m.counts.ui_ux} | ${m.counts.integration} | ${m.missing.length ? '❌ ' + m.missing.join(', ') : '✅'} |`,
    );
  }
  L.push('');

  if (map.gaps.length) {
    L.push('## Known gaps', '');
    for (const g of map.gaps) L.push(`- ${g}`);
    L.push('');
  }

  for (const m of map.modules) {
    const mine = cases.filter((c) => c.module === m.name);
    if (!mine.length) continue;
    L.push(`## ${m.name}`, '');
    L.push(`Paths: ${m.pages.map((p) => `\`${p.path}\``).join(', ')}`, '');
    if (m.blockedFor.length) L.push(`Refused for: ${m.blockedFor.join(', ')}`, '');
    for (const c of mine) {
      L.push(`### ${c.id} — ${c.title}`, '');
      L.push(`\`${c.direction}\` · ${c.priority} · personas: ${c.personas.join(', ')}`, '');
      L.push(`Derived from: \`${c.derivedFrom}\``, '');
      L.push('| # | Step | Expect | AC | Source |');
      L.push('|---|---|---|---|---|');
      c.steps.forEach((s, i) => {
        L.push(`| ${i + 1} | ${s.text} | ${s.expect} | ${s.ac} | \`${s.src}\` |`);
      });
      L.push('');
    }
  }
  return L.join('\n');
}
