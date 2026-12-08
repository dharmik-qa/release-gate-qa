/**
 * Deterministic test-case synthesis from the app map.
 *
 * Rule-based, not an LLM call: free, instant, reproducible. Every case cites
 * the real URL/form/action it came from in `derivedFrom`. Nothing invented.
 *
 * All six directions are generated for every module — that is the contract,
 * and `validateCoverage` enforces it rather than trusting it.
 */

import type { Direction, TestCase, TestStep } from '../contracts/index.ts';
import type { AppMap, AppModule } from './appMap.ts';

export const DIRECTIONS: Direction[] = [
  'happy_path', 'negative_path', 'edge_case',
  'role_boundary', 'ui_ux', 'integration',
];

let seq = 0;
function id(prefix: string): string {
  seq += 1;
  return `${prefix}-${String(seq).padStart(4, '0')}`;
}

function step(text: string, expect: string, ac: string, src: string): TestStep {
  return { id: id('S'), text, expect, ac, src };
}

export function synthesize(map: AppMap): TestCase[] {
  seq = 0;
  const out: TestCase[] = [];
  for (const m of map.modules) {
    out.push(...happyPath(m, map));
    out.push(...negativePath(m, map));
    out.push(...edgeCase(m, map));
    out.push(...roleBoundary(m, map));
    out.push(...uiUx(m, map));
    out.push(...integration(m, map));
  }
  return out;
}

// ------------------------------------------------------------- happy path

function happyPath(m: AppModule, _map: AppMap): TestCase[] {
  const cases: TestCase[] = [];
  const persona = m.reachableBy[0] ?? 'member';

  for (const p of m.pages.slice(0, 8)) {
    cases.push({
      id: id('TC'),
      title: `${m.name}: ${p.title || p.path} loads for ${persona}`,
      direction: 'happy_path',
      priority: p.path === '/' ? 'P1' : 'P2',
      module: m.name,
      personas: [persona],
      derivedFrom: p.url,
      tags: ['smoke', m.name.toLowerCase().replace(/\s+/g, '-')],
      steps: [
        step(`As ${persona}, open ${p.path}`, `The page returns 200 and the browser title reads "${p.title}"`, 'AC-1', `crawl:${p.url}`),
        ...(p.headings[0]
          ? [step(`As ${persona}, read the first heading`, `The heading reads "${p.headings[0]}"`, 'AC-2', `crawl:${p.url}`)]
          : []),
      ],
    });

    for (const f of p.forms.slice(0, 4)) {
      cases.push({
        id: id('TC'),
        title: `${m.name}: submit ${f.name} with valid values`,
        direction: 'happy_path',
        priority: 'P1',
        module: m.name,
        personas: [persona],
        derivedFrom: `${p.url} :: form ${f.selector}`,
        tags: ['form', m.name.toLowerCase().replace(/\s+/g, '-')],
        steps: [
          step(`As ${persona}, open ${p.path}`, `The ${f.name} form is visible at ${f.selector}`, 'AC-1', `crawl:${p.url}`),
          ...f.fields.slice(0, 8).map((fl, i) =>
            step(
              `In the ${f.name} form, fill ${fl.label ?? fl.name} (${fl.locator}) with a valid ${fl.type} value`,
              `The field accepts the value and shows no validation error`,
              `AC-${i + 2}`,
              `crawl:${p.url}#${fl.name}`,
            ),
          ),
          step(
            `Click ${f.submitLabel ?? 'the submit control'}`,
            `The form submits and the page shows a success state, not a validation error`,
            `AC-${Math.min(f.fields.length, 8) + 2}`,
            `crawl:${p.url}`,
          ),
          step(`After submitting, reload ${p.path}`, `The submitted value is still present — it persisted`, 'AC-P', `derived:persistence`),
        ],
      });
    }
  }
  return cases;
}

// ----------------------------------------------------------- negative path

function negativePath(m: AppModule, _map: AppMap): TestCase[] {
  const cases: TestCase[] = [];
  const persona = m.reachableBy[0] ?? 'member';

  for (const p of m.pages.slice(0, 8)) {
    for (const f of p.forms.slice(0, 4)) {
      const required = f.fields.filter((x) => x.required);
      if (required.length) {
        cases.push({
          id: id('TC'),
          title: `${m.name}: ${f.name} rejects an empty required field`,
          direction: 'negative_path',
          priority: 'P2',
          module: m.name,
          personas: [persona],
          derivedFrom: `${p.url} :: form ${f.selector}`,
          tags: ['validation'],
          steps: [
            step(`As ${persona}, open ${p.path}`, `The ${f.name} form is visible`, 'AC-1', `crawl:${p.url}`),
            step(
              `Leave ${required.map((r) => r.label ?? r.name).join(', ')} empty and click ${f.submitLabel ?? 'submit'}`,
              `The form does not submit and names each missing required field in an error message`,
              'AC-2',
              `crawl:${p.url} (required attribute observed)`,
            ),
          ],
        });
      }

      const email = f.fields.find((x) => x.type === 'email' || /email/i.test(x.name));
      if (email) {
        cases.push({
          id: id('TC'),
          title: `${m.name}: ${f.name} rejects a malformed email`,
          direction: 'negative_path',
          priority: 'P2',
          module: m.name,
          personas: [persona],
          derivedFrom: `${p.url} :: ${email.locator}`,
          tags: ['validation'],
          steps: [
            step(`As ${persona}, open ${p.path}`, `The ${f.name} form is visible`, 'AC-1', `crawl:${p.url}`),
            step(
              `Fill ${email.label ?? email.name} with "not-an-email" and submit`,
              `The form shows an email-format error and does not submit`,
              'AC-2',
              `crawl:${p.url}#${email.name}`,
            ),
          ],
        });
      }
    }
  }

  // A module with no form still has negative paths: bad identifiers, unknown
  // sub-paths, and stale deep links. Without these the six-direction
  // contract would be satisfied only where forms happen to exist.
  if (!cases.length) {
    const p = m.pages[0];
    if (p) {
      cases.push({
        id: id('TC'),
        title: `${m.name}: rejects an unknown sub-path`,
        direction: 'negative_path',
        priority: 'P3',
        module: m.name,
        personas: [persona],
        derivedFrom: p.url,
        tags: ['routing'],
        steps: [
          step(
            `As ${persona}, open ${join(m.prefix, 'this-does-not-exist')}`,
            `The app shows a 404 or not-found state, not a blank page or a server error`,
            'AC-1',
            'derived:unknown-subpath',
          ),
          step(
            `As ${persona}, open ${join(m.prefix, '%2E%2E%2Fadmin')}`,
            `The traversal attempt is rejected; no other module's content is served`,
            'AC-2',
            'derived:path-traversal',
          ),
        ],
      });
    }
  }
  return cases;
}

function join(prefix: string, tail: string): string {
  return `${prefix.replace(/\/$/, '')}/${tail}`;
}

// --------------------------------------------------------------- edge case

function edgeCase(m: AppModule, _map: AppMap): TestCase[] {
  const cases: TestCase[] = [];
  const persona = m.reachableBy[0] ?? 'member';

  for (const p of m.pages.slice(0, 6)) {
    for (const f of p.forms.slice(0, 3)) {
      const text = f.fields.find((x) => ['text', 'textarea', 'search'].includes(x.type));
      if (!text) continue;
      cases.push({
        id: id('TC'),
        title: `${m.name}: ${f.name} handles boundary input in ${text.label ?? text.name}`,
        direction: 'edge_case',
        priority: 'P3',
        module: m.name,
        personas: [persona],
        derivedFrom: `${p.url} :: ${text.locator}`,
        tags: ['boundary'],
        steps: [
          step(`As ${persona}, open ${p.path}`, `The ${f.name} form is visible`, 'AC-1', `crawl:${p.url}`),
          step(`Fill ${text.label ?? text.name} with a single character and submit`, `The form either accepts it or states a minimum length`, 'AC-2', `derived:boundary-min`),
          step(`Fill ${text.label ?? text.name} with 5000 characters and submit`, `The form either accepts it or states a maximum length; the page does not hang or 500`, 'AC-3', `derived:boundary-max`),
          step(`Fill ${text.label ?? text.name} with "<script>alert(1)</script>  'OR 1=1" and submit`, `The value is escaped on display and no script executes`, 'AC-4', `derived:boundary-injection`),
        ],
      });
    }
    cases.push({
      id: id('TC'),
      title: `${m.name}: ${p.path} survives a double submit`,
      direction: 'edge_case',
      priority: 'P3',
      module: m.name,
      personas: [persona],
      derivedFrom: p.url,
      tags: ['idempotency'],
      steps: [
        step(`As ${persona}, open ${p.path}`, `The page is interactive`, 'AC-1', `crawl:${p.url}`),
        step(`Trigger the primary action twice in quick succession`, `Exactly one record is created; the control disables after the first click`, 'AC-2', 'derived:double-submit'),
      ],
    });
  }
  return cases;
}

// ----------------------------------------------------------- role boundary

function roleBoundary(m: AppModule, map: AppMap): TestCase[] {
  const cases: TestCase[] = [];

  for (const denied of m.blockedFor) {
    cases.push({
      id: id('TC'),
      title: `${m.name}: ${denied} is refused access`,
      direction: 'role_boundary',
      priority: 'P1',
      module: m.name,
      personas: [denied],
      derivedFrom: `${m.pages[0]?.url ?? m.prefix} (observed refusal during crawl)`,
      tags: ['authz', 'security'],
      steps: [
        step(`As ${denied}, open ${m.prefix}`, `The app returns 401/403 or redirects to login — the module does not render`, 'AC-1', `crawl:blocked-for-${denied}`),
        step(`As ${denied}, request ${m.prefix} directly via URL with no referrer`, `Access is still refused — the control is server-side, not just a hidden nav link`, 'AC-2', 'derived:direct-url'),
      ],
    });
  }

  // Unauthenticated access is a boundary worth asserting even when the
  // crawl did not happen to be refused.
  if (m.reachableBy.length && !m.reachableBy.includes('anonymous')) {
    cases.push({
      id: id('TC'),
      title: `${m.name}: signed-out visitor cannot reach ${m.prefix}`,
      direction: 'role_boundary',
      priority: 'P1',
      module: m.name,
      personas: ['anonymous'],
      derivedFrom: `${m.pages[0]?.url ?? m.prefix}`,
      tags: ['authz'],
      steps: [
        step(`Signed out, open ${m.prefix}`, `The app redirects to login and renders no module content`, 'AC-1', 'derived:unauthenticated'),
      ],
    });
  }

  // A module anonymous CAN reach is still a boundary worth asserting: it
  // must expose only public data, and must not leak a signed-in view.
  if (m.reachableBy.includes('anonymous')) {
    cases.push({
      id: id('TC'),
      title: `${m.name}: public view leaks no private data`,
      direction: 'role_boundary',
      priority: 'P2',
      module: m.name,
      personas: ['anonymous'],
      derivedFrom: `${m.pages[0]?.url ?? m.prefix} (reachable while signed out)`,
      tags: ['authz'],
      steps: [
        step(`Signed out, open ${m.prefix}`, `The page renders its public content only — no account name, email or record belonging to a signed-in user appears`, 'AC-1', 'derived:public-surface'),
        step(`Signed out, view the page source and network responses for ${m.prefix}`, `No private field is present in the markup or any API response, even hidden from display`, 'AC-2', 'derived:public-leak'),
      ],
    });
  }

  // IDOR needs two personas that can actually OWN a record. "anonymous"
  // owns nothing, so a pair built on it would describe an impossible setup.
  const owners = map.personas.filter((p) => p !== 'anonymous');
  if (owners.length > 1) {
    const [a, b] = owners;
    cases.push({
      id: id('TC'),
      title: `${m.name}: ${b} cannot read ${a}'s records`,
      direction: 'role_boundary',
      priority: 'P1',
      module: m.name,
      personas: [a!, b!],
      derivedFrom: `${m.prefix} (two personas observed)`,
      tags: ['authz', 'idor'],
      steps: [
        step(`As ${a}, create a record in ${m.name} and note its id`, `The record is created and its id is visible in the URL or response`, 'AC-1', 'derived:idor-setup'),
        step(`As ${b}, request that same record id directly`, `The app returns 403/404 — it does not disclose ${a}'s record`, 'AC-2', 'derived:idor-check'),
      ],
    });
  }
  return cases;
}

// -------------------------------------------------------------------- ui/ux

function uiUx(m: AppModule, _map: AppMap): TestCase[] {
  const cases: TestCase[] = [];
  const persona = m.reachableBy[0] ?? 'member';
  const p = m.pages[0];
  if (!p) return cases;

  cases.push({
    id: id('TC'),
    title: `${m.name}: renders at phone width without sideways scroll`,
    direction: 'ui_ux',
    priority: 'P3',
    module: m.name,
    personas: [persona],
    derivedFrom: p.url,
    tags: ['responsive'],
    steps: [
      step(`As ${persona}, open ${p.path} at 375x812`, `No horizontal scrollbar appears and no content is clipped`, 'AC-1', `crawl:${p.url}`),
      step(`Open the same page at 1440x900`, `The layout reflows; no element overlaps another`, 'AC-2', 'derived:responsive'),
    ],
  });

  cases.push({
    id: id('TC'),
    title: `${m.name}: is keyboard navigable`,
    direction: 'ui_ux',
    priority: 'P3',
    module: m.name,
    personas: [persona],
    derivedFrom: p.url,
    tags: ['a11y'],
    steps: [
      step(`As ${persona}, open ${p.path} and press Tab repeatedly`, `Focus moves through every interactive control in visual order and stays visible`, 'AC-1', `crawl:${p.url}`),
      step(`Activate the focused primary control with Enter`, `The control fires, the same as a click would`, 'AC-2', 'derived:a11y-keyboard'),
    ],
  });

  const hasAsync = p.actions.some((a) => /load|more|search|filter|refresh/i.test(a.label));
  if (hasAsync) {
    cases.push({
      id: id('TC'),
      title: `${m.name}: shows loading and empty states`,
      direction: 'ui_ux',
      priority: 'P3',
      module: m.name,
      personas: [persona],
      derivedFrom: `${p.url} (async action observed)`,
      tags: ['states'],
      steps: [
        step(`As ${persona}, open ${p.path} on a throttled connection`, `A loading indicator appears rather than an empty frame`, 'AC-1', `crawl:${p.url}`),
        step(`Filter to a query with no matches`, `An explicit empty-state message appears, not a blank area`, 'AC-2', 'derived:empty-state'),
      ],
    });
  }
  return cases;
}

// -------------------------------------------------------------- integration

function integration(m: AppModule, _map: AppMap): TestCase[] {
  const cases: TestCase[] = [];
  const persona = m.reachableBy[0] ?? 'member';

  const external = m.pages.flatMap((p) =>
    p.forms
      .filter((f) => f.action && /\/api\/|https?:\/\//.test(f.action))
      .map((f) => ({ page: p, form: f })),
  );

  for (const { page, form } of external.slice(0, 3)) {
    cases.push({
      id: id('TC'),
      title: `${m.name}: ${form.name} reaches ${form.action} and persists`,
      direction: 'integration',
      priority: 'P2',
      module: m.name,
      personas: [persona],
      derivedFrom: `${page.url} :: action ${form.action}`,
      tags: ['api'],
      steps: [
        step(`As ${persona}, submit ${form.name} with valid values`, `The network tab shows ${form.method} ${form.action} returning 2xx`, 'AC-1', `crawl:${page.url}`),
        step(`Sign out, sign back in and reopen ${page.path}`, `The submitted data is still there — it persisted server-side, not just in the UI`, 'AC-2', 'derived:persistence'),
      ],
    });
  }

  if (!external.length) {
    const p = m.pages[0];
    if (p) {
      cases.push({
        id: id('TC'),
        title: `${m.name}: state survives a re-login`,
        direction: 'integration',
        priority: 'P2',
        module: m.name,
        personas: [persona],
        derivedFrom: p.url,
        tags: ['persistence'],
        steps: [
          step(`As ${persona}, change something on ${p.path}`, `The change appears in the UI`, 'AC-1', `crawl:${p.url}`),
          step(`Sign out, sign back in, reopen ${p.path}`, `The change is still present`, 'AC-2', 'derived:persistence'),
        ],
      });
    }
  }
  return cases;
}

// --------------------------------------------------------------- validation

export interface CoverageReport {
  complete: boolean;
  byModule: Array<{ module: string; missing: Direction[]; counts: Record<Direction, number> }>;
}

/** All six directions, every module. Checked, not assumed. */
export function validateCoverage(map: AppMap, cases: TestCase[]): CoverageReport {
  const byModule = map.modules.map((m) => {
    const counts = Object.fromEntries(DIRECTIONS.map((d) => [d, 0])) as Record<Direction, number>;
    for (const c of cases) if (c.module === m.name) counts[c.direction] += 1;
    const missing = DIRECTIONS.filter((d) => counts[d] === 0);
    return { module: m.name, missing, counts };
  });
  // An empty set vacuously satisfies `every`, so a run that discovered nothing
  // would report "all six directions on every module" and let a release gate
  // pass on zero evidence. Nothing tested is never complete.
  const complete = byModule.length > 0
    && cases.length > 0
    && byModule.every((x) => x.missing.length === 0);
  return { complete, byModule };
}
