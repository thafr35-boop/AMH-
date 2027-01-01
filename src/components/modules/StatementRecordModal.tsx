import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  ExternalLink,
  FileDown,
  Pencil,
  Printer,
  ReceiptText,
  Save,
  Trash2,
  Wrench,
  X,
  FileText,
} from 'lucide-react';
import {
  Account,
  CASHBOX_ACCOUNT_CODES,
  CASHBOX_LABELS,
  CashboxType,
  CURRENCY_NAMES,
  CurrencyCode,
  formatMoney,
  getEffectiveRates,
  Invoice,
  INVOICE_TYPE_LABELS,
  InvoiceItem,
  InvoiceType,
  Party,
  PAYMENT_METHOD_LABELS,
  PaymentMethod,
  RepairCard,
  REPAIR_STATUS_LABELS,
  RepairStatus,
  todayISO,
  Voucher,
  VOUCHER_TYPE_LABELS,
  VoucherLine,
  WarehouseCode,
  WorkspaceSettings,
} from '../../types/amh';
import { ImeSafeInput } from '../ImeSafeControls';
import { printHtmlDocument } from '../../lib/htmlPrint';
import { downloadTableReportPdf } from '../../lib/universalTablePdf';
import { useMobileBackHandler } from '../../lib/mobileBackRegistry';

export type StatementOpenedRecord =
  | { kind: 'invoice'; record: Invoice }
  | { kind: 'voucher'; record: Voucher }
  | { kind: 'repair'; record: RepairCard };

interface Props {
  target: StatementOpenedRecord | null;
  accounts: Account[];
  parties?: Party[];
  settings: WorkspaceSettings;
  onClose: () => void;
  onUpdateInvoice?: (
    existingInvoice: Invoice,
    input: {
      invoiceType: InvoiceType;
      paymentMethod: PaymentMethod;
      partyId?: string;
      partyName: string;
      partyPhone?: string;
      partyEmail?: string;
      warehouse: WarehouseCode;
      cashbox?: CashboxType;
      paymentAccountCode?: string;
      currency?: CurrencyCode;
      exchangeRate?: number;
      items: InvoiceItem[];
      discount: number;
      taxRate: number;
      paidAmount: number;
      templateStyle?: Invoice['templateStyle'];
      notes?: string;
      date?: string;
    }
  ) => Promise<Invoice | null>;
  onUpdateVoucher?: (
    existingVoucher: Voucher,
    input: {
      date: string;
      description: string;
      cashbox: CashboxType;
      currency?: CurrencyCode;
      nativeAmount?: number;
      partyId?: string;
      partyName?: string;
      partyPhone?: string;
      lines: VoucherLine[];
    }
  ) => Promise<Voucher | null>;
  onUpdateRepair?: (
    repair: RepairCard,
    patch: Partial<{
      customerName: string;
      customerPhone: string;
      deviceModel: string;
      imei: string;
      reportedFault: string;
      technicalDiagnosis: string;
      technicianName: string;
      status: RepairStatus;
      laborCost: number;
      advancePaid: number;
      warrantyDays: number;
      notes: string;
      currency: CurrencyCode;
    }>
  ) => Promise<void>;
  onDeleteInvoice?: (invoice: Invoice) => Promise<void>;
  onDeleteVoucher?: (voucher: Voucher) => Promise<void>;
  onDeleteRepair?: (repair: RepairCard) => Promise<void>;
  onPreviewInvoice?: (invoice: Invoice) => void;
  onOpenInvoiceInModule?: (invoice: Invoice) => void;
  onOpenVoucherInModule?: (voucher: Voucher) => void;
  onOpenRepairInModule?: (repair: RepairCard) => void;
  onSavedNotice?: (msg: string) => void;
}

const REPAIR_STATUS_LIST: RepairStatus[] = [
  'received',
  'diagnosing',
  'waiting_parts',
  'in_progress',
  'ready',
  'delivered',
  'unrepairable',
];

function escHtml(raw: unknown): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function roundDec(n: number): number {
  return Math.round((Number(n) || 0) * 10000) / 10000;
}

export function StatementRecordModal({
  target,
  accounts,
  parties = [],
  settings,
  onClose,
  onUpdateInvoice,
  onUpdateVoucher,
  onUpdateRepair,
  onDeleteInvoice,
  onDeleteVoucher,
  onDeleteRepair,
  onPreviewInvoice,
  onOpenInvoiceInModule,
  onOpenVoucherInModule,
  onOpenRepairInModule,
  onSavedNotice,
}: Props) {
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [errMsg, setErrMsg] = useState('');

  // Invoice edit state
  const [invPartyName, setInvPartyName] = useState('');
  const [invDate, setInvDate] = useState('');
  const [invPayment, setInvPayment] = useState<PaymentMethod>('cash');
  const [invPaid, setInvPaid] = useState('0');
  const [invDiscount, setInvDiscount] = useState('0');
  const [invNotes, setInvNotes] = useState('');
  const [invItems, setInvItems] = useState<InvoiceItem[]>([]);

  // Voucher edit state
  const [vchDate, setVchDate] = useState('');
  const [vchDesc, setVchDesc] = useState('');
  const [vchCashbox, setVchCashbox] = useState<CashboxType>('main');
  const [vchAmount, setVchAmount] = useState('0');
  const [vchPartyName, setVchPartyName] = useState('');

  // Repair edit state
  const [repModel, setRepModel] = useState('');
  const [repFault, setRepFault] = useState('');
  const [repDiag, setRepDiag] = useState('');
  const [repTech, setRepTech] = useState('');
  const [repStatus, setRepStatus] = useState<RepairStatus>('received');
  const [repLabor, setRepLabor] = useState('0');
  const [repAdvance, setRepAdvance] = useState('0');
  const [repWarranty, setRepWarranty] = useState('0');
  const [repNotes, setRepNotes] = useState('');

  useMobileBackHandler(Boolean(target), onClose);

  useEffect(() => {
    setEditing(false);
    setErrMsg('');
    if (!target) return;
    if (target.kind === 'invoice') {
      const inv = target.record;
      setInvPartyName(inv.partyName || '');
      setInvDate(inv.date || todayISO());
      setInvPayment(inv.paymentMethod || 'cash');
      setInvPaid(String(inv.paidAmount ?? 0));
      setInvDiscount(String(inv.discount ?? 0));
      setInvNotes(inv.notes || '');
      setInvItems((inv.items || []).map((it) => ({ ...it })));
    } else if (target.kind === 'voucher') {
      const v = target.record;
      setVchDate(v.date || todayISO());
      setVchDesc(v.description || '');
      setVchCashbox((v.cashbox as CashboxType) || 'main');
      setVchAmount(String(v.nativeAmount ?? v.totalAmount ?? 0));
      setVchPartyName(v.partyName || '');
    } else {
      const r = target.record;
      setRepModel(r.deviceModel || '');
      setRepFault(r.reportedFault || '');
      setRepDiag(r.technicalDiagnosis || '');
      setRepTech(r.technicianName || '');
      setRepStatus(r.status);
      setRepLabor(String(r.laborCost ?? 0));
      setRepAdvance(String(r.advancePaid ?? 0));
      setRepWarranty(String(r.warrantyDays ?? 0));
      setRepNotes(r.notes || '');
    }
    setConfirmDelete(false);
    setDeleting(false);
  }, [target]);

  useEffect(() => {
    if (!target) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [target, onClose]);

  const invDraftSubtotal = useMemo(
    () =>
      roundDec(
        invItems.reduce((s, it) => s + (Number(it.qty) || 0) * (Number(it.unitPrice) || 0), 0)
      ),
    [invItems]
  );
  const invDraftTotal = useMemo(() => {
    const disc = Number(invDiscount) || 0;
    const taxRate = target?.kind === 'invoice' ? Number(target.record.taxRate) || 0 : 0;
    const afterDisc = Math.max(0, invDraftSubtotal - disc);
    return roundDec(afterDisc + afterDisc * (taxRate / 100));
  }, [invDraftSubtotal, invDiscount, target]);

  if (!target) return null;

  const baseCur = settings.baseCurrency || 'YER';
  const companyName = settings.companyName || 'AMH للمحاسبة';

  const handlePrintRecord = (mode: 'a4' | 'thermal') => {
    const widthCss = mode === 'thermal' ? 'width:76mm;font-size:11px;' : 'max-width:780px;font-size:13px;';
    const pageCss = mode === 'thermal' ? '@page{size:80mm auto;margin:2mm;}' : '@page{size:A4;margin:12mm;}';

    if (target.kind === 'invoice') {
      const inv = target.record;
      const cur = inv.currency || baseCur;
      const rowsHtml = (inv.items || [])
        .map(
          (it, idx) => `<tr>
            <td style="padding:5px;border-bottom:1px solid #ddd;text-align:center;">${idx + 1}</td>
            <td style="padding:5px;border-bottom:1px solid #ddd;">${escHtml(it.name)}${it.imei ? `<div style="font-size:10px;color:#555;">IMEI: ${escHtml(it.imei)}</div>` : ''}</td>
            <td style="padding:5px;border-bottom:1px solid #ddd;text-align:center;">${escHtml(it.qty)}</td>
            <td style="padding:5px;border-bottom:1px solid #ddd;text-align:left;">${escHtml(formatMoney(it.unitPrice, cur))}</td>
            <td style="padding:5px;border-bottom:1px solid #ddd;text-align:left;font-weight:700;">${escHtml(formatMoney(it.total, cur))}</td>
          </tr>`
        )
        .join('');
      printHtmlDocument(`<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8"><style>${pageCss}body{font-family:Tahoma,Arial,sans-serif;direction:rtl;color:#111;margin:0;padding:8px;}.wrap{${widthCss}margin:0 auto;}table{width:100%;border-collapse:collapse;margin-top:10px;}th{background:#111214;color:#f4d87b;padding:6px 5px;font-size:11px;}</style></head><body><div class="wrap">
        <div style="display:flex;justify-content:space-between;align-items:center;border-bottom:2px solid #111;padding-bottom:8px;">
          <div><div style="font-size:16px;font-weight:800;">${escHtml(companyName)}</div><div style="font-size:11px;color:#444;">${escHtml(INVOICE_TYPE_LABELS[inv.invoiceType])} — ${escHtml(inv.invoiceNo)}</div></div>
          <div style="text-align:left;font-size:11px;"><div>التاريخ: ${escHtml(inv.date)}</div><div>الدفع: ${escHtml(PAYMENT_METHOD_LABELS[inv.paymentMethod] || inv.paymentMethod)}</div></div>
        </div>
        <div style="margin-top:8px;font-size:12px;"><strong>الطرف:</strong> ${escHtml(inv.partyName)}${inv.partyPhone ? ` — ${escHtml(inv.partyPhone)}` : ''}</div>
        <table><thead><tr><th>#</th><th>الصنف</th><th>الكمية</th><th>السعر</th><th>الإجمالي</th></tr></thead><tbody>${rowsHtml}</tbody></table>
        <div style="margin-top:10px;border-top:2px solid #111;padding-top:8px;display:flex;flex-direction:column;gap:4px;font-size:12px;">
          <div style="display:flex;justify-content:space-between;"><span>المجموع الفرعي</span><strong>${escHtml(formatMoney(inv.subtotal || 0, cur))}</strong></div>
          ${(inv.discount || 0) > 0 ? `<div style="display:flex;justify-content:space-between;"><span>الخصم</span><strong>${escHtml(formatMoney(inv.discount || 0, cur))}</strong></div>` : ''}
          <div style="display:flex;justify-content:space-between;font-size:14px;"><span>الإجمالي النهائي</span><strong>${escHtml(formatMoney(inv.total || 0, cur))}</strong></div>
          <div style="display:flex;justify-content:space-between;"><span>المدفوع</span><span>${escHtml(formatMoney(inv.paidAmount || 0, cur))}</span></div>
          <div style="display:flex;justify-content:space-between;"><span>المتبقي</span><strong>${escHtml(formatMoney(inv.remainingAmount || 0, cur))}</strong></div>
        </div>
        ${inv.notes ? `<div style="margin-top:8px;padding:6px;border:1px dashed #999;font-size:11px;"><strong>ملاحظات:</strong> ${escHtml(inv.notes)}</div>` : ''}
      </div></body></html>`);
      return;
    }

    if (target.kind === 'voucher') {
      const v = target.record;
      const cur = v.currency || baseCur;
      const linesHtml = (v.lines || [])
        .map(
          (l) => `<tr>
            <td style="padding:5px;border-bottom:1px solid #ddd;">${escHtml(l.accountCode)} - ${escHtml(l.accountName)}</td>
            <td style="padding:5px;border-bottom:1px solid #ddd;">${escHtml(l.partyName || l.memo || l.note || '—')}</td>
            <td style="padding:5px;border-bottom:1px solid #ddd;text-align:left;">${l.debit > 0 ? escHtml(formatMoney(l.debit, baseCur)) : '—'}</td>
            <td style="padding:5px;border-bottom:1px solid #ddd;text-align:left;">${l.credit > 0 ? escHtml(formatMoney(l.credit, baseCur)) : '—'}</td>
          </tr>`
        )
        .join('');
      printHtmlDocument(`<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8"><style>${pageCss}body{font-family:Tahoma,Arial,sans-serif;direction:rtl;color:#111;margin:0;padding:8px;}.wrap{${widthCss}margin:0 auto;}table{width:100%;border-collapse:collapse;margin-top:10px;}th{background:#111214;color:#f4d87b;padding:6px 5px;font-size:11px;}</style></head><body><div class="wrap">
        <div style="border-bottom:2px solid #111;padding-bottom:8px;">
          <div style="font-size:16px;font-weight:800;">${escHtml(companyName)}</div>
          <div style="font-size:12px;margin-top:2px;">${escHtml(VOUCHER_TYPE_LABELS[v.voucherType] || v.voucherType)} — <strong>${escHtml(v.voucherNo)}</strong></div>
          <div style="font-size:11px;color:#444;">التاريخ: ${escHtml(v.date)} | الصندوق: ${escHtml(CASHBOX_LABELS[(v.cashbox as CashboxType) || 'main'] || v.cashbox)}</div>
        </div>
        <div style="margin-top:8px;font-size:12px;"><strong>المبلغ:</strong> ${escHtml(formatMoney(v.nativeAmount ?? v.totalAmount, cur))}</div>
        ${v.partyName ? `<div style="font-size:12px;margin-top:4px;"><strong>الجهة:</strong> ${escHtml(v.partyName)}</div>` : ''}
        <div style="margin-top:6px;padding:6px;border:1px solid #ddd;font-size:12px;"><strong>البيان / ملاحظات:</strong> ${escHtml(v.description)}</div>
        <table><thead><tr><th>الحساب</th><th>البيان</th><th>مدين</th><th>دائن</th></tr></thead><tbody>${linesHtml}</tbody></table>
      </div></body></html>`);
      return;
    }

    const r = target.record;
    const cur = r.currency || baseCur;
    const partsHtml = (r.partsUsed || [])
      .map(
        (p) => `<tr><td style="padding:5px;border-bottom:1px solid #ddd;">${escHtml(p.name)}</td><td style="padding:5px;border-bottom:1px solid #ddd;text-align:center;">${escHtml(p.qty)}</td><td style="padding:5px;border-bottom:1px solid #ddd;text-align:left;">${escHtml(formatMoney((Number(p.qty) || 0) * (Number(p.price) || 0), cur))}</td></tr>`
      )
      .join('');
    printHtmlDocument(`<!doctype html><html dir="rtl" lang="ar"><head><meta charset="utf-8"><style>${pageCss}body{font-family:Tahoma,Arial,sans-serif;direction:rtl;color:#111;margin:0;padding:8px;}.wrap{${widthCss}margin:0 auto;}table{width:100%;border-collapse:collapse;margin-top:10px;}th{background:#111214;color:#f4d87b;padding:6px 5px;font-size:11px;}</style></head><body><div class="wrap">
      <div style="border-bottom:2px solid #111;padding-bottom:8px;">
        <div style="font-size:16px;font-weight:800;">${escHtml(companyName)}</div>
        <div style="font-size:12px;">ورقة صيانة — <strong>${escHtml(r.ticketNo)}</strong> (${escHtml(REPAIR_STATUS_LABELS[r.status])})</div>
      </div>
      <div style="margin-top:8px;font-size:12px;line-height:1.7;">
        <div><strong>العميل:</strong> ${escHtml(r.customerName)} ${r.customerPhone ? `— ${escHtml(r.customerPhone)}` : ''}</div>
        <div><strong>الجهاز:</strong> ${escHtml(r.deviceModel)} ${r.imei ? `| IMEI: ${escHtml(r.imei)}` : ''}</div>
        <div><strong>العطل:</strong> ${escHtml(r.reportedFault)}</div>
        ${r.technicalDiagnosis ? `<div><strong>التشخيص:</strong> ${escHtml(r.technicalDiagnosis)}</div>` : ''}
        ${r.technicianName ? `<div><strong>الفني:</strong> ${escHtml(r.technicianName)}</div>` : ''}
      </div>
      ${partsHtml ? `<table><thead><tr><th>القطعة</th><th>الكمية</th><th>التكلفة</th></tr></thead><tbody>${partsHtml}</tbody></table>` : ''}
      <div style="margin-top:10px;border-top:2px solid #111;padding-top:8px;font-size:12px;">
        <div style="display:flex;justify-content:space-between;"><span>أجرة اليد</span><strong>${escHtml(formatMoney(r.laborCost || 0, cur))}</strong></div>
        <div style="display:flex;justify-content:space-between;"><span>تكلفة القطع</span><strong>${escHtml(formatMoney(r.partsCost || 0, cur))}</strong></div>
        <div style="display:flex;justify-content:space-between;font-size:14px;"><span>الإجمالي</span><strong>${escHtml(formatMoney(r.totalCost || 0, cur))}</strong></div>
        <div style="display:flex;justify-content:space-between;"><span>المقدم / المدفوع</span><span>${escHtml(formatMoney(r.advancePaid || 0, cur))}</span></div>
        <div style="display:flex;justify-content:space-between;"><span>المتبقي</span><strong>${escHtml(formatMoney(r.remainingAmount || 0, cur))}</strong></div>
      </div>
      ${r.notes ? `<div style="margin-top:8px;padding:6px;border:1px dashed #999;font-size:11px;"><strong>ملاحظات:</strong> ${escHtml(r.notes)}</div>` : ''}
    </div></body></html>`);
  };

  const handleDownloadPdf = async () => {
    try {
      if (target.kind === 'invoice') {
        const inv = target.record;
        const cur = inv.currency || baseCur;
        await downloadTableReportPdf(
          {
            title: `${INVOICE_TYPE_LABELS[inv.invoiceType]} — ${inv.invoiceNo}`,
            subtitle: `${inv.partyName} | ${inv.date} | ${PAYMENT_METHOD_LABELS[inv.paymentMethod] || inv.paymentMethod}`,
            filename: `${inv.invoiceNo}.pdf`,
            meta: [
              { label: 'الطرف', value: inv.partyName },
              { label: 'التاريخ', value: inv.date },
              { label: 'العملة', value: CURRENCY_NAMES[cur] },
              { label: 'الإجمالي', value: formatMoney(inv.total, cur) },
            ],
            columns: [
              { label: '#', width: 0.4, align: 'center' },
              { label: 'الصنف', width: 2.5, align: 'right', tone: 'bold' },
              { label: 'الكمية', width: 0.7, align: 'center', mono: true },
              { label: 'سعر الوحدة', width: 1.0, align: 'left', mono: true },
              { label: 'الإجمالي', width: 1.1, align: 'left', mono: true, tone: 'bold' },
            ],
            rows: (inv.items || []).map((it, idx) => [
              String(idx + 1),
              `${it.name}${it.imei ? ` (${it.imei})` : ''}`,
              String(it.qty),
              formatMoney(it.unitPrice, cur),
              formatMoney(it.total, cur),
            ]),
          },
          settings
        );
        onSavedNotice?.('تم تحميل ملف PDF للفاتورة ✓');
      } else if (target.kind === 'voucher') {
        const v = target.record;
        const cur = v.currency || baseCur;
        await downloadTableReportPdf(
          {
            title: `${VOUCHER_TYPE_LABELS[v.voucherType]} — ${v.voucherNo}`,
            subtitle: v.description || '',
            filename: `${v.voucherNo}.pdf`,
            meta: [
              { label: 'التاريخ', value: v.date },
              { label: 'الصندوق', value: CASHBOX_LABELS[(v.cashbox as CashboxType) || 'main'] || v.cashbox },
              { label: 'المبلغ', value: formatMoney(v.nativeAmount ?? v.totalAmount, cur) },
              { label: 'الجهة', value: v.partyName || '—' },
            ],
            columns: [
              { label: 'رمز الحساب', width: 0.9, align: 'center', mono: true },
              { label: 'اسم الحساب', width: 2.0, align: 'right', tone: 'bold' },
              { label: 'البيان', width: 2.0, align: 'right' },
              { label: 'مدين', width: 1.0, align: 'left', mono: true, tone: 'debit' },
              { label: 'دائن', width: 1.0, align: 'left', mono: true, tone: 'credit' },
            ],
            rows: (v.lines || []).map((l) => [
              l.accountCode,
              l.accountName,
              l.partyName || l.memo || l.note || '—',
              l.debit > 0 ? formatMoney(l.debit, baseCur) : '—',
              l.credit > 0 ? formatMoney(l.credit, baseCur) : '—',
            ]),
          },
          settings
        );
        onSavedNotice?.('تم تحميل ملف PDF للسند ✓');
      } else {
        const r = target.record;
        const cur = r.currency || baseCur;
        await downloadTableReportPdf(
          {
            title: `ورقة صيانة — ${r.ticketNo}`,
            subtitle: `${r.customerName} | ${r.deviceModel} | ${REPAIR_STATUS_LABELS[r.status]}`,
            filename: `${r.ticketNo}.pdf`,
            meta: [
              { label: 'العميل', value: r.customerName },
              { label: 'الجهاز', value: r.deviceModel },
              { label: 'العطل', value: r.reportedFault },
              { label: 'الإجمالي', value: formatMoney(r.totalCost || 0, cur) },
            ],
            columns: [
              { label: 'القطعة / البند', width: 2.6, align: 'right', tone: 'bold' },
              { label: 'الكمية', width: 0.8, align: 'center', mono: true },
              { label: 'التكلفة', width: 1.2, align: 'left', mono: true },
            ],
            rows: [
              ...(r.partsUsed || []).map((p) => [p.name, String(p.qty), formatMoney((Number(p.qty) || 0) * (Number(p.price) || 0), cur)]),
              ['أجرة اليد والصيانة', '1', formatMoney(r.laborCost || 0, cur)],
            ],
          },
          settings
        );
        onSavedNotice?.('تم تحميل ملف PDF لورقة الصيانة ✓');
      }
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'تعذر إنشاء ملف PDF.');
    }
  };

  const handleSave = async () => {
    setErrMsg('');
    setSaving(true);
    try {
      if (target.kind === 'invoice' && onUpdateInvoice) {
        const inv = target.record;
        const cleanItems = invItems.map((it) => {
          const qty = Math.max(0.01, Number(it.qty) || 0);
          const unitPrice = Math.max(0, Number(it.unitPrice) || 0);
          return { ...it, qty, unitPrice, total: roundDec(qty * unitPrice) };
        });
        const paidNum = Math.max(0, Number(invPaid) || 0);
        const discNum = Math.max(0, Number(invDiscount) || 0);
        const trimmedPartyName = invPartyName.trim() || inv.partyName;
        const preferredType =
          inv.invoiceType === 'purchase' || inv.invoiceType === 'purchase_return'
            ? 'supplier'
            : 'customer';
        const matchedParty =
          parties.find(
            (p) =>
              p &&
              (p as { isDeleted?: boolean }).isDeleted !== true &&
              (p.name || '').trim() === trimmedPartyName &&
              p.partyType === preferredType
          ) ||
          parties.find(
            (p) =>
              p &&
              (p as { isDeleted?: boolean }).isDeleted !== true &&
              (p.name || '').trim() === trimmedPartyName
          );
        const unchangedName = trimmedPartyName === (inv.partyName || '').trim();
        await onUpdateInvoice(inv, {
          invoiceType: inv.invoiceType,
          paymentMethod: invPayment,
          partyId: matchedParty ? matchedParty.id : unchangedName ? inv.partyId : undefined,
          partyName: trimmedPartyName,
          partyPhone: matchedParty ? matchedParty.phone || '' : unchangedName ? inv.partyPhone : '',
          partyEmail: matchedParty ? matchedParty.email || '' : unchangedName ? inv.partyEmail : '',
          warehouse: inv.warehouse,
          cashbox: inv.cashbox,
          currency: inv.currency,
          exchangeRate: inv.exchangeRate,
          items: cleanItems,
          discount: discNum,
          taxRate: inv.taxRate || 0,
          paidAmount: invPayment === 'cash' ? invDraftTotal : paidNum,
          templateStyle: inv.templateStyle,
          notes: invNotes.trim(),
          date: invDate || inv.date,
        });
        setEditing(false);
        onSavedNotice?.(`تم حفظ تعديلات الفاتورة ${inv.invoiceNo} وتحديث كشف الحساب تلقائياً ✓`);
      } else if (target.kind === 'voucher' && onUpdateVoucher) {
        const v = target.record;
        const cur = v.currency || baseCur;
        const rates = getEffectiveRates(settings);
        const fx = cur === baseCur ? 1 : Number(rates[cur]) || 1;
        const lineCurrencies = new Set(
          (v.lines || []).map((l) => l.currency || cur)
        );
        const isComplexOrMultiCurrency =
          (v.lines || []).length > 2 || lineCurrencies.size > 1;
        const allCashCodes = new Set(Object.values(CASHBOX_ACCOUNT_CODES));
        const cashAccCode = CASHBOX_ACCOUNT_CODES[vchCashbox] || '1101';
        const cashAccObj = accounts.find((a) => a.code === cashAccCode);

        let nextNative = Number(v.nativeAmount ?? v.totalAmount ?? 0);
        let nextLines: VoucherLine[] = (v.lines || []).map((l) => {
          const isCashLine = allCashCodes.has(l.accountCode);
          return {
            ...l,
            accountCode:
              isCashLine && (v.voucherType === 'receipt' || v.voucherType === 'payment')
                ? cashAccCode
                : l.accountCode,
            accountName:
              isCashLine && (v.voucherType === 'receipt' || v.voucherType === 'payment')
                ? cashAccObj?.name || CASHBOX_LABELS[vchCashbox]
                : l.accountName,
            partyName: vchPartyName.trim() || l.partyName,
          };
        });

        if (!isComplexOrMultiCurrency) {
          nextNative = Math.max(0, Number(vchAmount) || 0);
          if (nextNative <= 0) {
            setErrMsg('يرجى إدخال مبلغ صحيح أكبر من الصفر.');
            setSaving(false);
            return;
          }
          const prevTotalDebit = v.lines.reduce((s, l) => s + (Number(l.debit) || 0), 0);
          const newBaseTotal = cur === baseCur ? nextNative : roundDec(nextNative * fx);
          const scale = prevTotalDebit > 0 ? newBaseTotal / prevTotalDebit : 1;
          nextLines = nextLines.map((l) => ({
            ...l,
            debit: l.debit > 0 ? roundDec(l.debit * scale) : 0,
            credit: l.credit > 0 ? roundDec(l.credit * scale) : 0,
            nativeAmount: typeof l.nativeAmount === 'number' ? nextNative : l.nativeAmount,
          }));
          // Balance any residual rounding difference so sum(debit) === sum(credit) exactly
          const sumDebit = roundDec(nextLines.reduce((s, l) => s + (Number(l.debit) || 0), 0));
          const sumCredit = roundDec(nextLines.reduce((s, l) => s + (Number(l.credit) || 0), 0));
          const diff = roundDec(sumDebit - sumCredit);
          if (Math.abs(diff) > 0 && Math.abs(diff) <= 0.05) {
            const creditIdx = nextLines.findIndex((l) => l.credit > 0);
            if (creditIdx >= 0) {
              nextLines[creditIdx] = {
                ...nextLines[creditIdx],
                credit: roundDec(nextLines[creditIdx].credit + diff),
              };
            }
          }
        }

        await onUpdateVoucher(v, {
          date: vchDate || v.date,
          description: vchDesc.trim() || v.description,
          cashbox: vchCashbox,
          currency: cur,
          nativeAmount: nextNative,
          partyId: v.partyId,
          partyName: vchPartyName.trim() || v.partyName,
          partyPhone: v.partyPhone,
          lines: nextLines,
        });
        setEditing(false);
        onSavedNotice?.(`تم حفظ تعديلات السند ${v.voucherNo} وتحديث كشف الحساب تلقائياً ✓`);
      } else if (target.kind === 'repair' && onUpdateRepair) {
        const r = target.record;
        await onUpdateRepair(r, {
          deviceModel: repModel.trim() || r.deviceModel,
          reportedFault: repFault.trim() || r.reportedFault,
          technicalDiagnosis: repDiag.trim(),
          technicianName: repTech.trim(),
          status: repStatus,
          laborCost: Math.max(0, Number(repLabor) || 0),
          advancePaid: Math.max(0, Number(repAdvance) || 0),
          warrantyDays: Math.max(0, Math.round(Number(repWarranty) || 0)),
          notes: repNotes.trim(),
        });
        setEditing(false);
        onSavedNotice?.(`تم حفظ تعديلات ورقة الصيانة ${r.ticketNo} وتحديث كشف الحساب تلقائياً ✓`);
      }
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'تعذر حفظ التعديلات.');
    } finally {
      setSaving(false);
    }
  };

  const canEdit =
    (target.kind === 'invoice' && Boolean(onUpdateInvoice)) ||
    (target.kind === 'voucher' && Boolean(onUpdateVoucher) && target.record.status !== 'reversed') ||
    (target.kind === 'repair' && Boolean(onUpdateRepair));

  const canDelete =
    (target.kind === 'invoice' && Boolean(onDeleteInvoice)) ||
    (target.kind === 'voucher' && Boolean(onDeleteVoucher)) ||
    (target.kind === 'repair' && Boolean(onDeleteRepair));

  const handleConfirmDelete = async () => {
    if (!canDelete || deleting) return;
    setDeleting(true);
    setErrMsg('');
    try {
      let label = '';
      if (target.kind === 'invoice' && onDeleteInvoice) {
        label = `تم حذف الفاتورة ${target.record.invoiceNo} نهائياً ونقلها إلى سلة المحذوفات ✓`;
        await onDeleteInvoice(target.record);
      } else if (target.kind === 'voucher' && onDeleteVoucher) {
        label = `تم حذف السند ${target.record.voucherNo} نهائياً ونقله إلى سلة المحذوفات ✓`;
        await onDeleteVoucher(target.record);
      } else if (target.kind === 'repair' && onDeleteRepair) {
        label = `تم حذف بطاقة الصيانة ${target.record.ticketNo} نهائياً ونقلها إلى سلة المحذوفات ✓`;
        await onDeleteRepair(target.record);
      }
      setConfirmDelete(false);
      onSavedNotice?.(label);
      onClose();
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'تعذر حذف العملية من النظام.');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[120] bg-black/70 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4 overflow-y-auto"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="w-full max-w-3xl max-h-[92dvh] flex flex-col bg-white border border-slate-200 rounded-2xl shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3.5 bg-[#111214] text-slate-100 border-b border-[#D9B23B]/35 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            {target.kind === 'invoice' ? (
              <FileText className="w-5 h-5 text-[#F4D87B] shrink-0" />
            ) : target.kind === 'voucher' ? (
              <ReceiptText className="w-5 h-5 text-[#F4D87B] shrink-0" />
            ) : (
              <Wrench className="w-5 h-5 text-[#F4D87B] shrink-0" />
            )}
            <div className="min-w-0">
              <div className="text-sm font-extrabold text-[#F4D87B] truncate">
                {target.kind === 'invoice'
                  ? `${INVOICE_TYPE_LABELS[target.record.invoiceType]} — ${target.record.invoiceNo}`
                  : target.kind === 'voucher'
                  ? `${VOUCHER_TYPE_LABELS[target.record.voucherType]} — ${target.record.voucherNo}`
                  : `ورقة صيانة — ${target.record.ticketNo}`}
              </div>
              <div className="text-[11px] text-slate-400 truncate">
                {target.kind === 'invoice'
                  ? `${target.record.partyName} · ${target.record.date}`
                  : target.kind === 'voucher'
                  ? `${target.record.partyName || CASHBOX_LABELS[(target.record.cashbox as CashboxType) || 'main']} · ${target.record.date}`
                  : `${target.record.customerName} · ${target.record.deviceModel}`}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 flex items-center justify-center rounded-xl text-slate-300 hover:bg-white/10 hover:text-white"
            aria-label="إغلاق النافذة"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {errMsg && (
            <div className="px-3.5 py-2 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold">
              {errMsg}
            </div>
          )}

          {/* INVOICE VIEW / EDIT */}
          {target.kind === 'invoice' && (() => {
            const inv = target.record;
            const cur = inv.currency || baseCur;
            return (
              <div className="space-y-4">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-slate-400 text-[10px]">العميل / المورد</div>
                    {editing ? (
                      <>
                        <ImeSafeInput
                          type="text"
                          dir="rtl"
                          list={`amh-stmt-parties-${inv.id}`}
                          value={invPartyName}
                          onChange={(e) => setInvPartyName(e.target.value)}
                          placeholder="اسم العميل أو المورد..."
                          className="w-full mt-0.5 px-2 py-1 text-xs font-bold border border-slate-300 rounded-lg bg-white text-slate-900"
                        />
                        <datalist id={`amh-stmt-parties-${inv.id}`}>
                          {parties
                            .filter((p) => p && (p as { isDeleted?: boolean }).isDeleted !== true)
                            .map((p) => (
                              <option key={p.id} value={p.name} />
                            ))}
                        </datalist>
                      </>
                    ) : (
                      <div className="font-bold text-slate-900 mt-0.5 truncate">{inv.partyName}</div>
                    )}
                  </div>
                  <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-slate-400 text-[10px]">التاريخ</div>
                    {editing ? (
                      <input
                        type="date"
                        value={invDate}
                        onChange={(e) => setInvDate(e.target.value)}
                        className="w-full mt-0.5 px-2 py-1 text-xs border border-slate-300 rounded-lg font-mono-num"
                      />
                    ) : (
                      <div className="font-mono-num font-bold text-slate-900 mt-0.5">{inv.date}</div>
                    )}
                  </div>
                  <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-slate-400 text-[10px]">طريقة الدفع</div>
                    {editing ? (
                      <select
                        value={invPayment}
                        onChange={(e) => setInvPayment(e.target.value as PaymentMethod)}
                        className="w-full mt-0.5 px-2 py-1 text-xs border border-slate-300 rounded-lg font-bold"
                      >
                        <option value="cash">نقدي</option>
                        <option value="credit">آجل</option>
                        <option value="card">بطاقة / تحويل</option>
                        <option value="installment">تقسيط</option>
                      </select>
                    ) : (
                      <div className="font-bold text-slate-900 mt-0.5">
                        {PAYMENT_METHOD_LABELS[inv.paymentMethod] || inv.paymentMethod}
                      </div>
                    )}
                  </div>
                  <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-slate-400 text-[10px]">العملة</div>
                    <div className="font-bold text-slate-900 mt-0.5">{CURRENCY_NAMES[cur]} ({cur})</div>
                  </div>
                </div>

                {/* Items table */}
                <div className="overflow-x-auto border border-slate-200 rounded-xl">
                  <table className="w-full text-xs text-right border-collapse">
                    <thead>
                      <tr className="bg-slate-900 text-slate-100">
                        <th className="py-2 px-2.5">#</th>
                        <th className="py-2 px-2.5">الصنف</th>
                        <th className="py-2 px-2.5 text-center">الكمية</th>
                        <th className="py-2 px-2.5 text-left">السعر</th>
                        <th className="py-2 px-2.5 text-left">الإجمالي</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {(editing ? invItems : inv.items || []).map((it, idx) => (
                        <tr key={idx}>
                          <td className="py-2 px-2.5 font-mono-num text-slate-400">{idx + 1}</td>
                          <td className="py-2 px-2.5">
                            <div className="font-semibold text-slate-900">{it.name}</div>
                            {it.imei && <div className="text-[10px] font-mono-num text-slate-500">IMEI: {it.imei}</div>}
                          </td>
                          <td className="py-2 px-2.5 text-center font-mono-num">
                            {editing ? (
                              <input
                                type="number"
                                min="0.01"
                                step="any"
                                value={it.qty}
                                onChange={(e) => {
                                  const qty = Number(e.target.value) || 0;
                                  setInvItems((prev) =>
                                    prev.map((row, ri) =>
                                      ri === idx ? { ...row, qty, total: roundDec(qty * row.unitPrice) } : row
                                    )
                                  );
                                }}
                                className="w-16 px-1.5 py-1 text-center border border-slate-300 rounded font-mono-num"
                              />
                            ) : (
                              it.qty
                            )}
                          </td>
                          <td className="py-2 px-2.5 text-left font-mono-num">
                            {editing ? (
                              <input
                                type="number"
                                min="0"
                                step="any"
                                value={it.unitPrice}
                                onChange={(e) => {
                                  const unitPrice = Number(e.target.value) || 0;
                                  setInvItems((prev) =>
                                    prev.map((row, ri) =>
                                      ri === idx ? { ...row, unitPrice, total: roundDec(row.qty * unitPrice) } : row
                                    )
                                  );
                                }}
                                className="w-24 px-1.5 py-1 text-left border border-slate-300 rounded font-mono-num"
                              />
                            ) : (
                              formatMoney(it.unitPrice, cur)
                            )}
                          </td>
                          <td className="py-2 px-2.5 text-left font-mono-num font-bold text-slate-900">
                            {formatMoney(editing ? it.qty * it.unitPrice : it.total, cur)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Totals */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                  <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-slate-400 text-[10px]">المجموع</div>
                    <div className="font-mono-num font-bold text-slate-900 mt-0.5">
                      {formatMoney(editing ? invDraftSubtotal : inv.subtotal || 0, cur)}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-slate-400 text-[10px]">الخصم</div>
                    {editing ? (
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={invDiscount}
                        onChange={(e) => setInvDiscount(e.target.value)}
                        className="w-full mt-0.5 px-2 py-1 border border-slate-300 rounded font-mono-num text-xs"
                      />
                    ) : (
                      <div className="font-mono-num font-bold text-slate-900 mt-0.5">
                        {formatMoney(inv.discount || 0, cur)}
                      </div>
                    )}
                  </div>
                  <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200">
                    <div className="text-amber-700 text-[10px] font-bold">الإجمالي النهائي</div>
                    <div className="font-mono-num font-black text-amber-950 mt-0.5">
                      {formatMoney(editing ? invDraftTotal : inv.total, cur)}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-slate-400 text-[10px]">المدفوع / المتبقي</div>
                    {editing ? (
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={invPayment === 'cash' ? invDraftTotal : invPaid}
                        disabled={invPayment === 'cash'}
                        onChange={(e) => setInvPaid(e.target.value)}
                        className="w-full mt-0.5 px-2 py-1 border border-slate-300 rounded font-mono-num text-xs disabled:opacity-60"
                      />
                    ) : (
                      <div className="font-mono-num font-bold text-slate-900 mt-0.5">
                        {formatMoney(inv.paidAmount, cur)} /{' '}
                        <span className="text-rose-700">{formatMoney(inv.remainingAmount, cur)}</span>
                      </div>
                    )}
                  </div>
                </div>

                <div>
                  <div className="text-[11px] font-bold text-slate-500 mb-1">ملاحظات</div>
                  {editing ? (
                    <textarea
                      rows={2}
                      value={invNotes}
                      onChange={(e) => setInvNotes(e.target.value)}
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-xl"
                      placeholder="أضف ملاحظة..."
                    />
                  ) : (
                    <div className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700 min-h-[38px]">
                      {inv.notes || 'لا توجد ملاحظات.'}
                    </div>
                  )}
                </div>
              </div>
            );
          })()}

          {/* VOUCHER VIEW / EDIT */}
          {target.kind === 'voucher' && (() => {
            const v = target.record;
            const cur = v.currency || baseCur;
            const isComplexOrMultiCurrency =
              (v.lines || []).length > 2 ||
              new Set((v.lines || []).map((l) => l.currency || cur)).size > 1;
            return (
              <div className="space-y-4">
                {editing && isComplexOrMultiCurrency && (
                  <div className="px-3.5 py-2.5 rounded-xl bg-amber-50 border border-amber-300 text-amber-900 text-xs font-semibold leading-relaxed">
                    هذا السند مركّب أو متعدد العملات؛ تم حماية المبلغ من التعديل السريع حفاظاً على توازن القيد. يمكنك تعديل التاريخ والبيان والصندوق هنا، أو فتح السند «في القسم الكامل» لتعديل أسطر المبالغ بدقة.
                  </div>
                )}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                  <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-slate-400 text-[10px]">التاريخ</div>
                    {editing ? (
                      <input
                        type="date"
                        value={vchDate}
                        onChange={(e) => setVchDate(e.target.value)}
                        className="w-full mt-0.5 px-2 py-1 border border-slate-300 rounded font-mono-num text-xs"
                      />
                    ) : (
                      <div className="font-mono-num font-bold text-slate-900 mt-0.5">{v.date}</div>
                    )}
                  </div>
                  <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-slate-400 text-[10px]">الصندوق / الحساب</div>
                    {editing ? (
                      <select
                        value={vchCashbox}
                        onChange={(e) => setVchCashbox(e.target.value as CashboxType)}
                        className="w-full mt-0.5 px-2 py-1 border border-slate-300 rounded text-xs font-bold"
                      >
                        {Object.entries(CASHBOX_LABELS).map(([k, label]) => (
                          <option key={k} value={k}>
                            {label}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <div className="font-bold text-slate-900 mt-0.5">
                        {CASHBOX_LABELS[(v.cashbox as CashboxType) || 'main'] || v.cashbox}
                      </div>
                    )}
                  </div>
                  <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200">
                    <div className="text-amber-700 text-[10px] font-bold">المبلغ ({cur})</div>
                    {editing && !isComplexOrMultiCurrency ? (
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={vchAmount}
                        onChange={(e) => setVchAmount(e.target.value)}
                        className="w-full mt-0.5 px-2 py-1 border border-amber-300 rounded font-mono-num text-xs font-bold"
                      />
                    ) : (
                      <div className="font-mono-num font-black text-amber-950 mt-0.5">
                        {formatMoney(v.nativeAmount ?? v.totalAmount, cur)}
                      </div>
                    )}
                  </div>
                  <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-slate-400 text-[10px]">الطرف / الجهة</div>
                    {editing ? (
                      <input
                        type="text"
                        value={vchPartyName}
                        onChange={(e) => setVchPartyName(e.target.value)}
                        className="w-full mt-0.5 px-2 py-1 border border-slate-300 rounded text-xs"
                      />
                    ) : (
                      <div className="font-bold text-slate-900 mt-0.5 truncate">{v.partyName || '—'}</div>
                    )}
                  </div>
                </div>

                <div>
                  <div className="text-[11px] font-bold text-slate-500 mb-1">البيان / ملاحظات</div>
                  {editing ? (
                    <textarea
                      rows={2}
                      value={vchDesc}
                      onChange={(e) => setVchDesc(e.target.value)}
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-xl"
                    />
                  ) : (
                    <div className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-800">
                      {v.description || '—'}
                    </div>
                  )}
                </div>

                <div className="overflow-x-auto border border-slate-200 rounded-xl">
                  <table className="w-full text-xs text-right border-collapse">
                    <thead>
                      <tr className="bg-slate-900 text-slate-100">
                        <th className="py-2 px-2.5">الرمز</th>
                        <th className="py-2 px-2.5">اسم الحساب</th>
                        <th className="py-2 px-2.5">البيان</th>
                        <th className="py-2 px-2.5 text-left">مدين</th>
                        <th className="py-2 px-2.5 text-left">دائن</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {(v.lines || []).map((l, idx) => (
                        <tr key={idx}>
                          <td className="py-2 px-2.5 font-mono-num text-slate-500">{l.accountCode}</td>
                          <td className="py-2 px-2.5 font-semibold text-slate-900">{l.accountName}</td>
                          <td className="py-2 px-2.5 text-slate-600">{l.partyName || l.memo || l.note || '—'}</td>
                          <td className="py-2 px-2.5 text-left font-mono-num font-bold text-sky-700">
                            {l.debit > 0 ? formatMoney(l.debit, baseCur) : '—'}
                          </td>
                          <td className="py-2 px-2.5 text-left font-mono-num font-bold text-emerald-700">
                            {l.credit > 0 ? formatMoney(l.credit, baseCur) : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })()}

          {/* REPAIR SHEET VIEW / EDIT */}
          {target.kind === 'repair' && (() => {
            const r = target.record;
            const cur = r.currency || baseCur;
            return (
              <div className="space-y-4">
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                  <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-slate-400 text-[10px]">العميل</div>
                    <div className="font-bold text-slate-900 mt-0.5">{r.customerName}</div>
                    {r.customerPhone && <div className="text-[10px] font-mono-num text-slate-500">{r.customerPhone}</div>}
                  </div>
                  <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-slate-400 text-[10px]">الجهاز</div>
                    {editing ? (
                      <input
                        type="text"
                        value={repModel}
                        onChange={(e) => setRepModel(e.target.value)}
                        className="w-full mt-0.5 px-2 py-1 border border-slate-300 rounded text-xs"
                      />
                    ) : (
                      <div className="font-bold text-slate-900 mt-0.5">{r.deviceModel}</div>
                    )}
                    {r.imei && <div className="text-[10px] font-mono-num text-slate-500">IMEI: {r.imei}</div>}
                  </div>
                  <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-slate-400 text-[10px]">الحالة</div>
                    {editing ? (
                      <select
                        value={repStatus}
                        onChange={(e) => setRepStatus(e.target.value as RepairStatus)}
                        className="w-full mt-0.5 px-2 py-1 border border-slate-300 rounded text-xs font-bold"
                      >
                        {REPAIR_STATUS_LIST.map((st) => (
                          <option key={st} value={st}>
                            {REPAIR_STATUS_LABELS[st]}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <div className="font-bold text-slate-900 mt-0.5">{REPAIR_STATUS_LABELS[r.status]}</div>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div>
                    <div className="text-[11px] font-bold text-slate-500 mb-1">العطل المبلغ عنه</div>
                    {editing ? (
                      <input
                        type="text"
                        value={repFault}
                        onChange={(e) => setRepFault(e.target.value)}
                        className="w-full px-3 py-1.5 border border-slate-300 rounded-xl text-xs"
                      />
                    ) : (
                      <div className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-slate-800">{r.reportedFault}</div>
                    )}
                  </div>
                  <div>
                    <div className="text-[11px] font-bold text-slate-500 mb-1">الفني / التشخيص</div>
                    {editing ? (
                      <input
                        type="text"
                        value={repTech}
                        onChange={(e) => setRepTech(e.target.value)}
                        placeholder="اسم الفني"
                        className="w-full px-3 py-1.5 border border-slate-300 rounded-xl text-xs mb-1"
                      />
                    ) : (
                      <div className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-slate-800">
                        {r.technicianName || '—'} {r.technicalDiagnosis ? `— ${r.technicalDiagnosis}` : ''}
                      </div>
                    )}
                    {editing && (
                      <input
                        type="text"
                        value={repDiag}
                        onChange={(e) => setRepDiag(e.target.value)}
                        placeholder="التشخيص الفني"
                        className="w-full px-3 py-1.5 border border-slate-300 rounded-xl text-xs"
                      />
                    )}
                  </div>
                </div>

                {r.partsUsed && r.partsUsed.length > 0 && (
                  <div className="overflow-x-auto border border-slate-200 rounded-xl">
                    <table className="w-full text-xs text-right border-collapse">
                      <thead>
                        <tr className="bg-slate-900 text-slate-100">
                          <th className="py-2 px-2.5">القطعة</th>
                          <th className="py-2 px-2.5 text-center">الكمية</th>
                          <th className="py-2 px-2.5 text-left">التكلفة</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {r.partsUsed.map((p, idx) => (
                          <tr key={idx}>
                            <td className="py-2 px-2.5 font-semibold">{p.name}</td>
                            <td className="py-2 px-2.5 text-center font-mono-num">{p.qty}</td>
                            <td className="py-2 px-2.5 text-left font-mono-num font-bold">{formatMoney((Number(p.qty) || 0) * (Number(p.price) || 0), cur)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                  <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-slate-400 text-[10px]">أجرة اليد</div>
                    {editing ? (
                      <input
                        type="number"
                        min="0"
                        value={repLabor}
                        onChange={(e) => setRepLabor(e.target.value)}
                        className="w-full mt-0.5 px-2 py-1 border border-slate-300 rounded font-mono-num"
                      />
                    ) : (
                      <div className="font-mono-num font-bold mt-0.5">{formatMoney(r.laborCost || 0, cur)}</div>
                    )}
                  </div>
                  <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200">
                    <div className="text-amber-700 text-[10px] font-bold">الإجمالي</div>
                    <div className="font-mono-num font-black text-amber-950 mt-0.5">{formatMoney(r.totalCost || 0, cur)}</div>
                  </div>
                  <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-slate-400 text-[10px]">المقدم / المدفوع</div>
                    {editing ? (
                      <input
                        type="number"
                        min="0"
                        value={repAdvance}
                        onChange={(e) => setRepAdvance(e.target.value)}
                        className="w-full mt-0.5 px-2 py-1 border border-slate-300 rounded font-mono-num"
                      />
                    ) : (
                      <div className="font-mono-num font-bold mt-0.5">{formatMoney(r.advancePaid || 0, cur)}</div>
                    )}
                  </div>
                  <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                    <div className="text-slate-400 text-[10px]">الضمان (أيام)</div>
                    {editing ? (
                      <input
                        type="number"
                        min="0"
                        value={repWarranty}
                        onChange={(e) => setRepWarranty(e.target.value)}
                        className="w-full mt-0.5 px-2 py-1 border border-slate-300 rounded font-mono-num"
                      />
                    ) : (
                      <div className="font-mono-num font-bold mt-0.5">{r.warrantyDays || 0} يوم</div>
                    )}
                  </div>
                </div>

                <div>
                  <div className="text-[11px] font-bold text-slate-500 mb-1">ملاحظات</div>
                  {editing ? (
                    <textarea
                      rows={2}
                      value={repNotes}
                      onChange={(e) => setRepNotes(e.target.value)}
                      className="w-full px-3 py-2 text-xs border border-slate-300 rounded-xl"
                    />
                  ) : (
                    <div className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700">
                      {r.notes || 'لا توجد ملاحظات.'}
                    </div>
                  )}
                </div>
              </div>
            );
          })()}
        </div>

        {/* Footer Actions */}
        <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handlePrintRecord('a4')}
              className="px-3 py-2 text-xs font-bold bg-[#111214] hover:bg-slate-800 text-[#F4D87B] rounded-xl inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>طباعة A4</span>
            </button>
            <button
              type="button"
              onClick={() => handlePrintRecord('thermal')}
              className="px-3 py-2 text-xs font-semibold bg-white hover:bg-slate-100 text-slate-800 border border-slate-300 rounded-xl inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>حراري 80mm</span>
            </button>
            <button
              type="button"
              onClick={() => void handleDownloadPdf()}
              className="px-3 py-2 text-xs font-bold bg-rose-700 hover:bg-rose-800 text-white rounded-xl inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <FileDown className="w-3.5 h-3.5" />
              <span>PDF</span>
            </button>
            {target.kind === 'invoice' && onPreviewInvoice && (
              <button
                type="button"
                onClick={() => onPreviewInvoice(target.record)}
                className="px-3 py-2 text-xs font-semibold bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 rounded-xl inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>قالب الفاتورة</span>
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {editing ? (
              <>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => setEditing(false)}
                  className="px-3 py-2 text-xs font-semibold bg-white border border-slate-300 text-slate-700 rounded-xl"
                >
                  إلغاء
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void handleSave()}
                  className="px-4 py-2 text-xs font-bold btn-gold rounded-xl inline-flex items-center gap-1.5 disabled:opacity-60"
                >
                  {saving ? <Check className="w-3.5 h-3.5 animate-pulse" /> : <Save className="w-3.5 h-3.5" />}
                  <span>{saving ? 'جارٍ الحفظ...' : 'حفظ التعديلات'}</span>
                </button>
              </>
            ) : (
              <>
                {canEdit && !confirmDelete && (
                  <button
                    type="button"
                    onClick={() => setEditing(true)}
                    className="px-3.5 py-2 text-xs font-bold btn-gold rounded-xl inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    <span>تعديل</span>
                  </button>
                )}
                {canDelete && !confirmDelete && (
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(true)}
                    className="px-3 py-2 text-xs font-bold bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-xl inline-flex items-center gap-1.5 whitespace-nowrap"
                    title="حذف العملية من النظام ونقلها إلى سلة المحذوفات"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>حذف من النظام</span>
                  </button>
                )}
                {canDelete && confirmDelete && (
                  <div className="flex flex-wrap items-center gap-1.5 bg-rose-50 border border-rose-300 rounded-xl px-2.5 py-1.5">
                    <span className="text-[11px] font-bold text-rose-800">تأكيد الحذف والنقل لسلة المحذوفات؟</span>
                    <button
                      type="button"
                      disabled={deleting}
                      onClick={() => void handleConfirmDelete()}
                      className="px-2.5 py-1 text-[11px] font-extrabold bg-rose-600 hover:bg-rose-700 text-white rounded-lg disabled:opacity-50"
                    >
                      {deleting ? 'جارٍ الحذف...' : 'نعم، احذف نهائياً'}
                    </button>
                    <button
                      type="button"
                      disabled={deleting}
                      onClick={() => setConfirmDelete(false)}
                      className="px-2.5 py-1 text-[11px] font-bold bg-white border border-slate-300 text-slate-700 rounded-lg"
                    >
                      تراجع
                    </button>
                  </div>
                )}
                {((target.kind === 'invoice' && onOpenInvoiceInModule) ||
                  (target.kind === 'voucher' && onOpenVoucherInModule) ||
                  (target.kind === 'repair' && onOpenRepairInModule)) && (
                  <button
                    type="button"
                    onClick={() => {
                      if (target.kind === 'invoice') onOpenInvoiceInModule?.(target.record);
                      else if (target.kind === 'voucher') onOpenVoucherInModule?.(target.record);
                      else onOpenRepairInModule?.(target.record);
                      onClose();
                    }}
                    className="px-3 py-2 text-xs font-semibold bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 rounded-xl inline-flex items-center gap-1.5 whitespace-nowrap"
                    title="فتح في الشاشة الرئيسية للقسم"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>في القسم الكامل</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3.5 py-2 text-xs font-bold bg-slate-200 hover:bg-slate-300 text-slate-800 rounded-xl"
                >
                  عودة للكشف
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
