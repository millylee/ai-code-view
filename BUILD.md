# Firefox source review

1. Extract the complete source archive into an empty directory. Use Windows x64 with Node.js 24.16.0 and pnpm 10.11.1, the versions used for this build.
2. In the extracted directory, run `pnpm install --frozen-lockfile`. This downloads the locked dependencies from the npm registry and runs `wxt prepare`. No credentials or browser installation are needed.
3. Run `pnpm build:firefox`. Compare the files inside `.output/firefox-mv3/` with the extracted Firefox extension. To create both ZIP files, run `pnpm zip:firefox` instead. Compare file contents, as archive timestamps can differ.

Keep the included .gitignore file when extracting. Tailwind uses it to exclude generated and dependency files. The tests and store capture script are scanned for CSS classes, but do not run during the build.

The extension uses WXT, React and Tailwind CSS. Its source entry points are in `entrypoints/`. WXT generates the localized messages and Firefox MV3 manifest from `locales/` and `wxt.config.ts`. The scripts are bundled and minified by Vite. React DOM's own HTML property handling can trigger `UNSAFE_VAR_ASSIGNMENT` warnings in the content and options bundles. Extension UI code renders text through React and does not set HTML from site data.

To try it, temporarily load the generated manifest from Firefox's about:debugging page. Open a GitHub repository overview with a green Code button. Hover over Read to see the site menu. Activating a site by click or shortcut opens the chosen service with the repository owner and name in its URL. Extension preferences use `storage.sync`.
