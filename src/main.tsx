import { createRoot } from 'react-dom/client';
import { registerSW } from 'virtual:pwa-register';
import App from './App.tsx';
import { installGlobalStabilityGuards } from './lib/appStability';
import { bootstrapSilentDevicePermissions } from './lib/devicePermissions';
import './index.css';

// Protect runtime against transient mobile background/resume rejections
installGlobalStabilityGuards();

// Silently lock persistent local storage & wake-lock preference for offline reliability
bootstrapSilentDevicePermissions();

// Detect self-contained embedded Windows EXE mode (all UI tabs/buttons served from inside AMH-Accounting.exe)
const isEmbeddedExeMode = (() => {
  if (typeof window === 'undefined') return false;
  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get('embedded') === '1') {
      window.sessionStorage.setItem('amh_embedded_exe_v1', '1');
      return true;
    }
    return window.sessionStorage.getItem('amh_embedded_exe_v1') === '1';
  } catch {
    return false;
  }
})();

const isAuthBridgePage = (() => {
  if (typeof window === 'undefined') return false;
  try {
    if (window.location.pathname === '/desktop-auth') return true;
    return new URLSearchParams(window.location.search).get('authBridge') === '1';
  } catch {
    return false;
  }
})();

if (isEmbeddedExeMode && typeof window !== 'undefined') {
  // Keep lightweight heartbeat with embedded EXE local server so it stays alive while window is open
  // and exits cleanly shortly after the user closes the desktop app window.
  const pingEmbeddedServer = () => {
    void fetch('/__amh_heartbeat', { method: 'GET', cache: 'no-store' }).catch(() => {
      // Ignore transient errors
    });
  };
  pingEmbeddedServer();
  window.setInterval(pingEmbeddedServer, 5000);

  // Unregister any leftover Service Worker on localhost embedded origin so EXE binary always serves latest UI
  if ('serviceWorker' in navigator) {
    void navigator.serviceWorker
      .getRegistrations()
      .then((regs) => Promise.all(regs.map((r) => r.unregister())))
      .catch(() => {
        // Ignore
      });
  }
} else {
  // Purge all legacy UI shell caches so Android WebView & PWA immediately load the latest bundle
  if (typeof window !== 'undefined' && 'caches' in window) {
    void window.caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter(
              (key) =>
                /^amh-(?:embedded-ui-shell|static-assets)-v\d+$/i.test(key) &&
                key !== 'amh-embedded-ui-shell-v13' &&
                key !== 'amh-static-assets-v13'
            )
            .map((key) => window.caches.delete(key))
        )
      )
      .catch(() => {
        // Ignore cache API errors
      });
  }

  // Reload once cleanly when a newer Service Worker takes over control (never reload mid-OAuth auth bridge)
  if (!isAuthBridgePage && typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    let swRefreshing = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (swRefreshing) return;
      try {
        if (window.sessionStorage.getItem('amh_sw_reloaded_v2113') === '1') return;
        window.sessionStorage.setItem('amh_sw_reloaded_v2113', '1');
      } catch {
        // Ignore storage errors
      }
      swRefreshing = true;
      window.location.reload();
    });
  }

  // Register Service Worker immediately so all app bundles, fonts, and icons are cached for full offline operation
  registerSW({
    immediate: true,
    onRegisteredSW(_swUrl, registration) {
      if (registration) {
        void registration.update().catch(() => {
          // Offline or transient update check failure
        });
      }
    },
    onOfflineReady() {
      try {
        window.localStorage.setItem('amh_offline_ready_v1', '1');
      } catch {
        // Ignore storage errors
      }
    },
  });
}

createRoot(document.getElementById('root')!).render(<App />);
