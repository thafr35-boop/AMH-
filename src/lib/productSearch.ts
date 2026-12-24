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
