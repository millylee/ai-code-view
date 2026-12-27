import { useState, useRef, useEffect, useMemo } from "react";
import { ConfigManager, ExtensionConfig, ServiceSite, STORAGE_KEYS } from "../../utils/config";

interface AppProps {
  repoPath: string;
}

function openSite(site: ServiceSite, repoPath: string, newTab: boolean) {
  const url = ConfigManager.generateSiteUrl(site, repoPath);
  if (newTab) {
    window.open(url, "_blank", "noopener,noreferrer");
  } else {
    window.location.assign(url);
  }
}

export function App({ repoPath }: AppProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [config, setConfig] = useState<ExtensionConfig | null>(null);
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let revision = 0;
    const load = async () => {
      const current = ++revision;
      const updated = await ConfigManager.getConfig();
      if (current === revision) setConfig(updated);
    };
    const onChange = (changes: Record<string, unknown>, area: string) => {
      if (area === 'sync' && STORAGE_KEYS.CONFIG in changes) void load();
    };
    browser.storage.onChanged.addListener(onChange);
    void load();
    return () => {
      revision++;
      browser.storage.onChanged.removeListener(onChange);
    };
  }, []);

  const settings = config?.settings;
  const sites = useMemo(() => {
    const enabled = (config?.sites ?? []).filter(site => site.enabled).sort((a, b) => a.order - b.order);
    return {
      source: enabled.filter(site => site.category === 'source'),
      ai: enabled.filter(site => site.category === 'ai'),
    };
  }, [config]);

  useEffect(() => {
    if (!settings?.enableShortcuts) return;
    const shortcuts = new Map<string, ServiceSite>();
    for (const site of [...sites.source, ...sites.ai]) {
      if (site.shortcuts?.enabled) {
        shortcuts.set(ConfigManager.formatShortcutString(site.shortcuts), site);
      }
    }
    const handleKeydown = (event: KeyboardEvent) => {
      if (!event.isTrusted || event.isComposing || event.repeat || event.defaultPrevented) return;
      const target = event.composedPath()[0];
      if (target instanceof HTMLElement &&
          (target.isContentEditable || target.closest('input, textarea, select, [role="textbox"]'))) return;

      const modifiers: string[] = [];
      if (event.ctrlKey) modifiers.push('ctrl');
      if (event.altKey) modifiers.push('alt');
      if (event.shiftKey) modifiers.push('shift');
      if (event.metaKey) modifiers.push('meta');
      if (!modifiers.length) return;

      // Shift+1 reports "!" on US keyboards. Match the configured digit instead.
      const key = /^Digit[0-9]$/.test(event.code) ? event.code.slice(-1)
        : /^F\d+$/.test(event.key) ? event.key : event.key.toLowerCase();
      const site = shortcuts.get(ConfigManager.formatShortcutString({ key, modifiers, enabled: true }));
      if (!site) return;
      event.preventDefault();
      event.stopPropagation();
      openSite(site, repoPath, settings.openInNewTab);
    };
    document.addEventListener('keydown', handleKeydown, true);
    return () => document.removeEventListener('keydown', handleKeydown, true);
  }, [settings, sites, repoPath]);

  const handleMouseEnter = () => {
    if (timeoutRef.current) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
    setIsOpen(true);
  };

  const handleMouseLeave = () => {
    timeoutRef.current = setTimeout(() => {
      setIsOpen(false);
    }, 200);
  };

  useEffect(() => {
    return () => {
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
      }
    };
  }, []);

  const handleSiteClick = (site: ServiceSite, e: React.MouseEvent) => {
    e.stopPropagation();
    if (!settings || !e.isTrusted) return;
    openSite(site, repoPath, settings.openInNewTab);
    setIsOpen(false);
  };

  if (!settings) {
    return (
      <div className="read-button-container">
        <button className="read-button" disabled>
          <svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor">
            <path d="M8 16A8 8 0 1 1 8 0a8 8 0 0 1 0 16ZM6.5 5.5a.5.5 0 0 0-1 0v5a.5.5 0 0 0 .5.5h3a.5.5 0 0 0 0-1H6.5V5.5Z" />
          </svg>
          {i18n.t('content.app.loading')}
        </button>
      </div>
    );
  }

  const allSites = [...sites.source, ...sites.ai];
  const defaultSite = allSites.find(site => site.id === settings.defaultSiteId) ?? allSites[0];
  if (!defaultSite) return null;

  return (
    <div
      className="read-button-container"
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
    >
      <button
        className="read-button"
        type="button"
        onClick={(e) => handleSiteClick(defaultSite, e)}
        title={i18n.t('content.app.click_to_jump', [defaultSite.name])}
      >
        <svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor">
          <path d="M8 16A8 8 0 1 1 8 0a8 8 0 0 1 0 16ZM6.5 5.5a.5.5 0 0 0-1 0v5a.5.5 0 0 0 .5.5h3a.5.5 0 0 0 0-1H6.5V5.5Z" />
        </svg>
        {i18n.t('content.app.read')}
        <svg width="8" height="8" viewBox="0 0 16 16" fill="currentColor">
          <path d="M4.427 9.573L8 13.146l3.573-3.573A.5.5 0 0 0 11.5 9h-7a.5.5 0 0 0-.073.573Z" />
        </svg>
      </button>

      <div className={`read-dropdown ${isOpen ? "show" : ""}`}>
        {/* AI Analysis Sites */}
        {sites.ai.length > 0 && (
          <>
            <div className="dropdown-header">{i18n.t('content.app.ai_analysis')}</div>
            {sites.ai.map((site) => (
              <div
                key={site.id}
                className="dropdown-item"
                onClick={(e) => handleSiteClick(site, e)}
                title={i18n.t(site.description)}
              >
                {site.name}
                {settings?.defaultSiteId === site.id && (
                  <span className="default-indicator">{i18n.t('content.app.default_indicator')}</span>
                )}
              </div>
            ))}
          </>
        )}
        
        {/* Separator */}
        {sites.ai.length > 0 && sites.source.length > 0 && (
          <div className="dropdown-separator" />
        )}

        {/* Source Reading Sites */}
        {sites.source.length > 0 && (
          <>
            <div className="dropdown-header">{i18n.t('content.app.source_reading')}</div>
            {sites.source.map((site) => (
              <div
                key={site.id}
                className="dropdown-item"
                onClick={(e) => handleSiteClick(site, e)}
                title={i18n.t(site.description)}
              >
                {site.name}
                {settings?.defaultSiteId === site.id && (
                  <span className="default-indicator">{i18n.t('content.app.default_indicator')}</span>
                )}
              </div>
            ))}
          </>
        )}
      </div>
    </div>
  );
}
