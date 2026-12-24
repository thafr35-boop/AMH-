import {
  CheckSquare,
  MessageCircle,
  MessageSquare,
  PhoneCall,
  RotateCcw,
  SkipForward,
  X,
} from 'lucide-react';
import {
  ActiveSequentialQueue,
  SEQUENTIAL_MODE_LABELS,
  SequentialContactMode,
} from '../hooks/useSequentialContactQueue';

interface Props {
  selectedCount: number;
  onClearSelection: () => void;
  onStartQueue: (mode: SequentialContactMode) => void;
  activeQueue: ActiveSequentialQueue | null;
  onAdvanceNext: () => void;
  onReopenCurrent: () => void;
  onStopQueue: () => void;
  notice: string | null;
  onDismissNotice: () => void;
  bottomOffsetClass?: string;
}

export function SequentialQueueBar({
  selectedCount,
  onClearSelection,
  onStartQueue,
  activeQueue,
  onAdvanceNext,
  onReopenCurrent,
  onStopQueue,
  notice,
  onDismissNotice,
  bottomOffsetClass = 'bottom-[74px]',
}: Props) {
  if (!activeQueue && selectedCount === 0 && !notice) return null;

  return (
    <div
      className={`no-print fixed ${bottomOffsetClass} inset-x-2.5 z-40 flex flex-col gap-1.5 pointer-events-none max-w-lg mx-auto`}
      dir="rtl"
    >
      {notice && (
        <div className="pointer-events-auto px-3 py-1.5 rounded-xl bg-slate-900 text-white text-[11px] font-bold shadow-lg border border-slate-700 flex items-center justify-between gap-2">
          <span className="truncate">{notice}</span>
          <button
            type="button"
            onClick={onDismissNotice}
            className="text-slate-300 hover:text-white shrink-0"
            aria-label="إغلاق التنبيه"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {activeQueue && (
        <div className="pointer-events-auto px-2.5 py-2 rounded-2xl bg-slate-900 text-white shadow-xl border border-[#D9B23B]/60 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <span
              className={`w-7 h-7 rounded-xl flex items-center justify-center shrink-0 ${
                activeQueue.mode === 'whatsapp'
                  ? 'bg-emerald-500/20 text-emerald-300'
                  : activeQueue.mode === 'sms'
                  ? 'bg-sky-500/20 text-sky-300'
                  : 'bg-indigo-500/20 text-indigo-300'
              }`}
            >
              {activeQueue.mode === 'whatsapp' ? (
                <MessageCircle className="w-4 h-4" />
              ) : activeQueue.mode === 'sms' ? (
                <MessageSquare className="w-4 h-4" />
              ) : (
                <PhoneCall className="w-4 h-4" />
              )}
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 text-[10.5px] font-bold text-[#F4D87B]">
                <span className="truncate">{SEQUENTIAL_MODE_LABELS[activeQueue.mode]}</span>
                <span className="font-mono-num tabular-nums px-1.5 py-px rounded bg-white/10 text-white shrink-0" dir="ltr">
                  {activeQueue.index + 1} / {activeQueue.items.length}
                </span>
              </div>
              <div className="text-[11px] font-bold text-white truncate">
                {activeQueue.items[activeQueue.index]?.name || ''}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={onReopenCurrent}
              title="إعادة فتح الحالي"
              aria-label="إعادة فتح الحالي"
              className="w-8 h-8 rounded-xl bg-white/10 hover:bg-white/20 text-slate-200 flex items-center justify-center touch-manipulation"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={onAdvanceNext}
              className="h-8 px-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-[11px] inline-flex items-center gap-1 whitespace-nowrap touch-manipulation"
            >
              <span>{activeQueue.index + 1 < activeQueue.items.length ? 'التالي' : 'إنهاء'}</span>
              <SkipForward className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={onStopQueue}
              title="إيقاف القائمة"
              aria-label="إيقاف القائمة"
              className="w-8 h-8 rounded-xl bg-rose-500/20 hover:bg-rose-500/35 text-rose-200 flex items-center justify-center touch-manipulation"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {!activeQueue && selectedCount > 0 && (
        <div className="pointer-events-auto px-2 py-2 rounded-2xl bg-slate-900/95 backdrop-blur-md text-white shadow-xl border border-slate-700 flex items-center justify-between gap-1.5">
          <div className="flex items-center gap-1.5 px-1.5 shrink-0">
            <CheckSquare className="w-3.5 h-3.5 text-emerald-400" />
            <span className="font-mono-num tabular-nums text-[11.5px] font-extrabold text-white whitespace-nowrap">
              {selectedCount}
            </span>
          </div>

          <div className="flex items-center gap-1 flex-1 justify-center">
            <button
              type="button"
              onClick={() => onStartQueue('whatsapp')}
              className="h-8 px-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-extrabold inline-flex items-center gap-1 whitespace-nowrap touch-manipulation"
            >
              <MessageCircle className="w-3.5 h-3.5" />
              <span>واتساب</span>
            </button>
            <button
              type="button"
              onClick={() => onStartQueue('sms')}
              className="h-8 px-2.5 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-extrabold inline-flex items-center gap-1 whitespace-nowrap touch-manipulation"
            >
              <MessageSquare className="w-3.5 h-3.5" />
              <span>رسالة</span>
            </button>
            <button
              type="button"
              onClick={() => onStartQueue('call')}
              className="h-8 px-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-extrabold inline-flex items-center gap-1 whitespace-nowrap touch-manipulation"
            >
              <PhoneCall className="w-3.5 h-3.5" />
              <span>اتصال</span>
            </button>
          </div>

          <button
            type="button"
            onClick={onClearSelection}
            title="إلغاء التحديد"
            aria-label="إلغاء التحديد"
            className="h-8 px-2 rounded-xl bg-white/10 hover:bg-white/20 text-slate-200 text-[10.5px] font-bold inline-flex items-center gap-1 whitespace-nowrap shrink-0 touch-manipulation"
          >
            <X className="w-3.5 h-3.5" />
            <span>إلغاء</span>
          </button>
        </div>
      )}
    </div>
  );
}
