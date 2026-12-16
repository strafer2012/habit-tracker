// Расчёты для карточки привычки. Чистые функции — покрыты тестами (tests/unit/card.test.ts).
// Серии считаются теми же правилами, что и streakCalc (и SQL streak_calc), плюс даты лучшей серии.
import { addDays, addMonths, diffDays, isoDow, monthStart, weekStart, type ISODate } from './dates';
import { isPaused, isScheduled } from './schedule';
import { dailyStates, weeklyStates, type State } from './streaks';
import { habitPeriod } from './stats';
import type { Habit } from './types';

export interface UnitState { date: ISODate; state: State } // день или понедельник недели

export const isWeekly = (h: Habit) => h.schedule_type === 'times_per_week';

/** Состояния по дням (или неделям для «N раз в неделю») с датами */
export function unitStates(h: Habit, done: (d: ISODate) => boolean, today: ISODate): UnitState[] {
  if (isWeekly(h)) {
    const st = weeklyStates(h, done, today);
    return st.map((state, i) => ({ date: addDays(weekStart(h.start_date), i * 7), state }));
  }
  const st = dailyStates(h, done, today);
  return st.map((state, i) => ({ date: addDays(h.start_date, i), state }));
}

export interface Runs { current: number; best: number; bestFrom: ISODate | null; bestTo: ISODate | null }

/** Как streakCalc, но ещё запоминает, когда была лучшая серия */
export function streakRuns(units: UnitState[], soft: boolean, lastPending = true): Runs {
  let n = units.length;
  if (n > 0 && lastPending && units[n - 1].state === 0) n -= 1;
  let run = 0, misses = 0, best = 0;
  let runFrom: ISODate | null = null, bestFrom: ISODate | null = null, bestTo: ISODate | null = null;
  for (let i = 0; i < n; i++) {
    const { state, date } = units[i];
    if (state === -1) continue;
    if (state === 1) {
      if (run === 0) runFrom = date;
      run += 1;
      misses = 0;
      if (run > best) { best = run; bestFrom = runFrom; bestTo = date; }
    } else {
      misses += 1;
      if (!soft || misses >= 2) run = 0;
    }
  }
  return { current: run, best, bestFrom, bestTo };
}

export interface Totals {
  planned: number; done: number; percent: number; misses: number; lastMiss: ISODate | null; dayNo: number;
}

/** Итоги с начала: незавершённый сегодняшний день (неделя) не считается пропуском */
export function totals(h: Habit, units: UnitState[], today: ISODate): Totals {
  let list = units;
  const last = list[list.length - 1];
  if (last && last.state === 0) list = list.slice(0, -1);
  let planned = 0, done = 0, misses = 0;
  let lastMiss: ISODate | null = null;
  for (const u of list) {
    if (u.state === -1) continue;
    planned++;
    if (u.state === 1) done++;
    else { misses++; lastMiss = u.date; }
  }
  return {
    planned, done, misses, lastMiss,
    percent: planned ? Math.round((done / planned) * 100) : -1,
    dayNo: Math.max(0, diffDays(today, h.start_date) + 1),
  };
}

export type Cell = 'done' | 'miss' | 'off' | 'today' | 'none';

/** Сетка «Все дни»: столбцы — недели (Пн…Вс) от начала привычки до сегодня */
export function heatmap(h: Habit, done: (d: ISODate) => boolean, today: ISODate): { week: ISODate; cells: Cell[] }[] {
  const out: { week: ISODate; cells: Cell[] }[] = [];
  if (h.start_date > today) return out;
  for (let ws = weekStart(h.start_date); ws <= today; ws = addDays(ws, 7)) {
    const cells: Cell[] = [];
    for (let i = 0; i < 7; i++) {
      const d = addDays(ws, i);
      if (d < h.start_date || d > today) cells.push('none');
      else if (done(d)) cells.push('done');
      else if (isWeekly(h) || isPaused(h, d) || !isScheduled(h, d)) cells.push('off');
      else cells.push(d === today ? 'today' : 'miss');
    }
    out.push({ week: ws, cells });
  }
  return out;
}

export interface Bar { from: ISODate; percent: number }

/** Выполнение по последним неделям или месяцам (только периоды после начала привычки) */
export function periodBars(h: Habit, done: (d: ISODate) => boolean, today: ISODate, by: 'week' | 'month', n: number): Bar[] {
  const isDone = (_: string, d: ISODate) => done(d);
  // сегодняшний неотмеченный день ещё не пропуск
  const end = isWeekly(h) || done(today) ? today : addDays(today, -1);
  const out: Bar[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const from = by === 'week' ? addDays(weekStart(today), -7 * i) : addMonths(monthStart(today), -i);
    const to = by === 'week' ? addDays(from, 6) : addDays(addMonths(from, 1), -1);
    if (to < h.start_date) continue;
    const a = from < h.start_date ? h.start_date : from;
    const b = to > end ? end : to;
    const p = b < a ? { planned: 0, done: 0 } : habitPeriod(h, isDone, a, b);
    out.push({ from, percent: p.planned ? Math.round((p.done / p.planned) * 100) : -1 });
  }
  return out;
}

export interface DowStat { dow: number; planned: number; done: number; percent: number }

/** По дням недели (для ежедневных и «по дням»): где чаще всего получается и где пропуски */
export function weekdayStats(units: UnitState[]): DowStat[] {
  const list = units[units.length - 1]?.state === 0 ? units.slice(0, -1) : units;
  const acc = Array.from({ length: 7 }, (_, i) => ({ dow: i + 1, planned: 0, done: 0, percent: -1 }));
  for (const u of list) {
    if (u.state === -1) continue;
    const a = acc[isoDow(u.date) - 1];
    a.planned++;
    if (u.state === 1) a.done++;
  }
  for (const a of acc) a.percent = a.planned ? Math.round((a.done / a.planned) * 100) : -1;
  return acc.filter((a) => a.planned > 0);
}

export interface Milestone { days: number; xp: number; status: 'ok' | 'next' | 'todo' }

export function milestones(cfg: [number, number][], achieved: Set<number>, current: number): { list: Milestone[]; left: number | null; next: number | null } {
  let next: number | null = null;
  const list = cfg.map(([days, xp]) => {
    if (achieved.has(days) || current >= days) return { days, xp, status: 'ok' as const };
    if (next === null) { next = days; return { days, xp, status: 'next' as const }; }
    return { days, xp, status: 'todo' as const };
  });
  return { list, next, left: next === null ? null : next - current };
}

