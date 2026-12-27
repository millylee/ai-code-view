import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { chromium } from 'playwright';

const extension = resolve(process.env.EXTENSION_DIR || '.output/chrome-mv3');
const manifest = JSON.parse(readFileSync(resolve(extension, 'manifest.json'), 'utf8'));

test('the Chrome package only requests settings storage and runs on GitHub', () => {
  assert.deepEqual(manifest.permissions, ['storage']);
  assert.equal(manifest.host_permissions, undefined);
  assert.equal(manifest.optional_permissions, undefined);
  assert.equal(manifest.optional_host_permissions, undefined);
  assert.deepEqual(manifest.content_scripts.map(script => script.matches), [['https://github.com/*']]);
  assert.deepEqual(manifest.options_ui, { page: 'options.html', open_in_tab: true });
  assert.equal(manifest.version, JSON.parse(readFileSync('package.json', 'utf8')).version);
});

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
    body: '<html><head></head><body><header style="display:flex;justify-content:end"></header><input /></body></html>',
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

  await t.test('waits for a repository and a late header, opens the expected URLs', async () => {
    await page.goto('https://github.com/example/alpha');
    await page.locator('header').evaluate(el => el.innerHTML = '<div data-testid="top-nav-right"></div>');
    await page.evaluate(() => document.head.insertAdjacentHTML('beforeend',
      '<meta name="octolytics-dimension-repository_nwo" content="example/alpha">'));
    await button.hover();
    const items = host.locator('.dropdown-item');
    assert.equal(await items.count(), 5);
    await opens(() => items.filter({ hasText: 'DeepWiki' }).click(), 'https://deepwiki.com/example/alpha');
    await opens(() => button.click(), 'https://github.dev/example/alpha/');
  });

  await t.test('remounts after header replacement and discards stale repo paths and shortcuts', async () => {
    await page.locator('header').evaluate(el => el.innerHTML = '<div class="AppHeader-globalBar-end"><span class="AppHeader-search"></span></div>');
    await button.waitFor();
    await page.evaluate(() => history.pushState({}, '', '/new/beta/blob/main/example.js'));
    await host.waitFor({ state: 'detached' });
    await page.locator('header').evaluate(el => el.insertAdjacentHTML('afterbegin', '<a data-tab-item="code" href="/new/beta">Code</a>'));
    await button.waitFor();
    await page.evaluate(() => document.dispatchEvent(new Event('turbo:render')));
    assert.equal(await host.count(), 1);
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
    await page.locator('header').evaluate(el => el.innerHTML =
      '<a id="code-view-repo-link" href="/example/alpha">Code</a><div data-testid="repo-header-actions"></div>');
    await button.waitFor();
    await page.evaluate(() => history.pushState({}, '', '/settings/profile'));
    await host.waitFor({ state: 'detached' });
    await page.goto('https://gist.github.com/example/alpha');
    await page.evaluate(() => {
      document.body.innerHTML = '<a data-tab-item="code" href="/example/alpha"></a><div data-testid="top-nav-right"></div>';
    });
    assert.equal(await host.count(), 0);
  });
});
