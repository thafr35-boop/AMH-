import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';

function resolveAndAutoBumpVersion(isBuild: boolean): string {
  const metaPath = path.resolve(import.meta.dirname, 'version-meta.json');
  let base = '2.23';
  let build = 0;
  try {
    if (fs.existsSync(metaPath)) {
      const parsed = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
      if (typeof parsed.base === 'string' && /^\d+\.\d+$/.test(parsed.base)) {
        base = parsed.base;
      }
      if (typeof parsed.build === 'number' && Number.isFinite(parsed.build) && parsed.build >= 0) {
        build = Math.floor(parsed.build);
      }
    }
  } catch {
    // keep defaults
  }

  if (isBuild && process.env.AMH_AUTO_BUMP === '1') {
    build += 1;
    const nextVersion = `${base}.${build}`;
    try {
      fs.writeFileSync(
        metaPath,
        JSON.stringify(
          { base, build, version: nextVersion, updatedAt: new Date().toISOString() },
          null,
          2
        ) + '\n',
        'utf8'
      );
    } catch {
      // ignore write errors in read-only env
    }
    return nextVersion;
  }

  return `${base}.${build}`;
}

export default defineConfig(({command}) => {
  const liveVersion = resolveAndAutoBumpVersion(command === 'build');
  return {
    define: {
      __AMH_BUILD_VERSION__: JSON.stringify(liveVersion),
    },
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: [
          'icon.svg',
          'apple-touch-icon.png',
          'pwa-192x192.png',
          'pwa-512x512.png',
          'pwa-maskable-512x512.png',
          'sw-notify.js',
        ],
        manifest: {
          id: '/',
          name: 'AMH للمحاسبة — نظام الإلكترونيات والهواتف والصيانة',
          short_name: 'AMH محاسبة',
          description:
            'نظام AMH المتكامل للمحاسبة والمستودعات وإدارة محلات الإلكترونيات والهواتف الذكية وورش الصيانة وتتبع IMEI والتقسيط.',
          theme_color: '#0B0D11',
          background_color: '#0B0D11',
          display: 'standalone',
          orientation: 'any',
          dir: 'rtl',
          lang: 'ar',
          start_url: '/',
          scope: '/',
          icons: [
            {
              src: '/pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: '/pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          maximumFileSizeToCacheInBytes: 20 * 1024 * 1024,
          globPatterns: ['**/*.{js,css,html,ico,png,jpg,jpeg,webp,gif,svg,woff,woff2,ttf,mjs}'],
          globIgnores: ['assets/aistudio/**', 'downloads/**'],
          cleanupOutdatedCaches: true,
          clientsClaim: true,
          skipWaiting: true,
          importScripts: ['/sw-notify.js'],
          navigateFallback: '/index.html',
          navigateFallbackDenylist: [
            /^\/downloads\//,
            /^\/__\//,
            /^\/__amh_/,
            /^\/api\//,
            /^\/oauth-callback/,
            /^\/desktop-auth/,
          ],
          ignoreURLParametersMatching: [
            /^platform$/,
            /^autosync$/,
            /^embedded$/,
            /^source$/,
            /^v$/,
            /^app$/,
            /^tab$/,
            /^authBridge$/,
            /^mobile$/,
            /^desktop$/,
            /^returnOrigin$/,
            /^sid$/,
            /^prompt$/,
            /^localBridge$/,
            /^pkg$/,
          ],
          runtimeCaching: [
            {
              urlPattern: ({ sameOrigin, url }) =>
                sameOrigin && (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/src/assets/')),
              handler: 'CacheFirst',
              options: {
                cacheName: 'amh-static-assets-v13',
                expiration: {
                  maxEntries: 300,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: ({ sameOrigin, url }) =>
                sameOrigin &&
                !url.pathname.startsWith('/downloads/') &&
                !url.pathname.startsWith('/api/') &&
                !url.pathname.startsWith('/__amh_') &&
                !url.pathname.startsWith('/desktop-auth') &&
                !url.pathname.startsWith('/oauth-callback') &&
                !url.pathname.startsWith('/@vite/') &&
                !url.pathname.startsWith('/@react-refresh'),
              handler: 'StaleWhileRevalidate',
              options: {
                cacheName: 'amh-embedded-ui-shell-v13',
                expiration: {
                  maxEntries: 300,
                  maxAgeSeconds: 60 * 60 * 24 * 180,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'gstatic-fonts-cache',
                expiration: {
                  maxEntries: 20,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
          ],
        },
        devOptions: {
          enabled: false,
          type: 'module',
        },
      }),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(import.meta.dirname, 'dist');
          const srcAssets = path.resolve(import.meta.dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
          const strayChatUploads = path.resolve(distDir, 'assets/aistudio');
          if (fs.existsSync(strayChatUploads)) {
            fs.rmSync(strayChatUploads, {recursive: true, force: true});
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    build: {
      sourcemap: false,
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
