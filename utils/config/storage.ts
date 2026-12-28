import { ExtensionConfig, ServiceSite, ExtensionSettings } from './types';
import { DEFAULT_CONFIG, NEW_READER_SITES, REPO_PATH_PLACEHOLDER, STORAGE_KEYS } from './defaults';

function templateKey(site: ServiceSite): string {
  return (site.urlTemplate ?? '').trim().replace(REPO_PATH_PLACEHOLDER, '{REPO_PATH}').replace(/\/+$/, '');
}

/**
 * Browser storage manager
 */
export class StorageManager {
  /**
   * Get complete configuration
   */
  static async getConfig(): Promise<ExtensionConfig> {
    try {
      const result = await browser.storage.sync.get(STORAGE_KEYS.CONFIG);
      const config = result[STORAGE_KEYS.CONFIG];
      
      if (config && this.isValidConfig(config)) {
        return this.migrateConfig(config);
      }
    } catch (error) {
      console.error('Failed to read configuration:', error);
    }
    
    // Return default configuration
    return this.getDefaultConfig();
  }

  /**
   * Save complete configuration
   */
  static async saveConfig(config: ExtensionConfig): Promise<void> {
    try {
      // Validate configuration
      if (!this.isValidConfig(config)) {
        throw new Error('Invalid configuration format');
      }

      await browser.storage.sync.set({
        [STORAGE_KEYS.CONFIG]: this.migrateConfig(config)
      });
    } catch (error) {
      console.error('Failed to save configuration:', error);
      throw error;
    }
  }

  /**
   * Get sites list
   */
  static async getSites(): Promise<ServiceSite[]> {
    const config = await this.getConfig();
    return config.sites;
  }

  /**
   * Save sites list
   */
  static async saveSites(sites: ServiceSite[]): Promise<void> {
    const config = await this.getConfig();
    await this.saveConfig({
      ...config,
      sites
    });
  }

  /**
   * Get settings
   */
  static async getSettings(): Promise<ExtensionSettings> {
    const config = await this.getConfig();
    return config.settings;
  }

  /**
   * Save settings
   */
  static async saveSettings(settings: ExtensionSettings): Promise<void> {
    const config = await this.getConfig();
    await this.saveConfig({
      ...config,
      settings
    });
  }

  /**
   * Reset to default configuration
   */
  static async resetToDefault(): Promise<ExtensionConfig> {
    const defaultConfig = this.getDefaultConfig();
    await this.saveConfig(defaultConfig);
    return defaultConfig;
  }

  /**
   * Clear all configurations
   */
  static async clearAll(): Promise<void> {
    try {
      await browser.storage.sync.remove(Object.values(STORAGE_KEYS));
    } catch (error) {
      console.error('Failed to clear configuration:', error);
      throw error;
    }
  }

  /**
   * Export configuration
   */
  static async exportConfig(): Promise<string> {
    const config = await this.getConfig();
    const exportData = {
      ...config,
      exportDate: new Date().toISOString()
    };
    return JSON.stringify(exportData, null, 2);
  }

  /**
   * Import configuration
   */
  static async importConfig(configJson: string): Promise<ExtensionConfig> {
    try {
      const { exportDate, ...importedConfig } = JSON.parse(configJson);
      
      // Validate imported configuration
      if (!this.isValidConfig(importedConfig)) {
        throw new Error('Invalid imported configuration format');
      }

      const mergedConfig = this.migrateConfig(importedConfig);
      await this.saveConfig(mergedConfig);
      return mergedConfig;
    } catch (error) {
      console.error('Failed to import configuration:', error);
      throw error;
    }
  }

  /**
   * Get default configuration
   */
  private static getDefaultConfig(): ExtensionConfig {
    return JSON.parse(JSON.stringify(DEFAULT_CONFIG));
  }

  /**
   * Validate configuration format
   */
  private static isValidConfig(config: any): config is ExtensionConfig {
    return (
      config &&
      typeof config === 'object' &&
      Array.isArray(config.sites) &&
      config.settings &&
      typeof config.settings === 'object'
    );
  }

  /**
   * Configuration migration
   */
  private static migrateConfig(config: ExtensionConfig): ExtensionConfig {
    const version = DEFAULT_CONFIG.version;
    if (typeof config.version === 'string' && config.version.localeCompare(version, 'en', { numeric: true }) > 0) {
      return config;
    }

    // Releases through 1.0.3 shared the same schema. Check the saved sites
    // themselves so repeated imports and sync updates cannot duplicate them.
    const sites = config.sites.map(site => site.shortcuts && site.shortcuts.enabled === undefined
      ? { ...site, shortcuts: { ...site.shortcuts, enabled: true } }
      : site);
    const enabled = sites.some(site => site.enabled);
    let order = Math.max(0, ...sites.map(site => site.order ?? 0));
    for (const reader of NEW_READER_SITES) {
      const template = templateKey(reader);
      if (sites.some(site => site.id === reader.id || templateKey(site) === template)) {
        continue;
      }
      sites.push({ ...reader, enabled, order: ++order });
    }

    return {
      ...config,
      version,
      sites,
      settings: { ...DEFAULT_CONFIG.settings, ...config.settings }
    };
  }
}
