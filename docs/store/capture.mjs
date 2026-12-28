import assert from 'node:assert/strict';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright';

const extension = resolve(process.env.EXTENSION_DIR || '.output/chrome-mv3');
const out = resolve('.output/store-assets');
const repository = 'https://github.com/jirengu-inc/animating-resume';
const screens = ['01-read', '02-general', '03-sites', '04-shortcuts'];
const languages = ['en', 'zh-CN'];
const launchOptions = { channel: 'chromium', executablePath: process.env.CHROMIUM_PATH };

async function capture(locale) {
  const dir = resolve(out, locale);
  await mkdir(dir, { recursive: true });
  const lang = locale === 'en' ? 'en-US' : locale;
  const clipSize = { width: 800, height: 500 };
  const context = await chromium.launchPersistentContext('', {
    ...launchOptions,
    locale: lang,
    viewport: { width: 1160, height: 1050 },
    deviceScaleFactor: 1280 / clipSize.width,
    args: ['--lang=' + lang, '--load-extension=' + extension, '--disable-extensions-except=' + extension],
  });
  try {
    context.setDefaultTimeout(15000);
    const isExtension = w => w.url().endsWith('/background.js');
    const worker = context.serviceWorkers().find(isExtension) ?? await context.waitForEvent('serviceworker', isExtension);
    const options = await context.newPage();
    await options.goto(new URL('options.html', worker.url()).href);
    await options.locator('nav button').first().waitFor();
    assert.equal(await options.locator('h1').innerText(), locale === 'en' ? 'AI Code View' : '爱码视');
    const cdp = await context.newCDPSession(options);
    // Center the original sidebar and fixed-width settings column in the wider frame.
    await options.addStyleTag({ content: 'body { max-width: 72rem; margin-inline: auto; }' });
    for (const [i, name] of screens.slice(1).entries()) {
      await options.locator('nav button').nth(i).click();
      const lastSite = options.getByText('GitHubTree', { exact: true });
      await lastSite.waitFor();
      await options.mouse.move(0, 0);
      await options.evaluate(() => document.fonts.ready);
      await options.evaluate(() => Promise.all(document.getAnimations().map(a => a.finished)));
      // Include all eight sites. General also shows its opening preference and save buttons.
      const section = i === 0 ? options.getByRole('button').last() : options.locator('[data-slot="card"]').filter({ has: lastSite });
      const bottom = await section.evaluate(el => el.getBoundingClientRect().bottom);
      const height = Math.ceil((bottom + 12) / 5) * 5;
      const width = height * 8 / 5;
      await cdp.send('Emulation.setDeviceMetricsOverride', {
        width, height, deviceScaleFactor: 1280 / width, mobile: false,
      });
      assert.ok(await section.evaluate(el => el.getBoundingClientRect().bottom <= innerHeight));
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'png' });
      await writeFile(resolve(dir, name + '.png'), Buffer.from(data, 'base64'));
    }

    const page = context.pages()[0];
    await page.bringToFront();
    const response = await page.goto(repository, { waitUntil: 'domcontentloaded', timeout: 45000 });
    assert.equal(response.status(), 200);
    await page.waitForLoadState('load', {timeout: 25000}).catch(() => {});
    const button = page.locator('ai-code-view .read-button:not([disabled])');
    await button.hover();
    const menu = page.locator('ai-code-view .read-dropdown.show');
    await menu.waitFor();
    assert.equal(await menu.locator('.dropdown-item').count(), 8);
    assert.ok(await menu.evaluate(el => el.scrollHeight <= el.clientHeight), 'all eight readers must fit in the screenshot');
    const code = await page.locator('button:has(.octicon-code) + ai-code-view').evaluate(el => {
      const r = el.previousElementSibling.getBoundingClientRect();
      return [r.right, r.y];
    });
    const rect = await button.boundingBox();
    assert.ok(rect.x >= code[0] && Math.abs(rect.y - code[1]) < 2);
    const clip = {
      x: Math.max(0, Math.round(rect.x + rect.width + 16 - clipSize.width)),
      y: Math.max(0, Math.round(rect.y - 17)),
      ...clipSize,
    };
    const dropdown = await menu.boundingBox();
    console.log(locale, rect, dropdown, clip);
    assert.ok(dropdown.y + dropdown.height < clip.y + clip.height);
    // Hide only the author links and avatar for this screenshot, preserving their layout.
    const author = '[data-testid="latest-commit"] [data-testid="author-avatar"]';
    await page.locator(author).waitFor({ state: 'visible' });
    await page.screenshot({
      path: resolve(dir, '01-read.png'), clip, animations: 'disabled',
      style: author + ' { opacity: 0 !important; }',
    });
  } finally {
    await context.close();
  }
}

for (const locale of languages) await capture(locale);

// Render text-free tiles from the extension's original icon. Keep the preview
// separate so it can never be mistaken for a full-size store screenshot.
async function artwork() {
  const browser = await chromium.launch(launchOptions);
  const page = await browser.newPage();
  const png = async name => 'data:image/png;base64,' + (await readFile(resolve(out, name), 'base64'));
  try {
    for (const size of [64, 128]) await copyFile(resolve(extension, 'icon', size + '.png'), resolve(out, 'icon-' + size + '.png'));
    const logo = await png('icon-128.png');
    for (const [width, height] of [[440, 280], [1400, 560]]) {
      const x = width / height * 140;
      const d = x * .69;
      const shape = [
        'M-6 -9L-15 0L-6 9 M6 -9L15 0L6 9 M3 -13L-3 13',
        'M-12 -13V13 M-12 6Q9 6 9 -8 M-12 -13a3 3 0 1 0 .01 0 M9 -13a3 3 0 1 0 .01 0 M-12 9a3 3 0 1 0 .01 0',
        'M-11 -14H4L11 -7V14H-11Z M4 -14V-7H11M-5 -1H5M-5 5H2',
        'M6 6L14 14M7 -3A10 10 0 1 1 -13 -3A10 10 0 1 1 7 -3',
      ];
      let branches = '';
      for (let i = 0; i < 4; i++) {
        const side = i < 2 ? -1 : 1, level = i % 2 ? 1 : -1;
        branches += `<g transform="scale(${side} ${level})">
          <path d="M0 0H${d*.39}C${d*.7} 0 ${d*.5} 64 ${d*.78} 64H${x}" stroke="#7fcaff" stroke-width="2" fill="none"/>
          <circle cx="${d*.39}" cy="0" r="4" fill="#b5fcfc"/>
          <rect x="${d - 30}" y="34" width="60" height="60" rx="16" fill="#072b7b" stroke="#74b4ff" stroke-width="1.5"/>
        </g><path transform="translate(${d*side} ${64*level})" d="${shape[i]}" fill="none" stroke="${i%3 ? '#f1fbff' : '#67ffdf'}" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round"/>`;
      }
      await page.setViewportSize({width, height});
      await page.setContent(`<body style="margin:0"><svg viewBox="-${x} -140 ${x*2} 280" width="${width}" height="${height}">
        <defs>
          <radialGradient id="blue" r="74%"><stop stop-color="#1382ff"/><stop offset="1" stop-color="#061d68"/></radialGradient>
          <pattern id="dots" width="16" height="16" patternUnits="userSpaceOnUse"><circle cx="8" cy="8" r=".9" fill="#97c8ff" opacity=".31"/></pattern>
        </defs>
        <rect x="-${x}" y="-140" width="100%" height="100%" fill="url(#blue)"/>
        <rect x="-${x}" y="-140" width="100%" height="100%" fill="url(#dots)"/>
        <g fill="none" stroke="#70b4ff" opacity=".36"><circle r="109"/><circle r="90"/><circle r="72"/></g>
        ${branches}
        <rect x="-57" y="-53" width="114" height="114" rx="28" fill="#042789" opacity=".48"/>
        <rect x="-57" y="-57" width="114" height="114" rx="28" fill="#fff"/>
        <image x="-49" y="-49" width="98" height="98" href="${logo}"/>
      </svg>`);
      await page.screenshot({ path: resolve(out, 'tile-' + width + '.png') });
    }
    const images = [];
    for (const name of screens) {
      for (const locale of languages) {
        const file = locale + '/' + name + '.png';
        const bytes = await readFile(resolve(out, file));
        assert.deepEqual([bytes.readUInt32BE(16), bytes.readUInt32BE(20)], [1280, 800], file);
        images.push('<img src="' + await png(file) + '">');
      }
    }
    await page.setViewportSize({width:1008, height:1500});
    await page.setContent(`<style>body{margin:16px;background:#e8eff6;display:grid;grid-template-columns:repeat(2,480px);gap:16px;font:600 20px/28px "Segoe UI",sans-serif;color:#142548}img{width:100%}footer{grid-column:span 2;display:flex;gap:16px;height:154px}footer img{width:auto;height:100%}</style>
      <div>English</div><div>简体中文</div>${images.join('')}<footer><img src="${await png('tile-440.png')}"><img src="${await png('tile-1400.png')}"></footer>`);
    await page.screenshot({ path: resolve(out, 'preview.png') });
  } finally {
    await browser.close();
  }
}

await artwork();
