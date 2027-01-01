import { useEffect, useState } from 'react';
import { Gauge, Leaf, RotateCcw, ShieldCheck } from 'lucide-react';
import {
  DailyQuotaStats,
  getDailyQuotaStats,
  recordLocalFirestoreUsage,
  resetDailyQuotaStats,
  setMaxSaverModeEnabled,
  SPARK_DAILY_READ_LIMIT,
  SPARK_DAILY_WRITE_LIMIT,
  subscribeDailyQuotaStats,
} from '../lib/firestoreQuotaTracker';

export { recordLocalFirestoreUsage };

export function FirestoreQuotaCard() {
  const [stats, setStats] = useState<DailyQuotaStats>(() => getDailyQuotaStats());

  useEffect(() => {
    return subscribeDailyQuotaStats(setStats);
  }, []);

  const readPct = Math.min(100, (stats.reads / SPARK_DAILY_READ_LIMIT) * 100);
  const writePct = Math.min(100, ((stats.writes + stats.deletes) / SPARK_DAILY_WRITE_LIMIT) * 100);

  const barColor = (pct: number) =>
    pct >= 85 ? 'bg-rose-600' : pct >= 60 ? 'bg-amber-500' : 'bg-emerald-600';

  return (
    <div className="bg-white border border-slate-200 rounded-2xl p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <div className="p-2 rounded-xl bg-teal-50 border border-teal-200 text-teal-800 shrink-0">
            <Gauge className="w-5 h-5" />
          </div>
          <div>
            <h3 className="font-display text-sm font-bold text-slate-900">
              مؤشر استهلاك حصة Firestore اليومية (محلي — 0 قراءات إضافية)
            </h3>
            <p className="text-[11px] text-slate-500 mt-0.5">
              تقدير محلي لنشاط هذا الجهاز ليوم <span className="font-mono">{stats.dayKey}</span> (تتجدد الحصة المجانية منتصف ليل توقيت المحيط الهادئ).
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setMaxSaverModeEnabled(!stats.maxSaverMode)}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold border inline-flex items-center gap-1.5 transition-colors ${
              stats.maxSaverMode
                ? 'bg-emerald-700 border-emerald-800 text-white shadow-xs'
                : 'bg-slate-50 border-slate-300 text-slate-800 hover:bg-emerald-50 hover:border-emerald-300'
            }`}
          >
            <Leaf className="w-3.5 h-3.5" />
            <span>{stats.maxSaverMode ? 'وضع التوفير الأقصى: مفعّل ✓' : 'تفعيل وضع التوفير الأقصى'}</span>
          </button>
          <button
            type="button"
            onClick={() => resetDailyQuotaStats()}
            title="تصفير العداد المحلي"
            className="p-1.5 rounded-lg border border-slate-200 text-slate-500 hover:text-slate-900 hover:bg-slate-100"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
        <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
          <div className="flex items-center justify-between font-bold text-slate-800">
            <span>القراءات اليومية (Reads)</span>
            <span className="font-mono-num" dir="ltr">
              {stats.reads.toLocaleString('en-US')} / {SPARK_DAILY_READ_LIMIT.toLocaleString('en-US')}
            </span>
          </div>
          <div className="h-2 rounded-full bg-slate-200 overflow-hidden">
            <div className={`h-full transition-all ${barColor(readPct)}`} style={{ width: `${readPct}%` }} />
          </div>
          <div className="text-[10px] text-slate-500">النسبة المستهلكة محلياً: {readPct.toFixed(1)}%</div>
        </div>

        <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
          <div className="flex items-center justify-between font-bold text-slate-800">
            <span>الكتابات والحذف (Writes/Deletes)</span>
            <span className="font-mono-num" dir="ltr">
              {(stats.writes + stats.deletes).toLocaleString('en-US')} / {SPARK_DAILY_WRITE_LIMIT.toLocaleString('en-US')}
            </span>
          </div>
          <div className="h-2 rounded-full bg-slate-200 overflow-hidden">
            <div className={`h-full transition-all ${barColor(writePct)}`} style={{ width: `${writePct}%` }} />
          </div>
          <div className="text-[10px] text-slate-500">
            كتابة: {stats.writes} · حذف: {stats.deletes} ({writePct.toFixed(1)}%)
          </div>
        </div>
      </div>

      {stats.maxSaverMode && (
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-950 text-[11px] font-semibold flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
          <span>
            وضع التوفير الأقصى نشط: تم إيقاف الفحوصات الخلفية التلقائية لـ Firestore وإبقاء المزامنة الفورية عبر خادم الـ Relay فقط لحماية الحصة المجانية.
          </span>
        </div>
      )}
    </div>
  );
}
