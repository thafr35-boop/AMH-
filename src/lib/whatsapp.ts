import {
  CASHBOX_LABELS,
  convertToBase,
  CurrencyCode,
  DEBT_FREQUENCY_LABELS,
  formatMoney,
  INVOICE_TYPE_LABELS,
  Invoice,
  Party,
  PAYMENT_METHOD_LABELS,
  realTodayISO,
  REPAIR_STATUS_LABELS,
  RepairCard,
  resolveLatestAppVersion,
  VOUCHER_TYPE_LABELS,
  Voucher,
  WorkspaceSettings,
} from '../types/amh';
import {
  CurrencyBalanceSummary,
  enrichVoucherLinesWithParties,
  formatPartyMultiCurrencyRemainingSummary,
  SUPPORTED_CURRENCIES,
} from './multiCurrencyStatement';
import { suppressBeforeUnloadTemporarily } from './navigationSafety';

export const OMAR_DAILY_REPORT_NAME = 'عمر';
export const OMAR_DAILY_REPORT_PHONE = '+967777853253';

export const DEFAULT_COUNTRY_CODE = '967';

const KNOWN_INTL_COUNTRY_PREFIXES = [
  '967', '966', '971', '965', '968', '974', '973', '962', '963', '964', '961',
  '249', '212', '213', '216', '218', '20', '90', '44', '49', '33', '86', '91', '1',
];

export function toAsciiDigitsAndCleanPhone(raw?: string): string {
  return String(raw || '')
    .replace(/[\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, '')
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0));
}

function stripTrunkZeroAfterCountryCode(digits: string): string {
  for (const prefix of KNOWN_INTL_COUNTRY_PREFIXES) {
    if (
      digits.startsWith(`${prefix}0`) &&
      digits.length > prefix.length + 7
    ) {
      return `${prefix}${digits.slice(prefix.length + 1).replace(/^0+/, '')}`;
    }
  }
  return digits;
}

export function getCountryCodeDigits(countryCode?: string): string {
  return toAsciiDigitsAndCleanPhone(countryCode || DEFAULT_COUNTRY_CODE).replace(/\D/g, '') || DEFAULT_COUNTRY_CODE;
}

export function getCountryPrefix(countryCode?: string): string {
  return `+${getCountryCodeDigits(countryCode)}`;
}

export function getDefaultPhonePrefix(countryCode?: string): string {
  return `${getCountryPrefix(countryCode)} `;
}

/**
 * Returns empty string if user left only the pre-filled country prefix (e.g. "+967") with no subscriber digits.
 */
export function cleanPhoneForSave(rawPhone?: string, countryCode?: string): string {
  const trimmed = toAsciiDigitsAndCleanPhone(rawPhone).trim();
  if (!trimmed) return '';
  const digits = trimmed.replace(/\D/g, '');
  const cc = getCountryCodeDigits(countryCode);
  if (!digits || digits === cc) return '';
  return trimmed;
}

/**
 * Normalizes a local or international phone number into pure digits suitable for WhatsApp & SMS.
 * Handles Arabic/Persian numerals, directional marks, 00/+ prefixes, and stray trunk zeros (e.g. +967 077... -> 96777...).
 */
export function normalizeWhatsAppPhone(
  rawPhone?: string,
  defaultCountryCode = DEFAULT_COUNTRY_CODE
): string {
  const cleanedRaw = toAsciiDigitsAndCleanPhone(rawPhone);
  const trimmed = cleanedRaw.replace(/[^\d+]/g, '').trim();
  if (!trimmed) return '';

  const cc = getCountryCodeDigits(defaultCountryCode);
  let result = '';

  if (trimmed.startsWith('+')) {
    result = trimmed.slice(1).replace(/\D/g, '');
  } else if (trimmed.startsWith('00')) {
    result = trimmed.slice(2).replace(/\D/g, '');
  } else {
    const digits = trimmed.replace(/\D/g, '');
    if (!digits) return '';
    if (digits.startsWith('0')) {
      result = `${cc}${digits.replace(/^0+/, '')}`;
    } else if (digits.startsWith(cc) && digits.length >= cc.length + 7) {
      result = digits;
    } else if (
      digits.length >= 11 &&
      KNOWN_INTL_COUNTRY_PREFIXES.some((p) => digits.startsWith(p))
    ) {
      result = digits;
    } else if (digits.length <= 10) {
      // Local number without leading 0 (e.g. 771418679 -> 967771418679)
      result = `${cc}${digits}`;
    } else {
      result = digits;
    }
  }

  result = stripTrunkZeroAfterCountryCode(result);
  if (!result || result === cc || result.length < 8) return '';
  return result;
}

export function buildWhatsAppUrl(
  phone: string,
  message: string,
  defaultCountryCode = DEFAULT_COUNTRY_CODE,
  preferredApp: 'whatsapp' | 'whatsapp_business' = 'whatsapp'
): string {
  const normalized = normalizeWhatsAppPhone(phone, defaultCountryCode);
  const encoded = encodeURIComponent(message);
  const query = normalized ? `phone=${normalized}&text=${encoded}` : `text=${encoded}`;

  const isAndroid =
    typeof navigator !== 'undefined' && /android/i.test(navigator.userAgent || '');

  if (isAndroid && preferredApp === 'whatsapp_business') {
    return `intent://send?${query}#Intent;scheme=whatsapp;package=com.whatsapp.w4b;end`;
  }

  // Native custom scheme launches the installed WhatsApp / WhatsApp Business / WhatsApp Desktop app directly without opening Chrome
  return `whatsapp://send?${query}`;
}

/**
 * Opens the installed WhatsApp application directly (never opens Chrome/web tabs).
 * Uses native Android bridge when running inside the AMH APK, or direct `whatsapp://` scheme otherwise.
 */
export function openInstalledWhatsAppApp(
  phone: string,
  message: string,
  defaultCountryCode = DEFAULT_COUNTRY_CODE,
  preferredApp: 'whatsapp' | 'whatsapp_business' = 'whatsapp'
): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const normalized = normalizeWhatsAppPhone(phone, defaultCountryCode);

  const w = window as Window & {
    AMHNativeAccessibility?: {
      sendWhatsAppAuto?: (
        phone: string,
        message: string,
        packageName: string,
        wakeUnlock: boolean,
        autoClickSend: boolean,
        unlockPin?: string,
        requestPinPrompt?: boolean
      ) => boolean | string;
    };
    AMHNativeSms?: {
      openWhatsAppDirect?: (phone: string, message: string, preferredPackage: string) => boolean;
    };
  };

  const pkg = preferredApp === 'whatsapp_business' ? 'com.whatsapp.w4b' : 'com.whatsapp';

  // Fastest offline path: direct Android OS Intent to WhatsApp / WhatsApp Business (~5ms, zero network)
  if (w.AMHNativeSms && typeof w.AMHNativeSms.openWhatsAppDirect === 'function') {
    try {
      if (w.AMHNativeSms.openWhatsAppDirect(normalized || '', message || '', pkg)) {
        return;
      }
    } catch {
      // Fall through to accessibility bridge / direct whatsapp:// scheme
    }
  }

  if (normalized && w.AMHNativeAccessibility && typeof w.AMHNativeAccessibility.sendWhatsAppAuto === 'function') {
    try {
      const launched = w.AMHNativeAccessibility.sendWhatsAppAuto(
        `+${normalized}`,
        message,
        pkg,
        false,
        false,
        '',
        false
      );
      if (launched === true || launched === 'true' || launched === 'ok') {
        return;
      }
    } catch {
      // Fall through to direct whatsapp:// scheme
    }
  }

  suppressBeforeUnloadTemporarily(3000);
  const url = buildWhatsAppUrl(phone, message, defaultCountryCode, preferredApp);
  try {
    const link = document.createElement('a');
    link.href = url;
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  } catch {
    try {
      window.location.href = url;
    } catch {
      // ignore navigation error
    }
  }
}

/**
 * Builds a direct WhatsApp chat URL for a phone number (opens the live conversation with no prefilled template text).
 */
export function buildWhatsAppDirectChatUrl(
  phone: string,
  defaultCountryCode = DEFAULT_COUNTRY_CODE,
  preferredApp: 'whatsapp' | 'whatsapp_business' = 'whatsapp'
): string {
  const normalized = normalizeWhatsAppPhone(phone, defaultCountryCode);
  if (!normalized) return '';

  const isAndroid =
    typeof navigator !== 'undefined' && /android/i.test(navigator.userAgent || '');

  if (isAndroid && preferredApp === 'whatsapp_business') {
    return `intent://send?phone=${normalized}#Intent;scheme=whatsapp;package=com.whatsapp.w4b;end`;
  }

  return `whatsapp://send?phone=${normalized}`;
}

/**
 * Directly opens the customer's WhatsApp chat screen (bypasses silent background-only restrictions).
 * Returns false if the phone number is empty or invalid.
 */
export function openWhatsAppDirectChat(
  phone: string,
  defaultCountryCode = DEFAULT_COUNTRY_CODE,
  preferredApp: 'whatsapp' | 'whatsapp_business' = 'whatsapp'
): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  const normalized = normalizeWhatsAppPhone(phone, defaultCountryCode);
  if (!normalized) return false;

  const w = window as Window & {
    AMHNativeAccessibility?: {
      sendWhatsAppAuto?: (
        phone: string,
        message: string,
        packageName: string,
        wakeUnlock: boolean,
        autoClickSend: boolean,
        unlockPin?: string,
        requestPinPrompt?: boolean
      ) => boolean | string;
    };
    AMHNativeSms?: {
      openWhatsAppDirect?: (phone: string, message: string, preferredPackage: string) => boolean;
    };
  };

  const pkg = preferredApp === 'whatsapp_business' ? 'com.whatsapp.w4b' : 'com.whatsapp';

  // Fastest offline path: direct Android OS Intent to WhatsApp / WhatsApp Business (~5ms, zero network)
  if (w.AMHNativeSms && typeof w.AMHNativeSms.openWhatsAppDirect === 'function') {
    try {
      if (w.AMHNativeSms.openWhatsAppDirect(normalized, '', pkg)) {
        return true;
      }
    } catch {
      // Fall through to accessibility bridge / direct whatsapp:// scheme
    }
  }

  if (w.AMHNativeAccessibility && typeof w.AMHNativeAccessibility.sendWhatsAppAuto === 'function') {
    try {
      const launched = w.AMHNativeAccessibility.sendWhatsAppAuto(
        `+${normalized}`,
        '',
        pkg,
        false,
        false,
        '',
        false
      );
      if (launched === true || launched === 'true' || launched === 'ok') {
        return true;
      }
    } catch {
      // Fall through to direct whatsapp:// scheme
    }
  }

  const url = buildWhatsAppDirectChatUrl(phone, defaultCountryCode, preferredApp);
  if (!url) return false;
  suppressBeforeUnloadTemporarily(3000);
  try {
    const link = document.createElement('a');
    link.href = url;
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  } catch {
    try {
      window.location.href = url;
    } catch {
      return false;
    }
  }
  return true;
}

const SINGLE_SMS_UCS2_MAX = 70;

function compactSmsBodyToSingleSegment(rawText: string, maxChars = SINGLE_SMS_UCS2_MAX): string {
  const clean = (rawText || '')
    .split('تفصيل الرصيد حسب كل عملة')[0]
    .replace(/\*([^*\n]+)\*/g, '$1')
    .replace(/_([^_\n]+)_/g, '$1')
    .replace(/~([^~\n]+)~/g, '$1')
    .replace(/[💱📌🔔✅✓•]/g, '')
    .replace(/(\d),(\d{3})/g, '$1$2')
    .replace(/(\d),(\d{3})/g, '$1$2')
    .replace(/\.00(?=\s|$|[^\d])/g, '')
    .replace(/\s+(ر\.ي|ر\.س|\$)/g, '$1')
    .replace(/\s*\+\s*/g, '+')
    .trim();

  if (!clean) return '';

  const singleLine = clean.replace(/\s*\n+\s*/g, ' ').replace(/\s{2,}/g, ' ').trim();
  if (singleLine.length <= maxChars) {
    return singleLine;
  }

  const nameMatch =
    clean.match(/(?:السلام عليكم(?:\s+أخي الكريم)?|الأخ(?:\s+الكريم)?\s*\/?|أخي|العميل\s*:?)\s+([^\n،,:]+)/) ||
    clean.match(/^([^\n،,:]{2,25})/);
  const balanceMatch =
    clean.match(
      /(?:المبلغ المتبقي عليكم|المتبقي إجمالي عليكم مبلغ|المبلغ المطلوب|إجمالي الرصيد المتبقي عليكم|الرصيد المستحق|المتبقي عليكم)\s*:?\s*([^\n]+)/
    ) || clean.match(/عليكم\s*:?\s*(\d[^\n]*?)(?:\s+نرجو|\n|$)/);

  if (balanceMatch) {
    const rawName = (nameMatch ? nameMatch[1] : '').replace(/[،,:]/g, '').replace(/\s+/g, ' ').trim();
    const nameParts = rawName.split(' ').filter(Boolean);
    const shortName =
      rawName.length <= 14
        ? rawName || 'الكريم'
        : nameParts.length >= 2 && `${nameParts[0]} ${nameParts[1]}`.length <= 15
        ? `${nameParts[0]} ${nameParts[1]}`
        : (nameParts[0] || 'الكريم').slice(0, 14);
    const shortBalance = balanceMatch[1]
      .replace(/\s+/g, '')
      .replace(/ريال\s*يمني/g, 'ر.ي')
      .replace(/ريال\s*سعودي/g, 'ر.س')
      .replace(/دولار(?:\s*أمريكي)?/g, '$')
      .slice(0, 26);

    let candidate = `أخي ${shortName} عليكم ${shortBalance} نرجو السداد-AMH`;
    if (candidate.length > maxChars) {
      const tighterBudget = Math.max(5, maxChars - (candidate.length - shortName.length));
      candidate = `أخي ${shortName.slice(0, tighterBudget)} عليكم ${shortBalance} نرجو السداد-AMH`;
    }
    if (candidate.length > maxChars) {
      candidate = `أخي ${(nameParts[0] || 'الكريم').slice(0, 10)} عليكم ${shortBalance} نرجو السداد`;
    }
    return candidate.slice(0, maxChars).trim();
  }

  return singleLine.slice(0, maxChars).trim();
}

export function buildSmsUrl(
  phone: string,
  message: string,
  defaultCountryCode = DEFAULT_COUNTRY_CODE
): string {
  const normalized = normalizeWhatsAppPhone(phone, defaultCountryCode);
  const compactBody = compactSmsBodyToSingleSegment(message, SINGLE_SMS_UCS2_MAX);
  const encoded = encodeURIComponent(compactBody);
  const isIos =
    typeof navigator !== 'undefined' && /iphone|ipad|ipod/i.test(navigator.userAgent || '');
  const sep = isIos ? '&' : '?';
  return normalized ? `sms:+${normalized}${sep}body=${encoded}` : `sms:${sep}body=${encoded}`;
}

export interface WhatsAppMessageOverrides {
  party?: Party | null;
  invoices?: Invoice[];
  vouchers?: Voucher[];
  grandTotalText?: string;
  totalRemainingDueText?: string;
  remainingDirection?: 'on_you' | 'for_you';
  includeTotalsSummary?: boolean;
}

export const DEFAULT_WHATSAPP_INVOICE_TEMPLATE = `*{{docType}} #{{docNo}}* | {{date}} | {{companyName}}
الطرف: {{partyName}} ({{paymentMethod}})
{{items}}
الإجمالي: *{{total}}* | المدفوع: {{paid}}
{{remainingLine}}
{{totalDueOnCustomerLine}}
{{notesLine}}`;

export const DEFAULT_WHATSAPP_VOUCHER_TEMPLATE = `*{{docType}} #{{docNo}}* | {{date}} | {{companyName}}
{{partyLine}}
المبلغ: *{{amount}}* | {{cashbox}}
{{totalDueOnCustomerLine}}
{{description}}`;

export function isLegacyVerboseInvoiceTemplate(stored?: string): boolean {
  const clean = (stored || '').trim();
  if (!clean) return true;
  return (
    clean.includes('*تفاصيل الأصناف:*') &&
    clean.includes('المجموع الفرعي:') &&
    clean.includes('{{footer}}')
  );
}

export function isLegacyVerboseVoucherTemplate(stored?: string): boolean {
  const clean = (stored || '').trim();
  if (!clean) return true;
  return (
    clean.includes('*تفاصيل القيد المحاسبي:*') &&
    clean.includes('الصندوق / البنك:') &&
    clean.includes('للتواصل:')
  );
}

function renderWhatsAppTemplate(template: string, vars: Record<string, string>): string {
  const filled = template.replace(/\{\{(\w+)\}\}/g, (_, key: string) => vars[key] ?? '');
  return filled
    .split('\n')
    .filter((line, idx, arr) => {
      if (line.trim() !== '') return true;
      // Collapse consecutive empty lines and trim leading/trailing blank lines
      const prev = idx > 0 ? arr[idx - 1].trim() : '';
      return prev !== '';
    })
    .join('\n')
    .trim();
}

export function buildInvoiceWhatsAppMessage(
  invoice: Invoice,
  settings: WorkspaceSettings,
  overrides?: WhatsAppMessageOverrides
): string {
  const subtotal = invoice.subtotal ?? invoice.total;
  const discount = invoice.discount ?? 0;
  const tax = invoice.tax ?? 0;
  const taxRate = invoice.taxRate ?? settings.taxRate;
  const fxRate = invoice.exchangeRate && invoice.exchangeRate > 0 ? invoice.exchangeRate : 1;
  const isForeign = invoice.currency !== settings.baseCurrency;
  const includeSummary = overrides?.includeTotalsSummary !== false;

  const grandTotalText =
    overrides?.grandTotalText !== undefined
      ? overrides.grandTotalText.trim()
      : formatMoney(invoice.total, invoice.currency);

  const multiRemaining =
    overrides?.party && (overrides?.invoices || overrides?.vouchers)
      ? formatPartyMultiCurrencyRemainingSummary(
          overrides.party,
          overrides.invoices || [],
          overrides.vouchers || [],
          settings
        )
      : null;

  const direction: 'on_you' | 'for_you' | 'mixed' =
    overrides?.remainingDirection ??
    multiRemaining?.direction ??
    (overrides?.party && overrides.party.balance < 0 ? 'for_you' : 'on_you');
  const directionPhrase =
    direction === 'mixed'
      ? 'إجمالي باقي الحساب'
      : direction === 'for_you'
      ? 'إجمالي لكم'
      : 'إجمالي عليكم';

  const computedTotalRemaining =
    overrides?.totalRemainingDueText !== undefined
      ? overrides.totalRemainingDueText.trim()
      : multiRemaining
      ? multiRemaining.text
      : overrides?.party
      ? formatMoney(Math.abs(overrides.party.balance), settings.baseCurrency)
      : formatMoney(Math.max(0, invoice.remainingAmount), invoice.currency);

  const totalDueOnCustomerLine =
    includeSummary && computedTotalRemaining
      ? `*${directionPhrase}: ${computedTotalRemaining}*`
      : '';

  const itemsText = invoice.items
    .map((it, idx) => {
      const imeiPart =
        settings.showImeiOnInvoice !== false && it.imei ? ` [${it.imei}]` : '';
      const notePart = it.note?.trim() ? ` (${it.note.trim()})` : '';
      return `${idx + 1}. ${it.name}${imeiPart}${notePart} (${it.qty}×${formatMoney(it.unitPrice, invoice.currency)}=${formatMoney(it.total, invoice.currency)})`;
    })
    .join('\n');

  const rawTemplate = settings.whatsappInvoiceTemplate?.trim();
  const customTemplate =
    rawTemplate && !isLegacyVerboseInvoiceTemplate(rawTemplate) ? rawTemplate : '';
  const template = customTemplate || DEFAULT_WHATSAPP_INVOICE_TEMPLATE;

  let rendered = renderWhatsAppTemplate(template, {
    companyName: settings.companyName,
    docType: INVOICE_TYPE_LABELS[invoice.invoiceType],
    docNo: invoice.invoiceNo,
    date: invoice.date,
    partyName: invoice.partyName,
    paymentMethod: PAYMENT_METHOD_LABELS[invoice.paymentMethod],
    currencyInfo: isForeign
      ? `صرف: 1 ${invoice.currency} = ${fxRate} ${settings.baseCurrency}`
      : '',
    items: itemsText,
    subtotal: formatMoney(subtotal, invoice.currency),
    discountLine: discount > 0 ? `خصم: -${formatMoney(discount, invoice.currency)}` : '',
    taxLine:
      settings.showTaxOnInvoice !== false && tax > 0
        ? `ضريبة (${taxRate}%): ${formatMoney(tax, invoice.currency)}`
        : '',
    total: grandTotalText || formatMoney(invoice.total, invoice.currency),
    grandTotal: grandTotalText || formatMoney(invoice.total, invoice.currency),
    baseTotalLine: isForeign
      ? `المعادل (${settings.baseCurrency}): ${formatMoney(convertToBase(invoice.total, fxRate), settings.baseCurrency)}`
      : '',
    paid: formatMoney(invoice.paidAmount, invoice.currency),
    remainingLine:
      invoice.remainingAmount > 0
        ? `*المتبقي: ${formatMoney(invoice.remainingAmount, invoice.currency)}*`
        : '',
    remaining: formatMoney(invoice.remainingAmount, invoice.currency),
    totalRemainingOnCustomer: computedTotalRemaining,
    totalDueOnCustomerLine,
    notesLine: invoice.notes ? `ملاحظة: ${invoice.notes}` : '',
    footer: settings.invoiceFooterNote || '',
    companyPhone: settings.companyPhone || '',
  });

  if (includeSummary && customTemplate && !customTemplate.includes('{{totalDueOnCustomerLine}}')) {
    const extras: string[] = [];
    if (grandTotalText && !rendered.includes('الإجمالي')) {
      extras.push(`*الإجمالي: ${grandTotalText}*`);
    }
    if (
      computedTotalRemaining &&
      !rendered.includes('إجمالي عليكم') &&
      !rendered.includes('إجمالي لكم')
    ) {
      extras.push(`*${directionPhrase}: ${computedTotalRemaining}*`);
    }
    if (extras.length > 0) {
      rendered = `${rendered}\n${extras.join(' | ')}`;
    }
  }

  return rendered;
}

export function buildVoucherWhatsAppMessage(
  voucher: Voucher,
  settings: WorkspaceSettings,
  overrides?: WhatsAppMessageOverrides
): string {
  const includeSummary = overrides?.includeTotalsSummary !== false;
  const voucherDisplayAmount =
    typeof voucher.nativeAmount === 'number' && voucher.nativeAmount > 0
      ? voucher.nativeAmount
      : voucher.totalAmount;
  const grandTotalText =
    overrides?.grandTotalText !== undefined
      ? overrides.grandTotalText.trim()
      : formatMoney(voucherDisplayAmount, voucher.currency);

  const multiRemaining =
    overrides?.party && (overrides?.invoices || overrides?.vouchers)
      ? formatPartyMultiCurrencyRemainingSummary(
          overrides.party,
          overrides.invoices || [],
          overrides.vouchers || [],
          settings,
          voucher
        )
      : null;

  const direction: 'on_you' | 'for_you' | 'mixed' =
    overrides?.remainingDirection ??
    multiRemaining?.direction ??
    (overrides?.party && overrides.party.balance < 0 ? 'for_you' : 'on_you');
  const directionPhrase =
    direction === 'mixed'
      ? 'إجمالي باقي الحساب'
      : direction === 'for_you'
      ? 'إجمالي لكم'
      : 'إجمالي عليكم';

  const computedTotalRemaining =
    overrides?.totalRemainingDueText !== undefined
      ? overrides.totalRemainingDueText.trim()
      : multiRemaining
      ? multiRemaining.text
      : overrides?.party
      ? formatMoney(Math.abs(overrides.party.balance), settings.baseCurrency)
      : '';

  const totalDueOnCustomerLine =
    includeSummary && computedTotalRemaining
      ? `*${directionPhrase}: ${computedTotalRemaining}*`
      : '';

  const linesText = voucher.lines
    .map((l) => {
      const lineCur = l.currency || voucher.currency;
      const hasNative = typeof l.nativeAmount === 'number' && l.nativeAmount > 0;
      const side =
        l.debit > 0
          ? `مدين ${formatMoney(hasNative ? l.nativeAmount! : l.debit, lineCur)}`
          : `دائن ${formatMoney(hasNative ? l.nativeAmount! : l.credit, lineCur)}`;
      const accLabel =
        l.partyName &&
        !String(l.accountName || '').includes(l.partyName) &&
        (l.accountName === 'حساب مقابل' ||
          l.accountName === 'العملاء والذمم المدينة' ||
          l.accountName === 'الموردون والذمم الدائنة' ||
          l.accountCode === '1201' ||
          l.accountCode === '2101')
          ? `${l.accountName} (${l.partyName})`
          : l.accountName;
      return `${accLabel}: ${side}`;
    })
    .join(' | ');

  const rawTemplate = settings.whatsappVoucherTemplate?.trim();
  const customTemplate =
    rawTemplate && !isLegacyVerboseVoucherTemplate(rawTemplate) ? rawTemplate : '';
  const template = customTemplate || DEFAULT_WHATSAPP_VOUCHER_TEMPLATE;

  let rendered = renderWhatsAppTemplate(template, {
    companyName: settings.companyName,
    docType: VOUCHER_TYPE_LABELS[voucher.voucherType],
    docNo: voucher.voucherNo,
    date: voucher.date,
    partyLine: voucher.partyName ? `الطرف: ${voucher.partyName}` : '',
    partyName: voucher.partyName || '',
    cashbox: CASHBOX_LABELS[voucher.cashbox],
    amount: grandTotalText || formatMoney(voucher.totalAmount, voucher.currency),
    grandTotal: grandTotalText || formatMoney(voucher.totalAmount, voucher.currency),
    totalRemainingOnCustomer: computedTotalRemaining,
    totalDueOnCustomerLine,
    description: voucher.description,
    lines: linesText,
    companyPhone: settings.companyPhone || '',
  });

  if (includeSummary && customTemplate && !customTemplate.includes('{{totalDueOnCustomerLine}}')) {
    const extras: string[] = [];
    if (grandTotalText && !rendered.includes('المبلغ')) {
      extras.push(`*المبلغ: ${grandTotalText}*`);
    }
    if (
      computedTotalRemaining &&
      !rendered.includes('إجمالي عليكم') &&
      !rendered.includes('إجمالي لكم')
    ) {
      extras.push(`*${directionPhrase}: ${computedTotalRemaining}*`);
    }
    if (extras.length > 0) {
      rendered = `${rendered}\n${extras.join(' | ')}`;
    }
  }

  return rendered;
}

export interface MultiPartyVoucherRecipientTarget {
  party: Party | null;
  partyId?: string;
  partyName: string;
  partyPhone: string;
  scopedVoucher: Voucher;
}

/**
 * Splits a multi-party voucher into isolated per-customer voucher targets so every customer
 * receives their own dedicated WhatsApp notification containing ONLY their own lines,
 * their own amount, and their own remaining balance across all currencies.
 */
export function splitMultiPartyVoucherForWhatsApp(
  voucher: Voucher,
  parties: Party[],
  settings: WorkspaceSettings
): MultiPartyVoucherRecipientTarget[] {
  const baseCur: CurrencyCode = settings.baseCurrency || 'YER';
  const vLines = enrichVoucherLinesWithParties(voucher, parties);

  const findParty = (id?: string, name?: string): Party | null => {
    if (id) {
      const byId = parties.find((p) => p.id === id);
      if (byId) return byId;
    }
    if (name) {
      const norm = String(name).trim().toLowerCase();
      if (norm) {
        const byName = parties.find((p) => String(p.name || '').trim().toLowerCase() === norm);
        if (byName) return byName;
      }
    }
    return null;
  };

  interface PartyGroup {
    key: string;
    party: Party | null;
    partyId?: string;
    partyName: string;
    lines: Voucher['lines'];
  }

  const groups: PartyGroup[] = [];
  const groupByKey = new Map<string, PartyGroup>();

  for (let i = 0; i < vLines.length; i++) {
    const line = vLines[i];
    if (!line.partyId && !line.partyName) continue;

    const matched = findParty(line.partyId, line.partyName);
    const key =
      matched?.id ||
      line.partyId ||
      String(line.partyName || '')
        .trim()
        .toLowerCase();
    if (!key) continue;

    let grp = groupByKey.get(key);
    if (!grp) {
      grp = {
        key,
        party: matched,
        partyId: matched?.id || line.partyId,
        partyName: matched?.name || line.partyName || 'عميل',
        lines: [],
      };
      groupByKey.set(key, grp);
      groups.push(grp);
    }

    // For receipt/payment vouchers created in pairs (cashLine + counterLine), include the paired cashbox line
    if (voucher.voucherType === 'receipt' && i > 0) {
      const prevLine = vLines[i - 1];
      if (!prevLine.partyId && !prevLine.partyName && !grp.lines.includes(prevLine)) {
        grp.lines.push(prevLine);
      }
    }
    if (!grp.lines.includes(line)) {
      grp.lines.push(line);
    }
    if (voucher.voucherType === 'payment' && i + 1 < vLines.length) {
      const nextLine = vLines[i + 1];
      if (!nextLine.partyId && !nextLine.partyName && !grp.lines.includes(nextLine)) {
        grp.lines.push(nextLine);
      }
    }
  }

  // Fallback for single-party vouchers where party is only on top-level voucher
  if (groups.length <= 1) {
    if (groups.length === 1) {
      const g = groups[0];
      const partyLinesOnly = g.lines.filter(
        (l) =>
          (g.partyId && l.partyId === g.partyId) ||
          (l.partyName &&
            String(l.partyName).trim().toLowerCase() === g.partyName.trim().toLowerCase())
      );
      const distinctCurs = new Set<CurrencyCode>(
        partyLinesOnly.map((l) => l.currency || voucher.currency || baseCur)
      );
      const partyNativeSum = Number(
        partyLinesOnly
          .reduce(
            (s, l) =>
              s +
              (typeof l.nativeAmount === 'number' && l.nativeAmount > 0
                ? l.nativeAmount
                : (Number(l.debit) || 0) + (Number(l.credit) || 0)),
            0
          )
          .toFixed(2)
      );
      const partyBaseSum = Number(
        partyLinesOnly
          .reduce((s, l) => s + (Number(l.debit) || 0) + (Number(l.credit) || 0), 0)
          .toFixed(2)
      );
      const singleCur =
        distinctCurs.size === 1 ? Array.from(distinctCurs)[0] : voucher.currency || baseCur;
      const memos = partyLinesOnly
        .map((l) => (l.memo || '').trim())
        .filter((m) => Boolean(m) && !m.includes('متعدد (') && !m.includes('،'));
      const cleanDesc =
        voucher.description &&
        !voucher.description.includes('متعدد (') &&
        !voucher.description.includes('،')
          ? voucher.description
          : memos[0] || `${VOUCHER_TYPE_LABELS[voucher.voucherType]} — ${g.partyName}`;

      const scopedVoucher: Voucher = {
        ...voucher,
        partyId: g.partyId,
        partyName: g.partyName,
        partyPhone: g.party?.phone || voucher.partyPhone,
        currency: singleCur,
        nativeAmount:
          distinctCurs.size === 1 && partyNativeSum > 0
            ? partyNativeSum
            : voucher.nativeAmount || partyBaseSum || voucher.totalAmount,
        totalAmount: partyBaseSum > 0 ? partyBaseSum : voucher.totalAmount,
        description: cleanDesc,
        lines: g.lines.length > 0 ? g.lines : vLines,
      };
      return [
        {
          party: g.party,
          partyId: g.partyId,
          partyName: g.partyName,
          partyPhone: g.party?.phone || voucher.partyPhone || '',
          scopedVoucher,
        },
      ];
    }

    const topMatched = findParty(voucher.partyId, voucher.partyName);
    return [
      {
        party: topMatched,
        partyId: topMatched?.id || voucher.partyId,
        partyName: topMatched?.name || voucher.partyName || '',
        partyPhone: topMatched?.phone || voucher.partyPhone || '',
        scopedVoucher: { ...voucher, lines: vLines },
      },
    ];
  }

  // Multi-party voucher (2+ distinct customers/suppliers): build a personalized scopedVoucher for each customer!
  return groups.map((g) => {
    const partyLinesOnly = g.lines.filter(
      (l) =>
        (g.partyId && l.partyId === g.partyId) ||
        (l.partyName &&
          String(l.partyName).trim().toLowerCase() === g.partyName.trim().toLowerCase())
    );
    const distinctCurs = new Set<CurrencyCode>(
      partyLinesOnly.map((l) => l.currency || voucher.currency || baseCur)
    );
    const partyNativeSum = Number(
      partyLinesOnly
        .reduce(
          (s, l) =>
            s +
            (typeof l.nativeAmount === 'number' && l.nativeAmount > 0
              ? l.nativeAmount
              : (Number(l.debit) || 0) + (Number(l.credit) || 0)),
          0
        )
        .toFixed(2)
    );
    const partyBaseSum = Number(
      partyLinesOnly
        .reduce((s, l) => s + (Number(l.debit) || 0) + (Number(l.credit) || 0), 0)
        .toFixed(2)
    );
    const scopedCur: CurrencyCode =
      distinctCurs.size === 1 ? Array.from(distinctCurs)[0] : baseCur;
    const scopedNativeAmount =
      distinctCurs.size === 1 && partyNativeSum > 0 ? partyNativeSum : partyBaseSum;

    const memos = partyLinesOnly
      .map((l) => (l.memo || '').trim())
      .filter((m) => Boolean(m) && !m.includes('متعدد (') && !m.includes('،'));
    const scopedDescription =
      memos.length > 0
        ? memos.join(' — ')
        : `${VOUCHER_TYPE_LABELS[voucher.voucherType]} — ${g.partyName}`;

    const scopedVoucher: Voucher = {
      ...voucher,
      partyId: g.partyId,
      partyName: g.partyName,
      partyPhone: g.party?.phone || undefined,
      currency: scopedCur,
      nativeAmount: scopedNativeAmount,
      totalAmount: partyBaseSum > 0 ? partyBaseSum : scopedNativeAmount,
      description: scopedDescription,
      lines: g.lines,
    };

    return {
      party: g.party,
      partyId: g.partyId,
      partyName: g.partyName,
      partyPhone: g.party?.phone || '',
      scopedVoucher,
    };
  });
}

export function buildAccountTransferWhatsAppMessage(
  params: {
    voucherNo: string;
    date: string;
    fromLabel: string;
    toLabel: string;
    amount: number;
    currency: WorkspaceSettings['baseCurrency'];
    baseAmount?: number;
    fee?: number;
    description?: string;
    recordedBy?: string;
  },
  settings: WorkspaceSettings
): string {
  const isForeign = params.currency !== settings.baseCurrency && (params.baseAmount || 0) > 0;
  const extras = [
    isForeign && params.baseAmount
      ? `معادل: ${formatMoney(params.baseAmount, settings.baseCurrency)}`
      : '',
    params.fee && params.fee > 0
      ? `عمولة: ${formatMoney(params.fee, params.currency)}`
      : '',
  ].filter(Boolean);
  const lines = [
    `*تحويل #${params.voucherNo}* | ${params.date} | ${settings.companyName}`,
    `من: *${params.fromLabel}* ← إلى: *${params.toLabel}*`,
    `المبلغ: *${formatMoney(params.amount, params.currency)}*${extras.length ? ` (${extras.join(' | ')})` : ''}`,
    ...(params.description?.trim() ? [params.description.trim()] : []),
  ];
  return lines.join('\n');
}

export function buildRepairWhatsAppMessage(
  repair: RepairCard,
  settings: WorkspaceSettings,
  overrides?: WhatsAppMessageOverrides
): string {
  const repairCurrency = repair.currency || settings.baseCurrency;
  const includeSummary = overrides?.includeTotalsSummary !== false;
  const grandTotalText =
    overrides?.grandTotalText !== undefined && overrides.grandTotalText.trim()
      ? overrides.grandTotalText.trim()
      : formatMoney(repair.totalCost, repairCurrency);

  const direction: 'on_you' | 'for_you' =
    overrides?.remainingDirection ??
    (overrides?.party && overrides.party.balance < 0 ? 'for_you' : 'on_you');
  const directionPhrase =
    direction === 'for_you' ? 'إجمالي لكم' : 'إجمالي عليكم';

  const computedTotalRemaining =
    overrides?.totalRemainingDueText !== undefined
      ? overrides.totalRemainingDueText.trim()
      : overrides?.party
      ? formatMoney(Math.abs(overrides.party.balance), settings.baseCurrency)
      : formatMoney(Math.max(0, repair.remainingAmount), repairCurrency);

  if (repair.status === 'ready') {
    const lines: string[] = [
      `*${settings.companyName}* | صيانة #${repair.ticketNo} ✅`,
      `أخي *${repair.customerName}*، جهازك (${repair.deviceModel}) *جاهز للاستلام*.`,
      `الإجمالي: *${grandTotalText}* | مدفوع: ${formatMoney(repair.advancePaid, repairCurrency)} | المتبقي: *${formatMoney(repair.remainingAmount, repairCurrency)}* | كفالة: ${repair.warrantyDays} يوم`,
      ...(includeSummary && computedTotalRemaining
        ? [`*${directionPhrase}: ${computedTotalRemaining}*`]
        : []),
    ];
    return lines.join('\n');
  }

  if (repair.status === 'unrepairable') {
    const reasonText =
      (repair.technicalDiagnosis || '').trim() ||
      (repair.notes || '').trim() ||
      'تعذر الإصلاح';
    const lines: string[] = [
      `*${settings.companyName}* | صيانة #${repair.ticketNo} ❌`,
      `أخي *${repair.customerName}*، تعذر إصلاح (${repair.deviceModel}): ${reasonText}. يرجى الاستلام.`,
      ...(repair.advancePaid > 0
        ? [`المدفوع مسبقاً: ${formatMoney(repair.advancePaid, repairCurrency)}`]
        : []),
    ];
    return lines.join('\n');
  }

  const lines: string[] = [
    `*${settings.companyName}* | صيانة #${repair.ticketNo}`,
    `أخي *${repair.customerName}*، حالة (${repair.deviceModel}): *${REPAIR_STATUS_LABELS[repair.status]}*`,
    `الإجمالي: *${grandTotalText}* | المتبقي: ${formatMoney(repair.remainingAmount, repairCurrency)}${
      repair.expectedDeliveryDate ? ` | تسليم: ${repair.expectedDeliveryDate}` : ''
    }`,
    ...(includeSummary && computedTotalRemaining
      ? [`*${directionPhrase}: ${computedTotalRemaining}*`]
      : []),
  ];
  return lines.join('\n');
}

export const COLLECTION_WALLET_NUMBER = '771418679';
export const COLLECTION_WALLET_LABEL = 'جيب / جوالي / ون كاش / فلوسك';

export interface PartyDebtAgingInfo {
  lastInvoiceDate: string | null;
  daysSinceLastInvoice: number | null;
  lastInvoiceLine: string;
  lastPaymentDate: string | null;
  paymentDelayDays: number | null;
  paymentDelayLine: string;
}

function parseIsoDayUtcMs(iso?: string): number | null {
  const clean = String(iso || '').trim().slice(0, 10);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(clean);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (!y || mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return Date.UTC(y, mo - 1, d);
}

function daysBetweenIsoDates(fromISO: string, toISO: string): number {
  const fromMs = parseIsoDayUtcMs(fromISO);
  const toMs = parseIsoDayUtcMs(toISO);
  if (fromMs === null || toMs === null) return 0;
  return Math.max(0, Math.floor((toMs - fromMs) / 86_400_000));
}

export function formatArabicDaysDuration(days: number): string {
  const n = Math.max(0, Math.floor(days));
  if (n === 0) return 'اليوم';
  if (n === 1) return 'يوم واحد';
  if (n === 2) return 'يومين';
  if (n >= 3 && n <= 10) return `${n} أيام`;
  return `${n} يوماً`;
}

/**
 * Computes how many days have elapsed since the customer's last invoice
 * and how many days payment has been delayed, using posted sales invoices & receipt vouchers.
 */
export function computePartyDebtAging(
  party?: Party | null,
  invoices?: Invoice[],
  vouchers?: Voucher[],
  referenceDateISO: string = realTodayISO()
): PartyDebtAgingInfo {
  const empty: PartyDebtAgingInfo = {
    lastInvoiceDate: null,
    daysSinceLastInvoice: null,
    lastInvoiceLine: '',
    lastPaymentDate: null,
    paymentDelayDays: null,
    paymentDelayLine: '',
  };
  if (!party) return empty;

  const normPartyName = String(party.name || '').trim().toLowerCase();
  const matchesParty = (id?: string, name?: string): boolean => {
    if (id && id === party.id) return true;
    if (normPartyName && name && String(name).trim().toLowerCase() === normPartyName) return true;
    return false;
  };

  let lastInvoiceDate: string | null = null;
  let oldestUnpaidInvoiceDate: string | null = null;
  let lastPaymentDate: string | null = null;

  if (Array.isArray(invoices)) {
    for (const inv of invoices) {
      if (inv.status === 'cancelled' || inv.invoiceType !== 'sale') continue;
      if (!matchesParty(inv.partyId, inv.partyName)) continue;
      const d = String(inv.date || '').slice(0, 10);
      if (parseIsoDayUtcMs(d) === null) continue;

      if (!lastInvoiceDate || d > lastInvoiceDate) {
        lastInvoiceDate = d;
      }
      if ((Number(inv.remainingAmount) || 0) > 0.009) {
        if (!oldestUnpaidInvoiceDate || d < oldestUnpaidInvoiceDate) {
          oldestUnpaidInvoiceDate = d;
        }
      }
      if ((Number(inv.paidAmount) || 0) > 0.009) {
        if (!lastPaymentDate || d > lastPaymentDate) {
          lastPaymentDate = d;
        }
      }
    }
  }

  if (Array.isArray(vouchers)) {
    for (const v of vouchers) {
      if (v.status === 'reversed' || v.voucherType !== 'receipt') continue;
      const topMatch = matchesParty(v.partyId, v.partyName);
      const lineMatch = Array.isArray(v.lines)
        ? v.lines.some((l) => matchesParty(l.partyId, l.partyName) && (Number(l.credit) || 0) > 0)
        : false;
      if (!topMatch && !lineMatch) continue;
      const d = String(v.date || '').slice(0, 10);
      if (parseIsoDayUtcMs(d) === null) continue;
      if (!lastPaymentDate || d > lastPaymentDate) {
        lastPaymentDate = d;
      }
    }
  }

  const daysSinceLastInvoice = lastInvoiceDate
    ? daysBetweenIsoDates(lastInvoiceDate, referenceDateISO)
    : null;

  const lastInvoiceLine =
    lastInvoiceDate && daysSinceLastInvoice !== null
      ? daysSinceLastInvoice === 0
        ? `آخر فاتورة لكم كانت اليوم (${lastInvoiceDate})`
        : `مضى على آخر فاتورة لكم: *${formatArabicDaysDuration(daysSinceLastInvoice)}* (بتاريخ ${lastInvoiceDate})`
      : '';

  let paymentDelayDays: number | null = null;
  let paymentDelayLine = '';

  const daysSinceLastPayment = lastPaymentDate
    ? daysBetweenIsoDates(lastPaymentDate, referenceDateISO)
    : null;
  const daysSinceOldestUnpaid = oldestUnpaidInvoiceDate
    ? daysBetweenIsoDates(oldestUnpaidInvoiceDate, referenceDateISO)
    : null;
  const reminderDate = String(party.nextReminderDate || '').slice(0, 10);
  const daysPastReminder =
    reminderDate && reminderDate < referenceDateISO
      ? daysBetweenIsoDates(reminderDate, referenceDateISO)
      : null;

  if (daysSinceLastPayment !== null && daysSinceLastPayment > 0) {
    paymentDelayDays = daysSinceLastPayment;
    paymentDelayLine = `مدة تأخر السداد: *${formatArabicDaysDuration(daysSinceLastPayment)}* (منذ آخر سداد بتاريخ ${lastPaymentDate})`;
  } else if (daysSinceOldestUnpaid !== null && daysSinceOldestUnpaid > 0) {
    paymentDelayDays = daysSinceOldestUnpaid;
    paymentDelayLine = `مدة تأخر السداد: *${formatArabicDaysDuration(daysSinceOldestUnpaid)}* (منذ الفاتورة الآجلة بتاريخ ${oldestUnpaidInvoiceDate})`;
  } else if (daysSinceLastInvoice !== null && daysSinceLastInvoice > 0) {
    paymentDelayDays = daysSinceLastInvoice;
    paymentDelayLine = `مدة تأخر السداد: *${formatArabicDaysDuration(daysSinceLastInvoice)}* (لم يُسجّل سداد منذ آخر فاتورة)`;
  } else if (daysPastReminder !== null && daysPastReminder > 0) {
    paymentDelayDays = daysPastReminder;
    paymentDelayLine = `مدة تأخر السداد: *${formatArabicDaysDuration(daysPastReminder)}* (عن موعد المتابعة ${reminderDate})`;
  } else if (party.createdAt) {
    const createdDate = String(party.createdAt).slice(0, 10);
    const daysSinceCreated = daysBetweenIsoDates(createdDate, referenceDateISO);
    if (daysSinceCreated > 0) {
      paymentDelayDays = daysSinceCreated;
      paymentDelayLine = `مدة تأخر السداد: *${formatArabicDaysDuration(daysSinceCreated)}* (منذ قيد الرصيد بتاريخ ${createdDate})`;
    }
  }

  return {
    lastInvoiceDate,
    daysSinceLastInvoice,
    lastInvoiceLine,
    lastPaymentDate,
    paymentDelayDays,
    paymentDelayLine,
  };
}

export const DEFAULT_WHATSAPP_DEBT_REMINDER_TEMPLATE = `أخي *{{customerName}}*، عليكم *{{balance}}*
نرجو السداد ({{companyName}} | تحويل: {{walletNumber}})
{{dueDateLine}}
{{noteLine}}`;

export const WHATSAPP_DEBT_REMINDER_WITH_AMOUNT_TEMPLATE = DEFAULT_WHATSAPP_DEBT_REMINDER_TEMPLATE;

export function isLegacyNoAmountDebtTemplate(stored?: string): boolean {
  const clean = (stored || '').trim();
  if (!clean) return true;
  if (
    clean.includes('في أقرب وقت يناسبكم') ||
    clean.includes('نود تذكيركم بمراجعة حسابكم لدى') ||
    clean.includes('يرجى سرعة سداد ما عليكم لتستمر خدمتنا معكم') ||
    clean.includes('نهاية سنة وتصفية وعلينا التزامات') ||
    clean.includes('جزاكم الله خير الجزاء')
  ) {
    return true;
  }
  if (
    clean.includes('تصفية ما عليكم وذلك لنهاية السنة والتصفية') &&
    !clean.includes(COLLECTION_WALLET_NUMBER)
  ) {
    return true;
  }
  if (
    clean.includes('تذكير من {{companyName}} بمراجعة وسداد ما عليكم.') &&
    !clean.includes(COLLECTION_WALLET_NUMBER)
  ) {
    return true;
  }
  return false;
}

function formatSummariesAsUnmixedDebtText(
  summaries: CurrencyBalanceSummary[] | undefined,
  party: Party,
  baseCurrency: CurrencyCode
): string {
  if (summaries && summaries.length > 0) {
    const positives = summaries.filter((s) => Number(s.closingBalance) > 0.009);
    if (positives.length > 0) {
      return positives.map((s) => formatMoney(s.closingBalance, s.currency)).join(' + ');
    }
    const nonZero = summaries.filter((s) => Math.abs(Number(s.closingBalance)) > 0.009);
    if (nonZero.length > 0) {
      return nonZero
        .map(
          (s) =>
            `${formatMoney(Math.abs(s.closingBalance), s.currency)} (${
              s.closingBalance > 0 ? 'عليه' : 'له'
            })`
        )
        .join(' + ');
    }
    return formatMoney(0, baseCurrency);
  }
  return formatMoney(Math.max(0, party.balance), baseCurrency);
}

export function buildCustomerDebtReminderMessage(
  party: Party,
  settings: WorkspaceSettings,
  overrideTemplate?: string,
  options?: {
    invoices?: Invoice[];
    vouchers?: Voucher[];
    parties?: Party[];
    currencySummaries?: CurrencyBalanceSummary[];
  }
): string {
  let amount = '';
  let yerVal = 0;
  let sarVal = 0;
  let usdVal = 0;

  if (options?.currencySummaries && options.currencySummaries.length > 0) {
    amount = formatSummariesAsUnmixedDebtText(
      options.currencySummaries,
      party,
      settings.baseCurrency
    );
    yerVal = options.currencySummaries.find((s) => s.currency === 'YER')?.closingBalance || 0;
    sarVal = options.currencySummaries.find((s) => s.currency === 'SAR')?.closingBalance || 0;
    usdVal = options.currencySummaries.find((s) => s.currency === 'USD')?.closingBalance || 0;
  } else if (options?.invoices && options?.vouchers) {
    const summary = formatPartyMultiCurrencyRemainingSummary(
      party,
      options.invoices,
      options.vouchers,
      settings,
      undefined,
      options.parties || [party]
    );
    amount = formatSummariesAsUnmixedDebtText(
      summary.currencySummaries,
      party,
      settings.baseCurrency
    );
    yerVal = summary.currencySummaries.find((s) => s.currency === 'YER')?.closingBalance || 0;
    sarVal = summary.currencySummaries.find((s) => s.currency === 'SAR')?.closingBalance || 0;
    usdVal = summary.currencySummaries.find((s) => s.currency === 'USD')?.closingBalance || 0;
  } else {
    amount = formatMoney(Math.max(0, party.balance), settings.baseCurrency);
    if (settings.baseCurrency === 'SAR') sarVal = Math.max(0, party.balance);
    else if (settings.baseCurrency === 'USD') usdVal = Math.max(0, party.balance);
    else yerVal = Math.max(0, party.balance);
  }

  const rawStored = (settings.whatsappDebtReminderTemplate || '').trim();
  const isLegacyStored = isLegacyNoAmountDebtTemplate(rawStored);
  const template =
    overrideTemplate && overrideTemplate.trim()
      ? overrideTemplate
      : !isLegacyStored
      ? rawStored
      : DEFAULT_WHATSAPP_DEBT_REMINDER_TEMPLATE;

  const aging = computePartyDebtAging(party, options?.invoices, options?.vouchers);

  return renderWhatsAppTemplate(template, {
    customerName: party.name,
    balance: amount,
    grandTotal: amount,
    totalRemainingOnCustomer: amount,
    yerBalance: formatMoney(yerVal, 'YER'),
    sarBalance: formatMoney(sarVal, 'SAR'),
    usdBalance: formatMoney(usdVal, 'USD'),
    lastInvoiceDate: aging.lastInvoiceDate || '',
    lastInvoiceDays:
      aging.daysSinceLastInvoice !== null ? formatArabicDaysDuration(aging.daysSinceLastInvoice) : '',
    lastInvoiceLine: aging.lastInvoiceLine,
    paymentDelayDays:
      aging.paymentDelayDays !== null ? formatArabicDaysDuration(aging.paymentDelayDays) : '',
    paymentDelayLine: aging.paymentDelayLine,
    walletNumber: COLLECTION_WALLET_NUMBER,
    companyName: settings.companyName,
    dueDate: party.nextReminderDate || '',
    dueDateLine: party.nextReminderDate
      ? `موعد السداد / المتابعة: ${party.nextReminderDate}`
      : '',
    note: party.debtReminderNote || '',
    noteLine: party.debtReminderNote ? `ملاحظة: ${party.debtReminderNote}` : '',
    companyPhone: settings.companyPhone || '',
  });
}

export function buildStaffDebtAlertMessage(
  debtors: Party[],
  settings: WorkspaceSettings,
  singleCustomer?: Party,
  options?: {
    getPartySummaries?: (p: Party) => CurrencyBalanceSummary[];
    invoices?: Invoice[];
    vouchers?: Voucher[];
    parties?: Party[];
  }
): string {
  const resolveSummaries = (p: Party): CurrencyBalanceSummary[] | undefined => {
    if (options?.getPartySummaries) return options.getPartySummaries(p);
    if (options?.invoices && options?.vouchers) {
      return formatPartyMultiCurrencyRemainingSummary(
        p,
        options.invoices,
        options.vouchers,
        settings,
        undefined,
        options.parties || debtors
      ).currencySummaries;
    }
    return undefined;
  };

  if (singleCustomer) {
    const freq = singleCustomer.debtReminderFrequency || 'none';
    const balanceLabel = formatSummariesAsUnmixedDebtText(
      resolveSummaries(singleCustomer),
      singleCustomer,
      settings.baseCurrency
    );
    const lines: string[] = [
      `*تحصيل دين — ${settings.companyName}*`,
      `العميل: *${singleCustomer.name}*${singleCustomer.phone ? ` (${singleCustomer.phone})` : ''}`,
      `المستحق: *${balanceLabel}* | ${DEBT_FREQUENCY_LABELS[freq]}${
        singleCustomer.nextReminderDate ? ` | متابعة: ${singleCustomer.nextReminderDate}` : ''
      }`,
      ...(singleCustomer.debtReminderNote ? [`ملاحظة: ${singleCustomer.debtReminderNote}`] : []),
    ];
    return lines.join('\n');
  }

  const totalsByCurrency: Record<CurrencyCode, number> = { YER: 0, SAR: 0, USD: 0 };
  let usedUnmixedSummaries = false;
  const rows = debtors.slice(0, 25).map((p, idx) => {
    const phonePart = p.phone ? ` (${p.phone})` : '';
    const summaries = resolveSummaries(p);
    if (summaries && summaries.length > 0) {
      usedUnmixedSummaries = true;
      for (const s of summaries) {
        if (s.closingBalance > 0.009) {
          totalsByCurrency[s.currency] = Number(
            ((totalsByCurrency[s.currency] || 0) + s.closingBalance).toFixed(2)
          );
        }
      }
    }
    const label = formatSummariesAsUnmixedDebtText(summaries, p, settings.baseCurrency);
    return `${idx + 1}. ${p.name}${phonePart} — *${label}*`;
  });

  if (usedUnmixedSummaries && debtors.length > 25) {
    for (const p of debtors.slice(25)) {
      const summaries = resolveSummaries(p);
      if (summaries) {
        for (const s of summaries) {
          if (s.closingBalance > 0.009) {
            totalsByCurrency[s.currency] = Number(
              ((totalsByCurrency[s.currency] || 0) + s.closingBalance).toFixed(2)
            );
          }
        }
      }
    }
  }

  const totalDebtText = usedUnmixedSummaries
    ? SUPPORTED_CURRENCIES.filter((cur) => totalsByCurrency[cur] > 0.009)
        .map((cur) => formatMoney(totalsByCurrency[cur], cur))
        .join(' + ') || formatMoney(0, settings.baseCurrency)
    : formatMoney(
        debtors.reduce((s, p) => s + Math.max(0, p.balance), 0),
        settings.baseCurrency
      );

  const lines: string[] = [
    `*ذمم التحصيل (${debtors.length}) — ${settings.companyName}*`,
    `الإجمالي: *${totalDebtText}*`,
    ...rows,
    ...(debtors.length > 25 ? [`... و ${debtors.length - 25} آخرين`] : []),
  ];
  return lines.join('\n');
}

/**
 * Builds the complete daily report of ALL customers with their balances (per currency without mixing)
 * and their phone numbers, formatted for daily dispatch to Omar (777853253).
 */
export function buildAllCustomersBalancesAndPhonesReportMessage(params: {
  parties: Party[];
  getPartySummaries?: (p: Party) => CurrencyBalanceSummary[];
  settings: WorkspaceSettings;
  includeZeroBalance?: boolean;
  recipientName?: string;
  recipientPhone?: string;
  dateISO?: string;
}): string {
  const {
    parties,
    getPartySummaries,
    settings,
    includeZeroBalance = true,
    recipientName = OMAR_DAILY_REPORT_NAME,
    recipientPhone = OMAR_DAILY_REPORT_PHONE,
    dateISO = realTodayISO(),
  } = params;

  const baseCur: CurrencyCode = settings.baseCurrency || 'YER';
  const allCustomers = parties.filter((p) => p.partyType !== 'supplier');

  const totalsByCurrency: Record<CurrencyCode, number> = {
    YER: 0,
    SAR: 0,
    USD: 0,
  };

  interface EnrichedCustomerRow {
    party: Party;
    phoneText: string;
    balanceParts: string[];
    hasAnyBalance: boolean;
    sortWeight: number;
  }

  const enriched: EnrichedCustomerRow[] = [];

  for (const p of allCustomers) {
    const summaries = getPartySummaries ? getPartySummaries(p) : [];
    const nonZeroSummaries = summaries.filter((s) => Math.abs(s.closingBalance) > 0.009);
    const balanceParts: string[] = [];
    let hasAnyBalance = false;
    let sortWeight = Math.abs(p.balance || 0);

    if (nonZeroSummaries.length > 0) {
      hasAnyBalance = true;
      for (const s of nonZeroSummaries) {
        const rawClosing = Number(s?.closingBalance);
        const amt = Number((Number.isFinite(rawClosing) ? rawClosing : 0).toFixed(2));
        if (amt > 0) {
          totalsByCurrency[s.currency] = Number(((totalsByCurrency[s.currency] || 0) + amt).toFixed(2));
          balanceParts.push(`${formatMoney(amt, s.currency)} (عليه)`);
        } else {
          balanceParts.push(`${formatMoney(Math.abs(amt), s.currency)} (له)`);
        }
      }
    } else if (Math.abs(p.balance || 0) > 0.009) {
      hasAnyBalance = true;
      const amt = Number((p.balance || 0).toFixed(2));
      if (amt > 0) {
        totalsByCurrency[baseCur] = Number((totalsByCurrency[baseCur] + amt).toFixed(2));
        balanceParts.push(`${formatMoney(amt, baseCur)} (عليه)`);
      } else {
        balanceParts.push(`${formatMoney(Math.abs(amt), baseCur)} (له)`);
      }
    } else {
      sortWeight = 0;
      balanceParts.push(`0 ${baseCur} (مسدد)`);
    }

    if (!includeZeroBalance && !hasAnyBalance) {
      continue;
    }

    const rawPhone = (p.phone || '').trim();
    const phoneText = rawPhone || 'بدون رقم';

    enriched.push({
      party: p,
      phoneText,
      balanceParts,
      hasAnyBalance,
      sortWeight,
    });
  }

  enriched.sort((a, b) => {
    if (a.hasAnyBalance !== b.hasAnyBalance) return a.hasAnyBalance ? -1 : 1;
    if (b.sortWeight !== a.sortWeight) return b.sortWeight - a.sortWeight;
    return a.party.name.localeCompare(b.party.name, 'ar');
  });

  const debtorsCount = enriched.filter((r) => r.hasAnyBalance).length;
  const activeTotalsLines = SUPPORTED_CURRENCIES.filter((cur) => totalsByCurrency[cur] > 0).map(
    (cur) => `• إجمالي (${cur}): *${formatMoney(totalsByCurrency[cur], cur)}*`
  );

  const customerLines =
    enriched.length > 0
      ? enriched.map(
          (row, idx) =>
            `${idx + 1}. *${row.party.name}* (${row.phoneText}) — *${row.balanceParts.join(' | ')}*`
        )
      : ['لا يوجد عملاء مسجلون حالياً.'];

  const lines: string[] = [
    `*كشف العملاء (${enriched.length} | مديونون: ${debtorsCount})* | ${dateISO} | ${settings.companyName}`,
    ...(activeTotalsLines.length > 0
      ? [activeTotalsLines.join(' | ')]
      : [`إجمالي الأرصدة: *${formatMoney(0, baseCur)}*`]),
    ...customerLines,
  ];

  return lines.join('\n');
}

/**
 * Splits a long multi-customer WhatsApp report cleanly on line boundaries
 * so even hundreds of customers are delivered completely without truncation.
 */
export function splitLongWhatsAppReportIntoChunks(fullText: string, maxChars = 3600): string[] {
  const clean = (fullText || '').trim();
  if (!clean) return [];
  if (clean.length <= maxChars) return [clean];

  const lines = clean.split('\n');
  const rawChunks: string[] = [];
  let current = '';

  for (const line of lines) {
    const candidate = current ? `${current}\n${line}` : line;
    if (candidate.length > maxChars && current) {
      rawChunks.push(current);
      current = line;
    } else {
      current = candidate;
    }
  }
  if (current) rawChunks.push(current);

  if (rawChunks.length <= 1) return rawChunks;
  return rawChunks.map(
    (chunk, idx) => `*[جزء ${idx + 1} من ${rawChunks.length}]*\n${chunk}`
  );
}

export function buildAppDownloadShareMessage(
  platform: 'apk' | 'exe' | 'both' | 'debt_collector',
  settings: WorkspaceSettings,
  currentOrigin: string
): string {
  const version = resolveLatestAppVersion(settings.appVersion);
  if (platform === 'debt_collector') {
    const cleanOrigin = (currentOrigin || '').replace(/\/+$/, '');
    const collectorUrl = `${cleanOrigin}/?app=debt-collector&autosync=1&locked=1`;
    return [
      `*${settings.companyName}* — تحصيل الديون v${version}`,
      `رابط التطبيق: ${collectorUrl}`,
      ...(settings.companyPhone ? [`للتواصل: ${settings.companyPhone}`] : []),
    ].join('\n');
  }

  const lines: string[] = [`*${settings.companyName}* — تحميل التطبيق v${version}`];
  if (platform === 'apk' || platform === 'both') {
    lines.push(`أندرويد: ${settings.apkDownloadUrl?.trim() || currentOrigin}`);
  }
  if (platform === 'exe' || platform === 'both') {
    lines.push(`ويندوز: ${settings.exeDownloadUrl?.trim() || currentOrigin}`);
  }
  lines.push(`المباشر: ${currentOrigin}`);
  return lines.join('\n');
}
