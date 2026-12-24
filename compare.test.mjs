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
