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

const configKey = 'ai-code-view-config';
const additions = [
  { id: 'codewiki', name: 'Google Code Wiki', category: 'ai', urlTemplate: 'https://codewiki.google/github.com/{REPO_PATH}' },
  { id: 'gitdiagram', name: 'GitDiagram', category: 'ai', urlTemplate: 'https://gitdiagram.com/{REPO_PATH}' },
  { id: 'githubtree', name: 'GitHubTree', category: 'source', urlTemplate: 'https://githubtree.mgks.dev/repo/{REPO_PATH}/' },
];

// Keep this fixture independent of current defaults. Extension 1.0.3 stored schema 1.0.0.
function configured103() {
  const sites = [
    ['deepwiki', 'DeepWiki', 'ai', 'https://deepwiki.com/{REPO_PATH}', 'file-text', '7'],
    ['sourcegraph', 'Sourcegraph', 'source', 'https://sourcegraph.com/github.com/{REPO_PATH}', 'search', '3'],
    ['github_dev', 'GitHub.dev', 'source', 'https://github.dev/{REPO_PATH}/', 'github', '2'],
    ['zread', 'ZRead', 'ai', 'https://zread.ai/{REPO_PATH}', 'external-link', '4'],
    ['github1s', 'GitHub1s', 'source', 'https://github1s.com/{REPO_PATH}', 'github', '1'],
  ].map(([id, name, category, urlTemplate, icon, key], i) => ({
    id, name, category, urlTemplate, icon, description: 'sites.descriptions.' + id,
    order: i + 1, isBuiltIn: true, enabled: id !== 'github_dev',
    shortcuts: { key, modifiers: ['ctrl', 'shift'], enabled: id !== 'zread' },
  }));
  sites.push({
    id: 'custom-team-1700000000000', name: 'Team', description: 'Team reader', category: 'source',
    urlTemplate: 'https://reader.example/{repoPath}', icon: 'bookmark', order: 10, isBuiltIn: false, enabled: true,
    shortcuts: { key: '6', modifiers: ['ctrl', 'shift'], enabled: true },
  });
  return {
    version: '1.0.0', sites,
    settings: { defaultSiteId: 'deepwiki', openInNewTab: true, showOnHover: true, enableShortcuts: true },
  };
}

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
  const externalRequests = [];
  const expectedRequests = [];
  await context.route(/^https?:/, route => {
    const request = route.request();
    if (request.resourceType() !== 'document' || !['github.com', 'gist.github.com'].includes(new URL(request.url()).hostname)) {
      externalRequests.push([request.resourceType(), request.url()]);
    }
    return route.fulfill({
      contentType: 'text/html',
      body: '<html><head></head><body>' +
        '<header><div data-testid="top-nav-right"></div><div class="AppHeader-globalBar-end">' +
        '<span class="AppHeader-search"></span></div>' + code + '</header>' +
        '<div id="repository-details-container"><div data-testid="repo-header-actions"></div></div>' +
        '<input /><react-app app-name="code-view" style="display:block"></react-app></body></html>',
    });
  });
  const host = page.locator('ai-code-view');
  const button = host.locator('.read-button:not([disabled])');
  const items = host.locator('.dropdown-item');
  const menuIds = () => items.evaluateAll(elements => elements.map(el => el.dataset.siteId));
  const readConfig = () => worker.evaluate(async key => (await chrome.storage.sync.get(key))[key], configKey);
  const seedConfig = config => worker.evaluate(([key, value]) => chrome.storage.sync.set({ [key]: value }), [configKey, config]);
  async function openOptions() {
    const [options] = await Promise.all([context.waitForEvent('page'), worker.evaluate(() => chrome.runtime.openOptionsPage())]);
    return options;
  }

  async function opens(action, url) {
    expectedRequests.push(['document', url]);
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
    assert.deepEqual(await menuIds(), ['zread', 'deepwiki', 'codewiki', 'gitdiagram', 'github1s', 'github_dev', 'sourcegraph', 'githubtree']);
    assert.deepEqual(externalRequests, []);
    for (const { name, urlTemplate } of additions) {
      await button.hover();
      await opens(() => items.filter({ hasText: name }).click(), urlTemplate.replace('{REPO_PATH}', 'example/alpha'));
    }
    await button.hover();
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
    const options = await openOptions();
    await options.locator('nav button').last().click();
    await options.getByText(manifest.version, { exact: true }).waitFor();
    await options.getByText('storage', { exact: true }).waitFor();
    for (const { name } of additions) await options.getByText(name, { exact: true }).waitFor();
    await options.locator('nav button').nth(2).click();
    await options.locator('#enable-shortcuts').click();
    await options.locator('#enable-shortcuts[aria-checked=false]').waitFor();
    const { sites } = await readConfig();
    assert.deepEqual(sites.filter(site => site.shortcuts?.enabled).map(site => site.id),
      ['github1s', 'github_dev', 'sourcegraph', 'zread', 'deepwiki']);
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
    expectedRequests.push(['document', 'https://zread.ai/new/beta']);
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

  async function loadRepository() {
    await page.goto('https://github.com/example/alpha/tree/feature/demo?tab=readme#top');
    await page.locator('header').evaluate(el => el.innerHTML = '<a data-tab-item="code" href="/example/alpha">Code</a>');
    await app.evaluate((el, html) => el.innerHTML = html, toolbar);
    await checkPlacement();
  }

  await t.test('upgrades a configured 1.0.3 profile and persists a disabled new site', async () => {
    const legacy = configured103();
    await seedConfig(legacy);
    await loadRepository();
    const expected = ['deepwiki', 'zread', 'codewiki', 'gitdiagram', 'sourcegraph', 'github1s', legacy.sites.at(-1).id, 'githubtree'];
    assert.deepEqual(await menuIds(), expected);
    await opens(() => button.click(), 'https://deepwiki.com/example/alpha');
    await opens(() => page.keyboard.press('Control+Shift+Digit7'), 'https://deepwiki.com/example/alpha');
    await opens(() => page.keyboard.press('Control+Shift+Digit6'), 'https://reader.example/example/alpha');

    const options = await openOptions();
    await options.locator('#deepwiki[aria-checked=true]').waitFor();
    await options.locator('nav button').nth(1).click();
    const toggle = options.getByRole('button', { name: /GitDiagram/ });
    await toggle.waitFor();
    assert.deepEqual(await readConfig(), legacy, 'reading a legacy profile should not write to sync');
    await toggle.click();
    await host.locator('[data-site-id="gitdiagram"]').waitFor({ state: 'detached' });
    const saved = await readConfig();
    assert.deepEqual(saved.settings, legacy.settings);
    assert.deepEqual(saved.sites.slice(0, legacy.sites.length), legacy.sites);
    const added = saved.sites.slice(legacy.sites.length);
    assert.deepEqual(added.map(({ id, name, category, urlTemplate }) => ({ id, name, category, urlTemplate })), additions);
    for (const site of added) {
      assert.ok(site.isBuiltIn && site.order > legacy.sites.at(-1).order);
      assert.equal(site.enabled, site.id !== 'gitdiagram');
      assert.equal(site.shortcuts, undefined);
    }
    await options.reload();
    await options.locator('#deepwiki[aria-checked=true]').waitFor();
    assert.equal(await options.locator('#gitdiagram').count(), 0);
    await options.close();
    await loadRepository();
    assert.deepEqual(await menuIds(), expected.filter(id => id !== 'gitdiagram'));
    assert.deepEqual(await readConfig(), saved);
  });

  await t.test('keeps an existing custom equivalent instead of duplicating it', async () => {
    const legacy = configured103();
    const custom = legacy.sites.at(-1);
    custom.urlTemplate = 'https://githubtree.mgks.dev/repo/{repoPath}';
    await seedConfig(legacy);
    await loadRepository();
    const ids = await menuIds();
    assert.ok(ids.includes(custom.id) && !ids.includes('githubtree'));
    assert.ok(ids.includes('codewiki') && ids.includes('gitdiagram'));
    await opens(() => page.keyboard.press('Control+Shift+Digit6'), 'https://githubtree.mgks.dev/repo/example/alpha');
  });

  await t.test('preserves the previous fallback when the selected site was disabled', async () => {
    const legacy = configured103();
    legacy.settings.defaultSiteId = 'github_dev';
    for (const site of legacy.sites) site.enabled = site.category === 'ai';
    await seedConfig(legacy);
    await loadRepository();
    assert.deepEqual(await menuIds(), ['deepwiki', 'zread', 'codewiki', 'gitdiagram', 'githubtree']);
    await opens(() => button.click(), 'https://deepwiki.com/example/alpha');
  });

  await t.test('keeps a 1.0.3 profile with every site disabled inactive', async () => {
    const legacy = configured103();
    for (const site of legacy.sites) site.enabled = false;
    await seedConfig(legacy);
    await button.waitFor({ state: 'detached' });
    const options = await openOptions();
    await options.locator('nav button').nth(1).click();
    await options.getByRole('button', { name: /GitHubTree/ }).waitFor();
    await options.locator('nav button').first().click();
    await options.getByRole('radiogroup').waitFor({ state: 'attached' });
    assert.equal(await options.getByRole('radio').count(), 0);
    assert.deepEqual(await readConfig(), legacy);
    await options.close();
  });

  assert.deepEqual(externalRequests, expectedRequests, 'only explicit reader navigations may contact external sites');
});
