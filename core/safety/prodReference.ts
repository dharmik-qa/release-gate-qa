/**
 * Production-reference classifier.
 *
 * Tickets mention production URLs all the time, and they mean different
 * things by it. Testing the wrong reading is how QA either touches prod or
 * skips real work. This module reads the surrounding language and decides
 * WHY the prod URL is there, then says what to do about it.
 *
 * It never decides to touch production. Its outputs route to: test the
 * staging equivalent, mark NOT RUN with a reason, or raise a question.
 */

import type { Provenance } from '../contracts/index.ts';

export type ProdRefKind =
  /** The URL just names the product/feature. Test the staging twin. */
  | 'product_reference'
  /** Genuinely about production state — live data, prod config, DNS, scale. */
  | 'production_specific'
  /** Comparing prod behaviour to staging behaviour. */
  | 'parity_comparison'
  /** A copied-in link with no bearing on the change (docs, dashboards). */
  | 'incidental_link'
  /** Cannot tell from the text. Ask. Never guess. */
  | 'ambiguous';

export interface ProdRefVerdict {
  kind: ProdRefKind;
  url: string;
  confidence: number;
  provenance: Provenance;
  /** Which phrases drove the call — always shown, so a human can overrule. */
  signals: string[];
  /** What the runner should actually do. */
  action:
    | { do: 'test_staging_equivalent'; stagingUrl: string | null }
    | { do: 'mark_not_run'; reason: string }
    | { do: 'ask'; question: string }
    | { do: 'ignore'; reason: string };
}

/**
 * Phrases that mean the ticket is genuinely about production.
 *
 * Split by strength deliberately. "live site" is how people NAME the
 * product ("match the live site for spacing") far more often than it marks
 * a production-only defect, so on its own it is not enough: treating it as
 * decisive makes QA skip testable work. A weak signal only counts when a
 * strong one is absent and nothing points the other way.
 */
const PRODUCTION_SPECIFIC_STRONG = [
  'in production', 'on production', 'on prod', 'in prod', 'production only',
  'live data', 'real customer', 'real user data', 'actual customer',
  'production database', 'prod db', 'production config', 'prod environment',
  'only happens on live', 'only on production', 'cannot reproduce on staging',
  "doesn't happen on staging", 'not reproducible in staging',
  'production incident', 'customer reported', 'reported by a customer',
  'live traffic', 'ssl certificate', 'cdn cache',
];

/** Weaker hints. Never decisive on their own. */
const PRODUCTION_SPECIFIC_WEAK = ['live site', 'the live', 'dns', 'outage'];

/** Phrases that mean the URL is just naming the product. */
const PRODUCT_REFERENCE = [
  'the app at', 'our app', 'the site', 'the product', 'the platform',
  'similar to', 'like on', 'same as', 'as seen on', 'compare with the design',
  'the current behaviour', 'existing behaviour', 'for context',
  // Design/visual references: these name the product as a reference point
  // for how something should LOOK, which is testable on staging.
  'match the', 'matches the', 'for spacing', 'the design', 'same layout',
  'same styling', 'copy the', 'as on the',
];

const PARITY = [
  'parity', 'matches production', 'match prod', 'same as production',
  'differs from production', 'compared to prod', 'vs production',
  'regression against', 'behaves differently',
];

const INCIDENTAL = [
  'docs', 'documentation', 'dashboard', 'analytics', 'status page',
  'changelog', 'blog', 'marketing page', 'figma', 'notion', 'confluence',
];

function windowAround(text: string, url: string, radius = 220): string {
  const i = text.toLowerCase().indexOf(url.toLowerCase());
  if (i < 0) return text.toLowerCase().slice(0, radius * 2);
  return text.toLowerCase().slice(Math.max(0, i - radius), i + url.length + radius);
}

function hits(haystack: string, needles: string[]): string[] {
  return needles.filter((n) => haystack.includes(n));
}

export interface ClassifyProdRefInput {
  /** Full ticket text: description + all comments, already concatenated. */
  ticketText: string;
  /** The production URL found in that text. */
  prodUrl: string;
  /** Known prod host -> staging host, from the engagement config. */
  stagingEquivalent?: (prodUrl: string) => string | null;
}

export function classifyProdReference(input: ClassifyProdRefInput): ProdRefVerdict {
  const { ticketText, prodUrl } = input;
  const ctx = windowAround(ticketText, prodUrl);

  const strongProd = hits(ctx, PRODUCTION_SPECIFIC_STRONG);
  const weakProd = hits(ctx, PRODUCTION_SPECIFIC_WEAK);
  const refSignals = hits(ctx, PRODUCT_REFERENCE);
  // A weak hint counts only when nothing says the URL is merely naming the
  // product. "Match the live site for spacing" is a design reference.
  const prodSignals = strongProd.length
    ? strongProd
    : (weakProd.length && refSignals.length === 0 ? weakProd : []);
  const paritySignals = hits(ctx, PARITY);
  const incidentalSignals = hits(ctx, INCIDENTAL);

  const stagingUrl = input.stagingEquivalent?.(prodUrl) ?? null;

  // Production-specific language wins: if the ticket says the bug only
  // happens live, testing staging would produce a false PASS.
  if (prodSignals.length > 0 && prodSignals.length >= paritySignals.length) {
    return {
      kind: 'production_specific',
      url: prodUrl,
      confidence: Math.min(0.95, 0.6 + 0.1 * prodSignals.length),
      provenance: 'inferred',
      signals: prodSignals,
      action: {
        do: 'mark_not_run',
        reason:
          `Ticket describes production-specific behaviour (${prodSignals.join('; ')}). ` +
          `Production is out of scope for this system: no login, no writes. ` +
          `Needs an engineer to reproduce on staging, or to supply production evidence.`,
      },
    };
  }

  if (paritySignals.length > 0) {
    return {
      kind: 'parity_comparison',
      url: prodUrl,
      confidence: 0.7,
      provenance: 'inferred',
      signals: paritySignals,
      action: stagingUrl
        ? { do: 'test_staging_equivalent', stagingUrl }
        : {
            do: 'ask',
            question:
              `Ticket compares staging behaviour against production (${prodUrl}). ` +
              `Read-only triage of prod is permitted, but no staging equivalent is configured ` +
              `for that host. Which staging URL should the comparison run against?`,
          },
    };
  }

  if (incidentalSignals.length > 0 && refSignals.length === 0 && prodSignals.length === 0) {
    return {
      kind: 'incidental_link',
      url: prodUrl,
      confidence: 0.65,
      provenance: 'inferred',
      signals: incidentalSignals,
      action: { do: 'ignore', reason: 'link is reference material, not a test target' },
    };
  }

  if (refSignals.length > 0) {
    return {
      kind: 'product_reference',
      url: prodUrl,
      confidence: Math.min(0.9, 0.55 + 0.1 * refSignals.length),
      provenance: 'inferred',
      signals: refSignals,
      action: stagingUrl
        ? { do: 'test_staging_equivalent', stagingUrl }
        : {
            do: 'ask',
            question:
              `Ticket references ${prodUrl} as a way of naming the product, not as a test ` +
              `target, but no staging equivalent is configured for that host. ` +
              `Which staging URL covers this functionality?`,
          },
    };
  }

  // Default is to ask. Guessing here is how production gets touched.
  return {
    kind: 'ambiguous',
    url: prodUrl,
    confidence: 0.3,
    provenance: 'inferred',
    signals: [],
    action: {
      do: 'ask',
      question:
        `Ticket mentions production URL ${prodUrl} with no wording that says whether it ` +
        `means the live environment specifically or is just naming the product. ` +
        `Should this be tested on ${stagingUrl ?? 'a staging equivalent'}, or is the ticket ` +
        `genuinely about production (in which case QA marks it NOT RUN)?`,
    },
  };
}

/** Pull every URL out of free text. */
export function extractUrls(text: string): string[] {
  const re = /https?:\/\/[^\s<>()"'\]]+/gi;
  const found = text.match(re) ?? [];
  return [...new Set(found.map((u) => u.replace(/[.,;:]+$/, '')))];
}
