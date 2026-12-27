import { useMemo, useState } from 'react';
import { fillPast, key, today as getToday, useStore } from '../../lib/store';
import { addDays, addMonths, daysInMonth, eachDay, isoDow, monthStart, monthTitle, plural, todayIn, WEEKDAYS_SHORT, type ISODate } from '../../lib/dates';
import { isScheduled } from '../../lib/schedule';
import { IconLeft, IconRight } from '../../lib/icons';
import { Field, Sheet, toast } from '../../lib/ui';
import type { Habit } from '../../lib/types';

/** Свежие дни (сегодня и два предыдущих) дают очки — их отмечают обычным способом */
const FRESH_DAYS = 3;

/** «Заполнить прошлое»: все дни с даты начала отмечены сразу, остаётся снять пропуски */
export function FillPast({ habit, onClose }: { habit: Habit; onClose: () => void }) {
  const s = useStore();
  const today = getToday();
  const last = addDays(today, -FRESH_DAYS);
  const min = addDays(today, -730);
  const [start, setStart] = useState<ISODate | ''>(habit.start_date <= last ? (habit.start_date < min ? min : habit.start_date) : '');
  const [flipped, setFlipped] = useState<Set<ISODate>>(new Set());
  const [month, setMonth] = useState<ISODate>(monthStart(last));
  const [busy, setBusy] = useState(false);
  const valid = !!start && start >= min && start <= last;
  // Пока привычка уже была в приложении, пустой день — настоящий пропуск; до этого — считаем сделанным
  const born = todayIn(s.settings?.timezone || 'Asia/Bangkok', new Date(habit.created_at ?? Date.now()));

  const days = useMemo(() => {
    const m = new Map<ISODate, 'was' | 'on' | 'miss'>();
    if (!valid) return m;
    const h = { ...habit, start_date: start < habit.start_date ? start : habit.start_date };
    for (const d of eachDay(start, last)) {
      if (s.done.has(key(habit.id, d))) m.set(d, 'was');
      else if (isScheduled(h, d)) m.set(d, (d < born) !== flipped.has(d) ? 'on' : 'miss');
    }
    return m;
  }, [valid, start, last, habit, s.done, born, flipped]);

  const all = [...days.values()];
  const fresh = [...days].filter(([, v]) => v === 'on').map(([d]) => d);
  const misses = all.filter((v) => v === 'miss').length;
  const marked = all.length - misses;

  const cells: (ISODate | null)[] = Array(isoDow(month) - 1).fill(null);
  for (let i = 0; i < daysInMonth(month); i++) cells.push(addDays(month, i));
  const canPrev = valid && month > monthStart(start);
  const canNext = month < monthStart(last);

  function tap(d: ISODate) {
    if (days.get(d) === 'was') { toast('Этот день уже отмечен. Снять отметку можно в Календаре'); return; }
    const next = new Set(flipped);
    if (!next.delete(d)) next.add(d);
    setFlipped(next);
  }

  async function save() {
    if (!valid || !fresh.length) return;
    setBusy(true);
    const n = await fillPast(habit.id, start, fresh);
    setBusy(false);
    if (n === null) return;
    toast(`Добавлено: ${n} ${plural(n, 'отметка', 'отметки', 'отметок')}`);
    onClose();
  }

  return (
    <Sheet open onClose={onClose} title="Заполнить прошлое">
      <Field label="Занимаюсь с">
        <input className="input" type="date" value={start} min={min} max={last}
          onChange={(e) => { setStart(e.target.value); setFlipped(new Set()); }} />
      </Field>
      {!valid ? (
        <p className="text-sm text-muted">{start && start < min ? 'Можно заполнить не больше двух последних лет.'
          : 'Выбери день, когда всё началось. Последние три дня отмечай как обычно, в Календаре.'}</p>
      ) : (
        <>
          <p className="text-sm text-soft mb-3">Дни уже отмечены. Нажми на те, когда был пропуск.</p>
          <div className="card p-3 mb-3">
            <div className="flex items-center justify-between mb-2">
              <button className="w-12 h-12 grid place-items-center rounded-full bg-surface2 disabled:opacity-30" disabled={!canPrev} onClick={() => setMonth(addMonths(month, -1))} aria-label="Предыдущий месяц"><IconLeft /></button>
              <div className="font-bold">{monthTitle(month)}</div>
              <button className="w-12 h-12 grid place-items-center rounded-full bg-surface2 disabled:opacity-30" disabled={!canNext} onClick={() => setMonth(addMonths(month, 1))} aria-label="Следующий месяц"><IconRight /></button>
            </div>
            <div className="grid grid-cols-7 gap-1 text-center text-[11px] text-muted mb-1">
              {WEEKDAYS_SHORT.map((d) => <div key={d}>{d}</div>)}
            </div>
            <div className="grid grid-cols-7 gap-1">
              {cells.map((d, i) => {
                if (!d) return <div key={i} />;
                const v = days.get(d);
                return (
                  <button key={d} disabled={!v} onClick={() => tap(d)} aria-pressed={v ? v !== 'miss' : undefined}
                    aria-label={`${d}${v ? (v === 'miss' ? ': пропуск' : ': сделано') : ''}`}
                    className={`aspect-square rounded-xl grid place-items-center text-sm tabular-nums disabled:opacity-30
                      ${v === 'miss' ? 'border border-dashed border-muted/60 text-muted' : v ? 'gold-grad text-onGold font-bold' : 'text-muted'}`}>
                    {Number(d.slice(8))}
                  </button>
                );
              })}
            </div>
          </div>
          <p className="text-sm text-soft text-center mb-3">
            <b>{marked}</b> отмечено · <b>{misses}</b> {plural(misses, 'пропуск', 'пропуска', 'пропусков')}
          </p>
          <button className="btn-gold w-full" disabled={busy || !fresh.length} onClick={save}>
            {busy ? 'Сохраняю…' : fresh.length ? `Сохранить ${fresh.length} ${plural(fresh.length, 'отметку', 'отметки', 'отметок')}` : 'Новых отметок нет'}
          </button>
          <p className="text-xs text-muted text-center mt-3">Попадёт в твою статистику и серию. На очки и рейтинг не влияет. Последние три дня отмечай как обычно.</p>
        </>
      )}
    </Sheet>
  );
}
