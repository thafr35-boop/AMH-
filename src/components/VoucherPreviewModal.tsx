import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, FileDown, FileText, MessageCircle, Printer, X } from 'lucide-react';
import { BrandLogo } from './BrandLogo';
import {
  clearBixolonDirectPrintMode,
  downloadWindowsSilentPrintBridge,
  printVoucherThermalBixolon,
} from '../lib/bixolonThermalPrinter';
import {
  downloadPdfBlobUrl,
  generateVoucherPdfFile,
  sharePdfDocumentWithText,
} from '../lib/documentImage';
import { formatPartyMultiCurrencyRemainingSummary } from '../lib/multiCurrencyStatement';
import { computePreviousAndCurrentBalanceForVoucher } from '../utils/balanceEngine';
import {
  buildVoucherWhatsAppMessage,
  splitMultiPartyVoucherForWhatsApp,
} from '../lib/whatsapp';
import {
  fetchBackgroundWaStatus,
  getCachedBackgroundWaStatus,
  getStrictBackgroundWaOnly,
  requestExpandBackgroundWaPanel,
  sendBackgroundWaDocument,
} from '../lib/whatsappBackgroundClient';
import {
  CASHBOX_LABELS,
  formatMoney,
  Invoice,
  Party,
  VOUCHER_TYPE_LABELS,
  Voucher,
  WorkspaceSettings,
} from '../types/amh';

interface Props {
  voucher: Voucher;
  parties?: Party[];
  invoices?: Invoice[];
  vouchers?: Voucher[];
  settings: WorkspaceSettings;
  onClose: () => void;
  onOpenWhatsApp?: (voucher: Voucher) => void;
  autoPrint?: boolean;
}

export function VoucherPreviewModal({
  voucher,
  parties = [],
  invoices = [],
  vouchers = [],
  settings,
  onClose,
  onOpenWhatsApp,
  autoPrint = false,
}: Props) {
  const [exporting, setExporting] = useState(false);
  const [imageFeedback, setImageFeedback] = useState<{
    kind: 'success' | 'warning';
    text: string;
    needsBridgeSetup?: boolean;
  } | null>(null);
  const autoPrintedRef = useRef(false);
  const accent = settings.invoiceAccentColor || '#0369A1';

  const showTimedFeedback = (
    kind: 'success' | 'warning',
    text: string,
    needsBridgeSetup = false,
    ms = 4000
  ) => {
    setImageFeedback({ kind, text, needsBridgeSetup });
    if (!needsBridgeSetup && ms > 0) {
      window.setTimeout(() => setImageFeedback(null), ms);
    }
  };

  const splitTargets = useMemo(
    () => splitMultiPartyVoucherForWhatsApp(voucher, parties, settings),
    [voucher, parties, settings]
  );

  const matchedParty = useMemo<Party | null>(() => {
    if (splitTargets.length === 1 && splitTargets[0].party) {
      return splitTargets[0].party;
    }
    if (voucher.partyId) {
      const byId = parties.find((p) => p.id === voucher.partyId);
      if (byId) return byId;
    }
    if (voucher.partyName) {
      const targetName = String(voucher.partyName || '').trim().toLowerCase();
      const byName = parties.find(
        (p) => String(p.name || '').trim().toLowerCase() === targetName
      );
      if (byName) return byName;
    }
    const lineWithParty = (voucher.lines || []).find((l) => l.partyId || l.partyName);
    if (lineWithParty?.partyId) {
      const byLineId = parties.find((p) => p.id === lineWithParty.partyId);
      if (byLineId) return byLineId;
    }
    if (lineWithParty?.partyName) {
      const targetLineName = String(lineWithParty.partyName || '').trim().toLowerCase();
      const byLineName = parties.find(
        (p) => String(p.name || '').trim().toLowerCase() === targetLineName
      );
      if (byLineName) return byLineName;
    }
    return null;
  }, [voucher, parties, splitTargets]);

  const multiRemaining = useMemo(() => {
    if (splitTargets.length > 1 || !matchedParty) return null;
    return formatPartyMultiCurrencyRemainingSummary(
      matchedParty,
      invoices,
      vouchers,
      settings,
      voucher
    );
  }, [matchedParty, invoices, vouchers, settings, voucher, splitTargets]);

  const txBalanceSnap = useMemo(() => {
    if (splitTargets.length > 1) return null;
    return computePreviousAndCurrentBalanceForVoucher(
      voucher,
      parties,
      invoices,
      vouchers,
      settings
    );
  }, [voucher, parties, invoices, vouchers, settings, splitTargets]);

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
    clearBixolonDirectPrintMode();
    const rafId = window.requestAnimationFrame(() => {
      window.focus();
      window.print();
    });
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [autoPrint]);

  const remainingLabelText = multiRemaining
    ? `إجمالي باقي الحساب (${multiRemaining.direction === 'for_you' ? 'لكم' : 'عليكم'}): ${multiRemaining.text}`
    : undefined;

  const handleDownloadPdf = async () => {
    setExporting(true);
    try {
      const doc = await generateVoucherPdfFile(voucher, settings, remainingLabelText);
      if (doc) {
        downloadPdfBlobUrl(doc.blobUrl, doc.filename);
        setTimeout(() => URL.revokeObjectURL(doc.blobUrl), 25000);
        showTimedFeedback('success', `تم حفظ السند بصيغة PDF (${doc.filename}) بنجاح`, false, 3000);
      }
    } finally {
      setExporting(false);
    }
  };

  const handleSharePdf = async () => {
    setExporting(true);
    try {
      const doc = await generateVoucherPdfFile(voucher, settings, remainingLabelText);
      if (doc) {
        const msg =
          splitTargets.length > 1
            ? splitTargets
                .map((item) =>
                  buildVoucherWhatsAppMessage(item.scopedVoucher, settings, {
                    party: item.party,
                    invoices,
                    vouchers,
                    includeTotalsSummary: true,
                  })
                )
                .join('\n\n────────────────────\n\n')
            : buildVoucherWhatsAppMessage(
                splitTargets[0]?.scopedVoucher || voucher,
                settings,
                {
                  party: matchedParty,
                  invoices,
                  vouchers,
                  includeTotalsSummary: true,
                }
              );
        const targetPhone = (voucher.partyPhone || matchedParty?.phone || '').trim();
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
              msg.slice(0, 3400),
              settings.whatsappCountryCode || '967',
              {
                recipientLabel: voucher.partyName || 'المستلم',
                title: `هل تريد إرسال ملف السند PDF (${voucher.voucherNo}) عبر واتساب؟`,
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
                `تم إرسال ملف السند PDF (${bgRes.fileName || doc.filename}) تلقائياً عبر واتساب إلى ${bgRes.phone} ✓`,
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
                `تعذر إرسال ملف السند PDF تلقائياً: ${bgRes.error || 'تأكد من اتصال واتساب بالخلفية.'}`,
                false,
                5500
              );
              return;
            }
          }
        }

        const outcome = await sharePdfDocumentWithText(doc, `سند ${voucher.voucherNo}`, msg);
        if (outcome === 'shared') {
          showTimedFeedback('success', `تمت مشاركة ملف السند PDF (${doc.filename}) بنجاح`, false, 3500);
        } else if (outcome === 'downloaded') {
          showTimedFeedback('success', `تم تنزيل ملف السند PDF (${doc.filename}) ونسخ ملخصه للإرسال`, false, 3500);
        }
      }
    } finally {
      setExporting(false);
    }
  };

  const displayVoucherAmount =
    typeof voucher.nativeAmount === 'number' && voucher.nativeAmount > 0
      ? voucher.nativeAmount
      : voucher.totalAmount;

  const modalContent = (
    <div
      className="amh-print-portal fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-2 sm:p-4 overflow-y-auto"
      dir="rtl"
    >
      <div className="bg-white rounded-xl border border-slate-200 w-full max-w-5xl max-h-[95dvh] flex flex-col overflow-hidden print-only-container">
        {/* Top Action Bar */}
        <div className="no-print px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50">
          <div className="font-display font-bold text-slate-900 text-sm sm:text-base">
            معاينة السند —{' '}
            <span className="font-mono-num text-sky-700">{voucher.voucherNo}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={exporting}
              onClick={() => void handleSharePdf()}
              className="px-3.5 py-2 text-xs font-bold bg-indigo-700 text-white rounded-lg hover:bg-indigo-800 flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>إرسال PDF</span>
            </button>
            <button
              type="button"
              disabled={exporting}
              onClick={() => void handleDownloadPdf()}
              className="px-3 py-2 text-xs font-semibold bg-indigo-50 border border-indigo-200 text-indigo-900 rounded-lg hover:bg-indigo-100 flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
            >
              <FileDown className="w-3.5 h-3.5 text-indigo-700" />
              <span>تحميل PDF</span>
            </button>
            {onOpenWhatsApp && (
              <button
                type="button"
                onClick={() => onOpenWhatsApp(voucher)}
                className="px-3.5 py-2 text-xs font-bold bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 flex items-center gap-1.5 whitespace-nowrap"
              >
                <MessageCircle className="w-3.5 h-3.5" />
                <span>واتساب</span>
              </button>
            )}
            <button
              type="button"
              onClick={async () => {
                try {
                  const res = await printVoucherThermalBixolon(voucher, settings, remainingLabelText);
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
              className="px-3.5 py-2 text-xs font-bold bg-amber-600 text-white rounded-lg hover:bg-amber-700 flex items-center gap-1.5 whitespace-nowrap shadow-xs"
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
              className="px-3 py-2 text-xs font-bold bg-slate-800 text-amber-300 rounded-lg hover:bg-slate-900 whitespace-nowrap"
              title="تحميل جسر الطباعة الصامتة لويندوز لطابعة BIXOLON"
            >
              تفعيل بدون نافذة
            </button>
            <button
              type="button"
              onClick={() => {
                clearBixolonDirectPrintMode();
                window.focus();
                window.print();
              }}
              className="px-3.5 py-2 text-xs font-bold bg-sky-700 text-white rounded-lg hover:bg-sky-800 flex items-center gap-1.5 whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>طباعة A4</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="إغلاق"
              className="p-2 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-200/70"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {imageFeedback && (
          <div
            className={`no-print px-5 py-2.5 border-b text-xs font-semibold flex flex-wrap items-center justify-between gap-2 ${
              imageFeedback.kind === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-amber-50 border-amber-300 text-amber-950'
            }`}
          >
            <div className="flex items-center gap-1.5">
              <Check className="w-4 h-4 shrink-0" />
              <span>{imageFeedback.text}</span>
            </div>
            {imageFeedback.needsBridgeSetup && (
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
                  onClick={async () => {
                    const res = await printVoucherThermalBixolon(voucher, settings, remainingLabelText, {
                      allowBrowserDialogFallback: true,
                    });
                    showTimedFeedback(res.ok ? 'success' : 'warning', res.message);
                  }}
                  className="px-2.5 py-1 rounded bg-white border border-amber-400 text-amber-950 font-semibold hover:bg-amber-100"
                >
                  طباعة عبر المتصفح (لمرة واحدة)
                </button>
              </div>
            )}
          </div>
        )}

        {/* Spacious Printable Voucher Sheet */}
        <div className="print-scroll-body flex-1 overflow-y-auto p-4 sm:p-8 bg-slate-100/60 print:p-0 print:bg-white">
          <div className="mx-auto max-w-4xl bg-white border border-slate-200 print:border-0 p-6 sm:p-10 space-y-7 text-sm">
            {/* Visual Logo + Text Header */}
            <div
              className="pb-6 border-b-2 flex flex-wrap items-start justify-between gap-4"
              style={{ borderColor: accent }}
            >
              <div className="flex items-start gap-4">
                <BrandLogo
                  logoUrl={settings.companyLogo}
                  companyName={settings.companyName}
                  accentColor={accent}
                  size="lg"
                />
                <div className="space-y-1.5">
                  <h2 className="font-display text-2xl font-extrabold" style={{ color: accent }}>
                    {settings.companyName}
                  </h2>
                  {settings.invoiceHeaderNote && (
                    <p className="text-xs sm:text-sm text-slate-600">{settings.invoiceHeaderNote}</p>
                  )}
                  <p className="text-xs text-slate-500">
                    {settings.companyAddress}
                    {settings.companyPhone ? ` · ${settings.companyPhone}` : ''}
                  </p>
                </div>
              </div>
              <div className="text-left space-y-1 shrink-0">
                <div className="font-display text-xl font-extrabold text-slate-900">
                  {voucher.sourceRef === 'TRANSFER'
                    ? 'سند تحويل بين الحسابات'
                    : VOUCHER_TYPE_LABELS[voucher.voucherType]}
                </div>
                <div className="font-mono-num text-base font-bold" style={{ color: accent }}>
                  {voucher.voucherNo}
                </div>
                <div className="font-mono-num text-xs text-slate-500">
                  {voucher.date} · المسجِّل: {voucher.recordedBy || 'المدير'}
                </div>
              </div>
            </div>

            {/* Highlighted Amount & Party Summary */}
            <div className="p-5 sm:p-6 bg-sky-50/70 border border-sky-200 rounded-xl flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-1.5">
                <div className="text-xs font-semibold text-slate-500">الطرف / الحساب</div>
                <div className="font-display text-xl font-extrabold text-slate-900">
                  {voucher.partyName || matchedParty?.name || 'قيد محاسبي عام'}
                </div>
                <div className="text-xs text-slate-600">
                  {(() => {
                    const hasCashLine = (voucher.lines || []).some((l) =>
                      /^11(0[1-9]|10)$/.test(String(l.accountCode || '').trim())
                    );
                    if (!hasCashLine) {
                      const hasSupplier = (voucher.lines || []).some(
                        (l) => l.accountCode === '2101'
                      );
                      return (
                        <>
                          طريقة الترحيل:{' '}
                          <strong className="text-amber-800">
                            {hasSupplier ? 'آجل — ذمم الموردين' : 'آجل — ذمم العملاء (بدون حركة صندوق)'}
                          </strong>
                        </>
                      );
                    }
                    return (
                      <>
                        الصندوق / البنك:{' '}
                        <strong className="text-slate-900">{CASHBOX_LABELS[voucher.cashbox]}</strong>
                      </>
                    );
                  })()}
                </div>
                {txBalanceSnap && (
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-0.5 text-[11px] text-slate-600 pt-1">
                    <span>
                      الرصيد السابق ({txBalanceSnap.currency}):{' '}
                      <strong className="font-mono-num text-slate-800" dir="ltr">
                        {formatMoney(txBalanceSnap.previousBalance, txBalanceSnap.currency)}
                      </strong>
                    </span>
                    <span>
                      الرصيد الحالي ({txBalanceSnap.currency}):{' '}
                      <strong className="font-mono-num text-slate-900" dir="ltr">
                        {formatMoney(txBalanceSnap.currentBalance, txBalanceSnap.currency)}
                      </strong>
                    </span>
                  </div>
                )}
                {remainingLabelText && (
                  <div className="text-xs sm:text-sm font-bold text-amber-800 pt-1">
                    {remainingLabelText}
                  </div>
                )}
              </div>
              <div className="text-left">
                <div className="text-xs font-semibold text-slate-500">قيمة السند</div>
                <div className="font-display font-mono-num text-3xl font-extrabold text-slate-900 mt-0.5" dir="ltr">
                  {formatMoney(displayVoucherAmount, voucher.currency)}
                </div>
              </div>
            </div>

            {/* Description */}
            <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl text-sm leading-relaxed">
              <span className="font-bold text-slate-700">البيان: </span>
              <span className="text-slate-900">{voucher.description}</span>
            </div>

            {/* Double-Entry Lines */}
            <div className="border border-slate-200 rounded-xl overflow-hidden">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-slate-900 text-white text-xs">
                    <th className="py-3 px-4 text-right font-semibold w-28">رقم الحساب</th>
                    <th className="py-3 px-4 text-right font-semibold">اسم الحساب / الطرف</th>
                    <th className="py-3 px-4 text-right font-semibold">ملاحظة</th>
                    <th className="py-3 px-4 text-left font-semibold w-36">مدين</th>
                    <th className="py-3 px-4 text-left font-semibold w-36">دائن</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {voucher.lines.map((l, idx) => {
                    const lineCur = l.currency || voucher.currency || settings.baseCurrency;
                    const displayDebit =
                      l.debit > 0
                        ? typeof l.nativeAmount === 'number' && l.nativeAmount > 0
                          ? l.nativeAmount
                          : l.debit
                        : 0;
                    const displayCredit =
                      l.credit > 0
                        ? typeof l.nativeAmount === 'number' && l.nativeAmount > 0
                          ? l.nativeAmount
                          : l.credit
                        : 0;
                    const lineNote =
                      String(l.note || '').trim() ||
                      (l.memo && l.memo !== l.partyName ? l.memo : '') ||
                      '—';
                    return (
                      <tr key={idx}>
                        <td className="py-3 px-4 font-mono-num text-slate-600">{l.accountCode}</td>
                        <td className="py-3 px-4 font-semibold text-slate-900">
                          <span>{l.accountName}</span>
                          {l.partyName && (
                            <span className="text-sky-700 font-bold"> · {l.partyName}</span>
                          )}
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-600 font-medium">
                          {lineNote}
                        </td>
                        <td
                          className="py-3 px-4 text-left font-mono-num text-emerald-700 font-bold"
                          dir="ltr"
                        >
                          {displayDebit > 0 ? formatMoney(displayDebit, lineCur) : '—'}
                        </td>
                        <td
                          className="py-3 px-4 text-left font-mono-num text-slate-800 font-bold"
                          dir="ltr"
                        >
                          {displayCredit > 0 ? formatMoney(displayCredit, lineCur) : '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Signatures & Footer */}
            <div className="pt-10 grid grid-cols-2 gap-10 text-center text-xs sm:text-sm text-slate-600">
              <div className="pt-4 border-t border-dashed border-slate-300 font-semibold">
                توقيع المستلم
              </div>
              <div className="pt-4 border-t border-dashed border-slate-300 font-semibold">
                توقيع المحاسب / الإدارة
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );

  return createPortal(modalContent, document.body);
}
