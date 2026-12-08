/**
 * Playwright driver. Uses the Playwright LIBRARY, never `@playwright/test`
 * (banned in eslint.config.js) — the runner in `core/runner` owns execution,
 * so a second test framework would mean two sources of truth for results.
 */

import { mkdirSync } from 'node:fs';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Browser, BrowserContext, Page } from 'playwright';
import type { Driver, DriverOpenOptions, Session } from '../../contracts/index.ts';
import type { SafetyGuard } from '../../safety/guard.ts';

export class PlaywrightSession implements Session {
  readonly platform = 'web' as const;

  constructor(
    readonly persona: string,
    private readonly browser: Browser,
    private readonly context: BrowserContext,
    readonly page: Page,
    private readonly baseUrl: string,
    private readonly guard: SafetyGuard,
    private readonly evidenceDir: string,
  ) {
    mkdirSync(evidenceDir, { recursive: true });
  }

  async goto(path: string): Promise<void> {
    const url = path.startsWith('http') ? path : new URL(path, this.baseUrl).toString();
    this.guard.checkNavigation(url); // throws before any traffic leaves
    await this.page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30_000 });
  }

  async url(): Promise<string> { return this.page.url(); }
  async title(): Promise<string> { return this.page.title(); }

  async screenshot(label: string): Promise<string> {
    const safe = label.replace(/[^a-z0-9._-]+/gi, '-').slice(0, 80);
    const p = join(this.evidenceDir, `${Date.now()}-${safe}.png`);
    await this.page.screenshot({ path: p, fullPage: true });
    return p;
  }

  async close(): Promise<void> {
    await this.context.close().catch(() => {});
    await this.browser.close().catch(() => {});
  }
}

export class PlaywrightDriver implements Driver {
  readonly platform = 'web' as const;
  constructor(private readonly guard: SafetyGuard, private readonly evidenceRoot: string) {}

  async open(o: DriverOpenOptions): Promise<Session> {
    const { chromium } = await import('playwright');
    const browser = await chromium.launch({ headless: o.headless ?? true });
    const storageState =
      o.storageStatePath && existsSync(o.storageStatePath) ? o.storageStatePath : undefined;
    const context = await browser.newContext({
      storageState,
      viewport: { width: 1440, height: 900 },
      ignoreHTTPSErrors: false,
      ...(o.timezoneId ? { timezoneId: o.timezoneId } : {}),
    });

    // Second line of defence: the guard also screens requests the page
    // itself initiates, which the navigation check never sees.
    await context.route('**/*', async (route) => {
      const req = route.request();
      const d = this.guard.inspect(req.url(), req.method());
      if (d.kind === 'denied') return route.abort('blockedbyclient');
      return route.continue();
    });

    const page = await context.newPage();
    const dir = resolve(this.evidenceRoot, o.engagement, o.persona);
    return new PlaywrightSession(o.persona, browser, context, page, o.baseUrl, this.guard, dir);
  }
}
