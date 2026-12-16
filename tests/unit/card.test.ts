import { describe, expect, it } from 'vitest';
import { addDays, eachDay, type ISODate } from '../../src/lib/dates';
import { heatmap, milestones, periodBars, streakRuns, totals, unitStates, weekdayStats } from '../../src/lib/habitCard';
import { habitStreak } from '../../src/lib/streaks';
import type { Habit } from '../../src/lib/types';

const base: Habit = {
  id: 'h', user_id: 'u', title: 'T', category: 'Тело', schedule_type: 'daily', weekdays: [],
  times_per_week: null, start_date: '2026-11-02', archived_at: null, sort_order: 0, note: null,
  pause_from: null, pause_to: null, is_public: false,
};
const T = '2026-12-16';
// псевдослучайная история
function hist(seed: number, from: ISODate, to: ISODate) {
  const s = new Set<string>();
  let x = seed;
  for (const d of eachDay(from, to)) { x = (x * 1103515245 + 12345) % 2147483648; if (x % 10 < 7) s.add(d); }
  return (d: ISODate) => s.has(d);
}

describe('карточка привычки', () => {
  it('серии совпадают с habitStreak на разных расписаниях и режимах', () => {
    const habits: Habit[] = [
      base,
      { ...base, schedule_type: 'weekdays', weekdays: [1, 3, 5] },
      { ...base, schedule_type: 'times_per_week', times_per_week: 3 },
      { ...base, schedule_type: 'monthdays', month_days: [5, 16, 32] },
      { ...base, pause_from: '2026-11-20', pause_to: '2026-11-25' },
    ];
    for (let seed = 1; seed < 30; seed++) {
      for (const h of habits) {
        const done = hist(seed, h.start_date, T);
        for (const soft of [false, true]) {
          const r = streakRuns(unitStates(h, done, T), soft);
          const e = habitStreak(h, done, T, soft);
          expect([r.current, r.best]).toEqual([e.current, e.best]);
        }
      }
    }
  });
  it('даты лучшей серии', () => {
    const set = new Set(['2026-11-02', '2026-11-03', '2026-11-05', '2026-11-06', '2026-11-07']);
    const r = streakRuns(unitStates(base, (d) => set.has(d), '2026-11-08'), false);
    expect(r).toEqual({ current: 3, best: 3, bestFrom: '2026-11-05', bestTo: '2026-11-07' });
  });
  it('итоги: сегодняшний неотмеченный день не пропуск', () => {
    const set = new Set(['2026-12-14']);
    const t = totals({ ...base, start_date: '2026-12-14' }, unitStates({ ...base, start_date: '2026-12-14' }, (d) => set.has(d), T), T);
    expect(t).toEqual({ planned: 2, done: 1, percent: 50, misses: 1, lastMiss: '2026-12-15', dayNo: 3 });
  });
  it('сетка дней: недели с понедельника, сегодня отдельно', () => {
    const h = { ...base, start_date: '2026-12-09', schedule_type: 'weekdays' as const, weekdays: [1, 3, 5] };
    const set = new Set(['2026-12-09']);
    const w = heatmap(h, (d) => set.has(d), T);
    expect(w.map((x) => x.week)).toEqual(['2026-12-07', '2026-12-14']);
    expect(w[0].cells).toEqual(['none', 'none', 'done', 'off', 'miss', 'off', 'off']);
    expect(w[1].cells).toEqual(['miss', 'off', 'today', 'none', 'none', 'none', 'none']);
  });
  it('столбики по неделям не раньше начала', () => {
    const h = { ...base, start_date: '2026-12-07' };
    const set = new Set([...eachDay('2026-12-07', '2026-12-13')]);
    const b = periodBars(h, (d) => set.has(d), T, 'week', 8);
    expect(b).toEqual([{ from: '2026-12-07', percent: 100 }, { from: '2026-12-14', percent: 0 }]);
    expect(periodBars(h, (d) => set.has(d), T, 'month', 6)).toEqual([{ from: '2026-12-01', percent: 78 }]);
  });
  it('дни недели и рубежи', () => {
    const h = { ...base, start_date: '2026-12-07' };
    const set = new Set([addDays('2026-12-07', 0), addDays('2026-12-07', 7)]);
    const st = weekdayStats(unitStates(h, (d) => set.has(d), T));
    expect(st.find((x) => x.dow === 1)).toEqual({ dow: 1, planned: 2, done: 2, percent: 100 });
    expect(st.find((x) => x.dow === 3)?.planned).toBe(1); // сегодня (среда) не в счёт
    const m = milestones([[7, 50], [21, 150], [50, 300]], new Set([7]), 12);
    expect(m.list.map((x) => x.status)).toEqual(['ok', 'next', 'todo']);
    expect(m.left).toBe(9);
  });
});
