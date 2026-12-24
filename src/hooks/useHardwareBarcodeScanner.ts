import { useEffect, useRef } from 'react';

const ARABIC_DIGIT_MAP: Record<string, string> = {
  '٠': '0',
  '١': '1',
  '٢': '2',
  '٣': '3',
  '٤': '4',
  '٥': '5',
  '٦': '6',
  '٧': '7',
  '٨': '8',
  '٩': '9',
  '۰': '0',
  '۱': '1',
  '۲': '2',
  '۳': '3',
  '۴': '4',
  '۵': '5',
  '۶': '6',
  '۷': '7',
  '۸': '8',
  '۹': '9',
};

/**
 * Normalizes barcode strings scanned while Windows/Android keyboard is in Arabic layout
 * into clean ASCII digits/characters.
 */
export function normalizeScannedBarcode(raw: string): string {
  return raw
    .replace(/[٠-٩۰-۹]/g, (ch) => ARABIC_DIGIT_MAP[ch] ?? ch)
    .replace(/[\r\n\t]+/g, '')
    .trim();
}

/**
 * Maps physical USB HID KeyboardEvent.code to its ASCII barcode character so
 * physical barcode scanners work 100% accurately even when Windows keyboard is set to Arabic.
 */
function physicalKeyToBarcodeChar(e: KeyboardEvent): string | null {
  const code = e.code || '';
  if (code.startsWith('Digit') && code.length === 6) {
    const d = code[5];
    if (d >= '0' && d <= '9' && !e.shiftKey) return d;
  }
  if (code.startsWith('Numpad') && code.length === 7) {
    const d = code[6];
    if (d >= '0' && d <= '9') return d;
  }
  if (code.startsWith('Key') && code.length === 4) {
    const letter = code[3];
    if (letter >= 'A' && letter <= 'Z') {
      return e.shiftKey ? letter : letter.toLowerCase();
    }
  }
  if (code === 'Minus' || code === 'NumpadSubtract') return e.shiftKey ? '_' : '-';
  if (code === 'Period' || code === 'NumpadDecimal') return '.';
  if (code === 'Slash' || code === 'NumpadDivide') return '/';
  if (code === 'Equal') return e.shiftKey ? '+' : '=';
  if (code === 'Space') return ' ';

  // Fallback to e.key if printable ASCII or Arabic digit
  if (e.key && e.key.length === 1) {
    const mapped = ARABIC_DIGIT_MAP[e.key] ?? e.key;
    if (/^[A-Za-z0-9\-_./+:= ]$/.test(mapped)) {
      return mapped;
    }
  }
  return null;
}

/**
 * Plays a crisp POS barcode scanner beep using Web Audio API (no external audio assets needed).
 */
export function playBarcodeBeep(kind: 'success' | 'warning' | 'error' = 'success'): void {
  if (typeof window === 'undefined') return;
  try {
    const muted = window.localStorage.getItem('amh_barcode_beep_muted') === '1';
    if (muted) return;

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    if (kind === 'success') {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(1760, now);
      gain.gain.setValueAtTime(0.12, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.1);
      window.setTimeout(() => void ctx.close(), 180);
    } else {
      // Double lower beep for not-found / warning
      [0, 0.12].forEach((offset) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(kind === 'error' ? 420 : 620, now + offset);
        gain.gain.setValueAtTime(0.12, now + offset);
        gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.08);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + offset);
        osc.stop(now + offset + 0.09);
      });
      window.setTimeout(() => void ctx.close(), 320);
    }
  } catch {
    // Ignore audio context autoplay restrictions
  }
}

export interface HardwareBarcodeScannerOptions {
  enabled: boolean;
  onScan: (code: string) => void;
  /** Minimum characters for a valid hardware scan burst (default 4). */
  minLength?: number;
  /** Max ms between consecutive keys to qualify as a hardware scanner (default 65ms). */
  maxInterKeyMs?: number;
  /** If true, also intercept rapid scanner bursts even when focus is inside a regular text input (default false). */
  captureInsideInputs?: boolean;
}

/**
 * Global USB / Bluetooth HID Barcode Scanner listener.
 * Works seamlessly even when the user hasn't clicked a barcode input box AND even when Windows keyboard is set to Arabic.
 */
export function useHardwareBarcodeScanner({
  enabled,
  onScan,
  minLength = 4,
  maxInterKeyMs = 68,
  captureInsideInputs = false,
}: HardwareBarcodeScannerOptions): void {
  const onScanRef = useRef(onScan);
  onScanRef.current = onScan;

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;

    let buffer = '';
    let lastKeyTime = 0;
    let firstKeyTime = 0;
    let flushTimer: number | null = null;

    const clearFlushTimer = () => {
      if (flushTimer !== null) {
        window.clearTimeout(flushTimer);
        flushTimer = null;
      }
    };

    const resetBuffer = () => {
      clearFlushTimer();
      buffer = '';
      lastKeyTime = 0;
      firstKeyTime = 0;
    };

    const emitIfValid = () => {
      const cleaned = normalizeScannedBarcode(buffer);
      const elapsed = lastKeyTime - firstKeyTime;
      const avgPerChar = cleaned.length > 1 ? elapsed / (cleaned.length - 1) : 0;
      resetBuffer();
      if (cleaned.length >= minLength && avgPerChar <= maxInterKeyMs) {
        onScanRef.current(cleaned);
        return true;
      }
      return false;
    };

    const isEditableElement = (el: EventTarget | null): boolean => {
      if (!(el instanceof HTMLElement)) return false;
      const tag = el.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
      return el.isContentEditable;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.altKey || e.metaKey) return;

      const target = e.target;
      // Let dedicated barcode inputs handle their own typing/Enter directly
      if (target instanceof HTMLElement && target.dataset.barcodeInput === 'true') {
        resetBuffer();
        return;
      }

      const inEditable = isEditableElement(target);
      if (inEditable && !captureInsideInputs) {
        resetBuffer();
        return;
      }

      const now = performance.now();

      if (e.key === 'Enter' || e.key === 'Tab') {
        if (buffer.length >= minLength && now - lastKeyTime <= maxInterKeyMs * 2) {
          e.preventDefault();
          e.stopPropagation();
          emitIfValid();
        } else {
          resetBuffer();
        }
        return;
      }

      // Ignore pure modifier keys (Shift, CapsLock, etc.)
      if (e.key === 'Shift' || e.key === 'CapsLock' || e.key === 'Control' || e.key === 'Alt') {
        return;
      }

      const ch = physicalKeyToBarcodeChar(e);
      if (!ch) {
        resetBuffer();
        return;
      }

      if (buffer.length > 0 && now - lastKeyTime > maxInterKeyMs) {
        // Previous keystrokes were slow human typing — start fresh burst
        buffer = '';
        firstKeyTime = now;
      }

      if (buffer.length === 0) {
        firstKeyTime = now;
      }

      buffer += ch;
      lastKeyTime = now;

      // Some USB scanners are configured WITHOUT an Enter suffix; auto-flush fast long bursts (>= 8 chars) after 110ms idle
      clearFlushTimer();
      if (!inEditable && buffer.length >= 8) {
        flushTimer = window.setTimeout(() => {
          if (buffer.length >= 8) {
            emitIfValid();
          } else {
            resetBuffer();
          }
        }, 115);
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      clearFlushTimer();
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [enabled, minLength, maxInterKeyMs, captureInsideInputs]);
}
