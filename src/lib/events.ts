// События раз в год: дни рождения, годовщины. Зеркало SQL-функции public.event_on.
import { addDays, diffDays, plural, type ISODate } from './dates';

export type EventKind = 'birthday' | 'anniversary' | 'other';
export interface YearEvent {
  id: string;
  title: string;
  kind: EventKind;
  month: number;
  day: number;
  year: number | null;          // год рождения/свадьбы, если известен
  remind_at: string | null;     // «HH:MM:SS», null — без пушей
  remind_before: number | null; // ещё и заранее: 1 / 3 / 7 дней
}

export const KINDS: { value: EventKind; label: string; icon: string }[] = [
  { value: 'birthday', label: 'День рождения', icon: '🎂' },
  { value: 'anniversary', label: 'Годовщина', icon: '💍' },
  { value: 'other', label: 'Другое', icon: '📌' },
];
export const eventIcon = (k: EventKind) => KINDS.find((x) => x.value === k)?.icon ?? '📌';

/** Сколько дней бывает в месяце (февраль — 29: событие можно завести и на 29 февраля) */
export const maxDay = (month: number) => (month === 2 ? 29 : [4, 6, 9, 11].includes(month) ? 30 : 31);

type MD = Pick<YearEvent, 'month' | 'day'>;
/** Дата события в конкретном году; 29 февраля в невисокосный год — 28 февраля */
export function eventDate(e: MD, year: number): ISODate {
  const last = new Date(Date.UTC(year, e.month, 0)).getUTCDate();
  return `${year}-${String(e.month).padStart(2, '0')}-${String(Math.min(e.day, last)).padStart(2, '0')}`;
}

/** Ближайшая дата события, начиная с from (включая его) */
export function nextEventDate(e: MD, from: ISODate): ISODate {
  const y = Number(from.slice(0, 4));
  const d = eventDate(e, y);
  return d >= from ? d : eventDate(e, y + 1);
}

/** «60 лет», «исполнится 60 лет» — если год известен */
export function eventYears(e: Pick<YearEvent, 'kind' | 'year'>, on: ISODate, today: ISODate): string | null {
  const n = e.year ? Number(on.slice(0, 4)) - e.year : 0;
  if (n <= 0) return null;
  const s = `${n} ${plural(n, 'год', 'года', 'лет')}`;
  return e.kind === 'birthday' ? `${on === today ? 'исполняется' : 'исполнится'} ${s}` : s;
}

/** События на ближайшие days дней после today (без сегодняшних), по дате */
export function soonEvents<T extends MD>(events: T[], today: ISODate, days: number): { e: T; d: ISODate }[] {
  const from = addDays(today, 1);
  return events.map((e) => ({ e, d: nextEventDate(e, from) }))
    .filter(({ d }) => diffDays(d, today) <= days)
    .sort((a, b) => a.d.localeCompare(b.d));
}
