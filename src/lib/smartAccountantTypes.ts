import {
  CASHBOX_LABELS,
  CurrencyCode,
  formatMoney,
  isCashboxType,
  NavSection,
} from '../types/amh';

export type SmartActionStatus = 'pending' | 'saving' | 'saved' | 'cancelled' | 'error';

export type SmartAnalysisMode = 'fast' | 'deep';

export interface ProposedErpAction {
  id: string;
  toolName: string;
  args: Record<string, unknown>;
  status: SmartActionStatus;
  resultMessage?: string;
  targetNav?: NavSection;
}

export interface SmartMessageAttachment {
  name: string;
  mimeType: string;
  previewUrl?: string;
}

export interface SmartChatMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
  timestamp: string;
  actions?: ProposedErpAction[];
  isError?: boolean;
  attachment?: SmartMessageAttachment;
  analysisMode?: SmartAnalysisMode;
}

export interface ActionDisplayMeta {
  title: string;
  badge: string;
  targetNav: NavSection;
  rows: { label: string; value: string; highlight?: boolean }[];
}

const INVOICE_TYPE_AR: Record<string, string> = {
  sale: 'فاتورة مبيعات',
  purchase: 'فاتورة مشتريات',
  sale_return: 'مرتجع مبيعات',
  purchase_return: 'مرتجع مشتريات',
};

const PAYMENT_METHOD_AR: Record<string, string> = {
  cash: 'نقدي',
  card: 'بطاقة / بنك',
  credit: 'آجل (على الحساب)',
  installment: 'تقسيط',
};

const CASHBOX_AR: Record<string, string> = CASHBOX_LABELS;

const REPAIR_STATUS_AR: Record<string, string> = {
  received: 'تم الاستلام',
  diagnosing: 'قيد الفحص',
  waiting_parts: 'بانتظار قطع غيار',
  in_progress: 'قيد الإصلاح',
  ready: 'جاهز للتسليم',
  delivered: 'تم التسليم',
  unrepairable: 'غير قابل للإصلاح',
};

const FREQ_AR: Record<string, string> = {
  daily: 'كل يوم',
  every_2_days: 'كل يومين',
  weekly: 'كل أسبوع',
  monthly: 'كل شهر',
  none: 'إيقاف التذكير',
};

const CATEGORY_AR: Record<string, string> = {
  smartphone: 'هاتف ذكي',
  electronics: 'إلكترونيات',
  spare_part: 'قطعة غيار',
  accessory: 'إكسسوار',
};

function str(val: unknown, fallback = ''): string {
  return typeof val === 'string' && val.trim() ? val.trim() : fallback;
}

function num(val: unknown, fallback = 0): number {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function resolveCurrency(val: unknown, fallback: CurrencyCode): CurrencyCode {
  const raw = str(val).toUpperCase();
  if (raw === 'YER' || raw === 'SAR' || raw === 'USD') return raw;
  return fallback;
}

export function formatProposedActionMeta(
  toolName: string,
  args: Record<string, unknown>,
  baseCurrency: CurrencyCode
): ActionDisplayMeta {
  switch (toolName) {
    case 'create_repair_card': {
      const parts = Array.isArray(args.partsUsed)
        ? (args.partsUsed as { name?: string; qty?: number; price?: number }[])
        : [];
      const partsTotal = parts.reduce((s, p) => s + num(p.qty, 1) * num(p.price, 0), 0);
      const rawEst = num(args.estimatedCost, 0);
      const rawLabor = num(args.laborCost, 0);
      const total = rawEst > 0 ? rawEst : rawLabor + partsTotal;
      const advance = num(args.advancePaid, 0);
      const remaining = Math.max(0, total - advance);

      const rows: { label: string; value: string; highlight?: boolean }[] = [
        { label: 'اسم العميل', value: str(args.customerName, 'غير محدد'), highlight: true },
        ...(str(args.customerPhone) ? [{ label: 'رقم الهاتف', value: str(args.customerPhone) }] : []),
        {
          label: 'الجهاز والموديل',
          value: [str(args.deviceBrand), str(args.deviceModel)].filter(Boolean).join(' ') || 'غير محدد',
        },
        { label: 'وصف العطل', value: str(args.reportedFault, '—') },
        ...(str(args.imei) ? [{ label: 'رقم IMEI', value: str(args.imei) }] : []),
        ...(str(args.technicianName) ? [{ label: 'الفني المختص', value: str(args.technicianName) }] : []),
        ...(parts.length > 0
          ? [
              {
                label: 'قطع الغيار',
                value: parts
                  .map((p) => `${str(p.name)} × ${num(p.qty, 1)} (${formatMoney(num(p.price, 0), baseCurrency)})`)
                  .join(' ، '),
              },
            ]
          : []),
        { label: 'إجمالي تكلفة الصيانة', value: formatMoney(total, baseCurrency), highlight: true },
        { label: 'الدفعة المقدمة', value: formatMoney(advance, baseCurrency) },
        { label: 'المتبقي عند التسليم', value: formatMoney(remaining, baseCurrency) },
        { label: 'مدة الضمان', value: `${num(args.warrantyDays, 7)} يوم` },
        ...(str(args.notes) ? [{ label: 'ملاحظات', value: str(args.notes) }] : []),
      ];

      return {
        title: 'إضافة فاتورة / كرت صيانة جديد',
        badge: 'ورشة الصيانة',
        targetNav: 'maintenance',
        rows,
      };
    }

    case 'deliver_or_update_repair': {
      const statusKey = str(args.status, 'delivered');
      const mode = str(args.deliveryPaymentMode);
      const rows: { label: string; value: string; highlight?: boolean }[] = [
        { label: 'كرت الصيانة / العميل', value: str(args.ticketNoOrCustomer, '—'), highlight: true },
        { label: 'الحالة الجديدة', value: REPAIR_STATUS_AR[statusKey] || statusKey, highlight: true },
      ];
      if (statusKey === 'delivered') {
        rows.push({
          label: 'طريقة التسوية عند التسليم',
          value:
            mode === 'credit'
              ? 'تسليم وإبقاء الباقي آجل في حساب العميل'
              : 'تحصيل كامل المتبقي نقداً',
          highlight: true,
        });
        if (mode === 'credit' && num(args.deliveryPaidAmount, 0) > 0) {
          rows.push({
            label: 'المبلغ المدفوع نقداً الآن',
            value: formatMoney(num(args.deliveryPaidAmount, 0), baseCurrency),
          });
        }
      }
      if (args.laborCost !== undefined) {
        rows.push({ label: 'تحديث أجور الصيانة', value: formatMoney(num(args.laborCost, 0), baseCurrency) });
      }
      if (str(args.notes)) {
        rows.push({ label: 'ملاحظات', value: str(args.notes) });
      }
      return {
        title: 'تحديث / تسليم جهاز صيانة',
        badge: 'ورشة الصيانة',
        targetNav: 'maintenance',
        rows,
      };
    }

    case 'create_invoice': {
      const cur = resolveCurrency(args.currency, baseCurrency);
      const items = Array.isArray(args.items)
        ? (args.items as { name?: string; qty?: number; unitPrice?: number }[])
        : [];
      const subtotal = items.reduce((s, it) => s + num(it.qty, 1) * num(it.unitPrice, 0), 0);
      const discount = num(args.discount, 0);
      const net = Math.max(0, subtotal - discount);
      const payMethod = str(args.paymentMethod, 'credit');
      const paid =
        args.paidAmount !== undefined
          ? num(args.paidAmount, 0)
          : payMethod === 'credit'
          ? 0
          : net;

      return {
        title: `إنشاء ${INVOICE_TYPE_AR[str(args.invoiceType, 'sale')] || 'فاتورة'}`,
        badge: 'الفواتير والمبيعات',
        targetNav: 'invoices',
        rows: [
          { label: 'نوع الفاتورة', value: INVOICE_TYPE_AR[str(args.invoiceType, 'sale')] || 'مبيعات' },
          { label: 'العميل / المورد', value: str(args.partyName, 'عميل نقدي'), highlight: true },
          { label: 'العملة', value: cur },
          { label: 'طريقة الدفع', value: PAYMENT_METHOD_AR[payMethod] || payMethod },
          {
            label: 'الصندوق',
            value: isCashboxType(args.cashbox)
              ? CASHBOX_LABELS[args.cashbox]
              : payMethod === 'card'
              ? CASHBOX_LABELS.bank
              : CASHBOX_LABELS.main,
          },
          {
            label: `الأصناف (${items.length})`,
            value:
              items
                .map((it) => `${str(it.name)} × ${num(it.qty, 1)} × ${formatMoney(num(it.unitPrice, 0), cur)}`)
                .join(' | ') || '—',
          },
          ...(discount > 0 ? [{ label: 'الخصم', value: formatMoney(discount, cur) }] : []),
          { label: 'الصافي الإجمالي', value: formatMoney(net, cur), highlight: true },
          { label: 'المدفوع', value: formatMoney(paid, cur) },
          { label: 'المتبقي (آجل)', value: formatMoney(Math.max(0, net - paid), cur) },
          ...(str(args.date) ? [{ label: 'التاريخ', value: str(args.date) }] : []),
        ],
      };
    }

    case 'create_receipt_voucher': {
      const cur = resolveCurrency(args.currency, baseCurrency);
      return {
        title: 'تسجيل سند قبض / تحصيل دين',
        badge: 'الحسابات والسندات',
        targetNav: 'accounting',
        rows: [
          { label: 'العميل / الدافع', value: str(args.partyName, '—'), highlight: true },
          { label: 'المبلغ المقبوض', value: formatMoney(num(args.amount, 0), cur), highlight: true },
          { label: 'العملة', value: cur },
          { label: 'الصندوق المستلم', value: CASHBOX_AR[str(args.cashbox, 'main')] || 'الصندوق' },
          { label: 'البيان', value: str(args.description, `سند قبض من ${str(args.partyName)}`) },
          ...(str(args.date) ? [{ label: 'التاريخ', value: str(args.date) }] : []),
        ],
      };
    }

    case 'create_payment_voucher': {
      const cur = resolveCurrency(args.currency, baseCurrency);
      const isSup = Boolean(args.isSupplierPayment);
      return {
        title: isSup ? 'تسجيل سند صرف / سداد مورد' : 'تسجيل سند صرف / مصروف',
        badge: 'الحسابات والسندات',
        targetNav: 'accounting',
        rows: [
          { label: isSup ? 'المورد' : 'بند المصروف / المستفيد', value: str(args.payeeName, '—'), highlight: true },
          { label: 'المبلغ المصروف', value: formatMoney(num(args.amount, 0), cur), highlight: true },
          { label: 'العملة', value: cur },
          { label: 'الصندوق الدافع', value: CASHBOX_AR[str(args.cashbox, 'main')] || 'الصندوق' },
          { label: 'البيان', value: str(args.description, `سند صرف — ${str(args.payeeName)}`) },
          ...(str(args.date) ? [{ label: 'التاريخ', value: str(args.date) }] : []),
        ],
      };
    }

    case 'transfer_between_cashboxes': {
      const cur = resolveCurrency(args.currency, baseCurrency);
      const fromCb = CASHBOX_AR[str(args.fromCashbox, 'main')] || str(args.fromCashbox, 'الصندوق');
      const toCb = CASHBOX_AR[str(args.toCashbox, 'bank')] || str(args.toCashbox, 'الذيب للصرافة');
      return {
        title: 'تحويل نقدي بين الصناديق والمحافظ',
        badge: 'الحسابات والسندات',
        targetNav: 'accounting',
        rows: [
          { label: 'من صندوق / محفظة', value: fromCb, highlight: true },
          { label: 'إلى صندوق / محفظة', value: toCb, highlight: true },
          { label: 'المبلغ المحوّل', value: formatMoney(num(args.amount, 0), cur), highlight: true },
          { label: 'العملة', value: cur },
          { label: 'البيان', value: str(args.description, `تحويل نقدي من ${fromCb} إلى ${toCb}`) },
          ...(str(args.date) ? [{ label: 'التاريخ', value: str(args.date) }] : []),
        ],
      };
    }

    case 'create_journal_entry': {
      const cur = resolveCurrency(args.currency, baseCurrency);
      return {
        title: 'تسجيل قيد يومي محاسبي',
        badge: 'الحسابات والسندات',
        targetNav: 'accounting',
        rows: [
          { label: 'الحساب المدين (منه)', value: str(args.debitAccount, '—'), highlight: true },
          { label: 'الحساب الدائن (له)', value: str(args.creditAccount, '—'), highlight: true },
          { label: 'المبلغ', value: formatMoney(num(args.amount, 0), cur), highlight: true },
          { label: 'العملة', value: cur },
          ...(str(args.partyName) ? [{ label: 'الطرف المرتبط', value: str(args.partyName) }] : []),
          { label: 'البيان', value: str(args.description, 'قيد يومي محاسبي') },
          ...(str(args.date) ? [{ label: 'التاريخ', value: str(args.date) }] : []),
        ],
      };
    }

    case 'create_party': {
      const pType = str(args.partyType, 'customer');
      const pTypeAr = pType === 'supplier' ? 'مورد' : pType === 'both' ? 'عميل ومورد' : 'عميل';
      return {
        title: `إضافة ${pTypeAr} جديد`,
        badge: 'العملاء والموردون',
        targetNav: 'parties',
        rows: [
          { label: 'الاسم', value: str(args.name, '—'), highlight: true },
          { label: 'النوع', value: pTypeAr },
          ...(str(args.phone) ? [{ label: 'الهاتف', value: str(args.phone) }] : []),
          ...(str(args.category) ? [{ label: 'التصنيف', value: str(args.category) }] : []),
          ...(num(args.balance, 0) !== 0
            ? [{ label: 'الرصيد الافتتاحي', value: formatMoney(num(args.balance, 0), baseCurrency), highlight: true }]
            : []),
        ],
      };
    }

    case 'create_product': {
      return {
        title: 'إضافة صنف جديد للمخزون',
        badge: 'المخزون والمستودعات',
        targetNav: 'inventory',
        rows: [
          { label: 'اسم الصنف', value: str(args.name, '—'), highlight: true },
          { label: 'التصنيف', value: CATEGORY_AR[str(args.category, 'electronics')] || 'إلكترونيات' },
          { label: 'سعر التكلفة', value: formatMoney(num(args.costPrice, 0), baseCurrency) },
          { label: 'سعر البيع', value: formatMoney(num(args.retailPrice, 0), baseCurrency), highlight: true },
          { label: 'الكمية الافتتاحية', value: String(num(args.stockQty, 0)) },
        ],
      };
    }

    case 'update_product': {
      return {
        title: 'تحديث بيانات صنف بالمخزون',
        badge: 'المخزون والمستودعات',
        targetNav: 'inventory',
        rows: [
          { label: 'الصنف', value: str(args.productNameOrSku, '—'), highlight: true },
          ...(args.costPrice !== undefined
            ? [{ label: 'التكلفة الجديدة', value: formatMoney(num(args.costPrice, 0), baseCurrency) }]
            : []),
          ...(args.retailPrice !== undefined
            ? [{ label: 'سعر البيع الجديد', value: formatMoney(num(args.retailPrice, 0), baseCurrency), highlight: true }]
            : []),
          ...(args.stockQty !== undefined
            ? [{ label: 'الكمية الجديدة', value: String(num(args.stockQty, 0)) }]
            : []),
        ],
      };
    }

    case 'create_installment_contract': {
      const total = num(args.totalPrice, 0);
      const down = num(args.downPayment, 0);
      const months = Math.max(1, Math.round(num(args.monthsCount, 6)));
      const monthly = Math.max(0, total - down) / months;
      return {
        title: 'إنشاء عقد تقسيط جديد',
        badge: 'عقود التقسيط',
        targetNav: 'installments',
        rows: [
          { label: 'العميل', value: str(args.customerName, '—'), highlight: true },
          { label: 'الجهاز', value: str(args.deviceName, '—') },
          { label: 'السعر الإجمالي', value: formatMoney(total, baseCurrency), highlight: true },
          { label: 'الدفعة الأولى', value: formatMoney(down, baseCurrency) },
          { label: 'عدد الأشهر × القسط الشهري', value: `${months} شهر × ${formatMoney(monthly, baseCurrency)}` },
        ],
      };
    }

    case 'pay_installment': {
      return {
        title: 'تسديد قسط مستحق',
        badge: 'عقود التقسيط',
        targetNav: 'installments',
        rows: [
          { label: 'العقد / العميل', value: str(args.contractNoOrCustomer, '—'), highlight: true },
          {
            label: 'رقم القسط',
            value: args.installmentIndex ? `القسط رقم ${num(args.installmentIndex)}` : 'أول قسط مستحق تلقائياً',
          },
        ],
      };
    }

    case 'add_imei_record': {
      return {
        title: 'تسجيل رقم IMEI جديد',
        badge: 'أرقام IMEI',
        targetNav: 'imeis',
        rows: [
          { label: 'رقم IMEI', value: str(args.imei, '—'), highlight: true },
          { label: 'الجهاز / الصنف', value: str(args.productName, '—') },
          { label: 'سعر التكلفة', value: formatMoney(num(args.costPrice, 0), baseCurrency) },
        ],
      };
    }

    case 'update_debt_reminder': {
      return {
        title: 'ضبط جدول تذكير الديون لعميل',
        badge: 'تحصيل الديون',
        targetNav: 'collections',
        rows: [
          { label: 'العميل', value: str(args.customerName, '—'), highlight: true },
          { label: 'جدول التذكير', value: FREQ_AR[str(args.frequency, 'weekly')] || str(args.frequency) },
        ],
      };
    }

    default:
      return {
        title: 'تنفيذ أمر في النظام',
        badge: 'النظام',
        targetNav: 'dashboard',
        rows: Object.entries(args).map(([k, v]) => ({
          label: k,
          value: typeof v === 'object' ? JSON.stringify(v) : String(v ?? ''),
        })),
      };
  }
}
