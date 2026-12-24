import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  CloudUpload,
  Copy,
  RefreshCw,
  ShieldAlert,
  Wrench,
  X,
  XCircle,
} from 'lucide-react';
import {
  runFullSyncDiagnosticSimulator,
  type DiagnosticSeverity,
  type SyncDiagnosticReport,
} from '../lib/syncDiagnosticSimulator';
import type { CloudRecoveryReport, PushLocalToCloudResult } from '../hooks/useAmhData';

interface Props {
  open: boolean;
  onClose: () => void;
  workspaceUid?: string | null;
  onForceFullCloudRecovery?: () => Promise<CloudRecoveryReport>;
  onPushLocalDataNow?: () => Promise<PushLocalToCloudResult>;
  onAdoptOtherLocalData?: () => Promise<{ adoptedCount: number; invoices: number; vouchers: number }>;
}

function badgeClass(status: DiagnosticSeverity): string {
  if (status === 'critical') return 'bg-rose-100 text-rose-800 border-rose-300';
  if (status === 'warning') return 'bg-amber-100 text-amber-800 border-amber-300';
  return 'bg-emerald-100 text-emerald-800 border-emerald-300';
}

function StatusIcon({ status }: { status: DiagnosticSeverity }) {
  if (status === 'critical') return <XCircle className="w-4 h-4 text-rose-600 shrink-0" />;
  if (status === 'warning') return <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />;
  return <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />;
}

export function SyncDiagnosticSimulatorModal({
  open,
  onClose,
  workspaceUid,
  onForceFullCloudRecovery,
  onPushLocalDataNow,
  onAdoptOtherLocalData,
}: Props) {
  const [running, setRunning] = useState(false);
  const [progressLabel, setProgressLabel] = useState('');
  const [progressPct, setProgressPct] = useState(0);
  const [report, setReport] = useState<SyncDiagnosticReport | null>(null);
  const [copied, setCopied] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [actionMsg, setActionMsg] = useState<string | null>(null);

  const runSimulation = useCallback(async () => {
    setRunning(true);
    setActionMsg(null);
    setCopied(false);
    try {
      const res = await runFullSyncDiagnosticSimulator({
        uid: workspaceUid,
        onProgress: (label, pct) => {
          setProgressLabel(label);
          setProgressPct(pct);
        },
      });
      setReport(res);
    } finally {
      setRunning(false);
    }
  }, [workspaceUid]);

  useEffect(() => {
    if (open && !report && !running) {
      void runSimulation();
    }
  }, [open, report, running, runSimulation]);

  if (!open) return null;

  const handleCopy = async () => {
    if (!report) return;
    try {
      await navigator.clipboard.writeText(report.rawTextReport);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      setCopied(false);
    }
  };

  const handleSafeFullSync = async () => {
    if (!onForceFullCloudRecovery) return;
    setActionBusy(true);
    setActionMsg(null);
    try {
      const rec = await onForceFullCloudRecovery();
      if (rec.error) {
        setActionMsg(`تعذر الاستعادة: ${rec.error}`);
      } else {
        setActionMsg(
          `تم الفحص الآمن: تم إنقاذ ${rec.recoveredFromCacheCount} سجل ورفع ${rec.pushedPendingCount} سجل. جارٍ إعادة تشغيل المحاكي للتأكد...`
        );
        await runSimulation();
      }
    } finally {
      setActionBusy(false);
    }
  };

  const handlePushMissingLocal = async () => {
    if (!onPushLocalDataNow) return;
    setActionBusy(true);
    setActionMsg(null);
    try {
      const res = await onPushLocalDataNow();
      if (res.error) {
        setActionMsg(`تعذر الرفع: ${res.error}`);
      } else {
        setActionMsg(`تم رفع ${res.pushedCount} سجل من هذا الجهاز للسحابة. جارٍ إعادة الفحص...`);
        await runSimulation();
      }
    } finally {
      setActionBusy(false);
    }
  };

  const handleAdoptOther = async () => {
    if (!onAdoptOtherLocalData) return;
    setActionBusy(true);
    setActionMsg(null);
    try {
      const res = await onAdoptOtherLocalData();
      setActionMsg(`تم دمج ${res.invoices} فاتورة و ${res.vouchers} سند من الحساب المحلي الآخر.`);
      await runSimulation();
    } finally {
      setActionBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[120] bg-black/60 backdrop-blur-[2px] flex items-center justify-center p-2 sm:p-4"
      dir="rtl"
    >
      <div className="bg-white text-slate-900 rounded-2xl shadow-2xl border border-slate-200 w-full max-w-3xl max-h-[92dvh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-4 py-3 bg-slate-900 text-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Activity className="w-5 h-5 text-amber-400 shrink-0" />
            <div className="min-w-0">
              <div className="font-bold text-sm truncate">محاكي فحص المزامنة الشامل (قراءة فقط · آمن 100%)</div>
              <div className="text-[11px] text-slate-300 truncate">
                يفحص الفواتير والسندات في آخر 3 أيام بين الجهاز والسحابة والـ Relay وقواعد الأمان
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg hover:bg-white/10 text-white shrink-0"
            aria-label="إغلاق"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-3 sm:p-4 overflow-y-auto space-y-3 flex-1">
          {running && (
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-2.5">
              <div className="flex items-center gap-2 text-sm font-bold text-slate-800">
                <RefreshCw className="w-4 h-4 animate-spin text-amber-600" />
                <span>{progressLabel || 'جارٍ تشغيل المحاكي الشامل...'}</span>
              </div>
              <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden">
                <div
                  className="h-full bg-amber-500 transition-all duration-300"
                  style={{ width: `${Math.max(8, progressPct)}%` }}
                />
              </div>
            </div>
          )}

          {actionMsg && (
            <div className="rounded-lg border border-sky-200 bg-sky-50 text-sky-950 px-3 py-2 text-xs font-semibold">
              {actionMsg}
            </div>
          )}

          {report && !running && (
            <>
              {/* Root Cause Verdict */}
              <div className={`rounded-xl border p-3 space-y-2 ${badgeClass(report.overallStatus)}`}>
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-1.5 font-extrabold text-sm">
                    <ShieldAlert className="w-4 h-4 shrink-0" />
                    <span>النتيجة والأسباب المكتشفة ({report.rootCauses.length})</span>
                  </div>
                  <span className="text-[10px] font-mono-num opacity-80" dir="ltr">
                    v{report.appVersion} · {report.platform} · {report.ranAt}
                  </span>
                </div>
                <div className="space-y-1.5">
                  {report.rootCauses.map((rc, idx) => (
                    <div
                      key={idx}
                      className="bg-white/85 rounded-lg p-2 border border-black/10 text-xs text-slate-900"
                    >
                      <div className="font-bold flex items-center gap-1.5">
                        <StatusIcon status={rc.severity} />
                        <span>{rc.title}</span>
                      </div>
                      <p className="mt-1 text-[11px] text-slate-700 leading-relaxed">{rc.detail}</p>
                    </div>
                  ))}
                </div>
              </div>

              {/* 3-Day Comparison Table */}
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-2">
                <div className="font-bold text-xs text-slate-900">
                  مقارنة آخر 3 أيام (منذ {report.invoicesWindow.cutoffDate}) والإجمالي
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-[11px] text-right border-collapse">
                    <thead>
                      <tr className="border-b border-slate-300 text-slate-600">
                        <th className="py-1.5 px-2">الجدول</th>
                        <th className="py-1.5 px-2">الجهاز (حديث/كل)</th>
                        <th className="py-1.5 px-2">كاش المحلي</th>
                        <th className="py-1.5 px-2">السحابة (حديث/كل)</th>
                        <th className="py-1.5 px-2">الـ Relay</th>
                        <th className="py-1.5 px-2">آخر رقم محلي / سحابي</th>
                      </tr>
                    </thead>
                    <tbody className="font-mono-num">
                      <tr className="border-b border-slate-200 bg-white">
                        <td className="py-1.5 px-2 font-sans font-bold">الفواتير</td>
                        <td className="py-1.5 px-2 font-bold">
                          {report.invoicesWindow.localCount} / {report.invoicesWindow.localAllCount}
                        </td>
                        <td className="py-1.5 px-2">{report.invoicesWindow.cacheCount}</td>
                        <td className="py-1.5 px-2 font-bold text-emerald-800">
                          {report.invoicesWindow.cloudCount ?? '?'} / {report.invoicesWindow.cloudAllCount ?? '?'}
                        </td>
                        <td className="py-1.5 px-2">{report.invoicesWindow.relayCount ?? '?'}</td>
                        <td className="py-1.5 px-2 text-[10px]">
                          {report.invoicesWindow.latestLocalNo} ({report.invoicesWindow.latestLocalDate})
                          {' / '}
                          {report.invoicesWindow.latestCloudNo} ({report.invoicesWindow.latestCloudDate})
                        </td>
                      </tr>
                      <tr className="bg-white">
                        <td className="py-1.5 px-2 font-sans font-bold">السندات</td>
                        <td className="py-1.5 px-2 font-bold">
                          {report.vouchersWindow.localCount} / {report.vouchersWindow.localAllCount}
                        </td>
                        <td className="py-1.5 px-2">{report.vouchersWindow.cacheCount}</td>
                        <td className="py-1.5 px-2 font-bold text-emerald-800">
                          {report.vouchersWindow.cloudCount ?? '?'} / {report.vouchersWindow.cloudAllCount ?? '?'}
                        </td>
                        <td className="py-1.5 px-2">{report.vouchersWindow.relayCount ?? '?'}</td>
                        <td className="py-1.5 px-2 text-[10px]">
                          {report.vouchersWindow.latestLocalNo} ({report.vouchersWindow.latestLocalDate})
                          {' / '}
                          {report.vouchersWindow.latestCloudNo} ({report.vouchersWindow.latestCloudDate})
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Missing Records Lists */}
              {(report.invoicesWindow.missingInLocal.length > 0 ||
                report.vouchersWindow.missingInLocal.length > 0) && (
                <div className="bg-rose-50 border border-rose-200 rounded-xl p-3 space-y-1.5 text-xs">
                  <div className="font-bold text-rose-900">
                    سجلات موجودة في السحابة وغير ظاهرة في هذا الجهاز:
                  </div>
                  <div className="max-h-36 overflow-y-auto space-y-1">
                    {[...report.invoicesWindow.missingInLocal, ...report.vouchersWindow.missingInLocal].map((d) => (
                      <div key={`${d.col}_${d.id}`} className="bg-white rounded px-2 py-1 border border-rose-100 flex items-center justify-between gap-2 text-[11px]">
                        <span className="font-bold truncate">
                          {d.col === 'invoices' ? 'فاتورة' : 'سند'} {d.docNo} · {d.partyName}
                        </span>
                        <span className="font-mono-num shrink-0 text-slate-600">
                          {d.date} · {d.amount.toFixed(2)} {d.currency}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {(report.invoicesWindow.missingInCloud.length > 0 ||
                report.vouchersWindow.missingInCloud.length > 0) && (
                <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 space-y-1.5 text-xs">
                  <div className="font-bold text-amber-950">
                    سجلات موجودة في هذا الجهاز ولم تصل للسحابة بعد:
                  </div>
                  <div className="max-h-36 overflow-y-auto space-y-1">
                    {[...report.invoicesWindow.missingInCloud, ...report.vouchersWindow.missingInCloud].map((d) => (
                      <div key={`${d.col}_${d.id}`} className="bg-white rounded px-2 py-1 border border-amber-100 text-[11px] space-y-0.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold truncate">
                            {d.col === 'invoices' ? 'فاتورة' : 'سند'} {d.docNo} · {d.partyName}
                          </span>
                          <span className="font-mono-num shrink-0 text-slate-600">
                            {d.date} · {d.amount.toFixed(2)} {d.currency}
                          </span>
                        </div>
                        {d.reason && <div className="text-[10px] text-amber-800">{d.reason}</div>}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Detailed Check Cards */}
              <div className="space-y-2">
                {report.checks.map((ch) => (
                  <div key={ch.id} className="rounded-xl border border-slate-200 bg-white p-2.5 text-xs space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 font-bold text-slate-900">
                        <StatusIcon status={ch.status} />
                        <span>{ch.title}</span>
                      </div>
                      <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded border ${badgeClass(ch.status)}`}>
                        {ch.status === 'critical' ? 'عطل' : ch.status === 'warning' ? 'تنبيه' : 'سليم'}
                      </span>
                    </div>
                    <div className="text-[11px] font-semibold text-slate-700">{ch.summary}</div>
                    <ul className="text-[10px] text-slate-600 space-y-0.5 pr-4 list-disc">
                      {ch.details.map((line, i) => (
                        <li key={i}>{line}</li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-3 py-2.5 bg-slate-50 border-t border-slate-200 flex items-center gap-2 flex-wrap shrink-0">
          <button
            type="button"
            disabled={running || actionBusy}
            onClick={() => void runSimulation()}
            className="px-3 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${running ? 'animate-spin' : ''}`} />
            <span>إعادة الفحص</span>
          </button>

          {onForceFullCloudRecovery && (
            <button
              type="button"
              disabled={running || actionBusy}
              onClick={() => void handleSafeFullSync()}
              className="px-3 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1.5"
            >
              <Wrench className="w-3.5 h-3.5" />
              <span>إعادة ضبط ومزامنة شاملة آمنة</span>
            </button>
          )}

          {onPushLocalDataNow && (
            <button
              type="button"
              disabled={running || actionBusy}
              onClick={() => void handlePushMissingLocal()}
              className="px-3 py-2 rounded-lg bg-sky-700 hover:bg-sky-800 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1.5"
            >
              <CloudUpload className="w-3.5 h-3.5" />
              <span>رفع السجلات المفقودة للسحابة</span>
            </button>
          )}

          {report && report.otherOwnerDocs.total > 0 && onAdoptOtherLocalData && (
            <button
              type="button"
              disabled={running || actionBusy}
              onClick={() => void handleAdoptOther()}
              className="px-3 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white text-xs font-bold"
            >
              دمج سجلات الحساب المحلي الآخر
            </button>
          )}

          {report && (
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="px-3 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-800 text-xs font-bold inline-flex items-center gap-1.5 mr-auto"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>{copied ? 'تم نسخ التقرير ✓' : 'نسخ التقرير الكامل'}</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
