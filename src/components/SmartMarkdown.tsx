import React from 'react';

interface SmartMarkdownProps {
  text: string;
  invert?: boolean;
}

function renderInline(line: string, keyPrefix: string, invert?: boolean): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  // Matches **bold** or `code`
  const tokenRegex = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = tokenRegex.exec(line)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(line.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push(
        <strong
          key={`${keyPrefix}_b_${idx++}`}
          className={invert ? 'font-extrabold text-white' : 'font-extrabold text-slate-950'}
        >
          {token.slice(2, -2)}
        </strong>
      );
    } else if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code
          key={`${keyPrefix}_c_${idx++}`}
          className={
            invert
              ? 'px-1.5 py-0.5 rounded bg-white/15 text-white font-mono-num text-[11px]'
              : 'px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 text-sky-900 font-mono-num text-[11px]'
          }
        >
          {token.slice(1, -1)}
        </code>
      );
    }
    lastIndex = match.index + token.length;
  }

  if (lastIndex < line.length) {
    nodes.push(line.slice(lastIndex));
  }

  return nodes;
}

function isTableDivider(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('|')) return false;
  const cells = trimmed
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());
  return cells.length >= 2 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim());
}

export function SmartMarkdown({ text, invert = false }: SmartMarkdownProps) {
  const rawLines = (text || '').replace(/\r\n/g, '\n').split('\n');
  const blocks: React.ReactNode[] = [];
  let i = 0;

  while (i < rawLines.length) {
    const line = rawLines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Markdown table block
    if (
      trimmed.includes('|') &&
      i + 1 < rawLines.length &&
      isTableDivider(rawLines[i + 1])
    ) {
      const headers = splitTableRow(trimmed);
      i += 2;
      const rows: string[][] = [];
      while (i < rawLines.length && rawLines[i].trim().includes('|')) {
        const rowCells = splitTableRow(rawLines[i]);
        if (rowCells.length > 0 && rowCells.some((c) => c.length > 0)) {
          rows.push(rowCells);
        }
        i += 1;
      }

      blocks.push(
        <div
          key={`tbl_${i}`}
          className={`my-2 overflow-x-auto rounded-lg border ${
            invert ? 'border-white/20 bg-white/5' : 'border-slate-200 bg-white'
          }`}
        >
          <table className="w-full text-right border-collapse text-[12px]">
            <thead>
              <tr
                className={
                  invert
                    ? 'bg-white/15 text-white border-b border-white/20'
                    : 'bg-slate-100 text-slate-900 border-b border-slate-200'
                }
              >
                {headers.map((h, hIdx) => (
                  <th key={hIdx} className="px-2.5 py-2 font-bold whitespace-nowrap">
                    {renderInline(h, `th_${i}_${hIdx}`, invert)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, rIdx) => (
                <tr
                  key={rIdx}
                  className={
                    invert
                      ? 'border-b border-white/10 last:border-b-0'
                      : rIdx % 2 === 1
                      ? 'bg-slate-50/70 border-b border-slate-100 last:border-b-0'
                      : 'border-b border-slate-100 last:border-b-0'
                  }
                >
                  {headers.map((_, cIdx) => (
                    <td
                      key={cIdx}
                      className="px-2.5 py-1.5 align-top font-medium whitespace-nowrap"
                    >
                      {renderInline(row[cIdx] || '—', `td_${i}_${rIdx}_${cIdx}`, invert)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    // Headings
    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const headingText = headingMatch[2];
      blocks.push(
        <div
          key={`hd_${i}`}
          className={`font-extrabold mt-2.5 mb-1 ${
            level <= 2 ? 'text-sm' : 'text-[13px]'
          } ${
            invert
              ? 'text-white border-b border-white/20 pb-1'
              : 'text-sky-950 border-b border-slate-200/80 pb-1'
          }`}
        >
          {renderInline(headingText, `h_${i}`, invert)}
        </div>
      );
      i += 1;
      continue;
    }

    // Horizontal rule
    if (/^[-_*]{3,}$/.test(trimmed)) {
      blocks.push(
        <hr
          key={`hr_${i}`}
          className={invert ? 'my-2 border-white/20' : 'my-2 border-slate-200'}
        />
      );
      i += 1;
      continue;
    }

    // Bullet list
    if (/^[-*•]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < rawLines.length && /^[-*•]\s+/.test(rawLines[i].trim())) {
        items.push(rawLines[i].trim().replace(/^[-*•]\s+/, ''));
        i += 1;
      }
      blocks.push(
        <ul key={`ul_${i}`} className="my-1.5 space-y-1 pr-4 list-disc">
          {items.map((item, idx) => (
            <li key={idx} className="leading-relaxed">
              {renderInline(item, `uli_${i}_${idx}`, invert)}
            </li>
          ))}
        </ul>
      );
      continue;
    }

    // Ordered list
    if (/^\d+[.)]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < rawLines.length && /^\d+[.)]\s+/.test(rawLines[i].trim())) {
        items.push(rawLines[i].trim().replace(/^\d+[.)]\s+/, ''));
        i += 1;
      }
      blocks.push(
        <ol key={`ol_${i}`} className="my-1.5 space-y-1 pr-5 list-decimal">
          {items.map((item, idx) => (
            <li key={idx} className="leading-relaxed">
              {renderInline(item, `oli_${i}_${idx}`, invert)}
            </li>
          ))}
        </ol>
      );
      continue;
    }

    // Regular paragraph line(s)
    const paraLines: string[] = [];
    while (
      i < rawLines.length &&
      rawLines[i].trim() !== '' &&
      !/^(#{1,4})\s+/.test(rawLines[i].trim()) &&
      !/^[-*•]\s+/.test(rawLines[i].trim()) &&
      !/^\d+[.)]\s+/.test(rawLines[i].trim()) &&
      !/^[-_*]{3,}$/.test(rawLines[i].trim()) &&
      !(
        rawLines[i].trim().includes('|') &&
        i + 1 < rawLines.length &&
        isTableDivider(rawLines[i + 1])
      )
    ) {
      paraLines.push(rawLines[i]);
      i += 1;
    }

    blocks.push(
      <p key={`p_${i}`} className="my-1 leading-relaxed whitespace-pre-wrap">
        {paraLines.map((pl, pIdx) => (
          <React.Fragment key={pIdx}>
            {pIdx > 0 && <br />}
            {renderInline(pl, `pl_${i}_${pIdx}`, invert)}
          </React.Fragment>
        ))}
      </p>
    );
  }

  return <div className="space-y-0.5 text-[13px]">{blocks}</div>;
}
