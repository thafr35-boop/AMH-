import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import JSZip from 'jszip';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

function resolveLiveSetupVersion(): { short: string; quad: string; major: number; minor: number } {
  let shortVer = '2.51.0';
  try {
    const metaPath = path.join(ROOT_DIR, 'version-meta.json');
    if (fs.existsSync(metaPath)) {
      const parsed = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as { version?: string };
      if (parsed?.version && /^\d+\.\d+\.\d+/.test(parsed.version.trim())) {
        shortVer = parsed.version.trim();
      }
    }
  } catch {
    // Fallback to default version
  }
  const parts = shortVer.split('.').map((n) => parseInt(n, 10) || 0);
  const major = parts[0] || 2;
  const minor = parts[1] || 35;
  const patch = parts[2] || 0;
  return {
    short: `${major}.${minor}.${patch}`,
    quad: `${major}.${minor}.${patch}.0`,
    major,
    minor,
  };
}

const LIVE_SETUP_VER = resolveLiveSetupVersion();
export const APP_VERSION_SHORT = LIVE_SETUP_VER.short;
export const APP_VERSION_QUAD = LIVE_SETUP_VER.quad;
export const APP_VERSION_MAJOR = LIVE_SETUP_VER.major;
export const APP_VERSION_MINOR = LIVE_SETUP_VER.minor;

export const LOCAL_UI_PORT = 45731;
export const PRINT_BRIDGE_PORT = 45732;
export const LOCAL_UI_ORIGIN = `http://localhost:${LOCAL_UI_PORT}`;
export const LOCAL_EMBEDDED_APP_URL = `${LOCAL_UI_ORIGIN}/?platform=exe&embedded=1&autosync=1`;

export const FIXED_ORIGIN_PLACEHOLDER =
  'https://amh-studio.ai.studio';
export const ORIGIN_SLOT_CHAR_LEN = 160; // Fixed 160 chars so runtime origin patching never changes offsets
const UTF16_FALLBACK_SLOT_CHARS = ORIGIN_SLOT_CHAR_LEN + 48; // Null-padded UTF-16LE slot (zero trailing spaces)

export function resolveConfiguredCloudOrigin(): string {
  const raw = (
    process.env.VITE_AMH_CLOUD_ORIGIN ||
    process.env.AMH_CLOUD_URL ||
    ''
  )
    .trim()
    .replace(/\/+$/, '');
  if (
    raw &&
    /^https:\/\//i.test(raw) &&
    !/ais-dev-|localhost|127\.0\.0\.1|0\.0\.0\.0|amh-studio-/i.test(raw)
  ) {
    return raw;
  }
  return FIXED_ORIGIN_PLACEHOLDER;
}

function alignUp(val: number, align: number): number {
  return Math.ceil(val / align) * align;
}

function padFixedAsciiSlot(url: string, totalLen = ORIGIN_SLOT_CHAR_LEN): string {
  const clean = url.trim().replace(/\/+$/, '').slice(0, totalLen);
  return clean + ' '.repeat(Math.max(0, totalLen - clean.length));
}

function encodeUtf16LeNull(str: string): Buffer {
  return Buffer.from(str + '\0', 'utf16le');
}

/**
 * Fixed-width UTF-16LE buffer padded with NUL (\0) characters (never spaces),
 * so Win32 APIs (ShellExecuteW / lstrcatW) stop at the exact end of the URL.
 */
function encodeFixedUtf16LeNullSlot(str: string, totalChars = UTF16_FALLBACK_SLOT_CHARS): Buffer {
  const trimmed = str.trim().slice(0, totalChars - 1);
  const out = Buffer.alloc(totalChars * 2, 0);
  Buffer.from(trimmed, 'utf16le').copy(out, 0);
  return out;
}

function encodeAsciiNull(str: string): Buffer {
  return Buffer.from(str + '\0', 'ascii');
}

/**
 * Computes the official Microsoft PE OptionalHeader CheckSum (RFC 1071 folding over 16-bit words,
 * skipping the 4-byte CheckSum field at checksumFileOffset, and adding total file length).
 */
export function computePeChecksum(peBuf: Buffer, checksumFileOffset: number): number {
  let sum = 0;
  const len = peBuf.length;
  for (let i = 0; i < len; i += 2) {
    if (i === checksumFileOffset || i === checksumFileOffset + 2) {
      continue;
    }
    const word = i + 1 < len ? peBuf.readUInt16LE(i) : peBuf[i];
    sum += word;
    sum = (sum & 0xffff) + (sum >>> 16);
  }
  sum = (sum & 0xffff) + (sum >>> 16);
  return (sum + len) >>> 0;
}

/**
 * Generates a 32x32 32-bit ARGB BMP DIB icon image (without 14-byte BITMAPFILEHEADER,
 * with doubled height 64 in BITMAPINFOHEADER + 32x32 BGRA pixels + 128-byte AND mask)
 * for 100% compatibility with all Windows GDI / Explorer icon parsers.
 */
function build32x32BmpDibIcon(): Buffer {
  const width = 32;
  const height = 32;
  const headerSize = 40;
  const pixelBytes = width * height * 4;
  const andMaskBytes = ((width + 31) >> 5) * 4 * height; // 4 bytes per row * 32 = 128
  const buf = Buffer.alloc(headerSize + pixelBytes + andMaskBytes, 0);

  buf.writeUInt32LE(headerSize, 0);
  buf.writeInt32LE(width, 4);
  buf.writeInt32LE(height * 2, 8);
  buf.writeUInt16LE(1, 12);
  buf.writeUInt16LE(32, 14);
  buf.writeUInt32LE(0, 16);
  buf.writeUInt32LE(pixelBytes + andMaskBytes, 20);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const off = headerSize + (y * width + x) * 4;
      const isBorder = x === 0 || x === 31 || y === 0 || y === 31 || x === 1 || x === 30 || y === 1 || y === 30;
      const isGoldAccent =
        isBorder ||
        (y >= 11 && y <= 20 && ((x >= 5 && x <= 10) || (x >= 13 && x <= 18) || (x >= 21 && x <= 26)));
      if (isGoldAccent) {
        buf[off] = 0x37;
        buf[off + 1] = 0xaf;
        buf[off + 2] = 0xd4;
        buf[off + 3] = 0xff;
      } else {
        buf[off] = 0x22;
        buf[off + 1] = 0x13;
        buf[off + 2] = 0x0d;
        buf[off + 3] = 0xff;
      }
    }
  }
  return buf;
}

/**
 * Generates a standalone multi-resolution Windows .ICO file containing both
 * the 32x32 32-bit BMP DIB icon and the high-resolution PNG icon.
 */
export function buildWindowsIcoFile(pngBytes?: Buffer | null): Buffer {
  const dib32 = build32x32BmpDibIcon();
  const images: Array<{ w: number; h: number; data: Buffer }> = [
    { w: 32, h: 32, data: dib32 },
  ];
  if (pngBytes && pngBytes.length > 64) {
    images.push({ w: 0, h: 0, data: pngBytes }); // 0 = 256x256 PNG
  }

  const count = images.length;
  const dirSize = 6 + count * 16;
  let totalSize = dirSize;
  for (const img of images) totalSize += img.data.length;

  const out = Buffer.alloc(totalSize, 0);
  out.writeUInt16LE(0, 0);
  out.writeUInt16LE(1, 2);
  out.writeUInt16LE(count, 4);

  let dataOffset = dirSize;
  for (let i = 0; i < count; i++) {
    const img = images[i];
    const ent = 6 + i * 16;
    out[ent] = img.w;
    out[ent + 1] = img.h;
    out[ent + 2] = 0;
    out[ent + 3] = 0;
    out.writeUInt16LE(1, ent + 4);
    out.writeUInt16LE(32, ent + 6);
    out.writeUInt32LE(img.data.length, ent + 8);
    out.writeUInt32LE(dataOffset, ent + 12);
    img.data.copy(out, dataOffset);
    dataOffset += img.data.length;
  }
  return out;
}

/**
 * Builds a binary VS_VERSION_INFO structure (RT_VERSION, ID 1) so Windows Explorer
 * displays the official Publisher (AMH Accounting Systems), Product Name, and Version 2.12.0.0.
 */
function buildVsVersionInfo(opts: {
  companyName: string;
  fileDescription: string;
  fileVersion: string;
  internalName: string;
  legalCopyright: string;
  originalFilename: string;
  productName: string;
  productVersion: string;
}): Buffer {
  function pad4(buf: Buffer): Buffer {
    const rem = buf.length % 4;
    if (rem === 0) return buf;
    return Buffer.concat([buf, Buffer.alloc(4 - rem, 0)]);
  }

  function makeVersionNode(
    key: string,
    value: Buffer,
    wType: 0 | 1,
    children: Buffer[] = [],
    valueLengthOverride?: number
  ): Buffer {
    const keyBuf = encodeUtf16LeNull(key);
    const headerPlusKey = Buffer.alloc(6 + keyBuf.length, 0);
    headerPlusKey.writeUInt16LE(
      valueLengthOverride !== undefined ? valueLengthOverride : value.length,
      2
    );
    headerPlusKey.writeUInt16LE(wType, 4);
    keyBuf.copy(headerPlusKey, 6);

    const parts: Buffer[] = [pad4(headerPlusKey)];
    if (value.length > 0) {
      parts.push(pad4(value));
    }
    for (const child of children) {
      parts.push(pad4(child));
    }
    const combined = Buffer.concat(parts);
    combined.writeUInt16LE(combined.length, 0);
    return combined;
  }

  function makeStringEntry(k: string, v: string): Buffer {
    const valStr = v + '\0';
    const valBuf = Buffer.from(valStr, 'utf16le');
    return makeVersionNode(k, valBuf, 1, [], valStr.length);
  }

  const stringEntries = [
    makeStringEntry('CompanyName', opts.companyName),
    makeStringEntry('FileDescription', opts.fileDescription),
    makeStringEntry('FileVersion', opts.fileVersion),
    makeStringEntry('InternalName', opts.internalName),
    makeStringEntry('LegalCopyright', opts.legalCopyright),
    makeStringEntry('OriginalFilename', opts.originalFilename),
    makeStringEntry('ProductName', opts.productName),
    makeStringEntry('ProductVersion', opts.productVersion),
  ];

  const stringTable = makeVersionNode('040904B0', Buffer.alloc(0), 1, stringEntries, 0);
  const stringFileInfo = makeVersionNode('StringFileInfo', Buffer.alloc(0), 1, [stringTable], 0);

  const transVal = Buffer.alloc(4);
  transVal.writeUInt16LE(0x0409, 0);
  transVal.writeUInt16LE(0x04b0, 2);
  const varNode = makeVersionNode('Translation', transVal, 0, [], 4);
  const varFileInfo = makeVersionNode('VarFileInfo', Buffer.alloc(0), 1, [varNode], 0);

  const fixed = Buffer.alloc(52, 0);
  fixed.writeUInt32LE(0xfeef04bd, 0);
  fixed.writeUInt32LE(0x00010000, 4);
  fixed.writeUInt32LE((APP_VERSION_MAJOR << 16) | APP_VERSION_MINOR, 8);
  fixed.writeUInt32LE(0, 12);
  fixed.writeUInt32LE((APP_VERSION_MAJOR << 16) | APP_VERSION_MINOR, 16);
  fixed.writeUInt32LE(0, 20);
  fixed.writeUInt32LE(0x3f, 24);
  fixed.writeUInt32LE(0, 28);
  fixed.writeUInt32LE(0x00040004, 32);
  fixed.writeUInt32LE(0x00000001, 36);
  fixed.writeUInt32LE(0, 40);

  return makeVersionNode('VS_VERSION_INFO', fixed, 0, [stringFileInfo, varFileInfo], 52);
}

/**
 * Builds the official Windows 7 / 8 / 8.1 / 10 / 11 Application Manifest XML (RT_MANIFEST, ID 1).
 */
function buildAppManifestXml(appName: string, description: string): Buffer {
  const xml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0">
  <assemblyIdentity version="${APP_VERSION_QUAD}" processorArchitecture="x86" name="${appName}" type="win32"/>
  <description>${description}</description>
  <trustInfo xmlns="urn:schemas-microsoft-com:asm.v3">
    <security>
      <requestedPrivileges>
        <requestedExecutionLevel level="asInvoker" uiAccess="false"/>
      </requestedPrivileges>
    </security>
  </trustInfo>
  <compatibility xmlns="urn:schemas-microsoft-com:compatibility.v1">
    <application>
      <supportedOS Id="{8e0f7a12-bfb3-4fe8-b9a5-48fd50a15a9a}"/>
      <supportedOS Id="{1f676c76-80e1-4239-95bb-83d0f6d0da78}"/>
      <supportedOS Id="{4a2f28e3-53b9-4441-ba9c-d69d4a4a6e38}"/>
      <supportedOS Id="{35138b9a-5d96-4fbd-8e2d-a2440225f93a}"/>
    </application>
  </compatibility>
</assembly>`;
  return Buffer.from(xml, 'utf8');
}

/**
 * Builds a complete, spec-compliant PE `.rsrc` section containing:
 * - RT_ICON (type 3, IDs 1 & 2)
 * - RT_GROUP_ICON (type 14, ID 1)
 * - RT_VERSION (type 16, ID 1)
 * - RT_MANIFEST (type 24, ID 1)
 */
function buildPeResourceSection(
  rsrcVirtualAddress: number,
  opts: {
    pngIconBytes?: Buffer | null;
    appName: string;
    fileDescription: string;
    originalFilename: string;
  }
): Buffer {
  const icon1Dib = build32x32BmpDibIcon();
  const hasPng = Boolean(opts.pngIconBytes && opts.pngIconBytes.length > 64);
  const icon2Png = hasPng ? opts.pngIconBytes! : null;

  const iconCount = icon2Png ? 2 : 1;
  const grpIcon = Buffer.alloc(6 + iconCount * 14, 0);
  grpIcon.writeUInt16LE(0, 0);
  grpIcon.writeUInt16LE(1, 2);
  grpIcon.writeUInt16LE(iconCount, 4);
  grpIcon[6] = 32;
  grpIcon[7] = 32;
  grpIcon[8] = 0;
  grpIcon[9] = 0;
  grpIcon.writeUInt16LE(1, 10);
  grpIcon.writeUInt16LE(32, 12);
  grpIcon.writeUInt32LE(icon1Dib.length, 14);
  grpIcon.writeUInt16LE(1, 18);
  if (icon2Png) {
    const e2 = 6 + 14;
    grpIcon[e2] = 0;
    grpIcon[e2 + 1] = 0;
    grpIcon[e2 + 2] = 0;
    grpIcon[e2 + 3] = 0;
    grpIcon.writeUInt16LE(1, e2 + 4);
    grpIcon.writeUInt16LE(32, e2 + 6);
    grpIcon.writeUInt32LE(icon2Png.length, e2 + 8);
    grpIcon.writeUInt16LE(2, e2 + 12);
  }

  const versionBuf = buildVsVersionInfo({
    companyName: 'AMH Accounting Systems',
    fileDescription: opts.fileDescription,
    fileVersion: APP_VERSION_QUAD,
    internalName: opts.originalFilename,
    legalCopyright: 'Copyright (C) 2026 AMH Accounting Systems. All rights reserved.',
    originalFilename: opts.originalFilename,
    productName: 'AMH للمحاسبة - نظام المحاسبة والمستودعات والصيانة',
    productVersion: APP_VERSION_QUAD,
  });

  const manifestBuf = buildAppManifestXml(opts.appName, opts.fileDescription);

  interface LeafItem {
    typeId: number;
    nameId: number;
    langId: number;
    data: Buffer;
  }
  const leaves: LeafItem[] = [
    { typeId: 3, nameId: 1, langId: 1033, data: icon1Dib },
    ...(icon2Png ? [{ typeId: 3, nameId: 2, langId: 1033, data: icon2Png }] : []),
    { typeId: 14, nameId: 1, langId: 1033, data: grpIcon },
    { typeId: 16, nameId: 1, langId: 1033, data: versionBuf },
    { typeId: 24, nameId: 1, langId: 1033, data: manifestBuf },
  ];

  const types = [3, 14, 16, 24];
  const rootDirSize = 16 + types.length * 8;
  const level2Offsets: Record<number, number> = {};
  let cursor = rootDirSize;
  for (const t of types) {
    level2Offsets[t] = cursor;
    const countForType = leaves.filter((l) => l.typeId === t).length;
    cursor += 16 + countForType * 8;
  }
  const level3Offsets: number[] = [];
  for (let i = 0; i < leaves.length; i++) {
    level3Offsets.push(cursor);
    cursor += 16 + 1 * 8;
  }
  const dataEntryOffsets: number[] = [];
  for (let i = 0; i < leaves.length; i++) {
    dataEntryOffsets.push(cursor);
    cursor += 16;
  }
  cursor = alignUp(cursor, 8);
  const payloadOffsets: number[] = [];
  for (let i = 0; i < leaves.length; i++) {
    payloadOffsets.push(cursor);
    cursor = alignUp(cursor + leaves[i].data.length, 8);
  }

  const rsrc = Buffer.alloc(cursor, 0);

  rsrc.writeUInt16LE(types.length, 14);
  types.forEach((t, idx) => {
    const entOff = 16 + idx * 8;
    rsrc.writeUInt32LE(t >>> 0, entOff);
    rsrc.writeUInt32LE(((0x80000000 | level2Offsets[t]) >>> 0), entOff + 4);
  });

  for (const t of types) {
    const dirOff = level2Offsets[t];
    const matchingIndices = leaves
      .map((l, idx) => ({ l, idx }))
      .filter((x) => x.l.typeId === t);
    rsrc.writeUInt16LE(matchingIndices.length, dirOff + 14);
    matchingIndices.forEach((item, subIdx) => {
      const entOff = dirOff + 16 + subIdx * 8;
      rsrc.writeUInt32LE(item.l.nameId >>> 0, entOff);
      rsrc.writeUInt32LE(((0x80000000 | level3Offsets[item.idx]) >>> 0), entOff + 4);
    });
  }

  for (let i = 0; i < leaves.length; i++) {
    const leaf = leaves[i];
    const l3Off = level3Offsets[i];
    rsrc.writeUInt16LE(1, l3Off + 14);
    rsrc.writeUInt32LE(leaf.langId, l3Off + 16);
    rsrc.writeUInt32LE(dataEntryOffsets[i], l3Off + 20);

    const deOff = dataEntryOffsets[i];
    rsrc.writeUInt32LE(rsrcVirtualAddress + payloadOffsets[i], deOff);
    rsrc.writeUInt32LE(leaf.data.length, deOff + 4);
    rsrc.writeUInt32LE(0, deOff + 8);
    rsrc.writeUInt32LE(0, deOff + 12);

    leaf.data.copy(rsrc, payloadOffsets[i]);
  }

  return rsrc;
}

/**
 * Wraps `.text`, `.rdata`, `.data`, and `.rsrc` sections into a 100% Windows 10/11
 * kernel-validated PE32 executable (`ntoskrnl.exe!MiVerifyImageHeader` compliant).
 */
function assembleValidatedPe32Executable(params: {
  textSection: Buffer;
  rdataSection: Buffer;
  dataSection: Buffer;
  dataVirtualSize: number;
  importDirRva: number;
  importDirSize: number;
  iatRva: number;
  iatSize: number;
  pngIconBytes?: Buffer | null;
  appName: string;
  fileDescription: string;
  originalFilename: string;
}): Buffer {
  const sectionAlignment = 0x1000;
  const fileAlignment = 0x200;
  const sizeOfHeaders = 0x400;

  const textVAddr = 0x1000;
  const textVSize = params.textSection.length;
  const textRawSize = alignUp(textVSize, fileAlignment);

  const rdataVAddr = textVAddr + alignUp(textVSize, sectionAlignment);
  const rdataVSize = params.rdataSection.length;
  const rdataRawSize = alignUp(rdataVSize, fileAlignment);

  const dataVAddr = rdataVAddr + alignUp(rdataVSize, sectionAlignment);
  const dataVSize = Math.max(params.dataVirtualSize, params.dataSection.length);
  const dataRawSize = alignUp(params.dataSection.length, fileAlignment);

  const rsrcVAddr = dataVAddr + alignUp(dataVSize, sectionAlignment);
  const rsrcSection = buildPeResourceSection(rsrcVAddr, {
    pngIconBytes: params.pngIconBytes,
    appName: params.appName,
    fileDescription: params.fileDescription,
    originalFilename: params.originalFilename,
  });
  const rsrcVSize = rsrcSection.length;
  const rsrcRawSize = alignUp(rsrcVSize, fileAlignment);

  const sizeOfImage = rsrcVAddr + alignUp(rsrcVSize, sectionAlignment);

  const textRawPtr = sizeOfHeaders;
  const rdataRawPtr = textRawPtr + textRawSize;
  const dataRawPtr = rdataRawPtr + rdataRawSize;
  const rsrcRawPtr = dataRawPtr + dataRawSize;
  const totalFileSize = rsrcRawPtr + rsrcRawSize;

  const out = Buffer.alloc(totalFileSize, 0);

  // 1. DOS Header
  out.writeUInt16LE(0x5a4d, 0x00); // "MZ"
  out.writeUInt16LE(0x0090, 0x02);
  out.writeUInt16LE(0x0003, 0x04);
  out.writeUInt16LE(0x0004, 0x08);
  out.writeUInt16LE(0xffff, 0x0c);
  out.writeUInt16LE(0x00b8, 0x10);
  out.writeUInt16LE(0x0040, 0x18);
  const peOffset = 0x80;
  out.writeUInt32LE(peOffset, 0x3c);

  // 2. PE Signature & COFF FileHeader
  out.write('PE\0\0', peOffset, 'ascii');
  out.writeUInt16LE(0x014c, peOffset + 4); // IMAGE_FILE_MACHINE_I386
  out.writeUInt16LE(4, peOffset + 6); // 4 sections
  out.writeUInt32LE(Math.floor(Date.now() / 1000), peOffset + 8);
  out.writeUInt32LE(0, peOffset + 12);
  out.writeUInt32LE(0, peOffset + 16);
  out.writeUInt16LE(224, peOffset + 20);
  out.writeUInt16LE(0x0103, peOffset + 22);

  // 3. OptionalHeader (PE32)
  const opt = peOffset + 24;
  out.writeUInt16LE(0x010b, opt + 0);
  out.writeUInt8(14, opt + 2);
  out.writeUInt8(0, opt + 3);
  out.writeUInt32LE(textRawSize, opt + 4);
  out.writeUInt32LE(rdataRawSize + dataRawSize + rsrcRawSize, opt + 8);
  out.writeUInt32LE(0, opt + 12);
  out.writeUInt32LE(textVAddr, opt + 16);
  out.writeUInt32LE(textVAddr, opt + 20);
  out.writeUInt32LE(rdataVAddr, opt + 24);
  out.writeUInt32LE(0x00400000, opt + 28);
  out.writeUInt32LE(sectionAlignment, opt + 32);
  out.writeUInt32LE(fileAlignment, opt + 36);
  out.writeUInt16LE(6, opt + 40);
  out.writeUInt16LE(0, opt + 42);
  out.writeUInt16LE(APP_VERSION_MAJOR, opt + 44);
  out.writeUInt16LE(APP_VERSION_MINOR, opt + 46);
  out.writeUInt16LE(6, opt + 48);
  out.writeUInt16LE(0, opt + 50);
  out.writeUInt32LE(0, opt + 52);
  out.writeUInt32LE(sizeOfImage, opt + 56);
  out.writeUInt32LE(sizeOfHeaders, opt + 60);
  out.writeUInt32LE(0, opt + 64);
  out.writeUInt16LE(2, opt + 68); // IMAGE_SUBSYSTEM_WINDOWS_GUI
  out.writeUInt16LE(0x8100, opt + 70);
  out.writeUInt32LE(0x00100000, opt + 72);
  out.writeUInt32LE(0x00004000, opt + 76);
  out.writeUInt32LE(0x00100000, opt + 80);
  out.writeUInt32LE(0x00004000, opt + 84);
  out.writeUInt32LE(0, opt + 88);
  out.writeUInt32LE(16, opt + 92);

  // Data Directories
  out.writeUInt32LE(params.importDirRva, opt + 96 + 1 * 8);
  out.writeUInt32LE(params.importDirSize, opt + 96 + 1 * 8 + 4);
  out.writeUInt32LE(rsrcVAddr, opt + 96 + 2 * 8);
  out.writeUInt32LE(rsrcVSize, opt + 96 + 2 * 8 + 4);
  out.writeUInt32LE(params.iatRva, opt + 96 + 12 * 8);
  out.writeUInt32LE(params.iatSize, opt + 96 + 12 * 8 + 4);

  // 4. Section Headers
  const secBase = opt + 224;
  function writeSectionHeader(
    idx: number,
    name: string,
    vSize: number,
    vAddr: number,
    rawSize: number,
    rawPtr: number,
    chars: number
  ) {
    const s = secBase + idx * 40;
    out.write(name.padEnd(8, '\0').slice(0, 8), s, 'ascii');
    out.writeUInt32LE(vSize, s + 8);
    out.writeUInt32LE(vAddr, s + 12);
    out.writeUInt32LE(rawSize, s + 16);
    out.writeUInt32LE(rawPtr, s + 20);
    out.writeUInt32LE(0, s + 24);
    out.writeUInt32LE(0, s + 28);
    out.writeUInt16LE(0, s + 32);
    out.writeUInt16LE(0, s + 34);
    out.writeUInt32LE(chars, s + 36);
  }

  writeSectionHeader(0, '.text', textVSize, textVAddr, textRawSize, textRawPtr, 0x60000020);
  writeSectionHeader(1, '.rdata', rdataVSize, rdataVAddr, rdataRawSize, rdataRawPtr, 0x40000040);
  writeSectionHeader(2, '.data', dataVSize, dataVAddr, dataRawSize, dataRawPtr, 0xc0000040);
  writeSectionHeader(3, '.rsrc', rsrcVSize, rsrcVAddr, rsrcRawSize, rsrcRawPtr, 0x40000040);

  // 5. Copy section data
  params.textSection.copy(out, textRawPtr);
  params.rdataSection.copy(out, rdataRawPtr);
  params.dataSection.copy(out, dataRawPtr);
  rsrcSection.copy(out, rsrcRawPtr);

  // 6. Compute and write PE CheckSum
  const checksum = computePeChecksum(out, opt + 64);
  out.writeUInt32LE(checksum, opt + 64);

  return out;
}

/**
 * Tiny deterministic x86-32 machine code assembler helper with automatic label patching
 * so branch displacements are always 100% exact and verified.
 */
function createX86Emitter() {
  const code: number[] = [];
  const patches8: Array<{ dispPos: number; targetLabel: string }> = [];
  const patches32: Array<{ dispPos: number; targetLabel: string }> = [];
  const labels = new Map<string, number>();

  const label = (name: string) => {
    labels.set(name, code.length);
  };
  const emit = (...bytes: number[]) => {
    for (const b of bytes) code.push(b & 0xff);
  };
  const pushImm32 = (v: number) => {
    code.push(0x68, v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff);
  };
  const pushImm8 = (v: number) => {
    code.push(0x6a, v & 0xff);
  };
  const callInd = (va: number) => {
    code.push(0xff, 0x15, va & 0xff, (va >>> 8) & 0xff, (va >>> 16) & 0xff, (va >>> 24) & 0xff);
  };
  const jccRel8 = (opcode: number, targetLabel: string) => {
    code.push(opcode, 0x00);
    patches8.push({ dispPos: code.length - 1, targetLabel });
  };
  const jmpRel32 = (targetLabel: string) => {
    code.push(0xe9, 0x00, 0x00, 0x00, 0x00);
    patches32.push({ dispPos: code.length - 4, targetLabel });
  };
  const jccRel32 = (opcode2: number, targetLabel: string) => {
    code.push(0x0f, opcode2, 0x00, 0x00, 0x00, 0x00);
    patches32.push({ dispPos: code.length - 4, targetLabel });
  };
  const finalize = (): Buffer => {
    for (const p of patches8) {
      const target = labels.get(p.targetLabel);
      if (target === undefined) throw new Error(`Missing x86 label: ${p.targetLabel}`);
      const rel = target - (p.dispPos + 1);
      if (rel < -128 || rel > 127) {
        throw new Error(`x86 rel8 overflow for ${p.targetLabel}: ${rel}`);
      }
      code[p.dispPos] = rel & 0xff;
    }
    for (const p of patches32) {
      const target = labels.get(p.targetLabel);
      if (target === undefined) throw new Error(`Missing x86 label: ${p.targetLabel}`);
      const rel = target - (p.dispPos + 4);
      code[p.dispPos] = rel & 0xff;
      code[p.dispPos + 1] = (rel >>> 8) & 0xff;
      code[p.dispPos + 2] = (rel >>> 16) & 0xff;
      code[p.dispPos + 3] = (rel >>> 24) & 0xff;
    }
    return Buffer.from(code);
  };

  return { label, emit, pushImm32, pushImm8, callInd, jccRel8, jmpRel32, jccRel32, finalize };
}

/**
 * Builds the Installed Native Desktop Application Launcher (`AMH-Accounting.exe`).
 *
 * 100% SELF-CONTAINED LOCAL EXECUTION:
 * 1. First checks for `launch-amh.vbs` next to the EXE (supports any custom install directory)
 *    or in `%LOCALAPPDATA%\Programs\AMH-Accounting\launch-amh.vbs`, and runs it silently via
 *    `wscript.exe` (which guarantees the local embedded UI server on port 45731 AND the BIXOLON
 *    silent print bridge on port 45732 are healthy before opening the desktop window).
 * 2. Fallback (if `launch-amh.vbs` is missing): starts `start-bridge.vbs` + `start-local-server.vbs`
 *    directly and launches Edge/Chrome with `--app="http://localhost:45731/?platform=exe&embedded=1&autosync=1"`
 *    (ZERO trailing spaces, NEVER hits Google Cloud Run for HTML UI!).
 */
export function buildInstalledLauncherExe(
  _cloudOrigin = FIXED_ORIGIN_PLACEHOLDER,
  pngIconBytes?: Buffer | null
): Buffer {
  const IMAGE_BASE = 0x00400000;
  const RDATA_VADDR = 0x2000;

  const rdataChunks: Buffer[] = [];
  let rdataCursor = 0;
  const allocRdata = (buf: Buffer, align = 4): number => {
    const pad = (align - (rdataCursor % align)) % align;
    if (pad > 0) {
      rdataChunks.push(Buffer.alloc(pad, 0));
      rdataCursor += pad;
    }
    const rva = RDATA_VADDR + rdataCursor;
    rdataChunks.push(buf);
    rdataCursor += buf.length;
    return rva;
  };

  // Import directory: KERNEL32.dll (5 functions) + SHELL32.dll (1 function)
  const importDescBuf = Buffer.alloc(60, 0);
  const importDescRva = allocRdata(importDescBuf, 4);
  const iltBuf = Buffer.alloc(32, 0);
  const iltRva = allocRdata(iltBuf, 4);

  const dllKernel32Rva = allocRdata(encodeAsciiNull('KERNEL32.dll'), 2);
  const dllShell32Rva = allocRdata(encodeAsciiNull('SHELL32.dll'), 2);

  function makeHintName(name: string): Buffer {
    const b = encodeAsciiNull(name);
    const out = Buffer.alloc(2 + b.length + (b.length % 2), 0);
    b.copy(out, 2);
    return out;
  }

  const hnExpand = allocRdata(makeHintName('ExpandEnvironmentStringsW'), 2);
  const hnGetAttr = allocRdata(makeHintName('GetFileAttributesW'), 2);
  const hnStrcpy = allocRdata(makeHintName('lstrcpyW'), 2);
  const hnStrcat = allocRdata(makeHintName('lstrcatW'), 2);
  const hnExit = allocRdata(makeHintName('ExitProcess'), 2);
  const hnShellExec = allocRdata(makeHintName('ShellExecuteW'), 2);

  // UTF-16LE strings (ZERO trailing spaces!)
  const sOpen = allocRdata(encodeUtf16LeNull('open'), 2);
  const sQuote = allocRdata(encodeUtf16LeNull('"'), 2);
  const sWscript = allocRdata(encodeUtf16LeNull('wscript.exe'), 2);
  const sLocalLaunchVbs = allocRdata(encodeUtf16LeNull('launch-amh.vbs'), 2);
  const sDefaultLaunchVbs = allocRdata(
    encodeUtf16LeNull('%LOCALAPPDATA%\\Programs\\AMH-Accounting\\launch-amh.vbs'),
    2
  );
  const sBridgeVbs = allocRdata(
    encodeUtf16LeNull('%LOCALAPPDATA%\\AMH-Print-Bridge\\start-bridge.vbs'),
    2
  );
  const sLocalSrvVbs = allocRdata(
    encodeUtf16LeNull('%LOCALAPPDATA%\\Programs\\AMH-Accounting\\start-local-server.vbs'),
    2
  );
  const sEdgeProfile = allocRdata(encodeUtf16LeNull('%LOCALAPPDATA%\\AMH-Edge-Direct'), 2);
  const sArgsPrefix = allocRdata(
    encodeUtf16LeNull(
      `--disable-features=BlockInsecurePrivateNetworkRequests --disable-background-timer-throttling --disable-renderer-backgrounding --enable-gpu-rasterization --ignore-gpu-blocklist --window-size=1366,860 --start-maximized --user-data-dir="`
    ),
    2
  );
  const sArgsSuffix = allocRdata(
    encodeUtf16LeNull(`" --app="${LOCAL_EMBEDDED_APP_URL}"`),
    2
  );
  const sFallbackUrl = allocRdata(encodeUtf16LeNull(LOCAL_EMBEDDED_APP_URL), 2);

  const browserPaths = [
    '%ProgramFiles(x86)%\\Microsoft\\Edge\\Application\\msedge.exe',
    '%ProgramW6432%\\Microsoft\\Edge\\Application\\msedge.exe',
    '%ProgramFiles%\\Microsoft\\Edge\\Application\\msedge.exe',
    '%LOCALAPPDATA%\\Microsoft\\Edge\\Application\\msedge.exe',
    '%ProgramW6432%\\Google\\Chrome\\Application\\chrome.exe',
    '%ProgramFiles(x86)%\\Google\\Chrome\\Application\\chrome.exe',
    '%ProgramFiles%\\Google\\Chrome\\Application\\chrome.exe',
    '%LOCALAPPDATA%\\Google\\Chrome\\Application\\chrome.exe',
    '%ProgramFiles%\\BraveSoftware\\Brave-Browser\\Application\\brave.exe',
    '%LOCALAPPDATA%\\BraveSoftware\\Brave-Browser\\Application\\brave.exe',
  ];
  const browserPathVas = browserPaths.map((p) => IMAGE_BASE + allocRdata(encodeUtf16LeNull(p), 2));
  const ptrArrayBuf = Buffer.alloc((browserPathVas.length + 1) * 4, 0);
  browserPathVas.forEach((va, idx) => ptrArrayBuf.writeUInt32LE(va, idx * 4));
  const browserArrayVa = IMAGE_BASE + allocRdata(ptrArrayBuf, 4);

  const DATA_VADDR = RDATA_VADDR + alignUp(rdataCursor, 0x1000);
  const iatKernel32Rva = DATA_VADDR;
  const iatShell32Rva = DATA_VADDR + 24;

  iltBuf.writeUInt32LE(hnExpand, 0);
  iltBuf.writeUInt32LE(hnGetAttr, 4);
  iltBuf.writeUInt32LE(hnStrcpy, 8);
  iltBuf.writeUInt32LE(hnStrcat, 12);
  iltBuf.writeUInt32LE(hnExit, 16);
  iltBuf.writeUInt32LE(0, 20);
  iltBuf.writeUInt32LE(hnShellExec, 24);
  iltBuf.writeUInt32LE(0, 28);

  importDescBuf.writeUInt32LE(iltRva, 0);
  importDescBuf.writeUInt32LE(0, 4);
  importDescBuf.writeUInt32LE(0, 8);
  importDescBuf.writeUInt32LE(dllKernel32Rva, 12);
  importDescBuf.writeUInt32LE(iatKernel32Rva, 16);

  importDescBuf.writeUInt32LE(iltRva + 24, 20);
  importDescBuf.writeUInt32LE(0, 24);
  importDescBuf.writeUInt32LE(0, 28);
  importDescBuf.writeUInt32LE(dllShell32Rva, 32);
  importDescBuf.writeUInt32LE(iatShell32Rva, 36);

  const rdataSection = Buffer.concat(rdataChunks);
  const dataSection = Buffer.alloc(0x3000, 0);
  iltBuf.copy(dataSection, 0);

  const fnExpand = IMAGE_BASE + DATA_VADDR + 0;
  const fnGetAttr = IMAGE_BASE + DATA_VADDR + 4;
  const fnStrcpy = IMAGE_BASE + DATA_VADDR + 8;
  const fnStrcat = IMAGE_BASE + DATA_VADDR + 12;
  const fnExit = IMAGE_BASE + DATA_VADDR + 16;
  const fnShellExec = IMAGE_BASE + DATA_VADDR + 24;

  const buf1 = IMAGE_BASE + DATA_VADDR + 0x100;
  const buf2 = IMAGE_BASE + DATA_VADDR + 0x600;
  const buf3 = IMAGE_BASE + DATA_VADDR + 0xb00;
  const bufArgs = IMAGE_BASE + DATA_VADDR + 0x1000;

  const asm = createX86Emitter();

  const emitTryLaunchVbsAndExit = (vbsStrRva: number, skipLabel: string) => {
    asm.pushImm32(260);
    asm.pushImm32(buf1);
    asm.pushImm32(IMAGE_BASE + vbsStrRva);
    asm.callInd(fnExpand);

    asm.pushImm32(buf1);
    asm.callInd(fnGetAttr);
    asm.emit(0x83, 0xf8, 0xff); // cmp eax, -1
    asm.jccRel32(0x84, skipLabel); // je skipLabel

    asm.pushImm32(IMAGE_BASE + sQuote);
    asm.pushImm32(buf3);
    asm.callInd(fnStrcpy);
    asm.pushImm32(buf1);
    asm.pushImm32(buf3);
    asm.callInd(fnStrcat);
    asm.pushImm32(IMAGE_BASE + sQuote);
    asm.pushImm32(buf3);
    asm.callInd(fnStrcat);

    asm.pushImm8(0); // SW_HIDE
    asm.pushImm8(0);
    asm.pushImm32(buf3);
    asm.pushImm32(IMAGE_BASE + sWscript);
    asm.pushImm32(IMAGE_BASE + sOpen);
    asm.pushImm8(0);
    asm.callInd(fnShellExec);

    asm.emit(0x83, 0xf8, 0x20); // cmp eax, 32
    asm.jccRel32(0x8f, 'exit_ok'); // jg exit_ok
    asm.label(skipLabel);
  };

  const emitStartVbsIfPresent = (vbsStrRva: number, skipLabel: string) => {
    asm.pushImm32(260);
    asm.pushImm32(buf1);
    asm.pushImm32(IMAGE_BASE + vbsStrRva);
    asm.callInd(fnExpand);

    asm.pushImm32(buf1);
    asm.callInd(fnGetAttr);
    asm.emit(0x83, 0xf8, 0xff); // cmp eax, -1
    asm.jccRel32(0x84, skipLabel); // je skipLabel

    asm.pushImm32(IMAGE_BASE + sQuote);
    asm.pushImm32(buf3);
    asm.callInd(fnStrcpy);
    asm.pushImm32(buf1);
    asm.pushImm32(buf3);
    asm.callInd(fnStrcat);
    asm.pushImm32(IMAGE_BASE + sQuote);
    asm.pushImm32(buf3);
    asm.callInd(fnStrcat);

    asm.pushImm8(0);
    asm.pushImm8(0);
    asm.pushImm32(buf3);
    asm.pushImm32(IMAGE_BASE + sWscript);
    asm.pushImm32(IMAGE_BASE + sOpen);
    asm.pushImm8(0);
    asm.callInd(fnShellExec);

    asm.label(skipLabel);
  };

  // Primary path: delegate to launch-amh.vbs (guarantees embedded UI server + print bridge are ready before opening window!)
  emitTryLaunchVbsAndExit(sLocalLaunchVbs, 'after_local_launch_vbs');
  emitTryLaunchVbsAndExit(sDefaultLaunchVbs, 'after_default_launch_vbs');

  // Fallback path (if launch-amh.vbs was deleted manually): start services & launch embedded localhost UI directly
  emitStartVbsIfPresent(sBridgeVbs, 'after_bridge_vbs');
  emitStartVbsIfPresent(sLocalSrvVbs, 'after_localsrv_vbs');

  asm.pushImm32(260);
  asm.pushImm32(buf2);
  asm.pushImm32(IMAGE_BASE + sEdgeProfile);
  asm.callInd(fnExpand);

  asm.pushImm32(IMAGE_BASE + sArgsPrefix);
  asm.pushImm32(bufArgs);
  asm.callInd(fnStrcpy);

  asm.pushImm32(buf2);
  asm.pushImm32(bufArgs);
  asm.callInd(fnStrcat);

  asm.pushImm32(IMAGE_BASE + sArgsSuffix);
  asm.pushImm32(bufArgs);
  asm.callInd(fnStrcat);

  // mov esi, browserArrayVa
  asm.emit(
    0xbe,
    browserArrayVa & 0xff,
    (browserArrayVa >>> 8) & 0xff,
    (browserArrayVa >>> 16) & 0xff,
    (browserArrayVa >>> 24) & 0xff
  );

  asm.label('browser_loop');
  asm.emit(0x8b, 0x06, 0x85, 0xc0); // mov eax, [esi]; test eax, eax
  asm.jccRel32(0x84, 'fallback_open'); // je fallback_open

  asm.pushImm32(260);
  asm.pushImm32(buf3);
  asm.emit(0x50); // push eax
  asm.callInd(fnExpand);

  asm.pushImm32(buf3);
  asm.callInd(fnGetAttr);
  asm.emit(0x83, 0xf8, 0xff); // cmp eax, -1
  asm.jccRel32(0x85, 'found_browser'); // jne found_browser

  asm.emit(0x83, 0xc6, 0x04); // add esi, 4
  asm.jmpRel32('browser_loop');

  asm.label('found_browser');
  asm.pushImm8(1); // SW_SHOWNORMAL
  asm.pushImm8(0);
  asm.pushImm32(bufArgs);
  asm.pushImm32(buf3);
  asm.pushImm32(IMAGE_BASE + sOpen);
  asm.pushImm8(0);
  asm.callInd(fnShellExec);
  asm.jmpRel32('exit_ok');

  asm.label('fallback_open');
  asm.pushImm8(1);
  asm.pushImm8(0);
  asm.pushImm8(0);
  asm.pushImm32(IMAGE_BASE + sFallbackUrl);
  asm.pushImm32(IMAGE_BASE + sOpen);
  asm.pushImm8(0);
  asm.callInd(fnShellExec);

  asm.label('exit_ok');
  asm.pushImm8(0);
  asm.callInd(fnExit);

  return assembleValidatedPe32Executable({
    textSection: asm.finalize(),
    rdataSection,
    dataSection,
    dataVirtualSize: 0x3000,
    importDirRva: importDescRva,
    importDirSize: 60,
    iatRva: DATA_VADDR,
    iatSize: 32,
    pngIconBytes,
    appName: 'AMH.Accounting.Desktop',
    fileDescription: `AMH للمحاسبة v${APP_VERSION_SHORT} - الملف التنفيذي الأساسي لسطح المكتب (مدمج + ربط سحابي)`,
    originalFilename: 'AMH-Accounting.exe',
  });
}

/**
 * Builds the Arabic RTL Windows Forms Setup Wizard (`setup-wizard.ps1`)
 * that installs the complete embedded desktop application (`app/`), multi-threaded local UI server,
 * smart desktop launcher (`launch-amh.vbs` / `launch-amh.ps1`), BIXOLON silent print bridge,
 * Desktop/Start Menu shortcuts, Windows Startup auto-boot entries, and Add/Remove Programs registration.
 */
function buildSetupWizardPs1(cloudOrigin: string): Buffer {
  const paddedOrigin = padFixedAsciiSlot(cloudOrigin);
  const ps1 = `# AMH Accounting ERP - Complete Self-Contained Desktop Setup Wizard v${APP_VERSION_SHORT}
$ErrorActionPreference = "SilentlyContinue"
$CloudOriginSlot = "${paddedOrigin}"
$CloudOrigin = $CloudOriginSlot.Trim()
if (-not $CloudOrigin) { $CloudOrigin = "${(cloudOrigin || FIXED_ORIGIN_PLACEHOLDER).trim().replace(/\/+$/, '')}" }
$LocalUiOrigin = "${LOCAL_UI_ORIGIN}"
$IsInstalledControlCenter = Test-Path (Join-Path $PSScriptRoot "local-server.ps1")
$LocalExistingCfg = Join-Path $PSScriptRoot "app-config.json"
if ($IsInstalledControlCenter -and (Test-Path $LocalExistingCfg)) {
  try {
    $loadedCfg = ([System.IO.File]::ReadAllText($LocalExistingCfg, [System.Text.Encoding]::UTF8)) | ConvertFrom-Json
    if ($loadedCfg -and $loadedCfg.cloudOrigin) {
      $cfgOrigin = ([string]$loadedCfg.cloudOrigin).Trim().TrimEnd('/')
      if ($cfgOrigin -match '^https?://' -and $cfgOrigin -notmatch 'ais-dev-|localhost|127\.0\.0\.1|amh-studio-') {
        $CloudOrigin = $cfgOrigin
      }
    }
  } catch {}
}

$StageDir = Join-Path $env:LOCALAPPDATA "AMH-Accounting"
$BundleZip = Join-Path $StageDir "amh-bundle.zip"
$DefaultInstallDir = Join-Path $env:LOCALAPPDATA "Programs\\AMH-Accounting"
$BridgeDir = Join-Path $env:LOCALAPPDATA "AMH-Print-Bridge"

function Normalize-CloudOrigin([string]$RawUrl) {
  $u = ""
  if ($RawUrl) { $u = $RawUrl.Trim().TrimEnd('/') }
  if (-not $u) { $u = $CloudOrigin }
  if ($u -notmatch '^https?://') { $u = "https://" + $u }
  if ($u -match 'ais-dev-|localhost|127\.0\.0\.1|amh-studio-') {
    $u = $CloudOrigin
  }
  return $u
}

function Test-AmhCloudHealth([string]$BaseUrl) {
  $cleanUrl = Normalize-CloudOrigin $BaseUrl
  $result = @{
    ok = $false
    url = $cleanUrl
    latencyMs = 0
    status = "غير متصل"
    detail = ""
  }
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  try {
    [System.Net.ServicePointManager]::SecurityProtocol = [System.Net.SecurityProtocolType]::Tls12 -bor 3072
    $req = [System.Net.HttpWebRequest]::Create($cleanUrl + "/api/health")
    $req.Method = "GET"
    $req.Timeout = 6000
    $req.ReadWriteTimeout = 6000
    $req.UserAgent = "AMH-Setup/${APP_VERSION_SHORT}"
    $resp = $req.GetResponse()
    $sw.Stop()
    $code = [int]$resp.StatusCode
    $resp.Close()
    $result.latencyMs = [int]$sw.ElapsedMilliseconds
    if ($code -ge 200 -and $code -lt 400) {
      $result.ok = $true
      $result.status = "متصل بالسحابة بنجاح"
      $result.detail = "HTTP $code · زمن الاستجابة $($result.latencyMs) مللي ثانية"
    } else {
      $result.status = "استجابة غير متوقعة (HTTP $code)"
      $result.detail = "تحقق من عنوان الخادم السحابي"
    }
  } catch {
    $sw.Stop()
    $result.latencyMs = [int]$sw.ElapsedMilliseconds
    $result.status = "تعذر الوصول للسحابة حالياً"
    $result.detail = $_.Exception.Message
  }
  return $result
}

function Write-AmhAppConfig([string]$TargetDir, [string]$EffectiveCloudOrigin) {
  try {
    if (-not (Test-Path $TargetDir)) { New-Item -ItemType Directory -Force -Path $TargetDir | Out-Null }
    $cfgObj = @{
      appName = "AMH للمحاسبة"
      publisher = "AMH Accounting Systems"
      version = "${APP_VERSION_SHORT}"
      mode = "self-contained-embedded"
      cloudOrigin = (Normalize-CloudOrigin $EffectiveCloudOrigin)
      localUiOrigin = $LocalUiOrigin
      bixolonPrintBridgeOrigin = "http://127.0.0.1:${PRINT_BRIDGE_PORT}"
      cloudAutoSync = $true
      installedAt = (Get-Date).ToString("o")
    }
    $cfgJson = $cfgObj | ConvertTo-Json -Depth 4
    [System.IO.File]::WriteAllText((Join-Path $TargetDir "app-config.json"), $cfgJson, (New-Object System.Text.UTF8Encoding($false)))
    return $true
  } catch {
    return $false
  }
}

function Stop-AmhRunningServices {
  try {
    Invoke-RestMethod -Uri "http://127.0.0.1:${LOCAL_UI_PORT}/__amh_shutdown" -TimeoutSec 1 | Out-Null
  } catch {}
  Start-Sleep -Milliseconds 250
  try {
    Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object {
      $_.CommandLine -like "*local-server.ps1*" -or $_.CommandLine -like "*AMH-Print-Bridge*bridge.ps1*"
    } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
  } catch {}
  try {
    Get-CimInstance Win32_Process -Filter "Name='msedge.exe' OR Name='chrome.exe' OR Name='brave.exe'" | Where-Object {
      $_.CommandLine -and
      $_.CommandLine -notmatch '--type=' -and
      ($_.CommandLine -like '*AMH-Accounting\Data\WebView2*' -or $_.CommandLine -like '*AMH-Edge-Direct*' -or $_.CommandLine -like "*--app=*${LOCAL_UI_PORT}*")
    } | ForEach-Object {
      try {
        $p = Get-Process -Id $_.ProcessId -ErrorAction Stop
        if (-not $p.CloseMainWindow()) { Stop-Process -Id $_.ProcessId -Force }
      } catch {
        Stop-Process -Id $_.ProcessId -Force
      }
    }
  } catch {}
  try {
    Get-Process -Name "AMH-Accounting" -ErrorAction SilentlyContinue | Stop-Process -Force
  } catch {}
  Start-Sleep -Milliseconds 350
}

function Expand-ZipOverwrite([string]$ZipPath, [string]$DestDir) {
  Add-Type -AssemblyName System.IO.Compression
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  $archive = [System.IO.Compression.ZipFile]::OpenRead($ZipPath)
  try {
    $fullDestRoot = [System.IO.Path]::GetFullPath($DestDir)
    foreach ($entry in $archive.Entries) {
      $relName = $entry.FullName -replace "/", "\\"
      if (-not $relName) { continue }
      $destPath = [System.IO.Path]::GetFullPath((Join-Path $fullDestRoot $relName))
      if (-not $destPath.StartsWith($fullDestRoot, [System.StringComparison]::OrdinalIgnoreCase)) { continue }
      if ($relName.EndsWith("\\")) {
        if (-not (Test-Path $destPath)) { New-Item -ItemType Directory -Force -Path $destPath | Out-Null }
      } else {
        $parentDir = Split-Path -Parent $destPath
        if ($parentDir -and -not (Test-Path $parentDir)) {
          New-Item -ItemType Directory -Force -Path $parentDir | Out-Null
        }
        [System.IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $destPath, $true)
      }
    }
  } finally {
    $archive.Dispose()
  }
}

function Wait-LocalUiHeartbeat([int]$MaxWaitMs = 15000) {
  $deadline = (Get-Date).AddMilliseconds($MaxWaitMs)
  while ((Get-Date) -lt $deadline) {
    try {
      $resp = Invoke-RestMethod -Uri "http://127.0.0.1:${LOCAL_UI_PORT}/__amh_heartbeat" -TimeoutSec 1
      if ($resp -and $resp.ok) { return $true }
    } catch {}
    Start-Sleep -Milliseconds 180
  }
  return $false
}

function Get-AmhPhysicalPrinters {
  $list = New-Object System.Collections.Generic.List[string]
  try {
    Add-Type -AssemblyName System.Drawing
    foreach ($p in [System.Drawing.Printing.PrinterSettings]::InstalledPrinters) {
      $n = ([string]$p).Trim()
      $lo = $n.ToLowerInvariant()
      if (-not $n) { continue }
      if ($lo -like "*microsoft print to pdf*" -or $lo -like "*xps document writer*" -or $lo -like "*onenote*" -or $lo -eq "fax" -or $lo -like "*adobe pdf*" -or $lo -like "*foxit*" -or $lo -like "*cutepdf*" -or $lo -like "*pdfcreator*") {
        continue
      }
      $list.Add($n)
    }
  } catch {}
  return $list
}

function Get-AmhDiagnosticsReport([string]$TargetDir, [string]$EffectiveCloudOrigin) {
  $sb = New-Object System.Text.StringBuilder
  [void]$sb.AppendLine("=== تقرير الفحص الشامل لنظام AMH للمحاسبة v${APP_VERSION_SHORT} ===")
  [void]$sb.AppendLine("الوقت: " + (Get-Date).ToString("yyyy-MM-dd HH:mm:ss"))
  [void]$sb.AppendLine("مجلد التثبيت: " + $TargetDir)
  [void]$sb.AppendLine("")

  # 1. Browser check (Edge / Chrome)
  $edgePaths = @(
    "$env:ProgramFiles(x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "$env:ProgramFiles\\Microsoft\\Edge\\Application\\msedge.exe"
  )
  $chromePaths = @(
    "$env:ProgramFiles\\Google\\Chrome\\Application\\chrome.exe",
    "$env:ProgramFiles(x86)\\Google\\Chrome\\Application\\chrome.exe",
    "$env:LOCALAPPDATA\\Google\\Chrome\\Application\\chrome.exe"
  )
  $hasEdge = $false; foreach ($ep in $edgePaths) { if (Test-Path $ep) { $hasEdge = $true } }
  $hasChrome = $false; foreach ($cp in $chromePaths) { if (Test-Path $cp) { $hasChrome = $true } }
  if ($hasEdge -or $hasChrome) {
    $browsers = @()
    if ($hasEdge) { $browsers += "Microsoft Edge" }
    if ($hasChrome) { $browsers += "Google Chrome" }
    [void]$sb.AppendLine("[OK] محرك العرض المدمج: " + ($browsers -join " + "))
  } else {
    [void]$sb.AppendLine("[!] تحذير: لم يتم العثور على Edge أو Chrome في المسارات القياسية.")
  }

  # 2. Local UI Server heartbeat
  $localOk = $false
  try {
    $hb = Invoke-RestMethod -Uri "http://127.0.0.1:${LOCAL_UI_PORT}/__amh_heartbeat" -TimeoutSec 2
    if ($hb -and $hb.ok) {
      $localOk = $true
      [void]$sb.AppendLine("[OK] الخادم المحلي المدمج (localhost:${LOCAL_UI_PORT}): يعمل — الإصدار v$($hb.version)")
    }
  } catch {}
  if (-not $localOk) {
    [void]$sb.AppendLine("[--] الخادم المحلي (localhost:${LOCAL_UI_PORT}): متوقف حالياً (سيعمل تلقائياً فور التثبيت)")
  }

  # 3. Print bridge heartbeat
  $bridgeOk = $false
  try {
    $br = Invoke-RestMethod -Uri "http://127.0.0.1:${PRINT_BRIDGE_PORT}/status" -TimeoutSec 2
    if ($br -and $br.ok) {
      $bridgeOk = $true
      [void]$sb.AppendLine("[OK] جسر الطباعة الحرارية الصامتة (127.0.0.1:${PRINT_BRIDGE_PORT}): يعمل بنجاح")
    }
  } catch {}
  if (-not $bridgeOk) {
    [void]$sb.AppendLine("[--] جسر الطباعة الحرارية (127.0.0.1:${PRINT_BRIDGE_PORT}): غير مشغّل حالياً")
  }

  # 4. Physical Printers
  $printers = Get-AmhPhysicalPrinters
  if ($printers.Count -gt 0) {
    [void]$sb.AppendLine("[OK] الطابعات الحقيقية المكتشفة (" + $printers.Count + "): " + ($printers -join " | "))
  } else {
    [void]$sb.AppendLine("[--] لم يتم اكتشاف طابعة حرارية/مكتبية متصلة حالياً (تم استبعاد الطابعات الوهمية تلقائياً)")
  }

  # 5. Live Cloud Health
  $cloudRes = Test-AmhCloudHealth $EffectiveCloudOrigin
  if ($cloudRes.ok) {
    [void]$sb.AppendLine("[OK] الاتصال السحابي (" + $cloudRes.url + "): " + $cloudRes.status + " (" + $cloudRes.detail + ")")
  } else {
    [void]$sb.AppendLine("[!] الاتصال السحابي (" + $cloudRes.url + "): " + $cloudRes.status)
  }

  # 6. Local Disk DB check
  $dbPath = Join-Path (Join-Path $TargetDir "data") "amh-database.json"
  if (Test-Path $dbPath) {
    $fi = Get-Item $dbPath
    $kb = [Math]::Round($fi.Length / 1024, 1)
    [void]$sb.AppendLine("[OK] قاعدة البيانات المحلية على القرص (data\\amh-database.json): موجودة ($kb KB)")
  } else {
    [void]$sb.AppendLine("[--] قاعدة البيانات المحلية (data\\amh-database.json): ستُنشأ تلقائياً فور أول مزامنة")
  }

  return $sb.ToString()
}

function Invoke-AmhBackgroundFn([string]$FnName, [object[]]$FnArgs, [scriptblock]$OnTick) {
  $iss = [System.Management.Automation.Runspaces.InitialSessionState]::CreateDefault()
  foreach ($n in @(
    'Normalize-CloudOrigin',
    'Test-AmhCloudHealth',
    'Write-AmhAppConfig',
    'Stop-AmhRunningServices',
    'Expand-ZipOverwrite',
    'Wait-LocalUiHeartbeat',
    'Get-AmhPhysicalPrinters',
    'Get-AmhDiagnosticsReport',
    'Invoke-AmhFullInstall'
  )) {
    $cmd = Get-Command $n -CommandType Function -ErrorAction SilentlyContinue
    if ($cmd) {
      $iss.Commands.Add((New-Object System.Management.Automation.Runspaces.SessionStateFunctionEntry($n, $cmd.Definition)))
    }
  }
  foreach ($vName in @('StageDir', 'BundleZip', 'BridgeDir', 'CloudOrigin', 'LocalUiOrigin')) {
    $vObj = Get-Variable -Name $vName -ErrorAction SilentlyContinue
    if ($vObj) {
      $iss.Variables.Add((New-Object System.Management.Automation.Runspaces.SessionStateVariableEntry($vName, $vObj.Value, $null)))
    }
  }
  $rs = [System.Management.Automation.Runspaces.RunspaceFactory]::CreateRunspace($iss)
  $rs.Open()
  $ps = [PowerShell]::Create()
  $ps.Runspace = $rs
  [void]$ps.AddCommand($FnName)
  if ($FnArgs) {
    foreach ($arg in $FnArgs) {
      [void]$ps.AddArgument($arg)
    }
  }
  $asyncResult = $ps.BeginInvoke()
  try {
    while (-not $asyncResult.IsCompleted) {
      if ($OnTick) { & $OnTick }
      [System.Windows.Forms.Application]::DoEvents()
      Start-Sleep -Milliseconds 35
    }
    if ($OnTick) { & $OnTick }
    return $ps.EndInvoke($asyncResult)
  } finally {
    try { $ps.Dispose() } catch {}
    try { $rs.Close(); $rs.Dispose() } catch {}
  }
}

function Invoke-AmhFullInstall([string]$TargetDir, [string]$EffectiveCloudOrigin, [bool]$CreateDesktopShortcut, [bool]$EnableBixolonBridge, [bool]$EnableAutoStartup, [bool]$PrintTestSlip, $ProgressReporter) {
  $reportProgress = {
    param([int]$pct, [string]$msg)
    if ($ProgressReporter -is [System.Collections.IDictionary]) {
      $ProgressReporter["pct"] = $pct
      $ProgressReporter["msg"] = $msg
    } elseif ($ProgressReporter -is [scriptblock]) {
      & $ProgressReporter $pct $msg
    }
  }
  $cleanCloud = Normalize-CloudOrigin $EffectiveCloudOrigin
  & $reportProgress 8 "جارٍ إيقاف أي نسخة سابقة وتجهيز مجلدات التثبيت الموحّدة..."
  Stop-AmhRunningServices
  New-Item -ItemType Directory -Force -Path $TargetDir | Out-Null
  New-Item -ItemType Directory -Force -Path (Join-Path $TargetDir "data") | Out-Null
  New-Item -ItemType Directory -Force -Path (Join-Path (Join-Path $TargetDir "data") "backups") | Out-Null
  New-Item -ItemType Directory -Force -Path $BridgeDir | Out-Null

  & $reportProgress 26 "جارٍ استخراج البرنامج الكامل وجميع الشاشات والتبويبات المدمجة (app/ v${APP_VERSION_SHORT})..."
  if (Test-Path $BundleZip) {
    $oldAssetsDir = Join-Path $TargetDir "app\\assets"
    if (Test-Path $oldAssetsDir) {
      Remove-Item -Path $oldAssetsDir -Recurse -Force -ErrorAction SilentlyContinue
    }
    try {
      Expand-ZipOverwrite $BundleZip $TargetDir
    } catch {
      try {
        Expand-Archive -LiteralPath $BundleZip -DestinationPath $TargetDir -Force
      } catch {
        $shell = New-Object -ComObject Shell.Application
        $zipNs = $shell.NameSpace($BundleZip)
        $dstNs = $shell.NameSpace($TargetDir)
        if ($zipNs -and $dstNs) { $dstNs.CopyHere($zipNs.Items(), 0x14) }
      }
    }
  }

  & $reportProgress 40 "جارٍ ربط البرنامج بالسحابة وتوحيد قاعدة البيانات مع تطبيق الويب و C++ (app-config.json)..."
  $null = Write-AmhAppConfig $TargetDir $cleanCloud

  $startupDir = [Environment]::GetFolderPath("Startup")

  if ($EnableBixolonBridge) {
    & $reportProgress 54 "جارٍ تثبيت وتشغيل جسر الطباعة الحرارية الصامتة لطابعة BIXOLON..."
    $srcBridgePs1 = Join-Path $TargetDir "bridge\\bridge.ps1"
    $srcBridgeVbs = Join-Path $TargetDir "bridge\\start-bridge.vbs"
    if (Test-Path $srcBridgePs1) { Copy-Item -Force $srcBridgePs1 (Join-Path $BridgeDir "bridge.ps1") }
    if (Test-Path $srcBridgeVbs) { Copy-Item -Force $srcBridgeVbs (Join-Path $BridgeDir "start-bridge.vbs") }

    $vbsPath = Join-Path $BridgeDir "start-bridge.vbs"
    if (Test-Path $vbsPath) {
      if ($EnableAutoStartup) {
        Copy-Item -Force $vbsPath (Join-Path $startupDir "AMH-Print-Bridge.vbs")
      }
      Start-Process -FilePath "wscript.exe" -ArgumentList ('"' + $vbsPath + '"')
    }
  }

  & $reportProgress 70 "جارٍ تشغيل خادم الواجهات والبيانات المحلي (localhost:${LOCAL_UI_PORT})..."
  $localSrvPs1 = Join-Path $TargetDir "local-server.ps1"
  $localSrvVbs = Join-Path $TargetDir "start-local-server.vbs"
  if ($EnableAutoStartup -and (Test-Path $localSrvPs1)) {
    $startupLocalVbsContent = 'Set WshShell = CreateObject("WScript.Shell")' + "\`r\`n" +
      'WshShell.Run "powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File """ & "' + $localSrvPs1.Replace('"', '""') + '" & """", 0, False'
    [System.IO.File]::WriteAllText((Join-Path $startupDir "AMH-Local-UI-Server.vbs"), $startupLocalVbsContent, [System.Text.Encoding]::UTF8)
  }
  if (Test-Path $localSrvVbs) {
    Start-Process -FilePath "wscript.exe" -ArgumentList ('"' + $localSrvVbs + '"')
  }
  $null = Wait-LocalUiHeartbeat 14000

  & $reportProgress 85 "جارٍ إنشاء اختصارات سطح المكتب وقائمة ابدأ وتسجيل البرنامج في ويندوز..."
  $exePath = Join-Path $TargetDir "AMH-Accounting.exe"
  $icoPath = Join-Path $TargetDir "AMH-Accounting.ico"
  $ws = New-Object -ComObject WScript.Shell

  if ($CreateDesktopShortcut) {
    $desktop = [Environment]::GetFolderPath("Desktop")
    foreach ($lnkName in @("AMH للمحاسبة.lnk", "AMH Accounting.lnk")) {
      $lnk = $ws.CreateShortcut((Join-Path $desktop $lnkName))
      $lnk.TargetPath = $exePath
      $lnk.WorkingDirectory = $TargetDir
      if (Test-Path $icoPath) { $lnk.IconLocation = "$icoPath,0" }
      $lnk.Description = "AMH للمحاسبة v${APP_VERSION_SHORT} - برنامج المحاسبة والمستودعات والصيانة المتكامل"
      $lnk.Save()
    }
  }

  $startMenuDir = Join-Path ([Environment]::GetFolderPath("Programs")) "AMH للمحاسبة"
  New-Item -ItemType Directory -Force -Path $startMenuDir | Out-Null
  $startLnk = $ws.CreateShortcut((Join-Path $startMenuDir "AMH للمحاسبة.lnk"))
  $startLnk.TargetPath = $exePath
  $startLnk.WorkingDirectory = $TargetDir
  if (Test-Path $icoPath) { $startLnk.IconLocation = "$icoPath,0" }
  $startLnk.Description = "AMH للمحاسبة v${APP_VERSION_SHORT} - برنامج المحاسبة والمستودعات والصيانة المتكامل"
  $startLnk.Save()

  $ctrlVbs = Join-Path $TargetDir "AMH-Control-Center.vbs"
  if (Test-Path $ctrlVbs) {
    $ctrlLnk = $ws.CreateShortcut((Join-Path $startMenuDir "مركز التحكم والإصلاح — AMH.lnk"))
    $ctrlLnk.TargetPath = "wscript.exe"
    $ctrlLnk.Arguments = '"' + $ctrlVbs + '"'
    $ctrlLnk.WorkingDirectory = $TargetDir
    if (Test-Path $icoPath) { $ctrlLnk.IconLocation = "$icoPath,0" }
    $ctrlLnk.Description = "فحص الربط السحابي، إعادة تشغيل الخدمات، وصيانة نظام AMH"
    $ctrlLnk.Save()
  }

  # Register in Windows Installed Apps (Add/Remove Programs)
  $regPath = "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\AMH-Accounting"
  New-Item -Path $regPath -Force | Out-Null
  New-ItemProperty -Path $regPath -Name "DisplayName" -Value "AMH للمحاسبة - نظام المحاسبة والمستودعات والصيانة" -PropertyType String -Force | Out-Null
  New-ItemProperty -Path $regPath -Name "Publisher" -Value "AMH Accounting Systems" -PropertyType String -Force | Out-Null
  New-ItemProperty -Path $regPath -Name "DisplayVersion" -Value "${APP_VERSION_SHORT}" -PropertyType String -Force | Out-Null
  New-ItemProperty -Path $regPath -Name "DisplayIcon" -Value $icoPath -PropertyType String -Force | Out-Null
  New-ItemProperty -Path $regPath -Name "InstallLocation" -Value $TargetDir -PropertyType String -Force | Out-Null
  New-ItemProperty -Path $regPath -Name "UninstallString" -Value ('"' + (Join-Path $TargetDir "Uninstall-AMH.bat") + '"') -PropertyType String -Force | Out-Null
  New-ItemProperty -Path $regPath -Name "NoModify" -Value 1 -PropertyType DWord -Force | Out-Null
  New-ItemProperty -Path $regPath -Name "NoRepair" -Value 1 -PropertyType DWord -Force | Out-Null

  if ($PrintTestSlip) {
    & $reportProgress 94 "جارٍ إرسال ورقة اختبار الطباعة الحرارية المباشرة إلى طابعة BIXOLON..."
    Start-Sleep -Milliseconds 450
    try {
      $testEscPos = [byte[]](0x1B,0x40,0x1B,0x61,0x01,0x1D,0x21,0x11) + [System.Text.Encoding]::ASCII.GetBytes("AMH ACCOUNTING ERP\`n") + [byte[]](0x1D,0x21,0x00) + [System.Text.Encoding]::ASCII.GetBytes("Desktop Standalone v${APP_VERSION_SHORT}\`nCloud Sync + BIXOLON Ready\`nAuto-Cut Ready 100%\`n--------------------------------\`n") + [byte[]](0x1D,0x56,0x42,0x00)
      $b64 = [Convert]::ToBase64String($testEscPos)
      $testBody = '{"printer":"","dataBase64":"' + $b64 + '"}'
      try {
        Invoke-RestMethod -Uri "http://127.0.0.1:${LOCAL_UI_PORT}/__amh_print/print-raw" -Method Post -ContentType "text/plain;charset=utf-8" -Body $testBody -TimeoutSec 3 | Out-Null
      } catch {
        Invoke-RestMethod -Uri "http://127.0.0.1:${PRINT_BRIDGE_PORT}/print-raw" -Method Post -ContentType "text/plain;charset=utf-8" -Body $testBody -TimeoutSec 3 | Out-Null
      }
    } catch {}
  }

  & $reportProgress 100 "اكتمل التثبيت وتوحيد البيانات والربط السحابي بنجاح! جارٍ فتح نظام AMH للمحاسبة..."
  if (Test-Path $exePath) {
    Start-Process -FilePath $exePath -WorkingDirectory $TargetDir
  }
}

try {
  Add-Type -AssemblyName System.Windows.Forms
  Add-Type -AssemblyName System.Drawing
  [System.Windows.Forms.Application]::EnableVisualStyles()

  # Dark-Gold Unified Executive Palette matching AMH ERP
  $colBgDark   = [System.Drawing.Color]::FromArgb(17, 18, 20)
  $colSurface  = [System.Drawing.Color]::FromArgb(24, 26, 30)
  $colCard     = [System.Drawing.Color]::FromArgb(33, 36, 42)
  $colGold     = [System.Drawing.Color]::FromArgb(217, 178, 59)
  $colGoldLt   = [System.Drawing.Color]::FromArgb(244, 216, 123)
  $colText     = [System.Drawing.Color]::FromArgb(244, 240, 230)
  $colMuted    = [System.Drawing.Color]::FromArgb(176, 182, 194)
  $colEmerald  = [System.Drawing.Color]::FromArgb(110, 231, 183)
  $colDanger   = [System.Drawing.Color]::FromArgb(185, 28, 28)

  $form = New-Object System.Windows.Forms.Form
  $form.Text = "معالج تثبيت نظام AMH للمحاسبة المتكامل — Setup v${APP_VERSION_SHORT}"
  $form.Size = New-Object System.Drawing.Size(708, 585)
  $form.StartPosition = "CenterScreen"
  $form.FormBorderStyle = "FixedDialog"
  $form.MaximizeBox = $false
  $form.BackColor = $colBgDark
  $form.ForeColor = $colText
  $form.RightToLeft = [System.Windows.Forms.RightToLeft]::Yes
  $form.RightToLeftLayout = $true
  $form.Font = New-Object System.Drawing.Font("Tahoma", 9.2)

  # Top Executive Header Banner
  $hdrPanel = New-Object System.Windows.Forms.Panel
  $hdrPanel.Dock = "Top"
  $hdrPanel.Height = 86
  $hdrPanel.BackColor = $colSurface
  $form.Controls.Add($hdrPanel)

  $goldLine = New-Object System.Windows.Forms.Panel
  $goldLine.Dock = "Bottom"
  $goldLine.Height = 2
  $goldLine.BackColor = $colGold
  $hdrPanel.Controls.Add($goldLine)

  $lblTitle = New-Object System.Windows.Forms.Label
  $lblTitle.Text = "نظام AMH للمحاسبة والمستودعات والصيانة — المثبّت الشامل v${APP_VERSION_SHORT}"
  $lblTitle.Font = New-Object System.Drawing.Font("Tahoma", 11.5, [System.Drawing.FontStyle]::Bold)
  $lblTitle.ForeColor = $colGoldLt
  $lblTitle.Location = New-Object System.Drawing.Point(18, 12)
  $lblTitle.Size = New-Object System.Drawing.Size(656, 26)
  $hdrPanel.Controls.Add($lblTitle)

  $lblPub = New-Object System.Windows.Forms.Label
  $lblPub.Text = "نسخة سطح مكتب مدمجة 100% + ربط سحابي فوري + طباعة حرارية صامتة + إرسال تلقائي للواتساب ومجموعة النظام"
  $lblPub.Font = New-Object System.Drawing.Font("Tahoma", 8.5)
  $lblPub.ForeColor = $colMuted
  $lblPub.Location = New-Object System.Drawing.Point(18, 44)
  $lblPub.Size = New-Object System.Drawing.Size(656, 22)
  $hdrPanel.Controls.Add($lblPub)

  # 4-Tab Arabic RTL TabControl
  $tabControl = New-Object System.Windows.Forms.TabControl
  $tabControl.Location = New-Object System.Drawing.Point(16, 98)
  $tabControl.Size = New-Object System.Drawing.Size(660, 355)
  $tabControl.RightToLeft = [System.Windows.Forms.RightToLeft]::Yes
  $tabControl.RightToLeftLayout = $true
  $tabControl.Font = New-Object System.Drawing.Font("Tahoma", 9.2, [System.Drawing.FontStyle]::Bold)
  $tabControl.Padding = New-Object System.Drawing.Point(14, 6)
  $form.Controls.Add($tabControl)

  # ================= TAB 1: التثبيت السريع =================
  $tabInstall = New-Object System.Windows.Forms.TabPage
  $tabInstall.Text = "التثبيت السريع"
  $tabInstall.BackColor = $colSurface
  $tabInstall.ForeColor = $colText
  $tabInstall.Font = New-Object System.Drawing.Font("Tahoma", 9.0)
  [void]$tabControl.TabPages.Add($tabInstall)

  $lblPath = New-Object System.Windows.Forms.Label
  $lblPath.Text = "مسار تثبيت البرنامج وحزمة الواجهات وقاعدة البيانات المحلية:"
  $lblPath.Font = New-Object System.Drawing.Font("Tahoma", 9.2, [System.Drawing.FontStyle]::Bold)
  $lblPath.ForeColor = $colGoldLt
  $lblPath.Location = New-Object System.Drawing.Point(18, 14)
  $lblPath.Size = New-Object System.Drawing.Size(610, 22)
  $tabInstall.Controls.Add($lblPath)

  $txtPath = New-Object System.Windows.Forms.TextBox
  $txtPath.Text = $DefaultInstallDir
  $txtPath.Location = New-Object System.Drawing.Point(116, 40)
  $txtPath.Size = New-Object System.Drawing.Size(512, 26)
  $txtPath.BackColor = $colCard
  $txtPath.ForeColor = $colGoldLt
  $txtPath.BorderStyle = "FixedSingle"
  $tabInstall.Controls.Add($txtPath)

  $btnBrowse = New-Object System.Windows.Forms.Button
  $btnBrowse.Text = "تصفح..."
  $btnBrowse.Location = New-Object System.Drawing.Point(18, 39)
  $btnBrowse.Size = New-Object System.Drawing.Size(88, 27)
  $btnBrowse.BackColor = $colCard
  $btnBrowse.ForeColor = $colText
  $btnBrowse.FlatStyle = "Flat"
  $btnBrowse.Add_Click({
    $fbd = New-Object System.Windows.Forms.FolderBrowserDialog
    $fbd.Description = "اختر مجلد تثبيت برنامج AMH للمحاسبة"
    $fbd.SelectedPath = $txtPath.Text
    if ($fbd.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
      $txtPath.Text = $fbd.SelectedPath
    }
  })
  $tabInstall.Controls.Add($btnBrowse)

  $chkApp = New-Object System.Windows.Forms.CheckBox
  $chkApp.Text = "تثبيت حزمة النظام الكاملة v${APP_VERSION_SHORT} (جميع الشاشات والتبويبات والـ API مدمجة محلياً 100%)"
  $chkApp.Checked = $true
  $chkApp.Enabled = $false
  $chkApp.Location = New-Object System.Drawing.Point(18, 80)
  $chkApp.Size = New-Object System.Drawing.Size(610, 24)
  $tabInstall.Controls.Add($chkApp)

  $chkCloudSync = New-Object System.Windows.Forms.CheckBox
  $chkCloudSync.Text = "تفعيل الربط السحابي الفوري والمزامنة التلقائية مع السحابة وواتساب مجموعة النظام"
  $chkCloudSync.Checked = $true
  $chkCloudSync.Enabled = $false
  $chkCloudSync.ForeColor = $colEmerald
  $chkCloudSync.Location = New-Object System.Drawing.Point(18, 108)
  $chkCloudSync.Size = New-Object System.Drawing.Size(610, 24)
  $tabInstall.Controls.Add($chkCloudSync)

  $chkBridge = New-Object System.Windows.Forms.CheckBox
  $chkBridge.Text = "تثبيت وتشغيل جسر الطباعة الحرارية الصامتة لطابعات BIXOLON (بدون نافذة + قص تلقائي)"
  $chkBridge.Checked = $true
  $chkBridge.Location = New-Object System.Drawing.Point(18, 136)
  $chkBridge.Size = New-Object System.Drawing.Size(610, 24)
  $tabInstall.Controls.Add($chkBridge)

  $chkDesk = New-Object System.Windows.Forms.CheckBox
  $chkDesk.Text = "إنشاء اختصارات على سطح المكتب (Desktop) وقائمة ابدأ وتشغيل الخدمة تلقائياً مع ويندوز"
  $chkDesk.Checked = $true
  $chkDesk.Location = New-Object System.Drawing.Point(18, 164)
  $chkDesk.Size = New-Object System.Drawing.Size(610, 24)
  $tabInstall.Controls.Add($chkDesk)

  $chkTestPrint = New-Object System.Windows.Forms.CheckBox
  $chkTestPrint.Text = "طباعة ورقة اختبار فورية على طابعة BIXOLON المتصلة فور اكتمال التثبيت"
  $chkTestPrint.Checked = $false
  $chkTestPrint.ForeColor = $colGoldLt
  $chkTestPrint.Location = New-Object System.Drawing.Point(18, 192)
  $chkTestPrint.Size = New-Object System.Drawing.Size(610, 24)
  $tabInstall.Controls.Add($chkTestPrint)

  $lblStatus = New-Object System.Windows.Forms.Label
  $lblStatus.Text = "جاهز للتثبيت — جميع التحديثات والتبويبات مدمجة بالكامل ومرتبطة بالسحابة."
  $lblStatus.ForeColor = $colGoldLt
  $lblStatus.Location = New-Object System.Drawing.Point(18, 232)
  $lblStatus.Size = New-Object System.Drawing.Size(610, 24)
  $tabInstall.Controls.Add($lblStatus)

  $progress = New-Object System.Windows.Forms.ProgressBar
  $progress.Location = New-Object System.Drawing.Point(18, 260)
  $progress.Size = New-Object System.Drawing.Size(610, 24)
  $progress.Value = 0
  $tabInstall.Controls.Add($progress)

  $lblFootHint = New-Object System.Windows.Forms.Label
  $lblFootHint.Text = "بيانات موحّدة 100%: تتشارك نسخة الكمبيوتر (Setup / C++) وتطبيق الويب نفس قاعدة البيانات data\\amh-database.json والمزامنة السحابية بأمان تام."
  $lblFootHint.ForeColor = $colMuted
  $lblFootHint.Font = New-Object System.Drawing.Font("Tahoma", 8.0)
  $lblFootHint.Location = New-Object System.Drawing.Point(18, 290)
  $lblFootHint.Size = New-Object System.Drawing.Size(610, 22)
  $tabInstall.Controls.Add($lblFootHint)

  # ================= TAB 2: الربط السحابي =================
  $tabCloud = New-Object System.Windows.Forms.TabPage
  $tabCloud.Text = "الربط السحابي"
  $tabCloud.BackColor = $colSurface
  $tabCloud.ForeColor = $colText
  $tabCloud.Font = New-Object System.Drawing.Font("Tahoma", 9.0)
  [void]$tabControl.TabPages.Add($tabCloud)

  $lblCloudTitle = New-Object System.Windows.Forms.Label
  $lblCloudTitle.Text = "عنوان الخادم السحابي المرتبط بالنظام (Cloud Origin):"
  $lblCloudTitle.Font = New-Object System.Drawing.Font("Tahoma", 9.2, [System.Drawing.FontStyle]::Bold)
  $lblCloudTitle.ForeColor = $colGoldLt
  $lblCloudTitle.Location = New-Object System.Drawing.Point(18, 16)
  $lblCloudTitle.Size = New-Object System.Drawing.Size(610, 22)
  $tabCloud.Controls.Add($lblCloudTitle)

  $txtCloudOrigin = New-Object System.Windows.Forms.TextBox
  $txtCloudOrigin.Text = $CloudOrigin
  $txtCloudOrigin.RightToLeft = [System.Windows.Forms.RightToLeft]::No
  $txtCloudOrigin.Location = New-Object System.Drawing.Point(18, 44)
  $txtCloudOrigin.Size = New-Object System.Drawing.Size(610, 26)
  $txtCloudOrigin.BackColor = $colCard
  $txtCloudOrigin.ForeColor = $colGoldLt
  $txtCloudOrigin.BorderStyle = "FixedSingle"
  $tabCloud.Controls.Add($txtCloudOrigin)

  $btnTestCloud = New-Object System.Windows.Forms.Button
  $btnTestCloud.Text = "فحص الاتصال بالسحابة الآن"
  $btnTestCloud.Font = New-Object System.Drawing.Font("Tahoma", 9.0, [System.Drawing.FontStyle]::Bold)
  $btnTestCloud.BackColor = $colGold
  $btnTestCloud.ForeColor = $colBgDark
  $btnTestCloud.FlatStyle = "Flat"
  $btnTestCloud.Location = New-Object System.Drawing.Point(330, 82)
  $btnTestCloud.Size = New-Object System.Drawing.Size(298, 34)
  $tabCloud.Controls.Add($btnTestCloud)

  $btnSaveCloud = New-Object System.Windows.Forms.Button
  $btnSaveCloud.Text = "حفظ عنوان السحابة وتحديث الربط"
  $btnSaveCloud.Font = New-Object System.Drawing.Font("Tahoma", 9.0, [System.Drawing.FontStyle]::Bold)
  $btnSaveCloud.BackColor = $colCard
  $btnSaveCloud.ForeColor = $colText
  $btnSaveCloud.FlatStyle = "Flat"
  $btnSaveCloud.Location = New-Object System.Drawing.Point(18, 82)
  $btnSaveCloud.Size = New-Object System.Drawing.Size(298, 34)
  $tabCloud.Controls.Add($btnSaveCloud)

  $lblCloudResult = New-Object System.Windows.Forms.Label
  $lblCloudResult.Text = "الحالة: اضغط «فحص الاتصال بالسحابة الآن» للتحقق من جاهزية الربط الفوري وسرعة الاستجابة."
  $lblCloudResult.ForeColor = $colMuted
  $lblCloudResult.BackColor = $colCard
  $lblCloudResult.Padding = New-Object System.Windows.Forms.Padding(10, 8, 10, 8)
  $lblCloudResult.Location = New-Object System.Drawing.Point(18, 128)
  $lblCloudResult.Size = New-Object System.Drawing.Size(610, 52)
  $tabCloud.Controls.Add($lblCloudResult)

  $lblCloudArch = New-Object System.Windows.Forms.Label
  $lblCloudArch.Text = "آلية العمل الهجينة الموحّدة (أسرع أداء + بيانات متطابقة مع تطبيق الويب):\`r\`n• الواجهات والشاشات والأزرار تعمل محلياً على localhost:${LOCAL_UI_PORT} بسرعة 0 مللي ثانية وبنفس تصميم الويب.\`r\`n• قاعدة بيانات موحّدة على القرص (data\\amh-database.json) وملف تعريف موحّد (%LOCALAPPDATA%\\AMH-Edge-Direct) لنسخة Setup و C++.\`r\`n• مزامنة فورية ثنائية الاتجاه مع تطبيق الويب والهاتف عبر Firebase Firestore وخادم المزامنة المباشرة."
  $lblCloudArch.ForeColor = $colText
  $lblCloudArch.Font = New-Object System.Drawing.Font("Tahoma", 8.6)
  $lblCloudArch.Location = New-Object System.Drawing.Point(18, 192)
  $lblCloudArch.Size = New-Object System.Drawing.Size(610, 114)
  $tabCloud.Controls.Add($lblCloudArch)

  $btnTestCloud.Add_Click({
    $btnTestCloud.Enabled = $false
    $lblCloudResult.ForeColor = $colGoldLt
    $lblCloudResult.Text = "جارٍ فحص الاتصال بـ /api/health على الخادم السحابي (بدون تجميد النافذة)..."
    [System.Windows.Forms.Application]::DoEvents()
    $resOut = Invoke-AmhBackgroundFn "Test-AmhCloudHealth" @($txtCloudOrigin.Text) $null
    $res = if ($resOut -is [array]) { $resOut[-1] } else { $resOut }
    if ($res -and $res.ok) {
      $lblCloudResult.ForeColor = $colEmerald
      $lblCloudResult.Text = "✓ " + $res.status + " — " + $res.detail + "\`r\`nالرابط المفحوص: " + $res.url
    } else {
      $lblCloudResult.ForeColor = [System.Drawing.Color]::FromArgb(252, 165, 165)
      $statusTxt = if ($res) { $res.status } else { "تعذر الاتصال" }
      $detailTxt = if ($res) { $res.detail } else { "" }
      $lblCloudResult.Text = "✕ " + $statusTxt + "\`r\`n" + $detailTxt
    }
    $btnTestCloud.Enabled = $true
  })

  $btnSaveCloud.Add_Click({
    $clean = Normalize-CloudOrigin $txtCloudOrigin.Text
    $txtCloudOrigin.Text = $clean
    $CloudOrigin = $clean
    $saved = Write-AmhAppConfig $txtPath.Text $clean
    if ($saved) {
      $localSrvVbs = Join-Path $txtPath.Text "start-local-server.vbs"
      if (Test-Path $localSrvVbs) {
        Stop-AmhRunningServices
        Start-Process -FilePath "wscript.exe" -ArgumentList ('"' + $localSrvVbs + '"')
        $null = Wait-LocalUiHeartbeat 8000
      }
      $lblCloudResult.ForeColor = $colEmerald
      $lblCloudResult.Text = "✓ تم حفظ عنوان السحابة وتحديث app-config.json وإعادة تنشيط الربط السحابي بنجاح."
    } else {
      $lblCloudResult.ForeColor = [System.Drawing.Color]::FromArgb(252, 165, 165)
      $lblCloudResult.Text = "✕ تعذر حفظ الإعدادات. تأكد من صلاحية الكتابة في مجلد التثبيت."
    }
  })

  # ================= TAB 3: التحديثات والمميزات =================
  $tabFeatures = New-Object System.Windows.Forms.TabPage
  $tabFeatures.Text = "التحديثات والمميزات"
  $tabFeatures.BackColor = $colSurface
  $tabFeatures.ForeColor = $colText
  $tabFeatures.Font = New-Object System.Drawing.Font("Tahoma", 9.0)
  [void]$tabControl.TabPages.Add($tabFeatures)

  $txtFeatures = New-Object System.Windows.Forms.TextBox
  $txtFeatures.Multiline = $true
  $txtFeatures.ReadOnly = $true
  $txtFeatures.ScrollBars = "Vertical"
  $txtFeatures.BackColor = $colCard
  $txtFeatures.ForeColor = $colText
  $txtFeatures.BorderStyle = "FixedSingle"
  $txtFeatures.Font = New-Object System.Drawing.Font("Tahoma", 9.0)
  $txtFeatures.Location = New-Object System.Drawing.Point(16, 14)
  $txtFeatures.Size = New-Object System.Drawing.Size(618, 294)
  $txtFeatures.Text = "حزمة نظام AMH للمحاسبة الشامل — الإصدار v${APP_VERSION_SHORT}\`r\`n" +
    "============================================================\`r\`n" +
    "1. الإرسال التلقائي لكل عملية للحساب ومجموعة النظام (واتساب):\`r\`n" +
    "   - كل فاتورة أو سند أو صيانة أو قسط أو تحويل أو مصروف أو إقفال وردية يُرسل تلقائياً إلى الحساب المعني مع نسخة فورية منسقة إلى مجموعة النظام.\`r\`n\`r\`n" +
    "2. توثيق وقت كل عملية وتعديل بالساعة والدقيقة:\`r\`n" +
    "   - عرض خانة وقت دقيقة (الساعة:الدقيقة ص/م) لكل إنشاء وتعديل في الفواتير والسندات والصيانة والأقساط.\`r\`n\`r\`n" +
    "3. توحيد وتحسين الألوان والتبويبات (الوضع الذهبي الداكن والكلاسيكي الفاتح):\`r\`n" +
    "   - تباين واضح وألوان متناسقة بالكامل في جميع الأزرار والتبويبات والتقارير.\`r\`n\`r\`n" +
    "4. تقرير حركة الأصناف بالعملات الثلاث + فلترة من تاريخ إلى تاريخ:\`r\`n" +
    "   - عرض كل عميل بعملته الحقيقية (دولار / سعودي / يمني) مع إجمالي الكميات.\`r\`n\`r\`n" +
    "5. منظومة حماية البيانات ومنع الفقدان:\`r\`n" +
    "   - سلة المحذوفات للاستعادة، منع تضارب التعديلات، مدقق المطابقة الذاتي اليومي، الاستعادة السحابية العميقة، والنسخ الاحتياطي التلقائي لمجموعة الواتساب.\`r\`n\`r\`n" +
    "6. طباعة حرارية صامتة RAW/GDI لطابعات BIXOLON + محرك APK و EXE المتكامل."
  $tabFeatures.Controls.Add($txtFeatures)

  # ================= TAB 4: الفحص والصيانة =================
  $tabDiag = New-Object System.Windows.Forms.TabPage
  $tabDiag.Text = "الفحص والصيانة"
  $tabDiag.BackColor = $colSurface
  $tabDiag.ForeColor = $colText
  $tabDiag.Font = New-Object System.Drawing.Font("Tahoma", 9.0)
  [void]$tabControl.TabPages.Add($tabDiag)

  $btnRunDiag = New-Object System.Windows.Forms.Button
  $btnRunDiag.Text = "تشغيل فحص شامل الآن"
  $btnRunDiag.Font = New-Object System.Drawing.Font("Tahoma", 8.8, [System.Drawing.FontStyle]::Bold)
  $btnRunDiag.BackColor = $colGold
  $btnRunDiag.ForeColor = $colBgDark
  $btnRunDiag.FlatStyle = "Flat"
  $btnRunDiag.Location = New-Object System.Drawing.Point(466, 12)
  $btnRunDiag.Size = New-Object System.Drawing.Size(166, 32)
  $tabDiag.Controls.Add($btnRunDiag)

  $btnRepairSvc = New-Object System.Windows.Forms.Button
  $btnRepairSvc.Text = "إصلاح وإعادة تشغيل الخدمات"
  $btnRepairSvc.Font = New-Object System.Drawing.Font("Tahoma", 8.5, [System.Drawing.FontStyle]::Bold)
  $btnRepairSvc.BackColor = $colCard
  $btnRepairSvc.ForeColor = $colEmerald
  $btnRepairSvc.FlatStyle = "Flat"
  $btnRepairSvc.Location = New-Object System.Drawing.Point(278, 12)
  $btnRepairSvc.Size = New-Object System.Drawing.Size(180, 32)
  $tabDiag.Controls.Add($btnRepairSvc)

  $btnOpenDir = New-Object System.Windows.Forms.Button
  $btnOpenDir.Text = "فتح مجلد التثبيت"
  $btnOpenDir.Font = New-Object System.Drawing.Font("Tahoma", 8.5)
  $btnOpenDir.BackColor = $colCard
  $btnOpenDir.ForeColor = $colText
  $btnOpenDir.FlatStyle = "Flat"
  $btnOpenDir.Location = New-Object System.Drawing.Point(142, 12)
  $btnOpenDir.Size = New-Object System.Drawing.Size(128, 32)
  $tabDiag.Controls.Add($btnOpenDir)

  $btnUninstall = New-Object System.Windows.Forms.Button
  $btnUninstall.Text = "إزالة التثبيت"
  $btnUninstall.Font = New-Object System.Drawing.Font("Tahoma", 8.5, [System.Drawing.FontStyle]::Bold)
  $btnUninstall.BackColor = $colDanger
  $btnUninstall.ForeColor = [System.Drawing.Color]::White
  $btnUninstall.FlatStyle = "Flat"
  $btnUninstall.Location = New-Object System.Drawing.Point(16, 12)
  $btnUninstall.Size = New-Object System.Drawing.Size(118, 32)
  $tabDiag.Controls.Add($btnUninstall)

  $txtDiagOut = New-Object System.Windows.Forms.TextBox
  $txtDiagOut.Multiline = $true
  $txtDiagOut.ReadOnly = $true
  $txtDiagOut.ScrollBars = "Vertical"
  $txtDiagOut.BackColor = $colCard
  $txtDiagOut.ForeColor = $colGoldLt
  $txtDiagOut.BorderStyle = "FixedSingle"
  $txtDiagOut.Font = New-Object System.Drawing.Font("Tahoma", 8.8)
  $txtDiagOut.Location = New-Object System.Drawing.Point(16, 54)
  $txtDiagOut.Size = New-Object System.Drawing.Size(616, 254)
  $txtDiagOut.Text = "اضغط «تشغيل فحص شامل الآن» للتحقق من محرك العرض، الخادم المحلي، جسر الطباعة، الطابعات الحقيقية، الاتصال بالسحابة، وقاعدة البيانات المحلية."
  $tabDiag.Controls.Add($txtDiagOut)

  $btnRunDiag.Add_Click({
    $btnRunDiag.Enabled = $false
    $txtDiagOut.Text = "جارٍ فحص النظام والخدمات والسحابة..."
    [System.Windows.Forms.Application]::DoEvents()
    $diagOut = Invoke-AmhBackgroundFn "Get-AmhDiagnosticsReport" @($txtPath.Text, $txtCloudOrigin.Text) $null
    $txtDiagOut.Text = if ($diagOut -is [array]) { [string]$diagOut[-1] } else { [string]$diagOut }
    $btnRunDiag.Enabled = $true
  })

  $btnRepairSvc.Add_Click({
    $btnRepairSvc.Enabled = $false
    $txtDiagOut.Text = "جارٍ إعادة تشغيل الخادم المحلي وجسر الطباعة..."
    [System.Windows.Forms.Application]::DoEvents()
    $null = Invoke-AmhBackgroundFn "Stop-AmhRunningServices" @() $null
    $localSrvVbs = Join-Path $txtPath.Text "start-local-server.vbs"
    $bridgeVbs = Join-Path $BridgeDir "start-bridge.vbs"
    if (Test-Path $bridgeVbs) { Start-Process -FilePath "wscript.exe" -ArgumentList ('"' + $bridgeVbs + '"') }
    if (Test-Path $localSrvVbs) { Start-Process -FilePath "wscript.exe" -ArgumentList ('"' + $localSrvVbs + '"') }
    $null = Invoke-AmhBackgroundFn "Wait-LocalUiHeartbeat" @(10000) $null
    $diagOut = Invoke-AmhBackgroundFn "Get-AmhDiagnosticsReport" @($txtPath.Text, $txtCloudOrigin.Text) $null
    $txtDiagOut.Text = if ($diagOut -is [array]) { [string]$diagOut[-1] } else { [string]$diagOut }
    $btnRepairSvc.Enabled = $true
  })

  $btnOpenDir.Add_Click({
    if (Test-Path $txtPath.Text) {
      Start-Process explorer.exe $txtPath.Text
    } else {
      $txtDiagOut.Text = "مجلد التثبيت غير موجود بعد — قم بتثبيت البرنامج أولاً من تبويب «التثبيت السريع»."
    }
  })

  $btnUninstall.Add_Click({
    $uninstBat = Join-Path $txtPath.Text "Uninstall-AMH.bat"
    $ans = [System.Windows.Forms.MessageBox]::Show(
      "هل أنت متأكد من إزالة تثبيت برنامج AMH للمحاسبة من هذا الجهاز؟ (بياناتك السحابية ستبقى آمنة)",
      "تأكيد إزالة التثبيت",
      [System.Windows.Forms.MessageBoxButtons]::YesNo,
      [System.Windows.Forms.MessageBoxIcon]::Warning
    )
    if ($ans -eq [System.Windows.Forms.DialogResult]::Yes) {
      Stop-AmhRunningServices
      if (Test-Path $uninstBat) {
        Start-Process -FilePath "cmd.exe" -ArgumentList ('/c "' + $uninstBat + '"') -WindowStyle Hidden
        $txtDiagOut.Text = "تم بدء إزالة التثبيت وإيقاف الخدمات."
      } else {
        $txtDiagOut.Text = "البرنامج غير مثبت في هذا المسار حالياً."
      }
    }
  })

  # Persistent Executive Footer Action Bar
  $footerPanel = New-Object System.Windows.Forms.Panel
  $footerPanel.Dock = "Bottom"
  $footerPanel.Height = 72
  $footerPanel.BackColor = $colSurface
  $form.Controls.Add($footerPanel)

  $footerLine = New-Object System.Windows.Forms.Panel
  $footerLine.Dock = "Top"
  $footerLine.Height = 1
  $footerLine.BackColor = [System.Drawing.Color]::FromArgb(52, 56, 66)
  $footerPanel.Controls.Add($footerLine)

  $btnInstall = New-Object System.Windows.Forms.Button
  $btnInstall.Text = "تثبيت وتشغيل البرنامج الآن (Install & Launch)"
  $btnInstall.Font = New-Object System.Drawing.Font("Tahoma", 10.2, [System.Drawing.FontStyle]::Bold)
  $btnInstall.BackColor = $colGold
  $btnInstall.ForeColor = $colBgDark
  $btnInstall.FlatStyle = "Flat"
  $btnInstall.Location = New-Object System.Drawing.Point(184, 14)
  $btnInstall.Size = New-Object System.Drawing.Size(492, 44)
  $footerPanel.Controls.Add($btnInstall)

  $btnCancel = New-Object System.Windows.Forms.Button
  $btnCancel.Text = "إغلاق"
  $btnCancel.Font = New-Object System.Drawing.Font("Tahoma", 9.5, [System.Drawing.FontStyle]::Bold)
  $btnCancel.BackColor = $colCard
  $btnCancel.ForeColor = $colText
  $btnCancel.FlatStyle = "Flat"
  $btnCancel.Location = New-Object System.Drawing.Point(16, 14)
  $btnCancel.Size = New-Object System.Drawing.Size(152, 44)
  $btnCancel.Add_Click({ $form.Close() })
  $footerPanel.Controls.Add($btnCancel)

  $btnInstall.Add_Click({
    $tabControl.SelectedTab = $tabInstall
    $btnInstall.Enabled = $false
    $btnCancel.Enabled = $false
    $tabControl.Enabled = $false
    $syncProgress = [Hashtable]::Synchronized(@{ pct = 4; msg = "جارٍ تجهيز التثبيت في الخلفية بسلاسة..." })
    $null = Invoke-AmhBackgroundFn "Invoke-AmhFullInstall" @(
      $txtPath.Text,
      $txtCloudOrigin.Text,
      $chkDesk.Checked,
      $chkBridge.Checked,
      $chkDesk.Checked,
      $chkTestPrint.Checked,
      $syncProgress
    ) {
      try {
        $p = [int]$syncProgress["pct"]
        if ($p -lt 0) { $p = 0 } elseif ($p -gt 100) { $p = 100 }
        $progress.Value = $p
        $m = [string]$syncProgress["msg"]
        if ($m) { $lblStatus.Text = $m }
      } catch {}
    }
    $progress.Value = 100
    Start-Sleep -Milliseconds 350
    $form.Close()
  })

  [void]$form.ShowDialog()
} catch {
  Invoke-AmhFullInstall $DefaultInstallDir $CloudOrigin $true $true $true $false $null
}
`;
  return Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(ps1.replace(/\r?\n/g, '\r\n'), 'utf8')]);
}

/**
 * Builds the BIXOLON Silent Thermal Print Bridge PowerShell script (`bridge.ps1`)
 * and VBS launcher (`start-bridge.vbs`) bundled inside `amh-bundle.zip`.
 */
function buildBundledBixolonBridgeFiles(): { bridgePs1: Buffer; startBridgeVbs: Buffer } {
  const bridgePs1Str = String.raw`# AMH Multi-Threaded Silent Print Bridge v${APP_VERSION_SHORT} (RAW ESC/POS + XPS_PASS + GDI)
$ErrorActionPreference = "SilentlyContinue"
Add-Type -AssemblyName System.Drawing
$code = @'
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Printing;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;

public class AMHPrintBridgeServer {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public class DOCINFOA { public string pDocName; public string pOutputFile; public string pDataType; }
  [DllImport("winspool.drv", EntryPoint = "OpenPrinterW", CharSet = CharSet.Unicode)]
  static extern bool OpenPrinter(string szPrinter, out IntPtr hPrinter, IntPtr pd);
  [DllImport("winspool.drv", EntryPoint = "ClosePrinter")]
  static extern bool ClosePrinter(IntPtr hPrinter);
  [DllImport("winspool.drv", EntryPoint = "StartDocPrinterW", CharSet = CharSet.Unicode)]
  static extern bool StartDocPrinter(IntPtr hPrinter, int level, [In] DOCINFOA di);
  [DllImport("winspool.drv", EntryPoint = "EndDocPrinter")]
  static extern bool EndDocPrinter(IntPtr hPrinter);
  [DllImport("winspool.drv", EntryPoint = "StartPagePrinter")]
  static extern bool StartPagePrinter(IntPtr hPrinter);
  [DllImport("winspool.drv", EntryPoint = "EndPagePrinter")]
  static extern bool EndPagePrinter(IntPtr hPrinter);
  [DllImport("winspool.drv", EntryPoint = "WritePrinter")]
  static extern bool WritePrinter(IntPtr hPrinter, IntPtr pBytes, int dwCount, out int dwWritten);

  private readonly int _port;
  private volatile bool _running = true;
  private readonly List<TcpListener> _listeners = new List<TcpListener>();

  public AMHPrintBridgeServer(int port) {
    _port = port;
  }

  public static bool IsVirtualPrinter(string name) {
    if (string.IsNullOrWhiteSpace(name)) return true;
    return Regex.IsMatch(name, @"Microsoft Print to PDF|Microsoft XPS|OneNote|Fax|Send To|Adobe PDF|Foxit|CutePDF|PDFCreator|WebEx|AnyDesk|Snagit|doPDF|PrimoPDF|Bullzip", RegexOptions.IgnoreCase);
  }

  public static bool IsThermalPrinterName(string name) {
    if (string.IsNullOrWhiteSpace(name)) return false;
    return Regex.IsMatch(name, @"BIXOLON|SRP|350|330|POS|Thermal|Receipt|80mm|58mm|XP-|Xprinter|Rongta|TM-|Star|TSP|Citizen|Sewoo|Zebra|Gprinter|GP-|80Series|58Series|Generic", RegexOptions.IgnoreCase);
  }

  public static bool IsOfficeGdiPrinterName(string name) {
    if (string.IsNullOrWhiteSpace(name)) return false;
    return Regex.IsMatch(name, @"HP |Hewlett|LaserJet|DeskJet|OfficeJet|Canon|Brother|Ricoh|Kyocera|Xerox|Konica|Lexmark|Pantum|Samsung ML|Samsung SL|Epson L|EcoTank", RegexOptions.IgnoreCase);
  }

  public static List<string> GetPhysicalPrinters() {
    var list = new List<string>();
    try {
      foreach (string p in PrinterSettings.InstalledPrinters) {
        if (!string.IsNullOrWhiteSpace(p) && !IsVirtualPrinter(p)) list.Add(p);
      }
    } catch {}
    return list;
  }

  public static string ResolvePhysicalPrinter(string requested) {
    var physical = GetPhysicalPrinters();
    if (physical.Count == 0) return "";
    if (!string.IsNullOrWhiteSpace(requested) && !requested.Equals("BIXOLON", StringComparison.OrdinalIgnoreCase)) {
      foreach (var p in physical) {
        if (p.Equals(requested, StringComparison.OrdinalIgnoreCase)) return p;
      }
      foreach (var p in physical) {
        if (p.IndexOf(requested, StringComparison.OrdinalIgnoreCase) >= 0) return p;
      }
    }
    foreach (var p in physical) {
      if (IsThermalPrinterName(p)) return p;
    }
    try {
      var defPs = new PrinterSettings();
      if (!string.IsNullOrWhiteSpace(defPs.PrinterName) && !IsVirtualPrinter(defPs.PrinterName)) {
        return defPs.PrinterName;
      }
    } catch {}
    return physical[0];
  }

  public static bool SendRaw(string printerName, byte[] data, out string usedDataType) {
    usedDataType = "raw";
    if (string.IsNullOrEmpty(printerName) || IsVirtualPrinter(printerName) || data == null || data.Length == 0) return false;
    IntPtr h;
    if (!OpenPrinter(printerName, out h, IntPtr.Zero)) return false;
    bool ok = false;
    try {
      string[] tryTypes = new[] { "RAW" };
      foreach (var dt in tryTypes) {
        var di = new DOCINFOA { pDocName = "AMH Thermal Slip", pDataType = dt };
        if (StartDocPrinter(h, 1, di)) {
          usedDataType = "raw";
          if (StartPagePrinter(h)) {
            IntPtr mem = Marshal.AllocCoTaskMem(data.Length);
            try {
              Marshal.Copy(data, 0, mem, data.Length);
              int written = 0;
              ok = WritePrinter(h, mem, data.Length, out written) && written > 0;
            } finally {
              Marshal.FreeCoTaskMem(mem);
            }
            EndPagePrinter(h);
          }
          EndDocPrinter(h);
          if (ok) break;
        }
      }
    } finally {
      ClosePrinter(h);
    }
    return ok;
  }

  public static bool SendGdiImage(string printerName, byte[] pngBytes, int paperWidthMm) {
    if (string.IsNullOrEmpty(printerName) || IsVirtualPrinter(printerName) || pngBytes == null || pngBytes.Length == 0) return false;
    try {
      using (var ms = new MemoryStream(pngBytes))
      using (var img = Image.FromStream(ms))
      using (var doc = new PrintDocument()) {
        doc.PrinterSettings.PrinterName = printerName;
        if (!doc.PrinterSettings.IsValid) return false;
        doc.DocumentName = "AMH Receipt";
        doc.DefaultPageSettings.Margins = new Margins(0, 0, 0, 0);
        doc.OriginAtMargins = false;
        doc.PrintController = new StandardPrintController();
        if (IsThermalPrinterName(printerName)) {
          int wMm = (paperWidthMm >= 48 && paperWidthMm <= 90) ? paperWidthMm : 80;
          int wHundredths = (int)Math.Round(wMm * 100.0 / 25.4);
          int hHundredths = Math.Max(160, (int)Math.Round((wHundredths * (double)img.Height / Math.Max(1.0, (double)img.Width)) + 45));
          try { doc.DefaultPageSettings.PaperSize = new PaperSize("AMHThermal", wHundredths, hHundredths); } catch {}
        }
        doc.PrintPage += (s, ev) => {
          var clip = ev.Graphics.VisibleClipBounds;
          float availW = (clip.Width > 50f) ? clip.Width : (float)ev.PageBounds.Width;
          float clipLeft = (clip.Width > 50f) ? clip.Left : 0f;
          ev.Graphics.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;
          if (IsThermalPrinterName(printerName)) {
            float maxThermalW = (paperWidthMm <= 58 ? 172f : 254f);
            float targetW = Math.Max(100f, Math.Min(availW - 10f, maxThermalW));
            float scale = targetW / Math.Max(1f, (float)img.Width);
            float targetH = img.Height * scale;
            float drawX = clipLeft + Math.Max(0f, (availW - targetW) / 2f);
            ev.Graphics.DrawImage(img, drawX, 2f, targetW, targetH);
          } else {
            float targetW = Math.Max(100f, Math.Min(availW - 24f, 305f));
            float scale = targetW / Math.Max(1f, (float)img.Width);
            float targetH = img.Height * scale;
            float drawX = clipLeft + Math.Max(12f, (availW - targetW) / 2f);
            ev.Graphics.DrawImage(img, drawX, 12f, targetW, targetH);
          }
          ev.HasMorePages = false;
        };
        doc.Print();
        return true;
      }
    } catch {
      return false;
    }
  }

  private static string EscapeJson(string s) {
    if (string.IsNullOrEmpty(s)) return "";
    return s.Replace("\\", "\\\\").Replace("\"", "\\\"").Replace("\r", "").Replace("\n", "");
  }

  private static string BuildPrintersJsonArray(List<string> list) {
    var sb = new StringBuilder("[");
    for (int i = 0; i < list.Count; i++) {
      if (i > 0) sb.Append(",");
      sb.Append("\"").Append(EscapeJson(list[i])).Append("\"");
    }
    sb.Append("]");
    return sb.ToString();
  }

  private static void WriteJson(NetworkStream stream, int code, string statusText, string origin, string body) {
    string allowOrigin = string.IsNullOrWhiteSpace(origin) ? "*" : origin;
    byte[] bodyBytes = Encoding.UTF8.GetBytes(body ?? "");
    string hdr = "HTTP/1.1 " + code + " " + statusText + "\r\n" +
      "Access-Control-Allow-Origin: " + allowOrigin + "\r\n" +
      "Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n" +
      "Access-Control-Allow-Headers: Content-Type, Authorization, X-Requested-With, Cache-Control, Pragma, Accept, Access-Control-Request-Private-Network\r\n" +
      "Access-Control-Allow-Private-Network: true\r\n" +
      "Access-Control-Max-Age: 86400\r\n" +
      "Vary: Origin\r\n" +
      "Cache-Control: no-store\r\n" +
      "Content-Type: application/json; charset=utf-8\r\n" +
      "Content-Length: " + bodyBytes.Length + "\r\n" +
      "Connection: close\r\n\r\n";
    byte[] hdrBytes = Encoding.ASCII.GetBytes(hdr);
    stream.Write(hdrBytes, 0, hdrBytes.Length);
    if (bodyBytes.Length > 0) stream.Write(bodyBytes, 0, bodyBytes.Length);
    stream.Flush();
  }

  public void Run() {
    var v4 = new TcpListener(IPAddress.Loopback, _port);
    v4.Server.SetSocketOption(SocketOptionLevel.Socket, SocketOptionName.ReuseAddress, true);
    try {
      v4.Start(64);
    } catch {
      return;
    }
    _listeners.Add(v4);

    try {
      var v6 = new TcpListener(IPAddress.IPv6Loopback, _port);
      v6.Server.SetSocketOption(SocketOptionLevel.Socket, SocketOptionName.ReuseAddress, true);
      v6.Start(64);
      _listeners.Add(v6);
      var t6 = new Thread(() => AcceptLoop(v6)) { IsBackground = true };
      t6.Start();
    } catch {}

    AcceptLoop(v4);
  }

  private void AcceptLoop(TcpListener listener) {
    while (_running) {
      try {
        var client = listener.AcceptTcpClient();
        ThreadPool.QueueUserWorkItem(_ => HandleClient(client));
      } catch {
        if (!_running) break;
        Thread.Sleep(25);
      }
    }
  }

  private void HandleClient(TcpClient client) {
    try {
      client.NoDelay = true;
      client.ReceiveTimeout = 5000;
      client.SendTimeout = 15000;
      using (client)
      using (var stream = client.GetStream()) {
        var ms = new MemoryStream();
        var buf = new byte[16384];
        int headerEnd = -1;
        int contentLength = 0;

        while (true) {
          int read = 0;
          try { read = stream.Read(buf, 0, buf.Length); } catch { break; }
          if (read <= 0) break;
          ms.Write(buf, 0, read);
          if (headerEnd < 0) {
            var arr = ms.GetBuffer();
            int len = (int)ms.Length;
            for (int i = 0; i <= len - 4; i++) {
              if (arr[i] == 13 && arr[i + 1] == 10 && arr[i + 2] == 13 && arr[i + 3] == 10) {
                headerEnd = i + 4;
                string hdrStr = Encoding.ASCII.GetString(arr, 0, i);
                var m = Regex.Match(hdrStr, @"(?im)^Content-Length:\s*(\d+)");
                if (m.Success) int.TryParse(m.Groups[1].Value, out contentLength);
                break;
              }
            }
          }
          if (headerEnd >= 0 && (ms.Length - headerEnd) >= contentLength) break;
          if (ms.Length > 14 * 1024 * 1024) break;
        }

        if (headerEnd < 0) return;

        var allBytes = ms.ToArray();
        string headerText = Encoding.ASCII.GetString(allBytes, 0, headerEnd);
        string[] lines = headerText.Split(new[] { "\r\n" }, StringSplitOptions.None);
        if (lines.Length == 0) return;
        string[] reqParts = lines[0].Split(' ');
        string method = reqParts.Length >= 1 ? reqParts[0].ToUpperInvariant() : "GET";
        string pathOnly = reqParts.Length >= 2 ? reqParts[1] : "/";
        int qIdx = pathOnly.IndexOf('?');
        if (qIdx >= 0) pathOnly = pathOnly.Substring(0, qIdx);

        var originMatch = Regex.Match(headerText, @"(?im)^Origin:\s*([^\r\n]+)");
        string origin = originMatch.Success ? originMatch.Groups[1].Value.Trim() : "*";

        if (method == "OPTIONS") {
          WriteJson(stream, 204, "No Content", origin, "");
          return;
        }

        var physical = GetPhysicalPrinters();
        string bestPrinter = ResolvePhysicalPrinter("");
        bool hasPhysical = physical.Count > 0 && !string.IsNullOrEmpty(bestPrinter);
        string printersJson = BuildPrintersJsonArray(physical);

        if (method == "POST" && (pathOnly.StartsWith("/print-raw", StringComparison.OrdinalIgnoreCase) || pathOnly.StartsWith("/raw", StringComparison.OrdinalIgnoreCase))) {
          int avail = Math.Max(0, allBytes.Length - headerEnd);
          int take = contentLength > 0 ? Math.Min(contentLength, avail) : avail;
          string bodyStr = take > 0 ? Encoding.UTF8.GetString(allBytes, headerEnd, take) : "";
          var reqPrinterM = Regex.Match(bodyStr, "\"printer\"\\s*:\\s*\"([^\"]*)\"");
          string reqPrinter = reqPrinterM.Success ? reqPrinterM.Groups[1].Value : "";
          string targetPrinter = ResolvePhysicalPrinter(reqPrinter);
          if (string.IsNullOrEmpty(targetPrinter)) {
            WriteJson(stream, 404, "Not Found", origin, "{\"ok\":false,\"hasPhysicalPrinter\":false,\"error\":\"NO_PHYSICAL_PRINTER\",\"printers\":" + printersJson + "}");
            return;
          }

          var dataM = Regex.Match(bodyStr, "\"dataBase64\"\\s*:\\s*\"([^\"]+)\"");
          var imgM = Regex.Match(bodyStr, "\"imageBase64\"\\s*:\\s*\"([^\"]+)\"");
          var modeM = Regex.Match(bodyStr, "\"mode\"\\s*:\\s*\"([^\"]+)\"");
          var widthM = Regex.Match(bodyStr, "\"paperWidthMm\"\\s*:\\s*(\\d+)");
          string printMode = modeM.Success ? modeM.Groups[1].Value.ToLowerInvariant() : "auto";
          int paperWidthMm = 80;
          if (widthM.Success) int.TryParse(widthM.Groups[1].Value, out paperWidthMm);

          bool ok = false;
          string methodUsed = "raw";
          bool preferGdi = (printMode == "gdi") || (IsOfficeGdiPrinterName(targetPrinter) && !IsThermalPrinterName(targetPrinter));

          if (preferGdi && imgM.Success) {
            try {
              byte[] pngBytes = Convert.FromBase64String(imgM.Groups[1].Value);
              ok = SendGdiImage(targetPrinter, pngBytes, paperWidthMm);
              methodUsed = "gdi";
            } catch {}
          }
          if (!ok && dataM.Success && printMode != "gdi") {
            try {
              byte[] rawBytes = Convert.FromBase64String(dataM.Groups[1].Value);
              string dt;
              ok = SendRaw(targetPrinter, rawBytes, out dt);
              methodUsed = dt;
            } catch {}
          }
          if (!ok && imgM.Success) {
            try {
              byte[] pngBytes = Convert.FromBase64String(imgM.Groups[1].Value);
              ok = SendGdiImage(targetPrinter, pngBytes, paperWidthMm);
              methodUsed = "gdi";
            } catch {}
          }

          string respJson = "{\"ok\":" + (ok ? "true" : "false") + ",\"hasPhysicalPrinter\":true,\"printer\":\"" + EscapeJson(targetPrinter) + "\",\"method\":\"" + methodUsed + "\",\"printers\":" + printersJson + "}";
          WriteJson(stream, ok ? 200 : 500, ok ? "OK" : "Error", origin, respJson);
          return;
        }

        string statusJson = "{\"ok\":true,\"engine\":\"mt-tcp-winspool-gdi\",\"hasPhysicalPrinter\":" + (hasPhysical ? "true" : "false") + ",\"printer\":\"" + EscapeJson(bestPrinter) + "\",\"printers\":" + printersJson + "}";
        WriteJson(stream, 200, "OK", origin, statusJson);
      }
    } catch {}
  }
}
'@
Add-Type -TypeDefinition $code -ReferencedAssemblies @("System.dll", "System.Drawing.dll")
$srv = New-Object AMHPrintBridgeServer(${PRINT_BRIDGE_PORT})
$srv.Run()
`;

  const startBridgeVbsStr = [
    'Set WshShell = CreateObject("WScript.Shell")',
    'dir = WshShell.ExpandEnvironmentStrings("%LOCALAPPDATA%") & "\\AMH-Print-Bridge"',
    'WshShell.Run "powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File """ & dir & "\\bridge.ps1""", 0, False',
  ].join('\r\n');

  return {
    bridgePs1: Buffer.concat([
      Buffer.from([0xef, 0xbb, 0xbf]),
      Buffer.from(bridgePs1Str.replace(/\r?\n/g, '\r\n'), 'utf8'),
    ]),
    startBridgeVbs: Buffer.from(startBridgeVbsStr, 'utf8'),
  };
}

/**
 * Builds the Multi-Threaded Embedded Local UI Server (`local-server.ps1` + `start-local-server.vbs`)
 * WITH BUILT-IN SAME-ORIGIN DUAL-MODE NATIVE WINDOWS PRINTER ENGINE (`/__amh_print/*`)
 * AND the Smart Desktop Launcher (`launch-amh.ps1` + `launch-amh.vbs`) bundled inside `amh-bundle.zip`.
 *
 * All UI screens, tabs, buttons, JS bundles, CSS, fonts, icons, PDF workers, and native printing
 * live locally inside the installed desktop folder and run on `http://localhost:45731` (IPv4 + IPv6).
 * Only business data syncs with Firebase Firestore, while `/api/*` requests proxy transparently to `cloudOrigin`.
 */
function buildLocalEmbeddedUiServerFiles(cloudOrigin = FIXED_ORIGIN_PLACEHOLDER): {
  localServerPs1: Buffer;
  startLocalServerVbs: Buffer;
  launchAmhPs1: Buffer;
  launchAmhVbs: Buffer;
} {
  const safeDefaultOrigin = (cloudOrigin || FIXED_ORIGIN_PLACEHOLDER).trim().replace(/\/+$/, '');
  const localServerPs1Str = String.raw`# AMH Accounting ERP - High-Speed Multi-Threaded Embedded Desktop UI + Native Printer Server v${APP_VERSION_SHORT}
$ErrorActionPreference = "SilentlyContinue"
Add-Type -AssemblyName System.Drawing
$appDir = Join-Path $PSScriptRoot "app"
if (-not (Test-Path $appDir)) { exit 0 }

$cloudOrigin = ""
$cfgPath = Join-Path $PSScriptRoot "app-config.json"
if (Test-Path $cfgPath) {
  try {
    $cfgRaw = [System.IO.File]::ReadAllText($cfgPath, [System.Text.Encoding]::UTF8)
    $cfg = $cfgRaw | ConvertFrom-Json
    if ($cfg -and $cfg.cloudOrigin) {
      $cloudOrigin = ([string]$cfg.cloudOrigin).Trim().TrimEnd('/')
    }
  } catch {}
}

$serverCode = @'
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Printing;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;

public class AMHLocalUiServer {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  private class DOCINFOA {
    public string pDocName;
    public string pOutputFile;
    public string pDataType;
  }

  [DllImport("winspool.drv", EntryPoint = "OpenPrinterW", CharSet = CharSet.Unicode)]
  private static extern bool OpenPrinter(string szPrinter, out IntPtr hPrinter, IntPtr pd);
  [DllImport("winspool.drv", EntryPoint = "ClosePrinter")]
  private static extern bool ClosePrinter(IntPtr hPrinter);
  [DllImport("winspool.drv", EntryPoint = "StartDocPrinterW", CharSet = CharSet.Unicode)]
  private static extern bool StartDocPrinter(IntPtr hPrinter, int level, [In] DOCINFOA di);
  [DllImport("winspool.drv", EntryPoint = "EndDocPrinter")]
  private static extern bool EndDocPrinter(IntPtr hPrinter);
  [DllImport("winspool.drv", EntryPoint = "StartPagePrinter")]
  private static extern bool StartPagePrinter(IntPtr hPrinter);
  [DllImport("winspool.drv", EntryPoint = "EndPagePrinter")]
  private static extern bool EndPagePrinter(IntPtr hPrinter);
  [DllImport("winspool.drv", EntryPoint = "WritePrinter")]
  private static extern bool WritePrinter(IntPtr hPrinter, IntPtr pBytes, int dwCount, out int dwWritten);

  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  private static extern IntPtr FindWindowW(string lpClassName, string lpWindowName);
  private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")]
  private static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll")]
  private static extern bool IsWindow(IntPtr hWnd);
  [DllImport("user32.dll")]
  private static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  private static extern int GetWindowTextW(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
  [DllImport("user32.dll")]
  private static extern int GetWindowTextLengthW(IntPtr hWnd);
  [DllImport("user32.dll")]
  private static extern bool AllowSetForegroundWindow(int dwProcessId);
  [DllImport("user32.dll")]
  private static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")]
  private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
  [DllImport("user32.dll")]
  private static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
  [DllImport("kernel32.dll")]
  private static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")]
  private static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")]
  private static extern bool IsZoomed(IntPtr hWnd);
  [DllImport("user32.dll")]
  private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")]
  private static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")]
  private static extern bool BringWindowToTop(IntPtr hWnd);
  [DllImport("user32.dll")]
  private static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  private static extern bool PostMessageW(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);
  [DllImport("user32.dll")]
  private static extern bool ReleaseCapture();
  [DllImport("user32.dll")]
  private static extern int GetWindowLongW(IntPtr hWnd, int nIndex);
  [DllImport("user32.dll")]
  private static extern int SetWindowLongW(IntPtr hWnd, int nIndex, int dwNewLong);
  [DllImport("user32.dll")]
  private static extern bool GetWindowRect(IntPtr hWnd, out WINRECT lpRect);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  private static extern int GetClassNameW(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);
  [DllImport("user32.dll")]
  private static extern int SetWindowRgn(IntPtr hWnd, IntPtr hRgn, bool bRedraw);
  [DllImport("user32.dll")]
  private static extern int GetSystemMetrics(int nIndex);
  [DllImport("user32.dll")]
  private static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint dwFlags);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  private static extern bool GetMonitorInfoW(IntPtr hMonitor, ref MONITORINFO lpmi);
  [DllImport("gdi32.dll")]
  private static extern IntPtr CreateRectRgn(int nLeftRect, int nTopRect, int nRightRect, int nBottomRect);
  [DllImport("gdi32.dll")]
  private static extern bool DeleteObject(IntPtr hObject);
  [DllImport("user32.dll")]
  private static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")]
  private static extern bool SetProcessDpiAwarenessContext(IntPtr value);
  [DllImport("user32.dll")]
  private static extern IntPtr SetThreadDpiAwarenessContext(IntPtr dpiContext);
  [DllImport("dwmapi.dll")]
  private static extern int DwmSetWindowAttribute(IntPtr hwnd, int dwAttribute, ref int pvAttribute, int cbAttribute);

  private static bool _dpiInitAttempted = false;
  private static void EnsureDpiAware() {
    if (_dpiInitAttempted) return;
    _dpiInitAttempted = true;
    try {
      // DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = -4
      if (SetProcessDpiAwarenessContext(new IntPtr(-4))) return;
    } catch {}
    try {
      SetProcessDPIAware();
    } catch {}
  }

  private static IntPtr EnterPerMonitorV2Dpi() {
    EnsureDpiAware();
    try {
      return SetThreadDpiAwarenessContext(new IntPtr(-4));
    } catch {
      return IntPtr.Zero;
    }
  }

  private static void LeavePerMonitorV2Dpi(IntPtr prevCtx) {
    if (prevCtx == IntPtr.Zero) return;
    try {
      SetThreadDpiAwarenessContext(prevCtx);
    } catch {}
  }

  [StructLayout(LayoutKind.Sequential)]
  private struct WINRECT {
    public int Left;
    public int Top;
    public int Right;
    public int Bottom;
  }

  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  private struct MONITORINFO {
    public int cbSize;
    public WINRECT rcMonitor;
    public WINRECT rcWork;
    public uint dwFlags;
  }

  private WINRECT _savedWinRect;
  private bool _hasSavedWinRect = false;
  private int _croppedTopPx = 0;
  private bool _isVirtualMaximized = true;
  private bool _hasClientWorkArea = false;
  private WINRECT _clientWorkArea;
  private static IntPtr _lastAmhWindowHandle = IntPtr.Zero;

  private static bool IsAmhWindowTitle(string title) {
    if (string.IsNullOrEmpty(title)) return false;
    if (title.IndexOf("تأكيد تسجيل الدخول", StringComparison.OrdinalIgnoreCase) >= 0 ||
        title.IndexOf("تم تسجيل الدخول", StringComparison.OrdinalIgnoreCase) >= 0) {
      return false;
    }
    return title.IndexOf("عبدالرحمن ظافر", StringComparison.OrdinalIgnoreCase) >= 0 ||
           title.IndexOf("AMH —", StringComparison.OrdinalIgnoreCase) >= 0 ||
           title.IndexOf("AMH للمحاسبة", StringComparison.OrdinalIgnoreCase) >= 0;
  }

  private static IntPtr FindAmhWindowHandle() {
    try {
      IntPtr target = FindWindowW("AMHAccountingCppHostWnd", null);
      if (target != IntPtr.Zero && IsWindowVisible(target)) {
        _lastAmhWindowHandle = target;
        return target;
      }

      if (_lastAmhWindowHandle != IntPtr.Zero && IsWindow(_lastAmhWindowHandle) && IsWindowVisible(_lastAmhWindowHandle)) {
        return _lastAmhWindowHandle;
      }

      IntPtr framelessMatch = IntPtr.Zero;
      IntPtr fallbackMatch = IntPtr.Zero;
      EnumWindows((hWnd, lParam) => {
        try {
          if (!IsWindowVisible(hWnd)) return true;
          StringBuilder clsSb = new StringBuilder(128);
          int clsLen = GetClassNameW(hWnd, clsSb, clsSb.Capacity);
          string cls = clsLen > 0 ? clsSb.ToString() : "";
          bool isHostClass =
            string.Equals(cls, "AMHAccountingCppHostWnd", StringComparison.Ordinal) ||
            cls.StartsWith("Chrome_WidgetWin_", StringComparison.Ordinal);
          if (!isHostClass) return true;
          int tLen = GetWindowTextLengthW(hWnd);
          if (tLen <= 0 || tLen > 512) return true;
          StringBuilder tSb = new StringBuilder(tLen + 2);
          if (GetWindowTextW(hWnd, tSb, tSb.Capacity) <= 0) return true;
          if (IsAmhWindowTitle(tSb.ToString())) {
            const int GWL_STYLE_CHECK = -16;
            const int WS_CAPTION_CHECK = 0x00C00000;
            bool isFramelessApp = (GetWindowLongW(hWnd, GWL_STYLE_CHECK) & WS_CAPTION_CHECK) == 0;
            if (isFramelessApp) {
              framelessMatch = hWnd;
              return false;
            }
            if (fallbackMatch == IntPtr.Zero) {
              try {
                uint pid = 0;
                GetWindowThreadProcessId(hWnd, out pid);
                string procName = pid != 0 ? Process.GetProcessById((int)pid).ProcessName : "";
                if (!string.Equals(procName, "chrome", StringComparison.OrdinalIgnoreCase)) {
                  fallbackMatch = hWnd;
                }
              } catch {
                fallbackMatch = hWnd;
              }
            }
          }
        } catch {}
        return true;
      }, IntPtr.Zero);
      if (framelessMatch != IntPtr.Zero) {
        _lastAmhWindowHandle = framelessMatch;
        return framelessMatch;
      }
      if (fallbackMatch != IntPtr.Zero) return fallbackMatch;

      string[] procNames = new string[] { "AMH-Accounting", "msedge", "brave" };
      foreach (string pn in procNames) {
        Process[] procs = null;
        try { procs = Process.GetProcessesByName(pn); } catch { continue; }
        foreach (Process p in procs) {
          try {
            if (p.MainWindowHandle != IntPtr.Zero && IsAmhWindowTitle(p.MainWindowTitle)) {
              return p.MainWindowHandle;
            }
          } catch {}
        }
      }
    } catch {}
    return IntPtr.Zero;
  }

  private static bool IsNativeCppHostWindow(IntPtr hWnd) {
    if (hWnd == IntPtr.Zero) return false;
    try {
      StringBuilder sb = new StringBuilder(128);
      int len = GetClassNameW(hWnd, sb, sb.Capacity);
      if (len > 0 && string.Equals(sb.ToString(), "AMHAccountingCppHostWnd", StringComparison.Ordinal)) {
        return true;
      }
    } catch {}
    return false;
  }

  private static int EstimateChromiumCaptionPx() {
    try {
      int cap = GetSystemMetrics(4);      // SM_CYCAPTION
      int frame = GetSystemMetrics(33);   // SM_CYSIZEFRAME
      int pad = GetSystemMetrics(92);     // SM_CXPADDEDBORDER
      int total = cap + frame + pad + 1;
      if (total < 32) total = 32;
      if (total > 80) total = 80;
      return total;
    } catch {
      return 33;
    }
  }

  private static void ApplyWindowCropRegion(IntPtr target, int width, int height, int topCrop) {
    if (target == IntPtr.Zero || width <= 0 || height <= 0) return;
    try {
      if (topCrop > 0 && topCrop < height - 100) {
        IntPtr hRgn = CreateRectRgn(0, topCrop, width, height);
        if (hRgn != IntPtr.Zero) {
          if (SetWindowRgn(target, hRgn, true) == 0) {
            DeleteObject(hRgn);
          }
        }
      } else {
        SetWindowRgn(target, IntPtr.Zero, true);
      }
    } catch {}
  }

  private void ApplyFramelessObsidianWindow(IntPtr target, bool snapToWorkArea, int requestedTopCrop) {
    if (target == IntPtr.Zero) return;
    IntPtr prevDpi = EnterPerMonitorV2Dpi();
    try {
      int useDark = 1;
      if (DwmSetWindowAttribute(target, 20, ref useDark, 4) != 0) {
        DwmSetWindowAttribute(target, 19, ref useDark, 4);
      }
      int cornerPref = 2; // DWMWCP_ROUND
      DwmSetWindowAttribute(target, 33, ref cornerPref, 4);
      int borderCol = 0x001D313A; // #3A311D in BGR
      DwmSetWindowAttribute(target, 34, ref borderCol, 4);
      int captionCol = 0x001F1612; // #12161F in BGR
      DwmSetWindowAttribute(target, 35, ref captionCol, 4);
      int textCol = 0x007BD8F4; // #F4D87B in BGR
      DwmSetWindowAttribute(target, 36, ref textCol, 4);

      if (IsNativeCppHostWindow(target)) {
        const int GWL_STYLE_CPP = -16;
        const int WS_CAPTION_CPP = 0x00C00000;
        int cStyle = GetWindowLongW(target, GWL_STYLE_CPP);
        int cNext = cStyle & ~WS_CAPTION_CPP;
        if (cNext != cStyle) SetWindowLongW(target, GWL_STYLE_CPP, cNext);
        _croppedTopPx = 0;
        SetWindowRgn(target, IntPtr.Zero, true);
        SetWindowPos(target, IntPtr.Zero, 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0004 | 0x0020);
        return;
      }

      // Chromium --app= window on Windows 10/11 still draws its own white client-side caption bar
      // even after removing WS_CAPTION. Unmaximize, strip WS_CAPTION|WS_BORDER|WS_THICKFRAME
      // while explicitly preserving WS_MINIMIZEBOX|WS_SYSMENU so taskbar minimize/restore works cleanly.
      if (IsZoomed(target)) {
        ShowWindow(target, 9); // SW_RESTORE
      }

      const int GWL_STYLE = -16;
      const int WS_CAPTION = 0x00C00000;
      const int WS_BORDER = 0x00800000;
      const int WS_THICKFRAME = 0x00040000;
      const int WS_SYSMENU = 0x00080000;
      const int WS_MINIMIZEBOX = 0x00020000;
      int style = GetWindowLongW(target, GWL_STYLE);
      int nextStyle = (style & ~(WS_CAPTION | WS_BORDER | WS_THICKFRAME)) | WS_SYSMENU | WS_MINIMIZEBOX;
      if (nextStyle != style) {
        SetWindowLongW(target, GWL_STYLE, nextStyle);
      }

      int topCrop = requestedTopCrop > 0
        ? Math.Max(20, Math.Min(96, requestedTopCrop))
        : (_croppedTopPx > 0 ? _croppedTopPx : EstimateChromiumCaptionPx());
      _croppedTopPx = topCrop;

      WINRECT work;
      if (snapToWorkArea && TryGetMonitorWorkArea(target, out work)) {
        int ww = work.Right - work.Left;
        int wh = (work.Bottom - work.Top) + topCrop;
        SetWindowPos(target, IntPtr.Zero, work.Left, work.Top - topCrop, ww, wh, 0x0020 | 0x0004 | 0x0040);
        WINRECT actual;
        if (GetWindowRect(target, out actual) && (actual.Right - actual.Left) > 200 && (actual.Bottom - actual.Top) > 200) {
          ApplyWindowCropRegion(target, actual.Right - actual.Left, actual.Bottom - actual.Top, topCrop);
        } else {
          ApplyWindowCropRegion(target, ww, wh, topCrop);
        }
        _isVirtualMaximized = true;
        return;
      }

      WINRECT cur;
      if (GetWindowRect(target, out cur)) {
        int cw = cur.Right - cur.Left;
        int ch = cur.Bottom - cur.Top;
        SetWindowPos(target, IntPtr.Zero, cur.Left, cur.Top, cw, ch, 0x0020 | 0x0004 | 0x0040);
        WINRECT actual;
        if (GetWindowRect(target, out actual) && (actual.Right - actual.Left) > 200 && (actual.Bottom - actual.Top) > 200) {
          ApplyWindowCropRegion(target, actual.Right - actual.Left, actual.Bottom - actual.Top, topCrop);
        } else {
          ApplyWindowCropRegion(target, cw, ch, topCrop);
        }
      } else {
        SetWindowPos(target, IntPtr.Zero, 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0004 | 0x0020);
      }
    } catch {} finally {
      LeavePerMonitorV2Dpi(prevDpi);
    }
  }

  private bool TryGetMonitorWorkArea(IntPtr hWnd, out WINRECT work) {
    IntPtr prevDpi = EnterPerMonitorV2Dpi();
    work = new WINRECT();
    bool gotNative = false;
    try {
      IntPtr hMon = MonitorFromWindow(hWnd, 2); // MONITOR_DEFAULTTONEAREST
      if (hMon != IntPtr.Zero) {
        MONITORINFO mi = new MONITORINFO();
        mi.cbSize = Marshal.SizeOf(typeof(MONITORINFO));
        if (GetMonitorInfoW(hMon, ref mi)) {
          work = mi.rcWork;
          gotNative = (work.Right - work.Left) > 200 && (work.Bottom - work.Top) > 200;
        }
      }
    } catch {} finally {
      LeavePerMonitorV2Dpi(prevDpi);
    }

    // If PowerShell DPI virtualization returns a smaller logical work area than Chromium's
    // PerMonitorV2 physical work area (e.g. 125%/150% Windows scaling), use the real physical bounds.
    if (_hasClientWorkArea) {
      int cw = _clientWorkArea.Right - _clientWorkArea.Left;
      int ch = _clientWorkArea.Bottom - _clientWorkArea.Top;
      int nw = work.Right - work.Left;
      int nh = work.Bottom - work.Top;
      if (!gotNative || cw > nw + 24 || ch > nh + 24) {
        work = _clientWorkArea;
        return true;
      }
    }
    return gotNative;
  }

  private bool IsWindowFrameless(IntPtr hWnd) {
    if (hWnd == IntPtr.Zero) return false;
    if (IsNativeCppHostWindow(hWnd)) return true;
    const int GWL_STYLE = -16;
    const int WS_CAPTION = 0x00C00000;
    const int WS_THICKFRAME = 0x00040000;
    int style = GetWindowLongW(hWnd, GWL_STYLE);
    return (style & WS_CAPTION) != WS_CAPTION && (style & WS_THICKFRAME) != WS_THICKFRAME && _croppedTopPx > 0;
  }

  private bool IsWindowFillingWorkArea(IntPtr hWnd) {
    if (IsNativeCppHostWindow(hWnd)) {
      return IsZoomed(hWnd);
    }
    IntPtr prevDpi = EnterPerMonitorV2Dpi();
    try {
      WINRECT rc, work;
      if (!GetWindowRect(hWnd, out rc) || !TryGetMonitorWorkArea(hWnd, out work)) return _isVirtualMaximized;
      return Math.Abs(rc.Left - work.Left) <= 16 &&
             Math.Abs((rc.Top + _croppedTopPx) - work.Top) <= 18 &&
             Math.Abs((rc.Right - rc.Left) - (work.Right - work.Left)) <= 24 &&
             Math.Abs((rc.Bottom - rc.Top - _croppedTopPx) - (work.Bottom - work.Top)) <= 24;
    } finally {
      LeavePerMonitorV2Dpi(prevDpi);
    }
  }

  private static bool BringAmhWindowToFront() {
    try {
      IntPtr target = FindAmhWindowHandle();
      if (target == IntPtr.Zero) return false;
      try { AllowSetForegroundWindow(-1); } catch {}
      if (IsIconic(target)) {
        ShowWindow(target, 9); // SW_RESTORE
      } else {
        ShowWindow(target, 5); // SW_SHOW
      }
      uint fgPid = 0;
      IntPtr fgWnd = GetForegroundWindow();
      uint fgTid = fgWnd != IntPtr.Zero ? GetWindowThreadProcessId(fgWnd, out fgPid) : 0;
      uint curTid = GetCurrentThreadId();
      bool attached = false;
      try {
        if (fgTid != 0 && fgTid != curTid) {
          attached = AttachThreadInput(curTid, fgTid, true);
        }
        SetWindowPos(target, new IntPtr(-1), 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0040); // HWND_TOPMOST
        SetWindowPos(target, new IntPtr(-2), 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0040); // HWND_NOTOPMOST
        BringWindowToTop(target);
        SetForegroundWindow(target);
      } finally {
        if (attached) {
          try { AttachThreadInput(curTid, fgTid, false); } catch {}
        }
      }
      return true;
    } catch {
      return false;
    }
  }

  private static string GetDefaultHttpsBrowserExe() {
    try {
      string progId = "";
      using (var k = Microsoft.Win32.Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\Shell\Associations\UrlAssociations\https\UserChoice")) {
        if (k != null) progId = (k.GetValue("ProgId") as string ?? "").Trim();
      }
      if (!string.IsNullOrEmpty(progId)) {
        string cmd = "";
        using (var k = Microsoft.Win32.Registry.ClassesRoot.OpenSubKey(progId + @"\shell\open\command")) {
          if (k != null) cmd = (k.GetValue(null) as string ?? "").Trim();
        }
        if (!string.IsNullOrEmpty(cmd)) {
          string exe = "";
          if (cmd.StartsWith("\"")) {
            int endQ = cmd.IndexOf('"', 1);
            if (endQ > 1) exe = cmd.Substring(1, endQ - 1);
          } else {
            int sp = cmd.IndexOf(' ');
            exe = sp > 0 ? cmd.Substring(0, sp) : cmd;
          }
          if (!string.IsNullOrEmpty(exe) && File.Exists(exe)) return exe;
        }
      }
    } catch {}
    try {
      string pf = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles);
      string pf86 = Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86);
      string la = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
      string[] fallbacks = new[] {
        string.IsNullOrEmpty(pf) ? "" : Path.Combine(pf, @"Google\Chrome\Application\chrome.exe"),
        string.IsNullOrEmpty(pf86) ? "" : Path.Combine(pf86, @"Google\Chrome\Application\chrome.exe"),
        string.IsNullOrEmpty(la) ? "" : Path.Combine(la, @"Google\Chrome\Application\chrome.exe"),
        string.IsNullOrEmpty(pf86) ? "" : Path.Combine(pf86, @"Microsoft\Edge\Application\msedge.exe"),
        string.IsNullOrEmpty(pf) ? "" : Path.Combine(pf, @"Microsoft\Edge\Application\msedge.exe")
      };
      for (int i = 0; i < fallbacks.Length; i++) {
        if (!string.IsNullOrEmpty(fallbacks[i]) && File.Exists(fallbacks[i])) return fallbacks[i];
      }
    } catch {}
    return "";
  }

  private static bool BringExternalBrowserToFront(IntPtr amhWnd, int launchedPid) {
    try {
      IntPtr bridgeMatch = IntPtr.Zero;
      IntPtr pidMatch = IntPtr.Zero;
      IntPtr browserMatch = IntPtr.Zero;
      EnumWindows((hWnd, lParam) => {
        try {
          if (hWnd == amhWnd || !IsWindowVisible(hWnd)) return true;
          int tLen = GetWindowTextLengthW(hWnd);
          if (tLen <= 0 || tLen > 512) return true;
          StringBuilder tSb = new StringBuilder(tLen + 2);
          if (GetWindowTextW(hWnd, tSb, tSb.Capacity) <= 0) return true;
          string title = tSb.ToString();
          if (IsAmhWindowTitle(title)) return true;

          uint pid = 0;
          GetWindowThreadProcessId(hWnd, out pid);
          string procName = "";
          try { if (pid != 0) procName = Process.GetProcessById((int)pid).ProcessName.ToLowerInvariant(); } catch {}
          bool isBrowserProc =
            procName == "chrome" || procName == "firefox" || procName == "brave" ||
            procName == "opera" || procName == "vivaldi" || procName == "msedge";
          if (!isBrowserProc) return true;

          if (procName == "msedge") {
            const int GWL_STYLE_EXT = -16;
            const int WS_CAPTION_EXT = 0x00C00000;
            if ((GetWindowLongW(hWnd, GWL_STYLE_EXT) & WS_CAPTION_EXT) == 0) return true;
          }

          if (title.IndexOf("تأكيد تسجيل الدخول", StringComparison.OrdinalIgnoreCase) >= 0 ||
              title.IndexOf("تأكيد الدخول", StringComparison.OrdinalIgnoreCase) >= 0 ||
              title.IndexOf("desktop-auth", StringComparison.OrdinalIgnoreCase) >= 0 ||
              title.IndexOf("accounts.google", StringComparison.OrdinalIgnoreCase) >= 0) {
            bridgeMatch = hWnd;
            return false;
          }
          if (launchedPid > 0 && pid == (uint)launchedPid && pidMatch == IntPtr.Zero) {
            pidMatch = hWnd;
          }
          if (browserMatch == IntPtr.Zero) {
            browserMatch = hWnd;
          }
        } catch {}
        return true;
      }, IntPtr.Zero);

      IntPtr extWnd = bridgeMatch != IntPtr.Zero ? bridgeMatch : (pidMatch != IntPtr.Zero ? pidMatch : browserMatch);
      if (extWnd == IntPtr.Zero) return false;

      try { AllowSetForegroundWindow(-1); } catch {}
      if (IsIconic(extWnd)) {
        ShowWindow(extWnd, 9); // SW_RESTORE
      } else {
        ShowWindow(extWnd, 5); // SW_SHOW
      }
      uint fgPid = 0;
      IntPtr fgWnd = GetForegroundWindow();
      uint fgTid = fgWnd != IntPtr.Zero ? GetWindowThreadProcessId(fgWnd, out fgPid) : 0;
      uint curTid = GetCurrentThreadId();
      bool attached = false;
      try {
        if (fgTid != 0 && fgTid != curTid) {
          attached = AttachThreadInput(curTid, fgTid, true);
        }
        SetWindowPos(extWnd, new IntPtr(-1), 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0040); // HWND_TOPMOST
        SetWindowPos(extWnd, new IntPtr(-2), 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0040); // HWND_NOTOPMOST
        BringWindowToTop(extWnd);
        SetForegroundWindow(extWnd);
      } finally {
        if (attached) {
          try { AttachThreadInput(curTid, fgTid, false); } catch {}
        }
      }
      return bridgeMatch != IntPtr.Zero || pidMatch != IntPtr.Zero;
    } catch {
      return false;
    }
  }

  private readonly string _appDir;
  private readonly string _downloadsDir;
  private string _cloudOrigin;
  private readonly string _configPath;
  private readonly string _dataDir;
  private readonly string _backupsDir;
  private readonly string _dbFilePath;
  private sealed class AuthBridgeEntry {
    public string PollSecret;
    public long ExpiresAtMs;
    public bool Ready;
    public string IdToken;
    public string AccessToken;
    public string Email;
  }

  private readonly object _authBridgeLock = new object();
  private readonly Dictionary<string, AuthBridgeEntry> _authBridgeSessions = new Dictionary<string, AuthBridgeEntry>(StringComparer.Ordinal);

  private static long NowUnixMs() {
    return (long)(DateTime.UtcNow - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalMilliseconds;
  }

  private static string GenerateHexToken(int byteCount) {
    byte[] buf = new byte[byteCount];
    using (var rng = new System.Security.Cryptography.RNGCryptoServiceProvider()) {
      rng.GetBytes(buf);
    }
    var sb = new StringBuilder(byteCount * 2);
    for (int i = 0; i < buf.Length; i++) {
      sb.Append(buf[i].ToString("x2"));
    }
    return sb.ToString();
  }

  private static string ExtractAuthJsonField(string json, string key) {
    if (string.IsNullOrEmpty(json) || string.IsNullOrEmpty(key)) return "";
    string pattern = "\"" + Regex.Escape(key) + "\"\\s*:\\s*\"((?:\\\\.|[^\"\\\\])*)\"";
    var m = Regex.Match(json, pattern);
    if (!m.Success) return "";
    string raw = m.Groups[1].Value;
    var sb = new StringBuilder(raw.Length);
    for (int i = 0; i < raw.Length; i++) {
      char c = raw[i];
      if (c == '\\' && i + 1 < raw.Length) {
        char n = raw[i + 1];
        if (n == '"') { sb.Append('"'); i++; }
        else if (n == '\\') { sb.Append('\\'); i++; }
        else if (n == '/') { sb.Append('/'); i++; }
        else if (n == 'n') { sb.Append('\n'); i++; }
        else if (n == 'r') { sb.Append('\r'); i++; }
        else if (n == 't') { sb.Append('\t'); i++; }
        else if (n == 'u' && i + 5 < raw.Length) {
          string hex = raw.Substring(i + 2, 4);
          int code;
          if (int.TryParse(hex, System.Globalization.NumberStyles.HexNumber, null, out code)) {
            sb.Append((char)code);
            i += 5;
          } else {
            sb.Append(c);
          }
        } else {
          sb.Append(n);
          i++;
        }
      } else {
        sb.Append(c);
      }
    }
    return sb.ToString();
  }

  private static string GetQueryOrFormParam(string data, string key) {
    if (string.IsNullOrEmpty(data) || string.IsNullOrEmpty(key)) return "";
    string[] parts = data.Split('&');
    for (int i = 0; i < parts.Length; i++) {
      string p = parts[i];
      int eq = p.IndexOf('=');
      string k = eq >= 0 ? p.Substring(0, eq) : p;
      string v = eq >= 0 ? p.Substring(eq + 1) : "";
      string dk;
      try { dk = Uri.UnescapeDataString(k.Replace("+", " ")); } catch { dk = k; }
      if (string.Equals(dk, key, StringComparison.Ordinal)) {
        try { return Uri.UnescapeDataString(v.Replace("+", " ")); } catch { return v; }
      }
    }
    return "";
  }

  private static string GetHeaderValue(string headerText, string name) {
    if (string.IsNullOrEmpty(headerText) || string.IsNullOrEmpty(name)) return "";
    var m = Regex.Match(headerText, "^" + Regex.Escape(name) + "\\s*:\\s*(.+?)\\r?$", RegexOptions.IgnoreCase | RegexOptions.Multiline);
    return m.Success ? m.Groups[1].Value.Trim() : "";
  }

  private static string BuildAuthDoneHtml() {
    // Keep <title> free of "AMH" so window-title lookup never targets this browser tab
    return "<!doctype html><html lang=\"ar\" dir=\"rtl\"><head><meta charset=\"utf-8\">" +
      "<title>تم تسجيل الدخول بنجاح</title>" +
      "<style>body{margin:0;min-height:100vh;background:#0B0D11;color:#F3EFE6;font-family:Tahoma,sans-serif;" +
      "display:flex;align-items:center;justify-content:center;padding:24px;text-align:center}" +
      ".card{max-width:420px;background:#12161F;border:1px solid rgba(212,175,55,.45);border-radius:16px;padding:28px 24px}" +
      "h1{font-size:18px;color:#E5C158;margin:0 0 10px}p{font-size:13px;color:#cbd5e1;line-height:1.7;margin:0 0 18px}" +
      "button{background:#D4AF37;color:#0B0D11;border:0;border-radius:10px;padding:10px 20px;font-weight:700;cursor:pointer;font-size:13px}</style>" +
      "</head><body><div class=\"card\"><h1>تم تسجيل الدخول وربط حسابك بنجاح ✓</h1>" +
      "<p>تمت العودة تلقائياً إلى برنامج المحاسبة. يمكنك إغلاق هذه الصفحة إذا لم تُغلق تلقائياً.</p>" +
      "<button onclick=\"try{window.open('','_self');window.close();}catch(e){}\">إغلاق الصفحة</button></div>" +
      "<script>try{window.open('','_self');window.close();}catch(e){}" +
      "setTimeout(function(){try{window.close();}catch(e){}},200);</script></body></html>";
  }

  private readonly object _dbLock = new object();
  private DateTime _lastDailyBackupUtc = DateTime.MinValue;
  private readonly int _port;
  private volatile bool _running = true;
  private readonly List<TcpListener> _listeners = new List<TcpListener>();
  private static readonly Dictionary<string, string> Mimes = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase) {
    { ".html", "text/html; charset=utf-8" },
    { ".htm", "text/html; charset=utf-8" },
    { ".js", "application/javascript; charset=utf-8" },
    { ".mjs", "application/javascript; charset=utf-8" },
    { ".cjs", "application/javascript; charset=utf-8" },
    { ".css", "text/css; charset=utf-8" },
    { ".json", "application/json; charset=utf-8" },
    { ".webmanifest", "application/manifest+json; charset=utf-8" },
    { ".svg", "image/svg+xml" },
    { ".png", "image/png" },
    { ".jpg", "image/jpeg" },
    { ".jpeg", "image/jpeg" },
    { ".gif", "image/gif" },
    { ".webp", "image/webp" },
    { ".ico", "image/x-icon" },
    { ".woff", "font/woff" },
    { ".woff2", "font/woff2" },
    { ".ttf", "font/ttf" },
    { ".otf", "font/otf" },
    { ".eot", "application/vnd.ms-fontobject" },
    { ".wasm", "application/wasm" },
    { ".pdf", "application/pdf" },
    { ".apk", "application/vnd.android.package-archive" },
    { ".exe", "application/vnd.microsoft.portable-executable" },
    { ".txt", "text/plain; charset=utf-8" },
    { ".xml", "application/xml; charset=utf-8" },
    { ".map", "application/json; charset=utf-8" }
  };

  private static string SanitizeCloudOrigin(string raw) {
    string u = (raw ?? "").Trim().TrimEnd('/');
    if (string.IsNullOrEmpty(u) || !u.StartsWith("http", StringComparison.OrdinalIgnoreCase) ||
        Regex.IsMatch(u, @"ais-dev-|localhost|127\.0\.0\.1|amh-studio-", RegexOptions.IgnoreCase)) {
      return "${safeDefaultOrigin}";
    }
    return u;
  }

  public AMHLocalUiServer(string appDir, string downloadsDir, string cloudOrigin, string configPath, int port) {
    _appDir = Path.GetFullPath(appDir);
    _downloadsDir = string.IsNullOrEmpty(downloadsDir) ? "" : Path.GetFullPath(downloadsDir);
    _cloudOrigin = SanitizeCloudOrigin(cloudOrigin);
    _configPath = configPath ?? "";
    string baseDir = Path.GetDirectoryName(_appDir) ?? _appDir;
    string localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
    string unifiedRoot = string.IsNullOrEmpty(localAppData)
      ? Path.Combine(baseDir, "data")
      : Path.Combine(localAppData, "AMH-Accounting", "Data");
    _dataDir = unifiedRoot;
    _backupsDir = Path.Combine(_dataDir, "backups");
    try { if (!Directory.Exists(_dataDir)) Directory.CreateDirectory(_dataDir); } catch {}
    try { if (!Directory.Exists(_backupsDir)) Directory.CreateDirectory(_backupsDir); } catch {}
    _dbFilePath = Path.Combine(_dataDir, "amh-database.json");
    // Safe non-destructive one-time migration from legacy Programs\AMH-Accounting\data
    try {
      if (!File.Exists(_dbFilePath)) {
        string[] legacyCandidates = new[] {
          Path.Combine(baseDir, "data", "amh-database.json"),
          string.IsNullOrEmpty(localAppData) ? "" : Path.Combine(localAppData, "Programs", "AMH-Accounting", "data", "amh-database.json")
        };
        for (int li = 0; li < legacyCandidates.Length; li++) {
          string src = legacyCandidates[li];
          if (!string.IsNullOrEmpty(src) && !string.Equals(Path.GetFullPath(src), Path.GetFullPath(_dbFilePath), StringComparison.OrdinalIgnoreCase) && File.Exists(src)) {
            File.Copy(src, _dbFilePath, false);
            if (File.Exists(src + ".bak") && !File.Exists(_dbFilePath + ".bak")) {
              try { File.Copy(src + ".bak", _dbFilePath + ".bak", false); } catch {}
            }
            break;
          }
        }
      }
    } catch {}
    _port = port;
    try {
      // Enable TLS 1.2 (3072) + TLS 1.3 (12288) so Cloud Run HTTPS proxy never fails on Windows 10/11
      ServicePointManager.SecurityProtocol = (SecurityProtocolType)3072 | (SecurityProtocolType)12288 | SecurityProtocolType.Tls12;
      ServicePointManager.DefaultConnectionLimit = 32;
    } catch {
      try { ServicePointManager.SecurityProtocol = (SecurityProtocolType)3072 | SecurityProtocolType.Tls12; } catch {}
    }
  }

  private static bool IsVirtualPrinter(string name) {
    if (string.IsNullOrWhiteSpace(name)) return true;
    return Regex.IsMatch(name, @"Microsoft Print to PDF|Microsoft XPS|OneNote|Fax|Send To|Adobe PDF|Foxit|CutePDF|PDFCreator|WebEx|AnyDesk|Snagit|doPDF|PrimoPDF|Bullzip", RegexOptions.IgnoreCase);
  }

  private static bool IsThermalPrinterName(string name) {
    if (string.IsNullOrWhiteSpace(name)) return false;
    return Regex.IsMatch(name, @"BIXOLON|SRP|350|330|POS|Thermal|Receipt|80mm|58mm|XP-|Xprinter|Rongta|TM-|Star|TSP|Citizen|Sewoo|Zebra|Gprinter|GP-|80Series|58Series|Generic", RegexOptions.IgnoreCase);
  }

  private static bool IsOfficeGdiPrinterName(string name) {
    if (string.IsNullOrWhiteSpace(name)) return false;
    return Regex.IsMatch(name, @"HP |Hewlett|LaserJet|DeskJet|OfficeJet|Canon|Brother|Ricoh|Kyocera|Xerox|Konica|Lexmark|Pantum|Samsung ML|Samsung SL|Epson L|EcoTank", RegexOptions.IgnoreCase);
  }

  private static List<string> GetPhysicalPrinters() {
    var list = new List<string>();
    try {
      foreach (string p in PrinterSettings.InstalledPrinters) {
        if (!string.IsNullOrWhiteSpace(p) && !IsVirtualPrinter(p)) list.Add(p);
      }
    } catch {}
    return list;
  }

  private static string ResolvePhysicalPrinter(string requested) {
    var physical = GetPhysicalPrinters();
    if (physical.Count == 0) return "";
    if (!string.IsNullOrWhiteSpace(requested) && !requested.Equals("BIXOLON", StringComparison.OrdinalIgnoreCase)) {
      foreach (var p in physical) {
        if (p.Equals(requested, StringComparison.OrdinalIgnoreCase)) return p;
      }
      foreach (var p in physical) {
        if (p.IndexOf(requested, StringComparison.OrdinalIgnoreCase) >= 0) return p;
      }
    }
    foreach (var p in physical) {
      if (IsThermalPrinterName(p)) return p;
    }
    try {
      var defPs = new PrinterSettings();
      if (!string.IsNullOrWhiteSpace(defPs.PrinterName) && !IsVirtualPrinter(defPs.PrinterName)) {
        return defPs.PrinterName;
      }
    } catch {}
    return physical[0];
  }

  private static bool SendRawToSpooler(string printerName, byte[] data, out string usedDatatype) {
    usedDatatype = "raw";
    if (string.IsNullOrEmpty(printerName) || IsVirtualPrinter(printerName) || data == null || data.Length == 0) return false;
    IntPtr h;
    if (!OpenPrinter(printerName, out h, IntPtr.Zero)) return false;
    bool ok = false;
    try {
      var di = new DOCINFOA { pDocName = "AMH Thermal Slip", pDataType = "RAW" };
      bool started = StartDocPrinter(h, 1, di);
      if (!started) {
        di.pDataType = "XPS_PASS";
        usedDatatype = "xps_pass";
        started = StartDocPrinter(h, 1, di);
      }
      if (!started) {
        di.pDataType = null;
        usedDatatype = "raw_default";
        started = StartDocPrinter(h, 1, di);
      }
      if (started) {
        if (StartPagePrinter(h)) {
          IntPtr mem = Marshal.AllocCoTaskMem(data.Length);
          try {
            Marshal.Copy(data, 0, mem, data.Length);
            int written = 0;
            ok = WritePrinter(h, mem, data.Length, out written) && written > 0;
          } finally {
            Marshal.FreeCoTaskMem(mem);
          }
          EndPagePrinter(h);
        }
        EndDocPrinter(h);
      }
    } finally {
      ClosePrinter(h);
    }
    return ok;
  }

  private static bool SendGdiImageToPrinter(string printerName, byte[] pngBytes, int paperWidthMm) {
    if (string.IsNullOrEmpty(printerName) || IsVirtualPrinter(printerName) || pngBytes == null || pngBytes.Length == 0) return false;
    try {
      using (var ms = new MemoryStream(pngBytes))
      using (var img = Image.FromStream(ms))
      using (var doc = new PrintDocument()) {
        doc.PrinterSettings.PrinterName = printerName;
        if (!doc.PrinterSettings.IsValid) return false;
        doc.DocumentName = "AMH Receipt";
        doc.DefaultPageSettings.Margins = new Margins(0, 0, 0, 0);
        doc.OriginAtMargins = false;
        doc.PrintController = new StandardPrintController();
        if (IsThermalPrinterName(printerName)) {
          int wMm = (paperWidthMm >= 48 && paperWidthMm <= 90) ? paperWidthMm : 80;
          int wHundredths = (int)Math.Round(wMm * 100.0 / 25.4);
          int hHundredths = Math.Max(160, (int)Math.Round((wHundredths * (double)img.Height / Math.Max(1.0, (double)img.Width)) + 45));
          try { doc.DefaultPageSettings.PaperSize = new PaperSize("AMHThermal", wHundredths, hHundredths); } catch {}
        }
        doc.PrintPage += (s, ev) => {
          var clip = ev.Graphics.VisibleClipBounds;
          float availW = (clip.Width > 50f) ? clip.Width : (float)ev.PageBounds.Width;
          float clipLeft = (clip.Width > 50f) ? clip.Left : 0f;
          ev.Graphics.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;
          if (IsThermalPrinterName(printerName) || availW <= 380f) {
            float maxThermalW = (paperWidthMm <= 58 ? 172f : 254f);
            float targetW = Math.Max(100f, Math.Min(availW - 10f, maxThermalW));
            float scale = targetW / Math.Max(1f, (float)img.Width);
            float targetH = img.Height * scale;
            float drawX = clipLeft + Math.Max(0f, (availW - targetW) / 2f);
            ev.Graphics.DrawImage(img, drawX, 2f, targetW, targetH);
          } else {
            float targetW = Math.Max(100f, Math.Min(availW - 24f, 305f));
            float scale = targetW / Math.Max(1f, (float)img.Width);
            float targetH = img.Height * scale;
            float drawX = clipLeft + Math.Max(12f, (availW - targetW) / 2f);
            ev.Graphics.DrawImage(img, drawX, 12f, targetW, targetH);
          }
          ev.HasMorePages = false;
        };
        doc.Print();
        return true;
      }
    } catch {
      return false;
    }
  }

  private static string EscapeJson(string s) {
    if (string.IsNullOrEmpty(s)) return "";
    return s.Replace("\\", "\\\\").Replace("\"", "\\\"").Replace("\r", "").Replace("\n", "");
  }

  private static string BuildPrintersJsonArray(List<string> list) {
    var sb = new StringBuilder("[");
    for (int i = 0; i < list.Count; i++) {
      if (i > 0) sb.Append(",");
      sb.Append("\"").Append(EscapeJson(list[i])).Append("\"");
    }
    sb.Append("]");
    return sb.ToString();
  }

  public void Run() {
    var v4 = new TcpListener(IPAddress.Loopback, _port);
    v4.Server.SetSocketOption(SocketOptionLevel.Socket, SocketOptionName.ReuseAddress, true);
    try {
      v4.Start(64);
    } catch {
      return; // Already running on this port
    }
    _listeners.Add(v4);

    // Also listen on IPv6 ::1 so Windows 'localhost' resolves with 0ms delay
    try {
      var v6 = new TcpListener(IPAddress.IPv6Loopback, _port);
      v6.Server.SetSocketOption(SocketOptionLevel.Socket, SocketOptionName.ReuseAddress, true);
      v6.Start(64);
      _listeners.Add(v6);
      var t6 = new Thread(() => AcceptLoop(v6)) { IsBackground = true };
      t6.Start();
    } catch {}

    AcceptLoop(v4);
  }

  private void StopAll() {
    _running = false;
    foreach (var l in _listeners) {
      try { l.Stop(); } catch {}
    }
  }

  private void AcceptLoop(TcpListener listener) {
    while (_running) {
      try {
        var client = listener.AcceptTcpClient();
        ThreadPool.QueueUserWorkItem(_ => HandleClient(client));
      } catch {
        if (!_running) break;
        Thread.Sleep(25);
      }
    }
  }

  private void HandleClient(TcpClient client) {
    try {
      client.NoDelay = true;
      client.ReceiveTimeout = 60000;
      client.SendTimeout = 60000;
      using (client)
      using (var stream = client.GetStream()) {
        var ms = new MemoryStream();
        var buf = new byte[16384];
        int headerEnd = -1;
        int contentLength = 0;

        while (true) {
          int read = 0;
          try { read = stream.Read(buf, 0, buf.Length); } catch { break; }
          if (read <= 0) break;
          ms.Write(buf, 0, read);
          if (headerEnd < 0) {
            var arr = ms.GetBuffer();
            int len = (int)ms.Length;
            for (int i = 0; i <= len - 4; i++) {
              if (arr[i] == 13 && arr[i + 1] == 10 && arr[i + 2] == 13 && arr[i + 3] == 10) {
                headerEnd = i + 4;
                string hdrStr = Encoding.ASCII.GetString(arr, 0, i);
                var m = Regex.Match(hdrStr, @"(?im)^Content-Length:\s*(\d+)");
                if (m.Success) int.TryParse(m.Groups[1].Value, out contentLength);
                break;
              }
            }
          }
          if (headerEnd >= 0 && (ms.Length - headerEnd) >= contentLength) break;
          if (ms.Length > 26 * 1024 * 1024) break;
        }

        if (headerEnd < 0) return;

        var allBytes = ms.ToArray();
        string headerText = Encoding.ASCII.GetString(allBytes, 0, headerEnd);
        string[] lines = headerText.Split(new[] { "\r\n" }, StringSplitOptions.None);
        if (lines.Length == 0) return;
        string[] reqParts = lines[0].Split(' ');
        string method = reqParts.Length >= 1 ? reqParts[0].ToUpperInvariant() : "GET";
        string rawTarget = reqParts.Length >= 2 ? reqParts[1] : "/";
        int qIdx = rawTarget.IndexOf('?');
        string pathOnly = qIdx >= 0 ? rawTarget.Substring(0, qIdx) : rawTarget;
        string rawReqOrigin = GetHeaderValue(headerText, "Origin");
        string reqCorsOrigin = (!string.IsNullOrEmpty(rawReqOrigin) && Regex.IsMatch(rawReqOrigin, @"^https?://[a-z0-9\.\-:]+$", RegexOptions.IgnoreCase))
          ? rawReqOrigin
          : "*";

        if (pathOnly == "/__amh_heartbeat") {
          WriteBytes(stream, 200, "OK", "application/json; charset=utf-8",
            Encoding.UTF8.GetBytes("{\"ok\":true,\"mode\":\"embedded-local\",\"unifiedData\":true,\"version\":\"${APP_VERSION_SHORT}\"}"),
            "no-store", method == "HEAD");
          return;
        }

        if (pathOnly == "/__amh_config") {
          string cfgOut = (!string.IsNullOrEmpty(_configPath) && File.Exists(_configPath))
            ? File.ReadAllText(_configPath, Encoding.UTF8)
            : "{\"mode\":\"embedded-local\",\"version\":\"${APP_VERSION_SHORT}\"}";
          WriteBytes(stream, 200, "OK", "application/json; charset=utf-8",
            Encoding.UTF8.GetBytes(cfgOut), "no-store", method == "HEAD");
          return;
        }

        if (pathOnly == "/__amh_cloud_check") {
          bool reachable = false;
          long latencyMs = 0;
          bool dbExists = File.Exists(_dbFilePath);
          long dbSizeBytes = dbExists ? new FileInfo(_dbFilePath).Length : 0;
          if (!string.IsNullOrEmpty(_cloudOrigin) && _cloudOrigin.StartsWith("http", StringComparison.OrdinalIgnoreCase)) {
            var sw = Stopwatch.StartNew();
            try {
              var hReq = (HttpWebRequest)WebRequest.Create(_cloudOrigin + "/api/health");
              hReq.Method = "GET";
              hReq.Timeout = 4000;
              hReq.ReadWriteTimeout = 4000;
              using (var hResp = (HttpWebResponse)hReq.GetResponse()) {
                sw.Stop();
                latencyMs = sw.ElapsedMilliseconds;
                reachable = ((int)hResp.StatusCode >= 200 && (int)hResp.StatusCode < 400);
              }
            } catch {
              sw.Stop();
              latencyMs = sw.ElapsedMilliseconds;
            }
          }
          string checkJson = "{\"ok\":true,\"version\":\"${APP_VERSION_SHORT}\",\"cloudOrigin\":\"" + EscapeJson(_cloudOrigin) +
            "\",\"cloudReachable\":" + (reachable ? "true" : "false") +
            ",\"latencyMs\":" + latencyMs +
            ",\"dbExists\":" + (dbExists ? "true" : "false") +
            ",\"dbSizeBytes\":" + dbSizeBytes + "}";
          WriteBytes(stream, 200, "OK", "application/json; charset=utf-8",
            Encoding.UTF8.GetBytes(checkJson), "no-store", method == "HEAD");
          return;
        }

        if (pathOnly == "/__amh_open_external" && method == "POST") {
          int avail = Math.Max(0, allBytes.Length - headerEnd);
          int take = contentLength > 0 ? Math.Min(contentLength, avail) : avail;
          string bodyStr = take > 0 ? Encoding.UTF8.GetString(allBytes, headerEnd, take) : "";
          var mUrl = Regex.Match(bodyStr, "\"url\"\\s*:\\s*\"((?:https://|http://(?:localhost|127\\.0\\.0\\.1):45731/)[^\"\\s<>\\x60]+)\"");
          if (!mUrl.Success || mUrl.Groups[1].Value.Length > 2048) {
            WriteBytes(stream, 400, "Bad Request", "application/json; charset=utf-8",
              Encoding.UTF8.GetBytes("{\"ok\":false,\"error\":\"INVALID_EXTERNAL_URL\"}"), "no-store", false);
            return;
          }
          try {
            string extUrl = mUrl.Groups[1].Value;
            try { AllowSetForegroundWindow(-1); } catch {}
            IntPtr amhWnd = FindAmhWindowHandle();
            int launchedPid = 0;
            bool launched = false;
            string browserExe = GetDefaultHttpsBrowserExe();
            if (!string.IsNullOrEmpty(browserExe)) {
              string exeName = Path.GetFileName(browserExe).ToLowerInvariant();
              string argFlag = exeName == "firefox.exe" ? "-new-window" : "--new-window";
              try {
                var psi = new ProcessStartInfo(browserExe, argFlag + " \"" + extUrl + "\"");
                psi.UseShellExecute = false;
                var proc = Process.Start(psi);
                if (proc != null) launchedPid = proc.Id;
                launched = true;
              } catch {
                launched = false;
              }
            }
            if (!launched) {
              var proc = Process.Start(new ProcessStartInfo(extUrl) { UseShellExecute = true });
              if (proc != null) launchedPid = proc.Id;
            }
            ThreadPool.QueueUserWorkItem(_ => {
              int[] delays = new[] { 140, 220, 320, 480, 700 };
              for (int di = 0; di < delays.Length; di++) {
                Thread.Sleep(delays[di]);
                if (BringExternalBrowserToFront(amhWnd, launchedPid) && di >= 1) break;
              }
            });
            WriteBytes(stream, 200, "OK", "application/json; charset=utf-8",
              Encoding.UTF8.GetBytes("{\"ok\":true}"), "no-store", false);
          } catch {
            WriteBytes(stream, 500, "Error", "application/json; charset=utf-8",
              Encoding.UTF8.GetBytes("{\"ok\":false,\"error\":\"SHELL_EXECUTE_FAILED\"}"), "no-store", false);
          }
          return;
        }

        if (pathOnly.StartsWith("/__amh_window/", StringComparison.OrdinalIgnoreCase)) {
          if (method == "OPTIONS") {
            WriteBytes(stream, 204, "No Content", "text/plain; charset=utf-8", new byte[0], "no-store", true, reqCorsOrigin);
            return;
          }
          string winAction = pathOnly.Substring("/__amh_window/".Length).Trim('/').ToLowerInvariant();
          IntPtr target = FindAmhWindowHandle();
          if (target != IntPtr.Zero) {
            _lastAmhWindowHandle = target;
          }
          if (target == IntPtr.Zero) {
            WriteBytes(stream, 200, "OK", "application/json; charset=utf-8",
              Encoding.UTF8.GetBytes("{\"ok\":true,\"supported\":false,\"frameless\":false,\"maximized\":false}"),
              "no-store", method == "HEAD");
            return;
          }
          if (winAction == "apply-frameless" && method == "POST") {
            EnsureDpiAware();
            string qs = qIdx >= 0 ? rawTarget.Substring(qIdx + 1) : "";
            int reqCrop = 0;
            int.TryParse(GetQueryOrFormParam(qs, "topCrop"), out reqCrop);
            int avL = 0, avT = 0, avW = 0, avH = 0;
            if (int.TryParse(GetQueryOrFormParam(qs, "availW"), out avW) &&
                int.TryParse(GetQueryOrFormParam(qs, "availH"), out avH) &&
                avW > 400 && avH > 300) {
              int.TryParse(GetQueryOrFormParam(qs, "availLeft"), out avL);
              int.TryParse(GetQueryOrFormParam(qs, "availTop"), out avT);
              _clientWorkArea = new WINRECT {
                Left = avL,
                Top = avT,
                Right = avL + avW,
                Bottom = avT + avH
              };
              _hasClientWorkArea = true;
            }
            bool snap = GetQueryOrFormParam(qs, "noSnap") != "1";
            ApplyFramelessObsidianWindow(target, snap, reqCrop);
            WriteBytes(stream, 200, "OK", "application/json; charset=utf-8",
              Encoding.UTF8.GetBytes("{\"ok\":true,\"frameless\":" + (IsWindowFrameless(target) ? "true" : "false") +
                ",\"topCrop\":" + _croppedTopPx + "}"),
              "no-store", false);
            return;
          }
          if (winAction == "state") {
            // Ensure frameless Obsidian styling & Chromium titlebar crop are applied automatically
            if (!IsWindowFrameless(target)) {
              ApplyFramelessObsidianWindow(target, true, 0);
            }
            bool frameless = IsWindowFrameless(target);
            bool maximized = IsWindowFillingWorkArea(target);
            WriteBytes(stream, 200, "OK", "application/json; charset=utf-8",
              Encoding.UTF8.GetBytes("{\"ok\":true,\"supported\":true,\"frameless\":" + (frameless ? "true" : "false") +
                ",\"maximized\":" + (maximized ? "true" : "false") +
                ",\"topCrop\":" + _croppedTopPx + "}"),
              "no-store", method == "HEAD");
            return;
          }
          if (winAction == "minimize" && method == "POST") {
            ShowWindow(target, 6); // SW_MINIMIZE
            WriteBytes(stream, 200, "OK", "application/json; charset=utf-8",
              Encoding.UTF8.GetBytes("{\"ok\":true}"), "no-store", false);
            return;
          }
          if (winAction == "maximize" && method == "POST") {
            bool nextMax = false;
            if (IsNativeCppHostWindow(target)) {
              bool currentlyMax = IsZoomed(target);
              ShowWindow(target, currentlyMax ? 9 : 3);
              nextMax = !currentlyMax;
            } else {
              IntPtr prevDpi = EnterPerMonitorV2Dpi();
              try {
                if (IsZoomed(target)) ShowWindow(target, 9);
                WINRECT work;
                int crop = _croppedTopPx > 0 ? _croppedTopPx : EstimateChromiumCaptionPx();
                if (IsWindowFillingWorkArea(target)) {
                  int rx = 60, ry = 40, rw = 1280, rh = 800;
                  if (TryGetMonitorWorkArea(target, out work)) {
                    int fullW = work.Right - work.Left;
                    int fullH = work.Bottom - work.Top;
                    if (_hasSavedWinRect &&
                        (_savedWinRect.Right - _savedWinRect.Left) > 500 &&
                        (_savedWinRect.Right - _savedWinRect.Left) < fullW - 40 &&
                        (_savedWinRect.Bottom - _savedWinRect.Top) < fullH + crop - 40) {
                      rx = _savedWinRect.Left;
                      ry = _savedWinRect.Top;
                      rw = _savedWinRect.Right - _savedWinRect.Left;
                      rh = _savedWinRect.Bottom - _savedWinRect.Top;
                    } else {
                      rw = Math.Max(960, Math.Min((int)(fullW * 0.84), fullW - 80));
                      rh = Math.Max(620, Math.Min((int)(fullH * 0.84), fullH - 60)) + crop;
                      rx = work.Left + (fullW - rw) / 2;
                      ry = work.Top + (fullH - (rh - crop)) / 2 - crop;
                    }
                  }
                  SetWindowPos(target, IntPtr.Zero, rx, ry, rw, rh, 0x0004 | 0x0040 | 0x0020);
                  WINRECT actual;
                  if (GetWindowRect(target, out actual) && (actual.Right - actual.Left) > 200 && (actual.Bottom - actual.Top) > 200) {
                    ApplyWindowCropRegion(target, actual.Right - actual.Left, actual.Bottom - actual.Top, crop);
                  } else {
                    ApplyWindowCropRegion(target, rw, rh, crop);
                  }
                  _isVirtualMaximized = false;
                  nextMax = false;
                } else {
                  WINRECT cur;
                  if (GetWindowRect(target, out cur)) {
                    _savedWinRect = cur;
                    _hasSavedWinRect = true;
                  }
                  if (TryGetMonitorWorkArea(target, out work)) {
                    int ww = work.Right - work.Left;
                    int wh = (work.Bottom - work.Top) + crop;
                    SetWindowPos(target, IntPtr.Zero, work.Left, work.Top - crop, ww, wh, 0x0004 | 0x0040 | 0x0020);
                    WINRECT actual;
                    if (GetWindowRect(target, out actual) && (actual.Right - actual.Left) > 200 && (actual.Bottom - actual.Top) > 200) {
                      ApplyWindowCropRegion(target, actual.Right - actual.Left, actual.Bottom - actual.Top, crop);
                    } else {
                      ApplyWindowCropRegion(target, ww, wh, crop);
                    }
                  } else {
                    ShowWindow(target, 3); // SW_MAXIMIZE
                  }
                  _isVirtualMaximized = true;
                  nextMax = true;
                }
              } finally {
                LeavePerMonitorV2Dpi(prevDpi);
              }
            }
            WriteBytes(stream, 200, "OK", "application/json; charset=utf-8",
              Encoding.UTF8.GetBytes("{\"ok\":true,\"maximized\":" + (nextMax ? "true" : "false") + "}"),
              "no-store", false);
            return;
          }
          if (winAction == "close" && method == "POST") {
            PostMessageW(target, 0x0010, IntPtr.Zero, IntPtr.Zero); // WM_CLOSE
            WriteBytes(stream, 200, "OK", "application/json; charset=utf-8",
              Encoding.UTF8.GetBytes("{\"ok\":true}"), "no-store", false);
            return;
          }
          if (winAction == "drag" && method == "POST") {
            ReleaseCapture();
            PostMessageW(target, 0x0112, new IntPtr(0xF012), IntPtr.Zero); // WM_SYSCOMMAND, SC_MOVE | HTCAPTION
            WriteBytes(stream, 200, "OK", "application/json; charset=utf-8",
              Encoding.UTF8.GetBytes("{\"ok\":true}"), "no-store", false);
            return;
          }
          WriteBytes(stream, 404, "Not Found", "application/json; charset=utf-8",
            Encoding.UTF8.GetBytes("{\"ok\":false,\"error\":\"UNKNOWN_WINDOW_ACTION\"}"), "no-store", false);
          return;
        }

        if (pathOnly == "/__amh_focus_app" || pathOnly == "/__amh_auth_done") {
          bool focused = BringAmhWindowToFront();
          if (pathOnly == "/__amh_auth_done") {
            WriteBytes(stream, 200, "OK", "text/html; charset=utf-8",
              Encoding.UTF8.GetBytes(BuildAuthDoneHtml()), "no-store", method == "HEAD");
          } else {
            WriteBytes(stream, 200, "OK", "application/json; charset=utf-8",
              Encoding.UTF8.GetBytes(focused ? "{\"ok\":true,\"focused\":true}" : "{\"ok\":true,\"focused\":false}"),
              "no-store", method == "HEAD");
          }
          return;
        }

        if (pathOnly.Equals("/oauth-callback", StringComparison.OrdinalIgnoreCase)) {
          if (method == "GET") {
            string qs = qIdx >= 0 ? rawTarget.Substring(qIdx + 1) : "";
            string sid = GetQueryOrFormParam(qs, "sid");
            if (string.IsNullOrWhiteSpace(sid)) sid = GetQueryOrFormParam(qs, "state");
            string idToken = GetQueryOrFormParam(qs, "idToken");
            if (string.IsNullOrWhiteSpace(idToken)) idToken = GetQueryOrFormParam(qs, "id_token");
            string accessToken = GetQueryOrFormParam(qs, "accessToken");
            if (string.IsNullOrWhiteSpace(accessToken)) accessToken = GetQueryOrFormParam(qs, "access_token");
            string email = GetQueryOrFormParam(qs, "email");
            if (!string.IsNullOrWhiteSpace(sid) && (!string.IsNullOrWhiteSpace(idToken) || !string.IsNullOrWhiteSpace(accessToken))) {
              long cbNow = NowUnixMs();
              bool storedCb = false;
              lock (_authBridgeLock) {
                AuthBridgeEntry entryCb;
                if (_authBridgeSessions.TryGetValue(sid, out entryCb) && entryCb != null && entryCb.ExpiresAtMs > cbNow && !entryCb.Ready) {
                  entryCb.IdToken = idToken ?? "";
                  entryCb.AccessToken = accessToken ?? "";
                  entryCb.Email = email ?? "";
                  entryCb.Ready = true;
                  storedCb = true;
                }
              }
              if (storedCb) {
                BringAmhWindowToFront();
                WriteBytes(stream, 200, "OK", "text/html; charset=utf-8",
                  Encoding.UTF8.GetBytes(BuildAuthDoneHtml()), "no-store", false);
                return;
              }
            }
            string hashRelay = "<!doctype html><html lang=\"ar\" dir=\"rtl\"><head><meta charset=\"utf-8\"><title>تأكيد تسجيل الدخول السحابي لبرنامج المحاسبة</title>" +
              "<style>body{margin:0;min-height:100vh;background:#0B0D11;color:#F8F9FA;font-family:Tahoma,sans-serif;display:flex;align-items:center;justify-content:center;padding:24px;text-align:center}" +
              ".card{max-width:460px;width:100%;background:#12161F;border:1px solid rgba(212,175,55,.4);border-radius:16px;padding:26px}" +
              "textarea{width:100%;box-sizing:border-box;background:#0B0D11;color:#E5C158;border:1px solid rgba(255,255,255,.15);border-radius:10px;padding:10px;font-family:monospace;font-size:11px;margin:12px 0;direction:ltr}" +
              "button{background:#D4AF37;color:#0B0D11;border:0;border-radius:10px;padding:10px 18px;font-weight:700;cursor:pointer;font-size:13px;margin:4px}</style></head>" +
              "<body><div class=\"card\" id=\"box\"><h2 style=\"color:#E5C158;margin-top:0\">جارٍ إعادة الجلسة بأمان إلى برنامج المحاسبة...</h2></div>" +
              "<script>(function(){var q=new URLSearchParams(location.search),h=new URLSearchParams((location.hash||'').replace(/^#/,''));" +
              "var sid=q.get('sid')||q.get('state')||h.get('sid')||h.get('state')||'';" +
              "var idToken=h.get('id_token')||h.get('idToken')||q.get('id_token')||q.get('idToken')||'';" +
              "var accessToken=h.get('access_token')||h.get('accessToken')||q.get('access_token')||q.get('accessToken')||'';" +
              "var email=h.get('email')||q.get('email')||'';" +
              "function showPair(msg){var raw=JSON.stringify({v:1,idToken:idToken||undefined,accessToken:accessToken||undefined,email:email||undefined,ts:Date.now()});" +
              "var bytes=new TextEncoder().encode(raw);var bin='';for(var i=0;i<bytes.length;i++)bin+=String.fromCharCode(bytes[i]);" +
              "var code='AMH-PAIR-'+btoa(bin).replace(/\\+/g,'-').replace(/\\//g,'_').replace(/=+$/,'');" +
              "var box=document.getElementById('box');" +
              "box.innerHTML='<h2 style=\"color:#E5C158;margin-top:0\">'+msg+'</h2><p style=\"font-size:13px;color:#cbd5e1;line-height:1.7\">انسخ رمز الربط السريع التالي وألصقه في شاشة الدخول داخل البرنامج:</p>'+" +
              "'<textarea id=\"pc\" rows=\"3\" readonly></textarea><div><button id=\"cp\">نسخ رمز الربط</button><button id=\"bk\" style=\"background:#1E2434;color:#F8F9FA\">إظهار البرنامج</button></div>';" +
              "document.getElementById('pc').value=code;" +
              "document.getElementById('cp').onclick=function(){navigator.clipboard&&navigator.clipboard.writeText(code);this.textContent='تم النسخ ✓';};" +
              "document.getElementById('bk').onclick=function(){fetch('/__amh_focus_app',{method:'POST'});};}" +
              "if(sid&&(idToken||accessToken)){fetch('/__amh_auth_bridge/complete',{method:'POST',headers:{'Content-Type':'application/json'}," +
              "body:JSON.stringify({sid:sid,idToken:idToken,accessToken:accessToken,email:email})})" +
              ".then(function(r){if(r&&r.ok){location.replace('/__amh_auth_done');}" +
              "else{showPair('تم التحقق من حساب Google — استخدم رمز الربط');}})" +
              ".catch(function(){showPair('تم التحقق من حساب Google — استخدم رمز الربط');});}" +
              "else if(idToken||accessToken){showPair('تم التحقق من حساب Google — استخدم رمز الربط');}" +
              "else{document.getElementById('box').innerHTML='<h2 style=\"color:#fbbf24\">بيانات جلسة الدخول غير مكتملة</h2><p style=\"color:#cbd5e1;font-size:13px\">ارجع إلى برنامج المحاسبة وأعد المحاولة.</p>';}})();</script></body></html>";
            WriteBytes(stream, 200, "OK", "text/html; charset=utf-8",
              Encoding.UTF8.GetBytes(hashRelay), "no-store", false);
            return;
          }
          if (method == "POST") {
            pathOnly = "/__amh_auth_bridge/complete";
          }
        }

        if (pathOnly.StartsWith("/__amh_auth_bridge/", StringComparison.OrdinalIgnoreCase)) {
          if (method == "OPTIONS") {
            WriteBytes(stream, 204, "No Content", "text/plain; charset=utf-8", new byte[0], "no-store", true, reqCorsOrigin);
            return;
          }

          string bridgeAction = pathOnly.Substring("/__amh_auth_bridge/".Length).Trim('/').ToLowerInvariant();
          long nowMs = NowUnixMs();

          if (bridgeAction == "start" && method == "POST") {
            string sid = GenerateHexToken(16);
            string pollSecret = GenerateHexToken(24);
            long ttlMs = 900000;
            lock (_authBridgeLock) {
              var expired = new List<string>();
              foreach (var kv in _authBridgeSessions) {
                if (kv.Value.ExpiresAtMs <= nowMs) expired.Add(kv.Key);
              }
              for (int i = 0; i < expired.Count; i++) _authBridgeSessions.Remove(expired[i]);
              _authBridgeSessions[sid] = new AuthBridgeEntry {
                PollSecret = pollSecret,
                ExpiresAtMs = nowMs + ttlMs,
                Ready = false,
                IdToken = "",
                AccessToken = "",
                Email = ""
              };
            }
            string respJson = "{\"ok\":true,\"sid\":\"" + sid + "\",\"pollSecret\":\"" + pollSecret + "\",\"expiresInMs\":" + ttlMs + "}";
            WriteBytes(stream, 200, "OK", "application/json; charset=utf-8",
              Encoding.UTF8.GetBytes(respJson), "no-store", false);
            return;
          }

          if (bridgeAction == "complete" && method == "POST") {
            int avail = Math.Max(0, allBytes.Length - headerEnd);
            int take = contentLength > 0 ? Math.Min(contentLength, avail) : avail;
            string bodyStr = take > 0 ? Encoding.UTF8.GetString(allBytes, headerEnd, take) : "";
            string reqCt = GetHeaderValue(headerText, "Content-Type").ToLowerInvariant();
            bool isForm = reqCt.IndexOf("application/x-www-form-urlencoded", StringComparison.OrdinalIgnoreCase) >= 0;

            string sid = isForm ? GetQueryOrFormParam(bodyStr, "sid") : ExtractAuthJsonField(bodyStr, "sid");
            string idToken = isForm ? GetQueryOrFormParam(bodyStr, "idToken") : ExtractAuthJsonField(bodyStr, "idToken");
            string accessToken = isForm ? GetQueryOrFormParam(bodyStr, "accessToken") : ExtractAuthJsonField(bodyStr, "accessToken");
            string email = isForm ? GetQueryOrFormParam(bodyStr, "email") : ExtractAuthJsonField(bodyStr, "email");

            if (string.IsNullOrWhiteSpace(sid) || (string.IsNullOrWhiteSpace(idToken) && string.IsNullOrWhiteSpace(accessToken))) {
              if (isForm) {
                WriteBytes(stream, 400, "Bad Request", "text/html; charset=utf-8",
                  Encoding.UTF8.GetBytes("<!doctype html><html lang=\"ar\" dir=\"rtl\"><head><meta charset=\"utf-8\"><title>خطأ</title></head><body style=\"background:#0B0D11;color:#f87171;font-family:Tahoma,sans-serif;text-align:center;padding:40px\">بيانات جلسة تسجيل الدخول غير مكتملة.</body></html>"),
                  "no-store", false);
              } else {
                WriteBytes(stream, 400, "Bad Request", "application/json; charset=utf-8",
                  Encoding.UTF8.GetBytes("{\"ok\":false,\"error\":\"MISSING_FIELDS\"}"), "no-store", false, reqCorsOrigin);
              }
              return;
            }

            bool stored = false;
            lock (_authBridgeLock) {
              AuthBridgeEntry entry;
              if (_authBridgeSessions.TryGetValue(sid, out entry) && entry != null && entry.ExpiresAtMs > nowMs && !entry.Ready) {
                entry.IdToken = idToken ?? "";
                entry.AccessToken = accessToken ?? "";
                entry.Email = email ?? "";
                entry.Ready = true;
                stored = true;
              }
            }

            if (!stored) {
              if (isForm) {
                WriteBytes(stream, 410, "Gone", "text/html; charset=utf-8",
                  Encoding.UTF8.GetBytes("<!doctype html><html lang=\"ar\" dir=\"rtl\"><head><meta charset=\"utf-8\"><title>انتهت الجلسة</title></head><body style=\"background:#0B0D11;color:#fbbf24;font-family:Tahoma,sans-serif;text-align:center;padding:40px\">انتهت صلاحية جلسة تسجيل الدخول. أعد المحاولة من داخل البرنامج.</body></html>"),
                  "no-store", false, reqCorsOrigin);
              } else {
                WriteBytes(stream, 410, "Gone", "application/json; charset=utf-8",
                  Encoding.UTF8.GetBytes("{\"ok\":false,\"error\":\"SESSION_EXPIRED_OR_USED\"}"), "no-store", false, reqCorsOrigin);
              }
              return;
            }

            BringAmhWindowToFront();
            if (isForm) {
              WriteBytes(stream, 200, "OK", "text/html; charset=utf-8",
                Encoding.UTF8.GetBytes(BuildAuthDoneHtml()), "no-store", false, reqCorsOrigin);
            } else {
              WriteBytes(stream, 200, "OK", "application/json; charset=utf-8",
                Encoding.UTF8.GetBytes("{\"ok\":true}"), "no-store", false, reqCorsOrigin);
            }
            return;
          }

          if (bridgeAction == "poll" && method == "GET") {
            string qs = qIdx >= 0 ? rawTarget.Substring(qIdx + 1) : "";
            string sid = GetQueryOrFormParam(qs, "sid");
            string secret = GetHeaderValue(headerText, "X-AMH-Poll-Secret");
            if (string.IsNullOrWhiteSpace(sid) || string.IsNullOrWhiteSpace(secret)) {
              WriteBytes(stream, 400, "Bad Request", "application/json; charset=utf-8",
                Encoding.UTF8.GetBytes("{\"status\":\"expired\",\"error\":\"MISSING_SESSION_OR_SECRET\"}"), "no-store", false);
              return;
            }

            string outJson = "";
            int statusCode = 200;
            string statusText = "OK";
            lock (_authBridgeLock) {
              AuthBridgeEntry entry;
              if (!_authBridgeSessions.TryGetValue(sid, out entry) || entry == null || entry.ExpiresAtMs <= nowMs) {
                if (entry != null) _authBridgeSessions.Remove(sid);
                statusCode = 410;
                statusText = "Gone";
                outJson = "{\"status\":\"expired\"}";
              } else if (!string.Equals(entry.PollSecret, secret, StringComparison.Ordinal)) {
                statusCode = 403;
                statusText = "Forbidden";
                outJson = "{\"status\":\"expired\",\"error\":\"INVALID_SECRET\"}";
              } else if (!entry.Ready) {
                outJson = "{\"status\":\"pending\"}";
              } else {
                outJson = "{\"status\":\"ready\",\"idToken\":\"" + EscapeJson(entry.IdToken) +
                  "\",\"accessToken\":\"" + EscapeJson(entry.AccessToken) +
                  "\",\"email\":\"" + EscapeJson(entry.Email) + "\"}";
                _authBridgeSessions.Remove(sid);
              }
            }
            WriteBytes(stream, statusCode, statusText, "application/json; charset=utf-8",
              Encoding.UTF8.GetBytes(outJson), "no-store", false);
            return;
          }

          WriteBytes(stream, 404, "Not Found", "application/json; charset=utf-8",
            Encoding.UTF8.GetBytes("{\"ok\":false,\"error\":\"UNKNOWN_BRIDGE_ACTION\"}"), "no-store", false);
          return;
        }

        if (pathOnly == "/__amh_shutdown") {
          WriteBytes(stream, 200, "OK", "application/json; charset=utf-8",
            Encoding.UTF8.GetBytes("{\"ok\":true,\"stopping\":true}"), "no-store", false);
          ThreadPool.QueueUserWorkItem(_ => { Thread.Sleep(120); StopAll(); Environment.Exit(0); });
          return;
        }

        if (pathOnly == "/__amh_update_cloud" && method == "POST") {
          int avail = Math.Max(0, allBytes.Length - headerEnd);
          int take = contentLength > 0 ? Math.Min(contentLength, avail) : avail;
          string bodyStr = take > 0 ? Encoding.UTF8.GetString(allBytes, headerEnd, take) : "";
          var mCloud = Regex.Match(bodyStr, "\"cloudOrigin\"\\s*:\\s*\"(https?://[^\"]+)\"");
          if (mCloud.Success) {
            _cloudOrigin = SanitizeCloudOrigin(mCloud.Groups[1].Value);
            try {
              if (!string.IsNullOrEmpty(_configPath)) {
                string updatedCfg = "{\"mode\":\"embedded-local\",\"version\":\"${APP_VERSION_SHORT}\",\"cloudOrigin\":\"" + EscapeJson(_cloudOrigin) + "\"}";
                File.WriteAllText(_configPath, updatedCfg, Encoding.UTF8);
              }
            } catch {}
            WriteBytes(stream, 200, "OK", "application/json; charset=utf-8",
              Encoding.UTF8.GetBytes("{\"ok\":true,\"cloudOrigin\":\"" + EscapeJson(_cloudOrigin) + "\"}"), "no-store", false);
          } else {
            WriteBytes(stream, 400, "Bad Request", "application/json; charset=utf-8",
              Encoding.UTF8.GetBytes("{\"ok\":false,\"error\":\"INVALID_CLOUD_ORIGIN\"}"), "no-store", false);
          }
          return;
        }

        // Built-in Atomic Local Windows Disk Database (/__amh_db/load & /__amh_db/save) + 14-Day Rolling Backups
        if (pathOnly.StartsWith("/__amh_db/", StringComparison.OrdinalIgnoreCase)) {
          if (method == "OPTIONS") {
            WriteBytes(stream, 204, "No Content", "text/plain", new byte[0], "no-store", false);
            return;
          }
          if (method == "GET" && pathOnly.Equals("/__amh_db/load", StringComparison.OrdinalIgnoreCase)) {
            byte[] dbBytes = Encoding.UTF8.GetBytes("{}");
            lock (_dbLock) {
              try {
                if (File.Exists(_dbFilePath)) {
                  dbBytes = File.ReadAllBytes(_dbFilePath);
                } else if (File.Exists(_dbFilePath + ".bak")) {
                  dbBytes = File.ReadAllBytes(_dbFilePath + ".bak");
                }
              } catch {}
            }
            WriteBytes(stream, 200, "OK", "application/json; charset=utf-8", dbBytes, "no-store", false);
            return;
          }
          if (method == "POST" && pathOnly.Equals("/__amh_db/save", StringComparison.OrdinalIgnoreCase)) {
            int avail = Math.Max(0, allBytes.Length - headerEnd);
            int take = contentLength > 0 ? Math.Min(contentLength, avail) : avail;
            bool savedOk = false;
            if (take > 0) {
              byte[] bodyBytes = new byte[take];
              Buffer.BlockCopy(allBytes, headerEnd, bodyBytes, 0, take);
              lock (_dbLock) {
                try {
                  if (!Directory.Exists(_dataDir)) Directory.CreateDirectory(_dataDir);
                  if (!Directory.Exists(_backupsDir)) Directory.CreateDirectory(_backupsDir);
                  string tmpPath = _dbFilePath + ".tmp";
                  string bakPath = _dbFilePath + ".bak";
                  File.WriteAllBytes(tmpPath, bodyBytes);
                  if (File.Exists(_dbFilePath)) {
                    try { File.Copy(_dbFilePath, bakPath, true); } catch {}
                    try { File.Delete(_dbFilePath); } catch {}
                  }
                  File.Move(tmpPath, _dbFilePath);
                  // Throttled daily rolling compressed (.json.gz) local disk backup (max once per 15 min; keeps last 14 days, preserves _PINNED_)
                  try {
                    string dailyPath = Path.Combine(_backupsDir, "amh-" + DateTime.Now.ToString("yyyy-MM-dd") + ".json.gz");
                    DateTime utcNow = DateTime.UtcNow;
                    if (!File.Exists(dailyPath) || (utcNow - _lastDailyBackupUtc).TotalMinutes >= 15.0) {
                      using (var fsOut = File.Create(dailyPath))
                      using (var gz = new GZipStream(fsOut, CompressionMode.Compress)) {
                        gz.Write(bodyBytes, 0, bodyBytes.Length);
                      }
                      _lastDailyBackupUtc = utcNow;
                      var existingList = new List<string>();
                      foreach (var f in Directory.GetFiles(_backupsDir, "amh-*.json.gz")) {
                        if (Path.GetFileName(f).IndexOf("_PINNED_", StringComparison.OrdinalIgnoreCase) < 0) {
                          existingList.Add(f);
                        }
                      }
                      if (existingList.Count > 14) {
                        existingList.Sort(StringComparer.OrdinalIgnoreCase);
                        for (int bi = 0; bi < existingList.Count - 14; bi++) {
                          try { File.Delete(existingList[bi]); } catch {}
                        }
                      }
                    }
                  } catch {}
                  savedOk = true;
                } catch {}
              }
            }
            WriteBytes(stream, savedOk ? 200 : 500, savedOk ? "OK" : "Error", "application/json; charset=utf-8",
              Encoding.UTF8.GetBytes(savedOk ? "{\"ok\":true}" : "{\"ok\":false}"), "no-store", false);
            return;
          }
        }

        // Built-in Same-Origin Dual-Mode Windows Printer Engine (RAW ESC/POS + GDI PrintDocument)
        if (pathOnly.StartsWith("/__amh_print/", StringComparison.OrdinalIgnoreCase)) {
          if (method == "OPTIONS") {
            WriteBytes(stream, 204, "No Content", "text/plain", new byte[0], "no-store", false);
            return;
          }
          var physical = GetPhysicalPrinters();
          string bestPrinter = ResolvePhysicalPrinter("");
          bool hasPhysical = physical.Count > 0 && !string.IsNullOrEmpty(bestPrinter);
          string printersJson = BuildPrintersJsonArray(physical);

          if (method == "POST" && (pathOnly.Equals("/__amh_print/print-raw", StringComparison.OrdinalIgnoreCase) || pathOnly.Equals("/__amh_print/raw", StringComparison.OrdinalIgnoreCase))) {
            int avail = Math.Max(0, allBytes.Length - headerEnd);
            int take = contentLength > 0 ? Math.Min(contentLength, avail) : avail;
            string bodyStr = take > 0 ? Encoding.UTF8.GetString(allBytes, headerEnd, take) : "";
            var reqPrinterM = Regex.Match(bodyStr, "\"printer\"\\s*:\\s*\"([^\"]*)\"");
            string reqPrinter = reqPrinterM.Success ? reqPrinterM.Groups[1].Value : "";
            string targetPrinter = ResolvePhysicalPrinter(reqPrinter);
            if (string.IsNullOrEmpty(targetPrinter)) {
              WriteBytes(stream, 404, "Not Found", "application/json; charset=utf-8",
                Encoding.UTF8.GetBytes("{\"ok\":false,\"hasPhysicalPrinter\":false,\"error\":\"NO_PHYSICAL_PRINTER\",\"printers\":" + printersJson + "}"),
                "no-store", false);
              return;
            }

            var dataM = Regex.Match(bodyStr, "\"dataBase64\"\\s*:\\s*\"([^\"]+)\"");
            var imgM = Regex.Match(bodyStr, "\"imageBase64\"\\s*:\\s*\"([^\"]+)\"");
            var modeM = Regex.Match(bodyStr, "\"mode\"\\s*:\\s*\"([^\"]+)\"");
            var widthM = Regex.Match(bodyStr, "\"paperWidthMm\"\\s*:\\s*(\\d+)");
            string printMode = modeM.Success ? modeM.Groups[1].Value.ToLowerInvariant() : "auto";
            int paperWidthMm = 80;
            if (widthM.Success) int.TryParse(widthM.Groups[1].Value, out paperWidthMm);

            bool ok = false;
            string methodUsed = "raw";
            bool preferGdi = (printMode == "gdi") || (IsOfficeGdiPrinterName(targetPrinter) && !IsThermalPrinterName(targetPrinter));

            if (preferGdi && imgM.Success) {
              try {
                byte[] pngBytes = Convert.FromBase64String(imgM.Groups[1].Value);
                ok = SendGdiImageToPrinter(targetPrinter, pngBytes, paperWidthMm);
                methodUsed = "gdi";
              } catch {}
            }
            if (!ok && dataM.Success && printMode != "gdi") {
              try {
                byte[] rawBytes = Convert.FromBase64String(dataM.Groups[1].Value);
                string dt;
                ok = SendRawToSpooler(targetPrinter, rawBytes, out dt);
                methodUsed = dt;
              } catch {}
            }
            if (!ok && imgM.Success) {
              try {
                byte[] pngBytes = Convert.FromBase64String(imgM.Groups[1].Value);
                ok = SendGdiImageToPrinter(targetPrinter, pngBytes, paperWidthMm);
                methodUsed = "gdi";
              } catch {}
            }

            string respJson = "{\"ok\":" + (ok ? "true" : "false") + ",\"hasPhysicalPrinter\":true,\"printer\":\"" + EscapeJson(targetPrinter) + "\",\"method\":\"" + methodUsed + "\",\"printers\":" + printersJson + "}";
            WriteBytes(stream, ok ? 200 : 500, ok ? "OK" : "Error", "application/json; charset=utf-8",
              Encoding.UTF8.GetBytes(respJson), "no-store", false);
            return;
          }

          string statusJson = "{\"ok\":true,\"engine\":\"embedded-dual-winspool-gdi\",\"hasPhysicalPrinter\":" + (hasPhysical ? "true" : "false") + ",\"printer\":\"" + EscapeJson(bestPrinter) + "\",\"printers\":" + printersJson + "}";
          WriteBytes(stream, 200, "OK", "application/json; charset=utf-8",
            Encoding.UTF8.GetBytes(statusJson), "no-store", method == "HEAD");
          return;
        }

        if (method == "OPTIONS" && pathOnly.StartsWith("/api/", StringComparison.OrdinalIgnoreCase)) {
          WriteBytes(stream, 204, "No Content", "text/plain", new byte[0], "no-store", false);
          return;
        }

        if (pathOnly.StartsWith("/api/", StringComparison.OrdinalIgnoreCase)) {
          byte[] reqBody = new byte[0];
          int avail = Math.Max(0, allBytes.Length - headerEnd);
          int take = contentLength > 0 ? Math.Min(contentLength, avail) : avail;
          if (take > 0) {
            reqBody = new byte[take];
            Buffer.BlockCopy(allBytes, headerEnd, reqBody, 0, take);
          }
          ProxyApiRequest(stream, method, rawTarget, headerText, reqBody);
          return;
        }

        // Serve locally bundled APK installers from downloads/ (works offline!)
        if (!string.IsNullOrEmpty(_downloadsDir) && pathOnly.StartsWith("/downloads/", StringComparison.OrdinalIgnoreCase)) {
          string dlName = Path.GetFileName(Uri.UnescapeDataString(pathOnly));
          if (!string.IsNullOrEmpty(dlName)) {
            string dlFile = Path.GetFullPath(Path.Combine(_downloadsDir, dlName));
            if (dlFile.StartsWith(_downloadsDir, StringComparison.OrdinalIgnoreCase) && File.Exists(dlFile)) {
              string dlExt = Path.GetExtension(dlFile);
              string dlMime = Mimes.ContainsKey(dlExt) ? Mimes[dlExt] : "application/octet-stream";
              WriteBytes(stream, 200, "OK", dlMime, File.ReadAllBytes(dlFile), "no-store", method == "HEAD");
              return;
            }
          }
        }

        // Serve static embedded app files from app/ with guaranteed SPA fallback to app/index.html
        string decoded = Uri.UnescapeDataString(pathOnly).TrimStart('/');
        if (string.IsNullOrEmpty(decoded)) decoded = "index.html";
        string candidate = Path.GetFullPath(Path.Combine(_appDir, decoded.Replace('/', Path.DirectorySeparatorChar)));
        bool safeInside = candidate.StartsWith(_appDir, StringComparison.OrdinalIgnoreCase);
        string filePath = (safeInside && File.Exists(candidate))
          ? candidate
          : Path.Combine(_appDir, "index.html");

        if (!File.Exists(filePath)) {
          WriteBytes(stream, 404, "Not Found", "text/plain; charset=utf-8",
            Encoding.UTF8.GetBytes("AMH embedded index.html missing"), "no-store", method == "HEAD");
          return;
        }

        string ext = Path.GetExtension(filePath);
        string mime = Mimes.ContainsKey(ext) ? Mimes[ext] : "application/octet-stream";
        bool isNoCache = ext.Equals(".html", StringComparison.OrdinalIgnoreCase)
          || filePath.EndsWith("sw.js", StringComparison.OrdinalIgnoreCase)
          || filePath.EndsWith("registerSW.js", StringComparison.OrdinalIgnoreCase)
          || filePath.EndsWith("manifest.webmanifest", StringComparison.OrdinalIgnoreCase);
        string cacheHdr = isNoCache
          ? "no-store, no-cache, must-revalidate"
          : (decoded.StartsWith("assets/", StringComparison.OrdinalIgnoreCase)
            ? "public, max-age=31536000, immutable"
            : "public, max-age=3600");

        byte[] content = File.ReadAllBytes(filePath);
        WriteBytes(stream, 200, "OK", mime, content, cacheHdr, method == "HEAD");
      }
    } catch {}
  }

  private void ProxyApiRequest(NetworkStream stream, string method, string rawTarget, string headerText, byte[] reqBody) {
    if (string.IsNullOrEmpty(_cloudOrigin) || !_cloudOrigin.StartsWith("http", StringComparison.OrdinalIgnoreCase)) {
      byte[] err = Encoding.UTF8.GetBytes("{\"ok\":false,\"offline\":true,\"error\":\"البرنامج يعمل بالوضع المحلي المدمج بدون خادم سحابي مضبوط.\"}");
      WriteBytes(stream, 503, "Service Unavailable", "application/json; charset=utf-8", err, "no-store", false);
      return;
    }
    try {
      bool isSseTarget =
        rawTarget.StartsWith("/api/sync/events", StringComparison.OrdinalIgnoreCase) ||
        rawTarget.StartsWith("/api/relay/events", StringComparison.OrdinalIgnoreCase) ||
        Regex.IsMatch(headerText, @"(?im)^Accept:\s*[^\r\n]*text/event-stream");

      var req = (HttpWebRequest)WebRequest.Create(_cloudOrigin + rawTarget);
      req.Method = method;
      req.AllowAutoRedirect = false;
      req.ServicePoint.Expect100Continue = false;
      bool isUploadTarget =
        rawTarget.StartsWith("/api/sync/backup", StringComparison.OrdinalIgnoreCase) ||
        rawTarget.StartsWith("/api/backup/", StringComparison.OrdinalIgnoreCase);
      int reqTimeoutMs = isSseTarget ? 600000 : (isUploadTarget ? 125000 : 75000);
      req.Timeout = reqTimeoutMs;
      req.ReadWriteTimeout = reqTimeoutMs;
      if (isSseTarget) {
        req.AllowWriteStreamBuffering = false;
      } else {
        req.AutomaticDecompression = DecompressionMethods.GZip | DecompressionMethods.Deflate;
        req.Headers["Accept-Encoding"] = "gzip, deflate";
      }
      var ctMatch = Regex.Match(headerText, @"(?im)^Content-Type:\s*([^\r\n]+)");
      if (ctMatch.Success) req.ContentType = ctMatch.Groups[1].Value.Trim();
      var ceMatch = Regex.Match(headerText, @"(?im)^Content-Encoding:\s*([^\r\n]+)");
      if (ceMatch.Success) req.Headers["Content-Encoding"] = ceMatch.Groups[1].Value.Trim();
      var authMatch = Regex.Match(headerText, @"(?im)^Authorization:\s*([^\r\n]+)");
      if (authMatch.Success) req.Headers["Authorization"] = authMatch.Groups[1].Value.Trim();
      var refreshMatch = Regex.Match(headerText, @"(?im)^X-AMH-Refresh-Token:\s*([^\r\n]+)");
      if (refreshMatch.Success) req.Headers["X-AMH-Refresh-Token"] = refreshMatch.Groups[1].Value.Trim();
      var pollSecretMatch = Regex.Match(headerText, @"(?im)^X-AMH-Poll-Secret:\s*([^\r\n]+)");
      if (pollSecretMatch.Success) req.Headers["X-AMH-Poll-Secret"] = pollSecretMatch.Groups[1].Value.Trim();
      var uidMatch = Regex.Match(headerText, @"(?im)^X-AMH-UID:\s*([^\r\n]+)");
      if (uidMatch.Success) req.Headers["X-AMH-UID"] = uidMatch.Groups[1].Value.Trim();
      var lastEvtMatch = Regex.Match(headerText, @"(?im)^Last-Event-ID:\s*([^\r\n]+)");
      if (lastEvtMatch.Success) req.Headers["Last-Event-ID"] = lastEvtMatch.Groups[1].Value.Trim();
      var originMatch = Regex.Match(headerText, @"(?im)^Origin:\s*([^\r\n]+)");
      if (originMatch.Success) req.Headers["Origin"] = originMatch.Groups[1].Value.Trim();
      var acceptMatch = Regex.Match(headerText, @"(?im)^Accept:\s*([^\r\n]+)");
      if (acceptMatch.Success) req.Accept = acceptMatch.Groups[1].Value.Trim();

      if ((method == "POST" || method == "PUT" || method == "PATCH") && reqBody != null && reqBody.Length > 0) {
        req.ContentLength = reqBody.Length;
        using (var rs = req.GetRequestStream()) {
          rs.Write(reqBody, 0, reqBody.Length);
        }
      }

      HttpWebResponse resp = null;
      try {
        resp = (HttpWebResponse)req.GetResponse();
      } catch (WebException wex) {
        resp = wex.Response as HttpWebResponse;
        if (resp == null) {
          byte[] err = Encoding.UTF8.GetBytes("{\"ok\":false,\"offline\":true,\"error\":\"تعذر الوصول للخادم السحابي حالياً — البيانات محفوظة محلياً وستتم المزامنة تلقائياً عند توفر الإنترنت.\"}");
          WriteBytes(stream, 503, "Service Unavailable", "application/json; charset=utf-8", err, "no-store", false);
          return;
        }
      }

      using (resp)
      using (var respStream = resp.GetResponseStream()) {
        int respCode = (int)resp.StatusCode;
        if (respCode >= 300 && respCode < 400) {
          string loc = resp.Headers["Location"] ?? "";
          bool isAuthGateRedirect =
            loc.IndexOf("__cookie_check", StringComparison.OrdinalIgnoreCase) >= 0 ||
            loc.IndexOf("applet-auth-bridge", StringComparison.OrdinalIgnoreCase) >= 0 ||
            loc.IndexOf("accounts.google.com", StringComparison.OrdinalIgnoreCase) >= 0 ||
            loc.IndexOf("aistudio.google.com", StringComparison.OrdinalIgnoreCase) >= 0;
          string gateMsg = isAuthGateRedirect
            ? "{\"ok\":false,\"authGate\":true,\"error\":\"الرابط السحابي الحالي هو رابط معاينة خاص محمي بـ AI Studio ولا يسمح بالربط المباشر من تطبيق الويندوز. احتفظ بالتطبيق المثبّت من GitHub، وانشر التطبيق مرة واحدة من زر Publish ثم الصق الرابط العام المنشور في الخانة أدناه واضغط «حفظ وتحديث الآن» (أو أضفه في متغير AMH_CLOUD_URL على GitHub).\"}"
            : "{\"ok\":false,\"error\":\"تم توجيه طلب الخادم السحابي إلى صفحة غير متوقعة — يرجى التحقق من رابط النشر العام.\"}";
          WriteBytes(stream, 502, "Bad Gateway", "application/json; charset=utf-8", Encoding.UTF8.GetBytes(gateMsg), "no-store", false);
          return;
        }
        string respCt = string.IsNullOrEmpty(resp.ContentType) ? "application/json; charset=utf-8" : resp.ContentType;
        if (respCode == 200 && (isSseTarget || respCt.IndexOf("text/event-stream", StringComparison.OrdinalIgnoreCase) >= 0)) {
          string sseHdr = "HTTP/1.1 200 OK\r\n" +
            "Content-Type: " + (respCt.IndexOf("text/event-stream", StringComparison.OrdinalIgnoreCase) >= 0 ? respCt : "text/event-stream; charset=utf-8") + "\r\n" +
            "Cache-Control: no-cache, no-transform\r\n" +
            "X-Accel-Buffering: no\r\n" +
            "Access-Control-Allow-Origin: *\r\n" +
            "Access-Control-Allow-Methods: GET, POST, PUT, DELETE, OPTIONS\r\n" +
            "Access-Control-Allow-Headers: Content-Type, Content-Encoding, Authorization, X-AMH-Refresh-Token, X-AMH-Poll-Secret, X-AMH-UID, Last-Event-ID, X-Requested-With\r\n" +
            "Access-Control-Allow-Private-Network: true\r\n" +
            "Connection: close\r\n\r\n";
          byte[] sseHdrBytes = Encoding.ASCII.GetBytes(sseHdr);
          stream.Write(sseHdrBytes, 0, sseHdrBytes.Length);
          stream.Flush();
          if (respStream != null) {
            byte[] buf = new byte[4096];
            int n;
            while (_running && (n = respStream.Read(buf, 0, buf.Length)) > 0) {
              stream.Write(buf, 0, n);
              stream.Flush();
            }
          }
          return;
        }
        using (var outMs = new MemoryStream()) {
          if (respStream != null) respStream.CopyTo(outMs);
          byte[] outBytes = outMs.ToArray();
          bool isApiAuthCheckRoute =
            rawTarget.StartsWith("/api/whatsapp/", StringComparison.OrdinalIgnoreCase) ||
            rawTarget.StartsWith("/api/sync/", StringComparison.OrdinalIgnoreCase) ||
            rawTarget.StartsWith("/api/relay/", StringComparison.OrdinalIgnoreCase) ||
            rawTarget.StartsWith("/api/backup/", StringComparison.OrdinalIgnoreCase);
          if (isApiAuthCheckRoute) {
            string bodyPreview = outBytes.Length > 0
              ? Encoding.UTF8.GetString(outBytes, 0, Math.Min(outBytes.Length, 1024))
              : "";
            if (respCt.IndexOf("text/html", StringComparison.OrdinalIgnoreCase) >= 0 ||
                bodyPreview.IndexOf("__cookie_check", StringComparison.OrdinalIgnoreCase) >= 0 ||
                bodyPreview.IndexOf("applet-auth-bridge", StringComparison.OrdinalIgnoreCase) >= 0 ||
                bodyPreview.IndexOf("<!doctype html", StringComparison.OrdinalIgnoreCase) >= 0) {
              string htmlGateErr = "{\"ok\":false,\"authGate\":true,\"error\":\"الرابط السحابي الحالي هو رابط معاينة خاص محمي بـ AI Studio ولا يسمح بالربط المباشر من تطبيق الويندوز. احتفظ بالتطبيق المثبّت من GitHub، وانشر التطبيق مرة واحدة من زر Publish ثم الصق الرابط العام المنشور في الخانة أدناه واضغط «حفظ وتحديث الآن» (أو أضفه في متغير AMH_CLOUD_URL على GitHub).\"}";
              WriteBytes(stream, 502, "Bad Gateway", "application/json; charset=utf-8", Encoding.UTF8.GetBytes(htmlGateErr), "no-store", false);
              return;
            }
          }
          WriteBytes(stream, respCode, resp.StatusDescription ?? "OK", respCt, outBytes, "no-store", false);
        }
      }
    } catch {
      byte[] err = Encoding.UTF8.GetBytes("{\"ok\":false,\"offline\":true,\"error\":\"تعذر الاتصال بالخادم السحابي — يعمل البرنامج محلياً بكامل شاشاته.\"}");
      WriteBytes(stream, 503, "Service Unavailable", "application/json; charset=utf-8", err, "no-store", false);
    }
  }

  private void WriteBytes(NetworkStream stream, int code, string statusText, string contentType, byte[] body, string cacheControl, bool headOnly) {
    WriteBytes(stream, code, statusText, contentType, body, cacheControl, headOnly, "*");
  }

  private void WriteBytes(NetworkStream stream, int code, string statusText, string contentType, byte[] body, string cacheControl, bool headOnly, string corsOrigin) {
    string allowOrigin = string.IsNullOrWhiteSpace(corsOrigin) ? "*" : corsOrigin;
    string hdr = "HTTP/1.1 " + code + " " + statusText + "\r\n" +
      "Content-Type: " + contentType + "\r\n" +
      "Content-Length: " + body.Length + "\r\n" +
      "Cache-Control: " + cacheControl + "\r\n" +
      "Access-Control-Allow-Origin: " + allowOrigin + "\r\n" +
      "Access-Control-Allow-Methods: GET, POST, PUT, DELETE, OPTIONS\r\n" +
      "Access-Control-Allow-Headers: Content-Type, Content-Encoding, Authorization, X-AMH-Refresh-Token, X-AMH-Poll-Secret, X-AMH-UID, Last-Event-ID, X-Requested-With, Access-Control-Request-Private-Network\r\n" +
      "Access-Control-Allow-Private-Network: true\r\n" +
      "Access-Control-Max-Age: 86400\r\n" +
      "Vary: Origin\r\n" +
      "Connection: close\r\n\r\n";
    byte[] hdrBytes = Encoding.ASCII.GetBytes(hdr);
    stream.Write(hdrBytes, 0, hdrBytes.Length);
    if (!headOnly && body.Length > 0) {
      stream.Write(body, 0, body.Length);
    }
    stream.Flush();
  }
}
'@

$downloadsDir = Join-Path $PSScriptRoot "downloads"
Add-Type -TypeDefinition $serverCode -ReferencedAssemblies @("System.dll", "System.Core.dll", "System.Drawing.dll")
$srv = New-Object AMHLocalUiServer($appDir, $downloadsDir, $cloudOrigin, $cfgPath, ${LOCAL_UI_PORT})
$srv.Run()
`;

  const startLocalServerVbsStr = [
    'Set fso = CreateObject("Scripting.FileSystemObject")',
    'Set WshShell = CreateObject("WScript.Shell")',
    'dir = fso.GetParentFolderName(WScript.ScriptFullName)',
    'WshShell.Run "powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File """ & dir & "\\local-server.ps1""", 0, False',
  ].join('\r\n');

  const launchAmhPs1Str = `# AMH Accounting ERP - Complete Self-Healing Embedded Desktop Launcher v${APP_VERSION_SHORT}
$ErrorActionPreference = "SilentlyContinue"
$InstallDir = $PSScriptRoot
$BridgeVbs = Join-Path $env:LOCALAPPDATA "AMH-Print-Bridge\\start-bridge.vbs"
$LocalSrvVbs = Join-Path $InstallDir "start-local-server.vbs"
$CfgPath = Join-Path $InstallDir "app-config.json"
$DataDir = Join-Path $InstallDir "data"
$BackupsDir = Join-Path $DataDir "backups"
$LocalUrl = "${LOCAL_EMBEDDED_APP_URL}"

function Invoke-AmhSingleInstanceLaunch {
# 0. Self-healing folders & app-config.json check
if (-not (Test-Path $DataDir)) { New-Item -ItemType Directory -Force -Path $DataDir | Out-Null }
if (-not (Test-Path $BackupsDir)) { New-Item -ItemType Directory -Force -Path $BackupsDir | Out-Null }
if (-not (Test-Path $CfgPath)) {
  try {
    $fallbackCfg = @{
      appName = "AMH للمحاسبة"
      publisher = "AMH Accounting Systems"
      version = "${APP_VERSION_SHORT}"
      mode = "self-contained-embedded"
      cloudOrigin = "${safeDefaultOrigin}"
      localUiOrigin = "${LOCAL_UI_ORIGIN}"
      bixolonPrintBridgeOrigin = "http://127.0.0.1:${PRINT_BRIDGE_PORT}"
      cloudAutoSync = $true
    } | ConvertTo-Json -Depth 4
    [System.IO.File]::WriteAllText($CfgPath, $fallbackCfg, (New-Object System.Text.UTF8Encoding($false)))
  } catch {}
}

# 1. Ensure BIXOLON Silent Thermal Print Bridge (port ${PRINT_BRIDGE_PORT}) is running
$bridgeUp = $false
try {
  $bResp = Invoke-RestMethod -Uri "http://127.0.0.1:${PRINT_BRIDGE_PORT}/" -TimeoutSec 1
  if ($bResp) { $bridgeUp = $true }
} catch {}
if (-not $bridgeUp -and (Test-Path $BridgeVbs)) {
  Start-Process -FilePath "wscript.exe" -ArgumentList ('"' + $BridgeVbs + '"')
}

# 2. Ensure Local Embedded UI + Native Printer Server (port ${LOCAL_UI_PORT}) is running and ready BEFORE opening the window
function Test-LocalUiReady {
  try {
    $r = Invoke-RestMethod -Uri "http://127.0.0.1:${LOCAL_UI_PORT}/__amh_heartbeat" -TimeoutSec 1
    return ($null -ne $r -and $r.ok -eq $true)
  } catch {
    return $false
  }
}

function Focus-ExistingAmhWindow {
  try {
    $f = Invoke-RestMethod -Uri "http://127.0.0.1:${LOCAL_UI_PORT}/__amh_focus_app" -TimeoutSec 2
    if ($null -ne $f -and $f.focused -eq $true) { return $true }
  } catch {}
  # Fallback: detect any already-running Chromium window using our dedicated AMH profile dir
  try {
    $amhProcs = Get-CimInstance Win32_Process -Filter "Name='msedge.exe' OR Name='chrome.exe' OR Name='brave.exe'" -ErrorAction SilentlyContinue |
      Where-Object {
        $_.CommandLine -and
        $_.CommandLine -notmatch '--type=' -and
        ($_.CommandLine -like '*AMH-Accounting\\Data\\WebView2*' -or $_.CommandLine -like '*AMH-Edge-Direct*' -or $_.CommandLine -like "*--app=$LocalUrl*")
      }
    if ($amhProcs) {
      Add-Type -Namespace AmhSingle -Name Win32 -MemberDefinition @'
        [System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool ShowWindow(System.IntPtr hWnd, int nCmdShow);
        [System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool SetForegroundWindow(System.IntPtr hWnd);
        [System.Runtime.InteropServices.DllImport("user32.dll")] public static extern bool IsIconic(System.IntPtr hWnd);
'@ -ErrorAction SilentlyContinue
      foreach ($mp in $amhProcs) {
        try {
          $pObj = Get-Process -Id $mp.ProcessId -ErrorAction Stop
          if ($pObj.MainWindowHandle -ne [System.IntPtr]::Zero) {
            if ([AmhSingle.Win32]::IsIconic($pObj.MainWindowHandle)) {
              [AmhSingle.Win32]::ShowWindow($pObj.MainWindowHandle, 9) | Out-Null
            } else {
              [AmhSingle.Win32]::ShowWindow($pObj.MainWindowHandle, 5) | Out-Null
            }
            [AmhSingle.Win32]::SetForegroundWindow($pObj.MainWindowHandle) | Out-Null
            return $true
          }
        } catch {}
      }
      # Process is actively running even if window handle is still initializing — prevent duplicate spawn
      return $true
    }
  } catch {}
  return $false
}

$serverWasReady = Test-LocalUiReady
if ($serverWasReady) {
  # Strict Single-Instance Guard: if an AMH window is already running, bring it to foreground & exit immediately
  if (Focus-ExistingAmhWindow) {
    return
  }
} else {
  # Show sleek Dark-Gold native splash window only while booting the local server
  $splash = $null
  try {
    Add-Type -AssemblyName System.Windows.Forms
    Add-Type -AssemblyName System.Drawing
    $splash = New-Object System.Windows.Forms.Form
    $splash.FormBorderStyle = "None"
    $splash.StartPosition = "CenterScreen"
    $splash.Size = New-Object System.Drawing.Size(432, 152)
    $splash.BackColor = [System.Drawing.Color]::FromArgb(11, 13, 17)
    $splash.TopMost = $true
    $splash.RightToLeft = [System.Windows.Forms.RightToLeft]::Yes
    $splash.RightToLeftLayout = $true

    $borderTop = New-Object System.Windows.Forms.Panel
    $borderTop.Dock = "Top"
    $borderTop.Height = 3
    $borderTop.BackColor = [System.Drawing.Color]::FromArgb(212, 175, 55)
    $splash.Controls.Add($borderTop)

    $lblS1 = New-Object System.Windows.Forms.Label
    $lblS1.Text = "نظام AMH للمحاسبة والمستودعات — v${APP_VERSION_SHORT}"
    $lblS1.Font = New-Object System.Drawing.Font("Tahoma", 11.4, [System.Drawing.FontStyle]::Bold)
    $lblS1.ForeColor = [System.Drawing.Color]::FromArgb(229, 193, 88)
    $lblS1.Location = New-Object System.Drawing.Point(20, 24)
    $lblS1.Size = New-Object System.Drawing.Size(392, 28)
    $splash.Controls.Add($lblS1)

    $lblS2 = New-Object System.Windows.Forms.Label
    $lblS2.Text = "جارٍ تشغيل الخادم المحلي، جسر الطباعة، والربط السحابي..."
    $lblS2.Font = New-Object System.Drawing.Font("Tahoma", 8.8)
    $lblS2.ForeColor = [System.Drawing.Color]::FromArgb(156, 163, 175)
    $lblS2.Location = New-Object System.Drawing.Point(20, 62)
    $lblS2.Size = New-Object System.Drawing.Size(392, 24)
    $splash.Controls.Add($lblS2)

    $pbSplash = New-Object System.Windows.Forms.ProgressBar
    $pbSplash.Style = "Marquee"
    $pbSplash.MarqueeAnimationSpeed = 20
    $pbSplash.Location = New-Object System.Drawing.Point(20, 102)
    $pbSplash.Size = New-Object System.Drawing.Size(392, 12)
    $splash.Controls.Add($pbSplash)

    $splash.Show()
    [System.Windows.Forms.Application]::DoEvents()
  } catch {}

  if (Test-Path $LocalSrvVbs) {
    Start-Process -FilePath "wscript.exe" -ArgumentList ('"' + $LocalSrvVbs + '"')
  } else {
    $srvPs1 = Join-Path $InstallDir "local-server.ps1"
    if (Test-Path $srvPs1) {
      Start-Process -FilePath "powershell.exe" -WindowStyle Hidden -ArgumentList ('-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "' + $srvPs1 + '"')
    }
  }
  $deadline = (Get-Date).AddSeconds(15)
  while ((Get-Date) -lt $deadline) {
    if ($splash) { try { [System.Windows.Forms.Application]::DoEvents() } catch {} }
    if (Test-LocalUiReady) { break }
    Start-Sleep -Milliseconds 120
  }
  if ($splash) {
    try { $splash.Close(); $splash.Dispose() } catch {}
  }
  # Double-check after booting server that another instance didn't already open a window
  if (Focus-ExistingAmhWindow) {
    return
  }
}

# 3. Locate Microsoft Edge, Google Chrome, or Brave for native frameless desktop app window
$browserCandidates = @(
  (Join-Path $env:ProgramFiles "Microsoft\\Edge\\Application\\msedge.exe"),
  (Join-Path \${env:ProgramFiles(x86)} "Microsoft\\Edge\\Application\\msedge.exe"),
  (Join-Path $env:LOCALAPPDATA "Microsoft\\Edge\\Application\\msedge.exe"),
  (Join-Path $env:ProgramFiles "Google\\Chrome\\Application\\chrome.exe"),
  (Join-Path \${env:ProgramFiles(x86)} "Google\\Chrome\\Application\\chrome.exe"),
  (Join-Path $env:LOCALAPPDATA "Google\\Chrome\\Application\\chrome.exe"),
  (Join-Path $env:ProgramFiles "BraveSoftware\\Brave-Browser\\Application\\brave.exe"),
  (Join-Path $env:LOCALAPPDATA "BraveSoftware\\Brave-Browser\\Application\\brave.exe")
)

$browserExe = $browserCandidates | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1

if (-not $browserExe) {
  foreach ($regKey in @(
    "HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\msedge.exe",
    "HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\msedge.exe",
    "HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\chrome.exe",
    "HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\chrome.exe",
    "HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\brave.exe"
  )) {
    try {
      $val = (Get-ItemProperty -Path $regKey -ErrorAction Stop)."(default)"
      if ($val -and (Test-Path $val)) { $browserExe = $val; break }
    } catch {}
  }
}

# 4. Launch standalone desktop window pointed strictly at embedded localhost
# NOTE: No --kiosk-printing flag here because silent thermal printing uses the built-in native
# C# engine (localhost:45731/__amh_print/print-raw), while A4/fallback window.print() opens the real
# Windows print dialog instead of silently failing into "Microsoft Print to PDF"!
# Also disables background timer throttling so WhatsApp mirroring, auto-sync & daily backups stay live!
if ($browserExe) {
  $newProfileDir = Join-Path $env:LOCALAPPDATA "AMH-Accounting\\Data\\WebView2"
  $legacyProfileDir = Join-Path $env:LOCALAPPDATA "AMH-Edge-Direct"
  # Zero-data-loss: reuse legacy profile only if it already has user data and the new unified folder does not yet
  if ((Test-Path (Join-Path $legacyProfileDir "Default")) -and -not (Test-Path (Join-Path $newProfileDir "Default"))) {
    $profileDir = $legacyProfileDir
  } else {
    $profileDir = $newProfileDir
    if (-not (Test-Path $profileDir)) { try { New-Item -ItemType Directory -Force -Path $profileDir | Out-Null } catch {} }
  }
  $winW = 1280
  $winH = 760
  $winX = 0
  $winY = 0
  try {
    Add-Type -AssemblyName System.Windows.Forms
    $wa = [System.Windows.Forms.Screen]::PrimaryScreen.WorkingArea
    if ($wa -and $wa.Width -gt 640 -and $wa.Height -gt 480) {
      $winX = $wa.Left
      $winY = $wa.Top
      $winW = $wa.Width
      $winH = $wa.Height
    }
  } catch {}
  $argsStr = '--disable-features=BlockInsecurePrivateNetworkRequests --disable-background-timer-throttling --disable-renderer-backgrounding --enable-gpu-rasterization --ignore-gpu-blocklist --no-first-run --no-default-browser-check --disable-infobars --start-maximized --window-position=' + $winX + ',' + $winY + ' --window-size=' + $winW + ',' + $winH + ' --user-data-dir="' + $profileDir + '" --app="' + $LocalUrl + '"'
  Start-Process -FilePath $browserExe -ArgumentList $argsStr
  # Wait while holding launch mutex until window mounts & frameless styling applies so rapid double-clicks serialize cleanly
  for ($wi = 0; $wi -lt 24; $wi++) {
    Start-Sleep -Milliseconds 220
    try {
      $wr = Invoke-RestMethod -Uri ("http://127.0.0.1:${LOCAL_UI_PORT}/__amh_window/apply-frameless") -Method Post -TimeoutSec 2 -ErrorAction Stop
      if ($wr -and $wr.frameless -eq $true) { break }
    } catch {}
  }
} else {
  try {
    Add-Type -AssemblyName System.Windows.Forms
    [System.Windows.Forms.MessageBox]::Show("يتطلب تشغيل البرنامج المستقل وجود Microsoft Edge WebView2 أو Edge/Chrome. يرجى تثبيت WebView2 Runtime ثم إعادة تشغيل البرنامج.", "AMH للمحاسبة", [System.Windows.Forms.MessageBoxButtons]::OK, [System.Windows.Forms.MessageBoxIcon]::Warning) | Out-Null
  } catch {}
}
}

# Cross-process named Mutex ensures only ONE AMH instance can launch or run concurrently
$launchMutex = $null
$mutexAcquired = $false
try {
  $createdNew = $false
  $launchMutex = New-Object System.Threading.Mutex($true, "Local\\AMH_Accounting_Launch_Mutex", [ref]$createdNew)
  $mutexAcquired = $createdNew
  if (-not $mutexAcquired) {
    $mutexAcquired = $launchMutex.WaitOne(15000)
  }
} catch [System.Threading.AbandonedMutexException] {
  $mutexAcquired = $true
} catch {}

try {
  if ($mutexAcquired -or $null -eq $launchMutex) {
    Invoke-AmhSingleInstanceLaunch
  } else {
    # Another launch is actively opening — try focusing existing window once without spawning a duplicate
    try { Invoke-RestMethod -Uri "http://127.0.0.1:${LOCAL_UI_PORT}/__amh_focus_app" -TimeoutSec 2 | Out-Null } catch {}
  }
} finally {
  if ($launchMutex) {
    if ($mutexAcquired) { try { $launchMutex.ReleaseMutex() } catch {} }
    try { $launchMutex.Dispose() } catch {}
  }
}
`;

  const launchAmhVbsStr = [
    'Set fso = CreateObject("Scripting.FileSystemObject")',
    'Set WshShell = CreateObject("WScript.Shell")',
    'dir = fso.GetParentFolderName(WScript.ScriptFullName)',
    'WshShell.Run "powershell.exe -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File """ & dir & "\\launch-amh.ps1""", 0, False',
  ].join('\r\n');

  return {
    localServerPs1: Buffer.concat([
      Buffer.from([0xef, 0xbb, 0xbf]),
      Buffer.from(localServerPs1Str.replace(/\r?\n/g, '\r\n'), 'utf8'),
    ]),
    startLocalServerVbs: Buffer.from(startLocalServerVbsStr, 'utf8'),
    launchAmhPs1: Buffer.concat([
      Buffer.from([0xef, 0xbb, 0xbf]),
      Buffer.from(launchAmhPs1Str.replace(/\r?\n/g, '\r\n'), 'utf8'),
    ]),
    launchAmhVbs: Buffer.from(launchAmhVbsStr, 'utf8'),
  };
}

/**
 * Packs the complete `amh-bundle.zip` archive embedded inside `AMH-Accounting-Setup.exe`.
 */
async function buildFullEmbeddedBundleZip(
  cloudOrigin: string,
  pngIconBytes: Buffer | null,
  launcherExeBytes: Buffer,
  setupWizardPs1Bytes?: Buffer
): Promise<Buffer> {
  const zip = new JSZip();

  // 1. Native Installed Desktop Launcher & Icon
  zip.file('AMH-Accounting.exe', launcherExeBytes);
  zip.file('AMH-Accounting.ico', buildWindowsIcoFile(pngIconBytes));

  // 2. BIXOLON Silent Thermal Print Bridge
  const bridge = buildBundledBixolonBridgeFiles();
  zip.file('bridge/bridge.ps1', bridge.bridgePs1);
  zip.file('bridge/start-bridge.vbs', bridge.startBridgeVbs);

  // 3. Multi-Threaded Local Embedded UI Server (port 45731) + Smart Desktop Launcher + Control Center
  const localSrv = buildLocalEmbeddedUiServerFiles(cloudOrigin);
  zip.file('local-server.ps1', localSrv.localServerPs1);
  zip.file('start-local-server.vbs', localSrv.startLocalServerVbs);
  zip.file('launch-amh.ps1', localSrv.launchAmhPs1);
  zip.file('launch-amh.vbs', localSrv.launchAmhVbs);
  if (setupWizardPs1Bytes) {
    zip.file('setup-wizard.ps1', setupWizardPs1Bytes);
  }
  const controlCenterVbs = [
    'Set fso = CreateObject("Scripting.FileSystemObject")',
    'Set WshShell = CreateObject("WScript.Shell")',
    'dir = fso.GetParentFolderName(WScript.ScriptFullName)',
    'WshShell.Run "powershell.exe -NoProfile -STA -WindowStyle Hidden -ExecutionPolicy Bypass -File """ & dir & "\\setup-wizard.ps1""", 0, False',
  ].join('\r\n');
  zip.file('AMH-Control-Center.vbs', controlCenterVbs);

  // 4. Uninstaller script (cleanly stops local UI server + print bridge + removes startup entries & shortcuts)
  const uninstallBat = [
    '@echo off',
    'chcp 65001 >nul',
    'title Uninstall AMH Accounting ERP',
    `powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "try { Invoke-RestMethod -Uri 'http://127.0.0.1:${LOCAL_UI_PORT}/__amh_shutdown' -TimeoutSec 1 | Out-Null } catch {}; Get-CimInstance Win32_Process -Filter 'Name=''powershell.exe''' | Where-Object { $_.CommandLine -like '*AMH-Print-Bridge*' -or $_.CommandLine -like '*local-server.ps1*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }; Remove-Item -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\AMH-Accounting' -Recurse -Force -ErrorAction SilentlyContinue; $d = [Environment]::GetFolderPath('Desktop'); Remove-Item (Join-Path $d 'AMH للمحاسبة.lnk') -Force -ErrorAction SilentlyContinue; Remove-Item (Join-Path $d 'AMH Accounting.lnk') -Force -ErrorAction SilentlyContinue; $st = [Environment]::GetFolderPath('Startup'); Remove-Item (Join-Path $st 'AMH-Print-Bridge.vbs') -Force -ErrorAction SilentlyContinue; Remove-Item (Join-Path $st 'AMH-Local-UI-Server.vbs') -Force -ErrorAction SilentlyContinue"`,
    'echo AMH Accounting has been uninstalled.',
    'timeout /t 3 >nul',
  ].join('\r\n');
  zip.file('Uninstall-AMH.bat', uninstallBat);

  // 5. Embed complete compiled production UI from dist/ into app/ (ALL tabs, buttons, screens, icons, PDF engine)
  const distDir = path.join(ROOT_DIR, 'dist');
  const addDirRecursive = (dirPath: string, relPrefix: string) => {
    if (!fs.existsSync(dirPath)) return;
    for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
      // Skip downloads/ (avoid recursive EXE packing) and assets/aistudio (temporary chat uploads)
      if (entry.name === 'downloads') continue;
      if (entry.name === 'aistudio' && relPrefix === 'assets') continue;
      const fullPath = path.join(dirPath, entry.name);
      const relPath = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        addDirRecursive(fullPath, relPath);
      } else {
        zip.file(`app/${relPath}`, fs.readFileSync(fullPath));
      }
    }
  };
  addDirRecursive(distDir, '');

  // 6. Also bundle both signed Android APK installers inside downloads/
  const mainApkPath = path.join(ROOT_DIR, 'public/downloads/AMH-Accounting.apk');
  const debtApkPath = path.join(ROOT_DIR, 'public/downloads/AMH-Debt-Collector.apk');
  if (fs.existsSync(mainApkPath)) {
    zip.file('downloads/AMH-Accounting.apk', fs.readFileSync(mainApkPath));
  }
  if (fs.existsSync(debtApkPath)) {
    zip.file('downloads/AMH-Debt-Collector.apk', fs.readFileSync(debtApkPath));
  }

  zip.file(
    'app-config.json',
    JSON.stringify(
      {
        appName: 'AMH للمحاسبة',
        publisher: 'AMH Accounting Systems',
        version: APP_VERSION_SHORT,
        mode: 'self-contained-embedded',
        cloudOrigin: cloudOrigin.trim(),
        localUiOrigin: LOCAL_UI_ORIGIN,
        bixolonPrintBridgeOrigin: `http://127.0.0.1:${PRINT_BRIDGE_PORT}`,
        builtAt: new Date().toISOString(),
      },
      null,
      2
    )
  );

  return await zip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 9 },
  });
}

/**
 * Builds the Full Self-Contained Installable Windows Setup Executable (`AMH-Accounting-Setup.exe`).
 * Everything is packed inside this single PE32 executable:
 * - Native Win32 SFX Setup Bootstrapper (.text)
 * - Complete `amh-bundle.zip` (entire compiled React/Vite ERP UI + multi-threaded local UI server + BIXOLON silent print bridge + signed APKs) + `setup-wizard.ps1` (.rdata)
 * - Official Publisher Metadata (`VS_VERSION_INFO`), App Icon (`RT_GROUP_ICON`), and Windows 10/11 Manifest (`RT_MANIFEST`) (.rsrc)
 */
export async function buildWindowsSetupInstallerExe(
  cloudOrigin = resolveConfiguredCloudOrigin()
): Promise<{ setupExe: Buffer; launcherExe: Buffer }> {
  const iconPngPath = path.join(ROOT_DIR, 'public/pwa-192x192.png');
  const pngIconBytes = fs.existsSync(iconPngPath) ? fs.readFileSync(iconPngPath) : null;

  const launcherExe = buildInstalledLauncherExe(cloudOrigin, pngIconBytes);
  const setupWizardPs1Bytes = buildSetupWizardPs1(cloudOrigin);
  const bundleZipBytes = await buildFullEmbeddedBundleZip(
    cloudOrigin,
    pngIconBytes,
    launcherExe,
    setupWizardPs1Bytes
  );

  const IMAGE_BASE = 0x00400000;
  const RDATA_VADDR = 0x2000;

  const cleanOrigin = cloudOrigin.trim().replace(/\/+$/, '');
  const emergencyFallbackUrl = `${cleanOrigin}/?platform=exe&autosync=1`;

  const rdataChunks: Buffer[] = [];
  let rdataCursor = 0;
  const allocRdata = (buf: Buffer, align = 4): number => {
    const pad = (align - (rdataCursor % align)) % align;
    if (pad > 0) {
      rdataChunks.push(Buffer.alloc(pad, 0));
      rdataCursor += pad;
    }
    const rva = RDATA_VADDR + rdataCursor;
    rdataChunks.push(buf);
    rdataCursor += buf.length;
    return rva;
  };

  // 3 Import descriptors (60 bytes) + ILT for 8 KERNEL32 functions + 1 SHELL32 function (48 bytes)
  const importDescBuf = Buffer.alloc(60, 0);
  const importDescRva = allocRdata(importDescBuf, 4);
  const iltBuf = Buffer.alloc(48, 0);
  const iltRva = allocRdata(iltBuf, 4);

  const dllKernel32Rva = allocRdata(encodeAsciiNull('KERNEL32.dll'), 2);
  const dllShell32Rva = allocRdata(encodeAsciiNull('SHELL32.dll'), 2);

  function makeHintName(name: string): Buffer {
    const b = encodeAsciiNull(name);
    const out = Buffer.alloc(2 + b.length + (b.length % 2), 0);
    b.copy(out, 2);
    return out;
  }

  const hnExpand = allocRdata(makeHintName('ExpandEnvironmentStringsW'), 2);
  const hnCreateDir = allocRdata(makeHintName('CreateDirectoryW'), 2);
  const hnCreateFile = allocRdata(makeHintName('CreateFileW'), 2);
  const hnWriteFile = allocRdata(makeHintName('WriteFile'), 2);
  const hnCloseHandle = allocRdata(makeHintName('CloseHandle'), 2);
  const hnStrcpy = allocRdata(makeHintName('lstrcpyW'), 2);
  const hnStrcat = allocRdata(makeHintName('lstrcatW'), 2);
  const hnExit = allocRdata(makeHintName('ExitProcess'), 2);
  const hnShellExec = allocRdata(makeHintName('ShellExecuteW'), 2);

  // UTF-16LE strings for native SFX extraction & PowerShell GUI launch
  const sOpen = allocRdata(encodeUtf16LeNull('open'), 2);
  const sQuote = allocRdata(encodeUtf16LeNull('"'), 2);
  const sPowerShell = allocRdata(encodeUtf16LeNull('powershell.exe'), 2);
  const sStageDir = allocRdata(encodeUtf16LeNull('%LOCALAPPDATA%\\AMH-Accounting'), 2);
  const sZipPath = allocRdata(
    encodeUtf16LeNull('%LOCALAPPDATA%\\AMH-Accounting\\amh-bundle.zip'),
    2
  );
  const sPs1Path = allocRdata(
    encodeUtf16LeNull('%LOCALAPPDATA%\\AMH-Accounting\\setup-wizard.ps1'),
    2
  );
  const sPsArgsPrefix = allocRdata(
    encodeUtf16LeNull('-NoProfile -ExecutionPolicy Bypass -STA -WindowStyle Hidden -File "'),
    2
  );
  // Null-padded UTF-16LE slot (NEVER space-padded!) for emergency fallback only if PowerShell is completely missing
  const sFallbackUrl = allocRdata(encodeFixedUtf16LeNullSlot(emergencyFallbackUrl), 2);

  // Embed setup-wizard.ps1 and amh-bundle.zip directly inside .rdata
  const ps1DataRva = allocRdata(setupWizardPs1Bytes, 16);
  const ps1DataSize = setupWizardPs1Bytes.length;

  const zipDataRva = allocRdata(bundleZipBytes, 16);
  const zipDataSize = bundleZipBytes.length;

  // Compute .data VADDR right after .rdata (page-aligned)
  const DATA_VADDR = RDATA_VADDR + alignUp(rdataCursor, 0x1000);
  const iatKernel32Rva = DATA_VADDR;
  const iatShell32Rva = DATA_VADDR + 36;

  iltBuf.writeUInt32LE(hnExpand, 0);
  iltBuf.writeUInt32LE(hnCreateDir, 4);
  iltBuf.writeUInt32LE(hnCreateFile, 8);
  iltBuf.writeUInt32LE(hnWriteFile, 12);
  iltBuf.writeUInt32LE(hnCloseHandle, 16);
  iltBuf.writeUInt32LE(hnStrcpy, 20);
  iltBuf.writeUInt32LE(hnStrcat, 24);
  iltBuf.writeUInt32LE(hnExit, 28);
  iltBuf.writeUInt32LE(0, 32);
  iltBuf.writeUInt32LE(hnShellExec, 36);
  iltBuf.writeUInt32LE(0, 40);

  importDescBuf.writeUInt32LE(iltRva, 0);
  importDescBuf.writeUInt32LE(0, 4);
  importDescBuf.writeUInt32LE(0, 8);
  importDescBuf.writeUInt32LE(dllKernel32Rva, 12);
  importDescBuf.writeUInt32LE(iatKernel32Rva, 16);

  importDescBuf.writeUInt32LE(iltRva + 36, 20);
  importDescBuf.writeUInt32LE(0, 24);
  importDescBuf.writeUInt32LE(0, 28);
  importDescBuf.writeUInt32LE(dllShell32Rva, 32);
  importDescBuf.writeUInt32LE(iatShell32Rva, 36);

  const rdataSection = Buffer.concat(rdataChunks);
  const dataSection = Buffer.alloc(0x3000, 0);
  iltBuf.copy(dataSection, 0);

  const fnExpand = IMAGE_BASE + DATA_VADDR + 0;
  const fnCreateDir = IMAGE_BASE + DATA_VADDR + 4;
  const fnCreateFile = IMAGE_BASE + DATA_VADDR + 8;
  const fnWriteFile = IMAGE_BASE + DATA_VADDR + 12;
  const fnCloseHandle = IMAGE_BASE + DATA_VADDR + 16;
  const fnStrcpy = IMAGE_BASE + DATA_VADDR + 20;
  const fnStrcat = IMAGE_BASE + DATA_VADDR + 24;
  const fnExit = IMAGE_BASE + DATA_VADDR + 28;
  const fnShellExec = IMAGE_BASE + DATA_VADDR + 36;

  const dwWrittenPtr = IMAGE_BASE + DATA_VADDR + 0x80;
  const bufDir = IMAGE_BASE + DATA_VADDR + 0x100;
  const bufZipPath = IMAGE_BASE + DATA_VADDR + 0x600;
  const bufPs1Path = IMAGE_BASE + DATA_VADDR + 0xb00;
  const bufPsArgs = IMAGE_BASE + DATA_VADDR + 0x1000;

  const asm = createX86Emitter();

  // 1. Create staging dir %LOCALAPPDATA%\AMH-Accounting
  asm.pushImm32(260);
  asm.pushImm32(bufDir);
  asm.pushImm32(IMAGE_BASE + sStageDir);
  asm.callInd(fnExpand);

  asm.pushImm8(0);
  asm.pushImm32(bufDir);
  asm.callInd(fnCreateDir);

  const emitExtractEmbeddedFile = (
    srcPathRva: number,
    dstPathBufVa: number,
    payloadRva: number,
    payloadSize: number,
    skipLabel: string
  ) => {
    asm.pushImm32(260);
    asm.pushImm32(dstPathBufVa);
    asm.pushImm32(IMAGE_BASE + srcPathRva);
    asm.callInd(fnExpand);

    asm.pushImm8(0);
    asm.pushImm32(0x80);
    asm.pushImm8(2); // CREATE_ALWAYS
    asm.pushImm8(0);
    asm.pushImm8(0);
    asm.pushImm32(0x40000000); // GENERIC_WRITE
    asm.pushImm32(dstPathBufVa);
    asm.callInd(fnCreateFile);

    asm.emit(0x89, 0xc6, 0x83, 0xfe, 0xff); // mov esi, eax; cmp esi, -1
    asm.jccRel8(0x74, skipLabel); // je skipLabel

    asm.pushImm8(0);
    asm.pushImm32(dwWrittenPtr);
    asm.pushImm32(payloadSize);
    asm.pushImm32(IMAGE_BASE + payloadRva);
    asm.emit(0x56); // push esi
    asm.callInd(fnWriteFile);

    asm.emit(0x56); // push esi
    asm.callInd(fnCloseHandle);
    asm.label(skipLabel);
  };

  // 2. Extract embedded amh-bundle.zip & setup-wizard.ps1
  emitExtractEmbeddedFile(sZipPath, bufZipPath, zipDataRva, zipDataSize, 'after_zip_extract');
  emitExtractEmbeddedFile(sPs1Path, bufPs1Path, ps1DataRva, ps1DataSize, 'after_ps1_extract');

  // 3. Build PowerShell command line in bufPsArgs
  asm.pushImm32(IMAGE_BASE + sPsArgsPrefix);
  asm.pushImm32(bufPsArgs);
  asm.callInd(fnStrcpy);

  asm.pushImm32(bufPs1Path);
  asm.pushImm32(bufPsArgs);
  asm.callInd(fnStrcat);

  asm.pushImm32(IMAGE_BASE + sQuote);
  asm.pushImm32(bufPsArgs);
  asm.callInd(fnStrcat);

  // 4. Launch PowerShell Setup Wizard GUI (SW_HIDE=0 for console, WinForms dialog opens visibly!)
  asm.pushImm8(0);
  asm.pushImm8(0);
  asm.pushImm32(bufPsArgs);
  asm.pushImm32(IMAGE_BASE + sPowerShell);
  asm.pushImm32(IMAGE_BASE + sOpen);
  asm.pushImm8(0);
  asm.callInd(fnShellExec);

  // If ShellExecuteW returned > 32, jump to exit_setup; else emergency fallback
  asm.emit(0x83, 0xf8, 0x20); // cmp eax, 32
  asm.jccRel8(0x7f, 'exit_setup'); // jg exit_setup

  asm.pushImm8(1);
  asm.pushImm8(0);
  asm.pushImm8(0);
  asm.pushImm32(IMAGE_BASE + sFallbackUrl);
  asm.pushImm32(IMAGE_BASE + sOpen);
  asm.pushImm8(0);
  asm.callInd(fnShellExec);

  asm.label('exit_setup');
  asm.pushImm8(0);
  asm.callInd(fnExit);

  const setupExe = assembleValidatedPe32Executable({
    textSection: asm.finalize(),
    rdataSection,
    dataSection,
    dataVirtualSize: 0x3000,
    importDirRva: importDescRva,
    importDirSize: 60,
    iatRva: DATA_VADDR,
    iatSize: 44,
    pngIconBytes,
    appName: 'AMH.Accounting.Setup',
    fileDescription:
      'AMH Accounting ERP Complete Self-Contained Desktop Setup (Embedded UI + BIXOLON Print Engine)',
    originalFilename: 'AMH-Accounting-Setup.exe',
  });

  return { setupExe, launcherExe };
}

/**
 * Patches the fixed-length cloud origin slot inside a pre-built Setup EXE buffer
 * in-memory and recomputes the PE CheckSum in < 2ms, so the installed local server's
 * `/api/*` proxy automatically points to the live server origin while keeping the UI 100% embedded locally.
 */
export function patchExeWithLiveOrigin(baseExeBuf: Buffer, liveOrigin: string): Buffer {
  const rawCandidate = (liveOrigin || FIXED_ORIGIN_PLACEHOLDER).trim().replace(/\/+$/, '');
  const isBlockedOrigin =
    !rawCandidate.startsWith('http') ||
    /ais-dev-|localhost|127\.0\.0\.1|0\.0\.0\.0|amh-studio-/i.test(rawCandidate);
  const cleanOrigin = isBlockedOrigin ? FIXED_ORIGIN_PLACEHOLDER : rawCandidate;

  const buf = Buffer.from(baseExeBuf);
  const oldPaddedAscii = Buffer.from(padFixedAsciiSlot(FIXED_ORIGIN_PLACEHOLDER), 'utf8');
  const newPaddedAscii = Buffer.from(padFixedAsciiSlot(cleanOrigin), 'utf8');

  let idx = buf.indexOf(oldPaddedAscii);
  while (idx !== -1) {
    newPaddedAscii.copy(buf, idx);
    idx = buf.indexOf(oldPaddedAscii, idx + newPaddedAscii.length);
  }

  // Also patch the null-padded UTF-16LE emergency fallback URL slot (zero trailing spaces)
  const oldUtf16Null = encodeFixedUtf16LeNullSlot(
    `${FIXED_ORIGIN_PLACEHOLDER}/?platform=exe&autosync=1`
  );
  const newUtf16Null = encodeFixedUtf16LeNullSlot(`${cleanOrigin}/?platform=exe&autosync=1`);

  let uIdx = buf.indexOf(oldUtf16Null);
  while (uIdx !== -1) {
    newUtf16Null.copy(buf, uIdx);
    uIdx = buf.indexOf(oldUtf16Null, uIdx + newUtf16Null.length);
  }

  const peOffset = buf.readUInt32LE(0x3c);
  const checksumOffset = peOffset + 24 + 64;
  const newChecksum = computePeChecksum(buf, checksumOffset);
  buf.writeUInt32LE(newChecksum, checksumOffset);
  return buf;
}
