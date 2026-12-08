# What this system does, and what it does not

Written so you can decide whether it fits your team before you invest a day in
it. The limitations section is as detailed as the features section on purpose.

---

## The short version

> One codebase, many products, each in its own sealed workspace. It crawls a
> staging site, generates six-direction coverage, runs read-only security
> probes, reads tickets, and refuses to say "ready to ship" unless the evidence
> actually supports it. It physically cannot touch production.

---

## The two jobs it does

### 1. Testing a whole site before a release

```bash
qa discover <product>                    # crawl, per persona, real DOM
qa generate <product> --product "Name"   # app map -> six-direction cases
qa probe <product>                       # read-only security probes
qa release-gate <product>                # the verdict
```

"Six directions" means every module gets cases for **happy path, negative
path, edge case, role boundary, UI/UX, and integration**. Coverage is
*checked*, not assumed — the generator reports which module is missing which
direction.

### 2. Accepting the tickets that make up that release

```bash
qa tickets <product> --file tickets.json  # read, classify, draft QA comments
qa runbook <product> --file tickets.json  # self-contained HTML runbook
```

It reads **every** comment on a ticket, not just the latest, and classifies
what is actually testable. A ticket with no QA-exercisable surface is marked
NOT TESTABLE with a reason, rather than being silently passed.

### 3. The daily operating loop

```bash
qa triage <product> --file tickets.json  # bucket everything A/B/C/D
qa followup <product>                    # chase asks, escalate at 48 h
qa close <product> --file outcomes.json  # record PASS/FAIL/BLOCKED
qa report <product>                      # the weekly sync on one screen
qa guardrails <product>                  # six rules, checked against artifacts
```


---

## The three design decisions that matter

### Production is unreachable — by construction

Not a policy you have to remember. Four independent enforcement layers:

1. The **config schema** refuses to load a manifest whose target is a declared
   production host.
2. **`core/safety/guard.ts`** is the single network chokepoint — there is
   exactly one `globalThis.fetch` call in the whole codebase.
3. **ESLint** bans `fetch`, `globalThis.fetch` and `process.env` outside their
   one sanctioned file, so a new contributor cannot route around the guard by
   accident.
4. An **append-only audit trail** records every denial and every prod read.

Verified behaviour:

| Request | Result |
|---|---|
| `GET` a production URL | `PROD_READONLY` — no credentials attached, no writes |
| `POST` a production URL | **`DENIED`** |
| Any staging URL | `STAGING` — allowed |

Unauthenticated production **GET** is deliberately allowed for triage, because
tickets routinely cite live URLs when they just mean "the product". Credentials
are stripped, writes refused, every request audited. Set
`allowProdReadOnlyGet: false` per engagement if you want it off.

### Every product is isolated; the core is shared

`core/` contains **zero** references to any specific product — there is a test
that fails if anyone adds one. Each engagement gets its own directory, its own
state, its own evidence. Adding a product cannot affect an existing one.

A malformed config block **quarantines that one product**: it is unusable and
named with the exact failing field, while every other product keeps working.
Containment is not permission — an engagement pointing at its own declared
production host is quarantined rather than loaded.

### The gate fails closed

A release gate that says READY when it has no evidence is worse than no gate,
because it launders an *absence of findings* into an *absence of problems*. So:

- Zero modules or zero cases is **never** complete coverage.
- An empty app map is treated as a **failed run**, not a clean one, and the
  gate names the likely causes (site unreachable, login failed, wrong start
  path).
- `discover` warns when it finds one or zero distinct routes, because a site
  that is down still "crawls successfully".

You will see `INSUFFICIENT EVIDENCE` more often than you expect. That is the
system working.

### Nothing is posted automatically

There is deliberately **no `post` method** on the tracker interface. QA
comments are written to `engagements/<product>/qa-drafts/` for a human to read
and paste. This is a design decision, not an unfinished feature.

---

## Honest limitations

Read this section before adopting it.

- **Generated cases are mechanical coverage.** They exercise structure, not
  domain meaning. Business logic still needs a human, or an LLM session working
  from `app-map.json`. The generator tells you which modules it could not cover
  (for example, a page with no discoverable form).
- **The security probes catch common misconfigurations, not logic flaws.** They
  will find missing headers, permissive CORS and exposed paths. They will not
  find IDOR chains, auth-bypass sequences or SSRF. Do not mistake a clean probe
  report for a penetration test.
- **Mobile has a driver contract but no Appium implementation.** iOS and
  Android engagements can be configured, and `qa doctor` will tell you the
  runner is missing rather than pretending otherwise. Mobile execution is
  currently manual.
- **The knowledge graph needs `better-sqlite3`**, a native module that does not
  build on every machine. It is an *optional* dependency: if it fails, the
  system carries on and only cross-run drift detection is lost.
- **Discovery is only as good as its reach.** Pages behind a flow the crawler
  cannot complete (multi-step onboarding, a payment wall, an emailed link)
  simply will not appear in the app map. Check the page count against what you
  expect.
- **Tracker integration is read-oriented.** Reach is via MCP connectors rather
  than stored tokens, and there is a file-backed adapter for offline runs.

---

## Provenance

Every fact the system records carries **how it is known** — `observed`,
`inferred`, `declared` or `confirmed` — plus its source and a confidence.
Facts **layer rather than overwrite**, so drift between runs is visible instead
of silent.

Inference decides *what to test*. It is never an oracle on its own: below the
uncertainty threshold the system raises a question rather than rendering a
verdict.

---

## How it behaves when things go wrong

Tested, not assumed:

| Situation | Behaviour |
|---|---|
| Staging site down | Warns during discovery; gate **refuses** (exit 1) and names likely causes |
| One product's config malformed | That product quarantined by name; the others keep working |
| Config points at production | Engagement quarantined — containment never becomes permission |
| Unknown product name | Fails, exit 1, lists the valid names |
| Missing required argument | Fails, exit 2, prints usage |
| Mistyped subcommand | Fails, exit 2 |
| Missing credentials | Names the variable, continues signed out rather than crashing |
| `better-sqlite3` absent | Degrades to a no-op; only drift detection is lost |
| Write attempted against production | Denied at the chokepoint, written to the audit trail |

The pattern throughout is **fail closed and say why**.

---

## Verify it yourself

Do not take any of the above on trust:

```bash
npm install
npx tsc --noEmit && npx eslint . && npx tsx --test tests/*.test.ts
```

Expected: clean, clean, **130 passing**.

Then run the whole pipeline against the bundled fixture app — no real site is
touched — as described in [`TEAM-ONBOARDING.md`](TEAM-ONBOARDING.md).
