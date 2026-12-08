import { chromium } from 'playwright';
const file = process.argv[2];
const b = await chromium.launch();
const p = await b.newPage();
const errs = [];
p.on('pageerror', e => errs.push(String(e)));
p.on('console', m => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
await p.goto('file://' + file);
await p.waitForTimeout(400);

const count = await p.textContent('#count');
const journeys = await p.locator('.journey').count();
const steps = await p.locator('.step').count();
console.log('count line :', count);
console.log('journeys   :', journeys, '| steps rendered:', steps);

// staging warning present?
const warn = await p.locator('.warn').first().textContent();
console.log('staging warn:', /Staging only/.test(warn) ? 'present' : 'MISSING');

// prod note surfaced on T-104?
const body = await p.textContent('body');
console.log('T-104 prod note:', /Mark NOT RUN/.test(body) ? 'present' : 'MISSING');
console.log('T-102 staging redirect:', /Test https:\/\/staging\.example\.com\/profile instead/.test(body) ? 'present' : 'MISSING');
console.log('not-testable ready comment:', /NOT QA-TESTABLE/.test(body) ? 'present' : 'MISSING');

// mark a step pass, reload, confirm it persisted
await p.locator('.step .marks button[data-m="pass"]').first().click();
await p.waitForTimeout(150);
await p.reload();
await p.waitForTimeout(400);
const on = await p.locator('.step .marks button.on').count();
console.log('mark survived reload:', on > 0 ? 'yes' : 'NO');

// QA comment generation
await p.locator('[data-comment]').first().click();
await p.waitForTimeout(200);
const pre = await p.locator('.out pre').first().textContent();
console.log('comment has Validation:', /Validation: /.test(pre) ? 'yes' : 'NO');
console.log('comment has Result line:', /Result: \d+ passed/.test(pre) ? 'yes' : 'NO');
console.log('comment labels by AC:', /AC-\d/.test(pre) ? 'yes' : 'NO');
console.log('comment leaks step ids:', /TS-[a-z0-9]{6}/.test(pre) ? 'YES (bad)' : 'no');

// report
await p.locator('#report').click();
await p.waitForTimeout(200);
console.log('report renders:', (await p.locator('#report-out pre').count()) > 0 ? 'yes' : 'NO');

// phone width: no sideways scroll
await p.setViewportSize({ width: 375, height: 812 });
await p.waitForTimeout(250);
const over = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
console.log('phone overflow px:', over, over <= 0 ? '(ok)' : '(SIDEWAYS SCROLL)');

console.log('page errors:', JSON.stringify(errs));
await b.close();
