import { readFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';

async function loadReport(path, side) {
  function invalid(message) {
    throw Error(side + ' input — ' + message);
  }
  if (basename(path) !== 'report.json') invalid('expected a report.json path');
  async function read(file) {
    try {
      return JSON.parse(await readFile(file, 'utf8'));
    } catch {
      invalid('missing, unreadable or invalid ' + basename(file));
    }
  }
  const run = await read(join(dirname(path), 'glyphfence-run.json'));
  // A failed setup can leave an older report in place. Never use its rows.
  if (!['complete', 'partial'].includes(run?.status) || !Array.isArray(run.reports) ||
      !run.reports.includes('report.json')) invalid('no current report in glyphfence-run.json');
  const rows = await read(path);
  if (!Array.isArray(rows) || !rows.length) invalid('expected a nonempty report');
  const cases = new Map();
  for (const [index, row] of rows.entries()) {
    const { component, locale, check, status, viewport = { width: 360, height: 640 } } = row ?? {};
    if (![component, locale].every(s => typeof s === 'string' && s.trim()) ||
        !['clip', 'rtl'].includes(check) || !['PASS', 'FAIL', 'ERROR'].includes(status) ||
        ![viewport?.width, viewport?.height].every(n => Number.isSafeInteger(n) && n > 0)) {
      invalid('invalid case at row ' + (index + 1));
    }
    const { selectorFingerprint } = row;
    if (selectorFingerprint !== undefined && (typeof selectorFingerprint !== 'string' ||
        !/^sha256:[a-f0-9]{64}$/.test(selectorFingerprint))) {
      invalid('invalid selector fingerprint at row ' + (index + 1));
    }
    const { width, height } = viewport;
    const key = JSON.stringify([component, locale, check, width, height]);
    if (cases.has(key)) invalid('duplicate component, locale, check and viewport at row ' + (index + 1));
    cases.set(key, { component, locale, check, viewport: { width, height }, status, selectorFingerprint });
  }
  const complete = run.status === 'complete' && !rows.some(r => r.status === 'ERROR') &&
    run.exitCode === Number(rows.some(r => r.status === 'FAIL'));
  return { cases, complete };
}

function compare(before, after) {
  const complete = before.complete && after.complete;
  const keys = new Set([...before.cases.keys(), ...after.cases.keys()]);
  const cases = [];
  for (const key of [...keys].sort()) {
    const left = before.cases.get(key);
    const right = after.cases.get(key);
    const { component, locale, check, viewport } = left ?? right;
    const row = { component, locale, check, viewport,
      before: left?.status ?? null, after: right?.status ?? null };
    if (!complete || !left || !right) {
      row.change = 'not-comparable';
      row.reason = !complete ? 'incomplete-run' : !left ? 'missing-before' : 'missing-after';
    } else if (left.selectorFingerprint !== right.selectorFingerprint) {
      row.change = 'not-comparable';
      row.reason = left.selectorFingerprint && right.selectorFingerprint ? 'selector-mismatch' : 'selector-unverified';
    } else if (left.status === right.status) {
      row.change = 'unchanged';
    } else if (right.status === 'PASS') {
      row.change = 'fixed';
    } else {
      row.change = check === 'clip' ? 'newly-clipped' : 'newly-failing';
    }
    cases.push(row);
  }
  return cases;
}

const paths = process.argv.slice(2);
try {
  if (paths.length !== 2) throw Error('Usage: node compare.mjs before/report.json after/report.json');
  const [before, after] = await Promise.all([loadReport(paths[0], 'Before'), loadReport(paths[1], 'After')]);
  const cases = compare(before, after);
  console.log(JSON.stringify(cases, null, 2));
  process.exitCode = cases.some(c => c.change === 'not-comparable') ? 2 :
    Number(cases.some(c => c.change.startsWith('newly-')));
} catch (error) {
  console.error(error.message);
  process.exitCode = 2;
}
