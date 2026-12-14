// Логотип «Формулы Дисциплины»: FD с чертой на золотом фоне (как аватар Telegram-канала).
// Те же фигуры — в public/icons/icon.svg и PNG-иконках (scripts/make-icons.mjs).
import { useId } from 'react';

const LOGO_F = 'M105 150h70v180h-70zM175 150h80v56h-80zM175 220h60v50h-60z';
const LOGO_D = 'M285 150H340A90 90 0 0 1 340 330H285zM355 212H360A28 28 0 0 1 360 268H355z';

export function Logo({ size = 32, radius = 0.22 }: { size?: number; radius?: number }) {
  const id = `fdg${useId().replace(/:/g, '')}`;
  return (
    <svg width={size} height={size} viewBox="0 0 512 512" aria-hidden="true" className="shrink-0">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#f3cf6e" /><stop offset="1" stopColor="#c48a26" />
        </linearGradient>
      </defs>
      <rect width="512" height="512" rx={512 * radius} fill={`url(#${id})`} />
      <g transform="translate(256 256) scale(1.12) translate(-268 -269)" fill="#141008">
        <path d={LOGO_F} />
        <path d={LOGO_D} fillRule="evenodd" />
        <rect x="208" y="372" width="120" height="16" rx="8" />
      </g>
    </svg>
  );
}
