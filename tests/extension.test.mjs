import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright';

const extension = resolve(process.env.EXTENSION_DIR || '.output/chrome-mv3');
const manifest = JSON.parse(readFileSync(resolve(extension, 'manifest.json'), 'utf8'));

for (const browser of ['chrome', 'edge', 'firefox']) {
  test(browser + ' uses MV3, storage and a static GitHub script', () => {
    const dir = resolve('.output', browser + '-mv3');
    const data = JSON.parse(readFileSync(resolve(dir, 'manifest.json'), 'utf8'));
    assert.equal(data.manifest_version, 3);
    assert.equal(data.version, JSON.parse(readFileSync('package.json', 'utf8')).version);
    assert.deepEqual(data.permissions, ['storage']);
    for (const key of ['host_permissions', 'optional_permissions', 'optional_host_permissions']) {
      assert.equal(data[key], undefined);
    }
    assert.deepEqual(data.content_scripts.map(script => script.matches), [['https://github.com/*']]);
    assert.deepEqual(data.options_ui, { page: 'options.html', open_in_tab: true });
    assert.equal(data.default_locale, 'en');
    for (const locale of ['en', 'zh_CN']) {
      const messages = JSON.parse(readFileSync(resolve(dir, '_locales', locale, 'messages.json'), 'utf8'));
      assert.ok(messages.extension_description.message.length <= 132);
    }
    if (browser === 'firefox') {
      assert.deepEqual(data.background, { scripts: ['background.js'] });
      assert.equal(data.browser_specific_settings.gecko_android, undefined);
      assert.deepEqual(data.browser_specific_settings.gecko, {
        id: 'ai-code-view@milly.me',
        strict_min_version: '140.0',
        data_collection_permissions: { required: ['browsingActivity'] },
      });
    } else {
      assert.deepEqual(data.background, { service_worker: 'background.js' });
      assert.equal(data.browser_specific_settings, undefined);
    }
  });
}

const code = '<button data-variant="primary" aria-haspopup="true" aria-expanded="false" style="height:32px">' +
  '<svg width="16" height="16" class="octicon octicon-code"></svg><span data-component="text">Code</span></button>';
const toolbar = '<div id="toolbar" style="display:flex;justify-content:end;gap:8px">' +
  '<button aria-haspopup="true">Add file</button>' + code + '<span></span></div>';

test('reading menu, navigation and settings in Chromium', async t => {
  const context = await chromium.launchPersistentContext('', {
    channel: 'chromium',
    executablePath: process.env.CHROMIUM_PATH,
    args: ['--disable-extensions-except=' + extension, '--load-extension=' + extension],
  });
  t.after(() => context.close());
  context.setDefaultTimeout(5000);
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  const page = context.pages()[0];
  // No sign-in or network access. Exercise the actual built content script.
  await context.route(/^https?:/, route => route.fulfill({
    contentType: 'text/html',
    body: '<html><head></head><body>' +
      '<header><div data-testid="top-nav-right"></div><div class="AppHeader-globalBar-end">' +
      '<span class="AppHeader-search"></span></div>' + code + '</header>' +
      '<div id="repository-details-container"><div data-testid="repo-header-actions"></div></div>' +
      '<input /><react-app app-name="code-view" style="display:block"></react-app></body></html>',
  }));
  const host = page.locator('ai-code-view');
  const button = host.locator('.read-button:not([disabled])');
  async function opens(action, url) {
    const [target] = await Promise.all([context.waitForEvent('page'), action()]);
    await target.waitForLoadState('domcontentloaded');
    assert.equal(target.url(), url);
    await target.close();
    await page.bringToFront();
    assert.equal(context.pages().length, 1);
  }

  const app = page.locator('react-app');
  async function checkPlacement(root = app) {
    const clone = root.locator('#toolbar > button[data-variant=primary]');
    await root.locator('#toolbar > button[data-variant=primary] + ai-code-view .read-button:not([disabled])').waitFor();
    assert.equal(await host.count(), 1);
    const [left, right] = await Promise.all([clone.boundingBox(), button.boundingBox()]);
    assert.equal(right.height, left.height);
    assert.equal(right.y, left.y);
    assert.equal(right.x - left.x - left.width, 8);
  }

  await t.test('ignores global controls and waits for the signed-out file toolbar', async () => {
    await page.goto('https://github.com/example/alpha');
    await page.evaluate(() => document.head.insertAdjacentHTML('beforeend',
      '<meta name="octolytics-dimension-repository_nwo" content="example/alpha">'));
    await app.evaluate(el => el.innerHTML = '<button data-variant="primary" aria-haspopup="true">Add file</button>');
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await host.count(), 0);
    await app.evaluate((el, html) => el.insertAdjacentHTML('beforeend', html), toolbar);
    await checkPlacement();
    await button.hover();
    const items = host.locator('.dropdown-item');
    assert.equal(await items.count(), 5);
    await opens(() => items.filter({ hasText: 'DeepWiki' }).click(), 'https://deepwiki.com/example/alpha');
    await opens(() => button.click(), 'https://github.dev/example/alpha/');
  });

  await t.test('restores placement after hydration, host removal and toolbar reordering', async () => {
    await app.evaluate((el, html) => el.innerHTML = html, toolbar);
    await checkPlacement();
    await host.evaluate(el => el.remove());
    await checkPlacement();
    await app.locator('#toolbar').evaluate(el => el.append(el.querySelector('button[data-variant=primary]')));
    await checkPlacement();
    await page.evaluate(() => document.dispatchEvent(new Event('turbo:render')));
    await checkPlacement();
  });

  await t.test('keeps shortcuts on files and issues without moving Read to the header', async () => {
    for (const path of ['/example/alpha/blob/main/example.js', '/example/alpha/issues']) {
      await page.evaluate(path => history.pushState({}, '', path), path);
      await host.waitFor({ state: 'detached' });
      await opens(() => page.keyboard.press('Control+Shift+Digit1'), 'https://github1s.com/example/alpha');
    }
    await page.evaluate(() => history.pushState({}, '', '/new/beta/tree/feature/branch'));
    await page.locator('header').evaluate(el => el.insertAdjacentHTML('afterbegin', '<a data-tab-item="code" href="/new/beta">Code</a>'));
    await checkPlacement();
    await opens(() => button.click(), 'https://github.dev/new/beta/');
    await opens(() => page.keyboard.press('Control+Shift+Digit1'), 'https://github1s.com/new/beta');
    await page.locator('input').press('Control+Shift+Digit1');
    assert.equal(context.pages().length, 1);
  });

  await t.test('options save and update an already open GitHub tab', async () => {
    const [options] = await Promise.all([context.waitForEvent('page'), worker.evaluate(() => chrome.runtime.openOptionsPage())]);
    await options.locator('nav button').last().click();
    await options.getByText(manifest.version, { exact: true }).waitFor();
    await options.getByText('storage', { exact: true }).waitFor();
    await options.locator('nav button').nth(2).click();
    await options.locator('#enable-shortcuts').click();
    await options.locator('#enable-shortcuts[aria-checked=false]').waitFor();
    await options.reload();
    await options.locator('nav button').nth(2).click();
    await options.locator('#enable-shortcuts[aria-checked=false]').waitFor();
    await options.locator('nav button').first().click();
    await options.getByRole('radio', { name: /ZRead/i }).click();
    await options.getByRole('switch').click();
    await options.getByRole('button', { name: /Save Settings|保存设置/ }).click();
    await host.locator('.read-button[title*="ZRead"]').waitFor();
    await options.close();
    await page.bringToFront();
    await page.locator('input').blur();
    await page.keyboard.press('Control+Shift+Digit1');
    await button.click();
    await page.waitForURL('https://zread.ai/new/beta');
    assert.equal(context.pages().length, 1);
  });

  await t.test('removes the button on non-repository navigation and ignores subdomains', async () => {
    await page.goto('https://github.com/example/alpha');
    await page.locator('header').evaluate(el => el.innerHTML = '<a id="code-view-repo-link" href="/example/alpha">Code</a>');
    await app.evaluate((el, html) => el.innerHTML = html, toolbar);
    await checkPlacement();
    await page.evaluate(() => history.pushState({}, '', '/settings/profile'));
    await host.waitFor({ state: 'detached' });
    await page.goto('https://gist.github.com/example/alpha');
    await page.locator('header').evaluate(el => el.innerHTML = '<a data-tab-item="code" href="/example/alpha">Code</a>');
    await app.evaluate((el, html) => el.innerHTML = html, toolbar);
    assert.equal(await host.count(), 0);
  });

  await t.test('places Read next to Code in the signed-in split pane without a legacy wrapper', async () => {
    await page.goto('https://github.com/example/alpha');
    await page.evaluate(html => {
      document.head.insertAdjacentHTML('beforeend',
        '<meta name="octolytics-dimension-repository_nwo" content="example/alpha">');
      document.querySelector('react-app').outerHTML = html;
    }, '<main id="ui-service-main-content">' + code +
      '<div id="repos-split-pane-content">' +
      '<button data-variant="primary" aria-haspopup="true">Code</button>' +
      '<style>#toolbar button { white-space: nowrap; }</style>' +
      '<div id="row" style="display:flex;gap:8px;width:640px">' +
      '<button style="flex:none;width:120px">main</button>' + toolbar + '</div></div></main>');
    const pane = page.locator('#repos-split-pane-content');
    const row = pane.locator('#row');
    const clone = row.locator('button:has(svg.octicon-code)');
    await checkPlacement(pane);
    await row.getByRole('button', { name: 'Add file' }).click({ trial: true });
    const initial = await clone.boundingBox();
    // Leave room for the native controls only, regardless of system fonts.
    await row.evaluate(el => {
      const children = [...el.querySelectorAll('button')];
      const width = children.reduce((sum, child) => sum + child.getBoundingClientRect().width, 0);
      el.style.width = Math.ceil(width + 24) + 'px';
    });
    await page.waitForFunction(() => {
      const row = document.getElementById('row');
      return row.scrollWidth <= row.clientWidth;
    });
    await clone.click({ trial: true });
    assert.equal((await clone.boundingBox()).width, initial.width);
    await row.evaluate(el => { el.style.width = '640px'; });
    await checkPlacement(pane);

    // GitHub can change the URL before replacing the previous toolbar.
    for (const suffix of ['/blob/main/README.md', '/issues']) {
      await page.evaluate(path => history.pushState({}, '', path), '/example/alpha' + suffix);
      await host.waitFor({ state: 'detached' });
      await page.evaluate(() => history.pushState({}, '', '/example/alpha/tree/main'));
      await checkPlacement(pane);
    }
  });
});
