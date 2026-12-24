import { useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { BookUser, Check, Plus, Search, Upload, X } from 'lucide-react';
import { cleanPhoneForSave } from '../lib/whatsapp';
import { Party } from '../types/amh';

export interface PickedContact {
  name: string;
  phone: string;
}

interface NavigatorContactsApi {
  select: (
    properties: Array<'name' | 'tel' | 'email'>,
    options?: { multiple?: boolean }
  ) => Promise<Array<{ name?: string[]; tel?: string[] }>>;
}

interface NativeContactsBridge {
  pickContact?: () => string | null;
}

const VCF_CACHE_KEY = 'amh_imported_vcf_contacts_v2';
const LEGACY_VCF_CACHE_KEY = 'amh_imported_vcf_contacts_v1';

/**
 * Decodes Quoted-Printable strings (e.g. =D8=A7=D8=A8=D8=B1=D8=A7=D9=87=D9=8A=D9=85)
 * into clean UTF-8 (or specified charset) Arabic text.
 */
function decodeQuotedPrintable(input: string, charset = 'utf-8'): string {
  // Remove soft line breaks: '=' followed by optional spaces/CR/LF
  const cleaned = input.replace(/=[ \t]*\r?\n[ \t]*/g, '').replace(/==([0-9A-Fa-f]{2})/g, '=$1');
  const bytes: number[] = [];
  let i = 0;
  while (i < cleaned.length) {
    if (
      cleaned[i] === '=' &&
      i + 2 < cleaned.length &&
      /^[0-9A-Fa-f]{2}$/.test(cleaned.slice(i + 1, i + 3))
    ) {
      bytes.push(parseInt(cleaned.slice(i + 1, i + 3), 16));
      i += 3;
    } else {
      const code = cleaned.charCodeAt(i);
      if (code <= 0xff) {
        bytes.push(code);
      } else {
        const utf8 = new TextEncoder().encode(cleaned[i]);
        for (const b of utf8) bytes.push(b);
      }
      i += 1;
    }
  }
  try {
    const normalizedCharset = charset.toLowerCase().includes('1256')
      ? 'windows-1256'
      : charset.toLowerCase().includes('8859-6')
      ? 'iso-8859-6'
      : 'utf-8';
    return new TextDecoder(normalizedCharset, { fatal: false }).decode(new Uint8Array(bytes));
  } catch {
    return new TextDecoder('utf-8', { fatal: false }).decode(new Uint8Array(bytes));
  }
}

/**
 * Repairs a string that was either left in Quoted-Printable (=D8=A7...)
 * or decoded as Latin-1 / Windows-1252 when it was actually UTF-8 Arabic (Ø§Ø¨Ø±...).
 */
function repairArabicContactName(raw: string): string {
  if (!raw) return '';
  let str = raw.trim();

  // 1. Check if string still contains Quoted-Printable hex sequences (=D8=.. or =D9=..)
  if (/=[0-9A-Fa-f]{2}/.test(str)) {
    // Handle semicolon-separated N fields where each component may be QP-encoded
    if (str.includes(';')) {
      str = str
        .split(';')
        .map((part) => (part.trim() ? decodeQuotedPrintable(part.trim()) : ''))
        .filter(Boolean)
        .join(' ');
    } else {
      str = decodeQuotedPrintable(str);
    }
  }

  // 2. Check for UTF-8 bytes misread as Windows-1252 / Latin-1 (e.g. Ø§Ø¨Ø±Ø§Ù‡ÙŠÙ…)
  if (/[ØÙÃÂ]/.test(str) && !/[\u0600-\u06FF]/.test(str)) {
    try {
      const bytes = new Uint8Array(str.length);
      let allSingleByte = true;
      for (let i = 0; i < str.length; i++) {
        const code = str.charCodeAt(i);
        if (code > 0xff) {
          allSingleByte = false;
          break;
        }
        bytes[i] = code;
      }
      if (allSingleByte) {
        const fixed = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
        if (/[\u0600-\u06FF]/.test(fixed)) {
          str = fixed;
        }
      }
    } catch {
      // keep str
    }
  }

  // Unescape standard vCard escapes
  return str
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ' ')
    .replace(/\\n/gi, ' ')
    .replace(/\\\\/g, '\\')
    .replace(/\s+/g, ' ')
    .trim();
}

function loadCachedVcfContacts(): PickedContact[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw =
      window.localStorage.getItem(VCF_CACHE_KEY) ||
      window.localStorage.getItem(LEGACY_VCF_CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const repaired = parsed
      .map((c: PickedContact) => ({
        name: repairArabicContactName(c?.name || '') || c?.phone || '',
        phone: (c?.phone || '').trim(),
      }))
      .filter((c) => Boolean(c.phone));
    return repaired;
  } catch {
    return [];
  }
}

function saveCachedVcfContacts(contacts: PickedContact[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(VCF_CACHE_KEY, JSON.stringify(contacts.slice(0, 1500)));
    window.localStorage.removeItem(LEGACY_VCF_CACHE_KEY);
  } catch {
    // ignore storage errors
  }
}

/**
 * Decodes an individual vCard property value taking into account
 * ENCODING=QUOTED-PRINTABLE, ENCODING=BASE64/B, and CHARSET=UTF-8 / WINDOWS-1256.
 */
function decodeVCardPropertyValue(paramsRaw: string, valueRaw: string): string {
  const paramsUpper = (paramsRaw || '').toUpperCase();
  const charsetMatch = paramsUpper.match(/CHARSET=([A-Z0-9_-]+)/);
  const charset = charsetMatch ? charsetMatch[1] : 'utf-8';
  const isQuotedPrintable =
    paramsUpper.includes('QUOTED-PRINTABLE') || /=[0-9A-Fa-f]{2}.*=[0-9A-Fa-f]{2}/.test(valueRaw);
  const isBase64 =
    paramsUpper.includes('ENCODING=BASE64') ||
    paramsUpper.includes('ENCODING=B') ||
    paramsUpper.split(';').includes('BASE64') ||
    paramsUpper.split(';').includes('B');

  let decoded = valueRaw.trim();

  if (isQuotedPrintable) {
    // If structured N field has semicolons, decode each segment so '=D8=A7;=D8=A8' doesn't lose boundaries
    if (decoded.includes(';')) {
      decoded = decoded
        .split(';')
        .map((seg) => decodeQuotedPrintable(seg, charset).trim())
        .filter(Boolean)
        .reverse()
        .join(' ');
    } else {
      decoded = decodeQuotedPrintable(decoded, charset);
    }
  } else if (isBase64) {
    try {
      const binStr = window.atob(decoded.replace(/\s+/g, ''));
      const bytes = new Uint8Array(binStr.length);
      for (let i = 0; i < binStr.length; i++) {
        bytes[i] = binStr.charCodeAt(i);
      }
      decoded = new TextDecoder(charset.toLowerCase().includes('1256') ? 'windows-1256' : 'utf-8', {
        fatal: false,
      }).decode(bytes);
    } catch {
      // fallback to raw
    }
  }

  return repairArabicContactName(decoded);
}

/**
 * Reads a .vcf file buffer with automatic charset detection (UTF-8, UTF-16LE/BE, or Windows-1256 Arabic).
 */
async function readVcfFileSmart(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);

  // Check UTF-16 BOM
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(bytes);
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(bytes);
  }

  // Try strict UTF-8 first
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    // File has non-UTF8 high bytes (very common for Arabic Windows-1256 exported vCards)
    try {
      return new TextDecoder('windows-1256', { fatal: false }).decode(bytes);
    } catch {
      return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    }
  }
}

/**
 * Parses standard Android/iOS/Windows vCard (.vcf) contact files cleanly in-browser
 * with full Arabic Quoted-Printable, Base64, and Windows-1256 decoding.
 */
function parseVCardFile(text: string): PickedContact[] {
  const results: PickedContact[] = [];
  const cards = text.split(/BEGIN:VCARD/i);
  for (const card of cards) {
    if (!card.trim()) continue;
    // 1. Unfold Quoted-Printable soft line breaks (=\r\n followed by optional space/tab)
    // 2. Unfold standard vCard 3.0/4.0 folded lines (\r\n followed by space or tab)
    const unfolded = card
      .replace(/=[ \t]*\r?\n[ \t]*/g, '')
      .replace(/\r?\n[ \t]/g, '');

    const lines = unfolded.split(/\r?\n/);
    let fnName = '';
    let nName = '';
    const phones: string[] = [];

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;

      const fnMatch = line.match(/^(?:ITEM\d+\.)?FN((?:;[^:]*)?):(.*)$/i);
      if (fnMatch && fnMatch[2]) {
        const candidate = decodeVCardPropertyValue(fnMatch[1] || '', fnMatch[2]);
        if (candidate) fnName = candidate;
        continue;
      }

      const nMatch = line.match(/^(?:ITEM\d+\.)?N((?:;[^:]*)?):(.*)$/i);
      if (nMatch && nMatch[2]) {
        const params = nMatch[1] || '';
        const val = nMatch[2];
        if (params.toUpperCase().includes('QUOTED-PRINTABLE') || /=[0-9A-Fa-f]{2}/.test(val)) {
          const candidate = decodeVCardPropertyValue(params, val);
          if (candidate) nName = candidate;
        } else {
          const parts = val
            .split(';')
            .map((s) => decodeVCardPropertyValue(params, s))
            .filter(Boolean);
          // In vCard N: Family;Given;Middle;Prefix;Suffix -> Given + Middle + Family
          if (parts.length >= 2) {
            const family = parts[0];
            const given = parts[1];
            const middle = parts[2] || '';
            nName = [given, middle, family].filter(Boolean).join(' ').trim();
          } else if (parts.length === 1) {
            nName = parts[0];
          }
        }
        continue;
      }

      const telMatch = line.match(/^(?:ITEM\d+\.)?TEL(?:;[^:]*)?:(.*)$/i);
      if (telMatch && telMatch[1]) {
        const p = telMatch[1].replace(/^tel:/i, '').trim();
        if (p) phones.push(p);
      }
    }

    // Prefer the name that contains Arabic characters if one is Arabic and the other isn't
    let finalName = fnName || nName;
    if (fnName && nName) {
      const fnHasArabic = /[\u0600-\u06FF]/.test(fnName);
      const nHasArabic = /[\u0600-\u06FF]/.test(nName);
      if (nHasArabic && !fnHasArabic) {
        finalName = nName;
      }
    }

    for (const phone of phones) {
      results.push({
        name: finalName || phone,
        phone,
      });
    }
  }
  return results;
}

interface ContactPickerButtonProps {
  countryCode?: string;
  multiple?: boolean;
  parties?: Party[];
  label?: string;
  compact?: boolean;
  tinyPlus?: boolean;
  className?: string;
  onSelect: (contacts: PickedContact[]) => void;
}

export function ContactPickerButton({
  countryCode = '967',
  multiple = false,
  parties = [],
  label = 'جهات الاتصال',
  compact = false,
  tinyPlus = false,
  className = '',
  onSelect,
}: ContactPickerButtonProps) {
  const [fallbackOpen, setFallbackOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [vcfContacts, setVcfContacts] = useState<PickedContact[]>(() => loadCachedVcfContacts());
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [infoNotice, setInfoNotice] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const combinedList = useMemo(() => {
    const map = new Map<string, PickedContact & { source: 'party' | 'vcf' }>();
    for (const p of parties) {
      const phone = (p.phone || '').trim();
      if (!phone) continue;
      const key = `${p.name}|${phone}`;
      map.set(key, { name: p.name, phone, source: 'party' });
    }
    for (const c of vcfContacts) {
      const phone = (c.phone || '').trim();
      if (!phone) continue;
      const key = `${c.name}|${phone}`;
      if (!map.has(key)) {
        map.set(key, { name: c.name, phone, source: 'vcf' });
      }
    }
    const q = search.trim().toLowerCase();
    return Array.from(map.values()).filter((item) => {
      if (!q) return true;
      return item.name.toLowerCase().includes(q) || item.phone.toLowerCase().includes(q);
    });
  }, [parties, vcfContacts, search]);

  const handleOpenPicker = async () => {
    // 1. Try native Android JavaScript bridge if available inside APK
    const w = window as Window & { AMHNativeContacts?: NativeContactsBridge };
    if (w.AMHNativeContacts && typeof w.AMHNativeContacts.pickContact === 'function') {
      try {
        const raw = w.AMHNativeContacts.pickContact();
        if (raw) {
          const parsed = JSON.parse(raw) as PickedContact | PickedContact[];
          const list = Array.isArray(parsed) ? parsed : [parsed];
          const cleaned = list
            .map((c) => ({
              name: (c.name || '').trim(),
              phone: cleanPhoneForSave(c.phone, countryCode) || (c.phone || '').trim(),
            }))
            .filter((c) => Boolean(c.phone));
          if (cleaned.length > 0) {
            onSelect(cleaned);
            return;
          }
        }
      } catch {
        // fall through to Web Contact Picker API
      }
    }

    // 2. Try standard Android Web Contact Picker API (works natively on Android Chrome / WebView)
    const nav = navigator as Navigator & { contacts?: NavigatorContactsApi };
    if (nav.contacts && typeof nav.contacts.select === 'function') {
      try {
        const picked = await nav.contacts.select(['name', 'tel'], { multiple });
        if (picked && picked.length > 0) {
          const normalized: PickedContact[] = [];
          for (const item of picked) {
            const name = (item.name && item.name[0]) || '';
            const tel = (item.tel && item.tel[0]) || '';
            const cleanedPhone = cleanPhoneForSave(tel, countryCode) || tel.trim();
            if (cleanedPhone) {
              normalized.push({
                name: name.trim() || cleanedPhone,
                phone: cleanedPhone,
              });
            }
          }
          if (normalized.length > 0) {
            onSelect(normalized);
            return;
          }
        }
        return; // user cancelled native dialog
      } catch {
        // Fall through to in-app contact drawer / VCF picker
      }
    }

    // 3. Open clean in-app Contacts Drawer (saved customers + .vcf phone contacts import)
    setSelectedKeys(new Set());
    setInfoNotice(null);
    setFallbackOpen(true);
  };

  const handleImportVcf = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await readVcfFileSmart(file);
      const parsed = parseVCardFile(text);
      if (parsed.length === 0) {
        setInfoNotice('لم يتم العثور على أرقام هواتف داخل ملف جهات الاتصال (.vcf).');
        return;
      }
      // Put newly parsed contacts last in Map construction so fresh Arabic names overwrite any older cached entries
      const byPhone = new Map<string, PickedContact>();
      for (const c of vcfContacts) {
        const cleanP = cleanPhoneForSave(c.phone, countryCode) || c.phone.trim();
        if (cleanP) byPhone.set(cleanP, { name: repairArabicContactName(c.name) || cleanP, phone: cleanP });
      }
      for (const c of parsed) {
        const cleanP = cleanPhoneForSave(c.phone, countryCode) || c.phone.trim();
        if (cleanP) byPhone.set(cleanP, { name: repairArabicContactName(c.name) || cleanP, phone: cleanP });
      }
      const deduped = Array.from(byPhone.values());
      setVcfContacts(deduped);
      saveCachedVcfContacts(deduped);
      setInfoNotice(`تم استيراد وتعريب ${parsed.length} جهة اتصال من ملف (.vcf) بنجاح ✓`);
    } catch {
      setInfoNotice('تعذر قراءة ملف جهات الاتصال.');
    } finally {
      e.target.value = '';
    }
  };

  const handleToggleItem = (item: PickedContact) => {
    const key = `${item.name}|${item.phone}`;
    if (!multiple) {
      onSelect([
        {
          name: item.name,
          phone: cleanPhoneForSave(item.phone, countryCode) || item.phone,
        },
      ]);
      setFallbackOpen(false);
      return;
    }
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleConfirmMulti = () => {
    const chosen: PickedContact[] = [];
    for (const item of combinedList) {
      const key = `${item.name}|${item.phone}`;
      if (selectedKeys.has(key)) {
        chosen.push({
          name: item.name,
          phone: cleanPhoneForSave(item.phone, countryCode) || item.phone,
        });
      }
    }
    if (chosen.length > 0) {
      onSelect(chosen);
    }
    setFallbackOpen(false);
  };

  return (
    <>
      {tinyPlus ? (
        <button
          type="button"
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            void handleOpenPicker();
          }}
          title={label || 'إضافة رقم من جهات الاتصال'}
          aria-label={label || 'إضافة رقم من جهات الاتصال'}
          className={
            className ||
            'inline-flex items-center justify-center w-5 h-5 rounded-md border border-sky-300 bg-sky-50 hover:bg-sky-100 text-sky-800 shrink-0 transition-colors'
          }
        >
          <Plus className="w-3 h-3 stroke-[2.5]" />
        </button>
      ) : (
        <button
          type="button"
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            void handleOpenPicker();
          }}
          title="اختيار رقم من جهات اتصال الهاتف"
          className={
            className ||
            `inline-flex items-center justify-center gap-1 rounded-lg border border-sky-300 bg-sky-50 hover:bg-sky-100 text-sky-900 font-semibold whitespace-nowrap shrink-0 transition-colors touch-manipulation ${
              compact ? 'px-2 py-1.5 text-[11px]' : 'px-2.5 py-2 text-xs'
            }`
          }
        >
          <BookUser className={`w-3.5 h-3.5 shrink-0 ${className ? 'text-current' : 'text-sky-700'}`} />
          <span>{label}</span>
        </button>
      )}

      {fallbackOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-[90] bg-slate-900/65 flex items-center justify-center p-2 sm:p-3 amh-backdrop-fade"
            dir="rtl"
            onClick={(e) => {
              e.stopPropagation();
              setFallbackOpen(false);
            }}
          >
            <div
              className="bg-white border border-slate-200 rounded-2xl w-full max-w-[96vw] sm:max-w-xl max-h-[88dvh] flex flex-col overflow-hidden shadow-2xl amh-popover-enter"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="px-4 py-3 border-b border-slate-200 bg-sky-50/70 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <BookUser className="w-4 h-4 text-sky-700" />
                  <h4 className="font-display text-sm font-bold text-slate-900">
                    اختيار رقم من جهات الاتصال
                  </h4>
                </div>
              <button
                type="button"
                onClick={() => setFallbackOpen(false)}
                className="p-1 text-slate-500 hover:text-slate-900 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 border-b border-slate-200 space-y-2 text-xs">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="ابحث بالاسم أو رقم الهاتف..."
                  className="w-full pr-8 pl-3 py-2 border border-slate-300 rounded-lg"
                />
              </div>

              <div className="flex items-center justify-between gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".vcf,text/vcard,text/x-vcard"
                  onChange={(e) => void handleImportVcf(e)}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="px-2.5 py-1.5 text-[11px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-lg hover:bg-emerald-100 inline-flex items-center gap-1"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>استيراد جهات اتصال الهاتف (.vcf)</span>
                </button>
                <span className="text-[10px] text-slate-500">
                  المتاح: {combinedList.length} جهة
                </span>
              </div>

              {infoNotice && (
                <div className="px-2.5 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-[11px] text-emerald-800 font-semibold">
                  {infoNotice}
                </div>
              )}
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
              {combinedList.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500 space-y-2">
                  <div>لا توجد جهات اتصال مطابقة حالياً.</div>
                  <div className="text-[11px] text-slate-400">
                    على الهاتف الأندرويد سيفتح زر جهات الاتصال سجل هاتفك مباشرة، أو يمكنك استيراد ملف جهات الاتصال (.vcf).
                  </div>
                </div>
              ) : (
                combinedList.map((item) => {
                  const key = `${item.name}|${item.phone}`;
                  const checked = selectedKeys.has(key);
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() => handleToggleItem(item)}
                      className={`w-full min-h-[48px] px-4 py-2.5 text-right flex items-center justify-between gap-2 hover:bg-sky-50/60 transition-colors touch-manipulation ${
                        checked ? 'bg-emerald-50/70' : ''
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-900 truncate">{item.name}</div>
                        <div className="font-mono-num text-[11px] text-slate-500" dir="ltr">
                          {item.phone}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span
                          className={`text-[10px] px-1.5 py-0.5 rounded font-semibold ${
                            item.source === 'vcf'
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {item.source === 'vcf' ? 'الهاتف' : 'عميل'}
                        </span>
                        {multiple && checked && <Check className="w-4 h-4 text-emerald-600" />}
                      </div>
                    </button>
                  );
                })
              )}
            </div>

            {multiple && (
              <div className="px-4 py-3 border-t border-slate-200 bg-slate-50 flex items-center justify-between">
                <span className="text-[11px] text-slate-600">
                  المحدد: <strong>{selectedKeys.size}</strong>
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setFallbackOpen(false)}
                    className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg"
                  >
                    إلغاء
                  </button>
                  <button
                    type="button"
                    disabled={selectedKeys.size === 0}
                    onClick={handleConfirmMulti}
                    className="px-4 py-1.5 text-xs font-bold bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 disabled:opacity-50"
                  >
                    إضافة المحددين ({selectedKeys.size})
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>,
        document.body
      )}
    </>
  );
}
