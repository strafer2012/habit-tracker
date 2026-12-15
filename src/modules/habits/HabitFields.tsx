import { WEEKDAYS_SHORT } from '../../lib/dates';
import { Segmented } from '../../lib/ui';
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

/** Расписание: каждый день / по дням недели / N раз в неделю */
export function ScheduleFields({ type, setType, weekdays, setWeekdays, times, setTimes }: {
  type: ScheduleType; setType: (t: ScheduleType) => void;
  weekdays: number[]; setWeekdays: (w: number[]) => void;
  times: number; setTimes: (n: number) => void;
}) {
  return (
    <div className="mb-4">
      <span className="label">Расписание</span>
      <Segmented small value={type} onChange={setType} options={[
        { value: 'daily', label: 'Каждый день' },
        { value: 'weekdays', label: 'По дням' },
        { value: 'times_per_week', label: 'N в неделю' },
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
      {type === 'times_per_week' && (
        <div className="flex items-center justify-between mt-3 card px-4 py-2">
          <span>Раз в неделю</span>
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
