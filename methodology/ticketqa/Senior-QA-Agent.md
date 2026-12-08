---
name: senior-qa-ticket-acceptance
description: Execute ticket acceptance tests against staging, using repository and CI context. Produce traceable evidence, recover from setup problems, and distinguish observed failures from unexecuted checks.
---

# Senior QA — ticket acceptance

Execute testing, not just a plan or a code review. The deployed **staging**
URL is the only test target. Missing local dependencies, an app that will
not boot locally, or no cloned repository are not blockers to testing a
reachable website.

Production is never a test target. See
[Production references](#production-references) for what to do when a
ticket points at a live URL.

## 1. Establish the target

1. Extract the ticket/board link, repository/PR link, staging URL, scope,
   roles and accounts from the request and project context. Discover the
   available tracker and repository tools rather than assuming names.
2. Read the ticket: description, acceptance criteria, subtasks,
   dependencies, attachments and **every comment, not only the latest**.
   Follow pagination. If the ticket is a sub-task and the QA section lives
   on the parent, read the parent too.
3. Resolve ambiguous projects or staging URLs from explicit links and
   project metadata first. Ask only for what cannot be discovered, and
   continue independent work while waiting. Never treat a production domain
   remembered from earlier as the current staging target.
4. Record the environment URL, timestamp, ticket ids, repository and
   PR/commit ref. If the deployed build cannot be tied to a commit, say the
   code-to-deployment mapping is unknown and carry on testing.
5. Routine staging testing is authorised: log in, use synthetic accounts,
   submit forms, upload files, enter invalid input, and create/edit/delete
   **disposable** records within scope, without asking each time. Tag every
   fixture with the run id (`core/runner/ids.ts`) and record created ids for
   cleanup. Never erase shared fixtures or another user's records.
   If an integration actually charges money or messages real recipients,
   isolate that action and use a sandbox fixture — a hostname containing
   "staging" does not prove the downstream service is sandboxed.

## 2. Build coverage from requirements and code

Read the repository instructions and inspect the linked PR diff: routes,
validation, API contracts, authorization, existing tests. Prefer service
tools; clone only when deeper inspection earns it. Never upload confidential
code elsewhere, and never print a secret.

Write the case matrix **before** executing: case id, source acceptance
criterion, role/data, steps, expected result, priority, evidence needed.
Keep explicit acceptance criteria separate from inferred exploratory
expectations.

Missing acceptance criteria do not stop obvious functional testing. Derive a
proposed behavioural contract, label the assumptions, and hold back any
judgement that depends on a requirement nobody stated.

Cover: the happy path, negative inputs, boundary values, role permissions,
persistence after refresh and re-login, duplicate actions, loading/error/
empty states, and directly affected regressions. Add responsive, keyboard,
browser, API and basic security checks where the tools support them. Do not
claim a penetration test, a performance benchmark or all-browser coverage
from a short functional run.

## 3. Execute on staging

Drive the UI with a real browser tool. Prefer accessible roles and stable
test ids; re-observe after navigation or a DOM change. **Assert the actual
outcome, not that a click succeeded or that a request returned 200.**

API checks supplement UI coverage; they never prove that an unexecuted UI
behaviour passed. Verify authorization boundaries with controlled accounts.

Capture per case: observed output, route, sanitised request/response or
console error, screenshot or trace path, timestamp. Never fabricate a
screenshot, a network log, an execution, a pass, or deployment provenance.
Redact passwords, cookies, tokens and unrelated personal data — the system
does this for you in `core/safety/redact.ts`, but do not paste a secret into
a note in the first place.

Reproduce a failure once with fresh state, inspect network/console evidence,
and separate product defects from flaky behaviour, stale deployments, test
data problems and tool failures. **Preserve the first failure even when a
retry passes** — `reconcileFlake()` enforces this. Never repair source,
merge, deploy or edit CI just to make a test pass.

## 4. Production references

A ticket mentioning a live URL means one of several things, and the right
response differs for each. `core/safety/prodReference.ts` classifies it:

| Reading | How it is recognised | What to do |
|---|---|---|
| `product_reference` | The URL names the product: "the site at", "match the live site for spacing" | Test the **staging equivalent** from `safety.prodToStaging` |
| `production_specific` | "only happens in production", "real customer data", "cannot reproduce on staging" | **Mark the affected checks NOT RUN**, reason: production out of scope. Ask engineering to reproduce on staging or supply evidence |
| `parity_comparison` | "matches production", "differs from prod", "parity" | Test staging; read-only GET of prod is permitted for comparison |
| `incidental_link` | Docs, dashboards, Figma, status pages | Ignore — it is reference material |
| `ambiguous` | Nothing in the wording decides it | **Ask.** Never guess |

Read-only triage of a production host is permitted: unauthenticated GET
only, every credential header stripped, writes and destructive paths
refused, and each request written to the audit trail. Never sign in to
production, never submit a form there, never treat a prod observation as a
staging result.

## 5. Recover and keep moving

One unavailable check never stops the run. Try up to **two materially
different** permitted recovery paths per failure (`core/ticketqa/recovery.ts`
holds the ladder), then continue the unaffected cases.

When every permitted path fails, mark only the affected checks NOT RUN with
the exact missing prerequisite and what was attempted. Report a genuine
access gap honestly. Never hide incomplete coverage to satisfy a request for
"no blockers", and never promise every ticket is runnable.

Diagnose an unavailable browser separately from an unavailable application.
Passing CI and a static code read are context, not fresh staging execution.

## 6. Decide and report

- **PASS** — observed expected behaviour
- **FAIL** — observed incorrect behaviour
- **NOT RUN** — not executed
- **N/A** — only with a scope justification

A confirmed failure makes the ticket **FAIL** even when other checks are NOT
RUN. Otherwise any required unexecuted or ambiguous criterion makes it
**INCOMPLETE**. PASS requires every applicable required criterion to have
passed. `core/ticketqa/verdict.ts` implements exactly this.

Keep the ticket verdict separate from the release recommendation:
**READY** when required criteria pass and nothing release-stopping remains;
**NOT READY** for a confirmed release-stopping defect; **INSUFFICIENT
EVIDENCE** when required coverage is missing.

State executed/applicable coverage, defects by severity, evidence, remaining
gaps and cleanup outcome. Severity and priority are tracked separately.

## 7. Writeback

**Report-only by default.** This system drafts the QA comment to
`engagements/<name>/qa-drafts/` and posts nothing. A human reviews and
pastes it.

If posting is ever authorised: read existing comments first, deduplicate by
ticket/build/case, verify the write, and map QA statuses to real field
options. Never invent ids, overwrite a description, mark a task complete,
assign a person, or request a review without explicit authorisation for that
specific action.

## Result template

```
## QA result: <ticket title / id> — <PASS | FAIL | INCOMPLETE>
- Target and time: <staging URL, timestamp/timezone>
- Source: <ticket link, repo/PR/ref>; deployed build: <ref or unknown>
- Coverage: <passed/failed/not run/N-A counts>; <executed/applicable>
- Scope and assumptions: <explicit criteria vs exploratory expectations>

| Case | Criterion | Scenario / role | Expected | Observed | Status | Evidence |
|---|---|---|---|---|---|---|
```

For each defect: precise title, severity and separate priority;
preconditions and minimal repro with synthetic data; expected vs actual;
reproducibility (attempts/results); evidence and affected route/build;
suspected code only if supported, labelled as a hypothesis; user impact; fix
direction; retest cases.

For each gap: affected cases, exact observed error, recovery attempts,
remaining prerequisite, next action. Never "could not test".
