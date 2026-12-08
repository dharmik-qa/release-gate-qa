# fixture-app

The bundled practice app. It exists so the whole pipeline can be exercised
end to end **without touching anyone's real staging site** — the test suite
and CI both run against it.

Start it, then run the pipeline:

```bash
node scripts/dev/fixtureApp.mjs      # terminal 1

export FIXTURE_APP_MEMBER_USER=member@example.com
export FIXTURE_APP_MEMBER_PASS=pw
npx tsx scripts/qa.ts discover fixture-app
npx tsx scripts/qa.ts generate fixture-app --product "Fixture"
npx tsx scripts/qa.ts probe    fixture-app
npx tsx scripts/qa.ts release-gate fixture-app
```

The gate ends with **INSUFFICIENT EVIDENCE**. That is correct: two modules
have no discoverable form, so input coverage is genuinely missing and the
gate refuses to call it ready.

Generated output (`.discovery/`, `.testcasegen/`, `security-reports/`) is
gitignored — it is rebuilt on every run.
