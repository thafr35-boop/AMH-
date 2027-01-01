import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Calculator,
  FilePlus2,
  FileText,
  Landmark,
  Package,
  Receipt,
  Search,
  ShieldCheck,
  User,
  Wallet,
  X,
} from 'lucide-react';
import type { Invoice, Party, Product, Voucher, CurrencyCode } from '../types/amh';
import { formatMoney } from '../types/amh';

export interface CommandPaletteNavItem {
  id: string;
  label: string;
}

export interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  navItems: CommandPaletteNavItem[];
  parties: Party[];
  products: Product[];
  invoices: Invoice[];
  vouchers: Voucher[];
  baseCurrency: CurrencyCode;
  onNavigate: (navId: string) => void;
  onQuickAction: (
    action:
      | 'new_sale'
      | 'new_purchase'
      | 'new_sale_return'
      | 'new_purchase_return'
      | 'new_receipt'
      | 'new_payment'
      | 'open_collections'
      | 'open_statement'
      | 'open_audit'
      | 'open_cashbox_close'
  ) => void;
}

interface PaletteRow {
  key: string;
  group: string;
  title: string;
  subtitle?: string;
  badge?: string;
  icon: 'nav' | 'action' | 'party' | 'product' | 'invoice' | 'voucher' | 'audit' | 'cashbox';
  onSelect: () => void;
}

export function CommandPaletteModal({
  open,
  onClose,
  navItems,
  parties,
  products,
  invoices,
  vouchers,
  baseCurrency,
  onNavigate,
  onQuickAction,
}: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActiveIndex(0);
    const t = window.setTimeout(() => inputRef.current?.focus(), 20);
    return () => window.clearTimeout(t);
  }, [open]);

  const rows = useMemo<PaletteRow[]>(() => {
    const q = query.trim().toLowerCase();
    const out: PaletteRow[] = [];

    const quickActions: Array<{
      id: Parameters<CommandPaletteProps['onQuickAction']>[0];
      title: string;
      subtitle: string;
      badge: string;
      icon: PaletteRow['icon'];
      keywords: string;
    }> = [
      {
        id: 'new_sale',
        title: 'فاتورة مبيعات جديدة',
        subtitle: 'إنشاء فاتورة بيع مباشرة',
        badge: 'F2',
        icon: 'action',
        keywords: 'بيع مبيعات فاتورة sale f2',
      },
      {
        id: 'new_purchase',
        title: 'فاتورة مشتريات جديدة',
        subtitle: 'توريد مخزون من مورد',
        badge: 'F3',
        icon: 'action',
        keywords: 'شراء مشتريات توريد purchase f3',
      },
      {
        id: 'new_sale_return',
        title: 'مرتجع مبيعات',
        subtitle: 'إرجاع صنف من عميل',
        badge: 'F4',
        icon: 'action',
        keywords: 'مرتجع بيع return f4',
      },
      {
        id: 'new_purchase_return',
        title: 'مرتجع مشتريات',
        subtitle: 'إرجاع صنف لمورد',
        badge: 'F5',
        icon: 'action',
        keywords: 'مرتجع شراء return f5',
      },
      {
        id: 'new_receipt',
        title: 'سند قبض جديد (له)',
        subtitle: 'تحصيل مبلغ من عميل',
        badge: 'F9',
        icon: 'voucher',
        keywords: 'سند قبض له تحصيل receipt f9 f3',
      },
      {
        id: 'new_payment',
        title: 'سند صرف جديد (عليه)',
        subtitle: 'صرف مبلغ لمورد أو مصروف',
        badge: 'F10',
        icon: 'voucher',
        keywords: 'سند صرف عليه مصروف payment f10 f4',
      },
      {
        id: 'open_statement',
        title: 'كشف الحساب التفصيلي',
        subtitle: 'عرض كشف حساب عميل أو مورد أو صندوق بجميع العملات',
        badge: 'F8',
        icon: 'invoice',
        keywords: 'كشف حساب عميل مورد statement f8 f5',
      },
      {
        id: 'open_cashbox_close',
        title: 'إقفال الصندوق اليومي السريع',
        subtitle: 'مقارنة النقد الفعلي بالرصيد الدفتري لكل عملة',
        badge: 'يومي',
        icon: 'cashbox',
        keywords: 'اقفال إقفال الصندوق جرد درج وردية مطابقة cashbox close',
      },
      {
        id: 'open_audit',
        title: 'مدقق المطابقة الذاتي',
        subtitle: 'فحص سلامة الأرصدة والصناديق والمخزون بدقة 0.00',
        badge: 'تدقيق',
        icon: 'audit',
        keywords: 'مدقق مطابقة فحص توازن audit 0.00',
      },
    ];

    for (const act of quickActions) {
      if (!q || act.title.toLowerCase().includes(q) || act.keywords.includes(q)) {
        out.push({
          key: `act:${act.id}`,
          group: 'إجراءات سريعة',
          title: act.title,
          subtitle: act.subtitle,
          badge: act.badge,
          icon: act.icon,
          onSelect: () => {
            onClose();
            onQuickAction(act.id);
          },
        });
      }
    }

    for (const nav of navItems) {
      if (!q || nav.label.toLowerCase().includes(q) || nav.id.toLowerCase().includes(q)) {
        out.push({
          key: `nav:${nav.id}`,
          group: 'الانتقال للشاشات',
          title: nav.label,
          subtitle: 'فتح الشاشة',
          icon: 'nav',
          onSelect: () => {
            onClose();
            onNavigate(nav.id);
          },
        });
      }
    }

    if (q.length >= 1) {
      const matchedParties = parties
        .filter(
          (p) =>
            p.name.toLowerCase().includes(q) ||
            (p.phone || '').toLowerCase().includes(q) ||
            (p.accountCode || '').toLowerCase().includes(q)
        )
        .slice(0, 8);
      for (const p of matchedParties) {
        out.push({
          key: `party:${p.id}`,
          group: 'العملاء والموردون',
          title: p.name,
          subtitle: p.phone || (p.partyType === 'supplier' ? 'مورد' : 'عميل'),
          badge: p.partyType === 'supplier' ? 'مورد' : 'عميل',
          icon: 'party',
          onSelect: () => {
            onClose();
            onNavigate('statement');
          },
        });
      }

      const matchedProducts = products
        .filter(
          (pr) =>
            pr.name.toLowerCase().includes(q) ||
            (pr.barcode || '').toLowerCase().includes(q) ||
            (pr.sku || '').toLowerCase().includes(q)
        )
        .slice(0, 8);
      for (const pr of matchedProducts) {
        out.push({
          key: `prod:${pr.id}`,
          group: 'الأصناف والمخزون',
          title: pr.name,
          subtitle: `المخزون: ${pr.stockQty} · البيع: ${formatMoney(pr.retailPrice || 0, baseCurrency)}`,
          badge: pr.stockQty > 0 ? `${pr.stockQty}` : 'نفد',
          icon: 'product',
          onSelect: () => {
            onClose();
            onNavigate('inventory');
          },
        });
      }

      const matchedInvoices = invoices
        .filter(
          (inv) =>
            inv &&
            (inv as { isDeleted?: boolean }).isDeleted !== true &&
            inv.status !== 'cancelled' &&
            ((inv.invoiceNo || '').toLowerCase().includes(q) ||
              (inv.partyName || '').toLowerCase().includes(q))
        )
        .slice(0, 6);
      for (const inv of matchedInvoices) {
        out.push({
          key: `inv:${inv.id}`,
          group: 'الفواتير',
          title: `فاتورة ${inv.invoiceNo || inv.id}`,
          subtitle: `${inv.partyName || 'نقدي'} · ${inv.date || ''}`,
          badge: formatMoney(inv.total || 0, (inv.currency || baseCurrency) as CurrencyCode),
          icon: 'invoice',
          onSelect: () => {
            onClose();
            onNavigate('invoices');
          },
        });
      }

      const matchedVouchers = vouchers
        .filter(
          (v) =>
            v &&
            (v as { isDeleted?: boolean }).isDeleted !== true &&
            v.status !== 'reversed' &&
            ((v.voucherNo || '').toLowerCase().includes(q) ||
              (v.partyName || '').toLowerCase().includes(q) ||
              (v.description || '').toLowerCase().includes(q))
        )
        .slice(0, 6);
      for (const v of matchedVouchers) {
        out.push({
          key: `vch:${v.id}`,
          group: 'السندات',
          title: `سند ${v.voucherNo || v.id}`,
          subtitle: `${v.partyName || v.description || ''} · ${v.date || ''}`,
          badge: formatMoney(v.nativeAmount ?? v.totalAmount ?? 0, (v.currency || baseCurrency) as CurrencyCode),
          icon: 'voucher',
          onSelect: () => {
            onClose();
            onNavigate('accounting');
          },
        });
      }
    }

    return out.slice(0, 32);
  }, [query, navItems, parties, products, invoices, vouchers, baseCurrency, onClose, onNavigate, onQuickAction]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    const activeEl = listRef.current?.querySelector(`[data-idx="${activeIndex}"]`);
    if (activeEl instanceof HTMLElement) {
      activeEl.scrollIntoView({ block: 'nearest' });
    }
  }, [activeIndex, open]);

  if (!open) return null;

  const renderIcon = (icon: PaletteRow['icon']) => {
    switch (icon) {
      case 'action':
        return <FilePlus2 className="w-4 h-4 text-[#D9B23B]" />;
      case 'party':
        return <User className="w-4 h-4 text-emerald-400" />;
      case 'product':
        return <Package className="w-4 h-4 text-amber-300" />;
      case 'invoice':
        return <FileText className="w-4 h-4 text-[#F4D87B]" />;
      case 'voucher':
        return <Receipt className="w-4 h-4 text-emerald-400" />;
      case 'audit':
        return <ShieldCheck className="w-4 h-4 text-[#F4D87B]" />;
      case 'cashbox':
        return <Wallet className="w-4 h-4 text-[#F4D87B]" />;
      default:
        return <Landmark className="w-4 h-4 text-slate-400" />;
    }
  };

  let lastGroup = '';

  return (
    <div
      className="fixed inset-0 z-[70] bg-black/75 backdrop-blur-[3px] flex items-start justify-center pt-[10vh] px-4 amh-backdrop-fade"
      dir="rtl"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl bg-[#12161F] border border-[#D4AF37]/40 rounded-2xl shadow-2xl overflow-hidden text-[#F8F9FA] amh-popover-enter"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            onClose();
          } else if (e.key === 'ArrowDown') {
            e.preventDefault();
            setActiveIndex((prev) => (rows.length ? (prev + 1) % rows.length : 0));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActiveIndex((prev) => (rows.length ? (prev - 1 + rows.length) % rows.length : 0));
          } else if (e.key === 'Enter' && rows[activeIndex]) {
            e.preventDefault();
            rows[activeIndex].onSelect();
          }
        }}
      >
        <div className="px-4 py-3 border-b border-white/[0.08] flex items-center gap-3 bg-[#171C28]/70">
          <Search className="w-5 h-5 text-[#E5C158] shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="ابحث عن عميل، صنف، فاتورة، سند، أو اكتب أمراً..."
            className="flex-1 bg-transparent text-sm sm:text-base font-semibold text-[#F8F9FA] placeholder:text-slate-400 focus:outline-none border-0!"
          />
          <kbd className="hidden sm:inline-flex px-2 py-0.5 rounded-md bg-white/10 border border-white/15 text-[10px] font-mono text-slate-300">
            ESC
          </kbd>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="w-8 h-8 rounded-lg hover:bg-white/10 flex items-center justify-center text-slate-300"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div ref={listRef} className="max-h-[58dvh] overflow-y-auto py-2">
          {rows.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-400">
              لا توجد نتائج مطابقة لـ «{query}»
            </div>
          ) : (
            rows.map((row, idx) => {
              const showGroup = row.group !== lastGroup;
              lastGroup = row.group;
              const isSelected = idx === activeIndex;
              return (
                <div key={row.key}>
                  {showGroup && (
                    <div className="px-4 pt-2.5 pb-1 text-[10.5px] font-bold text-[#D9B23B]/90">
                      {row.group}
                    </div>
                  )}
                  <button
                    type="button"
                    data-idx={idx}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={row.onSelect}
                    className={`w-full px-4 py-2.5 flex items-center justify-between gap-3 text-right transition-colors ${
                      isSelected ? 'bg-[#D9B23B]/15 text-[#F8F9FA]' : 'text-slate-200 hover:bg-white/5'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="w-8 h-8 rounded-lg bg-white/5 border border-white/10 flex items-center justify-center shrink-0">
                        {renderIcon(row.icon)}
                      </span>
                      <div className="min-w-0">
                        <div className="text-sm font-bold truncate">{row.title}</div>
                        {row.subtitle && (
                          <div className="text-[11px] text-slate-400 truncate">{row.subtitle}</div>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {row.badge && (
                        <span className="px-2 py-0.5 rounded-md bg-white/8 border border-white/12 font-mono-num text-[10.5px] font-bold text-[#F4D87B]">
                          {row.badge}
                        </span>
                      )}
                      {isSelected && <ArrowLeft className="w-3.5 h-3.5 text-[#D9B23B]" />}
                    </div>
                  </button>
                </div>
              );
            })
          )}
        </div>

        <div className="px-4 py-2 border-t border-white/[0.08] bg-[#0B0D11] flex items-center justify-between text-[10.5px] text-slate-400">
          <span className="inline-flex items-center gap-2">
            <Calculator className="w-3.5 h-3.5 text-[#D4AF37]" />
            استخدم الأسهم ↑↓ للتنقل و Enter للفتح السريع و Esc للإغلاق
          </span>
          <span className="font-mono-num px-1.5 py-0.5 rounded bg-white/[0.06] border border-white/[0.08] text-[#E5C158]" dir="ltr">
            Ctrl + K
          </span>
        </div>
      </div>
    </div>
  );
}
