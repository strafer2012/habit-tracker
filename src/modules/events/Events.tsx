// События раз в год на экране «Сегодня»: карточка в сам день, строка в «Скоро», список и форма.
import { useState } from 'react';
import { deleteEvent, saveEvent, today as getToday, useStore } from '../../lib/store';
import { humanDate, type ISODate } from '../../lib/dates';
import { inDays } from '../../lib/schedule';
import { eventIcon, eventYears, KINDS, maxDay, nextEventDate, type EventKind, type YearEvent } from '../../lib/events';
import { IconPlus, IconTrash } from '../../lib/icons';
import { Field, Sheet, toast } from '../../lib/ui';
import { ImportSheet } from './ImportSheet';
import { MONTHS } from './months';
import { AdvanceField, ReminderField } from '../habits/ReminderField';

const MONTHS_SHORT = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
export const shortDate = (d: ISODate) => `${Number(d.slice(8))} ${MONTHS_SHORT[Number(d.slice(5, 7)) - 1]}`;

/** Карточки событий, которые сегодня */
export function EventsToday({ onOpen }: { onOpen: (e: YearEvent) => void }) {
  const s = useStore();
  const today = getToday();
  const list = s.events.filter((e) => nextEventDate(e, today) === today);
  return (
    <>
      {list.map((e) => {
        const years = eventYears(e, today, today);
        return (
          <button key={e.id} onClick={() => onOpen(e)}
            className="w-full text-left rounded-2xl p-4 mb-4 border border-sel/60 bg-sel/15 flex items-center gap-3">
            <span className="text-4xl shrink-0">{eventIcon(e.kind)}</span>
            <span className="min-w-0">
              <span className="block text-lg font-bold leading-tight break-words">{e.title}</span>
              <span className="block text-sm text-soft mt-0.5">сегодня{years && ` · ${years}`}</span>
            </span>
          </button>
        );
      })}
    </>
  );
}

export function EventRow({ e, d, onOpen }: { e: YearEvent; d: ISODate; onOpen: (e: YearEvent) => void }) {
  const today = getToday();
  const sub = eventYears(e, d, today) ?? KINDS.find((k) => k.value === e.kind)!.label.toLowerCase();
  return (
    <button onClick={() => onOpen(e)}
      className="w-full min-h-[56px] flex items-center gap-3 px-4 py-2.5 rounded-2xl border bg-surface border-line text-left">
      <span className="shrink-0 w-8 text-center text-2xl">{eventIcon(e.kind)}</span>
      <span className="flex-1 min-w-0">
        <span className="block font-semibold leading-snug break-words">{e.title}</span>
        <span className="block text-xs text-muted">{sub}</span>
      </span>
      <span className="shrink-0 text-right text-xs leading-tight">
        <span className="block font-bold text-goldink">{shortDate(d)}</span>
        <span className="block text-muted">{d === today ? 'сегодня' : inDays(today, d)}</span>
      </span>
    </button>
  );
}

/** Кнопки под «Скоро»: добавить событие и открыть весь список */
export function EventButtons({ onOpen }: { onOpen: (e: YearEvent | 'new') => void }) {
  const s = useStore();
  const [all, setAll] = useState(false);
  const [imp, setImp] = useState(false);
  const today = getToday();
  const list = s.events.map((e) => ({ e, d: nextEventDate(e, today) })).sort((a, b) => a.d.localeCompare(b.d));
  return (
    <div className="flex gap-2 mb-4">
      <button className="btn-ghost flex-1" onClick={() => onOpen('new')}><IconPlus size={20} /> Событие</button>
      {list.length > 0 && <button className="btn-ghost flex-1" onClick={() => setAll(true)}>Все события ({list.length})</button>}
      <Sheet open={all} onClose={() => setAll(false)} title="События">
        <div className="flex flex-col gap-2">
          {list.map(({ e, d }) => <EventRow key={e.id} e={e} d={d} onOpen={(x) => { setAll(false); onOpen(x); }} />)}
        </div>
        <button className="btn-ghost w-full mt-3" onClick={() => { setAll(false); setImp(true); }}>🎂 Добавить из Google</button>
        <p className="text-xs text-muted mt-3">Повторяются каждый год. Отмечать не нужно, на очки и серию не влияют. Видны только тебе.</p>
      </Sheet>
      {imp && <ImportSheet onClose={() => setImp(false)} />}
    </div>
  );
}

export function EventForm({ event, onClose }: { event: YearEvent | null; onClose: () => void }) {
  const t0 = getToday();
  const [title, setTitle] = useState(event?.title ?? '');
  const [kind, setKind] = useState<EventKind>(event?.kind ?? 'birthday');
  const [month, setMonth] = useState(event?.month ?? Number(t0.slice(5, 7)));
  const [day, setDay] = useState(event?.day ?? Number(t0.slice(8)));
  const [year, setYear] = useState(event?.year ? String(event.year) : '');
  const [remind, setRemind] = useState(event ? !!event.remind_at : true);
  const [at, setAt] = useState(event?.remind_at?.slice(0, 5) ?? '10:00');
  const [before, setBefore] = useState<number | null>(event?.remind_before ?? null);
  const [busy, setBusy] = useState(false);
  const [imp, setImp] = useState(false);

  async function submit() {
    const t = title.trim();
    if (!t) return toast('Напиши название');
    const y = year.trim() ? Number(year) : null;
    const now = Number(t0.slice(0, 4));
    if (y !== null && !(Number.isInteger(y) && y >= 1900 && y <= now)) return toast(`Год — от 1900 до ${now}, или оставь пустым`);
    setBusy(true);
    const ok = await saveEvent({
      id: event?.id, title: t, kind, month, day, year: y,
      remind_at: remind && at ? at : null, remind_before: remind && at ? before : null,
    });
    setBusy(false);
    if (ok) { toast(event ? 'Сохранено' : 'Событие добавлено'); onClose(); }
  }
  async function remove() {
    if (!event || !confirm(`Удалить событие «${event.title}»?`)) return;
    if (await deleteEvent(event.id)) { toast('Событие удалено'); onClose(); }
  }

  if (imp) return <ImportSheet onClose={onClose} />;
  return (
    <Sheet open onClose={onClose} title={event ? 'Изменить событие' : 'Новое событие'}>
      {!event && (
        <button type="button" className="btn-ghost w-full mb-4" onClick={() => setImp(true)}>🎂 Добавить дни рождения из Google</button>
      )}
      <div className="flex flex-wrap gap-2 mb-4" role="group" aria-label="Вид события">
        {KINDS.map((k) => (
          <button key={k.value} type="button" aria-pressed={kind === k.value}
            className={`chip !min-h-[48px] ${kind === k.value ? 'chip-on' : ''}`} onClick={() => setKind(k.value)}>{k.icon}&nbsp;{k.label}</button>
        ))}
      </div>
      <Field label="Название">
        <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={60} autoFocus={!event}
          placeholder={kind === 'birthday' ? 'День рождения мамы' : kind === 'anniversary' ? 'Годовщина свадьбы' : 'Например, день переезда'} />
      </Field>
      <div className="grid grid-cols-[1fr_1.7fr_1.3fr] gap-2">
        <Field label="День">
          <select className="input !px-3" aria-label="День" value={day} onChange={(e) => setDay(Number(e.target.value))}>
            {Array.from({ length: maxDay(month) }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}
          </select>
        </Field>
        <Field label="Месяц">
          <select className="input !px-3" aria-label="Месяц" value={month}
            onChange={(e) => { const m = Number(e.target.value); setMonth(m); setDay((d) => Math.min(d, maxDay(m))); }}>
            {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
          </select>
        </Field>
        <Field label="Год">
          <input className="input !px-3" aria-label="Год" inputMode="numeric" value={year} maxLength={4} placeholder="не важно"
            onChange={(e) => setYear(e.target.value.replace(/\D/g, ''))} />
        </Field>
      </div>
      <p className="text-xs text-muted -mt-2 mb-4">
        Повторяется каждый год. Ближайшее — {humanDate(nextEventDate({ month, day }, t0))}.
        {' '}Укажи год, если хочешь видеть, сколько {kind === 'birthday' ? 'исполняется' : 'лет прошло'}.
      </p>
      <ReminderField on={remind} setOn={setRemind} time={at} setTime={setAt} hint="Придёт пушем на телефон в день события." />
      {remind && <AdvanceField value={before} onChange={setBefore} at={at || '10:00'} />}
      <button className="btn-gold w-full mb-3" disabled={busy} onClick={submit}>{event ? 'Сохранить' : 'Добавить'}</button>
      {event && <button className="btn-danger w-full" onClick={remove}><IconTrash size={20} /> Удалить</button>}
    </Sheet>
  );
}
