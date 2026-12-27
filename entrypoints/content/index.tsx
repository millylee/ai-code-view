import "./style.css";
import ReactDOM from "react-dom/client";
import { App } from "./App";

// During a Turbo visit the URL and repository metadata can change in either order.
// Never infer a repository from two URL segments alone (e.g. /settings/profile).
function getRepoPath() {
  const [, owner, repo] = location.pathname.split("/");
  if (!owner || !repo) return;

  const path = `${owner}/${repo}`;
  const metadata = document.head.querySelector<HTMLMetaElement>(
    'meta[name="octolytics-dimension-repository_nwo"]',
  );
  if (metadata?.content.toLowerCase() === path.toLowerCase()) return path;

  const links = document.querySelectorAll<HTMLAnchorElement>(
    'a[data-tab-item="code"], a#code-view-repo-link, a[data-testid="repo-name-link"]',
  );
  for (const link of links) {
    if (link.origin === location.origin && link.pathname.toLowerCase() === `/${path.toLowerCase()}`) return path;
  }
}

// Branch names can contain slashes. Let the presence of the clone menu
// distinguish a branch overview from a directory within that branch.
const overviewPath = /^\/[^/]+\/[^/]+(?:\/tree\/.+)?\/?$/;

function findCodeButton() {
  // Signed-in repositories can render the split pane without either legacy wrapper.
  const legacyRoot = 'react-app[app-name="code-view"], #repo-content-pjax-container';
  const buttons = document.querySelectorAll<HTMLButtonElement>(
    `:is(#repos-split-pane-content, ${legacyRoot}) button[data-variant="primary"][aria-haspopup]:not([aria-haspopup="false"])`,
  );
  let fallback: HTMLButtonElement | null = null;
  for (const button of buttons) {
    if (!button.getClientRects().length) continue;
    if (button.querySelector("svg.octicon-code")) return button;
    if (button.textContent?.trim() === "Code" && button.closest(legacyRoot)) fallback ??= button;
  }
  return fallback;
}

export default defineContentScript({
  matches: ["https://github.com/*"],
  cssInjectionMode: "ui",

  async main(ctx) {
    let anchor: HTMLButtonElement | null = null;
    let repoPath: string | undefined;

    // Create one host for the lifetime of the document, even across SPA visits.
    const ui = await createShadowRootUi(ctx, {
      name: "ai-code-view",
      position: "inline",
      inheritStyles: true, // style.css resets :host and controls its flex sizing.
      // Keep App's shortcuts active in a detached shadow tree on repository
      // pages without a clone menu (for example, file and issue pages).
      append: (_, host) => anchor?.after(host),
      onMount: (container) => ReactDOM.createRoot(container),
      onRemove: (root) => root?.unmount(),
    });
    if (ctx.isInvalid) return;
    const host = ui.shadowHost;
    host.setAttribute("data-turbo-temporary", "");
    const inPlace = () => anchor?.isConnected && anchor.nextElementSibling === host;

    // The clone button's action group shares a row with the branch picker.
    // If the row runs out of space, leave GitHub's controls untouched.
    const fitButton = () => {
      const row = anchor?.parentElement?.parentElement;
      if (!row?.clientWidth) return;
      host.hidden = false;
      host.removeAttribute("data-compact");
      if (row.scrollWidth <= row.clientWidth) return;
      host.setAttribute("data-compact", "");
      host.hidden = row.scrollWidth > row.clientWidth;
    };
    const resize = new ResizeObserver(fitButton);
    // React replaces the loading label after reading settings. A hidden host
    // has no size changes for ResizeObserver to detect.
    const rendered = new MutationObserver(fitButton);
    rendered.observe(ui.uiContainer, { childList: true, subtree: true });

    let pathname: string;
    const sync = () => {
      pathname = location.pathname;
      const nextRepo = getRepoPath();
      const nextAnchor = nextRepo && overviewPath.test(pathname) ? findCodeButton() : null;
      if (nextRepo === repoPath && nextAnchor === anchor && (!anchor || inPlace())) return;

      resize.disconnect();
      if (ui.mounted) ui.remove();
      anchor = nextAnchor;
      repoPath = nextRepo;
      if (repoPath) {
        host.hidden = false;
        ui.mount();
        ui.mounted?.render(<App repoPath={repoPath} />);
        const row = anchor?.parentElement?.parentElement;
        if (row) resize.observe(row);
      }
    };

    // GitHub may hydrate or replace the toolbar without changing the URL.
    // Avoid rescanning the document for unrelated mutations on a mounted page.
    let frame = 0;
    const observer = new MutationObserver(() => {
      if (frame) return;
      if (pathname === location.pathname) {
        if (inPlace() || (repoPath && !overviewPath.test(pathname))) return;
        // A dashboard or user profile cannot become a repository without navigation.
        if (!/^\/[^/]+\/[^/]+/.test(pathname)) return;
      }
      frame = requestAnimationFrame(() => {
        frame = 0;
        sync();
      });
    });
    observer.observe(document, { childList: true, subtree: true, attributeFilter: ["content", "href"] });
    ctx.onInvalidated(() => {
      observer.disconnect();
      resize.disconnect();
      rendered.disconnect();
      cancelAnimationFrame(frame);
    });

    if ("navigation" in window && window.navigation instanceof EventTarget) {
      ctx.addEventListener(window.navigation, "currententrychange", sync);
    } else {
      ctx.addEventListener(window, "wxt:locationchange", sync);
    }
    ctx.addEventListener(document, "turbo:render", sync);
    sync();
  },
});
