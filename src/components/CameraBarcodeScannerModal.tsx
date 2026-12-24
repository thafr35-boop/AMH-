import { useCallback, useEffect, useId, useRef, useState } from 'react';
import type { Html5Qrcode as Html5QrcodeInstance } from 'html5-qrcode';
import {
  AlertTriangle,
  Barcode,
  Camera,
  CheckCircle2,
  Flashlight,
  FlashlightOff,
  ImagePlus,
  Keyboard,
  RefreshCw,
  Repeat,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';

export interface ScanDetectionFeedback {
  status: 'success' | 'warning' | 'error';
  message: string;
  code: string;
  actionLabel?: string;
  onAction?: () => void;
}

interface CameraDeviceInfo {
  id: string;
  label: string;
}

interface Props {
  title?: string;
  subtitle?: string;
  /** Allows staying open after each scan to scan multiple items rapidly (POS mode). */
  allowContinuous?: boolean;
  /** Whether continuous scan mode starts enabled when allowContinuous is true. */
  defaultContinuous?: boolean;
  /** Called whenever a barcode/QR/IMEI is decoded. Can return live feedback to show in the scanner overlay. */
  onDetect: (code: string) => ScanDetectionFeedback | void;
  onClose: () => void;
}

async function loadBarcodeEngine() {
  const mod = await import('html5-qrcode');
  const { Html5Qrcode, Html5QrcodeSupportedFormats } = mod;
  const formatsToSupport = [
    Html5QrcodeSupportedFormats.EAN_13,
    Html5QrcodeSupportedFormats.EAN_8,
    Html5QrcodeSupportedFormats.UPC_A,
    Html5QrcodeSupportedFormats.UPC_E,
    Html5QrcodeSupportedFormats.CODE_128,
    Html5QrcodeSupportedFormats.CODE_39,
    Html5QrcodeSupportedFormats.CODE_93,
    Html5QrcodeSupportedFormats.ITF,
    Html5QrcodeSupportedFormats.CODABAR,
    Html5QrcodeSupportedFormats.QR_CODE,
    Html5QrcodeSupportedFormats.DATA_MATRIX,
  ];
  return { Html5Qrcode, formatsToSupport };
}

function playBeep(kind: 'success' | 'warning' | 'error') {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);

    if (kind === 'success') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(1180, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(1560, ctx.currentTime + 0.08);
      gain.gain.setValueAtTime(0.16, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.14);
      osc.start();
      osc.stop(ctx.currentTime + 0.15);
    } else {
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(420, ctx.currentTime);
      osc.frequency.setValueAtTime(320, ctx.currentTime + 0.09);
      gain.gain.setValueAtTime(0.15, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.22);
      osc.start();
      osc.stop(ctx.currentTime + 0.23);
    }

    setTimeout(() => {
      ctx.close().catch(() => {});
    }, 350);
  } catch {
    // Ignore audio context restrictions
  }
}

export function CameraBarcodeScannerModal({
  title = 'قراءة الباركود عبر الكاميرا',
  subtitle = 'وجّه الكاميرا نحو الباركود أو رقم IMEI أو رمز QR للقراءة الفورية',
  allowContinuous = false,
  defaultContinuous = false,
  onDetect,
  onClose,
}: Props) {
  const reactId = useId();
  const readerElementId = `amh-barcode-reader-${reactId.replace(/[^a-zA-Z0-9_-]/g, '')}`;

  const [continuousMode, setContinuousMode] = useState(allowContinuous && defaultContinuous);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [cameras, setCameras] = useState<CameraDeviceInfo[]>([]);
  const [activeCameraIdx, setActiveCameraIdx] = useState(0);
  const [cameraStatus, setCameraStatus] = useState<'starting' | 'active' | 'error'>('starting');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [feedback, setFeedback] = useState<ScanDetectionFeedback | null>(null);
  const [scannedCount, setScannedCount] = useState(0);
  const [manualCode, setManualCode] = useState('');
  const [showManualInput, setShowManualInput] = useState(false);
  const [scanningFile, setScanningFile] = useState(false);

  const scannerRef = useRef<Html5QrcodeInstance | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const onDetectRef = useRef(onDetect);
  const onCloseRef = useRef(onClose);
  const continuousRef = useRef(continuousMode);
  const soundRef = useRef(soundEnabled);
  const lastScanRef = useRef<{ code: string; at: number }>({ code: '', at: 0 });
  const mountedRef = useRef(true);
  const restartCounterRef = useRef(0);

  onDetectRef.current = onDetect;
  onCloseRef.current = onClose;
  continuousRef.current = continuousMode;
  soundRef.current = soundEnabled;

  const safeStopScanner = useCallback(async () => {
    const inst = scannerRef.current;
    if (!inst) return;
    try {
      if (inst.isScanning) {
        await inst.stop();
      }
    } catch {
      // Ignore stop errors when already stopped
    }
    try {
      inst.clear();
    } catch {
      // Ignore clear errors
    }
    setTorchOn(false);
    setTorchSupported(false);
  }, []);

  const handleDecodedValue = useCallback(
    async (rawText: string, source: 'camera' | 'file' | 'manual') => {
      const code = rawText.trim();
      if (!code) return;

      const now = Date.now();
      if (
        source === 'camera' &&
        lastScanRef.current.code === code &&
        now - lastScanRef.current.at < 1500
      ) {
        return;
      }
      lastScanRef.current = { code, at: now };

      const result = onDetectRef.current(code);
      const status = result?.status || 'success';

      if (soundRef.current) {
        playBeep(status);
      }

      if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
        try {
          navigator.vibrate(status === 'success' ? 65 : [45, 45, 45]);
        } catch {
          // Ignore vibration errors
        }
      }

      if (status === 'success') {
        setScannedCount((prev) => prev + 1);
      }

      if (result) {
        setFeedback(result);
      } else {
        setFeedback({
          status: 'success',
          code,
          message: `تمت قراءة الرمز: ${code}`,
        });
      }

      // Close automatically in single-scan mode when no follow-up action is needed
      if (!continuousRef.current && (!result || result.status === 'success')) {
        await safeStopScanner();
        if (mountedRef.current) {
          onCloseRef.current();
        }
      }
    },
    [safeStopScanner]
  );

  const startCamera = useCallback(
    async (preferredIndex?: number) => {
      const runToken = ++restartCounterRef.current;
      setCameraStatus('starting');
      setCameraError(null);
      setTorchOn(false);
      setTorchSupported(false);

      await safeStopScanner();
      if (!mountedRef.current || runToken !== restartCounterRef.current) return;

      const container = document.getElementById(readerElementId);
      if (!container) return;

      const { Html5Qrcode, formatsToSupport } = await loadBarcodeEngine();
      if (!mountedRef.current || runToken !== restartCounterRef.current) return;

      const scanner = new Html5Qrcode(readerElementId, {
        formatsToSupport,
        verbose: false,
        experimentalFeatures: {
          useBarCodeDetectorIfSupported: true,
        },
      });
      scannerRef.current = scanner;

      let discoveredCameras = cameras;
      if (discoveredCameras.length === 0) {
        try {
          const list = await Html5Qrcode.getCameras();
          if (mountedRef.current && list && list.length > 0) {
            discoveredCameras = list.map((c) => ({ id: c.id, label: c.label || '' }));
            setCameras(discoveredCameras);
          }
        } catch {
          // Will fall back to facingMode: environment
        }
      }

      if (!mountedRef.current || runToken !== restartCounterRef.current) return;

      let chosenIndex = preferredIndex ?? activeCameraIdx;
      if (preferredIndex === undefined && discoveredCameras.length > 0) {
        const rearIdx = discoveredCameras.findIndex((c) =>
          /back|rear|environment|main|خلف/i.test(c.label)
        );
        chosenIndex = rearIdx >= 0 ? rearIdx : discoveredCameras.length - 1;
        setActiveCameraIdx(chosenIndex);
      }

      const cameraConfig: string | MediaTrackConstraints =
        discoveredCameras.length > 0 && discoveredCameras[chosenIndex]
          ? discoveredCameras[chosenIndex].id
          : { facingMode: 'environment' };

      const scanConfig = {
        fps: 12,
        qrbox: (viewfinderWidth: number, viewfinderHeight: number) => {
          const w = Math.max(200, Math.min(340, Math.floor(viewfinderWidth * 0.82)));
          const h = Math.max(120, Math.min(200, Math.floor(viewfinderHeight * 0.52)));
          return { width: w, height: h };
        },
        aspectRatio: 1.45,
        disableFlip: false,
      };

      const startWithSource = async (source: string | MediaTrackConstraints) => {
        await scanner.start(
          source,
          scanConfig,
          (decodedText) => {
            void handleDecodedValue(decodedText, 'camera');
          },
          () => {
            // Frame scan miss — expected while aiming
          }
        );
      };

      try {
        await startWithSource(cameraConfig);
      } catch {
        // Fallback to generic environment constraint if deviceId failed
        try {
          await startWithSource({ facingMode: 'environment' });
        } catch (err) {
          if (!mountedRef.current || runToken !== restartCounterRef.current) return;
          const rawMsg = err instanceof Error ? err.message : String(err || '');
          let friendly = 'تعذّر تشغيل الكاميرا. تأكد من منح إذن الكاميرا للمتصفح.';
          if (/NotAllowed|Permission|denied/i.test(rawMsg)) {
            friendly =
              'تم رفض إذن الوصول إلى الكاميرا. يرجى السماح للكاميرا من إعدادات المتصفح ثم الضغط على إعادة المحاولة.';
          } else if (/NotFound|DevicesNotFound|Requested device not found/i.test(rawMsg)) {
            friendly =
              'لم يتم العثور على كاميرا متصلة بهذا الجهاز. يمكنك قراءة الباركود من صورة أو إدخاله يدوياً أدناه.';
          } else if (/NotReadable|TrackStartError|in use/i.test(rawMsg)) {
            friendly = 'الكاميرا مستخدمة حالياً من قِبل تطبيق آخر. أغلقه ثم أعد المحاولة.';
          }
          setCameraError(friendly);
          setCameraStatus('error');
          return;
        }
      }

      if (!mountedRef.current || runToken !== restartCounterRef.current) {
        await safeStopScanner();
        return;
      }

      setCameraStatus('active');

      // Check torch capability cleanly
      try {
        const capabilities = scanner.getRunningTrackCapabilities() as MediaTrackCapabilities & {
          torch?: boolean;
        };
        if (capabilities && capabilities.torch) {
          setTorchSupported(true);
        }
      } catch {
        setTorchSupported(false);
      }
    },
    [activeCameraIdx, cameras, handleDecodedValue, readerElementId, safeStopScanner]
  );

  // Start on mount and clean up strictly on unmount
  useEffect(() => {
    mountedRef.current = true;
    const timer = setTimeout(() => {
      void startCamera();
    }, 60);

    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        void safeStopScanner().finally(() => {
          onCloseRef.current();
        });
      }
    };
    window.addEventListener('keydown', handleEsc);

    return () => {
      clearTimeout(timer);
      mountedRef.current = false;
      window.removeEventListener('keydown', handleEsc);
      void safeStopScanner();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSwitchCamera = async () => {
    if (cameras.length < 2) return;
    const nextIdx = (activeCameraIdx + 1) % cameras.length;
    setActiveCameraIdx(nextIdx);
    await startCamera(nextIdx);
  };

  const handleToggleTorch = async () => {
    const inst = scannerRef.current;
    if (!inst || !torchSupported) return;
    const nextState = !torchOn;
    try {
      await inst.applyVideoConstraints({
        advanced: [{ torch: nextState } as MediaTrackConstraintSet],
      });
      setTorchOn(nextState);
    } catch {
      setTorchSupported(false);
    }
  };

  const handleScanImageFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setScanningFile(true);
    setFeedback(null);

    const wasActive = cameraStatus === 'active';
    await safeStopScanner();

    try {
      const { Html5Qrcode, formatsToSupport } = await loadBarcodeEngine();
      const fileScanner = new Html5Qrcode(readerElementId, {
        formatsToSupport,
        verbose: false,
      });
      scannerRef.current = fileScanner;
      const decoded = await fileScanner.scanFile(file, false);
      try {
        fileScanner.clear();
      } catch {
        // ignore
      }
      await handleDecodedValue(decoded, 'file');
      if (mountedRef.current && (continuousRef.current || wasActive)) {
        if (continuousRef.current) {
          void startCamera(activeCameraIdx);
        }
      }
    } catch {
      if (mountedRef.current) {
        if (soundRef.current) playBeep('error');
        setFeedback({
          status: 'error',
          code: '',
          message: 'لم يتم العثور على باركود واضح في الصورة المختارة. جرّب صورة أوضح أو أقرب.',
        });
        if (wasActive) {
          void startCamera(activeCameraIdx);
        }
      }
    } finally {
      if (mountedRef.current) {
        setScanningFile(false);
      }
    }
  };

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = manualCode.trim();
    if (!cleaned) return;
    setManualCode('');
    await handleDecodedValue(cleaned, 'manual');
  };

  const handleClose = async () => {
    await safeStopScanner();
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-[70] bg-slate-950/80 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label={title}
    >
      <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-xl overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-sky-600/20 border border-sky-400/30 flex items-center justify-center shrink-0">
              <Camera className="w-4.5 h-4.5 text-sky-300" />
            </div>
            <div className="min-w-0">
              <h3 className="font-display text-sm sm:text-base font-bold truncate">{title}</h3>
              <p className="text-[11px] text-slate-300 truncate">{subtitle}</p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {scannedCount > 0 && allowContinuous && (
              <span className="px-2 py-1 text-[11px] font-bold bg-emerald-500/20 border border-emerald-400/30 text-emerald-200 rounded-lg font-mono-num">
                +{scannedCount}
              </span>
            )}
            <button
              type="button"
              onClick={() => void handleClose()}
              aria-label="إغلاق الماسح"
              className="p-1.5 text-slate-300 hover:text-white hover:bg-white/10 rounded-lg transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Controls Bar */}
        <div className="px-4 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-1.5">
            {cameras.length > 1 && (
              <button
                type="button"
                onClick={() => void handleSwitchCamera()}
                className="px-2.5 py-1.5 font-medium bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-100 inline-flex items-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>تبديل الكاميرا</span>
              </button>
            )}

            {torchSupported && (
              <button
                type="button"
                onClick={() => void handleToggleTorch()}
                className={`px-2.5 py-1.5 font-medium border rounded-lg inline-flex items-center gap-1.5 ${
                  torchOn
                    ? 'bg-amber-100 border-amber-300 text-amber-900'
                    : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
                }`}
              >
                {torchOn ? (
                  <FlashlightOff className="w-3.5 h-3.5" />
                ) : (
                  <Flashlight className="w-3.5 h-3.5" />
                )}
                <span>{torchOn ? 'إطفاء الكشاف' : 'الكشاف'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setSoundEnabled((s) => !s)}
              title={soundEnabled ? 'كتم صوت المسح' : 'تفعيل صوت المسح'}
              className="px-2.5 py-1.5 font-medium bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-100 inline-flex items-center gap-1.5"
            >
              {soundEnabled ? (
                <Volume2 className="w-3.5 h-3.5 text-sky-700" />
              ) : (
                <VolumeX className="w-3.5 h-3.5 text-slate-400" />
              )}
              <span>{soundEnabled ? 'الصوت' : 'صامت'}</span>
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            {allowContinuous && (
              <button
                type="button"
                onClick={() => setContinuousMode((prev) => !prev)}
                className={`px-2.5 py-1.5 font-semibold border rounded-lg inline-flex items-center gap-1.5 transition-colors ${
                  continuousMode
                    ? 'bg-sky-700 border-sky-700 text-white'
                    : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
                }`}
              >
                <Repeat className="w-3.5 h-3.5" />
                <span>{continuousMode ? 'مسح مستمر: مُفعّل' : 'مسح صنف واحد'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={scanningFile}
              className="px-2.5 py-1.5 font-medium bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-100 inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <ImagePlus className="w-3.5 h-3.5 text-emerald-700" />
              <span>{scanningFile ? 'جارٍ القراءة...' : 'من صورة'}</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={(e) => void handleScanImageFile(e)}
              className="hidden"
            />
          </div>
        </div>

        {/* Camera Viewport */}
        <div className="relative bg-slate-950 min-h-[260px] sm:min-h-[310px] flex items-center justify-center overflow-hidden">
          <div
            id={readerElementId}
            className="w-full [&_video]:w-full [&_video]:object-cover [&_#qr-shaded-region]:!hidden"
          />

          {/* Aiming reticle overlay when active */}
          {cameraStatus === 'active' && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <div className="w-[78%] max-w-[330px] h-[140px] sm:h-[165px] relative">
                <span className="absolute top-0 right-0 w-6 h-6 border-t-4 border-r-4 border-sky-400 rounded-tr-lg" />
                <span className="absolute top-0 left-0 w-6 h-6 border-t-4 border-l-4 border-sky-400 rounded-tl-lg" />
                <span className="absolute bottom-0 right-0 w-6 h-6 border-b-4 border-r-4 border-sky-400 rounded-br-lg" />
                <span className="absolute bottom-0 left-0 w-6 h-6 border-b-4 border-l-4 border-sky-400 rounded-bl-lg" />
                <div className="absolute inset-x-3 top-1/2 -translate-y-1/2 h-0.5 bg-sky-400/90 shadow-[0_0_12px_rgba(56,189,248,0.95)] animate-pulse" />
              </div>
            </div>
          )}

          {/* Starting state */}
          {cameraStatus === 'starting' && (
            <div className="absolute inset-0 bg-slate-950/90 flex flex-col items-center justify-center gap-3 text-white p-6 text-center">
              <div className="w-10 h-10 rounded-full border-2 border-sky-400 border-t-transparent animate-spin" />
              <div className="text-xs font-medium text-slate-200">جارٍ تشغيل الكاميرا...</div>
            </div>
          )}

          {/* Error state */}
          {cameraStatus === 'error' && (
            <div className="absolute inset-0 bg-slate-950/95 flex flex-col items-center justify-center gap-3 text-center p-6">
              <div className="w-12 h-12 rounded-2xl bg-amber-500/15 border border-amber-400/30 flex items-center justify-center">
                <AlertTriangle className="w-6 h-6 text-amber-400" />
              </div>
              <p className="text-xs sm:text-sm text-slate-100 max-w-md leading-relaxed">
                {cameraError}
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2 mt-1">
                <button
                  type="button"
                  onClick={() => void startCamera()}
                  className="px-3.5 py-2 text-xs font-semibold bg-sky-600 hover:bg-sky-700 text-white rounded-lg inline-flex items-center gap-1.5"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>إعادة تشغيل الكاميرا</span>
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="px-3.5 py-2 text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg inline-flex items-center gap-1.5"
                >
                  <ImagePlus className="w-3.5 h-3.5" />
                  <span>قراءة باركود من صورة</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Live Scan Feedback Banner */}
        {feedback && (
          <div
            className={`px-4 py-3 border-t flex flex-wrap items-center justify-between gap-2 text-xs ${
              feedback.status === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : feedback.status === 'warning'
                ? 'bg-amber-50 border-amber-200 text-amber-950'
                : 'bg-red-50 border-red-200 text-red-900'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              {feedback.status === 'success' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              ) : (
                <AlertTriangle
                  className={`w-4 h-4 shrink-0 ${
                    feedback.status === 'warning' ? 'text-amber-600' : 'text-red-600'
                  }`}
                />
              )}
              <div className="min-w-0">
                <div className="font-semibold">{feedback.message}</div>
                {feedback.code && (
                  <div className="text-[11px] font-mono-num opacity-80" dir="ltr">
                    {feedback.code}
                  </div>
                )}
              </div>
            </div>

            {feedback.actionLabel && feedback.onAction && (
              <button
                type="button"
                onClick={() => {
                  const action = feedback.onAction;
                  void safeStopScanner().finally(() => {
                    action?.();
                  });
                }}
                className="px-3 py-1.5 text-xs font-semibold bg-sky-700 hover:bg-sky-800 text-white rounded-lg whitespace-nowrap"
              >
                {feedback.actionLabel}
              </button>
            )}
          </div>
        )}

        {/* Footer: Manual Entry Toggle & Done Button */}
        <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 space-y-2.5">
          {showManualInput && (
            <form onSubmit={(e) => void handleManualSubmit(e)} className="flex gap-2">
              <div className="relative flex-1">
                <Barcode className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  dir="ltr"
                  autoFocus
                  value={manualCode}
                  onChange={(e) => setManualCode(e.target.value)}
                  placeholder="أدخل الباركود أو رقم IMEI يدوياً..."
                  className="w-full pr-9 pl-3 py-2 text-xs font-mono-num bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-sky-600"
                />
              </div>
              <button
                type="submit"
                disabled={!manualCode.trim()}
                className="px-3.5 py-2 text-xs font-semibold bg-sky-700 text-white rounded-lg hover:bg-sky-800 disabled:opacity-40"
              >
                تطبيق
              </button>
            </form>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <button
              type="button"
              onClick={() => setShowManualInput((prev) => !prev)}
              className="text-slate-600 hover:text-slate-900 font-medium inline-flex items-center gap-1.5"
            >
              <Keyboard className="w-3.5 h-3.5" />
              <span>{showManualInput ? 'إخفاء الإدخال اليدوي' : 'إدخال الرمز يدوياً'}</span>
            </button>

            <div className="flex items-center gap-2">
              <span className="text-[11px] text-slate-500 hidden sm:inline">
                يدعم EAN-13 · Code-128 · IMEI · QR
              </span>
              <button
                type="button"
                onClick={() => void handleClose()}
                className="px-4 py-1.5 text-xs font-semibold bg-slate-900 text-white rounded-lg hover:bg-slate-800"
              >
                {continuousMode && scannedCount > 0 ? `إنهاء (${scannedCount})` : 'إغلاق'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
