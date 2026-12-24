import { CurrencyCode } from '../types/amh';

const ONES_MASC = [
  '',
  'واحد',
  'اثنان',
  'ثلاثة',
  'أربعة',
  'خمسة',
  'ستة',
  'سبعة',
  'ثمانية',
  'تسعة',
  'عشرة',
  'أحد عشر',
  'اثنا عشر',
  'ثلاثة عشر',
  'أربعة عشر',
  'خمسة عشر',
  'ستة عشر',
  'سبعة عشر',
  'ثمانية عشر',
  'تسعة عشر',
];

const TENS = [
  '',
  'عشرة',
  'عشرون',
  'ثلاثون',
  'أربعون',
  'خمسون',
  'ستون',
  'سبعون',
  'ثمانون',
  'تسعون',
];

const HUNDREDS = [
  '',
  'مائة',
  'مائتان',
  'ثلاثمائة',
  'أربعمائة',
  'خمسمائة',
  'ستمائة',
  'سبعمائة',
  'ثمانمائة',
  'تسعمائة',
];

function convertUnder1000(n: number): string {
  const num = Math.floor(n);
  if (num <= 0) return '';

  const parts: string[] = [];
  const h = Math.floor(num / 100);
  const rem = num % 100;

  if (h > 0) {
    parts.push(HUNDREDS[h]);
  }

  if (rem > 0) {
    if (rem < 20) {
      parts.push(ONES_MASC[rem]);
    } else {
      const ones = rem % 10;
      const tens = Math.floor(rem / 10);
      if (ones > 0) {
        parts.push(`${ONES_MASC[ones]} و${TENS[tens]}`);
      } else {
        parts.push(TENS[tens]);
      }
    }
  }

  return parts.join(' و');
}

function groupWithScale(
  count: number,
  singular: string,
  dual: string,
  plural: string,
  accusative: string
): string {
  if (count <= 0) return '';
  if (count === 1) return singular;
  if (count === 2) return dual;
  if (count >= 3 && count <= 10) return `${convertUnder1000(count)} ${plural}`;
  return `${convertUnder1000(count)} ${accusative}`;
}

export function integerToArabicWords(n: number): string {
  const abs = Math.floor(Math.abs(n));
  if (abs === 0) return 'صفر';

  const billions = Math.floor(abs / 1_000_000_000);
  const millions = Math.floor((abs % 1_000_000_000) / 1_000_000);
  const thousands = Math.floor((abs % 1_000_000) / 1_000);
  const remainder = abs % 1_000;

  const segments: string[] = [];

  if (billions > 0) {
    segments.push(groupWithScale(billions, 'مليار', 'ملياران', 'مليارات', 'مليار'));
  }
  if (millions > 0) {
    segments.push(groupWithScale(millions, 'مليون', 'مليونان', 'ملايين', 'مليون'));
  }
  if (thousands > 0) {
    segments.push(groupWithScale(thousands, 'ألف', 'ألفان', 'آلاف', 'ألف'));
  }
  if (remainder > 0) {
    segments.push(convertUnder1000(remainder));
  }

  return segments.join(' و');
}

interface CurrencyGrammar {
  singular: string;
  dual: string;
  plural: string;
  accusative: string;
  subSingular: string;
  subDual: string;
  subPlural: string;
  subAccusative: string;
  hasSubunit: boolean;
}

const CURRENCY_GRAMMAR: Record<CurrencyCode, CurrencyGrammar> = {
  USD: {
    singular: 'دولار أمريكي',
    dual: 'دولاران أمريكيان',
    plural: 'دولارات أمريكية',
    accusative: 'دولاراً أمريكياً',
    subSingular: 'سنت',
    subDual: 'سنتان',
    subPlural: 'سنتات',
    subAccusative: 'سنتاً',
    hasSubunit: true,
  },
  SAR: {
    singular: 'ريال سعودي',
    dual: 'ريالان سعوديان',
    plural: 'ريالات سعودية',
    accusative: 'ريالاً سعودياً',
    subSingular: 'هللة',
    subDual: 'هللتان',
    subPlural: 'هللات',
    subAccusative: 'هللة',
    hasSubunit: true,
  },
  YER: {
    singular: 'ريال يمني',
    dual: 'ريالان يمنيان',
    plural: 'ريالات يمنية',
    accusative: 'ريالاً يمنياً',
    subSingular: 'فلس',
    subDual: 'فلسان',
    subPlural: 'فلوس',
    subAccusative: 'فلساً',
    hasSubunit: false,
  },
};

function attachUnit(
  count: number,
  singular: string,
  dual: string,
  plural: string,
  accusative: string
): string {
  const mod100 = count % 100;
  if (count === 0) return `صفر ${singular}`;
  if (count === 1) return `${singular} واحد`;
  if (count === 2) return dual;
  if (mod100 >= 3 && mod100 <= 10) return `${integerToArabicWords(count)} ${plural}`;
  if (mod100 === 0) return `${integerToArabicWords(count)} ${singular}`;
  return `${integerToArabicWords(count)} ${accusative}`;
}

/**
 * Converts a monetary amount into formal Arabic accounting words (التفقيط المحاسبي)
 * matching Crystal Accounting A4 invoice standards.
 */
export function amountToArabicWords(amount: number, currency: CurrencyCode = 'YER'): string {
  const safe = Number.isFinite(amount) ? Math.max(0, amount) : 0;
  const g = CURRENCY_GRAMMAR[currency] || CURRENCY_GRAMMAR.USD;

  if (!g.hasSubunit) {
    const intVal = Math.round(safe);
    return `فقط ${attachUnit(intVal, g.singular, g.dual, g.plural, g.accusative)} لا غير`;
  }

  const totalCents = Math.round(safe * 100);
  const intPart = Math.floor(totalCents / 100);
  const fracPart = totalCents % 100;

  const mainText = attachUnit(intPart, g.singular, g.dual, g.plural, g.accusative);
  if (fracPart > 0) {
    const subText = attachUnit(
      fracPart,
      g.subSingular,
      g.subDual,
      g.subPlural,
      g.subAccusative
    );
    return `فقط ${mainText} و${subText} لا غير`;
  }
  return `فقط ${mainText} لا غير`;
}
