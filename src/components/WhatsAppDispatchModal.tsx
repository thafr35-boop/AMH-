import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Eye,
  Image as ImageIcon,
  Link2,
  Loader2,
  MessageCircle,
  RefreshCw,
  Send,
  X,
} from 'lucide-react';
import {
  buildInvoiceWhatsAppMessage,
  buildRepairWhatsAppMessage,
  buildVoucherWhatsAppMessage,
  cleanPhoneForSave,
  getCountryCodeDigits,
  getDefaultPhonePrefix,
  normalizeWhatsAppPhone,
  openInstalledWhatsAppApp,
  splitMultiPartyVoucherForWhatsApp,
} from '../lib/whatsapp';
import {
  connectBackgroundWa,
  fetchBackgroundWaStatus,
  getCachedBackgroundWaStatus,
  getStrictBackgroundWaOnly,
  sendBackgroundWaImage,
  sendBackgroundWaMessage,
  subscribeBackgroundWaStatus,
  subscribeStrictBackgroundWaOnly,
  type BackgroundWaStatus,
} from '../lib/whatsappBackgroundClient';
import { requestSendConfirmation } from '../lib/preSendConfirmBus';
import { generateInvoiceImageBlob } from '../lib/documentImage';
import { BackgroundWhatsAppPanel } from './BackgroundWhatsAppPanel';
import {
  formatMoney,
  INVOICE_TYPE_LABELS,
  Invoice,
  Party,
  REPAIR_STATUS_LABELS,
  RepairCard,
  VOUCHER_TYPE_LABELS,
  Voucher,
  WorkspaceSettings,
} from '../types/amh';

import {
  canRunInvoicesVouchersAutoSendOnThisDevice,
  isPhoneDevice,
  isPhoneReadOnlyMode,
} from '../lib/appMode';
import { formatPartyMultiCurrencyRemainingSummary } from '../lib/multiCurrencyStatement';

export type WhatsAppDispatchTarget =
  | { kind: 'invoice'; invoice: Invoice; autoTriggered?: boolean }
  | { kind: 'voucher'; voucher: Voucher; autoTriggered?: boolean }
  | { kind: 'repair'; repair: RepairCard; autoTriggered?: boolean };

interface Props {
  target: WhatsAppDispatchTarget;
  parties: Party[];
  invoices?: Invoice[];
  vouchers?: Voucher[];
  settings: WorkspaceSettings;
  onClose: () => void;
  onMarkSent: (phone: string) => Promise<void>;
  onOpenInvoicePreview?: (invoice: Invoice) => void;
}

export function WhatsAppDispatchModal({
  target,
  parties,
  invoices = [],
  vouchers = [],
  settings,
  onClose,
  onMarkSent,
  onOpenInvoicePreview,
}: Props) {
  const defaultCode = getCountryCodeDigits(settings.whatsappCountryCode);

  const multiVoucherTargets = useMemo(() => {
    if (target.kind !== 'voucher') return [];
    return splitMultiPartyVoucherForWhatsApp(target.voucher, parties, settings);
  }, [target, parties, settings]);

  const [activeRecipientIdx, setActiveRecipientIdx] = useState(0);
  const [sentRecipientIndices, setSentRecipientIndices] = useState<number[]>([]);
  const [sendingAllMulti, setSendingAllMulti] = useState(false);

  const activeVoucherTarget =
    target.kind === 'voucher' && multiVoucherTargets.length > 0
      ? multiVoucherTargets[Math.min(activeRecipientIdx, multiVoucherTargets.length - 1)]
      : null;

  const activeVoucher: Voucher | null =
    target.kind === 'voucher'
      ? activeVoucherTarget?.scopedVoucher || target.voucher
      : null;

  const matchedParty = useMemo<Party | null>(() => {
    if (target.kind === 'invoice') {
      return (
        parties.find((p) => p.id === target.invoice.partyId) ||
        parties.find((p) => p.name === target.invoice.partyName) ||
        null
      );
    }
    if (target.kind === 'repair') {
      return (
        parties.find((p) => p.id === target.repair.customerId) ||
        parties.find((p) => p.name === target.repair.customerName) ||
        null
      );
    }
    if (activeVoucherTarget?.party) {
      return activeVoucherTarget.party;
    }
    const v = activeVoucher || target.voucher;
    if (v.partyId) {
      const byId = parties.find((p) => p.id === v.partyId);
      if (byId) return byId;
    }
    if (v.partyName) {
      const targetName = String(v.partyName || '').trim().toLowerCase();
      const byName = parties.find(
        (p) => String(p.name || '').trim().toLowerCase() === targetName
      );
      if (byName) return byName;
    }
    const lineWithParty = (v.lines || []).find((l) => l.partyId || l.partyName);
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
  }, [target, parties, activeVoucherTarget, activeVoucher]);

  const initialPhone = useMemo(() => {
    if (target.kind === 'invoice') {
      if (target.invoice.partyPhone) return target.invoice.partyPhone;
      return matchedParty?.phone || settings.whatsappFallbackPhone || getDefaultPhonePrefix(defaultCode);
    }
    if (target.kind === 'repair') {
      if (target.repair.customerPhone) return target.repair.customerPhone;
      return matchedParty?.phone || settings.whatsappFallbackPhone || getDefaultPhonePrefix(defaultCode);
    }
    if (activeVoucherTarget?.partyPhone) return activeVoucherTarget.partyPhone;
    if (activeVoucher?.partyPhone) return activeVoucher.partyPhone;
    return matchedParty?.phone || settings.whatsappFallbackPhone || getDefaultPhonePrefix(defaultCode);
  }, [target, matchedParty, activeVoucherTarget, activeVoucher, settings.whatsappFallbackPhone, defaultCode]);

  const defaultGrandTotalText = useMemo(() => {
    if (target.kind === 'invoice') {
      return formatMoney(target.invoice.total, target.invoice.currency);
    }
    if (target.kind === 'repair') {
      return formatMoney(target.repair.totalCost, target.repair.currency || settings.baseCurrency);
    }
    const v = activeVoucher || target.voucher;
    const amt =
      typeof v.nativeAmount === 'number' && v.nativeAmount > 0 ? v.nativeAmount : v.totalAmount;
    return formatMoney(amt, v.currency);
  }, [target, activeVoucher, settings.baseCurrency]);

  const multiCurrencyRemaining = useMemo(() => {
    if (!matchedParty) return null;
    return formatPartyMultiCurrencyRemainingSummary(
      matchedParty,
      invoices,
      vouchers,
      settings,
      target.kind === 'voucher' ? target.voucher : undefined
    );
  }, [matchedParty, invoices, vouchers, settings, target]);

  const defaultRemainingDirection: 'on_you' | 'for_you' = useMemo(() => {
    if (multiCurrencyRemaining) {
      return multiCurrencyRemaining.direction === 'for_you' ? 'for_you' : 'on_you';
    }
    if (matchedParty && matchedParty.balance < 0) return 'for_you';
    return 'on_you';
  }, [matchedParty, multiCurrencyRemaining]);

  const defaultTotalRemainingText = useMemo(() => {
    if (multiCurrencyRemaining) {
      return multiCurrencyRemaining.text;
    }
    if (matchedParty) {
      return formatMoney(Math.abs(matchedParty.balance), settings.baseCurrency);
    }
    if (target.kind === 'invoice') {
      return formatMoney(Math.max(0, target.invoice.remainingAmount), target.invoice.currency);
    }
    if (target.kind === 'repair') {
      return formatMoney(
        Math.max(0, target.repair.remainingAmount),
        target.repair.currency || settings.baseCurrency
      );
    }
    const v = activeVoucher || target.voucher;
    return formatMoney(0, v.currency);
  }, [target, activeVoucher, matchedParty, multiCurrencyRemaining, settings.baseCurrency]);

  const composeMessage = (
    nextGrandTotal: string,
    nextRemainingDue: string,
    includeSummary: boolean,
    direction: 'on_you' | 'for_you'
  ) => {
    const overrides = {
      party: matchedParty,
      invoices,
      vouchers,
      grandTotalText: nextGrandTotal,
      totalRemainingDueText: nextRemainingDue,
      remainingDirection: direction,
      includeTotalsSummary: includeSummary,
    };
    if (target.kind === 'invoice') {
      return buildInvoiceWhatsAppMessage(target.invoice, settings, overrides);
    }
    if (target.kind === 'repair') {
      return buildRepairWhatsAppMessage(target.repair, settings, overrides);
    }
    return buildVoucherWhatsAppMessage(activeVoucher || target.voucher, settings, overrides);
  };

  const [countryCode, setCountryCode] = useState(defaultCode);
  const [phone, setPhone] = useState(initialPhone);
  const [grandTotalField, setGrandTotalField] = useState(defaultGrandTotalText);
  const [totalRemainingDueField, setTotalRemainingDueField] = useState(defaultTotalRemainingText);
  const [remainingDirection, setRemainingDirection] = useState<'on_you' | 'for_you'>(
    defaultRemainingDirection
  );
  const [includeTotalsSummary, setIncludeTotalsSummary] = useState(true);
  const [message, setMessage] = useState(() =>
    composeMessage(
      defaultGrandTotalText,
      defaultTotalRemainingText,
      true,
      defaultRemainingDirection
    )
  );
  const userEditedTotalsRef = useRef(false);
  const autoSentRef = useRef(false);
  const [copied, setCopied] = useState(false);
  const [sentDone, setSentDone] = useState<'background' | 'manual' | null>(null);
  const [sendingBg, setSendingBg] = useState(false);
  const [reconnectingWa, setReconnectingWa] = useState(false);
  const [bgError, setBgError] = useState<string | null>(null);
  const [showInlineLinker, setShowInlineLinker] = useState(false);
  const [bgStatus, setBgStatus] = useState<BackgroundWaStatus>(() => getCachedBackgroundWaStatus());
  const [strictBgOnly, setStrictBgOnly] = useState<boolean>(() => getStrictBackgroundWaOnly());
  const [attachFullInvoiceImage, setAttachFullInvoiceImage] = useState<boolean>(
    () => target.kind === 'invoice'
  );
  const [invoiceImagePreviewUrl, setInvoiceImagePreviewUrl] = useState<string>('');

  useEffect(() => {
    const unsub = subscribeBackgroundWaStatus(setBgStatus);
    const unsubStrict = subscribeStrictBackgroundWaOnly(setStrictBgOnly);
    void fetchBackgroundWaStatus();
    return () => {
      unsub();
      unsubStrict();
    };
  }, []);

  useEffect(() => {
    if (target.kind !== 'invoice' || !attachFullInvoiceImage) {
      setInvoiceImagePreviewUrl('');
      return;
    }
    let cancelled = false;
    void generateInvoiceImageBlob(
      target.invoice,
      settings,
      settings.invoiceTemplate,
      { parties, invoices, vouchers }
    ).then((res) => {
      if (!cancelled && res?.dataUrl) {
        setInvoiceImagePreviewUrl(res.dataUrl);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [target, attachFullInvoiceImage, settings, parties, invoices, vouchers]);

  useEffect(() => {
    setPhone(initialPhone);
  }, [initialPhone, activeRecipientIdx]);

  useEffect(() => {
    if (userEditedTotalsRef.current) return;
    setGrandTotalField(defaultGrandTotalText);
    setTotalRemainingDueField(defaultTotalRemainingText);
    setRemainingDirection(defaultRemainingDirection);
    setMessage(
      composeMessage(
        defaultGrandTotalText,
        defaultTotalRemainingText,
        includeTotalsSummary,
        defaultRemainingDirection
      )
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    defaultGrandTotalText,
    defaultTotalRemainingText,
    defaultRemainingDirection,
    activeRecipientIdx,
  ]);

  const activeCode = getCountryCodeDigits(countryCode);
  const normalizedPhone = normalizeWhatsAppPhone(phone, activeCode);

  const handleSendAllMultiRecipientsNow = async () => {
    if (target.kind !== 'voucher' || multiVoucherTargets.length <= 1) return;
    setSendingAllMulti(true);
    setSendingBg(true);
    setBgError(null);
    try {
      let current = getCachedBackgroundWaStatus();
      if (!current.connected && !current.hasSavedSession) {
        current = await fetchBackgroundWaStatus();
      }
      if (!current.connected && !current.hasSavedSession) {
        setShowInlineLinker(true);
        setBgError(
          'واتساب بالخلفية غير مربوط حالياً — اربط رقمك بالأسفل ليتم إرسال الرسائل المتعددة لكافة العملاء تلقائياً.'
        );
        return;
      }

      const newlySentIndices: number[] = [...sentRecipientIndices];
      const sentPhonesList: string[] = [];
      let failedMsg: string | null = null;

      for (let i = 0; i < multiVoucherTargets.length; i++) {
        const item = multiVoucherTargets[i];
        const rawP =
          (i === activeRecipientIdx ? phone : item.partyPhone) ||
          item.party?.phone ||
          settings.whatsappFallbackPhone ||
          '';
        const normP = normalizeWhatsAppPhone(rawP, activeCode);
        if (!normP) {
          failedMsg = `العميل «${item.partyName}» ليس لديه رقم واتساب مسجل.`;
          continue;
        }
        const msgToSend =
          i === activeRecipientIdx
            ? message
            : buildVoucherWhatsAppMessage(item.scopedVoucher, settings, {
                party: item.party,
                invoices,
                vouchers,
                includeTotalsSummary,
              });
        const res = await sendBackgroundWaMessage(rawP, msgToSend, activeCode, {
          skipConfirm: true,
        });
        if (res.ok) {
          if (!newlySentIndices.includes(i)) newlySentIndices.push(i);
          sentPhonesList.push(`${item.partyName} (${cleanPhoneForSave(rawP, activeCode)})`);
        } else {
          failedMsg = res.error || `تعذر الإرسال إلى ${item.partyName}`;
        }
      }

      setSentRecipientIndices(newlySentIndices);
      if (sentPhonesList.length > 0) {
        setSentDone('background');
        await onMarkSent(sentPhonesList.join(' ، '));
      }
      if (failedMsg && sentPhonesList.length < multiVoucherTargets.length) {
        setBgError(failedMsg);
      }
    } finally {
      setSendingAllMulti(false);
      setSendingBg(false);
    }
  };

  const handleSendAllMultiWithConfirm = async (): Promise<boolean> => {
    if (target.kind !== 'voucher' || multiVoucherTargets.length <= 1) return false;
    const approved = await requestSendConfirmation({
      channel: 'whatsapp',
      channelLabel: 'واتساب بالخلفية (سند متعدد)',
      title: `هل تريد إرسال السند ${target.voucher.voucherNo} إلى (${multiVoucherTargets.length}) أطراف؟`,
      recipientLabel: `سند متعدد (${multiVoucherTargets.length} أطراف)`,
      recipientCount: multiVoucherTargets.length,
      recipientsPreview: multiVoucherTargets
        .slice(0, 5)
        .map((m) => `${m.partyName}${m.partyPhone ? ` (${m.partyPhone})` : ''}`),
      previewText: message,
      isAutomatic: Boolean(target.autoTriggered),
    });
    if (!approved) return false;
    await handleSendAllMultiRecipientsNow();
    return true;
  };

  const handleSendBackgroundNow = async () => {
    if (!normalizedPhone) {
      setBgError('يرجى إدخال رقم واتساب صالح للمستلم أولاً.');
      return;
    }
    setSendingBg(true);
    setBgError(null);
    try {
      let current = getCachedBackgroundWaStatus();
      if (!current.connected && !current.hasSavedSession) {
        current = await fetchBackgroundWaStatus();
      }
      if (!current.connected && !current.hasSavedSession) {
        setShowInlineLinker(true);
        setBgError(
          'واتساب بالخلفية غير مربوط حالياً — اربط رقمك مرة واحدة هنا بالأسفل (برمز 8 أرقام أو QR) ليتم الإرسال صامتاً بدون فتح تطبيق واتساب.'
        );
        return;
      }
      const dispatchOneTarget = async () => {
        if (target.kind === 'invoice' && attachFullInvoiceImage) {
          let imgBlob: Blob | null = null;
          try {
            const imgDoc = await Promise.race([
              generateInvoiceImageBlob(target.invoice, settings, settings.invoiceTemplate, {
                parties,
                invoices,
                vouchers,
              }),
              new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 12_000)),
            ]);
            imgBlob = imgDoc?.blob || null;
          } catch {
            imgBlob = null;
          }
          if (imgBlob) {
            const imgRes = await sendBackgroundWaImage(phone, imgBlob, message, activeCode, {
              recipientLabel,
              title: `هل تريد إرسال ${docTitle} عبر واتساب؟`,
              attachmentLabel: `صورة ${docTitle}`,
            });
            if (imgRes.ok || imgRes.cancelledByUser) return imgRes;
          }
          // Automatic text fallback so customer always receives invoice notification
          return sendBackgroundWaMessage(phone, message, activeCode, {
            skipConfirm: true,
          });
        }
        return sendBackgroundWaMessage(phone, message, activeCode, {
          recipientLabel,
          title: `هل تريد إرسال ${docTitle} عبر واتساب؟`,
        });
      };

      const res = await dispatchOneTarget();
      if (res.cancelledByUser) {
        return;
      }
      if (!res.ok) {
        setBgError(res.error || 'تعذر الإرسال الصامت بالخلفية.');
        if (res.error && res.error.includes('غير مرتبط')) {
          setShowInlineLinker(true);
        }
        return;
      }
      setSentDone('background');
      setSentRecipientIndices((prev) =>
        prev.includes(activeRecipientIdx) ? prev : [...prev, activeRecipientIdx]
      );
      await onMarkSent(cleanPhoneForSave(phone, activeCode));
    } finally {
      setSendingBg(false);
    }
  };

  // Automatic silent background dispatch ONLY on Computer when autoTriggered and background WhatsApp is connected!
  useEffect(() => {
    if (!target.autoTriggered || autoSentRef.current) return;
    if (!canRunInvoicesVouchersAutoSendOnThisDevice()) return;
    if (!bgStatus.connected && !bgStatus.hasSavedSession) return;
    if (target.kind === 'voucher' && multiVoucherTargets.length > 1) {
      autoSentRef.current = true;
      void handleSendAllMultiWithConfirm().then((didSend) => {
        if (didSend) {
          window.setTimeout(() => {
            onClose();
          }, 1800);
        }
      });
      return;
    }
    if (!normalizedPhone) return;
    autoSentRef.current = true;
    void (async () => {
      const approvedAuto = await requestSendConfirmation({
        channel: target.kind === 'invoice' && attachFullInvoiceImage ? 'whatsapp_image' : 'whatsapp',
        channelLabel:
          target.kind === 'invoice' && attachFullInvoiceImage
            ? 'واتساب (صورة الفاتورة + النص)'
            : 'واتساب بالخلفية',
        title: `هل تريد إرسال ${docTitle} عبر واتساب؟`,
        recipientLabel,
        recipientPhone: phone,
        attachmentLabel:
          target.kind === 'invoice' && attachFullInvoiceImage ? `صورة ${docTitle}` : undefined,
        previewText: message,
        isAutomatic: true,
      });
      if (!approvedAuto) return;

      setSendingBg(true);
      setBgError(null);
      try {
        let res: { ok: boolean; phone: string; messageId?: string; error?: string };
        if (target.kind === 'invoice' && attachFullInvoiceImage) {
          let imgBlob: Blob | null = null;
          try {
            const imgDoc = await Promise.race([
              generateInvoiceImageBlob(target.invoice, settings, settings.invoiceTemplate, {
                parties,
                invoices,
                vouchers,
              }),
              new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 12_000)),
            ]);
            imgBlob = imgDoc?.blob || null;
          } catch {
            imgBlob = null;
          }
          if (imgBlob) {
            res = await sendBackgroundWaImage(phone, imgBlob, message, activeCode, {
              skipConfirm: true,
            });
            if (!res.ok) {
              res = await sendBackgroundWaMessage(phone, message, activeCode, { skipConfirm: true });
            }
          } else {
            res = await sendBackgroundWaMessage(phone, message, activeCode, { skipConfirm: true });
          }
        } else {
          res = await sendBackgroundWaMessage(phone, message, activeCode, { skipConfirm: true });
        }
        if (res.ok) {
          setSentDone('background');
          await onMarkSent(cleanPhoneForSave(phone, activeCode));
          window.setTimeout(() => {
            onClose();
          }, 1600);
        } else {
          setBgError(res.error || 'تعذر الإرسال التلقائي بالخلفية.');
        }
      } finally {
        setSendingBg(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bgStatus.connected, bgStatus.hasSavedSession, target.autoTriggered, normalizedPhone]);

  const handleCountryCodeChange = (nextRaw: string) => {
    const nextDigits = nextRaw.replace(/\D/g, '').slice(0, 6);
    const prevPrefix = `+${countryCode}`;
    setCountryCode(nextDigits);
    if (nextDigits && phone.trim().startsWith(prevPrefix)) {
      const remainder = phone.trim().slice(prevPrefix.length);
      setPhone(`+${nextDigits}${remainder}`);
    }
  };

  const docTitle =
    target.kind === 'invoice'
      ? `${INVOICE_TYPE_LABELS[target.invoice.invoiceType]} — ${target.invoice.invoiceNo}`
      : target.kind === 'repair'
      ? `صيانة ${target.repair.deviceModel} (${REPAIR_STATUS_LABELS[target.repair.status]}) — ${target.repair.ticketNo}`
      : `${VOUCHER_TYPE_LABELS[target.voucher.voucherType]} — ${target.voucher.voucherNo}`;

  const recipientLabel =
    target.kind === 'invoice'
      ? target.invoice.partyName
      : target.kind === 'repair'
      ? target.repair.customerName
      : multiVoucherTargets.length > 1
      ? `سند متعدد (${multiVoucherTargets.length} عملاء) · المحدد: ${activeVoucherTarget?.partyName || ''}`
      : activeVoucherTarget?.partyName || target.voucher.partyName || 'نسخة الإدارة / المستلم';

  const headerTitle = target.autoTriggered
    ? bgStatus.connected
      ? 'إرسال إشعار واتساب تلقائياً بالخلفية (بدون فتح التطبيق)'
      : target.kind === 'repair'
      ? 'الجهاز جاهز للتسليم — تم تجهيز إشعار واتساب النصي تلقائياً'
      : 'تم الحفظ وتجهيز إشعار واتساب النصي تلقائياً'
    : bgStatus.connected
    ? 'إرسال إشعار واتساب صامت بالخلفية (بدون فتح واتساب)'
    : 'إرسال إشعار واتساب نصي';

  const existingSentHint =
    target.kind === 'invoice'
      ? target.invoice.whatsappSentAt
      : target.kind === 'voucher'
      ? target.voucher.whatsappSentAt
      : target.repair.smsNotified
      ? 'تم إشعار العميل مسبقاً'
      : '';

  const handleCopy = async () => {
    await navigator.clipboard.writeText(message);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleOpenWhatsAppManual = async () => {
    if (!isPhoneDevice()) {
      const approved = await requestSendConfirmation({
        channel: 'whatsapp',
        channelLabel: 'فتح واتساب للإرسال',
        title: `هل تريد إرسال ${docTitle} عبر واتساب؟`,
        recipientLabel,
        recipientPhone: phone,
        previewText: message,
        isAutomatic: false,
      });
      if (!approved) return;
    }
    openInstalledWhatsAppApp(phone, message, activeCode);
    setSentDone('manual');
    setSentRecipientIndices((prev) =>
      prev.includes(activeRecipientIdx) ? prev : [...prev, activeRecipientIdx]
    );
    if (!isPhoneReadOnlyMode()) {
      void onMarkSent(cleanPhoneForSave(phone, activeCode));
    }
    if (target.kind === 'voucher' && multiVoucherTargets.length > 1) {
      const nextIdx = (activeRecipientIdx + 1) % multiVoucherTargets.length;
      if (nextIdx !== activeRecipientIdx) {
        userEditedTotalsRef.current = false;
        setActiveRecipientIdx(nextIdx);
      }
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-3 sm:p-4 overflow-y-auto no-print">
      <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl max-h-[92dvh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200 bg-emerald-50/70 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0">
              <MessageCircle className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="font-display text-sm font-bold text-slate-900 truncate">
                {headerTitle}
              </h3>
              <p className="text-[11px] text-slate-600 truncate">
                <span className="font-mono-num font-semibold">{docTitle}</span> · {recipientLabel}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-white/70"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4 text-xs">
          {target.kind === 'voucher' && multiVoucherTargets.length > 1 && (
            <div className="p-3 bg-emerald-50/90 border border-emerald-200 rounded-xl space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-bold text-emerald-950 text-xs">
                    سند متعدد العملاء ({multiVoucherTargets.length} عملاء) — كل عميل برسالته وحسابه الخاص
                  </div>
                  <div className="text-[11px] text-emerald-800">
                    اختر العميل لمعاينة رسالته المستقلة أو اضغط «إرسال لكافة العملاء» لإرسال كل رسالة لصاحبها
                  </div>
                </div>
                {(bgStatus.connected || bgStatus.hasSavedSession) && (
                  <button
                    type="button"
                    disabled={sendingAllMulti || sendingBg}
                    onClick={() => void handleSendAllMultiWithConfirm()}
                    className="px-3 py-1.5 text-xs font-bold bg-emerald-700 hover:bg-emerald-800 disabled:opacity-60 text-white rounded-lg inline-flex items-center gap-1.5 shadow-xs whitespace-nowrap"
                  >
                    {sendingAllMulti ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Send className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {sendingAllMulti
                        ? 'جارٍ الإرسال لكافة العملاء...'
                        : `إرسال لكافة العملاء (${multiVoucherTargets.length})`}
                    </span>
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {multiVoucherTargets.map((item, idx) => {
                  const isActive = idx === activeRecipientIdx;
                  const isSent = sentRecipientIndices.includes(idx);
                  return (
                    <button
                      key={`${item.partyId || item.partyName}_${idx}`}
                      type="button"
                      onClick={() => {
                        userEditedTotalsRef.current = false;
                        setSentDone(null);
                        setBgError(null);
                        setActiveRecipientIdx(idx);
                      }}
                      className={`px-2.5 py-1.5 rounded-lg text-xs font-bold border transition-colors inline-flex items-center gap-1.5 ${
                        isActive
                          ? 'bg-emerald-600 text-white border-emerald-700 shadow-xs'
                          : isSent
                          ? 'bg-emerald-100 text-emerald-900 border-emerald-300'
                          : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                      }`}
                    >
                      <span>
                        {idx + 1}. {item.partyName}
                      </span>
                      <span
                        className={`font-mono-num text-[11px] ${
                          isActive ? 'text-emerald-100' : 'text-slate-500'
                        }`}
                        dir="ltr"
                      >
                        ({formatMoney(
                          item.scopedVoucher.nativeAmount || item.scopedVoucher.totalAmount,
                          item.scopedVoucher.currency
                        )})
                      </span>
                      {isSent && <Check className="w-3.5 h-3.5 shrink-0" />}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div>
            <label className="block font-medium text-slate-700 mb-1">
              رقم واتساب المستلم ورمز الدولة (التلقائي +{activeCode} وقابل للتعديل)
            </label>
            <div className="flex items-center gap-2" dir="ltr">
              <div className="flex items-center border border-slate-300 rounded-lg overflow-hidden bg-slate-50 shrink-0 focus-within:ring-2 focus-within:ring-emerald-600 focus-within:bg-white">
                <span className="px-2.5 py-2 text-sm font-mono-num font-semibold text-slate-600 select-none">
                  +
                </span>
                <input
                  type="text"
                  aria-label="رمز الدولة"
                  value={countryCode}
                  onChange={(e) => handleCountryCodeChange(e.target.value)}
                  placeholder="967"
                  className="w-16 pr-2.5 py-2 text-sm font-mono-num font-semibold bg-transparent text-slate-900 focus:outline-none"
                />
              </div>
              <input
                type="text"
                dir="ltr"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder={`+${activeCode} 77 XXX XXXX`}
                className="flex-1 min-w-0 px-3 py-2 text-sm font-mono-num bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>
            <div className="mt-1 flex items-center justify-between text-[11px] text-slate-500">
              {normalizedPhone ? (
                <span className="font-mono-num text-emerald-700" dir="ltr">
                  تطبيق واتساب المثبّت · +{normalizedPhone}
                </span>
              ) : (
                <span>
                  لم يُحدد رقم — عند فتح تطبيق واتساب يمكنك اختيار جهة الاتصال مباشرة.
                </span>
              )}
              {existingSentHint && (
                <span className="font-mono-num text-slate-500" dir="ltr">
                  {existingSentHint}
                </span>
              )}
            </div>
          </div>

          {/* Grand Total & Total Remaining Due Fields (Live Synced with WhatsApp Message) */}
          <div className="p-3.5 bg-amber-50/70 border border-amber-200 rounded-xl space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="flex items-center gap-2 cursor-pointer font-semibold text-amber-950">
                <input
                  type="checkbox"
                  checked={includeTotalsSummary}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setIncludeTotalsSummary(checked);
                    setMessage(
                      composeMessage(
                        grandTotalField,
                        totalRemainingDueField,
                        checked,
                        remainingDirection
                      )
                    );
                  }}
                  className="w-4 h-4 accent-amber-600 shrink-0"
                />
                <span>
                  إدراج «جملة الإجمالي» و«
                  {remainingDirection === 'for_you'
                    ? 'المتبقي إجمالي لكم مبلغ'
                    : 'المتبقي إجمالي عليكم مبلغ'}
                  » في الرسالة
                </span>
              </label>
              {matchedParty && (
                <span className="text-[11px] text-amber-900 bg-white/80 border border-amber-200 px-2 py-0.5 rounded-md">
                  الرصيد من كشف الحساب ({matchedParty.balance < 0 ? 'لكم / دائن' : 'عليكم / مدين'}):{' '}
                  <strong className="font-mono-num" dir="ltr">
                    {formatMoney(Math.abs(matchedParty.balance), settings.baseCurrency)}
                  </strong>
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
              <div className="sm:col-span-4">
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  جملة الإجمالي
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={grandTotalField}
                  onChange={(e) => {
                    userEditedTotalsRef.current = true;
                    const val = e.target.value;
                    setGrandTotalField(val);
                    setMessage(
                      composeMessage(
                        val,
                        totalRemainingDueField,
                        includeTotalsSummary,
                        remainingDirection
                      )
                    );
                  }}
                  placeholder="مثال: 150,000 ر.ي"
                  className="w-full px-3 py-2 text-xs font-mono-num font-semibold bg-white border border-amber-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500"
                />
              </div>

              <div className="sm:col-span-4">
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  صيغة المتبقي (عليكم / لكم)
                </label>
                <div className="grid grid-cols-2 gap-1 p-1 bg-white border border-amber-300 rounded-lg">
                  <button
                    type="button"
                    onClick={() => {
                      userEditedTotalsRef.current = true;
                      setRemainingDirection('on_you');
                      setMessage(
                        composeMessage(
                          grandTotalField,
                          totalRemainingDueField,
                          includeTotalsSummary,
                          'on_you'
                        )
                      );
                    }}
                    className={`py-1 px-2 text-[11px] font-bold rounded transition-colors ${
                      remainingDirection === 'on_you'
                        ? 'bg-red-600 text-white'
                        : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    متبقي عليكم
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      userEditedTotalsRef.current = true;
                      setRemainingDirection('for_you');
                      setMessage(
                        composeMessage(
                          grandTotalField,
                          totalRemainingDueField,
                          includeTotalsSummary,
                          'for_you'
                        )
                      );
                    }}
                    className={`py-1 px-2 text-[11px] font-bold rounded transition-colors ${
                      remainingDirection === 'for_you'
                        ? 'bg-emerald-600 text-white'
                        : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    متبقي لكم
                  </button>
                </div>
              </div>

              <div className="sm:col-span-4">
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  {remainingDirection === 'for_you'
                    ? 'المتبقي إجمالي لكم مبلغ'
                    : 'المتبقي إجمالي عليكم مبلغ'}
                </label>
                <input
                  type="text"
                  dir="ltr"
                  value={totalRemainingDueField}
                  onChange={(e) => {
                    userEditedTotalsRef.current = true;
                    const val = e.target.value;
                    setTotalRemainingDueField(val);
                    setMessage(
                      composeMessage(
                        grandTotalField,
                        val,
                        includeTotalsSummary,
                        remainingDirection
                      )
                    );
                  }}
                  placeholder="مثال: 220,000 ر.ي"
                  className={`w-full px-3 py-2 text-xs font-mono-num font-bold bg-white border border-amber-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500 ${
                    remainingDirection === 'for_you' ? 'text-emerald-700' : 'text-red-700'
                  }`}
                />
              </div>
            </div>
          </div>

          {target.kind === 'invoice' && (
            <div className="p-3 bg-sky-50/80 border border-sky-200 rounded-xl flex flex-wrap items-center justify-between gap-3">
              <label className="flex items-center gap-2 cursor-pointer font-semibold text-sky-950">
                <input
                  type="checkbox"
                  checked={attachFullInvoiceImage}
                  onChange={(e) => setAttachFullInvoiceImage(e.target.checked)}
                  className="w-4 h-4 accent-sky-600 shrink-0"
                />
                <ImageIcon className="w-4 h-4 text-sky-700 shrink-0" />
                <span>إرسال صورة الفاتورة الكاملة مع النص التفصيلي (بالوضع الصامت)</span>
              </label>
              {attachFullInvoiceImage && invoiceImagePreviewUrl && (
                <div className="flex items-center gap-2">
                  <img
                    src={invoiceImagePreviewUrl}
                    alt={`معاينة صورة الفاتورة ${target.invoice.invoiceNo}`}
                    className="h-12 w-auto rounded border border-sky-300 bg-white shadow-xs"
                  />
                  <span className="text-[11px] font-semibold text-emerald-700">جاهزة للإرسال ✓</span>
                </div>
              )}
            </div>
          )}

          {/* WhatsApp Notification Message */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="font-semibold text-slate-800">
                {target.kind === 'invoice' && attachFullInvoiceImage
                  ? 'النص التفصيلي (يُرسل أسفل صورة الفاتورة الكاملة)'
                  : 'نص الإشعار (رسالة نصية فقط — بدون صور)'}
              </label>
              <button
                type="button"
                onClick={handleCopy}
                className="text-[11px] text-slate-600 hover:text-slate-900 inline-flex items-center gap-1"
              >
                {copied ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                    <span className="text-emerald-700 font-medium">تم النسخ</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>نسخ النص</span>
                  </>
                )}
              </button>
            </div>
            <textarea
              rows={12}
              value={message}
              onChange={(e) => {
                userEditedTotalsRef.current = true;
                setMessage(e.target.value);
              }}
              className="w-full px-3 py-2.5 text-xs leading-relaxed bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:bg-white focus:ring-2 focus:ring-emerald-600"
            />
          </div>

          {bgError && (
            <div className="p-2.5 bg-red-50 border border-red-200 rounded-lg text-red-800 font-medium">
              {bgError}
            </div>
          )}

          {!bgStatus.connected && (
            <BackgroundWhatsAppPanel
              compact
              defaultExpanded={showInlineLinker || strictBgOnly}
              defaultPhone={settings.companyPhone || '+967771418679'}
              panelId="amh-modal-bg-wa-panel"
            />
          )}

          {sentDone && (
            <div className="p-2.5 bg-emerald-50 border border-emerald-200 rounded-lg text-emerald-800 font-medium flex items-center gap-2">
              <Check className="w-4 h-4 shrink-0" />
              <span>
                {sentDone === 'background'
                  ? `تم إرسال الرسالة تلقائياً بالخلفية بدون فتح تطبيق واتساب وتوثيقها في سجل ${
                      target.kind === 'invoice'
                        ? 'الفاتورة'
                        : target.kind === 'repair'
                        ? 'بطاقة الصيانة'
                        : 'السند'
                    } ✓`
                  : `تم فتح تطبيق واتساب يدوياً وتوثيق الإرسال في سجل ${
                      target.kind === 'invoice'
                        ? 'الفاتورة'
                        : target.kind === 'repair'
                        ? 'بطاقة الصيانة'
                        : 'السند'
                    }.`}
              </span>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {target.kind === 'invoice' && onOpenInvoicePreview && (
              <button
                type="button"
                onClick={() => {
                  const inv = target.invoice;
                  onClose();
                  onOpenInvoicePreview(inv);
                }}
                className="px-3 py-2 text-xs font-medium bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-100 inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <Eye className="w-3.5 h-3.5" />
                <span>معاينة وطباعة الفاتورة</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 text-xs font-medium bg-white border border-slate-300 text-slate-700 rounded-lg hover:bg-slate-100 whitespace-nowrap"
            >
              إغلاق
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!bgStatus.connected && (
              <button
                type="button"
                onClick={handleOpenWhatsAppManual}
                className="px-3 py-2 text-xs font-medium bg-white border border-slate-300 text-slate-700 hover:bg-slate-100 rounded-lg transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <MessageCircle className="w-3.5 h-3.5 text-emerald-700" />
                <span>
                  {target.kind === 'voucher' && multiVoucherTargets.length > 1
                    ? `فتح واتساب لـ (${activeVoucherTarget?.partyName || 'العميل'}) ثم التالي`
                    : 'فتح واتساب يدوياً'}
                </span>
              </button>
            )}

            {bgStatus.connected || bgStatus.hasSavedSession ? (
              <>
                {target.kind === 'voucher' && multiVoucherTargets.length > 1 && (
                  <button
                    type="button"
                    disabled={sendingBg || sendingAllMulti}
                    onClick={() => void handleSendBackgroundNow()}
                    className="px-3 py-2 text-xs font-semibold bg-emerald-50 border border-emerald-300 text-emerald-900 hover:bg-emerald-100 disabled:opacity-60 rounded-lg transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>إرسال لـ ({activeVoucherTarget?.partyName || 'هذا العميل'}) فقط</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={sendingBg || sendingAllMulti}
                  onClick={() =>
                    target.kind === 'voucher' && multiVoucherTargets.length > 1
                      ? void handleSendAllMultiWithConfirm()
                      : void handleSendBackgroundNow()
                  }
                  className="px-4 py-2 text-xs font-bold bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white rounded-lg transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  {sendingBg || sendingAllMulti ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Send className="w-4 h-4" />
                  )}
                  <span>
                    {sendingBg || sendingAllMulti
                      ? 'جارٍ الإرسال الصامت بالخلفية...'
                      : target.kind === 'voucher' && multiVoucherTargets.length > 1
                      ? `إرسال لكافة العملاء (${multiVoucherTargets.length} رسائل مستقلة كل عميل بحسابه)`
                      : 'إرسال صامت بالخلفية الآن (بدون فتح واتساب)'}
                  </span>
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={sendingBg || reconnectingWa}
                onClick={async () => {
                  setReconnectingWa(true);
                  setShowInlineLinker(true);
                  try {
                    const st = await connectBackgroundWa({ reset: false });
                    if (st.connected) {
                      if (target.kind === 'voucher' && multiVoucherTargets.length > 1) {
                        await handleSendAllMultiWithConfirm();
                      } else {
                        await handleSendBackgroundNow();
                      }
                    }
                  } finally {
                    setReconnectingWa(false);
                  }
                }}
                className="px-4 py-2 text-xs font-bold bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white rounded-lg transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                {reconnectingWa ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <RefreshCw className="w-4 h-4" />
                )}
                <span>
                  {reconnectingWa ? 'جارٍ إعادة الربط...' : 'إعادة ربط واتساب الآن'}
                </span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
