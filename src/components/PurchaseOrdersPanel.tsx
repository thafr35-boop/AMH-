import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeftCircle,
  CheckCircle2,
  ClipboardList,
  MessageCircle,
  Pencil,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { openInstalledWhatsAppApp } from '../lib/whatsapp';
import { printHtmlDocument } from '../lib/htmlPrint';
import { syncPurchaseOrdersViaRelay } from '../lib/realtimeSyncRelay';
import {
  ALL_CURRENCIES,
  CURRENCY_NAMES,
  CurrencyCode,
  formatMoney,
  getEffectiveRates,
  InvoiceItem,
  Party,
  Product,
  todayISO,
  WorkspaceSettings,
} from '../types/amh';

export type PurchaseOrderStatus = 'draft' | 'sent' | 'converted';

export interface PurchaseOrder {
  id: string;
  poNo: string;
  date: string;
  expectedDate?: string;
  partyId?: string;
  partyName: string;
  partyPhone?: string;
  currency: CurrencyCode;
  exchangeRate: number;
  items: InvoiceItem[];
  total: number;
  notes?: string;
  status: PurchaseOrderStatus;
  createdAtIso: string;
  updatedAtIso: string;
}

const PO_STATUS_LABELS: Record<PurchaseOrderStatus, string> = {
  draft: 'مسودة',
  sent: 'أُرسل للمورد',
  converted: 'محوّل لفاتورة شراء',
};

const PO_STATUS_COLORS: Record<PurchaseOrderStatus, string> = {
  draft: 'bg-slate-100 text-slate-700 border-slate-200',
  sent: 'bg-sky-50 text-sky-800 border-sky-200',
  converted: 'bg-emerald-50 text-emerald-800 border-emerald-200',
};

function getPoStorageKey(ownerKey: string): string {
  return `amh_purchase_orders_v1_${ownerKey || 'local'}`;
}

export function loadPurchaseOrders(ownerKey: string): PurchaseOrder[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(getPoStorageKey(ownerKey));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as PurchaseOrder[]) : [];
  } catch {
    return [];
  }
}

export function savePurchaseOrders(ownerKey: string, list: PurchaseOrder[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(getPoStorageKey(ownerKey), JSON.stringify(list));
  } catch {
    // Non-blocking storage quota fallback
  }
}

interface Props {
  ownerKey: string;
  products: Product[];
  parties: Party[];
  settings: WorkspaceSettings;
  canDelete?: boolean;
  onConvertToPurchaseInvoice: (po: PurchaseOrder) => void;
  onCountChange?: (count: number) => void;
}

export function PurchaseOrdersPanel({
  ownerKey,
  products,
  parties,
  settings,
  canDelete = true,
  onConvertToPurchaseInvoice,
  onCountChange,
}: Props) {
  const baseCur = settings.baseCurrency || 'YER';
  const effectiveRates = useMemo(() => getEffectiveRates(settings), [settings]);

  const [orders, setOrders] = useState<PurchaseOrder[]>(() => loadPurchaseOrders(ownerKey));
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | PurchaseOrderStatus>('all');
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);

  // Form state
  const [partyId, setPartyId] = useState('');
  const [partyName, setPartyName] = useState('');
  const [partyPhone, setPartyPhone] = useState('');
  const [currency, setCurrency] = useState<CurrencyCode>(baseCur);
  const [expectedDate, setExpectedDate] = useState('');
  const [notes, setNotes] = useState('');
  const [items, setItems] = useState<InvoiceItem[]>([]);
  const [pickerProductId, setPickerProductId] = useState('');
  const [pickerQty, setPickerQty] = useState('1');
  const [customItemName, setCustomItemName] = useState('');
  const [customItemQty, setCustomItemQty] = useState('1');
  const [customItemPrice, setCustomItemPrice] = useState('0');
  const [formError, setFormError] = useState<string | null>(null);

  const [syncState, setSyncState] = useState<'idle' | 'syncing' | 'synced' | 'offline'>('idle');

  const runRelaySync = async (localList: PurchaseOrder[], deletedIds: string[] = []) => {
    setSyncState('syncing');
    const res = await syncPurchaseOrdersViaRelay<PurchaseOrder>(localList, deletedIds, 'merge');
    if (res.ok && res.orders) {
      setOrders(res.orders);
      savePurchaseOrders(ownerKey, res.orders);
      onCountChange?.(res.orders.length);
      setSyncState('synced');
    } else {
      setSyncState('offline');
    }
  };

  useEffect(() => {
    const loaded = loadPurchaseOrders(ownerKey);
    setOrders(loaded);
    onCountChange?.(loaded.length);
    void runRelaySync(loaded);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ownerKey]);

  const persistOrders = (next: PurchaseOrder[], deletedIds: string[] = []) => {
    setOrders(next);
    savePurchaseOrders(ownerKey, next);
    onCountChange?.(next.length);
    void runRelaySync(next, deletedIds);
  };

  const orderedSuppliers = useMemo(() => {
    const rank = (t: Party['partyType']) => (t === 'supplier' ? 0 : t === 'both' ? 1 : 2);
    return [...parties].sort((a, b) => rank(a.partyType) - rank(b.partyType));
  }, [parties]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return orders.filter((po) => {
      if (statusFilter !== 'all' && po.status !== statusFilter) return false;
      if (!q) return true;
      return (
        po.poNo.toLowerCase().includes(q) ||
        po.partyName.toLowerCase().includes(q) ||
        (po.notes || '').toLowerCase().includes(q) ||
        po.items.some((it) => it.name.toLowerCase().includes(q))
      );
    });
  }, [orders, search, statusFilter]);

  const openCreate = () => {
    setEditingId(null);
    setPartyId('');
    setPartyName('');
    setPartyPhone('');
    setCurrency(baseCur);
    setExpectedDate('');
    setNotes('');
    setItems([]);
    setPickerProductId('');
    setPickerQty('1');
    setCustomItemName('');
    setCustomItemQty('1');
    setCustomItemPrice('0');
    setFormError(null);
    setEditorOpen(true);
  };

  const openEdit = (po: PurchaseOrder) => {
    setEditingId(po.id);
    setPartyId(po.partyId || '');
    setPartyName(po.partyName);
    setPartyPhone(po.partyPhone || '');
    setCurrency(po.currency);
    setExpectedDate(po.expectedDate || '');
    setNotes(po.notes || '');
    setItems(po.items.map((it) => ({ ...it })));
    setFormError(null);
    setEditorOpen(true);
  };

  const addProductItem = () => {
    const p = products.find((x) => x.id === pickerProductId);
    if (!p) return;
    const qty = Math.max(1, Number(pickerQty) || 1);
    const rate = currency === baseCur ? 1 : effectiveRates[currency] || 1;
    const unitCostInCur = Number((Number(p.costPrice || 0) / rate).toFixed(2));
    setItems((prev) => [
      ...prev,
      {
        productId: p.id,
        name: p.name,
        sku: p.sku || '',
        qty,
        unitPrice: unitCostInCur,
        costPrice: unitCostInCur,
        total: Number((qty * unitCostInCur).toFixed(2)),
      },
    ]);
    setPickerProductId('');
    setPickerQty('1');
  };

  const addCustomItem = () => {
    const nm = customItemName.trim();
    if (!nm) return;
    const qty = Math.max(1, Number(customItemQty) || 1);
    const price = Math.max(0, Number(customItemPrice) || 0);
    setItems((prev) => [
      ...prev,
      {
        productId: `custom_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name: nm,
        sku: '',
        qty,
        unitPrice: price,
        costPrice: price,
        total: Number((qty * price).toFixed(2)),
      },
    ]);
    setCustomItemName('');
    setCustomItemQty('1');
    setCustomItemPrice('0');
  };

  const formTotal = useMemo(
    () => Number(items.reduce((s, it) => s + (Number(it.qty) || 0) * (Number(it.unitPrice) || 0), 0).toFixed(2)),
    [items]
  );

  const handleSave = () => {
    if (!partyName.trim()) {
      setFormError('يرجى اختيار المورد أو كتابة اسمه.');
      return;
    }
    if (items.length === 0) {
      setFormError('يرجى إضافة صنف واحد على الأقل إلى طلب الشراء.');
      return;
    }
    const nowIso = new Date().toISOString();
    const rate = currency === baseCur ? 1 : effectiveRates[currency] || 1;
    const normalizedItems = items.map((it) => {
      const qty = Math.max(0.01, Number(it.qty) || 1);
      const unitPrice = Math.max(0, Number(it.unitPrice) || 0);
      return { ...it, qty, unitPrice, total: Number((qty * unitPrice).toFixed(2)) };
    });
    const total = Number(normalizedItems.reduce((s, it) => s + it.total, 0).toFixed(2));

    if (editingId) {
      const next = orders.map((o) =>
        o.id === editingId
          ? {
              ...o,
              partyId: partyId || undefined,
              partyName: partyName.trim(),
              partyPhone: partyPhone.trim() || undefined,
              currency,
              exchangeRate: rate,
              expectedDate: expectedDate || undefined,
              notes: notes.trim() || undefined,
              items: normalizedItems,
              total,
              updatedAtIso: nowIso,
            }
          : o
      );
      persistOrders(next);
    } else {
      const year = new Date().getFullYear();
      const seq = orders.length + 1;
      const poNo = `PO-${year}-${String(seq).padStart(3, '0')}`;
      const newPo: PurchaseOrder = {
        id: `po_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        poNo,
        date: todayISO(),
        expectedDate: expectedDate || undefined,
        partyId: partyId || undefined,
        partyName: partyName.trim(),
        partyPhone: partyPhone.trim() || undefined,
        currency,
        exchangeRate: rate,
        items: normalizedItems,
        total,
        notes: notes.trim() || undefined,
        status: 'draft',
        createdAtIso: nowIso,
        updatedAtIso: nowIso,
      };
      persistOrders([newPo, ...orders]);
    }
    setEditorOpen(false);
  };

  const handleDelete = (id: string) => {
    persistOrders(orders.filter((o) => o.id !== id), [id]);
  };

  const handlePrintPo = (po: PurchaseOrder) => {
    const rowsHtml = po.items
      .map(
        (it, idx) => `
        <tr>
          <td style="border:1px solid #cbd5e1;padding:6px;text-align:center;">${idx + 1}</td>
          <td style="border:1px solid #cbd5e1;padding:6px;">${it.name}</td>
          <td style="border:1px solid #cbd5e1;padding:6px;text-align:center;">حبة</td>
          <td style="border:1px solid #cbd5e1;padding:6px;text-align:center;">${it.qty}</td>
          <td style="border:1px solid #cbd5e1;padding:6px;text-align:left;" dir="ltr">${formatMoney(it.unitPrice, po.currency)}</td>
          <td style="border:1px solid #cbd5e1;padding:6px;text-align:left;font-weight:bold;" dir="ltr">${formatMoney(it.total, po.currency)}</td>
        </tr>`
      )
      .join('');
    const html = `
      <!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8"><title>طلب شراء ${po.poNo}</title></head>
      <body style="font-family:'Segoe UI',Tahoma,sans-serif;padding:24px;color:#0f172a;">
        <div style="display:flex;justify-content:space-between;align-items:center;border-bottom:3px solid #0f766e;padding-bottom:12px;margin-bottom:16px;">
          <div>
            <h1 style="margin:0;color:#0f766e;font-size:22px;">أمر / طلب شراء من مورد</h1>
            <div style="font-size:13px;color:#475569;margin-top:4px;">${settings.companyName || 'AMH'} — غير مرحّل للمخزون أو الحسابات</div>
          </div>
          <div style="text-align:left;font-size:13px;">
            <div><strong>الرقم:</strong> ${po.poNo}</div>
            <div><strong>التاريخ:</strong> ${po.date}</div>
            ${po.expectedDate ? `<div><strong>التوريد المتوقع:</strong> ${po.expectedDate}</div>` : ''}
          </div>
        </div>
        <div style="background:#f0fdfa;border:1px solid #99f6e4;border-radius:8px;padding:10px 14px;margin-bottom:16px;font-size:13px;">
          <strong>المورد:</strong> ${po.partyName} ${po.partyPhone ? `| <strong>الهاتف:</strong> <span dir="ltr">${po.partyPhone}</span>` : ''}
        </div>
        <table style="width:100%;border-collapse:collapse;font-size:12px;">
          <thead>
            <tr style="background:#0f766e;color:#fff;">
              <th style="border:1px solid #0f766e;padding:7px;width:40px;">#</th>
              <th style="border:1px solid #0f766e;padding:7px;text-align:right;">الصنف المطلوب</th>
              <th style="border:1px solid #0f766e;padding:7px;width:70px;">الوحدة</th>
              <th style="border:1px solid #0f766e;padding:7px;width:70px;">الكمية</th>
              <th style="border:1px solid #0f766e;padding:7px;width:120px;">السعر التقديري</th>
              <th style="border:1px solid #0f766e;padding:7px;width:130px;">الإجمالي</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
          <tfoot>
            <tr style="background:#f8fafc;">
              <td colspan="5" style="border:1px solid #cbd5e1;padding:8px;text-align:left;font-weight:bold;">الإجمالي التقديري:</td>
              <td style="border:1px solid #cbd5e1;padding:8px;text-align:left;font-weight:bold;color:#0f766e;" dir="ltr">${formatMoney(po.total, po.currency)}</td>
            </tr>
          </tfoot>
        </table>
        ${po.notes ? `<p style="margin-top:14px;font-size:12px;color:#334155;"><strong>ملاحظات:</strong> ${po.notes}</p>` : ''}
        <p style="margin-top:20px;font-size:11px;color:#64748b;border-top:1px dashed #cbd5e1;padding-top:8px;">
          ملاحظة: هذا المستند طلب شراء فقط ولا يؤثر على المخزون أو الأرصدة حتى يتم استلام البضاعة وتحويله إلى فاتورة مشتريات معتمدة.
        </p>
      </body></html>
    `;
    void printHtmlDocument(html);
  };

  const handleSendWhatsAppToSupplier = (po: PurchaseOrder) => {
    const itemsLines = po.items.map(
      (it, idx) => `${idx + 1}. ${it.name} × ${it.qty}${it.unitPrice > 0 ? ` (${formatMoney(it.unitPrice, po.currency)})` : ''}`
    );
    const msg = [
      `📋 *طلب شراء رقم ${po.poNo}*`,
      `من: *${settings.companyName || 'AMH'}*`,
      `إلى المورد: *${po.partyName}*`,
      `التاريخ: ${po.date}${po.expectedDate ? ` | التوريد المتوقع: ${po.expectedDate}` : ''}`,
      '────────────────',
      ...itemsLines,
      '────────────────',
      po.total > 0 ? `الإجمالي التقديري: *${formatMoney(po.total, po.currency)}*` : '',
      po.notes ? `ملاحظات: ${po.notes}` : '',
      'يرجى تأكيد التوفر والأسعار النهائية. شكراً لكم.',
    ]
      .filter(Boolean)
      .join('\n');

    // Sends DIRECTLY to supplier only — never to System Group
    openInstalledWhatsAppApp(po.partyPhone || '', msg, settings.whatsappCountryCode || '967');
    if (po.status === 'draft') {
      persistOrders(orders.map((o) => (o.id === po.id ? { ...o, status: 'sent', updatedAtIso: new Date().toISOString() } : o)));
    }
  };

  const handleConvert = (po: PurchaseOrder) => {
    persistOrders(
      orders.map((o) => (o.id === po.id ? { ...o, status: 'converted', updatedAtIso: new Date().toISOString() } : o))
    );
    onConvertToPurchaseInvoice(po);
  };

  return (
    <div className="space-y-4">
      <div className="bg-teal-50/70 border border-teal-200 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-start gap-2.5 text-xs text-teal-950">
          <ClipboardList className="w-5 h-5 text-teal-700 shrink-0 mt-0.5" />
          <div>
            <div className="font-bold text-sm">طلبات الشراء من الموردين (آمنة — لا تعدّل المخزون أو الأرصدة)</div>
            <p className="text-teal-800 mt-0.5">
              جهّز طلب الشراء وأرسله للمورد عبر واتساب أو اطبعه، وعند استلام البضاعة اضغط «تحويل إلى فاتورة مشتريات» لترحيلها رسمياً.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void runRelaySync(orders)}
            disabled={syncState === 'syncing'}
            className={`px-3 py-2 text-xs font-bold rounded-xl border inline-flex items-center gap-1.5 whitespace-nowrap ${
              syncState === 'synced'
                ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                : syncState === 'offline'
                ? 'bg-amber-50 border-amber-300 text-amber-900'
                : 'bg-white border-teal-300 text-teal-900'
            }`}
            title="مزامنة طلبات الشراء بين الكمبيوتر والهاتف عبر خادم المزامنة"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncState === 'syncing' ? 'animate-spin' : ''}`} />
            <span>
              {syncState === 'syncing'
                ? 'جارٍ المزامنة...'
                : syncState === 'synced'
                ? 'متزامن (كمبيوتر ↔ هاتف)'
                : syncState === 'offline'
                ? 'محفوظ محلياً — إعادة المحاولة'
                : 'مزامنة الطلبات'}
            </span>
          </button>
          <button
            type="button"
            onClick={openCreate}
            className="px-4 py-2 text-xs font-bold bg-teal-700 hover:bg-teal-800 text-white rounded-xl inline-flex items-center gap-1.5 whitespace-nowrap shadow-xs"
          >
            <Plus className="w-4 h-4" />
            <span>طلب شراء جديد</span>
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex bg-slate-100 rounded-lg p-0.5 text-xs">
          {([
            ['all', `الكل (${orders.length})`],
            ['draft', 'مسودة'],
            ['sent', 'أُرسل للمورد'],
            ['converted', 'محوّل لفاتورة'],
          ] as const).map(([k, lbl]) => (
            <button
              key={k}
              type="button"
              onClick={() => setStatusFilter(k)}
              className={`px-3 py-1 rounded-md font-semibold transition-colors ${
                statusFilter === k ? 'bg-white text-teal-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {lbl}
            </button>
          ))}
        </div>
        <div className="relative flex-1 min-w-[200px] max-w-sm">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="بحث برقم الطلب أو المورد أو الصنف..."
            className="w-full pr-8 pl-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
          />
        </div>
      </div>

      {/* Orders List */}
      {filtered.length === 0 ? (
        <div className="bg-white border border-dashed border-slate-300 rounded-2xl p-10 text-center space-y-2">
          <ClipboardList className="w-10 h-10 text-slate-300 mx-auto" />
          <div className="text-sm font-bold text-slate-700">لا توجد طلبات شراء حتى الآن</div>
          <p className="text-xs text-slate-500">اضغط «طلب شراء جديد» لإعداد طلبية لمورد وإرسالها مباشرة دون التأثير على الأرصدة.</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {filtered.map((po) => (
            <div key={po.id} className="bg-white border border-slate-200 rounded-xl p-4 shadow-2xs hover:border-teal-300 transition-colors space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-mono-num font-extrabold text-teal-800 text-sm">{po.poNo}</span>
                    <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold border ${PO_STATUS_COLORS[po.status]}`}>
                      {PO_STATUS_LABELS[po.status]}
                    </span>
                  </div>
                  <div className="font-bold text-slate-900 mt-1 text-sm">{po.partyName}</div>
                  <div className="text-[11px] text-slate-500 font-mono-num">
                    {po.date} {po.expectedDate ? `· التوريد المتوقع: ${po.expectedDate}` : ''} · {po.items.length} أصناف
                  </div>
                </div>
                <div className="text-left">
                  <div className="text-[10px] text-slate-500">الإجمالي التقديري</div>
                  <div className="font-mono-num font-extrabold text-sm text-teal-900" dir="ltr">
                    {formatMoney(po.total, po.currency)}
                  </div>
                </div>
              </div>

              <div className="bg-slate-50 rounded-lg border border-slate-100 p-2 max-h-28 overflow-y-auto text-[11px] space-y-1">
                {po.items.map((it, i) => (
                  <div key={`${it.productId}_${i}`} className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-800 truncate">{it.name}</span>
                    <span className="font-mono-num text-slate-600 shrink-0">
                      × {it.qty} · {formatMoney(it.total, po.currency)}
                    </span>
                  </div>
                ))}
              </div>

              {po.notes && <div className="text-[11px] text-slate-600">ملاحظة: {po.notes}</div>}

              <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => handleConvert(po)}
                  className="px-2.5 py-1.5 text-[11px] font-bold bg-teal-700 hover:bg-teal-800 text-white rounded-lg inline-flex items-center gap-1"
                >
                  <ArrowLeftCircle className="w-3.5 h-3.5" />
                  <span>تحويل لفاتورة مشتريات</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleSendWhatsAppToSupplier(po)}
                  className="px-2.5 py-1.5 text-[11px] font-bold bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg inline-flex items-center gap-1"
                >
                  <MessageCircle className="w-3.5 h-3.5" />
                  <span>واتساب للمورد</span>
                </button>
                <button
                  type="button"
                  onClick={() => handlePrintPo(po)}
                  className="px-2.5 py-1.5 text-[11px] font-semibold bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg inline-flex items-center gap-1"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>طباعة</span>
                </button>
                <button
                  type="button"
                  onClick={() => openEdit(po)}
                  className="p-1.5 rounded-lg text-slate-600 hover:bg-slate-100"
                  title="تعديل"
                >
                  <Pencil className="w-3.5 h-3.5" />
                </button>
                {canDelete && (
                  <button
                    type="button"
                    onClick={() => handleDelete(po.id)}
                    className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 mr-auto"
                    title="حذف"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Create / Edit Modal */}
      {editorOpen && (
        <div className="fixed inset-0 z-[75] bg-slate-900/60 flex items-center justify-center p-3 overflow-y-auto">
          <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-2xl max-h-[92dvh] flex flex-col overflow-hidden shadow-2xl my-auto">
            <div className="px-5 py-3.5 border-b border-slate-200 bg-teal-50 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2 text-teal-900">
                <ClipboardList className="w-4 h-4" />
                <h3 className="font-bold text-sm">{editingId ? 'تعديل طلب الشراء' : 'إنشاء طلب شراء من مورد'}</h3>
              </div>
              <button type="button" onClick={() => setEditorOpen(false)} className="p-1.5 rounded-lg hover:bg-teal-100">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 overflow-y-auto space-y-3 text-xs flex-1">
              {formError && (
                <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 font-bold">{formError}</div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">المورد *</label>
                  <select
                    value={partyId}
                    onChange={(e) => {
                      const id = e.target.value;
                      setPartyId(id);
                      const found = parties.find((p) => p.id === id);
                      if (found) {
                        setPartyName(found.name);
                        setPartyPhone(found.phone || '');
                      }
                    }}
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">-- اختر مورداً من القائمة --</option>
                    {orderedSuppliers.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.partyType === 'supplier' ? 'مورد' : p.partyType === 'both' ? 'مورد وعميل' : 'عميل'})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">أو اسم المورد يدوياً *</label>
                  <input
                    type="text"
                    value={partyName}
                    onChange={(e) => setPartyName(e.target.value)}
                    placeholder="اسم المورد أو الشركة"
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">هاتف المورد (واتساب)</label>
                  <input
                    type="text"
                    dir="ltr"
                    value={partyPhone}
                    onChange={(e) => setPartyPhone(e.target.value)}
                    placeholder="77XXXXXXX"
                    className="w-full px-2.5 py-2 border border-slate-300 rounded-lg font-mono-num"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">العملة</label>
                    <select
                      value={currency}
                      onChange={(e) => setCurrency(e.target.value as CurrencyCode)}
                      className="w-full px-2 py-2 border border-slate-300 rounded-lg bg-white"
                    >
                      {ALL_CURRENCIES.map((c) => (
                        <option key={c} value={c}>{CURRENCY_NAMES[c]}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">التوريد المتوقع</label>
                    <input
                      type="date"
                      value={expectedDate}
                      onChange={(e) => setExpectedDate(e.target.value)}
                      className="w-full px-2 py-2 border border-slate-300 rounded-lg"
                    />
                  </div>
                </div>
              </div>

              {/* Add catalog item */}
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                <div className="font-bold text-slate-800">إضافة صنف من المخزون:</div>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={pickerProductId}
                    onChange={(e) => setPickerProductId(e.target.value)}
                    className="flex-1 min-w-[180px] px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
                  >
                    <option value="">-- اختر صنفاً --</option>
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} (متاح: {p.stockQty})
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min={1}
                    value={pickerQty}
                    onChange={(e) => setPickerQty(e.target.value)}
                    className="w-20 px-2 py-1.5 border border-slate-300 rounded-lg text-center font-mono-num"
                    placeholder="الكمية"
                  />
                  <button
                    type="button"
                    onClick={addProductItem}
                    className="px-3 py-1.5 bg-teal-700 text-white rounded-lg font-bold hover:bg-teal-800"
                  >
                    + إضافة
                  </button>
                </div>

                <div className="font-bold text-slate-800 pt-1">أو إضافة صنف غير مسجل:</div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="text"
                    value={customItemName}
                    onChange={(e) => setCustomItemName(e.target.value)}
                    placeholder="اسم الصنف الجديد"
                    className="flex-1 min-w-[150px] px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
                  />
                  <input
                    type="number"
                    min={1}
                    value={customItemQty}
                    onChange={(e) => setCustomItemQty(e.target.value)}
                    className="w-16 px-2 py-1.5 border border-slate-300 rounded-lg text-center font-mono-num"
                    placeholder="عدد"
                  />
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    value={customItemPrice}
                    onChange={(e) => setCustomItemPrice(e.target.value)}
                    className="w-24 px-2 py-1.5 border border-slate-300 rounded-lg text-center font-mono-num"
                    placeholder="سعر تقديري"
                  />
                  <button
                    type="button"
                    onClick={addCustomItem}
                    className="px-3 py-1.5 bg-slate-800 text-white rounded-lg font-bold hover:bg-slate-700"
                  >
                    + إضافة
                  </button>
                </div>
              </div>

              {/* Items table */}
              {items.length > 0 && (
                <div className="border border-slate-200 rounded-xl overflow-hidden">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-100 text-slate-700">
                      <tr>
                        <th className="p-2 text-right">الصنف</th>
                        <th className="p-2 text-center w-20">الكمية</th>
                        <th className="p-2 text-center w-28">السعر التقديري</th>
                        <th className="p-2 text-left w-28">الإجمالي</th>
                        <th className="p-2 w-10"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {items.map((it, idx) => (
                        <tr key={`${it.productId}_${idx}`}>
                          <td className="p-2 font-semibold">{it.name}</td>
                          <td className="p-1.5">
                            <input
                              type="number"
                              min={1}
                              value={it.qty}
                              onChange={(e) => {
                                const qty = Math.max(1, Number(e.target.value) || 1);
                                setItems((prev) =>
                                  prev.map((row, i) =>
                                    i === idx ? { ...row, qty, total: Number((qty * row.unitPrice).toFixed(2)) } : row
                                  )
                                );
                              }}
                              className="w-full px-1 py-1 border border-slate-200 rounded text-center font-mono-num"
                            />
                          </td>
                          <td className="p-1.5">
                            <input
                              type="number"
                              min={0}
                              step="0.01"
                              value={it.unitPrice}
                              onChange={(e) => {
                                const price = Math.max(0, Number(e.target.value) || 0);
                                setItems((prev) =>
                                  prev.map((row, i) =>
                                    i === idx ? { ...row, unitPrice: price, total: Number((row.qty * price).toFixed(2)) } : row
                                  )
                                );
                              }}
                              className="w-full px-1 py-1 border border-slate-200 rounded text-center font-mono-num"
                            />
                          </td>
                          <td className="p-2 text-left font-mono-num font-bold" dir="ltr">
                            {formatMoney(it.qty * it.unitPrice, currency)}
                          </td>
                          <td className="p-1 text-center">
                            <button
                              type="button"
                              onClick={() => setItems((prev) => prev.filter((_, i) => i !== idx))}
                              className="text-rose-500 hover:bg-rose-50 p-1 rounded"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <div className="px-3 py-2 bg-teal-50/70 border-t border-slate-200 flex items-center justify-between font-bold text-teal-900">
                    <span>الإجمالي التقديري للطلب:</span>
                    <span className="font-mono-num text-sm" dir="ltr">{formatMoney(formTotal, currency)}</span>
                  </div>
                </div>
              )}

              <div>
                <label className="block font-bold text-slate-700 mb-1">ملاحظات للمورد</label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="شروط الشحن أو التسليم أو ملاحظات الجودة..."
                  className="w-full px-2.5 py-2 border border-slate-300 rounded-lg"
                />
              </div>
            </div>
            <div className="px-5 py-3 border-t border-slate-200 bg-slate-50 flex justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setEditorOpen(false)}
                className="px-4 py-2 text-xs font-medium bg-white border border-slate-300 rounded-lg"
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={handleSave}
                className="px-4 py-2 text-xs font-bold bg-teal-700 hover:bg-teal-800 text-white rounded-lg inline-flex items-center gap-1.5"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>{editingId ? 'حفظ التعديلات' : 'حفظ طلب الشراء'}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
