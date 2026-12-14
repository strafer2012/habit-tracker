// Работа с локальными датами в формате 'YYYY-MM-DD' (без часовых сдвигов).
// Все вычисления по дням идут в UTC-полночи, чтобы не ловить переходы времени.

export type ISODate = string;

export function todayIn(timeZone: string, now: Date = new Date()): ISODate {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(now);
    const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
    return `${get('year')}-${get('month')}-${get('day')}`;
  } catch {
    return now.toISOString().slice(0, 10);
  }
}

export function parse(d: ISODate): Date {
  const [y, m, day] = d.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, day));
}

export function fmt(d: Date): ISODate {
  return d.toISOString().slice(0, 10);
}

export function addDays(d: ISODate, n: number): ISODate {
  const x = parse(d);
  x.setUTCDate(x.getUTCDate() + n);
  return fmt(x);
}

export function diffDays(a: ISODate, b: ISODate): number {
  return Math.round((parse(a).getTime() - parse(b).getTime()) / 86400000);
}

/** ISO-день недели: 1 = Пн … 7 = Вс */
export function isoDow(d: ISODate): number {
  const w = parse(d).getUTCDay();
  return w === 0 ? 7 : w;
}

/** Понедельник недели, в которую входит d */
export function weekStart(d: ISODate): ISODate {
  return addDays(d, 1 - isoDow(d));
}

export function monthStart(d: ISODate): ISODate {
  return d.slice(0, 8) + '01';
}

export function addMonths(d: ISODate, n: number): ISODate {
  const x = parse(monthStart(d));
  x.setUTCMonth(x.getUTCMonth() + n);
  return fmt(x);
}

export function daysInMonth(d: ISODate): number {
  const x = parse(monthStart(d));
  return new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 1, 0)).getUTCDate();
}

export function* eachDay(from: ISODate, to: ISODate): Generator<ISODate> {
  for (let d = from; d <= to; d = addDays(d, 1)) yield d;
}

export const WEEKDAYS_SHORT = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
const WEEKDAYS_LONG = ['понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота', 'воскресенье'];
const MONTHS_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
export const MONTHS = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];

export function humanDate(d: ISODate): string {
  const x = parse(d);
  return `${x.getUTCDate()} ${MONTHS_GEN[x.getUTCMonth()]}`;
}

export function weekdayName(d: ISODate): string {
  return WEEKDAYS_LONG[isoDow(d) - 1];
}

export function monthTitle(d: ISODate): string {
  const x = parse(d);
  return `${MONTHS[x.getUTCMonth()]} ${x.getUTCFullYear()}`;
}

/** «1 день», «2 дня», «5 дней» */
export function plural(n: number, one: string, few: string, many: string): string {
  const a = Math.abs(n) % 100;
  const b = a % 10;
  if (a > 10 && a < 20) return many;
  if (b > 1 && b < 5) return few;
  if (b === 1) return one;
  return many;
}
