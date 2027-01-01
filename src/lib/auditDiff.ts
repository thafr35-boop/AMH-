export interface AuditFieldDiff {
  field: string;
  before: string;
  after: string;
}

const DIFF_MARKER = '⟦DIFF⟧';

function cleanToken(raw: unknown): string {
  return String(raw ?? '—')
    .replace(/[⟦⟧|→\n\r]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 48);
}

/**
 * Encodes structured Before -> After diffs inside the allowed Firestore `auditLogs.summary`
 * string (max 350 chars in firestore.rules) so visual diffs sync across PC & Phone
 * with ZERO changes required to deployed Firestore Security Rules.
 */
export function formatAuditDiffSummary(
  baseSummary: string,
  diffs: AuditFieldDiff[],
  maxLen = 350
): string {
  const validDiffs = diffs.filter(
    (d) => d && d.field.trim() && String(d.before ?? '') !== String(d.after ?? '')
  );
  if (validDiffs.length === 0) {
    return baseSummary.slice(0, maxLen);
  }
  const encodedParts: string[] = [];
  let running = baseSummary.slice(0, Math.min(baseSummary.length, 150));
  for (const d of validDiffs) {
    const part = `${cleanToken(d.field)}:${cleanToken(d.before)}→${cleanToken(d.after)}`;
    const candidate = `${running} ${DIFF_MARKER}${[...encodedParts, part].join('|')}`;
    if (candidate.length <= maxLen) {
      encodedParts.push(part);
    } else if (encodedParts.length === 0) {
      const avail = Math.max(0, maxLen - running.length - DIFF_MARKER.length - 4);
      if (avail > 8) {
        encodedParts.push(part.slice(0, avail));
      }
      break;
    } else {
      break;
    }
  }
  if (encodedParts.length === 0) return baseSummary.slice(0, maxLen);
  return `${running} ${DIFF_MARKER}${encodedParts.join('|')}`.slice(0, maxLen);
}

/**
 * Splits an audit log summary back into plain text + structured Before -> After items.
 * Safely passes legacy entries through untouched.
 */
export function parseAuditDiffSummary(summary: string): {
  text: string;
  diffs: AuditFieldDiff[];
} {
  const raw = String(summary || '');
  const idx = raw.indexOf(DIFF_MARKER);
  if (idx === -1) {
    return { text: raw, diffs: [] };
  }
  const text = raw.slice(0, idx).trim();
  const diffStr = raw.slice(idx + DIFF_MARKER.length).trim();
  if (!diffStr) return { text, diffs: [] };
  const diffs: AuditFieldDiff[] = [];
  for (const segment of diffStr.split('|')) {
    const colonIdx = segment.indexOf(':');
    if (colonIdx === -1) continue;
    const field = segment.slice(0, colonIdx).trim();
    const rest = segment.slice(colonIdx + 1);
    const arrowIdx = rest.indexOf('→');
    if (arrowIdx === -1) continue;
    const before = rest.slice(0, arrowIdx).trim();
    const after = rest.slice(arrowIdx + 1).trim();
    if (field) {
      diffs.push({ field, before: before || '—', after: after || '—' });
    }
  }
  return { text, diffs };
}
