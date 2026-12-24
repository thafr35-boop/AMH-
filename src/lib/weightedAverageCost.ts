import {
  convertToBaseExact,
  getEffectiveRatesForDate,
  Invoice,
  Product,
  roundExact,
  WorkspaceSettings,
} from '../types/amh';

/**
 * Computes the Moving Weighted Average Cost (المتوسط المرجح للتكلفة) when adding newly purchased
 * stock onto existing remaining inventory with exact millime precision.
 *
 * Formula:
 *   newAvg = ((oldQty * oldCost) + addedTotalBase) / (oldQty + addedQty)
 */
export function computeWeightedAverageCost(
  oldQty: number,
  oldCost: number,
  addedQty: number,
  addedTotalBase: number,
  precision = 6
): number {
  const safeOldQty = Math.max(0, Number(oldQty) || 0);
  const safeOldCost = Math.max(0, Number(oldCost) || 0);
  const safeAddedQty = Math.max(0, Number(addedQty) || 0);
  const safeAddedTotal = Math.max(0, Number(addedTotalBase) || 0);
  const roundVal = (n: number) => roundExact(n, precision);

  if (safeAddedQty <= 0 || safeAddedTotal <= 0) {
    return roundVal(safeOldCost);
  }

  if (safeOldQty <= 0 || safeOldCost <= 0) {
    return roundVal(safeAddedTotal / safeAddedQty);
  }

  const totalValue = safeOldQty * safeOldCost + safeAddedTotal;
  const totalQty = safeOldQty + safeAddedQty;
  return roundVal(totalValue / totalQty);
}

function getInvoiceExchangeRateToBase(inv: Invoice, settings: WorkspaceSettings): number {
  const baseCur = settings.baseCurrency || 'YER';
  const invCur = inv.currency || baseCur;
  if (invCur === baseCur) return 1;
  if (Number(inv.exchangeRate) > 0) return Number(inv.exchangeRate);
  const { rates } = getEffectiveRatesForDate(settings, inv.date || '');
  return rates[invCur] || 1;
}

function getPurchaseInvoiceNetFactor(inv: Invoice): number {
  const itemsSubtotal = Array.isArray(inv.items)
    ? inv.items.reduce(
        (s, it) => s + Math.max(0, Number(it.qty) || 0) * Math.max(0, Number(it.unitPrice) || 0),
        0
      )
    : 0;
  const subtotal = Number(inv.subtotal) > 0 ? Number(inv.subtotal) : itemsSubtotal;
  if (subtotal <= 0) return 1;
  const discount = Math.min(subtotal, Math.max(0, Number(inv.discount) || 0));
  return Math.max(0, (subtotal - discount) / subtotal);
}

function toSortableTimestamp(val: unknown): number {
  if (!val) return 0;
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string') {
    const parsed = Date.parse(val);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  if (typeof val === 'object') {
    const obj = val as { seconds?: number; toMillis?: () => number };
    if (typeof obj.toMillis === 'function') {
      try {
        return obj.toMillis();
      } catch {
        return 0;
      }
    }
    if (typeof obj.seconds === 'number') {
      return obj.seconds * 1000;
    }
  }
  return 0;
}

export interface ProductWeightedAverageReplayResult {
  costPrice: number;
  hasPurchaseHistory: boolean;
  purchaseCount: number;
}

/**
 * Deterministically replays all posted historical invoices for a single product in chronological
 * order using Moving Weighted Average Cost (المتوسط المرجح للتكلفة) with full millime precision.
 */
export function computeProductWeightedAverageFromHistory(
  product: Product,
  allInvoices: Invoice[],
  settings: WorkspaceSettings
): ProductWeightedAverageReplayResult {
  const relevant = allInvoices
    .filter(
      (inv) =>
        inv.status !== 'draft' &&
        inv.status !== 'cancelled' &&
        Array.isArray(inv.items) &&
        inv.items.some((it) => it.productId === product.id)
    )
    .sort((a, b) => {
      const dateCmp = String(a.date || '').localeCompare(String(b.date || ''));
      if (dateCmp !== 0) return dateCmp;
      const tsCmp = toSortableTimestamp(a.createdAt) - toSortableTimestamp(b.createdAt);
      if (tsCmp !== 0) return tsCmp;
      return String(a.invoiceNo || '').localeCompare(String(b.invoiceNo || ''));
    });

  let purchaseCount = 0;
  let netInvoiceQtyDelta = 0;
  let firstPrePurchaseCost = 0;
  let firstSaleRecordedCost = 0;

  for (const inv of relevant) {
    const fx = getInvoiceExchangeRateToBase(inv, settings);
    const netFactor = inv.invoiceType === 'purchase' ? getPurchaseInvoiceNetFactor(inv) : 1;
    const matching = inv.items.filter((it) => it.productId === product.id);
    for (const it of matching) {
      const qty = Math.max(0, Number(it.qty) || 0);
      if (qty <= 0) continue;

      if (inv.invoiceType === 'purchase') {
        purchaseCount += 1;
        netInvoiceQtyDelta += qty;
        convertToBaseExact(
          Math.max(0, Number(it.unitPrice) || 0) * netFactor,
          fx,
          6
        );
        if (firstPrePurchaseCost <= 0 && Number(it.costPrice) > 0) {
          firstPrePurchaseCost = Number(it.costPrice);
        }
      } else if (inv.invoiceType === 'sale_return') {
        netInvoiceQtyDelta += qty;
      } else if (inv.invoiceType === 'sale') {
        netInvoiceQtyDelta -= qty;
        if (firstSaleRecordedCost <= 0 && Number(it.costPrice) > 0) {
          firstSaleRecordedCost = Number(it.costPrice);
        }
      } else if (inv.invoiceType === 'purchase_return') {
        netInvoiceQtyDelta -= qty;
      }
    }
  }

  // Products with no purchase invoice history keep their current costPrice untouched at full precision
  if (purchaseCount === 0) {
    return {
      costPrice: roundExact(Math.max(0, Number(product.costPrice) || 0), 6),
      hasPurchaseHistory: false,
      purchaseCount: 0,
    };
  }

  // Reconstruct opening stock quantity before the earliest invoice.
  // If no explicit pre-purchase or recorded sale cost exists, manual positive stocktake
  // adjustments MUST NOT distort the moving weighted average derived from actual purchases.
  const rawInferredOpeningQty = Math.max(
    0,
    roundExact(Number(product.stockQty || 0) - netInvoiceQtyDelta, 4)
  );
  const hasOpeningCostEvidence = firstPrePurchaseCost > 0 || firstSaleRecordedCost > 0;
  const inferredOpeningQty = hasOpeningCostEvidence ? rawInferredOpeningQty : 0;

  const openingCost =
    inferredOpeningQty > 0
      ? firstPrePurchaseCost > 0
        ? firstPrePurchaseCost
        : firstSaleRecordedCost
      : 0;

  let runningQty = inferredOpeningQty;
  let runningCost = openingCost;

  for (const inv of relevant) {
    const fx = getInvoiceExchangeRateToBase(inv, settings);
    const matching = inv.items.filter((it) => it.productId === product.id);
    if (matching.length === 0) continue;

    if (inv.invoiceType === 'purchase') {
      const netFactor = getPurchaseInvoiceNetFactor(inv);
      let qtyIn = 0;
      let totalInInvCurrency = 0;
      for (const it of matching) {
        const qty = Math.max(0, Number(it.qty) || 0);
        const unitPrice = Math.max(0, Number(it.unitPrice) || 0);
        if (qty > 0) {
          qtyIn += qty;
          totalInInvCurrency += qty * unitPrice * netFactor;
        }
      }
      const totalInBase = convertToBaseExact(totalInInvCurrency, fx, 6);
      if (qtyIn > 0) {
        if (totalInBase > 0) {
          runningCost = computeWeightedAverageCost(runningQty, runningCost, qtyIn, totalInBase, 6);
        }
        runningQty = roundExact(runningQty + qtyIn, 4);
      }
    } else if (inv.invoiceType === 'sale') {
      const qtyOut = matching.reduce((s, it) => s + Math.max(0, Number(it.qty) || 0), 0);
      runningQty = Math.max(0, roundExact(runningQty - qtyOut, 4));
    } else if (inv.invoiceType === 'sale_return') {
      const qtyIn = matching.reduce((s, it) => s + Math.max(0, Number(it.qty) || 0), 0);
      runningQty = roundExact(runningQty + qtyIn, 4);
    } else if (inv.invoiceType === 'purchase_return') {
      const qtyOut = matching.reduce((s, it) => s + Math.max(0, Number(it.qty) || 0), 0);
      runningQty = Math.max(0, roundExact(runningQty - qtyOut, 4));
    }
  }

  return {
    costPrice: roundExact(
      runningCost > 0 ? runningCost : Math.max(0, Number(product.costPrice) || 0),
      6
    ),
    hasPurchaseHistory: true,
    purchaseCount,
  };
}

export interface ProductWeightedAverageUpdateItem {
  productId: string;
  productName: string;
  oldCost: number;
  newCost: number;
  stockQty: number;
  purchaseCount: number;
}

/**
 * Computes weighted average cost updates across ALL products in the catalog with millime precision.
 */
export function computeAllProductsWeightedAverageUpdates(
  products: Product[],
  allInvoices: Invoice[],
  settings: WorkspaceSettings
): ProductWeightedAverageUpdateItem[] {
  const updates: ProductWeightedAverageUpdateItem[] = [];
  for (const prod of products) {
    const res = computeProductWeightedAverageFromHistory(prod, allInvoices, settings);
    if (!res.hasPurchaseHistory) continue;
    const oldCost = roundExact(Math.max(0, Number(prod.costPrice) || 0), 6);
    const newCost = roundExact(res.costPrice, 6);
    if (newCost > 0 && Math.abs(newCost - oldCost) >= 0.0001) {
      updates.push({
        productId: prod.id,
        productName: prod.name,
        oldCost,
        newCost,
        stockQty: Number(prod.stockQty || 0),
        purchaseCount: res.purchaseCount,
      });
    }
  }
  return updates;
}
