import { createHash } from 'node:crypto';
import { appendFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright';

function inspect(element, { item, ndjson }) {
  const {
    selector, check, locale, expectedLtrCount, expectedLtrRow, checkLtrClipping,
    checkLtrAncestorClipping, allowArabicIndicDigits, allowExtendedArabicIndicDigits
  } = item;
  if (element.lang !== locale || !element.innerText.trim()) {
    throw Error('Expected nonempty text and lang=' + locale);
  }
  function horizontalClipping(target) {
    const style = getComputedStyle(target);
    const { scrollWidth, clientWidth } = target;
    const failed = ['hidden', 'clip'].includes(style.overflowX) && scrollWidth > clientWidth;
    return {
      failed,
      reason: (failed ? 'horizontal clipping' : 'no horizontal clipping') +
        ' (content ' + scrollWidth + 'px, box ' + clientWidth + 'px, overflow ' + style.overflowX + ')'
    };
  }

  // Only reuse simple IDs from the case file. Arbitrary locators can contain text.
  function location(target) {
    if (!ndjson) return;
    const steps = [];
    for (let node = target; node; node = node.parentElement) {
      if (node === element && /^#[a-zA-Z_][a-zA-Z0-9_-]*$/.test(selector)) {
        steps.unshift(selector);
        break;
      }
      if (node === document.documentElement) {
        steps.unshift(':root');
        break;
      }
      if (!node.parentElement) return;
      const position = Array.prototype.indexOf.call(node.parentElement.children, node) + 1;
      steps.unshift(':nth-child(' + position + ')');
    }
    const path = steps.join(' > ');
    if (document.querySelector(path) === target) return path;
  }

  if (check === 'clip') {
    const result = horizontalClipping(element);
    if (result.failed) result.location = location(element);
    return result;
  }

  const style = getComputedStyle(element);
  function bounds(selector) {
    const matches = element.querySelectorAll(selector);
    if (matches.length !== 1 || !matches[0].checkVisibility({ checkVisibilityCSS: true }) ||
        !matches[0].getBoundingClientRect().width) throw Error('Expected one visible ' + selector);
    return matches[0].getBoundingClientRect();
  }
  const start = bounds('[data-start]');
  const end = bounds('[data-end]');
  const ordered = start.left >= end.right;
  // Box order alone cannot detect bidi reordering within a phone number.
  const tokens = element.querySelectorAll('[data-ltr]');
  function readsLeftToRight(token, index) {
    if (!token.checkVisibility({ checkVisibilityCSS: true, checkOpacity: true })) {
      throw Error('Expected visible data-ltr marker');
    }
    const text = token.firstChild;
    if (token.childNodes.length !== 1 || text.nodeType !== Node.TEXT_NODE ||
        text.data.replaceAll(' ', '').length < 2) {
      throw Error('Expected data-ltr to contain one text node with at least two non-space characters');
    }
    // Each accepted character occupies one UTF-16 code unit in the range loop below.
    if (/[^\x20-\x7E]/.test(text.data)) {
      if (/[^\x20-\x7E\u0660-\u0669\u06F0-\u06F9]/.test(text.data)) {
        throw Error('Unsupported character in data-ltr #' + (index + 1));
      }
      if (!allowArabicIndicDigits && /[\u0660-\u0669]/.test(text.data)) {
        throw Error('Arabic-Indic digits require allowArabicIndicDigits: true');
      }
      if (!allowExtendedArabicIndicDigits && /[\u06F0-\u06F9]/.test(text.data)) {
        throw Error('Extended Arabic-Indic digits require allowExtendedArabicIndicDigits: true');
      }
      if (!/^\+?[0-9\u0660-\u0669\u06F0-\u06F9]+(?: [0-9\u0660-\u0669\u06F0-\u06F9]+)*$/.test(text.data) ||
          text.data.replace(/[+ ]/g, '').length < 2) {
        throw Error('Expected at least two phone digits with optional leading + and single spaces between groups');
      }
    }
    const range = document.createRange();
    let previous;
    for (let i = 0; i < text.length; i++) {
      if (text.data[i] === ' ') continue;
      range.setStart(text, i);
      range.setEnd(text, i + 1);
      const box = range.getBoundingClientRect();
      if (!box.width || (previous && (box.left <= previous.left || box.top !== previous.top))) {
        return false;
      }
      previous = box;
    }
    return true;
  }
  const reversed = Array.from(tokens, readsLeftToRight).indexOf(false);
  // Test the text itself. An overflowing sibling can inflate a wrapper's scrollWidth.
  const scrollNotes = [];
  function ancestorClipping(token, index) {
    const range = document.createRange();
    range.selectNodeContents(token);
    const text = range.getBoundingClientRect();
    let { left: startX, right: endX } = text;
    for (let child = token; child !== element; child = child.parentElement) {
      // Out-of-flow descendants can escape an intermediate overflow box.
      if (['absolute', 'fixed'].includes(getComputedStyle(child).position)) break;
      const parent = child.parentElement;
      const css = getComputedStyle(parent);
      if (['inline', 'contents'].includes(css.display)) continue;
      const scrollable = ['auto', 'scroll'].includes(css.overflowX) &&
        parent.scrollWidth > parent.clientWidth && parent.clientWidth > 0;
      if (!scrollable && css.overflowX !== 'hidden' &&
          !(css.overflowX === 'clip' && css.overflowClipMargin === '0px')) continue;
      const box = parent.getBoundingClientRect();
      // Client metrics are rounded CSS pixels. Skip scaled boxes.
      if (Math.abs(box.width - parent.offsetWidth) > 1) continue;
      const left = box.left + parent.clientLeft;
      const right = left + parent.clientWidth;
      if (startX < left - 1 || endX > right + 1) {
        if (scrollable) {
          scrollNotes.push(`data-ltr #${index + 1} horizontal scroll range ` +
            `${parent.scrollWidth - parent.clientWidth}px (overflow ${css.overflowX}), keyboard interaction untested`);
          // Outer boxes can clip only the part painted through this scrollport.
          startX = Math.max(startX, left);
          endX = Math.min(endX, right);
          if (startX >= endX) return;
          continue;
        }
        return `ancestor clipping (text ${text.width.toFixed(1)}px, ` +
          `${parent.localName} box ${parent.clientWidth}px, overflow ${css.overflowX})`;
      }
    }
  }
  const clipping = [];
  let clippedToken;
  tokens.forEach((token, index) => {
    const direct = checkLtrClipping && horizontalClipping(token);
    const reason = direct?.failed ? direct.reason : checkLtrAncestorClipping && ancestorClipping(token, index);
    if (reason) {
      clippedToken ??= token;
      clipping.push(`data-ltr #${index + 1} ${reason}`);
    }
  });
  const overflowNotes = [...scrollNotes, ...clipping];
  const countMismatch = expectedLtrCount !== undefined && tokens.length !== expectedLtrCount;
  const countReason = countMismatch
    ? `, expected ${expectedLtrCount} data-ltr markers, found ${tokens.length}` : '';
  let rowReason = '';
  if (expectedLtrRow !== undefined) {
    const rows = Array.from(element.querySelectorAll('[data-ltr-row]'));
    const matches = rows.filter(row => row.dataset.ltrRow === expectedLtrRow);
    if (matches.length !== 1) {
      rowReason = `, expected one data-ltr row ${expectedLtrRow}, found ${matches.length}`;
    } else if (!tokens.length) {
      rowReason = `, expected a data-ltr marker in row ${expectedLtrRow}, found none`;
    } else {
      for (const token of tokens) {
        const row = token.parentElement.closest('[data-ltr-row]');
        if (row !== matches[0]) {
          const actual = rows.includes(row) ? row.dataset.ltrRow : '(unassigned)';
          rowReason = `, expected data-ltr row ${expectedLtrRow}, found ${actual}`;
          break;
        }
      }
    }
  }
  const tokenReason = reversed >= 0 ? ', data-ltr #' + (reversed + 1) + ' is not in single-line LTR order'
    : tokens.length ? ', single-line LTR order verified' : '';
  return {
    location: location(tokens[reversed] ?? clippedToken ?? element),
    failed: style.direction !== 'rtl' || !ordered || reversed >= 0 || countMismatch || Boolean(rowReason) || clipping.length > 0,
    reason: 'direction=' + style.direction + ', start ' +
      (ordered ? 'is right of end' : 'must be right of end') +
      ' (start left ' + start.left.toFixed(1) + 'px, end right ' + end.right.toFixed(1) + 'px)' +
      tokenReason + countReason + rowReason + (overflowNotes.length ? ', ' + overflowNotes.join(', ') : '')
  };
}

async function run() {
  const { values } = parseArgs({ options: {
    config: { type: 'string', default: 'sample/cases.json' },
    css: { type: 'string' },
    widths: { type: 'string', multiple: true },
    reporter: { type: 'string', default: 'text' },
    out: { type: 'string', default: 'evidence' }
  } });
  await mkdir(values.out, { recursive: true });
  const statusFile = join(values.out, 'glyphfence-run.json');
  if ([values.config, values.css].some(path => path && resolve(path) === resolve(statusFile))) {
    throw Error('Reserve glyphfence-run.json for output');
  }
  const reports = new Set();
  async function record(status, exitCode) {
    const temp = statusFile + '.' + process.pid + '.tmp';
    const data = JSON.stringify({ status, exitCode, reports: [...reports] }, null, 2);
    await writeFile(temp, data + '\n', { flag: 'wx' });
    await rename(temp, statusFile);
  }

  // Invalidate the previous success before reading the config or launching Chromium.
  await record('running', null);
  let exitCode = 2;
  try {
    exitCode = await check(values, reports);
    return exitCode;
  } finally {
    const status = exitCode !== 2 ? 'complete' : reports.size ? 'partial' : 'error';
    await record(status, exitCode);
  }
}

async function check(values, reports) {
  if (!['text', 'ndjson', 'grouped'].includes(values.reporter)) throw Error('Expected --reporter text, ndjson or grouped');
  const ndjson = values.reporter === 'ndjson';
  const grouped = values.reporter === 'grouped';
  const explicitWidths = values.widths !== undefined;
  const widths = explicitWidths ? values.widths[0].split(',') : ['360'];
  if (values.widths?.length > 1 || widths.length > 8 || new Set(widths).size !== widths.length ||
      widths.some(w => !/^[1-9][0-9]{2,3}$/.test(w) || Number(w) < 240 || Number(w) > 3840)) {
    throw Error('Expected --widths once with 1–8 distinct comma-separated integers from 240 to 3840');
  }
  const { base_url, components } = JSON.parse(await readFile(values.config, 'utf8'));
  if (!Array.isArray(components) || !components.length) throw Error('Expected components');
  const url = pathToFileURL(resolve(dirname(values.config), base_url));
  const browser = await chromium.launch();
  const results = [];
  const groups = [];
  const failures = join(values.out, 'failures.ndjson');

  async function checkWidth(width, widthIndex) {
    const viewport = { width, height: 640 };
    const group = { viewport, passed: 0, failures: [], errors: [] };
    const page = await browser.newPage({ viewport });
    page.setDefaultTimeout(5000);
    await page.route(/^https?:/, route => route.abort());
    let localScriptFailed = false;
    page.on('requestfailed', request => {
      if (request.resourceType() === 'script' && request.url().startsWith('file:')) {
        localScriptFailed = true;
      }
    });
    await page.goto(url.href);
    if (values.css) await page.addStyleTag({ path: values.css });
    await page.evaluate(async () => {
      await document.fonts.ready;
      for (const face of document.fonts) {
        if (face.status === 'error') throw Error('Failed font: ' + face.family);
      }
    });
    if (ndjson && widthIndex === 0) await writeFile(failures, '');
    const label = explicitWidths ? [width + 'px'] : [];
    for (const [index, item] of components.entries()) {
      const { name, locale, selector, check, expectedLtrCount, expectedLtrRow, trackSelector = false } = item;
      if (typeof trackSelector !== 'boolean') throw Error('trackSelector requires a boolean');
      for (const flag of ['checkLtrClipping', 'checkLtrAncestorClipping', 'allowArabicIndicDigits', 'allowExtendedArabicIndicDigits']) {
        if (item[flag] !== undefined && (check !== 'rtl' || typeof item[flag] !== 'boolean')) {
          throw Error(flag + ' requires a boolean on an rtl case');
        }
      }
      if (expectedLtrRow !== undefined && (check !== 'rtl' || typeof expectedLtrRow !== 'string' ||
          !expectedLtrRow.trim() || expectedLtrCount === 0)) {
        throw Error('expectedLtrRow requires a nonempty row name on an rtl case allowing markers');
      }
      if (expectedLtrCount !== undefined &&
          (check !== 'rtl' || !Number.isSafeInteger(expectedLtrCount) || expectedLtrCount < 0)) {
        throw Error('expectedLtrCount requires an rtl check and a nonnegative safe integer');
      }
      if (![name, locale, selector].every(v => typeof v === 'string' && v.trim()) ||
          !['clip', 'rtl'].includes(check)) throw Error('Invalid component: ' + JSON.stringify(item));
      const target = page.locator(selector);
      // Fingerprint only the configured locator, never the text or HTML it matches.
      const selectorFingerprint = trackSelector
        ? 'sha256:' + createHash('sha256').update(selector).digest('hex') : undefined;
      let status, reason, location;
      let visible = false;
      try {
        await target.waitFor({ state: 'visible' });
        visible = true;
        const inspection = await target.evaluate(inspect, { item, ndjson });
        status = inspection.failed ? 'FAIL' : 'PASS';
        reason = inspection.reason;
        location = inspection.location;
      } catch (error) {
        // A visible component can still provide useful evidence for a fixture error.
        status = 'ERROR';
        reason = trackSelector && !visible ? 'Locator lookup failed (' + error.name + ')' : error.message.split('\n')[0];
        if (!visible && error.name === 'TimeoutError' && localScriptFailed) {
          reason += ' A local script failed to load. Check the fixture paths and installed dependencies.';
        }
      }
      const caseId = 'case-' + (index + 1);
      let screenshot = null;
      if (visible) {
        const filename = caseId + (explicitWidths ? '-' + width + 'px' : '') + '.png';
        try {
          await target.screenshot({ path: join(values.out, filename), animations: 'disabled' });
          screenshot = filename;
        } catch (error) {
          // The inspection ran, but the evidence is incomplete. Never publish a guessed path.
          const code = error.code || error.name;
          reason = 'Screenshot capture failed (' + code + '). Inspection ' + status + ': ' + reason;
          status = 'ERROR';
        }
      }
      if (status === 'ERROR' && !grouped) console.error(status, name, locale, ...label, trackSelector ? caseId : selector, reason);
      const result = { component: name, locale, check, status, reason, screenshot };
      if (trackSelector) result.selectorFingerprint = selectorFingerprint;
      if (explicitWidths) result.viewport = viewport;
      results.push(result);
      if (grouped) {
        if (status === 'PASS') group.passed++;
        else {
          const entries = status === 'FAIL' ? group.failures : group.errors;
          entries.push({ caseId, component: name, locale, check, screenshot });
        }
      }
      if (status === 'ERROR') {
        if (!trackSelector) result.selector = selector;
        if (screenshot === null) {
          if (visible) {
            result.stage = 'screenshot';
            if (grouped) group.errors.at(-1).stage = result.stage;
          }
          // Keep the original case numbering without inventing results for skipped work.
          const ids = components.map((_, i) => 'case-' + (i + 1));
          result.unexecuted = [];
          if (index + 1 < ids.length) {
            result.unexecuted.push({ viewport, caseIds: ids.slice(index + 1) });
          }
          for (const next of widths.slice(widthIndex + 1)) {
            result.unexecuted.push({ viewport: { width: Number(next), height: viewport.height }, caseIds: ids });
          }
          if (grouped) group.errors.at(-1).unexecuted = result.unexecuted;
        }
        break;
      }
      if (grouped) continue;
      if (!ndjson) {
        console.log(status, name, locale, ...label, reason, join(values.out, screenshot));
      } else if (status === 'FAIL') {
        // Keep page content, diagnostics and caller paths out of the CI stream.
        const line = JSON.stringify({
          caseId, component: name, locale, check, status, location, viewport, screenshot
        });
        await appendFile(failures, line + '\n');
        reports.add('failures.ndjson');
        console.log(line);
      }
    }
    await page.close();
    if (grouped) {
      groups.push(group);
      // Keep log lines independent of page content, selectors and caller metadata.
      console.log(width + 'x' + viewport.height, 'PASS', group.passed,
        'FAIL', group.failures.length, 'ERROR', group.errors.length);
      for (const entry of group.failures) console.log('  FAIL', entry.caseId, entry.screenshot);
      for (const entry of group.errors) {
        const diagnostic = entry.stage === 'screenshot' ? 'screenshot failed' : 'lookup failed';
        console.error('  ERROR', entry.caseId, entry.screenshot ?? diagnostic);
      }
    }
  }

  try {
    for (const [widthIndex, width] of widths.entries()) {
      try {
        await checkWidth(Number(width), widthIndex);
      } catch (error) {
        if (explicitWidths) throw Error(width + 'px: ' + error.message);
        throw error;
      }
      await writeFile(join(values.out, 'report.json'), JSON.stringify(results, null, 2) + '\n');
      reports.add('report.json');
      if (ndjson) reports.add('failures.ndjson');
      if (grouped) {
        const complete = groups.length === widths.length && !groups.at(-1).errors.length;
        await writeFile(join(values.out, 'viewports.json'), JSON.stringify({ complete, groups }, null, 2) + '\n');
        reports.add('viewports.json');
      }
      if (results.at(-1).status === 'ERROR') return 2;
    }
    return Number(results.some(item => item.status === 'FAIL'));
  } finally {
    await browser.close();
  }
}

try {
  process.exitCode = await run();
} catch (error) {
  console.error(error.message);
  process.exitCode = 2;
}
