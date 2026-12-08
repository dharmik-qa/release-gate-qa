/**
 * The guard. Every HTTP request and every navigation in this system goes
 * through `SafetyGuard.fetch` or `SafetyGuard.checkNavigation`. There is no
 * second path to the network — `eslint.config.js` bans bare `fetch` outside
 * this file so the rule is mechanical, not documentary.
 */

import type { EnvironmentPolicy, UrlDisposition } from './environment.ts';
import { classifyUrl, stripCredentials, isDestructivePath } from './environment.ts';
import { classifyAction, type ActionDescriptor, type ActionTier } from './classifier.ts';
import type { AuditTrail } from './audit.ts';

export interface GuardOptions {
  policy: EnvironmentPolicy;
  audit: AuditTrail;
  /** Max requests per minute before the budget trips. */
  rateLimitPerMinute: number;
  /** Consecutive 5xx responses that trip the kill switch. */
  killSwitchAfter5xx: number;
  /** Destructive-tier actions need this to be true, set by human sign-off. */
  destructiveApproved: boolean;
  runId: string;
}

export class SafetyViolation extends Error {
  constructor(message: string, readonly disposition?: UrlDisposition) {
    super(message);
    this.name = 'SafetyViolation';
  }
}

export class KillSwitchTripped extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'KillSwitchTripped';
  }
}

export class SafetyGuard {
  private timestamps: number[] = [];
  private consecutive5xx = 0;
  private tripped = false;

  constructor(private readonly opts: GuardOptions) {}

  /** Classify without acting — used by the crawler to decide where to go. */
  inspect(url: string, method = 'GET'): UrlDisposition {
    return classifyUrl(url, this.opts.policy, method);
  }

  checkNavigation(url: string): UrlDisposition {
    const d = this.inspect(url, 'GET');
    if (d.kind === 'denied') {
      this.opts.audit.record({ type: 'url_denied', url, reason: d.reason, runId: this.opts.runId });
      throw new SafetyViolation(`Navigation blocked: ${d.reason}`, d);
    }
    if (d.kind === 'prod_readonly') {
      this.opts.audit.record({ type: 'prod_read', url, reason: d.reason, runId: this.opts.runId });
    }
    if (isDestructivePath(url)) {
      this.opts.audit.record({
        type: 'destructive_blocked', target: url,
        reason: 'destructive path pattern', runId: this.opts.runId,
      });
      throw new SafetyViolation(`Navigation blocked: destructive path in ${url}`);
    }
    return d;
  }

  checkAction(a: ActionDescriptor): ActionTier {
    const { tier, reason } = classifyAction(a);
    if (tier === 'destructive' && !this.opts.destructiveApproved) {
      this.opts.audit.record({
        type: 'destructive_blocked', target: a.target, reason, runId: this.opts.runId,
      });
      throw new SafetyViolation(
        `Destructive action blocked: "${a.target}" (${reason}). ` +
        `Run with an approved sign-off to permit this.`,
      );
    }
    return tier;
  }

  private budget(): void {
    if (this.tripped) {
      throw new KillSwitchTripped('Kill switch is tripped; no further requests this run.');
    }
    const now = Date.now();
    this.timestamps = this.timestamps.filter((t) => now - t < 60_000);
    if (this.timestamps.length >= this.opts.rateLimitPerMinute) {
      this.opts.audit.record({
        type: 'rate_limit',
        detail: `${this.timestamps.length} requests in the last minute`,
        runId: this.opts.runId,
      });
      throw new SafetyViolation(
        `Rate budget exceeded: ${this.opts.rateLimitPerMinute}/min. ` +
        `This protects the target from the test harness.`,
      );
    }
    this.timestamps.push(now);
  }

  /**
   * The only sanctioned way to make an HTTP request.
   * Against a production host this strips every credential header and
   * refuses anything that is not a GET.
   */
  async fetch(url: string, init: RequestInit = {}): Promise<Response> {
    this.budget();
    const method = (init.method ?? 'GET').toUpperCase();
    const d = this.inspect(url, method);

    if (d.kind === 'denied') {
      this.opts.audit.record({ type: 'url_denied', url, reason: d.reason, runId: this.opts.runId });
      throw new SafetyViolation(`Request blocked: ${d.reason}`, d);
    }

    let headers = toRecord(init.headers);
    if (d.kind === 'prod_readonly') {
      headers = stripCredentials(headers);
      this.opts.audit.record({ type: 'prod_read', url, reason: d.reason, runId: this.opts.runId });
    }

    // The one sanctioned network call site in the whole system.
    const res = await globalThis.fetch(url, { ...init, headers, redirect: 'manual' });

    if (res.status >= 500) {
      this.consecutive5xx += 1;
      if (this.consecutive5xx >= this.opts.killSwitchAfter5xx) {
        this.tripped = true;
        this.opts.audit.record({
          type: 'kill_switch',
          detail: `${this.consecutive5xx} consecutive 5xx from ${url}`,
          runId: this.opts.runId,
        });
        throw new KillSwitchTripped(
          `Kill switch: ${this.consecutive5xx} consecutive 5xx responses. ` +
          `The target looks unhealthy — stopping rather than hammering it.`,
        );
      }
    } else {
      this.consecutive5xx = 0;
    }

    return res;
  }
}

function toRecord(h: HeadersInit | undefined): Record<string, string> {
  if (!h) return {};
  if (h instanceof Headers) {
    const o: Record<string, string> = {};
    h.forEach((v, k) => { o[k] = v; });
    return o;
  }
  if (Array.isArray(h)) return Object.fromEntries(h);
  return { ...h };
}
