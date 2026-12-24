import { useState, type ReactNode } from 'react';
import { flagOn, useStore } from '../../lib/store';
import { DayRing, type RingPart } from '../../lib/Ring';
import { IconFlame, IconTrophy } from '../../lib/icons';
import { PointsHelp } from '../xp/PointsHelp';

/** Верх «Сегодня»: кольцо дня по группам, уровень, очки и серии. Очки и уровень считает сервер (my_summary). */
export function DayCard({ parts, back }: { parts: RingPart[]; back: number }) {
  const { summary } = useStore();
  const [help, setHelp] = useState(false);
  const done = parts.reduce((a, x) => a + x.done, 0);
  const total = parts.reduce((a, x) => a + x.total, 0);
  const all = total > 0 && done >= total;
  const xp = back === 0 && flagOn('xp') ? summary : null;
  const inLevel = xp ? xp.xp_total - xp.level_floor : 0;
  const need = xp ? xp.level_next - xp.level_floor : 0;
  const allText = `Всё на ${back === 0 ? 'сегодня' : 'этот день'} сделано`;

  const narrow = window.matchMedia('(max-width: 379px)').matches; // узкий экран — цифрам справа нужно место
  const ring = (
    <DayRing size={narrow ? 108 : 128} parts={parts} level={xp && need > 0 ? inLevel / need : null}>
      <span className={`block text-[32px] leading-none font-extrabold tracking-tight tabular-nums ${all ? 'text-done' : ''}`}>{done}</span>{' '}
      <span className="block text-[13px] font-semibold text-muted mt-1">из {total}</span>
    </DayRing>
  );

  if (!xp) {
    return (
      <div className="card p-4 mb-3 flex items-center gap-4">
        {ring}
        <div className="flex-1 min-w-0 text-sm text-muted">
          {all && <div className="text-base font-bold text-done mb-1">{allText}</div>}
          {back > 0 && 'Доотметка задним числом: очки даются за последние 2 дня, без бонуса идеального дня.'}
        </div>
      </div>
    );
  }
  return (
    <>
      <button type="button" className="card px-4 pt-4 pb-3 mb-3 w-full text-left block active:scale-[0.99] transition" onClick={() => setHelp(true)}
        aria-label={`Сделано ${done} из ${total}. Уровень ${xp.level}: ${inLevel} из ${need} XP. Очков сегодня: ${xp.xp_today}. Идеальных дней подряд: ${xp.win_current}, лучшая серия: ${xp.win_best}. Как набираются очки`}>
        <span className="flex items-center gap-4 max-[379px]:gap-2.5">
          {ring}
          <span className="flex-1 min-w-0">
            <Stat icon={<span className="w-[11px] h-[11px] rounded-full bg-done" />} label={`Уровень ${xp.level}`}
              value={<span className="text-sm max-[379px]:text-[13px] tracking-tight">{inLevel}/{need}</span>} />
            <Stat icon={<span className="text-lg leading-none font-extrabold">+</span>} label="Очки сегодня" value={`+${xp.xp_today}`} />
            <Stat icon={<IconFlame size={17} />} label="Идеальные дни" value={xp.win_current} />
            <Stat icon={<IconTrophy size={17} />} label="Лучшая серия" value={xp.win_best} />
          </span>
        </span>
        <span className={`block text-center mt-2.5 ${all ? 'text-sm font-bold text-done' : 'text-xs text-muted'}`}>
          {all ? allText : 'Как набираются очки ›'}
        </span>
      </button>
      {help && <PointsHelp onClose={() => setHelp(false)} />}
    </>
  );
}

function Stat({ icon, label, value }: { icon: ReactNode; label: string; value: ReactNode }) {
  return (
    <span className="flex items-center gap-2 max-[379px]:gap-1.5 min-h-[34px]">
      <span className="w-[18px] shrink-0 grid place-items-center text-goldink">{icon}</span>
      <span className="flex-1 min-w-0 text-sm max-[379px]:text-[13px] leading-tight whitespace-nowrap text-soft">{label}</span>
      <span className="shrink-0 max-[379px]:text-[15px] font-extrabold tabular-nums">{value}</span>
    </span>
  );
}
