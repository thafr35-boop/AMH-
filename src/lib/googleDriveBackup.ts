import {
  clearGoogleDriveAccessToken,
  getGoogleDriveAccessToken,
} from './firebase';
import type { FullBackupPayload } from '../types/amh';

export const AMH_DRIVE_FOLDER_NAME = 'محاسب AMH';
const DRIVE_META_STORAGE_PREFIX = 'amh_drive_backup_meta_v1_';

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
  if (typeof CompressionStream === 'undefined') {
    return { bytes: rawBytes, gzipped: false, mimeType: 'application/json' };
  }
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
    return { bytes: rawBytes, gzipped: false, mimeType: 'application/json' };
  } catch {
    return { bytes: rawBytes, gzipped: false, mimeType: 'application/json' };
  }
}

async function decompressIfGzipped(buf: ArrayBuffer, mimeTypeHint = ''): Promise<string> {
  const bytes = new Uint8Array(buf);
  const hasGzipMagic = bytes.byteLength >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
  const looksGzip = hasGzipMagic || mimeTypeHint.toLowerCase().includes('gzip');
  if (looksGzip && typeof DecompressionStream !== 'undefined') {
    const ds = new DecompressionStream('gzip');
    const writer = ds.writable.getWriter();
    await writer.write(bytes);
    await writer.close();
    return await new Response(ds.readable).text();
  }
  if (hasGzipMagic) {
    throw new Error('المتصفح لا يدعم فك ضغط ملفات .json.gz — يرجى تحديث المتصفح أو استعادة نسخة غير مضغوطة.');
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

function assertValidDriveToken(): string {
  const token = getGoogleDriveAccessToken();
  if (!token) {
    throw Object.assign(new Error('يرجى ربط صلاحية Google Drive أولاً.'), { needsAuth: true });
  }
  return token;
}

async function driveFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const token = assertValidDriveToken();
  const headers = new Headers(init.headers || {});
  headers.set('Authorization', `Bearer ${token}`);
  const res = await fetch(url, { ...init, headers });
  if (res.status === 401) {
    clearGoogleDriveAccessToken();
    throw Object.assign(
      new Error('انتهت جلسة Google Drive — اضغط على «ربط Google Drive» للمتابعة.'),
      { needsAuth: true, status: 401 }
    );
  }
  return res;
}

export async function ensureAmhDriveFolder(): Promise<string> {
  const q = encodeURIComponent(
    `name = '${AMH_DRIVE_FOLDER_NAME.replace(/'/g, "\\'")}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`
  );
  const searchRes = await driveFetch(
    `https://www.googleapis.com/drive/v3/files?q=${q}&fields=files(id,name)&pageSize=5&spaces=drive`
  );
  if (searchRes.ok) {
    const json = (await searchRes.json()) as { files?: Array<{ id?: string; name?: string }> };
    const existingId = json.files?.[0]?.id;
    if (existingId) return existingId;
  }

  const createRes = await driveFetch('https://www.googleapis.com/drive/v3/files?fields=id,name', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: AMH_DRIVE_FOLDER_NAME,
      mimeType: 'application/vnd.google-apps.folder',
      appProperties: { amhApp: '1', amhFolder: 'backups' },
    }),
  });
  if (!createRes.ok) {
    const errText = await createRes.text().catch(() => '');
    throw new Error(`تعذر إنشاء مجلد «${AMH_DRIVE_FOLDER_NAME}» على Google Drive (${createRes.status}). ${errText.slice(0, 120)}`);
  }
  const created = (await createRes.json()) as { id?: string };
  if (!created.id) {
    throw new Error('لم يتم إرجاع معرّف مجلد Google Drive.');
  }
  return created.id;
}

export async function uploadDataSnapshotToGoogleDrive(params: {
  uid: string;
  payload: FullBackupPayload;
  triggerType: 'hourly' | 'manual' | 'auto_daily' | 'pre_restore';
}): Promise<{ ok: true; file: DriveBackupFileEntry; meta: DriveBackupMeta }> {
  const folderId = await ensureAmhDriveFolder();
  const now = new Date();
  const jsonText = JSON.stringify(params.payload);
  const { bytes, gzipped, mimeType } = await compressTextGzipIfSupported(jsonText);
  const fileName = formatDriveBackupFileName(now, gzipped);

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

  let uploadRes: Response;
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
    uploadRes = await driveFetch(uploadUrl, {
      method: 'PUT',
      headers: {
        'Content-Type': mimeType,
      },
      body: new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer], { type: mimeType }),
    });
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
    uploadRes = await driveFetch(
      'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,createdTime,modifiedTime,size,mimeType',
      {
        method: 'POST',
        headers: {
          'Content-Type': `multipart/related; boundary=${boundary}`,
        },
        body: multipartBlob,
      }
    );
  }

  if (!uploadRes.ok) {
    const errText = await uploadRes.text().catch(() => '');
    throw new Error(`تعذر رفع النسخة إلى Google Drive (${uploadRes.status}). ${errText.slice(0, 120)}`);
  }

  const saved = (await uploadRes.json()) as {
    id?: string;
    name?: string;
    createdTime?: string;
    modifiedTime?: string;
    size?: string;
    mimeType?: string;
  };
  const entry: DriveBackupFileEntry = {
    id: String(saved.id || ''),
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
  return { ok: true, file: entry, meta };
}

export async function listGoogleDriveBackups(): Promise<DriveBackupFileEntry[]> {
  const folderId = await ensureAmhDriveFolder();
  const q = encodeURIComponent(
    `'${folderId}' in parents and trashed = false and (mimeType = 'application/json' or mimeType = 'application/gzip' or name contains 'AMH_Data_')`
  );
  const res = await driveFetch(
    `https://www.googleapis.com/drive/v3/files?q=${q}&orderBy=createdTime desc&pageSize=30&fields=files(id,name,createdTime,modifiedTime,size,mimeType)`
  );
  if (!res.ok) {
    throw new Error(`تعذر جلب قائمة النسخ من Google Drive (${res.status}).`);
  }
  const json = (await res.json()) as {
    files?: Array<{
      id?: string;
      name?: string;
      createdTime?: string;
      modifiedTime?: string;
      size?: string;
      mimeType?: string;
    }>;
  };
  return (json.files || [])
    .filter((f) => Boolean(f.id))
    .map((f) => ({
      id: String(f.id),
      name: String(f.name || 'AMH_Data.json'),
      createdTime: String(f.createdTime || ''),
      modifiedTime: String(f.modifiedTime || f.createdTime || ''),
      sizeBytes: Number(f.size) || 0,
      mimeType: String(f.mimeType || 'application/json'),
    }));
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
