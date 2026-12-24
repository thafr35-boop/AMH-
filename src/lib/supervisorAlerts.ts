import {
  DEFAULT_SETTINGS,
  formatExactCost,
  formatMoney,
  getEffectiveRates,
  Invoice,
  convertToBaseExact,
  WorkspaceSettings,
} from '../types/amh';
import { cleanPhoneForSave } from './whatsapp';
import { sendBackgroundWaMessage, sendGroupBotBriefing } from './whatsappBackgroundClient';

export type SupervisorAlertKind =
  | 'delete'
  | 'high_discount'
  | 'below_cost'
  | 'opening_balance'
  | 'backup_warning'
  | 'audit_warning';

const recentAlertKeys = new Map<string, number>();

function shouldThrottleAlert(dedupeKey: string): boolean {
  const now = Date.now();
  const prev = recentAlertKeys.get(dedupeKey) || 0;
  if (now - prev < 5000) return true;
  recentAlertKeys.set(dedupeKey, now);
  if (recentAlertKeys.size > 100) {
    for (const [k, ts] of recentAlertKeys.entries()) {
      if (now - ts > 60_000) recentAlertKeys.delete(k);
    }
  }
  return false;
}

export function dispatchSupervisorWhatsAppAlert(params: {
  settings: WorkspaceSettings;
  kind: SupervisorAlertKind;
  title: string;
  details: string[];
  actorName?: string;
  actorRole?: string;
  docRef?: string;
  dedupeKey?: string;
}): void {
  const { settings, kind, title, details, actorName, docRef, dedupeKey } = params;
  if (settings.supervisorAlertsEnabled === false) return;
  if (kind === 'delete' && settings.supervisorAlertOnDelete === false) return;
  if (kind === 'below_cost' && settings.supervisorAlertOnBelowCost === false) return;
  if (kind === 'opening_balance' && settings.supervisorAlertOnOpeningBalance === false) return;

  const targetPhoneRaw =
    settings.managerReminderPhone ||
    settings.whatsappFallbackPhone ||
    DEFAULT_SETTINGS.managerReminderPhone ||
    '';
  const cleanTarget = cleanPhoneForSave(
    targetPhoneRaw,
    settings.whatsappCountryCode || '967'
  );
  const sendToGroup = settings.supervisorAlertToGroup !== false;

  if (!cleanTarget && !sendToGroup) return;

  const key = dedupeKey || `${kind}:${docRef || title}:${details[0] || ''}`;
  if (shouldThrottleAlert(key)) return;

  const stamp = new Date().toLocaleString('en-GB', {
    hour12: false,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });

  const company = settings.companyName || 'AMH';
  const lines = [
    `🚨 *تنبيه: ${title}* | ${company}`,
    ...details.filter(Boolean),
    `${actorName ? `${actorName} | ` : ''}${stamp}`,
  ];
  const message = lines.join('\n').slice(0, 1800);

  if (cleanTarget) {
    void sendBackgroundWaMessage(cleanTarget, message).catch(() => {});
  }
  if (sendToGroup) {
    void sendGroupBotBriefing(message, 'system').catch(() => {});
  }
}

export function checkAndNotifyInvoiceSupervisorAlerts(params: {
  settings: WorkspaceSettings;
  invoice: Pick<
    Invoice,
    | 'invoiceNo'
    | 'invoiceType'
    | 'partyName'
    | 'currency'
    | 'exchangeRate'
    | 'subtotal'
    | 'discount'
    | 'total'
    | 'items'
  >;
  products?: { id: string; costPrice?: number }[];
  productCostLookup?: (productId: string) => number;
  actorName: string;
  actorRole?: string;
  isEdit?: boolean;
  isUpdate?: boolean;
}): void {
  const { settings, invoice, products, productCostLookup, actorName, isEdit, isUpdate } = params;
  const editing = Boolean(isEdit || isUpdate);
  if (settings.supervisorAlertsEnabled === false) return;
  if (invoice.invoiceType !== 'sale') return;

  const lookupCost = (productId: string): number => {
    if (productCostLookup) return productCostLookup(productId);
    const found = products?.find((p) => p.id === productId);
    return Math.max(0, Number(found?.costPrice) || 0);
  };

  const baseCur = settings.baseCurrency || 'YER';
  const rates = getEffectiveRates(settings);
  const invCur = invoice.currency || baseCur;
  const fx =
    invCur === baseCur
      ? 1
      : Number(invoice.exchangeRate) > 0
      ? Number(invoice.exchangeRate)
      : Number(rates[invCur]) || 1;

  // 1. Discount percentage check
  const maxPct = Math.max(0, Number(settings.supervisorAlertMaxDiscountPct ?? 5));
  const subtotal = Math.max(0, Number(invoice.subtotal) || 0);
  const discount = Math.max(0, Number(invoice.discount) || 0);
  if (subtotal > 0 && discount > 0) {
    const discountPct = (discount / subtotal) * 100;
    if (discountPct > maxPct) {
      dispatchSupervisorWhatsAppAlert({
        settings,
        kind: 'high_discount',
        title: `${editing ? 'تعديل فاتورة بخصم مرتفع' : 'خصم مبيعات مرتفع'} (${discountPct.toFixed(1)}%)`,
        actorName,
        dedupeKey: `disc:${invoice.invoiceNo}:${discount}`,
        details: [
          `الفاتورة: ${invoice.invoiceNo}`,
          `العميل: ${invoice.partyName || 'عميل نقدي'}`,
          `إجمالي الفاتورة قبل الخصم: ${formatMoney(subtotal, invCur)}`,
          `قيمة الخصم: ${formatMoney(discount, invCur)} (الحد المسموح: ${maxPct}%)`,
          `الصافي بعد الخصم: ${formatMoney(Number(invoice.total) || 0, invCur)}`,
        ],
      });
    }
  }

  // 2. Below-cost sales check (exact millime comparison in baseCurrency)
  if (settings.supervisorAlertOnBelowCost !== false) {
    const belowCostLines: string[] = [];
    for (const item of invoice.items || []) {
      const unitPrice = Math.max(0, Number(item.unitPrice) || 0);
      if (unitPrice <= 0) continue;
      const itemCostBase = Math.max(
        0,
        Number(item.costPrice) > 0 ? Number(item.costPrice) : lookupCost(item.productId)
      );
      if (itemCostBase <= 0) continue;
      const unitPriceBase = convertToBaseExact(unitPrice, fx, 6);
      if (unitPriceBase + 0.0005 < itemCostBase) {
        belowCostLines.push(
          `${item.name} (البيع: ${formatExactCost(unitPriceBase, baseCur, 4)} < التكلفة: ${formatExactCost(itemCostBase, baseCur, 4)})`
        );
      }
    }
    if (belowCostLines.length > 0) {
      dispatchSupervisorWhatsAppAlert({
        settings,
        kind: 'below_cost',
        title: `${editing ? 'تعديل فاتورة ببيع أقل من التكلفة' : 'تنبيه بيع بأقل من سعر التكلفة'}`,
        actorName,
        dedupeKey: `belowcost:${invoice.invoiceNo}:${belowCostLines.length}`,
        details: [
          `الفاتورة: ${invoice.invoiceNo}`,
          `العميل: ${invoice.partyName || 'عميل نقدي'}`,
          ...belowCostLines.slice(0, 6),
        ],
      });
    }
  }
}
