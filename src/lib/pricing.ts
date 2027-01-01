import {
  convertBaseToForeign,
  convertToBaseExact,
  CurrencyCode,
  Invoice,
  normalizeExchangeRateValue,
  PriceTier,
  Product,
  roundExact,
  WorkspaceSettings,
} from '../types/amh';
import { extractTimestampMs } from './docSorting';

function getProductUpdatedTimestampMs(prod: Product): number {
  const ts = extractTimestampMs(prod.updatedAt) || extractTimestampMs(prod.createdAt);
  if (ts > 0) return ts;
  if (typeof prod.updatedAt === 'string' && /^\d{4}-\d{2}-\d{2}/.test(prod.updatedAt)) {
    const parsed = Date.parse(prod.updatedAt);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function getInvoiceTimestampMs(inv: Invoice): number {
  const explicitTs = extractTimestampMs(inv.updatedAt) || extractTimestampMs(inv.createdAt);
  if (explicitTs > 0) return explicitTs;
  if (inv.date && /^\d{4}-\d{2}-\d{2}/.test(inv.date)) {
    const parsed = Date.parse(`${inv.date.slice(0, 10)}T23:59:59`);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function doesInvoiceItemMatchProduct(
  line: { productId?: string; sku?: string; name?: string },
  prod: Product
): boolean {
  if (line.productId && prod.id && line.productId === prod.id) return true;
  if (
    line.sku &&
    prod.sku &&
    line.sku.trim().toLowerCase() === prod.sku.trim().toLowerCase()
  ) {
    return true;
  }
  if (
    !line.productId &&
    line.name &&
    prod.name &&
    line.name.trim().toLowerCase() === prod.name.trim().toLowerCase()
  ) {
    return true;
  }
  return false;
}

/**
 * Resolves the authoritative latest recorded selling price for a product in baseCurrency.
 * Checks:
 * 1) The product's stored tier price (retailPrice / semiWholesalePrice / wholesalePrice).
 * 2) The most recent posted (non-cancelled) 'sale' invoice item matching this product.
 * If the latest sale invoice happened at or after the product's last edit timestamp (and no
 * newer explicit Inventory price edit superseded it), adopts that recorded sale unit price
 * normalized into baseCurrency so PC & Mobile always default to the newest recorded selling price.
 */
export function resolveLatestSellingPriceBase(
  prod: Product,
  invoices: Invoice[],
  settings: WorkspaceSettings,
  tier: PriceTier | 'auto' = 'retail'
): number {
  const effectiveTier: PriceTier =
    tier === 'wholesale' || tier === 'semi_wholesale' ? tier : 'retail';

  const catalogBasePrice =
    effectiveTier === 'wholesale'
      ? Number(prod.wholesalePrice || prod.retailPrice || 0)
      : effectiveTier === 'semi_wholesale'
      ? Number(prod.semiWholesalePrice || prod.retailPrice || 0)
      : Number(prod.retailPrice || 0);

  // Wholesale & semi-wholesale tiers follow explicit tier cards unless wholesale field is empty
  if (
    (effectiveTier === 'wholesale' && Number(prod.wholesalePrice || 0) > 0) ||
    (effectiveTier === 'semi_wholesale' && Number(prod.semiWholesalePrice || 0) > 0)
  ) {
    return roundExact(Math.max(0, catalogBasePrice), 2);
  }

  let latestSaleUnitBase = 0;
  let latestSaleTs = -1;
  let latestSaleDate = '';

  const baseCur = settings.baseCurrency || 'YER';

  for (const inv of invoices) {
    if (
      (inv as { isDeleted?: boolean }).isDeleted === true ||
      inv.status === 'cancelled' ||
      inv.status === 'draft' ||
      inv.invoiceType !== 'sale'
    ) {
      continue;
    }
    const invItems = inv.items || [];
    let matchedPrice = 0;
    for (let idx = invItems.length - 1; idx >= 0; idx--) {
      const it = invItems[idx];
      if (Number(it.unitPrice) > 0 && doesInvoiceItemMatchProduct(it, prod)) {
        matchedPrice = Number(it.unitPrice);
        break;
      }
    }
    if (matchedPrice <= 0) continue;

    const invTs = getInvoiceTimestampMs(inv);
    const invDate = (inv.date || '').slice(0, 10);
    const isNewer =
      invTs > latestSaleTs ||
      (invTs === latestSaleTs && invDate.localeCompare(latestSaleDate) > 0);
    if (!isNewer) continue;

    const invCur = inv.currency || baseCur;
    const rate =
      invCur === baseCur
        ? 1
        : normalizeExchangeRateValue(
            inv.exchangeRate ?? settings.exchangeRates?.[invCur],
            invCur,
            baseCur
          );
    const unitBase =
      invCur === baseCur
        ? roundExact(matchedPrice, 2)
        : roundExact(convertToBaseExact(matchedPrice, rate, 4), 2);

    if (unitBase > 0) {
      latestSaleUnitBase = unitBase;
      latestSaleTs = invTs;
      latestSaleDate = invDate;
    }
  }

  if (latestSaleUnitBase <= 0) {
    return roundExact(Math.max(0, catalogBasePrice), 2);
  }

  const productUpdatedTs = getProductUpdatedTimestampMs(prod);
  // If user explicitly edited Inventory price AFTER the latest sale invoice (by > 2 seconds), honor Inventory edit
  if (productUpdatedTs > 0 && latestSaleTs > 0 && productUpdatedTs > latestSaleTs + 2000) {
    return roundExact(Math.max(0, catalogBasePrice), 2);
  }

  return latestSaleUnitBase;
}

export function resolveLatestSellingPriceInCurrency(
  prod: Product,
  invoices: Invoice[],
  settings: WorkspaceSettings,
  targetCurrency: CurrencyCode,
  exchangeRate: number,
  tier: PriceTier | 'auto' = 'retail'
): number {
  const basePrice = resolveLatestSellingPriceBase(prod, invoices, settings, tier);
  const baseCur = settings.baseCurrency || 'YER';
  if (targetCurrency === baseCur) {
    return Number(basePrice.toFixed(2));
  }
  const normalizedRate = normalizeExchangeRateValue(exchangeRate, targetCurrency, baseCur);
  return convertBaseToForeign(basePrice, normalizedRate);
}
