# Test case generation

Two stages, both deterministic — no LLM in the loop, so generation is free,
instant and reproducible.

```bash
qa discover <engagement> --max-pages 40 --max-depth 3
qa generate <engagement> --product "Product Name"
```

## 1. Discover

Logs in as each persona and crawls same-origin pages breadth-first, reading
real forms, fields, labels, actions and headings out of the DOM. Everything
recorded is `observed`.

- Destructive URLs (logout, delete, pay…) are never visited.
- A redirect to login while crawling as a role **is** role-boundary
  evidence, recorded as such rather than swallowed.
- Skips carry reasons. Absence must be visible.

## 2. Synthesise

Derives cases across all six directions from the app map. Every case cites
the real URL, form or action it came from in `derivedFrom`, and every step
records its `src`.

| Direction | Derived from |
|---|---|
| Happy path | Each page loads; each form submits with valid values and persists |
| Negative path | Required fields empty; malformed email; unknown sub-paths; traversal |
| Edge case | Boundary lengths, injection strings, double submit |
| Role boundary | Observed refusals, direct-URL access, signed-out access, cross-persona IDOR |
| UI/UX | Phone width, keyboard navigation, loading and empty states |
| Integration | Observed API endpoints; persistence across re-login |

`validateCoverage()` checks that **all six directions exist for every
module** and fails loudly otherwise — the contract is enforced, not assumed.

## Honest limitation

This produces *mechanical* coverage. Real business-logic edge cases specific
to your domain still need a human, or an LLM session working from the
generated `app-map.json`, to add what DOM structure alone cannot imply.
The generated suite is a floor, not a ceiling.

## Output

`engagements/<name>/.testcasegen/`:
- `app-map.json` — modules, pages, forms, personas, gaps
- `testcases.json` — machine-readable
- `testcases.md` — human-readable, with a coverage table
- `export.csv` — BrowserStack Test Management import format
