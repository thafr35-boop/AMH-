import { DEFAULT_BRAND_LOGO_URL } from '../components/BrandLogo';
import {
  CurrencyBalanceSummary,
  SUPPORTED_CURRENCIES,
} from './multiCurrencyStatement';
import { buildPdfFromJpegPages } from './statementPdf';
import {
  CurrencyCode,
  formatMoney,
  Party,
  realTodayISO,
  WorkspaceSettings,
} from '../types/amh';

export interface CustomersReportPdfRow {
  index: number;
  name: string;
  phone: string;
  yer: number;
  sar: number;
  usd: number;
  statusLabel: string;
  hasDebt: boolean;
  hasCredit: boolean;
}

export interface GeneratedCustomersReportPdf {
  file: File;
  blob: Blob;
  blobUrl: string;
  filename: string;
  pageCount: number;
  customerCount: number;
  debtorsCount: number;
  totalsDebitByCurrency: Record<CurrencyCode, number>;
  totalsCreditByCurrency: Record<CurrencyCode, number>;
  caption: string;
}

function loadImage(src: string, timeoutMs = 3000): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    if (!src) {
      resolve(null);
      return;
    }
    let settled = false;
    const finish = (val: HTMLImageElement | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(val);
    };
    const timer = window.setTimeout(() => finish(null), timeoutMs);
    const img = new Image();
    if (!/^data:/i.test(src)) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => finish(img);
    img.onerror = () => finish(null);
    img.src = src;
  });
}

function truncateText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (!text) return '';
  if (ctx.measureText(text).width <= maxWidth) return text;
  let cut = text;
  while (cut.length > 1 && ctx.measureText(`${cut}…`).width > maxWidth) {
    cut = cut.slice(0, -1);
  }
  return `${cut}…`;
}

async function canvasToJpegBytes(canvas: HTMLCanvasElement, quality = 0.85): Promise<Uint8Array> {
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => {
        if (b) resolve(b);
        else reject(new Error('تعذر تصدير صفحة كشف العملاء PDF'));
      },
      'image/jpeg',
      quality
    );
  });
  const buf = await blob.arrayBuffer();
  return new Uint8Array(buf);
}

function formatCellAmount(val: number, cur: CurrencyCode): string {
  if (Math.abs(val) < 0.01) return '—';
  const sign = val < 0 ? '-' : '';
  return `${sign}${formatMoney(Math.abs(val), cur)}`;
}

/**
 * Generates a crisp multi-page Arabic RTL A4 PDF containing ALL customers with their
 * phone numbers and unmixed multi-currency balances (YER / SAR / USD) for dispatch to 777853253.
 */
export async function generateAllCustomersReportPdfFile(params: {
  parties: Party[];
  getPartySummaries?: (p: Party) => CurrencyBalanceSummary[];
  settings: WorkspaceSettings;
  includeZeroBalance?: boolean;
  recipientName?: string;
  recipientPhone?: string;
  dateISO?: string;
}): Promise<GeneratedCustomersReportPdf> {
  const {
    parties,
    getPartySummaries,
    settings,
    includeZeroBalance = true,
    recipientName = 'عمر',
    recipientPhone = '+967777853253',
    dateISO = realTodayISO(),
  } = params;

  if (typeof document !== 'undefined' && 'fonts' in document) {
    try {
      await document.fonts.ready;
    } catch {
      // Proceed cleanly
    }
  }

  const baseCur: CurrencyCode = settings.baseCurrency || 'YER';
  const allCustomers = parties.filter((p) => p.partyType !== 'supplier');

  const totalsDebitByCurrency: Record<CurrencyCode, number> = { YER: 0, SAR: 0, USD: 0 };
  const totalsCreditByCurrency: Record<CurrencyCode, number> = { YER: 0, SAR: 0, USD: 0 };

  type InternalRow = CustomersReportPdfRow & { sortWeight: number; hasAnyBalance: boolean };
  const rawRows: InternalRow[] = [];

  for (const p of allCustomers) {
    const summaries = getPartySummaries ? getPartySummaries(p) : [];
    const byCur: Record<CurrencyCode, number> = { YER: 0, SAR: 0, USD: 0 };

    if (summaries.length > 0) {
      for (const s of summaries) {
        const val = Number((Number(s.closingBalance) || 0).toFixed(2));
        byCur[s.currency] = val;
      }
    } else if (Math.abs(p.balance || 0) > 0.009) {
      byCur[baseCur] = Number((p.balance || 0).toFixed(2));
    }

    const hasDebt = SUPPORTED_CURRENCIES.some((c) => byCur[c] > 0.009);
    const hasCredit = SUPPORTED_CURRENCIES.some((c) => byCur[c] < -0.009);
    const hasAnyBalance = hasDebt || hasCredit;

    if (!includeZeroBalance && !hasAnyBalance) {
      continue;
    }

    for (const c of SUPPORTED_CURRENCIES) {
      if (byCur[c] > 0.009) {
        totalsDebitByCurrency[c] = Number((totalsDebitByCurrency[c] + byCur[c]).toFixed(2));
      } else if (byCur[c] < -0.009) {
        totalsCreditByCurrency[c] = Number(
          (totalsCreditByCurrency[c] + Math.abs(byCur[c])).toFixed(2)
        );
      }
    }

    const statusLabel =
      hasDebt && hasCredit
        ? 'متنوع'
        : hasDebt
        ? 'عليه'
        : hasCredit
        ? 'له'
        : 'مسدد';

    const sortWeight =
      Math.abs(byCur.USD) * 533 + Math.abs(byCur.SAR) * 140 + Math.abs(byCur.YER);

    rawRows.push({
      index: 0,
      name: String(p.name || 'عميل').trim(),
      phone: String(p.phone || '').trim() || 'بدون رقم',
      yer: byCur.YER,
      sar: byCur.SAR,
      usd: byCur.USD,
      statusLabel,
      hasDebt,
      hasCredit,
      hasAnyBalance,
      sortWeight,
    });
  }

  rawRows.sort((a, b) => {
    if (a.hasDebt !== b.hasDebt) return a.hasDebt ? -1 : 1;
    if (a.hasAnyBalance !== b.hasAnyBalance) return a.hasAnyBalance ? -1 : 1;
    if (b.sortWeight !== a.sortWeight) return b.sortWeight - a.sortWeight;
    return a.name.localeCompare(b.name, 'ar');
  });

  const rows: CustomersReportPdfRow[] = rawRows.map((r, i) => ({
    index: i + 1,
    name: r.name,
    phone: r.phone,
    yer: r.yer,
    sar: r.sar,
    usd: r.usd,
    statusLabel: r.statusLabel,
    hasDebt: r.hasDebt,
    hasCredit: r.hasCredit,
  }));

  const debtorsCount = rows.filter((r) => r.hasDebt).length;

  // A4 dimensions @ 150 DPI
  const W = 1240;
  const H = 1754;
  const PAD = 42;
  const innerLeft = PAD;
  const innerRight = W - PAD;
  const innerW = W - PAD * 2;
  const ROW_H = 34;
  const HEADER_ROW_H = 38;
  const FOOTER_RESERVE = 64;

  const logoImg = await loadImage(settings.companyLogo || DEFAULT_BRAND_LOGO_URL);

  // Table columns (RTL: from right to left)
  const cols = [
    { key: 'idx', label: '#', w: 54, align: 'center' as const },
    { key: 'name', label: 'اسم العميل', w: 320, align: 'right' as const },
    { key: 'phone', label: 'رقم الهاتف', w: 184, align: 'center' as const },
    { key: 'yer', label: 'ريال يمني (ر.ي)', w: 176, align: 'left' as const },
    { key: 'sar', label: 'ريال سعودي (ر.س)', w: 158, align: 'left' as const },
    { key: 'usd', label: 'دولار أمريكي ($)', w: 158, align: 'left' as const },
    { key: 'status', label: 'الحالة', w: 106, align: 'center' as const },
  ];
  const colTotalW = cols.reduce((s, c) => s + c.w, 0);
  if (colTotalW !== innerW) {
    cols[1].w += innerW - colTotalW;
  }

  // Paginate rows cleanly
  const firstPageTopTableY = 290;
  const nextPageTopTableY = 126;
  const firstPageMaxRows = Math.max(
    1,
    Math.floor((H - PAD - FOOTER_RESERVE - firstPageTopTableY - HEADER_ROW_H) / ROW_H)
  );
  const nextPageMaxRows = Math.max(
    1,
    Math.floor((H - PAD - FOOTER_RESERVE - nextPageTopTableY - HEADER_ROW_H) / ROW_H)
  );

  const pageSlices: CustomersReportPdfRow[][] = [];
  if (rows.length === 0) {
    pageSlices.push([]);
  } else {
    let cursor = 0;
    while (cursor < rows.length) {
      const cap = pageSlices.length === 0 ? firstPageMaxRows : nextPageMaxRows;
      pageSlices.push(rows.slice(cursor, cursor + cap));
      cursor += cap;
    }
  }

  const drawTableHeader = (ctx: CanvasRenderingContext2D, y: number): number => {
    ctx.fillStyle = '#0F172A';
    ctx.fillRect(innerLeft, y, innerW, HEADER_ROW_H);

    let xRight = innerRight;
    ctx.font = 'bold 14px "Cairo", system-ui, sans-serif';
    ctx.fillStyle = '#F8FAFC';
    ctx.textBaseline = 'middle';

    for (const col of cols) {
      const xLeft = xRight - col.w;
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 1;
      ctx.strokeRect(xLeft, y, col.w, HEADER_ROW_H);

      ctx.textAlign = 'center';
      ctx.fillText(col.label, xLeft + col.w / 2, y + HEADER_ROW_H / 2);
      xRight = xLeft;
    }
    return y + HEADER_ROW_H;
  };

  const jpegPages: { bytes: Uint8Array; width: number; height: number }[] = [];

  for (let pIdx = 0; pIdx < pageSlices.length; pIdx++) {
    const slice = pageSlices[pIdx];
    const isFirst = pIdx === 0;
    const isLast = pIdx === pageSlices.length - 1;

    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D unavailable');

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, W, H);

    // Outer professional frame
    ctx.strokeStyle = '#1E293B';
    ctx.lineWidth = 2;
    ctx.strokeRect(PAD - 10, PAD - 10, innerW + 20, H - (PAD - 10) * 2);

    let y = PAD;

    if (isFirst) {
      // Top dark executive banner
      ctx.fillStyle = '#0F172A';
      ctx.fillRect(innerLeft, y, innerW, 114);

      if (logoImg) {
        const box = 76;
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(innerRight - box - 18, y + 19, box, box);
        ctx.drawImage(logoImg, innerRight - box - 14, y + 23, box - 8, box - 8);
      }

      const textRightX = logoImg ? innerRight - 108 : innerRight - 20;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = '#F0CF65';
      ctx.font = 'bold 26px "Cairo", system-ui, sans-serif';
      ctx.fillText(
        truncateText(ctx, settings.companyName || 'AMH للمحاسبة', 640),
        textRightX,
        y + 44
      );

      ctx.fillStyle = '#FFFFFF';
      ctx.font = 'bold 18px "Cairo", system-ui, sans-serif';
      ctx.fillText(
        includeZeroBalance
          ? 'كشف بيانات وأرصدة وأرقام جميع العملاء (بكل العملات)'
          : 'كشف بيانات وأرصدة وأرقام العملاء المدينين (بكل العملات)',
        textRightX,
        y + 76
      );

      ctx.fillStyle = '#CBD5E1';
      ctx.font = '13px "Cairo", system-ui, sans-serif';
      ctx.fillText(
        `المستلم: ${recipientName} (${recipientPhone})   |   التاريخ: ${dateISO}`,
        textRightX,
        y + 101
      );

      // Left badge
      ctx.textAlign = 'left';
      ctx.fillStyle = '#F0CF65';
      ctx.font = 'bold 15px "Cairo", system-ui, sans-serif';
      ctx.fillText(`إجمالي العملاء: ${rows.length}`, innerLeft + 18, y + 44);
      ctx.fillStyle = '#FCA5A5';
      ctx.font = 'bold 14px "Cairo", system-ui, sans-serif';
      ctx.fillText(`عليهم ذمم: ${debtorsCount}`, innerLeft + 18, y + 72);
      ctx.fillStyle = '#94A3B8';
      ctx.font = '12px "Cairo", system-ui, sans-serif';
      ctx.fillText(`صفحة ${pIdx + 1} من ${pageSlices.length}`, innerLeft + 18, y + 98);

      y += 128;

      // Summary KPI strip per currency (unmixed)
      const kpiCards = [
        {
          title: 'إجمالي الذمم — ريال يمني (ر.ي)',
          debit: totalsDebitByCurrency.YER,
          credit: totalsCreditByCurrency.YER,
          cur: 'YER' as CurrencyCode,
          accent: '#0F766E',
          bg: '#F0FDFA',
        },
        {
          title: 'إجمالي الذمم — ريال سعودي (ر.س)',
          debit: totalsDebitByCurrency.SAR,
          credit: totalsCreditByCurrency.SAR,
          cur: 'SAR' as CurrencyCode,
          accent: '#1D4ED8',
          bg: '#EFF6FF',
        },
        {
          title: 'إجمالي الذمم — دولار أمريكي ($)',
          debit: totalsDebitByCurrency.USD,
          credit: totalsCreditByCurrency.USD,
          cur: 'USD' as CurrencyCode,
          accent: '#B45309',
          bg: '#FFFBEB',
        },
      ];

      const gap = 14;
      const cardW = (innerW - gap * 2) / 3;
      const cardH = 104;

      kpiCards.forEach((card, cIdx) => {
        const cxLeft = innerRight - (cIdx + 1) * cardW - cIdx * gap;
        ctx.fillStyle = card.bg;
        ctx.strokeStyle = card.accent;
        ctx.lineWidth = 1.5;
        ctx.fillRect(cxLeft, y, cardW, cardH);
        ctx.strokeRect(cxLeft, y, cardW, cardH);

        ctx.fillStyle = card.accent;
        ctx.fillRect(cxLeft, y, cardW, 6);

        ctx.textAlign = 'right';
        ctx.textBaseline = 'alphabetic';
        ctx.fillStyle = '#334155';
        ctx.font = 'bold 13px "Cairo", system-ui, sans-serif';
        ctx.fillText(card.title, cxLeft + cardW - 14, y + 30);

        ctx.fillStyle = '#B91C1C';
        ctx.font = 'bold 20px "Cairo", system-ui, sans-serif';
        ctx.fillText(
          `لنا عليهم: ${formatMoney(card.debit, card.cur)}`,
          cxLeft + cardW - 14,
          y + 62
        );

        ctx.fillStyle = '#047857';
        ctx.font = 'bold 13px "Cairo", system-ui, sans-serif';
        ctx.fillText(
          `لهم لدينا: ${formatMoney(card.credit, card.cur)}`,
          cxLeft + cardW - 14,
          y + 88
        );
      });

      y += cardH + 16;
    } else {
      // Compact continuation header
      ctx.fillStyle = '#0F172A';
      ctx.fillRect(innerLeft, y, innerW, 56);
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#F0CF65';
      ctx.font = 'bold 18px "Cairo", system-ui, sans-serif';
      ctx.fillText(
        `${settings.companyName || 'AMH للمحاسبة'} — تابع كشف بيانات وأرصدة العملاء`,
        innerRight - 16,
        y + 28
      );
      ctx.textAlign = 'left';
      ctx.fillStyle = '#E2E8F0';
      ctx.font = 'bold 13px "Cairo", system-ui, sans-serif';
      ctx.fillText(
        `${dateISO}  |  صفحة ${pIdx + 1} من ${pageSlices.length}`,
        innerLeft + 16,
        y + 28
      );
      y += 72;
    }

    // Draw table header
    y = drawTableHeader(ctx, y);

    if (slice.length === 0) {
      ctx.fillStyle = '#F8FAFC';
      ctx.fillRect(innerLeft, y, innerW, 64);
      ctx.strokeStyle = '#CBD5E1';
      ctx.strokeRect(innerLeft, y, innerW, 64);
      ctx.fillStyle = '#64748B';
      ctx.font = 'bold 15px "Cairo", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('لا يوجد عملاء ضمن النطاق المحدد.', innerLeft + innerW / 2, y + 32);
      y += 64;
    } else {
      slice.forEach((row, rIdx) => {
        ctx.fillStyle = rIdx % 2 === 1 ? '#F8FAFC' : '#FFFFFF';
        ctx.fillRect(innerLeft, y, innerW, ROW_H);

        let xRight = innerRight;
        ctx.textBaseline = 'middle';

        for (const col of cols) {
          const xLeft = xRight - col.w;
          ctx.strokeStyle = '#CBD5E1';
          ctx.lineWidth = 0.8;
          ctx.strokeRect(xLeft, y, col.w, ROW_H);

          const midY = y + ROW_H / 2;

          if (col.key === 'idx') {
            ctx.fillStyle = '#475569';
            ctx.font = 'bold 12px "Cairo", system-ui, sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText(String(row.index), xLeft + col.w / 2, midY);
          } else if (col.key === 'name') {
            ctx.fillStyle = '#0F172A';
            ctx.font = 'bold 13px "Cairo", system-ui, sans-serif';
            ctx.textAlign = 'right';
            ctx.fillText(truncateText(ctx, row.name, col.w - 14), xRight - 8, midY);
          } else if (col.key === 'phone') {
            ctx.fillStyle = row.phone === 'بدون رقم' ? '#94A3B8' : '#1E293B';
            ctx.font = '600 12px "Cairo", monospace, sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText(truncateText(ctx, row.phone, col.w - 10), xLeft + col.w / 2, midY);
          } else if (col.key === 'yer' || col.key === 'sar' || col.key === 'usd') {
            const curKey = col.key.toUpperCase() as CurrencyCode;
            const val = col.key === 'yer' ? row.yer : col.key === 'sar' ? row.sar : row.usd;
            ctx.fillStyle =
              val > 0.009 ? '#B91C1C' : val < -0.009 ? '#047857' : '#94A3B8';
            ctx.font =
              Math.abs(val) > 0.009
                ? 'bold 12px "Cairo", system-ui, sans-serif'
                : '12px "Cairo", system-ui, sans-serif';
            ctx.textAlign = 'left';
            ctx.fillText(
              truncateText(ctx, formatCellAmount(val, curKey), col.w - 12),
              xLeft + 8,
              midY
            );
          } else if (col.key === 'status') {
            ctx.fillStyle =
              row.statusLabel === 'عليه'
                ? '#B91C1C'
                : row.statusLabel === 'له'
                ? '#047857'
                : row.statusLabel === 'متنوع'
                ? '#B45309'
                : '#64748B';
            ctx.font = 'bold 12px "Cairo", system-ui, sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText(row.statusLabel, xLeft + col.w / 2, midY);
          }

          xRight = xLeft;
        }
        y += ROW_H;
      });
    }

    // Grand totals bar at bottom of last page if space allows
    if (isLast && y + 44 <= H - PAD - 32) {
      ctx.fillStyle = '#FEF3C7';
      ctx.fillRect(innerLeft, y, innerW, 40);
      ctx.strokeStyle = '#B45309';
      ctx.lineWidth = 1.4;
      ctx.strokeRect(innerLeft, y, innerW, 40);

      let xRight = innerRight;
      ctx.textBaseline = 'middle';
      const midY = y + 20;

      for (const col of cols) {
        const xLeft = xRight - col.w;
        if (col.key === 'name') {
          ctx.fillStyle = '#78350F';
          ctx.font = 'bold 13px "Cairo", system-ui, sans-serif';
          ctx.textAlign = 'right';
          ctx.fillText(`الإجمالي الكلي للذمم (${rows.length} عميل)`, xRight - 8, midY);
        } else if (col.key === 'yer') {
          ctx.fillStyle = '#B91C1C';
          ctx.font = 'bold 12px "Cairo", system-ui, sans-serif';
          ctx.textAlign = 'left';
          ctx.fillText(
            truncateText(ctx, formatMoney(totalsDebitByCurrency.YER, 'YER'), col.w - 10),
            xLeft + 8,
            midY
          );
        } else if (col.key === 'sar') {
          ctx.fillStyle = '#B91C1C';
          ctx.font = 'bold 12px "Cairo", system-ui, sans-serif';
          ctx.textAlign = 'left';
          ctx.fillText(
            truncateText(ctx, formatMoney(totalsDebitByCurrency.SAR, 'SAR'), col.w - 10),
            xLeft + 8,
            midY
          );
        } else if (col.key === 'usd') {
          ctx.fillStyle = '#B91C1C';
          ctx.font = 'bold 12px "Cairo", system-ui, sans-serif';
          ctx.textAlign = 'left';
          ctx.fillText(
            truncateText(ctx, formatMoney(totalsDebitByCurrency.USD, 'USD'), col.w - 10),
            xLeft + 8,
            midY
          );
        }
        xRight = xLeft;
      }
    }

    // Page Footer
    ctx.fillStyle = '#64748B';
    ctx.font = '11px "Cairo", system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'right';
    ctx.fillText(
      `${settings.companyName || 'AMH للمحاسبة'} — كشف بيانات وأرصدة العملاء — ${dateISO}`,
      innerRight,
      H - PAD - 12
    );
    ctx.textAlign = 'left';
    ctx.fillText(
      `صفحة ${pIdx + 1} من ${pageSlices.length}  |  AMH ERP`,
      innerLeft,
      H - PAD - 12
    );

    const jpegBytes = await canvasToJpegBytes(canvas, 0.85);
    jpegPages.push({ bytes: jpegBytes, width: W, height: H });
  }

  const blob = buildPdfFromJpegPages(jpegPages);
  const filename = `كشف-بيانات-العملاء-${dateISO}.pdf`;
  const file = new File([blob], filename, { type: 'application/pdf' });
  const blobUrl = URL.createObjectURL(blob);

  const activeTotalsLines = SUPPORTED_CURRENCIES.filter((cur) => totalsDebitByCurrency[cur] > 0).map(
    (cur) => `• إجمالي الذمم (${cur}): *${formatMoney(totalsDebitByCurrency[cur], cur)}*`
  );

  const caption = [
    `*كشف بيانات وأرصدة العملاء (ملف PDF) — ${settings.companyName || 'AMH للمحاسبة'}*`,
    `المستلم: *${recipientName} (${recipientPhone})*`,
    `التاريخ: ${dateISO}`,
    `إجمالي العملاء: *${rows.length}* (عليهم ذمم: *${debtorsCount}*)`,
    ...(activeTotalsLines.length > 0 ? activeTotalsLines : ['• لا توجد ذمم مستحقة حالياً.']),
    `📄 مرفق ملف PDF كامل (${jpegPages.length} ${jpegPages.length === 1 ? 'صفحة' : 'صفحات'}) بأسماء العملاء وأرقام هواتفهم وأرصدتهم بكل عملة.`,
  ].join('\n');

  return {
    file,
    blob,
    blobUrl,
    filename,
    pageCount: jpegPages.length,
    customerCount: rows.length,
    debtorsCount,
    totalsDebitByCurrency,
    totalsCreditByCurrency,
    caption,
  };
}
