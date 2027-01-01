import {
  CASHBOX_LABELS,
  formatMoney,
  getStockTransferTitle,
  INVOICE_TYPE_LABELS,
  Invoice,
  PAYMENT_METHOD_LABELS,
  REPAIR_CARD_TYPE_LABELS,
  RepairCard,
  StockTransferSlip,
  VOUCHER_TYPE_LABELS,
  Voucher,
  WAREHOUSE_LABELS,
  WorkspaceSettings,
} from '../types/amh';
import { amountToArabicWords } from './arabicTafqeet';
import { printHtmlDocument } from './htmlPrint';

export type ThermalPaperWidth = '80mm' | '58mm';
export type ThermalCutMode = 'full' | 'partial' | 'dual_customer_and_tag';
export type BixolonConnectionMethod =
  | 'windows_raw_spooler'
  | 'auto_driver'
  | 'webusb'
  | 'webserial'
  | 'webprint_sdk';

export interface BixolonPrinterPreferences {
  paperWidth: ThermalPaperWidth;
  autoCut: boolean;
  cutMode: ThermalCutMode;
  showPrice: boolean;
  connectionMethod: BixolonConnectionMethod;
  webPrintSdkUrl: string;
  webPrintPrinterName: string;
  autoPrintOnCreate: boolean;
  feedLinesBeforeCut: number;
  neverShowBrowserDialog: boolean;
}

export interface BixolonDeviceStatus {
  connected: boolean;
  silentReady: boolean;
  method: BixolonConnectionMethod;
  deviceName: string;
  vendorId?: number;
  productId?: number;
  message: string;
}

const STORAGE_KEY = 'amh_bixolon_printer_prefs_v2';

// Official USB Vendor IDs for BIXOLON Co., Ltd. and compatible POS thermal printers
export const BIXOLON_USB_VENDOR_IDS = [
  0x1504, // BIXOLON Co., Ltd. (SRP-350, SRP-330, SRP-Q300, SRP-E300, SRP-F310, SLP-DX220, etc.)
  0x0419, // Samsung / BIXOLON legacy ID
  0x04b8, // Epson ESC/POS compatible mode
];

export interface AutoPrintOnSaveSettings {
  autoPrintInvoicesOnSave: boolean;
  autoPrintVouchersOnSave: boolean;
  autoPrintRepairsOnSave: boolean;
}

const AUTO_PRINT_SETTINGS_KEY = 'amh_auto_print_settings_v2';

const DEFAULT_AUTO_PRINT_SETTINGS: AutoPrintOnSaveSettings = {
  autoPrintInvoicesOnSave: false,
  autoPrintVouchersOnSave: false,
  autoPrintRepairsOnSave: false,
};

type AutoPrintSettingsListener = (settings: AutoPrintOnSaveSettings) => void;
const autoPrintListeners = new Set<AutoPrintSettingsListener>();

export function loadAutoPrintSettings(): AutoPrintOnSaveSettings {
  if (typeof window === 'undefined') return DEFAULT_AUTO_PRINT_SETTINGS;
  try {
    const raw = window.localStorage.getItem(AUTO_PRINT_SETTINGS_KEY);
    if (!raw) return DEFAULT_AUTO_PRINT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<AutoPrintOnSaveSettings>;
    return {
      autoPrintInvoicesOnSave: parsed.autoPrintInvoicesOnSave === true,
      autoPrintVouchersOnSave: parsed.autoPrintVouchersOnSave === true,
      autoPrintRepairsOnSave: parsed.autoPrintRepairsOnSave === true,
    };
  } catch {
    return DEFAULT_AUTO_PRINT_SETTINGS;
  }
}

export function saveAutoPrintSettings(patch: Partial<AutoPrintOnSaveSettings>): AutoPrintOnSaveSettings {
  const current = loadAutoPrintSettings();
  const next: AutoPrintOnSaveSettings = {
    autoPrintInvoicesOnSave:
      typeof patch.autoPrintInvoicesOnSave === 'boolean'
        ? patch.autoPrintInvoicesOnSave
        : current.autoPrintInvoicesOnSave,
    autoPrintVouchersOnSave:
      typeof patch.autoPrintVouchersOnSave === 'boolean'
        ? patch.autoPrintVouchersOnSave
        : current.autoPrintVouchersOnSave,
    autoPrintRepairsOnSave:
      typeof patch.autoPrintRepairsOnSave === 'boolean'
        ? patch.autoPrintRepairsOnSave
        : current.autoPrintRepairsOnSave,
  };
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(AUTO_PRINT_SETTINGS_KEY, JSON.stringify(next));
    } catch {
      // ignore storage errors
    }
  }
  autoPrintListeners.forEach((cb) => {
    try {
      cb(next);
    } catch {
      // ignore listener errors
    }
  });
  return next;
}

export function subscribeAutoPrintSettings(listener: AutoPrintSettingsListener): () => void {
  autoPrintListeners.add(listener);
  return () => {
    autoPrintListeners.delete(listener);
  };
}

const DEFAULT_PREFS: BixolonPrinterPreferences = {
  paperWidth: '80mm',
  autoCut: true,
  cutMode: 'dual_customer_and_tag',
  showPrice: false,
  connectionMethod: 'auto_driver',
  webPrintSdkUrl: 'http://127.0.0.1:18080/WebPrintSDK',
  webPrintPrinterName: 'Printer1',
  autoPrintOnCreate: false,
  feedLinesBeforeCut: 1,
  neverShowBrowserDialog: true,
};

export function loadBixolonPreferences(): BixolonPrinterPreferences {
  if (typeof window === 'undefined') return DEFAULT_PREFS;
  const autoPrint = loadAutoPrintSettings();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return {
        ...DEFAULT_PREFS,
        autoPrintOnCreate: autoPrint.autoPrintRepairsOnSave,
      };
    }
    const parsed = JSON.parse(raw) as Partial<BixolonPrinterPreferences>;
    return {
      paperWidth: parsed.paperWidth === '58mm' ? '58mm' : '80mm',
      autoCut: parsed.autoCut ?? true,
      cutMode:
        parsed.cutMode === 'full' ||
        parsed.cutMode === 'partial' ||
        parsed.cutMode === 'dual_customer_and_tag'
          ? parsed.cutMode
          : 'dual_customer_and_tag',
      showPrice: parsed.showPrice ?? false,
      connectionMethod:
        parsed.connectionMethod === 'webusb' ||
        parsed.connectionMethod === 'webserial' ||
        parsed.connectionMethod === 'webprint_sdk'
          ? parsed.connectionMethod
          : 'auto_driver',
      webPrintSdkUrl: parsed.webPrintSdkUrl || DEFAULT_PREFS.webPrintSdkUrl,
      webPrintPrinterName: parsed.webPrintPrinterName || DEFAULT_PREFS.webPrintPrinterName,
      autoPrintOnCreate: autoPrint.autoPrintRepairsOnSave,
      feedLinesBeforeCut:
        typeof parsed.feedLinesBeforeCut === 'number'
          ? Math.min(4, Math.max(0, parsed.feedLinesBeforeCut))
          : 1,
      neverShowBrowserDialog: parsed.neverShowBrowserDialog ?? true,
    };
  } catch {
    return {
      ...DEFAULT_PREFS,
      autoPrintOnCreate: autoPrint.autoPrintRepairsOnSave,
    };
  }
}

type PrefsListener = (prefs: BixolonPrinterPreferences) => void;
const prefsListeners = new Set<PrefsListener>();

export function subscribeBixolonPreferences(listener: PrefsListener): () => void {
  prefsListeners.add(listener);
  listener(loadBixolonPreferences());
  return () => {
    prefsListeners.delete(listener);
  };
}

export function saveBixolonPreferences(prefs: BixolonPrinterPreferences): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
    saveAutoPrintSettings({ autoPrintRepairsOnSave: prefs.autoPrintOnCreate === true });
    prefsListeners.forEach((cb) => {
      try {
        cb(prefs);
      } catch {
        // ignore listener errors
      }
    });
  } catch {
    // ignore storage errors
  }
}

// Minimal WebUSB / WebSerial TypeScript declarations for browsers supporting them
interface UsbEndpoint {
  endpointNumber: number;
  direction: 'in' | 'out';
  type: 'bulk' | 'interrupt' | 'isochronous';
}
interface UsbAlternateInterface {
  alternateSetting: number;
  interfaceClass: number;
  endpoints: UsbEndpoint[];
}
interface UsbInterface {
  interfaceNumber: number;
  claimed: boolean;
  alternates: UsbAlternateInterface[];
}
interface UsbConfiguration {
  configurationValue: number;
  interfaces: UsbInterface[];
}
interface UsbDevice {
  vendorId: number;
  productId: number;
  productName?: string;
  manufacturerName?: string;
  opened: boolean;
  configuration?: UsbConfiguration;
  configurations: UsbConfiguration[];
  open(): Promise<void>;
  close(): Promise<void>;
  selectConfiguration(configurationValue: number): Promise<void>;
  claimInterface(interfaceNumber: number): Promise<void>;
  transferOut(endpointNumber: number, data: Uint8Array | BufferSource): Promise<{ status: string }>;
}

interface SerialPortInstance {
  open(options: { baudRate: number }): Promise<void>;
  close(): Promise<void>;
  writable?: WritableStream<Uint8Array> | null;
  getInfo?: () => { usbVendorId?: number; usbProductId?: number };
}

let activeUsbDevice: UsbDevice | null = null;
let activeSerialPort: SerialPortInstance | null = null;
let localRawBridgeStatus: 'unknown' | 'available' | 'unavailable' = 'unknown';
let detectedBridgePrinterName: string | null = null;
let detectedBridgePrinters: string[] = [];
let activeBridgePrintEndpoint: string = 'http://127.0.0.1:45732/print-raw';
let localRawBridgeWarmupStarted = false;
let activeBridgeProbePromise: Promise<boolean> | null = null;
let lastBridgeProbeAt = 0;

const VIRTUAL_PRINTER_REGEX =
  /Microsoft Print to PDF|Microsoft XPS|OneNote|Fax|Send To|Adobe PDF|Foxit|CutePDF|PDFCreator|WebEx|AnyDesk|Snagit|doPDF|PrimoPDF|Bullzip/i;

function isVirtualWindowsPrinter(name?: string | null): boolean {
  if (!name || !name.trim()) return true;
  return VIRTUAL_PRINTER_REGEX.test(name.trim());
}

function isRunningOnLocalEmbeddedDesktop(): boolean {
  if (typeof window === 'undefined') return false;
  const host = (window.location.hostname || '').toLowerCase();
  const port = window.location.port || '';
  return (host === 'localhost' || host === '127.0.0.1') && port === '45731';
}

type BridgeStatusListener = (status: {
  bridgeAvailable: boolean;
  printerName: string | null;
  printers: string[];
  usbConnected: boolean;
  serialConnected: boolean;
}) => void;

const bridgeStatusListeners = new Set<BridgeStatusListener>();

function notifyBridgeStatusListeners(): void {
  const snapshot = getSilentPrintTransportStatus();
  bridgeStatusListeners.forEach((fn) => {
    try {
      fn(snapshot);
    } catch {
      // ignore listener error
    }
  });
}

export function getSilentPrintTransportStatus(): {
  bridgeAvailable: boolean;
  printerName: string | null;
  printers: string[];
  usbConnected: boolean;
  serialConnected: boolean;
} {
  return {
    bridgeAvailable: localRawBridgeStatus === 'available',
    printerName: detectedBridgePrinterName,
    printers: detectedBridgePrinters,
    usbConnected: Boolean(activeUsbDevice),
    serialConnected: Boolean(activeSerialPort),
  };
}

export function subscribeBixolonBridgeStatus(listener: BridgeStatusListener): () => void {
  bridgeStatusListeners.add(listener);
  listener(getSilentPrintTransportStatus());
  return () => {
    bridgeStatusListeners.delete(listener);
  };
}

/**
 * Helper for Chromium Private Network Access (PNA) loopback fetches:
 * Passes `targetAddressSpace: 'loopback'` first, and cleanly falls back to standard fetch
 * on browsers or environments that throw TypeError on the unknown/unsupported option.
 */
async function fetchLoopbackWithPnaFallback(
  url: string,
  init: RequestInit & { targetAddressSpace?: string }
): Promise<Response> {
  if (init.mode === 'cors') {
    try {
      return await fetch(url, {
        ...init,
        targetAddressSpace: 'loopback',
      } as RequestInit);
    } catch (err) {
      if (err instanceof TypeError) {
        const { targetAddressSpace: _unused, ...plainInit } = init;
        return fetch(url, plainInit);
      }
      throw err;
    }
  }
  const { targetAddressSpace: _unused, ...plainInit } = init;
  return fetch(url, plainInit);
}

/**
 * Probes BOTH the same-origin embedded desktop printer engine (`/__amh_print/status` on localhost:45731)
 * AND the standalone Windows Raw Spooler Bridge (`127.0.0.1:45732` & `localhost:45732`).
 * Strictly verifies that a REAL physical printer exists (rejects virtual PDF/XPS/OneNote/Fax printers
 * so clicks NEVER silently disappear into "Microsoft Print to PDF"!).
 */
const BRIDGE_OPT_IN_KEY = 'amh_bixolon_bridge_enabled';

function shouldAutoProbeLocalBridge(): boolean {
  if (typeof window === 'undefined') return false;
  if (isRunningOnLocalEmbeddedDesktop()) return true;
  try {
    return window.localStorage.getItem(BRIDGE_OPT_IN_KEY) === '1';
  } catch {
    return false;
  }
}

export async function probeLocalRawBridgeNow(timeoutMs = 950): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  if (activeBridgeProbePromise) return activeBridgeProbePromise;

  const tryProbeEndpoint = async (
    statusUrl: string,
    printUrl: string,
    sameOrigin: boolean
  ): Promise<boolean> => {
    const probeController = new AbortController();
    const probeTimer = window.setTimeout(() => probeController.abort(), timeoutMs);
    const cacheBust = statusUrl.includes('?') ? `&_t=${Date.now()}` : `?_t=${Date.now()}`;
    try {
      const res = await fetchLoopbackWithPnaFallback(`${statusUrl}${cacheBust}`, {
        method: 'GET',
        mode: sameOrigin ? 'same-origin' : 'cors',
        signal: probeController.signal,
      });
      if (!res.ok) return false;
      let data: {
        ok?: boolean;
        hasPhysicalPrinter?: boolean;
        printer?: string;
        printers?: string[];
      } | null = null;
      try {
        data = (await res.json()) as {
          ok?: boolean;
          hasPhysicalPrinter?: boolean;
          printer?: string;
          printers?: string[];
        };
      } catch {
        return false;
      }
      if (!data || data.ok === false) return false;

      const physicalPrinters = Array.isArray(data.printers)
        ? data.printers.filter((p) => typeof p === 'string' && !isVirtualWindowsPrinter(p))
        : [];
      const reportedPrinter = typeof data.printer === 'string' ? data.printer.trim() : '';
      const validPrinter = !isVirtualWindowsPrinter(reportedPrinter)
        ? reportedPrinter
        : physicalPrinters[0] || '';

      if (data.hasPhysicalPrinter === false || !validPrinter) {
        detectedBridgePrinters = physicalPrinters;
        detectedBridgePrinterName = null;
        return false;
      }

      localRawBridgeStatus = 'available';
      detectedBridgePrinterName = validPrinter;
      detectedBridgePrinters = physicalPrinters.length > 0 ? physicalPrinters : [validPrinter];
      activeBridgePrintEndpoint = printUrl;
      notifyBridgeStatusListeners();
      return true;
    } catch {
      return false;
    } finally {
      window.clearTimeout(probeTimer);
    }
  };

  activeBridgeProbePromise = (async () => {
    try {
      const probeTasks: Array<Promise<boolean>> = [];

      // 1. Inside the self-contained Desktop EXE (localhost:45731), check same-origin built-in C# printer engine FIRST
      if (isRunningOnLocalEmbeddedDesktop()) {
        probeTasks.push(
          tryProbeEndpoint('/__amh_print/status', '/__amh_print/print-raw', true)
        );
      }

      // 2. Probe standalone Windows Raw Spooler Bridge on both 127.0.0.1 and localhost (port 45732)
      probeTasks.push(
        tryProbeEndpoint('http://127.0.0.1:45732/', 'http://127.0.0.1:45732/print-raw', false),
        tryProbeEndpoint('http://localhost:45732/', 'http://localhost:45732/print-raw', false)
      );

      // 3. If running in browser on Windows while installed AMH Desktop Server is active on 45731
      if (!isRunningOnLocalEmbeddedDesktop()) {
        probeTasks.push(
          tryProbeEndpoint(
            'http://127.0.0.1:45731/__amh_print/status',
            'http://127.0.0.1:45731/__amh_print/print-raw',
            false
          ),
          tryProbeEndpoint(
            'http://localhost:45731/__amh_print/status',
            'http://localhost:45731/__amh_print/print-raw',
            false
          )
        );
      }

      const results = await Promise.all(probeTasks);
      if (results.some(Boolean)) {
        lastBridgeProbeAt = Date.now();
        try {
          window.localStorage.setItem(BRIDGE_OPT_IN_KEY, '1');
        } catch {
          // ignore storage errors
        }
        return true;
      }

      lastBridgeProbeAt = Date.now();
      localRawBridgeStatus = 'unavailable';
      notifyBridgeStatusListeners();
      return false;
    } finally {
      activeBridgeProbePromise = null;
    }
  })();

  return activeBridgeProbePromise;
}

/**
 * Ensures direct click-to-print never wastes >420ms probing localhost, while still
 * catching a freshly started Windows Raw Bridge (`127.0.0.1:45732` / `localhost:45732`) if >2.5s elapsed.
 */
async function ensureFastBridgeStatusBeforePrint(): Promise<void> {
  if (localRawBridgeStatus === 'available' || activeUsbDevice || activeSerialPort) {
    return;
  }
  if (localRawBridgeStatus === 'unknown' || Date.now() - lastBridgeProbeAt > 2500) {
    await probeLocalRawBridgeNow(420);
  }
}

export function warmUpBixolonTransports(): void {
  if (typeof window === 'undefined' || localRawBridgeWarmupStarted) return;
  localRawBridgeWarmupStarted = true;

  // 1. Only auto-probe localhost printer bridges inside the embedded desktop EXE or when previously enabled
  // so standard web browsers are never flooded with loopback CORS/PNA errors.
  if (shouldAutoProbeLocalBridge()) {
    const attemptProbe = () => {
      if (localRawBridgeStatus === 'available') return;
      void probeLocalRawBridgeNow(600);
    };
    attemptProbe();
    window.setTimeout(attemptProbe, 2500);
    window.setTimeout(attemptProbe, 6000);
    window.setTimeout(attemptProbe, 12000);

    // Lightweight 4s poll ONLY while disconnected and tab is visible so double-clicking AMH-Direct-Print.bat flips badge to Ready automatically
    window.setInterval(() => {
      if (
        localRawBridgeStatus !== 'available' &&
        typeof document !== 'undefined' &&
        document.visibilityState === 'visible'
      ) {
        void probeLocalRawBridgeNow(450);
      }
    }, 4000);

    // Re-check whenever user switches back to the app
    window.addEventListener('focus', () => {
      if (localRawBridgeStatus !== 'available') {
        void probeLocalRawBridgeNow(500);
      }
    });
  }

  // 2. Background check for already-paired WebUSB / WebSerial printers
  void detectConnectedBixolonPrinter({ skipBridgeProbe: !shouldAutoProbeLocalBridge() }).catch(() => {
    // ignore
  });
}

if (typeof window !== 'undefined') {
  warmUpBixolonTransports();
}

/**
 * Checks Local Windows Raw Spooler Bridge, already-authorized WebUSB / WebSerial devices
 * to inspect true silent zero-dialog BIXOLON thermal readiness.
 */
export async function detectConnectedBixolonPrinter(options?: {
  skipBridgeProbe?: boolean;
}): Promise<BixolonDeviceStatus> {
  if (typeof navigator === 'undefined') {
    return {
      connected: false,
      silentReady: false,
      method: 'auto_driver',
      deviceName: 'غير جاهز للطباعة الصامتة (المتصفح)',
      message: 'الطباعة الصامتة بدون نافذة غير متاحة في بيئة العرض الحالية.',
    };
  }

  // 0. Check Local Windows Raw Spooler Bridge (127.0.0.1:45732 / localhost:45732) — ZERO browser print dialog!
  if (
    localRawBridgeStatus === 'available' ||
    (!options?.skipBridgeProbe && (await probeLocalRawBridgeNow(650)))
  ) {
    const pName = detectedBridgePrinterName || 'BIXOLON SRP-350V';
    return {
      connected: true,
      silentReady: true,
      method: 'windows_raw_spooler',
      deviceName: `${pName} (طباعة صامتة بدون نافذة ✓)`,
      message: `جاهز ✓ — متصل مباشرة بجسر الطباعة الحرارية الصامتة على ${pName} بدون فتح نافذة الطابعة أبداً`,
    };
  }

  // 1. Check WebUSB for already paired BIXOLON printers
  const navWithUsb = navigator as Navigator & {
    usb?: {
      getDevices(): Promise<UsbDevice[]>;
      requestDevice(options: { filters: Array<Record<string, number>> }): Promise<UsbDevice>;
    };
  };

  if (navWithUsb.usb) {
    try {
      const devices = await navWithUsb.usb.getDevices();
      const bixolon =
        devices.find((d) => BIXOLON_USB_VENDOR_IDS.includes(d.vendorId)) || devices[0];
      if (bixolon) {
        activeUsbDevice = bixolon;
        notifyBridgeStatusListeners();
        const label =
          bixolon.productName ||
          (bixolon.vendorId === 0x1504 ? 'BIXOLON Thermal Printer (USB)' : 'Thermal POS Printer');
        return {
          connected: true,
          silentReady: true,
          method: 'webusb',
          deviceName: `${label} (USB صامت ✓)`,
          vendorId: bixolon.vendorId,
          productId: bixolon.productId,
          message: `جاهز ✓ — متصل مباشرة عبر USB مع طابعة ${label} بدون نافذة المتصفح`,
        };
      }
    } catch {
      // WebUSB may be restricted by iframe permissions; fall through cleanly
    }
  }

  // 2. Check WebSerial for already paired COM ports
  const navWithSerial = navigator as Navigator & {
    serial?: {
      getPorts(): Promise<SerialPortInstance[]>;
      requestPort(): Promise<SerialPortInstance>;
    };
  };

  if (navWithSerial.serial) {
    try {
      const ports = await navWithSerial.serial.getPorts();
      if (ports.length > 0) {
        const port = ports[0];
        activeSerialPort = port;
        notifyBridgeStatusListeners();
        const info = port.getInfo?.() || {};
        const isBix = info.usbVendorId === 0x1504;
        return {
          connected: true,
          silentReady: true,
          method: 'webserial',
          deviceName: isBix ? 'BIXOLON Serial/COM (صامت ✓)' : 'طابعة حرارية منفذ COM/Serial (صامت ✓)',
          vendorId: info.usbVendorId,
          productId: info.usbProductId,
          message: 'جاهز ✓ — متصل مباشرة عبر منفذ COM/Serial بدون نافذة المتصفح',
        };
      }
    } catch {
      // ignore
    }
  }

  return {
    connected: false,
    silentReady: false,
    method: 'auto_driver',
    deviceName: 'غير جاهز للطباعة الصامتة (AMH-Direct-Print.bat غير مشغّل)',
    message:
      'جسر الطباعة الصامتة غير متصل بعد — اضغط «تفعيل بدون نافذة» وشغّل AMH-Direct-Print.bat مرة واحدة ليطبع فوراً بدون نافذة المتصفح أبداً.',
  };
}

/**
 * Explicitly prompts user to pair a BIXOLON USB printer via WebUSB or Serial COM port.
 */
export async function pairBixolonPrinterInteractive(
  preferred: 'webusb' | 'webserial' = 'webusb'
): Promise<BixolonDeviceStatus> {
  if (typeof navigator === 'undefined') {
    return detectConnectedBixolonPrinter();
  }

  if (preferred === 'webusb') {
    const navWithUsb = navigator as Navigator & {
      usb?: {
        requestDevice(options: { filters: Array<Record<string, number>> }): Promise<UsbDevice>;
      };
    };
    if (navWithUsb.usb) {
      try {
        const device = await navWithUsb.usb.requestDevice({
          filters: [
            { vendorId: 0x1504 }, // BIXOLON Co., Ltd.
            { vendorId: 0x0419 }, // Samsung / BIXOLON
            { classCode: 0x07 }, // Any USB Printer Class device
          ],
        });
        activeUsbDevice = device;
        notifyBridgeStatusListeners();
        const name =
          device.productName ||
          (device.vendorId === 0x1504 ? 'BIXOLON Thermal Printer' : 'USB Thermal Printer');
        return {
          connected: true,
          silentReady: true,
          method: 'webusb',
          deviceName: `${name} (USB صامت ✓)`,
          vendorId: device.vendorId,
          productId: device.productId,
          message: `تم الاقتران بنجاح مع طابعة ${name} عبر USB وتفعيل القص التلقائي بدون نافذة ✓`,
        };
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (msg.toLowerCase().includes('policy') || msg.toLowerCase().includes('security')) {
          return {
            connected: false,
            silentReady: false,
            method: 'auto_driver',
            deviceName: 'تعريف نظام ويندوز (استخدم AMH-Direct-Print.bat)',
            message:
              'المتصفح قيّد WebUSB داخل النافذة — شغّل AMH-Direct-Print.bat لتفعيل الطباعة الصامتة المباشرة بدون نافذة.',
          };
        }
        throw new Error(
          'على ويندوز تستخدم طابعة BIXOLON تعريف النظام وليس WinUSB — شغّل AMH-Direct-Print.bat لتفعيل الطباعة الصامتة مباشرة.'
        );
      }
    }
  }

  if (preferred === 'webserial') {
    const navWithSerial = navigator as Navigator & {
      serial?: {
        requestPort(): Promise<SerialPortInstance>;
      };
    };
    if (navWithSerial.serial) {
      try {
        const port = await navWithSerial.serial.requestPort();
        activeSerialPort = port;
        notifyBridgeStatusListeners();
        return {
          connected: true,
          silentReady: true,
          method: 'webserial',
          deviceName: 'BIXOLON COM / Serial Printer (صامت ✓)',
          message: 'تم الاقتران بمنفذ طابعة BIXOLON التسلسلي وتفعيل القص التلقائي بدون نافذة ✓',
        };
      } catch {
        throw new Error('لم يتم اختيار منفذ الطابعة التسلسلي COM.');
      }
    }
  }

  return detectConnectedBixolonPrinter();
}

/**
 * Generates a deterministic Code-128 style bar pattern for drawing on the thermal canvas
 */
function drawBarcodeOnCanvas(
  ctx: CanvasRenderingContext2D,
  code: string,
  x: number,
  y: number,
  width: number,
  height: number
) {
  const safe = (code || 'MNT-001').trim();
  const bits: number[] = [1, 1, 0, 1, 0, 0, 1, 0, 0];
  for (let i = 0; i < safe.length; i++) {
    const c = safe.charCodeAt(i);
    bits.push(
      1,
      (c >> 6) & 1,
      0,
      (c >> 5) & 1,
      1,
      (c >> 4) & 1,
      (c >> 3) & 1,
      0,
      (c >> 2) & 1,
      (c >> 1) & 1,
      c & 1,
      0
    );
  }
  bits.push(1, 1, 0, 0, 0, 1, 1, 1, 0, 1, 0, 1, 1);

  const barW = Math.max(1, Math.floor(width / bits.length));
  const totalW = barW * bits.length;
  const startX = x + Math.floor((width - totalW) / 2);

  ctx.fillStyle = '#000000';
  for (let i = 0; i < bits.length; i++) {
    if (bits[i] === 1) {
      ctx.fillRect(startX + i * barW, y, barW, height);
    }
  }
}

/**
 * Renders the Arabic RTL Maintenance Card onto an offscreen monochrome canvas
 * so it can be converted into a BIXOLON ESC/POS Raster Bit-Image (`GS v 0`).
 */
/**
 * Renders the Arabic RTL Maintenance Card onto an offscreen monochrome canvas
 * calibrated for BIXOLON SRP-350V (72mm / 576 dots at 203 DPI or 512 dots at 180 DPI)
 * with zero wasted top/bottom/side margins.
 */
function renderRepairTicketToCanvas(
  repair: RepairCard,
  settings: WorkspaceSettings,
  paperWidth: ThermalPaperWidth,
  variant: 'customer_receipt' | 'device_tag',
  showPrice = false
): HTMLCanvasElement {
  const dotsWidth = paperWidth === '58mm' ? 384 : 576; // 72mm active print head on BIXOLON SRP-350V
  const pad = 24; // 24 dots (~3mm) safe margin on both right and left edges so zero text is ever clipped
  const innerW = dotsWidth - pad * 2;

  const canvas = document.createElement('canvas');
  canvas.width = dotsWidth;
  canvas.height = variant === 'device_tag' ? 420 : 860;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#000000';
  ctx.strokeStyle = '#000000';
  ctx.textBaseline = 'top';

  let y = 2;

  const drawCenteredText = (text: string, font: string, stepY: number) => {
    ctx.font = font;
    ctx.textAlign = 'center';
    ctx.direction = 'rtl';
    ctx.fillText(text, dotsWidth / 2, y, innerW);
    y += stepY;
  };

  const drawRow = (label: string, value: string, boldValue = false) => {
    ctx.font = 'bold 19px Cairo, Tahoma, sans-serif';
    ctx.textAlign = 'right';
    ctx.direction = 'rtl';
    ctx.fillText(label, dotsWidth - pad, y);

    ctx.font = `${boldValue ? 'bold' : 'normal'} 19px Cairo, Tahoma, monospace`;
    ctx.textAlign = 'left';
    ctx.direction = 'ltr';
    ctx.fillText(value || '—', pad, y, innerW * 0.65);
    y += 24;
  };

  const drawDivider = (thick = false) => {
    y += 2;
    ctx.lineWidth = thick ? 2.5 : 1.2;
    ctx.beginPath();
    ctx.moveTo(pad, y);
    ctx.lineTo(dotsWidth - pad, y);
    ctx.stroke();
    y += 5;
  };

  if (variant === 'device_tag') {
    // Compact Workshop Device Sticker/Tag (بحجم النص فقط بدون هوامش)
    drawCenteredText(
      `لاصق جهاز للورشة — ${settings.companyName}`,
      'bold 19px Cairo, Tahoma, sans-serif',
      23
    );
    drawDivider(true);
    drawRow('البطاقة:', repair.ticketNo, true);
    drawRow('العميل:', repair.customerName, true);
    drawRow('الهاتف:', repair.customerPhone || '—', true);
    drawRow('الجهاز:', `${repair.deviceBrand || ''} ${repair.deviceModel}`.trim(), true);
    if (repair.imei) drawRow('IMEI:', repair.imei);
    if (repair.passcode) drawRow('رمز القفل:', repair.passcode, true);
    drawRow('المهندس:', repair.technicianName || 'المهندس عبدالرحمن ظافر');
    drawRow('الدفعة المقدمة:', formatMoney(repair.advancePaid, repair.currency || settings.baseCurrency), true);
    drawRow('المتبقي:', formatMoney(repair.remainingAmount ?? Math.max(0, (repair.totalCost || 0) - (repair.advancePaid || 0)), repair.currency || settings.baseCurrency), true);
    drawDivider(false);
    drawCenteredText(`العطل: ${repair.reportedFault}`, 'bold 20px Cairo, Tahoma, sans-serif', 25);
    drawBarcodeOnCanvas(ctx, repair.ticketNo, pad + 16, y, innerW - 32, 38);
    y += 40;
    drawCenteredText(repair.ticketNo, 'bold 18px monospace', 20);
  } else {
    // Compact Customer Thermal Maintenance Receipt (بحجم النص فقط بدون فراغ)
    drawCenteredText(
      settings.companyName || 'AMH للإلكترونيات والصيانة',
      'bold 23px Cairo, Tahoma, sans-serif',
      27
    );
    if (settings.companyPhone) {
      drawCenteredText(
        `${settings.companyAddress || ''} | ${settings.companyPhone}`,
        '16px Cairo, Tahoma, sans-serif',
        20
      );
    }
    drawCenteredText(
      `بطاقة صيانة (${REPAIR_CARD_TYPE_LABELS[repair.cardType]})`,
      'bold 19px Cairo, Tahoma, sans-serif',
      23
    );
    drawBarcodeOnCanvas(ctx, repair.ticketNo, pad + 20, y, innerW - 40, 38);
    y += 40;
    drawCenteredText(repair.ticketNo, 'bold 20px monospace', 23);
    drawDivider(true);

    drawRow('اسم العميل:', repair.customerName, true);
    drawRow('رقم الهاتف:', repair.customerPhone || '—', true);
    drawRow('الجهاز والموديل:', `${repair.deviceBrand || ''} ${repair.deviceModel}`.trim(), true);
    if (repair.imei) drawRow('رقم IMEI:', repair.imei);
    if (repair.passcode) drawRow('رمز القفل:', repair.passcode, true);
    if (repair.accessoriesReceived) drawRow('الملحقات:', repair.accessoriesReceived);
    drawRow('المهندس المختص:', repair.technicianName || 'المهندس عبدالرحمن ظافر');
    drawRow('موعد التسليم:', repair.expectedDeliveryDate || '—');

    drawDivider(false);
    drawCenteredText(`العطل: ${repair.reportedFault}`, 'bold 20px Cairo, Tahoma, sans-serif', 25);
    if (repair.technicalDiagnosis) {
      drawCenteredText(`التشخيص: ${repair.technicalDiagnosis}`, '17px Cairo, Tahoma, sans-serif', 22);
    }

    drawDivider(true);
    if (showPrice) {
      drawRow('التكلفة الإجمالية:', formatMoney(repair.totalCost, repair.currency || settings.baseCurrency), true);
    }
    drawRow('الدفعة المقدمة:', formatMoney(repair.advancePaid, repair.currency || settings.baseCurrency), true);
    drawRow('المتبقي عند الاستلام:', formatMoney(repair.remainingAmount ?? Math.max(0, (repair.totalCost || 0) - (repair.advancePaid || 0)), repair.currency || settings.baseCurrency), true);
    drawRow('مدة الضمان:', `${repair.warrantyDays} يوم`);

    if (settings.warrantyTerms) {
      drawDivider(false);
      ctx.font = '14px Cairo, Tahoma, sans-serif';
      ctx.textAlign = 'center';
      ctx.direction = 'rtl';
      const words = settings.warrantyTerms.split(' ');
      let line = '';
      for (const w of words) {
        const test = line ? `${line} ${w}` : w;
        if (ctx.measureText(test).width > innerW) {
          ctx.fillText(line, dotsWidth / 2, y, innerW);
          y += 18;
          line = w;
        } else {
          line = test;
        }
      }
      if (line) {
        ctx.fillText(line, dotsWidth / 2, y, innerW);
        y += 20;
      }
    }
  }

  // Trim canvas tightly to exact drawn content height
  const finalHeight = Math.min(canvas.height, y + 2);
  const trimmed = document.createElement('canvas');
  trimmed.width = dotsWidth;
  trimmed.height = finalHeight;
  const tCtx = trimmed.getContext('2d')!;
  tCtx.drawImage(canvas, 0, 0);
  return trimmed;
}

/**
 * Encodes an HTMLCanvasElement into BIXOLON SRP-350V `GS v 0` monochrome raster bytes,
 * cropping BOTH top and bottom blank rows so the cut size equals the text height only.
 */
export function encodeCanvasToBixolonEscPos(
  canvas: HTMLCanvasElement,
  options: {
    autoCut: boolean;
    fullCut?: boolean;
    feedLines?: number;
    initializePrinter?: boolean;
  }
): Uint8Array {
  const width = canvas.width;
  const height = canvas.height;
  const bytesPerRow = Math.ceil(width / 8);
  const ctx = canvas.getContext('2d')!;
  const imgData = ctx.getImageData(0, 0, width, height).data;

  // Detect exact top-most and bottom-most black pixel rows to eliminate ALL blank vertical margins
  let firstNonEmptyRow = 0;
  for (let y = 0; y < height; y++) {
    let rowHasBlack = false;
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const a = imgData[idx + 3];
      const lum = a < 128 ? 255 : 0.299 * imgData[idx] + 0.587 * imgData[idx + 1] + 0.114 * imgData[idx + 2];
      if (lum < 155) {
        rowHasBlack = true;
        break;
      }
    }
    if (rowHasBlack) {
      firstNonEmptyRow = Math.max(0, y - 1);
      break;
    }
  }

  let lastNonEmptyRow = height - 1;
  for (let y = height - 1; y >= firstNonEmptyRow; y--) {
    let rowHasBlack = false;
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const a = imgData[idx + 3];
      const lum = a < 128 ? 255 : 0.299 * imgData[idx] + 0.587 * imgData[idx + 1] + 0.114 * imgData[idx + 2];
      if (lum < 155) {
        rowHasBlack = true;
        break;
      }
    }
    if (rowHasBlack) {
      lastNonEmptyRow = Math.min(height - 1, y + 1);
      break;
    }
  }

  const effectiveHeight = Math.max(16, lastNonEmptyRow - firstNonEmptyRow + 1);
  const raster = new Uint8Array(bytesPerRow * effectiveHeight);
  for (let y = 0; y < effectiveHeight; y++) {
    const srcY = firstNonEmptyRow + y;
    for (let x = 0; x < width; x++) {
      const idx = (srcY * width + x) * 4;
      const r = imgData[idx];
      const g = imgData[idx + 1];
      const b = imgData[idx + 2];
      const a = imgData[idx + 3];
      const lum = a < 128 ? 255 : 0.299 * r + 0.587 * g + 0.114 * b;
      if (lum < 155) {
        raster[y * bytesPerRow + (x >> 3)] |= 0x80 >> (x & 7);
      }
    }
  }

  const chunks: number[] = [];
  if (options.initializePrinter !== false) {
    // ESC @ (Initialize printer)
    chunks.push(0x1b, 0x40);
    // ESC a 1 (Center alignment)
    chunks.push(0x1b, 0x61, 0x01);
  }

  // Send raster in bands of max 256 rows for optimal BIXOLON SRP-350V buffer handling
  const bandHeight = 256;
  for (let offsetY = 0; offsetY < effectiveHeight; offsetY += bandHeight) {
    const h = Math.min(bandHeight, effectiveHeight - offsetY);
    const xL = bytesPerRow & 0xff;
    const xH = (bytesPerRow >> 8) & 0xff;
    const yL = h & 0xff;
    const yH = (h >> 8) & 0xff;

    // GS v 0 m xL xH yL yH d1...dk
    chunks.push(0x1d, 0x76, 0x30, 0x00, xL, xH, yL, yH);
    const sliceStart = offsetY * bytesPerRow;
    const sliceEnd = sliceStart + h * bytesPerRow;
    for (let i = sliceStart; i < sliceEnd; i++) {
      chunks.push(raster[i]);
    }
  }

  // BIXOLON SRP-350V Auto-Cut Command (`GS V m n`):
  // Function B (`0x42 0x00` partial / `0x41 0x00` full) cuts right after the last text line with n=0
  if (options.autoCut) {
    if (options.fullCut) {
      chunks.push(0x1d, 0x56, 0x41, 0x00);
    } else {
      chunks.push(0x1d, 0x56, 0x42, 0x00);
    }
  }

  return new Uint8Array(chunks);
}

/**
 * Sends raw ESC/POS bytes to a paired WebUSB BIXOLON printer.
 */
async function sendBytesViaWebUsb(device: UsbDevice, payload: Uint8Array): Promise<void> {
  if (!device.opened) {
    await device.open();
  }
  if (!device.configuration) {
    await device.selectConfiguration(1);
  }
  const config = device.configuration || device.configurations[0];
  let claimedInterface = 0;
  let outEndpoint = 1;

  for (const iface of config?.interfaces || []) {
    for (const alt of iface.alternates || []) {
      const ep = alt.endpoints.find((e) => e.direction === 'out' && e.type === 'bulk');
      if (ep) {
        claimedInterface = iface.interfaceNumber;
        outEndpoint = ep.endpointNumber;
        break;
      }
    }
  }

  await device.claimInterface(claimedInterface);

  // Transfer in 4KB chunks to prevent USB buffer overflow
  const chunkSize = 4096;
  for (let offset = 0; offset < payload.length; offset += chunkSize) {
    const slice = payload.subarray(offset, Math.min(payload.length, offset + chunkSize));
    await device.transferOut(outEndpoint, slice);
  }
}

/**
 * Sends raw ESC/POS bytes to a paired WebSerial (COM) BIXOLON printer.
 */
async function sendBytesViaWebSerial(port: SerialPortInstance, payload: Uint8Array): Promise<void> {
  try {
    await port.open({ baudRate: 115200 });
  } catch {
    // Port may already be open
  }
  if (!port.writable) {
    throw new Error('منفذ الطابعة التسلسلي غير جاهز للكتابة.');
  }
  const writer = port.writable.getWriter();
  try {
    await writer.write(payload);
  } finally {
    writer.releaseLock();
  }
}

/**
 * Sends ticket & auto-cut command to BIXOLON Web Print SDK local service (port 18080).
 */
async function sendToBixolonWebPrintSdk(
  repair: RepairCard,
  settings: WorkspaceSettings,
  prefs: BixolonPrinterPreferences
): Promise<boolean> {
  const baseUrl = prefs.webPrintSdkUrl.replace(/\/+$/, '');
  const endpoint = `${baseUrl}/${encodeURIComponent(prefs.webPrintPrinterName || 'Printer1')}`;

  const divider = prefs.paperWidth === '58mm' ? '--------------------------------' : '------------------------------------------';
  const lines = [
    `${settings.companyName}\n`,
    `${settings.companyAddress || ''} ${settings.companyPhone || ''}\n`,
    `${divider}\n`,
    `بطاقة صيانة: ${repair.ticketNo}\n`,
    `العميل: ${repair.customerName} | ${repair.customerPhone || ''}\n`,
    `الجهاز: ${repair.deviceBrand || ''} ${repair.deviceModel}\n`,
    repair.imei ? `IMEI: ${repair.imei}\n` : '',
    repair.passcode ? `رمز القفل: ${repair.passcode}\n` : '',
    `العطل: ${repair.reportedFault}\n`,
    `المهندس: ${repair.technicianName || 'المهندس عبدالرحمن ظافر'}\n`,
    `${divider}\n`,
    prefs.showPrice ? `الإجمالي: ${formatMoney(repair.totalCost, repair.currency || settings.baseCurrency)}\n` : '',
    `الدفعة المقدمة: ${formatMoney(repair.advancePaid, repair.currency || settings.baseCurrency)}\n`,
    `المتبقي: ${formatMoney(repair.remainingAmount ?? Math.max(0, (repair.totalCost || 0) - (repair.advancePaid || 0)), repair.currency || settings.baseCurrency)}\n`,
    `الضمان: ${repair.warrantyDays} يوم | التسليم: ${repair.expectedDeliveryDate || '—'}\n`,
  ]
    .filter(Boolean)
    .join('');

  const stickerLines = [
    `${settings.companyName} | ${repair.ticketNo}\n`,
    `العميل: ${repair.customerName} ${repair.customerPhone || ''}\n`,
    `الجهاز: ${repair.deviceBrand || ''} ${repair.deviceModel}\n`,
    repair.passcode ? `رمز القفل: ${repair.passcode}\n` : '',
    `الخلل: ${repair.reportedFault}\n`,
    `الدفعة المقدمة: ${formatMoney(repair.advancePaid, repair.currency || settings.baseCurrency)}\n`,
    `المتبقي: ${formatMoney(repair.remainingAmount ?? Math.max(0, (repair.totalCost || 0) - (repair.advancePaid || 0)), repair.currency || settings.baseCurrency)}\n`,
  ]
    .filter(Boolean)
    .join('');

  const functions: Record<string, unknown> = { func0: { checkPrinterStatus: [] } };
  let fnIdx = 1;
  if (prefs.cutMode === 'dual_customer_and_tag') {
    // 1. Thermal Barcode Sticker + Hardware Auto-Cut #1
    functions[`func${fnIdx++}`] = { printText: [stickerLines, 0, 0, false, false, false, 0, 1] };
    functions[`func${fnIdx++}`] = { print1DBarcode: [repair.ticketNo, 0, 2, 46, 2, 1] };
    functions[`func${fnIdx++}`] = { cutPaper: [1] };
  }
  // 2. Maintenance Invoice/Receipt + Hardware Auto-Cut #2
  functions[`func${fnIdx++}`] = { printText: [lines, 0, 0, false, false, false, 0, 1] };
  functions[`func${fnIdx++}`] = { print1DBarcode: [repair.ticketNo, 0, 2, 50, 2, 1] };
  functions[`func${fnIdx++}`] = { cutPaper: [prefs.autoCut ? 1 : 0] };

  const bxlPayload = {
    id: Date.now(),
    functions,
  };

  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 1800);
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
      body: JSON.stringify(bxlPayload),
      signal: controller.signal,
    });
    return res.ok;
  } catch {
    return false;
  } finally {
    window.clearTimeout(timeout);
  }
}

/**
 * Generates an inline SVG Code-128 style barcode for thermal HTML slips (compact height)
 */
function buildThermalBarcodeSvgHtml(code: string, heightPx = 22): string {
  const safe = (code || 'MNT-001').trim();
  const bits: number[] = [1, 1, 0, 1, 0, 0, 1, 0, 0];
  for (let i = 0; i < safe.length; i++) {
    const c = safe.charCodeAt(i);
    bits.push(
      1,
      (c >> 6) & 1,
      0,
      (c >> 5) & 1,
      1,
      (c >> 4) & 1,
      (c >> 3) & 1,
      0,
      (c >> 2) & 1,
      (c >> 1) & 1,
      c & 1,
      0
    );
  }
  bits.push(1, 1, 0, 0, 0, 1, 1, 1, 0, 1, 0, 1, 1);

  const barW = 2;
  const totalW = bits.length * barW;
  let rects = '';
  for (let i = 0; i < bits.length; i++) {
    if (bits[i] === 1) {
      rects += `<rect x="${i * barW}" y="0" width="${barW}" height="${heightPx}" fill="#000" />`;
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalW} ${heightPx}" style="width:92%;max-width:100%;height:${heightPx}px;display:block;margin:0 auto;">${rects}</svg>`;
}

function extractCanvasPngBase64(canvas?: HTMLCanvasElement | null): string | undefined {
  if (!canvas) return undefined;
  try {
    const dataUrl = canvas.toDataURL('image/png');
    const commaIdx = dataUrl.indexOf(',');
    return commaIdx > 0 ? dataUrl.slice(commaIdx + 1) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Sends raw ESC/POS bytes (`GS v 0` raster + `GS V 66 0` exact hardware cut) PLUS optional PNG canvas
 * image (for automatic GDI PrintDocument fallback on V4 / office / non-ESC/POS drivers) directly to
 * the active local Windows Printer Engine (`/__amh_print/print-raw` or `http://127.0.0.1:45732/print-raw`).
 */
async function sendBytesViaLocalWindowsRawBridge(
  payload: Uint8Array,
  canvas?: HTMLCanvasElement | null,
  paperWidth: ThermalPaperWidth = '80mm'
): Promise<boolean> {
  if (localRawBridgeStatus !== 'available') {
    const alive = await probeLocalRawBridgeNow(900);
    if (!alive) return false;
  }

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 9000);
  try {
    let binary = '';
    for (let i = 0; i < payload.length; i++) {
      binary += String.fromCharCode(payload[i]);
    }
    const base64 = window.btoa(binary);
    const imageBase64 = extractCanvasPngBase64(canvas);
    const bodyObj: Record<string, string | number> = {
      printer: detectedBridgePrinterName || '',
      dataBase64: base64,
      mode: 'auto',
      paperWidthMm: paperWidth === '58mm' ? 58 : 80,
    };
    if (imageBase64) {
      bodyObj.imageBase64 = imageBase64;
    }

    const isSameOrigin = activeBridgePrintEndpoint.startsWith('/');
    const res = await fetchLoopbackWithPnaFallback(activeBridgePrintEndpoint, {
      method: 'POST',
      mode: isSameOrigin ? 'same-origin' : 'cors',
      headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
      body: JSON.stringify(bodyObj),
      signal: controller.signal,
    });
    if (!res.ok) {
      localRawBridgeStatus = 'unavailable';
      notifyBridgeStatusListeners();
      return false;
    }
    try {
      const json = (await res.json()) as {
        ok?: boolean;
        hasPhysicalPrinter?: boolean;
        printer?: string;
      };
      if (json && json.ok === false) {
        localRawBridgeStatus = 'unavailable';
        notifyBridgeStatusListeners();
        return false;
      }
      if (json?.printer && isVirtualWindowsPrinter(json.printer)) {
        localRawBridgeStatus = 'unavailable';
        notifyBridgeStatusListeners();
        return false;
      }
      if (json?.printer) {
        detectedBridgePrinterName = json.printer.trim();
      }
    } catch {
      // Legacy bridge may return empty 200 OK
    }
    return true;
  } catch {
    localRawBridgeStatus = 'unavailable';
    notifyBridgeStatusListeners();
    return false;
  } finally {
    window.clearTimeout(timer);
  }
}

/**
 * Prints thermal slips via the Windows BIXOLON SRP-350V driver on a SINGLE continuous tight page
 * (NEVER using `page-break-after: always`, which causes the Windows BIXOLON driver to feed the
 * remainder of a 297mm or 3276mm [2-meter] virtual roll before starting slip #2!).
 *
 * Measures the exact combined height of the text (~8cm receipt + ~4cm device tag = ~12cm total)
 * and locks `@page { size: 80mm ${exactTotalHeightMm}mm !important; margin: 0mm !important; }`
 * BEFORE the document is parsed by Chromium's print engine.
 */
const DIRECT_THERMAL_PRINT_ROOT_ID = 'amh-bixolon-thermal-print-root';
const DIRECT_THERMAL_PRINT_STYLE_ID = 'amh-bixolon-dynamic-print-style';

/**
 * Prints thermal slips reliably via the top-level window (`window.print()`)
 * using a dedicated `#amh-bixolon-thermal-print-root` container attached directly to `document.body`.
 *
 * Why top-level `#amh-bixolon-thermal-print-root` instead of a `visibility: hidden` child `<iframe>`?
 * - Modern Chromium / Edge (and cross-origin preview iframes / WebView2) silently ignore or print 0-page blank
 *   jobs when `childIframe.contentWindow.print()` is called on a `visibility: hidden` / off-screen iframe,
 *   especially after an `await` database save.
 * - Printing via `window.print()` with `body.amh-bixolon-direct-print > *:not(#amh-bixolon-thermal-print-root) { display: none !important; }`
 *   works 100% reliably on every click and after every async save, while temporarily hiding `#root` and any A4 modals.
 */
let activeThermalPrintJobSeq = 0;
const DIRECT_THERMAL_HTML_CLASS = 'amh-bixolon-html-print';

export function buildBixolonThermalPrintCss(
  rollWidthMm: number,
  safeContentWidthMm: number,
  pageHeightMm: number
): string {
  const is58 = rollWidthMm <= 58;
  const sheetWidthMm = Math.min(rollWidthMm - 4, Math.max(40, safeContentWidthMm));
  const baseFontPx = is58 ? '9px' : '10px';
  return `
      @media screen {
        #${DIRECT_THERMAL_PRINT_ROOT_ID} {
          position: fixed !important;
          left: -9999px !important;
          top: 0 !important;
          width: ${rollWidthMm}mm !important;
          max-width: ${rollWidthMm}mm !important;
          opacity: 0 !important;
          pointer-events: none !important;
          z-index: -1 !important;
          background: #ffffff !important;
          color: #000000 !important;
          direction: rtl !important;
          font-family: 'Cairo', 'Tahoma', 'Arial', sans-serif !important;
          font-size: ${baseFontPx} !important;
          line-height: 1.15 !important;
        }
      }
      #${DIRECT_THERMAL_PRINT_ROOT_ID},
      #${DIRECT_THERMAL_PRINT_ROOT_ID} * {
        box-sizing: border-box !important;
        color: #000000 !important;
        -webkit-print-color-adjust: exact !important;
        print-color-adjust: exact !important;
      }
      #${DIRECT_THERMAL_PRINT_ROOT_ID} .inv-bar,
      #${DIRECT_THERMAL_PRINT_ROOT_ID} .inv-bar * {
        background: #000000 !important;
        color: #ffffff !important;
      }
      #${DIRECT_THERMAL_PRINT_ROOT_ID} #bxl-print-sheet {
        width: ${sheetWidthMm}mm !important;
        max-width: 100% !important;
        margin: 0 auto !important;
        padding: 0.8mm 1mm 1.2mm 1mm !important;
        background: #ffffff !important;
        direction: rtl !important;
        font-family: 'Cairo', 'Tahoma', 'Arial', sans-serif !important;
        font-size: ${baseFontPx} !important;
        line-height: 1.15 !important;
        overflow: hidden !important;
      }
      #${DIRECT_THERMAL_PRINT_ROOT_ID} .bxl-ticket-page {
        width: 100% !important;
        max-width: 100% !important;
        margin: 0 !important;
        padding: 0.3mm 0.4mm !important;
        display: block !important;
        overflow: hidden !important;
        break-inside: avoid !important;
        page-break-inside: avoid !important;
      }
      #${DIRECT_THERMAL_PRINT_ROOT_ID} .bxl-cut-guide {
        width: 100% !important;
        text-align: center !important;
        font-family: monospace !important;
        font-size: 8px !important;
        line-height: 1 !important;
        padding: 1.5mm 0 1.2mm 0 !important;
        margin: 1mm 0 !important;
        overflow: hidden !important;
        white-space: nowrap !important;
        border-top: 1px dashed #000 !important;
        border-bottom: 1px dashed #000 !important;
      }
      #${DIRECT_THERMAL_PRINT_ROOT_ID} .center { text-align: center !important; }
      #${DIRECT_THERMAL_PRINT_ROOT_ID} .bold { font-weight: 800 !important; }
      #${DIRECT_THERMAL_PRINT_ROOT_ID} .title { font-size: ${is58 ? '11px' : '12.5px'} !important; font-weight: 900 !important; line-height: 1.15 !important; word-break: break-word !important; }
      #${DIRECT_THERMAL_PRINT_ROOT_ID} .title-sm { font-size: ${is58 ? '10px' : '11px'} !important; font-weight: 900 !important; line-height: 1.15 !important; word-break: break-word !important; }
      #${DIRECT_THERMAL_PRINT_ROOT_ID} .sub { font-size: ${is58 ? '8px' : '8.5px'} !important; line-height: 1.12 !important; word-break: break-word !important; }
      #${DIRECT_THERMAL_PRINT_ROOT_ID} .badge {
        display: inline-block !important;
        border: 1.2px solid #000 !important;
        padding: 0.5px 4px !important;
        font-weight: 800 !important;
        font-size: ${is58 ? '8.5px' : '9px'} !important;
      }
      #${DIRECT_THERMAL_PRINT_ROOT_ID} .barcode-wrap {
        text-align: center !important;
        padding: 1px 0 !important;
        width: 100% !important;
        overflow: hidden !important;
      }
      #${DIRECT_THERMAL_PRINT_ROOT_ID} .ticket-no {
        font-family: monospace !important;
        font-size: ${is58 ? '9.5px' : '10px'} !important;
        font-weight: 900 !important;
        line-height: 1.05 !important;
        direction: ltr !important;
        unicode-bidi: isolate !important;
      }
      #${DIRECT_THERMAL_PRINT_ROOT_ID} .divider-solid { border-top: 1.2px solid #000 !important; margin: 1.5px 0 !important; }
      #${DIRECT_THERMAL_PRINT_ROOT_ID} .divider-dashed { border-top: 1px dashed #000 !important; margin: 1.5px 0 !important; }
      #${DIRECT_THERMAL_PRINT_ROOT_ID} .cust-box {
        border: 1.2px solid #000 !important;
        padding: 1.5px 3px !important;
        margin: 1.5px 0 !important;
      }
      #${DIRECT_THERMAL_PRINT_ROOT_ID} .row {
        display: flex !important;
        justify-content: space-between !important;
        align-items: baseline !important;
        gap: 3px !important;
        width: 100% !important;
        max-width: 100% !important;
        min-width: 0 !important;
        padding: 0.3px 0 !important;
        font-size: ${baseFontPx} !important;
        line-height: 1.16 !important;
      }
      #${DIRECT_THERMAL_PRINT_ROOT_ID} .lbl {
        font-weight: 700 !important;
        white-space: nowrap !important;
        flex: 0 0 auto !important;
      }
      #${DIRECT_THERMAL_PRINT_ROOT_ID} .val {
        flex: 1 1 auto !important;
        min-width: 0 !important;
        max-width: 68% !important;
        text-align: left !important;
        word-break: break-word !important;
        overflow-wrap: anywhere !important;
      }
      #${DIRECT_THERMAL_PRINT_ROOT_ID} .ltr {
        direction: ltr !important;
        unicode-bidi: isolate !important;
        font-family: monospace !important;
      }
      #${DIRECT_THERMAL_PRINT_ROOT_ID} .fault-box {
        border: 1px solid #000 !important;
        padding: 1.5px 3px !important;
        margin: 1.5px 0 !important;
        font-weight: 700 !important;
        font-size: ${is58 ? '8.5px' : '9.2px'} !important;
        word-break: break-word !important;
        overflow-wrap: anywhere !important;
        line-height: 1.16 !important;
      }
      #${DIRECT_THERMAL_PRINT_ROOT_ID} .total-box {
        border-top: 1.3px solid #000 !important;
        border-bottom: 1.3px solid #000 !important;
        padding: 1px 0 !important;
        margin: 1px 0 !important;
        font-size: ${is58 ? '9.8px' : '10.5px'} !important;
        font-weight: 900 !important;
      }
      #${DIRECT_THERMAL_PRINT_ROOT_ID} .terms {
        font-size: ${is58 ? '7.5px' : '8px'} !important;
        text-align: center !important;
        line-height: 1.14 !important;
        word-break: break-word !important;
        overflow-wrap: anywhere !important;
      }
      #${DIRECT_THERMAL_PRINT_ROOT_ID} table.items-tbl {
        width: 100% !important;
        max-width: 100% !important;
        table-layout: fixed !important;
        border-collapse: collapse !important;
        margin: 1.5px 0 !important;
        font-size: ${is58 ? '8px' : '8.8px'} !important;
      }
      #${DIRECT_THERMAL_PRINT_ROOT_ID} table.items-tbl th,
      #${DIRECT_THERMAL_PRINT_ROOT_ID} table.items-tbl td {
        border-bottom: 1px dashed #000 !important;
        padding: 1.2px 1px !important;
        text-align: right !important;
        word-break: break-word !important;
        overflow-wrap: anywhere !important;
        vertical-align: top !important;
      }
      #${DIRECT_THERMAL_PRINT_ROOT_ID} table.items-tbl th {
        border-top: 1.2px solid #000 !important;
        border-bottom: 1.2px solid #000 !important;
        font-weight: 800 !important;
      }
      @media print {
        @page {
          size: ${rollWidthMm}mm ${pageHeightMm}mm;
          margin: 0;
        }
        html.${DIRECT_THERMAL_HTML_CLASS},
        body.amh-bixolon-direct-print {
          width: 100% !important;
          max-width: ${rollWidthMm}mm !important;
          height: fit-content !important;
          min-width: 0 !important;
          min-height: 0 !important;
          margin: 0 !important;
          padding: 0 !important;
          background: #ffffff !important;
          color: #000000 !important;
          direction: rtl !important;
          font-size: ${baseFontPx} !important;
          line-height: 1.15 !important;
          overflow: hidden !important;
        }
        body.amh-bixolon-direct-print > *:not(#${DIRECT_THERMAL_PRINT_ROOT_ID}) {
          display: none !important;
        }
        body.amh-bixolon-direct-print #${DIRECT_THERMAL_PRINT_ROOT_ID} {
          display: block !important;
          position: static !important;
          left: auto !important;
          top: auto !important;
          opacity: 1 !important;
          visibility: visible !important;
          pointer-events: auto !important;
          z-index: 999999 !important;
          width: 100% !important;
          max-width: ${rollWidthMm}mm !important;
          height: fit-content !important;
          margin: 0 !important;
          padding: 0 !important;
          background: #ffffff !important;
          overflow: hidden !important;
        }
      }
    `;
}

const BRIDGE_REQUIRED_MESSAGE =
  'تم منع ظهور نافذة المتصفح! جسر الطباعة الصامتة غير متصل حالياً — اضغط «تفعيل بدون نافذة» وشغّل AMH-Direct-Print.bat مرة واحدة ليطبع ويقص فوراً بدون نافذة.';

function printSingleTightBixolonSlipIframe(
  slipsHtml: string[],
  rollWidthMm: number,
  safeContentWidthMm: number,
  title: string
): Promise<void> {
  return new Promise((resolve) => {
    if (typeof window === 'undefined' || typeof document === 'undefined') {
      resolve();
      return;
    }

    const jobSeq = ++activeThermalPrintJobSeq;
    const pagesMarkup = slipsHtml
      .map(
        (bodyHtml, idx) =>
          `<div class="bxl-ticket-page" id="bxl-slip-page-${idx + 1}">${bodyHtml}</div>`
      )
      .join(
        `<div class="bxl-cut-guide"><span>✂ ---------------------------------------- ✂</span></div>`
      );

    let printRoot = document.getElementById(DIRECT_THERMAL_PRINT_ROOT_ID) as HTMLDivElement | null;
    if (!printRoot) {
      printRoot = document.createElement('div');
      printRoot.id = DIRECT_THERMAL_PRINT_ROOT_ID;
      document.body.appendChild(printRoot);
    }

    printRoot.innerHTML = `<div id="bxl-print-sheet">${pagesMarkup}</div>`;

    let styleEl = document.getElementById(DIRECT_THERMAL_PRINT_STYLE_ID) as HTMLStyleElement | null;
    if (!styleEl) {
      styleEl = document.createElement('style');
      styleEl.id = DIRECT_THERMAL_PRINT_STYLE_ID;
    }
    // Always move styleEl to the very end of <head> so its @page rule overrides index.css A4 @page
    document.head.appendChild(styleEl);

    // Initial render pass so we can measure exact unclipped height in DOM
    styleEl.textContent = buildBixolonThermalPrintCss(rollWidthMm, safeContentWidthMm, 160);
    const sheetEl = printRoot.querySelector('#bxl-print-sheet') as HTMLElement | null;
    void sheetEl?.offsetHeight;
    const measuredPx = sheetEl
      ? Math.ceil(Math.max(sheetEl.scrollHeight, sheetEl.offsetHeight, sheetEl.getBoundingClientRect().height))
      : 320;
    const exactTotalHeightMm = Math.min(
      1800,
      Math.max(70, Math.ceil((measuredPx * 25.4) / 96) + 16)
    );
    const finalCss = buildBixolonThermalPrintCss(
      rollWidthMm,
      safeContentWidthMm,
      exactTotalHeightMm
    );
    styleEl.textContent = finalCss;

    // Temporarily suspend A4 modal print class if open, and activate BIXOLON thermal print mode
    const hadModalPrint = document.body.classList.contains('amh-modal-print');
    if (hadModalPrint) {
      document.body.classList.remove('amh-modal-print');
    }
    document.documentElement.classList.add(DIRECT_THERMAL_HTML_CLASS);
    document.body.classList.add('amh-bixolon-direct-print');

    let cleanedUp = false;
    let safetyTimer = 0;
    let afterPrintTimer = 0;
    const cleanup = () => {
      if (cleanedUp) return;
      cleanedUp = true;
      window.clearTimeout(safetyTimer);
      window.clearTimeout(afterPrintTimer);
      window.removeEventListener('afterprint', onAfterPrint);
      // Only touch shared body classes/styles if a newer print job has not already started
      if (jobSeq === activeThermalPrintJobSeq) {
        document.documentElement.classList.remove(DIRECT_THERMAL_HTML_CLASS);
        document.body.classList.remove('amh-bixolon-direct-print');
        if (styleEl) {
          styleEl.textContent = '';
        }
        if (hadModalPrint && document.querySelectorAll('.amh-print-portal').length > 0) {
          document.body.classList.add('amh-modal-print');
        }
      }
      resolve();
    };

    const onAfterPrint = () => {
      if (jobSeq !== activeThermalPrintJobSeq) {
        cleanup();
        return;
      }
      window.clearTimeout(afterPrintTimer);
      // Wait 1200ms after afterprint so Chromium's out-of-process spooler finishes rasterizing
      afterPrintTimer = window.setTimeout(cleanup, 1200);
    };

    window.addEventListener('afterprint', onAfterPrint);
    // Generous 60s safety fallback ONLY if the browser never fires afterprint
    safetyTimer = window.setTimeout(cleanup, 60000);

    // Wait 1 animation frame so @media print CSS takes effect immediately without losing user gesture
    window.requestAnimationFrame(() => {
      if (jobSeq !== activeThermalPrintJobSeq) {
        cleanup();
        return;
      }
      try {
        window.focus();
        window.print();
      } catch {
        const standaloneHtml = `<!DOCTYPE html><html lang="ar" dir="rtl" class="${DIRECT_THERMAL_HTML_CLASS}"><head><meta charset="utf-8"/><title>${title}</title><style>${finalCss}</style></head><body class="amh-bixolon-direct-print"><div id="${DIRECT_THERMAL_PRINT_ROOT_ID}"><div id="bxl-print-sheet">${pagesMarkup}</div></div></body></html>`;
        printHtmlDocument(standaloneHtml);
        cleanup();
      }
    });
  });
}

export function clearBixolonDirectPrintMode(): void {
  if (typeof document !== 'undefined') {
    document.documentElement.classList.remove(DIRECT_THERMAL_HTML_CLASS);
    document.body.classList.remove('amh-bixolon-direct-print');
    const styleEl = document.getElementById(DIRECT_THERMAL_PRINT_STYLE_ID);
    if (styleEl) {
      styleEl.textContent = '';
    }
  }
}

/**
 * Prints on BIXOLON SRP-350V via Windows System Driver in a single combined print job
 * so browsers NEVER block the second slip due to single-print-per-click restrictions:
 * 1) Barcode Sticker FIRST
 * 2) Maintenance Invoice SECOND
 */
export async function printThermalHtmlViaSystemDriver(
  repair: RepairCard,
  settings: WorkspaceSettings,
  prefs: BixolonPrinterPreferences,
  onStageChange?: (stageMessage: string) => void
): Promise<void> {
  const is58 = prefs.paperWidth === '58mm';
  const rollWidthMm = is58 ? 58 : 80;
  // Centered 64mm safe zone inside 80mm roll fits cleanly inside BIXOLON SRP-350V 72mm head with zero clipping
  const safeContentWidthMm = is58 ? 46 : 64;
  const includeDeviceTag = prefs.cutMode === 'dual_customer_and_tag';
  const showPrice = Boolean(prefs.showPrice);
  const techName = repair.technicianName || 'المهندس عبدالرحمن ظافر';
  const barcodeSvgMain = buildThermalBarcodeSvgHtml(repair.ticketNo, 18);
  const barcodeSvgTag = buildThermalBarcodeSvgHtml(repair.ticketNo, 18);

  const partsHtml =
    repair.partsUsed && repair.partsUsed.length > 0
      ? `
      <div>
        <div class="bold">القطع المستبدلة:</div>
        ${repair.partsUsed
          .map(
            (sp) => `
          <div class="row">
            <span>${sp.name} (×${sp.qty})</span>
            ${showPrice ? `<span class="ltr">${formatMoney(sp.price * sp.qty, repair.currency || settings.baseCurrency)}</span>` : ''}
          </div>`
          )
          .join('')}
      </div>`
      : '';

  const repairRemaining =
    repair.remainingAmount ?? Math.max(0, (repair.totalCost || 0) - (repair.advancePaid || 0));
  const financialsHtml = showPrice
    ? `
    <div class="row"><span class="lbl">التكلفة الإجمالية:</span><span class="val ltr bold">${formatMoney(repair.totalCost, repair.currency || settings.baseCurrency)}</span></div>
    <div class="row"><span class="lbl">الدفعة المقدمة:</span><span class="val ltr bold">${formatMoney(repair.advancePaid, repair.currency || settings.baseCurrency)}</span></div>
    <div class="row total-box"><span>المتبقي عند الاستلام:</span><span class="ltr">${formatMoney(repairRemaining, repair.currency || settings.baseCurrency)}</span></div>`
    : `
    <div class="row"><span class="lbl">الدفعة المقدمة:</span><span class="val ltr bold">${formatMoney(repair.advancePaid, repair.currency || settings.baseCurrency)}</span></div>
    <div class="row total-box"><span>المتبقي عند الاستلام:</span><span class="ltr">${formatMoney(repairRemaining, repair.currency || settings.baseCurrency)}</span></div>`;

  const receiptSlipHtml = `
    <div class="center title">${settings.companyName}</div>
    <div class="center sub">${settings.companyAddress || ''} · ${settings.companyPhone || ''}</div>
    <div class="center"><span class="badge">بطاقة صيانة (${REPAIR_CARD_TYPE_LABELS[repair.cardType]})</span></div>
    <div class="barcode-wrap">
      ${barcodeSvgMain}
      <div class="center ticket-no">${repair.ticketNo}</div>
    </div>
    <div class="divider-solid"></div>
    <div class="cust-box">
      <div class="row"><span class="lbl">اسم العميل:</span><span class="val bold">${repair.customerName}</span></div>
      <div class="row"><span class="lbl">رقم الهاتف:</span><span class="val ltr bold">${repair.customerPhone || '—'}</span></div>
    </div>
    <div class="row"><span class="lbl">الجهاز:</span><span class="val bold">${repair.deviceBrand || ''} ${repair.deviceModel}</span></div>
    ${repair.imei ? `<div class="row"><span class="lbl">IMEI:</span><span class="val ltr">${repair.imei}</span></div>` : ''}
    ${repair.passcode ? `<div class="row"><span class="lbl">رمز القفل:</span><span class="val ltr bold">${repair.passcode}</span></div>` : ''}
    ${repair.accessoriesReceived ? `<div class="row"><span class="lbl">الملحقات:</span><span class="val">${repair.accessoriesReceived}</span></div>` : ''}
    <div class="row"><span class="lbl">المهندس:</span><span class="val bold">${techName}</span></div>
    <div class="row"><span class="lbl">التسليم:</span><span class="val ltr">${repair.expectedDeliveryDate || '—'}</span></div>
    <div class="fault-box">
      <div>الخلل / العطل: ${repair.reportedFault}</div>
      ${repair.technicalDiagnosis ? `<div>التشخيص: ${repair.technicalDiagnosis}</div>` : ''}
    </div>
    ${partsHtml}
    <div class="divider-dashed"></div>
    ${financialsHtml}
    <div class="row"><span class="lbl">فترة الضمان:</span><span class="val">${repair.warrantyDays} يوم</span></div>
    ${settings.warrantyTerms ? `<div class="divider-dashed"></div><div class="terms">${settings.warrantyTerms}</div>` : ''}
  `;

  const deviceTagSlipHtml = `
    <div class="center bold title-sm">لاصق باركود للجهاز — ${settings.companyName}</div>
    <div class="divider-solid"></div>
    <div class="row"><span class="lbl">البطاقة:</span><span class="val ltr bold">${repair.ticketNo}</span></div>
    <div class="row"><span class="lbl">العميل:</span><span class="val bold">${repair.customerName}</span></div>
    <div class="row"><span class="lbl">الهاتف:</span><span class="val ltr bold">${repair.customerPhone || '—'}</span></div>
    <div class="row"><span class="lbl">الجهاز:</span><span class="val bold">${repair.deviceBrand || ''} ${repair.deviceModel}</span></div>
    ${repair.imei ? `<div class="row"><span class="lbl">IMEI:</span><span class="val ltr">${repair.imei}</span></div>` : ''}
    ${repair.passcode ? `<div class="row"><span class="lbl">رمز القفل:</span><span class="val ltr bold">${repair.passcode}</span></div>` : ''}
    <div class="row"><span class="lbl">المهندس:</span><span class="val bold">${techName}</span></div>
    <div class="row"><span class="lbl">الدفعة المقدمة:</span><span class="val ltr bold">${formatMoney(repair.advancePaid, repair.currency || settings.baseCurrency)}</span></div>
    <div class="row"><span class="lbl">المتبقي:</span><span class="val ltr bold">${formatMoney(repairRemaining, repair.currency || settings.baseCurrency)}</span></div>
    <div class="fault-box"><strong>العطل:</strong> ${repair.reportedFault}</div>
    <div class="barcode-wrap">
      ${barcodeSvgTag}
      <div class="center ticket-no">${repair.ticketNo}</div>
    </div>
  `;

  if (includeDeviceTag) {
    onStageChange?.('جاري طباعة لاصق الباركود + فاتورة الصيانة على طابعة BIXOLON...');
    await printSingleTightBixolonSlipIframe(
      [deviceTagSlipHtml, receiptSlipHtml],
      rollWidthMm,
      safeContentWidthMm,
      `Maintenance & Sticker - ${repair.ticketNo}`
    );
    return;
  }

  onStageChange?.('جاري طباعة فاتورة الصيانة على طابعة BIXOLON...');
  await printSingleTightBixolonSlipIframe(
    [receiptSlipHtml],
    rollWidthMm,
    safeContentWidthMm,
    `Maintenance Invoice - ${repair.ticketNo}`
  );
}

/**
 * Helper to build separate ESC/POS payloads in strict sequence:
 * 1) Thermal Barcode Sticker + Hardware Auto-Cut #1 (`GS V`)
 * 2) Maintenance Invoice/Receipt + Hardware Auto-Cut #2 (`GS V`)
 */
function buildSequentialBixolonEscPosPayloads(
  repair: RepairCard,
  settings: WorkspaceSettings,
  activePrefs: BixolonPrinterPreferences
): {
  stickerBytes: Uint8Array | null;
  stickerCanvas: HTMLCanvasElement | null;
  receiptBytes: Uint8Array;
  receiptCanvas: HTMLCanvasElement;
} {
  const showPrice = Boolean(activePrefs.showPrice);

  if (activePrefs.cutMode !== 'dual_customer_and_tag') {
    const receiptCanvas = renderRepairTicketToCanvas(
      repair,
      settings,
      activePrefs.paperWidth,
      'customer_receipt',
      showPrice
    );
    return {
      stickerBytes: null,
      stickerCanvas: null,
      receiptCanvas,
      receiptBytes: encodeCanvasToBixolonEscPos(receiptCanvas, {
        autoCut: activePrefs.autoCut,
        fullCut: activePrefs.cutMode === 'full',
        feedLines: 0,
        initializePrinter: true,
      }),
    };
  }

  // Step 1: Thermal Barcode Sticker + Hardware Auto-Cut #1
  const stickerCanvas = renderBarcodeStickerToCanvas(repair, settings, {
    paperWidth: activePrefs.paperWidth,
    barcodeValue: repair.ticketNo,
    showPasscode: true,
    showAccessories: true,
    showFinancials: showPrice,
    autoCut: true,
    fullCut: false,
  });
  const stickerBytes = encodeCanvasToBixolonEscPos(stickerCanvas, {
    autoCut: true,
    fullCut: false,
    feedLines: 0,
    initializePrinter: true,
  });

  // Step 2: Maintenance Invoice/Receipt + Hardware Auto-Cut #2
  const receiptCanvas = renderRepairTicketToCanvas(
    repair,
    settings,
    activePrefs.paperWidth,
    'customer_receipt',
    showPrice
  );
  const receiptBytes = encodeCanvasToBixolonEscPos(receiptCanvas, {
    autoCut: activePrefs.autoCut,
    fullCut: false,
    feedLines: 0,
    initializePrinter: true,
  });

  return { stickerBytes, stickerCanvas, receiptBytes, receiptCanvas };
}

/**
 * Master BIXOLON Thermal Print dispatcher:
 * Always prints in strict order when dual mode is active:
 *   FIRST -> Barcode Sticker + Auto-Cut #1
 *   SECOND -> Maintenance Invoice/Receipt + Auto-Cut #2
 */
export async function printRepairCardBixolon(
  repair: RepairCard,
  settings: WorkspaceSettings,
  prefs?: BixolonPrinterPreferences,
  onStageChange?: (stageMessage: string) => void,
  options?: { allowBrowserDialogFallback?: boolean }
): Promise<{ ok: boolean; modeUsed: string; message: string; needsBridgeSetup?: boolean }> {
  const activePrefs = prefs || loadBixolonPreferences();
  const isDual = activePrefs.cutMode === 'dual_customer_and_tag';
  const allowDialogFallback =
    options?.allowBrowserDialogFallback ?? !activePrefs.neverShowBrowserDialog;

  await ensureFastBridgeStatusBeforePrint();

  const hasRawHardwareTransport =
    localRawBridgeStatus === 'available' ||
    Boolean(activeUsbDevice) ||
    Boolean(activeSerialPort) ||
    activePrefs.connectionMethod === 'webprint_sdk';

  if (hasRawHardwareTransport) {
    const { stickerBytes, stickerCanvas, receiptBytes, receiptCanvas } =
      buildSequentialBixolonEscPosPayloads(repair, settings, activePrefs);

    // 1. Local Windows Native Printer Engine (RAW ESC/POS + automatic GDI fallback, ZERO browser print dialog!)
    if (localRawBridgeStatus === 'available') {
      if (isDual && stickerBytes) {
        onStageChange?.('جاري طباعة (1/2): لاصق الباركود أولاً...');
        const stickerRawOk = await sendBytesViaLocalWindowsRawBridge(
          stickerBytes,
          stickerCanvas,
          activePrefs.paperWidth
        );
        if (stickerRawOk) {
          await new Promise((r) => window.setTimeout(r, 180));
          onStageChange?.('تمت طباعة اللاصق ✓ — جاري طباعة (2/2): فاتورة الصيانة...');
          const receiptRawOk = await sendBytesViaLocalWindowsRawBridge(
            receiptBytes,
            receiptCanvas,
            activePrefs.paperWidth
          );
          if (receiptRawOk) {
            return {
              ok: true,
              modeUsed: 'windows_raw_spooler',
              message: `تمت طباعة لاصق الباركود وقصه أولاً ثم فاتورة الصيانة على ${detectedBridgePrinterName || 'BIXOLON'} بدون فتح نافذة الطابعة ✓`,
            };
          }
        }
      } else {
        const localRawOk = await sendBytesViaLocalWindowsRawBridge(
          receiptBytes,
          receiptCanvas,
          activePrefs.paperWidth
        );
        if (localRawOk) {
          return {
            ok: true,
            modeUsed: 'windows_raw_spooler',
            message: `تمت الطباعة الحرارية المباشرة والقص التلقائي على ${detectedBridgePrinterName || 'BIXOLON'} بدون فتح نافذة الطابعة ✓`,
          };
        }
      }
    }

    // 2. Direct WebUSB BIXOLON (already paired)
    if (activeUsbDevice) {
      try {
        if (isDual && stickerBytes) {
          onStageChange?.('جاري طباعة (1/2): لاصق الباركود أولاً عبر USB...');
          await sendBytesViaWebUsb(activeUsbDevice, stickerBytes);
          await new Promise((r) => window.setTimeout(r, 180));
          onStageChange?.('تمت طباعة اللاصق ✓ — جاري طباعة (2/2): فاتورة الصيانة...');
        }
        await sendBytesViaWebUsb(activeUsbDevice, receiptBytes);
        return {
          ok: true,
          modeUsed: 'webusb',
          message: isDual
            ? `تمت طباعة لاصق الباركود وقصه أولاً ثم فاتورة الصيانة وقصها عبر USB على ${activeUsbDevice.productName || 'BIXOLON SRP-350V'} ✓`
            : `تمت الطباعة الحرارية المباشرة وقص البطاقة تلقائياً على ${activeUsbDevice.productName || 'BIXOLON SRP-350V'} ✓`,
        };
      } catch {
        // Fall through immediately to next method
      }
    }

    // 3. Direct WebSerial COM BIXOLON (already paired)
    if (activeSerialPort) {
      try {
        if (isDual && stickerBytes) {
          onStageChange?.('جاري طباعة (1/2): لاصق الباركود أولاً عبر COM...');
          await sendBytesViaWebSerial(activeSerialPort, stickerBytes);
          await new Promise((r) => window.setTimeout(r, 180));
          onStageChange?.('تمت طباعة اللاصق ✓ — جاري طباعة (2/2): فاتورة الصيانة...');
        }
        await sendBytesViaWebSerial(activeSerialPort, receiptBytes);
        return {
          ok: true,
          modeUsed: 'webserial',
          message: isDual
            ? 'تمت طباعة لاصق الباركود وقصه أولاً ثم فاتورة الصيانة وقصها تلقائياً عبر منفذ COM ✓'
            : 'تمت الطباعة الحرارية المباشرة والقص التلقائي بحجم النص فقط (GS V) عبر منفذ COM ✓',
        };
      } catch {
        // Fall through immediately
      }
    }

    // 4. BIXOLON Web Print SDK (only when explicitly configured by user)
    if (activePrefs.connectionMethod === 'webprint_sdk') {
      const sdkOk = await sendToBixolonWebPrintSdk(repair, settings, activePrefs);
      if (sdkOk) {
        return {
          ok: true,
          modeUsed: 'webprint_sdk',
          message: isDual
            ? 'تمت طباعة لاصق الباركود وقصه أولاً ثم فاتورة الصيانة وقصها عبر BIXOLON Web Print SDK ✓'
            : 'تمت الطباعة الحرارية والقص التلقائي عبر خدمة BIXOLON Web Print SDK ✓',
        };
      }
    }
  }

  if (!allowDialogFallback) {
    return {
      ok: false,
      modeUsed: 'bridge_required',
      needsBridgeSetup: true,
      message: BRIDGE_REQUIRED_MESSAGE,
    };
  }

  // 5. Optional fallback via System Driver when user explicitly enables browser print dialog
  await printThermalHtmlViaSystemDriver(repair, settings, activePrefs, onStageChange);
  return {
    ok: true,
    modeUsed: 'auto_driver',
    message: isDual
      ? `تمت طباعة لاصق الباركود أولاً ثم فاتورة الصيانة ثانياً (${activePrefs.paperWidth}) على الطابعة ✓`
      : `تم إرسال البطاقة بمقاس النص فقط (${activePrefs.paperWidth}) إلى الطابعة ✓`,
  };
}

export interface BarcodeStickerPrintOptions {
  paperWidth?: ThermalPaperWidth;
  barcodeValue?: string;
  copies?: number;
  showPasscode?: boolean;
  showAccessories?: boolean;
  showFinancials?: boolean;
  autoCut?: boolean;
  fullCut?: boolean;
}

/**
 * Renders a compact high-contrast Maintenance Barcode Sticker onto a monochrome thermal canvas
 * calibrated for BIXOLON SRP-350V (576 dots / 72mm active head on 80mm roll, or 384 dots on 58mm roll)
 * with safe left/right margins and zero wasted vertical whitespace.
 */
export function renderBarcodeStickerToCanvas(
  repair: RepairCard,
  settings: WorkspaceSettings,
  options?: BarcodeStickerPrintOptions
): HTMLCanvasElement {
  const paperWidth: ThermalPaperWidth = options?.paperWidth === '58mm' ? '58mm' : '80mm';
  const dotsWidth = paperWidth === '58mm' ? 384 : 576;
  const pad = 24;
  const innerW = dotsWidth - pad * 2;
  const barcodeVal = (options?.barcodeValue || repair.ticketNo || 'MNT-001').trim();
  const showPasscode = options?.showPasscode ?? true;
  const showAccessories = options?.showAccessories ?? true;
  const showFinancials = options?.showFinancials ?? false;

  const canvas = document.createElement('canvas');
  canvas.width = dotsWidth;
  canvas.height = 520;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#000000';
  ctx.strokeStyle = '#000000';
  ctx.textBaseline = 'top';

  let y = 4;

  // Header Strip: Shop Name (right) + Ticket No (left)
  ctx.font = 'bold 20px Cairo, Tahoma, sans-serif';
  ctx.textAlign = 'right';
  ctx.direction = 'rtl';
  ctx.fillText(settings.companyName || 'AMH للصيانة', dotsWidth - pad, y, innerW * 0.62);

  ctx.font = 'bold 19px monospace';
  ctx.textAlign = 'left';
  ctx.direction = 'ltr';
  ctx.fillText(repair.ticketNo, pad, y, innerW * 0.36);
  y += 24;

  // Thick solid divider
  ctx.lineWidth = 2.4;
  ctx.beginPath();
  ctx.moveTo(pad, y);
  ctx.lineTo(dotsWidth - pad, y);
  ctx.stroke();
  y += 6;

  const drawRow = (label: string, value: string, boldValue = false) => {
    ctx.font = 'bold 18px Cairo, Tahoma, sans-serif';
    ctx.textAlign = 'right';
    ctx.direction = 'rtl';
    ctx.fillText(label, dotsWidth - pad, y);

    ctx.font = `${boldValue ? 'bold' : 'normal'} 18px Cairo, Tahoma, monospace`;
    ctx.textAlign = 'left';
    ctx.direction = 'ltr';
    ctx.fillText(value || '—', pad, y, innerW * 0.68);
    y += 23;
  };

  drawRow('العميل:', repair.customerName, true);
  if (repair.customerPhone) {
    drawRow('الهاتف:', repair.customerPhone, true);
  }
  drawRow(
    'الجهاز:',
    `${repair.deviceBrand || ''} ${repair.deviceModel}${repair.imei ? ` (${repair.imei})` : ''}`.trim(),
    true
  );

  // Highlighted Fault Box
  const faultText = `الخلل: ${repair.reportedFault || '—'}`;
  ctx.font = 'bold 19px Cairo, Tahoma, sans-serif';
  ctx.textAlign = 'right';
  ctx.direction = 'rtl';
  const boxTop = y;
  ctx.strokeRect(pad, boxTop, innerW, 28);
  ctx.fillText(faultText, dotsWidth - pad - 6, boxTop + 4, innerW - 12);
  y += 33;

  // Compact Details Row(s)
  if (showPasscode && repair.passcode) {
    drawRow('رمز القفل:', repair.passcode, true);
  }
  if (showAccessories && repair.accessoriesReceived) {
    drawRow('الملحقات:', repair.accessoriesReceived);
  }
  if (showAccessories && repair.technicianName) {
    drawRow('الفني:', repair.technicianName);
  }
  drawRow('الدفعة المقدمة:', formatMoney(repair.advancePaid, repair.currency || settings.baseCurrency), true);
  drawRow('المتبقي:', formatMoney(repair.remainingAmount ?? Math.max(0, (repair.totalCost || 0) - (repair.advancePaid || 0)), repair.currency || settings.baseCurrency), true);
  if (showFinancials && repair.expectedDeliveryDate) {
    drawRow('التسليم:', repair.expectedDeliveryDate);
  } else if (repair.expectedDeliveryDate) {
    drawRow('التسليم:', repair.expectedDeliveryDate);
  }

  // Thin divider above barcode
  y += 2;
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(pad, y);
  ctx.lineTo(dotsWidth - pad, y);
  ctx.stroke();
  y += 5;

  // Scannable Barcode + Human-readable Value
  drawBarcodeOnCanvas(ctx, barcodeVal, pad + 14, y, innerW - 28, 44);
  y += 46;
  ctx.font = 'bold 18px monospace';
  ctx.textAlign = 'center';
  ctx.direction = 'ltr';
  ctx.fillText(barcodeVal, dotsWidth / 2, y, innerW);
  y += 22;

  const finalHeight = Math.min(canvas.height, y + 2);
  const trimmed = document.createElement('canvas');
  trimmed.width = dotsWidth;
  trimmed.height = finalHeight;
  const tCtx = trimmed.getContext('2d')!;
  tCtx.drawImage(canvas, 0, 0);
  return trimmed;
}

/**
 * Direct Thermal Barcode Sticker Print Dispatcher (0ms click-to-print latency!):
 * Uses already-confirmed raw ESC/POS transport (Local Bridge -> WebUSB -> WebSerial -> WebPrint SDK)
 * or fires synchronous persistent-iframe printing on the exact click tick.
 */
export async function printBarcodeStickerBixolon(
  repair: RepairCard,
  settings: WorkspaceSettings,
  options?: BarcodeStickerPrintOptions & { allowBrowserDialogFallback?: boolean }
): Promise<{
  ok: boolean;
  modeUsed: string;
  message: string;
  needsDriverFallback?: boolean;
  needsBridgeSetup?: boolean;
}> {
  const activePrefs = loadBixolonPreferences();
  const copies = Math.min(5, Math.max(1, Number(options?.copies) || 1));
  const autoCut = options?.autoCut ?? true;
  const fullCut = options?.fullCut ?? false;
  const paperWidth = options?.paperWidth || activePrefs.paperWidth || '80mm';
  const allowDialogFallback =
    options?.allowBrowserDialogFallback ?? !activePrefs.neverShowBrowserDialog;

  await ensureFastBridgeStatusBeforePrint();

  const hasRawHardwareTransport =
    localRawBridgeStatus === 'available' ||
    Boolean(activeUsbDevice) ||
    Boolean(activeSerialPort) ||
    activePrefs.connectionMethod === 'webprint_sdk';

  if (hasRawHardwareTransport) {
    const stickerCanvas = renderBarcodeStickerToCanvas(repair, settings, {
      ...options,
      paperWidth,
    });

    // Build combined raw ESC/POS stream for all copies (each copy auto-cuts cleanly right after text)
    const copyChunks: Uint8Array[] = [];
    let totalLen = 0;
    for (let i = 0; i < copies; i++) {
      const bytes = encodeCanvasToBixolonEscPos(stickerCanvas, {
        autoCut,
        fullCut,
        feedLines: 0,
        initializePrinter: i === 0,
      });
      copyChunks.push(bytes);
      totalLen += bytes.length;
    }

    const rawPayload = new Uint8Array(totalLen);
    let offset = 0;
    for (const chunk of copyChunks) {
      rawPayload.set(chunk, offset);
      offset += chunk.length;
    }

    // 1. Local Windows Native Printer Engine (RAW ESC/POS + automatic GDI fallback, ZERO print dialog)
    if (localRawBridgeStatus === 'available') {
      const localRawOk = await sendBytesViaLocalWindowsRawBridge(rawPayload, stickerCanvas, paperWidth);
      if (localRawOk) {
        return {
          ok: true,
          modeUsed: 'windows_raw_spooler',
          message: `تمت طباعة ${copies} لاصق باركود مباشرة والقص التلقائي على ${detectedBridgePrinterName || 'BIXOLON'} بدون نافذة الطابعة ✓`,
        };
      }
    }

    // 2. Direct WebUSB BIXOLON (ZERO print dialog)
    if (activeUsbDevice) {
      try {
        await sendBytesViaWebUsb(activeUsbDevice, rawPayload);
        return {
          ok: true,
          modeUsed: 'webusb',
          message: `تمت طباعة ${copies} لاصق باركود مباشرة وقص تلقائي عبر USB على ${activeUsbDevice.productName || 'BIXOLON SRP-350V'} ✓`,
        };
      } catch {
        // Continue to next direct transport
      }
    }

    // 3. Direct WebSerial COM BIXOLON (ZERO print dialog)
    if (activeSerialPort) {
      try {
        await sendBytesViaWebSerial(activeSerialPort, rawPayload);
        return {
          ok: true,
          modeUsed: 'webserial',
          message: `تمت طباعة ${copies} لاصق باركود مباشرة والقص التلقائي عبر منفذ COM ✓`,
        };
      } catch {
        // Continue
      }
    }

    // 4. BIXOLON Web Print SDK (127.0.0.1:18080)
    if (activePrefs.connectionMethod === 'webprint_sdk') {
      try {
        const baseUrl = activePrefs.webPrintSdkUrl.replace(/\/+$/, '');
        const endpoint = `${baseUrl}/${encodeURIComponent(activePrefs.webPrintPrinterName || 'Printer1')}`;
        const barcodeVal = (options?.barcodeValue || repair.ticketNo || 'MNT-001').trim();
        const stickerText = [
          `${settings.companyName} | ${repair.ticketNo}\n`,
          `العميل: ${repair.customerName} ${repair.customerPhone || ''}\n`,
          `الجهاز: ${repair.deviceBrand || ''} ${repair.deviceModel}\n`,
          `الخلل: ${repair.reportedFault}\n`,
          options?.showPasscode && repair.passcode ? `الرمز: ${repair.passcode}\n` : '',
          `الدفعة المقدمة: ${formatMoney(repair.advancePaid, repair.currency || settings.baseCurrency)}\n`,
          `المتبقي: ${formatMoney(repair.remainingAmount ?? Math.max(0, (repair.totalCost || 0) - (repair.advancePaid || 0)), repair.currency || settings.baseCurrency)}\n`,
        ]
          .filter(Boolean)
          .join('');

        const functions: Record<string, unknown> = { func0: { checkPrinterStatus: [] } };
        let fnIdx = 1;
        for (let c = 0; c < copies; c++) {
          functions[`func${fnIdx++}`] = { printText: [stickerText, 0, 0, false, false, false, 0, 1] };
          functions[`func${fnIdx++}`] = { print1DBarcode: [barcodeVal, 0, 2, 48, 2, 1] };
          if (autoCut) {
            functions[`func${fnIdx++}`] = { cutPaper: [1] };
          }
        }
        const controller = new AbortController();
        const timer = window.setTimeout(() => controller.abort(), 1600);
        try {
          const res = await fetch(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
            body: JSON.stringify({ id: Date.now(), functions }),
            signal: controller.signal,
          });
          if (res.ok) {
            return {
              ok: true,
              modeUsed: 'webprint_sdk',
              message: `تمت طباعة ${copies} لاصق باركود مباشرة عبر BIXOLON Web Print SDK ✓`,
            };
          }
        } finally {
          window.clearTimeout(timer);
        }
      } catch {
        // Fall through
      }
    }
  }

  if (!allowDialogFallback) {
    return {
      ok: false,
      modeUsed: 'bridge_required',
      needsBridgeSetup: true,
      message: BRIDGE_REQUIRED_MESSAGE,
    };
  }

  // 5. Optional fallback via system BIXOLON driver when browser print dialog is explicitly enabled
  await printBarcodeStickerViaSystemDriver(repair, settings, {
    ...options,
    paperWidth,
    copies,
  });
  return {
    ok: true,
    modeUsed: 'auto_driver',
    needsDriverFallback: false,
    message: `تم إرسال ${copies} لاصق باركود بمقاس النص فقط (${paperWidth}) مباشرة إلى طابعة BIXOLON SRP-350V ✓`,
  };
}

/**
 * Prints compact barcode sticker(s) immediately via the Windows BIXOLON SRP-350V driver
 * on a SINGLE tight page sized strictly to the sticker height (zero wasted feed).
 */
export async function printBarcodeStickerViaSystemDriver(
  repair: RepairCard,
  settings: WorkspaceSettings,
  options?: BarcodeStickerPrintOptions
): Promise<void> {
  const paperWidth: ThermalPaperWidth = options?.paperWidth === '58mm' ? '58mm' : '80mm';
  const is58 = paperWidth === '58mm';
  const rollWidthMm = is58 ? 58 : 80;
  const safeContentWidthMm = is58 ? 46 : 64;
  const copies = Math.min(5, Math.max(1, Number(options?.copies) || 1));
  const barcodeVal = (options?.barcodeValue || repair.ticketNo || 'MNT-001').trim();
  const showPasscode = options?.showPasscode ?? true;
  const showAccessories = options?.showAccessories ?? true;
  const showFinancials = options?.showFinancials ?? false;
  const techName = repair.technicianName || 'المهندس عبدالرحمن ظافر';
  const barcodeSvg = buildThermalBarcodeSvgHtml(barcodeVal, 20);

  const singleStickerHtml = `
    <div class="row" style="border-bottom:1.2px solid #000;padding-bottom:1px;margin-bottom:1px;">
      <span class="bold" style="font-size:10px;">${settings.companyName || 'AMH للصيانة'}</span>
      <span class="ltr bold" style="font-size:10px;">${repair.ticketNo}</span>
    </div>
    <div class="row"><span class="lbl">العميل:</span><span class="val bold">${repair.customerName}</span></div>
    ${repair.customerPhone ? `<div class="row"><span class="lbl">الهاتف:</span><span class="val ltr bold">${repair.customerPhone}</span></div>` : ''}
    <div class="row"><span class="lbl">الجهاز:</span><span class="val bold">${`${repair.deviceBrand || ''} ${repair.deviceModel}${repair.imei ? ` (${repair.imei})` : ''}`.trim()}</span></div>
    <div class="fault-box">الخلل: ${repair.reportedFault || '—'}</div>
    ${showPasscode && repair.passcode ? `<div class="row"><span class="lbl">رمز القفل:</span><span class="val ltr bold">${repair.passcode}</span></div>` : ''}
    ${showAccessories && repair.accessoriesReceived ? `<div class="row"><span class="lbl">الملحقات:</span><span class="val">${repair.accessoriesReceived}</span></div>` : ''}
    ${showAccessories ? `<div class="row"><span class="lbl">الفني:</span><span class="val">${techName}</span></div>` : ''}
    <div class="row"><span class="lbl">الدفعة المقدمة:</span><span class="val ltr bold">${formatMoney(repair.advancePaid, repair.currency || settings.baseCurrency)}</span></div>
    <div class="row"><span class="lbl">المتبقي:</span><span class="val ltr bold">${formatMoney(repair.remainingAmount ?? Math.max(0, (repair.totalCost || 0) - (repair.advancePaid || 0)), repair.currency || settings.baseCurrency)}</span></div>
    ${showFinancials || repair.expectedDeliveryDate ? (repair.expectedDeliveryDate ? `<div class="row"><span class="lbl">التسليم:</span><span class="val ltr">${repair.expectedDeliveryDate}</span></div>` : '') : ''}
    <div class="divider-dashed"></div>
    <div class="barcode-wrap">
      ${barcodeSvg}
      <div class="center ticket-no">${barcodeVal}</div>
    </div>
  `;

  const slips = Array.from({ length: copies }, () => singleStickerHtml);
  await printSingleTightBixolonSlipIframe(
    slips,
    rollWidthMm,
    safeContentWidthMm,
    `BIXOLON Sticker - ${repair.ticketNo}`
  );
}

function wrapCanvasTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const raw = String(text || '').trim();
  if (!raw) return [];
  const paragraphs = raw.split(/\r?\n/);
  const lines: string[] = [];
  for (const para of paragraphs) {
    const words = para.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) continue;
    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
      } else {
        if (current) lines.push(current);
        if (ctx.measureText(word).width <= maxWidth) {
          current = word;
        } else {
          // Break unusually long token (e.g. long code/IMEI/URL) cleanly
          let chunk = '';
          for (const ch of word) {
            const next = chunk + ch;
            if (chunk && ctx.measureText(next).width > maxWidth) {
              lines.push(chunk);
              chunk = ch;
            } else {
              chunk = next;
            }
          }
          current = chunk;
        }
      }
    }
    if (current) lines.push(current);
  }
  return lines;
}

function strokeRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
  ctx.stroke();
}

function fillRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
  ctx.fill();
}

/**
 * Renders a thermal Invoice onto a monochrome ESC/POS canvas (576 dots for 80mm / 384 dots for 58mm)
 * strictly centered inside generous quiet margins so BOTH edges never clip on BIXOLON heads!
 */
export function renderInvoiceThermalToCanvas(
  invoice: Invoice,
  settings: WorkspaceSettings,
  paperWidth: ThermalPaperWidth = '80mm',
  remainingAccountBalanceText?: string
): HTMLCanvasElement {
  const is58 = paperWidth === '58mm';
  const dotsWidth = is58 ? 384 : 576;
  const contentW = is58 ? 340 : 480;
  const pad = Math.round((dotsWidth - contentW) / 2); // 48 dots each side on 80mm, 22 dots each side on 58mm
  const rightX = pad + contentW;
  const centerX = dotsWidth / 2;

  const subtotal = invoice.subtotal ?? invoice.total;
  const discount = invoice.discount ?? 0;
  const tax = invoice.tax ?? 0;
  const remaining = Math.max(0, invoice.total - (invoice.paidAmount ?? 0));
  const arabicWords = amountToArabicWords(invoice.total, invoice.currency);
  const accountBalanceDisplay =
    remainingAccountBalanceText?.trim() ||
    `إجمالي باقي الحساب: ${formatMoney(remaining, invoice.currency)}`;

  // Pre-measure height generously so nothing ever clips at bottom
  const estimatedHeight = Math.max(
    960,
    780 +
      invoice.items.length * 120 +
      (invoice.notes ? 140 : 0) +
      (settings.invoiceFooterNote ? 120 : 0)
  );
  const canvas = document.createElement('canvas');
  canvas.width = dotsWidth;
  canvas.height = estimatedHeight;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#000000';
  ctx.strokeStyle = '#000000';
  ctx.textBaseline = 'top';

  const fs = (n: number) => (is58 ? Math.max(12, Math.round(n * 0.84)) : n);
  let y = 8;

  // --- Framed Executive Header ---
  const companyLines = (() => {
    ctx.font = `bold ${fs(24)}px Cairo, Tahoma, sans-serif`;
    return wrapCanvasTextLines(ctx, settings.companyName || 'AMH للمحاسبة', contentW - 24);
  })();
  const addressLines = settings.companyAddress
    ? (() => {
        ctx.font = `${fs(15)}px Cairo, Tahoma, sans-serif`;
        return wrapCanvasTextLines(ctx, settings.companyAddress, contentW - 24);
      })()
    : [];
  const phoneLine = settings.companyPhone ? String(settings.companyPhone).trim() : '';
  const badgeText = INVOICE_TYPE_LABELS[invoice.invoiceType];

  const headerInnerH =
    10 +
    companyLines.length * fs(28) +
    (addressLines.length > 0 ? 2 + addressLines.length * fs(20) : 0) +
    (phoneLine ? 2 + fs(20) : 0) +
    8 +
    fs(30) +
    10;

  ctx.lineWidth = 2.2;
  strokeRoundedRect(ctx, pad, y, contentW, headerInnerH, 8);
  let hy = y + 9;

  ctx.fillStyle = '#000000';
  ctx.textAlign = 'center';
  ctx.direction = 'rtl';
  ctx.font = `bold ${fs(24)}px Cairo, Tahoma, sans-serif`;
  for (const line of companyLines) {
    ctx.fillText(line, centerX, hy, contentW - 20);
    hy += fs(28);
  }
  if (addressLines.length > 0) {
    hy += 2;
    ctx.font = `${fs(15)}px Cairo, Tahoma, sans-serif`;
    for (const line of addressLines) {
      ctx.fillText(line, centerX, hy, contentW - 20);
      hy += fs(20);
    }
  }
  if (phoneLine) {
    hy += 2;
    ctx.font = `bold ${fs(15)}px monospace`;
    ctx.direction = 'ltr';
    ctx.fillText(`Tel: ${phoneLine}`, centerX, hy, contentW - 20);
    hy += fs(20);
  }
  hy += 6;
  const pillW = Math.min(contentW - 44, is58 ? 200 : 240);
  const pillH = fs(30);
  ctx.fillStyle = '#000000';
  fillRoundedRect(ctx, centerX - pillW / 2, hy, pillW, pillH, 6);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = `bold ${fs(18)}px Cairo, Tahoma, sans-serif`;
  ctx.direction = 'rtl';
  ctx.fillText(badgeText, centerX, hy + Math.round((pillH - fs(20)) / 2), pillW - 16);
  ctx.fillStyle = '#000000';
  y += headerInnerH + 10;

  const drawSolidLine = (thick = 1.8) => {
    ctx.lineWidth = thick;
    ctx.beginPath();
    ctx.moveTo(pad, y);
    ctx.lineTo(rightX, y);
    ctx.stroke();
    y += 7;
  };

  const drawHairline = () => {
    ctx.save();
    ctx.lineWidth = 1;
    ctx.setLineDash([2, 3]);
    ctx.beginPath();
    ctx.moveTo(pad, y);
    ctx.lineTo(rightX, y);
    ctx.stroke();
    ctx.restore();
    y += 5;
  };

  const drawDashedLine = () => {
    ctx.save();
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    ctx.moveTo(pad, y);
    ctx.lineTo(rightX, y);
    ctx.stroke();
    ctx.restore();
    y += 7;
  };

  const drawRow = (label: string, value: string, bold = false, isLtr = true, dividerAfter = false) => {
    const valMaxW = contentW * 0.62;
    ctx.font = `${bold ? 'bold' : 'normal'} ${fs(17)}px Cairo, Tahoma, ${isLtr ? 'monospace' : 'sans-serif'}`;
    const vLines = wrapCanvasTextLines(ctx, value || '—', valMaxW);
    const drawLines = vLines.length > 0 ? vLines : ['—'];

    ctx.font = `bold ${fs(17)}px Cairo, Tahoma, sans-serif`;
    ctx.textAlign = 'right';
    ctx.direction = 'rtl';
    ctx.fillText(label, rightX, y);

    ctx.font = `${bold ? 'bold' : 'normal'} ${fs(17)}px Cairo, Tahoma, ${isLtr ? 'monospace' : 'sans-serif'}`;
    ctx.textAlign = 'left';
    ctx.direction = isLtr ? 'ltr' : 'rtl';
    drawLines.forEach((ln, idx) => {
      ctx.fillText(ln, pad, y + idx * fs(22), valMaxW);
    });
    y += Math.max(1, drawLines.length) * fs(22) + 3;
    if (dividerAfter) drawHairline();
  };

  // --- Metadata Block ---
  drawRow('رقم الفاتورة:', invoice.invoiceNo, true, true, true);
  drawRow('التاريخ:', invoice.date, false, true, true);
  drawRow('العميل:', invoice.partyName, true, false, Boolean(invoice.partyPhone));
  if (invoice.partyPhone) drawRow('الهاتف:', invoice.partyPhone, false, true, true);
  else drawHairline();
  drawRow('طريقة الدفع:', PAYMENT_METHOD_LABELS[invoice.paymentMethod], true, false, false);
  y += 2;

  // --- Items Table Header (Inverted crisp bar or clean double rule) ---
  const qtyColCenter = is58 ? pad + contentW * 0.41 : pad + contentW * 0.46;
  const priceColLeft = pad + contentW * 0.21;
  const totalColLeft = pad + 4;
  const nameMaxW = is58 ? contentW * 0.49 : contentW * 0.47;

  ctx.fillStyle = '#000000';
  fillRoundedRect(ctx, pad, y, contentW, fs(26), 4);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = `bold ${fs(15)}px Cairo, Tahoma, sans-serif`;
  ctx.textAlign = 'right';
  ctx.direction = 'rtl';
  ctx.fillText('الصنف', rightX - 6, y + 4);
  ctx.textAlign = 'center';
  ctx.fillText('ك', qtyColCenter, y + 4);
  if (!is58) {
    ctx.textAlign = 'left';
    ctx.fillText('السعر', priceColLeft, y + 4);
  }
  ctx.textAlign = 'left';
  ctx.fillText('الإجمالي', totalColLeft, y + 4);
  ctx.fillStyle = '#000000';
  y += fs(26) + 6;

  // --- Items Rows (Wrapped cleanly, zero clipping) ---
  invoice.items.forEach((it, idx) => {
    ctx.font = `bold ${fs(16)}px Cairo, Tahoma, sans-serif`;
    const nameLines = wrapCanvasTextLines(ctx, it.name || 'صنف', nameMaxW);
    const drawNameLines = nameLines.length > 0 ? nameLines : ['صنف'];

    ctx.textAlign = 'right';
    ctx.direction = 'rtl';
    drawNameLines.forEach((ln, li) => {
      ctx.fillText(ln, rightX - 2, y + li * fs(21), nameMaxW);
    });

    ctx.font = `bold ${fs(15)}px monospace`;
    ctx.textAlign = 'center';
    ctx.direction = 'ltr';
    ctx.fillText(String(it.qty), qtyColCenter, y);

    if (!is58) {
      ctx.font = `${fs(14)}px monospace`;
      ctx.textAlign = 'left';
      ctx.fillText(formatMoney(it.unitPrice, invoice.currency), priceColLeft, y, contentW * 0.21);
    }

    ctx.font = `bold ${fs(15)}px monospace`;
    ctx.textAlign = 'left';
    ctx.fillText(formatMoney(it.total, invoice.currency), totalColLeft, y, contentW * (is58 ? 0.34 : 0.2));

    y += Math.max(1, drawNameLines.length) * fs(21) + 2;

    const details: string[] = [];
    if (is58 && it.qty > 1) details.push(`سعر: ${formatMoney(it.unitPrice, invoice.currency)}`);
    if (it.imei) details.push(`IMEI: ${it.imei}`);
    if (it.note?.trim()) details.push(`ملاحظة: ${it.note.trim()}`);
    if (details.length > 0) {
      ctx.font = `${fs(13)}px Cairo, Tahoma, monospace`;
      ctx.textAlign = 'right';
      ctx.direction = 'rtl';
      const detLines = wrapCanvasTextLines(ctx, details.join(' · '), contentW - 8);
      for (const dLine of detLines) {
        ctx.fillText(dLine, rightX - 2, y, contentW - 8);
        y += fs(18);
      }
    }

    if (idx < invoice.items.length - 1) {
      y += 2;
      drawHairline();
    } else {
      y += 4;
    }
  });

  drawSolidLine(2);
  drawRow('المجموع الفرعي:', formatMoney(subtotal, invoice.currency));
  if (discount > 0) drawRow('الخصم:', `-${formatMoney(discount, invoice.currency)}`);
  if (tax > 0) drawRow('الضريبة:', formatMoney(tax, invoice.currency));

  // --- Prominent Inverted Invoice Total Bar ---
  y += 2;
  const totBarH = fs(40);
  ctx.fillStyle = '#000000';
  fillRoundedRect(ctx, pad, y, contentW, totBarH, 6);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = `bold ${fs(19)}px Cairo, Tahoma, sans-serif`;
  ctx.textAlign = 'right';
  ctx.direction = 'rtl';
  ctx.fillText('إجمالي الفاتورة:', rightX - 12, y + Math.round((totBarH - fs(22)) / 2));
  ctx.font = `bold ${fs(20)}px monospace`;
  ctx.textAlign = 'left';
  ctx.direction = 'ltr';
  ctx.fillText(
    formatMoney(invoice.total, invoice.currency),
    pad + 12,
    y + Math.round((totBarH - fs(22)) / 2),
    contentW * 0.56
  );
  ctx.fillStyle = '#000000';
  y += totBarH + 8;

  drawRow('المدفوع:', formatMoney(invoice.paidAmount ?? 0, invoice.currency), true, true, true);
  drawRow('المتبقي من الفاتورة:', formatMoney(remaining, invoice.currency), true, true, false);
  y += 3;

  // --- Prominent Double-Framed True Total Account Remaining Balance Box ---
  ctx.font = `bold ${fs(16)}px Cairo, Tahoma, sans-serif`;
  const balLines = wrapCanvasTextLines(ctx, accountBalanceDisplay, contentW - 24);
  const drawBalLines = balLines.length > 0 ? balLines : [accountBalanceDisplay];
  const balBoxH = drawBalLines.length * fs(22) + 14;
  ctx.lineWidth = 2.4;
  strokeRoundedRect(ctx, pad, y, contentW, balBoxH, 6);
  ctx.lineWidth = 1;
  strokeRoundedRect(ctx, pad + 3, y + 3, contentW - 6, balBoxH - 6, 4);
  ctx.textAlign = 'center';
  ctx.direction = 'rtl';
  drawBalLines.forEach((bLine, bi) => {
    ctx.fillText(bLine, centerX, y + 7 + bi * fs(22), contentW - 20);
  });
  y += balBoxH + 8;

  // --- Wrapped Tafqeet ---
  ctx.font = `bold ${fs(14)}px Cairo, Tahoma, sans-serif`;
  ctx.textAlign = 'center';
  ctx.direction = 'rtl';
  for (const wLine of wrapCanvasTextLines(ctx, arabicWords, contentW - 10)) {
    ctx.fillText(wLine, centerX, y, contentW - 8);
    y += fs(19);
  }
  y += 3;

  // --- Wrapped Notes ---
  if (invoice.notes?.trim()) {
    drawHairline();
    ctx.font = `${fs(14)}px Cairo, Tahoma, sans-serif`;
    ctx.textAlign = 'right';
    ctx.direction = 'rtl';
    for (const nLine of wrapCanvasTextLines(ctx, `ملاحظات: ${invoice.notes.trim()}`, contentW - 6)) {
      ctx.fillText(nLine, rightX, y, contentW - 4);
      y += fs(19);
    }
    y += 3;
  }

  // --- Centered Barcode with Quiet Zones ---
  drawDashedLine();
  const barcodeW = contentW - 44;
  drawBarcodeOnCanvas(ctx, invoice.invoiceNo, pad + 22, y, barcodeW, 42);
  y += 45;
  ctx.font = `bold ${fs(16)}px monospace`;
  ctx.textAlign = 'center';
  ctx.direction = 'ltr';
  ctx.fillText(invoice.invoiceNo, centerX, y, contentW);
  y += fs(22);

  // --- Wrapped Footer Policy ---
  if (settings.invoiceFooterNote?.trim()) {
    y += 2;
    ctx.font = `bold ${fs(13)}px Cairo, Tahoma, sans-serif`;
    ctx.textAlign = 'center';
    ctx.direction = 'rtl';
    for (const fLine of wrapCanvasTextLines(ctx, settings.invoiceFooterNote.trim(), contentW - 8)) {
      ctx.fillText(fLine, centerX, y, contentW - 6);
      y += fs(18);
    }
  }

  const trimmed = document.createElement('canvas');
  trimmed.width = dotsWidth;
  trimmed.height = Math.min(canvas.height, y + 10);
  trimmed.getContext('2d')!.drawImage(canvas, 0, 0);
  return trimmed;
}

/**
 * Direct Silent Thermal Invoice Print (80mm/58mm BIXOLON SRP-350V):
 * Prints SILENTLY with ZERO browser print dialog + Hardware Auto-Cut via
 * Local Windows Raw Bridge (127.0.0.1:45732) -> WebUSB -> WebSerial,
 * falling back to tight persistent thermal iframe only if no silent bridge is active.
 */
export async function printInvoiceThermalBixolon(
  invoice: Invoice,
  settings: WorkspaceSettings,
  options?: { allowBrowserDialogFallback?: boolean; remainingAccountBalanceText?: string }
): Promise<{ ok: boolean; modeUsed: string; message: string; needsBridgeSetup?: boolean }> {
  const activePrefs = loadBixolonPreferences();
  const is58 = activePrefs.paperWidth === '58mm';
  const allowDialogFallback =
    options?.allowBrowserDialogFallback ?? !activePrefs.neverShowBrowserDialog;

  await ensureFastBridgeStatusBeforePrint();

  if (localRawBridgeStatus === 'available' || activeUsbDevice || activeSerialPort) {
    const canvas = renderInvoiceThermalToCanvas(
      invoice,
      settings,
      activePrefs.paperWidth,
      options?.remainingAccountBalanceText
    );
    const rawBytes = encodeCanvasToBixolonEscPos(canvas, {
      autoCut: activePrefs.autoCut,
      fullCut: activePrefs.cutMode === 'full',
      feedLines: 0,
      initializePrinter: true,
    });

    if (localRawBridgeStatus === 'available') {
      const ok = await sendBytesViaLocalWindowsRawBridge(rawBytes, canvas, activePrefs.paperWidth);
      if (ok) {
        return {
          ok: true,
          modeUsed: 'windows_raw_spooler',
          message: `تمت طباعة الفاتورة ${invoice.invoiceNo} مباشرة على ${detectedBridgePrinterName || 'BIXOLON'} بدون فتح نافذة الطابعة ✓`,
        };
      }
    }

    if (activeUsbDevice) {
      try {
        await sendBytesViaWebUsb(activeUsbDevice, rawBytes);
        return {
          ok: true,
          modeUsed: 'webusb',
          message: `تمت طباعة الفاتورة ${invoice.invoiceNo} مباشرة عبر USB بدون فتح نافذة الطابعة ✓`,
        };
      } catch {
        // Fall through
      }
    }

    if (activeSerialPort) {
      try {
        await sendBytesViaWebSerial(activeSerialPort, rawBytes);
        return {
          ok: true,
          modeUsed: 'webserial',
          message: `تمت طباعة الفاتورة ${invoice.invoiceNo} مباشرة عبر منفذ COM بدون فتح نافذة الطابعة ✓`,
        };
      } catch {
        // Fall through
      }
    }
  }

  if (!allowDialogFallback) {
    return {
      ok: false,
      modeUsed: 'bridge_required',
      needsBridgeSetup: true,
      message: BRIDGE_REQUIRED_MESSAGE,
    };
  }

  const rollWidthMm = is58 ? 58 : 80;
  const safeContentWidthMm = is58 ? 44 : 62;
  const subtotal = invoice.subtotal ?? invoice.total;
  const discount = invoice.discount ?? 0;
  const tax = invoice.tax ?? 0;
  const remaining = Math.max(0, invoice.total - (invoice.paidAmount ?? 0));
  const arabicWords = amountToArabicWords(invoice.total, invoice.currency);
  const barcodeSvg = buildThermalBarcodeSvgHtml(invoice.invoiceNo, 18);

  const escHtml = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const itemsRowsHtml = invoice.items
    .map(
      (it) => `
      <tr>
        <td style="font-weight:700;">${escHtml(it.name || '')}${it.note?.trim() ? `<div style="font-size:7.8px;font-weight:500;">ملاحظة: ${escHtml(it.note.trim())}</div>` : ''}${it.imei ? `<div class="ltr" style="font-size:7.4px;">${escHtml(it.imei)}</div>` : ''}</td>
        <td class="ltr" style="text-align:center;">${it.qty}</td>
        ${is58 ? '' : `<td class="ltr" style="text-align:left;">${formatMoney(it.unitPrice, invoice.currency)}</td>`}
        <td class="ltr bold" style="text-align:left;">${formatMoney(it.total, invoice.currency)}</td>
      </tr>`
    )
    .join('');

  const acctRemLine =
    options?.remainingAccountBalanceText?.trim() ||
    `إجمالي باقي الحساب: ${formatMoney(remaining, invoice.currency)}`;

  const slipHtml = `
    <div style="border:1.5px solid #000;border-radius:4px;padding:3px 4px;margin-bottom:3px;text-align:center;">
      <div class="title">${escHtml(settings.companyName || 'AMH للمحاسبة')}</div>
      ${settings.companyAddress ? `<div class="sub" style="margin-top:1px;">${escHtml(settings.companyAddress)}</div>` : ''}
      ${settings.companyPhone ? `<div class="sub ltr" style="margin-top:1px;font-weight:700;">Tel: ${escHtml(settings.companyPhone)}</div>` : ''}
      <div style="margin:3px 0 1px;"><span class="badge inv-bar" style="border-radius:3px;padding:1px 10px;">${escHtml(INVOICE_TYPE_LABELS[invoice.invoiceType])}</span></div>
    </div>
    <div class="row"><span class="lbl">رقم الفاتورة:</span><span class="val ltr bold">${escHtml(invoice.invoiceNo)}</span></div>
    <div class="row"><span class="lbl">التاريخ:</span><span class="val ltr">${escHtml(invoice.date)}</span></div>
    <div class="row"><span class="lbl">العميل:</span><span class="val bold">${escHtml(invoice.partyName)}</span></div>
    ${invoice.partyPhone ? `<div class="row"><span class="lbl">الهاتف:</span><span class="val ltr">${escHtml(invoice.partyPhone)}</span></div>` : ''}
    <div class="row"><span class="lbl">طريقة الدفع:</span><span class="val bold">${escHtml(PAYMENT_METHOD_LABELS[invoice.paymentMethod])}</span></div>
    <table class="items-tbl">
      <colgroup>
        ${
          is58
            ? '<col style="width:52%;" /><col style="width:14%;" /><col style="width:34%;" />'
            : '<col style="width:44%;" /><col style="width:10%;" /><col style="width:22%;" /><col style="width:24%;" />'
        }
      </colgroup>
      <thead>
        <tr class="inv-bar">
          <th>الصنف</th>
          <th style="text-align:center;">ك</th>
          ${is58 ? '' : '<th style="text-align:left;">السعر</th>'}
          <th style="text-align:left;">الإجمالي</th>
        </tr>
      </thead>
      <tbody>
        ${itemsRowsHtml}
      </tbody>
    </table>
    <div class="row"><span class="lbl">المجموع الفرعي:</span><span class="val ltr">${escHtml(formatMoney(subtotal, invoice.currency))}</span></div>
    ${discount > 0 ? `<div class="row"><span class="lbl">الخصم:</span><span class="val ltr">-${escHtml(formatMoney(discount, invoice.currency))}</span></div>` : ''}
    ${tax > 0 ? `<div class="row"><span class="lbl">الضريبة:</span><span class="val ltr">${escHtml(formatMoney(tax, invoice.currency))}</span></div>` : ''}
    <div class="row total-box inv-bar" style="border:1.5px solid #000;border-radius:3px;padding:3px 5px;margin:2px 0;">
      <span style="font-weight:900;">إجمالي الفاتورة:</span>
      <span class="ltr" style="font-weight:900;">${escHtml(formatMoney(invoice.total, invoice.currency))}</span>
    </div>
    <div class="row"><span class="lbl">المدفوع:</span><span class="val ltr bold">${escHtml(formatMoney(invoice.paidAmount ?? 0, invoice.currency))}</span></div>
    <div class="row"><span class="lbl">المتبقي من الفاتورة:</span><span class="val ltr bold">${escHtml(formatMoney(remaining, invoice.currency))}</span></div>
    <div style="border:2px double #000;border-radius:3px;padding:3px 4px;margin:3px 0;text-align:center;font-weight:900;font-size:${is58 ? '8.5px' : '9.5px'};word-break:break-word;">${escHtml(acctRemLine)}</div>
    <div class="terms" style="margin-top:2px;font-weight:700;">${escHtml(arabicWords)}</div>
    ${invoice.notes ? `<div class="fault-box">ملاحظات: ${escHtml(invoice.notes)}</div>` : ''}
    <div class="divider-dashed"></div>
    <div class="barcode-wrap">
      ${barcodeSvg}
      <div class="center ticket-no">${escHtml(invoice.invoiceNo)}</div>
    </div>
    ${settings.invoiceFooterNote ? `<div class="terms" style="font-weight:700;">${escHtml(settings.invoiceFooterNote)}</div>` : ''}
  `;

  await printSingleTightBixolonSlipIframe(
    [slipHtml],
    rollWidthMm,
    safeContentWidthMm,
    `Invoice ${invoice.invoiceNo}`
  );
  return {
    ok: true,
    modeUsed: 'auto_driver',
    message: `تم إرسال الفاتورة ${invoice.invoiceNo} إلى الطابعة الحرارية ✓`,
  };
}

function encodeUtf8ToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  if (typeof globalThis !== 'undefined' && typeof globalThis.btoa === 'function') {
    return globalThis.btoa(bin);
  }
  return '';
}

/**
 * Sends a 1-click BIXOLON thermal test print across all available channels:
 * 1) Local Windows Raw Spooler Bridge (127.0.0.1:45732) — silent ESC/POS raster + GS V auto-cut
 * 2) Paired WebUSB BIXOLON Printer — silent ESC/POS raster + GS V auto-cut
 * 3) Paired WebSerial BIXOLON Printer — silent ESC/POS raster + GS V auto-cut
 * 4) Direct Windows System Driver Thermal Print (80mm/58mm tight slip via window.print())
 */
export async function sendSilentTestPrintToBridge(
  companyName = 'AMH للمحاسبة',
  options?: { allowBrowserDialogFallback?: boolean }
): Promise<{
  ok: boolean;
  printer?: string;
  modeUsed?: string;
  needsBridgeSetup?: boolean;
  message: string;
}> {
  const prefs = loadBixolonPreferences();
  const allowDialogFallback =
    options?.allowBrowserDialogFallback ?? !prefs.neverShowBrowserDialog;
  const canvas = document.createElement('canvas');
  canvas.width = prefs.paperWidth === '58mm' ? 384 : 576;
  canvas.height = 190;
  const ctx = canvas.getContext('2d')!;
  const cx = canvas.width / 2;
  const maxW = canvas.width - 40;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#000000';
  ctx.strokeStyle = '#000000';
  ctx.textBaseline = 'top';
  ctx.textAlign = 'center';
  ctx.direction = 'rtl';
  ctx.font = 'bold 26px Cairo, Tahoma, sans-serif';
  ctx.fillText(companyName || 'AMH للمحاسبة', cx, 10, maxW);
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(20, 46);
  ctx.lineTo(canvas.width - 20, 46);
  ctx.stroke();
  ctx.font = 'bold 22px Cairo, Tahoma, sans-serif';
  ctx.fillText('✓ اختبار طابعة BIXOLON الحرارية بنجاح', cx, 58, maxW);
  ctx.font = '18px Cairo, Tahoma, sans-serif';
  ctx.fillText('الطباعة الحرارية والقص التلقائي جاهزان للعمل 100%', cx, 94, maxW);
  ctx.font = 'bold 17px monospace';
  ctx.direction = 'ltr';
  const nowStr = new Date().toLocaleTimeString('en-GB');
  ctx.fillText(`${detectedBridgePrinterName || 'BIXOLON Thermal POS'} | ${nowStr}`, cx, 130, maxW);

  const rawBytes = encodeCanvasToBixolonEscPos(canvas, {
    autoCut: prefs.autoCut,
    fullCut: prefs.cutMode === 'full',
    feedLines: 0,
    initializePrinter: true,
  });

  // 1. Try Local Windows Native Printer Engine (same-origin localhost:45731/__amh_print or 127.0.0.1:45732 / localhost:45732)
  const alive =
    localRawBridgeStatus === 'available' ||
    (await probeLocalRawBridgeNow(localRawBridgeStatus === 'unknown' ? 650 : 450));
  if (alive) {
    const sent = await sendBytesViaLocalWindowsRawBridge(rawBytes, canvas, prefs.paperWidth);
    if (sent) {
      return {
        ok: true,
        modeUsed: 'windows_raw_spooler',
        printer: detectedBridgePrinterName || 'BIXOLON SRP-350V',
        message: `تمت طباعة ورقة الاختبار مباشرة وصامتاً مع القص التلقائي على ${detectedBridgePrinterName || 'BIXOLON SRP-350V'} ✓`,
      };
    }
  }

  // 2. Try already paired WebUSB or WebSerial BIXOLON Printer
  if (activeUsbDevice) {
    try {
      await sendBytesViaWebUsb(activeUsbDevice, rawBytes);
      return {
        ok: true,
        modeUsed: 'webusb',
        printer: activeUsbDevice.productName || 'BIXOLON USB',
        message: `تمت طباعة ورقة الاختبار مباشرة عبر USB على طابعة ${activeUsbDevice.productName || 'BIXOLON'} مع القص التلقائي ✓`,
      };
    } catch {
      // fall through
    }
  }

  if (activeSerialPort) {
    try {
      await sendBytesViaWebSerial(activeSerialPort, rawBytes);
      return {
        ok: true,
        modeUsed: 'webserial',
        printer: 'BIXOLON Serial/COM',
        message: 'تمت طباعة ورقة الاختبار مباشرة عبر منفذ COM على طابعة BIXOLON مع القص التلقائي ✓',
      };
    } catch {
      // fall through
    }
  }

  if (!allowDialogFallback) {
    return {
      ok: false,
      modeUsed: 'bridge_required',
      needsBridgeSetup: true,
      message: BRIDGE_REQUIRED_MESSAGE,
    };
  }

  // 3. Optional system driver print ONLY when neverShowBrowserDialog is disabled
  const rollWidthMm = prefs.paperWidth === '58mm' ? 58 : 80;
  const safeContentWidthMm = prefs.paperWidth === '58mm' ? 44 : 62;
  const barcodeSvg = buildThermalBarcodeSvgHtml('BIXOLON-OK', 18);
  const safeComp = escapeVoucherHtml(companyName || 'AMH للمحاسبة');
  const testSlipHtml = `
    <div class="center title">${safeComp}</div>
    <div class="center" style="margin:3px 0;"><span class="badge">✓ اختبار طابعة BIXOLON الحرارية</span></div>
    <div class="divider-solid"></div>
    <div class="row"><span class="lbl">الطابعة:</span><span class="val ltr bold">BIXOLON Thermal POS</span></div>
    <div class="row"><span class="lbl">المقاس:</span><span class="val ltr bold">${rollWidthMm}mm Roll (Auto-Cut)</span></div>
    <div class="row"><span class="lbl">التوقيت:</span><span class="val ltr">${nowStr}</span></div>
    <div class="fault-box center">✓ الطابعة الحرارية متصلة وجاهزة لطباعة الفواتير والسندات وكروت الصيانة والباركود</div>
    <div class="divider-dashed"></div>
    <div class="barcode-wrap">
      ${barcodeSvg}
      <div class="center ticket-no">BIXOLON-TEST-OK</div>
    </div>
  `;

  await printSingleTightBixolonSlipIframe(
    [testSlipHtml],
    rollWidthMm,
    safeContentWidthMm,
    'BIXOLON Direct Test Print'
  );

  return {
    ok: true,
    modeUsed: 'auto_driver',
    printer: 'BIXOLON System Driver',
    message: 'تم إرسال ورقة الاختبار مباشرة إلى طابعة BIXOLON الحرارية المتصلة بالجهاز ✓',
  };
}

/**
 * Generates a 100% bulletproof, zero-admin, escaping-safe Windows Direct Silent Print Installer (.bat):
 * 1) Installs & starts a pure user-mode TcpListener RAW ESC/POS bridge on 127.0.0.1:45732 + localhost:45732
 *    (NO HttpListener, NO Admin required, full Content-Length loop, CORS + Private-Network Access headers, RAW + GDI fallback).
 * 2) Registers silent auto-start in Windows Startup via Base64-decoded VBS.
 * 3) Creates a Desktop shortcut `AMH-Direct-Print.lnk` AND immediately opens AMH with loopback flags (NEVER `--kiosk-printing`).
 */
export function buildWindowsSilentPrintBridgeBat(appUrl?: string): string {
  const targetUrl =
    (appUrl && appUrl.trim()) ||
    (typeof window !== 'undefined' && window.location?.origin
      ? `${window.location.origin}${window.location.pathname || '/'}`
      : 'https://amh-studio.ai.studio/');

  const ps1Bridge = [
    '$ErrorActionPreference = "SilentlyContinue"',
    '$logFile = Join-Path $env:LOCALAPPDATA "AMH-Print-Bridge\\bridge.log"',
    'try {',
    'Add-Type -AssemblyName System.Drawing',
    '$code = @"',
    'using System;',
    'using System.Collections.Generic;',
    'using System.Drawing;',
    'using System.Drawing.Printing;',
    'using System.IO;',
    'using System.Net;',
    'using System.Net.Sockets;',
    'using System.Runtime.InteropServices;',
    'using System.Text;',
    'using System.Text.RegularExpressions;',
    'using System.Threading;',
    'public class AMHPrintBridgeServer {',
    '  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]',
    '  public class DOCINFOA { public string pDocName; public string pOutputFile; public string pDataType; }',
    '  [DllImport("winspool.drv", EntryPoint = "OpenPrinterW", CharSet = CharSet.Unicode)]',
    '  static extern bool OpenPrinter(string szPrinter, out IntPtr hPrinter, IntPtr pd);',
    '  [DllImport("winspool.drv", EntryPoint = "ClosePrinter")]',
    '  static extern bool ClosePrinter(IntPtr hPrinter);',
    '  [DllImport("winspool.drv", EntryPoint = "StartDocPrinterW", CharSet = CharSet.Unicode)]',
    '  static extern bool StartDocPrinter(IntPtr hPrinter, int level, [In] DOCINFOA di);',
    '  [DllImport("winspool.drv", EntryPoint = "EndDocPrinter")]',
    '  static extern bool EndDocPrinter(IntPtr hPrinter);',
    '  [DllImport("winspool.drv", EntryPoint = "StartPagePrinter")]',
    '  static extern bool StartPagePrinter(IntPtr hPrinter);',
    '  [DllImport("winspool.drv", EntryPoint = "EndPagePrinter")]',
    '  static extern bool EndPagePrinter(IntPtr hPrinter);',
    '  [DllImport("winspool.drv", EntryPoint = "WritePrinter")]',
    '  static extern bool WritePrinter(IntPtr hPrinter, IntPtr pBytes, int dwCount, out int dwWritten);',
    '  private readonly int _port;',
    '  private volatile bool _running = true;',
    '  public AMHPrintBridgeServer(int port) { _port = port; }',
    '  public static bool IsVirtualPrinter(string name) {',
    '    if (string.IsNullOrWhiteSpace(name)) return true;',
    '    return Regex.IsMatch(name, "Microsoft Print to PDF|Microsoft XPS|OneNote|Fax|Send To|Adobe PDF|Foxit|CutePDF|PDFCreator|WebEx|AnyDesk|Snagit|doPDF|PrimoPDF|Bullzip", RegexOptions.IgnoreCase);',
    '  }',
    '  public static bool IsThermalPrinterName(string name) {',
    '    if (string.IsNullOrWhiteSpace(name)) return false;',
    '    return Regex.IsMatch(name, "BIXOLON|SRP|350|330|POS|Thermal|Receipt|80mm|58mm|XP-|Xprinter|Rongta|TM-|Star|TSP|Citizen|Sewoo|Zebra|Gprinter|GP-|80Series|58Series|Generic", RegexOptions.IgnoreCase);',
    '  }',
    '  public static bool IsOfficeGdiPrinterName(string name) {',
    '    if (string.IsNullOrWhiteSpace(name)) return false;',
    '    return Regex.IsMatch(name, "HP |Hewlett|LaserJet|DeskJet|OfficeJet|Canon|Brother|Ricoh|Kyocera|Xerox|Konica|Lexmark|Pantum|Samsung ML|Samsung SL|Epson L|EcoTank", RegexOptions.IgnoreCase);',
    '  }',
    '  public static List<string> GetPhysicalPrinters() {',
    '    var list = new List<string>();',
    '    try { foreach (string p in PrinterSettings.InstalledPrinters) { if (!string.IsNullOrWhiteSpace(p) && !IsVirtualPrinter(p)) list.Add(p); } } catch {}',
    '    return list;',
    '  }',
    '  public static string ResolvePhysicalPrinter(string requested) {',
    '    var physical = GetPhysicalPrinters();',
    '    if (physical.Count == 0) return "";',
    '    if (!string.IsNullOrWhiteSpace(requested) && !requested.Equals("BIXOLON", StringComparison.OrdinalIgnoreCase)) {',
    '      foreach (var p in physical) if (p.Equals(requested, StringComparison.OrdinalIgnoreCase)) return p;',
    '      foreach (var p in physical) if (p.IndexOf(requested, StringComparison.OrdinalIgnoreCase) >= 0) return p;',
    '    }',
    '    foreach (var p in physical) if (IsThermalPrinterName(p)) return p;',
    '    try { var defPs = new PrinterSettings(); if (!string.IsNullOrWhiteSpace(defPs.PrinterName) && !IsVirtualPrinter(defPs.PrinterName)) return defPs.PrinterName; } catch {}',
    '    return physical[0];',
    '  }',
    '  public static bool SendRaw(string printerName, byte[] data, out string usedDt) {',
    '    usedDt = "raw";',
    '    if (string.IsNullOrEmpty(printerName) || IsVirtualPrinter(printerName) || data == null || data.Length == 0) return false;',
    '    IntPtr h; if (!OpenPrinter(printerName, out h, IntPtr.Zero)) return false;',
    '    bool ok = false;',
    '    try {',
    '      string[] tryTypes = new[] { "RAW" };',
    '      foreach (var dt in tryTypes) {',
    '        var di = new DOCINFOA { pDocName = "AMH Thermal Slip", pDataType = dt };',
    '        if (StartDocPrinter(h, 1, di)) {',
    '          usedDt = "raw";',
    '          if (StartPagePrinter(h)) {',
    '            IntPtr mem = Marshal.AllocCoTaskMem(data.Length);',
    '            try { Marshal.Copy(data, 0, mem, data.Length); int w = 0; ok = WritePrinter(h, mem, data.Length, out w) && w > 0; } finally { Marshal.FreeCoTaskMem(mem); }',
    '            EndPagePrinter(h);',
    '          }',
    '          EndDocPrinter(h);',
    '          if (ok) break;',
    '        }',
    '      }',
    '    } finally { ClosePrinter(h); }',
    '    return ok;',
    '  }',
    '  public static bool SendGdiImage(string printerName, byte[] pngBytes, int paperWidthMm) {',
    '    if (string.IsNullOrEmpty(printerName) || IsVirtualPrinter(printerName) || pngBytes == null || pngBytes.Length == 0) return false;',
    '    try {',
    '      using (var ms = new MemoryStream(pngBytes))',
    '      using (var img = Image.FromStream(ms))',
    '      using (var doc = new PrintDocument()) {',
    '        doc.PrinterSettings.PrinterName = printerName;',
    '        if (!doc.PrinterSettings.IsValid) return false;',
    '        doc.DocumentName = "AMH Receipt";',
    '        doc.DefaultPageSettings.Margins = new Margins(0, 0, 0, 0);',
    '        doc.OriginAtMargins = false;',
    '        doc.PrintController = new StandardPrintController();',
    '        if (IsThermalPrinterName(printerName)) {',
    '          int wMm = (paperWidthMm >= 48 && paperWidthMm <= 90) ? paperWidthMm : 80;',
    '          int wH = (int)Math.Round(wMm * 100.0 / 25.4);',
    '          int hH = Math.Max(160, (int)Math.Round((wH * (double)img.Height / Math.Max(1.0, (double)img.Width)) + 45));',
    '          try { doc.DefaultPageSettings.PaperSize = new PaperSize("AMHThermal", wH, hH); } catch {}',
    '        }',
    '        doc.PrintPage += (s, ev) => {',
    '          var bounds = ev.PageBounds;',
    '          ev.Graphics.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;',
    '          if (IsThermalPrinterName(printerName)) {',
    '            float targetW = Math.Max(100f, Math.Min(bounds.Width - 10f, (paperWidthMm <= 58 ? 196f : 272f)));',
    '            float scale = targetW / Math.Max(1f, (float)img.Width);',
    '            float drawX = Math.Max(2f, (bounds.Width - targetW) / 2f);',
    '            ev.Graphics.DrawImage(img, drawX, 2f, targetW, img.Height * scale);',
    '          } else {',
    '            float targetW = Math.Max(100f, Math.Min(bounds.Width - 24f, 305f));',
    '            float scale = targetW / Math.Max(1f, (float)img.Width);',
    '            ev.Graphics.DrawImage(img, 12f, 12f, targetW, img.Height * scale);',
    '          }',
    '          ev.HasMorePages = false;',
    '        };',
    '        doc.Print();',
    '        return true;',
    '      }',
    '    } catch { return false; }',
    '  }',
    '  private static string Esc(string s) { return string.IsNullOrEmpty(s) ? "" : s.Replace("\\\\", "\\\\\\\\").Replace("\\"", "\\\\\\"").Replace("\\r", "").Replace("\\n", ""); }',
    '  private static string Arr(List<string> l) { var sb = new StringBuilder("["); for (int i = 0; i < l.Count; i++) { if (i > 0) sb.Append(","); sb.Append("\\"").Append(Esc(l[i])).Append("\\""); } return sb.Append("]").ToString(); }',
    '  private static void Send(NetworkStream st, int code, string stTxt, string org, string body) {',
    '    byte[] bb = Encoding.UTF8.GetBytes(body ?? "");',
    '    string hdr = "HTTP/1.1 " + code + " " + stTxt + "\\r\\nAccess-Control-Allow-Origin: " + (string.IsNullOrWhiteSpace(org) ? "*" : org) + "\\r\\nAccess-Control-Allow-Methods: GET, POST, OPTIONS\\r\\nAccess-Control-Allow-Headers: Content-Type, Authorization, X-Requested-With, Cache-Control, Pragma, Accept, Access-Control-Request-Private-Network\\r\\nAccess-Control-Allow-Private-Network: true\\r\\nAccess-Control-Max-Age: 86400\\r\\nVary: Origin\\r\\nCache-Control: no-store\\r\\nContent-Type: application/json; charset=utf-8\\r\\nContent-Length: " + bb.Length + "\\r\\nConnection: close\\r\\n\\r\\n";',
    '    byte[] hb = Encoding.ASCII.GetBytes(hdr); st.Write(hb, 0, hb.Length); if (bb.Length > 0) st.Write(bb, 0, bb.Length); st.Flush();',
    '  }',
    '  public void Run() {',
    '    var v4 = new TcpListener(IPAddress.Loopback, _port);',
    '    v4.Server.SetSocketOption(SocketOptionLevel.Socket, SocketOptionName.ReuseAddress, true);',
    '    try { v4.Start(64); } catch { return; }',
    '    try { var v6 = new TcpListener(IPAddress.IPv6Loopback, _port); v6.Server.SetSocketOption(SocketOptionLevel.Socket, SocketOptionName.ReuseAddress, true); v6.Start(64); new Thread(() => Loop(v6)) { IsBackground = true }.Start(); } catch {}',
    '    Loop(v4);',
    '  }',
    '  private void Loop(TcpListener l) { while (_running) { try { var c = l.AcceptTcpClient(); ThreadPool.QueueUserWorkItem(_ => Handle(c)); } catch { Thread.Sleep(25); } } }',
    '  private void Handle(TcpClient c) {',
    '    try {',
    '      c.NoDelay = true; c.ReceiveTimeout = 5000; c.SendTimeout = 15000;',
    '      using (c) using (var st = c.GetStream()) {',
    '        var ms = new MemoryStream(); var buf = new byte[16384]; int hEnd = -1; int cl = 0;',
    '        while (true) {',
    '          int r = 0; try { r = st.Read(buf, 0, buf.Length); } catch { break; }',
    '          if (r <= 0) break; ms.Write(buf, 0, r);',
    '          if (hEnd < 0) {',
    '            var a = ms.GetBuffer(); int ln = (int)ms.Length;',
    '            for (int i = 0; i <= ln - 4; i++) if (a[i]==13 && a[i+1]==10 && a[i+2]==13 && a[i+3]==10) { hEnd = i + 4; var m = Regex.Match(Encoding.ASCII.GetString(a, 0, i), "(?im)^Content-Length:\\\\s*(\\\\d+)"); if (m.Success) int.TryParse(m.Groups[1].Value, out cl); break; }',
    '          }',
    '          if (hEnd >= 0 && (ms.Length - hEnd) >= cl) break; if (ms.Length > 14 * 1024 * 1024) break;',
    '        }',
    '        if (hEnd < 0) return;',
    '        var all = ms.ToArray(); string hTxt = Encoding.ASCII.GetString(all, 0, hEnd);',
    '        string[] parts = hTxt.Split(new[] { "\\r\\n" }, StringSplitOptions.None)[0].Split(\' \');',
    '        string method = parts.Length >= 1 ? parts[0].ToUpperInvariant() : "GET";',
    '        string rawPath = parts.Length >= 2 ? parts[1] : "/";',
    '        int qIdx = rawPath.IndexOf(\'?\'); string path = qIdx >= 0 ? rawPath.Substring(0, qIdx) : rawPath;',
    '        var om = Regex.Match(hTxt, "(?im)^Origin:\\\\s*([^\\\\r\\\\n]+)"); string org = om.Success ? om.Groups[1].Value.Trim() : "*";',
    '        if (method == "OPTIONS") { Send(st, 204, "No Content", org, ""); return; }',
    '        var phys = GetPhysicalPrinters(); string best = ResolvePhysicalPrinter(""); bool hasP = phys.Count > 0 && !string.IsNullOrEmpty(best); string pJson = Arr(phys);',
    '        if (method == "POST" && path.StartsWith("/print-raw", StringComparison.OrdinalIgnoreCase)) {',
    '          int av = Math.Max(0, all.Length - hEnd); int tk = cl > 0 ? Math.Min(cl, av) : av;',
    '          string body = tk > 0 ? Encoding.UTF8.GetString(all, hEnd, tk) : "";',
    '          var rp = Regex.Match(body, "\\"printer\\"\\\\s*:\\\\s*\\"([^\\"]*)\\"");',
    '          string target = ResolvePhysicalPrinter(rp.Success ? rp.Groups[1].Value : "");',
    '          if (string.IsNullOrEmpty(target)) { Send(st, 404, "Not Found", org, "{\\"ok\\":false,\\"hasPhysicalPrinter\\":false,\\"error\\":\\"NO_PHYSICAL_PRINTER\\",\\"printers\\":" + pJson + "}"); return; }',
    '          var dm = Regex.Match(body, "\\"dataBase64\\"\\\\s*:\\\\s*\\"([^\\"]+)\\"");',
    '          var im = Regex.Match(body, "\\"imageBase64\\"\\\\s*:\\\\s*\\"([^\\"]+)\\"");',
    '          var mm = Regex.Match(body, "\\"mode\\"\\\\s*:\\\\s*\\"([^\\"]+)\\"");',
    '          var wm = Regex.Match(body, "\\"paperWidthMm\\"\\\\s*:\\\\s*(\\\\d+)");',
    '          string mode = mm.Success ? mm.Groups[1].Value.ToLowerInvariant() : "auto"; int wMm = 80; if (wm.Success) int.TryParse(wm.Groups[1].Value, out wMm);',
    '          bool ok = false; string used = "raw"; bool prefGdi = (mode == "gdi") || (IsOfficeGdiPrinterName(target) && !IsThermalPrinterName(target));',
    '          if (prefGdi && im.Success) { try { ok = SendGdiImage(target, Convert.FromBase64String(im.Groups[1].Value), wMm); used = "gdi"; } catch {} }',
    '          if (!ok && dm.Success && mode != "gdi") { try { string dt; ok = SendRaw(target, Convert.FromBase64String(dm.Groups[1].Value), out dt); used = dt; } catch {} }',
    '          if (!ok && im.Success) { try { ok = SendGdiImage(target, Convert.FromBase64String(im.Groups[1].Value), wMm); used = "gdi"; } catch {} }',
    '          Send(st, ok ? 200 : 500, ok ? "OK" : "Error", org, "{\\"ok\\":" + (ok ? "true" : "false") + ",\\"hasPhysicalPrinter\\":true,\\"printer\\":\\"" + Esc(target) + "\\",\\"method\\":\\"" + used + "\\",\\"printers\\":" + pJson + "}");',
    '          return;',
    '        }',
    '        Send(st, 200, "OK", org, "{\\"ok\\":true,\\"engine\\":\\"mt-tcp-winspool-gdi\\",\\"hasPhysicalPrinter\\":" + (hasP ? "true" : "false") + ",\\"printer\\":\\"" + Esc(best) + "\\",\\"printers\\":" + pJson + "}");',
    '      }',
    '    } catch {}',
    '  }',
    '}',
    '"@',
    'Add-Type -TypeDefinition $code -ReferencedAssemblies @("System.dll", "System.Drawing.dll")',
    '$srv = New-Object AMHPrintBridgeServer(45732)',
    '$srv.Run()',
    '} catch {',
    '  try { Set-Content -Path $logFile -Value ($_.Exception.ToString()) -Encoding UTF8 } catch {}',
    '}',
  ].join('\r\n');

  const vbsLauncher = [
    'Set WshShell = CreateObject("WScript.Shell")',
    'dir = WshShell.ExpandEnvironmentStrings("%LOCALAPPDATA%") & "\\AMH-Print-Bridge"',
    'WshShell.Run "powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File """ & dir & "\\bridge.ps1""", 0, False',
  ].join('\r\n');

  const safeUrlPs = targetUrl.replace(/'/g, "''");
  const ps1Setup = [
    '$ErrorActionPreference = "SilentlyContinue"',
    '$dir = Join-Path $env:LOCALAPPDATA "AMH-Print-Bridge"',
    'New-Item -ItemType Directory -Force -Path $dir | Out-Null',
    'try {',
    '  Get-NetTCPConnection -LocalPort 45732 -ErrorAction SilentlyContinue | ForEach-Object { if ($_.OwningProcess -gt 4) { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue } }',
    '} catch {}',
    'try {',
    '  Get-CimInstance Win32_Process -Filter "Name=\'powershell.exe\'" | Where-Object { $_.CommandLine -like "*AMH-Print-Bridge*bridge.ps1*" } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }',
    '} catch {}',
    'Start-Sleep -Milliseconds 400',
    '$vbsPath = Join-Path $dir "start-bridge.vbs"',
    '$startupDir = [Environment]::GetFolderPath("Startup")',
    'Copy-Item -Force $vbsPath (Join-Path $startupDir "AMH-Print-Bridge.vbs")',
    'Start-Process -FilePath "wscript.exe" -ArgumentList (\'"\' + $vbsPath + \'"\')',
    '$ready = $false',
    '$printerName = ""',
    'for ($i = 0; $i -lt 24; $i++) {',
    '  Start-Sleep -Milliseconds 500',
    '  try {',
    '    $resp = Invoke-RestMethod -Uri "http://127.0.0.1:45732/" -TimeoutSec 2',
    '    if ($resp.ok) { $ready = $true; $printerName = $resp.printer; break }',
    '  } catch {}',
    '}',
    'if ($ready) {',
    '  Write-Host ("[OK] Silent Print Bridge Active on 127.0.0.1:45732! Printer: " + $printerName) -ForegroundColor Green',
    '} else {',
    '  Write-Host "[INFO] Silent bridge starting in background (see bridge.log if blocked)..." -ForegroundColor Yellow',
    '}',
    '$pf86 = ${env:ProgramFiles(x86)}',
    '$pf64 = $env:ProgramFiles',
    '$browserCandidates = @(',
    '  (Join-Path $pf64 "Google\\Chrome\\Application\\chrome.exe"),',
    '  (Join-Path $pf86 "Google\\Chrome\\Application\\chrome.exe"),',
    '  (Join-Path $env:LOCALAPPDATA "Google\\Chrome\\Application\\chrome.exe"),',
    '  (Join-Path $pf86 "Microsoft\\Edge\\Application\\msedge.exe"),',
    '  (Join-Path $pf64 "Microsoft\\Edge\\Application\\msedge.exe"),',
    '  (Join-Path $env:LOCALAPPDATA "Microsoft\\Edge\\Application\\msedge.exe")',
    ')',
    '$browser = $browserCandidates | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1',
    '$appUrl = \'' + safeUrlPs + '\'',
    'if ($browser) {',
    '  $profileDir = Join-Path $env:LOCALAPPDATA "AMH-Browser-Direct"',
    '  $argsStr = "--disable-features=BlockInsecurePrivateNetworkRequests --unsafely-treat-insecure-origin-as-secure=`"http://127.0.0.1:45732,http://localhost:45732,http://127.0.0.1:45731,http://localhost:45731`" --user-data-dir=`"$profileDir`" --app=`"$appUrl`""',
    '  $desktop = [Environment]::GetFolderPath("Desktop")',
    '  $lnkPath = Join-Path $desktop "AMH-Direct-Print.lnk"',
    '  $ws = New-Object -ComObject WScript.Shell',
    '  $sc = $ws.CreateShortcut($lnkPath)',
    '  $sc.TargetPath = $browser',
    '  $sc.Arguments = $argsStr',
    '  $sc.Description = "AMH Accounting - Direct Silent Print (Zero Print Dialog)"',
    '  $sc.Save()',
    '  Write-Host ("[OK] Desktop Shortcut Created: " + $lnkPath) -ForegroundColor Cyan',
    '  Write-Host "[OK] Launching AMH Direct Silent Print Window now..." -ForegroundColor Green',
    '  Start-Process -FilePath $browser -ArgumentList $argsStr',
    '}',
  ].join('\r\n');

  // CRITICAL: Always put redirection `>>"file" echo.CHUNK` FIRST on the line so cmd.exe
  // NEVER misinterprets a trailing Base64 digit (0-9) as a file-descriptor redirection (e.g. `2>>`)!
  const emitBase64FileCommands = (b64: string, fileName: string): string[] => {
    const tmpPath = `%DIR%\\${fileName}.b64`;
    const lines: string[] = [`type nul > "${tmpPath}"`];
    const chunkSize = 120;
    for (let i = 0; i < b64.length; i += chunkSize) {
      lines.push(`>>"${tmpPath}" echo.${b64.slice(i, i + chunkSize)}`);
    }
    lines.push(
      `powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "$d=Join-Path $env:LOCALAPPDATA 'AMH-Print-Bridge'; $s=([IO.File]::ReadAllText((Join-Path $d '${fileName}.b64')) -replace '\\s',''); [IO.File]::WriteAllBytes((Join-Path $d '${fileName}'),[Convert]::FromBase64String($s)); Remove-Item -Force (Join-Path $d '${fileName}.b64')"`
    );
    return lines;
  };

  const bridgeB64 = encodeUtf8ToBase64(ps1Bridge);
  const vbsB64 = encodeUtf8ToBase64(vbsLauncher);
  const setupB64 = encodeUtf8ToBase64(ps1Setup);

  return [
    '@echo off',
    'title AMH Direct Silent Thermal Print (BIXOLON SRP-350V)',
    'color 0A',
    'set "DIR=%LOCALAPPDATA%\\AMH-Print-Bridge"',
    'if not exist "%DIR%" mkdir "%DIR%"',
    'echo ================================================================',
    'echo   AMH Direct Silent Printing Installer (BIXOLON SRP-350V)',
    'echo   1. Dual-Engine RAW ESC/POS + GDI Print Bridge (127.0.0.1:45732)',
    'echo   2. Direct Desktop App Shortcut (Safe Printing Mode)',
    'echo ================================================================',
    'echo.',
    'echo Installing silent print bridge...',
    ...emitBase64FileCommands(bridgeB64, 'bridge.ps1'),
    ...emitBase64FileCommands(vbsB64, 'start-bridge.vbs'),
    ...emitBase64FileCommands(setupB64, 'setup.ps1'),
    'powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%DIR%\\setup.ps1"',
    'echo.',
    'echo Done! Use the new "AMH-Direct-Print" icon on Desktop for 100%% zero-dialog printing.',
    'timeout /t 5 >nul',
  ].join('\r\n');
}

export function downloadWindowsSilentPrintBridge(): void {
  if (typeof window === 'undefined') return;
  const cleanUrl = `${window.location.origin}${window.location.pathname || '/'}`;
  const content = buildWindowsSilentPrintBridgeBat(cleanUrl);
  const blob = new Blob([content], { type: 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'AMH-Direct-Print.bat';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 15000);
}

function escapeVoucherHtml(s: string): string {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Renders an Arabic Accounting Voucher (سند قبض / سند صرف / قيد يومية) onto a monochrome
 * thermal canvas for BIXOLON SRP-350V `GS v 0` raster ESC/POS printing with hardware auto-cut.
 */
export function renderVoucherThermalToCanvas(
  voucher: Voucher,
  settings: WorkspaceSettings,
  paperWidth: ThermalPaperWidth = '80mm',
  remainingBalanceText?: string
): HTMLCanvasElement {
  const is58 = paperWidth === '58mm';
  const dotsWidth = is58 ? 384 : 576;
  const contentW = is58 ? 340 : 480;
  const pad = Math.round((dotsWidth - contentW) / 2); // 48 dots each side on 80mm, 22 dots on 58mm
  const rightX = pad + contentW;
  const centerX = dotsWidth / 2;

  const currency = voucher.currency || settings.baseCurrency || 'YER';
  const displayAmt =
    typeof voucher.nativeAmount === 'number' && voucher.nativeAmount > 0
      ? voucher.nativeAmount
      : voucher.totalAmount;
  const typeLabel = VOUCHER_TYPE_LABELS[voucher.voucherType] || 'سند محاسبي';
  const cashboxLabel = CASHBOX_LABELS[voucher.cashbox] || voucher.cashbox;
  const words = amountToArabicWords(displayAmt, currency);
  const lineNotes = Array.from(
    new Set(
      (voucher.lines || [])
        .map((l) => String(l.note || '').trim())
        .filter((n) => n && n !== (voucher.description || '').trim())
    )
  );

  const canvas = document.createElement('canvas');
  canvas.width = dotsWidth;
  canvas.height = Math.max(900, 760 + lineNotes.length * 60 + (voucher.description ? 120 : 0));
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#000000';
  ctx.strokeStyle = '#000000';
  ctx.textBaseline = 'top';

  const fs = (n: number) => (is58 ? Math.max(12, Math.round(n * 0.84)) : n);
  let y = 8;

  // --- Framed Executive Header ---
  ctx.font = `bold ${fs(24)}px Cairo, Tahoma, sans-serif`;
  const companyLines = wrapCanvasTextLines(ctx, settings.companyName || 'AMH للمحاسبة', contentW - 24);
  ctx.font = `${fs(15)}px Cairo, Tahoma, sans-serif`;
  const addressLines = settings.companyAddress
    ? wrapCanvasTextLines(ctx, settings.companyAddress, contentW - 24)
    : [];
  const phoneLine = settings.companyPhone ? String(settings.companyPhone).trim() : '';

  const headerInnerH =
    10 +
    companyLines.length * fs(28) +
    (addressLines.length > 0 ? 2 + addressLines.length * fs(20) : 0) +
    (phoneLine ? 2 + fs(20) : 0) +
    8 +
    fs(30) +
    10;

  ctx.lineWidth = 2.2;
  strokeRoundedRect(ctx, pad, y, contentW, headerInnerH, 8);
  let hy = y + 9;
  ctx.textAlign = 'center';
  ctx.direction = 'rtl';
  ctx.font = `bold ${fs(24)}px Cairo, Tahoma, sans-serif`;
  for (const line of companyLines) {
    ctx.fillText(line, centerX, hy, contentW - 20);
    hy += fs(28);
  }
  if (addressLines.length > 0) {
    hy += 2;
    ctx.font = `${fs(15)}px Cairo, Tahoma, sans-serif`;
    for (const line of addressLines) {
      ctx.fillText(line, centerX, hy, contentW - 20);
      hy += fs(20);
    }
  }
  if (phoneLine) {
    hy += 2;
    ctx.font = `bold ${fs(15)}px monospace`;
    ctx.direction = 'ltr';
    ctx.fillText(`Tel: ${phoneLine}`, centerX, hy, contentW - 20);
    hy += fs(20);
  }
  hy += 6;
  const pillW = Math.min(contentW - 44, is58 ? 200 : 250);
  const pillH = fs(30);
  ctx.fillStyle = '#000000';
  fillRoundedRect(ctx, centerX - pillW / 2, hy, pillW, pillH, 6);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = `bold ${fs(18)}px Cairo, Tahoma, sans-serif`;
  ctx.direction = 'rtl';
  ctx.fillText(typeLabel, centerX, hy + Math.round((pillH - fs(20)) / 2), pillW - 16);
  ctx.fillStyle = '#000000';
  y += headerInnerH + 10;

  const drawHairline = () => {
    ctx.save();
    ctx.lineWidth = 1;
    ctx.setLineDash([2, 3]);
    ctx.beginPath();
    ctx.moveTo(pad, y);
    ctx.lineTo(rightX, y);
    ctx.stroke();
    ctx.restore();
    y += 5;
  };

  const drawDashedLine = () => {
    ctx.save();
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    ctx.moveTo(pad, y);
    ctx.lineTo(rightX, y);
    ctx.stroke();
    ctx.restore();
    y += 7;
  };

  const drawRow = (label: string, val: string, bold = false, isLtr = true, dividerAfter = true) => {
    const valMaxW = contentW * 0.62;
    ctx.font = `${bold ? 'bold' : 'normal'} ${fs(17)}px Cairo, Tahoma, ${isLtr ? 'monospace' : 'sans-serif'}`;
    const vLines = wrapCanvasTextLines(ctx, val || '—', valMaxW);
    const drawLines = vLines.length > 0 ? vLines : ['—'];

    ctx.font = `bold ${fs(17)}px Cairo, Tahoma, sans-serif`;
    ctx.textAlign = 'right';
    ctx.direction = 'rtl';
    ctx.fillText(label, rightX, y);

    ctx.font = `${bold ? 'bold' : 'normal'} ${fs(17)}px Cairo, Tahoma, ${isLtr ? 'monospace' : 'sans-serif'}`;
    ctx.textAlign = 'left';
    ctx.direction = isLtr ? 'ltr' : 'rtl';
    drawLines.forEach((ln, idx) => {
      ctx.fillText(ln, pad, y + idx * fs(22), valMaxW);
    });
    y += Math.max(1, drawLines.length) * fs(22) + 3;
    if (dividerAfter) drawHairline();
  };

  drawRow('رقم السند:', voucher.voucherNo, true, true, true);
  drawRow('التاريخ:', voucher.date, false, true, true);
  drawRow('الجهة / العميل:', voucher.partyName || '—', true, false, true);
  drawRow('الصندوق / الحساب:', cashboxLabel, false, false, false);
  y += 4;

  // --- Prominent Inverted Voucher Total Bar ---
  const totBarH = fs(40);
  ctx.fillStyle = '#000000';
  fillRoundedRect(ctx, pad, y, contentW, totBarH, 6);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = `bold ${fs(19)}px Cairo, Tahoma, sans-serif`;
  ctx.textAlign = 'right';
  ctx.direction = 'rtl';
  ctx.fillText('إجمالي السند:', rightX - 12, y + Math.round((totBarH - fs(22)) / 2));
  ctx.font = `bold ${fs(20)}px monospace`;
  ctx.textAlign = 'left';
  ctx.direction = 'ltr';
  ctx.fillText(
    formatMoney(displayAmt, currency),
    pad + 12,
    y + Math.round((totBarH - fs(22)) / 2),
    contentW * 0.58
  );
  ctx.fillStyle = '#000000';
  y += totBarH + 8;

  // --- Wrapped Tafqeet ---
  ctx.font = `bold ${fs(14)}px Cairo, Tahoma, sans-serif`;
  ctx.textAlign = 'center';
  ctx.direction = 'rtl';
  for (const wLine of wrapCanvasTextLines(ctx, words, contentW - 10)) {
    ctx.fillText(wLine, centerX, y, contentW - 8);
    y += fs(19);
  }
  y += 4;

  // --- Prominent Double-Framed True Total Account Remaining Balance Box ---
  if (remainingBalanceText?.trim()) {
    ctx.font = `bold ${fs(16)}px Cairo, Tahoma, sans-serif`;
    const balLines = wrapCanvasTextLines(ctx, remainingBalanceText.trim(), contentW - 24);
    const drawBalLines = balLines.length > 0 ? balLines : [remainingBalanceText.trim()];
    const balBoxH = drawBalLines.length * fs(22) + 14;
    ctx.lineWidth = 2.4;
    strokeRoundedRect(ctx, pad, y, contentW, balBoxH, 6);
    ctx.lineWidth = 1;
    strokeRoundedRect(ctx, pad + 3, y + 3, contentW - 6, balBoxH - 6, 4);
    ctx.textAlign = 'center';
    ctx.direction = 'rtl';
    drawBalLines.forEach((bLine, bi) => {
      ctx.fillText(bLine, centerX, y + 7 + bi * fs(22), contentW - 20);
    });
    y += balBoxH + 8;
  }

  // --- Wrapped Description & Line Notes ---
  if (voucher.description?.trim()) {
    drawHairline();
    ctx.font = `bold ${fs(15)}px Cairo, Tahoma, sans-serif`;
    ctx.textAlign = 'right';
    ctx.direction = 'rtl';
    for (const dLine of wrapCanvasTextLines(ctx, `البيان: ${voucher.description.trim()}`, contentW - 6)) {
      ctx.fillText(dLine, rightX, y, contentW - 4);
      y += fs(20);
    }
    y += 2;
  }

  if (lineNotes.length > 0) {
    ctx.font = `${fs(14)}px Cairo, Tahoma, sans-serif`;
    ctx.textAlign = 'right';
    ctx.direction = 'rtl';
    lineNotes.slice(0, 4).forEach((noteStr) => {
      for (const nLine of wrapCanvasTextLines(ctx, `ملاحظة: ${noteStr}`, contentW - 6)) {
        ctx.fillText(nLine, rightX, y, contentW - 4);
        y += fs(19);
      }
    });
    y += 2;
  }

  drawDashedLine();
  const barcodeW = contentW - 44;
  drawBarcodeOnCanvas(ctx, voucher.voucherNo, pad + 22, y, barcodeW, 40);
  y += 44;
  ctx.font = `bold ${fs(16)}px monospace`;
  ctx.textAlign = 'center';
  ctx.direction = 'ltr';
  ctx.fillText(voucher.voucherNo, centerX, y, contentW);
  y += fs(22);

  if (settings.companyName?.trim()) {
    ctx.font = `bold ${fs(13)}px Cairo, Tahoma, sans-serif`;
    ctx.textAlign = 'center';
    ctx.direction = 'rtl';
    ctx.fillText(`شكراً لتعاملكم مع ${settings.companyName.trim()}`, centerX, y, contentW - 8);
    y += fs(18);
  }

  const trimmed = document.createElement('canvas');
  trimmed.width = dotsWidth;
  trimmed.height = Math.min(canvas.height, y + 10);
  trimmed.getContext('2d')!.drawImage(canvas, 0, 0);
  return trimmed;
}

/**
 * Automatic Thermal Voucher Print (Receipt / Payment / Journal) — zero preview, direct silent print!
 */
export async function printVoucherThermalBixolon(
  voucher: Voucher,
  settings: WorkspaceSettings,
  remainingBalanceText?: string,
  options?: { allowBrowserDialogFallback?: boolean }
): Promise<{
  ok: boolean;
  modeUsed: BixolonConnectionMethod | 'bridge_required';
  needsBridgeSetup?: boolean;
  message: string;
}> {
  const prefs = loadBixolonPreferences();
  const allowDialogFallback =
    options?.allowBrowserDialogFallback ?? !prefs.neverShowBrowserDialog;
  const rollWidthMm = prefs.paperWidth === '58mm' ? 58 : 80;
  const safeContentWidthMm = prefs.paperWidth === '58mm' ? 44 : 62;
  const displayAmt =
    typeof voucher.nativeAmount === 'number' && voucher.nativeAmount > 0
      ? voucher.nativeAmount
      : voucher.totalAmount;
  const company = escapeVoucherHtml(settings.companyName || 'AMH للمحاسبة');
  const phone = escapeVoucherHtml(settings.companyPhone || '');
  const typeLabel = escapeVoucherHtml(VOUCHER_TYPE_LABELS[voucher.voucherType] || 'سند محاسبي');
  const cashboxLabel = escapeVoucherHtml(CASHBOX_LABELS[voucher.cashbox] || voucher.cashbox);
  const partyLabel = escapeVoucherHtml(voucher.partyName || '—');
  const desc = escapeVoucherHtml(voucher.description || '');
  const amountStr = escapeVoucherHtml(
    formatMoney(displayAmt, voucher.currency || settings.baseCurrency || 'YER')
  );
  const words = escapeVoucherHtml(
    amountToArabicWords(displayAmt, voucher.currency || settings.baseCurrency || 'YER')
  );
  const remainingHtml = remainingBalanceText
    ? `<div class="fault-box" style="font-weight:800;text-align:center;">${escapeVoucherHtml(remainingBalanceText)}</div>`
    : '';
  const barcodeSvg = buildThermalBarcodeSvgHtml(voucher.voucherNo, 18);

  await ensureFastBridgeStatusBeforePrint();

  if (localRawBridgeStatus === 'available' || activeUsbDevice || activeSerialPort) {
    const canvas = renderVoucherThermalToCanvas(
      voucher,
      settings,
      prefs.paperWidth,
      remainingBalanceText
    );
    const rawBytes = encodeCanvasToBixolonEscPos(canvas, {
      autoCut: prefs.autoCut,
      fullCut: prefs.cutMode === 'full',
      feedLines: 0,
      initializePrinter: true,
    });

    if (localRawBridgeStatus === 'available') {
      const rawSent = await sendBytesViaLocalWindowsRawBridge(rawBytes, canvas, prefs.paperWidth);
      if (rawSent) {
        return {
          ok: true,
          modeUsed: 'windows_raw_spooler',
          message: `تمت طباعة السند ${voucher.voucherNo} مباشرة وصامتاً على ${detectedBridgePrinterName || 'BIXOLON'} بدون نافذة الطابعة ✓`,
        };
      }
    }

    if (activeUsbDevice) {
      try {
        await sendBytesViaWebUsb(activeUsbDevice, rawBytes);
        return {
          ok: true,
          modeUsed: 'webusb',
          message: `تمت طباعة السند ${voucher.voucherNo} مباشرة عبر USB على طابعة BIXOLON ✓`,
        };
      } catch {
        // Fall through
      }
    }

    if (activeSerialPort) {
      try {
        await sendBytesViaWebSerial(activeSerialPort, rawBytes);
        return {
          ok: true,
          modeUsed: 'webserial',
          message: `تمت طباعة السند ${voucher.voucherNo} مباشرة عبر منفذ COM على طابعة BIXOLON ✓`,
        };
      } catch {
        // Fall through
      }
    }
  }

  if (!allowDialogFallback) {
    return {
      ok: false,
      modeUsed: 'bridge_required',
      needsBridgeSetup: true,
      message: BRIDGE_REQUIRED_MESSAGE,
    };
  }

  // Optional single-page tight thermal slip print ONLY when browser fallback is allowed
  const thermalLineNotes = Array.from(
    new Set(
      (voucher.lines || [])
        .map((l) => String(l.note || '').trim())
        .filter((n) => n && n !== (voucher.description || '').trim())
    )
  );
  const thermalNotesHtml =
    thermalLineNotes.length > 0
      ? `<div class="fault-box" style="margin-top:2px;">ملاحظة: ${thermalLineNotes
          .slice(0, 4)
          .map((n) => escapeVoucherHtml(n))
          .join(' · ')}</div>`
      : '';
  const slipHtml = `
    <div style="border:1.5px solid #000;border-radius:4px;padding:3px 4px;margin-bottom:3px;text-align:center;">
      <div class="title">${company}</div>
      ${settings.companyAddress ? `<div class="sub" style="margin-top:1px;">${escapeVoucherHtml(settings.companyAddress)}</div>` : ''}
      ${phone ? `<div class="sub ltr" style="margin-top:1px;font-weight:700;">Tel: ${phone}</div>` : ''}
      <div style="margin:3px 0 1px;"><span class="badge inv-bar" style="border-radius:3px;padding:1px 10px;">${typeLabel}</span></div>
    </div>
    <div class="row"><span class="lbl">رقم السند:</span><span class="val ltr bold">${escapeVoucherHtml(voucher.voucherNo)}</span></div>
    <div class="row"><span class="lbl">التاريخ:</span><span class="val ltr">${escapeVoucherHtml(voucher.date)}</span></div>
    <div class="row"><span class="lbl">الجهة / العميل:</span><span class="val bold">${partyLabel}</span></div>
    <div class="row"><span class="lbl">الصندوق:</span><span class="val">${cashboxLabel}</span></div>
    <div class="row total-box inv-bar" style="border:1.5px solid #000;border-radius:3px;padding:3px 5px;margin:2px 0;">
      <span style="font-weight:900;">إجمالي السند:</span>
      <span class="ltr" style="font-weight:900;">${amountStr}</span>
    </div>
    <div class="terms" style="margin-top:2px;font-weight:700;">${words}</div>
    ${remainingBalanceText ? `<div style="border:2px double #000;border-radius:3px;padding:3px 4px;margin:3px 0;text-align:center;font-weight:900;word-break:break-word;">${escapeVoucherHtml(remainingBalanceText)}</div>` : ''}
    ${desc ? `<div class="fault-box">البيان: ${desc}</div>` : ''}
    ${thermalNotesHtml}
    <div class="divider-dashed"></div>
    <div class="barcode-wrap">
      ${barcodeSvg}
      <div class="center ticket-no">${escapeVoucherHtml(voucher.voucherNo)}</div>
    </div>
    <div class="terms" style="font-weight:700;">شكراً لتعاملكم مع ${company}</div>
  `;

  await printSingleTightBixolonSlipIframe(
    [slipHtml],
    rollWidthMm,
    safeContentWidthMm,
    `Voucher ${voucher.voucherNo}`
  );
  return {
    ok: true,
    modeUsed: 'auto_driver',
    message: `تم إرسال السند ${voucher.voucherNo} إلى طابعة BIXOLON الحرارية ✓`,
  };
}

/**
 * Renders a Stock Transfer Slip (قبض مخزني / صرف مخزني) onto a monochrome ESC/POS canvas
 * (576 dots for 80mm / 384 dots for 58mm) matching sales invoices 1:1.
 */
export function renderStockTransferThermalToCanvas(
  transfer: StockTransferSlip,
  settings: WorkspaceSettings,
  paperWidth: ThermalPaperWidth = '80mm'
): HTMLCanvasElement {
  const dotsWidth = paperWidth === '58mm' ? 384 : 576;
  const pad = 22;
  const innerW = dotsWidth - pad * 2;
  const titleBadge =
    transfer.transferTitle || getStockTransferTitle(transfer.fromWarehouse, transfer.toWarehouse);
  const currency = settings.baseCurrency || 'YER';

  const estimatedHeight = 760 + transfer.items.length * 76;
  const canvas = document.createElement('canvas');
  canvas.width = dotsWidth;
  canvas.height = Math.max(760, estimatedHeight);
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#000000';
  ctx.strokeStyle = '#000000';
  ctx.textBaseline = 'top';

  let y = 6;

  // Company Header
  ctx.font = 'bold 26px Cairo, Tahoma, sans-serif';
  ctx.textAlign = 'center';
  ctx.direction = 'rtl';
  ctx.fillText(settings.companyName || 'AMH للمحاسبة', dotsWidth / 2, y, innerW);
  y += 32;

  if (settings.companyAddress || settings.companyPhone) {
    ctx.font = '16px Cairo, Tahoma, sans-serif';
    ctx.fillText(
      `${settings.companyAddress || ''}${settings.companyPhone ? ` · ${settings.companyPhone}` : ''}`.trim(),
      dotsWidth / 2,
      y,
      innerW
    );
    y += 22;
  }

  // Transfer Type Badge (قبض مخزني / صرف مخزني)
  ctx.font = 'bold 20px Cairo, Tahoma, sans-serif';
  ctx.lineWidth = 2.2;
  ctx.strokeRect(dotsWidth / 2 - 120, y, 240, 30);
  ctx.fillText(titleBadge, dotsWidth / 2, y + 4, 230);
  y += 38;

  const drawSolidLine = () => {
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(pad, y);
    ctx.lineTo(dotsWidth - pad, y);
    ctx.stroke();
    y += 6;
  };

  const drawDashedLine = () => {
    ctx.save();
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 4]);
    ctx.beginPath();
    ctx.moveTo(pad, y);
    ctx.lineTo(dotsWidth - pad, y);
    ctx.stroke();
    ctx.restore();
    y += 6;
  };

  const drawRow = (label: string, value: string, bold = false) => {
    ctx.font = 'bold 18px Cairo, Tahoma, sans-serif';
    ctx.textAlign = 'right';
    ctx.direction = 'rtl';
    ctx.fillText(label, dotsWidth - pad, y);

    ctx.font = `${bold ? 'bold' : 'normal'} 18px Cairo, Tahoma, monospace`;
    ctx.textAlign = 'left';
    ctx.direction = 'ltr';
    ctx.fillText(value || '—', pad, y, innerW * 0.65);
    y += 24;
  };

  const drawRtlRow = (label: string, value: string, bold = false) => {
    ctx.font = 'bold 18px Cairo, Tahoma, sans-serif';
    ctx.textAlign = 'right';
    ctx.direction = 'rtl';
    ctx.fillText(label, dotsWidth - pad, y);

    ctx.font = `${bold ? 'bold' : 'normal'} 18px Cairo, Tahoma, sans-serif`;
    ctx.textAlign = 'left';
    ctx.direction = 'rtl';
    ctx.fillText(value || '—', pad, y, innerW * 0.65);
    y += 24;
  };

  drawSolidLine();
  drawRow('رقم السند:', transfer.transferRef, true);
  drawRow('التاريخ:', transfer.date);
  drawRtlRow('من مخزن:', WAREHOUSE_LABELS[transfer.fromWarehouse], true);
  drawRtlRow('إلى مخزن:', WAREHOUSE_LABELS[transfer.toWarehouse], true);
  drawSolidLine();

  // Items Header
  ctx.font = 'bold 17px Cairo, Tahoma, sans-serif';
  ctx.textAlign = 'right';
  ctx.direction = 'rtl';
  ctx.fillText('الصنف', dotsWidth - pad, y);
  ctx.textAlign = 'center';
  ctx.fillText('الكمية', pad + innerW * 0.36, y);
  ctx.textAlign = 'left';
  ctx.fillText('التكلفة', pad, y);
  y += 22;
  drawDashedLine();

  // Items
  for (const it of transfer.items) {
    ctx.font = 'bold 17px Cairo, Tahoma, sans-serif';
    ctx.textAlign = 'right';
    ctx.direction = 'rtl';
    ctx.fillText(it.productName, dotsWidth - pad, y, innerW * 0.5);

    ctx.font = 'bold 17px monospace';
    ctx.textAlign = 'center';
    ctx.direction = 'ltr';
    ctx.fillText(String(it.qty), pad + innerW * 0.36, y);

    ctx.textAlign = 'left';
    const lineCost = Number((it.qty * (it.costPrice || 0)).toFixed(2));
    ctx.fillText(
      lineCost > 0 ? formatMoney(lineCost, currency) : it.unit || 'قطعة',
      pad,
      y,
      innerW * 0.33
    );
    y += 23;

    const sub = [it.barcode ? `باركود: ${it.barcode}` : '', it.sku ? `SKU: ${it.sku}` : '']
      .filter(Boolean)
      .join(' · ');
    if (sub) {
      ctx.font = '14px Cairo, Tahoma, monospace';
      ctx.textAlign = 'right';
      ctx.direction = 'rtl';
      ctx.fillText(sub, dotsWidth - pad, y, innerW);
      y += 19;
    }
  }

  drawSolidLine();
  drawRow('عدد الأصناف:', String(transfer.items.length), true);
  ctx.lineWidth = 2.2;
  ctx.strokeRect(pad, y, innerW, 32);
  ctx.font = 'bold 21px Cairo, Tahoma, sans-serif';
  ctx.textAlign = 'right';
  ctx.direction = 'rtl';
  ctx.fillText('إجمالي الكميات:', dotsWidth - pad - 6, y + 5);
  ctx.font = 'bold 21px monospace';
  ctx.textAlign = 'left';
  ctx.direction = 'ltr';
  ctx.fillText(`${transfer.totalQty}`, pad + 6, y + 5, innerW * 0.5);
  y += 38;

  if (transfer.totalCostValue > 0) {
    drawRow('إجمالي قيمة التحويل:', formatMoney(transfer.totalCostValue, currency), true);
  }

  if (transfer.note) {
    ctx.font = '16px Cairo, Tahoma, sans-serif';
    ctx.textAlign = 'right';
    ctx.direction = 'rtl';
    ctx.fillText(`ملاحظات: ${transfer.note}`, dotsWidth - pad, y, innerW);
    y += 22;
  }

  y += 6;
  ctx.font = 'bold 15px Cairo, Tahoma, sans-serif';
  ctx.textAlign = 'right';
  ctx.direction = 'rtl';
  ctx.fillText('المُسلِّم: ____________', dotsWidth - pad, y);
  ctx.textAlign = 'left';
  ctx.fillText('المستلم: ____________', pad, y);
  y += 26;

  drawDashedLine();
  drawBarcodeOnCanvas(ctx, transfer.transferRef, pad + 18, y, innerW - 36, 42);
  y += 45;
  ctx.font = 'bold 18px monospace';
  ctx.textAlign = 'center';
  ctx.direction = 'ltr';
  ctx.fillText(transfer.transferRef, dotsWidth / 2, y, innerW);
  y += 24;

  if (settings.invoiceFooterNote) {
    ctx.font = '15px Cairo, Tahoma, sans-serif';
    ctx.textAlign = 'center';
    ctx.direction = 'rtl';
    ctx.fillText(settings.invoiceFooterNote, dotsWidth / 2, y, innerW);
    y += 22;
  }

  const trimmed = document.createElement('canvas');
  trimmed.width = dotsWidth;
  trimmed.height = Math.min(canvas.height, y + 4);
  trimmed.getContext('2d')!.drawImage(canvas, 0, 0);
  return trimmed;
}

/**
 * Direct Silent Thermal Print for Stock Transfer Slips (قبض مخزني / صرف مخزني)
 * matching sales invoice thermal printing (Windows Raw Bridge -> WebUSB -> WebSerial -> tight 80mm/58mm slip).
 */
export async function printStockTransferThermalBixolon(
  transfer: StockTransferSlip,
  settings: WorkspaceSettings,
  options?: { allowBrowserDialogFallback?: boolean }
): Promise<{ ok: boolean; modeUsed: string; message: string; needsBridgeSetup?: boolean }> {
  const activePrefs = loadBixolonPreferences();
  const is58 = activePrefs.paperWidth === '58mm';
  const allowDialogFallback =
    options?.allowBrowserDialogFallback ?? !activePrefs.neverShowBrowserDialog;
  const titleBadge =
    transfer.transferTitle || getStockTransferTitle(transfer.fromWarehouse, transfer.toWarehouse);
  const currency = settings.baseCurrency || 'YER';

  await ensureFastBridgeStatusBeforePrint();

  if (localRawBridgeStatus === 'available' || activeUsbDevice || activeSerialPort) {
    const canvas = renderStockTransferThermalToCanvas(transfer, settings, activePrefs.paperWidth);
    const rawBytes = encodeCanvasToBixolonEscPos(canvas, {
      autoCut: activePrefs.autoCut,
      fullCut: activePrefs.cutMode === 'full',
      feedLines: 0,
      initializePrinter: true,
    });

    if (localRawBridgeStatus === 'available') {
      const ok = await sendBytesViaLocalWindowsRawBridge(rawBytes, canvas, activePrefs.paperWidth);
      if (ok) {
        return {
          ok: true,
          modeUsed: 'windows_raw_spooler',
          message: `تمت طباعة ${titleBadge} (${transfer.transferRef}) مباشرة على ${detectedBridgePrinterName || 'BIXOLON'} ✓`,
        };
      }
    }

    if (activeUsbDevice) {
      try {
        await sendBytesViaWebUsb(activeUsbDevice, rawBytes);
        return {
          ok: true,
          modeUsed: 'webusb',
          message: `تمت طباعة ${titleBadge} (${transfer.transferRef}) مباشرة عبر USB ✓`,
        };
      } catch {
        // Fall through
      }
    }

    if (activeSerialPort) {
      try {
        await sendBytesViaWebSerial(activeSerialPort, rawBytes);
        return {
          ok: true,
          modeUsed: 'webserial',
          message: `تمت طباعة ${titleBadge} (${transfer.transferRef}) مباشرة عبر COM ✓`,
        };
      } catch {
        // Fall through
      }
    }
  }

  if (!allowDialogFallback) {
    return {
      ok: false,
      modeUsed: 'bridge_required',
      needsBridgeSetup: true,
      message: BRIDGE_REQUIRED_MESSAGE,
    };
  }

  const rollWidthMm = is58 ? 58 : 80;
  const safeContentWidthMm = is58 ? 46 : 64;
  const barcodeSvg = buildThermalBarcodeSvgHtml(transfer.transferRef, 18);
  const escHtml = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  const itemsRowsHtml = transfer.items
    .map((it) => {
      const lineCost = Number((it.qty * (it.costPrice || 0)).toFixed(2));
      const sub = [it.barcode ? it.barcode : '', it.sku ? it.sku : ''].filter(Boolean).join(' · ');
      return `
      <tr>
        <td style="font-weight:700;">${escHtml(it.productName)}${sub ? `<div class="ltr" style="font-size:7.5px;font-weight:500;">${escHtml(sub)}</div>` : ''}</td>
        <td class="ltr bold" style="text-align:center;">${it.qty}</td>
        <td class="ltr" style="text-align:left;">${lineCost > 0 ? escHtml(formatMoney(lineCost, currency)) : escHtml(it.unit || 'قطعة')}</td>
      </tr>`;
    })
    .join('');

  const slipHtml = `
    <div class="center title">${escHtml(settings.companyName || 'AMH للمحاسبة')}</div>
    ${settings.companyAddress || settings.companyPhone ? `<div class="center sub">${escHtml(settings.companyAddress || '')}${settings.companyPhone ? ` · ${escHtml(settings.companyPhone)}` : ''}</div>` : ''}
    <div class="center" style="margin:2px 0;"><span class="badge">${escHtml(titleBadge)}</span></div>
    <div class="divider-solid"></div>
    <div class="row"><span class="lbl">رقم السند:</span><span class="val ltr bold">${escHtml(transfer.transferRef)}</span></div>
    <div class="row"><span class="lbl">التاريخ:</span><span class="val ltr">${escHtml(transfer.date)}</span></div>
    <div class="row"><span class="lbl">من مخزن:</span><span class="val bold">${escHtml(WAREHOUSE_LABELS[transfer.fromWarehouse])}</span></div>
    <div class="row"><span class="lbl">إلى مخزن:</span><span class="val bold">${escHtml(WAREHOUSE_LABELS[transfer.toWarehouse])}</span></div>
    <table class="items-tbl">
      <colgroup>
        <col style="width:54%;" />
        <col style="width:16%;" />
        <col style="width:30%;" />
      </colgroup>
      <thead>
        <tr>
          <th>الصنف</th>
          <th style="text-align:center;">الكمية</th>
          <th style="text-align:left;">القيمة</th>
        </tr>
      </thead>
      <tbody>
        ${itemsRowsHtml}
      </tbody>
    </table>
    <div class="row"><span class="lbl">عدد الأصناف:</span><span class="val ltr bold">${transfer.items.length}</span></div>
    <div class="row total-box"><span>إجمالي الكميات:</span><span class="ltr">${transfer.totalQty}</span></div>
    ${transfer.totalCostValue > 0 ? `<div class="row"><span class="lbl">إجمالي التكلفة:</span><span class="val ltr bold">${escHtml(formatMoney(transfer.totalCostValue, currency))}</span></div>` : ''}
    ${transfer.note ? `<div class="fault-box">ملاحظات: ${escHtml(transfer.note)}</div>` : ''}
    <div class="row" style="margin-top:4px;font-size:8.5px;"><span class="lbl">المُسلِّم: ___________</span><span class="val">المستلم: ___________</span></div>
    <div class="divider-dashed"></div>
    <div class="barcode-wrap">
      ${barcodeSvg}
      <div class="center ticket-no">${escHtml(transfer.transferRef)}</div>
    </div>
    ${settings.invoiceFooterNote ? `<div class="terms">${escHtml(settings.invoiceFooterNote)}</div>` : ''}
  `;

  await printSingleTightBixolonSlipIframe(
    [slipHtml],
    rollWidthMm,
    safeContentWidthMm,
    `${titleBadge} ${transfer.transferRef}`
  );
  return {
    ok: true,
    modeUsed: 'auto_driver',
    message: `تم إرسال ${titleBadge} (${transfer.transferRef}) إلى الطابعة الحرارية ✓`,
  };
}

// Keep silent Windows bridge status fresh whenever user returns to the web app tab
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && shouldAutoProbeLocalBridge()) {
      void probeLocalRawBridgeNow(350);
    }
  });
}






