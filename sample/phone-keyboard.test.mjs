import assert from 'node:assert/strict';
import test from 'node:test';
import { chromium } from 'playwright';

// Exercise only this synthetic fixture. The layout checker never sends keys.
test('same scroll range, different Tab paths in the RTL phone sample', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const ranges = [];
  for (const tabIndex of [0, -1]) {
    const page = await browser.newPage({ viewport: { width: 360, height: 640 } });
    await page.goto(new URL('phone.html', import.meta.url).href);
    await page.addStyleTag({ url: new URL('phone-scroll.css', import.meta.url).href });
    await page.evaluate(async index => {
      const row = document.querySelector('#support');
      row.insertAdjacentHTML('beforebegin', '<button id="before">Before</button>');
      row.insertAdjacentHTML('afterend', '<button id="after">After</button>');
      row.querySelector('[data-end]').tabIndex = index;
      await document.fonts.ready;
    }, tabIndex);

    const field = page.locator('[data-end]');
    const range = await field.evaluate(el => el.scrollWidth - el.clientWidth);
    ranges.push(range);
    assert.ok(range > 0);
    await page.keyboard.press('Tab');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'before');
    await page.keyboard.press('Tab');
    const focus = await page.evaluate(() => document.activeElement.matches('[data-end]')
      ? 'phone' : document.activeElement.id);
    assert.equal(focus, tabIndex === 0 ? 'phone' : 'after');
    const start = await field.evaluate(el => el.scrollLeft);
    assert.equal(start, 0);
    for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowRight');
    if (focus === 'phone') {
      await page.waitForFunction(() => {
        const el = document.querySelector('[data-end]');
        return el.scrollLeft >= el.scrollWidth - el.clientWidth;
      }, null, { timeout: 3000 });
    }
    const end = await field.evaluate(el => el.scrollLeft);
    if (focus === 'after') assert.equal(end, 0);
    t.diagnostic(`tabindex=${tabIndex}: focus=${focus}, range=${range}px, scrollLeft=${start} → ${end}px`);
    await page.close();
  }
  assert.equal(ranges[0], ranges[1]);
});
