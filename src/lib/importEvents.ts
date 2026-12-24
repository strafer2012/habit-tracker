// Дни рождения из файлов Google: контакты (.vcf, .csv) и календарь (.ics или .zip с ним).
// Всё разбирается на телефоне: файл никуда не отправляется, в базу идут только выбранные события.
import { todayIn } from './dates';
import { maxDay, type EventKind, type YearEvent } from './events';

export type Found = Pick<YearEvent, 'title' | 'kind' | 'month' | 'day' | 'year'>;

const BDAY = /день рождения|дни рождения|birthday|(^|\s)д\.?\s?р\.?(\s|$)/i;
const ANNIV = /годовщин|anniversary/i;

function make(title: string, kind: EventKind, y: number | null, month: number, day: number): Found | null {
  const t = [...title.replace(/\s+/g, ' ').trim()].slice(0, 60).join('').trim();
  if (!t || !(month >= 1 && month <= 12) || !(day >= 1 && day <= maxDay(month))) return null;
  // 1604 — так Apple и Google помечают «год неизвестен»
  const year = y && y >= 1900 && y <= new Date().getFullYear() ? y : null;
  return { title: t, kind, month, day, year };
}

/** 1990-05-12, 19900512, --05-12, --0512, со временем после T */
function parseDate(v: string): [number | null, number, number] | null {
  const m = /^(\d{4}|--)-?(\d{2})-?(\d{2})(?:T.*|\s.*)?$/.exec(v.trim());
  return m ? [m[1] === '--' ? null : Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

/** Строки vCard/iCalendar: перенос, начинающийся с пробела, — продолжение предыдущей строки */
const unfold = (s: string) => s.replace(/\r\n?/g, '\n').replace(/\n[ \t]/g, '').split('\n');
const unescape = (s: string) => s.replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1');
function prop(line: string): { name: string; params: string; value: string } | null {
  const m = /^((?:[^:"]|"[^"]*")*?):(.*)$/.exec(line);
  if (!m) return null;
  const [name, ...params] = m[1].split(';');
  return { name: name.replace(/^.*\./, '').toUpperCase(), params: params.join(';').toUpperCase(), value: m[2] };
}

function decodeQP(s: string): string {
  const bytes: number[] = [];
  for (let i = 0; i < s.length; i++) {
    const hex = s[i] === '=' ? /^[0-9A-F]{2}/i.exec(s.slice(i + 1, i + 3)) : null;
    if (hex) { bytes.push(parseInt(hex[0], 16)); i += 2; } else bytes.push(...new TextEncoder().encode(s[i]));
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
}

export function parseVcf(text: string): Found[] {
  // Android пишет русские имена в quoted-printable; «=» в конце строки — перенос (только в таких полях)
  const src = text.replace(/\r\n?/g, '\n').replace(/^[^:\n]*QUOTED-PRINTABLE[^:\n]*:(?:.*=\n)*.*$/gim, (m) => m.replace(/=\n/g, ''));
  const out: Found[] = [];
  let name = ''; let alt = ''; let dates: [EventKind, string][] = [];
  for (const line of unfold(src)) {
    const p = prop(line);
    if (!p) continue;
    const val = () => unescape(p.params.includes('QUOTED-PRINTABLE') ? decodeQP(p.value) : p.value);
    if (p.name === 'BEGIN') { name = ''; alt = ''; dates = []; }
    else if (p.name === 'FN') name = val();
    else if (p.name === 'N') { const [last = '', first = ''] = val().split(';'); alt = `${first} ${last}`; }
    else if (p.name === 'BDAY') dates.push(['birthday', p.value]);
    else if (p.name === 'ANNIVERSARY') dates.push(['anniversary', p.value]);
    else if (p.name === 'END') {
      for (const [kind, v] of dates) {
        const d = parseDate(v);
        const e = d && make(name.trim() || alt, kind, ...d);
        if (e) out.push(e);
      }
    }
  }
  return out;
}

function csvRows(text: string): string[][] {
  const rows: string[][] = []; let row: string[] = []; let cell = ''; let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell.replace(/\r$/, '')); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell.replace(/\r$/, '')); rows.push(row); }
  return rows;
}

export function parseCsv(text: string): Found[] {
  const [head = [], ...rows] = csvRows(text);
  const h = head.map((x) => x.trim().toLowerCase());
  const bd = h.indexOf('birthday');
  if (bd < 0) return [];
  const at = (r: string[], ...names: string[]) => { const i = h.findIndex((x) => names.includes(x)); return i < 0 ? '' : (r[i] ?? '').trim(); };
  return rows.flatMap((r) => {
    const d = parseDate(r[bd] ?? '');
    const name = at(r, 'name') || [at(r, 'first name', 'given name'), at(r, 'middle name', 'additional name'), at(r, 'last name', 'family name')].filter(Boolean).join(' ');
    const e = d && make(name || at(r, 'nickname'), 'birthday', ...d);
    return e ? [e] : [];
  });
}

/** Из календаря берём то, что повторяется раз в год, и всё с «день рождения» в названии */
export function parseIcs(text: string, tz: string): Found[] {
  const out: Found[] = [];
  let bdayCal = false; let e: Record<string, string> | null = null; let nested = 0;
  for (const line of unfold(text)) {
    const p = prop(line);
    if (!p) continue;
    if (p.name === 'X-WR-CALNAME') bdayCal = BDAY.test(p.value) || /^birthdays$/i.test(p.value.trim());
    else if (p.name === 'BEGIN') { if (p.value === 'VEVENT') { e = {}; nested = 0; } else if (e) nested++; }
    else if (p.name === 'END' && e && p.value !== 'VEVENT') nested--;
    else if (p.name === 'END' && e) {
      const title = unescape(e.SUMMARY ?? '');
      const rule = e.RRULE ?? '';
      const yearly = /FREQ=YEARLY/i.test(rule) && !/INTERVAL=(?!1(;|$))/i.test(rule);
      const until = /UNTIL=(\d{4})(\d{2})(\d{2})/i.exec(rule);
      const ended = !!until && until.slice(1).join('-') < todayIn(tz);
      const isB = bdayCal || BDAY.test(title);
      let v = e.DTSTART ?? '';
      const z = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(v);
      if (z) v = todayIn(tz, new Date(Date.UTC(+z[1], +z[2] - 1, +z[3], +z[4], +z[5], +z[6])));
      const d = parseDate(v);
      if (d && !ended && e.STATUS !== 'CANCELLED' && !e['RECURRENCE-ID'] && (yearly || isB)) {
        // год начала повторов — не год рождения, поэтому не берём его
        const f = make(title, isB ? 'birthday' : ANNIV.test(title) ? 'anniversary' : 'other', null, d[1], d[2]);
        if (f) out.push(f);
      }
      e = null;
    } else if (e && !nested) e[p.name] = p.value;
  }
  return out;
}

/** Файлы из zip-архива (Google Календарь отдаёт архив с .ics) */
async function unzip(buf: ArrayBuffer): Promise<{ name: string; text: string }[]> {
  const v = new DataView(buf);
  let end = buf.byteLength - 22;
  while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error('Архив повреждён');
  const out: { name: string; text: string }[] = [];
  let p = v.getUint32(end + 16, true);
  for (let i = v.getUint16(end + 10, true); i > 0 && v.getUint32(p, true) === 0x02014b50; i--) {
    const method = v.getUint16(p + 10, true); const size = v.getUint32(p + 20, true);
    const n = v.getUint16(p + 28, true); const local = v.getUint32(p + 42, true);
    const name = new TextDecoder().decode(new Uint8Array(buf, p + 46, n));
    p += 46 + n + v.getUint16(p + 30, true) + v.getUint16(p + 32, true);
    if (!/\.(ics|vcf|csv)$/i.test(name)) continue;
    const from = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
    const raw = new Blob([new Uint8Array(buf, from, size)]);
    out.push({ name, text: await (method === 0 ? raw.text() : new Response(raw.stream().pipeThrough(new DecompressionStream('deflate-raw'))).text()) });
  }
  return out;
}

export function parseText(text: string, tz: string): Found[] {
  const t = text.replace(/^\uFEFF/, '');
  if (/^\s*BEGIN:VCALENDAR/i.test(t)) return parseIcs(t, tz);
  if (/^\s*BEGIN:VCARD/i.test(t)) return parseVcf(t);
  return parseCsv(t);
}

const key = (e: Found) => `${e.title.toLowerCase()}|${e.month}|${e.day}`;

/** Прочитать файл; повторы внутри файла и уже добавленные события убираются */
export async function readEventsFile(file: File, have: YearEvent[], tz: string): Promise<{ found: Found[]; skipped: number }> {
  if (file.size > 30 * 1024 * 1024) throw new Error('Файл слишком большой');
  const buf = await file.arrayBuffer();
  const zip = buf.byteLength > 4 && new DataView(buf).getUint32(0, true) === 0x04034b50;
  const texts = zip ? (await unzip(buf)).map((x) => x.text) : [new TextDecoder().decode(buf)];
  return dedupe(texts.flatMap((t) => parseText(t, tz)), have);
}

export function dedupe(all: Found[], have: YearEvent[]): { found: Found[]; skipped: number } {
  const mine = new Set(have.map(key));
  const uniq = new Map<string, Found>();
  for (const e of all) { const k = key(e); if (!uniq.get(k)?.year) uniq.set(k, e); }
  const found = [...uniq.values()].filter((e) => !mine.has(key(e)));
  return { found: found.sort((a, b) => a.month - b.month || a.day - b.day || a.title.localeCompare(b.title)), skipped: uniq.size - found.length };
}
