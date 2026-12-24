export type AmhThemeMode = 'dark-gold' | 'classic';

const THEME_STORAGE_KEY = 'amh_theme_mode';

export function getSavedThemeMode(): AmhThemeMode {
  if (typeof window === 'undefined') return 'dark-gold';
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
    return raw === 'classic' ? 'classic' : 'dark-gold';
  } catch {
    return 'dark-gold';
  }
}

export function applyThemeMode(mode: AmhThemeMode): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.classList.remove('theme-dark-gold', 'theme-classic');
  root.classList.add(mode === 'classic' ? 'theme-classic' : 'theme-dark-gold');

  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute('content', mode === 'classic' ? '#23262D' : '#111214');
  }

  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, mode);
  } catch {
    // Ignore storage quota errors
  }
}
