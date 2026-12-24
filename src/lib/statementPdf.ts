import { DEFAULT_BRAND_LOGO_URL } from '../components/BrandLogo';
import { amountToArabicWords } from './arabicTafqeet';
import { printHtmlDocument } from './htmlPrint';
import { buildWhatsAppUrl } from './whatsapp';
import {
  fetchBackgroundWaStatus,
  getCachedBackgroundWaStatus,
  getStrictBackgroundWaOnly,
  requestExpandBackgroundWaPanel,
  sendBackgroundWaDocument,
} from './whatsappBackgroundClient';
import {
  CURRENCY_NAMES,
  CurrencyCode,
  formatMoney,
  Invoice,
  todayISO,
  Voucher,
  WorkspaceSettings,
} from '../types/amh';
import { buildSubItemsForMovement, enrichVoucherLinesWithParties } from './multiCurrencyStatement';
export { buildSubItemsForMovement };

export interface PdfStatementRow {
  date: string;
  docNo: string;
  docTypeLabel: string;
  description: string;
  debit: number;
  credit: number;
  runningBalance: number;
  currency?: CurrencyCode;
  subItems?: {
    label: string;
    detail: string;
    amountText?: string;
  }[];
}

export interface PdfCurrencySummary {
  currency: CurrencyCode;
  openingBalance: number;
  totalDebit: number;
  totalCredit: number;
  closingBalance: number;
  movementsCount?: number;
}

export interface PdfStatementPayload {
  title: string;
  accountCode: string;
  accountName: string;
  subtitle?: string;
  phone?: string;
  category?: string;
  fromDate: string;
  toDate: string;
  openingBalance: number;
  totalDebit: number;
  totalCredit: number;
  closingBalance: number;
  isDebitNormal: boolean;
  currency?: CurrencyCode;
  currencySummaries?: PdfCurrencySummary[];
  rows: PdfStatementRow[];
}

export function loadImage(src: string, timeoutMs = 3000): Promise<HTMLImageElement | null> {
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

export function truncateText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (!text) return '';
  if (ctx.measureText(text).width <= maxWidth) return text;
  let cut = text;
  while (cut.length > 1 && ctx.measureText(`${cut}...`).width > maxWidth) {
    cut = cut.slice(0, -1);
  }
  return `${cut}...`;
}

function balanceNature(val: number, isDebitNormal: boolean): string {
  if (Math.abs(val) < 0.01) return 'متزن';
  if (isDebitNormal) return val > 0 ? 'مدين (عليكم)' : 'دائن (لكم)';
  return val > 0 ? 'دائن (لكم)' : 'مدين (عليكم)';
}

/**
 * Packages an array of A4 JPEG byte arrays into a standards-compliant multi-page PDF 1.4 binary Blob.
 * Zero external font issues — Arabic RTL shaping, borders, logos, and Crystal tables stay 100% crisp.
 */
export function buildPdfFromJpegPages(
  pages: { bytes: Uint8Array; width: number; height: number }[]
): Blob {
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  let offset = 0;

  const pushStr = (s: string) => {
    const b = encoder.encode(s);
    chunks.push(b);
    offset += b.length;
  };
  const pushBytes = (b: Uint8Array) => {
    chunks.push(b);
    offset += b.length;
  };

  pushStr('%PDF-1.4\n');
  pushBytes(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]));

  // Object numbering:
  // 1 = Catalog, 2 = Pages
  // For each page i (0..n-1):
  //   imgObj  = 3 + i * 3
  //   contObj = 4 + i * 3
  //   pageObj = 5 + i * 3
  const totalObjects = 2 + pages.length * 3;
  const offsets: number[] = new Array(totalObjects + 1).fill(0);

  const pageObjNums = pages.map((_, i) => 5 + i * 3);

  // 1: Catalog
  offsets[1] = offset;
  pushStr('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  // 2: Pages
  offsets[2] = offset;
  pushStr(
    `2 0 obj\n<< /Type /Pages /Kids [${pageObjNums.map((n) => `${n} 0 R`).join(' ')}] /Count ${pages.length} >>\nendobj\n`
  );

  // Standard A4 dimensions in PDF points (72 dpi): 595.28 x 841.89
  const a4W = 595.28;
  const a4H = 841.89;

  pages.forEach((p, i) => {
    const imgObj = 3 + i * 3;
    const contObj = 4 + i * 3;
    const pageObj = 5 + i * 3;

    // Image XObject (DCTDecode JPEG)
    offsets[imgObj] = offset;
    pushStr(
      `${imgObj} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${p.width} /Height ${p.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.bytes.length} >>\nstream\n`
    );
    pushBytes(p.bytes);
    pushStr('\nendstream\nendobj\n');

    // Content stream drawing image full-bleed on A4 page
    const streamCmd = `q\n${a4W.toFixed(2)} 0 0 ${a4H.toFixed(2)} 0 0 cm\n/Im0 Do\nQ\n`;
    const streamBytes = encoder.encode(streamCmd);
    offsets[contObj] = offset;
    pushStr(`${contObj} 0 obj\n<< /Length ${streamBytes.length} >>\nstream\n`);
    pushBytes(streamBytes);
    pushStr('endstream\nendobj\n');

    // Page object
    offsets[pageObj] = offset;
    pushStr(
      `${pageObj} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${a4W.toFixed(2)} ${a4H.toFixed(2)}] /Resources << /XObject << /Im0 ${imgObj} 0 R >> >> /Contents ${contObj} 0 R >>\nendobj\n`
    );
  });

  // Cross-reference table
  const xrefOffset = offset;
  pushStr(`xref\n0 ${totalObjects + 1}\n`);
  pushStr('0000000000 65535 f \n');
  for (let objNum = 1; objNum <= totalObjects; objNum++) {
    pushStr(`${String(offsets[objNum]).padStart(10, '0')} 00000 n \n`);
  }

  pushStr(
    `trailer\n<< /Size ${totalObjects + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`
  );

  return new Blob(chunks as BlobPart[], { type: 'application/pdf' });
}

export function canvasToJpegBytes(canvas: HTMLCanvasElement, quality = 0.92): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      async (blob) => {
        if (!blob) {
          reject(new Error('Failed to encode PDF page'));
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

interface FlattenedDisplayLine {
  kind: 'opening' | 'movement' | 'sub';
  date: string;
  docNo: string;
  docType: string;
  description: string;
  debitText: string;
  creditText: string;
  balanceText: string;
}

async function renderStatementA4Pages(
  payload: PdfStatementPayload,
  settings: WorkspaceSettings,
  includeDataUrls = false
): Promise<{
  jpegPages: { bytes: Uint8Array; width: number; height: number }[];
  dataUrls: string[];
  filename: string;
}> {
  // Crisp A4 canvas dimensions (~150 DPI for razor-sharp Arabic text & light file size for WhatsApp)
  const W = 1240;
  const H = 1754;
  const PAD = 50;
  const BOTTOM_SAFE_Y = H - PAD - 46;
  const accent = settings.invoiceAccentColor || '#0369A1';
  const currency = payload.currency || settings.baseCurrency;

  const activeSummaries = (payload.currencySummaries || []).filter(
    (s) =>
      Math.abs(s.openingBalance) > 0.009 ||
      Math.abs(s.totalDebit) > 0.009 ||
      Math.abs(s.totalCredit) > 0.009 ||
      Math.abs(s.closingBalance) > 0.009 ||
      (s.movementsCount || 0) > 0
  );

  const logoSrc = settings.companyLogo?.trim() || DEFAULT_BRAND_LOGO_URL;
  const logoImg = await loadImage(logoSrc);

  // Flatten rows (including opening balance per active currency and optional invoice/voucher detail sub-rows)
  const displayLines: FlattenedDisplayLine[] = [];

  if (activeSummaries.length > 0) {
    for (const s of activeSummaries) {
      if (Math.abs(s.openingBalance) > 0.009 || activeSummaries.length === 1) {
        displayLines.push({
          kind: 'opening',
          date: payload.fromDate || '—',
          docNo: s.currency,
          docType: `رصيد منقول (${s.currency})`,
          description: `رصيد أول المدة المنقول — ${CURRENCY_NAMES[s.currency]}`,
          debitText: '—',
          creditText: '—',
          balanceText: formatMoney(s.openingBalance, s.currency),
        });
      }
    }
  } else {
    displayLines.push({
      kind: 'opening',
      date: payload.fromDate || '—',
      docNo: '—',
      docType: 'رصيد منقول',
      description: 'رصيد أول المدة المنقول',
      debitText: '—',
      creditText: '—',
      balanceText: formatMoney(payload.openingBalance, currency),
    });
  }

  for (const r of payload.rows) {
    const rowCur = r.currency || currency;
    displayLines.push({
      kind: 'movement',
      date: r.date || '—',
      docNo: r.docNo || '—',
      docType: r.docTypeLabel || '—',
      description: r.description || '—',
      debitText: r.debit > 0 ? formatMoney(r.debit, rowCur) : '—',
      creditText: r.credit > 0 ? formatMoney(r.credit, rowCur) : '—',
      balanceText: formatMoney(r.runningBalance, rowCur),
    });

    if (r.subItems && r.subItems.length > 0) {
      for (const sub of r.subItems) {
        displayLines.push({
          kind: 'sub',
          date: '',
          docNo: sub.label,
          docType: 'تفصيل',
          description: sub.detail,
          debitText: sub.amountText || '',
          creditText: '',
          balanceText: '',
        });
      }
    }
  }

  // Exact geometry constants for dynamic height-based pagination
  const ROW_H_MAIN = 40;
  const ROW_H_SUB = 32;
  const TH_H = 44;
  const HEADER_H = 118;
  const CARD_H = 84;
  const MC_ROW_H = 32;
  const mcH = activeSummaries.length > 0 ? MC_ROW_H * (activeSummaries.length + 1) + 14 : 0;

  const firstPageTableStartY = PAD + 22 + HEADER_H + 14 + CARD_H + 12 + mcH + TH_H;
  const nextPageTableStartY = PAD + 22 + 44 + TH_H;

  const summariesCount = Math.max(1, activeSummaries.length);
  const totH = 42;
  const tafH = Math.max(50, summariesCount * 28 + 18);
  const finalBlockH = summariesCount * totH + 14 + tafH + 110;

  const pageSlices: FlattenedDisplayLine[][] = [];
  let currentSlice: FlattenedDisplayLine[] = [];
  let simY = firstPageTableStartY;

  for (const line of displayLines) {
    const rh = line.kind === 'sub' ? ROW_H_SUB : ROW_H_MAIN;
    if (simY + rh > BOTTOM_SAFE_Y && currentSlice.length > 0) {
      pageSlices.push(currentSlice);
      currentSlice = [line];
      simY = nextPageTableStartY + rh;
    } else {
      currentSlice.push(line);
      simY += rh;
    }
  }
  if (currentSlice.length > 0 || pageSlices.length === 0) {
    pageSlices.push(currentSlice);
  }

  // Ensure the final totals + Tafqeet + signatures fit cleanly on the last page without overflowing footer
  if (simY + finalBlockH > BOTTOM_SAFE_Y) {
    const lastSlice = pageSlices[pageSlices.length - 1];
    if (lastSlice.length > 2) {
      const carry = lastSlice.splice(-2);
      pageSlices.push(carry);
    } else {
      pageSlices.push([]);
    }
  }

  // Column x-boundaries (RTL right-to-left) inside inner frame
  const innerLeft = PAD + 14;
  const innerRight = W - PAD - 14;
  const innerW = innerRight - innerLeft;

  // Columns right -> left
  const cDateW = 118;
  const cDocW = 122;
  const cTypeW = 142;
  const cDebitW = 132;
  const cCreditW = 132;
  const cBalW = 156;
  const cDescW = innerW - (cDateW + cDocW + cTypeW + cDebitW + cCreditW + cBalW);

  const colEdges = [
    innerRight,
    innerRight - cDateW,
    innerRight - cDateW - cDocW,
    innerRight - cDateW - cDocW - cTypeW,
    innerRight - cDateW - cDocW - cTypeW - cDescW,
    innerRight - cDateW - cDocW - cTypeW - cDescW - cDebitW,
    innerRight - cDateW - cDocW - cTypeW - cDescW - cDebitW - cCreditW,
    innerLeft,
  ];

  const jpegPages: { bytes: Uint8Array; width: number; height: number }[] = [];
  const dataUrls: string[] = [];

  for (let pIdx = 0; pIdx < pageSlices.length; pIdx++) {
    const isFirst = pIdx === 0;
    const isLast = pIdx === pageSlices.length - 1;
    const slice = pageSlices[pIdx];

    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d')!;

    // Pure white A4 background
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, W, H);

    // Crystal Double Border Frame
    ctx.strokeStyle = '#0F172A';
    ctx.lineWidth = 3.2;
    ctx.strokeRect(PAD - 10, PAD - 10, W - (PAD - 10) * 2, H - (PAD - 10) * 2);
    ctx.strokeStyle = '#94A3B8';
    ctx.lineWidth = 1.4;
    ctx.strokeRect(PAD - 4, PAD - 4, W - (PAD - 4) * 2, H - (PAD - 4) * 2);

    // Top Accent Strip
    ctx.fillStyle = accent;
    ctx.fillRect(innerLeft, PAD + 4, innerW, 9);

    let y = PAD + 22;

    if (isFirst) {
      // 3-Column Crystal Header
      const logoBox = 94;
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
        ctx.font = 'bold 28px system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('AMH', logoX + logoBox / 2, y + logoBox / 2);
      }
      ctx.restore();

      // Company Name & Details beside logo
      const compRight = logoX - 16;
      ctx.direction = 'rtl';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'top';
      ctx.fillStyle = accent;
      ctx.font = 'bold 27px "Cairo", "Tajawal", system-ui, sans-serif';
      ctx.fillText(truncateText(ctx, settings.companyName || 'AMH للمحاسبة', 330), compRight, y + 4);

      ctx.fillStyle = '#334155';
      ctx.font = '15.5px "Cairo", "Tajawal", system-ui, sans-serif';
      if (settings.companyAddress) {
        ctx.fillText(truncateText(ctx, settings.companyAddress, 330), compRight, y + 40);
      }
      const contactLine = [
        settings.companyPhone ? `هاتف: ${settings.companyPhone}` : '',
        settings.taxNumber ? `ضريبي: ${settings.taxNumber}` : '',
      ]
        .filter(Boolean)
        .join('  |  ');
      if (contactLine) {
        ctx.fillText(truncateText(ctx, contactLine, 330), compRight, y + 66);
      }

      // Center Framed Title Box
      const titleBoxW = 264;
      const titleBoxX = innerLeft + (innerW - titleBoxW) / 2 + 12;
      ctx.fillStyle = '#F8FAFC';
      ctx.strokeStyle = accent;
      ctx.lineWidth = 2.6;
      ctx.fillRect(titleBoxX, y + 4, titleBoxW, 84);
      ctx.strokeRect(titleBoxX, y + 4, titleBoxW, 84);

      ctx.fillStyle = accent;
      ctx.font = 'bold 24px "Cairo", "Tajawal", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('كشف حساب تفصيلي', titleBoxX + titleBoxW / 2, y + 18);

      ctx.fillStyle = '#1E293B';
      ctx.font = 'bold 14.5px "Cairo", "Tajawal", system-ui, sans-serif';
      ctx.fillText(
        truncateText(ctx, payload.subtitle || 'نظام كريستال المحاسبي', titleBoxW - 16),
        titleBoxX + titleBoxW / 2,
        y + 54
      );

      // Left Meta Table
      const metaW = 284;
      const metaX = innerLeft;
      const metaRows: [string, string][] = [
        ['من تاريخ', payload.fromDate || 'البداية'],
        ['إلى تاريخ', payload.toDate || todayISO()],
        ['العملة', CURRENCY_NAMES[currency]],
        ['تاريخ الطباعة', todayISO()],
      ];
      const mRowH = 26;
      ctx.strokeStyle = '#64748B';
      ctx.lineWidth = 1.2;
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
        ctx.fillRect(metaX + metaW - 104, ry + 0.5, 103.5, mRowH - 1);
        ctx.beginPath();
        ctx.moveTo(metaX + metaW - 104, ry);
        ctx.lineTo(metaX + metaW - 104, ry + mRowH);
        ctx.stroke();

        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#0F172A';
        ctx.font = 'bold 14px "Cairo", system-ui, sans-serif';
        ctx.textAlign = 'right';
        ctx.fillText(k, metaX + metaW - 8, ry + mRowH / 2);

        ctx.fillStyle = '#0F172A';
        ctx.font = 'bold 13.5px "Cairo", system-ui, sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText(truncateText(ctx, v, metaW - 118), metaX + 8, ry + mRowH / 2);
      });

      y += HEADER_H;

      // Divider
      ctx.strokeStyle = '#0F172A';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(innerLeft, y);
      ctx.lineTo(innerRight, y);
      ctx.stroke();
      y += 14;

      // Account / Customer Identity Card
      ctx.fillStyle = '#F8FAFC';
      ctx.strokeStyle = '#475569';
      ctx.lineWidth = 1.6;
      ctx.fillRect(innerLeft, y, innerW, CARD_H);
      ctx.strokeRect(innerLeft, y, innerW, CARD_H);

      ctx.textBaseline = 'top';
      ctx.textAlign = 'right';
      ctx.fillStyle = '#475569';
      ctx.font = 'bold 15px "Cairo", system-ui, sans-serif';
      ctx.fillText('اسم العميل / الحساب:', innerRight - 14, y + 14);

      ctx.fillStyle = '#0F172A';
      ctx.font = 'bold 23px "Cairo", system-ui, sans-serif';
      ctx.fillText(
        truncateText(ctx, `${payload.accountName}${payload.accountCode ? ` (${payload.accountCode})` : ''}`, 600),
        innerRight - 178,
        y + 9
      );

      const infoMeta = [
        payload.phone ? `الجوال: ${payload.phone}` : '',
        payload.category ? `التصنيف: ${payload.category}` : '',
        `عدد الحركات: ${payload.rows.length}`,
      ]
        .filter(Boolean)
        .join('   •   ');
      ctx.fillStyle = '#334155';
      ctx.font = 'bold 14.5px "Cairo", system-ui, sans-serif';
      ctx.fillText(infoMeta, innerRight - 14, y + 50);

      // Highlighted Balance Badge on Left of Card
      const balBoxW = 330;
      ctx.fillStyle = payload.closingBalance > 0 ? '#FEF2F2' : '#ECFDF5';
      ctx.strokeStyle = payload.closingBalance > 0 ? '#DC2626' : '#059669';
      ctx.lineWidth = 1.6;
      ctx.fillRect(innerLeft + 10, y + 10, balBoxW, CARD_H - 20);
      ctx.strokeRect(innerLeft + 10, y + 10, balBoxW, CARD_H - 20);

      ctx.textAlign = 'center';
      ctx.fillStyle = '#334155';
      ctx.font = 'bold 13.5px "Cairo", system-ui, sans-serif';
      ctx.fillText(
        activeSummaries.length > 1
          ? 'ملخص الأرصدة النهائية (بدون خلط العملات)'
          : `الرصيد النهائي (${balanceNature(payload.closingBalance, payload.isDebitNormal)})`,
        innerLeft + 10 + balBoxW / 2,
        y + 16
      );
      ctx.fillStyle = payload.closingBalance > 0 ? '#B91C1C' : '#047857';
      ctx.font = activeSummaries.length > 1 ? 'bold 15px "Cairo", system-ui, sans-serif' : 'bold 20px "Cairo", system-ui, sans-serif';
      const inlineSummaryText =
        activeSummaries.length > 0
          ? activeSummaries
              .map((s) => formatMoney(Math.abs(s.closingBalance), s.currency))
              .join('  |  ')
          : formatMoney(Math.abs(payload.closingBalance), currency);
      ctx.fillText(
        truncateText(ctx, inlineSummaryText, balBoxW - 14),
        innerLeft + 10 + balBoxW / 2,
        y + 44
      );

      y += CARD_H + 12;

      // Multi-Currency Summary Strip (جدول أرصدة الحساب بكل العملات بدون خلط)
      if (activeSummaries.length > 0) {
        const stripH = MC_ROW_H * (activeSummaries.length + 1);
        ctx.fillStyle = '#E2E8F0';
        ctx.fillRect(innerLeft, y, innerW, MC_ROW_H);
        ctx.strokeStyle = '#475569';
        ctx.lineWidth = 1.4;
        ctx.strokeRect(innerLeft, y, innerW, stripH);

        const mcCols = [
          innerRight,
          innerRight - 210,
          innerRight - 420,
          innerRight - 630,
          innerRight - 840,
          innerLeft,
        ];
        const mcHeaders = [
          'العملة (بدون خلط)',
          'رصيد أول المدة',
          'إجمالي المدين',
          'إجمالي الدائن',
          'الرصيد الختامي بالعملة',
        ];
        ctx.fillStyle = '#0F172A';
        ctx.font = 'bold 14.5px "Cairo", system-ui, sans-serif';
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'center';
        for (let c = 0; c < mcHeaders.length; c++) {
          ctx.fillText(mcHeaders[c], (mcCols[c] + mcCols[c + 1]) / 2, y + MC_ROW_H / 2);
        }

        activeSummaries.forEach((s, idx) => {
          const ry = y + (idx + 1) * MC_ROW_H;
          ctx.fillStyle = idx % 2 === 0 ? '#FFFFFF' : '#F8FAFC';
          ctx.fillRect(innerLeft + 1, ry, innerW - 2, MC_ROW_H - 1);
          ctx.strokeStyle = '#CBD5E1';
          ctx.beginPath();
          ctx.moveTo(innerLeft, ry);
          ctx.lineTo(innerRight, ry);
          ctx.stroke();

          const vals = [
            CURRENCY_NAMES[s.currency],
            formatMoney(s.openingBalance, s.currency),
            formatMoney(s.totalDebit, s.currency),
            formatMoney(s.totalCredit, s.currency),
            `${formatMoney(Math.abs(s.closingBalance), s.currency)} (${balanceNature(s.closingBalance, payload.isDebitNormal)})`,
          ];
          for (let c = 0; c < vals.length; c++) {
            ctx.fillStyle = c === 4 ? (s.closingBalance > 0 ? '#B91C1C' : '#047857') : '#0F172A';
            ctx.font = c === 0 || c === 4 ? 'bold 14.5px "Cairo", system-ui, sans-serif' : 'bold 14px "Cairo", system-ui, sans-serif';
            ctx.fillText(
              truncateText(ctx, vals[c], mcCols[c] - mcCols[c + 1] - 10),
              (mcCols[c] + mcCols[c + 1]) / 2,
              ry + MC_ROW_H / 2
            );
          }
        });

        y += stripH + 14;
      }
    } else {
      // Compact continuation header on pages 2+
      ctx.fillStyle = '#F8FAFC';
      ctx.strokeStyle = '#CBD5E1';
      ctx.lineWidth = 1.2;
      ctx.fillRect(innerLeft, y, innerW, 36);
      ctx.strokeRect(innerLeft, y, innerW, 36);

      ctx.textBaseline = 'middle';
      ctx.textAlign = 'right';
      ctx.fillStyle = accent;
      ctx.font = 'bold 18px "Cairo", system-ui, sans-serif';
      ctx.fillText(`تابع كشف حساب: ${payload.accountName}`, innerRight - 10, y + 18);
      ctx.textAlign = 'left';
      ctx.fillStyle = '#334155';
      ctx.font = 'bold 15px "Cairo", system-ui, sans-serif';
      ctx.fillText(`صفحة ${pIdx + 1} من ${pageSlices.length}`, innerLeft + 10, y + 18);
      y += 44;
    }

    // Table Header (even on empty trailing slice if slice.length > 0)
    if (slice.length > 0) {
      ctx.fillStyle = '#0F172A';
      ctx.fillRect(innerLeft, y, innerW, TH_H);

      const headers = ['التاريخ', 'المستند', 'نوع الحركة والعملة', 'البيان والتفاصيل', 'مدين', 'دائن', 'الرصيد التراكمي'];
      ctx.fillStyle = '#FFFFFF';
      ctx.font = 'bold 15px "Cairo", system-ui, sans-serif';
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'center';

      for (let c = 0; c < headers.length; c++) {
        const cx = (colEdges[c] + colEdges[c + 1]) / 2;
        ctx.fillText(headers[c], cx, y + TH_H / 2);
        if (c > 0) {
          ctx.strokeStyle = '#334155';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(colEdges[c], y);
          ctx.lineTo(colEdges[c], y + TH_H);
          ctx.stroke();
        }
      }
      y += TH_H;

      // Table Rows
      for (let rIdx = 0; rIdx < slice.length; rIdx++) {
        const row = slice[rIdx];
        const rowH = row.kind === 'sub' ? ROW_H_SUB : ROW_H_MAIN;

        if (row.kind === 'opening') {
          ctx.fillStyle = '#E0F2FE';
        } else if (row.kind === 'sub') {
          ctx.fillStyle = '#F8FAFC';
        } else {
          ctx.fillStyle = rIdx % 2 === 0 ? '#FFFFFF' : '#F8FAFC';
        }
        ctx.fillRect(innerLeft, y, innerW, rowH);

        ctx.strokeStyle = '#CBD5E1';
        ctx.lineWidth = 1;
        ctx.strokeRect(innerLeft, y, innerW, rowH);
        for (let c = 1; c < colEdges.length - 1; c++) {
          ctx.beginPath();
          ctx.moveTo(colEdges[c], y);
          ctx.lineTo(colEdges[c], y + rowH);
          ctx.stroke();
        }

        const midY = y + rowH / 2;
        ctx.textBaseline = 'middle';

        const values = [
          row.date,
          row.docNo,
          row.docType,
          row.description,
          row.debitText,
          row.creditText,
          row.balanceText,
        ];

        for (let c = 0; c < values.length; c++) {
          const rightX = colEdges[c];
          const leftX = colEdges[c + 1];
          const cellW = rightX - leftX - 10;

          if (row.kind === 'sub') {
            ctx.fillStyle = '#334155';
            ctx.font = '13.5px "Cairo", system-ui, sans-serif';
          } else if (row.kind === 'opening') {
            ctx.fillStyle = '#0C4A6E';
            ctx.font = 'bold 14.5px "Cairo", system-ui, sans-serif';
          } else if (c === 4 && row.debitText !== '—') {
            ctx.fillStyle = '#0369A1';
            ctx.font = 'bold 15px "Cairo", system-ui, sans-serif';
          } else if (c === 5 && row.creditText !== '—') {
            ctx.fillStyle = '#047857';
            ctx.font = 'bold 15px "Cairo", system-ui, sans-serif';
          } else if (c === 6) {
            ctx.fillStyle = '#0F172A';
            ctx.font = 'bold 15px "Cairo", system-ui, sans-serif';
          } else {
            ctx.fillStyle = '#0F172A';
            ctx.font = '14.5px "Cairo", system-ui, sans-serif';
          }

          if (c === 3) {
            ctx.textAlign = 'right';
            ctx.fillText(truncateText(ctx, values[c], cellW), rightX - 6, midY);
          } else {
            ctx.textAlign = 'center';
            ctx.fillText(truncateText(ctx, values[c], cellW), (rightX + leftX) / 2, midY);
          }
        }

        y += rowH;
      }
    }

    // Totals, Tafqeet & Crystal Signatures on Last Page
    if (isLast) {
      const summariesToDraw: PdfCurrencySummary[] =
        activeSummaries.length > 0
          ? activeSummaries
          : [
              {
                currency,
                openingBalance: payload.openingBalance,
                totalDebit: payload.totalDebit,
                totalCredit: payload.totalCredit,
                closingBalance: payload.closingBalance,
              },
            ];

      for (const s of summariesToDraw) {
        ctx.fillStyle = '#E2E8F0';
        ctx.fillRect(innerLeft, y, innerW, totH);
        ctx.strokeStyle = '#0F172A';
        ctx.lineWidth = 1.6;
        ctx.strokeRect(innerLeft, y, innerW, totH);

        ctx.fillStyle = '#0F172A';
        ctx.font = 'bold 15px "Cairo", system-ui, sans-serif';
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'right';
        ctx.fillText(
          `إجمالي حركات الفترة والرصيد الختامي (${CURRENCY_NAMES[s.currency]}):`,
          colEdges[0] - 12,
          y + totH / 2
        );

        ctx.textAlign = 'center';
        ctx.fillStyle = '#0369A1';
        ctx.fillText(
          formatMoney(s.totalDebit, s.currency),
          (colEdges[4] + colEdges[5]) / 2,
          y + totH / 2
        );
        ctx.fillStyle = '#047857';
        ctx.fillText(
          formatMoney(s.totalCredit, s.currency),
          (colEdges[5] + colEdges[6]) / 2,
          y + totH / 2
        );
        ctx.fillStyle = '#0F172A';
        ctx.fillText(
          formatMoney(s.closingBalance, s.currency),
          (colEdges[6] + colEdges[7]) / 2,
          y + totH / 2
        );

        y += totH;
      }

      y += 14;

      // Arabic Tafqeet Box (for each active currency)
      const tafLines = summariesToDraw.map(
        (s) =>
          `• (${CURRENCY_NAMES[s.currency]} - ${balanceNature(s.closingBalance, payload.isDebitNormal)}): ${amountToArabicWords(Math.abs(s.closingBalance), s.currency)}`
      );
      const boxTafH = Math.max(50, tafLines.length * 28 + 18);
      ctx.fillStyle = '#F8FAFC';
      ctx.strokeStyle = '#64748B';
      ctx.lineWidth = 1.4;
      ctx.fillRect(innerLeft, y, innerW, boxTafH);
      ctx.strokeRect(innerLeft, y, innerW, boxTafH);

      ctx.textAlign = 'right';
      ctx.textBaseline = 'top';
      ctx.fillStyle = '#0F172A';
      ctx.font = 'bold 14.5px "Cairo", system-ui, sans-serif';
      tafLines.forEach((line, lIdx) => {
        ctx.fillText(
          truncateText(ctx, line, innerW - 24),
          innerRight - 14,
          y + 14 + lIdx * 28
        );
      });

      // 3 Crystal Signature Lines near bottom
      const sigY = Math.max(y + boxTafH + 46, H - PAD - 110);
      const sigLabels = ['المحاسب / مُعِد الكشف', 'المراجع المالي', 'توقيع ومصادقة العميل'];
      const sigSpan = innerW / 3;

      ctx.strokeStyle = '#475569';
      ctx.lineWidth = 1.4;
      ctx.fillStyle = '#1E293B';
      ctx.font = 'bold 15.5px "Cairo", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      sigLabels.forEach((lbl, sIdx) => {
        const cx = innerRight - sigSpan * sIdx - sigSpan / 2;
        ctx.fillText(lbl, cx, sigY);
        ctx.beginPath();
        ctx.moveTo(cx - 110, sigY + 34);
        ctx.lineTo(cx + 110, sigY + 34);
        ctx.stroke();
      });
    }

    // Page Footer
    ctx.fillStyle = '#475569';
    ctx.font = 'bold 13.5px "Cairo", system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'right';
    ctx.fillText(
      settings.invoiceFooterNote || settings.companyName || 'AMH للمحاسبة',
      innerRight,
      H - PAD - 16
    );
    ctx.textAlign = 'left';
    ctx.fillText(
      `صفحة ${pIdx + 1} من ${pageSlices.length}  |  AMH ERP`,
      innerLeft,
      H - PAD - 16
    );

    const jpegBytes = await canvasToJpegBytes(canvas, 0.9);
    jpegPages.push({ bytes: jpegBytes, width: W, height: H });
    if (includeDataUrls) {
      dataUrls.push(canvas.toDataURL('image/jpeg', 0.9));
    }
    try {
      canvas.width = 0;
      canvas.height = 0;
    } catch {
      // ignore
    }
  }

  const safeName = (payload.accountName || 'statement')
    .replace(/[^\p{L}\p{N}\-_]+/gu, '_')
    .slice(0, 48);
  const filename = `كشف-حساب-${safeName}-${todayISO()}.pdf`;

  return { jpegPages, dataUrls, filename };
}

export async function generateAccountStatementPdfFile(
  payload: PdfStatementPayload,
  settings: WorkspaceSettings
): Promise<{ file: File; blobUrl: string; filename: string; pageCount: number }> {
  const { jpegPages, filename } = await renderStatementA4Pages(payload, settings, false);
  const pdfBlob = buildPdfFromJpegPages(jpegPages);
  const file = new File([pdfBlob], filename, { type: 'application/pdf' });
  const blobUrl = URL.createObjectURL(pdfBlob);

  return { file, blobUrl, filename, pageCount: jpegPages.length };
}

export async function printAccountStatementPdf(
  payload: PdfStatementPayload,
  settings: WorkspaceSettings
): Promise<{ pageCount: number }> {
  const { dataUrls } = await renderStatementA4Pages(payload, settings, true);
  const safeTitle = (payload.title || `كشف حساب — ${payload.accountName}`).replace(/</g, '&lt;');
  const pagesHtml = dataUrls
    .map(
      (src, idx) =>
        `<div class="page${idx < dataUrls.length - 1 ? ' page-break' : ''}"><img src="${src}" alt="صفحة ${idx + 1}" /></div>`
    )
    .join('');

  const html = `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8" />
<title>${safeTitle}</title>
<style>
  @page { size: A4 portrait; margin: 0; }
  html, body { margin: 0; padding: 0; background: #ffffff; }
  .page { width: 210mm; height: 297mm; margin: 0 auto; overflow: hidden; }
  .page-break { page-break-after: always; break-after: page; }
  img { display: block; width: 210mm; height: 297mm; object-fit: contain; }
</style>
</head>
<body>${pagesHtml}</body>
</html>`;

  printHtmlDocument(html);
  return { pageCount: dataUrls.length };
}

type AmhNativeFilesBridge = {
  saveFile?: (name: string, mime: string, content: string) => boolean;
  saveBase64File?: (name: string, mime: string, base64: string) => boolean;
};

function getAmhNativeFilesBridge(): AmhNativeFilesBridge | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as { AMHNativeFiles?: AmhNativeFilesBridge };
  return win.AMHNativeFiles || null;
}

export function getAsciiSafePdfFilename(filename: string): string {
  const base = (filename || 'AMH-Document.pdf').replace(/\.pdf$/i, '');
  const dateMatch = base.match(/\d{4}-\d{2}-\d{2}/);
  const dateSuffix = dateMatch ? `-${dateMatch[0]}` : `-${todayISO()}`;
  const asciiPart = base
    .replace(/[^\x20-\x7E]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-\d{4}-\d{2}-\d{2}/g, '');
  const prefix = asciiPart.length >= 3 ? asciiPart.slice(0, 42) : 'AMH-Statement';
  return `${prefix}${dateSuffix}.pdf`;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(reader.error || new Error('Failed to read PDF data'));
    reader.readAsDataURL(blob);
  });
}

function isMobileDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return /Android|iPhone|iPad|iPod/i.test(ua);
}

function isEmbeddedMobileWebView(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  const win = window as unknown as {
    Capacitor?: { isNativePlatform?: () => boolean };
    AMHNativeFiles?: unknown;
    AMHNativeSms?: unknown;
    cordova?: unknown;
  };
  const ua = navigator.userAgent || '';
  const proto = window.location?.protocol || '';
  const host = (window.location?.hostname || '').toLowerCase();
  const port = window.location?.port || '';
  const isLocalNativeOrigin =
    proto === 'capacitor:' ||
    proto === 'ionic:' ||
    (proto === 'https:' && (host === 'localhost' || host === '127.0.0.1') && !port);
  const hasNativeBridge =
    Boolean(win.AMHNativeFiles) ||
    Boolean(win.AMHNativeSms) ||
    Boolean(win.Capacitor?.isNativePlatform?.()) ||
    Boolean(win.cordova) ||
    isLocalNativeOrigin ||
    /\bwv\b|Capacitor|Cordova/i.test(ua);
  return hasNativeBridge && (isMobileDevice() || isLocalNativeOrigin);
}

function sanitizeReadablePdfFilename(filename: string): string {
  const cleaned = (filename || `AMH-Document-${todayISO()}.pdf`)
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, '_')
    .trim();
  const withExt = cleaned.toLowerCase().endsWith('.pdf') ? cleaned : `${cleaned}.pdf`;
  return withExt.length > 96 ? `${withExt.slice(0, 92).replace(/_+$/, '')}.pdf` : withExt;
}

/**
 * Saves a PDF Blob reliably across Android APK WebView (via AMHNativeFiles.saveBase64File),
 * iOS Safari / mobile browsers, and desktop browsers.
 */
export async function savePdfDocumentToDevice(
  blob: Blob,
  blobUrl: string,
  filename: string
): Promise<'native' | 'share' | 'download'> {
  const safeFilename = sanitizeReadablePdfFilename(filename);
  const bridge = getAmhNativeFilesBridge();

  if (bridge?.saveBase64File) {
    try {
      const b64 = await blobToBase64(blob);
      if (b64) {
        // Try readable filename first (supported by updated NativeFileBridge), then ASCII-safe fallback
        if (bridge.saveBase64File(safeFilename, 'application/pdf', b64)) {
          return 'native';
        }
        const asciiName = getAsciiSafePdfFilename(safeFilename);
        if (asciiName !== safeFilename && bridge.saveBase64File(asciiName, 'application/pdf', b64)) {
          return 'native';
        }
      }
    } catch {
      // Fall through to share sheet / browser download
    }
  }

  // On embedded mobile WebView without native file bridge, <a download> is frequently ignored — use OS Share Sheet
  // On iOS Safari, Blob <a download> can also be unreliable — offer share sheet with fallback to anchor download
  const isIos = typeof navigator !== 'undefined' && /iPhone|iPad|iPod/i.test(navigator.userAgent || '');
  if (
    (isEmbeddedMobileWebView() || isIos) &&
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function'
  ) {
    try {
      const file = new File([blob], safeFilename, { type: 'application/pdf' });
      const canShareFiles =
        typeof navigator.canShare !== 'function' || navigator.canShare({ files: [file] });
      if (canShareFiles) {
        await navigator.share({ files: [file], title: safeFilename });
        return 'share';
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        return 'share';
      }
      // Fall through to standard anchor download
    }
  }

  const resolvedUrl = blobUrl || URL.createObjectURL(blob);
  const createdTemp = !blobUrl;
  const link = document.createElement('a');
  link.href = resolvedUrl;
  link.setAttribute('download', safeFilename);
  link.rel = 'noopener';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  // Long revoke window (60s) so mobile browsers never abort downloading multi-page PDFs
  window.setTimeout(() => {
    try {
      if (link.parentNode) link.parentNode.removeChild(link);
    } catch {
      // ignore
    }
    if (createdTemp) {
      try {
        URL.revokeObjectURL(resolvedUrl);
      } catch {
        // ignore
      }
    }
  }, 60_000);
  return 'download';
}

export function triggerPdfDownload(blobUrl: string, filename: string, blobOverride?: Blob): void {
  const safeFilename = sanitizeReadablePdfFilename(filename);

  if (blobOverride) {
    void savePdfDocumentToDevice(blobOverride, blobUrl, safeFilename);
    return;
  }

  if (blobUrl && (getAmhNativeFilesBridge()?.saveBase64File || isEmbeddedMobileWebView() || isMobileDevice())) {
    void fetch(blobUrl)
      .then((r) => r.blob())
      .then((b) => savePdfDocumentToDevice(b, blobUrl, safeFilename))
      .catch(() => {
        const link = document.createElement('a');
        link.href = blobUrl;
        link.setAttribute('download', safeFilename);
        link.rel = 'noopener';
        link.style.display = 'none';
        document.body.appendChild(link);
        link.click();
        window.setTimeout(() => {
          try {
            if (link.parentNode) link.parentNode.removeChild(link);
          } catch {
            // ignore
          }
        }, 60_000);
      });
    return;
  }

  const link = document.createElement('a');
  link.href = blobUrl;
  link.setAttribute('download', safeFilename);
  link.rel = 'noopener';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  window.setTimeout(() => {
    try {
      if (link.parentNode) link.parentNode.removeChild(link);
    } catch {
      // ignore
    }
  }, 60_000);
}

export function buildStatementWhatsAppMessage(
  payload: PdfStatementPayload,
  settings: WorkspaceSettings
): string {
  const currency = payload.currency || settings.baseCurrency;
  const activeSummaries = (payload.currencySummaries || []).filter(
    (s) =>
      Math.abs(s.openingBalance) > 0.009 ||
      Math.abs(s.totalDebit) > 0.009 ||
      Math.abs(s.totalCredit) > 0.009 ||
      Math.abs(s.closingBalance) > 0.009 ||
      (s.movementsCount || 0) > 0
  );

  const lines: string[] = [
    `*${payload.title}* | ${settings.companyName || 'AMH'}`,
    `${payload.fromDate || 'البداية'} ← ${payload.toDate || todayISO()} | الحركات: ${payload.rows.length}`,
  ];

  if (activeSummaries.length > 0) {
    for (const s of activeSummaries) {
      const absC = Math.abs(s.closingBalance);
      const statusText =
        s.closingBalance > 0
          ? `عليكم: ${formatMoney(absC, s.currency)}`
          : s.closingBalance < 0
          ? `لكم: ${formatMoney(absC, s.currency)}`
          : `متزن (${formatMoney(0, s.currency)})`;
      lines.push(
        `*${CURRENCY_NAMES[s.currency]}:* مدين ${formatMoney(s.totalDebit, s.currency)} | دائن ${formatMoney(s.totalCredit, s.currency)} | *${statusText}*`
      );
    }
  } else {
    const absClosing = Math.abs(payload.closingBalance);
    const remainingLabel =
      payload.closingBalance > 0
        ? `عليكم: ${formatMoney(absClosing, currency)}`
        : payload.closingBalance < 0
        ? `لكم: ${formatMoney(absClosing, currency)}`
        : `متزن (${formatMoney(0, currency)})`;
    lines.push(
      `مدين ${formatMoney(payload.totalDebit, currency)} | دائن ${formatMoney(payload.totalCredit, currency)} | *${remainingLabel}*`
    );
  }

  return lines.filter(Boolean).join('\n');
}

export function buildDetailedStatementWhatsAppMessage(
  payload: PdfStatementPayload,
  settings: WorkspaceSettings
): string {
  const currency = payload.currency || settings.baseCurrency;
  const activeSummaries = (payload.currencySummaries || []).filter(
    (s) =>
      Math.abs(s.openingBalance) > 0.009 ||
      Math.abs(s.totalDebit) > 0.009 ||
      Math.abs(s.totalCredit) > 0.009 ||
      Math.abs(s.closingBalance) > 0.009 ||
      (s.movementsCount || 0) > 0
  );

  const headerLines: string[] = [
    `*${payload.title}* | ${settings.companyName || 'AMH'}`,
    `الفترة: ${payload.fromDate || 'البداية'} ← ${payload.toDate || todayISO()}`,
  ];

  if (activeSummaries.length > 0) {
    for (const s of activeSummaries) {
      const absC = Math.abs(s.closingBalance);
      const statusText =
        s.closingBalance > 0.009
          ? `عليكم: ${formatMoney(absC, s.currency)}`
          : s.closingBalance < -0.009
          ? `لكم: ${formatMoney(absC, s.currency)}`
          : `متزن (${formatMoney(0, s.currency)})`;
      headerLines.push(
        `*${CURRENCY_NAMES[s.currency]}:* مدين ${formatMoney(s.totalDebit, s.currency)} | دائن ${formatMoney(s.totalCredit, s.currency)} | *${statusText}*`
      );
    }
  } else {
    const absClosing = Math.abs(payload.closingBalance);
    const remainingLabel =
      payload.closingBalance > 0.009
        ? `عليكم: ${formatMoney(absClosing, currency)}`
        : payload.closingBalance < -0.009
        ? `لكم: ${formatMoney(absClosing, currency)}`
        : `متزن (${formatMoney(0, currency)})`;
    headerLines.push(`*${remainingLabel}*`);
  }

  const rows = payload.rows || [];
  const movementBlocks: string[] = [];

  if (rows.length > 0) {
    movementBlocks.push(`*الحركات (${rows.length}):*`);
    rows.forEach((row, idx) => {
      const cur = row.currency || currency;
      const amtStr =
        row.debit > 0.009
          ? `+${formatMoney(row.debit, cur)}`
          : row.credit > 0.009
          ? `-${formatMoney(row.credit, cur)}`
          : `0`;
      const balDir =
        row.runningBalance > 0.009
          ? 'عليه'
          : row.runningBalance < -0.009
          ? 'له'
          : 'متزن';
      const descPart = row.description ? ` — ${row.description}` : '';
      movementBlocks.push(
        `${idx + 1}. ${row.docTypeLabel}${row.docNo ? ` #${row.docNo}` : ''} (${row.date || '—'}) ${amtStr} | رصيد: *${formatMoney(Math.abs(row.runningBalance), cur)}* (${balDir})${descPart}`
      );
    });
  } else {
    movementBlocks.push(`لا توجد حركات في الفترة المحددة.`);
  }

  const MAX_LEN = 3400;
  const headerStr = headerLines.join('\n');
  let bodyStr = '';
  let omittedCount = 0;

  for (let i = 0; i < movementBlocks.length; i++) {
    const candidate = bodyStr ? `${bodyStr}\n${movementBlocks[i]}` : movementBlocks[i];
    if (headerStr.length + candidate.length + 70 > MAX_LEN) {
      omittedCount = Math.max(0, rows.length - Math.max(0, i - 1));
      break;
    }
    bodyStr = candidate;
  }

  if (omittedCount > 0) {
    bodyStr += `\n... (+${omittedCount} حركة في PDF)`;
  }

  return [headerStr, bodyStr].filter(Boolean).join('\n');
}

export async function dispatchStatementPdfToWhatsApp(
  payload: PdfStatementPayload,
  settings: WorkspaceSettings,
  targetPhone?: string,
  options?: { customMessage?: string; caption?: string; skipBackground?: boolean }
): Promise<{
  method:
    | 'background_pdf'
    | 'background_failed'
    | 'native_share'
    | 'download_and_whatsapp'
    | 'cancelled';
  saveChannel?: 'native' | 'share' | 'download';
  filename: string;
  whatsappUrl: string;
  phone?: string;
  error?: string;
}> {
  const { file, blobUrl, filename, pageCount } = await generateAccountStatementPdfFile(
    payload,
    settings
  );
  const countryCode = settings.whatsappCountryCode || '967';
  const message = options?.customMessage || buildStatementWhatsAppMessage(payload, settings);
  const phone =
    targetPhone || payload.phone || settings.whatsappFallbackPhone || settings.companyPhone || '';
  const whatsappUrl = buildWhatsAppUrl(phone, message, countryCode);
  const digitsOnly = String(phone || '').replace(/\D+/g, '');

  // 1. Always attempt automatic background PDF sending FIRST whenever a WhatsApp session exists
  if (!options?.skipBackground && digitsOnly.length >= 7) {
    let waStatus = getCachedBackgroundWaStatus();
    if (!waStatus.connected) {
      waStatus = await fetchBackgroundWaStatus();
    }
    if (waStatus.connected || waStatus.hasSavedSession) {
      const caption =
        options?.caption ||
        `📄 كشف حساب (${payload.accountName}) — ${pageCount} صفحة\n${message}`.slice(
          0,
          3400
        );
      const docRes = await sendBackgroundWaDocument(phone, file, filename, caption, countryCode);
      if (docRes.ok) {
        URL.revokeObjectURL(blobUrl);
        return {
          method: 'background_pdf',
          filename: docRes.fileName || filename,
          whatsappUrl,
          phone: docRes.phone,
        };
      }
      // If strict background mode is enabled, NEVER silently fall back to text-only wa.me
      if (getStrictBackgroundWaOnly()) {
        URL.revokeObjectURL(blobUrl);
        requestExpandBackgroundWaPanel();
        return {
          method: 'background_failed',
          filename,
          whatsappUrl,
          phone: docRes.phone,
          error: docRes.error || 'تعذر إرسال ملف PDF تلقائياً عبر واتساب بالخلفية.',
        };
      }
    } else if (getStrictBackgroundWaOnly()) {
      URL.revokeObjectURL(blobUrl);
      requestExpandBackgroundWaPanel();
      return {
        method: 'background_failed',
        filename,
        whatsappUrl,
        error:
          'واتساب بالخلفية غير مرتبط حالياً — اربط رقمك مرة واحدة فقط (برمز 8 أرقام أو QR) لإرسال ملف PDF تلقائياً بدلاً من النص.',
      };
    }
  }

  // Copy summary message silently for easy paste (only when falling back to manual share/download)
  if (typeof navigator !== 'undefined' && navigator.clipboard) {
    void navigator.clipboard.writeText(message).catch(() => {});
  }

  // On Android APK / mobile browsers supporting Web Share API with PDF files: share file directly!
  if (
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    typeof navigator.canShare === 'function' &&
    navigator.canShare({ files: [file] })
  ) {
    try {
      await navigator.share({
        title: payload.title,
        text: message,
        files: [file],
      });
      setTimeout(() => URL.revokeObjectURL(blobUrl), 30000);
      return { method: 'native_share', filename, whatsappUrl };
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        setTimeout(() => URL.revokeObjectURL(blobUrl), 15000);
        return { method: 'cancelled', filename, whatsappUrl };
      }
      // Retry files-only share (fixes Android WhatsApp rejecting combined text + PDF file)
      try {
        await navigator.share({ files: [file] });
        setTimeout(() => URL.revokeObjectURL(blobUrl), 30000);
        return { method: 'native_share', filename, whatsappUrl };
      } catch (retryErr) {
        if (retryErr instanceof Error && retryErr.name === 'AbortError') {
          setTimeout(() => URL.revokeObjectURL(blobUrl), 15000);
          return { method: 'cancelled', filename, whatsappUrl };
        }
      }
    }
  }

  // Save PDF reliably (uses Android APK native Downloads/AMH bridge when present) & open WhatsApp chat
  const saveChannel = await savePdfDocumentToDevice(file, blobUrl, filename);
  setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);

  return { method: 'download_and_whatsapp', saveChannel, filename, whatsappUrl };
}
