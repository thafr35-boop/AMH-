import {
  buildSmsUrl,
  DEFAULT_COUNTRY_CODE,
  normalizeWhatsAppPhone,
  openInstalledWhatsAppApp,
  openWhatsAppDirectChat,
  toAsciiDigitsAndCleanPhone,
} from './whatsapp';
import { suppressBeforeUnloadTemporarily } from './navigationSafety';
import { Party } from '../types/amh';

export interface NativeContactsBridgeApi {
  hasPermission?: () => boolean;
  requestPermission?: () => boolean;
  getAllContactsJson?: () => string;
  searchContacts?: (query: string) => string;
  pickContact?: () => string | null;
}

export interface NativeVoiceBridgeApi {
  isAvailable?: () => boolean;
  startListening?: (lang?: string) => boolean;
}

export interface NativeSmsBridgeExtras {
  openWhatsAppDirect?: (phone: string, message: string, preferredPackage: string) => boolean;
  callPhoneDirect?: (phone: string) => boolean;
  openSmsDirect?: (phone: string, message: string) => boolean;
}

export interface PhoneContactEntry {
  name: string;
  phone: string;
  normalizedDigits: string;
  source: 'native' | 'browser' | 'vcf';
}

export interface UnifiedVoiceContactMatch {
  id: string;
  name: string;
  phone: string;
  normalizedPhone: string;
  source: 'erp' | 'phone';
  sourceLabel: string;
  party?: Party;
  score: number;
}

export type VoiceCommandIntent =
  | 'call'
  | 'whatsapp'
  | 'sms'
  | 'balance'
  | 'summary'
  | 'unknown';

export type VoiceSummaryKind =
  | 'debts'
  | 'cashboxes'
  | 'top_debtors'
  | 'today_sales'
  | 'overview';

export interface ParsedMobileVoiceCommand {
  rawText: string;
  normalizedText: string;
  intent: VoiceCommandIntent;
  recipientQuery: string;
  altRecipientQuery?: string;
  spokenPhone?: string;
  messageText: string;
  wantsReminderTemplate: boolean;
  summaryKind?: VoiceSummaryKind;
}

const VCF_CACHE_KEY = 'amh_imported_vcf_contacts_v2';
const LEGACY_VCF_CACHE_KEY = 'amh_imported_vcf_contacts_v1';

let cachedContacts: PhoneContactEntry[] | null = null;
let cachedContactsTimestamp = 0;
const CONTACTS_CACHE_TTL_MS = 60_000;

export function getNativeContactsBridge(): NativeContactsBridgeApi | undefined {
  if (typeof window === 'undefined') return undefined;
  return (window as Window & { AMHNativeContacts?: NativeContactsBridgeApi }).AMHNativeContacts;
}

export function getNativeVoiceBridge(): NativeVoiceBridgeApi | undefined {
  if (typeof window === 'undefined') return undefined;
  return (window as Window & { AMHNativeVoice?: NativeVoiceBridgeApi }).AMHNativeVoice;
}

function getNativeSmsBridge(): NativeSmsBridgeExtras | undefined {
  if (typeof window === 'undefined') return undefined;
  return (window as Window & { AMHNativeSms?: NativeSmsBridgeExtras }).AMHNativeSms;
}

/**
 * Normalizes Arabic text for fast tolerant matching across dialect & speech-recognition variations.
 */
export function normalizeArabicForMatch(input: string): string {
  return toAsciiDigitsAndCleanPhone(input)
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '') // diacritics & tatweel
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/[ىئ]/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/[^\u0600-\u06FFa-z0-9\s+:]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function readCachedVcfContacts(): PhoneContactEntry[] {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return [];
  const raw = localStorage.getItem(VCF_CACHE_KEY) || localStorage.getItem(LEGACY_VCF_CACHE_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out: PhoneContactEntry[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const phone = String((item as { phone?: unknown }).phone || '').trim();
      const digits = toAsciiDigitsAndCleanPhone(phone).replace(/\D/g, '');
      if (digits.length < 5) continue;
      const name = String((item as { name?: unknown }).name || phone).trim();
      out.push({ name: name || phone, phone, normalizedDigits: digits, source: 'vcf' });
    }
    return out;
  } catch {
    return [];
  }
}

export function hasNativeContactsPermission(): boolean {
  const bridge = getNativeContactsBridge();
  if (!bridge || typeof bridge.hasPermission !== 'function') return false;
  try {
    return Boolean(bridge.hasPermission());
  } catch {
    return false;
  }
}

export function requestNativeContactsPermission(): boolean {
  const bridge = getNativeContactsBridge();
  if (!bridge || typeof bridge.requestPermission !== 'function') return false;
  try {
    return Boolean(bridge.requestPermission());
  } catch {
    return false;
  }
}

export function invalidatePhoneContactsCache(): void {
  cachedContacts = null;
  cachedContactsTimestamp = 0;
}

/**
 * Loads phone contacts from the Android native bridge (cached in-memory for instant voice commands)
 * plus any locally imported VCF contacts as fallback.
 */
export function loadPhoneContacts(forceRefresh = false): PhoneContactEntry[] {
  if (
    !forceRefresh &&
    cachedContacts &&
    Date.now() - cachedContactsTimestamp < CONTACTS_CACHE_TTL_MS
  ) {
    return cachedContacts;
  }

  const out: PhoneContactEntry[] = [];
  const seen = new Set<string>();

  const pushEntry = (name: string, phone: string, source: 'native' | 'browser' | 'vcf') => {
    const cleanPhone = String(phone || '').trim();
    const digits = toAsciiDigitsAndCleanPhone(cleanPhone).replace(/\D/g, '');
    if (digits.length < 5) return;
    const cleanName = String(name || cleanPhone).trim() || cleanPhone;
    const tail = digits.length > 9 ? digits.slice(-9) : digits;
    const key = `${normalizeArabicForMatch(cleanName)}|${tail}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ name: cleanName, phone: cleanPhone, normalizedDigits: digits, source });
  };

  const bridge = getNativeContactsBridge();
  if (bridge && typeof bridge.getAllContactsJson === 'function') {
    try {
      const jsonStr = bridge.getAllContactsJson();
      const parsed = JSON.parse(jsonStr || '[]');
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (item && typeof item === 'object') {
            pushEntry(
              String((item as { name?: unknown }).name || ''),
              String((item as { phone?: unknown }).phone || ''),
              'native'
            );
          }
        }
      }
    } catch {
      // Fall back to VCF cache safely
    }
  }

  for (const vcf of readCachedVcfContacts()) {
    pushEntry(vcf.name, vcf.phone, 'vcf');
  }

  cachedContacts = out;
  cachedContactsTimestamp = Date.now();
  return out;
}

export async function pickContactsViaBrowserApi(): Promise<PhoneContactEntry[]> {
  if (typeof navigator === 'undefined') return [];
  const nav = navigator as Navigator & {
    contacts?: {
      select?: (
        props: Array<'name' | 'tel'>,
        opts?: { multiple?: boolean }
      ) => Promise<Array<{ name?: string[]; tel?: string[] }>>;
    };
  };
  if (!nav.contacts || typeof nav.contacts.select !== 'function') return [];
  try {
    const rows = await nav.contacts.select(['name', 'tel'], { multiple: true });
    const out: PhoneContactEntry[] = [];
    for (const row of rows || []) {
      const name = String(row?.name?.[0] || '').trim();
      const tel = String(row?.tel?.[0] || '').trim();
      const digits = toAsciiDigitsAndCleanPhone(tel).replace(/\D/g, '');
      if (digits.length >= 5) {
        out.push({ name: name || tel, phone: tel, normalizedDigits: digits, source: 'browser' });
      }
    }
    if (out.length > 0) {
      const existing = loadPhoneContacts(false);
      cachedContacts = [...out, ...existing];
      cachedContactsTimestamp = Date.now();
    }
    return out;
  } catch {
    return [];
  }
}

function scoreNameMatch(candidateName: string, query: string): number {
  const cNorm = normalizeArabicForMatch(candidateName);
  const qNorm = normalizeArabicForMatch(query);
  if (!cNorm || !qNorm) return 0;

  if (cNorm === qNorm) return 1000;
  if (cNorm.startsWith(qNorm)) return 900 - Math.min(80, cNorm.length - qNorm.length);
  if (cNorm.includes(qNorm)) return 820 - Math.min(60, cNorm.indexOf(qNorm));

  const cTokens = cNorm.split(' ').filter(Boolean);
  const qTokens = qNorm.split(' ').filter((t) => t.length >= 2);
  if (qTokens.length === 0) return 0;

  let exactTokens = 0;
  let partialTokens = 0;
  let prefixBoost = 0;

  for (let qi = 0; qi < qTokens.length; qi++) {
    const qt = qTokens[qi];
    if (cTokens.includes(qt)) {
      exactTokens += 1;
      if (qi === 0 && cTokens[0] === qt) prefixBoost += 40;
    } else if (
      cTokens.some(
        (ct) =>
          ct.startsWith(qt) ||
          qt.startsWith(ct) ||
          (ct.length >= 3 && qt.length >= 3 && (ct.includes(qt) || qt.includes(ct)))
      )
    ) {
      partialTokens += 1;
    }
  }

  if (exactTokens === qTokens.length) {
    return 780 + prefixBoost - Math.min(40, Math.abs(cTokens.length - qTokens.length) * 6);
  }
  const matched = exactTokens + partialTokens;
  if (matched === qTokens.length) {
    return 660 + exactTokens * 30 + prefixBoost;
  }
  if (qTokens.length >= 2 && matched >= Math.ceil(qTokens.length * 0.6)) {
    return 440 + exactTokens * 65 + partialTokens * 25 + prefixBoost;
  }
  if (qTokens.length === 1 && partialTokens === 1) {
    return 380;
  }
  return 0;
}

function phoneTail(rawDigits: string): string {
  return rawDigits.length > 9 ? rawDigits.slice(-9) : rawDigits;
}

/**
 * Matches a spoken recipient name or digits against both ERP parties and phone Contacts.
 * Deduplicates by phone tail while prioritizing ERP records when both exist.
 */
export function matchPartiesAndContacts(
  recipientQuery: string,
  parties: Party[],
  phoneContacts: PhoneContactEntry[],
  countryCode = DEFAULT_COUNTRY_CODE,
  altRecipientQuery?: string,
  maxResults = 12
): UnifiedVoiceContactMatch[] {
  const queries = [recipientQuery, altRecipientQuery]
    .map((q) => String(q || '').trim())
    .filter((q, idx, arr) => q.length > 0 && arr.indexOf(q) === idx);
  if (queries.length === 0) return [];

  const qDigits = toAsciiDigitsAndCleanPhone(recipientQuery).replace(/\D/g, '');
  const results: UnifiedVoiceContactMatch[] = [];
  const seenPhoneTails = new Set<string>();
  const seenErpIds = new Set<string>();

  const bestScore = (name: string, phone: string): number => {
    let top = 0;
    for (const q of queries) {
      const s = scoreNameMatch(name, q);
      if (s > top) top = s;
    }
    if (qDigits.length >= 5) {
      const pDigits = toAsciiDigitsAndCleanPhone(phone).replace(/\D/g, '');
      if (pDigits.includes(qDigits)) {
        top = Math.max(top, 920);
      }
    }
    return top;
  };

  for (const party of parties) {
    if (!party) continue;
    const score = bestScore(party.name, party.phone || '');
    if (score >= 380) {
      const normPhone = normalizeWhatsAppPhone(party.phone || '', countryCode);
      const rawDigits = toAsciiDigitsAndCleanPhone(party.phone || '').replace(/\D/g, '');
      if (rawDigits.length >= 6) {
        seenPhoneTails.add(phoneTail(rawDigits));
      }
      seenErpIds.add(party.id);
      results.push({
        id: `erp:${party.id}`,
        name: party.name,
        phone: party.phone || '',
        normalizedPhone: normPhone,
        source: 'erp',
        sourceLabel: party.partyType === 'supplier' ? 'مورد بالنظام' : 'عميل بالنظام',
        party,
        score: score + 25, // slight preference for ERP records on exact tie
      });
    }
  }

  for (let i = 0; i < phoneContacts.length; i++) {
    const c = phoneContacts[i];
    const score = bestScore(c.name, c.phone);
    if (score >= 380) {
      const tail = phoneTail(c.normalizedDigits);
      if (seenPhoneTails.has(tail)) continue;
      seenPhoneTails.add(tail);
      const normPhone = normalizeWhatsAppPhone(c.phone, countryCode);
      results.push({
        id: `phone:${tail}:${i}`,
        name: c.name,
        phone: c.phone,
        normalizedPhone: normPhone,
        source: 'phone',
        sourceLabel: c.source === 'vcf' ? 'جهة اتصال مستوردة' : 'جهة اتصال الهاتف',
        score,
      });
    }
  }

  // Also search Android native contact provider directly if cache was empty/stale and query looks textual
  if (results.length < 3) {
    const nativeBridge = getNativeContactsBridge();
    if (nativeBridge && typeof nativeBridge.searchContacts === 'function' && hasNativeContactsPermission()) {
      for (const q of queries) {
        try {
          const rawJson = nativeBridge.searchContacts(q);
          const arr = JSON.parse(rawJson || '[]');
          if (Array.isArray(arr)) {
            for (let i = 0; i < arr.length; i++) {
              const row = arr[i];
              const name = String(row?.name || '').trim();
              const phone = String(row?.phone || '').trim();
              const digits = toAsciiDigitsAndCleanPhone(phone).replace(/\D/g, '');
              if (digits.length < 5) continue;
              const tail = phoneTail(digits);
              if (seenPhoneTails.has(tail)) continue;
              const score = bestScore(name, phone);
              if (score >= 380) {
                seenPhoneTails.add(tail);
                results.push({
                  id: `native:${tail}:${i}`,
                  name: name || phone,
                  phone,
                  normalizedPhone: normalizeWhatsAppPhone(phone, countryCode),
                  source: 'phone',
                  sourceLabel: 'جهة اتصال الهاتف',
                  score,
                });
              }
            }
          }
        } catch {
          // ignore bridge search error
        }
      }
    }
  }

  results.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.name.localeCompare(b.name, 'ar');
  });

  return results.slice(0, maxResults);
}

function stripLeadingPreposition(raw: string): { primary: string; alt?: string } {
  let text = raw
    .replace(/^(?:الى|إلى|على|علي|مع|عند|حق|العميل|المورد|الاخ|الأخ|الاستاذ|الأستاذ|الشيخ|السيد|الرقم)\s+/g, '')
    .trim();

  // Remove repeated polite markers or filler words
  text = text
    .replace(/^(?:من فضلك|لو سمحت|يا محاسب|محاسب)\s+/g, '')
    .replace(/\s+(?:مباشره|مباشرة|فورا|الآن|الان|لو سمحت|من فضلك|بسرعه|بسرعة)$/g, '')
    .trim();

  if (text.startsWith('ل ') || text.startsWith('ب ')) {
    return { primary: text.slice(2).trim() };
  }
  if (text.startsWith('ل') && text.length >= 4) {
    // e.g. "لاحمد شمهان" -> primary "احمد شمهان", alt "لاحمد شمهان" (protects names like لطفي/لؤي)
    return { primary: text.slice(1).trim(), alt: text };
  }
  if (text.startsWith('ب') && text.length >= 4) {
    return { primary: text.slice(1).trim(), alt: text };
  }
  return { primary: text };
}

function extractRecipientAndMessage(afterCommand: string): {
  recipientRaw: string;
  messageText: string;
  wantsReminderTemplate: boolean;
} {
  let working = afterCommand.trim();
  let messageText = '';
  let wantsReminderTemplate = false;

  // Explicit message delimiters commonly spoken in Arabic
  const msgDelimiters = [
    /\s+(?:وقول\s*له|وقوله|وقله|وقول\s*لها|وقولها|قول\s*له|قوله|قله|قل\s*له|واكتب\s*له|اكتب\s*له|واخبره|اخبره|وبلغه|بلغه|تقول|بنص|محتواها|مضمونها|نصها|الرساله|الرسالة)\s+/i,
    /\s*[:：]\s*/,
  ];
  for (const rx of msgDelimiters) {
    const match = working.match(rx);
    if (match && typeof match.index === 'number') {
      messageText = working.slice(match.index + match[0].length).trim();
      working = working.slice(0, match.index).trim();
      break;
    }
  }

  // Reminder keyword check
  const reminderRx = /(?:^|\s)(?:تذكير|تذكيره|بحسابه|حسابه|بدينه|دينه|برصيده|رصيده|بالرصيد|بالمبلغ|المتبقي|كشف\s*حساب|مطالبه|مطالبة)(?=\s|$)/i;
  if (reminderRx.test(working)) {
    wantsReminderTemplate = true;
    working = working.replace(reminderRx, ' ').replace(/\s+/g, ' ').trim();
  }
  if (messageText && /^(?:تذكير|تذكيره|بحسابه|بدينه|برصيده|بالدين|بالحساب)/i.test(messageText)) {
    wantsReminderTemplate = true;
  }

  // Remove trailing channel tokens if spoken after recipient name (e.g. "ارسل رساله لاحمد شمهان واتساب")
  working = working
    .replace(/\s+(?:عبر\s+واتساب|عبر\s+الواتساب|عبر\s+واتس|في\s+الواتساب|في\s+واتساب|بالواتساب|بالواتس|واتساب|واتس\s*اب|واتس|sms|اس\s*ام\s*اس|نصيه|نصية)\s*$/i, '')
    .trim();

  // Handle "رساله لاحمد شمهان السلام عليكم" when no explicit "قول له" marker was used
  if (!messageText) {
    const greetingSplit = working.match(/\s+((?:السلام\s+عليكم|سلام\s+عليكم|مرحبا|هلا|اهلا|صباح\s+الخير|مساء\s+الخير|حياك|يا\s+غالي|كيف\s+حالك|عزيزي|اخي)\b.*)$/i);
    if (greetingSplit && typeof greetingSplit.index === 'number') {
      messageText = greetingSplit[1].trim();
      working = working.slice(0, greetingSplit.index).trim();
    }
  }

  return {
    recipientRaw: working.trim(),
    messageText: messageText.trim(),
    wantsReminderTemplate,
  };
}

/**
 * Parses Arabic natural-language voice commands into instant offline phone/ERP actions.
 */
export function parseMobileVoiceCommand(rawText: string): ParsedMobileVoiceCommand {
  const cleaned = toAsciiDigitsAndCleanPhone(rawText).replace(/\s+/g, ' ').trim();
  const normalized = normalizeArabicForMatch(cleaned);
  if (!normalized) {
    return {
      rawText: cleaned,
      normalizedText: '',
      intent: 'unknown',
      recipientQuery: '',
      messageText: '',
      wantsReminderTemplate: false,
    };
  }

  // Strip polite opening phrases
  const core = normalized
    .replace(/^(?:يا\s+محاسب|المحاسب\s+الذكي|من\s+فضلك|لو\s+سمحت|ابي|اريد|اشتي|ممكن|تقدر|قم\s+ب|اعمل)\s+/g, '')
    .trim();

  // Check if user mentioned a phone number directly anywhere in the command
  const inlineDigitsMatch = cleaned.replace(/[\s\-()]/g, '').match(/\+?\d{7,15}/);
  const spokenPhone = inlineDigitsMatch ? inlineDigitsMatch[0] : undefined;

  // 1) WHATSAPP intent (checked before generic SMS so "سوي رساله واتساب" maps to WhatsApp!)
  const hasWhatsAppKeyword = /(?:^|\s)(?:واتساب|الواتساب|واتس\s*اب|الواتس\s*اب|واتس|الواتس|whatsapp|wa)(?=\s|$)/i.test(core);
  if (hasWhatsAppKeyword) {
    let rest = core
      .replace(/^(?:سوي|اعمل|ارسل|ارسال|ابعث|ابعت|اكتب|جهز|افتح|راسل|كلم|تواصل|دردش)\s+/g, '')
      .replace(/^(?:محادثه|شات|رساله|تذكير|مسج)\s+/g, '')
      .replace(/\s*(?:عبر|في|على|من|ب|بال)?\s*(?:الواتس\s*اب|واتس\s*اب|الواتساب|واتساب|الواتس|واتس|whatsapp|wa)\s*/gi, ' ')
      .replace(/^(?:رساله|محادثه|شات|تذكير|مسج)\s+/g, '')
      .replace(/\s+/g, ' ')
      .trim();

    const { recipientRaw, messageText, wantsReminderTemplate } = extractRecipientAndMessage(rest);
    const { primary, alt } = stripLeadingPreposition(recipientRaw);
    return {
      rawText: cleaned,
      normalizedText: normalized,
      intent: 'whatsapp',
      recipientQuery: primary,
      altRecipientQuery: alt,
      spokenPhone,
      messageText,
      wantsReminderTemplate,
    };
  }

  // 2) CALL intent
  const callMatch = core.match(
    /^(?:اتصل|اتصال|دق|رن|كلم|مكالمه|اجري\s+مكالمه|سوي\s+مكالمه|سوي\s+اتصال|اعمل\s+مكالمه|call)\s*(.*)$/i
  );
  if (callMatch) {
    const rest = (callMatch[1] || '').trim();
    const { primary, alt } = stripLeadingPreposition(rest);
    return {
      rawText: cleaned,
      normalizedText: normalized,
      intent: 'call',
      recipientQuery: primary,
      altRecipientQuery: alt,
      spokenPhone,
      messageText: '',
      wantsReminderTemplate: false,
    };
  }

  // 3) SMS intent
  const smsMatch = core.match(
    /^(?:(?:سوي|اعمل|ارسل|ارسال|ابعث|ابعت|اكتب|جهز|افتح)\s+(?:لي\s+)?(?:رساله|مسج|sms|اس\s*ام\s*اس)(?:\s+(?:نصيه|عاديه|sms))?|(?:رساله|مسج|sms|اس\s*ام\s*اس)(?:\s+(?:نصيه|عاديه))?)\s*(.*)$/i
  );
  if (smsMatch) {
    const rest = (smsMatch[1] || '').trim();
    const { recipientRaw, messageText, wantsReminderTemplate } = extractRecipientAndMessage(rest);
    const { primary, alt } = stripLeadingPreposition(recipientRaw);
    return {
      rawText: cleaned,
      normalizedText: normalized,
      intent: 'sms',
      recipientQuery: primary,
      altRecipientQuery: alt,
      spokenPhone,
      messageText,
      wantsReminderTemplate,
    };
  }

  // 4) READ-ONLY SUMMARY intents (offline ERP totals)
  if (/(?:اجمالي|مجموع|كل|كم)\s*(?:ال)?ديون|الديون\s*المستحقه|كم\s*لنا\s*في\s*السوق/i.test(core)) {
    return {
      rawText: cleaned,
      normalizedText: normalized,
      intent: 'summary',
      summaryKind: 'debts',
      recipientQuery: '',
      messageText: '',
      wantsReminderTemplate: false,
    };
  }
  if (/(?:الصناديق|الصندوق|الكاش|المحافظ|الخزينه|رصيد\s*الصندوق|كم\s*بالصندوق|كم\s*في\s*الصندوق)/i.test(core)) {
    return {
      rawText: cleaned,
      normalizedText: normalized,
      intent: 'summary',
      summaryKind: 'cashboxes',
      recipientQuery: '',
      messageText: '',
      wantsReminderTemplate: false,
    };
  }
  if (/(?:اكثر|اكبر|اعلى)\s*(?:عميل|مديون|دين|مبلغ|حساب|عملاء)/i.test(core)) {
    return {
      rawText: cleaned,
      normalizedText: normalized,
      intent: 'summary',
      summaryKind: 'top_debtors',
      recipientQuery: '',
      messageText: '',
      wantsReminderTemplate: false,
    };
  }
  if (/(?:مبيعات\s*اليوم|بيع\s*اليوم|حركه\s*اليوم|فواتير\s*اليوم|تحصيل\s*اليوم)/i.test(core)) {
    return {
      rawText: cleaned,
      normalizedText: normalized,
      intent: 'summary',
      summaryKind: 'today_sales',
      recipientQuery: '',
      messageText: '',
      wantsReminderTemplate: false,
    };
  }
  if (/^(?:ملخص|تقرير|الوضع\s*المالي|الحاله\s*الماليه|نظره\s*عامه)$/i.test(core)) {
    return {
      rawText: cleaned,
      normalizedText: normalized,
      intent: 'summary',
      summaryKind: 'overview',
      recipientQuery: '',
      messageText: '',
      wantsReminderTemplate: false,
    };
  }

  // 5) BALANCE / STATEMENT lookup
  const balanceMatch = core.match(
    /^(?:كم\s+(?:رصيد|دين|مديونيه|عليه|علي|له|عند|حساب)|كشف\s*حساب|كشف|رصيد|مديونيه|حساب|ابحث\s*عن|دور\s*على|معلومات)\s*(.*)$/i
  );
  if (balanceMatch) {
    const rest = (balanceMatch[1] || '').trim();
    const { primary, alt } = stripLeadingPreposition(rest);
    return {
      rawText: cleaned,
      normalizedText: normalized,
      intent: 'balance',
      recipientQuery: primary,
      altRecipientQuery: alt,
      spokenPhone,
      messageText: '',
      wantsReminderTemplate: false,
    };
  }

  // Fallback: treat bare name as balance/contact lookup so saying just "احمد شمهان" works too!
  const { primary, alt } = stripLeadingPreposition(core);
  return {
    rawText: cleaned,
    normalizedText: normalized,
    intent: spokenPhone ? 'call' : 'unknown',
    recipientQuery: primary,
    altRecipientQuery: alt,
    spokenPhone,
    messageText: '',
    wantsReminderTemplate: false,
  };
}

/**
 * Initiates a direct phone call immediately on Android APK (ACTION_CALL if granted, else dialer),
 * or falls back to native `tel:` link in browsers.
 */
export function executePhoneCall(
  phone: string,
  countryCode = DEFAULT_COUNTRY_CODE
): boolean {
  const raw = toAsciiDigitsAndCleanPhone(phone).trim();
  if (!raw) return false;
  const normalized = normalizeWhatsAppPhone(raw, countryCode);
  const digits = raw.replace(/\D/g, '');
  const dialNumber = normalized ? `+${normalized}` : digits.length >= 3 ? (raw.startsWith('+') ? `+${digits}` : digits) : '';
  if (!dialNumber) return false;

  const bridge = getNativeSmsBridge();
  if (bridge && typeof bridge.callPhoneDirect === 'function') {
    try {
      if (bridge.callPhoneDirect(dialNumber)) return true;
    } catch {
      // Fall through to tel: scheme
    }
  }

  suppressBeforeUnloadTemporarily(3000);
  try {
    const link = document.createElement('a');
    link.href = `tel:${dialNumber}`;
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    return true;
  } catch {
    try {
      window.location.href = `tel:${dialNumber}`;
      return true;
    } catch {
      return false;
    }
  }
}

/**
 * Opens the SMS app directly with recipient phone & prefilled message body (works 100% offline).
 */
export function executePhoneSms(
  phone: string,
  message: string,
  countryCode = DEFAULT_COUNTRY_CODE
): boolean {
  const raw = toAsciiDigitsAndCleanPhone(phone).trim();
  if (!raw) return false;
  const normalized = normalizeWhatsAppPhone(raw, countryCode);
  const digits = raw.replace(/\D/g, '');
  const target = normalized ? `+${normalized}` : digits.length >= 3 ? digits : '';
  if (!target) return false;

  const bridge = getNativeSmsBridge();
  if (bridge && typeof bridge.openSmsDirect === 'function') {
    try {
      if (bridge.openSmsDirect(target, message || '')) return true;
    } catch {
      // Fall through to sms: URL scheme
    }
  }

  suppressBeforeUnloadTemporarily(3000);
  const url = buildSmsUrl(target, message || '', countryCode);
  try {
    const link = document.createElement('a');
    link.href = url;
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    return true;
  } catch {
    try {
      window.location.href = url;
      return true;
    } catch {
      return false;
    }
  }
}

/**
 * Opens WhatsApp / WhatsApp Business chat directly (instant, zero-network native Intent path).
 */
export function executePhoneWhatsApp(
  phone: string,
  message: string,
  countryCode = DEFAULT_COUNTRY_CODE,
  preferredApp: 'whatsapp' | 'whatsapp_business' = 'whatsapp'
): boolean {
  const normalized = normalizeWhatsAppPhone(phone, countryCode);
  if (!normalized && !String(phone || '').replace(/\D/g, '')) return false;
  const text = String(message || '').trim();
  if (text) {
    openInstalledWhatsAppApp(phone, text, countryCode, preferredApp);
    return true;
  }
  return openWhatsAppDirectChat(phone, countryCode, preferredApp);
}
