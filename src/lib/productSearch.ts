/**
 * Shared product name formatting & order-independent search matching utilities.
 * - `toUpperEnglishProductName`: Forces all ASCII English letters (a-z) to UPPERCASE
 *   while preserving Arabic characters, digits, spaces, and punctuation unchanged.
 * - `normalizeProductSearchText`: Normalizes Arabic Alef/TehMarbuta/AlefMaksura,
 *   strips Arabic diacritics & tatweel, converts Arabic/Persian numerals to Western digits,
 *   and collapses whitespace for reliable search matching.
 * - `matchesProductWordTokens`: Checks that EVERY searched word/token appears anywhere
 *   in the combined searchable fields, regardless of word order.
 */

export function toUpperEnglishProductName(value: string): string {
  return String(value ?? '').replace(/[a-z]/g, (ch) => ch.toUpperCase());
}

export function normalizeProductSearchText(raw?: string | null): string {
  return String(raw ?? '')
    .trim()
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/\s+/g, ' ');
}

export function matchesProductWordTokens(
  query: string,
  ...fields: (string | undefined | null)[]
): boolean {
  const cleanQuery = normalizeProductSearchText(query);
  if (!cleanQuery) return true;
  const tokens = cleanQuery.split(' ').filter(Boolean);
  if (tokens.length === 0) return true;
  const haystack = normalizeProductSearchText(fields.filter(Boolean).join(' '));
  return tokens.every((token) => haystack.includes(token));
}

export interface IndexedProductSearchEntry<T> {
  item: T;
  normName: string;
  normSku: string;
  normBarcode: string;
  haystack: string;
}

export function buildProductSearchIndex<
  T extends {
    name?: string | null;
    sku?: string | null;
    barcode?: string | null;
    brand?: string | null;
    supplierName?: string | null;
  },
>(items: readonly T[]): IndexedProductSearchEntry<T>[] {
  return items.map((item) => {
    const normName = normalizeProductSearchText(item.name);
    const normSku = normalizeProductSearchText(item.sku);
    const normBarcode = normalizeProductSearchText(item.barcode);
    const haystack = normalizeProductSearchText(
      [item.name, item.sku, item.barcode, item.brand, item.supplierName].filter(Boolean).join(' ')
    );
    return { item, normName, normSku, normBarcode, haystack };
  });
}

/**
 * Returns relevance rank (> 0 if matched, 0 if not matched):
 * 4 = exact barcode or SKU match
 * 3 = exact product name OR barcode/SKU prefix match
 * 2 = product name prefix match
 * 1 = all search tokens present anywhere
 */
export function scoreIndexedProductMatch<T>(
  entry: IndexedProductSearchEntry<T>,
  cleanQuery: string,
  tokens: readonly string[]
): number {
  if (!cleanQuery || tokens.length === 0) return 1;
  for (let i = 0; i < tokens.length; i++) {
    if (!entry.haystack.includes(tokens[i])) return 0;
  }
  if (
    (entry.normBarcode && entry.normBarcode === cleanQuery) ||
    (entry.normSku && entry.normSku === cleanQuery)
  ) {
    return 4;
  }
  if (
    entry.normName === cleanQuery ||
    (entry.normBarcode && entry.normBarcode.startsWith(cleanQuery)) ||
    (entry.normSku && entry.normSku.startsWith(cleanQuery))
  ) {
    return 3;
  }
  if (entry.normName.startsWith(cleanQuery)) {
    return 2;
  }
  return 1;
}
