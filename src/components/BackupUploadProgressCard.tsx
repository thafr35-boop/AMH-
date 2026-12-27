import { AlertTriangle, CheckCircle2, Clock, Loader2, MinusCircle, X } from 'lucide-react';
import type { BackupUploadProgressState, BackupUploadStageStatus } from '../hooks/useDailyBackup';

interface Props {
  progress: BackupUploadProgressState;
  compact?: boolean;
  onDismiss?: () => void;
}

function renderStatusIcon(status: BackupUploadStageStatus, compact: boolean) {
  const cls = compact ? 'w-3 h-3 shrink-0' : 'w-3.5 h-3.5 shrink-0';
  if (status === 'done') return <CheckCircle2 className={`${cls} text-emerald-600`} />;
  if (status === 'active') return <Loader2 className={`${cls} text-sky-600 animate-spin`} />;
  if (status === 'error') return <AlertTriangle className={`${cls} text-rose-600`} />;
  if (status === 'skipped') return <MinusCircle className={`${cls} text-amber-600`} />;
  return <Clock className={`${cls} text-slate-400`} />;
}

export function BackupUploadProgressCard({ progress, compact = false, onDismiss }: Props) {
  const isError = !progress.active && progress.status === 'error';
  const isDone = !progress.active && progress.status === 'done';
  const clampedPct = Math.max(0, Math.min(100, Math.round(progress.percent)));

  const shellClass = isError
    ? 'bg-rose-50 border-rose-200 text-rose-950'
    : isDone
    ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
    : 'bg-sky-50 border-sky-200 text-sky-950';

  const barClass = isError
    ? 'bg-rose-600'
    : isDone
    ? 'bg-emerald-600'
    : 'bg-sky-600';

  return (
    <div
      dir="rtl"
      className={`rounded-lg border ${shellClass} ${compact ? 'p-2.5 space-y-2 text-[11px]' : 'p-3.5 space-y-2.5 text-xs'}`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 font-bold">
            {progress.active ? (
              <Loader2 className="w-3.5 h-3.5 text-sky-600 animate-spin shrink-0" />
            ) : isError ? (
              <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
            ) : (
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
            )}
            <span className="truncate">{progress.title}</span>
          </div>
          <div className={`mt-0.5 leading-snug ${compact ? 'text-[10px]' : 'text-[11px]'} opacity-90`}>
            {progress.currentStageLabel}
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <span className="font-mono-num font-extrabold tabular-nums" dir="ltr">
            {clampedPct}%
          </span>
          {!progress.active && onDismiss && (
            <button
              type="button"
              onClick={onDismiss}
              aria-label="إغلاق مراحل الرفع"
              className="p-0.5 rounded hover:bg-black/5 opacity-70 hover:opacity-100"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Progress Bar */}
      <div className="w-full h-2 rounded-full bg-white/80 border border-black/5 overflow-hidden">
        <div
          className={`h-full ${barClass} transition-all duration-300 ease-out`}
          style={{ width: `${Math.max(progress.active ? 4 : clampedPct, clampedPct)}%` }}
        />
      </div>

      {/* Ordered Stage Checklist */}
      <div className={`space-y-1 ${compact ? 'pt-0.5' : 'grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1.5 space-y-0 pt-0.5'}`}>
        {progress.steps.map((step, idx) => (
          <div
            key={step.key}
            className={`flex items-start gap-1.5 ${
              step.status === 'pending'
                ? 'opacity-55'
                : step.status === 'active'
                ? 'font-bold text-sky-900'
                : step.status === 'error'
                ? 'font-bold text-rose-800'
                : step.status === 'skipped'
                ? 'text-amber-800'
                : 'text-emerald-900'
            }`}
          >
            <div className="mt-0.5">{renderStatusIcon(step.status, compact)}</div>
            <div className="min-w-0 flex-1 leading-tight">
              <div className={compact ? 'text-[10px]' : 'text-[11px]'}>
                <span className="font-mono-num ml-1 opacity-70">{idx + 1}.</span>
                <span>{step.label}</span>
              </div>
              {step.detail && (
                <div className="text-[10px] opacity-80 mt-0.5 break-words">{step.detail}</div>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
