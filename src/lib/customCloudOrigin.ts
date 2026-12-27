const CUSTOM_CLOUD_ORIGIN_STORAGE_KEY = 'amh_custom_cloud_origin_v1';
export const CLOUD_ORIGIN_CHANGED_EVENT = 'amh-cloud-origin-changed';

export function normalizeCustomCloudOrigin(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!/^https:\/\/[^\s/]+/i.test(trimmed)) return '';
  const lower = trimmed.toLowerCase();
  if (
    lower.includes('ais-dev-') ||
    lower.includes('localhost') ||
    lower.includes('127.0.0.1') ||
    lower.includes('0.0.0.0') ||
    lower.includes('amh-studio-561263072763.europe-west2.run.app')
  ) {
    return '';
  }
  return trimmed;
}

export function isPreviewAuthGateOrigin(origin: string): boolean {
  const clean = String(origin || '').trim().toLowerCase();
  return clean.includes('ais-pre-') || clean.includes('ais-dev-');
}

export function getSavedCustomCloudOrigin(): string {
  if (typeof window === 'undefined') return '';
  const fromWin = normalizeCustomCloudOrigin(
    (window as unknown as { __AMH_CLOUD_ORIGIN__?: unknown }).__AMH_CLOUD_ORIGIN__
  );
  if (fromWin && !isPreviewAuthGateOrigin(fromWin)) {
    return fromWin;
  }
  try {
    const stored = normalizeCustomCloudOrigin(
      window.localStorage.getItem(CUSTOM_CLOUD_ORIGIN_STORAGE_KEY)
    );
    if (stored) {
      return stored;
    }
  } catch {
    // ignore storage errors
  }
  return fromWin;
}

export function saveCustomCloudOrigin(rawUrl: string): string {
  const clean = normalizeCustomCloudOrigin(rawUrl);
  if (!clean || typeof window === 'undefined') return '';
  try {
    window.localStorage.setItem(CUSTOM_CLOUD_ORIGIN_STORAGE_KEY, clean);
  } catch {
    // ignore storage errors
  }
  (window as unknown as { __AMH_CLOUD_ORIGIN__?: string }).__AMH_CLOUD_ORIGIN__ = clean;
  try {
    window.dispatchEvent(new CustomEvent(CLOUD_ORIGIN_CHANGED_EVENT, { detail: { cloudOrigin: clean } }));
  } catch {
    // ignore event errors
  }
  return clean;
}
