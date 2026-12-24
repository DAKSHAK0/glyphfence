import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright';

test('Preact checkout keeps the same text while CSS breaks the button and nested phone', async t => {
  const root = mkdtempSync(join(tmpdir(), 'glyph-checkout-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 360, height: 640 } });
  await page.route(/^https?:/, route => route.abort());
  await page.goto(new URL('./sample/checkout.html', import.meta.url).href);
  await page.evaluate(() => document.fonts.ready);
  const button = page.locator('button');
  const phone = page.locator('bdi');
  const contents = () => Promise.all([button.textContent(), phone.textContent()]);
  const original = await contents();
  for (const broken of [false, true]) {
    const out = join(root, broken ? 'broken' : 'clean');
    const css = 'sample/checkout-regression.css';
    if (broken) await page.addStyleTag({ path: css });
    assert.deepEqual(await contents(), original);
    assert.equal(await button.evaluate(el => el.scrollWidth > el.clientWidth), broken);
    const run = spawnSync('bash', ['run-check.sh'], {
      encoding: 'utf8',
      env: { ...process.env, TOOL_DIR: import.meta.dirname, CASE_FILE: 'sample/checkout.json',
        REPORT_DIR: out, CSS_FILE: broken ? css : '', GLYPHFENCE_REPORTER: 'ndjson' }
    });
    assert.equal(run.status, Number(broken), run.stderr + run.stdout);
    if (!broken) {
      assert.equal(run.stdout, '');
      continue;
    }
    const failures = run.stdout.trimEnd().split('\n').map(line => JSON.parse(line));
    assert.equal(failures.length, 2);
    for (const [i, expected] of [button, phone].entries()) {
      const { location, viewport } = failures[i];
      assert.deepEqual(viewport, page.viewportSize());
      assert.equal(await page.locator(location).count(), 1);
      assert.ok(await expected.evaluate((el, path) => document.querySelector(path) === el, location));
    }
    const report = JSON.parse(readFileSync(join(out, 'report.json')));
    assert.match(report[0].reason, /^horizontal clipping/);
    assert.match(report[1].reason, /start is right of end.*data-ltr #1 is not in single-line LTR order/);
  }
});
