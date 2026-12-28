import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

test('checkout clips only at 320px with evidence per width and stable case IDs', t => {
  const root = mkdtempSync(join(tmpdir(), 'checkout-widths-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const config = 'sample/checkout.json';
  const css = 'sample/checkout-narrow.css';
  const args = ['run', '--silent', 'check', '--', '--config', config, '--css', css];
  const control = spawnSync('npm', [...args, '--out', root], { encoding: 'utf8' });
  assert.equal(control.status, 0, control.stderr);
  const [first] = JSON.parse(readFileSync(join(root, 'report.json')));
  assert.equal(first.screenshot, 'case-1.png');
  assert.equal(first.viewport, undefined);

  const out = join(root, 'both');
  const cli = spawnSync('npm', [...args, '--widths', '360,320', '--out', out], { encoding: 'utf8' });
  assert.equal(cli.status, 1, cli.stderr + cli.stdout);
  assert.match(cli.stdout, /PASS confirm hi 360px/);
  assert.match(cli.stdout, /FAIL confirm hi 320px horizontal clipping/);
  const rows = JSON.parse(readFileSync(join(out, 'report.json')));
  assert.deepEqual(rows.map(r => [r.viewport.width, r.component, r.status]), [
    [360, 'confirm', 'PASS'], [360, 'contact', 'PASS'],
    [320, 'confirm', 'FAIL'], [320, 'contact', 'PASS']
  ]);
  for (const row of rows) {
    assert.equal(row.viewport.height, 640);
    const id = row.component === 'confirm' ? 1 : 2;
    assert.equal(row.screenshot, `case-${id}-${row.viewport.width}px.png`);
    assert.equal(readFileSync(join(out, row.screenshot)).subarray(1, 4).toString(), 'PNG');
  }

  // A failure in the first viewport must survive a subsequent clean viewport.
  const action = spawnSync('bash', ['run-check.sh'], {
    encoding: 'utf8',
    env: { ...process.env, TOOL_DIR: import.meta.dirname, CASE_FILE: config, CSS_FILE: css,
      REPORT_DIR: root, GLYPHFENCE_WIDTHS: '320,360', GLYPHFENCE_REPORTER: 'ndjson' }
  });
  assert.equal(action.status, 1, action.stderr + action.stdout);
  assert.deepEqual(JSON.parse(action.stdout), {
    caseId: 'case-1', component: 'confirm', locale: 'hi', check: 'clip', status: 'FAIL',
    location: '#confirm', viewport: { width: 320, height: 640 }, screenshot: 'case-1-320px.png'
  });
  assert.deepEqual(JSON.parse(readFileSync(join(root, 'report.json'))).map(r => r.viewport.width),
    [320, 320, 360, 360]);
});

test('CLI rejects repeated, malformed or excessive viewport widths', t => {
  const out = mkdtempSync(join(tmpdir(), 'invalid-width-'));
  t.after(() => rmSync(out, { recursive: true, force: true }));
  for (const widths of ['', '320,', '320,320', '239', '3841', '320.5', '320px',
    '240,241,242,243,244,245,246,247,248', '320 --widths=360']) {
    const run = spawnSync('node', ['check.mjs', '--out', out, ...('--widths=' + widths).split(' ')], { encoding: 'utf8' });
    assert.equal(run.status, 2, widths);
    assert.match(run.stderr, /Expected --widths/);
  }
});

test('a failed local script adds context to a lookup timeout without exposing its path', t => {
  const root = mkdtempSync(join(tmpdir(), 'checkout-script-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const config = join(root, 'checkout.json');
  writeFileSync(config, readFileSync('sample/checkout.json'));
  writeFileSync(join(root, 'checkout.html'), `<!doctype html><meta charset="utf-8">
    <script src="./absent-library.js"></script>
    <button id="confirm" lang="hi">पुष्टि करें</button>`);
  const run = spawnSync('npm', ['run', '--silent', 'check', '--', '--config', config,
    '--out', root], { encoding: 'utf8' });
  assert.equal(run.status, 2, run.stdout + run.stderr);
  const rows = JSON.parse(readFileSync(join(root, 'report.json')));
  assert.deepEqual(rows.map(r => r.status), ['PASS', 'ERROR']);
  assert.match(run.stderr, /Timeout.*A local script failed to load/);
  assert.match(rows[1].reason, /fixture paths and installed dependencies/);
  assert.doesNotMatch(run.stderr + JSON.stringify(rows), /absent-library/);
});
