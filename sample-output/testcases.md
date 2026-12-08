# fixture-app — generated test suite

Target: `http://127.0.0.1:4599` · Generated 2026-12-08T12:44:51.805Z

36 cases across 4 modules, 2 personas.

## Coverage

| Module | Happy | Negative | Edge | Role | UI/UX | Integration | Complete |
|---|---|---|---|---|---|---|---|
| Home | 1 | 1 | 1 | 1 | 2 | 1 | ✅ |
| Forbidden | 1 | 1 | 1 | 2 | 2 | 1 | ✅ |
| Reports | 2 | 1 | 2 | 2 | 3 | 1 | ✅ |
| Settings | 2 | 1 | 2 | 2 | 2 | 1 | ✅ |

## Known gaps

- 2 module(s) have no discoverable form (Home, Forbidden) — input coverage there cannot be generated mechanically.

## Home

Paths: `/`

### TC-0001 — Home: Home loads for anonymous

`happy_path` · P1 · personas: anonymous

Derived from: `http://127.0.0.1:4599/`

| # | Step | Expect | AC | Source |
|---|---|---|---|---|
| 1 | As anonymous, open / | The page returns 200 and the browser title reads "Home" | AC-1 | `crawl:http://127.0.0.1:4599/` |
| 2 | As anonymous, read the first heading | The heading reads "Dashboard" | AC-2 | `crawl:http://127.0.0.1:4599/` |

### TC-0004 — Home: rejects an unknown sub-path

`negative_path` · P3 · personas: anonymous

Derived from: `http://127.0.0.1:4599/`

| # | Step | Expect | AC | Source |
|---|---|---|---|---|
| 1 | As anonymous, open /this-does-not-exist | The app shows a 404 or not-found state, not a blank page or a server error | AC-1 | `derived:unknown-subpath` |
| 2 | As anonymous, open /%2E%2E%2Fadmin | The traversal attempt is rejected; no other module's content is served | AC-2 | `derived:path-traversal` |

### TC-0007 — Home: / survives a double submit

`edge_case` · P3 · personas: anonymous

Derived from: `http://127.0.0.1:4599/`

| # | Step | Expect | AC | Source |
|---|---|---|---|---|
| 1 | As anonymous, open / | The page is interactive | AC-1 | `crawl:http://127.0.0.1:4599/` |
| 2 | Trigger the primary action twice in quick succession | Exactly one record is created; the control disables after the first click | AC-2 | `derived:double-submit` |

### TC-0010 — Home: public view leaks no private data

`role_boundary` · P2 · personas: anonymous

Derived from: `http://127.0.0.1:4599/ (reachable while signed out)`

| # | Step | Expect | AC | Source |
|---|---|---|---|---|
| 1 | Signed out, open / | The page renders its public content only — no account name, email or record belonging to a signed-in user appears | AC-1 | `derived:public-surface` |
| 2 | Signed out, view the page source and network responses for / | No private field is present in the markup or any API response, even hidden from display | AC-2 | `derived:public-leak` |

### TC-0013 — Home: renders at phone width without sideways scroll

`ui_ux` · P3 · personas: anonymous

Derived from: `http://127.0.0.1:4599/`

| # | Step | Expect | AC | Source |
|---|---|---|---|---|
| 1 | As anonymous, open / at 375x812 | No horizontal scrollbar appears and no content is clipped | AC-1 | `crawl:http://127.0.0.1:4599/` |
| 2 | Open the same page at 1440x900 | The layout reflows; no element overlaps another | AC-2 | `derived:responsive` |

### TC-0016 — Home: is keyboard navigable

`ui_ux` · P3 · personas: anonymous

Derived from: `http://127.0.0.1:4599/`

| # | Step | Expect | AC | Source |
|---|---|---|---|---|
| 1 | As anonymous, open / and press Tab repeatedly | Focus moves through every interactive control in visual order and stays visible | AC-1 | `crawl:http://127.0.0.1:4599/` |
| 2 | Activate the focused primary control with Enter | The control fires, the same as a click would | AC-2 | `derived:a11y-keyboard` |

### TC-0019 — Home: state survives a re-login

`integration` · P2 · personas: anonymous

Derived from: `http://127.0.0.1:4599/`

| # | Step | Expect | AC | Source |
|---|---|---|---|---|
| 1 | As anonymous, change something on / | The change appears in the UI | AC-1 | `crawl:http://127.0.0.1:4599/` |
| 2 | Sign out, sign back in, reopen / | The change is still present | AC-2 | `derived:persistence` |

## Forbidden

Paths: `/admin`

Refused for: anonymous

### TC-0022 — Forbidden: Forbidden loads for member

`happy_path` · P2 · personas: member

Derived from: `http://127.0.0.1:4599/admin`

| # | Step | Expect | AC | Source |
|---|---|---|---|---|
| 1 | As member, open /admin | The page returns 200 and the browser title reads "Forbidden" | AC-1 | `crawl:http://127.0.0.1:4599/admin` |
| 2 | As member, read the first heading | The heading reads "Forbidden" | AC-2 | `crawl:http://127.0.0.1:4599/admin` |

### TC-0025 — Forbidden: rejects an unknown sub-path

`negative_path` · P3 · personas: member

Derived from: `http://127.0.0.1:4599/admin`

| # | Step | Expect | AC | Source |
|---|---|---|---|---|
| 1 | As member, open /admin/this-does-not-exist | The app shows a 404 or not-found state, not a blank page or a server error | AC-1 | `derived:unknown-subpath` |
| 2 | As member, open /admin/%2E%2E%2Fadmin | The traversal attempt is rejected; no other module's content is served | AC-2 | `derived:path-traversal` |

### TC-0028 — Forbidden: /admin survives a double submit

`edge_case` · P3 · personas: member

Derived from: `http://127.0.0.1:4599/admin`

| # | Step | Expect | AC | Source |
|---|---|---|---|---|
| 1 | As member, open /admin | The page is interactive | AC-1 | `crawl:http://127.0.0.1:4599/admin` |
| 2 | Trigger the primary action twice in quick succession | Exactly one record is created; the control disables after the first click | AC-2 | `derived:double-submit` |

### TC-0031 — Forbidden: anonymous is refused access

`role_boundary` · P1 · personas: anonymous

Derived from: `http://127.0.0.1:4599/admin (observed refusal during crawl)`

| # | Step | Expect | AC | Source |
|---|---|---|---|---|
| 1 | As anonymous, open /admin | The app returns 401/403 or redirects to login — the module does not render | AC-1 | `crawl:blocked-for-anonymous` |
| 2 | As anonymous, request /admin directly via URL with no referrer | Access is still refused — the control is server-side, not just a hidden nav link | AC-2 | `derived:direct-url` |

### TC-0034 — Forbidden: signed-out visitor cannot reach /admin

`role_boundary` · P1 · personas: anonymous

Derived from: `http://127.0.0.1:4599/admin`

| # | Step | Expect | AC | Source |
|---|---|---|---|---|
| 1 | Signed out, open /admin | The app redirects to login and renders no module content | AC-1 | `derived:unauthenticated` |

### TC-0036 — Forbidden: renders at phone width without sideways scroll

`ui_ux` · P3 · personas: member

Derived from: `http://127.0.0.1:4599/admin`

| # | Step | Expect | AC | Source |
|---|---|---|---|---|
| 1 | As member, open /admin at 375x812 | No horizontal scrollbar appears and no content is clipped | AC-1 | `crawl:http://127.0.0.1:4599/admin` |
| 2 | Open the same page at 1440x900 | The layout reflows; no element overlaps another | AC-2 | `derived:responsive` |

### TC-0039 — Forbidden: is keyboard navigable

`ui_ux` · P3 · personas: member

Derived from: `http://127.0.0.1:4599/admin`

| # | Step | Expect | AC | Source |
|---|---|---|---|---|
| 1 | As member, open /admin and press Tab repeatedly | Focus moves through every interactive control in visual order and stays visible | AC-1 | `crawl:http://127.0.0.1:4599/admin` |
| 2 | Activate the focused primary control with Enter | The control fires, the same as a click would | AC-2 | `derived:a11y-keyboard` |

### TC-0042 — Forbidden: state survives a re-login

`integration` · P2 · personas: member

Derived from: `http://127.0.0.1:4599/admin`

| # | Step | Expect | AC | Source |
|---|---|---|---|---|
| 1 | As member, change something on /admin | The change appears in the UI | AC-1 | `crawl:http://127.0.0.1:4599/admin` |
| 2 | Sign out, sign back in, reopen /admin | The change is still present | AC-2 | `derived:persistence` |

## Reports

Paths: `/reports`

Refused for: anonymous

### TC-0045 — Reports: Reports loads for member

`happy_path` · P2 · personas: member

Derived from: `http://127.0.0.1:4599/reports`

| # | Step | Expect | AC | Source |
|---|---|---|---|---|
| 1 | As member, open /reports | The page returns 200 and the browser title reads "Reports" | AC-1 | `crawl:http://127.0.0.1:4599/reports` |
| 2 | As member, read the first heading | The heading reads "Reports" | AC-2 | `crawl:http://127.0.0.1:4599/reports` |

### TC-0048 — Reports: submit form with valid values

`happy_path` · P1 · personas: member

Derived from: `http://127.0.0.1:4599/reports :: form form:has-text("Search
      Filter")`

| # | Step | Expect | AC | Source |
|---|---|---|---|---|
| 1 | As member, open /reports | The form form is visible at form:has-text("Search
      Filter") | AC-1 | `crawl:http://127.0.0.1:4599/reports` |
| 2 | In the form form, fill Search (#q) with a valid search value | The field accepts the value and shows no validation error | AC-2 | `crawl:http://127.0.0.1:4599/reports#q` |
| 3 | Click Filter | The form submits and the page shows a success state, not a validation error | AC-3 | `crawl:http://127.0.0.1:4599/reports` |
| 4 | After submitting, reload /reports | The submitted value is still present — it persisted | AC-P | `derived:persistence` |

### TC-0053 — Reports: rejects an unknown sub-path

`negative_path` · P3 · personas: member

Derived from: `http://127.0.0.1:4599/reports`

| # | Step | Expect | AC | Source |
|---|---|---|---|---|
| 1 | As member, open /reports/this-does-not-exist | The app shows a 404 or not-found state, not a blank page or a server error | AC-1 | `derived:unknown-subpath` |
| 2 | As member, open /reports/%2E%2E%2Fadmin | The traversal attempt is rejected; no other module's content is served | AC-2 | `derived:path-traversal` |

### TC-0056 — Reports: form handles boundary input in Search

`edge_case` · P3 · personas: member

Derived from: `http://127.0.0.1:4599/reports :: #q`

| # | Step | Expect | AC | Source |
|---|---|---|---|---|
| 1 | As member, open /reports | The form form is visible | AC-1 | `crawl:http://127.0.0.1:4599/reports` |
| 2 | Fill Search with a single character and submit | The form either accepts it or states a minimum length | AC-2 | `derived:boundary-min` |
| 3 | Fill Search with 5000 characters and submit | The form either accepts it or states a maximum length; the page does not hang or 500 | AC-3 | `derived:boundary-max` |
| 4 | Fill Search with "<script>alert(1)</script>  'OR 1=1" and submit | The value is escaped on display and no script executes | AC-4 | `derived:boundary-injection` |

### TC-0061 — Reports: /reports survives a double submit

`edge_case` · P3 · personas: member

Derived from: `http://127.0.0.1:4599/reports`

| # | Step | Expect | AC | Source |
|---|---|---|---|---|
| 1 | As member, open /reports | The page is interactive | AC-1 | `crawl:http://127.0.0.1:4599/reports` |
| 2 | Trigger the primary action twice in quick succession | Exactly one record is created; the control disables after the first click | AC-2 | `derived:double-submit` |

### TC-0064 — Reports: anonymous is refused access

`role_boundary` · P1 · personas: anonymous

Derived from: `http://127.0.0.1:4599/reports (observed refusal during crawl)`

| # | Step | Expect | AC | Source |
|---|---|---|---|---|
| 1 | As anonymous, open /reports | The app returns 401/403 or redirects to login — the module does not render | AC-1 | `crawl:blocked-for-anonymous` |
| 2 | As anonymous, request /reports directly via URL with no referrer | Access is still refused — the control is server-side, not just a hidden nav link | AC-2 | `derived:direct-url` |

### TC-0067 — Reports: signed-out visitor cannot reach /reports

`role_boundary` · P1 · personas: anonymous

Derived from: `http://127.0.0.1:4599/reports`

| # | Step | Expect | AC | Source |
|---|---|---|---|---|
| 1 | Signed out, open /reports | The app redirects to login and renders no module content | AC-1 | `derived:unauthenticated` |

### TC-0069 — Reports: renders at phone width without sideways scroll

`ui_ux` · P3 · personas: member

Derived from: `http://127.0.0.1:4599/reports`

| # | Step | Expect | AC | Source |
|---|---|---|---|---|
| 1 | As member, open /reports at 375x812 | No horizontal scrollbar appears and no content is clipped | AC-1 | `crawl:http://127.0.0.1:4599/reports` |
| 2 | Open the same page at 1440x900 | The layout reflows; no element overlaps another | AC-2 | `derived:responsive` |

### TC-0072 — Reports: is keyboard navigable

`ui_ux` · P3 · personas: member

Derived from: `http://127.0.0.1:4599/reports`

| # | Step | Expect | AC | Source |
|---|---|---|---|---|
| 1 | As member, open /reports and press Tab repeatedly | Focus moves through every interactive control in visual order and stays visible | AC-1 | `crawl:http://127.0.0.1:4599/reports` |
| 2 | Activate the focused primary control with Enter | The control fires, the same as a click would | AC-2 | `derived:a11y-keyboard` |

### TC-0075 — Reports: shows loading and empty states

`ui_ux` · P3 · personas: member

Derived from: `http://127.0.0.1:4599/reports (async action observed)`

| # | Step | Expect | AC | Source |
|---|---|---|---|---|
| 1 | As member, open /reports on a throttled connection | A loading indicator appears rather than an empty frame | AC-1 | `crawl:http://127.0.0.1:4599/reports` |
| 2 | Filter to a query with no matches | An explicit empty-state message appears, not a blank area | AC-2 | `derived:empty-state` |

### TC-0078 — Reports: state survives a re-login

`integration` · P2 · personas: member

Derived from: `http://127.0.0.1:4599/reports`

| # | Step | Expect | AC | Source |
|---|---|---|---|---|
| 1 | As member, change something on /reports | The change appears in the UI | AC-1 | `crawl:http://127.0.0.1:4599/reports` |
| 2 | Sign out, sign back in, reopen /reports | The change is still present | AC-2 | `derived:persistence` |

## Settings

Paths: `/settings`

Refused for: anonymous

### TC-0081 — Settings: Settings loads for member

`happy_path` · P2 · personas: member

Derived from: `http://127.0.0.1:4599/settings`

| # | Step | Expect | AC | Source |
|---|---|---|---|---|
| 1 | As member, open /settings | The page returns 200 and the browser title reads "Settings" | AC-1 | `crawl:http://127.0.0.1:4599/settings` |
| 2 | As member, read the first heading | The heading reads "Settings" | AC-2 | `crawl:http://127.0.0.1:4599/settings` |

### TC-0084 — Settings: submit form with valid values

`happy_path` · P1 · personas: member

Derived from: `http://127.0.0.1:4599/settings :: form [data-testid="profile-form"]`

| # | Step | Expect | AC | Source |
|---|---|---|---|---|
| 1 | As member, open /settings | The form form is visible at [data-testid="profile-form"] | AC-1 | `crawl:http://127.0.0.1:4599/settings` |
| 2 | In the form form, fill Display name (#name) with a valid text value | The field accepts the value and shows no validation error | AC-2 | `crawl:http://127.0.0.1:4599/settings#name` |
| 3 | In the form form, fill Bio (#bio) with a valid textarea value | The field accepts the value and shows no validation error | AC-3 | `crawl:http://127.0.0.1:4599/settings#bio` |
| 4 | Click Save changes | The form submits and the page shows a success state, not a validation error | AC-4 | `crawl:http://127.0.0.1:4599/settings` |
| 5 | After submitting, reload /settings | The submitted value is still present — it persisted | AC-P | `derived:persistence` |

### TC-0090 — Settings: form rejects an empty required field

`negative_path` · P2 · personas: member

Derived from: `http://127.0.0.1:4599/settings :: form [data-testid="profile-form"]`

| # | Step | Expect | AC | Source |
|---|---|---|---|---|
| 1 | As member, open /settings | The form form is visible | AC-1 | `crawl:http://127.0.0.1:4599/settings` |
| 2 | Leave Display name empty and click Save changes | The form does not submit and names each missing required field in an error message | AC-2 | `crawl:http://127.0.0.1:4599/settings (required attribute observed)` |

### TC-0093 — Settings: form handles boundary input in Display name

`edge_case` · P3 · personas: member

Derived from: `http://127.0.0.1:4599/settings :: #name`

| # | Step | Expect | AC | Source |
|---|---|---|---|---|
| 1 | As member, open /settings | The form form is visible | AC-1 | `crawl:http://127.0.0.1:4599/settings` |
| 2 | Fill Display name with a single character and submit | The form either accepts it or states a minimum length | AC-2 | `derived:boundary-min` |
| 3 | Fill Display name with 5000 characters and submit | The form either accepts it or states a maximum length; the page does not hang or 500 | AC-3 | `derived:boundary-max` |
| 4 | Fill Display name with "<script>alert(1)</script>  'OR 1=1" and submit | The value is escaped on display and no script executes | AC-4 | `derived:boundary-injection` |

### TC-0098 — Settings: /settings survives a double submit

`edge_case` · P3 · personas: member

Derived from: `http://127.0.0.1:4599/settings`

| # | Step | Expect | AC | Source |
|---|---|---|---|---|
| 1 | As member, open /settings | The page is interactive | AC-1 | `crawl:http://127.0.0.1:4599/settings` |
| 2 | Trigger the primary action twice in quick succession | Exactly one record is created; the control disables after the first click | AC-2 | `derived:double-submit` |

### TC-0101 — Settings: anonymous is refused access

`role_boundary` · P1 · personas: anonymous

Derived from: `http://127.0.0.1:4599/settings (observed refusal during crawl)`

| # | Step | Expect | AC | Source |
|---|---|---|---|---|
| 1 | As anonymous, open /settings | The app returns 401/403 or redirects to login — the module does not render | AC-1 | `crawl:blocked-for-anonymous` |
| 2 | As anonymous, request /settings directly via URL with no referrer | Access is still refused — the control is server-side, not just a hidden nav link | AC-2 | `derived:direct-url` |

### TC-0104 — Settings: signed-out visitor cannot reach /settings

`role_boundary` · P1 · personas: anonymous

Derived from: `http://127.0.0.1:4599/settings`

| # | Step | Expect | AC | Source |
|---|---|---|---|---|
| 1 | Signed out, open /settings | The app redirects to login and renders no module content | AC-1 | `derived:unauthenticated` |

### TC-0106 — Settings: renders at phone width without sideways scroll

`ui_ux` · P3 · personas: member

Derived from: `http://127.0.0.1:4599/settings`

| # | Step | Expect | AC | Source |
|---|---|---|---|---|
| 1 | As member, open /settings at 375x812 | No horizontal scrollbar appears and no content is clipped | AC-1 | `crawl:http://127.0.0.1:4599/settings` |
| 2 | Open the same page at 1440x900 | The layout reflows; no element overlaps another | AC-2 | `derived:responsive` |

### TC-0109 — Settings: is keyboard navigable

`ui_ux` · P3 · personas: member

Derived from: `http://127.0.0.1:4599/settings`

| # | Step | Expect | AC | Source |
|---|---|---|---|---|
| 1 | As member, open /settings and press Tab repeatedly | Focus moves through every interactive control in visual order and stays visible | AC-1 | `crawl:http://127.0.0.1:4599/settings` |
| 2 | Activate the focused primary control with Enter | The control fires, the same as a click would | AC-2 | `derived:a11y-keyboard` |

### TC-0112 — Settings: form reaches /api/profile and persists

`integration` · P2 · personas: member

Derived from: `http://127.0.0.1:4599/settings :: action /api/profile`

| # | Step | Expect | AC | Source |
|---|---|---|---|---|
| 1 | As member, submit form with valid values | The network tab shows POST /api/profile returning 2xx | AC-1 | `crawl:http://127.0.0.1:4599/settings` |
| 2 | Sign out, sign back in and reopen /settings | The submitted data is still there — it persisted server-side, not just in the UI | AC-2 | `derived:persistence` |
