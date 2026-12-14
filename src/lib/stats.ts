// Статистика за период. Чистые функции — покрыты тестами.
import { addDays, eachDay, weekStart, type ISODate } from './dates';
import { isScheduled } from './schedule';
import { habitStreak } from './streaks';
import type { Habit } from './types';

export type DoneFn = (habitId: string, d: ISODate) => boolean;

export interface HabitStat {
  habit: Habit;
  planned: number;      // дней (или недель для N раз в неделю)
  done: number;
  percent: number;      // 0..100, -1 если планировать было нечего
  current: number;
  best: number;
  unit: 'day' | 'week';
  total: number;        // всего отметок за всё время
}

export interface DayRatio {
  planned: number;
  done: number;
}

export function dayRatio(habits: Habit[], isDone: DoneFn, d: ISODate): DayRatio {
  let planned = 0;
  let done = 0;
  for (const h of habits) {
    if (!isScheduled(h, d)) continue;
    planned++;
    if (isDone(h.id, d)) done++;
  }
  return { planned, done };
}

/** Выполнение одной привычки за период [from, to] (to не позже today) */
export function habitPeriod(h: Habit, isDone: DoneFn, from: ISODate, to: ISODate): { planned: number; done: number } {
  let planned = 0;
  let done = 0;
  if (h.schedule_type === 'times_per_week') {
    const quota = h.times_per_week ?? 1;
    for (let ws = weekStart(from); ws <= to; ws = addDays(ws, 7)) {
      const we = addDays(ws, 6);
      let active = false;
      let c = 0;
      for (const d of eachDay(ws, we)) {
        if (d >= h.start_date && (!h.archived_at || d < h.archived_at)) active = true;
        if (isDone(h.id, d)) c++;
      }
      if (!active) continue;
      const finished = we <= to;
      if (c >= quota) { planned++; done++; }
      else if (finished) planned++;
    }
    return { planned, done };
  }
  for (const d of eachDay(from, to)) {
    if (!isScheduled(h, d)) continue;
    planned++;
    if (isDone(h.id, d)) done++;
  }
  return { planned, done };
}

export function habitStats(
  habits: Habit[], isDone: DoneFn, doneDates: Map<string, ISODate[]>,
  from: ISODate, to: ISODate, today: ISODate, soft: boolean,
): HabitStat[] {
  return habits.map((h) => {
    const p = habitPeriod(h, isDone, from, to);
    const s = habitStreak(h, (d) => isDone(h.id, d), today, soft);
    return {
      habit: h,
      planned: p.planned,
      done: p.done,
      percent: p.planned ? Math.round((p.done / p.planned) * 100) : -1,
      current: s.current,
      best: s.best,
      unit: s.unit,
      total: doneDates.get(h.id)?.length ?? 0,
    };
  });
}

export interface WeekPoint {
  week: ISODate;
  percent: number; // -1 нет данных
}

/** Процент выполнения (daily + weekdays) по неделям периода */
export function weeklySeries(habits: Habit[], isDone: DoneFn, from: ISODate, to: ISODate): WeekPoint[] {
  const out: WeekPoint[] = [];
  for (let ws = weekStart(from); ws <= to; ws = addDays(ws, 7)) {
    let planned = 0;
    let done = 0;
    for (const d of eachDay(ws < from ? from : ws, addDays(ws, 6) > to ? to : addDays(ws, 6))) {
      const r = dayRatio(habits, isDone, d);
      planned += r.planned;
      done += r.done;
    }
    out.push({ week: ws, percent: planned ? Math.round((done / planned) * 100) : -1 });
  }
  return out;
}
