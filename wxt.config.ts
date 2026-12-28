import { defineConfig } from 'wxt';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  modules: ['@wxt-dev/module-react', '@wxt-dev/i18n/module'],
  vite: () => ({
    plugins: [tailwindcss()],
  }),
  // Firefox defaults to MV2 in WXT. All targets use browser.action.
  manifestVersion: 3,
  manifest: ({ browser }) => ({
    name: '__MSG_extension_name__',
    description: '__MSG_extension_description__',
    default_locale: 'en',
    permissions: ['storage'],
    action: {
      default_title: '__MSG_extension_name__',
    },
    ...(browser === 'firefox' && {
      browser_specific_settings: {
        gecko: {
          id: 'ai-code-view@milly.me',
          strict_min_version: '140.0',
          // A user-initiated navigation includes the repository URL's owner/name.
          data_collection_permissions: { required: ['browsingActivity'] },
        },
      },
    }),
  }),
  hooks: {
    'build:publicAssets'(wxt, files) {
      files.push({ absoluteSrc: wxt.config.root + '/LICENSE', relativeDest: 'LICENSE.txt' });
    },
  },
  zip: {
    // Tailwind scans these files when generating the options stylesheet.
    includeSources: ['.gitignore', 'docs/store/capture.mjs', 'tests/extension.test.mjs'],
    excludeSources: ['docs/**', 'scripts/ci/**'],
  },
  webExt: { disabled: true },
});
