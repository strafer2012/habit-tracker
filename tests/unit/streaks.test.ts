import { describe, expect, it } from 'vitest';
import { addDays } from '../../src/lib/dates';
import { habitStreak, streakCalc, type State } from '../../src/lib/streaks';
import { habitPeriod } from '../../src/lib/stats';
import { isScheduled } from '../../src/lib/schedule';
import type { Habit } from '../../src/lib/types';

const base: Habit = {
  id: 'h', user_id: 'u', title: 'T', category: 'Тело', schedule_type: 'daily', weekdays: [],
  times_per_week: null, start_date: '2026-12-01', archived_at: null, sort_order: 0, note: null,
  pause_from: null, pause_to: null, is_public: false,
};
const H = (p: Partial<Habit>): Habit => ({ ...base, ...p });
const doneSet = (dates: string[]) => { const s = new Set(dates); return (d: string) => s.has(d); };
const range = (from: string, n: number) => Array.from({ length: n }, (_, i) => addDays(from, i));

describe('streakCalc', () => {
  it('считает подряд идущие', () => {
    expect(streakCalc([1, 1, 1], false, false)).toEqual({ current: 3, best: 3 });
  });
  it('пропуск обнуляет в строгом режиме', () => {
    expect(streakCalc([1, 1, 0, 1], false, false)).toEqual({ current: 1, best: 2 });
  });
  it('сегодня без отметки не обнуляет', () => {
    expect(streakCalc([1, 1, 0], false, true)).toEqual({ current: 2, best: 2 });
  });
  it('не в счёт (-1) пропускается', () => {
    expect(streakCalc([1, -1, -1, 1], false, false)).toEqual({ current: 2, best: 2 });
  });
  it('мягкий режим: один пропуск не обрывает', () => {
    expect(streakCalc([1, 1, 0, 1], true, false)).toEqual({ current: 3, best: 3 });
  });
  it('мягкий режим: два пропуска подряд обрывают', () => {
    expect(streakCalc([1, 1, 0, 0, 1], true, false)).toEqual({ current: 1, best: 2 });
  });
  it('мягкий режим: сегодня pending + вчера пропуск — серия жива', () => {
    expect(streakCalc([1, 1, 0, 0], true, true)).toEqual({ current: 2, best: 2 });
  });
  it('пусто', () => {
    expect(streakCalc([] as State[], true, true)).toEqual({ current: 0, best: 0 });
  });
});

describe('habitStreak', () => {
  it('ежедневная: 5 дней подряд, сегодня не отмечено', () => {
    const h = H({});
    const r = habitStreak(h, doneSet(range('2026-12-09', 5)), '2026-12-14', false);
    expect(r.current).toBe(5);
  });
  it('пауза не ломает серию', () => {
    const h = H({ pause_from: '2026-12-05', pause_to: '2026-12-07' });
    const r = habitStreak(h, doneSet([...range('2026-12-01', 4), ...range('2026-12-08', 7)]), '2026-12-14', false);
    expect(r.current).toBe(11);
  });
  it('по дням недели: считаются только запланированные дни', () => {
    // Пн, Ср, Пт. 2026-12-14 — понедельник
    const h = H({ schedule_type: 'weekdays', weekdays: [1, 3, 5] });
    const r = habitStreak(h, doneSet(['2026-12-02', '2026-12-04', '2026-12-07', '2026-12-09', '2026-12-11']), '2026-12-14', false);
    expect(r.current).toBe(5);
    expect(isScheduled(h, '2026-12-12')).toBe(false); // суббота
  });
  it('бокс по субботам: в понедельник не запланирован, в субботу — да', () => {
    const h = H({ schedule_type: 'weekdays', weekdays: [6] });
    expect(isScheduled(h, '2026-12-14')).toBe(false);
    expect(isScheduled(h, '2026-12-19')).toBe(true);
  });
  it('N раз в неделю: серия в неделях', () => {
    const h = H({ schedule_type: 'times_per_week', times_per_week: 2, start_date: '2026-11-23' });
    // неделя 23.11: 2 раза, неделя 30.11: 2 раза, неделя 07.12: 1 раз (провал), текущая 14.12: 0 (идёт)
    const done = doneSet(['2026-11-24', '2026-11-26', '2026-12-01', '2026-12-03', '2026-12-08']);
    const r = habitStreak(h, done, '2026-12-14', false);
    expect(r.unit).toBe('week');
    expect(r.current).toBe(0);
    expect(r.best).toBe(2);
    const soft = habitStreak(h, done, '2026-12-14', true);
    expect(soft.current).toBe(2);
  });
  it('N раз в неделю: процент по неделям', () => {
    const h = H({ schedule_type: 'times_per_week', times_per_week: 2, start_date: '2026-11-23' });
    const isDone = (_: string, d: string) => ['2026-11-24', '2026-11-26', '2026-12-08'].includes(d);
    // недели 23.11 (выполнена), 30.11 (нет), 07.12 (нет), 14.12 (идёт, не считаем)
    expect(habitPeriod(h, isDone, '2026-11-23', '2026-12-14')).toEqual({ planned: 3, done: 1 });
  });
});
