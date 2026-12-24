import { useEffect, useState } from 'react';
import { Barcode, CheckCircle2, Loader2, Printer, Scissors, Usb, X } from 'lucide-react';
import { BarcodeSvg } from './BarcodeSvg';
import {
  BixolonDeviceStatus,
  BixolonPrinterPreferences,
  detectConnectedBixolonPrinter,
  downloadWindowsSilentPrintBridge,
  loadBixolonPreferences,
  pairBixolonPrinterInteractive,
  printBarcodeStickerBixolon,
  saveBixolonPreferences,
  subscribeBixolonBridgeStatus,
  subscribeBixolonPreferences,
} from '../lib/bixolonThermalPrinter';
import { formatMoney, RepairCard, WorkspaceSettings } from '../types/amh';

type LabelSizeKey = '80x50' | '50x30' | '58x40' | '70x40' | '40x25';

const LABEL_SIZES: Record<
  LabelSizeKey,
  { label: string; widthMm: number; heightMm: number; previewWidthPx: number }
> = {
  '80x50': { label: '80 مم (BIXOLON SRP-350V — منطقة طباعة آمنة 58 مم بدون قص حواف)', widthMm: 80, heightMm: 38, previewWidthPx: 256 },
  '50x30': { label: '50×30 مم (لاصق باركود قياسي BIXOLON SLP)', widthMm: 50, heightMm: 30, previewWidthPx: 230 },
  '58x40': { label: '58 مم (رول حراري 58 مم — منطقة آمنة 42 مم)', widthMm: 58, heightMm: 35, previewWidthPx: 205 },
  '70x40': { label: '70×40 مم (كبير مفصّل)', widthMm: 70, heightMm: 40, previewWidthPx: 250 },
  '40x25': { label: '40×25 مم (ملصق صغير)', widthMm: 40, heightMm: 25, previewWidthPx: 185 },
};

interface Props {
  repair: RepairCard;
  settings: WorkspaceSettings;
  onClose: () => void;
  onSwitchToReceipt?: (repair: RepairCard) => void;
}

export function RepairBarcodeLabelModal({
  repair,
  settings,
  onClose,
  onSwitchToReceipt,
}: Props) {
  const [sizeKey, setSizeKey] = useState<LabelSizeKey>('80x50');
  const [barcodeSource, setBarcodeSource] = useState<'ticket' | 'imei'>('ticket');
  const [copies, setCopies] = useState<number>(1);
  const [showPasscode, setShowPasscode] = useState<boolean>(true);
  const [showAccessories, setShowAccessories] = useState<boolean>(true);
  const [showFinancials, setShowFinancials] = useState<boolean>(true);
  const [autoCut, setAutoCut] = useState<boolean>(true);
  const [printerStatus, setPrinterStatus] = useState<BixolonDeviceStatus | null>(null);
  const [bixolonPrefs, setBixolonPrefs] = useState<BixolonPrinterPreferences>(() =>
    loadBixolonPreferences()
  );
  const [printingDirect, setPrintingDirect] = useState(false);
  const [printFeedback, setPrintFeedback] = useState<{
    ok: boolean;
    text: string;
    needsBridgeSetup?: boolean;
  } | null>(null);

  useEffect(() => {
    void detectConnectedBixolonPrinter().then((status) => setPrinterStatus(status));
    const unsubStatus = subscribeBixolonBridgeStatus(() => {
      void detectConnectedBixolonPrinter().then((status) => setPrinterStatus(status));
    });
    const unsubPrefs = subscribeBixolonPreferences((prefs) => {
      setBixolonPrefs(prefs);
    });
    return () => {
      unsubStatus();
      unsubPrefs();
    };
  }, []);

  const spec = LABEL_SIZES[sizeKey];
  const printableWidthMm = spec.widthMm === 80 ? 58 : spec.widthMm === 58 ? 42 : spec.widthMm - 4;
  const barcodeValue =
    barcodeSource === 'imei' && repair.imei?.trim()
      ? repair.imei.trim()
      : repair.ticketNo;

  const isCompact = sizeKey === '40x25';
  const copyArray = Array.from({ length: Math.min(5, Math.max(1, copies)) }, (_, i) => i);

  const handlePairUsb = async (preferred: 'webusb' | 'webserial') => {
    setPrintFeedback(null);
    try {
      const st = await pairBixolonPrinterInteractive(preferred);
      setPrinterStatus(st);
      setPrintFeedback({ ok: true, text: st.message });
    } catch (err) {
      setPrintFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'تعذر ربط الطابعة المباشرة.',
      });
    }
  };

  const printFallbackTightIframe = () => {
    const sheetEl = document.querySelector('.barcode-sticker-sheet');
    if (!sheetEl) {
      window.print();
      return;
    }

    const totalStickersHeightMm = Math.min(180, Math.max(38, copyArray.length * 40));

    const html = `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8" />
  <title>BIXOLON SRP-350V Stickers - ${repair.ticketNo}</title>
  <style>
    @page {
      size: ${spec.widthMm}mm ${totalStickersHeightMm}mm !important;
      margin: 0mm !important;
    }
    * {
      box-sizing: border-box !important;
      margin: 0;
      padding: 0;
      color: #000000 !important;
      -webkit-print-color-adjust: exact !important;
      print-color-adjust: exact !important;
    }
    html, body {
      width: ${spec.widthMm}mm !important;
      max-width: ${spec.widthMm}mm !important;
      height: ${totalStickersHeightMm}mm !important;
      max-height: ${totalStickersHeightMm}mm !important;
      margin: 0 auto !important;
      padding: 0 !important;
      background: #ffffff !important;
      font-family: 'Cairo', 'Tahoma', 'Arial', sans-serif;
      font-size: ${isCompact ? '9px' : '10px'};
      line-height: 1.14;
      direction: rtl;
      overflow: hidden !important;
    }
    .barcode-sticker-card {
      width: ${printableWidthMm}mm !important;
      max-width: 92% !important;
      margin: 0 auto !important;
      padding: 0.5mm 1mm 1.5mm 1mm !important;
      border: none !important;
      border-bottom: 1px dashed #000 !important;
      box-shadow: none !important;
      page-break-inside: avoid !important;
      break-inside: avoid !important;
      page-break-after: avoid !important;
      break-after: avoid !important;
    }
    .barcode-sticker-card:last-child {
      border-bottom: none !important;
      padding-bottom: 0.5mm !important;
    }
    .flex { display: flex; }
    .flex-wrap { flex-wrap: wrap; }
    .items-center { align-items: center; }
    .justify-between { justify-content: space-between; }
    .justify-center { justify-content: center; }
    .grid { display: grid; }
    .grid-cols-2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .col-span-2 { grid-column: span 2 / span 2; }
    .gap-1 { gap: 2px; }
    .gap-1\\.5 { gap: 2px; }
    .gap-x-2 { column-gap: 4px; }
    .gap-y-0\\.5 { row-gap: 1px; }
    .border-b { border-bottom: 1.2px solid #000; }
    .border-t { border-top: 1px solid #000; }
    .border { border: 1px solid #000; }
    .pb-1 { padding-bottom: 1px; }
    .pt-1 { padding-top: 1px; }
    .px-1\\.5 { padding-left: 2px; padding-right: 2px; }
    .py-1 { padding-top: 1px; padding-bottom: 1px; }
    .font-bold, strong { font-weight: 800; }
    .font-semibold { font-weight: 700; }
    .font-mono-num { font-family: monospace; }
    .text-left { text-align: left; }
    .truncate { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .w-full { width: 100%; }
    svg { max-height: 22px !important; width: 90% !important; display: block; margin: 0 auto !important; }
  </style>
</head>
<body>
  <div id="sticker-sheet-root">${sheetEl.innerHTML}</div>
</body>
</html>`;

    let iframe = document.getElementById('amh-direct-sticker-print-frame') as HTMLIFrameElement | null;
    if (!iframe) {
      iframe = document.createElement('iframe');
      iframe.id = 'amh-direct-sticker-print-frame';
      iframe.setAttribute('aria-hidden', 'true');
      iframe.style.position = 'fixed';
      iframe.style.left = '-10000px';
      iframe.style.top = '0';
      iframe.style.visibility = 'hidden';
      iframe.style.pointerEvents = 'none';
      iframe.style.border = '0';
      document.body.appendChild(iframe);
    }
    iframe.style.width = `${spec.widthMm}mm`;
    iframe.style.height = `${totalStickersHeightMm}mm`;

    const doc = iframe.contentWindow?.document;
    if (!doc || !iframe.contentWindow) {
      window.print();
      return;
    }

    doc.open();
    doc.write(html);
    doc.close();

    try {
      const rootEl = doc.getElementById('sticker-sheet-root');
      const measuredPx = rootEl ? Math.ceil(rootEl.getBoundingClientRect().height) : 140;
      const exactHeightMm = Math.min(180, Math.max(28, Math.ceil((measuredPx * 25.4) / 96) + 2));
      iframe.style.height = `${exactHeightMm}mm`;

      const pageStyle = doc.createElement('style');
      pageStyle.textContent = `
        @page {
          size: ${spec.widthMm}mm ${exactHeightMm}mm !important;
          margin: 0mm !important;
        }
        html, body {
          height: ${exactHeightMm}mm !important;
          max-height: ${exactHeightMm}mm !important;
          overflow: hidden !important;
        }
      `;
      doc.head.appendChild(pageStyle);

      iframe.contentWindow.focus();
      iframe.contentWindow.print();
    } catch {
      window.print();
    }
  };

  /**
   * Direct thermal barcode printing via BIXOLON ESC/POS (Local Raw Spooler Bridge -> WebUSB -> WebSerial -> WebPrint SDK)
   * with hardware auto-cut per copy and ZERO system print dialog when silent bridge is active!
   */
  const handlePrintStickers = async (allowBrowserDialogFallback = false) => {
    setPrintingDirect(true);
    setPrintFeedback(null);
    try {
      const res = await printBarcodeStickerBixolon(repair, settings, {
        paperWidth: spec.widthMm <= 58 ? '58mm' : '80mm',
        barcodeValue,
        copies: copyArray.length,
        showPasscode,
        showAccessories,
        showFinancials: true,
        autoCut,
        fullCut: false,
        allowBrowserDialogFallback,
      });

      setPrintFeedback({
        ok: res.ok,
        text: res.message,
        needsBridgeSetup: Boolean(res.needsBridgeSetup),
      });
    } catch (err) {
      if (!loadBixolonPreferences().neverShowBrowserDialog || allowBrowserDialogFallback) {
        printFallbackTightIframe();
      } else {
        setPrintFeedback({
          ok: false,
          text:
            err instanceof Error
              ? err.message
              : 'تم منع نافذة المتصفح — شغّل AMH-Direct-Print.bat لتفعيل الطباعة الصامتة.',
          needsBridgeSetup: true,
        });
      }
    } finally {
      setPrintingDirect(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/55 flex items-center justify-center p-4 overflow-y-auto">
      {/* Dynamic thermal barcode printer @page size calibrated for BIXOLON SRP-350V (80mm roll / 58mm safe printable width) */}
      <style>{`
        @media print {
          @page {
            size: ${spec.widthMm}mm ${Math.min(180, Math.max(38, copyArray.length * 40))}mm !important;
            margin: 0mm !important;
          }
          html, body {
            width: ${spec.widthMm}mm !important;
            max-width: ${spec.widthMm}mm !important;
            height: ${Math.min(180, Math.max(38, copyArray.length * 40))}mm !important;
            max-height: ${Math.min(180, Math.max(38, copyArray.length * 40))}mm !important;
            min-height: 0 !important;
            margin: 0 !important;
            padding: 0 !important;
            background: #ffffff !important;
            overflow: hidden !important;
          }
          .no-print {
            display: none !important;
          }
          .barcode-sticker-sheet {
            position: static !important;
            width: ${spec.widthMm}mm !important;
            max-width: ${spec.widthMm}mm !important;
            height: auto !important;
            min-height: 0 !important;
            margin: 0 !important;
            padding: 0 !important;
            display: block !important;
            background: #ffffff !important;
            overflow: hidden !important;
          }
          .barcode-sticker-card {
            width: ${printableWidthMm}mm !important;
            max-width: ${printableWidthMm}mm !important;
            height: auto !important;
            min-height: 0 !important;
            margin: 0 auto !important;
            padding: 0.5mm 1mm 1.5mm 1mm !important;
            border: none !important;
            border-bottom: 1px dashed #000 !important;
            border-radius: 0 !important;
            box-shadow: none !important;
            page-break-inside: avoid !important;
            break-inside: avoid !important;
            page-break-after: avoid !important;
            break-after: avoid !important;
          }
          .barcode-sticker-card:last-child {
            border-bottom: none !important;
            padding-bottom: 0.5mm !important;
          }
        }
      `}</style>

      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl overflow-hidden print-only-container">
        {/* Top Controls (Hidden when printing) */}
        <div className="no-print px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Barcode className="w-4 h-4 text-sky-700" />
            <div>
              <h3 className="font-display text-sm font-bold text-slate-900">
                طباعة لاصق باركود حراري مباشر وقص (BIXOLON SRP-350V)
              </h3>
              <p className="text-[11px] text-slate-500">
                يطبع اللاصق ويقصه تلقائياً مباشرة على طابعة BIXOLON بدون فتح نافذة الطابعة
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {onSwitchToReceipt && (
              <button
                type="button"
                onClick={() => onSwitchToReceipt(repair)}
                className="px-2.5 py-1.5 text-xs font-medium bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-100 whitespace-nowrap"
              >
                فاتورة الصيانة
              </button>
            )}
            <button
              type="button"
              disabled={printingDirect}
              onClick={() => void handlePrintStickers()}
              className="px-3.5 py-1.5 text-xs font-bold bg-amber-600 text-white rounded-lg hover:bg-amber-700 disabled:opacity-50 inline-flex items-center gap-1.5 whitespace-nowrap shadow-xs"
            >
              {printingDirect ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Printer className="w-3.5 h-3.5" />
              )}
              <Scissors className="w-3.5 h-3.5" />
              <span>{printingDirect ? 'جارٍ الطباعة والقص...' : 'طباعة حرارية مباشرة وقص'}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="إغلاق"
              className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-200/70"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Direct BIXOLON USB/COM Pairing Bar */}
        <div
          className={`no-print px-5 py-2.5 border-b flex flex-wrap items-center justify-between gap-2 text-[11px] ${
            printerStatus?.silentReady
              ? 'border-emerald-200 bg-emerald-50/70'
              : 'border-amber-200 bg-amber-50/70'
          }`}
        >
          <div className="flex items-center gap-2 text-slate-900">
            <CheckCircle2
              className={`w-3.5 h-3.5 shrink-0 ${
                printerStatus?.silentReady ? 'text-emerald-700' : 'text-amber-600'
              }`}
            />
            <span className="font-semibold">
              {printerStatus?.silentReady
                ? `جاهز صامت بدون نافذة ✓ (${printerStatus.deviceName})`
                : 'الطباعة الصامتة: غير جاهز — شغّل AMH-Direct-Print.bat مرة واحدة'}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <label className="inline-flex items-center gap-1 cursor-pointer text-amber-950 font-medium ml-1">
              <input
                type="checkbox"
                checked={bixolonPrefs.neverShowBrowserDialog}
                onChange={(e) => {
                  const next = { ...bixolonPrefs, neverShowBrowserDialog: e.target.checked };
                  saveBixolonPreferences(next);
                  setBixolonPrefs(next);
                }}
                className="accent-emerald-700"
              />
              <span>منع نافذة المتصفح نهائياً</span>
            </label>
            <label className="inline-flex items-center gap-1 cursor-pointer text-amber-950 font-medium ml-1">
              <input
                type="checkbox"
                checked={autoCut}
                onChange={(e) => setAutoCut(e.target.checked)}
                className="accent-amber-700"
              />
              <span>قص تلقائي</span>
            </label>
            <button
              type="button"
              onClick={() => {
                void detectConnectedBixolonPrinter().then((st) => {
                  setPrinterStatus(st);
                  setPrintFeedback({ ok: st.silentReady, text: st.message, needsBridgeSetup: !st.silentReady });
                });
              }}
              className="px-2 py-1 text-[11px] font-semibold bg-white border border-slate-300 text-slate-800 rounded-md hover:bg-slate-100"
            >
              فحص الاتصال
            </button>
            <button
              type="button"
              onClick={() => {
                downloadWindowsSilentPrintBridge();
                setPrintFeedback({
                  ok: true,
                  text: 'تم تحميل AMH-Direct-Print.bat — اضغط عليه مرتين مرة واحدة فقط ليطبع مباشرة على BIXOLON SRP-350V بدون فتح نافذة الطابعة أبداً!',
                });
              }}
              className="px-2 py-1 text-[11px] font-bold bg-emerald-600 text-white rounded-md hover:bg-emerald-700"
            >
              تفعيل بدون نافذة (ويندوز)
            </button>
            <button
              type="button"
              onClick={() => void handlePairUsb('webusb')}
              className="px-2 py-1 text-[11px] font-semibold bg-white border border-amber-300 text-amber-900 rounded-md hover:bg-amber-100 inline-flex items-center gap-1"
            >
              <Usb className="w-3 h-3" />
              <span>USB</span>
            </button>
            <button
              type="button"
              onClick={() => void handlePairUsb('webserial')}
              className="px-2 py-1 text-[11px] font-semibold bg-white border border-slate-300 text-slate-700 rounded-md hover:bg-slate-100"
            >
              COM
            </button>
          </div>
        </div>

        {printFeedback && (
          <div
            className={`no-print px-5 py-2 text-xs font-medium border-b flex flex-wrap items-center justify-between gap-2 ${
              printFeedback.ok
                ? 'bg-emerald-50 text-emerald-900 border-emerald-200'
                : 'bg-amber-50 text-amber-950 border-amber-300'
            }`}
          >
            <span>{printFeedback.text}</span>
            {printFeedback.needsBridgeSetup && (
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => downloadWindowsSilentPrintBridge()}
                  className="px-2 py-1 rounded bg-slate-900 text-amber-300 text-[11px] font-bold hover:bg-slate-800"
                >
                  تفعيل بدون نافذة (AMH-Direct-Print.bat)
                </button>
                <button
                  type="button"
                  onClick={() => void handlePrintStickers(true)}
                  className="px-2 py-1 rounded bg-white border border-amber-400 text-amber-950 text-[11px] font-semibold hover:bg-amber-100"
                >
                  طباعة عبر المتصفح (لمرة واحدة)
                </button>
              </div>
            )}
          </div>
        )}

        {/* Settings Bar (Hidden when printing) */}
        <div className="no-print px-5 py-3 border-b border-slate-200 bg-white grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">
              مقاس ورق طابعة الباركود
            </label>
            <select
              value={sizeKey}
              onChange={(e) => setSizeKey(e.target.value as LabelSizeKey)}
              className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs"
            >
              {(Object.entries(LABEL_SIZES) as [LabelSizeKey, (typeof LABEL_SIZES)['50x30']][]).map(
                ([k, v]) => (
                  <option key={k} value={k}>
                    {v.label}
                  </option>
                )
              )}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">
              قيمة الباركود
            </label>
            <select
              value={barcodeSource}
              onChange={(e) => setBarcodeSource(e.target.value as 'ticket' | 'imei')}
              className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs"
            >
              <option value="ticket">رقم البطاقة ({repair.ticketNo})</option>
              {repair.imei?.trim() && (
                <option value="imei">الرقم التسلسلي IMEI ({repair.imei})</option>
              )}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">
              عدد الملصقات للطباعة
            </label>
            <select
              value={copies}
              onChange={(e) => setCopies(Number(e.target.value) || 1)}
              className="w-full px-2.5 py-1.5 border border-slate-300 rounded-lg text-xs font-mono-num"
            >
              <option value={1}>1 ملصق (للجهاز)</option>
              <option value={2}>2 ملصق (للجهاز + القطع)</option>
              <option value={3}>3 ملصقات</option>
            </select>
          </div>

          <div className="sm:col-span-3 flex flex-wrap items-center gap-4 pt-1 text-[11px] text-slate-700">
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={showPasscode}
                onChange={(e) => setShowPasscode(e.target.checked)}
                className="accent-sky-700"
              />
              <span>إظهار رمز القفل</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={showAccessories}
                onChange={(e) => setShowAccessories(e.target.checked)}
                className="accent-sky-700"
              />
              <span>إظهار الملحقات والفني</span>
            </label>
            <label className="inline-flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={showFinancials}
                onChange={(e) => setShowFinancials(e.target.checked)}
                className="accent-sky-700"
              />
              <span>إظهار موعد التسليم</span>
            </label>
          </div>
        </div>

        {/* Sticker Sheet Preview / Print Target */}
        <div className="barcode-sticker-sheet p-6 bg-slate-100 flex flex-col items-center gap-4">
          {copyArray.map((copyIdx) => (
            <div
              key={copyIdx}
              style={{ width: `${spec.previewWidthPx}px` }}
              className={`barcode-sticker-card bg-white border-2 border-dashed border-slate-400 rounded-lg shadow-xs text-slate-950 ${
                isCompact ? 'p-2 space-y-1 text-[9px]' : 'p-2.5 space-y-1.5 text-[10px]'
              }`}
            >
              {/* Top Strip: Shop Name + Ticket No */}
              <div className="flex items-center justify-between gap-1 border-b border-slate-900 pb-1">
                <span className="font-display font-bold truncate text-slate-950">
                  {settings.companyName}
                </span>
                <span className="font-mono-num font-bold text-slate-950 shrink-0" dir="ltr">
                  {repair.ticketNo}
                </span>
              </div>

              {/* Customer Name & Device Row */}
              <div className="grid grid-cols-2 gap-1.5 leading-tight">
                <div className="truncate">
                  <span className="text-slate-600">العميل: </span>
                  <strong className="font-bold text-slate-950">{repair.customerName}</strong>
                </div>
                <div className="truncate text-left font-mono-num" dir="ltr">
                  {repair.customerPhone || '—'}
                </div>
                <div className="col-span-2 truncate">
                  <span className="text-slate-600">الجهاز: </span>
                  <strong className="font-bold text-slate-950">{repair.deviceModel}</strong>
                  {repair.imei ? (
                    <span className="font-mono-num text-slate-700 mr-1" dir="ltr">
                      ({repair.imei})
                    </span>
                  ) : null}
                </div>
              </div>

              {/* Highlighted Reported Fault (الخلل) */}
              <div className="px-1.5 py-1 bg-slate-100 border border-slate-300 rounded leading-snug">
                <span className="font-bold text-slate-950">الخلل: </span>
                <span className="font-semibold text-slate-900">{repair.reportedFault}</span>
              </div>

              {/* Important Details Strip (التفاصيل المهمة) */}
              <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-[9.5px] leading-tight text-slate-800">
                {showPasscode && repair.passcode && (
                  <span>
                    <strong>الرمز:</strong>{' '}
                    <span className="font-mono-num font-bold" dir="ltr">
                      {repair.passcode}
                    </span>
                  </span>
                )}
                {showAccessories && repair.accessoriesReceived && (
                  <span className="truncate max-w-full">
                    <strong>ملحقات:</strong> {repair.accessoriesReceived}
                  </span>
                )}
                {showAccessories && repair.technicianName && (
                  <span>
                    <strong>الفني:</strong> {repair.technicianName}
                  </span>
                )}
                <span>
                  <strong>الدفعة المقدمة:</strong>{' '}
                  <span className="font-mono-num font-bold" dir="ltr">
                    {formatMoney(repair.advancePaid, repair.currency || settings.baseCurrency)}
                  </span>
                </span>
                <span>
                  <strong>المتبقي:</strong>{' '}
                  <span className="font-mono-num font-bold" dir="ltr">
                    {formatMoney(
                      repair.remainingAmount ??
                        Math.max(0, (repair.totalCost || 0) - (repair.advancePaid || 0)),
                      repair.currency || settings.baseCurrency
                    )}
                  </span>
                </span>
                {showFinancials && repair.expectedDeliveryDate && (
                  <span className="font-mono-num" dir="ltr">
                    {repair.expectedDeliveryDate}
                  </span>
                )}
              </div>

              {/* Scannable Barcode */}
              <div className="pt-1 border-t border-slate-300 flex justify-center">
                <BarcodeSvg
                  value={barcodeValue}
                  height={isCompact ? 24 : 30}
                  showText
                  className="w-full"
                />
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
