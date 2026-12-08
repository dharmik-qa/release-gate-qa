#!/usr/bin/env bash
# Runs the whole pipeline against the bundled demo app. No real site is touched.
set -e
cd "$(dirname "$0")"
export FIXTURE_APP_MEMBER_USER=member@test.local FIXTURE_APP_MEMBER_PASS=demo-only-password
node scripts/dev/fixtureApp.mjs & APP=$!
trap 'kill $APP' EXIT
sleep 2
qa() { echo; echo "\$ qa $*"; npx --no-install tsx scripts/qa.ts "$@" || echo "(exit code $?)"; }
qa discover fixture-app
qa generate fixture-app --product "Demo Shop"
qa probe fixture-app
qa tickets example-app --file examples/tickets.sample.json
qa runbook example-app --file examples/tickets.sample.json
qa release-gate fixture-app
