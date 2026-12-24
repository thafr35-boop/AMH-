import { useMemo } from 'react';

// Standard Code 39 encoding table (each char = 9 bars/spaces: 'w' = wide, 'n' = narrow)
const CODE39_MAP: Record<string, string> = {
  '0': 'nnnwwnwnn',
  '1': 'wnnwnnnnw',
  '2': 'nnwwnnnnw',
  '3': 'wnwwnnnnn',
  '4': 'nnnwwnnnw',
  '5': 'wnnwwnnnn',
  '6': 'nnwwwnnnn',
  '7': 'nnnwnnwnw',
  '8': 'wnnwnnwnn',
  '9': 'nnwwnnwnn',
  A: 'wnnnnwnnw',
  B: 'nnwnnwnnw',
  C: 'wnwnnwnnn',
  D: 'nnnnwwnnw',
  E: 'wnnnwwnnn',
  F: 'nnwnwwnnn',
  G: 'nnnnnwwnw',
  H: 'wnnnnwwnn',
  I: 'nnwnnwwnn',
  J: 'nnnnwwwnn',
  K: 'wnnnnnnww',
  L: 'nnwnnnnww',
  M: 'wnwnnnnwn',
  N: 'nnnnwnnww',
  O: 'wnnnwnnwn',
  P: 'nnwnwnnwn',
  Q: 'nnnnnnwww',
  R: 'wnnnnnwwn',
  S: 'nnwnnnwwn',
  T: 'nnnnwnwwn',
  U: 'wwnnnnnnw',
  V: 'nwwnnnnnw',
  W: 'wwwnnnnnn',
  X: 'nwnnwnnnw',
  Y: 'wwnnwnnnn',
  Z: 'nwwnwnnnn',
  '-': 'nwnnnnwnw',
  '.': 'wwnnnnwnn',
  ' ': 'nwwnnnwnn',
  $: 'nwnwnwnnn',
  '/': 'nwnwnnnwn',
  '+': 'nwnnnwnwn',
  '%': 'nnnwnwnwn',
  '*': 'nwnnwnwnn',
};

interface Props {
  value: string;
  height?: number;
  showText?: boolean;
  className?: string;
}

export function BarcodeSvg({ value, height = 34, showText = true, className = '' }: Props) {
  const sanitized = useMemo(() => {
    const upper = (value || 'AMH').toUpperCase().replace(/[^0-9A-Z\-.\s$/+%]/g, '');
    return upper.trim() || 'AMH';
  }, [value]);

  const { bars, totalWidth } = useMemo(() => {
    const encoded = `*${sanitized}*`;
    const narrow = 1.4;
    const wide = 3.2;
    const gap = 1.4;
    const rects: { x: number; w: number }[] = [];
    let x = 4;

    for (let c = 0; c < encoded.length; c++) {
      const pattern = CODE39_MAP[encoded[c]] || CODE39_MAP['-'];
      for (let i = 0; i < pattern.length; i++) {
        const w = pattern[i] === 'w' ? wide : narrow;
        if (i % 2 === 0) {
          rects.push({ x, w });
        }
        x += w;
      }
      x += gap;
    }

    return { bars: rects, totalWidth: x + 4 };
  }, [sanitized]);

  return (
    <div className={`inline-flex flex-col items-center max-w-full ${className}`} dir="ltr">
      <svg
        viewBox={`0 0 ${totalWidth} ${height}`}
        className="w-full max-w-full"
        style={{ height: `${height}px` }}
        role="img"
        aria-label={`باركود ${sanitized}`}
        preserveAspectRatio="none"
      >
        <rect x={0} y={0} width={totalWidth} height={height} fill="#FFFFFF" />
        {bars.map((b, i) => (
          <rect key={i} x={b.x} y={0} width={b.w} height={height} fill="#0F172A" />
        ))}
      </svg>
      {showText && (
        <div className="font-mono-num text-[10px] font-bold tracking-widest text-slate-900 mt-0.5 leading-none">
          {sanitized}
        </div>
      )}
    </div>
  );
}
