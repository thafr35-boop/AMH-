import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, FileDown, FileText, Image as ImageIcon, MessageCircle, Printer, X } from 'lucide-react';
import { BrandLogo } from './BrandLogo';
import { amountToArabicWords } from '../lib/arabicTafqeet';
import {
  clearBixolonDirectPrintMode,
  downloadWindowsSilentPrintBridge,
  printInvoiceThermalBixolon,
} from '../lib/bixolonThermalPrinter';
import {
  downloadDataUrlAsPng,
  downloadPdfBlobUrl,
  generateInvoiceImageBlob,
  generateInvoicePdfFile,
  shareImageFileWithText,
  sharePdfDocumentWithText,
} from '../lib/documentImage';
import { buildInvoiceWhatsAppMessage } from '../lib/whatsapp';
import {
  fetchBackgroundWaStatus,
  getCachedBackgroundWaStatus,
  getStrictBackgroundWaOnly,
  requestExpandBackgroundWaPanel,
  sendBackgroundWaDocument,
  sendBackgroundWaImage,
} from '../lib/whatsappBackgroundClient';
import { formatInvoiceRemainingAccountBalanceLabel } from '../lib/multiCurrencyStatement';
import { computePreviousAndCurrentBalanceForInvoice } from '../utils/balanceEngine';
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
  Voucher,
  WAREHOUSE_LABELS,
  WorkspaceSettings,
} from '../types/amh';

interface Props {
  invoice: Invoice;
  parties?: Party[];
  invoices?: Invoice[];
  vouchers?: Voucher[];
  settings: WorkspaceSettings;
  onClose: () => void;
  onOpenWhatsApp?: (invoice: Invoice) => void;
  autoPrint?: boolean;
}

export function InvoicePreviewModal({
  invoice,
  parties = [],
  invoices = [],
  vouchers = [],
  settings,
  onClose,
  onOpenWhatsApp,
  autoPrint = false,
}: Props) {
  const [template, setTemplate] = useState<InvoiceTemplateStyle>(
    invoice.templateStyle || settings.invoiceTemplate || 'crystal'
  );
  const [exportingImg, setExportingImg] = useState(false);
  const [imgFeedback, setImgFeedback] = useState<{
    kind: 'success' | 'warning';
    text: string;
    needsBridgeSetup?: boolean;
  } | null>(null);
  const autoPrintedRef = useRef(false);

  const showTimedFeedback = (
    kind: 'success' | 'warning',
    text: string,
    needsBridgeSetup = false,
    ms = 4000
  ) => {
    setImgFeedback({ kind, text, needsBridgeSetup });
    if (!needsBridgeSetup && ms > 0) {
      window.setTimeout(() => setImgFeedback(null), ms);
    }
  };

  const accent = settings.invoiceAccentColor || '#0369A1';
  const subtotal = invoice.subtotal ?? invoice.total;
  const discount = invoice.discount ?? 0;
  const tax = invoice.tax ?? 0;
  const taxRate = invoice.taxRate ?? settings.taxRate;

  const fxRate = invoice.exchangeRate && invoice.exchangeRate > 0 ? invoice.exchangeRate : 1;
  const isForeignCurrency = invoice.currency !== settings.baseCurrency;
  const totalQty = invoice.items.reduce((sum, it) => sum + (Number(it.qty) || 0), 0);
  const arabicWords = amountToArabicWords(invoice.total, invoice.currency);

  const remainingAccountBalanceText = formatInvoiceRemainingAccountBalanceLabel(
    invoice,
    parties,
    invoices,
    vouchers,
    settings
  );

  const txBalanceSnap = computePreviousAndCurrentBalanceForInvoice(
    invoice,
    parties,
    invoices,
    vouchers,
    settings
  );

  const handlePrint = async (allowBrowserFallback = false) => {
    if (template === 'thermal') {
      try {
        const res = await printInvoiceThermalBixolon(invoice, settings, {
          allowBrowserDialogFallback: allowBrowserFallback,
          remainingAccountBalanceText,
        });
        if (res?.message) {
          showTimedFeedback(
            res.ok ? 'success' : 'warning',
            res.message,
            Boolean(res.needsBridgeSetup),
            res.needsBridgeSetup ? 0 : 4000
          );
        }
      } catch (err) {
        showTimedFeedback(
          'warning',
          err instanceof Error ? `تعذر الطباعة الحرارية: ${err.message}` : 'تعذر الطباعة الحرارية.'
        );
      }
      return;
    }
    clearBixolonDirectPrintMode();
    window.focus();
    window.print();
  };

  const handleDownloadPdf = async () => {
    setExportingImg(true);
    try {
      const doc = await generateInvoicePdfFile(invoice, settings, template, {
        parties,
        invoices,
        vouchers,
        remainingAccountBalanceText,
      });
      if (doc) {
        downloadPdfBlobUrl(doc.blobUrl, doc.filename);
        setTimeout(() => URL.revokeObjectURL(doc.blobUrl), 25000);
        showTimedFeedback('success', `تم حفظ الفاتورة بصيغة PDF (${doc.filename}) بنجاح`, false, 3000);
      }
    } finally {
      setExportingImg(false);
    }
  };

  const resolveMatchedParty = () =>
    invoice.partyId
      ? parties.find((p) => p.id === invoice.partyId)
      : parties.find(
          (p) =>
            String(p.name || '').trim().toLowerCase() ===
            String(invoice.partyName || '').trim().toLowerCase()
        );

  const handleShareImageWithText = async () => {
    setExportingImg(true);
    try {
      const imgDoc = await generateInvoiceImageBlob(invoice, settings, template, {
        parties,
        invoices,
        vouchers,
        remainingAccountBalanceText,
      });
      if (!imgDoc) return;

      const matchedParty = resolveMatchedParty();
      const summaryText = buildInvoiceWhatsAppMessage(invoice, settings, {
        party: matchedParty,
        invoices,
        vouchers,
        includeTotalsSummary: true,
      });
      const targetPhone = (invoice.partyPhone || matchedParty?.phone || '').trim();
      const digitsOnly = targetPhone.replace(/\D+/g, '');

      if (digitsOnly.length >= 7) {
        let waStatus = getCachedBackgroundWaStatus();
        if (!waStatus.connected) {
          waStatus = await fetchBackgroundWaStatus();
        }
        if (waStatus.connected || waStatus.hasSavedSession) {
          const bgRes = await sendBackgroundWaImage(
            targetPhone,
            imgDoc.blob,
            summaryText.slice(0, 3400),
            settings.whatsappCountryCode || '967',
            {
              recipientLabel: invoice.partyName,
              title: `هل تريد إرسال صورة الفاتورة (${invoice.invoiceNo}) عبر واتساب؟`,
              attachmentLabel: imgDoc.filename,
            }
          );
          if (bgRes.cancelledByUser) {
            showTimedFeedback('warning', 'تم إلغاء الإرسال بناءً على اختيارك.', false, 3000);
            return;
          }
          if (bgRes.ok) {
            showTimedFeedback(
              'success',
              `تم إرسال صورة الفاتورة الكاملة مع النص التفصيلي صامتاً عبر واتساب إلى ${bgRes.phone} ✓`,
              false,
              4500
            );
            return;
          }
          if (getStrictBackgroundWaOnly()) {
            requestExpandBackgroundWaPanel();
            showTimedFeedback(
              'warning',
              `تعذر إرسال صورة الفاتورة بالخلفية: ${bgRes.error || 'تأكد من اتصال واتساب بالخلفية.'}`,
              false,
              5500
            );
            return;
          }
        }
      }

      const outcome = await shareImageFileWithText(
        imgDoc.dataUrl,
        imgDoc.filename,
        `فاتورة ${invoice.invoiceNo}`,
        summaryText
      );
      if (outcome === 'shared') {
        showTimedFeedback('success', `تمت مشاركة صورة الفاتورة الكاملة مع النص بنجاح`, false, 3500);
      } else if (outcome === 'unsupported') {
        downloadDataUrlAsPng(imgDoc.dataUrl, imgDoc.filename);
        if (summaryText && navigator.clipboard) {
          void navigator.clipboard.writeText(summaryText).catch(() => {});
        }
        showTimedFeedback(
          'success',
          `تم تنزيل صورة الفاتورة الكاملة (${imgDoc.filename}) ونسخ النص التفصيلي للإرسال`,
          false,
          4000
        );
      }
    } finally {
      setExportingImg(false);
    }
  };

  const handleSharePdf = async () => {
    setExportingImg(true);
    try {
      const doc = await generateInvoicePdfFile(invoice, settings, template, {
        parties,
        invoices,
        vouchers,
        remainingAccountBalanceText,
      });
      if (doc) {
        const matchedParty = resolveMatchedParty();
        const summaryText = buildInvoiceWhatsAppMessage(invoice, settings, {
          party: matchedParty,
          invoices,
          vouchers,
          includeTotalsSummary: true,
        });
        const targetPhone = (invoice.partyPhone || matchedParty?.phone || '').trim();
        const digitsOnly = targetPhone.replace(/\D+/g, '');

        if (digitsOnly.length >= 7) {
          let waStatus = getCachedBackgroundWaStatus();
          if (!waStatus.connected) {
            waStatus = await fetchBackgroundWaStatus();
          }
          if (waStatus.connected || waStatus.hasSavedSession) {
            const bgRes = await sendBackgroundWaDocument(
              targetPhone,
              doc.file,
              doc.filename,
              summaryText.slice(0, 3400),
              settings.whatsappCountryCode || '967',
              {
                recipientLabel: invoice.partyName,
                title: `هل تريد إرسال ملف الفاتورة PDF (${invoice.invoiceNo}) عبر واتساب؟`,
              }
            );
            if (bgRes.cancelledByUser) {
              URL.revokeObjectURL(doc.blobUrl);
              showTimedFeedback('warning', 'تم إلغاء إرسال ملف PDF بناءً على اختيارك.', false, 3000);
              return;
            }
            if (bgRes.ok) {
              URL.revokeObjectURL(doc.blobUrl);
              showTimedFeedback(
                'success',
                `تم إرسال ملف الفاتورة PDF (${bgRes.fileName || doc.filename}) تلقائياً عبر واتساب إلى ${bgRes.phone} ✓`,
                false,
                4500
              );
              return;
            }
            if (getStrictBackgroundWaOnly()) {
              URL.revokeObjectURL(doc.blobUrl);
              requestExpandBackgroundWaPanel();
              showTimedFeedback(
                'warning',
                `تعذر إرسال ملف الفاتورة PDF تلقائياً: ${bgRes.error || 'تأكد من اتصال واتساب بالخلفية.'}`,
                false,
                5500
              );
              return;
            }
          }
        }

        const outcome = await sharePdfDocumentWithText(
          doc,
          `فاتورة ${invoice.invoiceNo}`,
          summaryText
        );
        if (outcome === 'shared') {
          showTimedFeedback('success', `تمت مشاركة ملف الفاتورة PDF (${doc.filename}) بنجاح`, false, 3500);
        } else if (outcome === 'downloaded') {
          showTimedFeedback('success', `تم تنزيل ملف PDF (${doc.filename}) ونسخ ملخص الفاتورة للإرسال`, false, 3500);
        }
      }
    } finally {
      setExportingImg(false);
    }
  };

  useEffect(() => {
    document.body.classList.add('amh-modal-print');
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleEsc);
    return () => {
      window.removeEventListener('keydown', handleEsc);
      if (document.querySelectorAll('.amh-print-portal').length <= 1) {
        document.body.classList.remove('amh-modal-print');
      }
    };
  }, [onClose]);

  useEffect(() => {
    if (!autoPrint || autoPrintedRef.current) return;
    autoPrintedRef.current = true;
    let rafId = 0;
    if (template === 'thermal') {
      void printInvoiceThermalBixolon(invoice, settings, {
        remainingAccountBalanceText,
      })
        .then((res) => {
          if (res?.message) {
            showTimedFeedback(
              res.ok ? 'success' : 'warning',
              res.message,
              Boolean(res.needsBridgeSetup),
              res.needsBridgeSetup ? 0 : 4000
            );
          }
        })
        .catch((err) => {
          showTimedFeedback(
            'warning',
            err instanceof Error ? `تعذر الطباعة الحرارية: ${err.message}` : 'تعذر الطباعة الحرارية.'
          );
        });
    } else {
      clearBixolonDirectPrintMode();
      rafId = window.requestAnimationFrame(() => {
        window.focus();
        window.print();
      });
    }
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [autoPrint, invoice, remainingAccountBalanceText, settings, template]);

  const modalContent = (
    <div
      className="amh-print-portal fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto"
      dir="rtl"
    >
      <div className="bg-white rounded-xl border border-slate-200 w-full max-w-4xl max-h-[94dvh] flex flex-col overflow-hidden print-only-container">
        {/* Top Action Bar (Hidden on Print) */}
        <div className="no-print px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 bg-slate-50">
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-display font-bold text-slate-900 text-sm">
              معاينة الفاتورة — <span className="font-mono-num">{invoice.invoiceNo}</span>
            </span>
            <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
              {(
                [
                  ['crystal', 'كريستال الرسمي A4'],
                  ['modern', 'قالب عصري'],
                  ['classic', 'قالب كلاسيكي'],
                  ['thermal', 'حراري 80mm'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setTemplate(key)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    template === key
                      ? 'bg-white text-slate-900 shadow-xs font-semibold'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={exportingImg}
              onClick={() => void handleShareImageWithText()}
              className="px-3 py-1.5 text-xs font-bold bg-emerald-700 text-white rounded-lg hover:bg-emerald-800 transition-colors flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
              title="إرسال صورة الفاتورة الكاملة مع النص التفصيلي بالوضع الصامت"
            >
              <ImageIcon className="w-3.5 h-3.5" />
              <span>إرسال صورة + نص</span>
            </button>
            <button
              type="button"
              disabled={exportingImg}
              onClick={() => void handleSharePdf()}
              className="px-3 py-1.5 text-xs font-bold bg-indigo-700 text-white rounded-lg hover:bg-indigo-800 transition-colors flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>إرسال PDF</span>
            </button>
            <button
              type="button"
              disabled={exportingImg}
              onClick={() => void handleDownloadPdf()}
              className="px-2.5 py-1.5 text-xs font-medium bg-indigo-50 border border-indigo-200 text-indigo-900 rounded-lg hover:bg-indigo-100 transition-colors flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
            >
              <FileDown className="w-3.5 h-3.5 text-indigo-700" />
              <span>تحميل PDF</span>
            </button>
            {onOpenWhatsApp && (
              <button
                type="button"
                onClick={() => onOpenWhatsApp(invoice)}
                className="px-3 py-1.5 text-xs font-medium bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 transition-colors flex items-center gap-1.5 whitespace-nowrap"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                <span>إرسال واتساب</span>
              </button>
            )}
            <button
              type="button"
              onClick={async () => {
                setTemplate('thermal');
                try {
                  const res = await printInvoiceThermalBixolon(invoice, settings, {
                    remainingAccountBalanceText,
                  });
                  showTimedFeedback(
                    res.ok ? 'success' : 'warning',
                    res.message,
                    Boolean(res.needsBridgeSetup),
                    res.needsBridgeSetup ? 0 : 4000
                  );
                } catch (err) {
                  showTimedFeedback(
                    'warning',
                    err instanceof Error ? `تعذر الطباعة الحرارية: ${err.message}` : 'تعذر الطباعة الحرارية.'
                  );
                }
              }}
              className="px-3 py-1.5 text-xs font-bold bg-amber-600 text-white rounded-lg hover:bg-amber-700 transition-colors flex items-center gap-1.5 whitespace-nowrap shadow-xs"
              title="طباعة حرارية مباشرة على طابعة BIXOLON 80mm / 58mm مع القص التلقائي"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>طباعة بكسولون حراري</span>
            </button>
            <button
              type="button"
              onClick={() => {
                downloadWindowsSilentPrintBridge();
                showTimedFeedback(
                  'success',
                  'تم تحميل AMH-Direct-Print.bat — شغّله مرة واحدة على الكمبيوتر لتفعيل الطباعة الصامتة المباشرة على BIXOLON بدون نافذة!',
                  false,
                  5500
                );
              }}
              className="px-2.5 py-1.5 text-xs font-bold bg-slate-800 text-amber-300 rounded-lg hover:bg-slate-900 transition-colors whitespace-nowrap"
              title="تحميل جسر الطباعة الصامتة لويندوز لطابعة BIXOLON"
            >
              تفعيل بدون نافذة
            </button>
            <button
              type="button"
              onClick={() => void handlePrint(false)}
              className="px-3 py-1.5 text-xs font-medium bg-sky-700 text-white rounded-lg hover:bg-sky-800 transition-colors flex items-center gap-1.5 whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>{template === 'thermal' ? 'طباعة حرارية' : 'طباعة A4'}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="إغلاق"
              className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-200/70"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {imgFeedback && (
          <div
            className={`no-print px-5 py-2 border-b text-xs font-medium flex flex-wrap items-center justify-between gap-2 ${
              imgFeedback.kind === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-amber-50 border-amber-300 text-amber-950'
            }`}
          >
            <div className="flex items-center gap-1.5">
              <Check className="w-3.5 h-3.5 shrink-0" />
              <span>{imgFeedback.text}</span>
            </div>
            {imgFeedback.needsBridgeSetup && (
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => downloadWindowsSilentPrintBridge()}
                  className="px-2.5 py-1 rounded bg-slate-900 text-amber-300 font-bold hover:bg-slate-800"
                >
                  تفعيل بدون نافذة (AMH-Direct-Print.bat)
                </button>
                <button
                  type="button"
                  onClick={() => void handlePrint(true)}
                  className="px-2.5 py-1 rounded bg-white border border-amber-400 text-amber-950 font-semibold hover:bg-amber-100"
                >
                  طباعة عبر المتصفح (لمرة واحدة)
                </button>
              </div>
            )}
          </div>
        )}

        {/* Printable Invoice Canvas */}
        <div className="print-scroll-body flex-1 overflow-y-auto p-6 bg-slate-100/60 print:p-0 print:bg-white">
          {template === 'crystal' ? (
            /* ===================================================================== */
            /* CRYSTAL ACCOUNTING EXACT A4 INVOICE TEMPLATE                          */
            /* ===================================================================== */
            <div className="mx-auto bg-white max-w-3xl p-4 sm:p-5 print:p-0 text-slate-900">
              <div className="border-2 border-slate-900 p-1">
                <div className="border border-slate-500 p-5 sm:p-6 space-y-3.5">
                  {/* Top Crystal Header Strip */}
                  <div
                    className="h-2 w-full -mt-1 mb-1"
                    style={{ backgroundColor: accent }}
                  />

                  {/* 3-Column Crystal Header: Company Info | Framed Title | Metadata Grid */}
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-center pb-3.5 border-b-2 border-slate-900">
                    {/* Right: Logo + Company Name & Details */}
                    <div className="sm:col-span-5 flex items-start gap-3">
                      <BrandLogo
                        logoUrl={settings.companyLogo}
                        companyName={settings.companyName}
                        accentColor={accent}
                        size="lg"
                      />
                      <div className="space-y-0.5 min-w-0">
                        <h2
                          className="font-display text-lg font-extrabold leading-tight"
                          style={{ color: accent }}
                        >
                          {settings.companyName}
                        </h2>
                        {settings.invoiceHeaderNote && (
                          <p className="text-[11px] font-medium text-slate-700 leading-snug">
                            {settings.invoiceHeaderNote}
                          </p>
                        )}
                        {settings.companyAddress && (
                          <p className="text-[11px] text-slate-600 leading-snug">
                            {settings.companyAddress}
                          </p>
                        )}
                        <div className="text-[11px] text-slate-700 flex flex-wrap gap-x-2 font-medium">
                          {settings.companyPhone && (
                            <span className="font-mono-num" dir="ltr">
                              {settings.companyPhone}
                            </span>
                          )}
                          {settings.taxNumber && (
                            <span>
                              الرقم الضريبي: <span className="font-mono-num">{settings.taxNumber}</span>
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Center: Double-Framed Crystal Invoice Title Box */}
                    <div className="sm:col-span-3 flex flex-col items-center justify-center">
                      <div
                        className="w-full text-center border-2 p-0.5 bg-white shadow-2xs"
                        style={{ borderColor: accent }}
                      >
                        <div
                          className="border px-3 py-2 bg-slate-50"
                          style={{ borderColor: accent }}
                        >
                          <div
                            className="font-display text-base font-extrabold tracking-tight"
                            style={{ color: accent }}
                          >
                            {INVOICE_TYPE_LABELS[invoice.invoiceType]}
                          </div>
                          <div className="text-[11px] font-bold text-slate-700 mt-0.5 border-t border-slate-300 pt-0.5">
                            {PAYMENT_METHOD_LABELS[invoice.paymentMethod]}
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Left: Structured Crystal Invoice Metadata Table */}
                    <div className="sm:col-span-4">
                      <table className="w-full text-[11px] border-collapse border border-slate-500">
                        <tbody>
                          <tr className="border-b border-slate-400">
                            <td className="bg-slate-100 font-bold text-slate-800 px-2 py-1 border-l border-slate-400 w-24">
                              رقم الفاتورة
                            </td>
                            <td
                              className="px-2 py-1 font-mono-num font-bold text-slate-900 text-left"
                              dir="ltr"
                            >
                              {invoice.invoiceNo}
                            </td>
                          </tr>
                          <tr className="border-b border-slate-400">
                            <td className="bg-slate-100 font-bold text-slate-800 px-2 py-1 border-l border-slate-400">
                              التاريخ
                            </td>
                            <td
                              className="px-2 py-1 font-mono-num font-semibold text-slate-800 text-left"
                              dir="ltr"
                            >
                              {invoice.date}
                            </td>
                          </tr>
                          <tr className="border-b border-slate-400">
                            <td className="bg-slate-100 font-bold text-slate-800 px-2 py-1 border-l border-slate-400">
                              العملة
                            </td>
                            <td className="px-2 py-1 font-semibold text-slate-800 text-left">
                              {CURRENCY_NAMES[invoice.currency]}
                              {isForeignCurrency ? ` (صرف: ${fxRate})` : ''}
                            </td>
                          </tr>
                          <tr className="border-b border-slate-400">
                            <td className="bg-slate-100 font-bold text-slate-800 px-2 py-1 border-l border-slate-400">
                              المستودع
                            </td>
                            <td className="px-2 py-1 font-semibold text-slate-800 text-left">
                              {WAREHOUSE_LABELS[invoice.warehouse]}
                            </td>
                          </tr>
                          <tr>
                            <td className="bg-slate-100 font-bold text-slate-800 px-2 py-1 border-l border-slate-400">
                              الصندوق / الحساب
                            </td>
                            <td className="px-2 py-1 font-semibold text-slate-800 text-left">
                              {CASHBOX_LABELS[invoice.cashbox || 'main']}
                            </td>
                          </tr>
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Crystal Bordered Customer / Supplier & Account Bar */}
                  <table className="w-full border-collapse border border-slate-500 text-xs">
                    <tbody>
                      <tr>
                        <td className="bg-slate-100 font-bold text-slate-800 px-3 py-1.5 border border-slate-400 w-28 whitespace-nowrap">
                          {invoice.invoiceType === 'purchase' ||
                          invoice.invoiceType === 'purchase_return'
                            ? 'المورد / السادة'
                            : 'العميل / السادة'}
                        </td>
                        <td className="px-3 py-1.5 font-bold text-slate-900 border border-slate-400">
                          {invoice.partyName}
                        </td>
                        <td className="bg-slate-100 font-bold text-slate-800 px-2.5 py-1.5 border border-slate-400 w-20 whitespace-nowrap">
                          رقم الهاتف
                        </td>
                        <td
                          className="px-2.5 py-1.5 font-mono-num font-semibold text-slate-800 border border-slate-400 w-36 text-left"
                          dir="ltr"
                        >
                          {invoice.partyPhone || '—'}
                        </td>
                        <td className="bg-slate-100 font-bold text-slate-800 px-2.5 py-1.5 border border-slate-400 w-20 whitespace-nowrap">
                          المسجِّل
                        </td>
                        <td className="px-2.5 py-1.5 font-semibold text-slate-800 border border-slate-400 w-28">
                          {invoice.recordedBy || 'المدير'}
                        </td>
                      </tr>
                    </tbody>
                  </table>

                  {/* Crystal Full-Bordered Accounting Items Grid (7 Columns) */}
                  <table className="w-full border-collapse border border-slate-600 text-xs">
                    <thead>
                      <tr
                        className="text-white"
                        style={{ backgroundColor: '#1E293B' }}
                      >
                        <th className="py-2 px-2 text-center font-bold border border-slate-500 w-9">
                          م
                        </th>
                        <th className="py-2 px-2 text-center font-bold border border-slate-500 w-24">
                          رمز الصنف
                        </th>
                        <th className="py-2 px-3 text-right font-bold border border-slate-500">
                          البيان / اسم الصنف والرقم التسلسلي
                        </th>
                        <th className="py-2 px-2 text-center font-bold border border-slate-500 w-16">
                          الوحدة
                        </th>
                        <th className="py-2 px-2 text-center font-bold border border-slate-500 w-16">
                          الكمية
                        </th>
                        <th className="py-2 px-2.5 text-left font-bold border border-slate-500 w-28">
                          سعر الوحدة
                        </th>
                        <th className="py-2 px-2.5 text-left font-bold border border-slate-500 w-28">
                          الإجمالي
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {invoice.items.map((item, i) => (
                        <tr
                          key={`${item.productId}-${i}`}
                          className={i % 2 === 1 ? 'bg-slate-50' : 'bg-white'}
                        >
                          <td className="py-1.5 px-2 text-center font-mono-num font-semibold text-slate-700 border border-slate-400">
                            {i + 1}
                          </td>
                          <td
                            className="py-1.5 px-2 text-center font-mono-num text-[11px] text-slate-700 border border-slate-400"
                            dir="ltr"
                          >
                            {item.sku || '—'}
                          </td>
                          <td className="py-1.5 px-3 text-right border border-slate-400">
                            <div className="font-bold text-slate-900">{item.name}</div>
                            {item.note && item.note.trim() && (
                              <div className="text-[10px] text-slate-700 mt-0.5 leading-snug">
                                ملاحظة: {item.note.trim()}
                              </div>
                            )}
                            {settings.showImeiOnInvoice !== false && item.imei && (
                              <div
                                className="text-[10px] text-slate-700 font-mono-num mt-0.5"
                                dir="ltr"
                              >
                                IMEI / SN: {item.imei}
                              </div>
                            )}
                          </td>
                          <td className="py-1.5 px-2 text-center text-[11px] font-semibold text-slate-700 border border-slate-400">
                            {item.imei ? 'جهاز' : 'قطعة'}
                          </td>
                          <td className="py-1.5 px-2 text-center font-mono-num font-bold text-slate-900 border border-slate-400">
                            {item.qty}
                          </td>
                          <td
                            className="py-1.5 px-2.5 text-left font-mono-num font-semibold text-slate-800 border border-slate-400"
                            dir="ltr"
                          >
                            {formatMoney(item.unitPrice, invoice.currency)}
                          </td>
                          <td
                            className="py-1.5 px-2.5 text-left font-mono-num font-bold text-slate-900 border border-slate-400 bg-slate-50/70"
                            dir="ltr"
                          >
                            {formatMoney(item.total, invoice.currency)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="bg-slate-100 font-bold text-slate-900 border-t-2 border-slate-600">
                        <td
                          colSpan={4}
                          className="py-2 px-3 text-right border border-slate-400"
                        >
                          إجمالي عدد البنود ({invoice.items.length} صنف)
                        </td>
                        <td className="py-2 px-2 text-center font-mono-num border border-slate-400">
                          {totalQty}
                        </td>
                        <td className="py-2 px-2.5 text-left text-[11px] text-slate-700 border border-slate-400">
                          مجموع الأصناف
                        </td>
                        <td
                          className="py-2 px-2.5 text-left font-mono-num text-slate-900 border border-slate-400"
                          dir="ltr"
                        >
                          {formatMoney(subtotal, invoice.currency)}
                        </td>
                      </tr>
                    </tfoot>
                  </table>

                  {/* Bottom 2-Column Crystal Footer: Arabic Tafqeet & Notes | Bordered Totals Box */}
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-stretch pt-1">
                    {/* Right: Arabic Tafqeet + Notes + Policy */}
                    <div className="sm:col-span-7 flex flex-col justify-between gap-2.5">
                      <div className="border border-slate-500 overflow-hidden">
                        <div className="bg-slate-100 px-3 py-1.5 text-[11px] font-bold text-slate-800 border-b border-slate-400">
                          مبلغ الفاتورة كتابةً (التفقيط)
                        </div>
                        <div className="px-3 py-2 text-xs font-bold text-slate-900 leading-relaxed bg-slate-50/40">
                          {arabicWords}
                        </div>
                      </div>

                      <div className="border border-slate-400 p-2.5 text-[11px] text-slate-700 space-y-1 flex-1">
                        {invoice.notes ? (
                          <p className="text-slate-900">
                            <span className="font-bold">بيان / ملاحظات الفاتورة:</span> {invoice.notes}
                          </p>
                        ) : (
                          <p className="text-slate-500">بيان / ملاحظات: —</p>
                        )}
                        {settings.invoiceFooterNote && (
                          <p className="leading-relaxed border-t border-slate-200 pt-1 text-slate-600">
                            {settings.invoiceFooterNote}
                          </p>
                        )}
                      </div>
                    </div>

                    {/* Left: Crisp Bordered Crystal Totals Table */}
                    <div className="sm:col-span-5">
                      <table className="w-full text-xs border-collapse border border-slate-600">
                        <tbody>
                          <tr className="border-b border-slate-400">
                            <td className="bg-slate-100 px-3 py-1.5 font-bold text-slate-800 border-l border-slate-400">
                              الإجمالي قبل الخصم
                            </td>
                            <td
                              className="px-3 py-1.5 font-mono-num font-semibold text-left text-slate-900"
                              dir="ltr"
                            >
                              {formatMoney(subtotal, invoice.currency)}
                            </td>
                          </tr>
                          <tr className="border-b border-slate-400">
                            <td className="bg-slate-100 px-3 py-1.5 font-bold text-slate-800 border-l border-slate-400">
                              الخصم الممنوح
                            </td>
                            <td
                              className="px-3 py-1.5 font-mono-num font-semibold text-left text-amber-700"
                              dir="ltr"
                            >
                              {discount > 0 ? `-${formatMoney(discount, invoice.currency)}` : '0'}
                            </td>
                          </tr>
                          {settings.showTaxOnInvoice !== false && tax > 0 && (
                            <tr className="border-b border-slate-400">
                              <td className="bg-slate-100 px-3 py-1.5 font-bold text-slate-800 border-l border-slate-400">
                                الضريبة ({taxRate}%)
                              </td>
                              <td
                                className="px-3 py-1.5 font-mono-num font-semibold text-left text-slate-900"
                                dir="ltr"
                              >
                                {formatMoney(tax, invoice.currency)}
                              </td>
                            </tr>
                          )}
                          <tr
                            className="border-b border-slate-600 text-white font-bold"
                            style={{ backgroundColor: accent }}
                          >
                            <td className="px-3 py-2 border-l border-white/25">صافي قيمة الفاتورة</td>
                            <td
                              className="px-3 py-2 font-mono-num text-left text-sm"
                              dir="ltr"
                            >
                              {formatMoney(invoice.total, invoice.currency)}
                            </td>
                          </tr>
                          {isForeignCurrency && (
                            <tr className="border-b border-slate-400 bg-sky-50/70 text-[11px]">
                              <td className="px-3 py-1.5 font-semibold text-slate-800 border-l border-slate-400">
                                المعادل ({settings.baseCurrency}) @ {fxRate}
                              </td>
                              <td
                                className="px-3 py-1.5 font-mono-num font-bold text-left text-sky-900"
                                dir="ltr"
                              >
                                {formatMoney(
                                  convertToBase(invoice.total, fxRate),
                                  settings.baseCurrency
                                )}
                              </td>
                            </tr>
                          )}
                          <tr className="border-b border-slate-400">
                            <td className="bg-slate-100 px-3 py-1.5 font-bold text-slate-800 border-l border-slate-400">
                              المبلغ المدفوع
                            </td>
                            <td
                              className="px-3 py-1.5 font-mono-num font-bold text-left text-emerald-700"
                              dir="ltr"
                            >
                              {formatMoney(invoice.paidAmount, invoice.currency)}
                            </td>
                          </tr>
                          <tr>
                            <td className="bg-slate-200/80 px-3 py-1.5 font-bold text-slate-900 border-l border-slate-400">
                              المتبقي على الحساب
                            </td>
                            <td
                              className={`px-3 py-1.5 font-mono-num font-bold text-left ${
                                invoice.remainingAmount > 0 ? 'text-red-700' : 'text-emerald-700'
                              }`}
                              dir="ltr"
                            >
                              {formatMoney(invoice.remainingAmount, invoice.currency)}
                            </td>
                          </tr>
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Crystal 3-Column Signatures Footer */}
                  <div className="pt-4 mt-2 border-t-2 border-slate-800 grid grid-cols-3 gap-4 text-center text-xs text-slate-800">
                    <div>
                      <div className="font-bold">المحاسب / البائع ({invoice.recordedBy || 'المدير'})</div>
                      <div className="mt-6 border-b border-dashed border-slate-500 mx-4" />
                    </div>
                    <div>
                      <div className="font-bold">أمين المستودع / الختم الرسمي</div>
                      <div className="mt-6 border-b border-dashed border-slate-500 mx-4" />
                    </div>
                    <div>
                      <div className="font-bold">توقيع المستلم / العميل</div>
                      <div className="mt-6 border-b border-dashed border-slate-500 mx-4" />
                    </div>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            /* ===================================================================== */
            /* MODERN / CLASSIC / THERMAL TEMPLATES                                  */
            /* ===================================================================== */
            <div
              className={`mx-auto bg-white border border-slate-200 print:border-0 ${
                template === 'thermal'
                  ? 'max-w-[340px] p-5 text-xs'
                  : 'max-w-3xl p-8 text-sm'
              }`}
            >
              {/* Header */}
              {template === 'modern' ? (
                <div
                  className="pb-6 mb-6 border-b-2 flex items-start justify-between gap-6"
                  style={{ borderColor: accent }}
                >
                  <div className="flex items-start gap-3.5">
                    <BrandLogo
                      logoUrl={settings.companyLogo}
                      companyName={settings.companyName}
                      accentColor={accent}
                      size="lg"
                    />
                    <div className="space-y-1">
                      <h2 className="font-display text-2xl font-bold" style={{ color: accent }}>
                        {settings.companyName}
                      </h2>
                      {settings.invoiceHeaderNote && (
                        <p className="text-xs text-slate-600">{settings.invoiceHeaderNote}</p>
                      )}
                      <p className="text-xs text-slate-500">
                        {settings.companyAddress}
                        {settings.companyPhone ? ` · ${settings.companyPhone}` : ''}
                      </p>
                      {settings.taxNumber && (
                        <p className="text-xs text-slate-500">
                          الرقم الضريبي: <span className="font-mono-num">{settings.taxNumber}</span>
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="text-left space-y-1 shrink-0">
                    <div className="text-base font-display font-bold text-slate-900">
                      {INVOICE_TYPE_LABELS[invoice.invoiceType]}
                    </div>
                    <div className="font-mono-num text-sm font-semibold" style={{ color: accent }}>
                      {invoice.invoiceNo}
                    </div>
                    <div className="text-xs text-slate-500 font-mono-num">{invoice.date}</div>
                  </div>
                </div>
              ) : template === 'classic' ? (
                <div className="pb-5 mb-6 border-b border-slate-900 text-center space-y-1.5">
                  <div className="flex justify-center">
                    <BrandLogo
                      logoUrl={settings.companyLogo}
                      companyName={settings.companyName}
                      accentColor="#0F172A"
                      size="md"
                    />
                  </div>
                  <h2 className="font-display text-2xl font-bold text-slate-900">
                    {settings.companyName}
                  </h2>
                  <p className="text-xs text-slate-600">
                    {settings.companyAddress} · هاتف: {settings.companyPhone}
                    {settings.taxNumber ? ` · الرقم الضريبي: ${settings.taxNumber}` : ''}
                  </p>
                  <div className="pt-2 flex items-center justify-between text-xs border-t border-slate-200 mt-3">
                    <span className="font-bold text-slate-900">
                      {INVOICE_TYPE_LABELS[invoice.invoiceType]}
                    </span>
                    <span className="font-mono-num font-semibold">رقم: {invoice.invoiceNo}</span>
                    <span className="font-mono-num">التاريخ: {invoice.date}</span>
                  </div>
                </div>
              ) : (
                <div className="pb-3 mb-3 border-b border-dashed border-slate-400 text-center space-y-1">
                  <div className="flex justify-center mb-1">
                    <BrandLogo
                      logoUrl={settings.companyLogo}
                      companyName={settings.companyName}
                      accentColor="#0F172A"
                      size="sm"
                    />
                  </div>
                  <div className="font-display text-base font-bold text-slate-900">
                    {settings.companyName}
                  </div>
                  <div className="text-[11px] text-slate-600" dir="ltr">
                    {settings.companyPhone}
                  </div>
                  {settings.taxNumber && (
                    <div className="text-[11px] text-slate-600 font-mono-num">
                      VAT: {settings.taxNumber}
                    </div>
                  )}
                  <div className="pt-1 font-semibold text-slate-900">
                    {INVOICE_TYPE_LABELS[invoice.invoiceType]} —{' '}
                    <span className="font-mono-num">{invoice.invoiceNo}</span>
                  </div>
                  <div className="text-[11px] text-slate-500 font-mono-num">{invoice.date}</div>
                </div>
              )}

              {/* Party & Payment Meta */}
              <div
                className={`grid gap-3 mb-6 pb-4 border-b border-slate-200 ${
                  template === 'thermal'
                    ? 'grid-cols-1 text-[11px]'
                    : 'grid-cols-2 sm:grid-cols-4 text-xs'
                }`}
              >
                <div>
                  <div className="text-slate-500">العميل / المورد</div>
                  <div className="font-semibold text-slate-900 mt-0.5">{invoice.partyName}</div>
                </div>
                <div>
                  <div className="text-slate-500">طريقة الدفع</div>
                  <div className="font-semibold text-slate-900 mt-0.5">
                    {PAYMENT_METHOD_LABELS[invoice.paymentMethod]}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">المستودع</div>
                  <div className="font-semibold text-slate-900 mt-0.5">
                    {WAREHOUSE_LABELS[invoice.warehouse]}
                  </div>
                </div>
                {invoice.partyPhone && (
                  <div>
                    <div className="text-slate-500">رقم الهاتف / واتساب</div>
                    <div className="font-mono-num text-slate-900 mt-0.5 truncate" dir="ltr">
                      {invoice.partyPhone}
                    </div>
                  </div>
                )}
              </div>

              {/* Line Items Table */}
              <table className="w-full border-collapse mb-6">
                <thead>
                  <tr className="border-b border-slate-300 text-xs text-slate-600">
                    <th className="py-2 text-right font-semibold">الصنف</th>
                    <th className="py-2 text-center font-semibold">الكمية</th>
                    <th className="py-2 text-left font-semibold">السعر</th>
                    <th className="py-2 text-left font-semibold">الإجمالي</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {invoice.items.map((item, i) => (
                    <tr key={`${item.productId}-${i}`}>
                      <td className="py-2.5 text-right">
                        <div className="font-medium text-slate-900">{item.name}</div>
                        {item.note && item.note.trim() && (
                          <div className="text-[11px] text-slate-600 mt-0.5 leading-snug">
                            ملاحظة: {item.note.trim()}
                          </div>
                        )}
                        {settings.showImeiOnInvoice !== false && item.imei && (
                          <div
                            className="text-[11px] text-slate-500 font-mono-num mt-0.5"
                            dir="ltr"
                          >
                            IMEI: {item.imei}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 text-center font-mono-num text-slate-700">
                        {item.qty}
                      </td>
                      <td className="py-2.5 text-left font-mono-num text-slate-700" dir="ltr">
                        {formatMoney(item.unitPrice, invoice.currency)}
                      </td>
                      <td
                        className="py-2.5 text-left font-mono-num font-semibold text-slate-900"
                        dir="ltr"
                      >
                        {formatMoney(item.total, invoice.currency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              {/* Totals Summary */}
              <div
                className={`space-y-1.5 border-t border-slate-300 pt-4 ${
                  template === 'thermal' ? '' : 'max-w-xs mr-auto'
                }`}
              >
                <div className="flex items-center justify-between text-xs text-slate-600">
                  <span>المجموع الفرعي</span>
                  <span className="font-mono-num" dir="ltr">
                    {formatMoney(subtotal, invoice.currency)}
                  </span>
                </div>
                {discount > 0 && (
                  <div className="flex items-center justify-between text-xs text-slate-600">
                    <span>الخصم</span>
                    <span className="font-mono-num" dir="ltr">
                      -{formatMoney(discount, invoice.currency)}
                    </span>
                  </div>
                )}
                {settings.showTaxOnInvoice !== false && tax > 0 && (
                  <div className="flex items-center justify-between text-xs text-slate-600">
                    <span>ضريبة القيمة المضافة ({taxRate}%)</span>
                    <span className="font-mono-num" dir="ltr">
                      {formatMoney(tax, invoice.currency)}
                    </span>
                  </div>
                )}
                <div className="flex items-center justify-between pt-2 border-t border-slate-200 font-bold text-slate-900 text-base">
                  <span>الإجمالي النهائي</span>
                  <span
                    className="font-mono-num"
                    dir="ltr"
                    style={{ color: template === 'modern' ? accent : undefined }}
                  >
                    {formatMoney(invoice.total, invoice.currency)}
                  </span>
                </div>
                {isForeignCurrency && (
                  <div className="flex items-center justify-between text-[11px] text-slate-600 pt-1">
                    <span>
                      سعر الصرف (
                      <span className="font-mono-num" dir="ltr">
                        1 {invoice.currency} = {fxRate} {settings.baseCurrency}
                      </span>
                      )
                    </span>
                    <span className="font-mono-num font-semibold text-slate-800" dir="ltr">
                      ≈ {formatMoney(convertToBase(invoice.total, fxRate), settings.baseCurrency)}
                    </span>
                  </div>
                )}
                <div className="flex items-center justify-between text-xs text-slate-600 pt-1">
                  <span>المدفوع</span>
                  <span className="font-mono-num text-emerald-700 font-medium" dir="ltr">
                    {formatMoney(invoice.paidAmount, invoice.currency)}
                  </span>
                </div>
                <div className="flex items-center justify-between text-xs text-slate-600">
                  <span>المتبقي ذمة</span>
                  <span
                    className={`font-mono-num font-semibold ${
                      invoice.remainingAmount > 0 ? 'text-amber-700' : 'text-emerald-700'
                    }`}
                    dir="ltr"
                  >
                    {formatMoney(invoice.remainingAmount, invoice.currency)}
                  </span>
                </div>
                {txBalanceSnap && (
                  <div className="mt-1.5 pt-1.5 border-t border-slate-200 space-y-1 text-[11px] text-slate-700">
                    <div className="flex items-center justify-between">
                      <span>الرصيد السابق ({txBalanceSnap.currency}):</span>
                      <span className="font-mono-num font-semibold" dir="ltr">
                        {formatMoney(txBalanceSnap.previousBalance, txBalanceSnap.currency)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span>الرصيد الحالي ({txBalanceSnap.currency}):</span>
                      <span className="font-mono-num font-bold text-slate-900" dir="ltr">
                        {formatMoney(txBalanceSnap.currentBalance, txBalanceSnap.currency)}
                      </span>
                    </div>
                  </div>
                )}
                <div className="mt-2 px-2.5 py-1.5 border-2 border-double border-slate-900 rounded text-center text-[11px] font-bold text-slate-900 bg-slate-50">
                  {remainingAccountBalanceText}
                </div>
              </div>

              {/* Footer / Notes */}
              {(invoice.notes || settings.invoiceFooterNote) && (
                <div className="mt-6 pt-4 border-t border-dashed border-slate-300 space-y-1 text-xs text-slate-500">
                  {invoice.notes && <p className="text-slate-700">ملاحظات: {invoice.notes}</p>}
                  {settings.invoiceFooterNote && <p>{settings.invoiceFooterNote}</p>}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );

  return createPortal(modalContent, document.body);
}
