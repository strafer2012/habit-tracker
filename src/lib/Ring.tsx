// Кольца прогресса «Сегодня»: общее кольцо дня по группам и маленькое кольцо на плитке группы.
import type { ReactNode } from 'react';

export interface RingPart { id: string; done: number; total: number }

/** Доли окружности для дуг групп: по числу привычек, но не меньше заметного минимума; сумма = 1 */
export function ringShares(totals: number[]): number[] {
  const sum = totals.reduce((a, b) => a + b, 0);
  const min = Math.min(0.09, 1 / totals.length);
  const raw = totals.map((t) => Math.max(sum ? t / sum : 0, min));
  const k = raw.reduce((a, b) => a + b, 0);
  return raw.map((x) => x / k);
}

/** Дуга от from до to (доли круга, 0 — сверху, по часовой) */
function Arc({ r, from, to, w, className }: { r: number; from: number; to: number; w: number; className: string }) {
  const L = 2 * Math.PI * r;
  const len = Math.max(0.01, Math.min(L, L * (to - from)));
  return (
    <circle cx="50" cy="50" r={r} strokeWidth={w} strokeLinecap={to - from >= 1 ? 'butt' : 'round'}
      strokeDasharray={`${len} ${L}`} transform={`rotate(${from * 360 - 90} 50 50)`}
      className={`${className} transition-[stroke-dasharray,stroke] duration-500 motion-reduce:transition-none`} />
  );
}

function Svg({ size, arcs, children }: { size: number; arcs: ReactNode; children?: ReactNode }) {
  return (
    <span className="relative grid place-items-center shrink-0" style={{ width: size, height: size }}>
      <svg className="absolute inset-0" viewBox="0 0 100 100" fill="none" aria-hidden="true">{arcs}</svg>
      <span className="relative text-center">{children}</span>
    </span>
  );
}

const tone = (done: number, total: number) => (done >= total ? 'stroke-done' : 'stroke-gold');

export function Ring({ size, done, total, children }: { size: number; done: number; total: number; children?: ReactNode }) {
  const p = total ? Math.min(1, done / total) : 0;
  return (
    <Svg size={size} arcs={<>
      <Arc r={44.5} from={0} to={1} w={11} className="stroke-gold/20" />
      {p > 0 && <Arc r={44.5} from={0} to={p} w={11} className={tone(done, total)} />}
    </>}>{children}</Svg>
  );
}

const W = 8;
const R = 46;
/** Снаружи — по дуге на группу (закрытая группа зелёная), внутри — уровень (level от 0 до 1; null — без него) */
export function DayRing({ size, parts, level, children }: { size: number; parts: RingPart[]; level: number | null; children?: ReactNode }) {
  // очень много групп — дуги стали бы точками, поэтому сводим в одно кольцо
  const list = parts.length > 9
    ? [{ id: 'all', done: parts.reduce((a, x) => a + x.done, 0), total: parts.reduce((a, x) => a + x.total, 0) }]
    : parts;
  const shares = ringShares(list.map((x) => x.total));
  const pad = list.length > 1 ? W / 2 / (2 * Math.PI * R) + 0.007 : 0; // скругление конца + просвет
  let at = 0;
  return (
    <Svg size={size} arcs={<>
      {list.length === 0 && <Arc r={R} from={0} to={1} w={W} className="stroke-gold/20" />}
      {list.map((x, i) => {
        const from = at + pad;
        const to = at + shares[i] - pad;
        at += shares[i];
        return (
          <g key={x.id}>
            <Arc r={R} from={from} to={to} w={W} className={x.done >= x.total ? 'stroke-done/20' : 'stroke-gold/20'} />
            {x.done > 0 && <Arc r={R} from={from} to={from + (to - from) * Math.min(1, x.done / x.total)} w={W} className={tone(x.done, x.total)} />}
          </g>
        );
      })}
      {level !== null && <>
        <Arc r={36} from={0} to={1} w={3.6} className="stroke-done/20" />
        {level > 0 && <Arc r={36} from={0} to={Math.min(1, level)} w={3.6} className="stroke-done" />}
      </>}
    </>}>{children}</Svg>
  );
}
