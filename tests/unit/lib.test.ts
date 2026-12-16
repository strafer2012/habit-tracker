import { describe, expect, it } from 'vitest';
import {
  addDays, addMonths, daysInMonth, diffDays, eachDay, isoDow, monthStart, plural, todayIn, weekStart,
} from '../../src/lib/dates';
import { inDays, isPaused, isScheduled, monthDayMatch, nextOccurrence, oneOffEnd, scheduleLabel } from '../../src/lib/schedule';
import { dayRatio, habitPeriod, weeklySeries } from '../../src/lib/stats';
import { streakCalc, type State } from '../../src/lib/streaks';
import type { Habit } from '../../src/lib/types';
// Общие эталоны с SQL-функциями базы: tests/db/run.mjs проверяет по ним сервер,
// здесь — клиент. Если логика разъедется, упадёт одна из сторон.
import streakCases from '../fixtures/streaks.json';
import scheduleCases from '../fixtures/schedule.json';

const base: Habit = {
  id: 'h', user_id: 'u', title: 'T', category: 'Тело', schedule_type: 'daily', weekdays: [],
  times_per_week: null, start_date: '2026-12-01', archived_at: null, sort_order: 0, note: null,
  pause_from: null, pause_to: null, is_public: false,
};

describe('даты', () => {
  it('сегодня в часовом поясе пользователя', () => {
    const t = new Date('2026-12-14T20:30:00Z');
    expect(todayIn('Asia/Bangkok', t)).toBe('2026-12-15');
    expect(todayIn('Europe/Moscow', t)).toBe('2026-12-14');
    expect(todayIn('Нет/Такого', t)).toBe('2026-12-14');
  });
  it('арифметика дней через границы месяцев и годов', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2028-03-01', -1)).toBe('2028-02-29');
    expect(diffDays('2027-01-01', '2026-12-25')).toBe(7);
    expect([...eachDay('2026-12-30', '2027-01-02')]).toEqual(['2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02']);
  });
  it('недели с понедельника, месяцы', () => {
    expect(isoDow('2026-12-14')).toBe(1);
    expect(isoDow('2026-12-20')).toBe(7);
    expect(weekStart('2026-12-20')).toBe('2026-12-14');
    expect(weekStart('2027-01-01')).toBe('2026-12-28');
    expect(monthStart('2026-12-17')).toBe('2026-12-01');
    expect(addMonths('2026-12-17', 1)).toBe('2027-01-01');
    expect(daysInMonth('2028-02-10')).toBe(29);
    expect(daysInMonth('2027-02-10')).toBe(28);
  });
  it('склонения', () => {
    expect([1, 2, 5, 11, 21, 22, 25].map((n) => plural(n, 'день', 'дня', 'дней')))
      .toEqual(['день', 'дня', 'дней', 'дней', 'день', 'дня', 'дней']);
  });
});

describe('расписание', () => {
  it('совпадает с SQL is_scheduled на эталонных случаях', () => {
    const bad = scheduleCases.filter((c) => isScheduled(c.habit as Habit, c.date) !== c.scheduled);
    expect(bad).toEqual([]);
  });
  it('пауза без даты окончания длится бессрочно', () => {
    const h = { ...base, pause_from: '2026-12-10' };
    expect(isPaused(h, '2026-12-09')).toBe(false);
    expect(isPaused(h, '2027-06-01')).toBe(true);
  });
  it('подписи расписания', () => {
    expect(scheduleLabel(base)).toBe('Каждый день');
    expect(scheduleLabel({ ...base, schedule_type: 'weekdays', weekdays: [6, 1] })).toBe('Пн, Сб');
    expect(scheduleLabel({ ...base, schedule_type: 'times_per_week', times_per_week: 3 })).toBe('3 раз в неделю');
    expect(scheduleLabel({ ...base, schedule_type: 'monthdays', month_days: [25, 5, 16] })).toBe('5, 16, 25 числа');
    expect(scheduleLabel({ ...base, schedule_type: 'monthdays', month_days: [32, 10] })).toBe('10 числа и последний день');
    expect(scheduleLabel({ ...base, schedule_type: 'monthdays', month_days: [32], month_repeat: false })).toBe('Последний день месяца · разово');
  });
});

describe('по числам месяца', () => {
  it('31 и «последний день» в коротких месяцах', () => {
    expect(monthDayMatch([31], '2027-02-28')).toBe(true);
    expect(monthDayMatch([30], '2028-02-29')).toBe(true);
    expect(monthDayMatch([30], '2028-02-28')).toBe(false);
    expect(monthDayMatch([32], '2027-04-30')).toBe(true);
    expect(monthDayMatch([32], '2027-05-30')).toBe(false);
  });
  it('разовая: конец — последняя из ближайших дат', () => {
    expect(oneOffEnd([5, 25], '2026-12-16')).toBe('2027-01-05');
    expect(oneOffEnd([20], '2026-12-16')).toBe('2026-12-20');
    expect(oneOffEnd([16], '2026-12-16')).toBe('2026-12-16');
    const h = { ...base, schedule_type: 'monthdays' as const, month_days: [20], end_date: '2026-12-20' };
    expect(isScheduled(h, '2026-12-20')).toBe(true);
    expect(isScheduled(h, '2027-01-20')).toBe(false);
  });
  it('ближайшая дата для блока «Скоро»', () => {
    const h = { ...base, schedule_type: 'monthdays' as const, month_days: [20, 1] };
    expect(nextOccurrence(h, '2026-12-16', 7)).toBe('2026-12-20');
    expect(nextOccurrence(h, '2026-12-20', 7)).toBeNull();
    expect(nextOccurrence(h, '2026-12-26', 7)).toBe('2027-01-01');
    expect(inDays('2026-12-16', '2026-12-17')).toBe('завтра');
    expect(inDays('2026-12-16', '2026-12-20')).toBe('через 4 дн');
  });
});

describe('серии', () => {
  it('совпадают с SQL streak_calc на эталонных случаях', () => {
    const bad = streakCases.filter((c) => {
      const r = streakCalc(c.states as State[], c.soft, c.lastPending);
      return r.current !== c.current || r.best !== c.best;
    });
    expect(bad).toEqual([]);
  });
});

describe('статистика', () => {
  const done = new Set(['a|2026-12-14', 'b|2026-12-14', 'a|2026-12-15']);
  const isDone = (id: string, d: string) => done.has(`${id}|${d}`);
  const a = { ...base, id: 'a' };
  const b = { ...base, id: 'b', schedule_type: 'weekdays' as const, weekdays: [1] };
  it('день: план и выполнено только по запланированным', () => {
    expect(dayRatio([a, b], isDone, '2026-12-14')).toEqual({ planned: 2, done: 2 });
    expect(dayRatio([a, b], isDone, '2026-12-15')).toEqual({ planned: 1, done: 1 });
    expect(dayRatio([a, b], isDone, '2026-12-16')).toEqual({ planned: 1, done: 0 });
  });
  it('незаконченная неделя «N раз» не считается проваленной', () => {
    const t = { ...base, id: 't', schedule_type: 'times_per_week' as const, times_per_week: 2 };
    const one = (id: string, d: string) => id === 't' && d === '2026-12-14';
    expect(habitPeriod(t, one, '2026-12-14', '2026-12-16')).toEqual({ planned: 0, done: 0 });
    expect(habitPeriod(t, one, '2026-12-07', '2026-12-16')).toEqual({ planned: 1, done: 0 });
  });
  it('недельный ряд: процент и «нет данных»', () => {
    const s = weeklySeries([a], isDone, '2026-11-23', '2026-12-15');
    expect(s.map((p) => p.percent)).toEqual([-1, 0, 0, 100]);
  });
});

describe('сквозные номера привычек', () => {
  it('по группам Тело → Голова → Блог → свои, внутри — по порядку; архив без номера', async () => {
    const { habitNumbers } = await import('../../src/modules/habits/categories');
    const h = (id: string, category: string, sort_order: number, archived_at: string | null = null): Habit =>
      ({ ...base, id, category, sort_order, archived_at });
    const nums = habitNumbers([
      h('read', 'Голова', 0), h('wake', 'Тело', 5), h('yoga', 'Тело', 7), h('post', 'Блог', 1),
      h('old', 'Тело', 6, '2026-12-01'), h('mine', 'Своё', 0), h('push', 'Тело', 6),
    ]);
    expect(Object.fromEntries(nums)).toEqual({ wake: 1, push: 2, yoga: 3, read: 4, post: 5, mine: 6 });
  });
});
