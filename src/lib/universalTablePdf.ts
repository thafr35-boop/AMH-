import { DEFAULT_BRAND_LOGO_URL } from '../components/BrandLogo';
import { todayISO, WorkspaceSettings } from '../types/amh';
import {
  buildPdfFromJpegPages,
  canvasToJpegBytes,
  loadImage,
  savePdfDocumentToDevice,
  truncateText,
} from './statementPdf';

export interface UniversalPdfColumn {
  label: string;
  /** Relative weight (default 1). Wider columns receive proportionally more horizontal width. */
  width?: number;
  align?: 'right' | 'center' | 'left';
  mono?: boolean;
  tone?: 'default' | 'debit' | 'credit' | 'bold' | 'muted';
}

export interface UniversalPdfSummaryCard {
  label: string;
  value: string;
  tone?: 'neutral' | 'positive' | 'negative' | 'gold' | 'info';
}

export interface UniversalTablePdfPayload {
  /** Report title shown prominently in the header */
  title: string;
  /** Optional subtitle / filter description */
  subtitle?: string;
  /** Suggested filename (without or with .pdf) */
  filename: string;
  /** Optional period / metadata key-value pairs */
  meta?: { label: string; value: string }[];
  /** Optional KPI cards strip below header */
  summaryCards?: UniversalPdfSummaryCard[];
  /** Column definitions in RTL visual order (index 0 appears on the far RIGHT) */
  columns: UniversalPdfColumn[];
  /** Table rows (each cell corresponds to columns[i]) */
  rows: (string | number)[][];
  /** Optional totals row pinned at the bottom of the table */
  totalsRow?: (string | number)[];
  /** Optional footer disclaimer / note */
  footerNote?: string;
  /** Orientation: portrait A4 (default) or landscape A4 for wide tables */
  orientation?: 'portrait' | 'landscape';
  /** Hard page cap to protect mobile WebView memory (default 45) */
  maxPages?: number;
}

export interface GeneratedUniversalPdf {
  blob: Blob;
  blobUrl: string;
  file: File;
  filename: string;
  pageCount: number;
  truncatedRows: number;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function releaseCanvas(canvas: HTMLCanvasElement): void {
  try {
    canvas.width = 0;
    canvas.height = 0;
  } catch {
    // ignore
  }
}

/**
 * Generates a crisp, multi-page A4 Arabic RTL PDF from any tabular report using
 * Canvas -> JPEG -> PDF 1.4 (100% offline, zero external fonts/CDNs, works on PC & Android APKs).
 */
export async function generateTableReportPdfFile(
  payload: UniversalTablePdfPayload,
  settings: WorkspaceSettings
): Promise<GeneratedUniversalPdf> {
  const isLandscape = payload.orientation === 'landscape' || payload.columns.length >= 9;
  const W = isLandscape ? 1754 : 1240;
  const H = isLandscape ? 1240 : 1754;
  const PAD = 42;
  const CONTENT_W = W - PAD * 2;
  const BOTTOM_SAFE_Y = H - PAD - 38;
  const MAX_PAGES = Math.max(1, Math.min(60, payload.maxPages ?? 45));
  const FONT = '"Cairo", "Tajawal", "Segoe UI", Tahoma, Arial, sans-serif';
  const MONO = '"JetBrains Mono", "Cairo", Consolas, monospace';

  const accent = settings.invoiceAccentColor || '#0F4C81';
  const gold = '#B48318';
  const companyName = settings.companyName?.trim() || 'AMH للمحاسبة والإلكترونيات';
  const companyAddr = settings.companyAddress?.trim() || '';
  const companyPhone = settings.companyPhone?.trim() || '';
  const printDate = todayISO();

  const safeFilename = (payload.filename || `AMH-Report-${printDate}.pdf`)
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, '_')
    .trim();
  const finalFilename = safeFilename.toLowerCase().endsWith('.pdf')
    ? safeFilename
    : `${safeFilename}.pdf`;

  const logoSrc = settings.companyLogo?.trim() || DEFAULT_BRAND_LOGO_URL;
  const logoImg = await loadImage(logoSrc, 2500);

  // Compute RTL column geometry (index 0 = rightmost)
  const weights = payload.columns.map((c) => Math.max(0.4, c.width ?? 1));
  const totalWeight = weights.reduce((s, w) => s + w, 0) || 1;
  const colRects: { x: number; w: number; col: UniversalPdfColumn }[] = [];
  let cursorRight = W - PAD;
  for (let i = 0; i < payload.columns.length; i++) {
    const colW = (weights[i] / totalWeight) * CONTENT_W;
    cursorRight -= colW;
    colRects.push({ x: cursorRight, w: colW, col: payload.columns[i] });
  }

  const HEADER_ROW_H = 38;
  const DATA_ROW_H = isLandscape ? 30 : 32;
  const TOTAL_ROW_H = 36;

  const drawPageFooter = (ctx: CanvasRenderingContext2D, pageNum: number, totalPages?: number) => {
    ctx.save();
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(PAD, H - PAD - 28);
    ctx.lineTo(W - PAD, H - PAD - 28);
    ctx.stroke();

    ctx.fillStyle = '#475569';
    ctx.font = `600 13px ${FONT}`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    const note = payload.footerNote?.trim() || `${companyName} — تقرير صادر بتاريخ ${printDate}`;
    ctx.fillText(truncateText(ctx, note, CONTENT_W - 220), W - PAD, H - PAD - 10);

    ctx.textAlign = 'left';
    ctx.font = `700 13px ${FONT}`;
    const pageLabel = totalPages ? `صفحة ${pageNum} من ${totalPages}` : `صفحة ${pageNum}`;
    ctx.fillText(`${pageLabel} | AMH ERP`, PAD, H - PAD - 10);
    ctx.restore();
  };

  const drawTableHeader = (ctx: CanvasRenderingContext2D, y: number): number => {
    ctx.save();
    ctx.fillStyle = '#0f172a';
    drawRoundedRect(ctx, PAD, y, CONTENT_W, HEADER_ROW_H, 5);
    ctx.fill();

    // Subtle gold bottom accent under header
    ctx.fillStyle = '#d9b23b';
    ctx.fillRect(PAD, y + HEADER_ROW_H - 3, CONTENT_W, 3);

    ctx.fillStyle = '#f8fafc';
    ctx.font = `700 ${isLandscape ? 13 : 14}px ${FONT}`;
    ctx.textBaseline = 'middle';

    colRects.forEach(({ x, w, col }, idx) => {
      if (idx > 0) {
        ctx.strokeStyle = 'rgba(255,255,255,0.14)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x + w, y + 6);
        ctx.lineTo(x + w, y + HEADER_ROW_H - 6);
        ctx.stroke();
      }
      const align = col.align || 'right';
      ctx.textAlign = align;
      const textX = align === 'right' ? x + w - 8 : align === 'left' ? x + 8 : x + w / 2;
      ctx.fillText(truncateText(ctx, col.label, w - 14), textX, y + HEADER_ROW_H / 2 - 1);
    });
    ctx.restore();
    return y + HEADER_ROW_H;
  };

  const drawRow = (
    ctx: CanvasRenderingContext2D,
    y: number,
    cells: (string | number)[],
    rowH: number,
    options: { alt?: boolean; isTotal?: boolean } = {}
  ): number => {
    ctx.save();
    if (options.isTotal) {
      ctx.fillStyle = '#fef9c3';
      ctx.fillRect(PAD, y, CONTENT_W, rowH);
      ctx.strokeStyle = gold;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(PAD, y);
      ctx.lineTo(W - PAD, y);
      ctx.moveTo(PAD, y + rowH);
      ctx.lineTo(W - PAD, y + rowH);
      ctx.stroke();
    } else {
      ctx.fillStyle = options.alt ? '#f8fafc' : '#ffffff';
      ctx.fillRect(PAD, y, CONTENT_W, rowH);
      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(PAD, y + rowH);
      ctx.lineTo(W - PAD, y + rowH);
      ctx.stroke();
    }

    ctx.textBaseline = 'middle';
    colRects.forEach(({ x, w, col }, idx) => {
      if (idx > 0) {
        ctx.strokeStyle = options.isTotal ? 'rgba(180,131,24,0.28)' : '#e2e8f0';
        ctx.lineWidth = 0.7;
        ctx.beginPath();
        ctx.moveTo(x + w, y);
        ctx.lineTo(x + w, y + rowH);
        ctx.stroke();
      }
      const raw = cells[idx];
      const text = raw === undefined || raw === null ? '' : String(raw);
      const isMono = Boolean(col.mono);
      ctx.font = `${options.isTotal || col.tone === 'bold' ? '700' : '500'} ${
        isLandscape ? (options.isTotal ? 12.5 : 11.5) : options.isTotal ? 13 : 12
      }px ${isMono ? MONO : FONT}`;

      if (options.isTotal) {
        ctx.fillStyle = '#0f172a';
      } else if (col.tone === 'debit') {
        ctx.fillStyle = '#0369a1';
      } else if (col.tone === 'credit') {
        ctx.fillStyle = '#047857';
      } else if (col.tone === 'muted') {
        ctx.fillStyle = '#64748b';
      } else {
        ctx.fillStyle = '#1e293b';
      }

      const align = col.align || 'right';
      ctx.textAlign = align;
      const textX = align === 'right' ? x + w - 7 : align === 'left' ? x + 7 : x + w / 2;
      ctx.fillText(truncateText(ctx, text, w - 12), textX, y + rowH / 2);
    });

    // Outer borders
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.moveTo(PAD, y);
    ctx.lineTo(PAD, y + rowH);
    ctx.moveTo(W - PAD, y);
    ctx.lineTo(W - PAD, y + rowH);
    ctx.stroke();

    ctx.restore();
    return y + rowH;
  };

  const makePageCanvas = (): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D } => {
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('تعذر إنشاء مساحة رسم PDF');
    ctx.direction = 'rtl';
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, W, H);
    return { canvas, ctx };
  };

  const jpegPages: { bytes: Uint8Array; width: number; height: number }[] = [];
  const rawCanvases: HTMLCanvasElement[] = [];

  // First page header
  let { canvas, ctx } = makePageCanvas();
  rawCanvases.push(canvas);
  let y = PAD;

  // Top gold/accent bar
  ctx.fillStyle = accent;
  drawRoundedRect(ctx, PAD, y, CONTENT_W, 8, 4);
  ctx.fill();
  y += 18;

  // Header brand block (Right: Logo + Company, Center: Report Title, Left: Meta table)
  const headerH = 92;
  ctx.save();
  ctx.fillStyle = '#f8fafc';
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1.2;
  drawRoundedRect(ctx, PAD, y, CONTENT_W, headerH, 10);
  ctx.fill();
  ctx.stroke();

  let rightTextX = W - PAD - 16;
  if (logoImg) {
    const logoSize = 64;
    ctx.drawImage(logoImg, W - PAD - 14 - logoSize, y + (headerH - logoSize) / 2, logoSize, logoSize);
    rightTextX = W - PAD - 14 - logoSize - 12;
  }

  ctx.textAlign = 'right';
  ctx.textBaseline = 'top';
  ctx.fillStyle = '#0f172a';
  ctx.font = `800 20px ${FONT}`;
  ctx.fillText(truncateText(ctx, companyName, CONTENT_W * 0.34), rightTextX, y + 18);
  ctx.fillStyle = '#475569';
  ctx.font = `500 12.5px ${FONT}`;
  if (companyAddr) {
    ctx.fillText(truncateText(ctx, companyAddr, CONTENT_W * 0.34), rightTextX, y + 46);
  }
  if (companyPhone) {
    ctx.fillText(truncateText(ctx, `هاتف: ${companyPhone}`, CONTENT_W * 0.34), rightTextX, y + 66);
  }

  // Center report title pill
  const centerW = Math.min(440, CONTENT_W * 0.36);
  const centerX = W / 2 - centerW / 2;
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = accent;
  ctx.lineWidth = 1.5;
  drawRoundedRect(ctx, centerX, y + 14, centerW, 64, 8);
  ctx.fill();
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = accent;
  ctx.font = `800 19px ${FONT}`;
  ctx.fillText(truncateText(ctx, payload.title, centerW - 18), W / 2, y + (payload.subtitle ? 36 : 46));
  if (payload.subtitle) {
    ctx.fillStyle = '#475569';
    ctx.font = `600 12px ${FONT}`;
    ctx.fillText(truncateText(ctx, payload.subtitle, centerW - 18), W / 2, y + 60);
  }

  // Left meta box
  const metaList = (payload.meta && payload.meta.length > 0
    ? payload.meta
    : [{ label: 'تاريخ الطباعة', value: printDate }, { label: 'عدد السجلات', value: String(payload.rows.length) }]
  ).slice(0, 4);
  const metaW = Math.min(250, CONTENT_W * 0.24);
  const metaX = PAD + 14;
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1;
  drawRoundedRect(ctx, metaX, y + 12, metaW, headerH - 24, 6);
  ctx.fill();
  ctx.stroke();
  const metaRowH = (headerH - 24) / Math.max(1, metaList.length);
  metaList.forEach((m, i) => {
    const my = y + 12 + i * metaRowH + metaRowH / 2;
    ctx.fillStyle = '#64748b';
    ctx.font = `600 11px ${FONT}`;
    ctx.textAlign = 'right';
    ctx.fillText(truncateText(ctx, m.label, metaW * 0.44), metaX + metaW - 8, my);
    ctx.fillStyle = '#0f172a';
    ctx.font = `700 11.5px ${FONT}`;
    ctx.textAlign = 'left';
    ctx.fillText(truncateText(ctx, m.value, metaW * 0.52), metaX + 8, my);
  });
  ctx.restore();
  y += headerH + 14;

  // Optional KPI summary cards
  const cards = (payload.summaryCards || []).filter((c) => c.label || c.value);
  if (cards.length > 0) {
    const cols = Math.min(cards.length, isLandscape ? 5 : 4);
    const gap = 10;
    const cardW = (CONTENT_W - gap * (cols - 1)) / cols;
    const cardH = 56;
    const rowsCount = Math.ceil(cards.length / cols);
    for (let r = 0; r < rowsCount; r++) {
      const slice = cards.slice(r * cols, (r + 1) * cols);
      slice.forEach((card, i) => {
        const cx = W - PAD - (i + 1) * cardW - i * gap;
        let bg = '#f8fafc';
        let border = '#cbd5e1';
        let valColor = '#0f172a';
        if (card.tone === 'positive') {
          bg = '#ecfdf5';
          border = '#6ee7b7';
          valColor = '#047857';
        } else if (card.tone === 'negative') {
          bg = '#fef2f2';
          border = '#fca5a5';
          valColor = '#b91c1c';
        } else if (card.tone === 'gold') {
          bg = '#fefce8';
          border = '#fde047';
          valColor = '#854d0e';
        } else if (card.tone === 'info') {
          bg = '#f0f9ff';
          border = '#7dd3fc';
          valColor = '#0369a1';
        }
        ctx.save();
        ctx.fillStyle = bg;
        ctx.strokeStyle = border;
        ctx.lineWidth = 1.2;
        drawRoundedRect(ctx, cx, y, cardW, cardH, 8);
        ctx.fill();
        ctx.stroke();

        ctx.textAlign = 'right';
        ctx.textBaseline = 'top';
        ctx.fillStyle = '#475569';
        ctx.font = `600 11.5px ${FONT}`;
        ctx.fillText(truncateText(ctx, card.label, cardW - 20), cx + cardW - 10, y + 9);

        ctx.fillStyle = valColor;
        ctx.font = `800 15px ${FONT}`;
        ctx.fillText(truncateText(ctx, card.value, cardW - 20), cx + cardW - 10, y + 30);
        ctx.restore();
      });
      y += cardH + 10;
    }
    y += 4;
  }

  // Table header
  y = drawTableHeader(ctx, y);

  let pageNumber = 1;
  let truncatedRows = 0;

  if (payload.rows.length === 0) {
    ctx.save();
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(PAD, y, CONTENT_W, 72);
    ctx.strokeStyle = '#cbd5e1';
    ctx.strokeRect(PAD, y, CONTENT_W, 72);
    ctx.fillStyle = '#64748b';
    ctx.font = `700 15px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('لا توجد بيانات مطابقة للفلاتر المحددة في هذا التقرير.', W / 2, y + 36);
    ctx.restore();
    y += 72;
  } else {
    for (let i = 0; i < payload.rows.length; i++) {
      if (y + DATA_ROW_H > BOTTOM_SAFE_Y) {
        if (pageNumber >= MAX_PAGES) {
          truncatedRows = payload.rows.length - i;
          break;
        }
        // Start next page
        pageNumber += 1;
        const next = makePageCanvas();
        canvas = next.canvas;
        ctx = next.ctx;
        rawCanvases.push(canvas);
        y = PAD;
        ctx.save();
        ctx.fillStyle = accent;
        ctx.fillRect(PAD, y, CONTENT_W, 5);
        y += 14;
        ctx.fillStyle = '#0f172a';
        ctx.font = `700 14px ${FONT}`;
        ctx.textAlign = 'right';
        ctx.textBaseline = 'top';
        ctx.fillText(truncateText(ctx, `تابع: ${payload.title}`, CONTENT_W - 160), W - PAD, y);
        ctx.fillStyle = '#64748b';
        ctx.textAlign = 'left';
        ctx.font = `600 12.5px ${FONT}`;
        ctx.fillText(printDate, PAD, y);
        ctx.restore();
        y += 28;
        y = drawTableHeader(ctx, y);
      }
      y = drawRow(ctx, y, payload.rows[i], DATA_ROW_H, { alt: i % 2 === 1 });
    }
  }

  // Optional totals row
  if (payload.totalsRow && truncatedRows === 0) {
    if (y + TOTAL_ROW_H > BOTTOM_SAFE_Y && pageNumber < MAX_PAGES) {
      pageNumber += 1;
      const next = makePageCanvas();
      canvas = next.canvas;
      ctx = next.ctx;
      rawCanvases.push(canvas);
      y = PAD;
      y = drawTableHeader(ctx, y);
    }
    y = drawRow(ctx, y, payload.totalsRow, TOTAL_ROW_H, { isTotal: true });
  }

  if (truncatedRows > 0) {
    ctx.save();
    ctx.fillStyle = '#fef3c7';
    ctx.strokeStyle = '#f59e0b';
    ctx.fillRect(PAD, y + 6, CONTENT_W, 30);
    ctx.strokeRect(PAD, y + 6, CONTENT_W, 30);
    ctx.fillStyle = '#92400e';
    ctx.font = `700 12.5px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      `ملاحظة: تم عرض أول ${MAX_PAGES} صفحة لحماية ذاكرة الجهاز (تبقى ${truncatedRows} سجل — استخدم الفلاتر لتضييق النطاق).`,
      W / 2,
      y + 21
    );
    ctx.restore();
  }

  // Stamp page numbers ("صفحة X من Y") and encode sequentially while immediately freeing canvas memory
  const totalPages = rawCanvases.length;
  for (let p = 0; p < totalPages; p++) {
    const pCanvas = rawCanvases[p];
    const pCtx = pCanvas.getContext('2d');
    if (pCtx) {
      drawPageFooter(pCtx, p + 1, totalPages);
    }
    const bytes = await canvasToJpegBytes(pCanvas, 0.88);
    jpegPages.push({ bytes, width: pCanvas.width, height: pCanvas.height });
    releaseCanvas(pCanvas);
  }

  const blob = buildPdfFromJpegPages(jpegPages);
  const blobUrl = URL.createObjectURL(blob);
  const file = new File([blob], finalFilename, { type: 'application/pdf' });

  return {
    blob,
    blobUrl,
    file,
    filename: finalFilename,
    pageCount: totalPages,
    truncatedRows,
  };
}

/**
 * Convenience one-shot helper: builds a crisp Arabic RTL A4 PDF and reliably saves it
 * across Desktop browsers, Mobile Chrome / iOS Safari, and Android APK WebViews.
 */
export async function downloadTableReportPdf(
  payload: UniversalTablePdfPayload,
  settings: WorkspaceSettings
): Promise<{ channel: 'native' | 'share' | 'download'; filename: string; pageCount: number }> {
  const generated = await generateTableReportPdfFile(payload, settings);
  const channel = await savePdfDocumentToDevice(
    generated.file,
    generated.blobUrl,
    generated.filename
  );
  window.setTimeout(() => {
    try {
      URL.revokeObjectURL(generated.blobUrl);
    } catch {
      // ignore
    }
  }, 60_000);
  return {
    channel,
    filename: generated.filename,
    pageCount: generated.pageCount,
  };
}
