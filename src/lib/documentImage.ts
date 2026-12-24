import { DEFAULT_BRAND_LOGO_URL } from '../components/BrandLogo';
import { amountToArabicWords } from './arabicTafqeet';
import { formatInvoiceRemainingAccountBalanceLabel } from './multiCurrencyStatement';
import { computePreviousAndCurrentBalanceForInvoice } from '../utils/balanceEngine';
import {
  buildPdfFromJpegPages,
  savePdfDocumentToDevice,
  triggerPdfDownload,
} from './statementPdf';
import {
  CASHBOX_LABELS,
  convertToBase,
  CURRENCY_NAMES,
  formatMoney,
  INVOICE_TYPE_LABELS,
  Invoice,
  InvoiceTemplateStyle,
  Party,
  PAYMENT_METHOD_LABELS,
  REPAIR_STATUS_LABELS,
  RepairCard,
  VOUCHER_TYPE_LABELS,
  Voucher,
  WAREHOUSE_LABELS,
  WorkspaceSettings,
} from '../types/amh';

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

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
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

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines = 8
): string[] {
  const cleaned = String(text || '').trim();
  if (!cleaned) return [];
  const paragraphs = cleaned.split(/\n+/);
  const lines: string[] = [];

  for (const para of paragraphs) {
    const words = para.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) continue;
    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
      } else {
        if (current) {
          lines.push(current);
          if (lines.length >= maxLines) break;
        }
        // Handle single oversized token (e.g., long serial/code) cleanly
        if (ctx.measureText(word).width > maxWidth) {
          let part = '';
          for (const ch of word) {
            if (ctx.measureText(part + ch).width <= maxWidth) {
              part += ch;
            } else {
              if (part) {
                lines.push(part);
                if (lines.length >= maxLines) break;
              }
              part = ch;
            }
          }
          current = part;
        } else {
          current = word;
        }
      }
      if (lines.length >= maxLines) break;
    }
    if (lines.length >= maxLines) break;
    if (current) {
      lines.push(current);
      if (lines.length >= maxLines) break;
    }
  }

  return lines.slice(0, maxLines);
}

async function drawDocumentHeader(
  ctx: CanvasRenderingContext2D,
  width: number,
  pad: number,
  settings: WorkspaceSettings,
  docTypeLabel: string,
  docNumber: string,
  docDate: string
): Promise<number> {
  const accent = settings.invoiceAccentColor || '#0369A1';
  const logoSrc = settings.companyLogo?.trim() || DEFAULT_BRAND_LOGO_URL;
  const logoImg = await loadImage(logoSrc);

  // Top accent bar
  ctx.fillStyle = accent;
  ctx.fillRect(0, 0, width, 10);

  const topY = 34;
  const logoSize = 82;
  const logoX = width - pad - logoSize;

  // Draw visual logo box on the right (RTL start)
  ctx.save();
  drawRoundedRect(ctx, logoX, topY, logoSize, logoSize, 12);
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.clip();
  if (logoImg) {
    const scale = Math.min((logoSize - 8) / logoImg.width, (logoSize - 8) / logoImg.height);
    const dw = logoImg.width * scale;
    const dh = logoImg.height * scale;
    ctx.drawImage(logoImg, logoX + (logoSize - dw) / 2, topY + (logoSize - dh) / 2, dw, dh);
  } else {
    ctx.fillStyle = accent;
    ctx.fillRect(logoX, topY, logoSize, logoSize);
    ctx.fillStyle = '#FFFFFF';
    ctx.font = 'bold 26px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('AMH', logoX + logoSize / 2, topY + logoSize / 2);
  }
  ctx.restore();

  // Company Text Info beside the visual logo
  const textRightX = logoX - 18;
  ctx.direction = 'rtl';
  ctx.textAlign = 'right';
  ctx.textBaseline = 'top';

  ctx.fillStyle = accent;
  ctx.font = 'bold 26px "Cairo", "Tajawal", system-ui, sans-serif';
  ctx.fillText(truncateText(ctx, settings.companyName || 'AMH للمحاسبة', 460), textRightX, topY + 2);

  let infoY = topY + 38;
  ctx.fillStyle = '#475569';
  ctx.font = '14px "Cairo", "Tajawal", system-ui, sans-serif';
  if (settings.invoiceHeaderNote) {
    ctx.fillText(truncateText(ctx, settings.invoiceHeaderNote, 460), textRightX, infoY);
    infoY += 22;
  }
  const contactLine = [settings.companyAddress, settings.companyPhone].filter(Boolean).join(' · ');
  if (contactLine) {
    ctx.fillStyle = '#64748B';
    ctx.fillText(truncateText(ctx, contactLine, 460), textRightX, infoY);
    infoY += 20;
  }

  // Document Type & Number badge on the left
  ctx.textAlign = 'left';
  ctx.fillStyle = '#0F172A';
  ctx.font = 'bold 21px "Cairo", "Tajawal", system-ui, sans-serif';
  ctx.fillText(docTypeLabel, pad, topY + 6);

  ctx.fillStyle = accent;
  ctx.font = 'bold 17px monospace, sans-serif';
  ctx.fillText(docNumber, pad, topY + 38);

  ctx.fillStyle = '#64748B';
  ctx.font = '14px monospace, sans-serif';
  ctx.fillText(docDate, pad, topY + 64);

  const dividerY = Math.max(topY + logoSize + 20, infoY + 14);
  ctx.strokeStyle = accent;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(pad, dividerY);
  ctx.lineTo(width - pad, dividerY);
  ctx.stroke();

  return dividerY + 22;
}

function drawFooter(
  ctx: CanvasRenderingContext2D,
  width: number,
  pad: number,
  y: number,
  settings: WorkspaceSettings
) {
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(pad, y);
  ctx.lineTo(width - pad, y);
  ctx.stroke();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillStyle = '#475569';
  ctx.font = '13px "Cairo", "Tajawal", system-ui, sans-serif';
  if (settings.invoiceFooterNote) {
    ctx.fillText(truncateText(ctx, settings.invoiceFooterNote, width - pad * 2), width / 2, y + 14);
  }
  const bottomMeta = [settings.companyName, settings.companyPhone].filter(Boolean).join('  |  ');
  ctx.fillStyle = '#64748B';
  ctx.font = '12px "Cairo", "Tajawal", system-ui, sans-serif';
  ctx.fillText(bottomMeta, width / 2, y + 38);
}

export interface InvoiceImageContext {
  parties?: Party[];
  invoices?: Invoice[];
  vouchers?: Voucher[];
  previousBalanceText?: string;
  currentBalanceText?: string;
  remainingAccountBalanceText?: string;
}

export async function renderInvoiceToPng(
  invoice: Invoice,
  settings: WorkspaceSettings,
  templateOverride?: InvoiceTemplateStyle,
  context?: InvoiceImageContext
): Promise<string> {
  const activeTemplate =
    templateOverride || invoice.templateStyle || settings.invoiceTemplate || 'crystal';
  const width = 960;
  const pad = 34;
  // Render ALL invoice items cleanly with zero item cutoff ("الصوره كامله")
  const items = invoice.items;
  const subtotal = invoice.subtotal ?? invoice.total;
  const discount = invoice.discount ?? 0;
  const tax = invoice.tax ?? 0;
  const taxRate = invoice.taxRate ?? settings.taxRate;
  const fxRate = invoice.exchangeRate && invoice.exchangeRate > 0 ? invoice.exchangeRate : 1;
  const isForeign = invoice.currency !== settings.baseCurrency;
  const totalQty = invoice.items.reduce((sum, it) => sum + (Number(it.qty) || 0), 0);
  const accent = settings.invoiceAccentColor || '#0369A1';

  const contextParties = context?.parties || [];
  const contextInvoices = context?.invoices || [];
  const contextVouchers = context?.vouchers || [];
  const txBalanceSnap =
    contextParties.length > 0
      ? computePreviousAndCurrentBalanceForInvoice(
          invoice,
          contextParties,
          contextInvoices,
          contextVouchers,
          settings
        )
      : null;
  const remainingAccountLabel =
    context?.remainingAccountBalanceText ||
    (contextParties.length > 0
      ? formatInvoiceRemainingAccountBalanceLabel(
          invoice,
          contextParties,
          contextInvoices,
          contextVouchers,
          settings
        )
      : '');

  // Helper canvas strictly for accurate multi-line Arabic/RTL measurement before allocating full image height
  const measureCanvas = document.createElement('canvas');
  const mctx = measureCanvas.getContext('2d');

  if (activeTemplate === 'crystal') {
    const barW = width - pad * 2;
    const colWidths = [42, 102, barW - (42 + 102 + 72 + 132 + 138), 72, 132, 138];
    const nameMaxW = colWidths[2] - 18;

    const preparedRows = items.map((it) => {
      const subLines: { text: string; kind: 'note' | 'imei' }[] = [];
      if (it.note && it.note.trim()) {
        subLines.push({ text: `ملاحظة: ${it.note.trim()}`, kind: 'note' });
      }
      if (settings.showImeiOnInvoice !== false && it.imei) {
        subLines.push({ text: `IMEI / SN: ${it.imei}`, kind: 'imei' });
      }
      let nameLines = [it.name];
      if (mctx) {
        mctx.font = 'bold 12px "Cairo", "Tajawal", system-ui, sans-serif';
        nameLines = wrapTextLines(mctx, it.name, nameMaxW, 4);
      }
      const rowH = Math.max(
        38,
        14 + Math.max(1, nameLines.length) * 18 + subLines.length * 16
      );
      return { it, nameLines, subLines, rowH };
    });

    const totalItemsH = preparedRows.reduce((s, r) => s + r.rowH, 0);

    const totalsW = 356;
    const rightColW = width - pad - (pad + totalsW + 18);
    const arabicWords = amountToArabicWords(invoice.total, invoice.currency);
    let tafqeetLines = [arabicWords];
    let invoiceNotesLines: string[] = [];
    let footerNoteLines: string[] = [];
    if (mctx) {
      mctx.font = 'bold 13px "Cairo", "Tajawal", system-ui, sans-serif';
      tafqeetLines = wrapTextLines(mctx, arabicWords, rightColW - 22, 4);
      if (invoice.notes) {
        mctx.font = 'bold 12px "Cairo", "Tajawal", system-ui, sans-serif';
        invoiceNotesLines = wrapTextLines(mctx, `ملاحظات الفاتورة: ${invoice.notes}`, rightColW - 20, 6);
      }
      if (settings.invoiceFooterNote) {
        mctx.font = '11px "Cairo", "Tajawal", system-ui, sans-serif';
        footerNoteLines = wrapTextLines(mctx, settings.invoiceFooterNote, rightColW - 20, 4);
      }
    }

    const summaryRows: { label: string; value: string; highlight?: boolean; color?: string }[] = [
      { label: 'الإجمالي قبل الخصم', value: formatMoney(subtotal, invoice.currency) },
      {
        label: 'الخصم الممنوح',
        value: discount > 0 ? `-${formatMoney(discount, invoice.currency)}` : '0',
        color: '#B45309',
      },
    ];
    if (settings.showTaxOnInvoice !== false && tax > 0) {
      summaryRows.push({ label: `الضريبة (${taxRate}%)`, value: formatMoney(tax, invoice.currency) });
    }
    summaryRows.push({
      label: 'صافي قيمة الفاتورة',
      value: formatMoney(invoice.total, invoice.currency),
      highlight: true,
    });
    if (isForeign) {
      summaryRows.push({
        label: `المعادل (${settings.baseCurrency}) @ ${fxRate}`,
        value: formatMoney(convertToBase(invoice.total, fxRate), settings.baseCurrency),
        color: '#0369A1',
      });
    }
    summaryRows.push({
      label: 'المبلغ المدفوع',
      value: formatMoney(invoice.paidAmount, invoice.currency),
      color: '#047857',
    });
    summaryRows.push({
      label: 'المتبقي على الفاتورة',
      value: formatMoney(invoice.remainingAmount, invoice.currency),
      color: invoice.remainingAmount > 0 ? '#B91C1C' : '#047857',
    });
    if (txBalanceSnap) {
      summaryRows.push({
        label: `الرصيد السابق (${txBalanceSnap.currency})`,
        value: formatMoney(txBalanceSnap.previousBalance, txBalanceSnap.currency),
        color: '#334155',
      });
      summaryRows.push({
        label: `الرصيد الحالي (${txBalanceSnap.currency})`,
        value: formatMoney(txBalanceSnap.currentBalance, txBalanceSnap.currency),
        color: '#0F172A',
      });
    } else if (context?.previousBalanceText || context?.currentBalanceText) {
      if (context.previousBalanceText) {
        summaryRows.push({
          label: 'الرصيد السابق',
          value: context.previousBalanceText,
          color: '#334155',
        });
      }
      if (context.currentBalanceText) {
        summaryRows.push({
          label: 'الرصيد الحالي',
          value: context.currentBalanceText,
          color: '#0F172A',
        });
      }
    }

    const srH = 29;
    const totalsBoxH = summaryRows.length * srH + (remainingAccountLabel ? 38 : 0);
    const tafqeetH = Math.max(70, 36 + Math.max(1, tafqeetLines.length) * 20);
    const notesContentH =
      18 +
      (invoiceNotesLines.length > 0 ? invoiceNotesLines.length * 19 + 8 : 20) +
      (footerNoteLines.length > 0 ? footerNoteLines.length * 17 + 4 : 0);
    const rightSectionH = tafqeetH + 10 + Math.max(58, notesContentH);
    const bottomSectionH = Math.max(totalsBoxH, rightSectionH);

    // Header ~ 172 + Party Bar (38 + 14) + Table Header (36) + Items + Total Row (34 + 16) + Bottom + Signatures (98)
    const height = Math.max(660, 314 + totalItemsH + bottomSectionH + 104);

    const canvas = document.createElement('canvas');
    const dpr = height > 5000 ? 1.25 : height > 3200 ? 1.5 : 2;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return '';
    ctx.scale(dpr, dpr);

    // White sheet background
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, width, height);

    // Crystal outer double border frame
    ctx.strokeStyle = '#0F172A';
    ctx.lineWidth = 2.5;
    ctx.strokeRect(14, 14, width - 28, height - 28);
    ctx.strokeStyle = '#94A3B8';
    ctx.lineWidth = 1;
    ctx.strokeRect(20, 20, width - 40, height - 40);

    // Top accent bar inside inner frame
    ctx.fillStyle = accent;
    ctx.fillRect(21, 21, width - 42, 7);

    // 3-Column Crystal Header
    const headerTop = 42;
    const logoSrc = settings.companyLogo?.trim() || DEFAULT_BRAND_LOGO_URL;
    const logoImg = await loadImage(logoSrc);
    const logoSize = 76;
    const logoX = width - pad - logoSize;

    // Right: Logo box
    ctx.save();
    drawRoundedRect(ctx, logoX, headerTop, logoSize, logoSize, 8);
    ctx.fillStyle = '#FFFFFF';
    ctx.fill();
    ctx.strokeStyle = '#CBD5E1';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.clip();
    if (logoImg) {
      const scale = Math.min((logoSize - 8) / logoImg.width, (logoSize - 8) / logoImg.height);
      const dw = logoImg.width * scale;
      const dh = logoImg.height * scale;
      ctx.drawImage(logoImg, logoX + (logoSize - dw) / 2, headerTop + (logoSize - dh) / 2, dw, dh);
    } else {
      ctx.fillStyle = accent;
      ctx.fillRect(logoX, headerTop, logoSize, logoSize);
      ctx.fillStyle = '#FFFFFF';
      ctx.font = 'bold 24px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('AMH', logoX + logoSize / 2, headerTop + logoSize / 2);
    }
    ctx.restore();

    // Right-beside-logo: Company info
    ctx.direction = 'rtl';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'top';
    const textRightX = logoX - 12;
    ctx.fillStyle = accent;
    ctx.font = 'bold 20px "Cairo", "Tajawal", system-ui, sans-serif';
    ctx.fillText(truncateText(ctx, settings.companyName || 'AMH للمحاسبة', 290), textRightX, headerTop);

    ctx.fillStyle = '#334155';
    ctx.font = '12px "Cairo", "Tajawal", system-ui, sans-serif';
    if (settings.invoiceHeaderNote) {
      ctx.fillText(truncateText(ctx, settings.invoiceHeaderNote, 290), textRightX, headerTop + 28);
    }
    if (settings.companyAddress) {
      ctx.fillStyle = '#64748B';
      ctx.fillText(truncateText(ctx, settings.companyAddress, 290), textRightX, headerTop + 47);
    }
    const phoneTax = [
      settings.companyPhone || '',
      settings.taxNumber ? `ضريبي: ${settings.taxNumber}` : '',
    ]
      .filter(Boolean)
      .join(' · ');
    if (phoneTax) {
      ctx.fillStyle = '#475569';
      ctx.fillText(truncateText(ctx, phoneTax, 290), textRightX, headerTop + 66);
    }

    // Center: Framed Crystal Title Box
    const titleBoxW = 190;
    const titleBoxX = Math.round((width - titleBoxW) / 2) - 42;
    drawRoundedRect(ctx, titleBoxX, headerTop + 10, titleBoxW, 64, 6);
    ctx.fillStyle = '#F8FAFC';
    ctx.fill();
    ctx.strokeStyle = accent;
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = accent;
    ctx.font = 'bold 18px "Cairo", "Tajawal", system-ui, sans-serif';
    ctx.fillText(INVOICE_TYPE_LABELS[invoice.invoiceType], titleBoxX + titleBoxW / 2, headerTop + 33);
    ctx.fillStyle = '#475569';
    ctx.font = 'bold 12px "Cairo", "Tajawal", system-ui, sans-serif';
    ctx.fillText(PAYMENT_METHOD_LABELS[invoice.paymentMethod], titleBoxX + titleBoxW / 2, headerTop + 56);

    // Left: Structured Crystal Metadata Box (5 rows including cashbox)
    const metaW = 250;
    const metaX = pad;
    const metaRows: [string, string][] = [
      ['رقم الفاتورة', invoice.invoiceNo],
      ['التاريخ', invoice.date],
      ['العملة', `${CURRENCY_NAMES[invoice.currency]}${isForeign ? ` (${fxRate})` : ''}`],
      ['المستودع', WAREHOUSE_LABELS[invoice.warehouse]],
      ['الصندوق', CASHBOX_LABELS[invoice.cashbox || 'main']],
    ];
    const metaRowH = 21;
    ctx.strokeStyle = '#64748B';
    ctx.lineWidth = 1;
    ctx.strokeRect(metaX, headerTop, metaW, metaRowH * metaRows.length);
    metaRows.forEach(([lbl, val], rIdx) => {
      const ry = headerTop + rIdx * metaRowH;
      ctx.fillStyle = '#F1F5F9';
      ctx.fillRect(metaX + metaW - 82, ry, 82, metaRowH);
      ctx.strokeStyle = '#CBD5E1';
      ctx.beginPath();
      ctx.moveTo(metaX, ry + metaRowH);
      ctx.lineTo(metaX + metaW, ry + metaRowH);
      ctx.moveTo(metaX + metaW - 82, ry);
      ctx.lineTo(metaX + metaW - 82, ry + metaRowH);
      ctx.stroke();

      ctx.textBaseline = 'middle';
      ctx.textAlign = 'right';
      ctx.fillStyle = '#334155';
      ctx.font = 'bold 11px "Cairo", "Tajawal", system-ui, sans-serif';
      ctx.fillText(lbl, metaX + metaW - 7, ry + metaRowH / 2);

      ctx.textAlign = 'left';
      ctx.fillStyle = rIdx === 0 ? accent : '#0F172A';
      ctx.font =
        rIdx <= 1
          ? 'bold 12px monospace, sans-serif'
          : '11px "Cairo", "Tajawal", system-ui, sans-serif';
      ctx.fillText(truncateText(ctx, val, metaW - 92), metaX + 7, ry + metaRowH / 2);
    });

    // Header Bottom Divider
    let y = headerTop + Math.max(106, metaRowH * metaRows.length + 10);
    ctx.strokeStyle = '#1E293B';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(pad, y);
    ctx.lineTo(width - pad, y);
    ctx.stroke();
    y += 14;

    // Customer / Supplier Bar + Recorder
    const barH = 38;
    ctx.strokeStyle = '#64748B';
    ctx.lineWidth = 1;
    ctx.strokeRect(pad, y, barW, barH);
    const partyLabel =
      invoice.invoiceType === 'purchase' || invoice.invoiceType === 'purchase_return'
        ? 'المورد / التاجر'
        : 'العميل / السادة';

    ctx.fillStyle = '#F1F5F9';
    ctx.fillRect(width - pad - 108, y, 108, barH);
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'right';
    ctx.fillStyle = '#334155';
    ctx.font = 'bold 12px "Cairo", "Tajawal", system-ui, sans-serif';
    ctx.fillText(partyLabel, width - pad - 10, y + barH / 2);

    ctx.fillStyle = '#0F172A';
    ctx.font = 'bold 14px "Cairo", "Tajawal", system-ui, sans-serif';
    ctx.fillText(truncateText(ctx, invoice.partyName, 360), width - pad - 120, y + barH / 2);

    // Left segment (Phone)
    const phoneSegX = pad + 260;
    ctx.fillStyle = '#F1F5F9';
    ctx.fillRect(phoneSegX - 74, y, 74, barH);
    ctx.strokeStyle = '#94A3B8';
    ctx.beginPath();
    ctx.moveTo(width - pad - 108, y);
    ctx.lineTo(width - pad - 108, y + barH);
    ctx.moveTo(phoneSegX, y);
    ctx.lineTo(phoneSegX, y + barH);
    ctx.moveTo(phoneSegX - 74, y);
    ctx.lineTo(phoneSegX - 74, y + barH);
    ctx.stroke();

    ctx.textAlign = 'right';
    ctx.fillStyle = '#334155';
    ctx.font = 'bold 12px "Cairo", "Tajawal", system-ui, sans-serif';
    ctx.fillText('الهاتف', phoneSegX - 10, y + barH / 2);
    ctx.textAlign = 'left';
    ctx.fillStyle = '#0F172A';
    ctx.font = 'bold 12px monospace, sans-serif';
    ctx.fillText(truncateText(ctx, invoice.partyPhone || '—', 170), pad + 10, y + barH / 2);

    y += barH + 14;

    // Full Bordered Crystal Items Table
    const colEdges: number[] = [width - pad];
    for (const cw of colWidths) {
      colEdges.push(colEdges[colEdges.length - 1] - cw);
    }

    const thH = 36;
    ctx.fillStyle = '#1E293B';
    ctx.fillRect(pad, y, barW, thH);
    ctx.strokeStyle = '#475569';
    ctx.lineWidth = 1;
    ctx.strokeRect(pad, y, barW, thH);

    const headers = ['م', 'رمز الصنف', 'البيان / اسم الصنف', 'الكمية', 'السعر الإفرادي', 'الإجمالي'];
    ctx.fillStyle = '#FFFFFF';
    ctx.font = 'bold 12px "Cairo", "Tajawal", system-ui, sans-serif';
    ctx.textBaseline = 'middle';
    headers.forEach((h, idx) => {
      const rightEdge = colEdges[idx];
      const leftEdge = colEdges[idx + 1];
      if (idx > 0) {
        ctx.beginPath();
        ctx.moveTo(rightEdge, y);
        ctx.lineTo(rightEdge, y + thH);
        ctx.stroke();
      }
      if (idx === 2) {
        ctx.textAlign = 'right';
        ctx.fillText(h, rightEdge - 10, y + thH / 2);
      } else {
        ctx.textAlign = 'center';
        ctx.fillText(h, (rightEdge + leftEdge) / 2, y + thH / 2);
      }
    });

    y += thH;

    // All Rows (Dynamic Height, Multi-line, Zero Cutoff)
    preparedRows.forEach(({ it, nameLines, subLines, rowH }, idx) => {
      if (idx % 2 === 1) {
        ctx.fillStyle = '#F8FAFC';
        ctx.fillRect(pad, y, barW, rowH);
      }
      ctx.strokeStyle = '#CBD5E1';
      ctx.lineWidth = 1;
      ctx.strokeRect(pad, y, barW, rowH);
      for (let c = 1; c < colEdges.length - 1; c++) {
        ctx.beginPath();
        ctx.moveTo(colEdges[c], y);
        ctx.lineTo(colEdges[c], y + rowH);
        ctx.stroke();
      }

      const midY = y + rowH / 2;
      ctx.textBaseline = 'middle';

      // م
      ctx.textAlign = 'center';
      ctx.fillStyle = '#475569';
      ctx.font = '12px monospace, sans-serif';
      ctx.fillText(String(idx + 1), (colEdges[0] + colEdges[1]) / 2, midY);

      // SKU
      ctx.fillStyle = '#475569';
      ctx.font = '11px monospace, sans-serif';
      ctx.fillText(truncateText(ctx, it.sku || '—', colWidths[1] - 10), (colEdges[1] + colEdges[2]) / 2, midY);

      // Name + Item Note + IMEI (multi-line)
      ctx.textBaseline = 'top';
      ctx.textAlign = 'right';
      let lineY = y + 8;
      ctx.fillStyle = '#0F172A';
      ctx.font = 'bold 12px "Cairo", "Tajawal", system-ui, sans-serif';
      for (const nLine of nameLines) {
        ctx.fillText(nLine, colEdges[2] - 8, lineY);
        lineY += 18;
      }
      for (const sub of subLines) {
        ctx.fillStyle = sub.kind === 'imei' ? '#0369A1' : '#475569';
        ctx.font =
          sub.kind === 'imei'
            ? '11px monospace, sans-serif'
            : '11px "Cairo", "Tajawal", system-ui, sans-serif';
        ctx.fillText(truncateText(ctx, sub.text, nameMaxW), colEdges[2] - 8, lineY);
        lineY += 16;
      }

      ctx.textBaseline = 'middle';
      // Qty
      ctx.textAlign = 'center';
      ctx.fillStyle = '#0F172A';
      ctx.font = 'bold 13px monospace, sans-serif';
      ctx.fillText(String(it.qty), (colEdges[3] + colEdges[4]) / 2, midY);

      // Unit Price
      ctx.textAlign = 'left';
      ctx.fillStyle = '#334155';
      ctx.font = '12px monospace, sans-serif';
      ctx.fillText(formatMoney(it.unitPrice, invoice.currency), colEdges[5] + 8, midY);

      // Line Total
      ctx.fillStyle = '#0F172A';
      ctx.font = 'bold 12px monospace, sans-serif';
      ctx.fillText(formatMoney(it.total, invoice.currency), colEdges[6] + 8, midY);

      y += rowH;
    });

    // Total Quantities Footer Row
    const tfH = 34;
    ctx.fillStyle = '#F1F5F9';
    ctx.fillRect(pad, y, barW, tfH);
    ctx.strokeStyle = '#64748B';
    ctx.lineWidth = 1.2;
    ctx.strokeRect(pad, y, barW, tfH);

    ctx.textBaseline = 'middle';
    ctx.textAlign = 'right';
    ctx.fillStyle = '#0F172A';
    ctx.font = 'bold 12px "Cairo", "Tajawal", system-ui, sans-serif';
    ctx.fillText(`إجمالي الأصناف (${invoice.items.length} بند)`, colEdges[0] - 10, y + tfH / 2);

    ctx.textAlign = 'center';
    ctx.font = 'bold 13px monospace, sans-serif';
    ctx.fillText(String(totalQty), (colEdges[3] + colEdges[4]) / 2, y + tfH / 2);

    ctx.textAlign = 'left';
    ctx.fillStyle = '#0F172A';
    ctx.fillText(formatMoney(subtotal, invoice.currency), colEdges[6] + 8, y + tfH / 2);

    y += tfH + 16;

    // Bottom 2-Column Crystal Summary: Left = Bordered Totals + Account Balances, Right = Arabic Tafqeet + Notes
    const gridRowsH = summaryRows.length * srH;
    ctx.strokeStyle = '#475569';
    ctx.lineWidth = 1;
    ctx.strokeRect(pad, y, totalsW, gridRowsH);

    summaryRows.forEach((sr, idx) => {
      const ry = y + idx * srH;
      if (sr.highlight) {
        ctx.fillStyle = accent;
        ctx.fillRect(pad, ry, totalsW, srH);
      } else if (idx % 2 === 0) {
        ctx.fillStyle = '#F8FAFC';
        ctx.fillRect(pad, ry, totalsW, srH);
      }
      ctx.strokeStyle = '#CBD5E1';
      ctx.beginPath();
      ctx.moveTo(pad, ry + srH);
      ctx.lineTo(pad + totalsW, ry + srH);
      ctx.stroke();

      ctx.textBaseline = 'middle';
      ctx.textAlign = 'right';
      ctx.fillStyle = sr.highlight ? '#FFFFFF' : '#334155';
      ctx.font = `${sr.highlight ? 'bold 13px' : 'bold 12px'} "Cairo", "Tajawal", system-ui, sans-serif`;
      ctx.fillText(sr.label, pad + totalsW - 12, ry + srH / 2);

      ctx.textAlign = 'left';
      ctx.fillStyle = sr.highlight ? '#FFFFFF' : sr.color || '#0F172A';
      ctx.font = `${sr.highlight ? 'bold 14px' : 'bold 12px'} monospace, sans-serif`;
      ctx.fillText(sr.value, pad + 12, ry + srH / 2);
    });

    if (remainingAccountLabel) {
      const remY = y + gridRowsH + 8;
      ctx.fillStyle = '#F8FAFC';
      ctx.fillRect(pad, remY, totalsW, 30);
      ctx.strokeStyle = '#0F172A';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(pad, remY, totalsW, 30);
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#0F172A';
      ctx.font = 'bold 12px "Cairo", "Tajawal", system-ui, sans-serif';
      ctx.fillText(truncateText(ctx, remainingAccountLabel, totalsW - 16), pad + totalsW / 2, remY + 15);
    }

    // Right side: Arabic Tafqeet Box + Full Multi-line Notes
    const rightColX = pad + totalsW + 18;
    ctx.strokeStyle = '#64748B';
    ctx.lineWidth = 1;
    ctx.strokeRect(rightColX, y, rightColW, tafqeetH);
    ctx.fillStyle = '#F1F5F9';
    ctx.fillRect(rightColX, y, rightColW, 26);
    ctx.strokeStyle = '#CBD5E1';
    ctx.beginPath();
    ctx.moveTo(rightColX, y + 26);
    ctx.lineTo(rightColX + rightColW, y + 26);
    ctx.stroke();

    ctx.textBaseline = 'middle';
    ctx.textAlign = 'right';
    ctx.fillStyle = '#334155';
    ctx.font = 'bold 12px "Cairo", "Tajawal", system-ui, sans-serif';
    ctx.fillText('المبلغ كتابةً (التفقيط)', rightColX + rightColW - 10, y + 13);

    ctx.textBaseline = 'top';
    ctx.fillStyle = '#0F172A';
    ctx.font = 'bold 13px "Cairo", "Tajawal", system-ui, sans-serif';
    let ty = y + 34;
    for (const tLine of tafqeetLines) {
      ctx.fillText(tLine, rightColX + rightColW - 10, ty);
      ty += 20;
    }

    // Notes & Policy box beneath Tafqeet
    const notesY = y + tafqeetH + 10;
    const notesH = Math.max(58, bottomSectionH - tafqeetH - 10);
    ctx.strokeStyle = '#CBD5E1';
    ctx.lineWidth = 1;
    ctx.strokeRect(rightColX, notesY, rightColW, notesH);
    ctx.textBaseline = 'top';
    ctx.textAlign = 'right';
    let ny = notesY + 10;
    if (invoiceNotesLines.length > 0) {
      ctx.fillStyle = '#0F172A';
      ctx.font = 'bold 12px "Cairo", "Tajawal", system-ui, sans-serif';
      for (const nLine of invoiceNotesLines) {
        ctx.fillText(nLine, rightColX + rightColW - 10, ny);
        ny += 19;
      }
      ny += 4;
    }
    if (footerNoteLines.length > 0) {
      ctx.fillStyle = '#475569';
      ctx.font = '11px "Cairo", "Tajawal", system-ui, sans-serif';
      for (const fLine of footerNoteLines) {
        ctx.fillText(fLine, rightColX + rightColW - 10, ny);
        ny += 17;
      }
    }

    // Signatures Row
    const sigY = height - 92;
    ctx.strokeStyle = '#CBD5E1';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(pad, sigY - 12);
    ctx.lineTo(width - pad, sigY - 12);
    ctx.stroke();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#334155';
    ctx.font = 'bold 12px "Cairo", "Tajawal", system-ui, sans-serif';
    const sigCenters = [width - pad - 135, width / 2, pad + 135];
    const sigLabels = [
      `المحاسب / البائع (${invoice.recordedBy || 'المدير'})`,
      'أمين المستودع / الختم',
      'توقيع المستلم / العميل',
    ];
    sigCenters.forEach((cx, i) => {
      ctx.fillText(sigLabels[i], cx, sigY);
      ctx.strokeStyle = '#94A3B8';
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(cx - 80, sigY + 42);
      ctx.lineTo(cx + 80, sigY + 42);
      ctx.stroke();
      ctx.setLineDash([]);
    });

    return canvas.toDataURL('image/png');
  }

  // Modern / Classic PNG renderer (Full Items + Multi-line Notes + Account Balances)
  const preparedModernRows = items.map((it) => {
    const subLines: string[] = [];
    if (it.note && it.note.trim()) subLines.push(`ملاحظة: ${it.note.trim()}`);
    if (settings.showImeiOnInvoice !== false && it.imei) subLines.push(`IMEI: ${it.imei}`);
    let nameLines = [it.name];
    if (mctx) {
      mctx.font = 'bold 13px "Cairo", "Tajawal", system-ui, sans-serif';
      nameLines = wrapTextLines(mctx, it.name, 440, 3);
    }
    const rowH = Math.max(40, 14 + Math.max(1, nameLines.length) * 18 + subLines.length * 16);
    return { it, nameLines, subLines, rowH };
  });
  const totalModernItemsH = preparedModernRows.reduce((s, r) => s + r.rowH, 0);

  const summaryLines: { label: string; value: string; bold?: boolean; color?: string }[] = [
    { label: 'المجموع الفرعي', value: formatMoney(subtotal, invoice.currency) },
  ];
  if (discount > 0) {
    summaryLines.push({
      label: 'الخصم',
      value: `-${formatMoney(discount, invoice.currency)}`,
      color: '#B45309',
    });
  }
  if (settings.showTaxOnInvoice !== false && tax > 0) {
    summaryLines.push({
      label: `الضريبة (${taxRate}%)`,
      value: formatMoney(tax, invoice.currency),
    });
  }
  summaryLines.push({
    label: 'الإجمالي النهائي',
    value: formatMoney(invoice.total, invoice.currency),
    bold: true,
    color: accent,
  });
  if (isForeign) {
    summaryLines.push({
      label: `المعادل (${settings.baseCurrency}) @ ${fxRate}`,
      value: formatMoney(convertToBase(invoice.total, fxRate), settings.baseCurrency),
    });
  }
  summaryLines.push({
    label: 'المدفوع',
    value: formatMoney(invoice.paidAmount, invoice.currency),
    color: '#047857',
  });
  summaryLines.push({
    label: 'المتبقي (ذمة الفاتورة)',
    value: formatMoney(invoice.remainingAmount, invoice.currency),
    bold: true,
    color: invoice.remainingAmount > 0 ? '#B91C1C' : '#047857',
  });
  if (txBalanceSnap) {
    summaryLines.push({
      label: `الرصيد السابق (${txBalanceSnap.currency})`,
      value: formatMoney(txBalanceSnap.previousBalance, txBalanceSnap.currency),
      color: '#334155',
    });
    summaryLines.push({
      label: `الرصيد الحالي (${txBalanceSnap.currency})`,
      value: formatMoney(txBalanceSnap.currentBalance, txBalanceSnap.currency),
      bold: true,
      color: '#0F172A',
    });
  }

  const boxW = 370;
  let modernNotesLines: string[] = [];
  if (invoice.notes && mctx) {
    mctx.font = '13px "Cairo", "Tajawal", system-ui, sans-serif';
    modernNotesLines = wrapTextLines(mctx, invoice.notes, width - pad * 2 - boxW - 28, 8);
  }
  const boxH = summaryLines.length * 28 + 20 + (remainingAccountLabel ? 36 : 0);
  const notesBlockH = modernNotesLines.length > 0 ? 34 + modernNotesLines.length * 20 : 0;
  const bottomH = Math.max(boxH, notesBlockH);
  const height = Math.max(540, 315 + totalModernItemsH + bottomH + 95);

  const canvas = document.createElement('canvas');
  const dpr = height > 5000 ? 1.25 : height > 3200 ? 1.5 : 2;
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  ctx.scale(dpr, dpr);

  // Background
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);

  let y = await drawDocumentHeader(
    ctx,
    width,
    pad,
    settings,
    INVOICE_TYPE_LABELS[invoice.invoiceType],
    invoice.invoiceNo,
    invoice.date
  );

  // Meta Box
  drawRoundedRect(ctx, pad, y, width - pad * 2, 74, 10);
  ctx.fillStyle = '#F8FAFC';
  ctx.fill();
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 1;
  ctx.stroke();

  const cols = [
    { label: 'العميل / الطرف', value: invoice.partyName },
    { label: 'طريقة الدفع', value: PAYMENT_METHOD_LABELS[invoice.paymentMethod] },
    { label: 'المستودع', value: WAREHOUSE_LABELS[invoice.warehouse] },
    { label: 'الهاتف / العملة', value: invoice.partyPhone || invoice.currency },
  ];
  const colW = (width - pad * 2) / cols.length;
  cols.forEach((c, idx) => {
    const cx = width - pad - idx * colW - 14;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#64748B';
    ctx.font = '12px "Cairo", "Tajawal", system-ui, sans-serif';
    ctx.fillText(c.label, cx, y + 14);
    ctx.fillStyle = '#0F172A';
    ctx.font = 'bold 14px "Cairo", "Tajawal", system-ui, sans-serif';
    ctx.fillText(truncateText(ctx, c.value, colW - 22), cx, y + 38);
  });

  y += 92;

  // Table Header
  drawRoundedRect(ctx, pad, y, width - pad * 2, 38, 8);
  ctx.fillStyle = '#0F172A';
  ctx.fill();

  ctx.fillStyle = '#FFFFFF';
  ctx.font = 'bold 13px "Cairo", "Tajawal", system-ui, sans-serif';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'right';
  ctx.fillText('#', width - pad - 14, y + 19);
  ctx.fillText('الصنف / البيان', width - pad - 48, y + 19);
  ctx.textAlign = 'center';
  ctx.fillText('الكمية', pad + 290, y + 19);
  ctx.textAlign = 'left';
  ctx.fillText('سعر الوحدة', pad + 150, y + 19);
  ctx.fillText('الإجمالي', pad + 16, y + 19);

  y += 42;

  // Table Rows (All items, wrapped cleanly)
  preparedModernRows.forEach(({ it, nameLines, subLines, rowH }, idx) => {
    if (idx % 2 === 1) {
      ctx.fillStyle = '#F8FAFC';
      ctx.fillRect(pad, y, width - pad * 2, rowH);
    }
    ctx.strokeStyle = '#E2E8F0';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(pad, y + rowH);
    ctx.lineTo(width - pad, y + rowH);
    ctx.stroke();

    const midY = y + rowH / 2;
    ctx.textBaseline = 'middle';

    ctx.textAlign = 'right';
    ctx.fillStyle = '#64748B';
    ctx.font = '13px monospace, sans-serif';
    ctx.fillText(String(idx + 1), width - pad - 14, midY);

    ctx.textBaseline = 'top';
    let ny = y + 8;
    ctx.fillStyle = '#0F172A';
    ctx.font = 'bold 13px "Cairo", "Tajawal", system-ui, sans-serif';
    for (const nLine of nameLines) {
      ctx.fillText(nLine, width - pad - 48, ny);
      ny += 18;
    }
    for (const sub of subLines) {
      ctx.fillStyle = sub.startsWith('IMEI:') ? '#0369A1' : '#64748B';
      ctx.font = '11px "Cairo", "Tajawal", system-ui, sans-serif';
      ctx.fillText(truncateText(ctx, sub, 440), width - pad - 48, ny);
      ny += 16;
    }

    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#334155';
    ctx.font = 'bold 13px monospace, sans-serif';
    ctx.fillText(String(it.qty), pad + 290, midY);

    ctx.textAlign = 'left';
    ctx.fillStyle = '#334155';
    ctx.font = '13px monospace, sans-serif';
    ctx.fillText(formatMoney(it.unitPrice, invoice.currency), pad + 150, midY);

    ctx.fillStyle = '#0F172A';
    ctx.font = 'bold 13px monospace, sans-serif';
    ctx.fillText(formatMoney(it.total, invoice.currency), pad + 16, midY);

    y += rowH;
  });

  y += 20;

  // Totals Summary Box (left side)
  drawRoundedRect(ctx, pad, y, boxW, boxH, 10);
  ctx.fillStyle = '#F8FAFC';
  ctx.fill();
  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 1;
  ctx.stroke();

  summaryLines.forEach((sl, idx) => {
    const ly = y + 14 + idx * 28;
    ctx.textBaseline = 'top';
    ctx.textAlign = 'right';
    ctx.fillStyle = sl.bold ? '#0F172A' : '#475569';
    ctx.font = `${sl.bold ? 'bold 15px' : '13px'} "Cairo", "Tajawal", system-ui, sans-serif`;
    ctx.fillText(sl.label, pad + boxW - 16, ly);

    ctx.textAlign = 'left';
    ctx.fillStyle = sl.color || '#0F172A';
    ctx.font = `${sl.bold ? 'bold 15px' : 'bold 13px'} monospace, sans-serif`;
    ctx.fillText(sl.value, pad + 16, ly);
  });

  if (remainingAccountLabel) {
    const remY = y + 14 + summaryLines.length * 28;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(pad + 12, remY, boxW - 24, 28);
    ctx.strokeStyle = '#0F172A';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(pad + 12, remY, boxW - 24, 28);
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    ctx.fillStyle = '#0F172A';
    ctx.font = 'bold 12px "Cairo", "Tajawal", system-ui, sans-serif';
    ctx.fillText(truncateText(ctx, remainingAccountLabel, boxW - 36), pad + boxW / 2, remY + 14);
  }

  if (modernNotesLines.length > 0) {
    ctx.textAlign = 'right';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#475569';
    ctx.font = 'bold 13px "Cairo", "Tajawal", system-ui, sans-serif';
    ctx.fillText('ملاحظات الفاتورة:', width - pad, y + 6);
    ctx.fillStyle = '#334155';
    ctx.font = '13px "Cairo", "Tajawal", system-ui, sans-serif';
    modernNotesLines.forEach((nl, idx) => {
      ctx.fillText(nl, width - pad, y + 30 + idx * 20);
    });
  }

  drawFooter(ctx, width, pad, height - 74, settings);
  return canvas.toDataURL('image/png');
}

export async function renderVoucherToPng(
  voucher: Voucher,
  settings: WorkspaceSettings,
  remainingBalanceText?: string
): Promise<string> {
  const width = 900;
  const pad = 40;
  const lines = voucher.lines.slice(0, 12);
  const rowHeight = 40;
  const bannerHeight = remainingBalanceText ? 116 : 92;
  const height = 480 + (bannerHeight - 92) + lines.length * rowHeight;

  const canvas = document.createElement('canvas');
  const dpr = 2;
  canvas.width = width * dpr;
  canvas.height = height * dpr;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  ctx.scale(dpr, dpr);

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);

  let y = await drawDocumentHeader(
    ctx,
    width,
    pad,
    settings,
    VOUCHER_TYPE_LABELS[voucher.voucherType],
    voucher.voucherNo,
    voucher.date
  );

  // Highlighted Amount + Party Banner
  drawRoundedRect(ctx, pad, y, width - pad * 2, bannerHeight, 12);
  ctx.fillStyle = '#F0F9FF';
  ctx.fill();
  ctx.strokeStyle = '#BAE6FD';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.textBaseline = 'top';
  ctx.textAlign = 'right';
  ctx.fillStyle = '#64748B';
  ctx.font = '13px "Cairo", "Tajawal", system-ui, sans-serif';
  ctx.fillText('الطرف / المستفيد / الحساب', width - pad - 18, y + 14);
  ctx.fillStyle = '#0F172A';
  ctx.font = 'bold 18px "Cairo", "Tajawal", system-ui, sans-serif';
  ctx.fillText(truncateText(ctx, voucher.partyName || 'قيد محاسبي عام', 440), width - pad - 18, y + 38);
  ctx.fillStyle = '#475569';
  ctx.font = '13px "Cairo", "Tajawal", system-ui, sans-serif';
  ctx.fillText(`الصندوق / الحساب: ${CASHBOX_LABELS[voucher.cashbox]}`, width - pad - 18, y + 66);
  if (remainingBalanceText) {
    ctx.fillStyle = '#B45309';
    ctx.font = 'bold 13px "Cairo", "Tajawal", system-ui, sans-serif';
    ctx.fillText(truncateText(ctx, remainingBalanceText, 540), width - pad - 18, y + 89);
  }

  // Amount on left
  const displayAmt =
    typeof voucher.nativeAmount === 'number' && voucher.nativeAmount > 0
      ? voucher.nativeAmount
      : voucher.totalAmount;
  ctx.textAlign = 'left';
  ctx.fillStyle = '#0369A1';
  ctx.font = '13px "Cairo", "Tajawal", system-ui, sans-serif';
  ctx.fillText('قيمة السند الإجمالية', pad + 18, y + 16);
  ctx.fillStyle = '#0F172A';
  ctx.font = 'bold 26px monospace, sans-serif';
  ctx.fillText(formatMoney(displayAmt, voucher.currency), pad + 18, y + 42);

  y += bannerHeight + 18;

  // Description box
  drawRoundedRect(ctx, pad, y, width - pad * 2, 54, 8);
  ctx.fillStyle = '#F8FAFC';
  ctx.fill();
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#0F172A';
  ctx.font = 'bold 14px "Cairo", "Tajawal", system-ui, sans-serif';
  ctx.fillText(
    truncateText(ctx, `البيان: ${voucher.description}`, width - pad * 2 - 28),
    width - pad - 16,
    y + 27
  );

  y += 72;

  // Accounting Lines Header
  drawRoundedRect(ctx, pad, y, width - pad * 2, 36, 8);
  ctx.fillStyle = '#0F172A';
  ctx.fill();

  ctx.fillStyle = '#FFFFFF';
  ctx.font = 'bold 13px "Cairo", "Tajawal", system-ui, sans-serif';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'right';
  ctx.fillText('رقم الحساب', width - pad - 14, y + 18);
  ctx.fillText('اسم الحساب', width - pad - 102, y + 18);
  ctx.fillText('ملاحظة', width - pad - 340, y + 18);
  ctx.textAlign = 'left';
  ctx.fillText('مدين', pad + 150, y + 18);
  ctx.fillText('دائن', pad + 16, y + 18);

  y += 40;

  lines.forEach((l, idx) => {
    if (idx % 2 === 1) {
      ctx.fillStyle = '#F8FAFC';
      ctx.fillRect(pad, y, width - pad * 2, rowHeight);
    }
    ctx.strokeStyle = '#E2E8F0';
    ctx.beginPath();
    ctx.moveTo(pad, y + rowHeight);
    ctx.lineTo(width - pad, y + rowHeight);
    ctx.stroke();

    const midY = y + rowHeight / 2;
    ctx.textBaseline = 'middle';

    ctx.textAlign = 'right';
    ctx.fillStyle = '#475569';
    ctx.font = '13px monospace, sans-serif';
    ctx.fillText(l.accountCode, width - pad - 14, midY);

    ctx.fillStyle = '#0F172A';
    ctx.font = 'bold 13px "Cairo", "Tajawal", system-ui, sans-serif';
    const labelWithParty = l.partyName ? `${l.accountName} · ${l.partyName}` : l.accountName;
    ctx.fillText(truncateText(ctx, labelWithParty, 225), width - pad - 102, midY);

    const lineNote =
      String(l.note || '').trim() ||
      (l.memo && l.memo !== l.partyName ? l.memo : '') ||
      '—';
    ctx.fillStyle = '#475569';
    ctx.font = '12px "Cairo", "Tajawal", system-ui, sans-serif';
    ctx.fillText(truncateText(ctx, lineNote, 185), width - pad - 340, midY);

    ctx.textAlign = 'left';
    ctx.fillStyle = l.debit > 0 ? '#047857' : '#94A3B8';
    ctx.font = 'bold 13px monospace, sans-serif';
    ctx.fillText(l.debit > 0 ? formatMoney(l.debit, voucher.currency) : '—', pad + 150, midY);

    ctx.fillStyle = l.credit > 0 ? '#0F172A' : '#94A3B8';
    ctx.fillText(l.credit > 0 ? formatMoney(l.credit, voucher.currency) : '—', pad + 16, midY);

    y += rowHeight;
  });

  // Signatures Row
  const sigY = height - 125;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillStyle = '#64748B';
  ctx.font = '13px "Cairo", "Tajawal", system-ui, sans-serif';
  ctx.fillText('توقيع المستلم', pad + 140, sigY);
  ctx.fillText('توقيع المحاسب / الإدارة', width - pad - 140, sigY);

  drawFooter(ctx, width, pad, height - 74, settings);
  return canvas.toDataURL('image/png');
}

export async function renderRepairToPng(
  repair: RepairCard,
  settings: WorkspaceSettings
): Promise<string> {
  const width = 860;
  const pad = 40;
  const height = 560;

  const canvas = document.createElement('canvas');
  const dpr = 2;
  canvas.width = width * dpr;
  canvas.height = height * dpr;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  ctx.scale(dpr, dpr);

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);

  let y = await drawDocumentHeader(
    ctx,
    width,
    pad,
    settings,
    'بطاقة وإيصال ورشة الصيانة',
    repair.ticketNo,
    repair.expectedDeliveryDate || new Date().toISOString().slice(0, 10)
  );

  const rows: [string, string][] = [
    ['اسم العميل', repair.customerName],
    ['رقم الهاتف', repair.customerPhone || '—'],
    ['الجهاز والموديل', `${repair.deviceModel}${repair.imei ? ` (IMEI: ${repair.imei})` : ''}`],
    ['الحالة الحالية', REPAIR_STATUS_LABELS[repair.status]],
    ['العطل / التشخيص', repair.technicalDiagnosis || repair.reportedFault],
    ['التكلفة الإجمالية', formatMoney(repair.totalCost, repair.currency || settings.baseCurrency)],
    ['المدفوع مسبقاً', formatMoney(repair.advancePaid, repair.currency || settings.baseCurrency)],
    ['المبلغ المتبقي عند الاستلام', formatMoney(repair.remainingAmount, repair.currency || settings.baseCurrency)],
  ];

  rows.forEach(([label, val], idx) => {
    const ry = y + idx * 38;
    if (idx % 2 === 0) {
      ctx.fillStyle = '#F8FAFC';
      ctx.fillRect(pad, ry, width - pad * 2, 36);
    }
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'right';
    ctx.fillStyle = '#475569';
    ctx.font = 'bold 13px "Cairo", "Tajawal", system-ui, sans-serif';
    ctx.fillText(label, width - pad - 14, ry + 18);

    ctx.textAlign = 'left';
    ctx.fillStyle = idx === rows.length - 1 ? '#B91C1C' : '#0F172A';
    ctx.font = 'bold 14px "Cairo", "Tajawal", system-ui, sans-serif';
    ctx.fillText(truncateText(ctx, val, 480), pad + 14, ry + 18);
  });

  drawFooter(ctx, width, pad, height - 74, settings);
  return canvas.toDataURL('image/png');
}

export async function renderDebtReminderToPng(
  party: Party,
  settings: WorkspaceSettings,
  messageText?: string
): Promise<string> {
  const width = 840;
  const pad = 40;
  const height = 470;

  const canvas = document.createElement('canvas');
  const dpr = 2;
  canvas.width = width * dpr;
  canvas.height = height * dpr;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  ctx.scale(dpr, dpr);

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width, height);

  const today = new Date().toISOString().slice(0, 10);
  let y = await drawDocumentHeader(
    ctx,
    width,
    pad,
    settings,
    'إشعار رصيد وتذكير سداد',
    party.accountCode || '1201',
    today
  );

  // Highlighted Customer & Balance Card
  drawRoundedRect(ctx, pad, y, width - pad * 2, 108, 12);
  ctx.fillStyle = '#FEF2F2';
  ctx.fill();
  ctx.strokeStyle = '#FECACA';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.textBaseline = 'top';
  ctx.textAlign = 'right';
  ctx.fillStyle = '#64748B';
  ctx.font = '13px "Cairo", "Tajawal", system-ui, sans-serif';
  ctx.fillText('اسم العميل الكريم', width - pad - 18, y + 16);
  ctx.fillStyle = '#0F172A';
  ctx.font = 'bold 21px "Cairo", "Tajawal", system-ui, sans-serif';
  ctx.fillText(truncateText(ctx, party.name, 420), width - pad - 18, y + 40);
  ctx.fillStyle = '#475569';
  ctx.font = '13px monospace, sans-serif';
  ctx.fillText(party.phone || '—', width - pad - 18, y + 74);

  ctx.textAlign = 'left';
  ctx.fillStyle = '#991B1B';
  ctx.font = 'bold 13px "Cairo", "Tajawal", system-ui, sans-serif';
  ctx.fillText('المبلغ المتبقي المستحق', pad + 18, y + 18);
  ctx.fillStyle = '#B91C1C';
  ctx.font = 'bold 28px monospace, sans-serif';
  ctx.fillText(formatMoney(party.balance, settings.baseCurrency), pad + 18, y + 46);

  y += 126;

  // Polite Message Box
  drawRoundedRect(ctx, pad, y, width - pad * 2, 110, 10);
  ctx.fillStyle = '#F8FAFC';
  ctx.fill();
  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 1;
  ctx.stroke();

  const cleanLines = (messageText || `السلام عليكم أخي الكريم ${party.name}، الباقي عليكم مبلغ ${formatMoney(party.balance, settings.baseCurrency)}. شاكرين حسن تعاونكم.`)
    .replace(/\*/g, '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, 4);

  ctx.textAlign = 'right';
  ctx.textBaseline = 'top';
  ctx.fillStyle = '#1E293B';
  ctx.font = '14px "Cairo", "Tajawal", system-ui, sans-serif';
  cleanLines.forEach((line, i) => {
    ctx.fillText(truncateText(ctx, line, width - pad * 2 - 32), width - pad - 16, y + 16 + i * 22);
  });

  drawFooter(ctx, width, pad, height - 74, settings);
  return canvas.toDataURL('image/png');
}

export function downloadDataUrlAsPng(dataUrl: string, filename: string): void {
  if (!dataUrl) return;
  const link = document.createElement('a');
  link.href = dataUrl;
  link.setAttribute('download', filename.endsWith('.png') ? filename : `${filename}.png`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export async function dataUrlToImageBlob(dataUrl: string): Promise<Blob | null> {
  if (!dataUrl) return null;
  try {
    const res = await fetch(dataUrl);
    return await res.blob();
  } catch {
    return null;
  }
}

/**
 * Best-effort silent clipboard copy (never downloads on failure).
 */
export async function tryCopyDataUrlImageSilently(dataUrl: string): Promise<boolean> {
  try {
    const blob = await dataUrlToImageBlob(dataUrl);
    if (!blob) return false;
    if (navigator.clipboard && 'ClipboardItem' in window) {
      const mimeType = blob.type === 'image/png' ? 'image/png' : 'image/png';
      let pngBlob = blob;
      if (blob.type !== 'image/png') {
        const img = await loadImage(dataUrl);
        if (img) {
          const canvas = document.createElement('canvas');
          canvas.width = img.width;
          canvas.height = img.height;
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.drawImage(img, 0, 0);
            const converted = await new Promise<Blob | null>((resolve) =>
              canvas.toBlob((b) => resolve(b), 'image/png')
            );
            if (converted) pngBlob = converted;
          }
        }
      }
      await navigator.clipboard.write([new ClipboardItem({ [mimeType]: pngBlob })]);
      return true;
    }
  } catch {
    // Ignore silently when document lacks focus or iframe blocks clipboard-write
  }
  return false;
}

export async function copyDataUrlImageToClipboard(
  dataUrl: string,
  _fallbackFilename: string
): Promise<'copied' | 'downloaded'> {
  const copied = await tryCopyDataUrlImageSilently(dataUrl);
  return copied ? 'copied' : 'downloaded';
}

export function canNativeShareImageFiles(): boolean {
  if (typeof navigator === 'undefined') return false;
  if (typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') {
    return false;
  }
  try {
    const probe = new File(['x'], 'probe.png', { type: 'image/png' });
    return navigator.canShare({ files: [probe] });
  } catch {
    return false;
  }
}

export async function shareImageFileWithText(
  dataUrl: string,
  filename: string,
  title: string,
  text: string
): Promise<'shared' | 'cancelled' | 'unsupported'> {
  if (!dataUrl || typeof navigator === 'undefined' || typeof navigator.share !== 'function') {
    return 'unsupported';
  }
  try {
    const blob = await dataUrlToImageBlob(dataUrl);
    if (!blob) return 'unsupported';
    const ext = blob.type.includes('jpeg') || blob.type.includes('jpg') ? 'jpg' : 'png';
    const finalName = filename.includes('.') ? filename : `${filename}.${ext}`;
    const file = new File([blob], finalName, { type: blob.type || 'image/png' });
    if (typeof navigator.canShare === 'function' && !navigator.canShare({ files: [file] })) {
      return 'unsupported';
    }
    await navigator.share({
      files: [file],
      title,
      text,
    });
    return 'shared';
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      return 'cancelled';
    }
    return 'unsupported';
  }
}

export interface GeneratedPdfDocument {
  file: File;
  blobUrl: string;
  filename: string;
}

/**
 * Converts a rendered document PNG/JPEG dataUrl into a crisp A4 PDF 1.4 File
 * (preserving 100% Arabic RTL shaping, borders, logos, and tables across all viewers).
 */
export async function dataUrlToPdfFile(
  dataUrl: string,
  baseFilename: string
): Promise<GeneratedPdfDocument | null> {
  if (!dataUrl) return null;
  const img = await loadImage(dataUrl);
  if (!img || !img.width || !img.height) return null;

  // Standard A4 canvas (~150 DPI) for crystal-clear Arabic text & fast WhatsApp sending
  const a4W = 1240;
  const a4H = 1754;
  const margin = 36;
  const maxDrawW = a4W - margin * 2;
  const maxDrawH = a4H - margin * 2;

  const canvas = document.createElement('canvas');
  canvas.width = a4W;
  canvas.height = a4H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, a4W, a4H);

  const scale = Math.min(maxDrawW / img.width, maxDrawH / img.height);
  const drawW = Math.round(img.width * scale);
  const drawH = Math.round(img.height * scale);
  const drawX = Math.round((a4W - drawW) / 2);
  const drawY = margin;
  ctx.drawImage(img, drawX, drawY, drawW, drawH);

  const jpegBytes = await new Promise<Uint8Array | null>((resolve) => {
    canvas.toBlob(
      async (blob) => {
        if (!blob) {
          resolve(null);
          return;
        }
        const buf = await blob.arrayBuffer();
        resolve(new Uint8Array(buf));
      },
      'image/jpeg',
      0.93
    );
  });

  if (!jpegBytes) return null;

  const pdfBlob = buildPdfFromJpegPages([{ bytes: jpegBytes, width: a4W, height: a4H }]);
  const cleanName = baseFilename
    .replace(/\.(png|jpg|jpeg|webp|pdf)$/i, '')
    .replace(/[^\p{L}\p{N}\-_]+/gu, '_')
    .slice(0, 64) || 'AMH-Document';
  const filename = `${cleanName}.pdf`;
  const file = new File([pdfBlob], filename, { type: 'application/pdf' });
  const blobUrl = URL.createObjectURL(pdfBlob);

  return { file, blobUrl, filename };
}

export interface GeneratedImageFile {
  dataUrl: string;
  blob: Blob;
  file: File;
  filename: string;
}

export async function generateInvoiceImageBlob(
  invoice: Invoice,
  settings: WorkspaceSettings,
  templateOverride?: InvoiceTemplateStyle,
  context?: InvoiceImageContext
): Promise<GeneratedImageFile | null> {
  const dataUrl = await renderInvoiceToPng(invoice, settings, templateOverride, context);
  if (!dataUrl) return null;
  const blob = await dataUrlToImageBlob(dataUrl);
  if (!blob || blob.size < 16) return null;
  const cleanNo = String(invoice.invoiceNo || invoice.id || 'invoice')
    .replace(/[^\p{L}\p{N}\-_]+/gu, '_')
    .slice(0, 60);
  const filename = `فاتورة-${cleanNo}.png`;
  const file = new File([blob], filename, { type: blob.type || 'image/png' });
  return { dataUrl, blob, file, filename };
}

export async function generateInvoicePdfFile(
  invoice: Invoice,
  settings: WorkspaceSettings,
  templateOverride?: InvoiceTemplateStyle,
  context?: InvoiceImageContext
): Promise<GeneratedPdfDocument | null> {
  const dataUrl = await renderInvoiceToPng(invoice, settings, templateOverride, context);
  return dataUrlToPdfFile(dataUrl, `فاتورة-${invoice.invoiceNo}`);
}

export async function generateVoucherPdfFile(
  voucher: Voucher,
  settings: WorkspaceSettings,
  remainingBalanceText?: string
): Promise<GeneratedPdfDocument | null> {
  const dataUrl = await renderVoucherToPng(voucher, settings, remainingBalanceText);
  return dataUrlToPdfFile(dataUrl, `سند-${voucher.voucherNo}`);
}

export async function generateRepairPdfFile(
  repair: RepairCard,
  settings: WorkspaceSettings
): Promise<GeneratedPdfDocument | null> {
  const dataUrl = await renderRepairToPng(repair, settings);
  return dataUrlToPdfFile(dataUrl, `صيانة-${repair.ticketNo}`);
}

export async function generateDebtReminderPdfFile(
  party: Party,
  settings: WorkspaceSettings,
  messageText?: string
): Promise<GeneratedPdfDocument | null> {
  const dataUrl = await renderDebtReminderToPng(party, settings, messageText);
  return dataUrlToPdfFile(dataUrl, `اشعار-رصيد-${party.name}`);
}

export function downloadPdfBlobUrl(blobUrl: string, filename: string, blobOverride?: Blob): void {
  if (!blobUrl && !blobOverride) return;
  const safeName = filename.endsWith('.pdf') ? filename : `${filename}.pdf`;
  triggerPdfDownload(blobUrl, safeName, blobOverride);
}

export function canNativeSharePdfFiles(): boolean {
  if (typeof navigator === 'undefined') return false;
  if (typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') {
    return false;
  }
  try {
    const probe = new File(['%PDF-1.4'], 'probe.pdf', { type: 'application/pdf' });
    return navigator.canShare({ files: [probe] });
  } catch {
    return false;
  }
}

/**
 * Shares an actual PDF File directly to WhatsApp / Telegram / Email / Files via OS Share Sheet,
 * or automatically downloads the PDF file on desktop browsers that don't support file-sharing.
 */
export async function sharePdfDocumentWithText(
  doc: GeneratedPdfDocument,
  title: string,
  text: string
): Promise<'shared' | 'cancelled' | 'downloaded'> {
  // Silently copy message text so user can paste if desired
  if (text && typeof navigator !== 'undefined' && navigator.clipboard) {
    void navigator.clipboard.writeText(text).catch(() => {});
  }

  if (
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    typeof navigator.canShare === 'function' &&
    navigator.canShare({ files: [doc.file] })
  ) {
    try {
      await navigator.share({
        files: [doc.file],
        title,
        text,
      });
      setTimeout(() => URL.revokeObjectURL(doc.blobUrl), 30000);
      return 'shared';
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        setTimeout(() => URL.revokeObjectURL(doc.blobUrl), 15000);
        return 'cancelled';
      }
      // Retry files-only share (fixes Android WhatsApp rejecting combined text + PDF file)
      try {
        await navigator.share({ files: [doc.file] });
        setTimeout(() => URL.revokeObjectURL(doc.blobUrl), 30000);
        return 'shared';
      } catch (retryErr) {
        if (retryErr instanceof Error && retryErr.name === 'AbortError') {
          setTimeout(() => URL.revokeObjectURL(doc.blobUrl), 15000);
          return 'cancelled';
        }
      }
      // Fall through to native save / direct download
    }
  }

  await savePdfDocumentToDevice(doc.file, doc.blobUrl, doc.filename);
  setTimeout(() => URL.revokeObjectURL(doc.blobUrl), 60000);
  return 'downloaded';
}


