import { DEFAULT_BRAND_LOGO_URL } from '../components/BrandLogo';
import { buildPdfFromJpegPages, triggerPdfDownload } from './statementPdf';
import { buildWhatsAppUrl, cleanPhoneForSave } from './whatsapp';
import { sendBackgroundWaDocument } from './whatsappBackgroundClient';
import {
  isAnyCashboxAccountCode,
  isCreditReturnInvoice,
} from './multiCurrencyStatement';
import {
  ALL_CURRENCIES,
  CASHBOX_LABELS,
  CURRENCY_NAMES,
  CurrencyCode,
  formatMoney,
  InstallmentContract,
  INVOICE_TYPE_LABELS,
  Invoice,
  PAYMENT_METHOD_LABELS,
  REPAIR_CARD_TYPE_LABELS,
  REPAIR_STATUS_LABELS,
  RepairCard,
  todayISO,
  VOUCHER_TYPE_LABELS,
  Voucher,
  WAREHOUSE_LABELS,
  WorkspaceSettings,
} from '../types/amh';

export const DEFAULT_DAILY_REPORT_WHATSAPP = '+967771418679';
const PREFS_STORAGE_PREFIX = 'amh_daily_report_prefs_v1_';
const IDB_NAME = 'amh_daily_pdf_vault_v1';
const IDB_STORE = 'daily_pdfs';

export interface DailyReportPrefs {
  enabled: boolean;
  targetPhone: string;
  scheduleTime: string; // HH:MM (24h), default "22:00"
  autoDownloadFile: boolean;
  includeEmptyDays: boolean;
  lastSentDates: Record<string, string>; // dateISO -> timestamp ISO
}

export interface DailyCurrencyTotals {
  currency: CurrencyCode;
  salesTotal: number;
  salesCount: number;
  salesReturnTotal: number;
  purchasesTotal: number;
  purchasesCount: number;
  purchasesReturnTotal: number;
  receiptsTotal: number;
  paymentsTotal: number;
  repairsTotal: number;
  repairsCollected: number;
  netCashMain: number;
  netCashMaintenance: number;
  netCashBank: number;
}

export interface DailyRepairActivity {
  card: RepairCard;
  activityLabel: string;
}

export interface DailyInstallmentActivity {
  id: string;
  contractNo: string;
  customerName: string;
  customerPhone?: string;
  deviceName: string;
  kindLabel: string;
  amount: number;
  notes: string;
}

export interface DailyComprehensiveReportData {
  dateISO: string;
  arabicWeekday: string;
  hijriDate: string;
  generatedAtText: string;
  invoices: Invoice[];
  repairs: DailyRepairActivity[];
  vouchers: Voucher[];
  installmentEvents: DailyInstallmentActivity[];
  currencySummaries: DailyCurrencyTotals[];
  totalMovementsCount: number;
  totalInvoiceItemsCount: number;
  totalVoucherLinesCount: number;
}

export interface SavedDailyPdfRecord {
  id: string; // `${ownerId}__${dateISO}`
  ownerId: string;
  dateISO: string;
  arabicWeekday: string;
  filename: string;
  sizeBytes: number;
  pageCount: number;
  invoicesCount: number;
  repairsCount: number;
  vouchersCount: number;
  installmentsCount: number;
  totalMovementsCount: number;
  createdAtISO: string;
  whatsappSentAt?: string;
  whatsappPhone?: string;
  blob: Blob;
}

export function extractRecordDateISO(value: unknown): string {
  if (!value) return '';
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) return trimmed.slice(0, 10);
    const parsed = new Date(trimmed);
    if (!Number.isNaN(parsed.getTime())) return toLocalDateISO(parsed);
    return '';
  }
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return toLocalDateISO(value);
  }
  if (typeof value === 'object') {
    const obj = value as { toDate?: () => Date; seconds?: number; _seconds?: number };
    if (typeof obj.toDate === 'function') {
      try {
        const d = obj.toDate();
        if (d instanceof Date && !Number.isNaN(d.getTime())) return toLocalDateISO(d);
      } catch {
        // ignore
      }
    }
    const secs = typeof obj.seconds === 'number' ? obj.seconds : obj._seconds;
    if (typeof secs === 'number' && Number.isFinite(secs)) {
      return toLocalDateISO(new Date(secs * 1000));
    }
  }
  return '';
}

export function toLocalDateISO(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function getArabicWeekday(dateISO: string): string {
  try {
    const [y, m, d] = dateISO.split('-').map(Number);
    const dt = new Date(y, (m || 1) - 1, d || 1);
    return new Intl.DateTimeFormat('ar-YE', { weekday: 'long' }).format(dt);
  } catch {
    return '';
  }
}

export function getHijriDateString(dateISO: string): string {
  try {
    const [y, m, d] = dateISO.split('-').map(Number);
    const dt = new Date(y, (m || 1) - 1, d || 1);
    return new Intl.DateTimeFormat('ar-SA-u-ca-islamic', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(dt);
  } catch {
    return '';
  }
}

export function getDefaultDailyReportPrefs(fallbackPhone?: string): DailyReportPrefs {
  const preferred =
    (fallbackPhone && fallbackPhone.trim()) || DEFAULT_DAILY_REPORT_WHATSAPP;
  return {
    enabled: true,
    targetPhone: preferred,
    scheduleTime: '23:59',
    autoDownloadFile: true,
    includeEmptyDays: true,
    lastSentDates: {},
  };
}

export function loadDailyReportPrefs(ownerId: string, fallbackPhone?: string): DailyReportPrefs {
  const defaults = getDefaultDailyReportPrefs(fallbackPhone);
  if (typeof window === 'undefined') return defaults;
  try {
    const raw = window.localStorage.getItem(`${PREFS_STORAGE_PREFIX}${ownerId || 'default'}`);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<DailyReportPrefs>;
    const rawSchedule =
      typeof parsed.scheduleTime === 'string' && /^\d{2}:\d{2}$/.test(parsed.scheduleTime)
        ? parsed.scheduleTime
        : defaults.scheduleTime;
    const normalizedSchedule =
      rawSchedule === '24:00' || rawSchedule === '22:00' ? '23:59' : rawSchedule;
    return {
      enabled: typeof parsed.enabled === 'boolean' ? parsed.enabled : defaults.enabled,
      targetPhone:
        typeof parsed.targetPhone === 'string' && parsed.targetPhone.trim()
          ? parsed.targetPhone.trim()
          : defaults.targetPhone,
      scheduleTime: normalizedSchedule,
      autoDownloadFile:
        typeof parsed.autoDownloadFile === 'boolean'
          ? parsed.autoDownloadFile
          : defaults.autoDownloadFile,
      includeEmptyDays:
        typeof parsed.includeEmptyDays === 'boolean'
          ? parsed.includeEmptyDays
          : defaults.includeEmptyDays,
      lastSentDates:
        parsed.lastSentDates && typeof parsed.lastSentDates === 'object'
          ? parsed.lastSentDates
          : {},
    };
  } catch {
    return defaults;
  }
}

export function saveDailyReportPrefs(ownerId: string, prefs: DailyReportPrefs): void {
  if (typeof window === 'undefined') return;
  try {
    // Keep only last 90 sent dates to keep localStorage lightweight
    const entries = Object.entries(prefs.lastSentDates || {})
      .sort(([a], [b]) => b.localeCompare(a))
      .slice(0, 90);
    const trimmed: DailyReportPrefs = {
      ...prefs,
      lastSentDates: Object.fromEntries(entries),
    };
    window.localStorage.setItem(
      `${PREFS_STORAGE_PREFIX}${ownerId || 'default'}`,
      JSON.stringify(trimmed)
    );
  } catch {
    // ignore storage errors
  }
}

/**
 * Extracts EVERY movement for a specific calendar date (YYYY-MM-DD):
 * - All invoices & every line item inside them
 * - All maintenance/repair cards created, updated, or delivered on that day & their spare parts
 * - All vouchers (receipts, payments, journals, opening) & every accounting debit/credit line
 * - All installment contracts created or installment payments collected on that day
 */
export function extractDailyReportData(
  dateISO: string,
  source: {
    invoices: Invoice[];
    repairs: RepairCard[];
    vouchers: Voucher[];
    installments: InstallmentContract[];
    settings: WorkspaceSettings;
  }
): DailyComprehensiveReportData {
  const cleanDate = (dateISO || todayISO()).slice(0, 10);
  const baseCur = source.settings.baseCurrency || 'YER';

  const dayInvoices = source.invoices
    .filter(
      (inv) =>
        inv &&
        inv.isDeleted !== true &&
        inv.status !== 'cancelled' &&
        (inv.date || '').slice(0, 10) === cleanDate
    )
    .sort((a, b) => a.invoiceNo.localeCompare(b.invoiceNo));

  const dayRepairs: DailyRepairActivity[] = [];
  for (const r of source.repairs) {
    if (!r || (r as { isDeleted?: boolean }).isDeleted === true) continue;
    const createdDate = extractRecordDateISO(r.createdAt);
    const deliveredDate = extractRecordDateISO(r.deliveredAt);
    const updatedDate = extractRecordDateISO(r.updatedAt);

    const tags: string[] = [];
    if (createdDate === cleanDate) tags.push('استلام جديد');
    if (deliveredDate === cleanDate) tags.push('تم التسليم');
    if (updatedDate === cleanDate && tags.length === 0) {
      tags.push(`تحديث: ${REPAIR_STATUS_LABELS[r.status] || r.status}`);
    }
    if (tags.length > 0) {
      dayRepairs.push({
        card: r,
        activityLabel: tags.join(' + '),
      });
    }
  }
  dayRepairs.sort((a, b) => a.card.ticketNo.localeCompare(b.card.ticketNo));

  const dayVouchers = source.vouchers
    .filter(
      (v) =>
        v &&
        v.isDeleted !== true &&
        v.status !== 'reversed' &&
        (v.date || '').slice(0, 10) === cleanDate
    )
    .sort((a, b) => a.voucherNo.localeCompare(b.voucherNo));

  const dayInstallmentEvents: DailyInstallmentActivity[] = [];
  for (const c of source.installments) {
    const createdDate = extractRecordDateISO(c.createdAt);
    if (createdDate === cleanDate) {
      dayInstallmentEvents.push({
        id: `inst_new_${c.id}`,
        contractNo: c.contractNo,
        customerName: c.customerName,
        customerPhone: c.customerPhone,
        deviceName: c.deviceName,
        kindLabel: 'عقد تقسيط جديد',
        amount: c.downPayment,
        notes: `إجمالي العقد: ${formatMoney(c.totalPrice, baseCur)} | مقدم: ${formatMoney(c.downPayment, baseCur)} | ${c.monthsCount} قسط`,
      });
    }
    for (const s of c.schedule || []) {
      if (s.status === 'paid' && (s.paidDate || '').slice(0, 10) === cleanDate) {
        dayInstallmentEvents.push({
          id: `inst_pay_${c.id}_${s.index}`,
          contractNo: c.contractNo,
          customerName: c.customerName,
          customerPhone: c.customerPhone,
          deviceName: c.deviceName,
          kindLabel: `تحصيل القسط رقم ${s.index}`,
          amount: s.paidAmount || s.amount,
          notes: `استحقاق: ${s.dueDate} | المتبقي على العقد: ${formatMoney(c.remainingTotal, baseCur)}`,
        });
      }
    }
  }

  // Build isolated per-currency summaries (zero currency mixing)
  const map = new Map<CurrencyCode, DailyCurrencyTotals>();
  const ensure = (cur: CurrencyCode): DailyCurrencyTotals => {
    let entry = map.get(cur);
    if (!entry) {
      entry = {
        currency: cur,
        salesTotal: 0,
        salesCount: 0,
        salesReturnTotal: 0,
        purchasesTotal: 0,
        purchasesCount: 0,
        purchasesReturnTotal: 0,
        receiptsTotal: 0,
        paymentsTotal: 0,
        repairsTotal: 0,
        repairsCollected: 0,
        netCashMain: 0,
        netCashMaintenance: 0,
        netCashBank: 0,
      };
      map.set(cur, entry);
    }
    return entry;
  };

  for (const inv of dayInvoices) {
    const s = ensure(inv.currency || baseCur);
    if (inv.invoiceType === 'sale') {
      s.salesTotal += inv.total;
      s.salesCount += 1;
    } else if (inv.invoiceType === 'sale_return') {
      s.salesReturnTotal += inv.total;
    } else if (inv.invoiceType === 'purchase') {
      s.purchasesTotal += inv.total;
      s.purchasesCount += 1;
    } else if (inv.invoiceType === 'purchase_return') {
      s.purchasesReturnTotal += inv.total;
    }
  }

  for (const rep of dayRepairs) {
    const s = ensure(rep.card.currency || baseCur);
    s.repairsTotal += rep.card.totalCost || 0;
    s.repairsCollected +=
      rep.card.status === 'delivered'
        ? Math.max(rep.card.advancePaid || 0, (rep.card.totalCost || 0) - (rep.card.remainingAmount || 0))
        : rep.card.advancePaid || 0;
  }

  const invByRef = new Map<string, Invoice>();
  for (const inv of source.invoices) {
    if (!inv || inv.isDeleted === true || inv.status === 'cancelled') continue;
    if (inv.invoiceNo) invByRef.set(String(inv.invoiceNo).trim(), inv);
    if (inv.id) invByRef.set(String(inv.id).trim(), inv);
    if (inv.originalNo) invByRef.set(String(inv.originalNo).trim(), inv);
  }

  for (const v of dayVouchers) {
    const s = ensure(v.currency || baseCur);
    if (v.voucherType === 'receipt') {
      s.receiptsTotal += v.totalAmount;
    } else if (v.voucherType === 'payment') {
      s.paymentsTotal += v.totalAmount;
    }
    const linkedInv =
      v.sourceModule === 'invoice' && v.sourceRef
        ? invByRef.get(String(v.sourceRef).trim())
        : undefined;
    const isCreditRetVoucher = Boolean(linkedInv && isCreditReturnInvoice(linkedInv));
    for (const line of v.lines || []) {
      if (isCreditRetVoucher && isAnyCashboxAccountCode(line.accountCode)) continue;
      const diff = (line.debit || 0) - (line.credit || 0);
      if (line.accountCode === '1101' || line.accountCode === '1102') s.netCashMain += diff;
      if (
        ['1103', '1104', '1105', '1106', '1107', '1108', '1109', '1110', '1120'].includes(line.accountCode)
      ) {
        s.netCashBank += diff;
      }
    }
  }

  // Always include baseCurrency even if empty
  ensure(baseCur);

  const currencySummaries = ALL_CURRENCIES.map((c) => map.get(c)).filter(
    (x): x is DailyCurrencyTotals =>
      x !== undefined &&
      (x.currency === baseCur ||
        x.salesCount > 0 ||
        x.purchasesCount > 0 ||
        x.salesReturnTotal > 0 ||
        x.purchasesReturnTotal > 0 ||
        x.receiptsTotal > 0 ||
        x.paymentsTotal > 0 ||
        x.repairsTotal > 0 ||
        x.repairsCollected > 0 ||
        Math.abs(x.netCashMain) > 0.001 ||
        Math.abs(x.netCashMaintenance) > 0.001 ||
        Math.abs(x.netCashBank) > 0.001)
  );

  const now = new Date();
  const timeStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

  return {
    dateISO: cleanDate,
    arabicWeekday: getArabicWeekday(cleanDate),
    hijriDate: getHijriDateString(cleanDate),
    generatedAtText: `${todayISO()} الساعة ${timeStr}`,
    invoices: dayInvoices,
    repairs: dayRepairs,
    vouchers: dayVouchers,
    installmentEvents: dayInstallmentEvents,
    currencySummaries,
    totalMovementsCount:
      dayInvoices.length + dayRepairs.length + dayVouchers.length + dayInstallmentEvents.length,
    totalInvoiceItemsCount: dayInvoices.reduce((s, i) => s + (i.items?.length || 0), 0),
    totalVoucherLinesCount: dayVouchers.reduce((s, v) => s + (v.lines?.length || 0), 0),
  };
}

// =============================================================================
// High-Resolution Multi-Page A4 Arabic RTL PDF Builder
// =============================================================================

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    if (!src) {
      resolve(null);
      return;
    }
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function truncateText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (!text) return '';
  if (ctx.measureText(text).width <= maxWidth) return text;
  let cut = text;
  while (cut.length > 1 && ctx.measureText(`${cut}...`).width > maxWidth) {
    cut = cut.slice(0, -1);
  }
  return `${cut}...`;
}

function canvasToJpegBytes(canvas: HTMLCanvasElement, quality = 0.91): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      async (blob) => {
        if (!blob) {
          reject(new Error('تعذر تحويل صفحة التقرير إلى PDF'));
          return;
        }
        const buf = await blob.arrayBuffer();
        resolve(new Uint8Array(buf));
      },
      'image/jpeg',
      quality
    );
  });
}

export async function generateDailyComprehensivePdf(
  report: DailyComprehensiveReportData,
  settings: WorkspaceSettings
): Promise<{ file: File; blob: Blob; blobUrl: string; filename: string; pageCount: number }> {
  const W = 1240;
  const H = 1754;
  const PAD = 50;
  const innerLeft = PAD + 14;
  const innerRight = W - PAD - 14;
  const innerW = innerRight - innerLeft;
  const BOTTOM_SAFE_Y = H - PAD - 46;
  const accent = settings.invoiceAccentColor || '#0369A1';
  const baseCur = settings.baseCurrency || 'YER';

  const logoSrc = settings.companyLogo?.trim() || DEFAULT_BRAND_LOGO_URL;
  const logoImg = await loadImage(logoSrc);

  const canvases: HTMLCanvasElement[] = [];
  let canvas!: HTMLCanvasElement;
  let ctx!: CanvasRenderingContext2D;
  let y = 0;

  const fullDateLabel = [
    report.arabicWeekday ? `يوم ${report.arabicWeekday}` : '',
    report.dateISO,
    report.hijriDate ? `(${report.hijriDate})` : '',
  ]
    .filter(Boolean)
    .join(' — ');

  const startNewPage = (isFirst: boolean) => {
    canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    ctx = canvas.getContext('2d')!;
    canvases.push(canvas);

    // Pure white A4 background
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, W, H);

    // Crystal Double Border Frame
    ctx.strokeStyle = '#0F172A';
    ctx.lineWidth = 3;
    ctx.strokeRect(PAD - 10, PAD - 10, W - (PAD - 10) * 2, H - (PAD - 10) * 2);
    ctx.strokeStyle = '#94A3B8';
    ctx.lineWidth = 1.2;
    ctx.strokeRect(PAD - 4, PAD - 4, W - (PAD - 4) * 2, H - (PAD - 4) * 2);

    // Top Accent Strip
    ctx.fillStyle = accent;
    ctx.fillRect(innerLeft, PAD + 4, innerW, 8);

    ctx.direction = 'rtl';
    y = PAD + 22;

    if (isFirst) {
      // 3-Column Header
      const logoBox = 90;
      const logoX = innerRight - logoBox;
      ctx.save();
      ctx.fillStyle = '#FFFFFF';
      ctx.strokeStyle = '#CBD5E1';
      ctx.lineWidth = 1.5;
      ctx.fillRect(logoX, y, logoBox, logoBox);
      ctx.strokeRect(logoX, y, logoBox, logoBox);
      if (logoImg) {
        const sc = Math.min((logoBox - 10) / logoImg.width, (logoBox - 10) / logoImg.height);
        const dw = logoImg.width * sc;
        const dh = logoImg.height * sc;
        ctx.drawImage(logoImg, logoX + (logoBox - dw) / 2, y + (logoBox - dh) / 2, dw, dh);
      } else {
        ctx.fillStyle = accent;
        ctx.fillRect(logoX, y, logoBox, logoBox);
        ctx.fillStyle = '#FFFFFF';
        ctx.font = 'bold 26px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('AMH', logoX + logoBox / 2, y + logoBox / 2);
      }
      ctx.restore();

      // Company info
      const compRight = logoX - 14;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'top';
      ctx.fillStyle = accent;
      ctx.font = 'bold 26px "Cairo", "Tajawal", system-ui, sans-serif';
      ctx.fillText(truncateText(ctx, settings.companyName || 'AMH للمحاسبة', 340), compRight, y + 4);
      ctx.fillStyle = '#334155';
      ctx.font = '15px "Cairo", "Tajawal", system-ui, sans-serif';
      if (settings.companyAddress) {
        ctx.fillText(truncateText(ctx, settings.companyAddress, 340), compRight, y + 38);
      }
      const contactLine = [
        settings.companyPhone ? `هاتف: ${settings.companyPhone}` : '',
        settings.taxNumber ? `ضريبي: ${settings.taxNumber}` : '',
      ]
        .filter(Boolean)
        .join('  |  ');
      if (contactLine) {
        ctx.fillText(truncateText(ctx, contactLine, 340), compRight, y + 64);
      }

      // Center Title Box
      const titleBoxW = 315;
      const titleBoxX = innerLeft + (innerW - titleBoxW) / 2 + 12;
      ctx.fillStyle = '#F8FAFC';
      ctx.strokeStyle = accent;
      ctx.lineWidth = 2.5;
      ctx.fillRect(titleBoxX, y + 2, titleBoxW, 88);
      ctx.strokeRect(titleBoxX, y + 2, titleBoxW, 88);

      ctx.fillStyle = accent;
      ctx.font = 'bold 23px "Cairo", "Tajawal", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('التقرير اليومي الشامل المفصّل', titleBoxX + titleBoxW / 2, y + 14);

      ctx.fillStyle = '#0F172A';
      ctx.font = 'bold 15.5px "Cairo", "Tajawal", system-ui, sans-serif';
      ctx.fillText(
        truncateText(ctx, `${report.arabicWeekday ? `يوم ${report.arabicWeekday} — ` : ''}${report.dateISO}`, titleBoxW - 16),
        titleBoxX + titleBoxW / 2,
        y + 46
      );
      if (report.hijriDate) {
        ctx.fillStyle = '#475569';
        ctx.font = 'bold 13px "Cairo", "Tajawal", system-ui, sans-serif';
        ctx.fillText(truncateText(ctx, report.hijriDate, titleBoxW - 16), titleBoxX + titleBoxW / 2, y + 68);
      }

      // Left Meta Box
      const metaW = 265;
      const metaX = innerLeft;
      const metaRows: [string, string][] = [
        ['تاريخ التقرير', report.dateISO],
        ['اليوم', report.arabicWeekday || '—'],
        ['إجمالي الحركات', `${report.totalMovementsCount} حركة`],
        ['توقيت الإصدار', report.generatedAtText],
      ];
      const mRowH = 24;
      ctx.strokeStyle = '#64748B';
      ctx.lineWidth = 1.1;
      ctx.strokeRect(metaX, y, metaW, mRowH * metaRows.length);
      metaRows.forEach(([k, v], rIdx) => {
        const ry = y + rIdx * mRowH;
        if (rIdx > 0) {
          ctx.beginPath();
          ctx.moveTo(metaX, ry);
          ctx.lineTo(metaX + metaW, ry);
          ctx.stroke();
        }
        ctx.fillStyle = '#E2E8F0';
        ctx.fillRect(metaX + metaW - 98, ry + 0.5, 97.5, mRowH - 1);
        ctx.beginPath();
        ctx.moveTo(metaX + metaW - 98, ry);
        ctx.lineTo(metaX + metaW - 98, ry + mRowH);
        ctx.stroke();

        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#0F172A';
        ctx.font = 'bold 13px "Cairo", system-ui, sans-serif';
        ctx.textAlign = 'right';
        ctx.fillText(k, metaX + metaW - 7, ry + mRowH / 2);

        ctx.fillStyle = '#0F172A';
        ctx.font = 'bold 12.5px "Cairo", system-ui, sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText(truncateText(ctx, v, metaW - 108), metaX + 7, ry + mRowH / 2);
      });

      y += 106;

      // Prominent Daily Date Strip
      ctx.fillStyle = '#0F172A';
      ctx.fillRect(innerLeft, y, innerW, 36);
      ctx.fillStyle = '#FFFFFF';
      ctx.font = 'bold 15px "Cairo", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        `كشف تفصيلي كامل بجميع الفواتير وأصنافها وحركات ورشة الصيانة والأسناد والقيود ليوم: ${fullDateLabel}`,
        innerLeft + innerW / 2,
        y + 18
      );
      y += 48;
    } else {
      // Continuation page compact header with explicit date on every page
      ctx.fillStyle = '#F8FAFC';
      ctx.strokeStyle = '#94A3B8';
      ctx.lineWidth = 1.2;
      ctx.fillRect(innerLeft, y, innerW, 38);
      ctx.strokeRect(innerLeft, y, innerW, 38);

      ctx.textBaseline = 'middle';
      ctx.textAlign = 'right';
      ctx.fillStyle = accent;
      ctx.font = 'bold 16.5px "Cairo", system-ui, sans-serif';
      ctx.fillText(
        `تابع التقرير اليومي الشامل — ${settings.companyName || 'AMH للمحاسبة'}`,
        innerRight - 10,
        y + 19
      );
      ctx.textAlign = 'left';
      ctx.fillStyle = '#0F172A';
      ctx.font = 'bold 15px "Cairo", system-ui, sans-serif';
      ctx.fillText(`تاريخ اليوم: ${fullDateLabel}`, innerLeft + 10, y + 19);
      y += 48;
    }
  };

  const ensureSpace = (neededH: number) => {
    if (y + neededH > BOTTOM_SAFE_Y) {
      startNewPage(false);
    }
  };

  const drawSectionBanner = (title: string, badge: string, bgColor: string) => {
    ensureSpace(64);
    ctx.fillStyle = bgColor;
    ctx.fillRect(innerLeft, y, innerW, 38);
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'right';
    ctx.fillStyle = '#FFFFFF';
    ctx.font = 'bold 16.5px "Cairo", system-ui, sans-serif';
    ctx.fillText(title, innerRight - 14, y + 19);

    ctx.textAlign = 'left';
    ctx.fillStyle = '#F1F5F9';
    ctx.font = 'bold 14px "Cairo", system-ui, sans-serif';
    ctx.fillText(badge, innerLeft + 14, y + 19);
    y += 46;
  };

  // Start Page 1
  startNewPage(true);

  // ---------------------------------------------------------------------------
  // 1) KPI Cards Row (Counts for the day)
  // ---------------------------------------------------------------------------
  const kpiCards = [
    { label: 'الفواتير اليومية', value: `${report.invoices.length} فاتورة (${report.totalInvoiceItemsCount} صنف)`, color: '#0369A1', bg: '#F0F9FF' },
    { label: 'حركات ورشة الصيانة', value: `${report.repairs.length} بطاقة صيانة`, color: '#7C3AED', bg: '#F5F3FF' },
    { label: 'الأسناد والقيود', value: `${report.vouchers.length} سند (${report.totalVoucherLinesCount} سطر)`, color: '#047857', bg: '#ECFDF5' },
    { label: 'حركات التقسيط', value: `${report.installmentEvents.length} حركة`, color: '#B45309', bg: '#FFFBEB' },
  ];
  const gap = 10;
  const kpiW = (innerW - gap * (kpiCards.length - 1)) / kpiCards.length;
  const kpiH = 68;
  kpiCards.forEach((k, idx) => {
    const kx = innerRight - (idx + 1) * kpiW - idx * gap;
    ctx.fillStyle = k.bg;
    ctx.strokeStyle = k.color;
    ctx.lineWidth = 1.6;
    ctx.fillRect(kx, y, kpiW, kpiH);
    ctx.strokeRect(kx, y, kpiW, kpiH);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#334155';
    ctx.font = 'bold 13.5px "Cairo", system-ui, sans-serif';
    ctx.fillText(k.label, kx + kpiW / 2, y + 20);
    ctx.fillStyle = k.color;
    ctx.font = 'bold 16.5px "Cairo", system-ui, sans-serif';
    ctx.fillText(truncateText(ctx, k.value, kpiW - 12), kx + kpiW / 2, y + 47);
  });
  y += kpiH + 16;

  // ---------------------------------------------------------------------------
  // 2) Financial & Cashboxes Summary Table (Isolated per currency)
  // ---------------------------------------------------------------------------
  drawSectionBanner(
    'ملخص الحركة المالية والصناديق لليوم (حسب كل عملة بدون خلط)',
    `التاريخ: ${report.dateISO}`,
    '#0F172A'
  );

  const sumCols = [
    innerRight,
    innerRight - 160,
    innerRight - 320,
    innerRight - 480,
    innerRight - 640,
    innerRight - 800,
    innerRight - 960,
    innerLeft,
  ];
  const sumHeaders = [
    'العملة',
    'المبيعات',
    'المشتريات',
    'المقبوضات',
    'المدفوعات',
    'الصندوق',
    'البنوك والمحافظ',
  ];
  const thH = 38;
  ctx.fillStyle = '#1E293B';
  ctx.fillRect(innerLeft, y, innerW, thH);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = 'bold 14px "Cairo", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let c = 0; c < sumHeaders.length; c++) {
    ctx.fillText(sumHeaders[c], (sumCols[c] + sumCols[c + 1]) / 2, y + thH / 2);
  }
  y += thH;

  report.currencySummaries.forEach((cs, idx) => {
    const rH = 35;
    ctx.fillStyle = idx % 2 === 0 ? '#FFFFFF' : '#F8FAFC';
    ctx.fillRect(innerLeft, y, innerW, rH);
    ctx.strokeStyle = '#CBD5E1';
    ctx.lineWidth = 1;
    ctx.strokeRect(innerLeft, y, innerW, rH);
    for (let c = 1; c < sumCols.length - 1; c++) {
      ctx.beginPath();
      ctx.moveTo(sumCols[c], y);
      ctx.lineTo(sumCols[c], y + rH);
      ctx.stroke();
    }
    const vals = [
      CURRENCY_NAMES[cs.currency],
      formatMoney(cs.salesTotal - cs.salesReturnTotal, cs.currency),
      formatMoney(cs.purchasesTotal - cs.purchasesReturnTotal, cs.currency),
      formatMoney(cs.receiptsTotal, cs.currency),
      formatMoney(cs.paymentsTotal, cs.currency),
      formatMoney(cs.netCashMain, cs.currency),
      formatMoney(cs.netCashBank, cs.currency),
    ];
    vals.forEach((val, c) => {
      ctx.fillStyle = c === 0 ? '#0F172A' : c === 1 || c === 3 ? '#047857' : c === 2 || c === 4 ? '#B91C1C' : '#0369A1';
      ctx.font = 'bold 13.5px "Cairo", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(
        truncateText(ctx, val, sumCols[c] - sumCols[c + 1] - 8),
        (sumCols[c] + sumCols[c + 1]) / 2,
        y + rH / 2
      );
    });
    y += rH;
  });
  y += 16;

  // ---------------------------------------------------------------------------
  // 3) Section 1: Detailed Invoices & Every Line Item
  // ---------------------------------------------------------------------------
  drawSectionBanner(
    'أولاً: الفواتير وتفاصيل أصنافها الكاملة',
    `${report.invoices.length} فاتورة · ${report.totalInvoiceItemsCount} صنف`,
    '#0369A1'
  );

  if (report.invoices.length === 0) {
    ensureSpace(44);
    ctx.fillStyle = '#F8FAFC';
    ctx.strokeStyle = '#CBD5E1';
    ctx.fillRect(innerLeft, y, innerW, 38);
    ctx.strokeRect(innerLeft, y, innerW, 38);
    ctx.fillStyle = '#475569';
    ctx.font = 'bold 14.5px "Cairo", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`لا توجد فواتير مسجلة بتاريخ ${report.dateISO}`, innerLeft + innerW / 2, y + 19);
    y += 48;
  } else {
    const itemCols = [
      innerRight,
      innerRight - 48, // #
      innerRight - 490, // الصنف
      innerRight - 720, // IMEI / SKU
      innerRight - 815, // الكمية
      innerRight - 960, // سعر الوحدة
      innerLeft, // الإجمالي
    ];
    const itemHeaders = ['#', 'اسم الصنف', 'الباركود / IMEI', 'الكمية', 'سعر الوحدة', 'إجمالي السطر'];

    for (const inv of report.invoices) {
      // Ensure room for invoice card header + table header + at least 1 row
      ensureSpace(136);

      // Invoice Summary Header Box
      const boxH = 60;
      ctx.fillStyle = '#F0F9FF';
      ctx.strokeStyle = '#0369A1';
      ctx.lineWidth = 1.5;
      ctx.fillRect(innerLeft, y, innerW, boxH);
      ctx.strokeRect(innerLeft, y, innerW, boxH);

      ctx.textBaseline = 'middle';
      ctx.textAlign = 'right';
      ctx.fillStyle = '#0C4A6E';
      ctx.font = 'bold 15.5px "Cairo", system-ui, sans-serif';
      const invHeadLine = `${INVOICE_TYPE_LABELS[inv.invoiceType]} #${inv.invoiceNo}  |  الطرف: ${inv.partyName}${inv.partyPhone ? ` (${inv.partyPhone})` : ''}`;
      ctx.fillText(truncateText(ctx, invHeadLine, innerW - 360), innerRight - 10, y + 20);

      ctx.fillStyle = '#334155';
      ctx.font = '13.5px "Cairo", system-ui, sans-serif';
      const invSubLine = [
        `الدفع: ${PAYMENT_METHOD_LABELS[inv.paymentMethod]}`,
        `المستودع: ${WAREHOUSE_LABELS[inv.warehouse]}`,
        inv.cashbox ? `الصندوق: ${CASHBOX_LABELS[inv.cashbox]}` : '',
        `العملة: ${inv.currency}`,
        inv.recordedBy ? `المسجّل: ${inv.recordedBy}` : '',
      ]
        .filter(Boolean)
        .join('  •  ');
      ctx.fillText(truncateText(ctx, invSubLine, innerW - 360), innerRight - 10, y + 43);

      // Amounts on left of invoice header
      ctx.textAlign = 'left';
      ctx.fillStyle = '#0F172A';
      ctx.font = 'bold 15.5px "Cairo", system-ui, sans-serif';
      ctx.fillText(`الإجمالي: ${formatMoney(inv.total, inv.currency)}`, innerLeft + 10, y + 20);

      ctx.fillStyle = inv.remainingAmount > 0 ? '#B91C1C' : '#047857';
      ctx.font = 'bold 13.5px "Cairo", system-ui, sans-serif';
      ctx.fillText(
        `المدفوع: ${formatMoney(inv.paidAmount, inv.currency)}  |  المتبقي: ${formatMoney(inv.remainingAmount, inv.currency)}`,
        innerLeft + 10,
        y + 43
      );
      y += boxH;

      // Sub-table Header for Invoice Items
      const ithH = 32;
      ctx.fillStyle = '#334155';
      ctx.fillRect(innerLeft, y, innerW, ithH);
      ctx.fillStyle = '#FFFFFF';
      ctx.font = 'bold 13.5px "Cairo", system-ui, sans-serif';
      ctx.textAlign = 'center';
      for (let c = 0; c < itemHeaders.length; c++) {
        ctx.fillText(itemHeaders[c], (itemCols[c] + itemCols[c + 1]) / 2, y + ithH / 2);
      }
      y += ithH;

      // Each Item Row
      (inv.items || []).forEach((it, idx) => {
        ensureSpace(34);
        const rH = 31;
        ctx.fillStyle = idx % 2 === 0 ? '#FFFFFF' : '#F8FAFC';
        ctx.fillRect(innerLeft, y, innerW, rH);
        ctx.strokeStyle = '#CBD5E1';
        ctx.lineWidth = 0.9;
        ctx.strokeRect(innerLeft, y, innerW, rH);
        for (let c = 1; c < itemCols.length - 1; c++) {
          ctx.beginPath();
          ctx.moveTo(itemCols[c], y);
          ctx.lineTo(itemCols[c], y + rH);
          ctx.stroke();
        }
        const vals = [
          String(idx + 1),
          it.name,
          it.imei || it.sku || '—',
          String(it.qty),
          formatMoney(it.unitPrice, inv.currency),
          formatMoney(it.total, inv.currency),
        ];
        vals.forEach((v, c) => {
          ctx.fillStyle = c === 5 ? '#0F172A' : '#1E293B';
          ctx.font = c === 1 || c === 5 ? 'bold 13.5px "Cairo", system-ui, sans-serif' : '13.5px "Cairo", system-ui, sans-serif';
          const cw = itemCols[c] - itemCols[c + 1] - 10;
          if (c === 1) {
            ctx.textAlign = 'right';
            ctx.fillText(truncateText(ctx, v, cw), itemCols[c] - 6, y + rH / 2);
          } else {
            ctx.textAlign = 'center';
            ctx.fillText(truncateText(ctx, v, cw), (itemCols[c] + itemCols[c + 1]) / 2, y + rH / 2);
          }
        });
        y += rH;
      });

      // Optional Discount / Tax / Notes footer line for this invoice
      const footerBits = [
        inv.discount && inv.discount > 0 ? `خصم: ${formatMoney(inv.discount, inv.currency)}` : '',
        inv.tax && inv.tax > 0 ? `ضريبة: ${formatMoney(inv.tax, inv.currency)}` : '',
        inv.notes ? `ملاحظات: ${inv.notes}` : '',
      ].filter(Boolean);
      if (footerBits.length > 0) {
        ensureSpace(30);
        ctx.fillStyle = '#FEFCE8';
        ctx.strokeStyle = '#E2E8F0';
        ctx.fillRect(innerLeft, y, innerW, 28);
        ctx.strokeRect(innerLeft, y, innerW, 28);
        ctx.textAlign = 'right';
        ctx.fillStyle = '#713F12';
        ctx.font = 'bold 13px "Cairo", system-ui, sans-serif';
        ctx.fillText(truncateText(ctx, footerBits.join('  |  '), innerW - 18), innerRight - 8, y + 14);
        y += 28;
      }

      y += 12;
    }
  }

  // ---------------------------------------------------------------------------
  // 4) Section 2: Maintenance / Repairs & Full Parts Breakdown
  // ---------------------------------------------------------------------------
  drawSectionBanner(
    'ثانياً: ورشة الصيانة وتفصيل الأجهزة والأعطال وقطع الغيار',
    `${report.repairs.length} بطاقة صيانة`,
    '#6D28D9'
  );

  if (report.repairs.length === 0) {
    ensureSpace(44);
    ctx.fillStyle = '#F8FAFC';
    ctx.strokeStyle = '#CBD5E1';
    ctx.fillRect(innerLeft, y, innerW, 38);
    ctx.strokeRect(innerLeft, y, innerW, 38);
    ctx.fillStyle = '#475569';
    ctx.font = 'bold 14.5px "Cairo", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`لا توجد حركات صيانة مسجلة بتاريخ ${report.dateISO}`, innerLeft + innerW / 2, y + 19);
    y += 48;
  } else {
    for (const item of report.repairs) {
      const r = item.card;
      const partsCount = r.partsUsed?.length || 0;
      ensureSpace(116 + Math.min(partsCount, 2) * 30);

      // Repair Card Header
      const rHeadH = 86;
      ctx.fillStyle = '#F5F3FF';
      ctx.strokeStyle = '#7C3AED';
      ctx.lineWidth = 1.4;
      ctx.fillRect(innerLeft, y, innerW, rHeadH);
      ctx.strokeRect(innerLeft, y, innerW, rHeadH);

      ctx.textBaseline = 'middle';
      ctx.textAlign = 'right';
      ctx.fillStyle = '#4C1D95';
      ctx.font = 'bold 15.5px "Cairo", system-ui, sans-serif';
      const head1 = `${REPAIR_CARD_TYPE_LABELS[r.cardType]} #${r.ticketNo} (${item.activityLabel})  |  العميل: ${r.customerName}${r.customerPhone ? ` (${r.customerPhone})` : ''}`;
      ctx.fillText(truncateText(ctx, head1, innerW - 350), innerRight - 10, y + 18);

      ctx.fillStyle = '#1E293B';
      ctx.font = '13.5px "Cairo", system-ui, sans-serif';
      const head2 = [
        `الجهاز: ${[r.deviceBrand, r.deviceModel].filter(Boolean).join(' ')}`,
        r.imei ? `IMEI: ${r.imei}` : '',
        `الحالة: ${REPAIR_STATUS_LABELS[r.status]}`,
        r.technicianName ? `الفني: ${r.technicianName}` : '',
        `الضمان: ${r.warrantyDays || 0} يوم`,
      ]
        .filter(Boolean)
        .join('  •  ');
      ctx.fillText(truncateText(ctx, head2, innerW - 350), innerRight - 10, y + 43);

      ctx.fillStyle = '#334155';
      ctx.font = '13.5px "Cairo", system-ui, sans-serif';
      const head3 = [
        `العطل: ${r.reportedFault}`,
        r.technicalDiagnosis ? `التشخيص: ${r.technicalDiagnosis}` : '',
        r.notes ? `ملاحظات: ${r.notes}` : '',
      ]
        .filter(Boolean)
        .join('  |  ');
      ctx.fillText(truncateText(ctx, head3, innerW - 20), innerRight - 10, y + 68);

      const repairCur = r.currency || baseCur;
      // Financial amounts on left
      ctx.textAlign = 'left';
      ctx.fillStyle = '#0F172A';
      ctx.font = 'bold 14.5px "Cairo", system-ui, sans-serif';
      ctx.fillText(
        `الإجمالي: ${formatMoney(r.totalCost, repairCur)} (أجور: ${formatMoney(r.laborCost || 0, repairCur)})`,
        innerLeft + 10,
        y + 18
      );
      ctx.fillStyle = r.remainingAmount > 0 ? '#B91C1C' : '#047857';
      ctx.font = 'bold 13.5px "Cairo", system-ui, sans-serif';
      ctx.fillText(
        `مقدم/مدفوع: ${formatMoney(r.advancePaid, repairCur)}  |  المتبقي: ${formatMoney(r.remainingAmount, repairCur)}`,
        innerLeft + 10,
        y + 43
      );

      y += rHeadH;

      // Parts used breakdown
      if (partsCount > 0) {
        for (const p of r.partsUsed) {
          ensureSpace(32);
          ctx.fillStyle = '#FFFFFF';
          ctx.strokeStyle = '#DDD6FE';
          ctx.lineWidth = 0.9;
          ctx.fillRect(innerLeft, y, innerW, 30);
          ctx.strokeRect(innerLeft, y, innerW, 30);
          ctx.textAlign = 'right';
          ctx.fillStyle = '#5B21B6';
          ctx.font = '13.5px "Cairo", system-ui, sans-serif';
          ctx.fillText(
            truncateText(ctx, `↳ قطعة غيار مستخدمة: ${p.name}  —  الكمية: ${p.qty} × ${formatMoney(p.price, repairCur)}`, innerW - 180),
            innerRight - 14,
            y + 15
          );
          ctx.textAlign = 'left';
          ctx.fillStyle = '#0F172A';
          ctx.font = 'bold 13.5px "Cairo", system-ui, sans-serif';
          ctx.fillText(formatMoney(p.qty * p.price, repairCur), innerLeft + 12, y + 15);
          y += 30;
        }
      }
      y += 10;
    }
  }

  // ---------------------------------------------------------------------------
  // 5) Section 3: Vouchers & Full Accounting Journal Lines
  // ---------------------------------------------------------------------------
  drawSectionBanner(
    'ثالثاً: الأسناد والقيود المحاسبية وتفاصيل سطورها الكاملة',
    `${report.vouchers.length} سند · ${report.totalVoucherLinesCount} سطر قيد`,
    '#047857'
  );

  if (report.vouchers.length === 0) {
    ensureSpace(44);
    ctx.fillStyle = '#F8FAFC';
    ctx.strokeStyle = '#CBD5E1';
    ctx.fillRect(innerLeft, y, innerW, 38);
    ctx.strokeRect(innerLeft, y, innerW, 38);
    ctx.fillStyle = '#475569';
    ctx.font = 'bold 14.5px "Cairo", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`لا توجد أسناد أو قيود مسجلة بتاريخ ${report.dateISO}`, innerLeft + innerW / 2, y + 19);
    y += 48;
  } else {
    const vCols = [
      innerRight,
      innerRight - 102, // رمز الحساب
      innerRight - 420, // اسم الحساب
      innerRight - 815, // البيان التفصيلي
      innerRight - 965, // مدين
      innerLeft, // دائن
    ];
    const vHeaders = ['رمز الحساب', 'اسم الحساب', 'البيان التفصيلي للسطر', 'مدين', 'دائن'];

    for (const v of report.vouchers) {
      ensureSpace(124);
      const vHeadH = 58;
      ctx.fillStyle = '#ECFDF5';
      ctx.strokeStyle = '#059669';
      ctx.lineWidth = 1.4;
      ctx.fillRect(innerLeft, y, innerW, vHeadH);
      ctx.strokeRect(innerLeft, y, innerW, vHeadH);

      ctx.textBaseline = 'middle';
      ctx.textAlign = 'right';
      ctx.fillStyle = '#065F46';
      ctx.font = 'bold 15.5px "Cairo", system-ui, sans-serif';
      const vTitle = `${VOUCHER_TYPE_LABELS[v.voucherType]} #${v.voucherNo}${v.partyName ? `  |  الطرف: ${v.partyName}` : ''}${v.sourceRef ? `  |  المرجع: ${v.sourceRef}` : ''}`;
      ctx.fillText(truncateText(ctx, vTitle, innerW - 250), innerRight - 10, y + 19);

      ctx.fillStyle = '#334155';
      ctx.font = '13.5px "Cairo", system-ui, sans-serif';
      const vDesc = [
        `الصندوق: ${CASHBOX_LABELS[v.cashbox]}`,
        `البيان: ${v.description}`,
        v.recordedBy ? `المسجّل: ${v.recordedBy}` : '',
      ]
        .filter(Boolean)
        .join('  •  ');
      ctx.fillText(truncateText(ctx, vDesc, innerW - 250), innerRight - 10, y + 42);

      ctx.textAlign = 'left';
      ctx.fillStyle = '#0F172A';
      ctx.font = 'bold 16.5px "Cairo", system-ui, sans-serif';
      ctx.fillText(formatMoney(v.totalAmount, v.currency || baseCur), innerLeft + 10, y + 29);
      y += vHeadH;

      // Sub-table header for voucher lines
      const vhH = 30;
      ctx.fillStyle = '#334155';
      ctx.fillRect(innerLeft, y, innerW, vhH);
      ctx.fillStyle = '#FFFFFF';
      ctx.font = 'bold 13.5px "Cairo", system-ui, sans-serif';
      ctx.textAlign = 'center';
      for (let c = 0; c < vHeaders.length; c++) {
        ctx.fillText(vHeaders[c], (vCols[c] + vCols[c + 1]) / 2, y + vhH / 2);
      }
      y += vhH;

      (v.lines || []).forEach((ln, lIdx) => {
        ensureSpace(32);
        const rH = 30;
        ctx.fillStyle = lIdx % 2 === 0 ? '#FFFFFF' : '#F8FAFC';
        ctx.fillRect(innerLeft, y, innerW, rH);
        ctx.strokeStyle = '#CBD5E1';
        ctx.lineWidth = 0.9;
        ctx.strokeRect(innerLeft, y, innerW, rH);
        for (let c = 1; c < vCols.length - 1; c++) {
          ctx.beginPath();
          ctx.moveTo(vCols[c], y);
          ctx.lineTo(vCols[c], y + rH);
          ctx.stroke();
        }
        const vals = [
          ln.accountCode,
          ln.accountName,
          ln.memo || v.description || '—',
          ln.debit > 0 ? formatMoney(ln.debit, v.currency || baseCur) : '—',
          ln.credit > 0 ? formatMoney(ln.credit, v.currency || baseCur) : '—',
        ];
        vals.forEach((val, c) => {
          ctx.fillStyle =
            c === 3 && ln.debit > 0
              ? '#0369A1'
              : c === 4 && ln.credit > 0
                ? '#047857'
                : '#1E293B';
          ctx.font = c >= 3 ? 'bold 13.5px "Cairo", system-ui, sans-serif' : '13.5px "Cairo", system-ui, sans-serif';
          const cw = vCols[c] - vCols[c + 1] - 10;
          if (c === 1 || c === 2) {
            ctx.textAlign = 'right';
            ctx.fillText(truncateText(ctx, val, cw), vCols[c] - 6, y + rH / 2);
          } else {
            ctx.textAlign = 'center';
            ctx.fillText(truncateText(ctx, val, cw), (vCols[c] + vCols[c + 1]) / 2, y + rH / 2);
          }
        });
        y += rH;
      });
      y += 11;
    }
  }

  // ---------------------------------------------------------------------------
  // 6) Section 4: Installment Events (if any)
  // ---------------------------------------------------------------------------
  if (report.installmentEvents.length > 0) {
    drawSectionBanner(
      'رابعاً: حركات عقود التقسيط وتحصيل الأقساط',
      `${report.installmentEvents.length} حركة تقسيط`,
      '#B45309'
    );
    for (const ev of report.installmentEvents) {
      ensureSpace(44);
      const rH = 38;
      ctx.fillStyle = '#FFFBEB';
      ctx.strokeStyle = '#F59E0B';
      ctx.lineWidth = 1.2;
      ctx.fillRect(innerLeft, y, innerW, rH);
      ctx.strokeRect(innerLeft, y, innerW, rH);
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'right';
      ctx.fillStyle = '#78350F';
      ctx.font = 'bold 13.5px "Cairo", system-ui, sans-serif';
      ctx.fillText(
        truncateText(
          ctx,
          `${ev.kindLabel} (${ev.contractNo}) — العميل: ${ev.customerName} — الجهاز: ${ev.deviceName} | ${ev.notes}`,
          innerW - 185
        ),
        innerRight - 10,
        y + rH / 2
      );
      ctx.textAlign = 'left';
      ctx.fillStyle = '#047857';
      ctx.font = 'bold 14.5px "Cairo", system-ui, sans-serif';
      ctx.fillText(formatMoney(ev.amount, baseCur), innerLeft + 10, y + rH / 2);
      y += rH + 8;
    }
  }

  // ---------------------------------------------------------------------------
  // 7) Official Signatures Block on Last Page
  // ---------------------------------------------------------------------------
  ensureSpace(110);
  const sigY = Math.max(y + 26, H - PAD - 110);
  const sigLabels = ['إعداد المحاسب', 'المراجعة والتدقيق', 'اعتماد المدير العام'];
  const sigSpan = innerW / 3;
  ctx.strokeStyle = '#475569';
  ctx.lineWidth = 1.4;
  ctx.fillStyle = '#1E293B';
  ctx.font = 'bold 15.5px "Cairo", system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  sigLabels.forEach((lbl, idx) => {
    const cx = innerRight - sigSpan * idx - sigSpan / 2;
    ctx.fillText(lbl, cx, sigY);
    ctx.beginPath();
    ctx.moveTo(cx - 105, sigY + 32);
    ctx.lineTo(cx + 105, sigY + 32);
    ctx.stroke();
  });

  // Stamp Footers with Page Numbers & Date on EVERY page
  const totalPages = canvases.length;
  const jpegPages: { bytes: Uint8Array; width: number; height: number }[] = [];
  for (let i = 0; i < totalPages; i++) {
    const c = canvases[i];
    const cCtx = c.getContext('2d')!;
    cCtx.direction = 'rtl';
    cCtx.fillStyle = '#475569';
    cCtx.font = 'bold 13.5px "Cairo", system-ui, sans-serif';
    cCtx.textBaseline = 'middle';
    cCtx.textAlign = 'right';
    cCtx.fillText(
      `التقرير اليومي الشامل بتاريخ ${fullDateLabel}  |  ${settings.companyName || 'AMH للمحاسبة'}`,
      innerRight,
      H - PAD - 16
    );
    cCtx.textAlign = 'left';
    cCtx.fillText(`صفحة ${i + 1} من ${totalPages}  |  AMH ERP`, innerLeft, H - PAD - 16);

    const bytes = await canvasToJpegBytes(c, 0.91);
    jpegPages.push({ bytes, width: W, height: H });
  }

  const blob = buildPdfFromJpegPages(jpegPages);
  const filename = `التقرير-اليومي-الشامل-${report.dateISO}.pdf`;
  const file = new File([blob], filename, { type: 'application/pdf' });
  const blobUrl = URL.createObjectURL(blob);

  return { file, blob, blobUrl, filename, pageCount: totalPages };
}

export function buildDailyReportWhatsAppCaption(
  report: DailyComprehensiveReportData,
  settings: WorkspaceSettings
): string {
  const lines: string[] = [
    `📊 *التقرير اليومي الشامل المفصّل — ${settings.companyName || 'AMH للمحاسبة'}*`,
    `📅 *التاريخ:* ${report.arabicWeekday ? `يوم ${report.arabicWeekday} — ` : ''}${report.dateISO}${report.hijriDate ? ` (${report.hijriDate})` : ''}`,
    `━━━━━━━━━━━━━━━━`,
    `🧾 *الفواتير:* ${report.invoices.length} فاتورة (${report.totalInvoiceItemsCount} صنف)`,
    `🔧 *ورشة الصيانة:* ${report.repairs.length} حركة صيانة`,
    `📑 *الأسناد والقيود:* ${report.vouchers.length} سند (${report.totalVoucherLinesCount} سطر)`,
  ];

  if (report.installmentEvents.length > 0) {
    lines.push(`📆 *حركات التقسيط:* ${report.installmentEvents.length} حركة`);
  }

  lines.push(`━━━━━━━━━━━━━━━━`, `💰 *ملخص الحركة المالية والصناديق:*`);
  for (const cs of report.currencySummaries) {
    lines.push(`🔹 *${CURRENCY_NAMES[cs.currency]}:*`);
    if (cs.salesTotal > 0 || cs.salesReturnTotal > 0) {
      lines.push(`   • صافي المبيعات: ${formatMoney(cs.salesTotal - cs.salesReturnTotal, cs.currency)}`);
    }
    if (cs.purchasesTotal > 0 || cs.purchasesReturnTotal > 0) {
      lines.push(`   • صافي المشتريات: ${formatMoney(cs.purchasesTotal - cs.purchasesReturnTotal, cs.currency)}`);
    }
    if (cs.receiptsTotal > 0) {
      lines.push(`   • المقبوضات: ${formatMoney(cs.receiptsTotal, cs.currency)}`);
    }
    if (cs.paymentsTotal > 0) {
      lines.push(`   • المدفوعات: ${formatMoney(cs.paymentsTotal, cs.currency)}`);
    }
    lines.push(
      `   • الصندوق: ${formatMoney(cs.netCashMain, cs.currency)} | البنوك والمحافظ: ${formatMoney(cs.netCashBank, cs.currency)}`
    );
  }

  lines.push(
    `━━━━━━━━━━━━━━━━`,
    `📎 *مرفق ملف PDF التفصيلي الكامل* (يشمل كل فاتورة وأصنافها، وكل بطاقة صيانة وقطعها، وكل سند وسطور قيده بتاريخ ${report.dateISO}).`
  );

  return lines.join('\n');
}

// =============================================================================
// Local Device IndexedDB Vault for Daily PDF Archive
// =============================================================================

function openDailyPdfVaultDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB غير مدعوم'));
      return;
    }
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        const store = db.createObjectStore(IDB_STORE, { keyPath: 'id' });
        store.createIndex('ownerId', 'ownerId', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('تعذر فتح أرشيف PDF المحلي'));
  });
}

export async function saveDailyPdfToDeviceVault(record: SavedDailyPdfRecord): Promise<void> {
  try {
    const db = await openDailyPdfVaultDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Non-fatal if browser blocks IndexedDB in private mode
  }
}

export async function listSavedDailyPdfs(ownerId: string): Promise<SavedDailyPdfRecord[]> {
  try {
    const db = await openDailyPdfVaultDb();
    const list = await new Promise<SavedDailyPdfRecord[]>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const idx = tx.objectStore(IDB_STORE).index('ownerId');
      const req = idx.getAll(IDBKeyRange.only(ownerId));
      req.onsuccess = () => resolve((req.result as SavedDailyPdfRecord[]) || []);
      req.onerror = () => reject(req.error);
    });
    db.close();
    return list.sort((a, b) => b.dateISO.localeCompare(a.dateISO));
  } catch {
    return [];
  }
}

export async function deleteSavedDailyPdf(id: string): Promise<void> {
  try {
    const db = await openDailyPdfVaultDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // ignore
  }
}

export function downloadSavedPdfRecord(rec: SavedDailyPdfRecord): void {
  const url = URL.createObjectURL(rec.blob);
  triggerPdfDownload(url, rec.filename);
  setTimeout(() => URL.revokeObjectURL(url), 25_000);
}

// =============================================================================
// Unified Pipeline: Generate PDF + Save on Device + Send to WhatsApp
// =============================================================================

export interface DailyReportExecutionResult {
  ok: boolean;
  filename: string;
  pageCount: number;
  sizeBytes: number;
  savedLocally: boolean;
  downloadedToDevice: boolean;
  whatsappMethod: 'background_pdf' | 'native_share' | 'whatsapp_link' | 'skipped' | 'failed';
  whatsappPhone?: string;
  whatsappUrl?: string;
  message: string;
  record: SavedDailyPdfRecord;
}

export async function generateSaveAndSendDailyReport(params: {
  ownerId: string;
  dateISO: string;
  invoices: Invoice[];
  repairs: RepairCard[];
  vouchers: Voucher[];
  installments: InstallmentContract[];
  settings: WorkspaceSettings;
  downloadToDevice: boolean;
  sendToWhatsApp: boolean;
  targetPhone?: string;
  allowInteractiveFallback?: boolean;
}): Promise<DailyReportExecutionResult> {
  const report = extractDailyReportData(params.dateISO, {
    invoices: params.invoices,
    repairs: params.repairs,
    vouchers: params.vouchers,
    installments: params.installments,
    settings: params.settings,
  });

  const { file, blob, blobUrl, filename, pageCount } = await generateDailyComprehensivePdf(
    report,
    params.settings
  );

  // 1. Download PDF file onto the device's Downloads folder if requested
  let downloadedToDevice = false;
  if (params.downloadToDevice && typeof document !== 'undefined') {
    triggerPdfDownload(blobUrl, filename);
    downloadedToDevice = true;
  }
  setTimeout(() => URL.revokeObjectURL(blobUrl), 30_000);

  const rawTargetPhone =
    (params.targetPhone || '').trim() ||
    params.settings.managerReminderPhone ||
    DEFAULT_DAILY_REPORT_WHATSAPP;
  const cleanedPhone =
    cleanPhoneForSave(rawTargetPhone, params.settings.whatsappCountryCode || '967') ||
    DEFAULT_DAILY_REPORT_WHATSAPP;

  const record: SavedDailyPdfRecord = {
    id: `${params.ownerId}__${report.dateISO}`,
    ownerId: params.ownerId,
    dateISO: report.dateISO,
    arabicWeekday: report.arabicWeekday,
    filename,
    sizeBytes: blob.size,
    pageCount,
    invoicesCount: report.invoices.length,
    repairsCount: report.repairs.length,
    vouchersCount: report.vouchers.length,
    installmentsCount: report.installmentEvents.length,
    totalMovementsCount: report.totalMovementsCount,
    createdAtISO: new Date().toISOString(),
    blob,
  };

  // 2. Always persist PDF inside local device IndexedDB archive
  await saveDailyPdfToDeviceVault(record);

  if (!params.sendToWhatsApp) {
    return {
      ok: true,
      filename,
      pageCount,
      sizeBytes: blob.size,
      savedLocally: true,
      downloadedToDevice,
      whatsappMethod: 'skipped',
      message: `تم تجهيز وحفظ التقرير اليومي (${filename}) على الجهاز بنجاح (${pageCount} صفحة) ✓`,
      record,
    };
  }

  // 3. Send actual PDF document silently via Background WhatsApp to +967771418679
  const caption = buildDailyReportWhatsAppCaption(report, params.settings);
  const bgRes = await sendBackgroundWaDocument(
    cleanedPhone,
    blob,
    filename,
    caption,
    params.settings.whatsappCountryCode || '967',
    {
      title: `هل تريد إرسال التقرير اليومي PDF (${report.dateISO}) إلى واتساب؟`,
      recipientLabel: `+${cleanedPhone}`,
      isAutomatic: params.allowInteractiveFallback === false,
    }
  );

  if (bgRes.cancelledByUser) {
    return {
      ok: true,
      filename,
      pageCount,
      sizeBytes: blob.size,
      savedLocally: true,
      downloadedToDevice,
      whatsappMethod: 'skipped',
      message: `تم حفظ التقرير اليومي (${filename}) على الجهاز، وإلغاء الإرسال عبر واتساب بناءً على اختيارك.`,
      record,
    };
  }

  if (bgRes.ok) {
    record.whatsappSentAt = new Date().toISOString();
    record.whatsappPhone = bgRes.phone;
    await saveDailyPdfToDeviceVault(record);
    return {
      ok: true,
      filename,
      pageCount,
      sizeBytes: blob.size,
      savedLocally: true,
      downloadedToDevice,
      whatsappMethod: 'background_pdf',
      whatsappPhone: bgRes.phone,
      message: `✓ تم حفظ ملف PDF (${filename}) على الجهاز وإرساله تلقائياً بالخلفية إلى واتساب ${bgRes.phone}`,
      record,
    };
  }

  // 4. Interactive fallback ONLY when triggered manually by user click (never pop up on background timer)
  if (params.allowInteractiveFallback) {
    if (
      typeof navigator !== 'undefined' &&
      typeof navigator.share === 'function' &&
      typeof navigator.canShare === 'function' &&
      navigator.canShare({ files: [file] })
    ) {
      try {
        await navigator.share({
          title: `التقرير اليومي الشامل — ${report.dateISO}`,
          text: caption,
          files: [file],
        });
        record.whatsappSentAt = new Date().toISOString();
        record.whatsappPhone = cleanedPhone;
        await saveDailyPdfToDeviceVault(record);
        return {
          ok: true,
          filename,
          pageCount,
          sizeBytes: blob.size,
          savedLocally: true,
          downloadedToDevice,
          whatsappMethod: 'native_share',
          whatsappPhone: cleanedPhone,
          message: `تم حفظ PDF على الجهاز وفتح مشاركة الملف مباشرةً إلى واتساب (${cleanedPhone}) ✓`,
          record,
        };
      } catch {
        // User cancelled share sheet; continue to WhatsApp URL summary fallback
      }
    }

    const whatsappUrl = buildWhatsAppUrl(
      cleanedPhone,
      caption,
      params.settings.whatsappCountryCode || '967'
    );
    return {
      ok: false,
      filename,
      pageCount,
      sizeBytes: blob.size,
      savedLocally: true,
      downloadedToDevice,
      whatsappMethod: 'whatsapp_link',
      whatsappPhone: cleanedPhone,
      whatsappUrl,
      message: `تم حفظ ملف PDF (${filename}) على الجهاز. للإرسال الصامت التلقائي لملف PDF اربط «واتساب بالخلفية» من الإعدادات، أو أرسل الملخص الآن للرقم ${cleanedPhone}. (${bgRes.error || ''})`,
      record,
    };
  }

  return {
    ok: false,
    filename,
    pageCount,
    sizeBytes: blob.size,
    savedLocally: true,
    downloadedToDevice,
    whatsappMethod: 'failed',
    whatsappPhone: cleanedPhone,
    message: `تم حفظ ملف PDF (${filename}) على الجهاز، وتعذر الإرسال التلقائي للواتساب: ${bgRes.error || 'واتساب بالخلفية غير مرتبط'}`,
    record,
  };
}
