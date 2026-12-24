import {
  CurrencyCode,
  InvoiceType,
  Party,
  PartyType,
  PaymentMethod,
  Product,
  ProductCategory,
} from '../types/amh';
import { AUTHORIZED_CLOUD_AUTH_BRIDGE_ORIGIN } from './appPackager';
import { auth, isLocalhostOrigin } from './firebase';
import { resolveDesktopAuthBridgeCandidates } from './mobileAuthBridge';
import {
  normalizeDigits,
  parseProductFile,
  parseStructuredLinesDetailed,
} from './pdfProductParser';
import { normalizePdfArabicCell } from './pdfStatementParser';

export type SmartAccountUpdateActionMode =
  | 'create_new'
  | 'update_opening'
  | 'set_direct_balance'
  | 'add_to_balance';

export interface SmartPdfAccountRow {
  rowId: string;
  selected: boolean;
  name: string;
  partyType: PartyType;
  phone: string;
  category: string;
  yerBalance: number;
  sarBalance: number;
  usdBalance: number;
  notes: string;
  confidence: 'high' | 'medium' | 'low';
  matchedPartyId: string | null;
  matchedPartyName: string | null;
  actionMode: SmartAccountUpdateActionMode;
}

export interface SmartPdfParseResponse {
  detectedSummary: string;
  rows: SmartPdfAccountRow[];
  sourceMode: 'gemini_ai' | 'local_offline';
  model?: string;
  pageCount: number;
}

export function formatFriendlyPdfFetchError(rawMsg: string): string {
  const msg = String(rawMsg || '').trim();
  if (!msg) return 'تعذر تحليل ملف PDF حالياً. يرجى المحاولة مرة أخرى.';
  if (/failed to fetch|load failed|networkerror|network request failed|err_connection|err_network|fetch/i.test(msg)) {
    return 'تعذر الاتصال بخادم التحليل الذكي حالياً (تحقق من الإنترنت أو أعد المحاولة — يتم استخدام القراءة المحلية تلقائياً متى ما توفر نص بالملف).';
  }
  if (/aborterror|timed? ?out|timeout/i.test(msg)) {
    return 'استغرقت معالجة ملف PDF وقتاً أطول من المعتاد — يرجى المحاولة مجدداً أو تقسيم الملف لعدد صفحات أقل.';
  }
  if (/413|payload too large|entity too large/i.test(msg)) {
    return 'حجم ملف PDF كبير جداً على الإرسال المباشر — حاول ضغط الملف أو تقليل صفحاته.';
  }
  return msg;
}

export async function resolveSmartPdfApiEndpoints(apiPath: string): Promise<string[]> {
  const cleanPath = apiPath.startsWith('/') ? apiPath : `/${apiPath}`;
  const endpoints: string[] = [];

  if (typeof window === 'undefined') {
    return [`${AUTHORIZED_CLOUD_AUTH_BRIDGE_ORIGIN.replace(/\/+$/, '')}${cleanPath}`];
  }

  const proto = window.location.protocol;
  const localhost = isLocalhostOrigin();
  const isCapacitorOrFile = proto === 'capacitor:' || proto === 'ionic:' || proto === 'file:';

  if (proto === 'http:' || proto === 'https:') {
    // Same-origin works directly on Web (Cloud Run) and via local proxy on Windows EXE (localhost:45731)
    endpoints.push(cleanPath);
  }

  if (localhost || isCapacitorOrFile) {
    try {
      const bridgeOrigins = await resolveDesktopAuthBridgeCandidates();
      for (const origin of bridgeOrigins) {
        const candidate = `${origin.replace(/\/+$/, '')}${cleanPath}`;
        if (!endpoints.includes(candidate)) {
          endpoints.push(candidate);
        }
      }
    } catch {
      const fallback = `${AUTHORIZED_CLOUD_AUTH_BRIDGE_ORIGIN.replace(/\/+$/, '')}${cleanPath}`;
      if (!endpoints.includes(fallback)) {
        endpoints.push(fallback);
      }
    }
  }

  return endpoints.length > 0 ? endpoints : [cleanPath];
}

export async function postSmartPdfJson<T extends { error?: string }>(params: {
  apiPath: string;
  bodyObj: Record<string, unknown>;
  compactBodyObj?: Record<string, unknown>;
  timeoutMs?: number;
}): Promise<{ ok: true; payload: T } | { ok: false; error: string }> {
  const { apiPath, bodyObj, compactBodyObj, timeoutMs = 60000 } = params;
  const endpoints = await resolveSmartPdfApiEndpoints(apiPath);
  const fullJson = JSON.stringify(bodyObj);
  const compactJson = compactBodyObj ? JSON.stringify(compactBodyObj) : '';
  const hasCompactFallback = Boolean(compactJson && compactJson.length < fullJson.length);

  const payloadsToTry = hasCompactFallback ? [fullJson, compactJson] : [fullJson];
  let lastError = '';

  for (let pIdx = 0; pIdx < payloadsToTry.length; pIdx++) {
    const bodyStr = payloadsToTry[pIdx];
    const isLastPayload = pIdx === payloadsToTry.length - 1;

    for (let i = 0; i < endpoints.length; i++) {
      const url = endpoints[i];
      const hasNextEndpoint = i < endpoints.length - 1;
      const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer =
        ctrl && typeof window !== 'undefined'
          ? window.setTimeout(() => ctrl.abort(), timeoutMs)
          : null;

      let idToken = '';
      try {
        idToken = auth.currentUser ? await auth.currentUser.getIdToken() : '';
      } catch {
        idToken = '';
      }

      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
          },
          body: bodyStr,
          ...(ctrl ? { signal: ctrl.signal } : {}),
        });

        const raw = await res.text();
        let parsedOk = false;
        let payload = {} as T;
        if (raw && !raw.trimStart().startsWith('<')) {
          try {
            payload = JSON.parse(raw) as T;
            parsedOk = Boolean(payload && typeof payload === 'object');
          } catch {
            parsedOk = false;
          }
        }

        if (res.ok && parsedOk && !payload.error) {
          return { ok: true, payload };
        }

        // If same-origin/cloud backend returned an explicit JSON validation error (400/401/403/500),
        // don't mask it behind a cross-origin CORS failure unless it's offline proxy 503 or payload-too-large 413/502/504.
        const isOfflineOrGatewayFailure =
          res.status === 404 ||
          res.status === 413 ||
          res.status === 502 ||
          res.status === 503 ||
          res.status === 504 ||
          !parsedOk;

        lastError =
          payload?.error ||
          (!parsedOk ? 'استجابة غير صالحة من الخادم' : `تعذر التحليل (HTTP ${res.status})`);

        if (!isOfflineOrGatewayFailure && parsedOk) {
          // Real API JSON error — only retry compact payload if it was a size/model issue, otherwise return directly
          if (!isLastPayload && /كبير|413|timeout|abort|مشغولة/i.test(lastError)) {
            break;
          }
          return { ok: false, error: formatFriendlyPdfFetchError(lastError) };
        }

        if (hasNextEndpoint) {
          continue;
        }
        // Try compact text-only payload next if available
        if (!isLastPayload) {
          break;
        }
      } catch (err) {
        const rawErr = err instanceof Error ? err.message : String(err);
        lastError = formatFriendlyPdfFetchError(rawErr);
        if (hasNextEndpoint) {
          continue;
        }
        if (!isLastPayload) {
          break;
        }
      } finally {
        if (timer !== null && typeof window !== 'undefined') {
          window.clearTimeout(timer);
        }
      }
    }
  }

  return {
    ok: false,
    error: formatFriendlyPdfFetchError(lastError || 'تعذر تحليل الملف حالياً.'),
  };
}

export function normalizeArabicAccountKey(input: string): string {
  return normalizeDigits(input || '')
    .toLowerCase()
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[ًٌٍَُِّْـ]/g, '')
    .replace(/[^\u0600-\u06FFa-z0-9]/g, '');
}

function phoneTail8(phone: string): string {
  const digits = normalizeDigits(phone || '').replace(/\D/g, '');
  return digits.length >= 8 ? digits.slice(-8) : '';
}

export function matchAccountToExistingParty(
  name: string,
  phone: string,
  existingParties: Party[]
): Party | null {
  const targetNameKey = normalizeArabicAccountKey(name);
  const targetPhone = phoneTail8(phone);

  if (targetPhone) {
    const byPhone = existingParties.find((p) => phoneTail8(p.phone || '') === targetPhone);
    if (byPhone) return byPhone;
  }

  if (targetNameKey) {
    const exact = existingParties.find(
      (p) => normalizeArabicAccountKey(p.name || '') === targetNameKey
    );
    if (exact) return exact;

    // Close containment match for names >= 6 chars
    if (targetNameKey.length >= 6) {
      const similar = existingParties.find((p) => {
        const pk = normalizeArabicAccountKey(p.name || '');
        if (pk.length < 6) return false;
        return pk.includes(targetNameKey) || targetNameKey.includes(pk);
      });
      if (similar) return similar;
    }
  }

  return null;
}

async function isPdfFile(file: File): Promise<boolean> {
  const lower = (file.name || '').toLowerCase();
  if (lower.endsWith('.pdf') || file.type === 'application/pdf') return true;
  try {
    const head = new Uint8Array(await file.slice(0, 8).arrayBuffer());
    const sig = String.fromCharCode(...head.slice(0, 5));
    return sig === '%PDF-';
  } catch {
    return false;
  }
}

export async function extractTextFromPdfFile(
  file: File
): Promise<{ text: string; pageCount: number }> {
  const arrayBuffer = await file.arrayBuffer();
  const data = new Uint8Array(arrayBuffer);
  const pdfjsLib = await import('pdfjs-dist');
  try {
    const workerMod = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
    pdfjsLib.GlobalWorkerOptions.workerSrc = workerMod.default;
  } catch {
    // Worker URL import may fail in constrained WebViews; fallback below handles it
  }

  let pdf;
  try {
    pdf = await pdfjsLib.getDocument({ data }).promise;
  } catch {
    // Fallback without external worker if worker initialization fails
    const legacyPdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    pdf = await legacyPdfjs.getDocument({ data, disableWorker: true } as Parameters<
      typeof legacyPdfjs.getDocument
    >[0]).promise;
  }
  const pageCount = pdf.numPages;
  const pageTexts: string[] = [];

  for (let p = 1; p <= Math.min(pageCount, 40); p++) {
    const page = await pdf.getPage(p);
    const content = await page.getTextContent();
    type TextSpan = { x: number; y: number; width: number; height: number; str: string };
    const spans: TextSpan[] = [];
    for (const item of content.items) {
      if ('str' in item && item.str && item.str.trim()) {
        const tx = item.transform;
        const height = Math.abs(Number(tx?.[3] || (item as { height?: number }).height || 10));
        const rawStr = normalizeDigits(String(item.str || ''));
        if (!rawStr) continue;
        const width = Math.max(
          2,
          Number((item as { width?: number }).width || rawStr.length * (height * 0.48))
        );
        spans.push({
          x: Number(tx?.[4] ?? 0),
          y: Number(tx?.[5] ?? 0),
          width,
          height,
          str: rawStr,
        });
      }
    }
    // Group spans by Y coordinate (rows)
    spans.sort((a, b) => b.y - a.y || a.x - b.x);
    const rows: { y: number; avgH: number; items: TextSpan[] }[] = [];
    for (const sp of spans) {
      const existing = rows.find(
        (r) => Math.abs(r.y - sp.y) <= Math.max(4, Math.max(r.avgH, sp.height) * 0.55)
      );
      if (existing) {
        existing.items.push(sp);
        existing.avgH = (existing.avgH + sp.height) / 2;
      } else {
        rows.push({ y: sp.y, avgH: sp.height, items: [sp] });
      }
    }

    rows.sort((a, b) => b.y - a.y);

    const formattedRows = rows
      .map((row) => {
        // Cluster left-to-right horizontally into cohesive table cells instead of splitting every word
        const ltr = [...row.items].sort((a, b) => a.x - b.x);
        const groups: TextSpan[][] = [];
        for (const sp of ltr) {
          const lastGroup = groups[groups.length - 1];
          if (!lastGroup) {
            groups.push([sp]);
            continue;
          }
          const prev = lastGroup[lastGroup.length - 1];
          const prevRight = prev.x + prev.width;
          const gap = sp.x - prevRight;
          const colThreshold = Math.max(10, Math.min(sp.height, prev.height) * 1.15);
          if (gap > colThreshold) {
            groups.push([sp]);
          } else {
            lastGroup.push(sp);
          }
        }

        const cells = groups
          .map((grp) => {
            const xCenter =
              (Math.min(...grp.map((g) => g.x)) + Math.max(...grp.map((g) => g.x + g.width))) / 2;
            const hasAr = grp.some((g) => /[\u0600-\u06FF]/.test(g.str));
            const joined = hasAr
              ? [...grp].sort((a, b) => (b.x + b.width / 2) - (a.x + a.width / 2)).map((g) => g.str).join(' ')
              : [...grp].sort((a, b) => a.x - b.x).map((g) => g.str).join(' ');
            const clean = normalizePdfArabicCell(joined);
            return { xCenter, text: clean };
          })
          .filter((c) => c.text.length > 0);

        if (cells.length === 0) return '';
        const hasArRow = cells.some((c) => /[\u0600-\u06FF]/.test(c.text));
        if (hasArRow) {
          cells.sort((a, b) => b.xCenter - a.xCenter);
        } else {
          cells.sort((a, b) => a.xCenter - b.xCenter);
        }
        return cells.map((c) => c.text).join(' | ');
      })
      .filter((line) => line.length > 0);
    if (formattedRows.length > 0) {
      pageTexts.push(`--- صفحة ${p} ---\n${formattedRows.join('\n')}`);
    }
  }

  return { text: pageTexts.join('\n\n').slice(0, 55000), pageCount };
}

export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('تعذر قراءة ملف PDF.'));
    reader.readAsDataURL(file);
  });
}

function hydrateRows(
  rawAccounts: Array<{
    name: string;
    partyType?: PartyType;
    phone?: string;
    category?: string;
    yerBalance?: number;
    sarBalance?: number;
    usdBalance?: number;
    notes?: string;
    confidence?: 'high' | 'medium' | 'low';
  }>,
  existingParties: Party[]
): SmartPdfAccountRow[] {
  return rawAccounts
    .map((acc, idx) => {
      const name = (acc.name || '').trim();
      if (!name) return null;
      const phone = (acc.phone || '').trim();
      const matched = matchAccountToExistingParty(name, phone, existingParties);
      const round2 = (v: unknown) => {
        const n = Number(v);
        return Number.isFinite(n) ? Number(n.toFixed(2)) : 0;
      };
      return {
        rowId: `pdf_acc_${Date.now()}_${idx}`,
        selected: true,
        name,
        partyType:
          acc.partyType === 'supplier' || acc.partyType === 'both'
            ? acc.partyType
            : matched?.partyType || 'customer',
        phone: phone || matched?.phone || '',
        category: (acc.category || matched?.category || 'عام').trim() || 'عام',
        yerBalance: round2(acc.yerBalance),
        sarBalance: round2(acc.sarBalance),
        usdBalance: round2(acc.usdBalance),
        notes: (acc.notes || '').trim(),
        confidence: acc.confidence || 'high',
        matchedPartyId: matched ? matched.id : null,
        matchedPartyName: matched ? matched.name : null,
        actionMode: matched ? 'update_opening' : 'create_new',
      } as SmartPdfAccountRow;
    })
    .filter((r): r is SmartPdfAccountRow => Boolean(r));
}

/**
 * Local deterministic offline parser fallback (when user has no internet connection)
 */
export function parseAccountsTextLocally(
  rawText: string,
  defaultCurrency: CurrencyCode,
  existingParties: Party[],
  pageCount = 1
): SmartPdfParseResponse {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => normalizeDigits(l))
    .filter((l) => l.length >= 3 && !/^---\s*صفحة/.test(l));

  const ignorePattern =
    /^(الاجمالي|الإجمالي|المجموع|صافي|إجمالي|صفحة|تاريخ|ميزان|كشف|اسم الحساب|اسم العميل|الرصيد|البيان|العملة|الرقم|م\s*\|)/i;

  const parsedMap = new Map<
    string,
    {
      name: string;
      phone: string;
      yerBalance: number;
      sarBalance: number;
      usdBalance: number;
      notes: string;
    }
  >();

  for (const line of lines) {
    if (ignorePattern.test(line.trim())) continue;

    // Extract phone number if present (7-14 digits starting with 7/05/00/+967/+966)
    let phone = '';
    const phoneMatch = line.match(/(?:\+?\d{1,3}[\s-]?)?(?:7\d{8}|0?5\d{8}|\d{9,12})/);
    let working = line;
    if (phoneMatch) {
      phone = phoneMatch[0].replace(/[\s-]/g, '');
      working = working.replace(phoneMatch[0], ' ');
    }

    // Detect currency hint on line
    let cur: CurrencyCode = defaultCurrency;
    if (/دولار|\$|usd/i.test(working)) cur = 'USD';
    else if (/سعودي|ر\.?\s*س|sar/i.test(working)) cur = 'SAR';
    else if (/يمني|ر\.?\s*ي|yer/i.test(working)) cur = 'YER';

    const isCreditHint = /\b(له|دائن|دائنه|cr)\b/i.test(working);
    const numMatches = working.match(/-?\(?[0-9]{1,3}(?:,[0-9]{3})*(?:\.[0-9]+)?\)?|-?[0-9]+(?:\.[0-9]+)?/g);
    if (!numMatches || numMatches.length === 0) continue;

    const numbers = numMatches
      .map((tok) => {
        const negParen = tok.startsWith('(') && tok.endsWith(')');
        const cleaned = tok.replace(/[(),]/g, '');
        const n = Number(cleaned);
        if (!Number.isFinite(n)) return null;
        return negParen ? -Math.abs(n) : n;
      })
      .filter((n): n is number => n !== null);

    if (numbers.length === 0) continue;

    // Extract clean account name by stripping numbers, currency words, pipes, and debit/credit words
    const nameCandidate = working
      .replace(/[|،,]+/g, ' ')
      .replace(/-?\(?[0-9]{1,3}(?:,[0-9]{3})*(?:\.[0-9]+)?\)?/g, ' ')
      .replace(/\b(ريال|يمني|سعودي|دولار|ر\.?\s*ي|ر\.?\s*س|yer|sar|usd|مدين|دائن|عليه|له|رصيد|افتتاحي|عميل|مورد)\b/gi, ' ')
      .replace(/[$]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    if (nameCandidate.length < 2) continue;

    let amount = numbers[numbers.length - 1];
    // If line has two numbers (like Debit | Credit), compute debit - credit
    if (numbers.length === 2 && numbers[0] >= 0 && numbers[1] >= 0 && !isCreditHint) {
      if (numbers[0] > 0 && numbers[1] === 0) amount = numbers[0];
      else if (numbers[1] > 0 && numbers[0] === 0) amount = -numbers[1];
      else amount = numbers[0] - numbers[1];
    } else if (isCreditHint && amount > 0) {
      amount = -amount;
    }

    const key = normalizeArabicAccountKey(nameCandidate);
    if (!key) continue;

    const existing = parsedMap.get(key) || {
      name: nameCandidate,
      phone,
      yerBalance: 0,
      sarBalance: 0,
      usdBalance: 0,
      notes: '',
    };
    if (!existing.phone && phone) existing.phone = phone;
    if (cur === 'YER') existing.yerBalance = Number((existing.yerBalance + amount).toFixed(2));
    if (cur === 'SAR') existing.sarBalance = Number((existing.sarBalance + amount).toFixed(2));
    if (cur === 'USD') existing.usdBalance = Number((existing.usdBalance + amount).toFixed(2));
    parsedMap.set(key, existing);
  }

  const rows = hydrateRows(
    Array.from(parsedMap.values()).map((r) => ({
      ...r,
      partyType: 'customer' as PartyType,
      category: 'عام',
      confidence: 'medium' as const,
    })),
    existingParties
  );

  return {
    detectedSummary: `تم الاستخراج المحلي (بدون إنترنت): ${rows.length} حساب`,
    rows,
    sourceMode: 'local_offline',
    pageCount,
  };
}

export async function analyzePdfOrTextAccountsSmart(params: {
  file?: File | null;
  pastedText?: string;
  defaultCurrency: CurrencyCode;
  existingParties: Party[];
  preferOfflineLocal?: boolean;
}): Promise<SmartPdfParseResponse> {
  const { file, pastedText, defaultCurrency, existingParties, preferOfflineLocal } = params;

  let extractedText = (pastedText || '').trim();
  let pdfBase64 = '';
  let pageCount = 1;
  let fileName = 'pasted-accounts.txt';

  if (file) {
    fileName = file.name || 'accounts.pdf';
    const isPdf = await isPdfFile(file);

    if (isPdf) {
      try {
        const pdfRes = await extractTextFromPdfFile(file);
        extractedText = pdfRes.text;
        pageCount = pdfRes.pageCount;
      } catch {
        // Still allow sending raw PDF directly to Gemini even if pdfjs fails on scanned PDF
      }

      // Skip huge base64 upload when crisp text was already extracted on large files (> 4.5MB)
      const shouldIncludePdfBinary =
        file.size <= 4.5 * 1024 * 1024 ||
        (file.size <= 9.5 * 1024 * 1024 && extractedText.length < 150);
      if (shouldIncludePdfBinary) {
        pdfBase64 = await fileToBase64(file);
      }
    } else {
      extractedText = await file.text();
    }
  }

  if (preferOfflineLocal || (typeof navigator !== 'undefined' && !navigator.onLine)) {
    if (!extractedText) {
      throw new Error(
        'الملف عبارة عن صور ممسوحة ضوئياً ويحتاج اتصالاً بالإنترنت ليقرأه المحلل الذكي.'
      );
    }
    return parseAccountsTextLocally(extractedText, defaultCurrency, existingParties, pageCount);
  }

  const basePayload = {
    fileName,
    defaultCurrency,
    existingNames: existingParties.map((p) => p.name).filter(Boolean).slice(0, 120),
  };

  type SmartAccountsPayload = {
    error?: string;
    detectedSummary?: string;
    model?: string;
    accounts?: Array<{
      name: string;
      partyType?: PartyType;
      phone?: string;
      category?: string;
      yerBalance?: number;
      sarBalance?: number;
      usdBalance?: number;
      notes?: string;
      confidence?: 'high' | 'medium' | 'low';
    }>;
  };

  const apiRes = await postSmartPdfJson<SmartAccountsPayload>({
    apiPath: '/api/smart-pdf-accounts',
    bodyObj: {
      ...basePayload,
      pdfBase64: pdfBase64 || undefined,
      extractedText: extractedText || undefined,
    },
    compactBodyObj:
      extractedText.length >= 25
        ? {
            ...basePayload,
            extractedText: extractedText.slice(0, 48000),
          }
        : undefined,
    timeoutMs: 60000,
  });

  if (apiRes.ok) {
    const rows = hydrateRows(apiRes.payload.accounts || [], existingParties);
    return {
      detectedSummary:
        apiRes.payload.detectedSummary ||
        `تم استخراج ${rows.length} حساب بدقة بواسطة الذكاء الاصطناعي.`,
      rows,
      sourceMode: 'gemini_ai',
      model: apiRes.payload.model,
      pageCount,
    };
  }

  if (extractedText) {
    const localFallback = parseAccountsTextLocally(
      extractedText,
      defaultCurrency,
      existingParties,
      pageCount
    );
    if (localFallback.rows.length > 0) {
      return localFallback;
    }
  }

  throw new Error(apiRes.error || 'تعذر تحليل الملف حالياً.');
}

export interface SmartDetectedInvoiceHeader {
  invoiceType: InvoiceType;
  paymentMethod: PaymentMethod;
  partyName: string;
  partyPhone: string;
  currency: CurrencyCode;
  date: string;
  discount: number;
  paidAmount: number;
  invoiceNo: string;
  notes: string;
}

export interface SmartDetectedProductItem {
  name: string;
  sku: string;
  barcode: string;
  imei: string;
  category: ProductCategory;
  brand: string;
  unit: string;
  qty: number;
  unitPrice: number;
  costPrice: number;
  retailPrice: number;
  discountAmount: number;
  notes: string;
}

export interface SmartPdfProductsInvoicesResponse {
  detectedSummary: string;
  invoiceHeader: SmartDetectedInvoiceHeader;
  items: SmartDetectedProductItem[];
  pageCount: number;
  model?: string;
}

function inferInvoiceHeaderFromText(
  rawText: string,
  defaultCurrency: CurrencyCode,
  mode: 'inventory' | 'invoice'
): SmartDetectedInvoiceHeader {
  const norm = normalizeDigits(rawText || '');
  const isSale = /فاتوره\s*مبيعات|مبيعات|sales?\s*invoice/i.test(norm);
  const isSaleReturn = /مرتجع\s*مبيعات/i.test(norm);
  const isPurchaseReturn = /مرتجع\s*مشتريات/i.test(norm);
  const invoiceType: InvoiceType = isSaleReturn
    ? 'sale_return'
    : isPurchaseReturn
    ? 'purchase_return'
    : isSale
    ? 'sale'
    : 'purchase';

  const paymentMethod: PaymentMethod = /آجل|ذمم|credit/i.test(norm)
    ? 'credit'
    : /شبكه|بنك|بطاقه|card|bank/i.test(norm)
    ? 'card'
    : mode === 'invoice'
    ? 'cash'
    : 'credit';

  let currency: CurrencyCode = defaultCurrency;
  if (/دولار|\$|usd/i.test(norm)) currency = 'USD';
  else if (/سعودي|ر\.?\s*س|sar/i.test(norm)) currency = 'SAR';
  else if (/يمني|ر\.?\s*ي|yer/i.test(norm)) currency = 'YER';

  const dateMatch = norm.match(/(20\d{2})[-/](\d{1,2})[-/](\d{1,2})/);
  const date = dateMatch
    ? `${dateMatch[1]}-${String(Number(dateMatch[2])).padStart(2, '0')}-${String(
        Number(dateMatch[3])
      ).padStart(2, '0')}`
    : '';

  const invNoMatch = norm.match(/(?:رقم الفاتورة|فاتورة رقم|INV[-_]?|Invoice\s*#?:?)\s*([A-Z0-9-]{3,24})/i);
  const invoiceNo = invNoMatch ? invNoMatch[1].trim() : '';

  const partyMatch = norm.match(/(?:العميل|المورد|السيد|اسم العميل|اسم المورد)\s*[:\-]\s*([^\n|]{2,60})/i);
  const partyName = partyMatch ? partyMatch[1].trim() : '';

  const phoneMatch = norm.match(/(?:\+?\d{1,3}[\s-]?)?(?:7\d{8}|0?5\d{8}|\d{9,12})/);
  const partyPhone = phoneMatch ? phoneMatch[0].replace(/[\s-]/g, '') : '';

  return {
    invoiceType,
    paymentMethod,
    partyName,
    partyPhone,
    currency,
    date,
    discount: 0,
    paidAmount: 0,
    invoiceNo,
    notes: '',
  };
}

export async function analyzePdfProductsAndInvoicesSmart(params: {
  file?: File | null;
  pastedText?: string;
  mode: 'inventory' | 'invoice';
  defaultCurrency: CurrencyCode;
  existingProducts: Product[];
  existingParties?: Party[];
}): Promise<SmartPdfProductsInvoicesResponse> {
  const { file, pastedText, mode, defaultCurrency, existingProducts, existingParties = [] } = params;

  let extractedText = (pastedText || '').trim();
  let pdfBase64 = '';
  let pageCount = 1;
  let fileName = 'products-invoice.pdf';

  if (file) {
    fileName = file.name || 'products-invoice.pdf';
    const isPdf = await isPdfFile(file);
    if (isPdf) {
      try {
        const pdfRes = await extractTextFromPdfFile(file);
        extractedText = pdfRes.text;
        pageCount = pdfRes.pageCount;
      } catch {
        // Still send raw PDF to Gemini even if local text extraction fails
      }
      const shouldIncludePdfBinary =
        file.size <= 4.5 * 1024 * 1024 ||
        (file.size <= 9.5 * 1024 * 1024 && extractedText.length < 150);
      if (shouldIncludePdfBinary) {
        pdfBase64 = await fileToBase64(file);
      }
    } else {
      extractedText = await file.text();
    }
  }

  const runLocalFallback = async (): Promise<SmartPdfProductsInvoicesResponse | null> => {
    try {
      let localItems: SmartDetectedProductItem[] = [];
      let detectedPages = pageCount;

      if (extractedText.trim()) {
        const structuredLines = extractedText
          .split(/\r?\n/)
          .map((t) => t.trim())
          .filter((t) => t.length > 0 && !/^---\s*صفحة/.test(t))
          .map((t) => ({
            page: 1,
            text: t,
            cells: t.split(/\s*\|\s*|\t+/).map((c) => c.trim()).filter(Boolean),
          }));
        const parsedLocal = parseStructuredLinesDetailed(structuredLines, existingProducts);
        localItems = parsedLocal.items.map((it) => ({
          name: it.name,
          sku: it.sku,
          barcode: it.barcode,
          imei: it.imei,
          category: it.category,
          brand: it.brand,
          unit: it.unit || 'قطعة',
          qty: it.qty,
          unitPrice: it.unitPrice,
          costPrice: it.costPrice,
          retailPrice: it.retailPrice,
          discountAmount: it.discountAmount,
          notes: it.notes,
        }));
      }

      if (localItems.length === 0 && file) {
        const fileRes = await parseProductFile(file, existingProducts);
        detectedPages = fileRes.pageCount || pageCount;
        if (!extractedText && fileRes.rawLines.length > 0) {
          extractedText = fileRes.rawLines.map((l) => l.text).join('\n');
        }
        localItems = fileRes.items.map((it) => ({
          name: it.name,
          sku: it.sku,
          barcode: it.barcode,
          imei: it.imei,
          category: it.category,
          brand: it.brand,
          unit: it.unit || 'قطعة',
          qty: it.qty,
          unitPrice: it.unitPrice,
          costPrice: it.costPrice,
          retailPrice: it.retailPrice,
          discountAmount: it.discountAmount,
          notes: it.notes,
        }));
      }

      if (localItems.length > 0) {
        return {
          detectedSummary: `تم استخراج ${localItems.length} صنف عبر القراءة المحلية للملف.`,
          invoiceHeader: inferInvoiceHeaderFromText(extractedText, defaultCurrency, mode),
          items: localItems,
          pageCount: detectedPages,
          model: 'local-offline-parser',
        };
      }
    } catch {
      // Ignore local fallback error and surface primary error
    }
    return null;
  };

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    const offline = await runLocalFallback();
    if (offline) return offline;
    throw new Error('أنت غير متصل بالإنترنت والملف لا يحتوي على نص قابل للقراءة محلياً.');
  }

  const basePayload = {
    fileName,
    mode,
    defaultCurrency,
    existingProducts: existingProducts.slice(0, 100).map((p) => ({
      name: p.name,
      sku: p.sku,
      barcode: p.barcode,
    })),
    existingParties: existingParties.slice(0, 80).map((p) => p.name),
  };

  type SmartProductsPayload = {
    error?: string;
    detectedSummary?: string;
    invoiceHeader?: SmartDetectedInvoiceHeader;
    items?: SmartDetectedProductItem[];
    model?: string;
  };

  const apiRes = await postSmartPdfJson<SmartProductsPayload>({
    apiPath: '/api/smart-pdf-products-invoices',
    bodyObj: {
      ...basePayload,
      pdfBase64: pdfBase64 || undefined,
      extractedText: extractedText || undefined,
    },
    compactBodyObj:
      extractedText.length >= 25
        ? {
            ...basePayload,
            extractedText: extractedText.slice(0, 48000),
          }
        : undefined,
    timeoutMs: 60000,
  });

  if (apiRes.ok) {
    return {
      detectedSummary:
        apiRes.payload.detectedSummary ||
        `تم تحليل الملف ذكياً واستخراج ${(apiRes.payload.items || []).length} صنف.`,
      invoiceHeader: apiRes.payload.invoiceHeader || {
        invoiceType: 'purchase',
        paymentMethod: 'credit',
        partyName: '',
        partyPhone: '',
        currency: defaultCurrency,
        date: '',
        discount: 0,
        paidAmount: 0,
        invoiceNo: '',
        notes: '',
      },
      items: apiRes.payload.items || [],
      pageCount,
      model: apiRes.payload.model,
    };
  }

  const offlineFallback = await runLocalFallback();
  if (offlineFallback) {
    return offlineFallback;
  }

  throw new Error(apiRes.error || 'تعذر التحليل الذكي للملف.');
}
