import { useCallback, useEffect, useMemo, useState } from 'react';
import { Calculator, Check, Copy, Delete, Plus, RotateCcw, X } from 'lucide-react';

export interface VoucherCalculatorTarget {
  label: string;
  initialValue?: number;
  currencySymbol?: string;
  onApply: (result: number, mode: 'replace' | 'add') => void;
}

interface Props {
  target: VoucherCalculatorTarget | null;
  onClose: () => void;
}

/**
 * Safe recursive-descent arithmetic expression evaluator (supports +, -, ×, ÷, %, parentheses, decimals).
 * No eval / Function constructor used.
 */
function evaluateArithmetic(raw: string): number | null {
  const cleaned = raw
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/,/g, '')
    .replace(/\s+/g, '');

  if (!cleaned) return null;
  // Strip trailing operators so live preview stays valid while typing (e.g., "100+")
  const trimmed = cleaned.replace(/[+\-*/.(]+$/, '');
  if (!trimmed) return null;

  let pos = 0;

  const peek = () => trimmed[pos] || '';

  const parseExpression = (): number => {
    let left = parseTerm();
    while (pos < trimmed.length) {
      const ch = peek();
      if (ch === '+') {
        pos++;
        left += parseTerm();
      } else if (ch === '-') {
        pos++;
        left -= parseTerm();
      } else {
        break;
      }
    }
    return left;
  };

  const parseTerm = (): number => {
    let left = parseFactor();
    while (pos < trimmed.length) {
      const ch = peek();
      if (ch === '*') {
        pos++;
        left *= parseFactor();
      } else if (ch === '/') {
        pos++;
        const divisor = parseFactor();
        if (divisor === 0) return NaN;
        left /= divisor;
      } else {
        break;
      }
    }
    return left;
  };

  const parseFactor = (): number => {
    const ch = peek();
    if (ch === '+') {
      pos++;
      return parseFactor();
    }
    if (ch === '-') {
      pos++;
      return -parseFactor();
    }
    if (ch === '(') {
      pos++;
      const val = parseExpression();
      if (peek() === ')') pos++;
      return parsePostfix(val);
    }
    const start = pos;
    let hasDot = false;
    while (pos < trimmed.length) {
      const c = trimmed[pos];
      if (c >= '0' && c <= '9') {
        pos++;
      } else if (c === '.' && !hasDot) {
        hasDot = true;
        pos++;
      } else {
        break;
      }
    }
    if (pos === start) return NaN;
    const num = Number(trimmed.slice(start, pos));
    return parsePostfix(num);
  };

  const parsePostfix = (val: number): number => {
    while (peek() === '%') {
      pos++;
      val = val / 100;
    }
    return val;
  };

  try {
    const res = parseExpression();
    if (pos !== trimmed.length || !Number.isFinite(res)) return null;
    return Math.round(res * 100) / 100;
  } catch {
    return null;
  }
}

function formatCalcNumber(n: number): string {
  return n.toLocaleString('en-US', {
    minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
    maximumFractionDigits: 2,
  });
}

export function VoucherCalculatorModal({ target, onClose }: Props) {
  const [expr, setExpr] = useState('');
  const [history, setHistory] = useState<Array<{ expr: string; result: number }>>([]);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!target) return;
    const init =
      target.initialValue && Number.isFinite(target.initialValue) && target.initialValue > 0
        ? String(target.initialValue)
        : '';
    setExpr(init);
    setCopied(false);
  }, [target]);

  const liveResult = useMemo(() => evaluateArithmetic(expr), [expr]);
  const hasInitial = Boolean(target?.initialValue && target.initialValue > 0);

  const appendToken = useCallback((token: string) => {
    setExpr((prev) => {
      const isOp = ['+', '-', '×', '÷'].includes(token);
      if (isOp) {
        if (!prev) return token === '-' ? '-' : '';
        const last = prev[prev.length - 1];
        if (['+', '-', '×', '÷'].includes(last)) {
          return prev.slice(0, -1) + token;
        }
        return prev + token;
      }
      if (token === '.') {
        const lastSeg = prev.split(/[+\-×÷()]/).pop() || '';
        if (lastSeg.includes('.')) return prev;
        return prev + (lastSeg === '' ? '0.' : '.');
      }
      if (token === '%') {
        if (!prev || ['+', '-', '×', '÷', '('].includes(prev[prev.length - 1])) return prev;
        return prev + '%';
      }
      return prev + token;
    });
  }, []);

  const handleEquals = useCallback(() => {
    const val = evaluateArithmetic(expr);
    if (val === null) return;
    if (/[+\-×÷%]/.test(expr)) {
      setHistory((prev) => [{ expr, result: val }, ...prev].slice(0, 5));
    }
    setExpr(String(val));
  }, [expr]);

  const handleBackspace = useCallback(() => {
    setExpr((prev) => prev.slice(0, -1));
  }, []);

  const handleClear = useCallback(() => {
    setExpr('');
  }, []);

  const handleApply = useCallback(
    (mode: 'replace' | 'add') => {
      if (!target) return;
      const val = evaluateArithmetic(expr);
      if (val === null) return;
      const clean = Math.max(0, Math.round(val * 100) / 100);
      target.onApply(clean, mode);
      onClose();
    },
    [expr, target, onClose]
  );

  // Full physical keyboard support while calculator popup is open
  useEffect(() => {
    if (!target) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      if (e.key >= '0' && e.key <= '9') {
        e.preventDefault();
        e.stopPropagation();
        appendToken(e.key);
        return;
      }
      if (e.key === '.') {
        e.preventDefault();
        e.stopPropagation();
        appendToken('.');
        return;
      }
      if (e.key === '+') {
        e.preventDefault();
        e.stopPropagation();
        appendToken('+');
        return;
      }
      if (e.key === '-') {
        e.preventDefault();
        e.stopPropagation();
        appendToken('-');
        return;
      }
      if (e.key === '*' || e.key.toLowerCase() === 'x') {
        e.preventDefault();
        e.stopPropagation();
        appendToken('×');
        return;
      }
      if (e.key === '/') {
        e.preventDefault();
        e.stopPropagation();
        appendToken('÷');
        return;
      }
      if (e.key === '%') {
        e.preventDefault();
        e.stopPropagation();
        appendToken('%');
        return;
      }
      if (e.key === 'Backspace') {
        e.preventDefault();
        e.stopPropagation();
        handleBackspace();
        return;
      }
      if (e.key === 'Delete' || e.key.toLowerCase() === 'c') {
        e.preventDefault();
        e.stopPropagation();
        handleClear();
        return;
      }
      if (e.key === '=') {
        e.preventDefault();
        e.stopPropagation();
        handleEquals();
        return;
      }
      if (e.key === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        if (e.ctrlKey || e.metaKey || !/[+\-×÷%]/.test(expr)) {
          handleApply('replace');
        } else {
          handleEquals();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [target, expr, appendToken, handleBackspace, handleClear, handleEquals, handleApply, onClose]);

  if (!target) return null;

  const buttons: Array<{
    label: string;
    token?: string;
    action?: () => void;
    tone?: 'num' | 'op' | 'clear' | 'eq';
    span?: number;
  }> = [
    { label: 'C', action: handleClear, tone: 'clear' },
    { label: '⌫', action: handleBackspace, tone: 'clear' },
    { label: '%', token: '%', tone: 'op' },
    { label: '÷', token: '÷', tone: 'op' },
    { label: '7', token: '7', tone: 'num' },
    { label: '8', token: '8', tone: 'num' },
    { label: '9', token: '9', tone: 'num' },
    { label: '×', token: '×', tone: 'op' },
    { label: '4', token: '4', tone: 'num' },
    { label: '5', token: '5', tone: 'num' },
    { label: '6', token: '6', tone: 'num' },
    { label: '-', token: '-', tone: 'op' },
    { label: '1', token: '1', tone: 'num' },
    { label: '2', token: '2', tone: 'num' },
    { label: '3', token: '3', tone: 'num' },
    { label: '+', token: '+', tone: 'op' },
    { label: '00', token: '00', tone: 'num' },
    { label: '0', token: '0', tone: 'num' },
    { label: '.', token: '.', tone: 'num' },
    { label: '=', action: handleEquals, tone: 'eq' },
  ];

  return (
    <div
      data-enter-ignore="true"
      className="fixed inset-0 z-[70] bg-slate-950/55 backdrop-blur-[1px] flex items-center justify-center p-3"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-[340px] bg-white border border-slate-200 rounded-2xl shadow-2xl overflow-hidden">
        {/* Compact Header */}
        <div className="px-4 py-3 bg-slate-900 text-white flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-amber-400/20 border border-amber-400/50 text-amber-300 flex items-center justify-center shrink-0">
              <Calculator className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-extrabold truncate">حاسبة السندات السريعة</div>
              <div className="text-[10px] text-slate-300 truncate">{target.label}</div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق الحاسبة"
            className="p-1 text-slate-300 hover:text-white rounded-lg hover:bg-white/10"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Display Screen */}
        <div className="p-3.5 bg-slate-950 text-white space-y-1.5 border-b border-slate-800">
          <div
            dir="ltr"
            className="min-h-[24px] text-right font-mono-num text-sm text-slate-300 break-all"
          >
            {expr || '0'}
          </div>
          <div className="flex items-baseline justify-between gap-2 pt-1 border-t border-slate-800/80">
            <span className="text-[10px] font-bold text-emerald-400 shrink-0">
              الإجمالي {target.currencySymbol ? `(${target.currencySymbol})` : ''}:
            </span>
            <div
              dir="ltr"
              className="font-mono-num text-2xl font-extrabold text-amber-300 tracking-tight truncate"
            >
              {liveResult !== null ? formatCalcNumber(liveResult) : '0'}
            </div>
          </div>
        </div>

        {/* Recent Calculations Tape (if any) */}
        {history.length > 0 && (
          <div className="px-3 py-1.5 bg-slate-50 border-b border-slate-200 max-h-20 overflow-y-auto space-y-0.5">
            {history.map((item, idx) => (
              <button
                key={`${item.expr}-${idx}`}
                type="button"
                onClick={() => setExpr(String(item.result))}
                className="w-full flex items-center justify-between gap-2 text-[11px] font-mono-num text-slate-600 hover:text-slate-950 py-0.5"
                dir="ltr"
              >
                <span className="truncate opacity-80">{item.expr} =</span>
                <span className="font-bold text-slate-900 shrink-0">
                  {formatCalcNumber(item.result)}
                </span>
              </button>
            ))}
          </div>
        )}

        {/* Keypad */}
        <div className="p-3 grid grid-cols-4 gap-2 bg-slate-50" dir="ltr">
          {buttons.map((btn) => {
            const cls =
              btn.tone === 'clear'
                ? 'bg-rose-50 hover:bg-rose-100 text-rose-700 border-rose-200'
                : btn.tone === 'op'
                ? 'bg-sky-50 hover:bg-sky-100 text-sky-900 border-sky-200'
                : btn.tone === 'eq'
                ? 'bg-amber-400 hover:bg-amber-300 text-slate-950 border-amber-500'
                : 'bg-white hover:bg-slate-100 text-slate-900 border-slate-300';
            return (
              <button
                key={btn.label}
                type="button"
                onClick={() => (btn.action ? btn.action() : btn.token && appendToken(btn.token))}
                className={`h-11 rounded-xl border font-mono-num text-base font-extrabold shadow-2xs active:scale-95 transition-all flex items-center justify-center ${cls}`}
              >
                {btn.label === '⌫' ? <Delete className="w-4 h-4" /> : btn.label}
              </button>
            );
          })}
        </div>

        {/* Apply to Voucher Action Footer */}
        <div className="p-3 bg-white border-t border-slate-200 space-y-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={liveResult === null || liveResult < 0}
              onClick={() => handleApply('replace')}
              className="flex-1 py-2.5 px-3 text-xs font-extrabold bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl shadow-xs inline-flex items-center justify-center gap-1.5 disabled:opacity-40"
            >
              <Check className="w-4 h-4 shrink-0" />
              <span>اعتماد الإجمالي في السند</span>
            </button>

            {hasInitial && (
              <button
                type="button"
                disabled={liveResult === null || liveResult <= 0}
                onClick={() => handleApply('add')}
                title="إضافة الناتج فوق المبلغ الموجود حالياً في السند"
                className="py-2.5 px-2.5 text-[11px] font-bold bg-sky-50 hover:bg-sky-100 text-sky-900 border border-sky-300 rounded-xl inline-flex items-center gap-1 disabled:opacity-40 whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>جمع للسند</span>
              </button>
            )}
          </div>

          <div className="flex items-center justify-between gap-2 text-[10px] text-slate-500">
            <span>يدعم لوحة المفاتيح · Enter للحساب والاعتماد</span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  if (liveResult !== null && navigator.clipboard) {
                    void navigator.clipboard.writeText(String(liveResult));
                    setCopied(true);
                    window.setTimeout(() => setCopied(false), 1500);
                  }
                }}
                className="px-2 py-0.5 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold inline-flex items-center gap-1"
              >
                <Copy className="w-3 h-3" />
                <span>{copied ? 'نُسخ ✓' : 'نسخ'}</span>
              </button>
              <button
                type="button"
                onClick={handleClear}
                className="px-2 py-0.5 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 font-semibold inline-flex items-center gap-1"
              >
                <RotateCcw className="w-3 h-3" />
                <span>تصفير</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
