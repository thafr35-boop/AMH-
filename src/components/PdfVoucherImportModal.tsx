import { useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeftRight,
  Calculator,
  Check,
  CheckCircle2,
  CheckSquare,
  Delete,
  FileSpreadsheet,
  FileText,
  FileUp,
  Link2,
  Link2Off,
  Loader2,
  MessageCircle,
  Plus,
  RefreshCw,
  Sparkles,
  Square,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import {
  Account,
  ALL_CASHBOXES,
  ALL_CURRENCIES,
  CASHBOX_LABELS,
  CashboxType,
  convertBaseToForeign,
  convertToBase,
  CurrencyCode,
  formatMoney,
  getCashboxAccountCode,
  getEffectiveRatesForDate,
  Party,
  todayISO,
  Voucher,
  VoucherLine,
  VoucherType,
  WorkspaceSettings,
} from '../types/amh';
import {
  formatFriendlyPdfFetchError,
  postSmartPdfJson,
} from '../lib/smartPdfAccounts';
import {
  normalizePdfArabicCell,
  parsePdfVouchersDeterministically,
} from '../lib/pdfStatementParser';
import { SearchableSelect } from './SearchableSelect';

export type PdfVoucherImportMode = 'receipt' | 'payment' | 'all';

export interface SmartAccountSuggestion {
  key: string;
  kind: 'party' | 'account';
  partyId: string;
  accountCode: string;
  name: string;
  subtitle: string;
  score: number;
}

export interface ParsedVoucherRow {
  rowId: string;
  selected: boolean;
  voucherType: 'receipt' | 'payment';
  pdfColumn?: 'debit' | 'credit' | 'explicit_receipt' | 'explicit_payment';
  classificationReason?: string;
  date: string;
  dateExtractedFromPdf?: boolean;
  extractedName: string;
  partyId: string;
  partyName: string;
  accountCode: string;
  matchConfidence: 'exact' | 'smart' | 'unmatched';
  matchReason: string;
  amount: number;
  /** عملة الزبون / الحساب */
  currency: CurrencyCode;
  /** عملة الصندوق */
  cashboxCurrency: CurrencyCode;
  cashbox: CashboxType;
  description: string;
  note?: string;
}

interface Props {
  accounts: Account[];
  parties: Party[];
  vouchers?: Voucher[];
  settings: WorkspaceSettings;
  defaultCashbox?: CashboxType;
  defaultCurrency?: CurrencyCode;
  /** الوضع الافتراضي عند الفتح: قبض (مدين) | صرف (دائن) | الكل */
  defaultVoucherTypeFilter?: PdfVoucherImportMode;
  onCreateVoucher: (input: {
    voucherType: VoucherType;
    date: string;
    description: string;
    cashbox: CashboxType;
    currency?: CurrencyCode;
    nativeAmount?: number;
    partyId?: string;
    partyName?: string;
    partyPhone?: string;
    lines: VoucherLine[];
  }) => Promise<Voucher | null>;
  onQuickCreateParty?: (
    input: Omit<Party, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>
  ) => Promise<Party | null>;
  onWhatsAppVoucher?: (voucher: Voucher, autoTriggered?: boolean) => Promise<void> | void;
  onInsertIntoBuilder?: (rows: ParsedVoucherRow[], mode: PdfVoucherImportMode) => void;
  onClose: () => void;
}

interface ExistingVoucherMatch {
  id: string;
  voucherNo: string;
  voucherType: VoucherType;
  date: string;
  amount: number;
  currency: CurrencyCode;
  partyName: string;
  description: string;
  sameParty: boolean;
  sameType: boolean;
}

interface RowDuplicateInfo {
  existingMatches: ExistingVoucherMatch[];
  batchDuplicateCount: number;
}

type PendingDuplicateAction =
  | { kind: 'commit'; rows: ParsedVoucherRow[] }
  | { kind: 'insert'; rows: ParsedVoucherRow[]; mode: PdfVoucherImportMode };

const CASHBOX_ACCOUNT_CODES = new Set([
  '1101',
  '1102',
  '1103',
  '1104',
  '1105',
  '1106',
  '1107',
  '1108',
  '1109',
]);

const GENERIC_FALLBACK_CODES = new Set(['1201', '2101', '5201', '5202']);

const AR_STOP_WORDS = new Set([
  'العميل',
  'عميل',
  'المورد',
  'مورد',
  'الاخ',
  'اخ',
  'الاستاذ',
  'استاذ',
  'الشيخ',
  'الحاج',
  'السيد',
  'محل',
  'محلات',
  'شركه',
  'موسسه',
  'مؤسسه',
  'حواله',
  'تحويل',
  'سند',
  'قبض',
  'صرف',
  'دفعه',
  'سداد',
  'حساب',
  'من',
  'الي',
  'عبر',
  'بواسطه',
  'نقدا',
  'نقد',
  'مبلغ',
  'رقم',
  'ايداع',
  'سحب',
  'وارد',
  'صادر',
  'لصالح',
  'عن',
  'في',
]);

function normAr(s: string): string {
  return (s || '')
    .trim()
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '') // Arabic diacritics & tatweel
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\bعبد\s+/g, 'عبد')
    .replace(/\bابو\s+/g, 'ابو')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokenizeAr(s: string): string[] {
  return normAr(s)
    .split(' ')
    .map((t) => (t.length > 3 && t.startsWith('ال') ? t.slice(2) : t))
    .filter((t) => t.length >= 2 && !AR_STOP_WORDS.has(t));
}

function extractPhoneDigits(s: string): string[] {
  const normalized = (s || '')
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
  const matches = normalized.match(/\d{7,15}/g) || [];
  return matches.map((m) => m.slice(-9));
}

function scoreNameSimilarity(queryRaw: string, targetRaw: string): number {
  const q = normAr(queryRaw);
  const t = normAr(targetRaw);
  if (!q || !t) return 0;
  if (q === t) return 1;
  if (t.includes(q) && q.length >= 4) return 0.9;
  if (q.includes(t) && t.length >= 4) return 0.88;

  const qTokens = tokenizeAr(queryRaw);
  const tTokens = tokenizeAr(targetRaw);
  if (qTokens.length === 0 || tTokens.length === 0) return 0;

  let matchedWeight = 0;
  for (const qt of qTokens) {
    let bestToken = 0;
    for (const tt of tTokens) {
      if (qt === tt) {
        bestToken = 1;
        break;
      }
      if (qt.length >= 3 && tt.length >= 3 && (tt.startsWith(qt) || qt.startsWith(tt))) {
        bestToken = Math.max(bestToken, 0.8);
      } else if (qt.length >= 4 && tt.length >= 4 && (tt.includes(qt) || qt.includes(tt))) {
        bestToken = Math.max(bestToken, 0.65);
      }
    }
    matchedWeight += bestToken;
  }

  const coverageQ = matchedWeight / qTokens.length;
  const coverageT = matchedWeight / tTokens.length;
  const harmonic =
    coverageQ + coverageT > 0 ? (2 * coverageQ * coverageT) / (coverageQ + coverageT) : 0;
  return Number(Math.max(harmonic, Math.min(coverageQ, coverageT) * 0.92).toFixed(3));
}

function normalizeCalcDigits(raw: string): string {
  return raw
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/,/g, '')
    .replace(/\s+/g, '');
}

/**
 * Safe recursive-descent arithmetic parser (+, -, *, /, parentheses) — zero eval().
 */
function evaluateCalcExpression(rawExpr: string): number | null {
  const s = normalizeCalcDigits(rawExpr);
  if (!s || !/^[0-9+\-*/().]+$/.test(s)) return null;
  let pos = 0;

  const parseExpression = (): number => {
    let val = parseTerm();
    while (pos < s.length && (s[pos] === '+' || s[pos] === '-')) {
      const op = s[pos++];
      const rhs = parseTerm();
      val = op === '+' ? val + rhs : val - rhs;
    }
    return val;
  };

  const parseTerm = (): number => {
    let val = parseFactor();
    while (pos < s.length && (s[pos] === '*' || s[pos] === '/')) {
      const op = s[pos++];
      const rhs = parseFactor();
      if (op === '/' && rhs === 0) return Number.NaN;
      val = op === '*' ? val * rhs : val / rhs;
    }
    return val;
  };

  const parseFactor = (): number => {
    if (s[pos] === '+') {
      pos++;
      return parseFactor();
    }
    if (s[pos] === '-') {
      pos++;
      return -parseFactor();
    }
    if (s[pos] === '(') {
      pos++;
      const inner = parseExpression();
      if (s[pos] === ')') pos++;
      return inner;
    }
    const start = pos;
    let seenDot = false;
    while (pos < s.length && ((s[pos] >= '0' && s[pos] <= '9') || (!seenDot && s[pos] === '.'))) {
      if (s[pos] === '.') seenDot = true;
      pos++;
    }
    if (pos === start) return Number.NaN;
    return Number(s.slice(start, pos));
  };

  const result = parseExpression();
  if (pos !== s.length || !Number.isFinite(result)) return null;
  return Number(result.toFixed(2));
}

function MiniAmountCalculator({
  initialAmount,
  onApply,
  onClose,
}: {
  initialAmount: number;
  onApply: (val: number) => void;
  onClose: () => void;
}) {
  const [expr, setExpr] = useState<string>(initialAmount > 0 ? String(initialAmount) : '');

  const liveResult = useMemo(() => evaluateCalcExpression(expr), [expr]);

  const appendToken = (tok: string) => {
    setExpr((prev) => `${prev}${tok}`);
  };

  const handleApply = () => {
    const val = evaluateCalcExpression(expr);
    if (val !== null && val >= 0) {
      onApply(val);
      onClose();
    }
  };

  const keys = [
    ['7', '8', '9', '÷'],
    ['4', '5', '6', '×'],
    ['1', '2', '3', '-'],
    ['0', '.', 'C', '+'],
  ];

  return (
    <div
      className="mt-1.5 p-2.5 rounded-xl bg-[#181A1E] border border-[#D9B23B]/55 shadow-2xl w-56 space-y-2 z-30 text-[#F8F9FA]"
      dir="ltr"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="flex items-center justify-between gap-1.5" dir="rtl">
        <span className="text-[11px] font-bold text-[#F4D87B] inline-flex items-center gap-1">
          <Calculator className="w-3.5 h-3.5 text-[#D9B23B]" />
          حاسبة المبلغ
        </span>
        <button
          type="button"
          onClick={onClose}
          className="p-0.5 rounded text-slate-400 hover:text-white"
          aria-label="إغلاق الحاسبة"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="space-y-1">
        <input
          type="text"
          value={expr}
          onChange={(e) => setExpr(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              handleApply();
            } else if (e.key === 'Escape') {
              onClose();
            }
          }}
          placeholder="مثال: 1500*533"
          className="w-full px-2 py-1.5 rounded-lg border border-[#3A3F4B] font-mono-num text-xs font-bold text-left bg-[#111214] text-white"
        />
        <div className="flex items-center justify-between text-[11px] px-1">
          <span className="text-slate-400">=</span>
          <span className="font-mono-num font-extrabold text-[#F4D87B]">
            {liveResult !== null ? liveResult.toLocaleString('en-US', { maximumFractionDigits: 2 }) : '—'}
          </span>
        </div>
      </div>

      <div className="grid grid-cols-4 gap-1">
        {keys.flat().map((k) => {
          const isOp = k === '÷' || k === '×' || k === '-' || k === '+';
          const isClear = k === 'C';
          return (
            <button
              key={k}
              type="button"
              onClick={() => {
                if (isClear) setExpr('');
                else appendToken(k);
              }}
              className={`h-8 rounded-lg font-mono-num text-xs font-extrabold border transition-colors ${
                isClear
                  ? 'bg-rose-950/60 border-rose-500/40 text-rose-300 hover:bg-rose-900/60'
                  : isOp
                  ? 'bg-[#D9B23B]/15 border-[#D9B23B]/45 text-[#F4D87B] hover:bg-[#D9B23B]/25'
                  : 'bg-[#21242A] border-[#343842] text-white hover:bg-[#2B3038]'
              }`}
            >
              {k}
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-4 gap-1">
        <button
          type="button"
          onClick={() => setExpr((prev) => prev.slice(0, -1))}
          className="h-8 rounded-lg bg-[#21242A] border border-[#343842] text-slate-300 hover:text-white flex items-center justify-center"
          title="مسح رقم"
        >
          <Delete className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          disabled={liveResult === null || liveResult < 0}
          onClick={handleApply}
          className="col-span-3 h-8 rounded-lg btn-gold disabled:opacity-45 font-extrabold text-xs"
          dir="rtl"
        >
          = اعتماد المبلغ
        </button>
      </div>
    </div>
  );
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const str = typeof reader.result === 'string' ? reader.result : '';
      const idx = str.indexOf(',');
      resolve(idx >= 0 ? str.slice(idx + 1) : str);
    };
    reader.onerror = () => reject(new Error('تعذر قراءة الملف المختار.'));
    reader.readAsDataURL(file);
  });
}

async function sniffIsPdfFile(file: File): Promise<boolean> {
  const lower = (file.name || '').toLowerCase();
  if (lower.endsWith('.pdf') || file.type === 'application/pdf') return true;
  try {
    const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
    const sig = String.fromCharCode(...head.slice(0, 5));
    return sig === '%PDF-';
  } catch {
    return false;
  }
}

async function extractTextHelper(file: File): Promise<string> {
  const lower = (file.name || '').toLowerCase();
  if (lower.endsWith('.xlsx') || lower.endsWith('.xls') || lower.endsWith('.csv')) {
    try {
      const XLSX = await import('xlsx');
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const lines: string[] = [];
      wb.SheetNames.forEach((sheetName) => {
        const ws = wb.Sheets[sheetName];
        const rows = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '' });
        for (const r of rows) {
          if (!Array.isArray(r)) continue;
          const joined = r
            .map((c) => String(c ?? '').trim())
            .filter(Boolean)
            .join(' | ');
          if (joined) lines.push(joined);
        }
      });
      return lines.join('\n').slice(0, 48000);
    } catch {
      return '';
    }
  }
  if (lower.endsWith('.txt')) {
    return (await file.text()).slice(0, 48000);
  }
  const isPdf = await sniffIsPdfFile(file);
  if (isPdf) {
    try {
      const buf = await file.arrayBuffer();
      const data = new Uint8Array(buf);
      const pdfjsLib = await import('pdfjs-dist');
      try {
        const workerMod = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
        pdfjsLib.GlobalWorkerOptions.workerSrc = workerMod.default;
      } catch {
        // Ignore worker URL import failure in constrained WebViews
      }
      let pdf;
      try {
        pdf = await pdfjsLib.getDocument({ data }).promise;
      } catch {
        const legacyPdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
        pdf = await legacyPdfjs.getDocument({ data, disableWorker: true } as Parameters<
          typeof legacyPdfjs.getDocument
        >[0]).promise;
      }
      const pageTexts: string[] = [];
      for (let i = 1; i <= Math.min(pdf.numPages, 35); i++) {
        const page = await pdf.getPage(i);
        const content = await page.getTextContent();
        // Group PDF text items by Y-coordinate (real table rows) and merge adjacent X spans into cohesive cells
        type RawSpan = { x: number; width: number; height: number; y: number; str: string };
        const lineBuckets: Array<{ y: number; avgH: number; items: RawSpan[] }> = [];
        for (const rawItem of content.items) {
          if (!('str' in rawItem)) continue;
          const str = normalizePdfArabicCell(String(rawItem.str || '').trim());
          if (!str) continue;
          const tr = Array.isArray((rawItem as { transform?: number[] }).transform)
            ? (rawItem as { transform: number[] }).transform
            : [1, 0, 0, 1, 0, 0];
          const x = Number(tr[4]) || 0;
          const y = Number(tr[5]) || 0;
          const height = Math.abs(Number(tr[3] || (rawItem as { height?: number }).height || 10));
          const width = Math.max(2, Number((rawItem as { width?: number }).width || str.length * (height * 0.48)));
          let bucket = lineBuckets.find(
            (b) => Math.abs(b.y - y) <= Math.max(4, Math.max(b.avgH, height) * 0.5)
          );
          if (!bucket) {
            bucket = { y, avgH: height, items: [] };
            lineBuckets.push(bucket);
          } else {
            bucket.avgH = (bucket.avgH + height) / 2;
          }
          bucket.items.push({ x, width, height, y, str });
        }
        // Sort top-to-bottom (higher PDF Y first), then merge horizontally into cells
        lineBuckets.sort((a, b) => b.y - a.y);
        const formattedLines = lineBuckets
          .map((bucket) => {
            const ltr = [...bucket.items].sort((a, b) => a.x - b.x);
            const groups: RawSpan[][] = [];
            for (const sp of ltr) {
              const lastGroup = groups[groups.length - 1];
              if (!lastGroup) {
                groups.push([sp]);
                continue;
              }
              const prev = lastGroup[lastGroup.length - 1];
              const gap = sp.x - (prev.x + prev.width);
              const colThreshold = Math.max(10, Math.min(sp.height, prev.height) * 1.15);
              if (gap > colThreshold) {
                groups.push([sp]);
              } else {
                lastGroup.push(sp);
              }
            }
            const mergedCells = groups
              .map((grp) => {
                const xCenter = Math.round(
                  (Math.min(...grp.map((g) => g.x)) + Math.max(...grp.map((g) => g.x + g.width))) / 2
                );
                const hasAr = grp.some((g) => /[\u0600-\u06FF]/.test(g.str));
                const joined = hasAr
                  ? [...grp].sort((a, b) => (b.x + b.width / 2) - (a.x + a.width / 2)).map((g) => g.str).join(' ')
                  : [...grp].sort((a, b) => a.x - b.x).map((g) => g.str).join(' ');
                return { x: xCenter, str: normalizePdfArabicCell(joined) };
              })
              .filter((c) => Boolean(c.str));
            mergedCells.sort((a, b) => b.x - a.x);
            return mergedCells.map((it) => `[x=${it.x}] ${it.str}`).join(' | ');
          })
          .filter(Boolean);
        if (formattedLines.length > 0) {
          pageTexts.push(`--- صفحة ${i} (مرتب بالصفوف وإحداثيات الأعمدة من اليمين لليسار) ---\n${formattedLines.join('\n')}`);
        }
      }
      return pageTexts.join('\n').slice(0, 55000);
    } catch {
      return '';
    }
  }
  return '';
}

export function PdfVoucherImportModal({
  accounts,
  parties,
  vouchers = [],
  settings,
  defaultCashbox = 'main',
  defaultCurrency = 'YER',
  defaultVoucherTypeFilter = 'all',
  onCreateVoucher,
  onWhatsAppVoucher,
  onInsertIntoBuilder,
  onClose,
}: Props) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [importMode, setImportMode] = useState<PdfVoucherImportMode>(defaultVoucherTypeFilter);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isDraggingFile, setIsDraggingFile] = useState(false);
  const [pastedText, setPastedText] = useState('');
  const [showPasteBox, setShowPasteBox] = useState(false);
  const [bulkCurrency, setBulkCurrency] = useState<CurrencyCode>(defaultCurrency);
  const [bulkCashbox, setBulkCashbox] = useState<CashboxType>(defaultCashbox);
  const [analyzing, setAnalyzing] = useState(false);
  const [summaryText, setSummaryText] = useState('');
  const [perspectiveNote, setPerspectiveNote] = useState('');
  const [modeSwitchNotice, setModeSwitchNotice] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [rows, setRows] = useState<ParsedVoucherRow[]>([]);
  const [openCalcRowId, setOpenCalcRowId] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const commitLockRef = useRef(false);
  const [importProgress, setImportProgress] = useState<{ done: number; total: number } | null>(
    null
  );
  const [autoSendWhatsapp, setAutoSendWhatsapp] = useState<boolean>(true);
  const [successMsg, setSuccessMsg] = useState('');
  const [pendingDuplicateAction, setPendingDuplicateAction] =
    useState<PendingDuplicateAction | null>(null);

  const leafAccounts = useMemo(
    () => accounts.filter((a) => !a.isGroup).sort((a, b) => a.code.localeCompare(b.code)),
    [accounts]
  );

  const cashboxAccounts = useMemo(
    () => leafAccounts.filter((a) => CASHBOX_ACCOUNT_CODES.has(a.code)),
    [leafAccounts]
  );

  const otherLeafAccounts = useMemo(
    () => leafAccounts.filter((a) => !CASHBOX_ACCOUNT_CODES.has(a.code)),
    [leafAccounts]
  );

  const partyById = useMemo(() => new Map(parties.map((p) => [p.id, p])), [parties]);
  const accountByCode = useMemo(() => new Map(leafAccounts.map((a) => [a.code, a])), [leafAccounts]);

  const searchableLinkOptions = useMemo(
    () => [
      ...parties.map((p) => ({
        value: `party:${p.id}`,
        label: p.name,
        subLabel: p.phone || undefined,
        meta:
          p.partyType === 'supplier'
            ? 'مورد'
            : p.partyType === 'both'
            ? 'عميل ومورد'
            : 'عميل',
        keywords: `${p.name} ${p.phone || ''} عميل مورد`,
      })),
      ...cashboxAccounts.map((a) => ({
        value: `acc:${a.code}`,
        label: a.name,
        subLabel: `صندوق / محفظة (${a.code})`,
        meta: 'تحويل',
        keywords: `${a.name} ${a.code} صندوق محفظة جيب جوالي كريمي فلوسك`,
      })),
      ...otherLeafAccounts
        .filter((a) => a.code !== '1201' && a.code !== '2101')
        .map((a) => ({
          value: `acc:${a.code}`,
          label: a.name,
          subLabel: `حساب (${a.code})`,
          meta: 'حساب',
          keywords: `${a.name} ${a.code}`,
        })),
    ],
    [parties, cashboxAccounts, otherLeafAccounts]
  );

  const searchableCashboxOptions = useMemo(
    () =>
      ALL_CASHBOXES.map((cb) => ({
        value: cb,
        label: CASHBOX_LABELS[cb],
        subLabel: cb === 'main' ? 'ريال يمني فقط' : undefined,
        meta: cb === 'main' ? 'يمني' : 'متعدد',
        keywords: `${CASHBOX_LABELS[cb]} ${getCashboxAccountCode(cb)} صندوق محفظة جيب جوالي كريمي فلوسك صرافة الذيب`,
      })),
    []
  );

  const computeSuggestions = (
    rawText: string,
    extraText = ''
  ): SmartAccountSuggestion[] => {
    const combined = `${rawText || ''} ${extraText || ''}`.trim();
    if (!combined) return [];
    const phoneDigits = extractPhoneDigits(combined);
    const out: SmartAccountSuggestion[] = [];

    for (const p of parties) {
      let score = scoreNameSimilarity(rawText, p.name);
      if (extraText && score < 0.85) {
        score = Math.max(score, scoreNameSimilarity(extraText, p.name) * 0.92);
      }
      if (phoneDigits.length > 0 && p.phone) {
        const pDigits = extractPhoneDigits(p.phone);
        if (pDigits.some((pd) => phoneDigits.some((qd) => pd === qd || pd.endsWith(qd) || qd.endsWith(pd)))) {
          score = Math.max(score, 0.98);
        }
      }
      if (score >= 0.35) {
        out.push({
          key: `party:${p.id}`,
          kind: 'party',
          partyId: p.id,
          accountCode: p.partyType === 'supplier' ? '2101' : '1201',
          name: p.name,
          subtitle:
            p.partyType === 'supplier'
              ? 'مورد مسجل'
              : p.partyType === 'both'
              ? 'عميل ومورد'
              : 'عميل مسجل',
          score,
        });
      }
    }

    for (const a of leafAccounts) {
      if (GENERIC_FALLBACK_CODES.has(a.code)) continue;
      let score = scoreNameSimilarity(rawText, a.name);
      if (extraText && score < 0.85) {
        score = Math.max(score, scoreNameSimilarity(extraText, a.name) * 0.9);
      }
      if (normAr(rawText) === normAr(a.code)) {
        score = 1;
      }
      if (score >= 0.42) {
        out.push({
          key: `acc:${a.code}`,
          kind: 'account',
          partyId: '',
          accountCode: a.code,
          name: a.name,
          subtitle: CASHBOX_ACCOUNT_CODES.has(a.code)
            ? `صندوق / محفظة (${a.code})`
            : `حساب شجرة (${a.code})`,
          score,
        });
      }
    }

    return out.sort((a, b) => b.score - a.score).slice(0, 3);
  };

  const smartMatchRow = (
    rawName: string,
    vType: 'receipt' | 'payment',
    aiPartyId?: string,
    aiAccountCode?: string,
    aiConfidence?: 'exact' | 'smart' | 'unmatched',
    aiReason?: string,
    description?: string
  ): {
    partyId: string;
    partyName: string;
    accountCode: string;
    matchConfidence: 'exact' | 'smart' | 'unmatched';
    matchReason: string;
  } => {
    // 1. Direct AI matched partyId verified in existing parties
    if (aiPartyId && partyById.has(aiPartyId)) {
      const p = partyById.get(aiPartyId)!;
      const validCode =
        aiAccountCode && accountByCode.has(aiAccountCode)
          ? aiAccountCode
          : p.partyType === 'supplier'
          ? '2101'
          : '1201';
      return {
        partyId: p.id,
        partyName: p.name,
        accountCode: validCode,
        matchConfidence: aiConfidence === 'exact' ? 'exact' : 'smart',
        matchReason: aiReason || `ربط ذكي مع ${p.partyType === 'supplier' ? 'المورد' : 'العميل'} المسجل`,
      };
    }

    // 2. Direct AI matched specific chart account (e.g. cashbox transfer or expense account)
    if (
      aiAccountCode &&
      accountByCode.has(aiAccountCode) &&
      !GENERIC_FALLBACK_CODES.has(aiAccountCode)
    ) {
      const acc = accountByCode.get(aiAccountCode)!;
      return {
        partyId: '',
        partyName: acc.name,
        accountCode: acc.code,
        matchConfidence: aiConfidence === 'exact' ? 'exact' : 'smart',
        matchReason:
          aiReason ||
          (CASHBOX_ACCOUNT_CODES.has(acc.code)
            ? `تحويل / ربط بصندوق (${acc.code})`
            : `ربط بحساب شجرة (${acc.code})`),
      };
    }

    // 3. Local Arabic fuzzy smart matching across existing parties & accounts
    const suggestions = computeSuggestions(rawName, description);
    const top = suggestions[0];
    if (top && top.score >= 0.62) {
      return {
        partyId: top.partyId,
        partyName: top.name,
        accountCode: top.accountCode,
        matchConfidence: top.score >= 0.95 ? 'exact' : 'smart',
        matchReason:
          top.score >= 0.95
            ? `مطابقة تامة مع ${top.subtitle}`
            : `ربط ذكي تلقائي (${Math.round(top.score * 100)}%) — ${top.subtitle}`,
      };
    }

    // 4. Unmatched fallback
    const q = normAr(rawName);
    let fallbackCode = vType === 'payment' ? '5201' : '1201';
    if (vType === 'payment' && (q.includes('بيت') || q.includes('منزل'))) {
      fallbackCode = '5211';
    }
    return {
      partyId: '',
      partyName: rawName.trim() || (vType === 'receipt' ? 'عميل' : 'مصروف عام'),
      accountCode:
        aiAccountCode && accountByCode.has(aiAccountCode) ? aiAccountCode : fallbackCode,
      matchConfidence: 'unmatched',
      matchReason: 'لم يُعثر على حساب مطابق — اختر حساباً موجوداً للربط',
    };
  };

  const runSmartAnalysis = async (
    file: File | null,
    rawTextOverride?: string,
    modeOverride?: PdfVoucherImportMode,
    forceRefresh = false
  ) => {
    const activeMode = modeOverride ?? importMode;
    setErrorMsg('');
    setModeSwitchNotice('');
    setSuccessMsg('');
    setAnalyzing(true);
    try {
      let fileBase64 = '';
      let mimeType = 'application/pdf';
      let extractedText = (rawTextOverride ?? pastedText).trim();
      const fileName = file?.name || 'pasted-vouchers.txt';

      if (file) {
        const lower = (file.name || '').toLowerCase();
        const isPdf = await sniffIsPdfFile(file);
        const isBinaryReadable =
          isPdf ||
          lower.endsWith('.pdf') ||
          file.type === 'application/pdf' ||
          file.type.startsWith('image/');
        if (isBinaryReadable) {
          if (file.size > 10 * 1024 * 1024) {
            throw new Error('حجم الملف يتجاوز الحد المسموح (10 ميجابايت).');
          }
          fileBase64 = await readFileAsBase64(file);
          mimeType =
            file.type && file.type !== 'application/octet-stream'
              ? file.type
              : isPdf
              ? 'application/pdf'
              : 'image/jpeg';
        }
        const helperText = await extractTextHelper(file);
        if (helperText) {
          extractedText = helperText;
        }
      }

      if (!fileBase64 && !extractedText) {
        throw new Error('يرجى اختيار ملف PDF أو صورة أو Excel أو لصق نص كشف السندات.');
      }

      const existingPartiesPayload = parties.slice(0, 260).map((p) => ({
        id: p.id,
        name: p.name,
        phone: p.phone || '',
        partyType: p.partyType,
      }));
      const existingAccountsPayload = leafAccounts.slice(0, 150).map((a) => ({
        code: a.code,
        name: a.name,
        type: a.type,
      }));

      const basePayload = {
        mimeType,
        fileName,
        defaultCurrency: bulkCurrency,
        defaultCashbox: bulkCashbox,
        forceRefresh,
        existingParties: existingPartiesPayload,
        existingAccounts: existingAccountsPayload,
      };

      type SmartVoucherPayload = {
        statementType?: string;
        statementPerspectiveNote?: string;
        detectedSummary?: string;
        vouchers?: Array<{
          creditAmount?: number;
          debitAmount?: number;
          voucherType: 'receipt' | 'payment';
          pdfColumn?: 'debit' | 'credit' | 'explicit_receipt' | 'explicit_payment';
          classificationReason?: string;
          date: string;
          extractedName?: string;
          matchedPartyId?: string;
          partyName: string;
          accountCode?: string;
          matchConfidence?: 'exact' | 'smart' | 'unmatched';
          matchReason?: string;
          amount: number;
          currency: CurrencyCode;
          cashboxCurrency?: CurrencyCode;
          cashbox: CashboxType;
          description: string;
        }>;
        error?: string;
      };

      let data: SmartVoucherPayload = {};
      let apiSucceeded = false;
      let lastApiErr = '';

      if (!(typeof navigator !== 'undefined' && !navigator.onLine)) {
        const includeBinary =
          Boolean(fileBase64) &&
          (!file ||
            file.size <= 4.5 * 1024 * 1024 ||
            extractedText.length < 150 ||
            mimeType.startsWith('image/'));
        const apiRes = await postSmartPdfJson<SmartVoucherPayload>({
          apiPath: '/api/smart-pdf-vouchers',
          bodyObj: {
            ...basePayload,
            fileBase64: includeBinary ? fileBase64 : undefined,
            extractedText: extractedText || undefined,
          },
          compactBodyObj:
            extractedText.length >= 25
              ? {
                  ...basePayload,
                  extractedText: extractedText.slice(0, 48000),
                }
              : undefined,
          timeoutMs: 60000,
        });

        if (apiRes.ok && Array.isArray(apiRes.payload.vouchers) && apiRes.payload.vouchers.length > 0) {
          data = apiRes.payload;
          apiSucceeded = true;
        } else if (!apiRes.ok) {
          lastApiErr = apiRes.error;
        }
      }

      if (!apiSucceeded && extractedText) {
        const localDet = parsePdfVouchersDeterministically({
          extractedText,
          fileName,
          defaultCurrency: bulkCurrency,
          defaultCashbox: bulkCashbox,
          existingParties: existingPartiesPayload,
          existingAccounts: existingAccountsPayload,
        });
        if (localDet.vouchers.length > 0 || !lastApiErr) {
          data = {
            statementType: localDet.statementType,
            statementPerspectiveNote: localDet.statementPerspectiveNote,
            detectedSummary: localDet.detectedSummary,
            vouchers: localDet.vouchers.map((v) => ({
              ...v,
              cashbox: (ALL_CASHBOXES.includes(v.cashbox as CashboxType)
                ? v.cashbox
                : bulkCashbox) as CashboxType,
            })),
          };
        } else if (lastApiErr) {
          throw new Error(formatFriendlyPdfFetchError(lastApiErr));
        }
      } else if (!apiSucceeded && lastApiErr) {
        throw new Error(formatFriendlyPdfFetchError(lastApiErr));
      }

      const today = todayISO();
      const mapped: ParsedVoucherRow[] = [];

      (data.vouchers || []).forEach((v, idx) => {
        const cr = Number(v.creditAmount) || 0;
        const dr = Number(v.debitAmount) || 0;
        const vType: 'receipt' | 'payment' =
          cr > 0 && dr === 0
            ? 'receipt'
            : dr > 0 && cr === 0
            ? 'payment'
            : v.pdfColumn === 'credit' || v.pdfColumn === 'explicit_receipt'
            ? 'receipt'
            : v.pdfColumn === 'debit' || v.pdfColumn === 'explicit_payment'
            ? 'payment'
            : v.voucherType === 'payment'
            ? 'payment'
            : 'receipt';

        const rawName = (v.extractedName || v.partyName || '').trim();
        const linked = smartMatchRow(
          rawName || v.partyName,
          vType,
          v.matchedPartyId,
          v.accountCode,
          v.matchConfidence,
          v.matchReason,
          v.description
        );

        const cur: CurrencyCode =
          v.currency === 'SAR' || v.currency === 'USD' || v.currency === 'YER'
            ? v.currency
            : bulkCurrency;
        let cb: CashboxType = ALL_CASHBOXES.includes(v.cashbox) ? v.cashbox : bulkCashbox;
        if (cb === 'main' && cur !== 'YER') {
          cb = 'kuraimi';
        }
        const cbCur: CurrencyCode =
          cb === 'main'
            ? 'YER'
            : v.cashboxCurrency === 'SAR' || v.cashboxCurrency === 'USD' || v.cashboxCurrency === 'YER'
            ? v.cashboxCurrency
            : cur;

        const hasPdfDate = Boolean(v.date && /^\d{4}-\d{2}-\d{2}$/.test(v.date));
        mapped.push({
          rowId: `pv_${Date.now()}_${idx}`,
          selected: true,
          voucherType: vType,
          pdfColumn: v.pdfColumn,
          classificationReason: v.classificationReason || '',
          date: hasPdfDate ? v.date : today,
          dateExtractedFromPdf: hasPdfDate,
          extractedName: rawName || linked.partyName,
          partyId: linked.partyId,
          partyName: linked.partyName,
          accountCode: linked.accountCode,
          matchConfidence: linked.matchConfidence,
          matchReason: linked.matchReason,
          amount: Number(v.amount) || 0,
          currency: cur,
          cashboxCurrency: cbCur,
          cashbox: cb,
          description: v.description || '',
          note: (v.description || '').trim(),
        });
      });

      const foundReceipts = mapped.filter((r) => r.voucherType === 'receipt').length;
      const foundPayments = mapped.filter((r) => r.voucherType === 'payment').length;

      setPerspectiveNote(
        data.statementPerspectiveNote ||
          'خانة الدائن (له / إيداع) ← قبض لحاله · خانة المدين (عليه / سحب) ← صرف لحاله.'
      );
      setSummaryText(
        data.detectedSummary ||
          `تم فصل وتحليل ${mapped.length} حركة بدقة: ${foundReceipts} في خانة الدائن (قبض لحاله) · ${foundPayments} في خانة المدين (صرف لحاله).`
      );
      setRows(mapped);

      // If opened on a specific tab that has 0 entries while the opposite tab has entries, inform clearly
      if (mapped.length === 0) {
        setErrorMsg(
          'لم يتم العثور على سندات أو حركات مالية واضحة في الملف — يمكنك إضافة سطر يدوياً أو لصق النص.'
        );
      } else if (activeMode === 'receipt' && foundReceipts === 0 && foundPayments > 0) {
        setModeSwitchNotice(
          `لا توجد مبالغ في خانة الدائن (القبض) في هذا الملف — توجد ${foundPayments} حركة في خانة المدين (الصرف).`
        );
      } else if (activeMode === 'payment' && foundPayments === 0 && foundReceipts > 0) {
        setModeSwitchNotice(
          `لا توجد مبالغ في خانة المدين (الصرف) في هذا الملف — توجد ${foundReceipts} حركة في خانة الدائن (القبض).`
        );
      }
    } catch (err) {
      setErrorMsg(
        formatFriendlyPdfFetchError(
          err instanceof Error ? err.message : 'تعذر تحليل ملف السندات.'
        )
      );
    } finally {
      setAnalyzing(false);
    }
  };

  const handleFileChange = (file: File | null | undefined) => {
    if (!file) return;
    setSelectedFile(file);
    void runSmartAnalysis(file, undefined, importMode);
  };

  const handleModeSwitch = (nextMode: PdfVoucherImportMode) => {
    if (nextMode === importMode) return;
    setErrorMsg('');
    setModeSwitchNotice('');
    setImportMode(nextMode);
  };

  const handleFlipAllVoucherTypes = () => {
    setErrorMsg('');
    setRows((prev) =>
      prev.map((r) => ({
        ...r,
        voucherType: r.voucherType === 'receipt' ? 'payment' : 'receipt',
        classificationReason: r.classificationReason
          ? `تم العكس يدوياً (كان: ${r.classificationReason})`
          : 'تم عكس النوع يدوياً',
      }))
    );
  };

  const handleAutoRelinkAll = () => {
    setRows((prev) =>
      prev.map((row) => {
        if (row.partyId && partyById.has(row.partyId)) return row;
        const linked = smartMatchRow(
          row.extractedName || row.partyName,
          row.voucherType,
          '',
          row.accountCode,
          undefined,
          undefined,
          row.description
        );
        return {
          ...row,
          partyId: linked.partyId,
          partyName: linked.partyName,
          accountCode: linked.accountCode,
          matchConfidence: linked.matchConfidence,
          matchReason: linked.matchReason,
        };
      })
    );
  };

  const updateRow = (rowId: string, updater: (r: ParsedVoucherRow) => ParsedVoucherRow) => {
    setRows((prev) => prev.map((r) => (r.rowId === rowId ? updater(r) : r)));
  };

  const applyAccountLink = (rowId: string, encodedValue: string) => {
    if (!encodedValue) {
      updateRow(rowId, (r) => ({
        ...r,
        partyId: '',
        matchConfidence: 'unmatched',
        matchReason: 'تم فك الربط — اختر حساباً موجوداً للربط',
      }));
      return;
    }
    if (encodedValue.startsWith('party:')) {
      const pid = encodedValue.slice(6);
      const p = partyById.get(pid);
      if (!p) return;
      updateRow(rowId, (r) => ({
        ...r,
        partyId: p.id,
        partyName: p.name,
        accountCode: p.partyType === 'supplier' ? '2101' : '1201',
        matchConfidence: 'exact',
        matchReason: `مربوط يدوياً بـ ${p.partyType === 'supplier' ? 'المورد' : 'العميل'} المسجل`,
      }));
      return;
    }
    if (encodedValue.startsWith('acc:')) {
      const code = encodedValue.slice(4);
      const acc = accountByCode.get(code);
      if (!acc) return;
      updateRow(rowId, (r) => ({
        ...r,
        partyId: '',
        partyName: acc.name,
        accountCode: acc.code,
        matchConfidence: 'exact',
        matchReason: CASHBOX_ACCOUNT_CODES.has(acc.code)
          ? `تحويل / ربط بصندوق (${acc.code})`
          : `مربوط بحساب شجرة (${acc.code})`,
      }));
    }
  };

  const addEmptyRow = () => {
    const vType: 'receipt' | 'payment' = importMode === 'payment' ? 'payment' : 'receipt';
    const cb: CashboxType =
      bulkCurrency !== 'YER' && bulkCashbox === 'main' ? 'kuraimi' : bulkCashbox;
    setRows((prev) => [
      ...prev,
      {
        rowId: `pv_manual_${Date.now()}`,
        selected: true,
        voucherType: vType,
        date: todayISO(),
        extractedName: '',
        partyId: '',
        partyName: '',
        accountCode: vType === 'receipt' ? '1201' : '5201',
        matchConfidence: 'unmatched',
        matchReason: 'سطر يدوي — اختر الحساب الموجود للربط',
        amount: 0,
        currency: bulkCurrency,
        cashboxCurrency: cb === 'main' ? 'YER' : bulkCurrency,
        cashbox: cb,
        description: '',
        note: '',
      },
    ]);
  };

  const receiptRowsCount = useMemo(
    () => rows.filter((r) => r.voucherType === 'receipt').length,
    [rows]
  );

  const paymentRowsCount = useMemo(
    () => rows.filter((r) => r.voucherType === 'payment').length,
    [rows]
  );

  const visibleRows = useMemo(() => {
    if (importMode === 'receipt') return rows.filter((r) => r.voucherType === 'receipt');
    if (importMode === 'payment') return rows.filter((r) => r.voucherType === 'payment');
    return rows;
  }, [rows, importMode]);

  const selectedRows = useMemo(
    () => visibleRows.filter((r) => r.selected && Number(r.amount) > 0),
    [visibleRows]
  );

  const selectedReceipts = useMemo(
    () => selectedRows.filter((r) => r.voucherType === 'receipt'),
    [selectedRows]
  );

  const selectedPayments = useMemo(
    () => selectedRows.filter((r) => r.voucherType === 'payment'),
    [selectedRows]
  );

  const linkedCount = useMemo(
    () =>
      visibleRows.filter(
        (r) =>
          Boolean(r.partyId) ||
          (r.matchConfidence !== 'unmatched' && !GENERIC_FALLBACK_CODES.has(r.accountCode))
      ).length,
    [visibleRows]
  );

  const totalsByCurrency = useMemo(() => {
    const totals: Record<CurrencyCode, number> = { YER: 0, SAR: 0, USD: 0 };
    for (const r of selectedRows) {
      totals[r.currency] += Number(r.amount) || 0;
    }
    return totals;
  }, [selectedRows]);

  const activeSavedVouchers = useMemo(() => {
    const baseCur = settings.baseCurrency || 'YER';
    return (vouchers || [])
      .filter((v) => v && v.status !== 'reversed')
      .map((v) => {
        const vDate = String(v.date || '').slice(0, 10);
        const vCur: CurrencyCode = v.currency || baseCur;
        let nativeAmt = Number(v.nativeAmount);
        if (!Number.isFinite(nativeAmt) || nativeAmt <= 0) {
          if (vCur === baseCur) {
            nativeAmt = Number(v.totalAmount) || 0;
          } else {
            const matchedLine = (v.lines || []).find(
              (l) => l.currency === vCur && Number(l.nativeAmount) > 0
            );
            if (matchedLine) {
              nativeAmt = Number(matchedLine.nativeAmount) || 0;
            } else {
              const { rates } = getEffectiveRatesForDate(settings, vDate || todayISO());
              nativeAmt = convertBaseToForeign(Number(v.totalAmount) || 0, Number(rates[vCur]) || 1);
            }
          }
        }
        const lineAmounts = (v.lines || [])
          .map((l) => ({
            currency: l.currency || vCur,
            amount: Number(l.nativeAmount) > 0 ? Number(l.nativeAmount) : Math.max(Number(l.debit) || 0, Number(l.credit) || 0),
          }))
          .filter((l) => l.amount > 0);
        return {
          voucher: v,
          date: vDate,
          currency: vCur,
          nativeAmount: Number(nativeAmt.toFixed(2)),
          baseAmount: Number((Number(v.totalAmount) || 0).toFixed(2)),
          lineAmounts,
        };
      })
      .filter((item) => Boolean(item.date) && (item.nativeAmount > 0 || item.baseAmount > 0));
  }, [vouchers, settings]);

  const duplicateMatchByRowId = useMemo(() => {
    const map = new Map<string, RowDuplicateInfo>();
    const baseCur = settings.baseCurrency || 'YER';

    // 1. Pre-count intra-batch same date + same amount occurrences
    const batchCounts = new Map<string, number>();
    for (const r of rows) {
      const rDate = String(r.date || '').slice(0, 10);
      const rAmt = Number((Number(r.amount) || 0).toFixed(2));
      if (!rDate || rAmt <= 0) continue;
      const key = `${rDate}|${rAmt.toFixed(2)}`;
      batchCounts.set(key, (batchCounts.get(key) || 0) + 1);
    }

    for (const r of rows) {
      const rDate = String(r.date || '').slice(0, 10);
      const rAmt = Number((Number(r.amount) || 0).toFixed(2));
      const existingMatches: ExistingVoucherMatch[] = [];

      if (rDate && rAmt > 0) {
        const { rates } = getEffectiveRatesForDate(settings, rDate);
        const rBase =
          r.currency === baseCur
            ? rAmt
            : Number(convertToBase(rAmt, Number(rates[r.currency]) || 1).toFixed(2));
        const rNormParty = normAr(r.partyName || r.extractedName || '');

        for (const item of activeSavedVouchers) {
          if (item.date !== rDate) continue;

          const exactNativeSameCur =
            item.currency === r.currency && Math.abs(item.nativeAmount - rAmt) <= 0.01;
          const exactSameNumeric = Math.abs(item.nativeAmount - rAmt) <= 0.01;
          const exactBaseMatch =
            item.currency === r.currency && Math.abs(item.baseAmount - rBase) <= 0.05;
          const lineMatch = item.lineAmounts.some(
            (la) => la.currency === r.currency && Math.abs(la.amount - rAmt) <= 0.01
          );

          if (exactNativeSameCur || exactSameNumeric || exactBaseMatch || lineMatch) {
            const v = item.voucher;
            const vPartyNorm = normAr(v.partyName || '');
            const sameParty = Boolean(
              (r.partyId && v.partyId && r.partyId === v.partyId) ||
                (rNormParty && vPartyNorm && (rNormParty === vPartyNorm || rNormParty.includes(vPartyNorm) || vPartyNorm.includes(rNormParty)))
            );
            existingMatches.push({
              id: v.id,
              voucherNo: v.voucherNo,
              voucherType: v.voucherType,
              date: item.date,
              amount: item.nativeAmount,
              currency: item.currency,
              partyName: v.partyName || '',
              description: v.description || '',
              sameParty,
              sameType: v.voucherType === r.voucherType,
            });
          }
        }
      }

      const batchKey = rDate && rAmt > 0 ? `${rDate}|${rAmt.toFixed(2)}` : '';
      const batchDuplicateCount = batchKey ? Math.max(0, (batchCounts.get(batchKey) || 1) - 1) : 0;

      if (existingMatches.length > 0 || batchDuplicateCount > 0) {
        existingMatches.sort((a, b) => Number(b.sameParty) - Number(a.sameParty) || Number(b.sameType) - Number(a.sameType));
        map.set(r.rowId, {
          existingMatches,
          batchDuplicateCount,
        });
      }
    }

    return map;
  }, [rows, activeSavedVouchers, settings]);

  const existingDuplicateRows = useMemo(
    () =>
      visibleRows.filter((r) => {
        const info = duplicateMatchByRowId.get(r.rowId);
        return Boolean(info && info.existingMatches.length > 0);
      }),
    [visibleRows, duplicateMatchByRowId]
  );

  const selectedExistingDuplicateRows = useMemo(
    () => existingDuplicateRows.filter((r) => r.selected && Number(r.amount) > 0),
    [existingDuplicateRows]
  );

  const uncheckExistingDuplicates = () => {
    const dupIds = new Set(existingDuplicateRows.map((r) => r.rowId));
    if (dupIds.size === 0) return;
    setRows((prev) =>
      prev.map((r) => (dupIds.has(r.rowId) ? { ...r, selected: false } : r))
    );
  };

  const executeCommitRows = async (rowsToCommit: ParsedVoucherRow[]) => {
    if (rowsToCommit.length === 0 || importing || commitLockRef.current) return;
    commitLockRef.current = true;
    setImporting(true);
    setErrorMsg('');
    setImportProgress({ done: 0, total: rowsToCommit.length });

    let savedCount = 0;
    const baseCur = settings.baseCurrency || 'YER';

    try {
      for (const row of rowsToCommit) {
        const effectiveType: 'receipt' | 'payment' = row.voucherType;
        const cashboxCur: CurrencyCode = row.cashbox === 'main' ? 'YER' : row.cashboxCurrency;
        const effectiveCashbox: CashboxType =
          row.cashbox === 'main' && cashboxCur !== 'YER' ? 'kuraimi' : row.cashbox;
        const cashCode = getCashboxAccountCode(effectiveCashbox);
        const cashName =
          accounts.find((a) => a.code === cashCode)?.name || CASHBOX_LABELS[effectiveCashbox];
        const partyObj =
          (row.partyId ? partyById.get(row.partyId) : undefined) ||
          (row.partyName
            ? parties.find((p) => normAr(p.name) === normAr(row.partyName))
            : undefined);

        const counterCode =
          row.accountCode ||
          (partyObj
            ? partyObj.partyType === 'supplier'
              ? '2101'
              : '1201'
            : effectiveType === 'receipt'
            ? '1201'
            : '5201');
        const counterAcc = accountByCode.get(counterCode);
        const counterName =
          counterAcc?.name ||
          (effectiveType === 'receipt' ? 'ذمم العملاء' : 'مصروفات تشغيلية');

        const { rates } = getEffectiveRatesForDate(settings, row.date || todayISO());
        const customerNativeAmt = Number((Number(row.amount) || 0).toFixed(2));
        const baseVal =
          row.currency === baseCur
            ? customerNativeAmt
            : convertToBase(customerNativeAmt, Number(rates[row.currency]) || 1);

        const cashboxNativeAmt =
          cashboxCur === row.currency
            ? customerNativeAmt
            : cashboxCur === baseCur
            ? Number(baseVal.toFixed(2))
            : Number(convertBaseToForeign(baseVal, Number(rates[cashboxCur]) || 1).toFixed(2));

        const isReceipt = effectiveType === 'receipt';
        const explicitNote = String(row.note || '').trim();
        const autoDesc =
          explicitNote ||
          row.description.trim() ||
          `${isReceipt ? 'سند قبض من' : 'سند صرف لـ'} ${partyObj?.name || row.partyName}`;

        const lines: VoucherLine[] = isReceipt
          ? [
              {
                accountCode: cashCode,
                accountName: cashName,
                debit: baseVal,
                credit: 0,
                currency: cashboxCur,
                nativeAmount: cashboxNativeAmt,
                memo: autoDesc,
                ...(explicitNote ? { note: explicitNote } : {}),
              },
              {
                accountCode: counterCode,
                accountName: counterName,
                debit: 0,
                credit: baseVal,
                currency: row.currency,
                nativeAmount: customerNativeAmt,
                ...(partyObj?.id ? { partyId: partyObj.id } : {}),
                ...(partyObj?.name || row.partyName
                  ? { partyName: partyObj?.name || row.partyName }
                  : {}),
                memo: autoDesc,
                ...(explicitNote ? { note: explicitNote } : {}),
              },
            ]
          : [
              {
                accountCode: counterCode,
                accountName: counterName,
                debit: baseVal,
                credit: 0,
                currency: row.currency,
                nativeAmount: customerNativeAmt,
                ...(partyObj?.id ? { partyId: partyObj.id } : {}),
                ...(partyObj?.name || row.partyName
                  ? { partyName: partyObj?.name || row.partyName }
                  : {}),
                memo: autoDesc,
                ...(explicitNote ? { note: explicitNote } : {}),
              },
              {
                accountCode: cashCode,
                accountName: cashName,
                debit: 0,
                credit: baseVal,
                currency: cashboxCur,
                nativeAmount: cashboxNativeAmt,
                memo: autoDesc,
                ...(explicitNote ? { note: explicitNote } : {}),
              },
            ];

        const created = await onCreateVoucher({
          voucherType: effectiveType,
          date: row.date || todayISO(),
          description: autoDesc,
          cashbox: effectiveCashbox,
          currency: row.currency,
          nativeAmount: customerNativeAmt,
          partyId: partyObj?.id,
          partyName: partyObj?.name || row.partyName || undefined,
          partyPhone: partyObj?.phone,
          lines,
        });

        if (created && autoSendWhatsapp && onWhatsAppVoucher) {
          await Promise.resolve(onWhatsAppVoucher(created, true));
        }

        savedCount += 1;
        setImportProgress({ done: savedCount, total: rowsToCommit.length });
      }

      const committedIds = new Set(rowsToCommit.map((r) => r.rowId));
      const remainingOtherCount = rows.filter((r) => !committedIds.has(r.rowId)).length;
      const waSuffix = autoSendWhatsapp && onWhatsAppVoucher ? ' وإرسال واتساب تلقائياً' : '';

      if (remainingOtherCount > 0 && importMode !== 'all') {
        const nextMode: PdfVoucherImportMode = importMode === 'receipt' ? 'payment' : 'receipt';
        setRows((prev) => prev.filter((r) => !committedIds.has(r.rowId)));
        setImportMode(nextMode);
        setSuccessMsg(
          `تم حفظ وترحيل ${savedCount} ${
            importMode === 'receipt' ? 'سند قبض لحاله' : 'سند صرف لحاله'
          }${waSuffix} بنجاح ✓ — تم نقلك تلقائياً إلى تبويب ${
            nextMode === 'receipt' ? 'القبض لحاله' : 'الصرف لحاله'
          } لاستكمال المتبقي (${remainingOtherCount}).`
        );
      } else {
        setRows((prev) => prev.filter((r) => !committedIds.has(r.rowId)));
        setSuccessMsg(
          `تم حفظ وترحيل ${savedCount} سند مالي${waSuffix} بنجاح في الدفتر والسحابة ✓`
        );
        window.setTimeout(() => {
          onClose();
        }, 1100);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? `تم حفظ ${savedCount} سند ثم توقف بسبب: ${err.message}`
          : 'تعذر حفظ بعض السندات.'
      );
    } finally {
      commitLockRef.current = false;
      setImporting(false);
    }
  };

  const handleCommitAllSelected = () => {
    const rowsToCommit =
      importMode === 'all'
        ? selectedRows
        : selectedRows.filter((r) => r.voucherType === importMode);
    if (rowsToCommit.length === 0 || importing || commitLockRef.current) return;

    const colliding = rowsToCommit.filter((r) => {
      const info = duplicateMatchByRowId.get(r.rowId);
      return Boolean(info && info.existingMatches.length > 0);
    });
    if (colliding.length > 0) {
      setPendingDuplicateAction({ kind: 'commit', rows: rowsToCommit });
      return;
    }
    void executeCommitRows(rowsToCommit);
  };

  const handleInsertRowsWithDuplicateCheck = (
    targetRows: ParsedVoucherRow[],
    mode: PdfVoucherImportMode
  ) => {
    if (!onInsertIntoBuilder || targetRows.length === 0 || importing) return;
    const colliding = targetRows.filter((r) => {
      const info = duplicateMatchByRowId.get(r.rowId);
      return Boolean(info && info.existingMatches.length > 0);
    });
    if (colliding.length > 0) {
      setPendingDuplicateAction({ kind: 'insert', rows: targetRows, mode });
      return;
    }
    onInsertIntoBuilder(targetRows, mode);
    onClose();
  };

  const allSelected = visibleRows.length > 0 && visibleRows.every((r) => r.selected);

  const modeBadgeLabel =
    importMode === 'receipt'
      ? `القبض لحاله · الدائن (${receiptRowsCount})`
      : importMode === 'payment'
      ? `الصرف لحاله · المدين (${paymentRowsCount})`
      : `الكل (${receiptRowsCount} دائن/قبض · ${paymentRowsCount} مدين/صرف)`;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-[2px] flex items-center justify-center p-2 sm:p-4 overflow-y-auto"
      dir="rtl"
    >
      <div className="bg-[#181A1E] text-[#F8F9FA] border border-[#D9B23B]/40 rounded-2xl w-full max-w-6xl max-h-[93dvh] flex flex-col overflow-hidden shadow-2xl">
        {/* Header — Graphite & Metallic Gold */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-[#343842] flex items-center justify-between gap-3 bg-[#14161A]">
          <div className="min-w-0">
            <h2 className="font-display text-sm sm:text-base font-extrabold text-[#F4D87B] flex items-center gap-2 flex-wrap">
              <Sparkles className="w-5 h-5 text-[#D9B23B] shrink-0" />
              <span>الاستيراد والتحليل الذكي للسندات من PDF</span>
              <span
                className={`px-2.5 py-0.5 rounded-md text-[11px] font-extrabold border ${
                  importMode === 'receipt'
                    ? 'bg-emerald-950/60 border-emerald-500/45 text-emerald-300'
                    : importMode === 'payment'
                    ? 'bg-amber-950/60 border-amber-500/45 text-amber-300'
                    : 'bg-[#21242A] border-[#D9B23B]/45 text-[#F4D87B]'
                }`}
              >
                {modeBadgeLabel}
              </span>
            </h2>
            <p className="text-[11px] text-[#B8BEC9] mt-0.5">
              {importMode === 'receipt'
                ? 'استخراج حركات القبض من خانة الدائن (له / إيداع) فقط مع ربط ذكي فوري بالحسابات الموجودة'
                : importMode === 'payment'
                ? 'استخراج حركات الصرف من خانة المدين (عليه / سحب) فقط مع ربط ذكي فوري بالحسابات الموجودة'
                : 'فصل صارم بين خانة الدائن (القبض لحاله) وخانة المدين (الصرف لحاله) دون أي تكرار أو تداخل'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 text-slate-400 hover:text-white hover:bg-[#23262E] rounded-xl shrink-0"
            aria-label="إغلاق"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-3.5 sm:p-5 space-y-3.5 bg-[#111214]">
          {/* Mode Filter Switcher — Strict Separation: القبض لحاله | الصرف لحاله | الكل */}
          <div className="bg-[#181A1E] border border-[#343842] rounded-xl p-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-[11px] font-bold text-[#B8BEC9] ml-1">فصل السندات:</span>
              <button
                type="button"
                disabled={analyzing}
                onClick={() => handleModeSwitch('receipt')}
                className={`px-3 py-1.5 rounded-lg text-xs font-extrabold transition-all border inline-flex items-center gap-1.5 ${
                  importMode === 'receipt'
                    ? 'bg-emerald-600/25 border-emerald-400/70 text-emerald-200 shadow-sm'
                    : 'bg-[#21242A] border-[#343842] text-slate-300 hover:text-white'
                }`}
              >
                <span>القبض لحاله (الدائن)</span>
                {rows.length > 0 && (
                  <span className="px-1.5 py-0.2 rounded bg-emerald-950/80 text-emerald-300 font-mono-num text-[10px]">
                    {receiptRowsCount}
                  </span>
                )}
              </button>
              <button
                type="button"
                disabled={analyzing}
                onClick={() => handleModeSwitch('payment')}
                className={`px-3 py-1.5 rounded-lg text-xs font-extrabold transition-all border inline-flex items-center gap-1.5 ${
                  importMode === 'payment'
                    ? 'bg-amber-600/25 border-amber-400/70 text-amber-200 shadow-sm'
                    : 'bg-[#21242A] border-[#343842] text-slate-300 hover:text-white'
                }`}
              >
                <span>الصرف لحاله (المدين)</span>
                {rows.length > 0 && (
                  <span className="px-1.5 py-0.2 rounded bg-amber-950/80 text-amber-300 font-mono-num text-[10px]">
                    {paymentRowsCount}
                  </span>
                )}
              </button>
              <button
                type="button"
                disabled={analyzing}
                onClick={() => handleModeSwitch('all')}
                className={`px-3 py-1.5 rounded-lg text-xs font-extrabold transition-all border inline-flex items-center gap-1.5 ${
                  importMode === 'all'
                    ? 'bg-[#D9B23B]/20 border-[#D9B23B] text-[#F4D87B]'
                    : 'bg-[#21242A] border-[#343842] text-slate-300 hover:text-white'
                }`}
              >
                <span>الكل</span>
                {rows.length > 0 && (
                  <span className="px-1.5 py-0.2 rounded bg-[#14161A] text-[#F4D87B] font-mono-num text-[10px]">
                    {rows.length}
                  </span>
                )}
              </button>
            </div>

            {rows.length > 0 && (
              <div className="flex items-center gap-1.5 flex-wrap">
                <button
                  type="button"
                  onClick={handleFlipAllVoucherTypes}
                  title="عكس تصنيف القبض والصرف بالكامل إذا كان ترتيب الأعمدة في ملف خاص معكوساً"
                  className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-[#21242A] border border-amber-500/45 text-amber-300 hover:bg-amber-950/40 inline-flex items-center gap-1"
                >
                  <ArrowLeftRight className="w-3.5 h-3.5" />
                  <span>عكس قبض ↔ صرف</span>
                </button>
                <button
                  type="button"
                  onClick={handleAutoRelinkAll}
                  className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-[#D9B23B]/15 border border-[#D9B23B]/45 text-[#F4D87B] hover:bg-[#D9B23B]/25 inline-flex items-center gap-1"
                >
                  <Wand2 className="w-3.5 h-3.5" />
                  <span>ربط ذكي ({linkedCount}/{visibleRows.length})</span>
                </button>
                {(selectedFile || pastedText.trim()) && (
                  <button
                    type="button"
                    disabled={analyzing}
                    onClick={() => void runSmartAnalysis(selectedFile, pastedText, importMode, true)}
                    className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-[#21242A] border border-[#343842] text-slate-200 hover:border-[#D9B23B]/60 inline-flex items-center gap-1"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${analyzing ? 'animate-spin' : ''}`} />
                    <span>إعادة التحليل</span>
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Upload + Defaults Strip */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-stretch">
            <div
              onDragOver={(e) => {
                e.preventDefault();
                e.stopPropagation();
                if (!analyzing) setIsDraggingFile(true);
              }}
              onDragLeave={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setIsDraggingFile(false);
              }}
              onDrop={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setIsDraggingFile(false);
                if (analyzing) return;
                const dropped = e.dataTransfer?.files?.[0];
                if (dropped) handleFileChange(dropped);
              }}
              className={`lg:col-span-7 border-2 border-dashed rounded-xl p-3.5 bg-[#181A1E] flex flex-col sm:flex-row items-center justify-between gap-3 transition-colors ${
                isDraggingFile
                  ? 'border-[#D9B23B] bg-[#D9B23B]/10'
                  : 'border-[#3B404C] hover:border-[#D9B23B]/70'
              }`}
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-[#D9B23B]/15 border border-[#D9B23B]/40 text-[#F4D87B] flex items-center justify-center shrink-0">
                  <FileUp className="w-5 h-5" />
                </div>
                <div className="min-w-0 text-right">
                  <div className="text-xs sm:text-sm font-extrabold text-white truncate">
                    {selectedFile ? selectedFile.name : 'اختر ملف PDF أو صورة كشف أو Excel'}
                  </div>
                  <div className="text-[11px] text-[#A0A7B4] mt-0.5">
                    يدعم كشوفات الصناديق · الكريمي · جوالي · جيب · فلوسك · الصرافة · السندات الورقية
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".pdf,application/pdf,image/*,.xlsx,.xls,.csv,.txt"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = '';
                    handleFileChange(f);
                  }}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={analyzing}
                  onClick={() => fileInputRef.current?.click()}
                  className="px-4 py-2 text-xs font-extrabold btn-gold rounded-xl inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
                >
                  {analyzing ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <FileText className="w-4 h-4" />
                  )}
                  <span>{analyzing ? 'جارٍ التحليل الذكي...' : 'اختيار PDF / صورة'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowPasteBox((v) => !v)}
                  className="px-3 py-2 text-xs font-bold bg-[#21242A] border border-[#343842] text-slate-200 hover:border-[#D9B23B]/50 rounded-xl whitespace-nowrap"
                >
                  لصق نص
                </button>
              </div>
            </div>

            {/* Defaults */}
            <div className="lg:col-span-5 bg-[#181A1E] border border-[#343842] rounded-xl p-3 grid grid-cols-2 gap-2.5 text-xs">
              <div>
                <label className="block font-bold text-[#B8BEC9] mb-1">العملة الافتراضية</label>
                <select
                  value={bulkCurrency}
                  onChange={(e) => setBulkCurrency(e.target.value as CurrencyCode)}
                  className="w-full px-2.5 py-2 border border-[#343842] rounded-lg bg-[#111214] text-white font-bold"
                >
                  {ALL_CURRENCIES.map((c) => (
                    <option key={c} value={c}>
                      {c === 'YER' ? 'ريال يمني (YER)' : c === 'SAR' ? 'ريال سعودي (SAR)' : 'دولار (USD)'}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-bold text-[#B8BEC9] mb-1">
                  {importMode === 'receipt'
                    ? 'الصندوق (تُضاف إليه الفلوس)'
                    : importMode === 'payment'
                    ? 'الصندوق (تُصرف منه الفلوس)'
                    : 'الصندوق الافتراضي'}
                </label>
                <SearchableSelect
                  options={searchableCashboxOptions}
                  value={bulkCashbox}
                  onChange={(val) => {
                    if (val) setBulkCashbox(val as CashboxType);
                  }}
                  placeholder="اختر الصندوق..."
                  searchPlaceholder="ابحث: جيب، جوالي، الصندوق..."
                  advanceOnEnterSelect={false}
                />
              </div>
            </div>
          </div>

          {showPasteBox && (
            <div className="bg-[#181A1E] border border-[#343842] rounded-xl p-3 space-y-2 text-xs">
              <label className="block font-bold text-[#F4D87B]">
                الصق نص كشف الحوالات أو الصندوق ليتم تحليله وربطه بالحسابات الموجودة:
              </label>
              <textarea
                rows={4}
                value={pastedText}
                onChange={(e) => setPastedText(e.target.value)}
                placeholder="مثال: استلام 50,000 ريال يمني من العميل أحمد علي عبر الكريمي..."
                className="w-full px-3 py-2 border border-[#343842] rounded-xl bg-[#111214] text-white"
              />
              <div className="flex justify-end">
                <button
                  type="button"
                  disabled={analyzing || !pastedText.trim()}
                  onClick={() => void runSmartAnalysis(null, pastedText, importMode)}
                  className="px-4 py-2 font-extrabold btn-gold rounded-lg disabled:opacity-50 inline-flex items-center gap-1.5"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>تحليل النص الآن</span>
                </button>
              </div>
            </div>
          )}

          {modeSwitchNotice && (
            <div className="px-4 py-3 rounded-xl bg-amber-950/45 border border-amber-500/45 text-amber-100 text-xs font-semibold flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <AlertTriangle className="w-4 h-4 shrink-0 text-amber-400" />
                <span>{modeSwitchNotice}</span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {importMode === 'receipt' && paymentRowsCount > 0 && (
                  <button
                    type="button"
                    onClick={() => handleModeSwitch('payment')}
                    className="px-2.5 py-1 rounded-lg bg-amber-600/30 border border-amber-400/60 text-amber-200 font-bold hover:bg-amber-600/45"
                  >
                    عرض الصرف لحاله ({paymentRowsCount})
                  </button>
                )}
                {importMode === 'payment' && receiptRowsCount > 0 && (
                  <button
                    type="button"
                    onClick={() => handleModeSwitch('receipt')}
                    className="px-2.5 py-1 rounded-lg bg-emerald-600/30 border border-emerald-400/60 text-emerald-200 font-bold hover:bg-emerald-600/45"
                  >
                    عرض القبض لحاله ({receiptRowsCount})
                  </button>
                )}
                {rows.length > 0 && (
                  <button
                    type="button"
                    onClick={() => handleModeSwitch('all')}
                    className="px-2.5 py-1 rounded-lg bg-[#21242A] border border-[#D9B23B]/50 text-[#F4D87B] font-bold"
                  >
                    عرض الكل ({rows.length})
                  </button>
                )}
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="px-4 py-3 rounded-xl bg-rose-950/50 border border-rose-500/45 text-rose-200 text-xs font-semibold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
              <span>{errorMsg}</span>
            </div>
          )}

          {successMsg && (
            <div className="px-4 py-3 rounded-xl bg-emerald-950/50 border border-emerald-500/45 text-emerald-200 text-xs font-bold flex items-center gap-2">
              <Check className="w-4 h-4 shrink-0 text-emerald-400" />
              <span>{successMsg}</span>
            </div>
          )}

          {existingDuplicateRows.length > 0 && (
            <div className="px-4 py-3 rounded-xl bg-amber-950/55 border border-amber-500/55 text-amber-100 text-xs flex flex-wrap items-center justify-between gap-2.5">
              <div className="flex items-start gap-2 min-w-0">
                <AlertTriangle className="w-4 h-4 shrink-0 text-amber-400 mt-0.5" />
                <div className="space-y-0.5">
                  <div className="font-extrabold text-amber-200">
                    تنبيه تكرار محتمل: {existingDuplicateRows.length} حركة في الملف لها سند مسجل مسبقاً بنفس المبلغ ونفس التاريخ
                  </div>
                  <div className="text-[11px] text-amber-200/85">
                    يرجى مراجعة الشارات التحذيرية باللون البرتقالي داخل الجدول قبل الترحيل لتجنب إدخال عمليات مكررة.
                  </div>
                </div>
              </div>
              {selectedExistingDuplicateRows.length > 0 && (
                <button
                  type="button"
                  onClick={uncheckExistingDuplicates}
                  className="px-3 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/35 border border-amber-400/60 text-amber-100 font-extrabold text-[11px] shrink-0 transition-colors"
                >
                  إلغاء تحديد المسجل مسبقاً ({selectedExistingDuplicateRows.length})
                </button>
              )}
            </div>
          )}

          {(summaryText || rows.length > 0) && (
            <div className="px-4 py-2.5 rounded-xl bg-[#181A1E] border border-[#D9B23B]/40 text-xs flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-0.5 min-w-0">
                <div className="font-bold text-[#F4D87B] flex items-center gap-1.5 flex-wrap">
                  <Sparkles className="w-3.5 h-3.5 shrink-0" />
                  <span>{summaryText || `عدد السندات الجاهزة: ${rows.length}`}</span>
                </div>
                {perspectiveNote && (
                  <div className="text-[11px] text-slate-300 font-medium">
                    قاعدة التدقيق: {perspectiveNote}
                  </div>
                )}
                <div className="text-[11px] text-[#B8BEC9] flex flex-wrap items-center gap-3">
                  <span className="text-emerald-300 font-bold">
                    القبض لحاله: {receiptRowsCount}
                  </span>
                  <span className="text-amber-300 font-bold">
                    · الصرف لحاله: {paymentRowsCount}
                  </span>
                  <span className="text-slate-300 font-semibold">
                    · المربوط في التبويب الحالي: {linkedCount}/{visibleRows.length}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={addEmptyRow}
                className="px-2.5 py-1.5 bg-[#21242A] border border-[#343842] text-[#F4D87B] rounded-lg font-bold hover:border-[#D9B23B]/60 inline-flex items-center gap-1 shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>إضافة سطر يدوي</span>
              </button>
            </div>
          )}

          {/* Focused Vouchers Table with Strict Receipt/Payment Separation & Smart Linking */}
          {visibleRows.length > 0 && (
            <div className="border border-[#343842] rounded-xl overflow-visible bg-[#181A1E]">
              <div className="overflow-x-auto pb-44">
                <table className="w-full text-xs text-right border-collapse">
                  <thead className="bg-[#14161A] text-[#F4D87B] border-b border-[#343842]">
                    <tr>
                      <th className="p-2.5 w-14 text-center">
                        <button
                          type="button"
                          onClick={() => {
                            const visibleIds = new Set(visibleRows.map((v) => v.rowId));
                            setRows((prev) =>
                              prev.map((r) =>
                                visibleIds.has(r.rowId) ? { ...r, selected: !allSelected } : r
                              )
                            );
                          }}
                          title="تحديد / إلغاء تحديد الكل في التبويب الحالي"
                        >
                          {allSelected ? (
                            <CheckSquare className="w-4 h-4 text-[#D9B23B] mx-auto" />
                          ) : (
                            <Square className="w-4 h-4 text-slate-500 mx-auto" />
                          )}
                        </button>
                      </th>
                      <th className="p-2.5 w-36 whitespace-nowrap">التاريخ (قابل للتعديل)</th>
                      <th className="p-2.5 min-w-[260px]">
                        {importMode === 'receipt'
                          ? 'العميل أو الصندوق (يُخصم منه) · بحث وربط'
                          : importMode === 'payment'
                          ? 'العميل / المورد أو الصندوق (يُضاف إليه) · بحث وربط'
                          : 'العميل أو الصندوق · بحث وربط'}
                      </th>
                      <th className="p-2.5 min-w-[165px]">
                        {importMode === 'receipt'
                          ? 'الصندوق (تُضاف إليه الفلوس)'
                          : importMode === 'payment'
                          ? 'الصندوق (تُصرف منه الفلوس)'
                          : 'الصندوق'}
                      </th>
                      <th className="p-2.5 min-w-[175px]">المبلغ + الحاسبة</th>
                      <th className="p-2.5 w-24 whitespace-nowrap">عملة الزبون</th>
                      <th className="p-2.5 w-24 whitespace-nowrap">عملة الصندوق</th>
                      <th className="p-2.5 min-w-[190px]">ملاحظات</th>
                      <th className="p-2.5 w-9"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#2B303A]">
                    {visibleRows.map((row) => {
                      const calcOpen = openCalcRowId === row.rowId;
                      const linkedParty = row.partyId ? partyById.get(row.partyId) : undefined;
                      const linkedSpecificAcc =
                        !linkedParty &&
                        row.accountCode &&
                        !GENERIC_FALLBACK_CODES.has(row.accountCode)
                          ? accountByCode.get(row.accountCode)
                          : undefined;
                      const isLinked = Boolean(linkedParty || linkedSpecificAcc);
                      const encodedLinkVal = linkedParty
                        ? `party:${linkedParty.id}`
                        : linkedSpecificAcc
                        ? `acc:${linkedSpecificAcc.code}`
                        : '';
                      const suggestions = !isLinked
                        ? computeSuggestions(row.extractedName || row.partyName, row.description)
                        : [];
                      const dupInfo = duplicateMatchByRowId.get(row.rowId);
                      const hasExistingDup = Boolean(dupInfo && dupInfo.existingMatches.length > 0);
                      const hasBatchDup = Boolean(dupInfo && dupInfo.batchDuplicateCount > 0);

                      return (
                        <tr
                          key={row.rowId}
                          className={
                            !row.selected
                              ? 'opacity-45 bg-[#14161A] align-top'
                              : hasExistingDup
                              ? 'bg-amber-950/20 hover:bg-amber-950/30 align-top transition-colors'
                              : 'hover:bg-[#1E2128] align-top transition-colors'
                          }
                        >
                          <td className="p-2 text-center space-y-1">
                            <button
                              type="button"
                              onClick={() =>
                                updateRow(row.rowId, (r) => ({ ...r, selected: !r.selected }))
                              }
                            >
                              {row.selected ? (
                                <CheckSquare className="w-4 h-4 text-[#D9B23B] mx-auto" />
                              ) : (
                                <Square className="w-4 h-4 text-slate-500 mx-auto" />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                updateRow(row.rowId, (r) => ({
                                  ...r,
                                  voucherType: r.voucherType === 'receipt' ? 'payment' : 'receipt',
                                }))
                              }
                              title={
                                row.classificationReason
                                  ? `${row.classificationReason} — اضغط لتبديل السطر بين قبض وصرف`
                                  : 'اضغط لتبديل السطر بين قبض وصرف'
                              }
                              className={`block mx-auto text-[10px] font-extrabold px-1.5 py-0.5 rounded border whitespace-nowrap transition-colors ${
                                row.voucherType === 'receipt'
                                  ? 'bg-emerald-950/75 border-emerald-500/45 text-emerald-300 hover:bg-emerald-900/70'
                                  : 'bg-amber-950/75 border-amber-500/45 text-amber-300 hover:bg-amber-900/70'
                              }`}
                            >
                              {row.voucherType === 'receipt' ? 'دائن ← قبض' : 'مدين ← صرف'}
                            </button>
                          </td>

                          {/* 0.5 تاريخ السند المذكور في PDF (قابل للتعديل لكل سطر على حده) */}
                          <td className="p-2 space-y-1 align-top">
                            <input
                              type="date"
                              value={row.date || todayISO()}
                              onChange={(e) => {
                                const nextDate = e.target.value;
                                updateRow(row.rowId, (r) => ({
                                  ...r,
                                  date: nextDate,
                                }));
                              }}
                              dir="ltr"
                              aria-label="تاريخ السند"
                              className="w-full min-w-[126px] px-2 py-1.5 text-[11px] font-mono-num bg-[#111317] border border-[#343842] focus:border-[#D9B23B] text-slate-100 rounded-lg outline-none [color-scheme:dark]"
                            />
                            <div
                              className={`text-[10px] font-semibold px-1 ${
                                row.dateExtractedFromPdf ? 'text-emerald-400' : 'text-slate-400'
                              }`}
                            >
                              {row.dateExtractedFromPdf ? '✓ مستخرج من PDF' : 'تاريخ افتراضي (قابل للتعديل)'}
                            </div>
                          </td>

                          {/* 1. اسم الحساب + الربط الذكي بحساب موجود */}
                          <td className="p-2 space-y-1.5">
                            <input
                              type="text"
                              list="amh-pdf-voucher-parties"
                              value={row.partyName}
                              onChange={(e) => {
                                const val = e.target.value;
                                const exactParty = parties.find((p) => normAr(p.name) === normAr(val));
                                const exactAcc = !exactParty
                                  ? leafAccounts.find((a) => normAr(a.name) === normAr(val))
                                  : undefined;
                                updateRow(row.rowId, (r) => ({
                                  ...r,
                                  partyName: val,
                                  partyId: exactParty?.id || '',
                                  accountCode: exactParty
                                    ? exactParty.partyType === 'supplier'
                                      ? '2101'
                                      : '1201'
                                    : exactAcc
                                    ? exactAcc.code
                                    : r.voucherType === 'receipt'
                                    ? '1201'
                                    : '5201',
                                  matchConfidence: exactParty || exactAcc ? 'exact' : 'unmatched',
                                  matchReason: exactParty
                                    ? 'مربوط بحساب مسجل'
                                    : exactAcc
                                    ? `مربوط بحساب (${exactAcc.code})`
                                    : 'اختر حساباً موجوداً للربط',
                                }));
                              }}
                              placeholder="اكتب أو اختر اسم الحساب..."
                              className="w-full px-2.5 py-1.5 border border-[#343842] focus:border-[#D9B23B] rounded-lg bg-[#111214] text-white font-bold outline-none"
                            />

                            {/* Smart Link Status + Direct Existing Account Selector */}
                            <div className="flex items-center gap-1.5 flex-wrap">
                              {isLinked ? (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-950/65 border border-emerald-500/40 text-emerald-300 text-[10px] font-bold">
                                  <CheckCircle2 className="w-3 h-3 shrink-0" />
                                  <span>
                                    {linkedParty
                                      ? `مربوط (${linkedParty.partyType === 'supplier' ? 'مورد' : 'عميل'})`
                                      : `مربوط (${linkedSpecificAcc?.code})`}
                                  </span>
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-950/60 border border-amber-500/40 text-amber-300 text-[10px] font-bold">
                                  <Link2Off className="w-3 h-3 shrink-0" />
                                  <span>غير مربوط</span>
                                </span>
                              )}

                              <div className="flex-1 min-w-[170px]">
                                <SearchableSelect
                                  options={searchableLinkOptions}
                                  value={encodedLinkVal}
                                  onChange={(val) => applyAccountLink(row.rowId, val)}
                                  placeholder="ابحث للربط بعميل أو صندوق..."
                                  emptyOptionLabel="بدون ربط"
                                  searchPlaceholder="ابحث باسم العميل، جيب، جوالي، الكريمي..."
                                  advanceOnEnterSelect={false}
                                />
                              </div>
                            </div>

                            {/* Original PDF Text Hint if Renamed During Smart Match */}
                            {row.extractedName &&
                              normAr(row.extractedName) !== normAr(row.partyName) && (
                                <div className="text-[10px] text-[#9CA3AF] truncate">
                                  في PDF: <span className="text-slate-300">{row.extractedName}</span>
                                </div>
                              )}

                            {/* 1-Tap Smart Suggestions for Unmatched Rows */}
                            {!isLinked && suggestions.length > 0 && (
                              <div className="flex items-center gap-1 flex-wrap pt-0.5">
                                <span className="text-[10px] text-[#D9B23B] inline-flex items-center gap-0.5 font-bold">
                                  <Link2 className="w-3 h-3" />
                                  مقترح:
                                </span>
                                {suggestions.slice(0, 2).map((s) => (
                                  <button
                                    key={s.key}
                                    type="button"
                                    onClick={() => applyAccountLink(row.rowId, s.key)}
                                    className="px-1.5 py-0.5 rounded bg-[#D9B23B]/15 hover:bg-[#D9B23B]/30 border border-[#D9B23B]/45 text-[#F4D87B] text-[10px] font-bold transition-colors"
                                  >
                                    {s.name}
                                  </button>
                                ))}
                              </div>
                            )}
                          </td>

                          {/* 2. الصندوق (مع بحث فوري) */}
                          <td className="p-2">
                            <SearchableSelect
                              options={searchableCashboxOptions}
                              value={row.cashbox}
                              onChange={(val) => {
                                if (!val) return;
                                const nextCb = val as CashboxType;
                                updateRow(row.rowId, (r) => ({
                                  ...r,
                                  cashbox: nextCb,
                                  cashboxCurrency: nextCb === 'main' ? 'YER' : r.cashboxCurrency,
                                }));
                              }}
                              placeholder="اختر الصندوق..."
                              searchPlaceholder="ابحث: جيب، جوالي، الكريمي، الصندوق..."
                              advanceOnEnterSelect={false}
                            />
                          </td>

                          {/* 3. المبلغ وبجانبه حاسبة صغيرة */}
                          <td className="p-2">
                            <div className="flex items-center gap-1.5">
                              <input
                                type="number"
                                step="0.01"
                                min={0}
                                dir="ltr"
                                value={row.amount || ''}
                                onChange={(e) =>
                                  updateRow(row.rowId, (r) => ({
                                    ...r,
                                    amount: Number(e.target.value) || 0,
                                  }))
                                }
                                placeholder="0"
                                className="flex-1 min-w-[90px] px-2.5 py-2 border border-[#343842] focus:border-[#D9B23B] rounded-lg bg-[#111214] text-[#F4D87B] font-mono-num tabular-nums font-extrabold text-left outline-none"
                              />
                              <button
                                type="button"
                                onClick={() => setOpenCalcRowId(calcOpen ? null : row.rowId)}
                                className={`h-9 px-2.5 rounded-lg border inline-flex items-center justify-center shrink-0 transition-colors ${
                                  calcOpen
                                    ? 'bg-[#D9B23B] text-[#111214] border-[#D9B23B]'
                                    : 'bg-[#21242A] text-[#F4D87B] border-[#343842] hover:border-[#D9B23B]/60'
                                }`}
                                title="فتح الحاسبة لحساب المبلغ"
                              >
                                <Calculator className="w-4 h-4" />
                              </button>
                            </div>
                            {calcOpen && (
                              <MiniAmountCalculator
                                initialAmount={row.amount}
                                onApply={(val) =>
                                  updateRow(row.rowId, (r) => ({ ...r, amount: val }))
                                }
                                onClose={() => setOpenCalcRowId(null)}
                              />
                            )}
                            {hasExistingDup && dupInfo && (
                              <div className="mt-1.5 space-y-1">
                                {dupInfo.existingMatches.slice(0, 2).map((m) => (
                                  <div
                                    key={m.id}
                                    className="px-2 py-1 rounded-lg bg-amber-950/75 border border-amber-500/55 text-amber-200 text-[10px] leading-snug font-bold flex items-start gap-1"
                                  >
                                    <AlertTriangle className="w-3 h-3 shrink-0 text-amber-400 mt-0.5" />
                                    <span>
                                      يوجد سند بنفس المبلغ والتاريخ: {m.voucherNo} (
                                      {m.voucherType === 'receipt' ? 'قبض' : m.voucherType === 'payment' ? 'صرف' : 'قيد'}
                                      {m.partyName ? ` · ${m.partyName}` : ''}
                                      {m.currency !== row.currency ? ` · ${formatMoney(m.amount, m.currency)}` : ''}
                                      )
                                    </span>
                                  </div>
                                ))}
                              </div>
                            )}
                            {hasBatchDup && dupInfo && (
                              <div className="mt-1 px-2 py-0.5 rounded bg-sky-950/60 border border-sky-500/45 text-sky-200 text-[10px] font-semibold inline-flex items-center gap-1">
                                <AlertCircle className="w-3 h-3 shrink-0 text-sky-400" />
                                <span>
                                  مكرر داخل نفس الملف ({dupInfo.batchDuplicateCount + 1} مرات بنفس التاريخ والمبلغ)
                                </span>
                              </div>
                            )}
                          </td>

                          {/* 4. عملة الزبون */}
                          <td className="p-2">
                            <select
                              value={row.currency}
                              onChange={(e) => {
                                const nextCur = e.target.value as CurrencyCode;
                                updateRow(row.rowId, (r) => ({
                                  ...r,
                                  currency: nextCur,
                                }));
                              }}
                              className="w-full px-2 py-2 border border-[#343842] rounded-lg bg-[#111214] text-white font-bold"
                            >
                              {ALL_CURRENCIES.map((c) => (
                                <option key={c} value={c}>
                                  {c === 'YER' ? 'يمني' : c === 'SAR' ? 'سعودي' : 'دولار'}
                                </option>
                              ))}
                            </select>
                          </td>

                          {/* 5. عملة الصندوق */}
                          <td className="p-2">
                            <select
                              value={row.cashbox === 'main' ? 'YER' : row.cashboxCurrency}
                              disabled={row.cashbox === 'main'}
                              onChange={(e) => {
                                const nextCbCur = e.target.value as CurrencyCode;
                                updateRow(row.rowId, (r) => ({
                                  ...r,
                                  cashboxCurrency: nextCbCur,
                                }));
                              }}
                              className="w-full px-2 py-2 border border-[#343842] rounded-lg bg-[#111214] text-white font-bold disabled:opacity-55"
                            >
                              {ALL_CURRENCIES.map((c) => (
                                <option key={c} value={c}>
                                  {c === 'YER' ? 'يمني' : c === 'SAR' ? 'سعودي' : 'دولار'}
                                </option>
                              ))}
                            </select>
                          </td>

                          {/* 6. ملاحظات السطر */}
                          <td className="p-2">
                            <input
                              type="text"
                              value={row.note ?? ''}
                              onChange={(e) => {
                                const nextNote = e.target.value;
                                updateRow(row.rowId, (r) => ({
                                  ...r,
                                  note: nextNote,
                                }));
                              }}
                              placeholder="اكتب ملاحظة / بيان للسند..."
                              aria-label="ملاحظات السطر"
                              className="w-full min-w-[175px] px-2.5 py-2 border border-[#343842] focus:border-[#D9B23B] rounded-lg bg-[#111214] text-slate-100 text-xs font-medium outline-none placeholder:text-slate-500"
                            />
                          </td>

                          <td className="p-2 text-center">
                            <button
                              type="button"
                              onClick={() =>
                                setRows((prev) => prev.filter((r) => r.rowId !== row.rowId))
                              }
                              className="p-1.5 text-slate-400 hover:text-rose-400 rounded-lg"
                              title="حذف السطر"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <datalist id="amh-pdf-voucher-parties">
                {parties.map((p) => (
                  <option key={p.id} value={p.name} />
                ))}
                {leafAccounts.map((a) => (
                  <option key={a.id} value={a.name} />
                ))}
              </datalist>
            </div>
          )}

          {/* Empty Hint State */}
          {visibleRows.length === 0 && !analyzing && (
            <div className="py-10 text-center text-[#A0A7B4] text-xs space-y-2 border border-[#343842] rounded-xl bg-[#181A1E]">
              <FileSpreadsheet className="w-9 h-9 mx-auto text-[#D9B23B]/70" />
              <div className="font-extrabold text-white text-sm">
                {rows.length > 0
                  ? importMode === 'receipt'
                    ? `لا توجد سندات قبض في هذا الملف (توجد ${paymentRowsCount} سند صرف في تبويب الصرف لحاله)`
                    : `لا توجد سندات صرف في هذا الملف (توجد ${receiptRowsCount} سند قبض في تبويب القبض لحاله)`
                  : importMode === 'receipt'
                  ? 'ارفع ملف PDF لاستخراج سندات القبض لحالها وربطها تلقائياً بحساباتك'
                  : importMode === 'payment'
                  ? 'ارفع ملف PDF لاستخراج سندات الصرف لحالها وربطها تلقائياً بحساباتك'
                  : 'ارفع ملف PDF أو صورة كشف حساب ليتم فصل القبض لحاله والصرف لحاله تلقائياً'}
              </div>
              <p className="max-w-lg mx-auto text-[#9CA3AF]">
                يتحقق التحليل الذكي من عمود الرصيد والأعمدة البصرية ليفصل القبض لحاله والصرف لحاله بدقة، ويطابق الأسماء مع عملائك وصناديقك تلقائياً.
              </p>
              <div className="flex items-center justify-center gap-2 pt-1 flex-wrap">
                {rows.length > 0 && importMode === 'receipt' && paymentRowsCount > 0 && (
                  <button
                    type="button"
                    onClick={() => handleModeSwitch('payment')}
                    className="px-3.5 py-1.5 rounded-lg bg-amber-600/25 border border-amber-400/60 text-amber-200 font-bold"
                  >
                    عرض الصرف لحاله ({paymentRowsCount})
                  </button>
                )}
                {rows.length > 0 && importMode === 'payment' && receiptRowsCount > 0 && (
                  <button
                    type="button"
                    onClick={() => handleModeSwitch('receipt')}
                    className="px-3.5 py-1.5 rounded-lg bg-emerald-600/25 border border-emerald-400/60 text-emerald-200 font-bold"
                  >
                    عرض القبض لحاله ({receiptRowsCount})
                  </button>
                )}
                <button
                  type="button"
                  onClick={addEmptyRow}
                  className="px-3.5 py-1.5 bg-[#21242A] border border-[#343842] text-[#F4D87B] rounded-lg font-bold hover:border-[#D9B23B]/60 inline-flex items-center gap-1"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>إضافة سطر يدوي الآن</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Footer Totals & Separate Receipt / Payment Actions */}
        <div className="px-4 sm:px-5 py-3.5 border-t border-[#343842] bg-[#14161A] flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
            <span className="font-bold text-white">
              المحدد: <span className="font-mono-num tabular-nums text-[#F4D87B]">{selectedRows.length}</span>{' '}
              {importMode === 'receipt'
                ? 'سند قبض لحاله'
                : importMode === 'payment'
                ? 'سند صرف لحاله'
                : `(${selectedReceipts.length} قبض · ${selectedPayments.length} صرف)`}
            </span>
            {ALL_CURRENCIES.some((c) => totalsByCurrency[c] > 0) && (
              <span className="text-emerald-300 font-extrabold font-mono-num tabular-nums">
                الإجمالي:{' '}
                {ALL_CURRENCIES.filter((c) => totalsByCurrency[c] > 0)
                  .map((c) => formatMoney(totalsByCurrency[c], c))
                  .join(' · ')}
              </span>
            )}
            <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-950/60 border border-emerald-500/45 text-emerald-200 text-xs font-bold cursor-pointer select-none">
              <input
                type="checkbox"
                checked={autoSendWhatsapp}
                onChange={(e) => setAutoSendWhatsapp(e.target.checked)}
                className="w-3.5 h-3.5 accent-emerald-500 rounded"
              />
              <MessageCircle className="w-3.5 h-3.5 text-emerald-400" />
              <span>إرسال واتساب تلقائي عند الترحيل</span>
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 text-xs font-bold bg-[#21242A] border border-[#343842] text-slate-300 hover:text-white rounded-xl"
            >
              إلغاء
            </button>
            {onInsertIntoBuilder && importMode !== 'all' && selectedRows.length > 0 && (
              <button
                type="button"
                disabled={importing}
                onClick={() => {
                  const strictRows = selectedRows.filter((r) => r.voucherType === importMode);
                  if (strictRows.length === 0) return;
                  handleInsertRowsWithDuplicateCheck(strictRows, importMode);
                }}
                className="px-4 py-2 text-xs font-extrabold bg-[#21242A] border border-[#D9B23B]/60 text-[#F4D87B] hover:bg-[#D9B23B]/15 rounded-xl disabled:opacity-50"
              >
                {importMode === 'receipt'
                  ? `إدراج القبض لحاله (${selectedRows.length})`
                  : `إدراج الصرف لحاله (${selectedRows.length})`}
              </button>
            )}
            {onInsertIntoBuilder && importMode === 'all' && selectedReceipts.length > 0 && (
              <button
                type="button"
                disabled={importing}
                onClick={() => handleInsertRowsWithDuplicateCheck(selectedReceipts, 'receipt')}
                className="px-3.5 py-2 text-xs font-extrabold bg-emerald-950/60 border border-emerald-500/50 text-emerald-200 hover:bg-emerald-900/60 rounded-xl disabled:opacity-50"
              >
                إدراج القبض لحاله ({selectedReceipts.length})
              </button>
            )}
            {onInsertIntoBuilder && importMode === 'all' && selectedPayments.length > 0 && (
              <button
                type="button"
                disabled={importing}
                onClick={() => handleInsertRowsWithDuplicateCheck(selectedPayments, 'payment')}
                className="px-3.5 py-2 text-xs font-extrabold bg-amber-950/60 border border-amber-500/50 text-amber-200 hover:bg-amber-900/60 rounded-xl disabled:opacity-50"
              >
                إدراج الصرف لحاله ({selectedPayments.length})
              </button>
            )}
            <button
              type="button"
              disabled={selectedRows.length === 0 || importing}
              onClick={handleCommitAllSelected}
              className="px-5 py-2 text-xs font-extrabold btn-gold rounded-xl disabled:opacity-50 inline-flex items-center gap-1.5"
            >
              {importing ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>
                    جارٍ الترحيل ({importProgress?.done || 0}/{importProgress?.total || 0})...
                  </span>
                </>
              ) : (
                <>
                  <Check className="w-4 h-4" />
                  <span>
                    {importMode === 'receipt'
                      ? `ترحيل القبض لحاله (${selectedRows.length})`
                      : importMode === 'payment'
                      ? `ترحيل الصرف لحاله (${selectedRows.length})`
                      : `ترحيل الكل منفصلاً (${selectedReceipts.length} قبض + ${selectedPayments.length} صرف)`}
                  </span>
                </>
              )}
            </button>
          </div>
        </div>
      </div>

      {/* Confirmation Dialog when Selected Rows Match Existing Vouchers by Same Amount + Same Date */}
      {pendingDuplicateAction && (
        <div
          className="fixed inset-0 z-[60] bg-black/80 backdrop-blur-[2px] flex items-center justify-center p-3"
          dir="rtl"
          onClick={() => setPendingDuplicateAction(null)}
        >
          <div
            className="bg-[#181A1E] border border-amber-500/60 rounded-2xl w-full max-w-xl shadow-2xl overflow-hidden text-[#F8F9FA]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-[#343842] bg-amber-950/40 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-extrabold text-amber-200 text-sm">
                <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0" />
                <span>تنبيه: مبالغ مطابقة لسندات مسجلة مسبقاً بنفس التاريخ والمبلغ</span>
              </div>
              <button
                type="button"
                onClick={() => setPendingDuplicateAction(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-3 text-xs max-h-[60dvh] overflow-y-auto">
              <p className="text-slate-200 leading-relaxed">
                بعض السندات المحددة للاستيراد تطابق سندات محفوظة مسبقاً في النظام{' '}
                <strong className="text-amber-300">بنفس المبلغ ونفس التاريخ</strong>. هل تريد تخطي السندات المكررة أم متابعة إضافتها؟
              </p>

              <div className="space-y-2">
                {pendingDuplicateAction.rows
                  .filter((r) => (duplicateMatchByRowId.get(r.rowId)?.existingMatches.length || 0) > 0)
                  .map((r) => {
                    const matches = duplicateMatchByRowId.get(r.rowId)?.existingMatches || [];
                    return (
                      <div
                        key={r.rowId}
                        className="p-2.5 rounded-xl bg-[#111214] border border-amber-500/35 space-y-1"
                      >
                        <div className="flex items-center justify-between gap-2 font-extrabold text-white">
                          <span>{r.partyName || r.extractedName || 'حركة مستوردة'}</span>
                          <span className="font-mono-num text-[#F4D87B]">
                            {formatMoney(r.amount, r.currency)} · {r.date}
                          </span>
                        </div>
                        {matches.slice(0, 2).map((m) => (
                          <div key={m.id} className="text-[11px] text-amber-300">
                            مطابق للسند المسجل: <strong>{m.voucherNo}</strong> (
                            {m.voucherType === 'receipt' ? 'قبض' : m.voucherType === 'payment' ? 'صرف' : 'قيد'}
                            {m.partyName ? ` · ${m.partyName}` : ''} ·{' '}
                            {formatMoney(m.amount, m.currency)} · {m.date})
                          </div>
                        ))}
                      </div>
                    );
                  })}
              </div>
            </div>

            <div className="px-4 py-3 border-t border-[#343842] bg-[#14161A] flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingDuplicateAction(null)}
                className="px-3.5 py-2 text-xs font-bold bg-[#21242A] border border-[#343842] text-slate-300 hover:text-white rounded-xl"
              >
                إلغاء ومراجعة الجدول
              </button>
              {(() => {
                const nonColliding = pendingDuplicateAction.rows.filter(
                  (r) => !(duplicateMatchByRowId.get(r.rowId)?.existingMatches.length)
                );
                if (nonColliding.length === 0) return null;
                return (
                  <button
                    type="button"
                    onClick={() => {
                      const action = pendingDuplicateAction;
                      setPendingDuplicateAction(null);
                      const dupSet = new Set(
                        action.rows
                          .filter((r) => (duplicateMatchByRowId.get(r.rowId)?.existingMatches.length || 0) > 0)
                          .map((r) => r.rowId)
                      );
                      setRows((prev) =>
                        prev.map((r) => (dupSet.has(r.rowId) ? { ...r, selected: false } : r))
                      );
                      if (action.kind === 'commit') {
                        void executeCommitRows(nonColliding);
                      } else if (onInsertIntoBuilder) {
                        onInsertIntoBuilder(nonColliding, action.mode);
                        onClose();
                      }
                    }}
                    className="px-3.5 py-2 text-xs font-extrabold bg-emerald-600/25 border border-emerald-400/60 text-emerald-200 hover:bg-emerald-600/40 rounded-xl"
                  >
                    تخطي المكررات ومتابعة الجديدة فقط ({nonColliding.length})
                  </button>
                );
              })()}
              <button
                type="button"
                onClick={() => {
                  const action = pendingDuplicateAction;
                  setPendingDuplicateAction(null);
                  if (action.kind === 'commit') {
                    void executeCommitRows(action.rows);
                  } else if (onInsertIntoBuilder) {
                    onInsertIntoBuilder(action.rows, action.mode);
                    onClose();
                  }
                }}
                className="px-4 py-2 text-xs font-extrabold bg-amber-500 text-[#111214] hover:bg-amber-400 rounded-xl"
              >
                متابعة الكل رغم التنبيه ({pendingDuplicateAction.rows.length})
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
