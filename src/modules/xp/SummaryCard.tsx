import { useStore, flagOn } from '../../lib/store';
import { IconFlame } from '../../lib/icons';
import { ProgressBar } from '../../lib/ui';
import { plural } from '../../lib/dates';

/** Уровень, очки за сегодня и серия идеальных дней. Данные считает сервер (my_summary). */
export function SummaryCard() {
  const { summary } = useStore();
  if (!flagOn('xp') || !summary) return null;
  const inLevel = summary.xp_total - summary.level_floor;
  const need = summary.level_next - summary.level_floor;
  return (
    <div className="card p-4 mb-5">
      <div className="grid grid-cols-3 gap-2 text-center mb-4">
        <Stat value={`+${summary.xp_today}`} label="очков сегодня" gold />
        <Stat value={summary.win_current} label={`${plural(summary.win_current, 'идеальный день', 'идеальных дня', 'идеальных дней')} подряд`} icon />
        <Stat value={summary.win_best} label="лучшая серия" />
      </div>
      <div className="flex items-baseline justify-between text-sm mb-2">
        <span className="font-bold">Уровень {summary.level}</span>
        <span className="text-muted tabular-nums">{inLevel} / {need} XP</span>
      </div>
      <ProgressBar value={inLevel} max={need} />
    </div>
  );
}

function Stat({ value, label, gold, icon }: { value: number | string; label: string; gold?: boolean; icon?: boolean }) {
  return (
    <div className="min-w-0">
      <div className={`text-xl font-extrabold tabular-nums flex items-center justify-center gap-1 ${gold ? 'text-goldink' : ''}`}>
        {icon && <IconFlame size={18} className="text-goldink" />}
        {value}
      </div>
      <div className="text-[11px] leading-tight text-muted mt-0.5">{label}</div>
    </div>
  );
}
