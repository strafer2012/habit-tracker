// Знак «Опоры» — дорическая колонна на золотой плашке (кадр 100×100).
// Те же фигуры — в public/icons (scripts/make-icons.mjs): менять в обоих местах.
import { useId } from 'react';

export const COLUMN = {
  abacus: { x: 22, y: 16.5, w: 56, h: 8 },
  echinus: 'M27 24.5H73Q67.75 33.25 62 34H38Q32.25 33.25 27 24.5Z',
  shaft: 'M38 35H62L64.75 77.5H35.25Z',
  step1: { x: 27, y: 78.5, w: 46, h: 5 },
  step2: { x: 20.5, y: 84.5, w: 59, h: 5.5 },
};

export function Logo({ size = 32 }: { size?: number }) {
  const id = `opg${useId().replace(/:/g, '')}`;
  const { abacus: a, echinus, shaft, step1: s1, step2: s2 } = COLUMN;
  return (
    <svg width={size} height={size} viewBox="0 0 100 100" aria-hidden="true" className="shrink-0">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#f7d67f" /><stop offset="0.5" stopColor="#d49c37" /><stop offset="1" stopColor="#b8842b" />
        </linearGradient>
      </defs>
      <rect width="100" height="100" rx="23" fill={`url(#${id})`} />
      <g fill="#0b0b0d">
        <rect x={a.x} y={a.y} width={a.w} height={a.h} rx="2" />
        <path d={echinus} />
        <path d={shaft} />
        <rect x={s1.x} y={s1.y} width={s1.w} height={s1.h} rx="1.75" />
        <rect x={s2.x} y={s2.y} width={s2.w} height={s2.h} rx="1.75" />
      </g>
    </svg>
  );
}

/** Словесный знак «ОПОРА | ФОРМУЛА ДИСЦИПЛИНЫ»; в шапке на экранах уже 380 px — только «ОПОРА» */
export function Wordmark({ big = false }: { big?: boolean }) {
  return (
    <span className="flex items-center min-w-0" aria-hidden="true">
      <span className={big ? 'ml-3 text-[28px] leading-none font-black tracking-[5px] text-ink' : 'ml-[10px] text-[19px] leading-none font-black tracking-[3.5px] text-ink'}>ОПОРА</span>
      <span className={`${big ? 'mx-3 h-[40px]' : 'mx-[10px] h-[28px] max-[379px]:hidden'} w-[1.5px] shrink-0`}
        style={{ background: 'linear-gradient(180deg, transparent, rgb(var(--gold)) 30%, rgb(var(--gold)) 70%, transparent)' }} />
      <span className={`${big ? 'text-[10px] leading-[13px] tracking-[2px]' : 'text-[7.5px] leading-[9.5px] tracking-[1.6px] max-[379px]:hidden'} font-extrabold text-gold whitespace-nowrap`}>
        ФОРМУЛА<br />ДИСЦИПЛИНЫ
      </span>
    </span>
  );
}
