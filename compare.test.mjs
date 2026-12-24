import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

function workspace(t) {
  const dir = mkdtempSync(join(tmpdir(), 'glyph comparison '));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function compare(before, after, code) {
  const run = spawnSync('node', ['compare.mjs', join(before, 'report.json'), join(after, 'report.json')],
    { encoding: 'utf8' });
  assert.equal(run.status, code, run.stderr + run.stdout);
  return run;
}

test('real checkout comparison is reversible and portable with only saved JSON files', t => {
  const root = workspace(t);
  const before = join(root, 'before');
  const after = join(root, 'after');
  for (const out of [before, after]) {
    const args = ['check.mjs', '--config', 'sample/checkout.json', '--out', out,
      '--widths', out === before ? '360,320' : '320,360'];
    if (out === after) args.push('--css', 'sample/checkout-narrow.css');
    const run = spawnSync('node', args, { encoding: 'utf8' });
    assert.equal(run.status, Number(out === after), run.stdout + run.stderr);
  }
  const run = compare(before, after, 1);
  const cases = JSON.parse(run.stdout);
  assert.equal(cases.filter(c => c.change === 'unchanged').length, 3);
  assert.deepEqual(cases.filter(c => c.change !== 'unchanged'), [{
    component: 'confirm', locale: 'hi', check: 'clip', viewport: { width: 320, height: 640 },
    before: 'PASS', after: 'FAIL', change: 'newly-clipped'
  }]);
  const reverse = JSON.parse(compare(after, before, 0).stdout);
  assert.equal(reverse.filter(c => c.change === 'fixed').length, 1);

  const copy = workspace(t);
  for (const dir of ['before', 'after']) {
    mkdirSync(join(copy, dir));
    for (const file of ['report.json', 'glyphfence-run.json']) {
      cpSync(join(root, dir, file), join(copy, dir, file));
    }
  }
  const snapshot = () => readdirSync(copy, { recursive: true }).sort().map(file =>
    [file, file.endsWith('.json') && readFileSync(join(copy, file), 'utf8')]);
  const original = snapshot();
  const portable = compare(join(copy, 'before'), join(copy, 'after'), 1);
  assert.equal(portable.stdout, run.stdout);
  assert.deepEqual(snapshot(), original);
});

test('missing coverage, errors and stale reports never resolve a failure', t => {
  const before = workspace(t);
  const after = workspace(t);
  const clip = { component: 'confirm', locale: 'hi', check: 'clip', status: 'FAIL', reason: 'private diagnostic' };
  const rtl = { component: 'contact', locale: 'ar', check: 'rtl', status: 'PASS' };
  const pass = { ...clip, status: 'PASS', viewport: { width: 360, height: 640 } };
  function save(dir, rows, status = 'complete') {
    const exitCode = status === 'complete' ? Number(rows.some(r => r.status === 'FAIL')) : 2;
    writeFileSync(join(dir, 'report.json'), JSON.stringify(rows));
    writeFileSync(join(dir, 'glyphfence-run.json'), JSON.stringify({ status, exitCode, reports: ['report.json'] }));
  }
  save(before, [clip, rtl]);
  save(after, [{ ...rtl, status: 'FAIL' }, clip]);
  const regression = compare(before, after, 1);
  assert.doesNotMatch(regression.stdout, /private diagnostic/);
  assert.deepEqual(JSON.parse(regression.stdout).map(c => c.change), ['unchanged', 'newly-failing']);
  for (const rows of [[rtl], [rtl, { ...pass, locale: 'en' }],
    [rtl, { ...pass, viewport: { width: 320, height: 640 } }], [rtl, { ...pass, check: 'rtl' }]]) {
    save(after, rows);
    const changes = JSON.parse(compare(before, after, 2).stdout);
    assert.ok(changes.some(c => c.reason === 'missing-after'));
    assert.ok(changes.every(c => c.change !== 'fixed'));
  }
  for (const status of ['partial', 'complete']) {
    save(after, [pass, { ...rtl, status: 'ERROR' }], status);
    assert.ok(JSON.parse(compare(before, after, 2).stdout).every(c => c.change === 'not-comparable'));
  }
  for (const status of ['running', 'error']) {
    save(after, [pass, rtl], status);
    assert.equal(compare(before, after, 2).stdout, '');
  }
  save(after, [pass, pass]);
  const ambiguous = compare(before, after, 2);
  assert.equal(ambiguous.stdout, '');
  assert.match(ambiguous.stderr, /After input .*duplicate.*row 2/);
  save(after, [pass, rtl]);
  rmSync(join(after, 'glyphfence-run.json'));
  assert.equal(compare(before, after, 2).stdout, '');
});

test('tracked selectors distinguish retargeting from fixing the original element', t => {
  const root = workspace(t);
  writeFileSync(join(root, 'page.html'), `<!doctype html><meta charset="utf-8">
    <style>button { width: 300px; white-space: nowrap; overflow: hidden; }
      #submit { width: 32px; }</style>
    <button id="submit" lang="hi">ऑर्डर की पुष्टि करें</button>
    <button id="cancel" lang="hi">रद्द करें</button>`);
  writeFileSync(join(root, 'fix.css'), '#submit { width: 300px; }');
  function check(name, selector, trackSelector, expected, fix = false) {
    const out = join(root, name);
    const config = join(root, 'cases.json');
    writeFileSync(config, JSON.stringify({ base_url: 'page.html',
      components: [{ name: 'confirm', locale: 'hi', check: 'clip', selector, trackSelector }] }));
    const args = ['check.mjs', '--config', config, '--out', out];
    if (fix) args.push('--css', join(root, 'fix.css'));
    const run = spawnSync('node', args, { encoding: 'utf8' });
    assert.equal(run.status, expected, run.stderr + run.stdout);
    return out;
  }
  const clipped = check('before', '#submit', true, 1);
  const retargeted = check('different', '#cancel', true, 0);
  const fixed = check('fixed', '#submit', true, 0, true);
  const legacy = check('legacy', '#cancel', undefined, 0);
  const load = dir => JSON.parse(readFileSync(join(dir, 'report.json')))[0];
  const fingerprint = load(clipped).selectorFingerprint;
  assert.match(fingerprint, /^sha256:[0-9a-f]{64}$/);
  assert.equal(load(fixed).selectorFingerprint, fingerprint);
  assert.notEqual(load(retargeted).selectorFingerprint, fingerprint);
  assert.equal(load(legacy).selectorFingerprint, undefined);
  assert.doesNotMatch(JSON.stringify(load(clipped)), /#submit|ऑर्डर/);

  const mismatch = compare(clipped, retargeted, 2);
  assert.doesNotMatch(mismatch.stdout, /#submit|#cancel|sha256|ऑर्डर/);
  const [row] = JSON.parse(mismatch.stdout);
  assert.deepEqual([row.change, row.reason], ['not-comparable', 'selector-mismatch']);
  assert.equal(JSON.parse(compare(fixed, retargeted, 2).stdout)[0].reason, 'selector-mismatch');
  assert.equal(JSON.parse(compare(clipped, fixed, 0).stdout)[0].change, 'fixed');
  assert.equal(JSON.parse(compare(fixed, clipped, 1).stdout)[0].change, 'newly-clipped');
  assert.equal(JSON.parse(compare(clipped, legacy, 2).stdout)[0].reason, 'selector-unverified');
  assert.equal(JSON.parse(compare(legacy, clipped, 2).stdout)[0].reason, 'selector-unverified');

  writeFileSync(join(fixed, 'report.json'), JSON.stringify([{ ...load(fixed), selectorFingerprint: null }]));
  assert.match(compare(clipped, fixed, 2).stderr, /invalid selector fingerprint/);
  check('invalid', '#submit', 'true', 2);
});
