import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import JSZip from 'jszip';
import {
  APP_VERSION_SHORT,
  buildWindowsSetupInstallerExe,
  computePeChecksum,
  FIXED_ORIGIN_PLACEHOLDER,
  LOCAL_EMBEDDED_APP_URL,
  patchExeWithLiveOrigin,
  resolveConfiguredCloudOrigin,
} from '../server/windowsSetupBuilder.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

function assert(cond: unknown, msg: string): asserts cond {
  if (!cond) {
    throw new Error(`[EXE VERIFICATION FAILED] ${msg}`);
  }
}

function verifyPeHeaderAndChecksum(buf: Buffer, label: string) {
  assert(buf.length > 0x400, `${label}: file too small (${buf.length} bytes)`);
  assert(buf.readUInt16LE(0) === 0x5a4d, `${label}: missing MZ header`);
  const peOffset = buf.readUInt32LE(0x3c);
  assert(buf.toString('ascii', peOffset, peOffset + 4) === 'PE\0\0', `${label}: missing PE\\0\\0 signature`);
  const checksumOffset = peOffset + 24 + 64;
  const stored = buf.readUInt32LE(checksumOffset);
  const expected = computePeChecksum(buf, checksumOffset);
  assert(
    stored === expected,
    `${label}: PE checksum mismatch (stored=0x${stored.toString(16)}, expected=0x${expected.toString(16)})`
  );
}

async function main() {
  const distIndex = path.join(ROOT_DIR, 'dist', 'index.html');
  assert(fs.existsSync(distIndex), 'dist/index.html not found! Run `npm run build` first.');

  const targetCloudOrigin = resolveConfiguredCloudOrigin();
  const isCustomPublicOrigin = targetCloudOrigin !== FIXED_ORIGIN_PLACEHOLDER;
  console.log(
    isCustomPublicOrigin
      ? `Building self-contained Windows Desktop Setup Installer (AMH-Accounting-Setup.exe) bound to public cloud origin: ${targetCloudOrigin}`
      : 'Building self-contained Windows Desktop Setup Installer (AMH-Accounting-Setup.exe) with default placeholder origin (set AMH_CLOUD_URL to bind a published public URL)...'
  );
  const { setupExe, launcherExe } = await buildWindowsSetupInstallerExe(targetCloudOrigin);

  // 1. Verify PE headers & checksums
  verifyPeHeaderAndChecksum(setupExe, 'AMH-Accounting-Setup.exe');
  verifyPeHeaderAndChecksum(launcherExe, 'AMH-Accounting.exe (installed launcher)');

  // 2. Verify launcherExe has ZERO trailing spaces and points strictly to embedded localhost
  const launcherUtf16 = launcherExe.toString('utf16le');
  assert(
    launcherUtf16.includes(`--app="${LOCAL_EMBEDDED_APP_URL}"`),
    'Installed launcher does not point to embedded localhost URL'
  );
  assert(
    !launcherUtf16.includes('autosync=1   '),
    'Installed launcher contains trailing spaces inside --app URL!'
  );
  assert(
    !launcherUtf16.includes('ais-pre-'),
    'Installed launcher still references remote ais-pre URL instead of embedded localhost!'
  );
  assert(
    launcherUtf16.includes('launch-amh.vbs'),
    'Installed launcher missing primary launch-amh.vbs delegation'
  );

  assert(
    !launcherUtf16.includes('--kiosk-printing'),
    'Installed launcher still passes --kiosk-printing which silently swallows window.print()!'
  );
  assert(
    launcherUtf16.includes('--disable-background-timer-throttling'),
    'Installed primary EXE (AMH-Accounting.exe) missing --disable-background-timer-throttling'
  );
  assert(
    launcherUtf16.includes('brave.exe'),
    'Installed primary EXE (AMH-Accounting.exe) missing Brave browser fallback'
  );

  const metaVersion = JSON.parse(
    fs.readFileSync(path.join(ROOT_DIR, 'version-meta.json'), 'utf8')
  ) as { version?: string };
  const expectedVer = (metaVersion.version || '2.35.0').trim();
  assert(
    APP_VERSION_SHORT === expectedVer,
    `Expected APP_VERSION_SHORT ${expectedVer}, got ${APP_VERSION_SHORT}`
  );

  // 3. Verify setupExe has ZERO space-padded UTF-16LE URLs and contains rebuilt 4-tab Setup Wizard
  const setupUtf16 = setupExe.toString('utf16le');
  assert(
    !setupUtf16.includes('autosync=1   '),
    'Setup EXE contains space-padded UTF-16LE URL!'
  );
  const setupUtf8 = setupExe.toString('utf8');
  for (const marker of [
    'System.Windows.Forms.TabControl',
    'التثبيت السريع',
    'الربط السحابي',
    'التحديثات والمميزات',
    'الفحص والصيانة',
    'Invoke-AmhBackgroundFn',
    '/api/health',
  ]) {
    assert(setupUtf8.includes(marker), `Setup EXE missing rebuilt 4-tab wizard marker: ${marker}`);
  }

  // 4. Extract embedded amh-bundle.zip directly from setupExe and audit every required file
  const pkSig = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
  const zipStart = setupExe.indexOf(pkSig);
  assert(zipStart > 0, 'Embedded amh-bundle.zip (PK\\x03\\x04) not found in Setup EXE');
  const eocdSig = Buffer.from([0x50, 0x4b, 0x05, 0x06]);
  const eocdPos = setupExe.lastIndexOf(eocdSig);
  assert(eocdPos > zipStart, 'Embedded ZIP EOCD not found in Setup EXE');
  const commentLen = setupExe.readUInt16LE(eocdPos + 20);
  const zipEnd = eocdPos + 22 + commentLen;
  const embeddedZipBuf = setupExe.subarray(zipStart, zipEnd);

  const zip = await JSZip.loadAsync(embeddedZipBuf);
  const allEntries = Object.keys(zip.files).filter((k) => !zip.files[k].dir);

  const requiredFiles = [
    'AMH-Accounting.exe',
    'AMH-Accounting.ico',
    'local-server.ps1',
    'start-local-server.vbs',
    'launch-amh.ps1',
    'launch-amh.vbs',
    'AMH-Control-Center.vbs',
    'setup-wizard.ps1',
    'bridge/bridge.ps1',
    'bridge/start-bridge.vbs',
    'Uninstall-AMH.bat',
    'app-config.json',
    'app/index.html',
  ];
  for (const req of requiredFiles) {
    assert(zip.files[req], `Missing required file in embedded ZIP: ${req}`);
  }

  const appJsFiles = allEntries.filter((e) => e.startsWith('app/assets/') && e.endsWith('.js'));
  const appCssFiles = allEntries.filter((e) => e.startsWith('app/assets/') && e.endsWith('.css'));
  assert(appJsFiles.length > 0, 'No compiled JS bundles found inside embedded app/assets/');
  assert(appCssFiles.length > 0, 'No compiled CSS bundles found inside embedded app/assets/');
  const leakedAistudio = allEntries.filter((e) => e.includes('aistudio/'));
  assert(leakedAistudio.length === 0, `Chat uploads leaked into EXE bundle: ${leakedAistudio.join(', ')}`);

  // 5. Audit embedded local-server.ps1 C# escaping, native dual-mode print engine & launch-amh.ps1
  const localServerText = await zip.files['local-server.ps1'].async('string');
  assert(localServerText.includes('public class AMHLocalUiServer'), 'local-server.ps1 missing AMHLocalUiServer');
  assert(localServerText.includes('Split(new[] { "\\r\\n" }'), 'local-server.ps1 C# \\r\\n escape broken');
  assert(localServerText.includes('Content-Length:\\s*(\\d+)'), 'local-server.ps1 C# regex escape broken');
  assert(localServerText.includes('/__amh_heartbeat'), 'local-server.ps1 missing /__amh_heartbeat');
  assert(localServerText.includes('/__amh_cloud_check'), 'local-server.ps1 missing /__amh_cloud_check');
  assert(localServerText.includes('/__amh_update_cloud'), 'local-server.ps1 missing /__amh_update_cloud');
  assert(localServerText.includes('/__amh_shutdown'), 'local-server.ps1 missing /__amh_shutdown');
  assert(localServerText.includes('ProxyApiRequest'), 'local-server.ps1 missing /api/* proxy');
  assert(localServerText.includes('int reqTimeoutMs = isSseTarget ? 600000 : (isUploadTarget ? 125000 : 75000)'), 'local-server.ps1 missing SSE/upload/cloud proxy timeout');
  assert(localServerText.includes('_backupsDir'), 'local-server.ps1 missing 14-day rolling disk backups');
  assert(localServerText.includes('_lastDailyBackupUtc'), 'local-server.ps1 missing 15-minute daily backup throttle');
  assert(localServerText.includes('X-AMH-Refresh-Token'), 'local-server.ps1 missing X-AMH-Refresh-Token forwarding');
  assert(localServerText.includes('/__amh_print/'), 'local-server.ps1 missing /__amh_print/ route');
  assert(localServerText.includes('/__amh_print/print-raw'), 'local-server.ps1 missing /__amh_print/print-raw');
  assert(localServerText.includes('IsVirtualPrinter'), 'local-server.ps1 missing IsVirtualPrinter filter');
  assert(localServerText.includes('SendGdiImageToPrinter'), 'local-server.ps1 missing GDI fallback SendGdiImageToPrinter');
  assert(localServerText.includes('text/event-stream'), 'local-server.ps1 missing SSE text/event-stream passthrough');
  assert(localServerText.includes('X-Accel-Buffering: no'), 'local-server.ps1 missing unbuffered SSE streaming headers');
  assert(localServerText.includes('عبدالرحمن ظافر'), 'local-server.ps1 missing precise window title match for focus');
  assert(localServerText.includes('/oauth-callback'), 'local-server.ps1 missing /oauth-callback loopback OAuth route');
  assert(localServerText.includes('AMH-Accounting'), 'local-server.ps1 missing unified AMH-Accounting\\Data path');
  assert(localServerText.includes('GZipStream'), 'local-server.ps1 missing .json.gz compressed rolling backups');

  const launchPs1Text = await zip.files['launch-amh.ps1'].async('string');
  const launchPs1Code = launchPs1Text
    .split(/\r?\n/)
    .filter((line) => !line.trim().startsWith('#'))
    .join('\n');
  assert(
    !launchPs1Code.includes('--kiosk-printing'),
    'launch-amh.ps1 still passes --kiosk-printing!'
  );
  assert(
    launchPs1Code.includes('--disable-background-timer-throttling'),
    'launch-amh.ps1 missing --disable-background-timer-throttling'
  );
  assert(
    launchPs1Code.includes('ProgressBar'),
    'launch-amh.ps1 missing Dark-Gold native splash screen'
  );

  const bridgePs1Text = await zip.files['bridge/bridge.ps1'].async('string');
  assert(
    bridgePs1Text.includes('IsVirtualPrinter'),
    'bridge/bridge.ps1 missing IsVirtualPrinter filter'
  );
  assert(
    !bridgePs1Text.includes('$m = $names[0]'),
    'bridge/bridge.ps1 still contains the virtual-printer fallback bug ($m = $names[0])!'
  );

  // Verify embedded app-config.json contains the resolved cloudOrigin
  const appConfigJson = JSON.parse(await zip.files['app-config.json'].async('string')) as {
    cloudOrigin?: string;
    version?: string;
  };
  assert(
    appConfigJson.cloudOrigin === targetCloudOrigin,
    `Embedded app-config.json cloudOrigin mismatch: expected ${targetCloudOrigin}, got ${appConfigJson.cloudOrigin}`
  );

  // 6. Test runtime origin patching when built with the fixed placeholder slot
  if (!isCustomPublicOrigin) {
    const patchedTest = patchExeWithLiveOrigin(setupExe, 'https://amh-erp-live.example.com');
    verifyPeHeaderAndChecksum(patchedTest, 'Patched AMH-Accounting-Setup.exe');
    assert(
      patchedTest.includes(Buffer.from('https://amh-erp-live.example.com', 'utf8')),
      'Runtime ASCII origin patching failed'
    );
    assert(
      !patchedTest.toString('utf16le').includes('autosync=1   '),
      'Patched EXE introduced space-padded UTF-16LE URL'
    );
  }

  // 7. Write outputs to public/downloads/ and dist/downloads/
  const outDirs = [
    path.join(ROOT_DIR, 'public', 'downloads'),
    path.join(ROOT_DIR, 'dist', 'downloads'),
  ];
  for (const dir of outDirs) {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'AMH-Accounting-Setup.exe'), setupExe);
    fs.writeFileSync(path.join(dir, 'AMH-Accounting.exe'), launcherExe);
  }

  console.log('✅ Self-contained Windows Desktop Setup EXE built & verified successfully!');
  console.log(`   - Setup EXE size: ${(setupExe.length / (1024 * 1024)).toFixed(2)} MB (${setupExe.length} bytes)`);
  console.log(`   - Installed Launcher EXE size: ${(launcherExe.length / 1024).toFixed(1)} KB`);
  console.log(`   - Embedded ZIP entries: ${allEntries.length} files (${appJsFiles.length} JS chunks, ${appCssFiles.length} CSS bundles)`);
  console.log(`   - Embedded local URL: ${LOCAL_EMBEDDED_APP_URL}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
