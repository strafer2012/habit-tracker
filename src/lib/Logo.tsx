// Логотип «Формулы Дисциплины» (FD с чертой на золотом фоне) — геометрия из авторского файла 1080×1080.
// Те же фигуры — в public/icons (scripts/make-icons.mjs): менять в обоих местах.
import { useId } from 'react';

export const LOGO_PATHS = {
  f: 'M278 395H497V464H360V515H489V581H360V686H278Z',
  d: 'M535 395H650C737 395 796 452 796 540C796 629 737 686 650 686H535ZM616 462V619H645C692 619 714 591 714 540C714 490 692 462 645 462Z',
  bar: { x: 425, y: 751, w: 230, h: 13 },
};

/** В интерфейсе логотип чуть крупнее внутри плашки (кадр 120…960), чтобы читался в 32 px */
export function Logo({ size = 32 }: { size?: number }) {
  const id = `fdg${useId().replace(/:/g, '')}`;
  const { f, d, bar } = LOGO_PATHS;
  return (
    <svg width={size} height={size} viewBox="120 120 840 840" aria-hidden="true" className="shrink-0">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#f7d67f" /><stop offset="0.5" stopColor="#d49c37" /><stop offset="1" stopColor="#b8842b" />
        </linearGradient>
      </defs>
      <rect x="120" y="120" width="840" height="840" rx="190" fill={`url(#${id})`} />
      <g fill="#0b0b0d">
        <path d={f} />
        <path d={d} fillRule="evenodd" />
        <rect x={bar.x} y={bar.y} width={bar.w} height={bar.h} rx={bar.h / 2} />
      </g>
    </svg>
  );
}
