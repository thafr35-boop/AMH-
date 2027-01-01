import { gunzipSync, gzipSync, strFromU8, strToU8 } from 'fflate';
import {
  clearGoogleDriveAccessToken,
  getGoogleDriveAccessToken,
  requestSilentDriveTokenRefresh,
} from './firebase';
import type { FullBackupPayload } from '../types/amh';
import { isPhoneReadOnlyMode, PHONE_READ_ONLY_MESSAGE } from './appMode';

export const AMH_DRIVE_FOLDER_NAME = 'نسخ محاسب AMH الجديدة';
const DRIVE_META_STORAGE_PREFIX = 'amh_drive_backup_meta_v1_';
let cachedDriveFolderId: string | null = null;
let ensureFolderInFlight: Promise<string> | null = null;

export interface DriveBackupFileEntry {
  id: string;
  name: string;
  createdTime: string;
  modifiedTime: string;
  sizeBytes: number;
  mimeType: string;
}

export interface DriveBackupMeta {
  lastBackupAtIso: string;
  lastBackupLabel: string;
  lastFileName: string;
  lastFileId: string;
  folderId: string;
}

export function formatDriveBackupFileName(date = new Date(), gzipped = false): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const y = date.getFullYear();
  const m = pad(date.getMonth() + 1);
  const d = pad(date.getDate());
  const hh = pad(date.getHours());
  const mm = pad(date.getMinutes());
  return `AMH_Data_${y}-${m}-${d}_${hh}-${mm}.json${gzipped ? '.gz' : ''}`;
}

const RESUMABLE_UPLOAD_THRESHOLD_BYTES = 4.5 * 1024 * 1024;

async function compressTextGzipIfSupported(text: string): Promise<{
  bytes: Uint8Array;
  gzipped: boolean;
  mimeType: string;
}> {
  const rawBytes = new TextEncoder().encode(text);
  if (typeof CompressionStream !== 'undefined') {
    try {
      const cs = new CompressionStream('gzip');
      const writer = cs.writable.getWriter();
      await writer.write(rawBytes);
      await writer.close();
      const buf = await new Response(cs.readable).arrayBuffer();
      const gzBytes = new Uint8Array(buf);
      if (gzBytes.byteLength > 0 && gzBytes.byteLength < rawBytes.byteLength) {
        return { bytes: gzBytes, gzipped: true, mimeType: 'application/gzip' };
      }
    } catch {
      // fall through to fflate
    }
  }
  try {
    const gzBytes = gzipSync(strToU8(text), { level: 6 });
    if (gzBytes.byteLength > 0 && gzBytes.byteLength < rawBytes.byteLength) {
      return { bytes: gzBytes, gzipped: true, mimeType: 'application/gzip' };
    }
  } catch {
    // ignore
  }
  return { bytes: rawBytes, gzipped: false, mimeType: 'application/json' };
}

async function decompressIfGzipped(buf: ArrayBuffer, mimeTypeHint = ''): Promise<string> {
  const bytes = new Uint8Array(buf);
  const hasGzipMagic = bytes.byteLength >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
  const looksGzip = hasGzipMagic || mimeTypeHint.toLowerCase().includes('gzip');
  if (looksGzip && typeof DecompressionStream !== 'undefined') {
    try {
      const ds = new DecompressionStream('gzip');
      const writer = ds.writable.getWriter();
      await writer.write(bytes);
      await writer.close();
      return await new Response(ds.readable).text();
    } catch {
      // Fallback to fflate gunzipSync below
    }
  }
  if (looksGzip) {
    try {
      return strFromU8(gunzipSync(bytes));
    } catch {
      if (hasGzipMagic) {
        throw new Error('ملف النسخة المضغوطة في Google Drive تالف أو تعذر فك ضغطه.');
      }
    }
  }
  return new TextDecoder('utf-8').decode(bytes);
}

export function formatDriveTimestampArabic(date = new Date()): string {
  try {
    return new Intl.DateTimeFormat('ar-EG', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(date);
  } catch {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }
}

export function readStoredDriveBackupMeta(uid: string | null | undefined): DriveBackupMeta | null {
  if (typeof window === 'undefined' || !uid) return null;
  try {
    const raw = window.localStorage.getItem(`${DRIVE_META_STORAGE_PREFIX}${uid}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<DriveBackupMeta>;
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      lastBackupAtIso: String(parsed.lastBackupAtIso || ''),
      lastBackupLabel: String(parsed.lastBackupLabel || ''),
      lastFileName: String(parsed.lastFileName || ''),
      lastFileId: String(parsed.lastFileId || ''),
      folderId: String(parsed.folderId || ''),
    };
  } catch {
    return null;
  }
}

function saveStoredDriveBackupMeta(uid: string, meta: DriveBackupMeta): void {
  if (typeof window === 'undefined' || !uid) return;
  try {
    window.localStorage.setItem(`${DRIVE_META_STORAGE_PREFIX}${uid}`, JSON.stringify(meta));
  } catch {
    // ignore storage quota errors
  }
}

async function assertValidDriveToken(): Promise<string> {
  let token = getGoogleDriveAccessToken();
  if (!token) {
    token = await requestSilentDriveTokenRefresh();
  }
  if (!token) {
    throw Object.assign(new Error('يرجى ربط صلاحية Google Drive أولاً.'), { needsAuth: true });
  }
  return token;
}

async function driveFetch(url: string, init: RequestInit = {}, retried = false): Promise<Response> {
  const token = await assertValidDriveToken();
  const headers = new Headers(init.headers || {});
  headers.set('Authorization', `Bearer ${token}`);
  const res = await fetch(url, { ...init, headers });

  if ((res.status === 401 || res.status === 403) && !retried) {
    let isQuotaFull = false;
    if (res.status === 403) {
      const errBody = await res.clone().text().catch(() => '');
      if (/storageQuotaExceeded/i.test(errBody)) {
        isQuotaFull = true;
      }
    }
    if (isQuotaFull) {
      throw new Error(
        'مساحة تخزين Google Drive ممتلئة ولا تسمح بحفظ نسخ إضافية — فرّغ بعض المساحة أو احذف نسخاً قديمة.'
      );
    }
    const refreshed = await requestSilentDriveTokenRefresh();
    if (refreshed) {
      return driveFetch(url, init, true);
    }
  }

  if (res.status === 401 || res.status === 403) {
    if (res.status === 403) {
      const errBody = await res.clone().text().catch(() => '');
      if (/storageQuotaExceeded/i.test(errBody)) {
        throw new Error(
          'مساحة تخزين Google Drive ممتلئة ولا تسمح بحفظ نسخ إضافية — فرّغ بعض المساحة أو احذف نسخاً قديمة.'
        );
      }
    }
    clearGoogleDriveAccessToken({ wipePersisted: true });
    throw Object.assign(
      new Error('انتهت جلسة Google Drive أو يلزم تجديد الصلاحية — اضغط على «ربط Google Drive» للمتابعة.'),
      { needsAuth: true, status: res.status }
    );
  }
  return res;
}

export async function findAmhDriveFolderId(): Promise<string | null> {
  if (cachedDriveFolderId) {
    // Verify cached folder still exists and is not trashed
    try {
      const checkRes = await driveFetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(cachedDriveFolderId)}?fields=id,name,trashed`
      );
      if (checkRes.ok) {
        const meta = (await checkRes.json()) as { id?: string; trashed?: boolean };
        if (meta.id && !meta.trashed) return meta.id;
      }
    } catch (err) {
      if ((err as { needsAuth?: boolean } | null)?.needsAuth) {
        throw err;
      }
      // fall through to search
    }
    cachedDriveFolderId = null;
  }

  const q = encodeURIComponent(
    `name = '${AMH_DRIVE_FOLDER_NAME.replace(/'/g, "\\'")}' and mimeType = 'application/vnd.google-apps.folder' and 'root' in parents and trashed = false`
  );
  const searchRes = await driveFetch(
    `https://www.googleapis.com/drive/v3/files?q=${q}&orderBy=createdTime asc&fields=files(id,name,createdTime)&pageSize=10&spaces=drive`
  );
  if (searchRes.ok) {
    const json = (await searchRes.json()) as { files?: Array<{ id?: string; name?: string }> };
    const existingId = json.files?.[0]?.id;
    if (existingId) {
      cachedDriveFolderId = existingId;
      return existingId;
    }
  }
  return null;
}

export async function ensureAmhDriveFolder(): Promise<string> {
  if (ensureFolderInFlight) return ensureFolderInFlight;
  const task = (async () => {
    const existing = await findAmhDriveFolderId();
    if (existing) return existing;

    const createRes = await driveFetch('https://www.googleapis.com/drive/v3/files?fields=id,name', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: AMH_DRIVE_FOLDER_NAME,
        mimeType: 'application/vnd.google-apps.folder',
        parents: ['root'],
        appProperties: { amhApp: '1', amhFolder: 'backups_new' },
      }),
    });
    if (!createRes.ok) {
      const errText = await createRes.text().catch(() => '');
      throw new Error(
        `تعذر إنشاء مجلد «${AMH_DRIVE_FOLDER_NAME}» على Google Drive (${createRes.status}). ${errText.slice(0, 160)}`
      );
    }
    const created = (await createRes.json()) as { id?: string };
    if (!created.id) {
      throw new Error(`لم يتم إرجاع معرّف مجلد «${AMH_DRIVE_FOLDER_NAME}» من Google Drive.`);
    }
    cachedDriveFolderId = created.id;
    return created.id;
  })();
  ensureFolderInFlight = task;
  try {
    return await task;
  } finally {
    ensureFolderInFlight = null;
  }
}

export async function uploadDataSnapshotToGoogleDrive(params: {
  uid: string;
  payload: FullBackupPayload;
  triggerType: 'hourly' | 'manual' | 'auto_daily' | 'pre_restore';
  onProgress?: (pct: number, stageLabel: string) => void;
}): Promise<{ ok: true; file: DriveBackupFileEntry; meta: DriveBackupMeta; prunedCount?: number }> {
  if (isPhoneReadOnlyMode()) {
    throw new Error(PHONE_READ_ONLY_MESSAGE);
  }
  params.onProgress?.(10, `جارٍ التحقق من مجلد «${AMH_DRIVE_FOLDER_NAME}»...`);
  const folderId = await ensureAmhDriveFolder();
  const now = new Date();
  params.onProgress?.(25, 'جارٍ تجهيز وضغط البيانات (.json.gz)...');
  const jsonText = JSON.stringify(params.payload);
  const { bytes, gzipped, mimeType } = await compressTextGzipIfSupported(jsonText);
  const fileName = formatDriveBackupFileName(now, gzipped);
  params.onProgress?.(55, `جارٍ الرفع إلى مجلد «${AMH_DRIVE_FOLDER_NAME}»...`);

  const metadata = {
    name: fileName,
    mimeType,
    parents: [folderId],
    appProperties: {
      amhApp: '1',
      amhTrigger: params.triggerType,
      amhUid: params.uid.slice(0, 64),
      amhCompression: gzipped ? 'gzip' : 'none',
    },
  };

  const formatDriveBytes = (b: number) => {
    if (!Number.isFinite(b) || b <= 0) return '0 B';
    if (b < 1024) return `${Math.round(b)} B`;
    if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
    return `${(b / (1024 * 1024)).toFixed(2)} MB`;
  };

  const xhrUploadWithProgress = async (
    url: string,
    method: 'POST' | 'PUT',
    headers: Record<string, string>,
    body: Blob
  ): Promise<{ ok: boolean; status: number; text: string }> => {
    let token = getGoogleDriveAccessToken();
    if (!token) {
      token = await requestSilentDriveTokenRefresh();
    }
    if (!token) {
      throw Object.assign(
        new Error('انتهت جلسة Google Drive — اضغط على «ربط Google Drive» لإعادة التفعيل.'),
        { needsAuth: true, status: 401 }
      );
    }

    const sendOnce = (bearer: string) =>
      new Promise<{ ok: boolean; status: number; text: string }>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        let settled = false;
        const done = (fn: () => void) => {
          if (settled) return;
          settled = true;
          fn();
        };
        xhr.open(method, url, true);
        xhr.timeout = 180_000;
        xhr.setRequestHeader('Authorization', `Bearer ${bearer}`);
        Object.entries(headers).forEach(([k, v]) => {
          xhr.setRequestHeader(k, v);
        });
        xhr.upload.onprogress = (ev) => {
          if (ev.lengthComputable && ev.total > 0) {
            const rawPct = Math.min(99, Math.max(0, Math.round((ev.loaded / ev.total) * 100)));
            const mapped = 45 + Math.round((rawPct / 100) * 48);
            params.onProgress?.(
              mapped,
              `جارٍ الرفع إلى مجلد «${AMH_DRIVE_FOLDER_NAME}»: ${formatDriveBytes(ev.loaded)} / ${formatDriveBytes(ev.total)} (${rawPct}%)`
            );
          }
        };
        xhr.onload = () => {
          done(() =>
            resolve({
              ok: xhr.status >= 200 && xhr.status < 300,
              status: xhr.status,
              text: xhr.responseText || '',
            })
          );
        };
        xhr.onerror = () => done(() => reject(new Error('تعذر الاتصال بخوادم Google Drive أثناء الرفع.')));
        xhr.ontimeout = () => done(() => reject(new Error('انتهت مهلة رفع النسخة إلى Google Drive.')));
        xhr.send(body);
      });

    let res = await sendOnce(token);
    if (
      res.status === 401 ||
      (res.status === 403 && !/storageQuotaExceeded/i.test(res.text))
    ) {
      const refreshed = await requestSilentDriveTokenRefresh();
      if (refreshed) {
        res = await sendOnce(refreshed);
      }
    }
    if (res.status === 401 || res.status === 403) {
      if (res.status === 403 && /storageQuotaExceeded/i.test(res.text)) {
        throw new Error(
          'مساحة تخزين Google Drive ممتلئة — فرّغ بعض المساحة أو احذف نسخاً قديمة.'
        );
      }
      if (res.status === 403 && !/auth|token|permission|insufficient/i.test(res.text)) {
        throw new Error(
          `رفض Google Drive رفع النسخة (403). ${res.text.slice(0, 160)}`
        );
      }
      throw Object.assign(
        new Error('انتهت جلسة Google Drive أو يلزم تجديد الصلاحية — اضغط على «ربط Google Drive» للمتابعة.'),
        { needsAuth: true, status: res.status }
      );
    }
    return res;
  };

  let uploadOutcome: { ok: boolean; status: number; text: string };
  if (bytes.byteLength > RESUMABLE_UPLOAD_THRESHOLD_BYTES) {
    const initRes = await driveFetch(
      'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,createdTime,modifiedTime,size,mimeType',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json; charset=UTF-8',
          'X-Upload-Content-Type': mimeType,
          'X-Upload-Content-Length': String(bytes.byteLength),
        },
        body: JSON.stringify(metadata),
      }
    );
    if (!initRes.ok) {
      const errText = await initRes.text().catch(() => '');
      throw new Error(`تعذر بدء الرفع القابل للاستئناف إلى Google Drive (${initRes.status}). ${errText.slice(0, 120)}`);
    }
    const uploadUrl = initRes.headers.get('Location');
    if (!uploadUrl) {
      throw new Error('لم يتم استلام رابط الرفع القابل للاستئناف من Google Drive.');
    }
    const payloadBlob = new Blob(
      [bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer],
      { type: mimeType }
    );
    if (typeof XMLHttpRequest !== 'undefined') {
      uploadOutcome = await xhrUploadWithProgress(
        uploadUrl,
        'PUT',
        { 'Content-Type': mimeType },
        payloadBlob
      );
    } else {
      const uploadRes = await driveFetch(uploadUrl, {
        method: 'PUT',
        headers: { 'Content-Type': mimeType },
        body: payloadBlob,
      });
      uploadOutcome = {
        ok: uploadRes.ok,
        status: uploadRes.status,
        text: await uploadRes.text().catch(() => ''),
      };
    }
  } else {
    const boundary = `-------amh_drive_bkp_${Date.now().toString(36)}`;
    const preamble = new TextEncoder().encode(
      `--${boundary}\r\n` +
        `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
        `${JSON.stringify(metadata)}\r\n` +
        `--${boundary}\r\n` +
        `Content-Type: ${mimeType}\r\n\r\n`
    );
    const epilogue = new TextEncoder().encode(`\r\n--${boundary}--`);
    const multipartBlob = new Blob(
      [
        preamble,
        bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
        epilogue,
      ],
      { type: `multipart/related; boundary=${boundary}` }
    );
    const multipartUrl =
      'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,createdTime,modifiedTime,size,mimeType';
    if (typeof XMLHttpRequest !== 'undefined') {
      uploadOutcome = await xhrUploadWithProgress(
        multipartUrl,
        'POST',
        { 'Content-Type': `multipart/related; boundary=${boundary}` },
        multipartBlob
      );
    } else {
      const uploadRes = await driveFetch(multipartUrl, {
        method: 'POST',
        headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
        body: multipartBlob,
      });
      uploadOutcome = {
        ok: uploadRes.ok,
        status: uploadRes.status,
        text: await uploadRes.text().catch(() => ''),
      };
    }
  }

  if (!uploadOutcome.ok) {
    throw new Error(
      `تعذر رفع النسخة إلى Google Drive (${uploadOutcome.status}). ${uploadOutcome.text.slice(0, 180)}`
    );
  }

  let saved: {
    id?: string;
    name?: string;
    createdTime?: string;
    modifiedTime?: string;
    size?: string;
    mimeType?: string;
  };
  try {
    saved = JSON.parse(uploadOutcome.text || '{}') as typeof saved;
  } catch {
    throw new Error(
      `استجاب Google Drive برد غير صالح بعد الرفع (${uploadOutcome.status}) — يرجى إعادة المحاولة.`
    );
  }
  if (!saved.id || typeof saved.id !== 'string' || !saved.id.trim()) {
    throw new Error(
      `لم يُرجع Google Drive معرّفاً (file.id) للملف المرفوع داخل مجلد «${AMH_DRIVE_FOLDER_NAME}».`
    );
  }
  const entry: DriveBackupFileEntry = {
    id: String(saved.id),
    name: String(saved.name || fileName),
    createdTime: String(saved.createdTime || now.toISOString()),
    modifiedTime: String(saved.modifiedTime || now.toISOString()),
    sizeBytes: Number(saved.size) || bytes.byteLength,
    mimeType: String(saved.mimeType || mimeType),
  };
  const meta: DriveBackupMeta = {
    lastBackupAtIso: now.toISOString(),
    lastBackupLabel: formatDriveTimestampArabic(now),
    lastFileName: entry.name,
    lastFileId: entry.id,
    folderId,
  };
  saveStoredDriveBackupMeta(params.uid, meta);
  params.onProgress?.(88, 'جارٍ التحقق وتنظيف النسخ القديمة...');
  let prunedCount = 0;
  try {
    prunedCount = await pruneGoogleDriveBackups({
      folderId,
      keepFileIds: [entry.id],
    });
  } catch {
    // Smart pruning is best-effort and must never fail a successful upload
  }
  params.onProgress?.(100, 'تم رفع النسخة والتحقق من سلامتها ✓');
  return { ok: true, file: entry, meta, prunedCount };
}

export function isPinnedDriveBackupFileName(name: string): boolean {
  return /_PINNED_/i.test(String(name || ''));
}

/**
 * Pure retention selector for Smart Auto-Pruning:
 * Keeps newest 24 hourly + 14 daily + 1 monthly per month.
 * ALWAYS preserves `_PINNED_` backups and any ID in `keepFileIds`.
 */
export function selectDriveBackupsToPrune(
  files: DriveBackupFileEntry[],
  keepFileIds: string[] = []
): DriveBackupFileEntry[] {
  const protectedIds = new Set<string>(keepFileIds.filter(Boolean));
  const sorted = [...files].sort((a, b) => {
    const ta = Date.parse(a.createdTime || a.modifiedTime || '') || 0;
    const tb = Date.parse(b.createdTime || b.modifiedTime || '') || 0;
    return tb - ta;
  });

  const keepIds = new Set<string>(protectedIds);
  const hourlyBuckets = new Set<string>();
  const dailyBuckets = new Set<string>();
  const monthlyBuckets = new Set<string>();

  for (const f of sorted) {
    if (!f.id) continue;
    if (isPinnedDriveBackupFileName(f.name) || protectedIds.has(f.id)) {
      keepIds.add(f.id);
      continue;
    }
    const ts = Date.parse(f.createdTime || f.modifiedTime || '');
    if (!Number.isFinite(ts) || ts <= 0) {
      keepIds.add(f.id);
      continue;
    }
    const d = new Date(ts);
    const pad = (n: number) => String(n).padStart(2, '0');
    const hourKey = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}-${pad(d.getUTCHours())}`;
    const dayKey = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
    const monthKey = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`;

    let keep = false;
    if (!hourlyBuckets.has(hourKey) && hourlyBuckets.size < 24) {
      hourlyBuckets.add(hourKey);
      keep = true;
    }
    if (!dailyBuckets.has(dayKey) && dailyBuckets.size < 14) {
      dailyBuckets.add(dayKey);
      keep = true;
    }
    if (!monthlyBuckets.has(monthKey)) {
      monthlyBuckets.add(monthKey);
      keep = true;
    }
    if (keep) keepIds.add(f.id);
  }

  return sorted.filter((f) => f.id && !keepIds.has(f.id));
}

export async function pruneGoogleDriveBackups(params?: {
  folderId?: string;
  keepFileIds?: string[];
}): Promise<number> {
  if (isPhoneReadOnlyMode()) return 0;
  const folderId = params?.folderId || (await ensureAmhDriveFolder());
  const allFiles = await listGoogleDriveBackupsInternal(folderId, 200);
  const toDelete = selectDriveBackupsToPrune(allFiles, params?.keepFileIds || []);
  let deleted = 0;
  for (const f of toDelete) {
    try {
      const delRes = await driveFetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(f.id)}`,
        { method: 'DELETE' }
      );
      if (delRes.ok || delRes.status === 404) deleted += 1;
    } catch {
      // Skip individual delete failures gracefully
    }
  }
  return deleted;
}

async function listGoogleDriveBackupsInternal(
  folderId: string,
  pageSize = 200
): Promise<DriveBackupFileEntry[]> {
  const q = encodeURIComponent(
    `'${folderId}' in parents and mimeType != 'application/vnd.google-apps.folder' and trashed = false`
  );
  const collected: DriveBackupFileEntry[] = [];
  let pageToken = '';
  let loops = 0;
  do {
    const tokenParam = pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '';
    const res = await driveFetch(
      `https://www.googleapis.com/drive/v3/files?q=${q}&orderBy=createdTime desc&pageSize=${Math.min(200, Math.max(10, pageSize))}&fields=nextPageToken,files(id,name,createdTime,modifiedTime,size,mimeType)${tokenParam}`
    );
    if (!res.ok) {
      throw new Error(`تعذر جلب قائمة النسخ من Google Drive (${res.status}).`);
    }
    const json = (await res.json()) as {
      nextPageToken?: string;
      files?: Array<{
        id?: string;
        name?: string;
        createdTime?: string;
        modifiedTime?: string;
        size?: string;
        mimeType?: string;
      }>;
    };
    for (const f of json.files || []) {
      if (!f.id) continue;
      collected.push({
        id: String(f.id),
        name: String(f.name || 'AMH_Data.json'),
        createdTime: String(f.createdTime || ''),
        modifiedTime: String(f.modifiedTime || f.createdTime || ''),
        sizeBytes: Number(f.size) || 0,
        mimeType: String(f.mimeType || 'application/json'),
      });
    }
    pageToken = String(json.nextPageToken || '');
    loops += 1;
  } while (pageToken && collected.length < 1000 && loops < 10);
  return collected;
}

export async function listGoogleDriveBackups(): Promise<DriveBackupFileEntry[]> {
  const folderId = await findAmhDriveFolderId();
  if (!folderId) return [];
  const files = await listGoogleDriveBackupsInternal(folderId, 60);
  return files.slice(0, 60);
}

export async function downloadGoogleDriveBackupPayload(fileId: string): Promise<FullBackupPayload> {
  const safeId = String(fileId || '').trim().replace(/[^A-Za-z0-9_-]/g, '');
  if (!safeId) throw new Error('معرّف ملف النسخة الاحتياطية غير صالح.');

  const res = await driveFetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(safeId)}?alt=media`
  );
  if (!res.ok) {
    throw new Error(`تعذر تنزيل النسخة من Google Drive (${res.status}).`);
  }
  const buf = await res.arrayBuffer();
  const contentType = res.headers.get('content-type') || '';
  const text = await decompressIfGzipped(buf, contentType);
  const parsed = JSON.parse(text) as FullBackupPayload;
  if (
    !parsed ||
    typeof parsed !== 'object' ||
    !(
      Array.isArray(parsed.accounts) ||
      Array.isArray(parsed.parties) ||
      Array.isArray(parsed.invoices) ||
      Array.isArray(parsed.vouchers) ||
      Boolean(parsed.counts)
    )
  ) {
    throw new Error('ملف النسخة الاحتياطية غير صالح أو لا يطابق صيغة AMH.');
  }
  return parsed;
}
