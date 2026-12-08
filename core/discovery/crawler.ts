/**
 * Breadth-first discovery crawler.
 *
 * Everything it records is `observed` — read out of the live DOM. Nothing
 * here is guessed, and nothing is hand-typed. Destructive URLs are never
 * visited; the guard refuses them and the crawler records the refusal as
 * role-boundary signal rather than swallowing it.
 */

import type { Session } from '../contracts/index.ts';
import type { SafetyGuard } from '../safety/guard.ts';
import { SafetyViolation } from '../safety/guard.ts';
import { isDestructivePath } from '../safety/environment.ts';

export interface DiscoveredForm {
  /** Accessible name if we could resolve one, else the selector. */
  name: string;
  selector: string;
  action: string | null;
  method: string;
  fields: Array<{
    name: string; type: string; required: boolean; label: string | null;
    /** Best stable locator we could find, in preference order. */
    locator: string;
  }>;
  submitLabel: string | null;
}

export interface DiscoveredAction {
  label: string;
  role: string;
  locator: string;
  href: string | null;
}

export interface DiscoveredPage {
  url: string;
  path: string;
  title: string;
  status: 'ok' | 'blocked' | 'error';
  /** Set when status is blocked/error — never silently empty. */
  reason?: string;
  headings: string[];
  forms: DiscoveredForm[];
  actions: DiscoveredAction[];
  links: string[];
  /** True if the page has a data-testid anywhere — feeds the coverage gap report. */
  hasTestIds: boolean;
}

export interface CrawlResult {
  persona: string;
  startedAt: string;
  endedAt: string;
  pages: DiscoveredPage[];
  /** Pages this persona was refused — real role-boundary evidence. */
  blocked: Array<{ url: string; reason: string }>;
  /** URLs we chose not to visit, with why. Absence must be visible. */
  skipped: Array<{ url: string; reason: string }>;
}

export interface CrawlOptions {
  startPath: string;
  maxPages: number;
  maxDepth: number;
  baseUrl: string;
}

const EXTRACT_SRC = `() => {
  const vis = (el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none';
  };
  const loc = (el) => {
    if (el.getAttribute('data-testid')) return '[data-testid="' + el.getAttribute('data-testid') + '"]';
    if (el.id) return '#' + CSS.escape(el.id);
    if (el.getAttribute('name')) return '[name="' + el.getAttribute('name') + '"]';
    if (el.getAttribute('aria-label')) return '[aria-label="' + el.getAttribute('aria-label') + '"]';
    const t = (el.textContent || '').trim().slice(0, 40);
    return t ? el.tagName.toLowerCase() + ':has-text("' + t.replace(/"/g, '\\\\"') + '")' : el.tagName.toLowerCase();
  };
  const labelFor = (inp) => {
    if (inp.getAttribute('aria-label')) return inp.getAttribute('aria-label');
    if (inp.id) { const l = document.querySelector('label[for="' + CSS.escape(inp.id) + '"]'); if (l) return l.textContent.trim(); }
    const p = inp.closest('label');
    return p ? p.textContent.trim() : (inp.getAttribute('placeholder') || null);
  };

  const forms = [...document.querySelectorAll('form')].filter(vis).map((f) => ({
    name: f.getAttribute('aria-label') || f.getAttribute('name') || f.getAttribute('id') || 'form',
    selector: loc(f),
    action: f.getAttribute('action'),
    method: (f.getAttribute('method') || 'GET').toUpperCase(),
    fields: [...f.querySelectorAll('input,select,textarea')]
      .filter((i) => i.type !== 'hidden')
      .map((i) => ({
        name: i.getAttribute('name') || i.getAttribute('id') || '',
        type: i.getAttribute('type') || i.tagName.toLowerCase(),
        required: i.hasAttribute('required') || i.getAttribute('aria-required') === 'true',
        label: labelFor(i),
        locator: loc(i),
      })),
    submitLabel: (() => {
      const b = f.querySelector('button[type="submit"],input[type="submit"],button:not([type])');
      return b ? (b.textContent || b.value || '').trim() || null : null;
    })(),
  }));

  const actions = [...document.querySelectorAll('button,a[href],[role="button"],[role="link"]')]
    .filter(vis)
    .map((el) => ({
      label: (el.getAttribute('aria-label') || el.textContent || '').trim().slice(0, 80),
      role: el.getAttribute('role') || el.tagName.toLowerCase(),
      locator: loc(el),
      href: el.getAttribute('href'),
    }))
    .filter((a) => a.label.length > 0)
    .slice(0, 200);

  return {
    title: document.title,
    headings: [...document.querySelectorAll('h1,h2')].map((h) => h.textContent.trim()).filter(Boolean).slice(0, 30),
    forms,
    actions,
    links: [...document.querySelectorAll('a[href]')].map((a) => a.href).slice(0, 300),
    hasTestIds: document.querySelector('[data-testid]') !== null,
  };
}`;

export async function crawl(
  session: Session & { page?: unknown },
  guard: SafetyGuard,
  opts: CrawlOptions,
): Promise<CrawlResult> {
  const startedAt = new Date().toISOString();
  const origin = new URL(opts.baseUrl).origin;
  const seen = new Set<string>();
  const pages: DiscoveredPage[] = [];
  const blocked: CrawlResult['blocked'] = [];
  const skipped: CrawlResult['skipped'] = [];

  const queue: Array<{ url: string; depth: number }> = [
    { url: new URL(opts.startPath, opts.baseUrl).toString(), depth: 0 },
  ];

  while (queue.length && pages.length < opts.maxPages) {
    const { url, depth } = queue.shift()!;
    const norm = normalize(url);
    if (seen.has(norm)) continue;
    seen.add(norm);

    if (isDestructivePath(url)) {
      skipped.push({ url, reason: 'destructive action URL — never visited' });
      continue;
    }
    if (new URL(url).origin !== origin) {
      skipped.push({ url, reason: 'off-origin' });
      continue;
    }

    try {
      await session.goto(url);
    } catch (e) {
      if (e instanceof SafetyViolation) {
        blocked.push({ url, reason: e.message });
      } else {
        pages.push({
          url, path: pathOf(url), title: '', status: 'error',
          reason: (e as Error).message, headings: [], forms: [], actions: [],
          links: [], hasTestIds: false,
        });
      }
      continue;
    }

    const landed = await session.url();
    // A redirect to login while crawling as a role IS the role boundary.
    if (/\/(login|signin|sign-in|auth)\b/i.test(landed) && !/\/(login|signin)/i.test(url)) {
      blocked.push({ url, reason: `redirected to ${pathOf(landed)} — not authorised for this persona` });
      continue;
    }

    const page = (session as {
      page: { evaluate: (f: string | (() => unknown)) => Promise<unknown> };
    }).page;
    // Wrapped in parentheses and invoked: evaluate() receives an expression
    // string, so a bare arrow-function source would evaluate to a function
    // value rather than its result.
    const data = (await page.evaluate(`(${EXTRACT_SRC})()`)) as
      Omit<DiscoveredPage, 'url' | 'path' | 'status'>;

    pages.push({ url: landed, path: pathOf(landed), status: 'ok', ...data });

    if (depth < opts.maxDepth) {
      for (const href of data.links) {
        try {
          const u = new URL(href, landed);
          if (u.origin !== origin) continue;
          const n = normalize(u.toString());
          if (!seen.has(n)) queue.push({ url: u.toString(), depth: depth + 1 });
        } catch { /* unparseable href */ }
      }
    }
  }

  return { persona: session.persona, startedAt, endedAt: new Date().toISOString(), pages, blocked, skipped };
}

function normalize(u: string): string {
  try {
    const x = new URL(u);
    x.hash = '';
    return x.toString().replace(/\/$/, '');
  } catch { return u; }
}

function pathOf(u: string): string {
  try { return new URL(u).pathname; } catch { return u; }
}
