// Расчёт серий. Зеркало SQL-функции public.streak_calc (supabase/migrations/…_xp.sql).
// Правила (раздел 7 ТЗ):
//  - серия = подряд идущие запланированные дни с отметкой;
//  - сегодняшний день без отметки серию не обнуляет (lastPending);
//  - дни паузы и дни не по расписанию не считаются (-1);
//  - «мягкая серия»: один пропуск не обрывает, два подряд — обрывают;
//  - «N раз в неделю»: единица счёта — неделя, в которой норма выполнена.
import { addDays, eachDay, isoDow, weekStart, type ISODate } from './dates';
import { isPaused, isScheduled } from './schedule';
import type { Habit } from './types';

/** 1 = сделано, 0 = пропуск, -1 = не в счёт */
export type State = 1 | 0 | -1;

export interface StreakResult {
  current: number;
  best: number;
}

export function streakCalc(states: State[], soft: boolean, lastPending: boolean): StreakResult {
  let n = states.length;
  if (n > 0 && lastPending && states[n - 1] === 0) n -= 1;
  let run = 0;
  let misses = 0;
  let best = 0;
  for (let i = 0; i < n; i++) {
    const s = states[i];
    if (s === -1) continue;
    if (s === 1) {
      run += 1;
      misses = 0;
      if (run > best) best = run;
    } else {
      misses += 1;
      if (!soft || misses >= 2) run = 0;
    }
  }
  return { current: run, best };
}

/** Состояния ежедневной / по-дням-недели привычки по дням от start_date до today */
export function dailyStates(h: Habit, done: (d: ISODate) => boolean, today: ISODate): State[] {
  const out: State[] = [];
  if (h.start_date > today) return out;
  for (const d of eachDay(h.start_date, today)) {
    if (!isScheduled(h, d)) out.push(-1);
    else out.push(done(d) ? 1 : 0);
  }
  return out;
}

/** Состояния привычки «N раз в неделю» по неделям (Пн–Вс) */
export function weeklyStates(h: Habit, done: (d: ISODate) => boolean, today: ISODate): State[] {
  const out: State[] = [];
  if (h.start_date > today) return out;
  const quota = h.times_per_week ?? 1;
  for (let ws = weekStart(h.start_date); ws <= today; ws = addDays(ws, 7)) {
    let count = 0;
    let paused = false;
    for (let i = 0; i < 7; i++) {
      const d = addDays(ws, i);
      if (d > today) break;
      if (d < h.start_date) continue;
      if (h.archived_at && d >= h.archived_at) continue;
      if (isPaused(h, d)) paused = true;
      if (done(d)) count++;
    }
    if (count >= quota) out.push(1);
    else if (paused) out.push(-1);
    else out.push(0);
  }
  return out;
}

export function habitStreak(
  h: Habit,
  done: (d: ISODate) => boolean,
  today: ISODate,
  soft: boolean,
): StreakResult & { unit: 'day' | 'week' } {
  if (h.schedule_type === 'times_per_week') {
    return { ...streakCalc(weeklyStates(h, done, today), soft, true), unit: 'week' };
  }
  return { ...streakCalc(dailyStates(h, done, today), soft, true), unit: 'day' };
}

/** Сколько раз выполнена привычка «N раз в неделю» на неделе, где лежит d */
export function weekCount(_h: Habit, done: (d: ISODate) => boolean, d: ISODate): number {
  const ws = weekStart(d);
  let c = 0;
  for (let i = 0; i < 7; i++) if (done(addDays(ws, i))) c++;
  return c;
}

export { isoDow };
