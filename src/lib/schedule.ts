// Зеркало SQL-функций public.is_scheduled / public.is_paused / public.month_day_match.
import { addDays, daysInMonth, diffDays, isoDow, parse, type ISODate } from './dates';
import type { Habit } from './types';

export const LAST_DAY = 32;

export function isActiveOn(h: Habit, d: ISODate): boolean {
  return d >= h.start_date && (!h.archived_at || d < h.archived_at) && (!h.end_date || d <= h.end_date);
}

export function isPaused(h: Habit, d: ISODate): boolean {
  return !!h.pause_from && d >= h.pause_from && (!h.pause_to || d <= h.pause_to);
}

/** Совпадает ли d с одним из чисел; 32 и «31 в коротком месяце» — последний день */
export function monthDayMatch(days: number[] | undefined, d: ISODate): boolean {
  if (!days?.length) return false;
  const day = parse(d).getUTCDate();
  const dim = daysInMonth(d);
  return days.some((n) => Math.min(n, dim) === day);
}

/** Запланирована ли привычка на конкретный день (daily / weekdays / monthdays). */
export function isScheduled(h: Habit, d: ISODate): boolean {
  if (!isActiveOn(h, d) || isPaused(h, d)) return false;
  if (h.schedule_type === 'daily') return true;
  if (h.schedule_type === 'weekdays') return h.weekdays.includes(isoDow(d));
  if (h.schedule_type === 'monthdays') return monthDayMatch(h.month_days, d);
  return false;
}

/** Последняя из ближайших дат (начиная с start) для каждого числа — конец разовой привычки */
export function oneOffEnd(days: number[], start: ISODate): ISODate {
  let end = start;
  for (const n of days) {
    let d = start;
    for (let i = 0; i < 62 && !monthDayMatch([n], d); i++) d = addDays(d, 1);
    if (d > end) end = d;
  }
  return end;
}

/** Ближайшая запланированная дата после from (не включая) в пределах limit дней */
export function nextOccurrence(h: Habit, from: ISODate, limit: number): ISODate | null {
  for (let i = 1; i <= limit; i++) {
    const d = addDays(from, i);
    if (isScheduled(h, d)) return d;
  }
  return null;
}

/** «завтра», «через 4 дн» */
export function inDays(from: ISODate, d: ISODate): string {
  const n = diffDays(d, from);
  return n === 1 ? 'завтра' : n === 2 ? 'послезавтра' : `через ${n} дн`;
}

export function monthDaysLabel(days: number[]): string {
  const nums = [...days].filter((n) => n !== LAST_DAY).sort((a, b) => a - b);
  const last = days.includes(LAST_DAY);
  if (!nums.length) return last ? 'Последний день месяца' : '';
  return `${nums.join(', ')} числа${last ? ' и последний день' : ''}`;
}

type SchedPick = Pick<Habit, 'schedule_type' | 'weekdays' | 'times_per_week'> & Partial<Pick<Habit, 'month_days' | 'month_repeat'>>;

export function scheduleLabel(h: SchedPick): string {
  if (h.schedule_type === 'daily') return 'Каждый день';
  if (h.schedule_type === 'weekdays') {
    const names = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
    return [...h.weekdays].sort().map((d) => names[d - 1]).join(', ');
  }
  if (h.schedule_type === 'monthdays') {
    return monthDaysLabel(h.month_days ?? []) + (h.month_repeat === false ? ' · разово' : '');
  }
  if (h.schedule_type === 'times_per_week') return `${h.times_per_week} раз в неделю`;
  return 'Обнови приложение, чтобы увидеть расписание';
}

const KNOWN = ['daily', 'weekdays', 'times_per_week', 'monthdays'];
/** Расписание, которого этот код не знает, — значит, приложение устарело */
export const unknownSchedule = (h: Pick<Habit, 'schedule_type'>) => !KNOWN.includes(h.schedule_type);
