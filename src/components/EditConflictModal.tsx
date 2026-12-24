import { AlertTriangle, CloudDownload, Save, X } from 'lucide-react';
import type { EditConflictPending } from '../types/amh';

interface Props {
  conflict: EditConflictPending | null;
  resolving?: boolean;
  onResolve: (choice: 'overwrite' | 'discard_and_refresh') => Promise<void> | void;
}

const COLLECTION_AR: Record<EditConflictPending['collection'], string> = {
  products: 'بطاقة صنف',
  parties: 'بطاقة عميل / مورد',
  accounts: 'حساب محاسبي',
  invoices: 'فاتورة',
  vouchers: 'سند مالي',
  repairs: 'بطاقة صيانة',
};

export function EditConflictModal({ conflict, resolving = false, onResolve }: Props) {
  if (!conflict) return null;

  const formatTime = (ms: number) => {
    if (!Number.isFinite(ms) || ms <= 0) return 'غير محدد';
    try {
      return new Date(ms).toLocaleString('ar-YE', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        day: '2-digit',
        month: '2-digit',
      });
    } catch {
      return new Date(ms).toISOString();
    }
  };

  return (
    <div
      className="amh-backdrop-fade fixed inset-0 z-[70] bg-black/75 backdrop-blur-xs flex items-center justify-center p-4 no-print"
      dir="rtl"
    >
      <div className="amh-popover-enter amh-card border-2 border-amber-400 rounded-2xl w-full max-w-lg overflow-hidden shadow-2xl">
        <div className="px-5 py-3.5 bg-amber-50 border-b border-amber-200 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-amber-100 border border-amber-300 text-amber-800 flex items-center justify-center shrink-0">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-display text-sm sm:text-base font-extrabold text-amber-950">
                تنبيه منع تضارب التعديلات بين الأجهزة
              </h3>
              <p className="text-[11px] text-amber-800">
                تم تعديل هذا السجل من جهاز آخر أثناء فتحك له لتجنب الكتابة فوق البيانات بالخطأ
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={resolving}
            onClick={() => void onResolve('discard_and_refresh')}
            className="p-1.5 rounded-lg text-amber-700 hover:bg-amber-100 disabled:opacity-50"
            title="إغلاق وتحديث من السحابة"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 text-xs">
          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500 font-semibold">نوع السجل</span>
              <span className="font-bold text-slate-900">
                {COLLECTION_AR[conflict.collection] || conflict.collection}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500 font-semibold">السجل</span>
              <span className="font-bold text-slate-900">{conflict.recordLabel}</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500 font-semibold">آخر تحديث على جهازك عند بدء التعديل</span>
              <span className="font-mono-num text-slate-700" dir="ltr">
                {formatTime(conflict.localEditedAtMs)}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500 font-semibold">تحديث أحدث في السحابة / الجهاز الآخر</span>
              <span className="font-mono-num font-bold text-amber-800" dir="ltr">
                {formatTime(conflict.remoteUpdatedAtMs)}
              </span>
            </div>
          </div>

          {conflict.summary && (
            <p className="text-slate-600 leading-relaxed">{conflict.summary}</p>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
            <button
              type="button"
              disabled={resolving}
              onClick={() => void onResolve('overwrite')}
              className="px-4 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white font-bold inline-flex items-center justify-center gap-1.5 shadow-xs"
            >
              <Save className="w-4 h-4 shrink-0" />
              <span>الاحتفاظ بتعديلي وحفظه</span>
            </button>
            <button
              type="button"
              disabled={resolving}
              onClick={() => void onResolve('discard_and_refresh')}
              className="px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white font-bold inline-flex items-center justify-center gap-1.5 shadow-xs"
            >
              <CloudDownload className="w-4 h-4 shrink-0" />
              <span>تجاهل وتحديث من السحابة</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
