import { useStore, toggle, today as getToday, key } from '../../lib/store';
import { diffDays, humanDate, weekdayName, type ISODate } from '../../lib/dates';
import { isActiveOn, isScheduled } from '../../lib/schedule';
import { IconCheck } from '../../lib/icons';
import { Sheet } from '../../lib/ui';
import { CircleNo, useHabitNumbers } from '../habits/categories';

/** Отметки выбранного дня с возможностью правки */
export function DayEditor({ date, onClose }: { date: ISODate; onClose: () => void }) {
  const s = useStore();
  const nums = useHabitNumbers();
  const age = diffDays(getToday(), date);
  const list = s.habits
    .filter((h) => isActiveOn(h, date) || s.done.has(key(h.id, date)))
    .sort((a, b) => Number(isScheduled(b, date)) - Number(isScheduled(a, date)) || a.sort_order - b.sort_order);
  const planned = list.filter((h) => isScheduled(h, date));
  const done = planned.filter((h) => s.done.has(key(h.id, date))).length;

  return (
    <Sheet open onClose={onClose} title={`${humanDate(date)}, ${weekdayName(date)}`}>
      <div className="text-muted mb-4">
        {planned.length ? `${done} из ${planned.length} выполнено` : 'Ничего не запланировано'}
        {age > 2 && <div className="text-xs mt-1">Прошло больше 2 дней: отметка попадёт в твою статистику и серию, но не в очки и рейтинг.</div>}
      </div>
      <div className="flex flex-col gap-2">
        {list.map((h) => {
          const d = s.done.has(key(h.id, date));
          const sched = isScheduled(h, date);
          return (
            <button key={h.id} onClick={() => toggle(h.id, date)} aria-pressed={d}
              className={`w-full min-h-[56px] flex items-center gap-3 px-4 py-2 rounded-2xl text-left border ${d ? 'bg-sel/10 border-sel/40' : 'bg-surface2 border-transparent'}`}>
              <span className={`shrink-0 w-7 h-7 rounded-full grid place-items-center ${d ? 'bg-done text-onDone' : 'border-2 border-muted/40'}`}>
                {d ? <IconCheck size={18} strokeWidth={3} /> : <CircleNo n={nums.get(h.id)} />}
              </span>
              <span className="flex-1 min-w-0">
                <span className="block font-semibold break-words">{h.title}</span>
                {!sched && <span className="block text-xs text-muted">не по расписанию</span>}
              </span>
            </button>
          );
        })}
        {list.length === 0 && <div className="text-muted">В этот день привычек ещё не было.</div>}
      </div>
    </Sheet>
  );
}
