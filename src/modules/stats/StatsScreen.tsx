import { useMemo, useState } from 'react';
import { useStore, today as getToday, key } from '../../lib/store';
import { addDays, humanDate, monthStart, plural, weekStart, type ISODate } from '../../lib/dates';
import { habitStats, weeklySeries, dayRatio, type HabitStat } from '../../lib/stats';
import { IconFlame } from '../../lib/icons';
import { Screen, Segmented } from '../../lib/ui';
import { BadgesList } from '../xp/BadgesList';
import { HabitNo, useHabitNumbers } from '../habits/categories';
import { flagOn } from '../../lib/store';
import { navigate } from '../../lib/router';

type Period = 'week' | 'month' | 'year' | 'all';

export function StatsScreen() {
  const s = useStore();
  const today = getToday();
  const [period, setPeriod] = useState<Period>('month');
  const soft = !!s.settings?.soft_streak;
  const isDone = (id: string, d: ISODate) => s.done.has(key(id, d));

  const earliest = s.habits.reduce((m, h) => (h.start_date < m ? h.start_date : m), today);
  const periodStart: ISODate = period === 'week' ? weekStart(today)
    : period === 'month' ? monthStart(today)
    : period === 'year' ? today.slice(0, 4) + '-01-01'
    : earliest;
  // не показываем пустые недели до появления первой привычки
  const from: ISODate = period === 'week' ? periodStart : (periodStart > earliest ? periodStart : earliest);

  const data = useMemo(() => {
    const doneDates = new Map<string, ISODate[]>();
    for (const k of s.done) {
      const [id, d] = k.split('|');
      if (!doneDates.has(id)) doneDates.set(id, []);
      doneDates.get(id)!.push(d);
    }
    const stats = habitStats(s.habits, isDone, doneDates, from, today, today, soft)
      .filter((x) => !x.habit.archived_at || x.planned > 0);
    const planned = stats.reduce((a, x) => a + x.planned, 0);
    const done = stats.reduce((a, x) => a + x.done, 0);
    let series: { label: string; percent: number }[];
    if (period === 'week') {
      series = [];
      for (let d = from; d <= addDays(from, 6); d = addDays(d, 1)) {
        const r = dayRatio(s.habits, isDone, d);
        series.push({ label: ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'][series.length], percent: d > today || !r.planned ? -1 : Math.round((r.done / r.planned) * 100) });
      }
    } else {
      series = weeklySeries(s.habits, isDone, from, today).map((w) => ({ label: humanDate(w.week), percent: w.percent }));
    }
    return { stats, planned, done, series };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.habits, s.done, from, today, soft, period]);

  const ranked = data.stats.filter((x) => x.percent >= 0 && !x.habit.archived_at);
  const stable = [...ranked].sort((a, b) => b.percent - a.percent || b.current - a.current).slice(0, 3);
  const weak = [...ranked].sort((a, b) => a.percent - b.percent).filter((x) => x.percent < 100).slice(0, 3);
  const overall = data.planned ? Math.round((data.done / data.planned) * 100) : 0;

  return (
    <Screen title="Статистика">
      <Segmented value={period} onChange={setPeriod} options={[
        { value: 'week', label: 'Неделя' }, { value: 'month', label: 'Месяц' },
        { value: 'year', label: 'Год' }, { value: 'all', label: 'Всё время' },
      ]} />

      <div className="card p-4 mt-4">
        <div className="flex items-baseline gap-2">
          <div className="text-4xl font-extrabold tabular-nums">{overall}%</div>
          <div className="text-muted">выполнено</div>
        </div>
        <div className="text-sm text-muted mt-1">{data.done} из {data.planned} запланированных · с {humanDate(from)}</div>
        <BarChart series={data.series} />
      </div>

      {stable.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-4">
          <MiniList title="Самые стабильные" items={stable} />
          {weak.length > 0 && <MiniList title="Проседают" items={weak} />}
        </div>
      )}

      <h2 className="h2 mt-8 mb-3">По привычкам</h2>
      <div className="flex flex-col gap-2">
        {data.stats.map((x) => <HabitStatRow key={x.habit.id} x={x} />)}
        {data.stats.length === 0 && <div className="text-muted">Пока нет данных.</div>}
      </div>

      {flagOn('xp') && (
        <>
          <h2 className="h2 mt-8 mb-3">Значки</h2>
          <BadgesList />
        </>
      )}
    </Screen>
  );
}

function BarChart({ series }: { series: { label: string; percent: number }[] }) {
  if (!series.length) return null;
  const W = 320;
  const H = 120;
  const gap = series.length > 20 ? 2 : 6;
  const bw = (W - gap * (series.length - 1)) / series.length;
  const showLabels = series.length <= 8;
  return (
    <svg viewBox={`0 0 ${W} ${H + (showLabels ? 18 : 0)}`} className="w-full mt-4" role="img"
      aria-label={`Выполнение: ${series.map((s) => `${s.label} ${s.percent < 0 ? 'нет данных' : s.percent + '%'}`).join(', ')}`}>
      <defs>
        <linearGradient id="bar" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="var(--grad-from)" />
          <stop offset="1" stopColor="var(--grad-to)" />
        </linearGradient>
      </defs>
      {[0.5].map((g) => (
        <line key={g} x1="0" x2={W} y1={H * (1 - g)} y2={H * (1 - g)} stroke="rgb(var(--line) / var(--line-a))" strokeDasharray="3 4" />
      ))}
      {series.map((s, i) => {
        const x = i * (bw + gap);
        const h = s.percent < 0 ? 0 : Math.max(2, (s.percent / 100) * H);
        return (
          <g key={i}>
            <rect x={x} y={0} width={bw} height={H} rx={Math.min(4, bw / 2)} fill="rgb(var(--surface2) / var(--surface2-a))" />
            {s.percent >= 0 && <rect x={x} y={H - h} width={bw} height={h} rx={Math.min(4, bw / 2)} fill="url(#bar)"><title>{`${s.label}: ${s.percent}%`}</title></rect>}
            {showLabels && <text x={x + bw / 2} y={H + 14} textAnchor="middle" fontSize="10" fill="rgb(var(--muted))">{s.label}</text>}
          </g>
        );
      })}
    </svg>
  );
}

function MiniList({ title, items }: { title: string; items: HabitStat[] }) {
  const nums = useHabitNumbers();
  return (
    <div className="card p-4">
      <div className="font-bold mb-2">{title}</div>
      {items.map((x) => (
        <div key={x.habit.id} className="flex justify-between gap-3 py-1.5 text-sm">
          <span className="min-w-0 break-words"><HabitNo n={nums.get(x.habit.id)} />{x.habit.title}</span>
          <span className="shrink-0 font-semibold tabular-nums">{x.percent}%</span>
        </div>
      ))}
    </div>
  );
}

function HabitStatRow({ x }: { x: HabitStat }) {
  const nums = useHabitNumbers();
  const unit = (n: number) => x.unit === 'week' ? `${n} ${plural(n, 'неделя', 'недели', 'недель')}` : `${n} ${plural(n, 'день', 'дня', 'дней')}`;
  const short = x.unit === 'week' ? 'нед' : x.habit.schedule_type === 'monthdays' ? 'раз' : 'дн';
  return (
    <button className="card p-4 w-full text-left block active:scale-[0.99] transition" onClick={() => navigate('habit', x.habit.id)}
      aria-label={`Карточка привычки ${x.habit.title}`}>
      <div className="flex items-start justify-between gap-3 mb-2">
        <div className="font-semibold min-w-0 break-words"><HabitNo n={nums.get(x.habit.id)} />{x.habit.title}{x.habit.archived_at && <span className="text-muted font-normal"> · архив</span>}</div>
        <div className="shrink-0 text-lg font-extrabold tabular-nums">{x.percent < 0 ? '—' : `${x.percent}%`}</div>
      </div>
      <div className="h-1.5 rounded-full bg-surface2 overflow-hidden mb-3">
        <div className="h-full gold-grad" style={{ width: `${Math.max(0, x.percent)}%` }} />
      </div>
      <div className="grid grid-cols-3 gap-2 text-xs text-muted">
        <div><div className="text-ink font-bold text-sm flex items-center gap-1"><IconFlame size={14} className="text-goldink" />{x.current}</div>серия</div>
        <div><div className="text-ink font-bold text-sm">{x.best}</div>лучшая ({short})</div>
        <div><div className="text-ink font-bold text-sm">{x.total}</div>всего отметок</div>
      </div>
      {x.unit === 'week' && <div className="text-xs text-muted mt-2">Норма {x.habit.times_per_week} раз в неделю: выполнена {x.done} из {x.planned} недель · серия {unit(x.current)}</div>}
    </button>
  );
}
