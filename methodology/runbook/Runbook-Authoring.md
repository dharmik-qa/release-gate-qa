# Runbook authoring

A runbook is one self-contained HTML page a tester works through on
staging. It lists every ticket in scope, groups them into journeys, gives
each ticket numbered steps with an Expect box and Pass/Fail/Blocked/N/A
marks, and builds the QA comment for each ticket from those marks.

**Writing a runbook is not testing.** Never open staging, never click,
never call an API, and never record a result nobody observed. When
something is missing or unclear, ask — do not guess.

## 1. Count before you read

Count the tickets in every chosen section before reading any of them.
Report the count per product and section with the ticket names. If there
are more than ~30, split them into batches of 5–13 that belong together
(same feature, same fixture, same app).

## 2. Read every ticket

- Read the whole description, **every comment** (not only the latest), and
  list every attachment. Answers and corrections sit mid-thread.
- If the ticket is a sub-task and the QA section is on the parent, read the
  parent too.
- **Steps follow the ticket's own "how to test".** Take its QA / How to test
  / Test plan / Click path section and turn it into steps one to one, in the
  same order, keeping the ticket's own wording, labels, quoted text, numbers,
  routes and accounts. Each step records where it came from.
- If there is no such section, use the engineer comment that explains how to
  test — the **later** comment wins; a conflict becomes a Needs-info step.
- Only when there is no test path at all, derive steps from the acceptance
  criteria and mark each one derived. **Never write steps from the title.**
- Label each step with the criterion it proves (AC-1, AC-2…). With no AC
  list, number them in the order the ticket lists them, or use the QA step
  numbers.

## 3. Classify honestly

| Class | Meaning |
|---|---|
| `runnable` | Every step can be run from the QA side |
| `partly` | Some steps need evidence QA cannot produce (API log, DB read) |
| `not_testable` | No screen QA can exercise |
| `needs_answer` | Not deployed, no build named, missing login or fixture |

**A ticket called non-testable may still have a screen.** Check before
writing the not-testable comment — this has been wrong more than once. The
reader deliberately ignores the *title* when looking for a UI surface,
because titles name buttons and pages even for pure backend work.

Not-testable tickets get **no invented steps**: one step and a complete
ready-to-copy comment saying why QA cannot test it, what the engineering
evidence is, and who does what next.

## 4. Group into journeys

One journey per group of tickets sharing an environment, account, app or
fixture — 3 to 6 tickets is a good size. Order by product, then priority.
Every ticket belongs to exactly one journey; the gate fails otherwise.

Prereqs must record: shared fixtures (one tester at a time), ordering
between journeys that touch the same data, invites or clients that cannot be
reused, paid API or payment calls, what must be restored, and which
approvals are needed.

Tag a journey `Needs-a-human` for mobile apps and anything waiting on an
approval.

## 5. Pass the gate

`qa runbook` refuses to write a page that fails the gate. It checks:

- no duplicate step ids
- every ticket has steps, and is in exactly one journey
- every step starts with an actor ("As ", "After ", "Open ", …)
- every step has an Expect and an AC label and records its source
- **no banned vague wording**: works, correctly, properly, as expected,
  verify it, looks right
- every not-testable comment has all its sections and no placeholders

A step saying "verify it works" is not a test — nobody can mark it pass or
fail. That is why the gate rejects it outright.

## 6. Rules that are easy to break

1. Read every comment, not just the latest.
2. Steps come from the ticket's own test path, in its order, in its words.
   Do not invent a click path, a label, an account or a number.
3. A ticket called non-testable may still have a screen. Check.
4. "Evidence attached" with no file on the card means ask for it.
5. "Ready for QA" can still mean "not deployed". Ask which build is on
   staging.
6. A shared fixture changed by one journey breaks another. Write the order
   and the restore step down.
7. Never write a password, token or key anywhere — not even one visible on
   a card.
8. Never touch production. Treat any tenant named look-only as look-only.
9. A ticket that says "tested through another ticket" still gets steps
   through that screen, and a note saying so.
10. Keep answers short and plain. State facts.
