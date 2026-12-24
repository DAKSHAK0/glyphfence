import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
  assert.equal(partial.stderr, '  ERROR case-2 case-2-360px.png\n');
  assert.equal(partial.stdout, '360x640 PASS 1 FAIL 0 ERROR 1\n');
  assert.equal(summary().complete, false);
  assert.equal(summary().groups.length, 1);
  assert.equal(summary().groups[0].errors[0].caseId, 'case-2');
});
