import { WEEKDAYS_SHORT } from '../../lib/dates';
import { Segmented, Toggle } from '../../lib/ui';
import { LAST_DAY, monthDaysLabel } from '../../lib/schedule';
import type { ScheduleType } from '../../lib/types';

/** Выбор группы: свои + предложенные, или новая */
export function CategoryPicker({ cats, category, setCategory, newCat, setNewCat }: {
  cats: string[]; category: string; setCategory: (c: string) => void; newCat: string; setNewCat: (c: string) => void;
}) {
  return (
    <div className="mb-4">
      <span className="label">Группа</span>
      <div className="flex flex-wrap gap-2 mb-2">
        {cats.map((c) => (
          <button key={c} type="button" className={`chip ${category === c && !newCat ? 'chip-on' : ''}`}
            onClick={() => { setCategory(c); setNewCat(''); }}>{c}</button>
        ))}
      </div>
      <input className="input" placeholder="или своя группа" value={newCat} onChange={(e) => setNewCat(e.target.value)} maxLength={30} />
    </div>
  );
}

/**
 * Расписание: каждый день / по дням недели / по числам месяца.
 * «Раз в неделю» (times_per_week) для новых привычек убран в 2.5.0; вкладка есть только у привычек, где он уже стоит (weekly).
 */
export function ScheduleFields({ type, setType, weekdays, setWeekdays, times, setTimes, monthDays, setMonthDays, repeat, setRepeat, weekly }: {
  weekly?: boolean; type: ScheduleType; setType: (t: ScheduleType) => void;
  weekdays: number[]; setWeekdays: (w: number[]) => void;
  times: number; setTimes: (n: number) => void;
  monthDays: number[]; setMonthDays: (d: number[]) => void;
  repeat?: boolean; setRepeat?: (v: boolean) => void;
}) {
  return (
    <div className="mb-4">
      <span className="label">Расписание</span>
      <Segmented small value={type} onChange={setType} options={[
        { value: 'daily', label: 'Каждый день' },
        { value: 'weekdays', label: 'По дням' },
        ...(weekly ? [{ value: 'times_per_week' as const, label: 'За неделю' }] : []),
        { value: 'monthdays', label: 'По числам' },
      ]} />
      {type === 'weekdays' && (
        <div className="grid grid-cols-7 gap-1.5 mt-3">
          {WEEKDAYS_SHORT.map((d, i) => {
            const v = i + 1;
            const on = weekdays.includes(v);
            return (
              <button key={d} type="button" aria-pressed={on}
                className={`min-h-[44px] rounded-xl text-sm font-semibold ${on ? 'gold-grad text-onGold' : 'bg-surface2 text-muted'}`}
                onClick={() => setWeekdays(on ? weekdays.filter((x) => x !== v) : [...weekdays, v])}>{d}</button>
            );
          })}
        </div>
      )}
      {type === 'monthdays' && (
        <MonthDaysFields days={monthDays} setDays={setMonthDays} repeat={repeat} setRepeat={setRepeat} />
      )}
      {type === 'times_per_week' && (
        <div className="flex items-center justify-between mt-3 card px-4 py-2">
          <span>Раз в неделю, дни любые</span>
          <div className="flex items-center gap-3">
            <button type="button" className="w-11 h-11 rounded-full bg-surface2 text-xl" onClick={() => setTimes(Math.max(1, times - 1))} aria-label="Меньше">−</button>
            <span className="w-6 text-center text-xl font-bold tabular-nums">{times}</span>
            <button type="button" className="w-11 h-11 rounded-full bg-surface2 text-xl" onClick={() => setTimes(Math.min(7, times + 1))} aria-label="Больше">+</button>
          </div>
        </div>
      )}
    </div>
  );
}

function MonthDaysFields({ days, setDays, repeat, setRepeat }: {
  days: number[]; setDays: (d: number[]) => void; repeat?: boolean; setRepeat?: (v: boolean) => void;
}) {
  const flip = (n: number) => setDays(days.includes(n) ? days.filter((x) => x !== n) : [...days, n]);
  const lastOn = days.includes(LAST_DAY);
  return (
    <div className="mt-3">
      <div className="grid grid-cols-7 gap-1.5" role="group" aria-label="Числа месяца">
        {Array.from({ length: 31 }, (_, i) => i + 1).map((n) => {
          const on = days.includes(n);
          return (
            <button key={n} type="button" aria-pressed={on}
              className={`h-10 rounded-xl text-sm font-semibold tabular-nums ${on ? 'gold-grad text-onGold' : 'bg-surface2 text-muted'}`}
              onClick={() => flip(n)}>{n}</button>
          );
        })}
        <button type="button" aria-pressed={lastOn}
          className={`col-span-4 h-10 rounded-xl text-sm font-semibold ${lastOn ? 'gold-grad text-onGold' : 'bg-surface2 text-muted'}`}
          onClick={() => flip(LAST_DAY)}>Последний день</button>
      </div>
      <p className="text-xs text-muted mt-2">
        {days.length ? <>Выбрано: <b className="text-ink">{monthDaysLabel(days)}</b>. </> : 'Отметь одно или несколько чисел. '}
        Если в месяце нет 29–31 числа, привычка будет в последний день.
      </p>
      {setRepeat && (
        <div className="card px-4 mt-3">
          <Toggle checked={!!repeat} onChange={setRepeat} label="🔁 Повторять каждый месяц"
            hint={repeat ? 'Каждый месяц в эти числа.' : 'Только ближайшие даты, потом привычка сама уйдёт в архив.'} />
        </div>
      )}
    </div>
  );
}
