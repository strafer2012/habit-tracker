import { describe, expect, it } from 'vitest';
import { eventYears, nextEventDate, soonEvents } from '../../src/lib/events';

describe('события раз в год', () => {
  it('ближайшая дата: сегодня, позже в этом году, уже в следующем', () => {
    expect(nextEventDate({ month: 12, day: 24 }, '2026-12-24')).toBe('2026-12-24');
    expect(nextEventDate({ month: 12, day: 28 }, '2026-12-24')).toBe('2026-12-28');
    expect(nextEventDate({ month: 1, day: 3 }, '2026-12-24')).toBe('2027-01-03');
  });
  it('29 февраля', () => {
    expect(nextEventDate({ month: 2, day: 29 }, '2027-01-01')).toBe('2027-02-28');
    expect(nextEventDate({ month: 2, day: 29 }, '2028-01-01')).toBe('2028-02-29');
    expect(nextEventDate({ month: 2, day: 29 }, '2027-03-01')).toBe('2028-02-29');
  });
  it('сколько лет', () => {
    const t = '2026-12-24';
    expect(eventYears({ kind: 'birthday', year: 1966 }, '2026-12-28', t)).toBe('исполнится 60 лет');
    expect(eventYears({ kind: 'birthday', year: 2005 }, t, t)).toBe('исполняется 21 год');
    expect(eventYears({ kind: 'anniversary', year: 2016 }, '2027-01-03', t)).toBe('11 лет');
    expect(eventYears({ kind: 'birthday', year: null }, t, t)).toBeNull();
    expect(eventYears({ kind: 'anniversary', year: 2026 }, t, t)).toBeNull();
  });
  it('«Скоро» — 7 дней вперёд через Новый год, без сегодняшних', () => {
    const ev = [{ month: 1, day: 2 }, { month: 12, day: 27 }, { month: 12, day: 28 }, { month: 1, day: 4 }];
    expect(soonEvents(ev, '2026-12-27', 7).map((x) => x.d)).toEqual(['2026-12-28', '2027-01-02']);
  });
});
