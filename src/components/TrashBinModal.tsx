import { useMemo, useState } from 'react';
import {
  AlertCircle,
  Clock,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type { TrashEntityType, TrashItem } from '../types/amh';

interface Props {
  open: boolean;
  onClose: () => void;
  trashItems: TrashItem[];
  onRestoreItem: (item: TrashItem) => Promise<void>;
  onPermanentDeleteItem: (trashId: string) => Promise<void>;
  onEmptyTrash: () => Promise<void>;
}

const ENTITY_LABELS: Record<TrashEntityType, string> = {
  invoice: 'فاتورة',
  voucher: 'سند مالي',
  party: 'عميل / مورد',
  product: 'صنف مخزني',
  repair: 'بطاقة صيانة',
  installment: 'عقد تقسيط',
  account: 'حساب محاسبي',
  quotation: 'عرض سعر',
};

export function TrashBinModal({
  open,
  onClose,
  trashItems,
  onRestoreItem,
  onPermanentDeleteItem,
  onEmptyTrash,
}: Props) {
  const [filterType, setFilterType] = useState<'all' | TrashEntityType>('all');
  const [search, setSearch] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmEmpty, setConfirmEmpty] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return trashItems.filter((item) => {
      if (filterType !== 'all' && item.entityType !== filterType) return false;
      if (!q) return true;
      const hay = `${item.title} ${item.subtitle || ''} ${item.amountSummary || ''} ${item.deletedBy}`.toLowerCase();
      return hay.includes(q);
    });
  }, [trashItems, filterType, search]);

  if (!open) return null;

  const computeRemainingDays = (expiresAtMs: number) => {
    const diff = expiresAtMs - Date.now();
    return Math.max(1, Math.ceil(diff / (86400 * 1000)));
  };

  const handleRestore = async (item: TrashItem) => {
    setBusyId(item.id);
    setStatusMsg(null);
    try {
      await onRestoreItem(item);
      setStatusMsg({
        type: 'ok',
        text: `تم استعادة «${item.title}» بنجاح إلى مكانه الأصلي مع تحديث الأرصدة.`,
      });
    } catch (err) {
      setStatusMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر استعادة السجل.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handlePermanentDelete = async (item: TrashItem) => {
    setBusyId(item.id);
    setStatusMsg(null);
    try {
      await onPermanentDeleteItem(item.id);
      setStatusMsg({
        type: 'ok',
        text: `تم حذف «${item.title}» نهائياً من سلة المحذوفات.`,
      });
    } catch (err) {
      setStatusMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر الحذف النهائي.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleEmptyAll = async () => {
    setBusyId('__empty_all__');
    setStatusMsg(null);
    try {
      await onEmptyTrash();
      setConfirmEmpty(false);
      setStatusMsg({
        type: 'ok',
        text: 'تم تفريغ سلة المحذوفات بالكامل.',
      });
    } catch (err) {
      setStatusMsg({
        type: 'err',
        text: err instanceof Error ? err.message : 'تعذر تفريغ السلة.',
      });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div
      className="amh-backdrop-fade fixed inset-0 z-50 bg-black/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5 no-print"
      dir="rtl"
    >
      <div className="amh-modal-enter amh-card border border-slate-300 rounded-2xl w-full max-w-4xl max-h-[90dvh] flex flex-col overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-rose-500/20 border border-rose-400/40 text-rose-300 flex items-center justify-center shrink-0">
              <Trash2 className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-display text-base sm:text-lg font-extrabold">
                سلة المحذوفات الذكية (حفظ لمدة 30 يوماً مع استعادة بضغطة زر)
              </h2>
              <p className="text-[11px] text-slate-300">
                أي فاتورة أو سند أو عميل أو صنف أو صيانة يتم حذفه يُحفظ هنا تلقائياً لمدة 30 يوماً قبل الحذف النهائي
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

        {/* Filter Bar */}
        <div className="p-4 bg-slate-50 border-b border-slate-200 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              {(
                [
                  ['all', `الكل (${trashItems.length})`],
                  ['invoice', 'الفواتير'],
                  ['voucher', 'السندات'],
                  ['party', 'العملاء والموردين'],
                  ['product', 'الأصناف'],
                  ['repair', 'الصيانة'],
                  ['quotation', 'عروض الأسعار'],
                  ['account', 'الحسابات'],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setFilterType(k)}
                  className={`px-2.5 py-1.5 rounded-lg font-semibold transition-colors ${
                    filterType === k
                      ? 'bg-slate-900 text-white'
                      : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {trashItems.length > 0 && (
              <div>
                {confirmEmpty ? (
                  <div className="inline-flex items-center gap-1.5 bg-red-50 border border-red-200 px-2.5 py-1 rounded-lg text-xs">
                    <span className="text-red-900 font-bold">تأكيد تفريغ الكل؟</span>
                    <button
                      type="button"
                      disabled={busyId !== null}
                      onClick={() => void handleEmptyAll()}
                      className="px-2 py-0.5 rounded bg-red-600 text-white font-bold"
                    >
                      نعم، حذف نهائي
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmEmpty(false)}
                      className="px-2 py-0.5 rounded bg-white border border-slate-300 text-slate-700"
                    >
                      إلغاء
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    data-amh-write="true"
                    onClick={() => setConfirmEmpty(true)}
                    className="px-3 py-1.5 rounded-lg bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 text-xs font-bold inline-flex items-center gap-1.5"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>تفريغ السلة</span>
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="ابحث برقم الفاتورة، اسم العميل، اسم الصنف، أو المبلغ..."
              className="w-full pr-9 pl-3 py-2 text-xs bg-white border border-slate-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-sky-600"
            />
          </div>

          {statusMsg && (
            <div
              className={`px-3 py-2 rounded-lg text-xs font-semibold flex items-center gap-2 ${
                statusMsg.type === 'ok'
                  ? 'bg-emerald-50 border border-emerald-200 text-emerald-900'
                  : 'bg-red-50 border border-red-200 text-red-900'
              }`}
            >
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{statusMsg.text}</span>
            </div>
          )}
        </div>

        {/* Items List */}
        <div className="p-5 overflow-y-auto flex-1 space-y-2.5 text-xs">
          {filtered.length === 0 ? (
            <div className="py-14 text-center space-y-2">
              <Trash2 className="w-11 h-11 text-slate-300 mx-auto" />
              <div className="text-sm font-bold text-slate-700">سلة المحذوفات فارغة</div>
              <p className="text-xs text-slate-500">
                لا توجد سجلات محذوفة ضمن الفلتر الحالي.
              </p>
            </div>
          ) : (
            filtered.map((item) => {
              const daysLeft = computeRemainingDays(item.expiresAtMs);
              const isBusy = busyId === item.id;
              return (
                <div
                  key={item.id}
                  className="p-3.5 rounded-xl bg-white border border-slate-200 hover:border-slate-300 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-2xs"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="px-2 py-0.5 rounded-md bg-slate-100 border border-slate-200 text-slate-800 font-bold text-[11px]">
                        {ENTITY_LABELS[item.entityType] || item.entityType}
                      </span>
                      <span className="font-bold text-slate-900 text-xs sm:text-sm truncate">
                        {item.title}
                      </span>
                      {item.amountSummary && (
                        <span
                          className="px-2 py-0.5 rounded bg-sky-50 border border-sky-200 text-sky-900 font-mono-num font-bold text-[11px]"
                          dir="ltr"
                        >
                          {item.amountSummary}
                        </span>
                      )}
                    </div>
                    {item.subtitle && (
                      <div className="text-slate-600 truncate">{item.subtitle}</div>
                    )}
                    <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-400">
                      <span>حُذف بواسطة: {item.deletedBy}</span>
                      <span dir="ltr">{item.deletedAt.replace('T', ' ').slice(0, 16)}</span>
                      <span className="inline-flex items-center gap-1 text-amber-700 font-semibold">
                        <Clock className="w-3 h-3" />
                        <span>متبقي {daysLeft} يوم للاستعادة</span>
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={isBusy || busyId !== null}
                      onClick={() => void handleRestore(item)}
                      className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold inline-flex items-center gap-1.5 shadow-xs"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>{isBusy ? 'جارٍ الاستعادة...' : 'استعادة السجل'}</span>
                    </button>
                    <button
                      type="button"
                      disabled={isBusy || busyId !== null}
                      onClick={() => void handlePermanentDelete(item)}
                      className="px-2.5 py-1.5 rounded-lg bg-red-50 hover:bg-red-100 disabled:opacity-50 text-red-700 border border-red-200 font-semibold inline-flex items-center gap-1"
                      title="حذف نهائي"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>حذف نهائي</span>
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
