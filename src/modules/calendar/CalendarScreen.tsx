import { useMemo, useRef, useState } from 'react';
import { useStore, today as getToday, key } from '../../lib/store';
import { addDays, addMonths, daysInMonth, isoDow, monthStart, monthTitle, WEEKDAYS_SHORT, type ISODate } from '../../lib/dates';
import { isScheduled } from '../../lib/schedule';
import { dayRatio } from '../../lib/stats';
import { IconLeft, IconRight } from '../../lib/icons';
import { Screen } from '../../lib/ui';
import { DayEditor } from './DayEditor';

export function CalendarScreen({ param }: { param: string | null }) {
  const s = useStore();
  const today = getToday();
  const [month, setMonth] = useState<ISODate>(monthStart(param && /^\d{4}-\d{2}-\d{2}$/.test(param) ? param : today));
  const [habitId, setHabitId] = useState<string>('all');
  const [openDay, setOpenDay] = useState<ISODate | null>(null);
  const touch = useRef<{ x: number; y: number } | null>(null);

  const isDone = (id: string, d: ISODate) => s.done.has(key(id, d));
  const habit = s.habits.find((h) => h.id === habitId) ?? null;
  const habitsForSelect = s.habits.filter((h) => !h.archived_at).concat(s.habits.filter((h) => h.archived_at));

  const cells = useMemo(() => {
    const n = daysInMonth(month);
    const lead = isoDow(month) - 1;
    const out: (ISODate | null)[] = Array(lead).fill(null);
    for (let i = 0; i < n; i++) out.push(addDays(month, i));
    while (out.length % 7) out.push(null);
    return out;
  }, [month]);

  const canNext = addMonths(month, 1) <= today;
  const go = (n: number) => { if (n > 0 && !canNext) return; setMonth(addMonths(month, n)); };

  // сводка за месяц
  let mPlanned = 0;
  let mDone = 0;
  for (const d of cells) {
    if (!d || d > today) continue;
    if (habit) {
      if (isScheduled(habit, d)) { mPlanned++; if (isDone(habit.id, d)) mDone++; }
    } else {
      const r = dayRatio(s.habits, isDone, d);
      mPlanned += r.planned; mDone += r.done;
    }
  }

  return (
    <Screen title="Календарь">
      <select className="input mb-4" value={habitId} onChange={(e) => setHabitId(e.target.value)} aria-label="Какие привычки показать">
        <option value="all">Все привычки</option>
        {habitsForSelect.map((h) => <option key={h.id} value={h.id}>{h.title}{h.archived_at ? ' (архив)' : ''}</option>)}
      </select>

      <div
        className="card p-3 sm:p-4"
        onTouchStart={(e) => { touch.current = { x: e.touches[0].clientX, y: e.touches[0].clientY }; }}
        onTouchEnd={(e) => {
          if (!touch.current) return;
          const dx = e.changedTouches[0].clientX - touch.current.x;
          const dy = e.changedTouches[0].clientY - touch.current.y;
          if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) go(dx < 0 ? 1 : -1);
          touch.current = null;
        }}
      >
        <div className="flex items-center justify-between mb-3">
          <button className="w-11 h-11 grid place-items-center rounded-full bg-surface2" onClick={() => go(-1)} aria-label="Предыдущий месяц"><IconLeft /></button>
          <div className="text-center">
            <div className="font-bold text-lg">{monthTitle(month)}</div>
            <div className="text-xs text-muted">{mPlanned ? `${Math.round((mDone / mPlanned) * 100)}% выполнено` : '—'}</div>
          </div>
          <button className="w-11 h-11 grid place-items-center rounded-full bg-surface2 disabled:opacity-30" onClick={() => go(1)} disabled={!canNext} aria-label="Следующий месяц"><IconRight /></button>
        </div>
        <div className="grid grid-cols-7 gap-1 text-center text-[11px] text-muted mb-1">
          {WEEKDAYS_SHORT.map((d) => <div key={d}>{d}</div>)}
        </div>
        <div className="grid grid-cols-7 gap-1">
          {cells.map((d, i) => {
            if (!d) return <div key={i} />;
            const future = d > today;
            let style: React.CSSProperties = {};
            let cls = 'bg-surface2 text-muted';
            let label = '';
            if (!future) {
              if (habit) {
                const sched = isScheduled(habit, d);
                const done = isDone(habit.id, d);
                if (done) { cls = 'gold-grad text-onGold font-bold'; label = 'сделано'; }
                else if (sched && d < today) { cls = 'bg-surface2 text-muted border border-dashed border-muted/60'; label = 'пропуск'; }
                else if (!sched) { cls = 'bg-transparent text-muted/60'; label = 'не по расписанию'; }
              } else {
                const r = dayRatio(s.habits, isDone, d);
                if (r.planned > 0) {
                  const p = r.done / r.planned;
                  label = `${r.done} из ${r.planned}`;
                  if (p > 0) {
                    style = { backgroundColor: `rgb(var(--gold) / ${0.15 + p * 0.85})` };
                    cls = p >= 0.6 ? 'text-onGold font-bold' : 'text-ink font-semibold';
                  }
                }
              }
            }
            return (
              <button
                key={d}
                disabled={future}
                onClick={() => setOpenDay(d)}
                className={`aspect-square rounded-xl grid place-items-center text-sm tabular-nums disabled:opacity-30 ${cls}
                  ${d === today ? 'ring-2 ring-gold ring-offset-2 ring-offset-surface' : ''}`}
                style={style}
                aria-label={`${d}${label ? ': ' + label : ''}`}
              >
                {Number(d.slice(8))}
              </button>
            );
          })}
        </div>
        {!habit && (
          <div className="flex items-center justify-center gap-2 mt-4 text-[11px] text-muted">
            <span>меньше</span>
            {[0.15, 0.4, 0.65, 1].map((a) => <span key={a} className="w-4 h-4 rounded" style={{ backgroundColor: `rgb(var(--gold) / ${a})` }} />)}
            <span>больше</span>
          </div>
        )}
      </div>
      <p className="text-sm text-muted mt-3 text-center">Нажми на день, чтобы посмотреть и поправить отметки</p>

      {openDay && <DayEditor date={openDay} onClose={() => setOpenDay(null)} />}
    </Screen>
  );
}
