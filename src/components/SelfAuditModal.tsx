import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  RefreshCw,
  ShieldCheck,
  Wrench,
  X,
} from 'lucide-react';
import type { SelfAuditFinding, SelfAuditReport } from '../types/amh';

interface Props {
  open: boolean;
  onClose: () => void;
  report: SelfAuditReport;
  onReRunAudit: () => void;
  onAutoFixFindings?: (findings: SelfAuditFinding[]) => Promise<number>;
}

const CATEGORY_LABELS: Record<SelfAuditFinding['category'], string> = {
  duplicates: 'الحركات المكررة واليتيمة',
  party_balance: 'مطابقة أرصدة العملاء والموردين',
  cashbox_balance: 'مطابقة الصناديق والحسابات',
  inventory: 'سلامة المخزون والتكلفة',
  invoice_math: 'حسابات الفواتير والمتبقي',
  repair_math: 'حسابات بطاقات الصيانة',
};

export function SelfAuditModal({
  open,
  onClose,
  report,
  onReRunAudit,
  onAutoFixFindings,
}: Props) {
  const [selectedCategory, setSelectedCategory] = useState<'all' | SelfAuditFinding['category']>('all');
  const [fixing, setFixing] = useState(false);
  const [fixResultMsg, setFixResultMsg] = useState<string | null>(null);

  const filteredFindings = useMemo(() => {
    if (selectedCategory === 'all') return report.findings;
    return report.findings.filter((f) => f.category === selectedCategory);
  }, [report.findings, selectedCategory]);

  const autoFixableList = useMemo(
    () =>
      filteredFindings.filter(
        (f) =>
          f.autoFixable &&
          (f.category === 'duplicates'
            ? (Array.isArray(f.duplicateIds) && f.duplicateIds.length > 0) || Boolean(f.entityId)
            : Boolean(f.entityId) && typeof f.expectedValue === 'number')
      ),
    [filteredFindings]
  );

  if (!open) return null;

  const handleAutoFixAll = async () => {
    if (!onAutoFixFindings || autoFixableList.length === 0) return;
    setFixing(true);
    setFixResultMsg(null);
    try {
      const fixedCount = await onAutoFixFindings(autoFixableList);
      setFixResultMsg(`تم إصلاح وتصحيح ${fixedCount} سجل بنجاح وإعادة مطابقة الأرصدة.`);
      onReRunAudit();
    } catch (err) {
      setFixResultMsg(err instanceof Error ? err.message : 'تعذر إتمام الإصلاح التلقائي.');
    } finally {
      setFixing(false);
    }
  };

  const isHealthy = report.criticalCount === 0 && report.warningCount === 0;

  return (
    <div
      className="amh-backdrop-fade fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5 no-print"
      dir="rtl"
    >
      <div className="amh-modal-enter amh-card border border-slate-300 rounded-2xl w-full max-w-4xl max-h-[90dvh] flex flex-col overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                isHealthy
                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/40'
                  : 'bg-amber-500/20 text-amber-300 border border-amber-400/40'
              }`}
            >
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-display text-base sm:text-lg font-extrabold">
                مدقق المطابقة الذاتي اليومي للبيانات والحسابات
              </h2>
              <p className="text-[11px] text-slate-300">
                فحص آلي لتطابق كشوفات الحساب، الصناديق، المخزون، التكلفة، والمتبقي في الفواتير والصيانة
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Summary KPI Strip */}
        <div className="p-4 bg-slate-50 border-b border-slate-200 space-y-3">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div className="bg-white border border-slate-200 rounded-xl p-3">
              <div className="text-slate-500">إجمالي نقاط الفحص</div>
              <div className="font-mono-num text-lg font-extrabold text-slate-900 mt-0.5">
                {report.totalChecks}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-3">
              <div className="text-slate-500">حالة المطابقة العامة</div>
              <div
                className={`text-sm font-extrabold mt-1 inline-flex items-center gap-1 ${
                  isHealthy ? 'text-emerald-700' : 'text-amber-700'
                }`}
              >
                {isHealthy ? (
                  <>
                    <CheckCircle2 className="w-4 h-4" />
                    <span>سليمة ومتطابقة 100%</span>
                  </>
                ) : (
                  <>
                    <AlertTriangle className="w-4 h-4" />
                    <span>توجد ملاحظات للمراجعة</span>
                  </>
                )}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-3">
              <div className="text-slate-500">فروقات حرجة</div>
              <div
                className={`font-mono-num text-lg font-extrabold mt-0.5 ${
                  report.criticalCount > 0 ? 'text-red-700' : 'text-emerald-700'
                }`}
              >
                {report.criticalCount}
              </div>
            </div>
            <div className="bg-white border border-slate-200 rounded-xl p-3">
              <div className="text-slate-500">تنبيهات وتحذيرات</div>
              <div
                className={`font-mono-num text-lg font-extrabold mt-0.5 ${
                  report.warningCount > 0 ? 'text-amber-700' : 'text-slate-700'
                }`}
              >
                {report.warningCount}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              {(
                [
                  ['all', `الكل (${report.findings.length})`],
                  [
                    'duplicates',
                    `مكرر ويتيم (${
                      report.findings.filter((f) => f.category === 'duplicates').length
                    })`,
                  ],
                  ['party_balance', 'أرصدة العملاء والموردين'],
                  ['cashbox_balance', 'الصناديق والحسابات'],
                  ['inventory', 'المخزون والتكلفة'],
                  ['invoice_math', 'الفواتير'],
                  ['repair_math', 'الصيانة'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setSelectedCategory(key)}
                  className={`px-2.5 py-1.5 rounded-lg font-semibold transition-colors ${
                    selectedCategory === key
                      ? 'bg-slate-900 text-white'
                      : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              {onAutoFixFindings && autoFixableList.length > 0 && (
                <button
                  type="button"
                  data-amh-write="true"
                  disabled={fixing}
                  onClick={() => void handleAutoFixAll()}
                  className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-xs"
                >
                  <Wrench className="w-3.5 h-3.5" />
                  <span>
                    {fixing
                      ? 'جارٍ الإصلاح...'
                      : `إصلاح التطابق التلقائي (${autoFixableList.length})`}
                  </span>
                </button>
              )}
              <button
                type="button"
                onClick={onReRunAudit}
                className="px-3 py-1.5 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 text-slate-800 text-xs font-bold inline-flex items-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5 text-sky-700" />
                <span>إعادة الفحص الآن</span>
              </button>
            </div>
          </div>

          {fixResultMsg && (
            <div className="px-3 py-2 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-semibold">
              {fixResultMsg}
            </div>
          )}
        </div>

        {/* Findings List */}
        <div className="p-5 overflow-y-auto flex-1 space-y-2.5 text-xs">
          {filteredFindings.length === 0 ? (
            <div className="py-12 text-center space-y-2">
              <CheckCircle2 className="w-12 h-12 text-emerald-600 mx-auto" />
              <div className="text-sm font-extrabold text-slate-900">
                جميع الأرصدة والفواتير والمخزون متطابقة تماماً
              </div>
              <p className="text-xs text-slate-500">
                لم يتم رصد أي فروقات حسابية أو أخطاء في التكلفة أو المخزون ضمن هذا القسم.
              </p>
            </div>
          ) : (
            filteredFindings.map((f) => (
              <div
                key={f.id}
                className={`p-3.5 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                  f.severity === 'critical'
                    ? 'bg-red-50/70 border-red-200'
                    : f.severity === 'warning'
                    ? 'bg-amber-50/70 border-amber-200'
                    : 'bg-sky-50/60 border-sky-200'
                }`}
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                        f.severity === 'critical'
                          ? 'bg-red-600 text-white'
                          : f.severity === 'warning'
                          ? 'bg-amber-600 text-white'
                          : 'bg-sky-700 text-white'
                      }`}
                    >
                      {f.severity === 'critical'
                        ? 'فرق حرج'
                        : f.severity === 'warning'
                        ? 'تنبيه'
                        : 'ملاحظة'}
                    </span>
                    <span className="text-[11px] font-semibold text-slate-500">
                      {CATEGORY_LABELS[f.category]}
                    </span>
                  </div>
                  <div className="font-bold text-slate-900 text-xs sm:text-sm">{f.title}</div>
                  <div className="text-slate-700 leading-relaxed">{f.details}</div>
                </div>

                {onAutoFixFindings && f.autoFixable && (
                  <button
                    type="button"
                    disabled={fixing}
                    onClick={() => void onAutoFixFindings([f]).then(() => onReRunAudit())}
                    className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-bold text-[11px] shrink-0 inline-flex items-center gap-1 self-start sm:self-center"
                  >
                    <Wrench className="w-3.5 h-3.5" />
                    <span>تصحيح تلقائي</span>
                  </button>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
