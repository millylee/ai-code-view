import type { ServiceSite } from '@/utils/config';

export function getSiteDescription({ isBuiltIn, description }: ServiceSite) {
  // Older custom sites store plain text, not a locale key.
  if (!isBuiltIn || !description?.startsWith('sites.descriptions.')) return description ?? '';
  return i18n.t(description) || description;
}
