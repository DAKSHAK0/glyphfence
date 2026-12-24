import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

for (const broken of [false, true]) {
  test(broken ? 'both injected defects exit 1' : 'both controls exit 0', t => {
    const out = mkdtempSync(join(tmpdir(), 'locale-layout-'));
    t.after(() => rmSync(out, { recursive: true, force: true }));
    const args = ['run', 'check', '--', '--out', out];
    if (broken) args.push('--css', 'sample/regression.css');
    const run = spawnSync('npm', args, { encoding: 'utf8' });
    assert.equal(run.status, Number(broken), run.stdout + run.stderr);
    assert.deepEqual(JSON.parse(readFileSync(join(out, 'glyphfence-run.json'))),
      { status: 'complete', exitCode: Number(broken), reports: ['report.json'] });
    const report = JSON.parse(readFileSync(join(out, 'report.json')));
    assert.deepEqual(report.map(r => [r.component, r.locale]), [['confirm', 'hi'], ['shipping', 'ar']]);
    assert.match(report[0].reason, broken ? /^horizontal clipping/ : /^no horizontal clipping/);
    assert.match(report[1].reason, broken ? /rtl, start must/ : /rtl, start is/);
    assert.equal(new Set(report.map(r => r.screenshot)).size, 2);
    for (const row of report) {
      assert.equal(row.status, broken ? 'FAIL' : 'PASS');
      const png = readFileSync(join(out, row.screenshot));
      assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    }
  });
}

test('setup failures invalidate a previous clean run without deleting caller evidence', t => {
  const out = mkdtempSync(join(tmpdir(), 'reused-output-'));
  t.after(() => rmSync(out, { recursive: true, force: true }));
  const config = 'sample/starter/cases.json';
  const marker = () => JSON.parse(readFileSync(join(out, 'glyphfence-run.json')));
  const args = ['run', '--silent', 'check', '--', '--out', out, '--reporter', 'grouped', '--config'];
  const clean = spawnSync('npm', [...args, config], { encoding: 'utf8' });
  assert.equal(clean.status, 0, clean.stderr);
  assert.deepEqual(marker(), { status: 'complete', exitCode: 0, reports: ['report.json', 'viewports.json'] });
  writeFileSync(join(out, 'caller.txt'), 'keep');
  const files = ['report.json', 'viewports.json', 'case-1.png', 'case-2.png', 'caller.txt'];
  const snapshot = () => files.map(file => readFileSync(join(out, file)));
  const original = snapshot();

  const missing = spawnSync('npm', [...args, join(out, 'missing.json')], { encoding: 'utf8' });
  assert.equal(missing.status, 2);
  assert.match(missing.stderr, /ENOENT/);
  assert.deepEqual(marker(), { status: 'error', exitCode: 2, reports: [] });
  assert.deepEqual(snapshot(), original);

  const action = spawnSync('bash', ['run-check.sh'], {
    encoding: 'utf8', env: { ...process.env, TOOL_DIR: import.meta.dirname,
      CASE_FILE: config, REPORT_DIR: out, CSS_FILE: '', GLYPHFENCE_WIDTHS: '',
      GLYPHFENCE_REPORTER: 'text', PLAYWRIGHT_BROWSERS_PATH: join(out, 'no-browser') }
  });
  assert.equal(action.status, 2, action.stderr);
  assert.match(action.stderr, /Executable doesn't exist/);
  assert.deepEqual(marker(), { status: 'error', exitCode: 2, reports: [] });
  assert.deepEqual(snapshot(), original);

  const retry = spawnSync('node', ['check.mjs', '--config', config, '--out', out], { encoding: 'utf8' });
  assert.equal(retry.status, 0, retry.stderr);
  assert.deepEqual(marker(), { status: 'complete', exitCode: 0, reports: ['report.json'] });
});

test('an RTL-only regression leaves Hindi green and still exits 1', t => {
  const out = mkdtempSync(join(tmpdir(), 'locale-layout-'));
  t.after(() => rmSync(out, { recursive: true, force: true }));
  const css = join(out, 'rtl.css');
  writeFileSync(css, '#shipping { direction: ltr; }');
  const run = spawnSync('npm', ['run', 'check', '--', '--css', css, '--out', out]);
  assert.equal(run.status, 1, run.stderr.toString());
  const report = JSON.parse(readFileSync(join(out, 'report.json')));
  assert.deepEqual(report.map(r => r.status), ['PASS', 'FAIL']);
  assert.match(report[1].reason, /direction=ltr/);
});

// Caller-owned markup, with neither the sample selectors nor injected CSS.
test('Action entry point reads independent clean and broken pages from caller cwd', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'caller project '));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  writeFileSync(join(cwd, 'my cases.json'), JSON.stringify({
    base_url: 'page.html',
    components: [
      { name: 'message', locale: 'hi', selector: 'p', check: 'clip' },
      { name: 'menu', locale: 'ar', selector: 'nav', check: 'rtl' }
    ]
  }));
  for (const broken of [false, true]) {
    writeFileSync(join(cwd, 'page.html'), `<!doctype html><meta charset="utf-8">
      <p lang="hi" style="overflow:clip;white-space:nowrap;width:${broken ? 12 : 300}px">स्वागत है</p>
      <nav lang="ar" dir="rtl" style="display:flex;justify-content:space-between">
        <b data-${broken ? 'end' : 'start'}>القائمة</b>
        <i data-${broken ? 'start' : 'end'}>رجوع</i>
      </nav>`);
    const out = broken ? 'bad result' : 'good result';
    const run = spawnSync('bash', [join(import.meta.dirname, 'run-check.sh')], {
      cwd, encoding: 'utf8',
      env: { ...process.env, TOOL_DIR: import.meta.dirname, CASE_FILE: 'my cases.json',
        CSS_FILE: '', REPORT_DIR: out }
    });
    assert.equal(run.status, Number(broken), run.stderr + run.stdout);
    const report = JSON.parse(readFileSync(join(cwd, out, 'report.json')));
    assert.deepEqual(report.map(r => r.status), broken ? ['FAIL', 'FAIL'] : ['PASS', 'PASS']);
  }
});

test('RTL contact row catches reordered phone groups even when both boxes stay ordered', t => {
  const root = mkdtempSync(join(tmpdir(), 'phone-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const broken of [false, true]) {
    const out = join(root, broken ? 'reset' : 'control');
    const args = ['run', 'check', '--', '--config', 'sample/phone.json', '--out', out];
    if (broken) args.push('--css', 'sample/phone-regression.css');
    const run = spawnSync('npm', args, { encoding: 'utf8' });
    assert.equal(run.status, Number(broken), run.stderr + run.stdout);
    const [row] = JSON.parse(readFileSync(join(out, 'report.json')));
    assert.equal(row.status, broken ? 'FAIL' : 'PASS');
    assert.match(row.reason, /direction=rtl, start is right of end/);
    assert.match(row.reason, broken ? /data-ltr #1 is not in single-line LTR order/ : /LTR order verified/);
    assert.ok(readFileSync(join(out, row.screenshot)).length > 0);
  }
});

test('hidden or malformed LTR markers invalidate the fixture even after a layout failure', t => {
  const out = mkdtempSync(join(tmpdir(), 'phone-validation-'));
  t.after(() => rmSync(out, { recursive: true, force: true }));
  const config = join(out, 'cases.json');
  writeFileSync(config, readFileSync('sample/phone.json'));
  for (const [markup, message] of [
    ['<bdi data-ltr style="visibility:hidden">+1</bdi>', /Expected visible data-ltr/],
    ['<bdi data-ltr dir="rtl">+1</bdi><bdi data-ltr>X</bdi>', /Expected data-ltr to contain/]
  ]) {
    writeFileSync(join(out, 'phone.html'), `<!doctype html><meta charset="utf-8">
      <div style="display:flex" dir="rtl" id="support" lang="ar">
        <span data-start>اتصل بنا</span><span data-end>${markup}</span>
      </div>`);
    const run = spawnSync('node', ['check.mjs', '--config', config, '--out', out], { encoding: 'utf8' });
    assert.equal(run.status, 2, run.stderr + run.stdout);
    assert.match(run.stderr, message);
  }
});

test('Action enforces the optional marker count even when the number still reads correctly', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'marker-contract-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const config = JSON.parse(readFileSync('sample/phone.json'));
  const row = '<div id="support" lang="ar" dir="rtl" style="display:flex">' +
    '<span data-start>اتصل بنا</span><bdi data-end data-ltr dir="ltr">+44 20</bdi></div>';
  for (const [name, html, expected, code] of [
    ['control', row, 1, 0],
    ['deleted', row.replace(' data-ltr', ''), 1, 1],
    ['legacy', row.replace(' data-ltr', ''), undefined, 0],
    ['extra', row, 0, 1],
    ['invalid', row, '1', 2]
  ]) {
    config.components[0].expectedLtrCount = expected;
    writeFileSync(join(cwd, 'cases.json'), JSON.stringify(config));
    writeFileSync(join(cwd, 'phone.html'), '<!doctype html><meta charset="utf-8">' + html);
    const run = spawnSync('bash', [join(import.meta.dirname, 'run-check.sh')], {
      cwd, encoding: 'utf8',
      env: { ...process.env, TOOL_DIR: import.meta.dirname, CASE_FILE: 'cases.json',
        CSS_FILE: '', REPORT_DIR: name }
    });
    assert.equal(run.status, code, name + ': ' + run.stdout + run.stderr);
    if (code === 2) {
      assert.match(run.stderr, /expectedLtrCount/);
      continue;
    }
    const [result] = JSON.parse(readFileSync(join(cwd, name, 'report.json')));
    assert.equal(result.status, code ? 'FAIL' : 'PASS');
    assert.match(result.reason, /start is right of end/);
    if (code) {
      assert.ok(result.reason.includes(`expected ${expected} data-ltr markers, found ${1 - expected}`));
      assert.ok(readFileSync(join(cwd, name, result.screenshot)).length > 0);
    }
  }
});

test('a marker moved between rows passes the total count but fails the row contract', t => {
  const root = mkdtempSync(join(tmpdir(), 'row-contract-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const config = join(root, 'cases.json');
  const component = { name: 'contacts', selector: '#contacts', locale: 'ar',
    check: 'rtl', expectedLtrCount: 1 };
  for (const [name, moved, expectedLtrRow, code] of [
    ['control', false, 'phone', 0],
    ['count-only', true, undefined, 0],
    ['misplaced', true, 'phone', 1]
  ]) {
    const out = join(root, name);
    writeFileSync(config, JSON.stringify({
      base_url: 'index.html', components: [{ ...component, expectedLtrRow }]
    }));
    writeFileSync(join(root, 'index.html'), `<!doctype html><meta charset="utf-8">
      <section id="contacts" lang="ar" dir="rtl" style="display:flex;justify-content:space-between">
        <span data-start>اتصل بنا</span>
        <div data-end>
          <div data-ltr-row="phone"><bdi dir="ltr" ${moved ? '' : 'data-ltr'}>+44 20</bdi></div>
          <div data-ltr-row="reference"><bdi dir="ltr" ${moved ? 'data-ltr' : ''}>AB-123</bdi></div>
        </div>
      </section>`);
    const run = spawnSync('node', ['check.mjs', '--config', config, '--out', out], { encoding: 'utf8' });
    assert.equal(run.status, code, name + ': ' + run.stdout + run.stderr);
    const [row] = JSON.parse(readFileSync(join(out, 'report.json')));
    assert.equal(row.status, code ? 'FAIL' : 'PASS');
    assert.match(row.reason, /single-line LTR order verified/);
    if (code) assert.match(row.reason, /expected data-ltr row phone, found reference/);
    assert.ok(readFileSync(join(out, row.screenshot)).length > 0);
  }
});

test('Action preserves earlier results and identifies a visible component with invalid markers', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'caller workspace '));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  mkdirSync(join(cwd, 'cases', 'pages'), { recursive: true });
  writeFileSync(join(cwd, 'cases', 'check list.json'), JSON.stringify({
    base_url: 'pages/index.html',
    components: [
      { name: 'headline', selector: 'h1', locale: 'en', check: 'clip' },
      { name: 'help-phone', selector: '#contact', locale: 'ar', check: 'rtl' }
    ]
  }));
  writeFileSync(join(cwd, 'cases', 'pages', 'index.html'), `<!doctype html><meta charset="utf-8">
    <h1 lang="en">Help</h1>
    <section id="contact" dir="rtl" lang="ar" style="display:flex">
      <span data-start>اتصل بنا</span><span data-end><bdi data-ltr dir="ltr">+44 20</bdi></span>
    </section>`);
  writeFileSync(join(cwd, 'hide number.css'), 'bdi { visibility: hidden }');
  const run = spawnSync('bash', [join(import.meta.dirname, 'run-check.sh')], {
    cwd, encoding: 'utf8',
    env: { ...process.env, TOOL_DIR: import.meta.dirname, CASE_FILE: 'cases/check list.json',
      CSS_FILE: 'hide number.css', REPORT_DIR: 'my evidence' }
  });
  assert.equal(run.status, 2);
  assert.match(run.stderr, /ERROR help-phone ar #contact .*Expected visible data-ltr marker/);
  const out = join(cwd, 'my evidence');
  const rows = JSON.parse(readFileSync(join(out, 'report.json')));
  assert.deepEqual(rows.map(row => row.status), ['PASS', 'ERROR']);
  assert.equal(rows[1].component, 'help-phone');
  assert.equal(rows[1].selector, '#contact');
  assert.match(rows[1].reason, /Expected visible data-ltr marker/);
  for (const row of rows) assert.ok(readFileSync(join(out, row.screenshot)).length > 0);
});

test('Action distinguishes clipped LTR text from visible overflow and legacy order checks', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'phone-fit-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const sample = JSON.parse(readFileSync('sample/phone.json'));
  sample.base_url = join(import.meta.dirname, 'sample/phone.html');
  const component = sample.components[0];
  sample.components.push({ ...component, name: 'legacy', checkLtrClipping: undefined, checkLtrAncestorClipping: undefined },
    { ...component, name: 'disabled', checkLtrClipping: false, checkLtrAncestorClipping: false });
  const css = readFileSync('sample/phone-clipped.css', 'utf8');
  for (const overflow of ['hidden', 'clip', 'visible', 'invalid']) {
    if (overflow === 'invalid') component.checkLtrClipping = 'false';
    writeFileSync(join(cwd, 'cases.json'), JSON.stringify(sample));
    writeFileSync(join(cwd, 'narrow.css'), css.replace('hidden', overflow));
    const run = spawnSync('bash', [join(import.meta.dirname, 'run-check.sh')], {
      cwd, encoding: 'utf8',
      env: { ...process.env, TOOL_DIR: import.meta.dirname, CASE_FILE: 'cases.json',
        CSS_FILE: 'narrow.css', REPORT_DIR: overflow }
    });
    if (overflow === 'invalid') {
      assert.equal(run.status, 2);
      assert.match(run.stderr, /checkLtrClipping requires a boolean/);
      continue;
    }
    const clipped = overflow !== 'visible';
    assert.equal(run.status, Number(clipped), run.stdout + run.stderr);
    const rows = JSON.parse(readFileSync(join(cwd, overflow, 'report.json')));
    assert.deepEqual(rows.map(row => row.status), [clipped ? 'FAIL' : 'PASS', 'PASS', 'PASS']);
    assert.match(rows[0].reason, /single-line LTR order verified/);
    if (clipped) {
      assert.match(rows[0].reason, /data-ltr #1 horizontal clipping \(content \d+px, box 80px/);
      assert.ok(rows[0].reason.includes('overflow ' + overflow));
    }
    assert.ok(readFileSync(join(cwd, overflow, rows[0].screenshot)).length > 0);
  }
});

test('Action distinguishes clipping by a wrapper from overflow that leaves the phone visible', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'wrapper-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const sample = JSON.parse(readFileSync('sample/phone.json'));
  sample.base_url = join(import.meta.dirname, 'sample/phone.html');
  sample.components.push({ ...sample.components[0], name: 'direct-only', checkLtrAncestorClipping: undefined });
  writeFileSync(join(cwd, 'cases.json'), JSON.stringify(sample));
  const narrow = readFileSync('sample/phone-wrapper.css', 'utf8');
  const scrollable = readFileSync('sample/phone-scroll.css', 'utf8');
  for (const [name, css, clipped] of [
    ['auto', scrollable, false],
    ['offscreen', scrollable + '#support bdi { margin-left: 180px }', false],
    ['fits', narrow.replace('hidden', 'auto').replace('80px', '200px'), false],
    ['scroll', scrollable.replace('auto', 'scroll'), false],
    ['cut-window', scrollable + '#support [data-end] { position: relative; left: -20px }', true],
    ['visible', narrow.replace('hidden', 'visible'), false],
    ['hidden', narrow, true],
    ['invisible', narrow + '#support [data-end] { opacity: 0 }', false],
    ['clip', narrow.replace('hidden', 'clip'), true],
    ['sibling', narrow.replace('80px', '200px') +
      '#support [data-end]::after { content:""; display:block; width:300px }', false],
    ['overlay', '#support::after { content:""; position:absolute; inset:0; background:white }', false]
  ]) {
    writeFileSync(join(cwd, 'wrapper.css'), css);
    const run = spawnSync('bash', [join(import.meta.dirname, 'run-check.sh')], {
      cwd, encoding: 'utf8',
      env: { ...process.env, TOOL_DIR: import.meta.dirname, CASE_FILE: 'cases.json',
        CSS_FILE: 'wrapper.css', REPORT_DIR: name }
    });
    if (name === 'invisible') {
      assert.equal(run.status, 2);
      assert.match(run.stderr, /Expected visible data-ltr marker/);
      assert.doesNotMatch(run.stderr, /ancestor clipping/);
      continue;
    }
    assert.equal(run.status, Number(clipped), run.stdout + run.stderr);
    const rows = JSON.parse(readFileSync(join(cwd, name, 'report.json')));
    assert.deepEqual(rows.map(r => r.status), [clipped ? 'FAIL' : 'PASS', 'PASS']);
    assert.match(rows[0].reason, /single-line LTR order verified/);
    if (['auto', 'scroll', 'offscreen', 'cut-window'].includes(name)) {
      assert.match(rows[0].reason, /data-ltr #1 horizontal scroll range \d+px/);
      assert.match(rows[0].reason, /keyboard interaction untested/);
      assert.doesNotMatch(rows[1].reason, /scroll range/);
      if (clipped) assert.match(rows[0].reason, /ancestor clipping .*div box 150px/);
    } else {
      assert.doesNotMatch(rows[0].reason, /scroll range/);
      if (clipped) assert.match(rows[0].reason, /data-ltr #1 ancestor clipping .*span box 80px/);
    }
    assert.ok(readFileSync(join(cwd, name, rows[0].screenshot)).length > 0);
  }
});

test('European, Arabic-Indic, mixed and Persian phone groups detect reordering inside correct RTL rows', t => {
  const root = mkdtempSync(join(tmpdir(), 'glyph-digits-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const broken of [false, true]) {
    const out = join(root, broken ? 'reordered' : 'control');
    const run = spawnSync('bash', ['run-check.sh'], {
      encoding: 'utf8',
      env: { ...process.env, TOOL_DIR: import.meta.dirname, CASE_FILE: 'sample/digits.json',
        CSS_FILE: broken ? 'sample/digits-regression.css' : '', REPORT_DIR: out }
    });
    assert.equal(run.status, Number(broken), run.stdout + run.stderr);
    const rows = JSON.parse(readFileSync(join(out, 'report.json')));
    assert.deepEqual(rows.map(row => row.component), ['european', 'indic', 'mixed', 'persian']);
    for (const row of rows) {
      assert.equal(row.status, broken ? 'FAIL' : 'PASS');
      assert.match(row.reason, /direction=rtl, start is right of end/);
      assert.match(row.reason, broken ? /data-ltr #1 is not in single-line LTR order/ : /LTR order verified/);
      assert.equal(readFileSync(join(out, row.screenshot)).subarray(1, 4).toString(), 'PNG');
    }
  }
});

test('Arabic-Indic digits require opt-in and unsupported tokens stay out of diagnostics', t => {
  const root = mkdtempSync(join(tmpdir(), 'glyph-input-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const config = join(root, 'cases.json');
  const html = readFileSync('sample/digits.html', 'utf8');
  const component = JSON.parse(readFileSync('sample/digits.json')).components[1];
  for (const [token, allowArabicIndicDigits, reason, allowExtendedArabicIndicDigits] of [
    ['+١٢', undefined, /require allowArabicIndicDigits/],
    ['+١٢', false, /require allowArabicIndicDigits/],
    ['+١\u202E٢', true, /Unsupported character in data-ltr #1/],
    ['+۱۲', undefined, /require allowExtendedArabicIndicDigits/],
    ['+۱۲', true, /require allowExtendedArabicIndicDigits/],
    ['+١٢', false, /require allowArabicIndicDigits/, true],
    ['+۱\u202E۲', false, /Unsupported character in data-ltr #1/, true],
    ['+۱۲  ۳', false, /single spaces between groups/, true],
    ['+١  ٢', true, /single spaces between groups/]
  ]) {
    writeFileSync(join(root, 'digits.html'), html.replace(/@font-face[^}]+}/g, '').replace('+٤٤ ٢٠ ٧٩٤٦ ٠١٢٣', token));
    writeFileSync(config, JSON.stringify({ base_url: 'digits.html', components: [{ ...component, allowArabicIndicDigits, allowExtendedArabicIndicDigits }] }));
    const run = spawnSync('node', ['check.mjs', '--config', config, '--out', root], { encoding: 'utf8' });
    assert.equal(run.status, 2, run.stdout + run.stderr);
    const [row] = JSON.parse(readFileSync(join(root, 'report.json')));
    assert.equal(row.status, 'ERROR');
    assert.match(row.reason, reason);
    assert.doesNotMatch(row.reason + run.stderr, /[١٢۱۲\u202E]/);
  }
});

test('NDJSON keeps case numbers and emits only failed layouts from the CLI and Action', t => {
  const out = mkdtempSync(join(tmpdir(), 'glyph ndjson '));
  t.after(() => rmSync(out, { recursive: true, force: true }));
  const css = join(out, 'rtl.css');
  writeFileSync(css, '#shipping { direction: ltr; }');
  const file = join(out, 'failures.ndjson');
  const expected = {
    caseId: 'case-2', component: 'shipping', locale: 'ar', check: 'rtl', status: 'FAIL', location: '#shipping',
    viewport: { width: 360, height: 640 }, screenshot: 'case-2.png'
  };
  const cli = spawnSync('npm', ['run', '--silent', 'check', '--', '--reporter', 'ndjson',
    '--css', css, '--out', out], { encoding: 'utf8' });
  assert.equal(cli.status, 1, cli.stderr);
  assert.equal(cli.stdout, JSON.stringify(expected) + '\n');
  assert.equal(readFileSync(file, 'utf8'), cli.stdout);
  assert.deepEqual(JSON.parse(readFileSync(join(out, 'report.json'))).map(r => r.status), ['PASS', 'FAIL']);

  for (const broken of [true, false]) {
    const run = spawnSync('bash', ['run-check.sh'], {
      encoding: 'utf8',
      env: { ...process.env, TOOL_DIR: import.meta.dirname, CASE_FILE: 'sample/cases.json',
        CSS_FILE: broken ? 'sample/regression.css' : '', REPORT_DIR: out, GLYPHFENCE_REPORTER: 'ndjson' }
    });
    assert.equal(run.status, Number(broken), run.stderr);
    assert.equal(readFileSync(file, 'utf8'), run.stdout);
    if (broken) {
      assert.deepEqual(run.stdout.trimEnd().split('\n').map(line => JSON.parse(line)), [
        { ...expected, caseId: 'case-1', component: 'confirm', locale: 'hi', check: 'clip', location: '#confirm', screenshot: 'case-1.png' },
        expected
      ]);
    } else assert.equal(run.stdout, '');
  }
});

test('unknown reporter exits 2 without emitting a layout failure', t => {
  const out = mkdtempSync(join(tmpdir(), 'invalid-reporter-'));
  t.after(() => rmSync(out, { recursive: true, force: true }));
  const run = spawnSync('node', ['check.mjs', '--reporter', 'invalid', '--out', out], { encoding: 'utf8' });
  assert.equal(run.status, 2);
  assert.equal(run.stdout, '');
  assert.match(run.stderr, /Expected --reporter text, ndjson or grouped/);
});
