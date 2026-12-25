import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  FileText,
  Image as ImageIcon,
  MessageSquare,
  Phone,
  Send,
  ShieldAlert,
  Smartphone,
  Users,
  X,
} from 'lucide-react';
import {
  QueuedSendConfirmation,
  resolveCurrentSendConfirmation,
  SendChannelBadge,
  subscribeSendConfirmationQueue,
} from '../lib/preSendConfirmBus';

function renderChannelIcon(channel: SendChannelBadge) {
  switch (channel) {
    case 'whatsapp_pdf':
      return <FileText className="w-5 h-5 text-[#ECCB5F]" />;
    case 'whatsapp_image':
      return <ImageIcon className="w-5 h-5 text-[#ECCB5F]" />;
    case 'whatsapp_group':
      return <Users className="w-5 h-5 text-[#ECCB5F]" />;
    case 'sms':
      return <Smartphone className="w-5 h-5 text-[#ECCB5F]" />;
    case 'whatsapp':
    default:
      return <MessageSquare className="w-5 h-5 text-[#ECCB5F]" />;
  }
}

export const PreSendConfirmModal: React.FC = () => {
  const [snapshot, setSnapshot] = useState<{
    current: QueuedSendConfirmation | null;
    pendingCount: number;
  }>({ current: null, pendingCount: 0 });

  useEffect(() => {
    return subscribeSendConfirmationQueue(setSnapshot);
  }, []);

  const current = snapshot.current;

  useEffect(() => {
    if (!current) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        resolveCurrentSendConfirmation(current.id, false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [current]);

  if (!current) return null;

  const { id, request } = current;
  const recipientCount = request.recipientCount ?? 1;
  const previewText = (request.previewText || '').trim();

  const handleDecision = (approved: boolean) => {
    resolveCurrentSendConfirmation(id, approved);
  };

  return (
    <div
      dir="rtl"
      role="dialog"
      aria-modal="true"
      aria-labelledby="amh-presend-confirm-title"
      className="fixed inset-0 z-[9999] flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
      onClick={() => handleDecision(false)}
    >
      <div
        className="w-full sm:max-w-lg max-h-[92dvh] flex flex-col rounded-t-2xl sm:rounded-2xl bg-[#111214] border border-[#D9B23B]/45 shadow-[0_24px_60px_rgba(0,0,0,0.8)] text-[#F2F2F2] overflow-hidden"
        style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 px-4 py-3.5 sm:px-5 sm:py-4 bg-gradient-to-l from-[#1A1C20] to-[#131417] border-b border-[#D9B23B]/25">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-[#D9B23B]/15 border border-[#D9B23B]/40 flex items-center justify-center shrink-0">
              {renderChannelIcon(request.channel)}
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2 mb-1">
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-[#D9B23B]/15 text-[#ECCB5F] border border-[#D9B23B]/35">
                  {request.channelLabel}
                </span>
                {request.isAutomatic && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-amber-500/15 text-amber-300 border border-amber-400/35">
                    <ShieldAlert className="w-3 h-3" />
                    مجدول / تلقائي
                  </span>
                )}
                {snapshot.pendingCount > 1 && (
                  <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-medium bg-white/10 text-zinc-300">
                    متبقي بالانتظار: {snapshot.pendingCount}
                  </span>
                )}
              </div>
              <h2
                id="amh-presend-confirm-title"
                className="text-base sm:text-lg font-bold text-[#ECCB5F] leading-snug"
              >
                {request.title || 'هل تريد تأكيد الإرسال الآن؟'}
              </h2>
            </div>
          </div>

          <button
            type="button"
            onClick={() => handleDecision(false)}
            aria-label="إغلاق وإلغاء الإرسال"
            className="w-9 h-9 rounded-lg flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/10 transition-colors shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-4 py-3.5 sm:px-5 sm:py-4 space-y-3 text-sm">
          {/* Recipient Info Box */}
          <div className="rounded-xl bg-[#181A1F] border border-white/10 p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-zinc-400">المستلم:</span>
              <span className="font-bold text-white text-left sm:text-right break-words">
                {request.recipientLabel}
              </span>
            </div>

            {request.recipientPhone && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-zinc-400 flex items-center gap-1">
                  <Phone className="w-3.5 h-3.5 text-[#D9B23B]" />
                  الرقم:
                </span>
                <span dir="ltr" className="font-mono text-xs sm:text-sm text-[#ECCB5F] tabular-nums">
                  {request.recipientPhone}
                </span>
              </div>
            )}

            {recipientCount > 1 && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs text-zinc-400">عدد المستلمين:</span>
                <span className="font-bold text-[#ECCB5F] tabular-nums">
                  {recipientCount} مستلم
                </span>
              </div>
            )}

            {request.attachmentLabel && (
              <div className="flex items-center justify-between gap-2 pt-1 border-t border-white/5">
                <span className="text-xs text-zinc-400">المرفق:</span>
                <span dir="ltr" className="text-xs font-medium text-emerald-300 truncate max-w-[70%]">
                  {request.attachmentLabel}
                </span>
              </div>
            )}

            {request.recipientsPreview && request.recipientsPreview.length > 0 && (
              <div className="pt-1.5 border-t border-white/5">
                <div className="text-[11px] text-zinc-400 mb-1">عينة من المستلمين:</div>
                <div className="flex flex-wrap gap-1.5">
                  {request.recipientsPreview.slice(0, 5).map((item, idx) => (
                    <span
                      key={idx}
                      className="px-2 py-0.5 rounded-md bg-white/5 border border-white/10 text-[11px] text-zinc-200"
                    >
                      {item}
                    </span>
                  ))}
                  {recipientCount > request.recipientsPreview.slice(0, 5).length && (
                    <span className="px-2 py-0.5 rounded-md bg-[#D9B23B]/10 text-[11px] text-[#ECCB5F]">
                      +{recipientCount - request.recipientsPreview.slice(0, 5).length} آخرين
                    </span>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Preview Text */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-xs font-medium text-zinc-400">معاينة نص الرسالة:</span>
              <span className="text-[11px] text-zinc-500">لن يُرسل أي شيء إلا بعد موافقتك</span>
            </div>
            <div className="rounded-xl bg-[#0B0C0E] border border-white/10 p-3 max-h-44 overflow-y-auto whitespace-pre-wrap break-words text-xs sm:text-[13px] leading-relaxed text-zinc-200">
              {previewText || '— رسالة بدون نص إضافي —'}
            </div>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="px-4 py-3.5 sm:px-5 sm:py-4 bg-[#15171B] border-t border-white/10 flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={() => handleDecision(false)}
            className="min-h-[44px] px-5 py-2.5 rounded-xl border border-red-500/40 bg-red-500/10 hover:bg-red-500/20 text-red-200 font-semibold text-sm flex items-center justify-center gap-2 transition-colors"
          >
            <X className="w-4 h-4" />
            <span>لا، إلغاء</span>
          </button>

          <button
            type="button"
            onClick={() => handleDecision(true)}
            className="min-h-[44px] px-6 py-2.5 rounded-xl bg-gradient-to-l from-[#D9B23B] to-[#C29B28] hover:from-[#ECCB5F] hover:to-[#D9B23B] text-[#111214] font-extrabold text-sm flex items-center justify-center gap-2 shadow-[0_6px_20px_rgba(217,178,59,0.3)] transition-all"
          >
            <CheckCircle2 className="w-4 h-4" />
            <span>نعم، إرسال الآن</span>
            <Send className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};
