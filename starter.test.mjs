import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

test('standalone starter works in a fresh checkout and groups failures without page text', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'starter checkout '));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  cpSync('sample/starter', join(cwd, 'fixtures'), { recursive: true });
  const config = 'fixtures/cases.json';
  const summary = () => JSON.parse(readFileSync(join(cwd, 'out/viewports.json')));
  const cli = spawnSync('node', [join(import.meta.dirname, 'check.mjs'), '--config', config,
    '--reporter', 'grouped', '--out', 'out'], { cwd, encoding: 'utf8' });
  assert.equal(cli.status, 0, cli.stderr);
  assert.equal(cli.stdout, '360x640 PASS 2 FAIL 0 ERROR 0\n');
  assert.deepEqual(summary(), { complete: true, groups: [
    { viewport: { width: 360, height: 640 }, passed: 2, failures: [], errors: [] }
  ] });

  function runAction() {
    return spawnSync('bash', [join(import.meta.dirname, 'run-check.sh')], {
      cwd, encoding: 'utf8', env: { ...process.env, TOOL_DIR: import.meta.dirname,
        CASE_FILE: config, REPORT_DIR: 'out', CSS_FILE: 'fixtures/narrow.css',
        GLYPHFENCE_WIDTHS: '360,320,280', GLYPHFENCE_REPORTER: 'grouped' }
    });
  }
  const broken = runAction();
  assert.equal(broken.status, 1, broken.stderr);
  assert.equal(broken.stderr, '');
  assert.equal(broken.stdout, `360x640 PASS 2 FAIL 0 ERROR 0
320x640 PASS 1 FAIL 1 ERROR 0
  FAIL case-1 case-1-320px.png
280x640 PASS 0 FAIL 2 ERROR 0
  FAIL case-1 case-1-280px.png
  FAIL case-2 case-2-280px.png
`);
  const { complete, groups } = summary();
  assert.equal(complete, true);
  assert.deepEqual(groups.map(g => [g.viewport.width, g.passed, g.failures.map(f => f.caseId)]),
    [[360, 2, []], [320, 1, ['case-1']], [280, 0, ['case-1', 'case-2']]]);
  for (const group of groups) {
    for (const entry of group.failures) {
      assert.equal(entry.screenshot, entry.caseId + '-' + group.viewport.width + 'px.png');
      assert.equal(readFileSync(join(cwd, 'out', entry.screenshot)).subarray(1, 4).toString(), 'PNG');
    }
  }
  assert.doesNotMatch(JSON.stringify(groups), /[\u0600-\u06ff\u0900-\u097f]|selector|reason/);

  // A visible malformed component stops the run without counting as a layout failure.
  const path = join(cwd, config);
  const cases = JSON.parse(readFileSync(path));
  cases.components[1].locale = 'wrong';
  writeFileSync(path, JSON.stringify(cases));
  const partial = runAction();
  assert.equal(partial.status, 2);
  assert.deepEqual(JSON.parse(readFileSync(join(cwd, 'out/glyphfence-run.json'))),
    { status: 'partial', exitCode: 2, reports: ['report.json', 'viewports.json'] });
  assert.equal(partial.stderr, '  ERROR case-2 case-2-360px.png\n');
  assert.equal(partial.stdout, '360x640 PASS 1 FAIL 0 ERROR 1\n');
  assert.equal(summary().complete, false);
  assert.equal(summary().groups.length, 1);
  assert.equal(summary().groups[0].errors[0].caseId, 'case-2');
});

test('lookup timeout retains completed cases and separates unexecuted work from failures', t => {
  const out = mkdtempSync(join(tmpdir(), 'lookup-'));
  t.after(() => rmSync(out, { recursive: true, force: true }));
  const run = spawnSync('npm', ['run', '--silent', 'check', '--', '--config', 'sample/starter/cases.json',
    '--css', 'sample/lookup-timeout.css', '--widths', '360,320,280', '--reporter', 'grouped', '--out', out],
  { encoding: 'utf8' });
  assert.equal(run.status, 2, run.stderr);
  assert.equal(run.stderr, '  ERROR case-2 lookup failed\n');
  const rows = JSON.parse(readFileSync(join(out, 'report.json')));
  assert.deepEqual(rows.map(r => [r.viewport.width, r.status]), [
    [360, 'PASS'], [360, 'PASS'], [320, 'PASS'], [320, 'ERROR']
  ]);
  assert.equal(rows[2].screenshot, 'case-1-320px.png');
  assert.equal(readFileSync(join(out, rows[2].screenshot)).subarray(1, 4).toString(), 'PNG');
  assert.equal(rows[3].screenshot, null);
  assert.match(rows[3].reason, /Timeout/);
  assert.deepEqual(rows[3].unexecuted, [{ viewport: { width: 280, height: 640 }, caseIds: ['case-1', 'case-2'] }]);
  const { complete, groups } = JSON.parse(readFileSync(join(out, 'viewports.json')));
  assert.equal(complete, false);
  assert.deepEqual(groups.map(g => [g.viewport.width, g.passed, g.failures.length, g.errors.length]),
    [[360, 2, 0, 0], [320, 1, 0, 1]]);
  assert.equal(groups[1].errors[0].screenshot, null);
  assert.deepEqual(groups[1].errors[0].unexecuted, rows[3].unexecuted);
});

test('Action lookup error takes precedence over earlier failure and leaves NDJSON failure-only', t => {
  const out = mkdtempSync(join(tmpdir(), 'lookup-action-'));
  t.after(() => rmSync(out, { recursive: true, force: true }));
  const config = JSON.parse(readFileSync('sample/starter/cases.json'));
  config.base_url = 'index.html';
  config.components.push({ ...config.components[0], name: 'later' });
  writeFileSync(join(out, 'index.html'), readFileSync('sample/starter/index.html'));
  writeFileSync(join(out, 'cases.json'), JSON.stringify(config));
  writeFileSync(join(out, 'both.css'), readFileSync('sample/starter/narrow.css', 'utf8') +
    readFileSync('sample/lookup-timeout.css', 'utf8'));
  const run = spawnSync('bash', ['run-check.sh'], {
    encoding: 'utf8', env: { ...process.env, TOOL_DIR: import.meta.dirname,
      CASE_FILE: join(out, 'cases.json'), REPORT_DIR: out, CSS_FILE: join(out, 'both.css'),
      GLYPHFENCE_WIDTHS: '320', GLYPHFENCE_REPORTER: 'ndjson' }
  });
  assert.equal(run.status, 2, run.stderr);
  assert.equal(JSON.parse(run.stdout).caseId, 'case-1');
  assert.equal(readFileSync(join(out, 'failures.ndjson'), 'utf8'), run.stdout);
  const rows = JSON.parse(readFileSync(join(out, 'report.json')));
  assert.deepEqual(rows.map(r => r.status), ['FAIL', 'ERROR']);
  assert.deepEqual(rows[1].unexecuted, [{ viewport: { width: 320, height: 640 }, caseIds: ['case-3'] }]);
});

test('unstable second component times out during capture and retains the first PNG', t => {
  const root = mkdtempSync(join(tmpdir(), 'capture-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  cpSync('sample/starter', root, { recursive: true });
  const html = join(root, 'index.html');
  // The row stays visible and inspectable, but never holds still for two frames.
  writeFileSync(html, readFileSync(html, 'utf8') + `
    <script>
      const row = document.querySelector('#shipping');
      let offset = 0;
      function move() {
        offset = 1 - offset;
        row.style.transform = 'translateX(' + offset + 'px)';
        requestAnimationFrame(move);
      }
      if (innerWidth === 320) move();
    </script>`);
  const run = spawnSync('npm', ['run', '--silent', 'check', '--', '--config', join(root, 'cases.json'),
    '--reporter', 'grouped', '--widths', '360,320,280', '--out', root], { encoding: 'utf8' });
  assert.equal(run.status, 2, run.stderr + run.stdout);
  assert.equal(run.stderr, '  ERROR case-2 screenshot failed\n');
  const rows = JSON.parse(readFileSync(join(root, 'report.json')));
  assert.deepEqual(rows.map(r => [r.viewport.width, r.status]), [
    [360, 'PASS'], [360, 'PASS'], [320, 'PASS'], [320, 'ERROR']
  ]);
  assert.equal(rows[2].screenshot, 'case-1-320px.png');
  assert.equal(readFileSync(join(root, rows[2].screenshot)).subarray(1, 4).toString(), 'PNG');
  assert.equal(rows[3].stage, 'screenshot');
  assert.match(rows[3].reason, /Screenshot capture failed \(TimeoutError\)/);
  assert.equal(rows[3].screenshot, null);
  assert.equal(existsSync(join(root, 'case-2-320px.png')), false);
  assert.deepEqual(rows[3].unexecuted, [{ viewport: { width: 280, height: 640 }, caseIds: ['case-1', 'case-2'] }]);
  const { complete, groups } = JSON.parse(readFileSync(join(root, 'viewports.json')));
  assert.equal(complete, false);
  assert.equal(groups[1].passed, 1);
  assert.deepEqual(groups[1].failures, []);
  assert.equal(groups[1].errors[0].stage, 'screenshot');
  assert.equal(groups[1].errors[0].screenshot, null);
  assert.deepEqual(groups[1].errors[0].unexecuted, rows[3].unexecuted);
});

test('Action reports an unwritable PNG as exit 2 and retains only completed NDJSON failures', t => {
  const out = mkdtempSync(join(tmpdir(), 'screenshot-write-'));
  t.after(() => rmSync(out, { recursive: true, force: true }));
  mkdirSync(join(out, 'case-2.png'));
  const run = spawnSync('bash', ['run-check.sh'], {
    encoding: 'utf8', env: { ...process.env, TOOL_DIR: import.meta.dirname,
      CASE_FILE: 'sample/starter/cases.json', REPORT_DIR: out, CSS_FILE: 'sample/regression.css',
      GLYPHFENCE_WIDTHS: '', GLYPHFENCE_REPORTER: 'ndjson' }
  });
  assert.equal(run.status, 2, run.stdout + run.stderr);
  assert.match(run.stderr, /Screenshot capture failed \(EISDIR\)/);
  assert.equal(JSON.parse(run.stdout).caseId, 'case-1');
  assert.equal(readFileSync(join(out, 'failures.ndjson'), 'utf8'), run.stdout);
  const rows = JSON.parse(readFileSync(join(out, 'report.json')));
  assert.deepEqual(rows.map(r => r.status), ['FAIL', 'ERROR']);
  assert.equal(rows[0].screenshot, 'case-1.png');
  assert.equal(rows[1].screenshot, null);
  assert.match(rows[1].reason, /Inspection FAIL/);
});
