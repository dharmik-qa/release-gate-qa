/**
 * App map: the merged, per-persona view of what discovery found.
 * Modules are derived from URL structure plus headings — observed, not named
 * by hand.
 */

import type { CrawlResult, DiscoveredPage } from '../discovery/crawler.ts';

export interface AppModule {
  name: string;
  /** URL path prefix that defines the module, e.g. "/settings". */
  prefix: string;
  pages: DiscoveredPage[];
  /** Personas that could reach it, and those that were refused. */
  reachableBy: string[];
  blockedFor: string[];
}

export interface AppMap {
  engagement: string;
  baseUrl: string;
  generatedAt: string;
  personas: string[];
  modules: AppModule[];
  /** Coverage gaps the map itself can see. Absence must be visible. */
  gaps: string[];
  stats: {
    pages: number;
    forms: number;
    actions: number;
    pagesWithTestIds: number;
    blocked: number;
    skipped: number;
  };
}

export function buildAppMap(
  engagement: string,
  baseUrl: string,
  crawls: CrawlResult[],
): AppMap {
  const byPrefix = new Map<string, AppModule>();
  const blockedByPersona = new Map<string, Set<string>>();

  for (const c of crawls) {
    for (const b of c.blocked) {
      const pre = prefixOf(safePath(b.url));
      if (!blockedByPersona.has(pre)) blockedByPersona.set(pre, new Set());
      blockedByPersona.get(pre)!.add(c.persona);
    }
    for (const p of c.pages) {
      if (p.status !== 'ok') continue;
      const pre = prefixOf(p.path);
      let m = byPrefix.get(pre);
      if (!m) {
        m = { name: moduleName(pre, p), prefix: pre, pages: [], reachableBy: [], blockedFor: [] };
        byPrefix.set(pre, m);
      }
      if (!m.pages.some((x) => x.path === p.path)) m.pages.push(p);
      if (!m.reachableBy.includes(c.persona)) m.reachableBy.push(c.persona);
    }
  }

  for (const [pre, personas] of blockedByPersona) {
    const m = byPrefix.get(pre);
    if (m) m.blockedFor = [...personas].filter((p) => !m.reachableBy.includes(p));
  }

  const modules = [...byPrefix.values()].sort((a, b) => a.prefix.localeCompare(b.prefix));
  const pages = modules.flatMap((m) => m.pages);
  const forms = pages.reduce((n, p) => n + p.forms.length, 0);
  const actions = pages.reduce((n, p) => n + p.actions.length, 0);
  const withIds = pages.filter((p) => p.hasTestIds).length;

  const gaps: string[] = [];
  if (pages.length && withIds / pages.length < 0.5) {
    gaps.push(
      `Only ${withIds}/${pages.length} pages expose data-testid. Generated locators will ` +
      `fall back to text matching, which breaks on copy changes. Ask engineering for test ids.`,
    );
  }
  const noForms = modules.filter((m) => m.pages.every((p) => !p.forms.length));
  if (noForms.length) {
    gaps.push(
      `${noForms.length} module(s) have no discoverable form (${noForms.map((m) => m.name).join(', ')}) — ` +
      `input coverage there cannot be generated mechanically.`,
    );
  }
  if (crawls.length < 2) {
    gaps.push('Only one persona crawled — role-boundary coverage cannot be derived. Crawl at least two roles.');
  }

  return {
    engagement, baseUrl, generatedAt: new Date().toISOString(),
    personas: crawls.map((c) => c.persona),
    modules, gaps,
    stats: {
      pages: pages.length, forms, actions, pagesWithTestIds: withIds,
      blocked: crawls.reduce((n, c) => n + c.blocked.length, 0),
      skipped: crawls.reduce((n, c) => n + c.skipped.length, 0),
    },
  };
}

function safePath(u: string): string {
  try { return new URL(u).pathname; } catch { return u; }
}

function prefixOf(path: string): string {
  const seg = path.split('/').filter(Boolean);
  return seg.length ? `/${seg[0]}` : '/';
}

function moduleName(prefix: string, p: DiscoveredPage): string {
  if (prefix === '/') return 'Home';
  const fromHeading = p.headings[0]?.trim();
  const slug = prefix.replace(/^\//, '').replace(/[-_]/g, ' ');
  const title = slug.replace(/\b\w/g, (c) => c.toUpperCase());
  return fromHeading && fromHeading.length < 40 ? fromHeading : title;
}
