import { LATEST_APP_VERSION } from '../types/amh';

function computeAndroidVersionCode(semver: string): number {
  const [maj = 2, min = 8, pat = 0] = semver
    .replace(/^v/i, '')
    .split('.')
    .map((n) => parseInt(n, 10) || 0);
  return Math.max(1, maj * 10000 + min * 100 + pat);
}

const ENV_CLOUD_ORIGIN =
  typeof import.meta !== 'undefined' &&
  typeof import.meta.env?.VITE_AMH_CLOUD_ORIGIN === 'string'
    ? import.meta.env.VITE_AMH_CLOUD_ORIGIN.trim().replace(/\/+$/, '')
    : '';

export const PERMANENT_SHARED_APP_URL =
  ENV_CLOUD_ORIGIN && /^https:\/\//i.test(ENV_CLOUD_ORIGIN)
    ? ENV_CLOUD_ORIGIN
    : 'https://ais-pre-c7rzelhpabxm7rzgk4m4bd-25640570767.europe-west2.run.app';

export const AUTHORIZED_CLOUD_AUTH_BRIDGE_ORIGIN = PERMANENT_SHARED_APP_URL;

export const DEFAULT_DIRECT_APK_PATH = '/downloads/AMH-Accounting.apk';
export const DEFAULT_DIRECT_EXE_PATH = '/downloads/AMH-Accounting-Setup.exe';
export const DEFAULT_DIRECT_DEBT_APK_PATH = '/downloads/AMH-Debt-Collector.apk';

export function buildBuiltInDirectUrl(
  origin: string,
  platform: 'apk' | 'exe' | 'debt_apk'
): string {
  const cleanOrigin = (origin || PERMANENT_SHARED_APP_URL).replace(/\/+$/, '');
  const path =
    platform === 'apk'
      ? DEFAULT_DIRECT_APK_PATH
      : platform === 'debt_apk'
      ? DEFAULT_DIRECT_DEBT_APK_PATH
      : DEFAULT_DIRECT_EXE_PATH;
  return `${cleanOrigin}${path}`;
}

export interface PackageBuilderOptions {
  companyName: string;
  appVersion: string;
  targetUrl: string;
  companyPhone?: string;
}

/**
 * Returns the active live https origin (so direct APK/EXE links work immediately
 * without 404s before Share/Publish), falling back to the shared URL on localhost.
 */
export function getPreferredProductionUrl(): string {
  if (typeof window === 'undefined') return PERMANENT_SHARED_APP_URL;
  const origin = window.location.origin;
  if (
    origin.includes('localhost') ||
    origin.includes('127.0.0.1') ||
    origin.includes('ais-dev-')
  ) {
    return PERMANENT_SHARED_APP_URL;
  }
  return origin;
}

/**
 * Converts common cloud sharing URLs (Google Drive, Dropbox) into genuine
 * direct-download URLs so users can tap once to download .apk / .exe files.
 */
export function normalizeDirectDownloadUrl(rawUrl: string): {
  url: string;
  converted: boolean;
  provider: 'direct' | 'gdrive' | 'dropbox' | 'github' | 'other';
} {
  const trimmed = rawUrl.trim();
  if (!trimmed) return { url: '', converted: false, provider: 'direct' };

  // Google Drive: https://drive.google.com/file/d/FILE_ID/view?... -> direct uc download
  const gdriveFileMatch = trimmed.match(/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/);
  if (gdriveFileMatch?.[1]) {
    return {
      url: `https://drive.google.com/uc?export=download&id=${gdriveFileMatch[1]}`,
      converted: true,
      provider: 'gdrive',
    };
  }
  const gdriveOpenMatch = trimmed.match(/drive\.google\.com\/open\?id=([a-zA-Z0-9_-]+)/);
  if (gdriveOpenMatch?.[1]) {
    return {
      url: `https://drive.google.com/uc?export=download&id=${gdriveOpenMatch[1]}`,
      converted: true,
      provider: 'gdrive',
    };
  }

  // Dropbox: ?dl=0 -> ?dl=1
  if (trimmed.includes('dropbox.com/')) {
    let next = trimmed;
    if (next.includes('dl=0')) {
      next = next.replace('dl=0', 'dl=1');
    } else if (!next.includes('dl=1')) {
      next += next.includes('?') ? '&dl=1' : '?dl=1';
    }
    return {
      url: next,
      converted: next !== trimmed,
      provider: 'dropbox',
    };
  }

  if (trimmed.includes('github.com/') && trimmed.includes('/releases/')) {
    return { url: trimmed, converted: false, provider: 'github' };
  }

  if (/\.(apk|exe|msi|msix)(\?|$)/i.test(trimmed)) {
    return { url: trimmed, converted: false, provider: 'direct' };
  }

  return { url: trimmed, converted: false, provider: 'other' };
}

/**
 * Parses a GitHub repo slug (e.g. "user/amh-accounting" or "https://github.com/user/amh-accounting")
 * and returns the permanent direct-download Release URLs for AMH-Accounting.apk and AMH-Accounting-Setup.exe.
 */
export function buildGitHubReleaseDirectUrls(repoInput: string): {
  valid: boolean;
  slug: string;
  apkUrl: string;
  exeUrl: string;
  releasesPageUrl: string;
} {
  const cleaned = repoInput
    .trim()
    .replace(/^https?:\/\/(www\.)?github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '');

  const parts = cleaned.split('/').filter(Boolean);
  if (parts.length < 2) {
    return { valid: false, slug: '', apkUrl: '', exeUrl: '', releasesPageUrl: '' };
  }
  const slug = `${parts[0]}/${parts[1]}`;
  return {
    valid: true,
    slug,
    apkUrl: `https://github.com/${slug}/releases/latest/download/AMH-Accounting.apk`,
    exeUrl: `https://github.com/${slug}/releases/latest/download/AMH-Accounting-Setup.exe`,
    releasesPageUrl: `https://github.com/${slug}/releases`,
  };
}

/**
 * Returns Microsoft PWABuilder Report Card URL pre-loaded with this app's live URL,
 * enabling 1-click cloud packaging of a real signed Android .APK and Windows package.
 */
export function buildPwaBuilderUrl(targetUrl: string): string {
  const clean = (targetUrl || PERMANENT_SHARED_APP_URL).replace(/\/+$/, '');
  return `https://www.pwabuilder.com/reportcard?site=${encodeURIComponent(clean)}`;
}

async function fetchAppIconPngBytes(): Promise<ArrayBuffer | null> {
  try {
    const res = await fetch('/pwa-512x512.png');
    if (!res.ok) return null;
    return await res.arrayBuffer();
  } catch {
    return null;
  }
}

function triggerBlobDownload(filename: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.setAttribute('download', filename);
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    try {
      a.remove();
    } catch {
      // Ignore cleanup error
    }
    try {
      URL.revokeObjectURL(url);
    } catch {
      // Ignore cleanup error
    }
  }, 60_000);
}

interface EmbeddedShellAsset {
  relativePath: string;
  content: string | ArrayBuffer;
}

/**
 * Captures the live compiled UI shell (index.html + all bundled JS/CSS/icons/manifest)
 * directly from the running app origin so APK (www/) and EXE (app/) carry 100% of the
 * tabs, buttons, screens, and styles locally inside the binary while ONLY data is cloud-synced.
 */
async function captureEmbeddedAppShellAssets(): Promise<EmbeddedShellAsset[]> {
  if (typeof window === 'undefined') return [];
  const assets: EmbeddedShellAsset[] = [];
  const seen = new Set<string>();

  const addBinaryOrText = async (urlPath: string, asText = false): Promise<string | null> => {
    const cleanRel = urlPath.replace(/^\/+/, '').split('?')[0].split('#')[0];
    if (!cleanRel || seen.has(cleanRel)) return null;
    seen.add(cleanRel);
    try {
      const res = await fetch(`/${cleanRel}`, { cache: 'force-cache' });
      if (!res.ok) return null;
      if (asText) {
        const txt = await res.text();
        assets.push({ relativePath: cleanRel, content: txt });
        return txt;
      }
      const buf = await res.arrayBuffer();
      assets.push({ relativePath: cleanRel, content: buf });
      return null;
    } catch {
      return null;
    }
  };

  try {
    const indexRes = await fetch('/index.html', { cache: 'no-store' });
    if (!indexRes.ok) return [];
    const html = await indexRes.text();
    // Skip dev-mode Vite HTML (contains /@vite/client or /src/main.tsx) so CI/build script fetches production dist instead
    const isProductionHtml = !html.includes('/@vite/client') && !html.includes('/src/main.tsx');
    if (isProductionHtml) {
      seen.add('index.html');
      assets.push({ relativePath: 'index.html', content: html });

      // Discover all same-origin script, stylesheet, modulepreload, and icon paths in index.html
      const assetRefs = new Set<string>();
      const attrRegex = /(?:src|href)=["']([^"']+)["']/gi;
      let match: RegExpExecArray | null;
      while ((match = attrRegex.exec(html)) !== null) {
        const ref = match[1];
        if (
          ref &&
          !ref.startsWith('http://') &&
          !ref.startsWith('https://') &&
          !ref.startsWith('data:') &&
          !ref.startsWith('mailto:') &&
          !ref.startsWith('#')
        ) {
          assetRefs.add(ref.replace(/^\.\//, '/'));
        }
      }

      // Also include standard PWA icons & manifest
      [
        '/icon.svg',
        '/pwa-192x192.png',
        '/pwa-512x512.png',
        '/pwa-maskable-512x512.png',
        '/apple-touch-icon.png',
        '/manifest.webmanifest',
      ].forEach((p) => assetRefs.add(p));

      const refsArray = Array.from(assetRefs);
      for (const ref of refsArray) {
        const isCss = /\.css(\?|$)/i.test(ref);
        const cssText = await addBinaryOrText(ref, isCss);
        // Also capture any relative font/image url(...) referenced by bundled CSS
        if (cssText) {
          const urlRegex = /url\(["']?([^"')]+)["']?\)/gi;
          let cssMatch: RegExpExecArray | null;
          while ((cssMatch = urlRegex.exec(cssText)) !== null) {
            const inner = cssMatch[1];
            if (inner && inner.startsWith('/')) {
              await addBinaryOrText(inner, false);
            }
          }
        }
      }
    }
  } catch {
    // Fallback to fetch-embedded-ui.mjs during native build
  }

  return assets;
}

/**
 * Generates a zero-dependency Node.js script bundled inside APK/EXE builder ZIPs.
 * During CI or local build, if the local UI folder (app/ or www/) does not yet contain
 * the full compiled bundle, this script downloads the complete production UI assets
 * (HTML, JS, CSS, icons, manifest) into the local folder so the resulting APK/EXE
 * runs 100% of its tabs, buttons, screens, and permissions locally (cloud = data only).
 */
function buildFetchEmbeddedUiScript(safeBaseUrl: string, targetDir: string): string {
  return `import fs from 'fs';
import path from 'path';

const SOURCE_ORIGIN = ${JSON.stringify(safeBaseUrl)};
const OUT_DIR = path.resolve(${JSON.stringify(targetDir)});

async function downloadFile(relPath) {
  const clean = relPath.replace(/^\\/+/, '').split('?')[0].split('#')[0];
  if (!clean || clean.includes('..')) return null;
  const fullUrl = SOURCE_ORIGIN + '/' + clean;
  try {
    const res = await fetch(fullUrl);
    if (!res.ok) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    const dest = path.join(OUT_DIR, clean);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, buf);
    return buf;
  } catch {
    return null;
  }
}

async function run() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const existingIndex = path.join(OUT_DIR, 'index.html');
  if (fs.existsSync(existingIndex)) {
    const existingHtml = fs.readFileSync(existingIndex, 'utf8');
    if (existingHtml.includes('/assets/') && !existingHtml.includes('http-equiv="refresh"')) {
      console.log('[AMH] Embedded local UI bundle already present in ' + OUT_DIR);
      return;
    }
  }

  console.log('[AMH] Downloading embedded UI shell from ' + SOURCE_ORIGIN + ' into ' + OUT_DIR + '...');
  const indexRes = await fetch(SOURCE_ORIGIN + '/index.html');
  if (!indexRes.ok) {
    throw new Error('Failed to fetch index.html: HTTP ' + indexRes.status);
  }
  const html = await indexRes.text();
  if (html.includes('/@vite/client')) {
    console.warn('[AMH] Remote origin is in dev mode; keeping fallback shell.');
    return;
  }
  fs.writeFileSync(path.join(OUT_DIR, 'index.html'), html, 'utf8');

  const refs = new Set([
    '/icon.svg',
    '/pwa-192x192.png',
    '/pwa-512x512.png',
    '/pwa-maskable-512x512.png',
    '/apple-touch-icon.png',
    '/manifest.webmanifest',
  ]);
  const attrRegex = /(?:src|href)=["']([^"']+)["']/gi;
  let m;
  while ((m = attrRegex.exec(html)) !== null) {
    const ref = m[1];
    if (ref && !/^https?:|^data:|^mailto:|^#/i.test(ref)) {
      refs.add(ref.replace(/^\\.\\//, '/'));
    }
  }

  for (const ref of refs) {
    const buf = await downloadFile(ref);
    if (buf && /\\.css(\\?|$)/i.test(ref)) {
      const css = buf.toString('utf8');
      const urlRegex = /url\\(["']?([^"')]+)["']?\\)/gi;
      let cm;
      while ((cm = urlRegex.exec(css)) !== null) {
        if (cm[1] && cm[1].startsWith('/')) {
          await downloadFile(cm[1]);
        }
      }
    }
  }
  console.log('[AMH] Embedded UI bundle ready locally (' + refs.size + ' core assets). Cloud = Data only.');
}

run().catch((err) => {
  console.warn('[AMH] Embedded UI sync warning:', err?.message || err);
});
`;
}

function buildDesktopFiles(opts: PackageBuilderOptions) {
  const safeBase = (opts.targetUrl || PERMANENT_SHARED_APP_URL).replace(/\/+$/, '');
  const launchUrl = `${safeBase}/?platform=exe&autosync=1`;
  const safeVersion = /^\d+\.\d+\.\d+$/.test((opts.appVersion || '').trim())
    ? opts.appVersion.trim()
    : LATEST_APP_VERSION;
  const appTitle = opts.companyName?.trim() || 'AMH للمحاسبة';

  const packageJson = {
    name: 'amh-accounting-desktop',
    productName: 'AMH Accounting',
    version: safeVersion,
    description: `${appTitle} - نظام المحاسبة والمخزون وإدارة الهواتف (واجهة وأذونات مدمجة بالكامل + بيانات سحابية)`,
    main: 'main.js',
    scripts: {
      'bundle:ui': 'node fetch-embedded-ui.mjs',
      start: 'electron .',
      dist: 'node fetch-embedded-ui.mjs && electron-builder --win nsis portable',
    },
    build: {
      appId: 'com.amh.accounting.desktop',
      productName: 'AMH Accounting',
      files: ['main.js', 'app/**/*', 'build/**/*'],
      directories: {
        output: 'dist',
        buildResources: 'build',
      },
      win: {
        icon: 'build/icon.png',
        target: [
          { target: 'nsis', arch: ['x64'] },
          { target: 'portable', arch: ['x64'] },
        ],
      },
      nsis: {
        oneClick: false,
        allowToChangeInstallationDirectory: true,
        createDesktopShortcut: true,
        createStartMenuShortcut: true,
        shortcutName: 'AMH Accounting',
        artifactName: 'AMH-Accounting-Setup.exe',
      },
      portable: {
        artifactName: 'AMH-Accounting-Portable.exe',
      },
    },
    devDependencies: {
      electron: '^33.2.0',
      'electron-builder': '^25.1.8',
    },
  };

  const fetchUiScript = buildFetchEmbeddedUiScript(safeBase, 'app');

  const mainJs = `const { app, BrowserWindow, shell, Menu, session } = require('electron');
const http = require('http');
const fs = require('fs');
const path = require('path');

const REMOTE_FALLBACK_URL = ${JSON.stringify(launchUrl)};
const APP_TITLE = ${JSON.stringify(appTitle)};
const EMBEDDED_UI_DIR = path.join(__dirname, 'app');
const PREFERRED_LOCAL_PORT = 45731;

let mainWindow = null;
let localUiServer = null;
let localUiOrigin = null;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
};

function hasEmbeddedLocalUi() {
  try {
    const indexPath = path.join(EMBEDDED_UI_DIR, 'index.html');
    if (!fs.existsSync(indexPath)) return false;
    const html = fs.readFileSync(indexPath, 'utf8');
    return !html.includes('http-equiv="refresh"');
  } catch {
    return false;
  }
}

function startEmbeddedUiServer() {
  return new Promise((resolve) => {
    if (!hasEmbeddedLocalUi()) {
      resolve(null);
      return;
    }
    const server = http.createServer((req, res) => {
      const reqUrl = (req.url || '/').split('?')[0].split('#')[0];
      if (reqUrl.startsWith('/api/')) {
        res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: 'API is served by cloud host' }));
        return;
      }
      let relPath = decodeURIComponent(reqUrl).replace(/^\\/+/, '');
      if (!relPath) relPath = 'index.html';

      let targetPath = path.resolve(EMBEDDED_UI_DIR, relPath);
      if (!targetPath.startsWith(EMBEDDED_UI_DIR) || !fs.existsSync(targetPath) || fs.statSync(targetPath).isDirectory()) {
        targetPath = path.join(EMBEDDED_UI_DIR, 'index.html');
      }

      const ext = path.extname(targetPath).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=31536000, immutable',
      });
      fs.createReadStream(targetPath).pipe(res);
    });

    server.on('error', () => {
      // Fallback to any free local loopback port if preferred port is occupied
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        localUiServer = server;
        localUiOrigin = 'http://localhost:' + addr.port;
        resolve(localUiOrigin);
      });
    });

    server.listen(PREFERRED_LOCAL_PORT, '127.0.0.1', () => {
      localUiServer = server;
      localUiOrigin = 'http://localhost:' + PREFERRED_LOCAL_PORT;
      resolve(localUiOrigin);
    });
  });
}

// Single-instance lock: clicking desktop icon restores the exact running window & screen
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

async function createWindow() {
  const appSession = session.fromPartition('persist:amh-accounting');

  // Automatically grant all required device permissions inside the EXE itself
  const ALLOWED_PERMISSIONS = new Set([
    'media',
    'mediaKeySystem',
    'notifications',
    'clipboard-read',
    'clipboard-sanitized-write',
    'fullscreen',
    'openExternal',
    'fileSystem',
    'screen-wake-lock',
    'geolocation',
  ]);
  appSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    callback(ALLOWED_PERMISSIONS.has(permission));
  });
  appSession.setPermissionCheckHandler((_webContents, permission) => {
    return ALLOWED_PERMISSIONS.has(permission);
  });

  const embeddedOrigin = localUiOrigin || (await startEmbeddedUiServer());
  const startUrl = embeddedOrigin
    ? embeddedOrigin + '/?platform=exe&autosync=1'
    : REMOTE_FALLBACK_URL;

  mainWindow = new BrowserWindow({
    width: 1366,
    height: 860,
    minWidth: 1024,
    minHeight: 680,
    title: APP_TITLE,
    icon: path.join(__dirname, 'build', 'icon.png'),
    backgroundColor: '#f8fafc',
    autoHideMenuBar: true,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      backgroundThrottling: false,
      partition: 'persist:amh-accounting',
    },
  });

  mainWindow.maximize();
  mainWindow.loadURL(startUrl);

  // Allow Google Sign-In and Cloud Auth Bridge navigation; open WhatsApp and external downloads in system browser
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (
      url.includes('accounts.google.com') ||
      url.includes('firebaseapp.com') ||
      url.includes('googleapis.com') ||
      url.includes('authBridge=1') ||
      url.includes('.run.app')
    ) {
      return { action: 'allow' };
    }
    shell.openExternal(url);
    return { action: 'deny' };
  });

  const menu = Menu.buildFromTemplate([
    {
      label: 'AMH',
      submenu: [
        { label: 'تحديث النظام', accelerator: 'F5', click: () => mainWindow.reload() },
        { label: 'طباعة', accelerator: 'CmdOrCtrl+P', click: () => mainWindow.webContents.print() },
        { type: 'separator' },
        { label: 'خروج', accelerator: 'Alt+F4', click: () => app.quit() },
      ],
    },
  ]);
  Menu.setApplicationMenu(menu);
}

app.whenReady().then(() => {
  void createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) void createWindow();
  });
});

app.on('before-quit', () => {
  if (localUiServer) {
    try {
      localUiServer.close();
    } catch {
      // Ignore close error
    }
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
`;

  const buildBat = [
    '@echo off',
    'chcp 65001 >nul',
    'title AMH Accounting - Build Native Embedded Windows EXE',
    'echo ==========================================================',
    'echo   Building Native Windows EXE (Embedded UI + Cloud Data)',
    'echo ==========================================================',
    'where node >nul 2>nul',
    'if %errorlevel% neq 0 (',
    '  echo [ERROR] Node.js is required once to compile the EXE.',
    '  echo Download Node.js LTS from: https://nodejs.org',
    '  pause',
    '  exit /b 1',
    ')',
    'echo [1/3] Installing Electron and Electron Builder...',
    'call npm install',
    'if %errorlevel% neq 0 (',
    '  echo [ERROR] npm install failed.',
    '  pause',
    '  exit /b 1',
    ')',
    'echo [2/3] Ensuring full local UI tabs, buttons & icons are embedded inside app/ ...',
    'call node fetch-embedded-ui.mjs',
    'echo [3/3] Compiling AMH-Accounting-Setup.exe and AMH-Accounting-Portable.exe...',
    'call npm run dist',
    'if %errorlevel% neq 0 (',
    '  echo [ERROR] EXE build failed.',
    '  pause',
    '  exit /b 1',
    ')',
    'echo.',
    'echo [SUCCESS] Your native .EXE installers (100%% embedded UI + Cloud Data) are ready in "dist":',
    'echo   - dist\\AMH-Accounting-Setup.exe',
    'echo   - dist\\AMH-Accounting-Portable.exe',
    'explorer dist',
    'pause',
    '',
  ].join('\r\n');

  return { safeVersion, launchUrl, appTitle, packageJson, mainJs, fetchUiScript, buildBat };
}

function buildAndroidFiles(opts: PackageBuilderOptions) {
  const safeBase = (opts.targetUrl || PERMANENT_SHARED_APP_URL).replace(/\/+$/, '');
  const launchUrl = `${safeBase}/?platform=apk&autosync=1`;
  const host = (() => {
    try {
      return new URL(safeBase).host;
    } catch {
      return 'ais-pre-c7rzelhpabxm7rzgk4m4bd-25640570767.europe-west2.run.app';
    }
  })();
  const safeVersion = /^\d+\.\d+\.\d+$/.test((opts.appVersion || '').trim())
    ? opts.appVersion.trim()
    : LATEST_APP_VERSION;
  const androidVersionCode = computeAndroidVersionCode(safeVersion);
  const appTitle = opts.companyName?.trim() || 'AMH للمحاسبة';

  const packageJson = {
    name: 'amh-accounting-android',
    version: safeVersion,
    description: `${appTitle} - Native Android APK with 100% Embedded Local UI, Permissions & Cloud-Only Data`,
    scripts: {
      'bundle:ui': 'node fetch-embedded-ui.mjs',
      'add:android': 'npx cap add android',
      'sync:android': 'node fetch-embedded-ui.mjs && npx cap sync android',
      'open:android': 'npx cap open android',
    },
    dependencies: {
      '@capacitor/android': '^6.2.0',
      '@capacitor/core': '^6.2.0',
    },
    devDependencies: {
      '@capacitor/cli': '^6.2.0',
    },
  };

  // Serve ALL UI screens, tabs, buttons, and icons 100% LOCALLY from inside the APK's www/ folder.
  // Only Firebase Auth & Firestore business data talk to the cloud!
  const capacitorConfig = {
    appId: 'com.amh.accounting',
    appName: appTitle,
    webDir: 'www',
    server: {
      androidScheme: 'https',
      hostname: 'localhost',
      cleartext: false,
      allowNavigation: [
        '*.google.com',
        '*.firebaseapp.com',
        '*.googleapis.com',
        '*.gstatic.com',
        'wa.me',
        'api.whatsapp.com',
      ],
    },
    android: {
      allowMixedContent: false,
      captureInput: true,
      webContentsDebuggingEnabled: false,
    },
  };

  const twaManifest = {
    packageId: 'com.amh.accounting',
    host,
    name: appTitle,
    launcherName: 'AMH محاسبة',
    display: 'standalone',
    themeColor: '#0369A1',
    navigationColor: '#0F172A',
    backgroundColor: '#F8FAFC',
    enableNotifications: true,
    startUrl: '/?platform=apk&autosync=1',
    iconUrl: `${safeBase}/pwa-512x512.png`,
    maskableIconUrl: `${safeBase}/pwa-maskable-512x512.png`,
    webManifestUrl: `${safeBase}/manifest.webmanifest`,
    appVersionName: safeVersion,
    appVersionCode: androidVersionCode,
  };

  const fallbackHtml = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${appTitle}</title>
  <meta http-equiv="refresh" content="0;url=${launchUrl}" />
</head>
<body style="font-family:sans-serif;text-align:center;padding:40px;background:#f8fafc;color:#0f172a">
  <h2>جارٍ تشغيل ${appTitle}...</h2>
  <p><a href="${launchUrl}">اضغط هنا للمتابعة</a></p>
</body>
</html>`;

  const fetchUiScript = buildFetchEmbeddedUiScript(safeBase, 'www');

  // Patches BOTH AndroidManifest.xml AND MainActivity.java so permissions & WebView grants are built directly into the APK
  const patchAndroidManifestJs = `import fs from 'fs';
import path from 'path';

const manifestPath = path.resolve('android/app/src/main/AndroidManifest.xml');
if (!fs.existsSync(manifestPath)) {
  console.log('[AMH] AndroidManifest.xml not found yet, skipping patch.');
  process.exit(0);
}

let xml = fs.readFileSync(manifestPath, 'utf8');

const requiredPermissions = [
  '<uses-permission android:name="android.permission.INTERNET" />',
  '<uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />',
  '<uses-permission android:name="android.permission.CAMERA" />',
  '<uses-permission android:name="android.permission.SEND_SMS" />',
  '<uses-permission android:name="android.permission.READ_PHONE_STATE" />',
  '<uses-permission android:name="android.permission.RECEIVE_BOOT_COMPLETED" />',
  '<uses-permission android:name="android.permission.SCHEDULE_EXACT_ALARM" />',
  '<uses-permission android:name="android.permission.POST_NOTIFICATIONS" />',
  '<uses-permission android:name="android.permission.VIBRATE" />',
  '<uses-permission android:name="android.permission.WAKE_LOCK" />',
  '<uses-permission android:name="android.permission.READ_EXTERNAL_STORAGE" android:maxSdkVersion="32" />',
  '<uses-permission android:name="android.permission.WRITE_EXTERNAL_STORAGE" android:maxSdkVersion="32" />',
  '<uses-permission android:name="android.permission.READ_MEDIA_IMAGES" />',
  '<uses-feature android:name="android.hardware.camera" android:required="false" />',
  '<uses-feature android:name="android.hardware.camera.autofocus" android:required="false" />',
  '<uses-feature android:name="android.hardware.telephony" android:required="false" />',
];

const missing = requiredPermissions.filter((line) => {
  const m = line.match(/android:name="([^"]+)"/);
  return m ? !xml.includes(m[1]) : false;
});

if (missing.length > 0) {
  xml = xml.replace('<application', missing.join('\\n    ') + '\\n\\n    <application');
}

// Keep exact screen alive on exit/return & rotation (never restart activity from scratch)
if (xml.includes('android:launchMode=')) {
  xml = xml.replace(/android:launchMode="[^"]*"/, 'android:launchMode="singleTask"');
} else {
  xml = xml.replace('<activity', '<activity android:launchMode="singleTask"');
}

if (!xml.includes('android:alwaysRetainTaskState=')) {
  xml = xml.replace('<activity', '<activity android:alwaysRetainTaskState="true"');
}

// Add amh://auth deep-link intent filter so Chrome Google Sign-In Bridge returns directly to the APK
if (!xml.includes('android:scheme="amh"')) {
  const authIntentFilter = \`
            <intent-filter>
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="amh" android:host="auth" />
            </intent-filter>\`;
  xml = xml.replace('</activity>', authIntentFilter + '\\n        </activity>');
}

fs.writeFileSync(manifestPath, xml, 'utf8');
console.log('[AMH] AndroidManifest.xml patched with SEND_SMS, READ_PHONE_STATE, amh://auth deep-link & singleTask resume.');

// Sync Android APK versionCode & versionName inside android/app/build.gradle so upgrades install cleanly
const gradlePath = path.resolve('android/app/build.gradle');
if (fs.existsSync(gradlePath)) {
  let gradle = fs.readFileSync(gradlePath, 'utf8');
  gradle = gradle.replace(/versionCode\\s+\\d+/, 'versionCode ${androidVersionCode}');
  gradle = gradle.replace(/versionName\\s+"[^"]*"/, 'versionName "${safeVersion}"');
  fs.writeFileSync(gradlePath, gradle, 'utf8');
  console.log('[AMH] build.gradle updated to versionName ${safeVersion} (versionCode ${androidVersionCode}).');
}

// Also patch MainActivity.java to expose Native SIM SMS Bridge (AMHNativeSms) & runtime permissions
const mainActivityPath = path.resolve('android/app/src/main/java/com/amh/accounting/MainActivity.java');
if (fs.existsSync(mainActivityPath)) {
  const nativeMainActivity = \`package com.amh.accounting;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.ActivityNotFoundException;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.BitmapFactory;
import android.media.AudioAttributes;
import android.media.MediaScannerConnection;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.telephony.SmsManager;
import android.telephony.SubscriptionInfo;
import android.telephony.SubscriptionManager;
import android.util.Base64;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.widget.Toast;
import org.json.JSONObject;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.core.app.ActivityCompat;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;
import com.getcapacitor.BridgeWebViewClient;
import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

public class MainActivity extends BridgeActivity {
    private static final int AMH_PERMISSION_REQ_CODE = 4573;
    private ValueCallback<Uri[]> mFilePathCallback;
    private ActivityResultLauncher<Intent> mFileChooserLauncher;

    public class NativeSmsBridge {
        @JavascriptInterface
        public boolean openExternalAuthUrl(String url) {
            if (url == null || !url.startsWith("https://")) return false;
            try {
                Intent browserIntent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
                browserIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(browserIntent);
                return true;
            } catch (Exception ex) {
                return false;
            }
        }

        @JavascriptInterface
        public boolean isReady() {
            return ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.SEND_SMS) == PackageManager.PERMISSION_GRANTED;
        }

        @JavascriptInterface
        public boolean requestSmsPermission() {
            final List<String> perms = new ArrayList<>();
            if (ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.SEND_SMS) != PackageManager.PERMISSION_GRANTED) {
                perms.add(Manifest.permission.SEND_SMS);
            }
            if (ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.READ_PHONE_STATE) != PackageManager.PERMISSION_GRANTED) {
                perms.add(Manifest.permission.READ_PHONE_STATE);
            }
            if (!perms.isEmpty()) {
                runOnUiThread(() -> ActivityCompat.requestPermissions(MainActivity.this, perms.toArray(new String[0]), AMH_PERMISSION_REQ_CODE));
                return false;
            }
            return true;
        }

        @JavascriptInterface
        public String getActiveSimsJson() {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.LOLLIPOP_MR1) return "[]";
            if (ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.READ_PHONE_STATE) != PackageManager.PERMISSION_GRANTED) {
                return "[]";
            }
            try {
                SubscriptionManager sm = (SubscriptionManager) getSystemService(Context.TELEPHONY_SUBSCRIPTION_SERVICE);
                if (sm == null) return "[]";
                List<SubscriptionInfo> list = sm.getActiveSubscriptionInfoList();
                if (list == null || list.isEmpty()) return "[]";
                StringBuilder sb = new StringBuilder("[");
                for (int i = 0; i < list.size(); i++) {
                    SubscriptionInfo info = list.get(i);
                    if (i > 0) sb.append(",");
                    String name = info.getDisplayName() != null ? info.getDisplayName().toString().replace("\\"", "'") : ("SIM " + (info.getSimSlotIndex() + 1));
                    sb.append("{\\"slot\\":").append(info.getSimSlotIndex())
                      .append(",\\"subId\\":").append(info.getSubscriptionId())
                      .append(",\\"name\\":\\"").append(name).append("\\"}");
                }
                sb.append("]");
                return sb.toString();
            } catch (Exception ignored) {
                return "[]";
            }
        }

        @JavascriptInterface
        public boolean sendSms(String phone, String message) {
            return sendSmsWithSim(phone, message, -1);
        }

        @JavascriptInterface
        public boolean sendSmsWithSim(String phone, String message, int simSlot) {
            if (phone == null || phone.trim().isEmpty() || message == null || message.trim().isEmpty()) {
                return false;
            }
            if (ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.SEND_SMS) != PackageManager.PERMISSION_GRANTED) {
                requestSmsPermission();
                return false;
            }
            try {
                SmsManager smsManager = resolveSmsManager(simSlot);
                if (smsManager == null) return false;
                String dest = phone.trim();
                ArrayList<String> parts = smsManager.divideMessage(message);
                if (parts != null && parts.size() > 1) {
                    smsManager.sendMultipartTextMessage(dest, null, parts, null, null);
                } else {
                    smsManager.sendTextMessage(dest, null, message, null, null);
                }
                return true;
            } catch (Exception ex) {
                return false;
            }
        }

        private SmsManager resolveSmsManager(int simSlot) {
            SmsManager defaultMgr = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
                    ? getSystemService(SmsManager.class)
                    : SmsManager.getDefault();
            if (simSlot < 0 || Build.VERSION.SDK_INT < Build.VERSION_CODES.LOLLIPOP_MR1) {
                return defaultMgr;
            }
            if (ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.READ_PHONE_STATE) != PackageManager.PERMISSION_GRANTED) {
                return defaultMgr;
            }
            try {
                SubscriptionManager sm = (SubscriptionManager) getSystemService(Context.TELEPHONY_SUBSCRIPTION_SERVICE);
                if (sm == null) return defaultMgr;
                List<SubscriptionInfo> list = sm.getActiveSubscriptionInfoList();
                if (list == null || list.isEmpty()) return defaultMgr;
                SubscriptionInfo matched = null;
                for (SubscriptionInfo info : list) {
                    if (info.getSimSlotIndex() == simSlot) {
                        matched = info;
                        break;
                    }
                }
                if (matched == null && simSlot < list.size()) {
                    matched = list.get(simSlot);
                }
                if (matched != null) {
                    int subId = matched.getSubscriptionId();
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && defaultMgr != null) {
                        return defaultMgr.createForSubscriptionId(subId);
                    }
                    return SmsManager.getSmsManagerForSubscriptionId(subId);
                }
            } catch (Exception ignored) {
                // fallback to default SIM
            }
            return defaultMgr;
        }
    }

    public class NativeNotifyBridge {
        private static final String CHANNEL_ID = "amh_call_reminders";
        private static final String CHANNEL_NAME = "تذكيرات المكالمات والديون";

        public void ensureCallReminderChannel() {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm == null) return;
                if (nm.getNotificationChannel(CHANNEL_ID) == null) {
                    NotificationChannel channel = new NotificationChannel(
                        CHANNEL_ID,
                        CHANNEL_NAME,
                        NotificationManager.IMPORTANCE_HIGH
                    );
                    channel.setDescription("تذكيرات المكالمات والمتابعات والديون مع صوت واهتزاز");
                    channel.enableLights(true);
                    channel.enableVibration(true);
                    channel.setShowBadge(true);
                    channel.setVibrationPattern(new long[]{0L, 250L, 120L, 250L, 120L, 300L});
                    channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
                    Uri soundUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
                    if (soundUri != null) {
                        AudioAttributes attrs = new AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_NOTIFICATION_COMMUNICATION_INSTANT)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                            .build();
                        channel.setSound(soundUri, attrs);
                    }
                    nm.createNotificationChannel(channel);
                }
            }
        }

        @JavascriptInterface
        public boolean hasPermission() {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                return ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.POST_NOTIFICATIONS)
                    == PackageManager.PERMISSION_GRANTED;
            }
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            return nm == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.N || nm.areNotificationsEnabled();
        }

        @JavascriptInterface
        public boolean requestPermission() {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                if (ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.POST_NOTIFICATIONS)
                    == PackageManager.PERMISSION_GRANTED) {
                    ensureCallReminderChannel();
                    return true;
                }
                runOnUiThread(() -> {
                    try {
                        ActivityCompat.requestPermissions(
                            MainActivity.this,
                            new String[]{Manifest.permission.POST_NOTIFICATIONS},
                            AMH_PERMISSION_REQ_CODE
                        );
                    } catch (Exception ignored) {
                        // ignore permission dialog failure
                    }
                });
                return false;
            }
            ensureCallReminderChannel();
            return true;
        }

        private boolean postSystemNotification(int notifId, String title, String body, String phone, boolean isCall) {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                    ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.POST_NOTIFICATIONS)
                        != PackageManager.PERMISSION_GRANTED) {
                    requestPermission();
                    return false;
                }
                ensureCallReminderChannel();
                NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm == null) return false;

                Intent launchIntent = new Intent(MainActivity.this, MainActivity.class);
                launchIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
                if (phone != null && !phone.trim().isEmpty()) {
                    launchIntent.putExtra("amh_reminder_phone", phone.trim());
                }
                int piFlags = PendingIntent.FLAG_UPDATE_CURRENT;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    piFlags |= PendingIntent.FLAG_IMMUTABLE;
                }
                PendingIntent openAppIntent = PendingIntent.getActivity(
                    MainActivity.this,
                    Math.abs(notifId),
                    launchIntent,
                    piFlags
                );

                String safeTitle = (title != null && !title.trim().isEmpty()) ? title.trim() : "AMH — تذكير";
                String safeBody = (body != null && !body.trim().isEmpty()) ? body.trim() : safeTitle;
                Uri soundUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);

                int smallIconRes = getResources().getIdentifier("ic_stat_amh", "drawable", getPackageName());
                if (smallIconRes == 0) smallIconRes = getApplicationInfo().icon;
                if (smallIconRes == 0) smallIconRes = android.R.drawable.stat_notify_more;

                NotificationCompat.Builder builder = new NotificationCompat.Builder(MainActivity.this, CHANNEL_ID)
                    .setSmallIcon(smallIconRes)
                    .setColor(0xFFD9B23B)
                    .setContentTitle(safeTitle)
                    .setContentText(safeBody)
                    .setStyle(new NotificationCompat.BigTextStyle().bigText(safeBody))
                    .setPriority(isCall ? NotificationCompat.PRIORITY_MAX : NotificationCompat.PRIORITY_HIGH)
                    .setCategory(isCall ? NotificationCompat.CATEGORY_CALL : NotificationCompat.CATEGORY_REMINDER)
                    .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                    .setDefaults(NotificationCompat.DEFAULT_ALL)
                    .setVibrate(new long[]{0L, 250L, 120L, 250L, 120L, 300L})
                    .setAutoCancel(true)
                    .setOnlyAlertOnce(false)
                    .setNumber(1)
                    .setContentIntent(openAppIntent);

                try {
                    if (getApplicationInfo().icon != 0) {
                        builder.setLargeIcon(BitmapFactory.decodeResource(getResources(), getApplicationInfo().icon));
                    }
                } catch (Exception ignored) {
                    // ignore adaptive icon decode error
                }

                if (soundUri != null) {
                    builder.setSound(soundUri);
                }

                String cleanPhone = phone != null ? phone.replaceAll("[^0-9+]", "") : "";
                if (!cleanPhone.isEmpty()) {
                    Intent dialIntent = new Intent(Intent.ACTION_DIAL, Uri.parse("tel:" + cleanPhone));
                    dialIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    PendingIntent dialPending = PendingIntent.getActivity(
                        MainActivity.this,
                        Math.abs(notifId) + 1000,
                        dialIntent,
                        piFlags
                    );
                    builder.addAction(android.R.drawable.ic_menu_call, "اتصال الآن", dialPending);
                }

                nm.notify(notifId, builder.build());
                return true;
            } catch (Exception ex) {
                return false;
            }
        }

        @JavascriptInterface
        public boolean showCallReminder(String id, String title, String body, String phone) {
            int notifId = (id != null && !id.trim().isEmpty())
                ? Math.abs(id.trim().hashCode())
                : (int) (System.currentTimeMillis() & 0x7fffffff);
            return postSystemNotification(notifId, title, body, phone, true);
        }

        @JavascriptInterface
        public boolean showNotification(String title, String body, String tag) {
            int notifId = (tag != null && !tag.trim().isEmpty())
                ? Math.abs(tag.trim().hashCode())
                : (int) (System.currentTimeMillis() & 0x7fffffff);
            return postSystemNotification(notifId, title, body, "", false);
        }
    }

    public class NativeFileBridge {
        private String sanitizeName(String raw) {
            if (raw == null || raw.trim().isEmpty()) {
                return "AMH-Export.csv";
            }
            StringBuilder sb = new StringBuilder();
            String trimmed = raw.trim();
            for (int i = 0; i < trimmed.length(); i++) {
                char ch = trimmed.charAt(i);
                if (ch < 32 || ch == '/' || ch == 92 || ch == ':' || ch == '*' || ch == '?' || ch == '"' || ch == '<' || ch == '>' || ch == '|') {
                    sb.append('_');
                } else {
                    sb.append(ch);
                }
            }
            String cleaned = sb.toString().trim();
            return cleaned.isEmpty() ? "AMH-Export.csv" : cleaned;
        }

        private String normalizeMime(String mimeType) {
            if (mimeType == null || mimeType.trim().isEmpty()) {
                return "application/octet-stream";
            }
            String base = mimeType.split(";")[0].trim().toLowerCase();
            return base.isEmpty() ? "application/octet-stream" : base;
        }

        private String withTimestampSuffix(String safeName) {
            int dot = safeName.lastIndexOf('.');
            String stamp = "_" + (System.currentTimeMillis() % 100000);
            if (dot > 0) {
                return safeName.substring(0, dot) + stamp + safeName.substring(dot);
            }
            return safeName + stamp;
        }

        private boolean writeViaMediaStore(Uri collectionUri, String relativeDir, String displayName, String mime, byte[] bytes) {
            try {
                ContentValues values = new ContentValues();
                values.put(MediaStore.MediaColumns.DISPLAY_NAME, displayName);
                values.put(MediaStore.MediaColumns.MIME_TYPE, mime);
                values.put(MediaStore.MediaColumns.RELATIVE_PATH, relativeDir);
                values.put(MediaStore.MediaColumns.IS_PENDING, 1);
                ContentResolver resolver = getContentResolver();
                Uri uri = resolver.insert(collectionUri, values);
                if (uri == null) return false;
                try (OutputStream out = resolver.openOutputStream(uri)) {
                    if (out == null) {
                        resolver.delete(uri, null, null);
                        return false;
                    }
                    out.write(bytes);
                    out.flush();
                }
                ContentValues done = new ContentValues();
                done.put(MediaStore.MediaColumns.IS_PENDING, 0);
                resolver.update(uri, done, null, null);
                return true;
            } catch (Exception ignored) {
                return false;
            }
        }

        private boolean writeBytesToDownloads(String fileName, String mimeType, byte[] bytes) {
            String safeName = sanitizeName(fileName);
            String cleanMime = normalizeMime(mimeType);
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    List<String> mimes = new ArrayList<>();
                    mimes.add(cleanMime);
                    if ("text/csv".equals(cleanMime)) {
                        mimes.add("text/comma-separated-values");
                        mimes.add("text/plain");
                    }
                    mimes.add("application/octet-stream");

                    String dlDir = Environment.DIRECTORY_DOWNLOADS + "/AMH";
                    String docDir = Environment.DIRECTORY_DOCUMENTS + "/AMH";
                    String savedName = safeName;
                    boolean ok = false;
                    for (String m : mimes) {
                        if (writeViaMediaStore(MediaStore.Downloads.EXTERNAL_CONTENT_URI, dlDir, safeName, m, bytes)) {
                            ok = true;
                            break;
                        }
                        String uniqueName = withTimestampSuffix(safeName);
                        if (writeViaMediaStore(MediaStore.Downloads.EXTERNAL_CONTENT_URI, dlDir, uniqueName, m, bytes)) {
                            savedName = uniqueName;
                            ok = true;
                            break;
                        }
                    }
                    if (!ok) {
                        for (String m : mimes) {
                            if (writeViaMediaStore(MediaStore.Files.getContentUri("external"), docDir, safeName, m, bytes)) {
                                ok = true;
                                break;
                            }
                        }
                    }
                    if (!ok) return false;
                    final String toastName = savedName;
                    runOnUiThread(() -> Toast.makeText(MainActivity.this, "تم حفظ الملف في التنزيلات/AMH: " + toastName, Toast.LENGTH_LONG).show());
                    return true;
                } else {
                    File dir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "AMH");
                    if (!dir.exists()) dir.mkdirs();
                    File target = new File(dir, safeName);
                    if (target.exists()) {
                        target = new File(dir, withTimestampSuffix(safeName));
                    }
                    try (FileOutputStream fos = new FileOutputStream(target)) {
                        fos.write(bytes);
                        fos.flush();
                    }
                    MediaScannerConnection.scanFile(MainActivity.this, new String[]{target.getAbsolutePath()}, new String[]{cleanMime}, null);
                    final String toastName = target.getName();
                    runOnUiThread(() -> Toast.makeText(MainActivity.this, "تم حفظ الملف في التنزيلات/AMH: " + toastName, Toast.LENGTH_LONG).show());
                    return true;
                }
            } catch (Exception ex) {
                return false;
            }
        }

        @JavascriptInterface
        public boolean saveFile(String fileName, String mimeType, String content) {
            if (content == null) return false;
            return writeBytesToDownloads(fileName, mimeType, content.getBytes(StandardCharsets.UTF_8));
        }

        @JavascriptInterface
        public boolean saveBase64File(String fileName, String mimeType, String base64Data) {
            if (base64Data == null || base64Data.trim().isEmpty()) return false;
            try {
                String clean = base64Data.contains(",") ? base64Data.substring(base64Data.indexOf(",") + 1) : base64Data;
                byte[] decoded = Base64.decode(clean, Base64.DEFAULT);
                return writeBytesToDownloads(fileName, mimeType, decoded);
            } catch (Exception ex) {
                return false;
            }
        }
    }

    private void configureWebViewForAuth(WebView webView) {
        WebSettings settings = webView.getSettings();
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setJavaScriptCanOpenWindowsAutomatically(true);
        settings.setSupportMultipleWindows(false);
        String ua = settings.getUserAgentString();
        if (ua != null) {
            settings.setUserAgentString(ua.replace("; wv)", ")").replace("Version/4.0 ", ""));
        }
        CookieManager cookieManager = CookieManager.getInstance();
        cookieManager.setAcceptCookie(true);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            cookieManager.setAcceptThirdPartyCookies(webView, true);
        }
    }

    private void forwardAuthIntentToWebView(Intent intent) {
        if (intent == null || intent.getData() == null || this.bridge == null || this.bridge.getWebView() == null) {
            return;
        }
        Uri data = intent.getData();
        if ("amh".equals(data.getScheme()) && "auth".equals(data.getHost())) {
            final String fragment = data.getFragment();
            if (fragment != null && (fragment.contains("amh_id_token=") || fragment.contains("amh_access_token="))) {
                runOnUiThread(() -> {
                    WebView wv = this.bridge.getWebView();
                    if (wv != null) {
                        wv.loadUrl("https://localhost/?platform=apk&autosync=1#" + fragment);
                    }
                });
            }
        }
    }

    private boolean handleExternalSchemeUri(String url) {
        if (url == null || url.trim().isEmpty()) return false;
        String lower = url.trim().toLowerCase();
        if (lower.startsWith("http://localhost") || lower.startsWith("https://localhost") || lower.startsWith("capacitor://")) {
            return false;
        }
        if (lower.startsWith("amh://auth")) {
            forwardAuthIntentToWebView(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
            return true;
        }
        if (lower.startsWith("whatsapp://")
                || lower.startsWith("https://wa.me/")
                || lower.startsWith("http://wa.me/")
                || lower.startsWith("https://api.whatsapp.com/")
                || lower.startsWith("http://api.whatsapp.com/")
                || lower.startsWith("tel:")
                || lower.startsWith("sms:")
                || lower.startsWith("smsto:")
                || lower.startsWith("mailto:")) {
            try {
                Intent extIntent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
                extIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(extIntent);
            } catch (ActivityNotFoundException ex) {
                if (lower.startsWith("whatsapp://send")) {
                    try {
                        Uri parsed = Uri.parse(url);
                        String phone = parsed.getQueryParameter("phone");
                        String text = parsed.getQueryParameter("text");
                        StringBuilder waUrl = new StringBuilder("https://wa.me/");
                        if (phone != null) waUrl.append(phone.replaceAll("[^0-9]", ""));
                        if (text != null && !text.isEmpty()) waUrl.append("?text=").append(Uri.encode(text));
                        Intent fbIntent = new Intent(Intent.ACTION_VIEW, Uri.parse(waUrl.toString()));
                        fbIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        startActivity(fbIntent);
                        return true;
                    } catch (Exception ignored) {
                    }
                }
                runOnUiThread(() -> Toast.makeText(MainActivity.this, "التطبيق المطلوب غير مثبت على هذا الهاتف", Toast.LENGTH_SHORT).show());
            } catch (Exception ignored) {
            }
            return true;
        }
        if (lower.startsWith("intent://")) {
            try {
                Intent parsedIntent = Intent.parseUri(url, Intent.URI_INTENT_SCHEME);
                if (parsedIntent != null) {
                    parsedIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    try {
                        startActivity(parsedIntent);
                    } catch (ActivityNotFoundException ex) {
                        String fallback = parsedIntent.getStringExtra("browser_fallback_url");
                        if (fallback != null && fallback.startsWith("http")) {
                            Intent fb = new Intent(Intent.ACTION_VIEW, Uri.parse(fallback));
                            fb.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                            startActivity(fb);
                        } else {
                            runOnUiThread(() -> Toast.makeText(MainActivity.this, "التطبيق المطلوب غير مثبت على هذا الهاتف", Toast.LENGTH_SHORT).show());
                        }
                    }
                    return true;
                }
            } catch (Exception ignored) {
            }
            return true;
        }
        return false;
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        forwardAuthIntentToWebView(intent);
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        mFileChooserLauncher = registerForActivityResult(
            new ActivityResultContracts.StartActivityForResult(),
            result -> {
                if (mFilePathCallback == null) return;
                Uri[] results = null;
                if (result != null && result.getResultCode() == android.app.Activity.RESULT_OK && result.getData() != null) {
                    Intent data = result.getData();
                    if (data.getClipData() != null && data.getClipData().getItemCount() > 0) {
                        int count = data.getClipData().getItemCount();
                        results = new Uri[count];
                        for (int i = 0; i < count; i++) {
                            results[i] = data.getClipData().getItemAt(i).getUri();
                        }
                    } else if (data.getData() != null) {
                        results = new Uri[]{ data.getData() };
                    }
                }
                mFilePathCallback.onReceiveValue(results);
                mFilePathCallback = null;
            }
        );
        super.onCreate(savedInstanceState);
        NativeNotifyBridge notifyBridge = new NativeNotifyBridge();
        notifyBridge.ensureCallReminderChannel();
        requestAllEmbeddedPermissions();
        if (this.bridge != null && this.bridge.getWebView() != null) {
            WebView wv = this.bridge.getWebView();
            configureWebViewForAuth(wv);
            NativeFileBridge fileBridge = new NativeFileBridge();
            wv.addJavascriptInterface(new NativeSmsBridge(), "AMHNativeSms");
            wv.addJavascriptInterface(notifyBridge, "AMHNativeNotify");
            wv.addJavascriptInterface(fileBridge, "AMHNativeFiles");
            wv.setDownloadListener((url, userAgent, contentDisposition, mimetype, contentLength) -> {
                if (url == null) return;
                String rawMime = (mimetype != null && !mimetype.trim().isEmpty()) ? mimetype : "application/octet-stream";
                String cleanMime = rawMime.split(";")[0].trim().toLowerCase();
                String guessed = URLUtil.guessFileName(url, contentDisposition, cleanMime);
                if (guessed == null || guessed.trim().isEmpty() || "downloadfile.bin".equalsIgnoreCase(guessed) || guessed.endsWith(".bin")) {
                    String ext = ".dat";
                    if (cleanMime.contains("csv")) ext = ".csv";
                    else if (cleanMime.contains("json")) ext = ".json";
                    else if (cleanMime.contains("pdf")) ext = ".pdf";
                    else if (cleanMime.contains("text/plain")) ext = ".txt";
                    guessed = "AMH-Export-" + System.currentTimeMillis() + ext;
                }
                if (url.startsWith("data:")) {
                    if (url.contains(";base64,")) {
                        fileBridge.saveBase64File(guessed, cleanMime, url);
                    } else {
                        int comma = url.indexOf(",");
                        if (comma >= 0) {
                            fileBridge.saveFile(guessed, cleanMime, Uri.decode(url.substring(comma + 1)));
                        }
                    }
                    return;
                }
                if (url.startsWith("blob:")) {
                    String safeUrlLit = JSONObject.quote(url);
                    String safeNameLit = JSONObject.quote(guessed);
                    String safeMimeLit = JSONObject.quote(cleanMime);
                    String js = "(function(){fetch(" + safeUrlLit + ").then(function(r){return r.blob();}).then(function(b){var fr=new FileReader();fr.onload=function(){if(window.AMHNativeFiles){window.AMHNativeFiles.saveBase64File(" + safeNameLit + "," + safeMimeLit + ",fr.result);}};fr.readAsDataURL(b);}).catch(function(){});})();";
                    runOnUiThread(() -> wv.evaluateJavascript(js, null));
                }
            });
            wv.setWebViewClient(new BridgeWebViewClient(this.bridge) {
                @Override
                public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                    if (request != null && request.getUrl() != null) {
                        if (handleExternalSchemeUri(request.getUrl().toString())) {
                            return true;
                        }
                    }
                    return super.shouldOverrideUrlLoading(view, request);
                }

                @SuppressWarnings("deprecation")
                @Override
                public boolean shouldOverrideUrlLoading(WebView view, String url) {
                    if (handleExternalSchemeUri(url)) {
                        return true;
                    }
                    return super.shouldOverrideUrlLoading(view, url);
                }
            });
            wv.setWebChromeClient(new BridgeWebChromeClient(this.bridge) {
                @Override
                public boolean onShowFileChooser(
                        WebView webView,
                        ValueCallback<Uri[]> filePathCallback,
                        FileChooserParams fileChooserParams) {
                    if (mFilePathCallback != null) {
                        mFilePathCallback.onReceiveValue(null);
                        mFilePathCallback = null;
                    }
                    mFilePathCallback = filePathCallback;
                    try {
                        Intent contentIntent = new Intent(Intent.ACTION_GET_CONTENT);
                        contentIntent.addCategory(Intent.CATEGORY_OPENABLE);
                        contentIntent.setType("*/*");
                        contentIntent.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{
                            "application/gzip",
                            "application/x-gzip",
                            "application/json",
                            "application/octet-stream",
                            "*/*"
                        });
                        Intent chooser = Intent.createChooser(
                            contentIntent,
                            "اختر ملف النسخة الاحتياطية (البلوتوث / التنزيلات / واتساب)"
                        );
                        mFileChooserLauncher.launch(chooser);
                        return true;
                    } catch (Exception ex) {
                        mFilePathCallback = null;
                        return super.onShowFileChooser(webView, filePathCallback, fileChooserParams);
                    }
                }

                @Override
                public void onPermissionRequest(final PermissionRequest request) {
                    Uri origin = request != null ? request.getOrigin() : null;
                    boolean trustedOrigin = origin != null
                        && "https".equalsIgnoreCase(origin.getScheme())
                        && "localhost".equalsIgnoreCase(origin.getHost());
                    runOnUiThread(() -> {
                        if (trustedOrigin) {
                            request.grant(request.getResources());
                        } else if (request != null) {
                            request.deny();
                        }
                    });
                }
            });
            forwardAuthIntentToWebView(getIntent());
        }
    }

    private void requestAllEmbeddedPermissions() {
        List<String> needed = new ArrayList<>();
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.CAMERA);
        }
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.SEND_SMS) != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.SEND_SMS);
        }
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.READ_PHONE_STATE) != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.READ_PHONE_STATE);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                needed.add(Manifest.permission.POST_NOTIFICATIONS);
            }
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.READ_MEDIA_IMAGES) != PackageManager.PERMISSION_GRANTED) {
                needed.add(Manifest.permission.READ_MEDIA_IMAGES);
            }
        } else {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) {
                needed.add(Manifest.permission.WRITE_EXTERNAL_STORAGE);
            }
        }
        if (!needed.isEmpty()) {
            ActivityCompat.requestPermissions(this, needed.toArray(new String[0]), AMH_PERMISSION_REQ_CODE);
        }
    }
}
\`;
  fs.writeFileSync(mainActivityPath, nativeMainActivity, 'utf8');
  console.log('[AMH] MainActivity.java patched with Native Dual-SIM SMS Bridge (AMHNativeSms) & runtime permissions.');
}
`;

  const buildBat = [
    '@echo off',
    'chcp 65001 >nul',
    'title AMH Accounting - Build Native Embedded Android APK',
    'echo ==========================================================',
    'echo   Building Native Android APK (Embedded UI + Cloud Data)',
    'echo ==========================================================',
    'call npm install',
    'call node fetch-embedded-ui.mjs',
    'if not exist android call npx cap add android',
    'call node patch-android-manifest.mjs',
    'call npx cap sync android',
    'echo Building installable APK via Gradle...',
    'cd android',
    'call gradlew.bat assembleDebug',
    'copy /Y app\\build\\outputs\\apk\\debug\\app-debug.apk ..\\AMH-Accounting.apk >nul 2>nul',
    'echo.',
    'echo [OK] Your native installable APK (100%% embedded UI + Cloud Data) is ready: AMH-Accounting.apk',
    'pause',
    '',
  ].join('\r\n');

  const buildSh = [
    '#!/usr/bin/env bash',
    'set -e',
    'npm install',
    'node fetch-embedded-ui.mjs',
    '[ -d android ] || npx cap add android',
    'node patch-android-manifest.mjs',
    'npx cap sync android',
    'cd android && ./gradlew assembleDebug',
    'cp app/build/outputs/apk/debug/app-debug.apk ../AMH-Accounting.apk',
    'echo "APK Ready (100% Embedded UI + Cloud Data): AMH-Accounting.apk"',
    '',
  ].join('\n');

  return {
    safeVersion,
    launchUrl,
    appTitle,
    packageJson,
    capacitorConfig,
    twaManifest,
    fallbackHtml,
    fetchUiScript,
    patchAndroidManifestJs,
    buildBat,
    buildSh,
  };
}

/**
 * Generates a unified GitHub Actions Cloud Auto-Builder ZIP.
 * Compiles BOTH native APK (with 100% locally embedded UI + native permissions in www/)
 * and native Windows EXE (with 100% locally embedded UI + native permissions in app/),
 * so ONLY business data communicates with the cloud (Firestore).
 */
export async function downloadCloudApkExeAutoBuilderZip(
  opts: PackageBuilderOptions
): Promise<void> {
  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();
  const [iconBytes, embeddedAssets] = await Promise.all([
    fetchAppIconPngBytes(),
    captureEmbeddedAppShellAssets(),
  ]);
  const desktop = buildDesktopFiles(opts);
  const android = buildAndroidFiles(opts);

  // 1. GitHub Actions workflow compiling BOTH native APK & native EXE with embedded UI
  const workflowYaml = `name: Build AMH Native APK & Windows EXE (Embedded UI)

on:
  workflow_dispatch:
  push:
    branches: [ main, master ]

permissions:
  contents: write

jobs:
  build-android-apk:
    name: Build Real Android APK (Embedded UI)
    runs-on: ubuntu-latest
    steps:
      - name: Checkout repository
        uses: actions/checkout@v4

      - name: Setup Node.js 20
        uses: actions/setup-node@v4
        with:
          node-version: '20'

      - name: Setup Java 17 (JDK)
        uses: actions/setup-java@v4
        with:
          distribution: 'temurin'
          java-version: '17'

      - name: Setup Android SDK
        uses: android-actions/setup-android@v3

      - name: Prepare Embedded UI & Capacitor Android Project
        working-directory: android-app
        run: |
          npm install
          node fetch-embedded-ui.mjs
          npx cap add android
          node patch-android-manifest.mjs
          npx cap sync android

      - name: Apply AMH App Icon
        working-directory: android-app
        run: |
          if [ -f icon.png ]; then
            for dir in android/app/src/main/res/mipmap-*; do
              if [ -d "$dir" ]; then
                cp icon.png "$dir/ic_launcher.png"
                cp icon.png "$dir/ic_launcher_round.png"
                cp icon.png "$dir/ic_launcher_foreground.png"
              fi
            done
          fi

      - name: Compile Installable Signed APK
        working-directory: android-app/android
        run: |
          chmod +x gradlew
          ./gradlew assembleDebug
          cp app/build/outputs/apk/debug/app-debug.apk ../../AMH-Accounting.apk

      - name: Upload AMH-Accounting.apk Artifact
        uses: actions/upload-artifact@v4
        with:
          name: AMH-Accounting-APK
          path: AMH-Accounting.apk

  build-windows-exe:
    name: Build Real Windows EXE (Embedded UI)
    runs-on: windows-latest
    steps:
      - name: Checkout repository
        uses: actions/checkout@v4

      - name: Setup Node.js 20
        uses: actions/setup-node@v4
        with:
          node-version: '20'

      - name: Embed Local UI & Build EXE Installers
        working-directory: desktop
        run: |
          npm install
          node fetch-embedded-ui.mjs
          npm run dist

      - name: Upload Windows EXE Artifacts
        uses: actions/upload-artifact@v4
        with:
          name: AMH-Accounting-EXE
          path: |
            desktop/dist/AMH-Accounting-Setup.exe
            desktop/dist/AMH-Accounting-Portable.exe

  build-debt-collector-apk:
    name: Build Debt Collector Only APK (Embedded UI)
    runs-on: ubuntu-latest
    steps:
      - name: Checkout repository
        uses: actions/checkout@v4

      - name: Setup Node.js 20
        uses: actions/setup-node@v4
        with:
          node-version: '20'

      - name: Setup Java 17 (JDK)
        uses: actions/setup-java@v4
        with:
          distribution: 'temurin'
          java-version: '17'

      - name: Setup Android SDK
        uses: android-actions/setup-android@v3

      - name: Prepare Debt Collector Capacitor Project
        working-directory: debt-collector-app
        run: |
          npm install
          node fetch-embedded-ui.mjs
          npx cap add android
          node patch-android-manifest.mjs
          npx cap sync android

      - name: Apply App Icon
        working-directory: debt-collector-app
        run: |
          if [ -f icon.png ]; then
            for dir in android/app/src/main/res/mipmap-*; do
              if [ -d "$dir" ]; then
                cp icon.png "$dir/ic_launcher.png"
                cp icon.png "$dir/ic_launcher_round.png"
                cp icon.png "$dir/ic_launcher_foreground.png"
              fi
            done
          fi

      - name: Compile AMH-Debt-Collector.apk
        working-directory: debt-collector-app/android
        run: |
          chmod +x gradlew
          ./gradlew assembleDebug
          cp app/build/outputs/apk/debug/app-debug.apk ../../AMH-Debt-Collector.apk

      - name: Upload AMH-Debt-Collector.apk Artifact
        uses: actions/upload-artifact@v4
        with:
          name: AMH-Debt-Collector-APK
          path: AMH-Debt-Collector.apk

  publish-release:
    name: Publish Direct Download Links (APK + EXE + Debt Collector APK)
    needs: [ build-android-apk, build-windows-exe, build-debt-collector-apk ]
    runs-on: ubuntu-latest
    steps:
      - name: Download APK Artifact
        uses: actions/download-artifact@v4
        with:
          name: AMH-Accounting-APK
          path: release-files

      - name: Download EXE Artifacts
        uses: actions/download-artifact@v4
        with:
          name: AMH-Accounting-EXE
          path: release-files

      - name: Download Debt Collector APK Artifact
        uses: actions/download-artifact@v4
        with:
          name: AMH-Debt-Collector-APK
          path: release-files

      - name: Create GitHub Release with Direct Download Links
        uses: softprops/action-gh-release@v2
        with:
          tag_name: v${desktop.safeVersion}-\${{ github.run_number }}
          name: AMH Accounting v${desktop.safeVersion} (APK + EXE + Debt Collector)
          body: |
            تم بناء ملفات التثبيت اليدوي الحقيقية بواجهة وأذونات مدمجة 100% داخل التطبيق (البيانات فقط سحابية):
            - **AMH-Accounting.apk** لتثبيت تطبيق الأندرويد الكامل على الهاتف.
            - **AMH-Accounting-Setup.exe** لتثبيت برنامج الويندوز على الكمبيوتر.
            - **AMH-Accounting-Portable.exe** للتشغيل المباشر بدون تثبيت.
            - **AMH-Debt-Collector.apk** تطبيق تحصيل الديون وإرسال كشوفات الحساب فقط.
          files: |
            release-files/AMH-Accounting.apk
            release-files/AMH-Accounting-Setup.exe
            release-files/AMH-Accounting-Portable.exe
            release-files/AMH-Debt-Collector.apk
`;

  const readmeAr = `# البناء السحابي التلقائي لملفات AMH (التطبيق الكامل APK + برنامج EXE + تطبيق تحصيل الديون فقط)

جميع تبويبات التطبيق والأزرار والواجهات والأذونات مدمجة محلياً داخل الملفات نفسها، بينما تتزامن **البيانات فقط** مع السحابة.

## الخطوات السريعة (4 خطوات فقط):
1. أنشئ مستودعاً جديداً (Public Repository) في موقع **GitHub.com** (مثلاً باسم \`amh-accounting\`).
2. فك ضغط هذا الملف وارفع جميع الملفات والمجلدات (بما فيها مجلد \`.github\`) إلى المستودع.
3. افتح تبويب **Actions** في المستودع واضغط **Run workflow** (أو سيبدأ البناء تلقائياً فور الرفع).
4. بعد ~4 دقائق افتح قسم **Releases** في المستودع وستجد الملفات الحقيقية جاهزة للتحميل والتثبيت اليدوي:
   - \`AMH-Accounting.apk\`
   - \`AMH-Accounting-Setup.exe\`
   - \`AMH-Accounting-Portable.exe\`
   - \`AMH-Debt-Collector.apk\` (تطبيق تحصيل الديون فقط)
`;

  zip.file('.github/workflows/build-apk-exe.yml', workflowYaml);
  zip.file('README.md', readmeAr);

  // Desktop Electron project (with embedded local UI in desktop/app/)
  zip.file('desktop/package.json', JSON.stringify(desktop.packageJson, null, 2));
  zip.file('desktop/main.js', desktop.mainJs);
  zip.file('desktop/fetch-embedded-ui.mjs', desktop.fetchUiScript);
  zip.file('desktop/BUILD-EXE.bat', desktop.buildBat);
  if (iconBytes) {
    zip.file('desktop/build/icon.png', iconBytes);
  }
  for (const asset of embeddedAssets) {
    zip.file(`desktop/app/${asset.relativePath}`, asset.content);
  }

  // Android Capacitor project (with embedded local UI in android-app/www/)
  zip.file('android-app/package.json', JSON.stringify(android.packageJson, null, 2));
  zip.file('android-app/capacitor.config.json', JSON.stringify(android.capacitorConfig, null, 2));
  zip.file('android-app/twa-manifest.json', JSON.stringify(android.twaManifest, null, 2));
  zip.file('android-app/fetch-embedded-ui.mjs', android.fetchUiScript);
  zip.file('android-app/patch-android-manifest.mjs', android.patchAndroidManifestJs);
  zip.file('android-app/BUILD-APK.bat', android.buildBat);
  zip.file('android-app/build-apk.sh', android.buildSh);
  if (embeddedAssets.length > 0) {
    for (const asset of embeddedAssets) {
      zip.file(`android-app/www/${asset.relativePath}`, asset.content);
    }
  } else {
    zip.file('android-app/www/index.html', android.fallbackHtml);
  }
  if (iconBytes) {
    zip.file('android-app/icon.png', iconBytes);
  }

  // 3rd App: Standalone Debt Collector Only APK project (com.amh.debtcollector)
  const collector = buildDebtCollectorAndroidFiles(opts);
  zip.file('debt-collector-app/package.json', JSON.stringify(collector.packageJson, null, 2));
  zip.file(
    'debt-collector-app/capacitor.config.json',
    JSON.stringify(collector.capacitorConfig, null, 2)
  );
  zip.file('debt-collector-app/fetch-embedded-ui.mjs', collector.fetchUiScript);
  zip.file('debt-collector-app/patch-android-manifest.mjs', collector.patchAndroidManifestJs);
  zip.file('debt-collector-app/BUILD-APK.bat', collector.buildBat);
  zip.file('debt-collector-app/build-apk.sh', collector.buildSh);
  if (embeddedAssets.length > 0) {
    for (const asset of embeddedAssets) {
      const content =
        asset.relativePath === 'index.html' && typeof asset.content === 'string'
          ? injectDebtCollectorBootFlag(asset.content)
          : asset.content;
      zip.file(`debt-collector-app/www/${asset.relativePath}`, content);
    }
  } else {
    zip.file('debt-collector-app/www/index.html', collector.fallbackHtml);
  }
  if (iconBytes) {
    zip.file('debt-collector-app/icon.png', iconBytes);
  }

  const blob = await zip.generateAsync({ type: 'blob' });
  triggerBlobDownload(`AMH-Cloud-APK-EXE-AutoBuilder-v${desktop.safeVersion}.zip`, blob);
}

/**
 * Generates a standalone Electron Windows .EXE Builder ZIP with 100% locally embedded UI & permissions.
 */
export async function downloadWindowsExeBuilderZip(opts: PackageBuilderOptions): Promise<void> {
  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();
  const [iconBytes, embeddedAssets] = await Promise.all([
    fetchAppIconPngBytes(),
    captureEmbeddedAppShellAssets(),
  ]);
  const desktop = buildDesktopFiles(opts);

  const readmeAr = [
    `حزمة استخراج ملف الويندوز التنفيذي (EXE) بواجهة وأذونات مدمجة 100% — ${desktop.appTitle}`,
    `الإصدار: v${desktop.safeVersion}`,
    `المعمارية: جميع التبويبات والأزرار والواجهات مدمجة داخل ملف EXE محلياً، والبيانات فقط سحابية.`,
    '',
    'خطوات استخراج ملفي AMH-Accounting-Setup.exe و AMH-Accounting-Portable.exe:',
    '1. فك ضغط هذا الملف في مجلد على جهاز الويندوز.',
    '2. تأكد من تثبيت Node.js مرة واحدة فقط من https://nodejs.org',
    '3. اضغط مرتين على الملف: BUILD-EXE.bat',
    '4. خلال دقائق سيُفتح مجلد dist تلقائياً وبداخله:',
    '   - AMH-Accounting-Setup.exe (ملف التثبيت اليدوي الكامل)',
    '   - AMH-Accounting-Portable.exe (ملف التشغيل المباشر المحمول)',
    '',
  ].join('\r\n');

  zip.file('package.json', JSON.stringify(desktop.packageJson, null, 2));
  zip.file('main.js', desktop.mainJs);
  zip.file('fetch-embedded-ui.mjs', desktop.fetchUiScript);
  zip.file('BUILD-EXE.bat', desktop.buildBat);
  zip.file('README-AR.txt', readmeAr);
  if (iconBytes) {
    zip.file('build/icon.png', iconBytes);
  }
  for (const asset of embeddedAssets) {
    zip.file(`app/${asset.relativePath}`, asset.content);
  }

  const blob = await zip.generateAsync({ type: 'blob' });
  triggerBlobDownload(`AMH-Windows-EXE-Builder-v${desktop.safeVersion}.zip`, blob);
}

/**
 * Generates a standalone Capacitor Android .APK Builder ZIP with 100% locally embedded UI & native permissions.
 */
export async function downloadAndroidApkBuilderZip(opts: PackageBuilderOptions): Promise<void> {
  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();
  const [iconBytes, embeddedAssets] = await Promise.all([
    fetchAppIconPngBytes(),
    captureEmbeddedAppShellAssets(),
  ]);
  const android = buildAndroidFiles(opts);

  const readmeAr = [
    `حزمة بناء ملف الأندرويد (AMH-Accounting.apk) بواجهة وأذونات مدمجة 100% — ${android.appTitle}`,
    `الإصدار: v${android.safeVersion}`,
    `المعمارية: جميع التبويبات والأزرار والواجهات والأذونات جزء من ملف APK نفسه، والبيانات فقط سحابية.`,
    '',
    'طريقة استخراج ملف AMH-Accounting.apk وتثبيته يدوياً على الهاتف:',
    '1) محلياً عبر Gradle / Android Studio:',
    '   فك ضغط هذا المجلد ثم شغّل BUILD-APK.bat (على ويندوز) أو ./build-apk.sh (على لينكس/ماك).',
    '   سيتم دمج كامل الواجهة المحلية داخل www/ وتوليد ملف AMH-Accounting.apk جاهز للتثبيت اليدوي.',
    '',
    '2) سحابياً بدون برامج عبر GitHub Actions:',
    '   استخدم زر "تحميل حزمة البناء السحابي التلقائي (APK + EXE)" من داخل التطبيق.',
    '',
  ].join('\r\n');

  zip.file('package.json', JSON.stringify(android.packageJson, null, 2));
  zip.file('capacitor.config.json', JSON.stringify(android.capacitorConfig, null, 2));
  zip.file('twa-manifest.json', JSON.stringify(android.twaManifest, null, 2));
  zip.file('fetch-embedded-ui.mjs', android.fetchUiScript);
  zip.file('patch-android-manifest.mjs', android.patchAndroidManifestJs);
  zip.file('BUILD-APK.bat', android.buildBat);
  zip.file('build-apk.sh', android.buildSh);
  zip.file('README-AR.txt', readmeAr);
  if (embeddedAssets.length > 0) {
    for (const asset of embeddedAssets) {
      zip.file(`www/${asset.relativePath}`, asset.content);
    }
  } else {
    zip.file('www/index.html', android.fallbackHtml);
  }
  if (iconBytes) {
    zip.file('icon.png', iconBytes);
  }

  const blob = await zip.generateAsync({ type: 'blob' });
  triggerBlobDownload(`AMH-Android-APK-Builder-v${android.safeVersion}.zip`, blob);
}

function injectDebtCollectorBootFlag(html: string): string {
  const bootTag =
    '<script>window.__AMH_APP_MODE__="debt-collector";window.__AMH_APP_LOCKED__=true;</script>';
  if (html.includes('__AMH_APP_MODE__')) return html;
  if (html.includes('</head>')) {
    return html.replace('</head>', `  ${bootTag}\n</head>`);
  }
  return `${bootTag}\n${html}`;
}

function buildDebtCollectorAndroidFiles(opts: PackageBuilderOptions) {
  const safeBase = (opts.targetUrl || PERMANENT_SHARED_APP_URL).replace(/\/+$/, '');
  const launchUrl = `${safeBase}/?app=debt-collector&autosync=1&locked=1`;
  const safeVersion = /^\d+\.\d+\.\d+$/.test((opts.appVersion || '').trim())
    ? opts.appVersion.trim()
    : LATEST_APP_VERSION;
  const androidVersionCode = computeAndroidVersionCode(safeVersion);
  const appTitle = 'تطبيق تحصيل الديون فقط';

  const packageJson = {
    name: 'amh-debt-collector-android',
    version: safeVersion,
    description: `${appTitle} — تطبيق مستقل لتحصيل الديون وإرسال كشوفات الحساب PDF مع مزامنة فورية من الموقع`,
    scripts: {
      'bundle:ui': 'node fetch-embedded-ui.mjs',
      'add:android': 'npx cap add android',
      'sync:android': 'node fetch-embedded-ui.mjs && npx cap sync android',
      'open:android': 'npx cap open android',
    },
    dependencies: {
      '@capacitor/android': '^6.2.0',
      '@capacitor/core': '^6.2.0',
    },
    devDependencies: {
      '@capacitor/cli': '^6.2.0',
    },
  };

  // Distinct Android package ID (com.amh.debtcollector) so it installs alongside AMH Accounting without conflict!
  const capacitorConfig = {
    appId: 'com.amh.debtcollector',
    appName: appTitle,
    webDir: 'www',
    server: {
      androidScheme: 'https',
      hostname: 'localhost',
      cleartext: false,
      allowNavigation: [
        '*.google.com',
        '*.firebaseapp.com',
        '*.googleapis.com',
        '*.gstatic.com',
        'wa.me',
        'api.whatsapp.com',
      ],
    },
    android: {
      allowMixedContent: false,
      captureInput: true,
      webContentsDebuggingEnabled: false,
    },
  };

  const fallbackHtml = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${appTitle}</title>
  <script>window.__AMH_APP_MODE__="debt-collector";window.__AMH_APP_LOCKED__=true;</script>
  <meta http-equiv="refresh" content="0;url=${launchUrl}" />
</head>
<body style="font-family:sans-serif;text-align:center;padding:40px;background:#f8fafc;color:#0f172a">
  <h2>جارٍ تشغيل ${appTitle}...</h2>
  <p><a href="${launchUrl}">اضغط هنا للمتابعة</a></p>
</body>
</html>`;

  // Injects the locked debt-collector boot flag into www/index.html after downloading the compiled UI bundle
  const fetchUiScript = `${buildFetchEmbeddedUiScript(safeBase, 'www')}
// Ensure locked Debt Collector Only boot flag is always present in www/index.html
try {
  const idxPath = path.join(OUT_DIR, 'index.html');
  if (fs.existsSync(idxPath)) {
    const raw = fs.readFileSync(idxPath, 'utf8');
    if (!raw.includes('__AMH_APP_MODE__')) {
      const boot = '<script>window.__AMH_APP_MODE__="debt-collector";window.__AMH_APP_LOCKED__=true;</script>';
      const patched = raw.includes('</head>') ? raw.replace('</head>', '  ' + boot + '\\n</head>') : boot + '\\n' + raw;
      fs.writeFileSync(idxPath, patched, 'utf8');
      console.log('[AMH] Locked Debt Collector Only boot flag injected into www/index.html');
    }
  }
} catch {}
`;

  const patchAndroidManifestJs = `import fs from 'fs';
import path from 'path';

const manifestPath = path.resolve('android/app/src/main/AndroidManifest.xml');
if (!fs.existsSync(manifestPath)) {
  console.log('[AMH Debt Collector] AndroidManifest.xml not found yet, skipping patch.');
  process.exit(0);
}

let xml = fs.readFileSync(manifestPath, 'utf8');
const requiredPermissions = [
  '<uses-permission android:name="android.permission.INTERNET" />',
  '<uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />',
  '<uses-permission android:name="android.permission.SEND_SMS" />',
  '<uses-permission android:name="android.permission.READ_PHONE_STATE" />',
  '<uses-permission android:name="android.permission.RECEIVE_BOOT_COMPLETED" />',
  '<uses-permission android:name="android.permission.SCHEDULE_EXACT_ALARM" />',
  '<uses-permission android:name="android.permission.POST_NOTIFICATIONS" />',
  '<uses-permission android:name="android.permission.VIBRATE" />',
  '<uses-permission android:name="android.permission.WAKE_LOCK" />',
  '<uses-permission android:name="android.permission.READ_EXTERNAL_STORAGE" android:maxSdkVersion="32" />',
  '<uses-permission android:name="android.permission.WRITE_EXTERNAL_STORAGE" android:maxSdkVersion="32" />',
  '<uses-permission android:name="android.permission.READ_MEDIA_IMAGES" />',
];

const missing = requiredPermissions.filter((line) => {
  const m = line.match(/android:name="([^"]+)"/);
  return m ? !xml.includes(m[1]) : false;
});
if (missing.length > 0) {
  xml = xml.replace('<application', missing.join('\\n    ') + '\\n\\n    <application');
}
if (xml.includes('android:launchMode=')) {
  xml = xml.replace(/android:launchMode="[^"]*"/, 'android:launchMode="singleTask"');
} else {
  xml = xml.replace('<activity', '<activity android:launchMode="singleTask"');
}
if (!xml.includes('android:alwaysRetainTaskState=')) {
  xml = xml.replace('<activity', '<activity android:alwaysRetainTaskState="true"');
}
fs.writeFileSync(manifestPath, xml, 'utf8');

const gradlePath = path.resolve('android/app/build.gradle');
if (fs.existsSync(gradlePath)) {
  let gradle = fs.readFileSync(gradlePath, 'utf8');
  gradle = gradle.replace(/versionCode\\s+\\d+/, 'versionCode ${androidVersionCode}');
  gradle = gradle.replace(/versionName\\s+"[^"]*"/, 'versionName "${safeVersion}"');
  fs.writeFileSync(gradlePath, gradle, 'utf8');
}

const mainActivityPath = path.resolve('android/app/src/main/java/com/amh/debtcollector/MainActivity.java');
if (fs.existsSync(mainActivityPath)) {
  const nativeMainActivity = \`package com.amh.debtcollector;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.ActivityNotFoundException;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.BitmapFactory;
import android.media.AudioAttributes;
import android.media.MediaScannerConnection;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.telephony.SmsManager;
import android.telephony.SubscriptionInfo;
import android.telephony.SubscriptionManager;
import android.util.Base64;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.URLUtil;
import android.webkit.ValueCallback;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.widget.Toast;
import org.json.JSONObject;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.core.app.ActivityCompat;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;
import com.getcapacitor.BridgeWebViewClient;
import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

public class MainActivity extends BridgeActivity {
    private static final int DEBT_PERM_REQ = 4574;
    private ValueCallback<Uri[]> mFilePathCallback;
    private ActivityResultLauncher<Intent> mFileChooserLauncher;

    public class NativeSmsBridge {
        @JavascriptInterface
        public boolean openExternalAuthUrl(String url) {
            if (url == null || !url.startsWith("https://")) return false;
            try {
                Intent browserIntent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
                browserIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(browserIntent);
                return true;
            } catch (Exception ex) {
                return false;
            }
        }

        @JavascriptInterface
        public boolean isReady() {
            return ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.SEND_SMS) == PackageManager.PERMISSION_GRANTED;
        }

        @JavascriptInterface
        public boolean requestSmsPermission() {
            final List<String> perms = new ArrayList<>();
            if (ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.SEND_SMS) != PackageManager.PERMISSION_GRANTED) {
                perms.add(Manifest.permission.SEND_SMS);
            }
            if (ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.READ_PHONE_STATE) != PackageManager.PERMISSION_GRANTED) {
                perms.add(Manifest.permission.READ_PHONE_STATE);
            }
            if (!perms.isEmpty()) {
                runOnUiThread(() -> ActivityCompat.requestPermissions(MainActivity.this, perms.toArray(new String[0]), DEBT_PERM_REQ));
                return false;
            }
            return true;
        }

        @JavascriptInterface
        public String getActiveSimsJson() {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.LOLLIPOP_MR1) return "[]";
            if (ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.READ_PHONE_STATE) != PackageManager.PERMISSION_GRANTED) {
                return "[]";
            }
            try {
                SubscriptionManager sm = (SubscriptionManager) getSystemService(Context.TELEPHONY_SUBSCRIPTION_SERVICE);
                if (sm == null) return "[]";
                List<SubscriptionInfo> list = sm.getActiveSubscriptionInfoList();
                if (list == null || list.isEmpty()) return "[]";
                StringBuilder sb = new StringBuilder("[");
                for (int i = 0; i < list.size(); i++) {
                    SubscriptionInfo info = list.get(i);
                    if (i > 0) sb.append(",");
                    String name = info.getDisplayName() != null ? info.getDisplayName().toString().replace("\\"", "'") : ("SIM " + (info.getSimSlotIndex() + 1));
                    sb.append("{\\"slot\\":").append(info.getSimSlotIndex())
                      .append(",\\"subId\\":").append(info.getSubscriptionId())
                      .append(",\\"name\\":\\"").append(name).append("\\"}");
                }
                sb.append("]");
                return sb.toString();
            } catch (Exception ignored) {
                return "[]";
            }
        }

        @JavascriptInterface
        public boolean sendSms(String phone, String message) {
            return sendSmsWithSim(phone, message, -1);
        }

        @JavascriptInterface
        public boolean sendSmsWithSim(String phone, String message, int simSlot) {
            if (phone == null || phone.trim().isEmpty() || message == null || message.trim().isEmpty()) {
                return false;
            }
            if (ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.SEND_SMS) != PackageManager.PERMISSION_GRANTED) {
                requestSmsPermission();
                return false;
            }
            try {
                SmsManager smsManager = resolveSmsManager(simSlot);
                if (smsManager == null) return false;
                String dest = phone.trim();
                ArrayList<String> parts = smsManager.divideMessage(message);
                if (parts != null && parts.size() > 1) {
                    smsManager.sendMultipartTextMessage(dest, null, parts, null, null);
                } else {
                    smsManager.sendTextMessage(dest, null, message, null, null);
                }
                return true;
            } catch (Exception ex) {
                return false;
            }
        }

        private SmsManager resolveSmsManager(int simSlot) {
            SmsManager defaultMgr = Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
                    ? getSystemService(SmsManager.class)
                    : SmsManager.getDefault();
            if (simSlot < 0 || Build.VERSION.SDK_INT < Build.VERSION_CODES.LOLLIPOP_MR1) {
                return defaultMgr;
            }
            if (ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.READ_PHONE_STATE) != PackageManager.PERMISSION_GRANTED) {
                return defaultMgr;
            }
            try {
                SubscriptionManager sm = (SubscriptionManager) getSystemService(Context.TELEPHONY_SUBSCRIPTION_SERVICE);
                if (sm == null) return defaultMgr;
                List<SubscriptionInfo> list = sm.getActiveSubscriptionInfoList();
                if (list == null || list.isEmpty()) return defaultMgr;
                SubscriptionInfo matched = null;
                for (SubscriptionInfo info : list) {
                    if (info.getSimSlotIndex() == simSlot) {
                        matched = info;
                        break;
                    }
                }
                if (matched == null && simSlot < list.size()) {
                    matched = list.get(simSlot);
                }
                if (matched != null) {
                    int subId = matched.getSubscriptionId();
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && defaultMgr != null) {
                        return defaultMgr.createForSubscriptionId(subId);
                    }
                    return SmsManager.getSmsManagerForSubscriptionId(subId);
                }
            } catch (Exception ignored) {
                // fallback to default SIM
            }
            return defaultMgr;
        }
    }

    public class NativeNotifyBridge {
        private static final String CHANNEL_ID = "amh_call_reminders";
        private static final String CHANNEL_NAME = "تذكيرات المكالمات والديون";

        public void ensureCallReminderChannel() {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm == null) return;
                if (nm.getNotificationChannel(CHANNEL_ID) == null) {
                    NotificationChannel channel = new NotificationChannel(
                        CHANNEL_ID,
                        CHANNEL_NAME,
                        NotificationManager.IMPORTANCE_HIGH
                    );
                    channel.setDescription("تذكيرات المكالمات والمتابعات والديون مع صوت واهتزاز");
                    channel.enableLights(true);
                    channel.enableVibration(true);
                    channel.setShowBadge(true);
                    channel.setVibrationPattern(new long[]{0L, 250L, 120L, 250L, 120L, 300L});
                    channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
                    Uri soundUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
                    if (soundUri != null) {
                        AudioAttributes attrs = new AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_NOTIFICATION_COMMUNICATION_INSTANT)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                            .build();
                        channel.setSound(soundUri, attrs);
                    }
                    nm.createNotificationChannel(channel);
                }
            }
        }

        @JavascriptInterface
        public boolean hasPermission() {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                return ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.POST_NOTIFICATIONS)
                    == PackageManager.PERMISSION_GRANTED;
            }
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            return nm == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.N || nm.areNotificationsEnabled();
        }

        @JavascriptInterface
        public boolean requestPermission() {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                if (ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.POST_NOTIFICATIONS)
                    == PackageManager.PERMISSION_GRANTED) {
                    ensureCallReminderChannel();
                    return true;
                }
                runOnUiThread(() -> {
                    try {
                        ActivityCompat.requestPermissions(
                            MainActivity.this,
                            new String[]{Manifest.permission.POST_NOTIFICATIONS},
                            DEBT_PERM_REQ
                        );
                    } catch (Exception ignored) {
                    }
                });
                return false;
            }
            ensureCallReminderChannel();
            return true;
        }

        private boolean postSystemNotification(int notifId, String title, String body, String phone, boolean isCall) {
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
                    ContextCompat.checkSelfPermission(MainActivity.this, Manifest.permission.POST_NOTIFICATIONS)
                        != PackageManager.PERMISSION_GRANTED) {
                    requestPermission();
                    return false;
                }
                ensureCallReminderChannel();
                NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm == null) return false;

                Intent launchIntent = new Intent(MainActivity.this, MainActivity.class);
                launchIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
                int piFlags = PendingIntent.FLAG_UPDATE_CURRENT;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                    piFlags |= PendingIntent.FLAG_IMMUTABLE;
                }
                PendingIntent openAppIntent = PendingIntent.getActivity(
                    MainActivity.this,
                    Math.abs(notifId),
                    launchIntent,
                    piFlags
                );

                String safeTitle = (title != null && !title.trim().isEmpty()) ? title.trim() : "AMH — تذكير";
                String safeBody = (body != null && !body.trim().isEmpty()) ? body.trim() : safeTitle;
                Uri soundUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
                int smallIconRes = getResources().getIdentifier("ic_stat_amh", "drawable", getPackageName());
                if (smallIconRes == 0) smallIconRes = getApplicationInfo().icon;
                if (smallIconRes == 0) smallIconRes = android.R.drawable.stat_notify_more;

                NotificationCompat.Builder builder = new NotificationCompat.Builder(MainActivity.this, CHANNEL_ID)
                    .setSmallIcon(smallIconRes)
                    .setColor(0xFFD9B23B)
                    .setContentTitle(safeTitle)
                    .setContentText(safeBody)
                    .setStyle(new NotificationCompat.BigTextStyle().bigText(safeBody))
                    .setPriority(isCall ? NotificationCompat.PRIORITY_MAX : NotificationCompat.PRIORITY_HIGH)
                    .setCategory(isCall ? NotificationCompat.CATEGORY_CALL : NotificationCompat.CATEGORY_REMINDER)
                    .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                    .setDefaults(NotificationCompat.DEFAULT_ALL)
                    .setVibrate(new long[]{0L, 250L, 120L, 250L, 120L, 300L})
                    .setAutoCancel(true)
                    .setOnlyAlertOnce(false)
                    .setNumber(1)
                    .setContentIntent(openAppIntent);

                try {
                    if (getApplicationInfo().icon != 0) {
                        builder.setLargeIcon(BitmapFactory.decodeResource(getResources(), getApplicationInfo().icon));
                    }
                } catch (Exception ignored) {
                }

                if (soundUri != null) {
                    builder.setSound(soundUri);
                }

                String cleanPhone = phone != null ? phone.replaceAll("[^0-9+]", "") : "";
                if (!cleanPhone.isEmpty()) {
                    Intent dialIntent = new Intent(Intent.ACTION_DIAL, Uri.parse("tel:" + cleanPhone));
                    dialIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    PendingIntent dialPending = PendingIntent.getActivity(
                        MainActivity.this,
                        Math.abs(notifId) + 1000,
                        dialIntent,
                        piFlags
                    );
                    builder.addAction(android.R.drawable.ic_menu_call, "اتصال الآن", dialPending);
                }

                nm.notify(notifId, builder.build());
                return true;
            } catch (Exception ex) {
                return false;
            }
        }

        @JavascriptInterface
        public boolean showCallReminder(String id, String title, String body, String phone) {
            int notifId = (id != null && !id.trim().isEmpty())
                ? Math.abs(id.trim().hashCode())
                : (int) (System.currentTimeMillis() & 0x7fffffff);
            return postSystemNotification(notifId, title, body, phone, true);
        }

        @JavascriptInterface
        public boolean showNotification(String title, String body, String tag) {
            int notifId = (tag != null && !tag.trim().isEmpty())
                ? Math.abs(tag.trim().hashCode())
                : (int) (System.currentTimeMillis() & 0x7fffffff);
            return postSystemNotification(notifId, title, body, "", false);
        }
    }

    private void configureWebViewForAuth(WebView webView) {
        WebSettings settings = webView.getSettings();
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setJavaScriptCanOpenWindowsAutomatically(true);
        settings.setSupportMultipleWindows(false);
        String ua = settings.getUserAgentString();
        if (ua != null) {
            settings.setUserAgentString(ua.replace("; wv)", ")").replace("Version/4.0 ", ""));
        }
        CookieManager cookieManager = CookieManager.getInstance();
        cookieManager.setAcceptCookie(true);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            cookieManager.setAcceptThirdPartyCookies(webView, true);
        }
    }

    private boolean handleExternalSchemeUri(String url) {
        if (url == null || url.trim().isEmpty()) return false;
        String lower = url.trim().toLowerCase();
        if (lower.startsWith("http://localhost") || lower.startsWith("https://localhost") || lower.startsWith("capacitor://")) {
            return false;
        }
        if (lower.startsWith("amh://auth")) {
            forwardAuthIntentToWebView(new Intent(Intent.ACTION_VIEW, Uri.parse(url)));
            return true;
        }
        if (lower.startsWith("whatsapp://")
                || lower.startsWith("https://wa.me/")
                || lower.startsWith("http://wa.me/")
                || lower.startsWith("https://api.whatsapp.com/")
                || lower.startsWith("http://api.whatsapp.com/")
                || lower.startsWith("tel:")
                || lower.startsWith("sms:")
                || lower.startsWith("smsto:")
                || lower.startsWith("mailto:")) {
            try {
                Intent extIntent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
                extIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                startActivity(extIntent);
            } catch (ActivityNotFoundException ex) {
                runOnUiThread(() -> Toast.makeText(MainActivity.this, "التطبيق المطلوب غير مثبت على هذا الهاتف", Toast.LENGTH_SHORT).show());
            } catch (Exception ignored) {
            }
            return true;
        }
        if (lower.startsWith("intent://")) {
            try {
                Intent parsedIntent = Intent.parseUri(url, Intent.URI_INTENT_SCHEME);
                if (parsedIntent != null) {
                    parsedIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(parsedIntent);
                    return true;
                }
            } catch (Exception ignored) {
            }
            return true;
        }
        return false;
    }

    private void forwardAuthIntentToWebView(Intent intent) {
        if (intent != null && intent.getData() != null && this.bridge != null && this.bridge.getWebView() != null) {
            Uri data = intent.getData();
            if ("amh".equals(data.getScheme()) && "auth".equals(data.getHost())) {
                final String fragment = data.getFragment();
                if (fragment != null && (fragment.contains("amh_id_token=") || fragment.contains("amh_access_token="))) {
                    runOnUiThread(() -> this.bridge.getWebView().loadUrl("https://localhost/?app=debt-collector&autosync=1#" + fragment));
                }
            }
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        forwardAuthIntentToWebView(intent);
    }

    public class NativeFileBridge {
        private String sanitizeName(String raw) {
            if (raw == null || raw.trim().isEmpty()) {
                return "AMH-Export.csv";
            }
            StringBuilder sb = new StringBuilder();
            String trimmed = raw.trim();
            for (int i = 0; i < trimmed.length(); i++) {
                char ch = trimmed.charAt(i);
                if (ch < 32 || ch == '/' || ch == 92 || ch == ':' || ch == '*' || ch == '?' || ch == '"' || ch == '<' || ch == '>' || ch == '|') {
                    sb.append('_');
                } else {
                    sb.append(ch);
                }
            }
            String cleaned = sb.toString().trim();
            return cleaned.isEmpty() ? "AMH-Export.csv" : cleaned;
        }

        private String normalizeMime(String mimeType) {
            if (mimeType == null || mimeType.trim().isEmpty()) {
                return "application/octet-stream";
            }
            String base = mimeType.split(";")[0].trim().toLowerCase();
            return base.isEmpty() ? "application/octet-stream" : base;
        }

        private String withTimestampSuffix(String safeName) {
            int dot = safeName.lastIndexOf('.');
            String stamp = "_" + (System.currentTimeMillis() % 100000);
            if (dot > 0) {
                return safeName.substring(0, dot) + stamp + safeName.substring(dot);
            }
            return safeName + stamp;
        }

        private boolean writeViaMediaStore(Uri collectionUri, String relativeDir, String displayName, String mime, byte[] bytes) {
            try {
                ContentValues values = new ContentValues();
                values.put(MediaStore.MediaColumns.DISPLAY_NAME, displayName);
                values.put(MediaStore.MediaColumns.MIME_TYPE, mime);
                values.put(MediaStore.MediaColumns.RELATIVE_PATH, relativeDir);
                values.put(MediaStore.MediaColumns.IS_PENDING, 1);
                ContentResolver resolver = getContentResolver();
                Uri uri = resolver.insert(collectionUri, values);
                if (uri == null) return false;
                try (OutputStream out = resolver.openOutputStream(uri)) {
                    if (out == null) {
                        resolver.delete(uri, null, null);
                        return false;
                    }
                    out.write(bytes);
                    out.flush();
                }
                ContentValues done = new ContentValues();
                done.put(MediaStore.MediaColumns.IS_PENDING, 0);
                resolver.update(uri, done, null, null);
                return true;
            } catch (Exception ignored) {
                return false;
            }
        }

        private boolean writeBytesToDownloads(String fileName, String mimeType, byte[] bytes) {
            String safeName = sanitizeName(fileName);
            String cleanMime = normalizeMime(mimeType);
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    List<String> mimes = new ArrayList<>();
                    mimes.add(cleanMime);
                    if ("text/csv".equals(cleanMime)) {
                        mimes.add("text/comma-separated-values");
                        mimes.add("text/plain");
                    }
                    mimes.add("application/octet-stream");

                    String dlDir = Environment.DIRECTORY_DOWNLOADS + "/AMH";
                    String docDir = Environment.DIRECTORY_DOCUMENTS + "/AMH";
                    String savedName = safeName;
                    boolean ok = false;
                    for (String m : mimes) {
                        if (writeViaMediaStore(MediaStore.Downloads.EXTERNAL_CONTENT_URI, dlDir, safeName, m, bytes)) {
                            ok = true;
                            break;
                        }
                        String uniqueName = withTimestampSuffix(safeName);
                        if (writeViaMediaStore(MediaStore.Downloads.EXTERNAL_CONTENT_URI, dlDir, uniqueName, m, bytes)) {
                            savedName = uniqueName;
                            ok = true;
                            break;
                        }
                    }
                    if (!ok) {
                        for (String m : mimes) {
                            if (writeViaMediaStore(MediaStore.Files.getContentUri("external"), docDir, safeName, m, bytes)) {
                                ok = true;
                                break;
                            }
                        }
                    }
                    if (!ok) return false;
                    final String toastName = savedName;
                    runOnUiThread(() -> Toast.makeText(MainActivity.this, "تم حفظ الملف في التنزيلات/AMH: " + toastName, Toast.LENGTH_LONG).show());
                    return true;
                } else {
                    File dir = new File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "AMH");
                    if (!dir.exists()) dir.mkdirs();
                    File target = new File(dir, safeName);
                    if (target.exists()) {
                        target = new File(dir, withTimestampSuffix(safeName));
                    }
                    try (FileOutputStream fos = new FileOutputStream(target)) {
                        fos.write(bytes);
                        fos.flush();
                    }
                    MediaScannerConnection.scanFile(MainActivity.this, new String[]{target.getAbsolutePath()}, new String[]{cleanMime}, null);
                    final String toastName = target.getName();
                    runOnUiThread(() -> Toast.makeText(MainActivity.this, "تم حفظ الملف في التنزيلات/AMH: " + toastName, Toast.LENGTH_LONG).show());
                    return true;
                }
            } catch (Exception ex) {
                return false;
            }
        }

        @JavascriptInterface
        public boolean saveFile(String fileName, String mimeType, String content) {
            if (content == null) return false;
            return writeBytesToDownloads(fileName, mimeType, content.getBytes(StandardCharsets.UTF_8));
        }

        @JavascriptInterface
        public boolean saveBase64File(String fileName, String mimeType, String base64Data) {
            if (base64Data == null || base64Data.trim().isEmpty()) return false;
            try {
                String clean = base64Data.contains(",") ? base64Data.substring(base64Data.indexOf(",") + 1) : base64Data;
                byte[] decoded = Base64.decode(clean, Base64.DEFAULT);
                return writeBytesToDownloads(fileName, mimeType, decoded);
            } catch (Exception ex) {
                return false;
            }
        }
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        mFileChooserLauncher = registerForActivityResult(
            new ActivityResultContracts.StartActivityForResult(),
            result -> {
                if (mFilePathCallback == null) return;
                Uri[] results = null;
                if (result != null && result.getResultCode() == android.app.Activity.RESULT_OK && result.getData() != null) {
                    Intent data = result.getData();
                    if (data.getClipData() != null && data.getClipData().getItemCount() > 0) {
                        int count = data.getClipData().getItemCount();
                        results = new Uri[count];
                        for (int i = 0; i < count; i++) {
                            results[i] = data.getClipData().getItemAt(i).getUri();
                        }
                    } else if (data.getData() != null) {
                        results = new Uri[]{ data.getData() };
                    }
                }
                mFilePathCallback.onReceiveValue(results);
                mFilePathCallback = null;
            }
        );
        super.onCreate(savedInstanceState);
        NativeNotifyBridge notifyBridge = new NativeNotifyBridge();
        notifyBridge.ensureCallReminderChannel();
        if (this.bridge != null && this.bridge.getWebView() != null) {
            WebView wv = this.bridge.getWebView();
            configureWebViewForAuth(wv);
            NativeFileBridge fileBridge = new NativeFileBridge();
            wv.addJavascriptInterface(new NativeSmsBridge(), "AMHNativeSms");
            wv.addJavascriptInterface(notifyBridge, "AMHNativeNotify");
            wv.addJavascriptInterface(fileBridge, "AMHNativeFiles");
            wv.setDownloadListener((url, userAgent, contentDisposition, mimetype, contentLength) -> {
                if (url == null) return;
                String rawMime = (mimetype != null && !mimetype.trim().isEmpty()) ? mimetype : "application/octet-stream";
                String cleanMime = rawMime.split(";")[0].trim().toLowerCase();
                String guessed = URLUtil.guessFileName(url, contentDisposition, cleanMime);
                if (guessed == null || guessed.trim().isEmpty() || "downloadfile.bin".equalsIgnoreCase(guessed) || guessed.endsWith(".bin")) {
                    String ext = ".dat";
                    if (cleanMime.contains("csv")) ext = ".csv";
                    else if (cleanMime.contains("json")) ext = ".json";
                    else if (cleanMime.contains("pdf")) ext = ".pdf";
                    else if (cleanMime.contains("text/plain")) ext = ".txt";
                    guessed = "AMH-Export-" + System.currentTimeMillis() + ext;
                }
                if (url.startsWith("data:")) {
                    if (url.contains(";base64,")) {
                        fileBridge.saveBase64File(guessed, cleanMime, url);
                    } else {
                        int comma = url.indexOf(",");
                        if (comma >= 0) {
                            fileBridge.saveFile(guessed, cleanMime, Uri.decode(url.substring(comma + 1)));
                        }
                    }
                    return;
                }
                if (url.startsWith("blob:")) {
                    String safeUrlLit = JSONObject.quote(url);
                    String safeNameLit = JSONObject.quote(guessed);
                    String safeMimeLit = JSONObject.quote(cleanMime);
                    String js = "(function(){fetch(" + safeUrlLit + ").then(function(r){return r.blob();}).then(function(b){var fr=new FileReader();fr.onload=function(){if(window.AMHNativeFiles){window.AMHNativeFiles.saveBase64File(" + safeNameLit + "," + safeMimeLit + ",fr.result);}};fr.readAsDataURL(b);}).catch(function(){});})();";
                    runOnUiThread(() -> wv.evaluateJavascript(js, null));
                }
            });
            wv.setWebViewClient(new BridgeWebViewClient(this.bridge) {
                @Override
                public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                    if (request != null && request.getUrl() != null) {
                        if (handleExternalSchemeUri(request.getUrl().toString())) {
                            return true;
                        }
                    }
                    return super.shouldOverrideUrlLoading(view, request);
                }

                @SuppressWarnings("deprecation")
                @Override
                public boolean shouldOverrideUrlLoading(WebView view, String url) {
                    if (handleExternalSchemeUri(url)) {
                        return true;
                    }
                    return super.shouldOverrideUrlLoading(view, url);
                }
            });
            wv.setWebChromeClient(new BridgeWebChromeClient(this.bridge) {
                @Override
                public boolean onShowFileChooser(
                        WebView webView,
                        ValueCallback<Uri[]> filePathCallback,
                        FileChooserParams fileChooserParams) {
                    if (mFilePathCallback != null) {
                        mFilePathCallback.onReceiveValue(null);
                        mFilePathCallback = null;
                    }
                    mFilePathCallback = filePathCallback;
                    try {
                        Intent contentIntent = new Intent(Intent.ACTION_GET_CONTENT);
                        contentIntent.addCategory(Intent.CATEGORY_OPENABLE);
                        contentIntent.setType("*/*");
                        contentIntent.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{
                            "application/gzip",
                            "application/x-gzip",
                            "application/json",
                            "application/octet-stream",
                            "*/*"
                        });
                        Intent chooser = Intent.createChooser(
                            contentIntent,
                            "اختر ملف النسخة الاحتياطية (البلوتوث / التنزيلات / واتساب)"
                        );
                        mFileChooserLauncher.launch(chooser);
                        return true;
                    } catch (Exception ex) {
                        mFilePathCallback = null;
                        return super.onShowFileChooser(webView, filePathCallback, fileChooserParams);
                    }
                }

                @Override
                public void onPermissionRequest(final PermissionRequest request) {
                    Uri origin = request != null ? request.getOrigin() : null;
                    boolean trustedOrigin = origin != null
                        && "https".equalsIgnoreCase(origin.getScheme())
                        && "localhost".equalsIgnoreCase(origin.getHost());
                    runOnUiThread(() -> {
                        if (trustedOrigin) {
                            request.grant(request.getResources());
                        } else if (request != null) {
                            request.deny();
                        }
                    });
                }
            });
            forwardAuthIntentToWebView(getIntent());
        }
        List<String> needed = new ArrayList<>();
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.SEND_SMS) != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.SEND_SMS);
        }
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.READ_PHONE_STATE) != PackageManager.PERMISSION_GRANTED) {
            needed.add(Manifest.permission.READ_PHONE_STATE);
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                needed.add(Manifest.permission.POST_NOTIFICATIONS);
            }
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.READ_MEDIA_IMAGES) != PackageManager.PERMISSION_GRANTED) {
                needed.add(Manifest.permission.READ_MEDIA_IMAGES);
            }
        } else {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) {
                needed.add(Manifest.permission.WRITE_EXTERNAL_STORAGE);
            }
        }
        if (!needed.isEmpty()) {
            ActivityCompat.requestPermissions(this, needed.toArray(new String[0]), DEBT_PERM_REQ);
        }
    }
}
\`;
  fs.writeFileSync(mainActivityPath, nativeMainActivity, 'utf8');
}
console.log('[AMH Debt Collector] Patched AndroidManifest.xml (SEND_SMS + READ_PHONE_STATE) & Dual-SIM MainActivity.java successfully.');
`;

  const buildBat = [
    '@echo off',
    'chcp 65001 >nul',
    'title AMH Debt Collector Only - Build Android APK',
    'echo ==========================================================',
    'echo   Building Debt Collector Only APK (Embedded UI + Cloud Sync)',
    'echo ==========================================================',
    'call npm install',
    'call node fetch-embedded-ui.mjs',
    'if not exist android call npx cap add android',
    'call node patch-android-manifest.mjs',
    'call npx cap sync android',
    'cd android',
    'call gradlew.bat assembleDebug',
    'copy /Y app\\build\\outputs\\apk\\debug\\app-debug.apk ..\\AMH-Debt-Collector.apk >nul 2>nul',
    'echo.',
    'echo [OK] Your Debt Collector Only APK is ready: AMH-Debt-Collector.apk',
    'pause',
    '',
  ].join('\r\n');

  const buildSh = [
    '#!/usr/bin/env bash',
    'set -e',
    'npm install',
    'node fetch-embedded-ui.mjs',
    '[ -d android ] || npx cap add android',
    'node patch-android-manifest.mjs',
    'npx cap sync android',
    'cd android && ./gradlew assembleDebug',
    'cp app/build/outputs/apk/debug/app-debug.apk ../AMH-Debt-Collector.apk',
    'echo "APK Ready: AMH-Debt-Collector.apk"',
    '',
  ].join('\n');

  return {
    safeVersion,
    launchUrl,
    appTitle,
    packageJson,
    capacitorConfig,
    fallbackHtml,
    fetchUiScript,
    patchAndroidManifestJs,
    buildBat,
    buildSh,
  };
}

/**
 * Generates a standalone Android .APK Builder ZIP for the 3rd app:
 * "تطبيق تحصيل الديون فقط" (com.amh.debtcollector) — opens ONLY Debt Collections & Account Statements
 * with 100% embedded local UI & permissions and live automatic cloud sync from the site.
 */
export async function downloadDebtCollectorApkBuilderZip(
  opts: PackageBuilderOptions
): Promise<void> {
  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();
  const [iconBytes, embeddedAssets] = await Promise.all([
    fetchAppIconPngBytes(),
    captureEmbeddedAppShellAssets(),
  ]);
  const collector = buildDebtCollectorAndroidFiles(opts);

  const readmeAr = [
    `حزمة بناء تطبيق تحصيل الديون فقط (AMH-Debt-Collector.apk)`,
    `الإصدار: v${collector.safeVersion}`,
    `معرف الحزمة المستقل: com.amh.debtcollector (يمكن تثبيته بجانب تطبيق AMH الرئيسي بدون تعارض)`,
    `الوظيفة: يفتح تبويب تحصيل الديون وإرسال كشوفات الحساب PDF فقط، ويزامن البيانات تلقائياً من الموقع.`,
    '',
    'خطوات استخراج ملف AMH-Debt-Collector.apk:',
    '1. فك ضغط هذا المجلد.',
    '2. شغّل BUILD-APK.bat (على ويندوز) أو ./build-apk.sh (على لينكس/ماك).',
    '3. سينتج ملف AMH-Debt-Collector.apk جاهز للتثبيت اليدوي على هاتف المحصّل.',
    '',
  ].join('\r\n');

  zip.file('package.json', JSON.stringify(collector.packageJson, null, 2));
  zip.file('capacitor.config.json', JSON.stringify(collector.capacitorConfig, null, 2));
  zip.file('fetch-embedded-ui.mjs', collector.fetchUiScript);
  zip.file('patch-android-manifest.mjs', collector.patchAndroidManifestJs);
  zip.file('BUILD-APK.bat', collector.buildBat);
  zip.file('build-apk.sh', collector.buildSh);
  zip.file('README-AR.txt', readmeAr);

  if (embeddedAssets.length > 0) {
    for (const asset of embeddedAssets) {
      const content =
        asset.relativePath === 'index.html' && typeof asset.content === 'string'
          ? injectDebtCollectorBootFlag(asset.content)
          : asset.content;
      zip.file(`www/${asset.relativePath}`, content);
    }
  } else {
    zip.file('www/index.html', collector.fallbackHtml);
  }
  if (iconBytes) {
    zip.file('icon.png', iconBytes);
  }

  const blob = await zip.generateAsync({ type: 'blob' });
  triggerBlobDownload(`AMH-Debt-Collector-APK-Builder-v${collector.safeVersion}.zip`, blob);
}

/**
 * Optional quick Windows launcher (.bat) for users who want immediate standalone window
 * before building the full .exe installer.
 */
export function downloadWindowsDirectInstallerBat(opts: PackageBuilderOptions) {
  const safeBase = (opts.targetUrl || PERMANENT_SHARED_APP_URL).replace(/\/+$/, '');
  const launchUrl = `${safeBase}/?platform=exe&autosync=1`;
  const safeVersion = (opts.appVersion || LATEST_APP_VERSION).replace(/[^0-9A-Za-z._-]/g, '');

  const batContent = [
    '@echo off',
    'chcp 65001 >nul',
    'title AMH Accounting - Quick Windows Launcher',
    'set "APP_URL=' + launchUrl + '"',
    'set "BROWSER="',
    'if exist "%ProgramFiles(x86)%\\Microsoft\\Edge\\Application\\msedge.exe" set "BROWSER=%ProgramFiles(x86)%\\Microsoft\\Edge\\Application\\msedge.exe"',
    'if not defined BROWSER if exist "%ProgramFiles%\\Microsoft\\Edge\\Application\\msedge.exe" set "BROWSER=%ProgramFiles%\\Microsoft\\Edge\\Application\\msedge.exe"',
    'if not defined BROWSER if exist "%ProgramFiles%\\Google\\Chrome\\Application\\chrome.exe" set "BROWSER=%ProgramFiles%\\Google\\Chrome\\Application\\chrome.exe"',
    'if not defined BROWSER if exist "%ProgramFiles(x86)%\\Google\\Chrome\\Application\\chrome.exe" set "BROWSER=%ProgramFiles(x86)%\\Google\\Chrome\\Application\\chrome.exe"',
    'if not defined BROWSER (',
    '  start "" "%APP_URL%"',
    '  exit /b 0',
    ')',
    'set "PROFILE_DIR=%LOCALAPPDATA%\\AMH-Accounting-Desktop"',
    'if not exist "%PROFILE_DIR%" mkdir "%PROFILE_DIR%"',
    'set "LAUNCH_FLAGS=--app=%APP_URL% --user-data-dir=%PROFILE_DIR% --window-size=1366,860 --no-first-run --no-default-browser-check --disable-extensions --disable-sync --disk-cache-size=134217728"',
    'powershell -NoProfile -ExecutionPolicy Bypass -Command ^',
    '  "$ws = New-Object -ComObject WScript.Shell; ^',
    '   $desk = [Environment]::GetFolderPath(\'Desktop\'); ^',
    '   $start = Join-Path $env:APPDATA \'Microsoft\\Windows\\Start Menu\\Programs\'; ^',
    '   foreach ($dir in @($desk, $start)) { ^',
    '     $s = $ws.CreateShortcut((Join-Path $dir \'AMH Accounting.lnk\')); ^',
    '     $s.TargetPath = \'%BROWSER%\'; ^',
    '     $s.Arguments = \'%LAUNCH_FLAGS%\'; ^',
    '     $s.Description = \'AMH Accounting ERP System\'; ^',
    '     $s.Save(); ^',
    '   }"',
    'start "" "%BROWSER%" %LAUNCH_FLAGS%',
    'exit /b 0',
    '',
  ].join('\r\n');

  const blob = new Blob([batContent], { type: 'application/octet-stream' });
  triggerBlobDownload(`Quick-Launch-AMH-Windows-v${safeVersion}.bat`, blob);
}

/**
 * Packages the complete native C++17 (Win32 + WebView2) standalone Windows desktop solution
 * hosting the exact compiled main Web UI from /api/desktop-cpp-files into a ready-to-build ZIP archive.
 */
export async function downloadCppDesktopZip(appVersion?: string): Promise<void> {
  const headers: Record<string, string> = {};
  try {
    const { auth } = await import('./firebase');
    const token = await auth.currentUser?.getIdToken();
    if (token) headers.Authorization = `Bearer ${token}`;
  } catch {
    // ignore if auth unavailable
  }
  const res = await fetch('/api/desktop-cpp-files', { cache: 'no-store', headers });
  if (!res.ok) {
    throw new Error(
      res.status === 401
        ? 'يرجى تسجيل الدخول أولاً لتحميل ملفات مشروع سطح المكتب C++'
        : 'تعذر جلب ملفات مشروع سطح المكتب C++ (Win32 + WebView2)'
    );
  }
  const payload = (await res.json()) as {
    ok?: boolean;
    files?: Array<{ path: string; content: string; encoding?: 'utf8' | 'base64' }>;
    error?: string;
  };
  if (!payload.ok || !Array.isArray(payload.files) || payload.files.length === 0) {
    throw new Error(payload.error || 'حزمة مشروع C++ فارغة');
  }

  const { default: JSZip } = await import('jszip');
  const zip = new JSZip();
  for (const file of payload.files) {
    if (file.encoding === 'base64') {
      zip.file(file.path, file.content, { base64: true });
    } else {
      zip.file(file.path, file.content);
    }
  }

  const safeVersion = (appVersion || LATEST_APP_VERSION).replace(/[^0-9A-Za-z._-]/g, '');
  const blob = await zip.generateAsync({ type: 'blob' });
  triggerBlobDownload(`AMH-Cpp-Desktop-v${safeVersion}.zip`, blob);
}


