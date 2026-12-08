# Release-Gate QA

Answers one question before a release: is it safe to ship, and what is the evidence?
TypeScript and Playwright. Staging only: unknown hosts are denied and production writes are refused in code.

## What it does
1. Crawls the site per user role and builds an app map.
2. Generates test cases in six directions per module (Markdown, JSON, BrowserStack CSV).
3. Runs read-only security probes.
4. Reads tickets, drafts QA comments (never posts them) and builds an HTML runbook.
5. Gives a verdict: READY, NOT READY or INSUFFICIENT EVIDENCE.

## Run it
```bash
npm install
npm test
npm run demo      # full pipeline against the bundled demo app
```

## Your own site
```bash
npx tsx scripts/qa.ts init my-app --url https://staging.my-app.example
npx tsx scripts/qa.ts doctor
```

## Sample output
See [`sample-output/`](sample-output/). All of it was produced by running the tool on the bundled demo app with made-up tickets.

## Limits
- Generated cases cover mechanics; business rules need a person.
- The probes are not a penetration test.
- Mobile has a driver contract only, no implementation.

More detail: [docs/CAPABILITIES.md](docs/CAPABILITIES.md)
