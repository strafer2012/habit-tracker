import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { dedupe, parseText, readEventsFile } from '../../src/lib/importEvents';

const tz = 'Asia/Bangkok';
const short = (t: string) => parseText(t, tz).map((e) => [e.title, e.kind, e.day, e.month, e.year]);
const ICS = (body: string, cal = 'Я') => `BEGIN:VCALENDAR\r\nX-WR-CALNAME:${cal}\r\n${body}\r\nEND:VCALENDAR\r\n`;
const ev = (...l: string[]) => ['BEGIN:VEVENT', ...l, 'END:VEVENT'].join('\r\n');

describe('импорт дней рождения', () => {
  it('vCard: год, без года, 1604, контакт без даты', () => {
    expect(short(`BEGIN:VCARD\r\nFN:Анна\\, сестра\r\nBDAY:19900512\r\nEND:VCARD\r\nBEGIN:VCARD\r\nN:Ли;Олег;;;\r\nBDAY:--07-03\r\nEND:VCARD
BEGIN:VCARD\nFN:Ира\nitem1.BDAY;X-APPLE-OMIT-YEAR=1604:1604-02-29\nEND:VCARD\nBEGIN:VCARD\nFN:Такси\nEND:VCARD`)).toEqual([
      ['Анна, сестра', 'birthday', 12, 5, 1990], ['Олег Ли', 'birthday', 3, 7, null], ['Ира', 'birthday', 29, 2, null]]);
  });
  it('vCard 2.1 с Android: русские имена в quoted-printable с переносом; картинка с «=» не мешает', () => {
    expect(short('BEGIN:VCARD\r\nVERSION:2.1\r\nFN;CHARSET=UTF-8;ENCODING=QUOTED-PRINTABLE:=D0=9C=D0=\r\n=B0=D0=BC=D0=B0\r\nPHOTO;ENCODING=BASE64;JPEG:AAAA=\r\nBDAY:1966-12-28\r\nEND:VCARD'))
      .toEqual([['Мама', 'birthday', 28, 12, 1966]]);
  });
  it('CSV из Google Контактов', () => {
    expect(short('First Name,Middle Name,Last Name,Notes,Birthday\r\nАнна,,Петрова,"a, ""b""\nc",1990-05-12\r\nОлег,,,, --07-03\r\nТакси,,,,\r\n'))
      .toEqual([['Анна Петрова', 'birthday', 12, 5, 1990], ['Олег', 'birthday', 3, 7, null]]);
    expect(short('a,b\n1,2')).toEqual([]);
  });
  it('календарь: только ежегодное и дни рождения, год начала не берётся', () => {
    expect(short(ICS([
      ev('DTSTART;VALUE=DATE:20200512', 'RRULE:FREQ=YEARLY', 'SUMMARY:День рожде', ' ния Анны', 'BEGIN:VALARM', 'SUMMARY:x', 'END:VALARM'),
      ev('DTSTART;VALUE=DATE:20160910', 'RRULE:FREQ=YEARLY;INTERVAL=1', 'SUMMARY:Годовщина'),
      ev('DTSTART;VALUE=DATE:20160101', 'RRULE:FREQ=YEARLY;UNTIL=20180101', 'SUMMARY:Закончилось'),
      ev('DTSTART;TZID=Asia/Bangkok:20260301T100000', 'SUMMARY:Стоматолог'),
      ev('DTSTART:20260704T180000Z', 'SUMMARY:ДР Олега'),
      ev('DTSTART:20260704T180000Z', 'RRULE:FREQ=WEEKLY', 'SUMMARY:Планёрка'),
    ].join('\r\n')))).toEqual([['День рождения Анны', 'birthday', 12, 5, null], ['Годовщина', 'anniversary', 10, 9, null], ['ДР Олега', 'birthday', 5, 7, null]]);
  });
  it('календарь «Дни рождения»: три года подряд — одно событие', () => {
    const t = ICS([2025, 2026, 2027].map((y) => ev(`DTSTART;VALUE=DATE:${y}0512`, 'SUMMARY:Анна')).join('\r\n'), 'Дни рождения');
    expect(dedupe(parseText(t, tz), []).found).toHaveLength(1);
  });
  it('уже добавленные пропускаются', () => {
    const f = parseText('BEGIN:VCARD\nFN:Анна\nBDAY:19900512\nEND:VCARD', tz);
    const have = [{ id: '1', title: 'анна', kind: 'birthday' as const, month: 5, day: 12, year: null, remind_at: null, remind_before: null }];
    expect(dedupe(f, have)).toEqual({ found: [], skipped: 1 });
  });
  it('архив .zip от Google Календаря', async () => {
    const data = Buffer.from(ICS(ev('DTSTART;VALUE=DATE:20200512', 'RRULE:FREQ=YEARLY', 'SUMMARY:ДР Анны')));
    const z = deflateRawSync(data); const name = Buffer.from('я.ics');
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8); local.writeUInt16LE(name.length, 26);
    const cd = Buffer.alloc(46); cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(8, 10); cd.writeUInt32LE(z.length, 20); cd.writeUInt32LE(data.length, 24); cd.writeUInt16LE(name.length, 28);
    const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10); end.writeUInt32LE(cd.length + name.length, 12); end.writeUInt32LE(30 + name.length + z.length, 16);
    const r = await readEventsFile(new File([Buffer.concat([local, name, z, cd, name, end])], 'x.zip'), [], tz);
    expect(r.found.map((e) => e.title)).toEqual(['ДР Анны']);
  });
});
