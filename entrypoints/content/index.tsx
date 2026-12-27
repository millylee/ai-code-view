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

function findAnchor() {
  return (
    document.querySelector('[data-testid="top-nav-right"]') ??
    document.querySelector(".AppHeader-globalBar-end .AppHeader-search") ??
    document.querySelector('[data-testid="repo-header-actions"]') ??
    document.getElementById("repository-details-container")
  );
}

export default defineContentScript({
  matches: ["https://github.com/*"],
  cssInjectionMode: "ui",

  async main(ctx) {
    let anchor: Element | null = null;
    let repoPath: string | undefined;

    // Create one host for the lifetime of the document, even across SPA visits.
    const ui = await createShadowRootUi(ctx, {
      name: "ai-code-view",
      position: "inline",
      inheritStyles: true, // style.css resets :host and controls its flex sizing.
      anchor: () => anchor,
      append: "before",
      onMount: (container) => ReactDOM.createRoot(container),
      onRemove: (root) => root?.unmount(),
    });
    if (ctx.isInvalid) return;
    ui.shadowHost.setAttribute("data-turbo-temporary", "");

    let pathname: string;
    const sync = () => {
      pathname = location.pathname;
      const nextRepo = getRepoPath();
      const nextAnchor = nextRepo ? findAnchor() : null;
      if (nextRepo === repoPath && nextAnchor === anchor && ui.shadowHost.isConnected) return;

      if (ui.mounted) ui.remove();
      anchor = nextAnchor;
      repoPath = nextRepo;
      if (anchor && repoPath) {
        ui.mount();
        ui.mounted?.render(<App repoPath={repoPath} />);
      }
    };

    // GitHub may hydrate or replace the header without changing the URL.
    // Avoid rescanning the document for unrelated mutations on a mounted page.
    let frame = 0;
    const observer = new MutationObserver(() => {
      if (frame) return;
      if (pathname === location.pathname) {
        if (anchor?.isConnected && ui.shadowHost.isConnected) return;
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
