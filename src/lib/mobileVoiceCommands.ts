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
  hasOnDeviceEngine?: () => boolean;
  hasMicPermission?: () => boolean;
  requestMicPermission?: () => boolean;
  openOfflineVoiceSettings?: () => boolean;
  stopListening?: () => void;
  startOfflineListening?: (lang?: string) => boolean;
  startListening?: (lang?: string, preferOffline?: boolean) => boolean;
}

export interface NativeSchedulerBridgeApi {
  scheduleMessage?: (
    id: string,
    channel: string,
    phone: string,
    recipientName: string,
    message: string,
    triggerAtMs: number,
    simSlot: string
  ) => boolean;
  cancelMessage?: (id: string) => boolean;
  getScheduledMessagesJson?: () => string;
  clearCompletedMessages?: () => void;
  canScheduleExact?: () => boolean;
  openExactAlarmSettings?: () => boolean;
}

export type ScheduledMessageChannel = 'sms' | 'whatsapp' | 'whatsapp_business';
export type ScheduledMessageStatus = 'pending' | 'sent' | 'notified' | 'failed';

export interface ScheduledMobileMessage {
  id: string;
  channel: ScheduledMessageChannel;
  phone: string;
  recipientName: string;
  message: string;
  triggerAtMs: number;
  simSlot?: string;
  status: ScheduledMessageStatus;
  createdAtMs: number;
  completedAtMs?: number;
  error?: string;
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
  | 'suppliers'
  | 'cashboxes'
  | 'top_debtors'
  | 'today_sales'
  | 'today_expenses'
  | 'latest_activity'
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
  scheduledAtMs?: number;
  scheduleLabel?: string;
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

export function getNativeSchedulerBridge(): NativeSchedulerBridgeApi | undefined {
  if (typeof window === 'undefined') return undefined;
  return (window as Window & { AMHNativeScheduler?: NativeSchedulerBridgeApi }).AMHNativeScheduler;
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

function arabicPhoneticSkeleton(word: string): string {
  return word
    .replace(/[سشص]/g, 'S')
    .replace(/[حخه]/g, 'H')
    .replace(/[تطد]/g, 'T')
    .replace(/[ذزظض]/g, 'Z')
    .replace(/[قغك]/g, 'K');
}

function isEditDistanceAtMostOne(a: string, b: string): boolean {
  if (a === b) return true;
  const la = a.length;
  const lb = b.length;
  if (Math.min(la, lb) >= 4 && arabicPhoneticSkeleton(a) === arabicPhoneticSkeleton(b)) {
    return true;
  }
  if (Math.abs(la - lb) > 1 || Math.min(la, lb) < 4) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < la && j < lb) {
    if (a[i] === b[j]) {
      i += 1;
      j += 1;
    } else {
      edits += 1;
      if (edits > 1) return false;
      if (la > lb) i += 1;
      else if (lb > la) j += 1;
      else {
        i += 1;
        j += 1;
      }
    }
  }
  if (i < la || j < lb) edits += 1;
  return edits <= 1;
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
  let fuzzyTokens = 0;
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
    } else if (cTokens.some((ct) => isEditDistanceAtMostOne(ct, qt))) {
      fuzzyTokens += 1;
    }
  }

  if (exactTokens === qTokens.length) {
    return 780 + prefixBoost - Math.min(40, Math.abs(cTokens.length - qTokens.length) * 6);
  }
  const matched = exactTokens + partialTokens + fuzzyTokens;
  if (matched === qTokens.length) {
    return 640 + exactTokens * 35 + partialTokens * 20 + prefixBoost;
  }
  if (qTokens.length >= 2 && matched >= Math.ceil(qTokens.length * 0.6)) {
    return 430 + exactTokens * 65 + partialTokens * 25 + fuzzyTokens * 15 + prefixBoost;
  }
  if (qTokens.length === 1 && (partialTokens === 1 || fuzzyTokens === 1)) {
    return partialTokens === 1 ? 390 : 380;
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
    if (!party || (party as { isDeleted?: boolean }).isDeleted === true) continue;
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
    .replace(/^(?:الى|إلى|الي|على|علي|مع|عند|حق|العميل|المورد|الاخ|الأخ|الاستاذ|الأستاذ|الشيخ|السيد|الرقم)\s+/g, '')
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
    /\s+(?:وقول\s*له|وقوله|وقله|وقول\s*لها|وقولها|قول\s*له|قوله|قله|قل\s*له|واكتب\s*له|اكتب\s*له|واخبره|اخبره|وبلغه|بلغه|تقول|بنص|محتواها|مضمونها|نصها)\s+/i,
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
function formatDurationArabic(ms: number): string {
  const totalSec = Math.max(0, Math.round(ms / 1000));
  if (totalSec < 60) return `بعد ${totalSec} ثانية`;
  const totalMin = Math.round(totalSec / 60);
  if (totalMin === 1) return 'بعد دقيقة';
  if (totalMin === 2) return 'بعد دقيقتين';
  if (totalMin < 60) return `بعد ${totalMin} دقيقة`;
  const hours = Math.floor(totalMin / 60);
  const remMin = totalMin % 60;
  const hLabel = hours === 1 ? 'ساعة' : hours === 2 ? 'ساعتين' : `${hours} ساعات`;
  if (remMin === 0) return `بعد ${hLabel}`;
  return `بعد ${hLabel} و${remMin} دقيقة`;
}

/**
 * Extracts natural Arabic scheduling expressions (e.g. "بعد ساعة", "بعد نص ساعة", "بعد 15 دقيقة",
 * "بكرة الساعة 9 الصبح") and returns the cleaned remaining command text.
 */
function normalizeArabicDurationWords(input: string): string {
  const numMap: Array<[RegExp, string]> = [
    [/(?:^|(?<=\s))خمس[ه]?\s+و\s*اربعين(?=\s|$)/g, '45'],
    [/(?:^|(?<=\s))خمس[ه]?\s+و\s*عشرين(?=\s|$)/g, '25'],
    [/(?:^|(?<=\s))خمس[ه]?\s+و\s*ثلاثين(?=\s|$)/g, '35'],
    [/(?:^|(?<=\s))(?:خمسطعش|خمس[ه]?\s*عشر)(?=\s|$)/g, '15'],
    [/(?:^|(?<=\s))اربعين(?=\s|$)/g, '40'],
    [/(?:^|(?<=\s))ثلاثين(?=\s|$)/g, '30'],
    [/(?:^|(?<=\s))عشرين(?=\s|$)/g, '20'],
    [/(?:^|(?<=\s))عشر[ه]?(?=\s|$)/g, '10'],
    [/(?:^|(?<=\s))تسع[ه]?(?=\s|$)/g, '9'],
    [/(?:^|(?<=\s))ثمان(?:يه)?(?=\s|$)/g, '8'],
    [/(?:^|(?<=\s))سبع[ه]?(?=\s|$)/g, '7'],
    [/(?:^|(?<=\s))ست[ه]?(?=\s|$)/g, '6'],
    [/(?:^|(?<=\s))خمس[ه]?(?=\s|$)/g, '5'],
    [/(?:^|(?<=\s))اربع[ه]?(?=\s|$)/g, '4'],
    [/(?:^|(?<=\s))ثلاث[ه]?(?=\s|$)/g, '3'],
  ];
  return input
    .replace(/(?:^|\s)اليوم\s+(?=(?:الساعه|ساعه)\s)/g, ' ')
    .replace(/((?:بعد|الساعه|ساعه)\s+)([^\n,،:]{1,28})/g, (_m, prefix: string, rest: string) => {
      let out = rest;
      for (const [rx, val] of numMap) {
        out = out.replace(rx, val);
      }
      return `${prefix}${out}`;
    });
}

function extractScheduleTime(text: string): {
  cleanedText: string;
  scheduledAtMs?: number;
  scheduleLabel?: string;
} {
  const now = Date.now();
  let working = normalizeArabicDurationWords(text.trim());

  const applyMatch = (match: RegExpMatchArray, msOffset: number, customLabel?: string) => {
    const cleaned = working
      .replace(match[0], ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const targetMs = now + msOffset;
    return {
      cleanedText: cleaned,
      scheduledAtMs: targetMs,
      scheduleLabel: customLabel || formatDurationArabic(msOffset),
    };
  };

  // Compound hours + half/quarter ("بعد ساعه ونص", "بعد ساعتين ونص", "بعد 2 ساعه وربع")
  const compoundHours = working.match(
    /(?:^|\s)بعد\s+(ساعتين|ساعه|(\d{1,2})\s*ساعات?)\s+و\s*(نصف|نص|ربع|ثلث|(\d{1,2})\s*(?:دقيقه|دقايق|دقائق)?)(?=\s|$)/i
  );
  if (compoundHours) {
    const baseToken = compoundHours[1];
    const baseHours = baseToken === 'ساعتين' ? 2 : compoundHours[2] ? parseInt(compoundHours[2], 10) : 1;
    const extraToken = compoundHours[3];
    let extraMin = 0;
    if (extraToken === 'نصف' || extraToken === 'نص') extraMin = 30;
    else if (extraToken === 'ربع') extraMin = 15;
    else if (extraToken === 'ثلث') extraMin = 20;
    else if (compoundHours[4]) extraMin = parseInt(compoundHours[4], 10);
    const offsetMs = (baseHours * 60 + extraMin) * 60_000;
    return applyMatch(compoundHours, offsetMs);
  }

  // Fractional hours ("بعد نص ساعه", "بعد نصف ساعه", "بعد ربع ساعه", "بعد ثلث ساعه")
  const fracHour = working.match(/(?:^|\s)بعد\s+(نصف|نص|ربع|ثلث)\s*ساعه(?=\s|$)/i);
  if (fracHour) {
    const mins = fracHour[1] === 'ربع' ? 15 : fracHour[1] === 'ثلث' ? 20 : 30;
    return applyMatch(fracHour, mins * 60_000, `بعد ${mins} دقيقة`);
  }

  // Whole hours ("بعد ساعه", "بعد ساعتين", "بعد 3 ساعات", "بعد 1 ساعه")
  const wholeHours = working.match(/(?:^|\s)بعد\s+(ساعتين|ساعه|(\d{1,2})\s*(?:ساعات|ساعه))(?=\s|$)/i);
  if (wholeHours) {
    const h =
      wholeHours[1] === 'ساعتين'
        ? 2
        : wholeHours[2]
        ? Math.min(72, Math.max(1, parseInt(wholeHours[2], 10)))
        : 1;
    return applyMatch(wholeHours, h * 3_600_000);
  }

  // Minutes ("بعد دقيقه", "بعد دقيقتين", "بعد 10 دقائق", "بعد 45 دقيقه")
  const minsMatch = working.match(
    /(?:^|\s)بعد\s+(دقيقتين|دقيقه|(\d{1,3})\s*(?:دقايق|دقائق|دقيقه))(?=\s|$)/i
  );
  if (minsMatch) {
    const m =
      minsMatch[1] === 'دقيقتين'
        ? 2
        : minsMatch[2]
        ? Math.min(1440, Math.max(1, parseInt(minsMatch[2], 10)))
        : 1;
    return applyMatch(minsMatch, m * 60_000);
  }

  // Seconds ("بعد 30 ثانيه", "بعد 10 ثواني")
  const secsMatch = working.match(/(?:^|\s)بعد\s+(ثانيتين|ثانيه|(\d{1,3})\s*(?:ثواني|ثانيه))(?=\s|$)/i);
  if (secsMatch) {
    const s =
      secsMatch[1] === 'ثانيتين'
        ? 2
        : secsMatch[2]
        ? Math.min(3600, Math.max(5, parseInt(secsMatch[2], 10)))
        : 10;
    return applyMatch(secsMatch, s * 1000);
  }

  // Tomorrow / Next day ("بكره الساعه 9 الصبح", "غدا الساعه 5 مساء", "بكره", "بعد يوم")
  const hasTomorrow = /(?:^|\s)(بكره|بكرا|غدا|بعد\s+يوم|بعد\s+يومين)(?=\s|$)/i.exec(working);
  const clockMatch = working.match(
    /(?:^|\s)(?:الساعه|ساعه)\s+(\d{1,2})(?:\s*[:و]\s*(نصف|نص|ربع|(\d{1,2})))?(?:\s+(الصبح|صباحا|الصباح|الظهر|ظهرا|العصر|عصرا|المغرب|مغرب|مساء|المساء|الليل|ليلا))?(?=\s|$)/i
  );

  if (hasTomorrow || clockMatch) {
    const target = new Date(now);
    let daysAdd = 0;
    if (hasTomorrow) {
      daysAdd = hasTomorrow[1].includes('يومين') ? 2 : 1;
      target.setDate(target.getDate() + daysAdd);
    }

    if (clockMatch) {
      let hr = parseInt(clockMatch[1], 10);
      let mn = 0;
      const mnTok = clockMatch[2];
      if (mnTok === 'نصف' || mnTok === 'نص') mn = 30;
      else if (mnTok === 'ربع') mn = 15;
      else if (clockMatch[3]) mn = Math.min(59, parseInt(clockMatch[3], 10));

      const period = clockMatch[4] || '';
      if (/العصر|عصرا|المغرب|مغرب|مساء|المساء|الليل|ليلا/i.test(period) && hr < 12) {
        hr += 12;
      } else if (/الظهر|ظهرا/i.test(period) && hr < 11) {
        hr += 12;
      } else if (/الصبح|صباحا|الصباح/i.test(period) && hr === 12) {
        hr = 0;
      }
      hr = Math.min(23, Math.max(0, hr));
      target.setHours(hr, mn, 0, 0);
      if (!hasTomorrow && target.getTime() <= now + 30_000) {
        target.setDate(target.getDate() + 1);
      }
    } else {
      target.setHours(9, 0, 0, 0);
    }

    let cleaned = working;
    if (hasTomorrow) cleaned = cleaned.replace(hasTomorrow[0], ' ');
    if (clockMatch) cleaned = cleaned.replace(clockMatch[0], ' ');
    cleaned = cleaned.replace(/\s+/g, ' ').trim();

    return {
      cleanedText: cleaned,
      scheduledAtMs: target.getTime(),
      scheduleLabel: formatScheduleDateTime(target.getTime()),
    };
  }

  return { cleanedText: working };
}

/**
 * Parses Arabic natural-language voice commands into instant offline phone/ERP actions
 * or scheduled future SMS/WhatsApp deliveries.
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
  const baseCore = normalized
    .replace(/^(?:يا\s+محاسب|المحاسب\s+الذكي|من\s+فضلك|لو\s+سمحت|ابي|اريد\s+ان|اريد|اشتي|ممكن|تقدر|قم\s+ب|اعمل|جدول|جدوله|ذكرني\s+ان)\s+/g, '')
    .trim();

  // Extract schedule time expression early so it never pollutes recipient name or message body
  const scheduleInfo = extractScheduleTime(baseCore);
  const core = scheduleInfo.cleanedText || baseCore;
  const scheduleMeta = scheduleInfo.scheduledAtMs
    ? {
        scheduledAtMs: scheduleInfo.scheduledAtMs,
        scheduleLabel: scheduleInfo.scheduleLabel,
      }
    : {};

  // Check if user mentioned a phone number directly (avoid mistaking amounts or invoice numbers for phone numbers!)
  const amountOrDocPrefix = /(?:مبلغ|ريال|دولار|فاتور[ةه]|سند|رصيد|حوال[ةه])\s*\+?\d[\d\s\-()]{5,}/i;
  const compactForPhone = amountOrDocPrefix.test(cleaned)
    ? ''
    : cleaned.replace(/[\s\-()]/g, '');
  const inlineDigitsMatch = compactForPhone
    ? compactForPhone.match(/(?:\+|00)(?:967|966|[1-9]\d{1,2})?\d{7,12}|(?:967|966)\d{8,10}|05\d{8}|(?:70|71|73|77|78)\d{7}|0\d{7,10}/)
    : null;
  const spokenPhone = inlineDigitsMatch ? inlineDigitsMatch[0] : undefined;

  // 1) WHATSAPP intent (checked before generic SMS so "سوي رساله واتساب" maps to WhatsApp!)
  const hasWhatsAppKeyword = /(?:^|\s)(?:واتساب|الواتساب|واتس\s*اب|الواتس\s*اب|واتس|الواتس|whatsapp|wa)(?=\s|$)/i.test(core);
  if (hasWhatsAppKeyword) {
    let rest = core
      .replace(/^(?:ترسل|سوي|اعمل|ارسل|ارسال|ابعث|ابعت|اكتب|جهز|افتح|راسل|كلم|تواصل|دردش)\s+/g, '')
      .replace(/^(?:محادثه|شات|رساله|تذكير|مسج)\s+/g, '')
      .replace(/\s*(?:عبر|في|على|من|ب|بال)?\s*(?:الواتس\s*اب|واتس\s*اب|الواتساب|واتساب|الواتس|واتس|whatsapp|wa)\s*/gi, ' ')
      .replace(/\s*(?:رساله|محادثه|شات|تذكير|مسج)\s*(?:واتساب|واتس)?/gi, ' ')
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
      ...scheduleMeta,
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
      ...scheduleMeta,
    };
  }

  // 3A) SMS intent — standard order ("ارسل رساله نصيه لاحمد شمهان ...")
  const smsMatch = core.match(
    /^(?:(?:ترسل|سوي|اعمل|ارسل|ارسال|ابعث|ابعت|اكتب|جهز|افتح)\s+(?:لي\s+)?(?:رساله|مسج|sms|اس\s*ام\s*اس)(?:\s+(?:نصيه|نصبه|عاديه|sms))?|(?:رساله|مسج|sms|اس\s*ام\s*اس)(?:\s+(?:نصيه|نصبه|عاديه))?)\s*(.*)$/i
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
      ...scheduleMeta,
    };
  }

  // 3B) SMS intent — recipient-first order ("ترسل لاحمد شمهان رساله نصيه بعد ساعه ...")
  const smsRecipientFirst = core.match(
    /^(?:ترسل|سوي|اعمل|ارسل|ارسال|ابعث|ابعت|اكتب|جهز)\s+(.+?)\s+(?:(?:ال)?رساله|(?:ال)?مسج|sms|اس\s*ام\s*اس)(?:\s+(?:نصيه|نصبه|عاديه|sms))?(?:\s+(.*))?$/i
  );
  if (smsRecipientFirst) {
    const recipientPart = (smsRecipientFirst[1] || '').trim();
    const afterMsgPart = (smsRecipientFirst[2] || '').trim();
    const combined = afterMsgPart ? `${recipientPart} ${afterMsgPart}` : recipientPart;
    const { recipientRaw, messageText, wantsReminderTemplate } = extractRecipientAndMessage(combined);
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
      ...scheduleMeta,
    };
  }

  // 4) READ-ONLY SUMMARY intents (offline ERP totals)
  if (/(?:اجمالي|مجموع|كل|كم)\s*(?:ال)?(?:ديون\s*)?موردين|(?:ديون|مستحقات|حسابات)\s*(?:ال)?موردين|كم\s*علينا/i.test(core)) {
    return {
      rawText: cleaned,
      normalizedText: normalized,
      intent: 'summary',
      summaryKind: 'suppliers',
      recipientQuery: '',
      messageText: '',
      wantsReminderTemplate: false,
    };
  }
  if (/(?:مصروفات|مصاريف|صرف)\s*اليوم|كم\s*صرفنا|سندات\s*الصرف/i.test(core)) {
    return {
      rawText: cleaned,
      normalizedText: normalized,
      intent: 'summary',
      summaryKind: 'today_expenses',
      recipientQuery: '',
      messageText: '',
      wantsReminderTemplate: false,
    };
  }
  if (/(?:اخر|أخر|احدث)\s*(?:حركه|حركات|فاتوره|سند|عمليه|عمليات)/i.test(core)) {
    return {
      rawText: cleaned,
      normalizedText: normalized,
      intent: 'summary',
      summaryKind: 'latest_activity',
      recipientQuery: '',
      messageText: '',
      wantsReminderTemplate: false,
    };
  }
  if (/(?:اجمالي|مجموع|كل|كم)\s*(?:ال)?ديون|الديون\s*المستحقه|كم\s*لنا\s*في\s*السوق|كم\s*لنا/i.test(core)) {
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
  if (/(?:مبيعات\s*اليوم|بيع\s*اليوم|حركه\s*اليوم|فواتير\s*اليوم|تحصيل\s*اليوم|قبض\s*اليوم|سندات\s*اليوم)/i.test(core)) {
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
    /^(?:كم\s+(?:باقي\s+على|باقي\s+علي|باقي\s+ل|رصيد|دين|مديونيه|عليه|علي|له|عند|حساب)|(?:وش|ايش|ما\s*هو)\s+(?:رصيد|حساب|دين)|(?:اعرض|افتح|ورني|هات|اعطني)\s+(?:كشف\s*حساب|كشف|حساب|رصيد)|كشف\s*حساب|كشف|رصيد|مديونيه|حساب|ابحث\s*عن|دور\s*على|معلومات)\s*(.*)$/i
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
 * Splits multi-step Arabic voice/text commands into an ordered list of executable commands.
 * Examples:
 * - "اتصل لعبدالسلام الخدري ثم عثمان العولي ثم محمد علي فضل" -> 3 sequential `call` commands
 * - "ارسل رساله واتساب الى عثمان العولي ثم محمد علي فضل" -> 2 sequential `whatsapp` commands
 * - "اتصل بعثمان العولي ثم ارسل رساله واتساب الى محمد علي فضل" -> 1 `call` + 1 `whatsapp`
 * Preserves compound Arabic names ("عبد الله", "أبو بكر") and relative times ("بعد نص ساعة").
 */
export function parseMobileVoiceCommandChain(rawText: string): ParsedMobileVoiceCommand[] {
  const cleaned = toAsciiDigitsAndCleanPhone(rawText).replace(/\s+/g, ' ').trim();
  if (!cleaned) return [];

  // Normalize explicit Arabic chaining separators to a unique sentinel token.
  // Intentionally does NOT split on bare "بعد " (preserves "بعد نص ساعة") or bare "و" (preserves names).
  const SENTINEL = ' |||AMH_STEP||| ';
  const prepared = cleaned
    .replace(/\r?\n+/g, SENTINEL)
    .replace(/[;؛]+/g, SENTINEL)
    .replace(
      /(?:^|\s)(?:و\s*)?(?:ثم|وبعدين|بعدين|وبعدها|بعدها|وبعد\s+ذلك|بعد\s+ذلك|وبعده|بعده|كمان|و\s*أيضا|و\s*ايضا|وأيضاً|وايضاً)(?=\s|$)/gi,
      SENTINEL
    );

  let rawSegments = prepared
    .split('|||AMH_STEP|||')
    .map((s) => s.trim())
    .filter(Boolean);

  // Also split on Arabic comma only when the text does not contain an explicit message marker before it
  // or when the following clause starts with a known action verb.
  if (rawSegments.length === 1 && /،/.test(rawSegments[0])) {
    const commaParts = rawSegments[0].split('،').map((s) => s.trim()).filter(Boolean);
    const hasActionVerb = (seg: string) =>
      /^(?:اتصل|اتصال|دق|رن|كلم|مكالمه|ارسل|ارسال|ترسل|ابعث|ابعت|واتساب|واتس|رساله|كم|رصيد|كشف|اجمالي|مجموع|ملخص)/i.test(
        normalizeArabicForMatch(seg)
      );
    const hasMsgMarkerBefore = /(?:قول\s*له|قوله|قله|اكتب\s*له|نصها|بنص|السلام\s+عليكم|مرحبا)/i.test(
      normalizeArabicForMatch(commaParts[0])
    );
    if (!hasMsgMarkerBefore && commaParts.length > 1 && commaParts.slice(1).every((p) => hasActionVerb(p) || p.split(/\s+/).length <= 4)) {
      rawSegments = commaParts;
    }
  }

  if (rawSegments.length <= 1) {
    return [parseMobileVoiceCommand(cleaned)];
  }

  // First pass: parse each segment independently
  const parsedSteps: ParsedMobileVoiceCommand[] = [];
  let prevActionIntent: 'call' | 'whatsapp' | 'sms' | 'balance' | null = null;
  let sharedScheduleMs: number | undefined;
  let sharedScheduleLabel: string | undefined;

  for (let i = 0; i < rawSegments.length; i += 1) {
    const seg = rawSegments[i];
    const segNorm = normalizeArabicForMatch(seg);
    // Detect plural message trailing clause attached to the last recipient:
    // e.g. "محمد علي فضل وقول لهم تذكير بالحساب" or "محمد علي فضل وقلهم السلام عليكم"
    const parsed = parseMobileVoiceCommand(seg);

    if (parsed.scheduledAtMs && !sharedScheduleMs) {
      sharedScheduleMs = parsed.scheduledAtMs;
      sharedScheduleLabel = parsed.scheduleLabel;
    }

    if (
      parsed.intent === 'call' ||
      parsed.intent === 'whatsapp' ||
      parsed.intent === 'sms' ||
      parsed.intent === 'balance'
    ) {
      prevActionIntent = parsed.intent;
      parsedSteps.push(parsed);
      continue;
    }

    // Inherit intent from previous step when segment is a recipient name (with optional preposition/message)
    // e.g. "اتصل لعبدالسلام الخدري [ثم عثمان العولي] [ثم محمد علي فضل]"
    if (
      parsed.intent === 'unknown' &&
      prevActionIntent &&
      segNorm.length >= 2 &&
      parsed.recipientQuery.trim().length >= 2
    ) {
      let recipientText = seg
        .replace(/^(?:الى|إلى|لـ|ل|ب|على|عن)\s+/i, '')
        .trim();
      let segMessage = '';
      let segReminder = false;

      if (prevActionIntent === 'whatsapp' || prevActionIntent === 'sms') {
        const normRec = normalizeArabicForMatch(recipientText);
        // Check plural delimiters first ("وقول لهم" / "وقلهم" / "وبلغهم") before generic reminder stripping
        const pluralMatch = normRec.match(
          /\s+(?:وقول\s*لهم|قول\s*لهم|وقلهم|قلهم|واكتب\s*لهم|اكتب\s*لهم|وبلغهم|بلغهم|تذكرهم|تذكيرهم)\s*(.*)$/i
        );
        if (pluralMatch && typeof pluralMatch.index === 'number') {
          const tail = (pluralMatch[1] || '').trim();
          recipientText = normRec.slice(0, pluralMatch.index).trim();
          if (/(?:تذكير|بحساب|بدين|برصيد|الحساب|الرصيد|الدين)/i.test(tail)) {
            segReminder = true;
          } else if (tail) {
            segMessage = tail;
          }
        } else {
          const extracted = extractRecipientAndMessage(normRec);
          if (extracted.messageText || extracted.wantsReminderTemplate) {
            recipientText = extracted.recipientRaw;
            segMessage = extracted.messageText;
            segReminder = extracted.wantsReminderTemplate;
          }
        }
      }

      const { primary, alt } = stripLeadingPreposition(normalizeArabicForMatch(recipientText));
      if (primary) {
        parsedSteps.push({
          rawText: seg,
          normalizedText: segNorm,
          intent: prevActionIntent,
          recipientQuery: primary,
          altRecipientQuery: alt,
          spokenPhone: parsed.spokenPhone,
          messageText: segMessage,
          wantsReminderTemplate: segReminder,
          ...(parsed.scheduledAtMs
            ? { scheduledAtMs: parsed.scheduledAtMs, scheduleLabel: parsed.scheduleLabel }
            : sharedScheduleMs
            ? { scheduledAtMs: sharedScheduleMs, scheduleLabel: sharedScheduleLabel }
            : {}),
        });
        continue;
      }
    }

    parsedSteps.push(parsed);
  }

  // Second pass: propagate shared message/reminder/schedule backward across same-intent chained steps
  // (e.g., "ارسل رساله واتساب الى عثمان العولي ثم محمد علي فضل وقول لهم تذكير بالحساب")
  const messageSteps = parsedSteps.filter((s) => s.intent === 'whatsapp' || s.intent === 'sms');
  if (messageSteps.length > 1) {
    const sharedMsg = [...parsedSteps].reverse().find((s) => (s.intent === 'whatsapp' || s.intent === 'sms') && s.messageText.trim())?.messageText || '';
    const sharedReminder = parsedSteps.some((s) => (s.intent === 'whatsapp' || s.intent === 'sms') && s.wantsReminderTemplate);
    for (const step of parsedSteps) {
      if (step.intent === 'whatsapp' || step.intent === 'sms') {
        if (!step.messageText.trim() && sharedMsg) step.messageText = sharedMsg;
        if (!step.wantsReminderTemplate && sharedReminder) step.wantsReminderTemplate = true;
        if (!step.scheduledAtMs && sharedScheduleMs) {
          step.scheduledAtMs = sharedScheduleMs;
          step.scheduleLabel = sharedScheduleLabel;
        }
      }
    }
  }

  return parsedSteps.length > 0 ? parsedSteps : [parseMobileVoiceCommand(cleaned)];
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

const SCHEDULED_MESSAGES_STORAGE_KEY = 'amh_mobile_scheduled_messages_v1';

function readBrowserScheduledMessages(): ScheduledMobileMessage[] {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(SCHEDULED_MESSAGES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeBrowserScheduledMessages(items: ScheduledMobileMessage[]): void {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(SCHEDULED_MESSAGES_STORAGE_KEY, JSON.stringify(items));
  } catch {
    // ignore storage quota errors
  }
}

export function loadScheduledMessages(): ScheduledMobileMessage[] {
  const bridge = getNativeSchedulerBridge();
  let list: ScheduledMobileMessage[] = [];
  if (bridge && typeof bridge.getScheduledMessagesJson === 'function') {
    try {
      const parsed = JSON.parse(bridge.getScheduledMessagesJson() || '[]');
      if (Array.isArray(parsed)) {
        list = parsed as ScheduledMobileMessage[];
      }
    } catch {
      list = readBrowserScheduledMessages();
    }
  } else {
    list = readBrowserScheduledMessages();
  }
  return [...list].sort((a, b) => {
    if (a.status === 'pending' && b.status !== 'pending') return -1;
    if (a.status !== 'pending' && b.status === 'pending') return 1;
    if (a.status === 'pending') return a.triggerAtMs - b.triggerAtMs;
    return (b.completedAtMs || b.triggerAtMs) - (a.completedAtMs || a.triggerAtMs);
  });
}

export function scheduleMobileMessage(input: {
  channel: ScheduledMessageChannel;
  phone: string;
  recipientName: string;
  message: string;
  triggerAtMs: number;
  countryCode?: string;
  simSlot?: string;
}): ScheduledMobileMessage | null {
  const cleanPhoneRaw = toAsciiDigitsAndCleanPhone(input.phone).trim();
  const normalized = normalizeWhatsAppPhone(cleanPhoneRaw, input.countryCode || DEFAULT_COUNTRY_CODE);
  const digits = cleanPhoneRaw.replace(/\D/g, '');
  const targetPhone = normalized ? `+${normalized}` : digits;
  if (!targetPhone) return null;

  const job: ScheduledMobileMessage = {
    id: `sch_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    channel: input.channel,
    phone: targetPhone,
    recipientName: (input.recipientName || targetPhone).trim(),
    message: (input.message || '').trim(),
    triggerAtMs: Math.max(Date.now() + 5000, input.triggerAtMs),
    simSlot: input.simSlot || 'default',
    status: 'pending',
    createdAtMs: Date.now(),
  };

  const bridge = getNativeSchedulerBridge();
  if (bridge && typeof bridge.scheduleMessage === 'function') {
    try {
      const ok = bridge.scheduleMessage(
        job.id,
        job.channel,
        job.phone,
        job.recipientName,
        job.message,
        job.triggerAtMs,
        job.simSlot || 'default'
      );
      if (ok) return job;
    } catch {
      // Fall through to localStorage fallback
    }
  }

  const existing = readBrowserScheduledMessages();
  writeBrowserScheduledMessages([...existing, job]);
  return job;
}

export function cancelScheduledMobileMessage(id: string): void {
  const bridge = getNativeSchedulerBridge();
  if (bridge && typeof bridge.cancelMessage === 'function') {
    try {
      bridge.cancelMessage(id);
    } catch {
      // ignore bridge error
    }
  }
  const existing = readBrowserScheduledMessages();
  writeBrowserScheduledMessages(existing.filter((item) => item.id !== id));
}

export function clearCompletedScheduledMessages(): void {
  const bridge = getNativeSchedulerBridge();
  if (bridge && typeof bridge.clearCompletedMessages === 'function') {
    try {
      bridge.clearCompletedMessages();
    } catch {
      // ignore bridge error
    }
  }
  const existing = readBrowserScheduledMessages();
  writeBrowserScheduledMessages(existing.filter((item) => item.status === 'pending'));
}

export function markBrowserScheduledMessageStatus(
  id: string,
  status: ScheduledMessageStatus
): void {
  const existing = readBrowserScheduledMessages();
  writeBrowserScheduledMessages(
    existing.map((item) =>
      item.id === id ? { ...item, status, completedAtMs: Date.now() } : item
    )
  );
}

export function formatScheduleDateTime(triggerAtMs: number): string {
  try {
    const d = new Date(triggerAtMs);
    const now = new Date();
    const isToday =
      d.getFullYear() === now.getFullYear() &&
      d.getMonth() === now.getMonth() &&
      d.getDate() === now.getDate();
    const tomorrow = new Date(now);
    tomorrow.setDate(now.getDate() + 1);
    const isTomorrow =
      d.getFullYear() === tomorrow.getFullYear() &&
      d.getMonth() === tomorrow.getMonth() &&
      d.getDate() === tomorrow.getDate();

    const timeStr = d.toLocaleTimeString('ar-YE', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });
    if (isToday) return `اليوم ${timeStr}`;
    if (isTomorrow) return `غداً ${timeStr}`;
    const dateStr = d.toLocaleDateString('ar-YE', {
      month: 'numeric',
      day: 'numeric',
    });
    return `${dateStr} — ${timeStr}`;
  } catch {
    return new Date(triggerAtMs).toLocaleString();
  }
}

export function formatScheduleTimeRemaining(triggerAtMs: number): string {
  const diff = triggerAtMs - Date.now();
  if (diff <= 0) return 'حان الموعد';
  const totalSec = Math.floor(diff / 1000);
  if (totalSec < 60) return `باقي ${totalSec} ثانية`;
  const totalMin = Math.ceil(totalSec / 60);
  if (totalMin < 60) return `باقي ${totalMin} د`;
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return m > 0 ? `باقي ${h} س و${m} د` : `باقي ${h} س`;
}
