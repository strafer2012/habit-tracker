// Зеркало SQL-функций public.is_scheduled / public.is_paused.
import { isoDow, type ISODate } from './dates';
import type { Habit } from './types';

export function isActiveOn(h: Habit, d: ISODate): boolean {
  return d >= h.start_date && (!h.archived_at || d < h.archived_at);
}

export function isPaused(h: Habit, d: ISODate): boolean {
  return !!h.pause_from && d >= h.pause_from && (!h.pause_to || d <= h.pause_to);
}

/** Запланирована ли привычка на конкретный день (daily / weekdays). */
export function isScheduled(h: Habit, d: ISODate): boolean {
  if (!isActiveOn(h, d) || isPaused(h, d)) return false;
  if (h.schedule_type === 'daily') return true;
  if (h.schedule_type === 'weekdays') return h.weekdays.includes(isoDow(d));
  return false;
}

export function scheduleLabel(h: Pick<Habit, 'schedule_type' | 'weekdays' | 'times_per_week'>): string {
  if (h.schedule_type === 'daily') return 'Каждый день';
  if (h.schedule_type === 'weekdays') {
    const names = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
    return [...h.weekdays].sort().map((d) => names[d - 1]).join(', ');
  }
  return `${h.times_per_week} раз в неделю`;
}
