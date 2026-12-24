export interface StatementPartyInput {
  id: string;
  name: string;
  phone?: string;
  partyType?: string;
}

export interface StatementAccountInput {
  code: string;
  name: string;
  type?: string;
}

export interface DeterministicParsedVoucher {
  rowOrderIndex: number;
  creditAmount: number;
  debitAmount: number;
  voucherType: 'receipt' | 'payment';
  pdfColumn: 'credit' | 'debit' | 'explicit_receipt' | 'explicit_payment';
  classificationReason: string;
  date: string;
  extractedName: string;
  matchedPartyId: string;
  partyName: string;
  accountCode: string;
  matchConfidence: 'exact' | 'smart' | 'unmatched';
  matchReason: string;
  amount: number;
  currency: 'YER' | 'SAR' | 'USD';
  cashboxCurrency: 'YER' | 'SAR' | 'USD';
  cashbox: string;
  description: string;
}

export interface DeterministicParseResult {
  statementType: string;
  statementPerspectiveNote: string;
  detectedSummary: string;
  receiptCount: number;
  paymentCount: number;
  vouchers: DeterministicParsedVoucher[];
  model: string;
}

const NORMAL_AR_KEYWORDS = new Set([
  'كشف',
  'حساب',
  'خلال',
  'الفترة',
  'الفتره',
  'فترة',
  'من',
  'إلى',
  'الى',
  'تاريخ',
  'التاريخ',
  'بيان',
  'البيان',
  'تفاصيل',
  'التفاصيل',
  'ملاحظات',
  'الملاحظات',
  'مدين',
  'المدين',
  'دائن',
  'الدائن',
  'رصيد',
  'الرصيد',
  'عليه',
  'له',
  'سند',
  'قبض',
  'صرف',
  'قيد',
  'يومي',
  'حوالة',
  'حواله',
  'تحويل',
  'إيداع',
  'ايداع',
  'سحب',
  'وارد',
  'صادر',
  'توريد',
  'دفعة',
  'دفعه',
  'سداد',
  'مقابل',
  'نقدا',
  'نقداً',
  'نقدي',
  'افتتاحي',
  'سابق',
  'نهائي',
  'ختامي',
  'مرحل',
  'إجمالي',
  'اجمالي',
  'الإجمالي',
  'الاجمالي',
  'مجموع',
  'المجموع',
  'ريال',
  'يمني',
  'سعودي',
  'دولار',
  'صندوق',
  'الصندوق',
  'الكريمي',
  'كريمي',
  'جوالي',
  'جيب',
  'فلوسك',
  'بنك',
  'عميل',
  'العميل',
  'مورد',
  'المورد',
  'شركة',
  'شركه',
  'مؤسسة',
  'موسسه',
  'محل',
  'محلات',
  'محمد',
  'أحمد',
  'احمد',
  'علي',
  'عبدالله',
  'عبدالرحمن',
  'صالح',
  'قاسم',
  'سعيد',
  'حسن',
  'حسين',
  'عمر',
  'خالد',
  'ياسر',
  'نبيل',
  'يحيى',
  'ابراهيم',
  'إبراهيم',
]);

const REVERSED_AR_KEYWORDS = new Set(
  Array.from(NORMAL_AR_KEYWORDS).map((w) => Array.from(w).reverse().join(''))
);

/**
 * Converts Arabic Presentation Forms (NFKC), Arabic digits, and un-reverses
 * visual LTR Arabic text extracted by PDF engines when visual glyph order is detected.
 */
export function normalizePdfArabicCell(raw: string, forceReverseArabic?: boolean): string {
  if (!raw) return '';
  const nfkc = raw
    .normalize('NFKC')
    .replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '')
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/٫/g, '.')
    .replace(/٬/g, ',')
    .replace(/\s+/g, ' ')
    .trim();

  if (!/[\u0600-\u06FF]/.test(nfkc)) {
    return nfkc;
  }

  let shouldReverse = Boolean(forceReverseArabic);
  if (forceReverseArabic === undefined) {
    const words = nfkc
      .replace(/[^\u0600-\u06FF\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 2);
    let normalScore = 0;
    let reversedScore = 0;
    for (const w of words) {
      const stripped = w.replace(/[\u064B-\u065F\u0670\u0640]/g, '');
      if (NORMAL_AR_KEYWORDS.has(stripped)) normalScore += 4;
      if (REVERSED_AR_KEYWORDS.has(stripped)) reversedScore += 4;
      if (/^[ةى]/.test(stripped)) reversedScore += 3;
      if (/[ةى]$/.test(stripped)) normalScore += 2;
      if (stripped.length >= 4 && stripped.startsWith('ال')) normalScore += 2;
      if (stripped.length >= 4 && stripped.endsWith('لا') && !stripped.startsWith('ال')) {
        reversedScore += 2;
      }
    }
    shouldReverse = reversedScore > normalScore;
  }

  if (!shouldReverse) {
    return nfkc;
  }

  // Reverse full string, then flip back contiguous Latin/Number/Date tokens so numbers stay LTR
  const reversed = Array.from(nfkc).reverse().join('');
  return reversed
    .replace(/[A-Za-z0-9][A-Za-z0-9.,:/-]*[A-Za-z0-9]|[A-Za-z0-9]+/g, (token) =>
      Array.from(token).reverse().join('')
    )
    .replace(/\s+/g, ' ')
    .trim();
}

export function detectDocumentReversedArabic(rawText: string): boolean {
  if (!rawText) return false;
  const nfkc = rawText
    .slice(0, 12000)
    .normalize('NFKC')
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '');
  const words = nfkc
    .replace(/[^\u0600-\u06FF\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2);
  let normalScore = 0;
  let reversedScore = 0;
  for (const w of words) {
    if (NORMAL_AR_KEYWORDS.has(w)) normalScore += 4;
    if (REVERSED_AR_KEYWORDS.has(w)) reversedScore += 4;
    if (/^[ةى]/.test(w)) reversedScore += 3;
    if (/[ةى]$/.test(w)) normalScore += 2;
    if (w.length >= 4 && w.startsWith('ال')) normalScore += 1.5;
    if (w.length >= 4 && w.endsWith('لا') && !w.startsWith('ال')) reversedScore += 1.5;
  }
  return reversedScore > normalScore + 4;
}

export function normArabicForMatch(s: string): string {
  return (s || '')
    .normalize('NFKC')
    .trim()
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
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

const MATCH_STOP_WORDS = new Set([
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
  'نقدي',
  'مبلغ',
  'رقم',
  'ايداع',
  'سحب',
  'وارد',
  'صادر',
  'لصالح',
  'عن',
  'في',
  'مقابل',
  'توريد',
  'قيد',
  'يومي',
  'له',
  'عليه',
  'دائن',
  'مدين',
]);

function tokenizeArabicName(s: string): string[] {
  return normArabicForMatch(s)
    .split(' ')
    .map((t) => (t.length > 3 && t.startsWith('ال') ? t.slice(2) : t))
    .filter((t) => t.length >= 2 && !MATCH_STOP_WORDS.has(t) && !/^\d+$/.test(t));
}

export function scoreArabicPartySimilarity(queryRaw: string, targetRaw: string): number {
  const q = normArabicForMatch(queryRaw);
  const t = normArabicForMatch(targetRaw);
  if (!q || !t) return 0;
  if (q === t) return 1;
  if (t.includes(q) && q.length >= 4) return 0.9;
  if (q.includes(t) && t.length >= 4) return 0.88;

  const qTokens = tokenizeArabicName(queryRaw);
  const tTokens = tokenizeArabicName(targetRaw);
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

export function normalizePdfDateString(input: unknown): string {
  const raw = String(input || '')
    .normalize('NFKC')
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .trim();
  if (!raw) return '';
  const pad2 = (n: number) => String(n).padStart(2, '0');
  const isValidYmd = (y: number, m: number, d: number) => {
    if (y < 2000 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return false;
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
  };
  const ymd = raw.match(/(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (ymd) {
    const y = Number(ymd[1]);
    const m = Number(ymd[2]);
    const d = Number(ymd[3]);
    if (isValidYmd(y, m, d)) return `${y}-${pad2(m)}-${pad2(d)}`;
  }
  const dmy4 = raw.match(/(\d{1,2})[-/.](\d{1,2})[-/.](20\d{2})/);
  if (dmy4) {
    const a = Number(dmy4[1]);
    const b = Number(dmy4[2]);
    const y = Number(dmy4[3]);
    if (isValidYmd(y, b, a)) return `${y}-${pad2(b)}-${pad2(a)}`;
    if (isValidYmd(y, a, b)) return `${y}-${pad2(a)}-${pad2(b)}`;
  }
  const dmy2 = raw.match(/(?:^|\s)(\d{1,2})[-/.](\d{1,2})[-/.](\d{2})(?!\d)/);
  if (dmy2) {
    const a = Number(dmy2[1]);
    const b = Number(dmy2[2]);
    const y = 2000 + Number(dmy2[3]);
    if (isValidYmd(y, b, a)) return `${y}-${pad2(b)}-${pad2(a)}`;
    if (isValidYmd(y, a, b)) return `${y}-${pad2(a)}-${pad2(b)}`;
  }
  return '';
}

interface PdfCellItem {
  x: number | null;
  text: string;
}

function parseLineCells(rawLine: string, docReversed: boolean): PdfCellItem[] {
  const trimmed = rawLine.trim();
  if (!trimmed || /^---\s*صفحة/i.test(trimmed)) return [];

  if (trimmed.includes('[x=')) {
    const segments = trimmed.split(/\s*\|\s*/);
    const items: PdfCellItem[] = [];
    for (const seg of segments) {
      const m = seg.match(/^\[x=(-?\d+(?:\.\d+)?)\]\s*(.*)$/);
      if (m) {
        const x = Number(m[1]);
        const text = normalizePdfArabicCell(m[2], docReversed ? undefined : false);
        if (text) items.push({ x: Number.isFinite(x) ? x : null, text });
      } else {
        const text = normalizePdfArabicCell(seg, docReversed ? undefined : false);
        if (text) items.push({ x: null, text });
      }
    }
    return items;
  }

  const normalizedLine = normalizePdfArabicCell(trimmed, docReversed ? undefined : false);
  if (normalizedLine.includes('|') || normalizedLine.includes('\t')) {
    return normalizedLine
      .split(/\s*(?:\||\t)\s*/)
      .map((t) => t.trim())
      .filter(Boolean)
      .map((text) => ({ x: null, text }));
  }

  return normalizedLine
    .split(/\s{2,}/)
    .map((t) => t.trim())
    .filter(Boolean)
    .map((text) => ({ x: null, text }));
}

const SUMMARY_OR_HEADER_IGNORE_RE =
  /(الرصيد\s*(الافتتاحي|السابق|الختامي|النهائي|المرحل|المرحّل|أول|اول|الحالي)|رصيد\s*(سابق|افتتاحي|ختامي|نهائي|مرحل|ما\s*قبله|منقول)|الاجمالي|الإجمالي|المجموع|مجموع|إجمالي|اجمالي|عدد\s*الحركات|تاريخ\s*الطباعة|وقت\s*الطباعة|صفحة\s*\d|opening\s*balance|closing\s*balance|brought\s*forward|carried\s*forward|\btotal\b)/i;

const CREDIT_COL_HEADER_RE =
  /^(?:الدائن|دائن|له|إيداع|ايداع|وارد|توريد|المقبوضات|مقبوضات|credit|cr\.?)$/i;
const DEBIT_COL_HEADER_RE =
  /^(?:المدين|مدين|عليه|سحب|صادر|المصروفات|مصروفات|مدفوعات|debit|dr\.?)$/i;
const BALANCE_COL_HEADER_RE = /^(?:الرصيد|رصيد|الرصيد\s*الحالي|الرصيد\s*التراكمي|balance|bal\.?)$/i;
const DATE_COL_HEADER_RE = /^(?:التاريخ|تاريخ|تاريخ\s*الحركة|تاريخ\s*السند|date)$/i;
const DOCNO_COL_HEADER_RE =
  /^(?:م|#|رقم|الرقم|رقم\s*السند|رقم\s*القيد|رقم\s*الحركة|المرجع|رقم\s*المرجع|سند|ref|no\.?)$/i;
const DESC_COL_HEADER_RE =
  /^(?:البيان|بيان|التفاصيل|تفاصيل|الملاحظات|ملاحظات|الشرح|البيان\s*والتفاصيل|الحساب|اسم\s*الحساب|الاسم|description|details|narration)$/i;

function extractCleanPartyNameFromDescription(
  desc: string,
  statementOwnerName: string
): string {
  const cleaned = desc
    .replace(/\b(20\d{2}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]20\d{2})\b/g, ' ')
    .replace(/\b\d{1,2}:\d{2}(?::\d{2})?\b/g, ' ')
    .replace(
      /^(?:سند\s*قبض|سند\s*صرف|قيد\s*يومي|إشعار\s*دائن|إشعار\s*مدين|اشعار\s*دائن|اشعار\s*مدين|حوالة\s*واردة|حوالة\s*صادرة|حواله|تحويل|توريد|إيداع|ايداع|سحب|قبض|صرف|دفعة|دفعه|سداد)\s*/i,
      ''
    )
    .replace(/^(?:رقم|#)\s*\d+\s*[-–—:/|]*\s*/i, '')
    .replace(/^(?:من\s*العميل|من\s*الأخ|من\s*حساب|إلى\s*حساب|الى\s*حساب|لصالح|من|إلى|الى|لـ|عن)\s+/i, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (
    cleaned &&
    cleaned.length >= 3 &&
    !/^(?:نقدا|نقداً|نقدي|نقد|سند|قبض|صرف|قيد|دفعة|دفعه|توريد|سداد|مقابل|بدون\s*بيان|\d+)$/i.test(
      cleaned
    )
  ) {
    // Take first meaningful segment before separators like " - " or " / " if it looks like a name
    const seg = cleaned.split(/\s+(?:[-–—/]|مقابل|عن|بواسطة|عبر|رقم)\s+/)[0]?.trim() || cleaned;
    return seg.slice(0, 75);
  }

  if (statementOwnerName) {
    return statementOwnerName;
  }

  return cleaned || desc.slice(0, 60).trim();
}

export function matchPartyOrAccountDeterministically(
  rawName: string,
  description: string,
  vType: 'receipt' | 'payment',
  parties: StatementPartyInput[],
  accounts: StatementAccountInput[]
): {
  matchedPartyId: string;
  partyName: string;
  accountCode: string;
  matchConfidence: 'exact' | 'smart' | 'unmatched';
  matchReason: string;
} {
  const combined = `${rawName || ''} ${description || ''}`.trim();
  const phoneMatches = (combined.match(/\d{7,15}/g) || []).map((m) => m.slice(-9));

  let bestParty: { party: StatementPartyInput; score: number } | null = null;
  for (const p of parties) {
    if (!p.name) continue;
    let score = scoreArabicPartySimilarity(rawName, p.name);
    if (description && score < 0.88) {
      score = Math.max(score, scoreArabicPartySimilarity(description, p.name) * 0.94);
    }
    if (phoneMatches.length > 0 && p.phone) {
      const pDigits = (p.phone.match(/\d{7,15}/g) || []).map((m) => m.slice(-9));
      if (
        pDigits.some((pd) =>
          phoneMatches.some((qd) => pd === qd || pd.endsWith(qd) || qd.endsWith(pd))
        )
      ) {
        score = Math.max(score, 0.98);
      }
    }
    if (!bestParty || score > bestParty.score) {
      bestParty = { party: p, score };
    }
  }

  if (bestParty && bestParty.score >= 0.62) {
    const p = bestParty.party;
    return {
      matchedPartyId: p.id || '',
      partyName: p.name,
      accountCode: p.partyType === 'supplier' ? '2101' : '1201',
      matchConfidence: bestParty.score >= 0.95 ? 'exact' : 'smart',
      matchReason:
        bestParty.score >= 0.95
          ? `مطابقة تامة مع ${p.partyType === 'supplier' ? 'المورد' : 'العميل'} المسجل`
          : `ربط ذكي تلقائي (${Math.round(bestParty.score * 100)}%)`,
    };
  }

  const genericCodes = new Set(['1201', '2101', '5201', '5202']);
  let bestAcc: { acc: StatementAccountInput; score: number } | null = null;
  for (const a of accounts) {
    if (!a.code || !a.name || genericCodes.has(a.code)) continue;
    let score = scoreArabicPartySimilarity(rawName, a.name);
    if (description && score < 0.85) {
      score = Math.max(score, scoreArabicPartySimilarity(description, a.name) * 0.9);
    }
    if (!bestAcc || score > bestAcc.score) {
      bestAcc = { acc: a, score };
    }
  }

  if (bestAcc && bestAcc.score >= 0.65) {
    return {
      matchedPartyId: '',
      partyName: bestAcc.acc.name,
      accountCode: bestAcc.acc.code,
      matchConfidence: bestAcc.score >= 0.95 ? 'exact' : 'smart',
      matchReason: `ربط ذكي بحساب (${bestAcc.acc.code})`,
    };
  }

  const q = normArabicForMatch(`${rawName} ${description}`);
  let fallbackCode = vType === 'payment' ? '5201' : '1201';
  if (vType === 'payment' && (q.includes('بيت') || q.includes('منزل'))) {
    fallbackCode = '5211';
  }
  return {
    matchedPartyId: '',
    partyName: rawName.trim() || (vType === 'receipt' ? 'عميل' : 'مصروف عام'),
    accountCode: fallbackCode,
    matchConfidence: 'unmatched',
    matchReason: 'لم يُعثر على حساب مطابق — اختر حساباً موجوداً للربط',
  };
}

/**
 * Deterministic Arabic PDF / Excel / Text Statement Parser.
 * Strictly enforces:
 *   - خانة الدائن (له / إيداع / Credit) => سند قبض (receipt) ONLY
 *   - خانة المدين (عليه / سحب / Debit) => سند صرف (payment) ONLY
 */
export function parsePdfVouchersDeterministically(params: {
  extractedText: string;
  fileName: string;
  defaultCurrency: 'YER' | 'SAR' | 'USD';
  defaultCashbox: string;
  existingParties?: StatementPartyInput[];
  existingAccounts?: StatementAccountInput[];
}): DeterministicParseResult {
  const {
    extractedText,
    fileName,
    defaultCurrency,
    defaultCashbox,
    existingParties = [],
    existingAccounts = [],
  } = params;

  const docReversed = detectDocumentReversedArabic(extractedText);
  const rawLines = (extractedText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  // Detect document-level cashbox & currency & statement owner name from top lines + filename
  const headerSample = normalizePdfArabicCell(
    `${fileName}\n${rawLines
      .slice(0, 18)
      .map((l) => l.replace(/\[x=-?\d+(?:\.\d+)?\]\s*/g, ''))
      .join('\n')}`,
    docReversed ? undefined : false
  );

  let inferredCashbox = defaultCashbox;
  if (/عميل\s*جوالي/i.test(headerSample)) inferredCashbox = 'jawali_customer';
  else if (/جوالي|jawali/i.test(headerSample)) inferredCashbox = 'jawali';
  else if (/كريمي|الكريمي|kuraimi/i.test(headerSample)) inferredCashbox = 'kuraimi';
  else if (/جيب|jeeb/i.test(headerSample)) inferredCashbox = 'jeeb';
  else if (/فلوسك|flousak/i.test(headerSample)) inferredCashbox = 'flousak';
  else if (/ون\s*كاش|one\s*cash/i.test(headerSample)) inferredCashbox = 'onecash';
  else if (/أبو\s*عمر|ابو\s*عمر/i.test(headerSample)) inferredCashbox = 'abuomar';
  else if (/الذيب\s*للصراف[هة]|الذيب|dheeb/i.test(headerSample)) inferredCashbox = 'bank';

  let inferredCurrency: 'YER' | 'SAR' | 'USD' = defaultCurrency;
  if (/ريال\s*سعودي|سعودي|\bSAR\b|ر\.س/i.test(headerSample)) inferredCurrency = 'SAR';
  else if (/دولار|\bUSD\b|\$/i.test(headerSample)) inferredCurrency = 'USD';
  else if (/ريال\s*يمني|يمني|\bYER\b|ر\.ي/i.test(headerSample)) inferredCurrency = 'YER';

  // Detect statement owner name (if the PDF is a statement for a specific customer/account)
  let statementOwnerName = '';
  const ownerPatterns = [
    /(?:اسم\s*الحساب|الحساب|العميل|المورد|السيد|الأخ|الاخ)\s*[:\-–]\s*([^\n|]{3,60})/i,
    /كشف\s*حساب\s*[:\-–]?\s*([^\n|]{3,50}?)\s*(?:خلال\s*الفترة|من\s*تاريخ|للفترة|من\s*20\d{2}|$)/i,
  ];
  for (const pat of ownerPatterns) {
    const m = headerSample.match(pat);
    if (m && m[1]) {
      const candidate = m[1]
        .replace(/(?:خلال\s*الفترة|من\s*تاريخ|العملة|الرصيد|تاريخ).*$/i, '')
        .trim();
      if (
        candidate.length >= 3 &&
        !/^(?:خلال|الفترة|من|إلى|الى|الصندوق|الرئيسي|الكريمي|جوالي|جيب|فلوسك|عام|الكل|\d+)/i.test(
          candidate
        )
      ) {
        statementOwnerName = candidate;
        break;
      }
    }
  }

  // Table column X-coordinates and relative order
  let creditColX: number | null = null;
  let debitColX: number | null = null;
  let balanceColX: number | null = null;
  let dateColX: number | null = null;
  let docNoColX: number | null = null;
  let descColX: number | null = null;
  // Standard Arabic accounting table order from RTL is [مدين | دائن | الرصيد] -> debitBeforeCredit = true
  let debitBeforeCredit = true;

  const parsedLines = rawLines.map((line) => parseLineCells(line, docReversed));

  // Pass 1: Locate table header row(s) and extract column X-coordinates / order
  for (const cells of parsedLines) {
    if (cells.length === 0) continue;
    let foundCreditX: number | null = null;
    let foundDebitX: number | null = null;
    let foundBalanceX: number | null = null;
    let foundDateX: number | null = null;
    let foundDocNoX: number | null = null;
    let foundDescX: number | null = null;
    let creditCellIdx = -1;
    let debitCellIdx = -1;

    cells.forEach((cell, idx) => {
      const clean = cell.text.replace(/[():：[\]]/g, ' ').replace(/\s+/g, ' ').trim();
      if (CREDIT_COL_HEADER_RE.test(clean) || /^(?:دائن|الدائن)\s+(?:له)$/i.test(clean)) {
        foundCreditX = cell.x;
        creditCellIdx = idx;
      } else if (DEBIT_COL_HEADER_RE.test(clean) || /^(?:مدين|المدين)\s+(?:عليه)$/i.test(clean)) {
        foundDebitX = cell.x;
        debitCellIdx = idx;
      } else if (BALANCE_COL_HEADER_RE.test(clean)) {
        foundBalanceX = cell.x;
      } else if (DATE_COL_HEADER_RE.test(clean)) {
        foundDateX = cell.x;
      } else if (DOCNO_COL_HEADER_RE.test(clean)) {
        foundDocNoX = cell.x;
      } else if (DESC_COL_HEADER_RE.test(clean)) {
        foundDescX = cell.x;
      } else {
        // Handle combined header cell like "مدين دائن" or "عليه له"
        const debitMatch = clean.match(/\b(المدين|مدين|عليه|debit)\b/i);
        const creditMatch = clean.match(/\b(الدائن|دائن|له|credit)\b/i);
        if (debitMatch && creditMatch) {
          const dPos = debitMatch.index ?? 0;
          const cPos = creditMatch.index ?? 0;
          debitBeforeCredit = dPos < cPos;
        }
      }
    });

    const headerHits =
      (creditCellIdx >= 0 ? 1 : 0) +
      (debitCellIdx >= 0 ? 1 : 0) +
      (foundBalanceX !== null ? 1 : 0) +
      (foundDateX !== null ? 1 : 0) +
      (foundDescX !== null ? 1 : 0);

    if (headerHits >= 2 || (creditCellIdx >= 0 && debitCellIdx >= 0)) {
      if (foundCreditX !== null) creditColX = foundCreditX;
      if (foundDebitX !== null) debitColX = foundDebitX;
      if (foundBalanceX !== null) balanceColX = foundBalanceX;
      if (foundDateX !== null) dateColX = foundDateX;
      if (foundDocNoX !== null) docNoColX = foundDocNoX;
      if (foundDescX !== null) descColX = foundDescX;
      if (creditCellIdx >= 0 && debitCellIdx >= 0) {
        debitBeforeCredit = debitCellIdx < creditCellIdx;
      }
      break;
    }
  }

  // Pass 1.5: If X-coordinates exist in the PDF but header words were merged or missing,
  // infer amount column X clusters from data rows that have numeric values.
  if (creditColX === null || debitColX === null) {
    const amountXs: number[] = [];
    for (const cells of parsedLines) {
      for (const c of cells) {
        if (c.x === null) continue;
        if (normalizePdfDateString(c.text)) continue;
        const numClean = c.text.replace(/[,،\s]/g, '');
        if (/^-?\d+(?:\.\d{1,3})?$/.test(numClean)) {
          const val = Math.abs(Number(numClean));
          // Only cluster decimal numbers or numbers >= 100 to avoid row index 1,2,3
          if (c.text.includes('.') || c.text.includes(',') || val >= 100) {
            amountXs.push(c.x);
          }
        }
      }
    }
    if (amountXs.length >= 4) {
      // Cluster X values within tolerance of 24px
      const clusters: Array<{ center: number; count: number }> = [];
      for (const x of amountXs) {
        const existing = clusters.find((cl) => Math.abs(cl.center - x) <= 24);
        if (existing) {
          existing.center = Math.round((existing.center * existing.count + x) / (existing.count + 1));
          existing.count += 1;
        } else {
          clusters.push({ center: x, count: 1 });
        }
      }
      // Sort clusters from right to left (highest X to lowest X) for RTL Arabic tables
      const significant = clusters
        .filter((cl) => cl.count >= 2)
        .sort((a, b) => b.center - a.center);

      if (significant.length >= 3) {
        // In RTL Arabic tables: rightmost of the 3 monetary columns is Debit (or Credit), middle is Credit (or Debit), leftmost (smallest X) is Balance
        const [col1, col2, col3] = significant.slice(-3);
        if (balanceColX === null) balanceColX = col3.center;
        if (debitColX === null && creditColX === null) {
          debitColX = debitBeforeCredit ? col1.center : col2.center;
          creditColX = debitBeforeCredit ? col2.center : col1.center;
        }
      }
    }
  }

  const vouchers: DeterministicParsedVoucher[] = [];
  let lastSeenDate = '';
  let rowOrderIndex = 0;

  // Look for a default date in the document header (e.g. "من 2026-11-25 إلى 2026-12-07")
  const headerDates = headerSample.match(/20\d{2}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]20\d{2}/g);
  const fallbackDocDate =
    headerDates && headerDates.length > 0
      ? normalizePdfDateString(headerDates[headerDates.length - 1])
      : '';

  for (const cells of parsedLines) {
    if (cells.length === 0) continue;
    const fullRowText = cells.map((c) => c.text).join(' ');

    // Skip pure header row
    const headerKeywordCount = cells.filter((c) => {
      const t = c.text.trim();
      return (
        CREDIT_COL_HEADER_RE.test(t) ||
        DEBIT_COL_HEADER_RE.test(t) ||
        BALANCE_COL_HEADER_RE.test(t) ||
        DATE_COL_HEADER_RE.test(t) ||
        DESC_COL_HEADER_RE.test(t)
      );
    }).length;
    if (headerKeywordCount >= 2) continue;

    // Skip summary / opening / closing balance / total rows
    if (SUMMARY_OR_HEADER_IGNORE_RE.test(fullRowText)) {
      continue;
    }

    // Extract date from cells or full row text
    let rowDate = '';
    const textCells: string[] = [];
    const numericCells: Array<{ x: number | null; val: number; raw: string; isZero: boolean }> = [];

    for (let i = 0; i < cells.length; i++) {
      const cell = cells[i];
      const t = cell.text.trim();
      if (!t) continue;

      // Check if cell is a date (or date + time)
      const maybeDate = normalizePdfDateString(t);
      if (
        maybeDate &&
        /^[\d/\-.:\sAPMapmصم]+$/.test(t) &&
        (/\d{4}/.test(t) || /\d{1,2}[-/.]\d{1,2}[-/.]\d{2}/.test(t))
      ) {
        if (!rowDate) rowDate = maybeDate;
        continue;
      }

      // Skip standalone time cell like "14:25:10"
      if (/^\d{1,2}:\d{2}(?::\d{2})?(?:\s*[APMapmصم]+)?$/.test(t)) {
        continue;
      }

      // Check if cell is near docNoColX (voucher/reference number column)
      if (
        docNoColX !== null &&
        cell.x !== null &&
        Math.abs(cell.x - docNoColX) <= 22 &&
        /^\d{1,7}$/.test(t)
      ) {
        textCells.push(`#${t}`);
        continue;
      }

      // Check if cell is a pure monetary number (or "-" / "0.00")
      if (/^(?:-|—|0|0\.0+)$/.test(t)) {
        numericCells.push({ x: cell.x, val: 0, raw: t, isZero: true });
        continue;
      }

      const cleanedMonetaryCell = t
        .replace(/^(?:[$]|YER|SAR|USD|ر\.?\s*ي\.?|ر\.?\s*س\.?|ريال\s*يمني|ريال\s*سعودي|ريال|دولار)\s+/i, '')
        .replace(/\s+(?:[$]|YER|SAR|USD|ر\.?\s*ي\.?|ر\.?\s*س\.?|ريال\s*يمني|ريال\s*سعودي|ريال|دولار)$/i, '')
        .trim();
      const numMatch = cleanedMonetaryCell.match(
        /^\(?(-?\d{1,3}(?:[,،]\d{3})+(?:\.\d+)?|-?\d+(?:\.\d+)?)\)?(?:\s*(?:له|عليه|دائن|مدين|Cr|Dr))?$/i
      );
      if (numMatch) {
        const cleanDigits = numMatch[1].replace(/[,،]/g, '');
        const val = Math.abs(Number(cleanDigits));
        // Ignore 9+ digit phone numbers without decimals or serial index 1..30 at rightmost cell when other formatted numbers exist
        const looksLikePhone = !t.includes('.') && !t.includes(',') && cleanDigits.length >= 9 && /^7\d{8}$|^967/.test(cleanDigits);
        if (looksLikePhone) {
          textCells.push(t);
          continue;
        }
        if (Number.isFinite(val)) {
          numericCells.push({ x: cell.x, val, raw: t, isZero: val === 0 });
          continue;
        }
      }

      textCells.push(t);
    }

    if (!rowDate) {
      const inlineDate = normalizePdfDateString(fullRowText);
      if (inlineDate) rowDate = inlineDate;
    }
    if (rowDate) {
      lastSeenDate = rowDate;
    }

    // If a first numeric cell is a small integer (1..500) on the far right (before date/desc) and there are 2+ other monetary cells, treat it as a row serial/voucher number
    if (
      numericCells.length >= 3 &&
      !numericCells[0].raw.includes('.') &&
      !numericCells[0].raw.includes(',') &&
      numericCells[0].val > 0 &&
      numericCells[0].val < 1000 &&
      (dateColX === null || numericCells[0].x === null || numericCells[0].x >= (descColX ?? 0))
    ) {
      const restHaveLarger = numericCells.slice(1).some((nc) => nc.val >= 100 || nc.raw.includes('.'));
      if (restHaveLarger) {
        numericCells.shift();
      }
    }

    const nonZeroNums = numericCells.filter((n) => !n.isZero && n.val > 0);
    if (nonZeroNums.length === 0) {
      // Check if an inline amount exists inside text lines (e.g., pasted text "سند قبض 50,000 من محمد")
      const inlineAmounts = Array.from(
        fullRowText
          .replace(/20\d{2}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.]20\d{2}/g, ' ')
          .matchAll(/\b(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d{3,8}(?:\.\d+)?)\b/g)
      )
        .map((m) => Number(m[1].replace(/,/g, '')))
        .filter((n) => Number.isFinite(n) && n > 0 && n < 1_000_000_000);
      if (inlineAmounts.length === 0) continue;
      numericCells.push({ x: null, val: inlineAmounts[0], raw: String(inlineAmounts[0]), isZero: false });
    }

    const descriptionText = textCells
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();

    // Must have either a date, a meaningful description, or known X column alignment
    if (!descriptionText && !rowDate) continue;
    if (SUMMARY_OR_HEADER_IGNORE_RE.test(descriptionText)) continue;

    let creditAmount = 0;
    let debitAmount = 0;
    let pdfColumn: 'credit' | 'debit' | 'explicit_receipt' | 'explicit_payment' = 'credit';

    // Strategy 1: X-Coordinate Column Alignment when creditColX and debitColX are known
    const hasCoords =
      creditColX !== null &&
      debitColX !== null &&
      numericCells.some((n) => n.x !== null);

    if (hasCoords && creditColX !== null && debitColX !== null) {
      const colMidGap = Math.max(25, Math.abs(creditColX - debitColX) * 0.75);
      for (const nc of numericCells) {
        if (nc.isZero || nc.val <= 0 || nc.x === null) continue;
        const dCredit = Math.abs(nc.x - creditColX);
        const dDebit = Math.abs(nc.x - debitColX);
        const dBal = balanceColX !== null ? Math.abs(nc.x - balanceColX) : Infinity;

        // If closest to balance column, skip (it's the running balance الرصيد)
        if (dBal < dCredit && dBal < dDebit && dBal <= colMidGap) {
          continue;
        }
        if (dCredit < dDebit && dCredit <= colMidGap * 1.35) {
          creditAmount = nc.val;
          pdfColumn = 'credit';
        } else if (dDebit < dCredit && dDebit <= colMidGap * 1.35) {
          debitAmount = nc.val;
          pdfColumn = 'debit';
        }
      }
    }

    // Strategy 2: Multi-column numeric array (e.g. [debit, credit, balance] or [debit, credit])
    if (creditAmount === 0 && debitAmount === 0 && numericCells.length >= 2) {
      const first = numericCells[0];
      const second = numericCells[1];
      if ((first.isZero && !second.isZero) || (!first.isZero && second.isZero)) {
        if (debitBeforeCredit) {
          debitAmount = first.val;
          creditAmount = second.val;
        } else {
          creditAmount = first.val;
          debitAmount = second.val;
        }
        pdfColumn = creditAmount > 0 ? 'credit' : 'debit';
      }
    }

    // Strategy 3: Explicit Arabic keywords in the row or single non-zero transaction amount
    if (creditAmount === 0 && debitAmount === 0) {
      const candidateAmount =
        numericCells.find((n) => !n.isZero && n.val > 0)?.val || 0;
      if (candidateAmount <= 0) continue;

      const isExplicitPayment =
        /\b(سند\s*صرف|صرف|سحب|تحويل\s*صادر|صادر|مدين|عليه|خصم|عمولة|رسوم|مشتريات|فاتورة\s*شراء|Dr)\b/i.test(
          fullRowText
        ) && !/\b(سند\s*قبض|قبض|إيداع|ايداع|توريد)\b/i.test(fullRowText);

      const isExplicitReceipt =
        /\b(سند\s*قبض|قبض|إيداع|ايداع|توريد|تحويل\s*وارد|وارد|دائن|له|تغذية|دفعة\s*من|Cr)\b/i.test(
          fullRowText
        );

      if (isExplicitPayment && !isExplicitReceipt) {
        debitAmount = candidateAmount;
        pdfColumn = 'explicit_payment';
      } else if (isExplicitReceipt) {
        creditAmount = candidateAmount;
        pdfColumn = 'explicit_receipt';
      } else {
        // Default fallback when ambiguous
        creditAmount = candidateAmount;
        pdfColumn = 'credit';
      }
    }

    if (creditAmount <= 0 && debitAmount <= 0) continue;
    // Skip balanced summary row where debit == credit
    if (creditAmount > 0 && debitAmount > 0 && Math.abs(creditAmount - debitAmount) < 0.01) {
      continue;
    }

    const voucherType: 'receipt' | 'payment' =
      creditAmount > 0 && debitAmount === 0 ? 'receipt' : 'payment';
    const finalAmount = voucherType === 'receipt' ? creditAmount : debitAmount;

    let rowCurrency: 'YER' | 'SAR' | 'USD' = inferredCurrency;
    if (/ريال\s*سعودي|سعودي|\bSAR\b|ر\.س/i.test(fullRowText)) rowCurrency = 'SAR';
    else if (/دولار|\bUSD\b|\$/i.test(fullRowText)) rowCurrency = 'USD';
    else if (/ريال\s*يمني|يمني|\bYER\b|ر\.ي/i.test(fullRowText)) rowCurrency = 'YER';

    let rowCashbox = inferredCashbox;
    if (/عميل\s*جوالي/i.test(fullRowText)) rowCashbox = 'jawali_customer';
    else if (/جوالي|jawali/i.test(fullRowText)) rowCashbox = 'jawali';
    else if (/كريمي|الكريمي|kuraimi/i.test(fullRowText)) rowCashbox = 'kuraimi';
    else if (/جيب|jeeb/i.test(fullRowText)) rowCashbox = 'jeeb';
    else if (/فلوسك|flousak/i.test(fullRowText)) rowCashbox = 'flousak';
    else if (/ون\s*كاش|one\s*cash/i.test(fullRowText)) rowCashbox = 'onecash';
    else if (/أبو\s*عمر|ابو\s*عمر/i.test(fullRowText)) rowCashbox = 'abuomar';
    else if (/الذيب\s*للصراف[هة]|الذيب|dheeb/i.test(fullRowText)) rowCashbox = 'bank';
    if (rowCashbox === 'main' && rowCurrency !== 'YER') {
      rowCashbox = 'kuraimi';
    }

    const extractedName = extractCleanPartyNameFromDescription(
      descriptionText,
      statementOwnerName
    );
    const matchInfo = matchPartyOrAccountDeterministically(
      extractedName,
      descriptionText,
      voucherType,
      existingParties,
      existingAccounts
    );

    rowOrderIndex += 1;
    const effectiveDate = rowDate || lastSeenDate || fallbackDocDate;

    vouchers.push({
      rowOrderIndex,
      creditAmount: voucherType === 'receipt' ? finalAmount : 0,
      debitAmount: voucherType === 'payment' ? finalAmount : 0,
      voucherType,
      pdfColumn: voucherType === 'receipt' ? 'credit' : 'debit',
      classificationReason:
        voucherType === 'receipt' ? 'خانة الدائن ← قبض' : 'خانة المدين ← صرف',
      date: effectiveDate,
      extractedName: extractedName || matchInfo.partyName,
      matchedPartyId: matchInfo.matchedPartyId,
      partyName: matchInfo.partyName,
      accountCode: matchInfo.accountCode,
      matchConfidence: matchInfo.matchConfidence,
      matchReason: matchInfo.matchReason,
      amount: Number(finalAmount.toFixed(2)),
      currency: rowCurrency,
      cashboxCurrency: rowCashbox === 'main' ? 'YER' : rowCurrency,
      cashbox: rowCashbox,
      description:
        descriptionText ||
        `${voucherType === 'receipt' ? 'سند قبض من' : 'سند صرف لـ'} ${matchInfo.partyName}`,
    });
  }

  const receiptCount = vouchers.filter((v) => v.voucherType === 'receipt').length;
  const paymentCount = vouchers.filter((v) => v.voucherType === 'payment').length;

  return {
    statementType: 'bank_wallet_statement',
    statementPerspectiveNote:
      'القاعدة المعتمدة: خانة الدائن (له / إيداع) ← سند قبض لحاله · خانة المدين (عليه / سحب) ← سند صرف لحاله.',
    detectedSummary: `تم فصل وتحليل ${vouchers.length} حركة بدقة: ${receiptCount} في خانة الدائن (قبض لحاله) · ${paymentCount} في خانة المدين (صرف لحاله).`,
    receiptCount,
    paymentCount,
    vouchers,
    model: 'amh-deterministic-statement-engine',
  };
}
