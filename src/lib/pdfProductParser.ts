import type { Product, ProductCategory, WarehouseCode } from '../types/amh.ts';

export type TableColumnRole =
  | 'name'
  | 'qty'
  | 'price'
  | 'total'
  | 'serial'
  | 'ignore';

export interface PositionedCell {
  xLeft: number;
  xRight: number;
  xCenter: number;
  text: string;
}

export interface RawExtractedLine {
  page: number;
  cells: string[];
  text: string;
  y?: number;
  avgH?: number;
  positionedCells?: PositionedCell[];
}

export interface DetectedTableColumn {
  colIndex: number;
  label: string;
  role: TableColumnRole;
  xLeft?: number;
  xRight?: number;
  xCenter?: number;
}

export interface ColumnMappingOverride {
  nameCol: number | null;
  qtyCol: number | null;
  priceCol: number | null;
}

export interface ParsedImportedItem {
  rowId: string;
  selected: boolean;
  sourceLine: string;
  pageNumber: number;
  name: string;
  sku: string;
  barcode: string;
  qty: number;
  unitPrice: number;
  costPrice: number;
  retailPrice: number;
  semiWholesalePrice: number;
  wholesalePrice: number;
  discountPercent: number;
  discountAmount: number;
  lineTotal: number;
  category: ProductCategory;
  brand: string;
  unit: string;
  warehouse: WarehouseCode;
  imei: string;
  requiresImei: boolean;
  minStock: number;
  warrantyMonths: number;
  notes: string;
  matchedProductId: string;
  matchedProductName: string;
  matchConfidence: 'exact' | 'similar' | 'none';
  actionMode: 'match_existing' | 'create_new';
  updateCatalogPrices: boolean;
}

export interface ParsedFileResult {
  fileName: string;
  fileType: 'pdf' | 'excel' | 'csv' | 'text';
  pageCount: number;
  rawLines: RawExtractedLine[];
  items: ParsedImportedItem[];
  detectedReverseArabic: boolean;
  detectedColumns: DetectedTableColumn[];
  activeMapping: ColumnMappingOverride;
  ignoredLinesCount: number;
}

const EASTERN_ARABIC_DIGITS: Record<string, string> = {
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
  '٫': '.',
  '٬': ',',
};

export function normalizeDigits(input: string): string {
  return input
    .normalize('NFKC')
    .replace(/[٠-٩۰-۹٫٬]/g, (ch) => EASTERN_ARABIC_DIGITS[ch] ?? ch)
    .replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\u061C\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function toUpperEnglishProductNameSafe(value: string): string {
  return String(value ?? '').replace(/[a-z]/g, (ch) => ch.toUpperCase());
}

export function reverseArabicRuns(input: string): string {
  return input.replace(
    /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]+(?:\s+[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]+)*/g,
    (segment) => {
      const words = segment.split(/\s+/);
      const reversedWords = words.reverse().map((w) => Array.from(w).reverse().join(''));
      return reversedWords.join(' ');
    }
  );
}

const NORMAL_AR_PROD_WORDS = new Set([
  'فاتورة', 'الصنف', 'الكمية', 'العدد', 'السعر', 'الإجمالي', 'الاجمالي', 'المجموع',
  'التاريخ', 'العميل', 'المورد', 'شاشة', 'شاشه', 'بطارية', 'بطاريه', 'هاتف', 'جوال',
  'شاحن', 'سماعة', 'سماعه', 'كفر', 'حماية', 'حمايه', 'وصلة', 'كيبل', 'كابل', 'بيان',
  'البيان', 'قطعة', 'قطعه', 'حبة', 'حبه', 'كرتون', 'أصلي', 'اصلي', 'تجاري', 'جديد',
  'ايفون', 'سامسونج', 'شاومي', 'تكنو', 'انفنكس', 'ريدمي', 'هواوي', 'جالكسي', 'مخزن',
]);

const REVERSED_AR_PROD_WORDS = new Set(
  Array.from(NORMAL_AR_PROD_WORDS).map((w) => Array.from(w).reverse().join(''))
);

function detectLikelyReversedArabic(lines: string[]): boolean {
  const sample = lines.slice(0, 60).join(' ').normalize('NFKC');
  const words = sample
    .replace(/[^\u0600-\u06FF\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2);
  let normalScore = 0;
  let reversedScore = 0;
  for (const w of words) {
    const clean = w.replace(/[\u064B-\u065F\u0670\u0640]/g, '');
    if (NORMAL_AR_PROD_WORDS.has(clean)) normalScore += 4;
    if (REVERSED_AR_PROD_WORDS.has(clean)) reversedScore += 4;
    if (/^[ةى]/.test(clean)) reversedScore += 3;
    if (/[ةى]$/.test(clean)) normalScore += 2;
    if (clean.length >= 4 && clean.startsWith('ال')) normalScore += 1.5;
    if (clean.length >= 4 && clean.endsWith('لا') && !clean.startsWith('ال')) reversedScore += 1.5;
  }
  return reversedScore > normalScore + 3;
}

function parseNumericToken(raw: string): number | null {
  const cleaned = normalizeDigits(raw)
    .replace(/(ر\.ي\.?|ر\.س\.?|ريال\s*يمني|ريال\s*سعودي|ريال|دولار|USD|SAR|YER|AED|EGP|\$|£|€|%|حبة|قطعة|عدد|pcs|qty|ea|x)/gi, '')
    .replace(/[()]/g, '')
    .replace(/,/g, '')
    .trim();
  if (!cleaned) return null;
  // Reject dates like 2026-11-20 or 20/11/2026 or times 12:30
  if (/\d[-/:]\d/.test(cleaned)) return null;
  if (!/^-?\d+(?:\.\d+)?$/.test(cleaned)) return null;
  const val = Number(cleaned);
  return Number.isFinite(val) ? val : null;
}

function extractFirstNumberFromCell(raw: string): number | null {
  const exact = parseNumericToken(raw);
  if (exact !== null) return exact;
  const normalized = normalizeDigits(raw);
  // Ignore dates or phone-like strings
  if (/\b\d{1,4}[-/]\d{1,2}[-/]\d{1,4}\b/.test(normalized)) return null;
  if (/^\+?\d{8,}$/.test(normalized.replace(/\s+/g, ''))) return null;
  const m = normalized.match(/\b(\d{1,3}(?:,\d{3})*(?:\.\d+)?|\d+(?:\.\d+)?)\b/);
  if (!m) return null;
  const val = Number(m[1].replace(/,/g, ''));
  return Number.isFinite(val) ? val : null;
}

function cleanItemName(raw: string): string {
  return normalizeDigits(raw)
    .replace(/^[\s|─━═_\-•·*#:]+|[\s|─━═_\-•·*]+$/g, '')
    .replace(/^\d{1,3}\s*[-.)/]\s+(?=[\p{L}])/u, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// Rows that mark the END of the invoice items table (totals, summaries, footers, signatures)
const TABLE_FOOTER_END_PATTERNS: RegExp[] = [
  /^(ال)?إجمالي(\s|$)|^(ال)?اجمالي(\s|$)|^(ال)?إجمالى(\s|$)|^(ال)?اجمالى(\s|$)/i,
  /^(ال)?مجموع(\s|$)|^صافي\s*(الفاتورة|المبلغ|الحساب|القيمة|المطلوب|الإجمالي|الاجمالي)/i,
  /^إجمالي\s*(الفاتورة|المبلغ|الكمية|الكميات|الأصناف|السعر|الخصم|الضريبة)/i,
  /^اجمالي\s*(الفاتورة|المبلغ|الكمية|الكميات|الأصناف|السعر|الخصم|الضريبة)/i,
  /^(المبلغ\s*(الإجمالي|الاجمالي|المطلوب|المتبقي|المدفوع)|فقط\s*وقدره|المجموع\s*الكلي|عدد\s*الأصناف|عدد\s*الاصناف)/i,
  /^(الخصم|خصم\s*الفاتورة|الضريبة|ضريبة\s*القيمة\s*المضافة|المدفوع|المتبقي|الباقي|الرصيد\s*(السابق|الحالي|النهائي|المتبقي))/i,
  /^(توقيع|المستلم|المحاسب|المدير|الختم|الشروط|شروط\s*البيع|شروط\s*الضمان|ملاحظة\s*:|ملاحظات\s*:|شكراً\s*لتعاملكم|شكرا\s*لتعاملكم)/i,
  /^(grand\s*total|sub\s*total|subtotal|net\s*total|net\s*amount|total\s*amount|total\s*qty|total\s*due|balance\s*due|amount\s*in\s*words|discount|vat|tax\s*total|paid\s*amount|signature|terms\s*&|thank\s*you)\b/i,
  /\b(grand\s*total|subtotal|sub\s*total|net\s*payable|amount\s*in\s*words)\b/i,
  /(إجمالي\s*الفاتورة|اجمالي\s*الفاتورة|الإجمالي\s*النهائي|الاجمالي\s*النهائي|صافي\s*الفاتورة|فقط\s*وقدره|المجموع\s*الكلي|الرصيد\s*السابق|الرصيد\s*الحالي)/i,
];

// Metadata / non-item lines to skip everywhere
const SKIP_LINE_PATTERNS: RegExp[] = [
  ...TABLE_FOOTER_END_PATTERNS,
  /^(total|page\s*\d+|صفحة\s*\d+)/i,
  /^(رقم\s*الفاتورة|تاريخ\s*الفاتورة|التاريخ|التأريخ|وقت|الوقت|اسم\s*العميل|العميل|اسم\s*المورد|المورد|الحساب|رقم\s*الحساب|طريقة\s*الدفع|نوع\s*الفاتورة|فاتورة\s*(مبيعات|مشتريات|ضريبية|نقدية|آجلة|اجلة)|كشف\s*حساب|عرض\s*سعر|العملة|المستودع|المخزن|الفرع|العنوان|الهاتف|الجوال|تلفون|موبايل|الرقم\s*الضريبي|السجل\s*التجاري|البريد|الموقع|الحساب\s*البنكي|آيبان|IBAN)/i,
  /^(invoice\s*(no|number|date|#)|date\s*:|customer\s*:|client\s*:|supplier\s*:|vendor\s*:|bill\s*to|ship\s*to|address\s*:|phone\s*:|tel\s*:|mobile\s*:|tax\s*id|vat\s*no|currency\s*:|payment\s*method)/i,
  /^(م|#|ت|الرقم|رقم الصنف|اسم الصنف|البيان|الصنف|الوصف)\s+.*(الكمية|العدد|السعر|الإجمالي|الاجمالي)/i,
  /^(#|no\.?|sku|code|item|product|description)\s+.*(qty|quantity|price|total|amount)/i,
  /^[-_=*·•─━═+|\\/\s]{3,}$/,
  /^\d{1,4}[-/]\d{1,2}[-/]\d{1,4}$/,
  /^\+?\d[\d\s\-()]{6,}$/,
];

const KNOWN_BRANDS: [RegExp, string][] = [
  [/\b(iphone|apple|ipad|airpods|macbook|ايفون|آيفون|ابل|آبل)\b/i, 'Apple'],
  [/\b(samsung|galaxy|سامسونج|جالكسي|جالاكسي)\b/i, 'Samsung'],
  [/\b(xiaomi|redmi|poco|شاومي|ريدمي|بوكو)\b/i, 'Xiaomi'],
  [/\b(tecno|تكنو|تيكنو)\b/i, 'Tecno'],
  [/\b(infinix|انفنكس|إنفنكس)\b/i, 'Infinix'],
  [/\b(oppo|اوبو|أوبو)\b/i, 'Oppo'],
  [/\b(realme|ريلمي)\b/i, 'Realme'],
  [/\b(huawei|هواوي)\b/i, 'Huawei'],
  [/\b(honor|هونر)\b/i, 'Honor'],
  [/\b(vivo|فيفو)\b/i, 'Vivo'],
  [/\b(nokia|نوكيا)\b/i, 'Nokia'],
  [/\b(itel|ايتل|آيتل)\b/i, 'Itel'],
  [/\b(anker|انكر|أنكر)\b/i, 'Anker'],
  [/\b(baseus|بيسوس)\b/i, 'Baseus'],
  [/\b(oraimo|اورايمو|أورايمو)\b/i, 'Oraimo'],
  [/\b(lenovo|لينوفو)\b/i, 'Lenovo'],
  [/\b(hp|dell|asus|acer)\b/i, 'HP/PC'],
  [/\b(sony|jbl|سوني)\b/i, 'Sony/JBL'],
];

function inferBrand(name: string): string {
  for (const [regex, brand] of KNOWN_BRANDS) {
    if (regex.test(name)) return brand;
  }
  return '';
}

function inferCategory(name: string): ProductCategory {
  if (
    /(شاشة|بطارية|فلاتة|فلات|سوكيت|آيسي|ايسي|بورد|كونكتر|مدخل شحن|كاميرا خلفية|جرس|سماعة اذن داخلية|lcd|oled|touch|battery|flex|charging port|ic\b)/i.test(
      name
    )
  ) {
    return 'spare_part';
  }
  if (
    /(كفر|جراب|شاحن|كابل|كيبل|وصلة|سماعة|سماعات|اسكرين|حماية|لاصق|باور\s*بانك|شاحن سيارة|حامل|ماوس|كيبورد|فلاشة|ميموري|ذاكرة|charger|cable|case|cover|earbuds|airpods|power\s*bank|glass|adapter|usb)/i.test(
      name
    )
  ) {
    return 'accessory';
  }
  if (
    /(ايفون|آيفون|جالكسي|سامسونج|شاومي|ريدمي|بوكو|تكنو|انفنكس|اوبو|ريلمي|هواوي|هونر|فيفو|نوكيا|ايتل|هاتف|جوال|موبايل|iphone|galaxy|redmi|poco|tecno|infinix|oppo|realme|honor|vivo|smartphone|\b(64|128|256|512)\s*gb\b|\b5g\b|\b4g\b)/i.test(
      name
    )
  ) {
    return 'smartphone';
  }
  return 'electronics';
}

function normalizeForMatch(s: string): string {
  return normalizeDigits(s)
    .toLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function matchExistingProduct(
  name: string,
  sku: string,
  barcode: string,
  products: Product[]
): { product: Product | null; confidence: 'exact' | 'similar' | 'none' } {
  const cleanSku = String(sku || '').trim().toLowerCase();
  const cleanBarcode = String(barcode || '').trim().toLowerCase();
  const normName = normalizeForMatch(name);

  if (cleanBarcode) {
    const byBarcode = products.find(
      (p) =>
        String(p?.barcode || '').trim().toLowerCase() === cleanBarcode ||
        String(p?.sku || '').trim().toLowerCase() === cleanBarcode
    );
    if (byBarcode) return { product: byBarcode, confidence: 'exact' };
  }
  if (cleanSku) {
    const bySku = products.find(
      (p) =>
        String(p?.sku || '').trim().toLowerCase() === cleanSku ||
        String(p?.barcode || '').trim().toLowerCase() === cleanSku
    );
    if (bySku) return { product: bySku, confidence: 'exact' };
  }
  if (!normName) return { product: null, confidence: 'none' };

  const exactByName = products.find((p) => normalizeForMatch(p.name) === normName);
  if (exactByName) return { product: exactByName, confidence: 'exact' };

  const tokens = normName.split(' ').filter((t) => t.length >= 2);
  if (tokens.length === 0) return { product: null, confidence: 'none' };

  let bestProduct: Product | null = null;
  let bestScore = 0;

  for (const p of products) {
    const pNorm = normalizeForMatch(p.name);
    if (!pNorm) continue;
    const pTokens = pNorm.split(' ').filter((t) => t.length >= 2);
    if (pTokens.length === 0) continue;
    let overlap = 0;
    for (const t of tokens) {
      if (pTokens.includes(t) || pNorm.includes(t)) overlap += 1;
    }
    const score = overlap / Math.max(tokens.length, pTokens.length);
    if (score > bestScore) {
      bestScore = score;
      bestProduct = p;
    }
  }

  if (bestProduct && bestScore >= 0.65) {
    return { product: bestProduct, confidence: 'similar' };
  }
  return { product: null, confidence: 'none' };
}

function classifyHeaderCell(raw: string): TableColumnRole {
  const c = normalizeDigits(raw)
    .toLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[:\-–—()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!c) return 'ignore';

  // Serial / row number column
  if (/^(م|#|ت|تسلسل|الرقم|رقم|م\.|no\.?|s\/?n|sr\.?|#no|seq)$/.test(c)) {
    return 'serial';
  }

  // Ignored explicit metadata columns (code, barcode, unit, discount, tax, imei, notes)
  if (
    /(رقم الصنف|كود الصنف|رمز الصنف|الرمز|باركود|الكود|sku|barcode|part\s*no|item\s*code|item\s*no|الوحده|وحده|العبوه|unit\b|uom\b|الخصم|خصم|discount|disc\b|الضريبه|ضريبه|tax\b|vat\b|ملاحظات|ملاحظه|notes?\b|remarks?\b|imei|سيريال|تسلسلي|الضمان|الماركه|brand\b)/i.test(
      c
    ) &&
    !/(اسم الصنف|سعر الوحده|unit\s*price)/i.test(c)
  ) {
    return 'ignore';
  }

  // Total / Line Amount column (kept as boundary fence + fallback price divisor ONLY)
  if (
    /(الاجمالي|المجموع|القيمه|المبلغ|صافي السطر|صافي القيمه|اجمالي السطر|اجمالي السعر|\btotal\b|\bamount\b|subtotal|line\s*total|\bvalue\b)/i.test(
      c
    ) &&
    !/(سعر الوحده|سعر الافراد|السعر الافرادي|unit\s*price)/i.test(c)
  ) {
    return 'total';
  }

  // Price column (unit price / cost / retail / price)
  if (
    /(سعر الوحده|السعر الافرادي|سعر الافراد|سعر الصنف|سعر القطعه|سعر الحبه|سعر الشراء|سعر البيع|سعر الجمله|التكلفه|تكلفه|السعر|سعر|افرادي|unit\s*price|u\.?\s*price|u\/p|\bprice\b|\brate\b|\bcost\b)/i.test(
      c
    )
  ) {
    return 'price';
  }

  // Quantity / Count column
  if (
    /(الكميه|كميه|العدد|عدد|^ك$|^ع$|qty|qnty|quantity|\bcount\b|\bpcs\b|\bunits\b)/i.test(c)
  ) {
    return 'qty';
  }

  // Item Name / Description column
  if (
    /(اسم الصنف|اسم الماده|اسم المنتج|اسم السلعه|نوع الصنف|الصنف|البيان|الماده|المنتج|الوصف|التفاصيل|الجهاز|الموديل|السلعه|item\s*name|product\s*name|description|particulars|goods|\bitem\b|\bproduct\b|\bname\b|\bdetails\b)/i.test(
      c
    )
  ) {
    return 'name';
  }

  return 'ignore';
}

interface SpatialColumnZone {
  colIndex: number;
  label: string;
  role: TableColumnRole;
  xLeft: number;
  xRight: number;
  xCenter: number;
  zoneMin: number;
  zoneMax: number;
}

function buildSpatialColumnZones(
  positionedCells: PositionedCell[],
  reverseArabic: boolean
): {
  columns: DetectedTableColumn[];
  zones: SpatialColumnZone[];
  isHeader: boolean;
} {
  // Sort columns strictly left-to-right by xCenter
  const sorted = [...positionedCells].sort((a, b) => a.xCenter - b.xCenter);
  const rawCols: DetectedTableColumn[] = sorted.map((cell, idx) => {
    const label = reverseArabic ? reverseArabicRuns(normalizeDigits(cell.text)) : normalizeDigits(cell.text);
    return {
      colIndex: idx,
      label: label || `عمود ${idx + 1}`,
      role: classifyHeaderCell(label),
      xLeft: cell.xLeft,
      xRight: cell.xRight,
      xCenter: cell.xCenter,
    };
  });

  const hasName = rawCols.some((c) => c.role === 'name');
  const hasQty = rawCols.some((c) => c.role === 'qty');
  const hasPrice = rawCols.some((c) => c.role === 'price');
  const hasTotal = rawCols.some((c) => c.role === 'total');

  const keyHits = (hasName ? 1 : 0) + (hasQty ? 1 : 0) + (hasPrice ? 1 : 0) + (hasTotal ? 1 : 0);
  const isHeader =
    rawCols.length >= 2 &&
    ((hasName && (hasQty || hasPrice || hasTotal)) || keyHits >= 3 || (hasQty && hasPrice));

  if (!isHeader) {
    return { columns: [], zones: [], isHeader: false };
  }

  // Compute smart spatial Voronoi boundaries where the Name column gets generous width
  // while numeric/serial columns keep tight horizontal bands around their headers.
  const zones: SpatialColumnZone[] = rawCols.map((col, idx) => ({
    colIndex: idx,
    label: col.label,
    role: col.role,
    xLeft: col.xLeft ?? 0,
    xRight: col.xRight ?? 0,
    xCenter: col.xCenter ?? 0,
    zoneMin: -Infinity,
    zoneMax: Infinity,
  }));

  for (let i = 0; i < zones.length - 1; i++) {
    const left = zones[i];
    const right = zones[i + 1];
    const gap = right.xLeft - left.xRight;

    let boundary: number;
    if (gap <= 0) {
      boundary = (left.xCenter + right.xCenter) / 2;
    } else if (left.role === 'name' && right.role !== 'name') {
      // Name is on the left, narrow column (qty/price/serial) is on the right
      const rightPad = Math.min(gap * 0.35, Math.max(14, (right.xRight - right.xLeft) * 0.45));
      boundary = right.xLeft - rightPad;
    } else if (right.role === 'name' && left.role !== 'name') {
      // Narrow column is on the left, Name is on the right (common in RTL Arabic tables!)
      const leftPad = Math.min(gap * 0.35, Math.max(14, (left.xRight - left.xLeft) * 0.45));
      boundary = left.xRight + leftPad;
    } else {
      boundary = (left.xRight + right.xLeft) / 2;
    }

    left.zoneMax = boundary;
    right.zoneMin = boundary;
  }

  return { columns: rawCols, zones, isHeader: true };
}

function detectCellArrayHeader(
  cells: string[],
  reverseArabic: boolean
): { columns: DetectedTableColumn[]; isHeader: boolean } {
  const rawCols: DetectedTableColumn[] = cells.map((raw, idx) => {
    const label = reverseArabic ? reverseArabicRuns(normalizeDigits(raw)) : normalizeDigits(raw);
    return {
      colIndex: idx,
      label: label || `عمود ${idx + 1}`,
      role: classifyHeaderCell(label),
    };
  });

  const hasName = rawCols.some((c) => c.role === 'name');
  const hasQty = rawCols.some((c) => c.role === 'qty');
  const hasPrice = rawCols.some((c) => c.role === 'price');
  const hasTotal = rawCols.some((c) => c.role === 'total');

  const keyHits = (hasName ? 1 : 0) + (hasQty ? 1 : 0) + (hasPrice ? 1 : 0) + (hasTotal ? 1 : 0);
  const isHeader =
    rawCols.length >= 2 &&
    ((hasName && (hasQty || hasPrice || hasTotal)) || keyHits >= 3 || (hasQty && hasPrice));

  return { columns: isHeader ? rawCols : [], isHeader };
}

function resolveMappingFromColumns(
  columns: DetectedTableColumn[],
  override?: ColumnMappingOverride | null
): {
  nameCol: number | null;
  qtyCol: number | null;
  priceCol: number | null;
  totalCol: number | null;
} {
  const autoName = columns.find((c) => c.role === 'name')?.colIndex ?? null;
  const autoQty = columns.find((c) => c.role === 'qty')?.colIndex ?? null;
  const autoPrice = columns.find((c) => c.role === 'price')?.colIndex ?? null;
  const autoTotal = columns.find((c) => c.role === 'total')?.colIndex ?? null;

  if (!override) {
    return {
      nameCol: autoName,
      qtyCol: autoQty,
      priceCol: autoPrice,
      totalCol: autoTotal,
    };
  }

  const validIdx = (idx: number | null) =>
    idx !== null && idx >= 0 && idx < columns.length ? idx : null;

  return {
    nameCol: override.nameCol !== undefined ? validIdx(override.nameCol) : autoName,
    qtyCol: override.qtyCol !== undefined ? validIdx(override.qtyCol) : autoQty,
    priceCol: override.priceCol !== undefined ? validIdx(override.priceCol) : autoPrice,
    totalCol: autoTotal,
  };
}

function joinChunksNaturally(chunks: { xLeft: number; xCenter: number; text: string }[]): string {
  if (chunks.length === 0) return '';
  if (chunks.length === 1) return chunks[0].text.trim();

  const fullSample = chunks.map((c) => c.text).join(' ');
  const hasArabic = /[\u0600-\u06FF]/.test(fullSample);

  if (!hasArabic) {
    // Pure LTR (English / Numbers): strict left-to-right order
    return [...chunks]
      .sort((a, b) => a.xLeft - b.xLeft)
      .map((c) => c.text.trim())
      .filter(Boolean)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  // BiDi Arabic cell: overall reading order is right-to-left (xCenter descending),
  // while consecutive Latin/numeric runs stay left-to-right so "iPhone 15 Pro" doesn't flip!
  const rtlOrdered = [...chunks].sort((a, b) => b.xCenter - a.xCenter);
  const output: string[] = [];
  let ltrBuffer: { xLeft: number; text: string }[] = [];

  const flushLtr = () => {
    if (ltrBuffer.length === 0) return;
    ltrBuffer.sort((a, b) => a.xLeft - b.xLeft);
    output.push(ltrBuffer.map((b) => b.text.trim()).join(' '));
    ltrBuffer = [];
  };

  for (const ch of rtlOrdered) {
    const t = ch.text.trim();
    if (!t) continue;
    const isArabicToken = /[\u0600-\u06FF]/.test(t);
    if (isArabicToken) {
      flushLtr();
      output.push(t);
    } else {
      ltrBuffer.push({ xLeft: ch.xLeft, text: t });
    }
  }
  flushLtr();

  return output.join(' ').replace(/\s+/g, ' ').trim();
}

function isPurelyNonNumericText(text: string): boolean {
  const t = normalizeDigits(text);
  return /[\p{L}]/u.test(t) && parseNumericToken(t) === null && !/\d/.test(t);
}

function makeCleanImportedItem(params: {
  name: string;
  qty: number;
  unitPrice: number;
  pageNumber: number;
  idx: number;
  sourceLine: string;
  existingProducts: Product[];
  defaultWarehouse: WarehouseCode;
  defaultMarkupPercent: number;
}): ParsedImportedItem | null {
  const cleanName = cleanItemName(params.name);
  if (!cleanName || cleanName.length < 2) return null;
  // Item name must contain at least one letter (reject pure numbers / serials / dates)
  if (!/[\p{L}]/u.test(cleanName)) return null;
  if (SKIP_LINE_PATTERNS.some((re) => re.test(cleanName))) return null;

  const safeQty = Math.max(0.01, Number(params.qty) || 1);
  const safePrice = Math.max(0, Number(params.unitPrice) || 0);
  const lineTotal = Number((safeQty * safePrice).toFixed(2));

  const detectedBrand = inferBrand(cleanName);
  const detectedCategory = inferCategory(cleanName);
  const match = matchExistingProduct(cleanName, '', '', params.existingProducts);

  const effectiveCost = safePrice > 0 ? safePrice : match.product?.costPrice ?? 0;
  const markupFactor = 1 + Math.max(0, params.defaultMarkupPercent) / 100;
  const effectiveRetail =
    match.product?.retailPrice ??
    (safePrice > 0 ? Number((safePrice * markupFactor).toFixed(2)) : 0);

  const effectiveSemiWholesale =
    match.product?.semiWholesalePrice ??
    (effectiveRetail > 0
      ? Number((effectiveCost + (effectiveRetail - effectiveCost) * 0.65).toFixed(2))
      : 0);

  const effectiveWholesale =
    match.product?.wholesalePrice ??
    (effectiveRetail > 0
      ? Number((effectiveCost + (effectiveRetail - effectiveCost) * 0.4).toFixed(2))
      : 0);

  return {
    rowId: `imp_${params.pageNumber}_${params.idx}_${Math.random().toString(36).slice(2, 6)}`,
    selected: true,
    sourceLine: params.sourceLine,
    pageNumber: params.pageNumber,
    name: toUpperEnglishProductNameSafe(cleanName).slice(0, 160),
    // Strictly ignore any extra fields from PDF — only Name, Qty, Price are imported!
    sku: match.product?.sku || '',
    barcode: match.product?.barcode || '',
    qty: Number(safeQty.toFixed(2)),
    unitPrice: Number(safePrice.toFixed(2)),
    costPrice: Number(effectiveCost.toFixed(6)),
    retailPrice: Number(effectiveRetail.toFixed(2)),
    semiWholesalePrice: Number(effectiveSemiWholesale.toFixed(2)),
    wholesalePrice: Number(effectiveWholesale.toFixed(2)),
    discountPercent: 0,
    discountAmount: 0,
    lineTotal,
    category: match.product?.category || detectedCategory,
    brand: detectedBrand || match.product?.brand || '',
    unit: match.product?.unit || 'قطعة',
    warehouse: match.product?.warehouse || params.defaultWarehouse,
    imei: '',
    requiresImei: match.product?.requiresImei ?? detectedCategory === 'smartphone',
    minStock: match.product?.minStock ?? 2,
    warrantyMonths: match.product?.warrantyMonths ?? (detectedCategory === 'smartphone' ? 12 : 0),
    notes: '',
    matchedProductId: match.product?.id || '',
    matchedProductName: match.product?.name || '',
    matchConfidence: match.confidence,
    actionMode: match.product ? 'match_existing' : 'create_new',
    updateCatalogPrices: false,
  };
}

function parseFallbackRowStrict(
  cells: string[],
  rawText: string,
  pageNumber: number,
  idx: number,
  existingProducts: Product[],
  defaultWarehouse: WarehouseCode,
  defaultMarkupPercent: number
): ParsedImportedItem | null {
  const cleanLine = normalizeDigits(rawText);
  if (!cleanLine || cleanLine.length < 3) return null;
  if (SKIP_LINE_PATTERNS.some((re) => re.test(cleanLine))) return null;

  const tokens = cells.length >= 2 ? cells : cleanLine.split(/\s+/);
  const numericCandidates: { idx: number; val: number }[] = [];
  const textParts: string[] = [];

  tokens.forEach((tok, tIdx) => {
    const cleaned = normalizeDigits(tok);
    if (!cleaned) return;

    // Ignore long barcodes / IMEI / phone numbers (8+ digits) — strict 3-field mode
    if (/^\+?\d{8,}$/.test(cleaned.replace(/[\s-]/g, ''))) {
      return;
    }
    // Ignore dates like 2026-11-20 or 20/11/2026
    if (/^\d{1,4}[-/]\d{1,2}[-/]\d{1,4}$/.test(cleaned)) {
      return;
    }
    // Ignore leading/trailing row index ("1", "2", "1.") when other numbers exist
    if ((tIdx === 0 || tIdx === tokens.length - 1) && /^\d{1,3}\.?$/.test(cleaned) && tokens.length >= 3) {
      const rowNum = Number(cleaned.replace('.', ''));
      if (rowNum >= 1 && rowNum <= 300) {
        const otherNums = tokens.filter(
          (other, oIdx) => oIdx !== tIdx && parseNumericToken(other) !== null
        );
        if (otherNums.length >= 2) return;
      }
    }

    const num = parseNumericToken(cleaned);
    if (num !== null && num > 0) {
      numericCandidates.push({ idx: tIdx, val: num });
    } else {
      const stripped = cleaned.replace(/^[-:|•·─━═_]+|[-:|•·─━═_]+$/g, '').trim();
      if (stripped) textParts.push(stripped);
    }
  });

  // Strict rule: in fallback mode (no table header), NEVER import a row without numbers!
  if (numericCandidates.length === 0) return null;

  const name = cleanItemName(textParts.join(' '));
  if (!name || name.length < 2 || !/[\p{L}]/u.test(name)) return null;
  if (SKIP_LINE_PATTERNS.some((re) => re.test(name))) return null;

  let qty = 1;
  let unitPrice = 0;
  const nums = numericCandidates.map((n) => n.val);

  if (nums.length >= 3) {
    // Look for exact mathematical triplet q * p ≈ total
    let matched = false;
    for (let i = 0; i < nums.length && !matched; i++) {
      for (let j = 0; j < nums.length && !matched; j++) {
        if (i === j) continue;
        for (let k = 0; k < nums.length && !matched; k++) {
          if (k === i || k === j) continue;
          const a = nums[i];
          const b = nums[j];
          const c = nums[k];
          const tol = Math.max(0.5, c * 0.02);
          if (Math.abs(a * b - c) <= tol) {
            if (Number.isInteger(a) && a <= b) {
              qty = a;
              unitPrice = b;
            } else if (Number.isInteger(b) && b <= a) {
              qty = b;
              unitPrice = a;
            } else {
              qty = Math.min(a, b);
              unitPrice = Math.max(a, b);
            }
            matched = true;
          }
        }
      }
    }
    if (!matched) {
      const sorted = [...nums].sort((a, b) => a - b);
      qty = Number.isInteger(sorted[0]) && sorted[0] <= 500 ? sorted[0] : 1;
      unitPrice = sorted[1] ?? sorted[0];
    }
  } else if (nums.length === 2) {
    const [n1, n2] = nums;
    if (Number.isInteger(n1) && n1 <= 500 && n2 > n1) {
      qty = n1;
      unitPrice = n2;
    } else if (Number.isInteger(n2) && n2 <= 500 && n1 > n2) {
      qty = n2;
      unitPrice = n1;
    } else {
      qty = 1;
      unitPrice = Math.max(n1, n2);
    }
  } else {
    qty = 1;
    unitPrice = nums[0];
  }

  return makeCleanImportedItem({
    name,
    qty,
    unitPrice,
    pageNumber,
    idx,
    sourceLine: cleanLine,
    existingProducts,
    defaultWarehouse,
    defaultMarkupPercent,
  });
}

export interface StructuredParseOutput {
  items: ParsedImportedItem[];
  detectedColumns: DetectedTableColumn[];
  activeMapping: ColumnMappingOverride;
  ignoredLinesCount: number;
}

export function parseStructuredLinesDetailed(
  rawLines: RawExtractedLine[],
  existingProducts: Product[],
  options: {
    reverseArabic?: boolean;
    defaultWarehouse?: WarehouseCode;
    defaultMarkupPercent?: number;
    columnOverride?: ColumnMappingOverride | null;
  } = {}
): StructuredParseOutput {
  const reverseArabic = Boolean(options.reverseArabic);
  const defaultWarehouse = options.defaultWarehouse || 'main';
  const defaultMarkupPercent = options.defaultMarkupPercent ?? 0;

  let firstDetectedColumns: DetectedTableColumn[] = [];
  let activeZones: SpatialColumnZone[] | null = null;
  let activeColumns: DetectedTableColumn[] | null = null;
  let activeMapping = {
    nameCol: null as number | null,
    qtyCol: null as number | null,
    priceCol: null as number | null,
    totalCol: null as number | null,
  };

  // Pre-scan to see if ANY table header exists in the entire file.
  // If a table header exists, we STRICTLY ignore everything above the first header!
  let fileHasAnyTableHeader = false;
  for (const line of rawLines) {
    if (line.positionedCells && line.positionedCells.length >= 2) {
      const probe = buildSpatialColumnZones(line.positionedCells, reverseArabic);
      if (probe.isHeader) {
        fileHasAnyTableHeader = true;
        break;
      }
    } else if (line.cells.length >= 2) {
      const probe = detectCellArrayHeader(line.cells, reverseArabic);
      if (probe.isHeader) {
        fileHasAnyTableHeader = true;
        break;
      }
    }
  }

  const items: ParsedImportedItem[] = [];
  let ignoredLinesCount = 0;
  let stoppedOnPage: number | null = null;
  let lastItemRowY: number | null = null;
  let lastItemPage: number | null = null;

  rawLines.forEach((line, idx) => {
    const transformedText = reverseArabic
      ? reverseArabicRuns(normalizeDigits(line.text))
      : normalizeDigits(line.text);

    if (!transformedText) {
      ignoredLinesCount += 1;
      return;
    }

    // 1. Check if this row is a Table Header row (re-syncs columns on every page / table)
    if (line.positionedCells && line.positionedCells.length >= 2) {
      const spatialHeader = buildSpatialColumnZones(line.positionedCells, reverseArabic);
      if (spatialHeader.isHeader) {
        activeColumns = spatialHeader.columns;
        activeZones = spatialHeader.zones;
        if (firstDetectedColumns.length === 0) {
          firstDetectedColumns = spatialHeader.columns;
        }
        activeMapping = resolveMappingFromColumns(spatialHeader.columns, options.columnOverride);
        stoppedOnPage = null;
        lastItemRowY = null;
        ignoredLinesCount += 1;
        return;
      }
    } else if (line.cells.length >= 2) {
      const arrHeader = detectCellArrayHeader(line.cells, reverseArabic);
      if (arrHeader.isHeader) {
        activeColumns = arrHeader.columns;
        activeZones = null;
        if (firstDetectedColumns.length === 0) {
          firstDetectedColumns = arrHeader.columns;
        }
        activeMapping = resolveMappingFromColumns(arrHeader.columns, options.columnOverride);
        stoppedOnPage = null;
        lastItemRowY = null;
        ignoredLinesCount += 1;
        return;
      }
    }

    // 2. If the document has a table header, strictly ignore everything BEFORE the header!
    if (fileHasAnyTableHeader && !activeColumns) {
      ignoredLinesCount += 1;
      return;
    }

    // 3. If we already reached the table footer/totals on this page, ignore everything below it on this page!
    if (stoppedOnPage === line.page) {
      ignoredLinesCount += 1;
      return;
    }

    // 4. Detect table footer / summary row -> stop capturing on this page
    if (
      activeColumns &&
      items.length > 0 &&
      TABLE_FOOTER_END_PATTERNS.some((re) => re.test(transformedText))
    ) {
      stoppedOnPage = line.page;
      lastItemRowY = null;
      ignoredLinesCount += 1;
      return;
    }

    // 5. Skip general metadata / noise rows
    if (SKIP_LINE_PATTERNS.some((re) => re.test(transformedText))) {
      ignoredLinesCount += 1;
      return;
    }

    // 6. Spatial PDF Table Extraction using exact X-coordinate Column Zones
    if (activeZones && line.positionedCells && line.positionedCells.length > 0) {
      const buckets: { xLeft: number; xCenter: number; text: string }[][] = activeZones.map(() => []);

      for (const chunk of line.positionedCells) {
        const chunkText = reverseArabic
          ? reverseArabicRuns(normalizeDigits(chunk.text))
          : normalizeDigits(chunk.text);
        if (!chunkText) continue;

        let targetIdx = activeZones.findIndex(
          (z) => chunk.xCenter >= z.zoneMin && chunk.xCenter < z.zoneMax
        );
        if (targetIdx === -1) {
          // Nearest zone center fallback
          let bestDist = Infinity;
          activeZones.forEach((z, zIdx) => {
            const dist = Math.abs(chunk.xCenter - z.xCenter);
            if (dist < bestDist) {
              bestDist = dist;
              targetIdx = zIdx;
            }
          });
        }

        // Smart spillover rescue: if a purely non-numeric text fragment landed inside a numeric column
        // immediately adjacent to the Name column, pull it back into the Name column!
        if (
          activeMapping.nameCol !== null &&
          targetIdx !== activeMapping.nameCol &&
          Math.abs(targetIdx - activeMapping.nameCol) === 1 &&
          isPurelyNonNumericText(chunkText) &&
          (targetIdx === activeMapping.qtyCol ||
            targetIdx === activeMapping.priceCol ||
            targetIdx === activeMapping.totalCol)
        ) {
          targetIdx = activeMapping.nameCol;
        }

        if (targetIdx >= 0 && targetIdx < buckets.length) {
          buckets[targetIdx].push({
            xLeft: chunk.xLeft,
            xCenter: chunk.xCenter,
            text: chunkText,
          });
        }
      }

      const nameRaw =
        activeMapping.nameCol !== null ? joinChunksNaturally(buckets[activeMapping.nameCol]) : '';
      const qtyRaw =
        activeMapping.qtyCol !== null ? joinChunksNaturally(buckets[activeMapping.qtyCol]) : '';
      const priceRaw =
        activeMapping.priceCol !== null ? joinChunksNaturally(buckets[activeMapping.priceCol]) : '';
      const totalRaw =
        activeMapping.totalCol !== null ? joinChunksNaturally(buckets[activeMapping.totalCol]) : '';

      const qtyVal = qtyRaw ? extractFirstNumberFromCell(qtyRaw) : null;
      const priceVal = priceRaw ? extractFirstNumberFromCell(priceRaw) : null;
      const totalVal = totalRaw ? extractFirstNumberFromCell(totalRaw) : null;

      // Check for wrapped 2nd-line item name (text ONLY in Name column, zero numbers in qty/price/total)
      const isTightVerticalContinuation =
        lastItemPage === line.page &&
        lastItemRowY !== null &&
        line.y !== undefined &&
        Math.abs(lastItemRowY - line.y) <= Math.max(22, (line.avgH || 10) * 2.4);

      if (
        nameRaw &&
        qtyVal === null &&
        priceVal === null &&
        totalVal === null &&
        isTightVerticalContinuation &&
        items.length > 0 &&
        !TABLE_FOOTER_END_PATTERNS.some((re) => re.test(nameRaw))
      ) {
        const prev = items[items.length - 1];
        const extraName = cleanItemName(nameRaw);
        if (extraName && /[\p{L}]/u.test(extraName) && prev.name.length + extraName.length < 155) {
          prev.name = `${prev.name} ${extraName}`.trim();
          prev.sourceLine = `${prev.sourceLine} ${extraName}`;
          const rematch = matchExistingProduct(prev.name, '', '', existingProducts);
          if (rematch.product) {
            prev.matchedProductId = rematch.product.id;
            prev.matchedProductName = rematch.product.name;
            prev.matchConfidence = rematch.confidence;
            prev.actionMode = 'match_existing';
          }
          lastItemRowY = line.y ?? lastItemRowY;
          return;
        }
      }

      // Strict table row rule: MUST have an item name AND at least one valid numeric value in Qty, Price, or Total!
      const hasNumericTableSignal =
        (qtyVal !== null && qtyVal > 0) ||
        (priceVal !== null && priceVal >= 0 && priceRaw.length > 0) ||
        (totalVal !== null && totalVal > 0);

      if (!nameRaw || !hasNumericTableSignal) {
        ignoredLinesCount += 1;
        return;
      }

      const finalQty = qtyVal !== null && qtyVal > 0 ? qtyVal : 1;
      let finalPrice = 0;
      if (priceVal !== null && priceVal >= 0) {
        finalPrice = priceVal;
      } else if (totalVal !== null && totalVal > 0 && finalQty > 0) {
        // Only derive unit price from Total if Price column wasn't present or was empty
        finalPrice = Number((totalVal / finalQty).toFixed(2));
      }

      const built = makeCleanImportedItem({
        name: nameRaw,
        qty: finalQty,
        unitPrice: finalPrice,
        pageNumber: line.page,
        idx,
        sourceLine: transformedText,
        existingProducts,
        defaultWarehouse,
        defaultMarkupPercent,
      });

      if (built) {
        items.push(built);
        lastItemRowY = line.y ?? null;
        lastItemPage = line.page;
      } else {
        ignoredLinesCount += 1;
      }
      return;
    }

    // 7. Spreadsheet / CSV / Delimited Table Extraction using detected column indices
    if (activeColumns && line.cells.length >= 2) {
      const transformedCells = line.cells.map((c) => {
        const norm = normalizeDigits(c);
        return reverseArabic ? reverseArabicRuns(norm) : norm;
      });

      const nameRaw =
        activeMapping.nameCol !== null ? transformedCells[activeMapping.nameCol] || '' : '';
      const qtyRaw =
        activeMapping.qtyCol !== null ? transformedCells[activeMapping.qtyCol] || '' : '';
      const priceRaw =
        activeMapping.priceCol !== null ? transformedCells[activeMapping.priceCol] || '' : '';
      const totalRaw =
        activeMapping.totalCol !== null ? transformedCells[activeMapping.totalCol] || '' : '';

      const qtyVal = qtyRaw ? extractFirstNumberFromCell(qtyRaw) : null;
      const priceVal = priceRaw ? extractFirstNumberFromCell(priceRaw) : null;
      const totalVal = totalRaw ? extractFirstNumberFromCell(totalRaw) : null;

      const hasNumericTableSignal =
        (qtyVal !== null && qtyVal > 0) ||
        (priceVal !== null && priceVal >= 0 && priceRaw.length > 0) ||
        (totalVal !== null && totalVal > 0);

      if (!nameRaw || !hasNumericTableSignal) {
        ignoredLinesCount += 1;
        return;
      }

      const finalQty = qtyVal !== null && qtyVal > 0 ? qtyVal : 1;
      let finalPrice = 0;
      if (priceVal !== null && priceVal >= 0) {
        finalPrice = priceVal;
      } else if (totalVal !== null && totalVal > 0 && finalQty > 0) {
        finalPrice = Number((totalVal / finalQty).toFixed(2));
      }

      const built = makeCleanImportedItem({
        name: nameRaw,
        qty: finalQty,
        unitPrice: finalPrice,
        pageNumber: line.page,
        idx,
        sourceLine: transformedText,
        existingProducts,
        defaultWarehouse,
        defaultMarkupPercent,
      });

      if (built) {
        items.push(built);
      } else {
        ignoredLinesCount += 1;
      }
      return;
    }

    // 8. Strict Fallback Mode (only when the entire document had NO recognizable table header)
    const transformedCells = line.cells.map((c) => {
      const norm = normalizeDigits(c);
      return reverseArabic ? reverseArabicRuns(norm) : norm;
    });
    const fallbackItem = parseFallbackRowStrict(
      transformedCells,
      transformedText,
      line.page,
      idx,
      existingProducts,
      defaultWarehouse,
      defaultMarkupPercent
    );
    if (fallbackItem) {
      items.push(fallbackItem);
    } else {
      ignoredLinesCount += 1;
    }
  });

  const finalMapping = resolveMappingFromColumns(firstDetectedColumns, options.columnOverride);

  return {
    items,
    detectedColumns: firstDetectedColumns,
    activeMapping: {
      nameCol: finalMapping.nameCol,
      qtyCol: finalMapping.qtyCol,
      priceCol: finalMapping.priceCol,
    },
    ignoredLinesCount,
  };
}

export function parseStructuredLinesToItems(
  rawLines: RawExtractedLine[],
  existingProducts: Product[],
  options: {
    reverseArabic?: boolean;
    defaultWarehouse?: WarehouseCode;
    defaultMarkupPercent?: number;
    columnOverride?: ColumnMappingOverride | null;
  } = {}
): ParsedImportedItem[] {
  return parseStructuredLinesDetailed(rawLines, existingProducts, options).items;
}

async function extractLinesFromPdf(file: File): Promise<{
  pageCount: number;
  rawLines: RawExtractedLine[];
}> {
  const arrayBuffer = await file.arrayBuffer();
  const data = new Uint8Array(arrayBuffer);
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

  const rawLines: RawExtractedLine[] = [];

  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
    const page = await pdf.getPage(pageNum);
    const content = await page.getTextContent();

    interface PositionedChunk {
      x: number;
      y: number;
      width: number;
      height: number;
      str: string;
    }

    const chunks: PositionedChunk[] = [];
    for (const item of content.items) {
      if (!('str' in item)) continue;
      const str = normalizeDigits(String(item.str || ''));
      if (!str) continue;
      const tx = item.transform;
      const x = tx[4] ?? 0;
      const y = tx[5] ?? 0;
      const height = Math.abs(tx[3] || item.height || 10);
      const width = Math.max(2, item.width || str.length * (height * 0.48));
      chunks.push({ x, y, width, height, str });
    }

    // Group chunks into visual horizontal rows by Y-coordinate (PDF Y grows bottom-to-top)
    chunks.sort((a, b) => b.y - a.y || a.x - b.x);

    const visualRows: { y: number; avgH: number; items: PositionedChunk[] }[] = [];
    for (const chunk of chunks) {
      const matchRow = visualRows.find(
        (r) => Math.abs(r.y - chunk.y) <= Math.max(4, Math.max(r.avgH, chunk.height) * 0.55)
      );
      if (matchRow) {
        matchRow.items.push(chunk);
        matchRow.avgH = (matchRow.avgH + chunk.height) / 2;
      } else {
        visualRows.push({ y: chunk.y, avgH: chunk.height, items: [chunk] });
      }
    }

    // Sort visual rows top-to-bottom
    visualRows.sort((a, b) => b.y - a.y);

    for (const row of visualRows) {
      // Canonical left-to-right spatial merge into positioned cells
      const ltrChunks = [...row.items].sort((a, b) => a.x - b.x);
      const cellGroups: PositionedChunk[][] = [];

      for (const ch of ltrChunks) {
        const lastGroup = cellGroups[cellGroups.length - 1];
        if (!lastGroup) {
          cellGroups.push([ch]);
          continue;
        }
        const prev = lastGroup[lastGroup.length - 1];
        const prevRight = prev.x + prev.width;
        const gap = ch.x - prevRight;
        const colThreshold = Math.max(10, Math.min(ch.height, prev.height) * 1.15);

        if (gap > colThreshold) {
          cellGroups.push([ch]);
        } else {
          lastGroup.push(ch);
        }
      }

      const positionedCells: PositionedCell[] = cellGroups
        .map((group) => {
          const xLeft = Math.min(...group.map((g) => g.x));
          const xRight = Math.max(...group.map((g) => g.x + g.width));
          const xCenter = (xLeft + xRight) / 2;
          const text = joinChunksNaturally(
            group.map((g) => ({
              xLeft: g.x,
              xCenter: g.x + g.width / 2,
              text: g.str,
            }))
          );
          return { xLeft, xRight, xCenter, text };
        })
        .filter((c) => c.text.length > 0);

      if (positionedCells.length === 0) continue;

      // Display text in natural reading order (RTL if row has Arabic, LTR otherwise)
      const rowJoined = positionedCells.map((c) => c.text).join(' ');
      const isRtlDisplay = /[\u0600-\u06FF]/.test(rowJoined);
      const displayCells = isRtlDisplay
        ? [...positionedCells].reverse().map((c) => c.text)
        : positionedCells.map((c) => c.text);

      const text = displayCells.join('  |  ').trim();
      if (text) {
        rawLines.push({
          page: pageNum,
          cells: displayCells,
          text,
          y: row.y,
          avgH: row.avgH,
          positionedCells,
        });
      }
    }
  }

  return { pageCount: pdf.numPages, rawLines };
}

async function extractLinesFromSpreadsheet(file: File): Promise<{
  pageCount: number;
  rawLines: RawExtractedLine[];
}> {
  const XLSX = await import('xlsx');
  const buf = await file.arrayBuffer();
  const workbook = XLSX.read(buf, { type: 'array' });
  const rawLines: RawExtractedLine[] = [];

  workbook.SheetNames.forEach((sheetName, sheetIdx) => {
    const sheet = workbook.Sheets[sheetName];
    const rows = XLSX.utils.sheet_to_json<(string | number | null)[]>(sheet, {
      header: 1,
      defval: '',
    });
    for (const r of rows) {
      // Keep column indices intact (do NOT drop empty middle cells!)
      const rawCells = r.map((v) => String(v ?? '').trim());
      while (rawCells.length > 0 && rawCells[rawCells.length - 1] === '') {
        rawCells.pop();
      }
      if (rawCells.some((c) => c.length > 0)) {
        rawLines.push({
          page: sheetIdx + 1,
          cells: rawCells,
          text: rawCells.filter(Boolean).join(' | '),
        });
      }
    }
  });

  return { pageCount: workbook.SheetNames.length || 1, rawLines };
}

async function extractLinesFromTextFile(file: File): Promise<{
  pageCount: number;
  rawLines: RawExtractedLine[];
}> {
  const txt = await file.text();
  const lines = txt.split(/\r?\n/);
  const rawLines: RawExtractedLine[] = [];
  for (const l of lines) {
    const trimmed = l.trim();
    if (!trimmed) continue;
    const cells = trimmed.includes('\t')
      ? trimmed.split('\t').map((s) => s.trim())
      : trimmed.includes(',')
      ? trimmed.split(',').map((s) => s.trim())
      : trimmed.includes('|')
      ? trimmed.split('|').map((s) => s.trim())
      : [trimmed];
    rawLines.push({ page: 1, cells, text: trimmed });
  }
  return { pageCount: 1, rawLines };
}

async function sniffPdfSignature(file: File): Promise<boolean> {
  const lower = (file.name || '').toLowerCase();
  if (lower.endsWith('.pdf') || file.type === 'application/pdf') return true;
  try {
    const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
    return String.fromCharCode(...head.slice(0, 5)) === '%PDF-';
  } catch {
    return false;
  }
}

export async function parseProductFile(
  file: File,
  existingProducts: Product[],
  options: {
    defaultWarehouse?: WarehouseCode;
    defaultMarkupPercent?: number;
  } = {}
): Promise<ParsedFileResult> {
  const lower = (file.name || '').toLowerCase();
  let fileType: ParsedFileResult['fileType'] = 'pdf';
  let extracted: { pageCount: number; rawLines: RawExtractedLine[] };

  if (await sniffPdfSignature(file)) {
    fileType = 'pdf';
    extracted = await extractLinesFromPdf(file);
  } else if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
    fileType = 'excel';
    extracted = await extractLinesFromSpreadsheet(file);
  } else if (lower.endsWith('.csv')) {
    fileType = 'csv';
    extracted = await extractLinesFromSpreadsheet(file);
  } else {
    fileType = 'text';
    extracted = await extractLinesFromTextFile(file);
  }

  const detectedReverseArabic =
    fileType === 'pdf' && detectLikelyReversedArabic(extracted.rawLines.map((l) => l.text));

  const detailed = parseStructuredLinesDetailed(extracted.rawLines, existingProducts, {
    reverseArabic: detectedReverseArabic,
    defaultWarehouse: options.defaultWarehouse,
    defaultMarkupPercent: options.defaultMarkupPercent ?? 0,
  });

  return {
    fileName: file.name,
    fileType,
    pageCount: extracted.pageCount,
    rawLines: extracted.rawLines,
    items: detailed.items,
    detectedReverseArabic,
    detectedColumns: detailed.detectedColumns,
    activeMapping: detailed.activeMapping,
    ignoredLinesCount: detailed.ignoredLinesCount,
  };
}
