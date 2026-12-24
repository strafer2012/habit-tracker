import { useRef, useState } from 'react';
import { addEvents, useStore } from '../../lib/store';
import { plural } from '../../lib/dates';
import { eventIcon } from '../../lib/events';
import { readEventsFile, type Found } from '../../lib/importEvents';
import { IconCheck } from '../../lib/icons';
import { Sheet, toast } from '../../lib/ui';
import { AdvanceField, ReminderField } from '../habits/ReminderField';
import { MONTHS } from './months';

const LIMIT = 200;
const count = (n: number) => `${n} ${plural(n, 'событие', 'события', 'событий')}`;

/** Дни рождения из Google: файл контактов или календаря → список с галочками → события */
export function ImportSheet({ onClose }: { onClose: () => void }) {
  const s = useStore();
  const input = useRef<HTMLInputElement>(null);
  const [found, setFound] = useState<Found[] | null>(null);
  const [off, setOff] = useState<Set<number>>(new Set());
  const [remind, setRemind] = useState(true);
  const [at, setAt] = useState('10:00');
  const [before, setBefore] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const free = LIMIT - s.events.length;
  const picked = found?.filter((_, i) => !off.has(i)) ?? [];

  async function read(file: File) {
    try {
      const { found, skipped } = await readEventsFile(file, s.events, s.settings?.timezone ?? 'Asia/Bangkok');
      if (!found.length) {
        return toast(skipped ? 'Все даты из этого файла уже добавлены' : 'В этом файле нет дней рождения. Попробуй другой способ из списка');
      }
      setOff(new Set());
      setFound(found);
    } catch (e) {
      console.warn(e);
      toast('Не получилось прочитать файл. Нужен файл .vcf, .csv, .ics или .zip');
    }
  }
  async function submit() {
    if (picked.length > free) return toast(`Можно добавить ещё ${free}: всего событий бывает до ${LIMIT}`);
    setBusy(true);
    const ok = await addEvents(picked.map((e) => ({ ...e, remind_at: remind && at ? at : null, remind_before: remind && at ? before : null })));
    setBusy(false);
    if (ok) { toast(`Готово: ${count(picked.length)}`); onClose(); }
  }
  const flip = (i: number) => setOff((o) => { const n = new Set(o); if (!n.delete(i)) n.add(i); return n; });

  return (
    <Sheet open onClose={onClose} title="Дни рождения из Google">
      <input ref={input} type="file" className="hidden" aria-label="Файл с днями рождения"
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void read(f); }} />
      {!found ? (
        <>
          <div className="card p-4 mb-3">
            <div className="font-bold mb-2">📱 Из контактов — проще всего</div>
            <ol className="list-decimal pl-5 text-sm text-soft space-y-1">
              <li>Открой приложение «Контакты» от Google.</li>
              <li>Внизу «Упорядочить» → «Экспорт в файл».</li>
              <li>Сохрани файл .vcf и выбери его здесь.</li>
            </ol>
            <p className="text-xs text-muted mt-2">Если в контакте записан год рождения, будет видно, сколько лет.</p>
          </div>
          <div className="card p-4 mb-4">
            <div className="font-bold mb-2">📅 Из календаря — если даты вписаны в него</div>
            <ol className="list-decimal pl-5 text-sm text-soft space-y-1">
              <li>Открой в браузере calendar.google.com. С телефона включи «Версия для ПК» в меню Chrome ⋮.</li>
              <li>Шестерёнка → «Настройки» → «Импорт и экспорт» → «Экспорт».</li>
              <li>Скачается архив .zip. Распаковывать не нужно, выбери его здесь.</li>
            </ol>
            <p className="text-xs text-muted mt-2">Возьму дни рождения и то, что повторяется каждый год. Остальные встречи не трогаю.</p>
          </div>
          <button className="btn-gold w-full mb-2" onClick={() => input.current?.click()}>Выбрать файл</button>
          <p className="text-xs text-muted">Файл читается прямо на телефоне и никуда не отправляется. Сохранятся только те даты, которые отметишь на следующем шаге.</p>
        </>
      ) : (
        <>
          <div className="flex items-center justify-between gap-2 mb-2">
            <div className="text-muted">Нашлось: {found.length}</div>
            <button className="min-h-[48px] px-2 font-semibold text-goldink"
              onClick={() => setOff(picked.length ? new Set(found.map((_, i) => i)) : new Set())}>{picked.length ? 'Снять все' : 'Выбрать все'}</button>
          </div>
          <div className="flex flex-col gap-2 mb-4">
            {found.map((e, i) => {
              const on = !off.has(i);
              return (
                <button key={i} role="checkbox" aria-checked={on} onClick={() => flip(i)}
                  className={`w-full min-h-[56px] flex items-center gap-3 px-4 py-2 rounded-2xl border text-left ${on ? 'bg-sel/10 border-sel/50' : 'bg-surface border-line'}`}>
                  <span className="text-2xl shrink-0">{eventIcon(e.kind)}</span>
                  <span className="flex-1 min-w-0">
                    <span className="block font-semibold break-words">{e.title}</span>
                    <span className="block text-xs text-muted">{e.day} {MONTHS[e.month - 1]}{e.year && ` ${e.year}`}</span>
                  </span>
                  <span className={`shrink-0 w-7 h-7 rounded-full grid place-items-center ${on ? 'gold-grad text-onGold' : 'border-2 border-muted/50'}`}>{on && <IconCheck size={16} />}</span>
                </button>
              );
            })}
          </div>
          <ReminderField on={remind} setOn={setRemind} time={at} setTime={setAt} hint="Для всех выбранных. Придёт пушем в день события." />
          {remind && <AdvanceField value={before} onChange={setBefore} at={at || '10:00'} />}
          <button className="btn-gold w-full mb-3" disabled={busy || !picked.length} onClick={submit}>Добавить {count(picked.length)}</button>
          <button className="btn-ghost w-full" onClick={() => setFound(null)}>Другой файл</button>
        </>
      )}
    </Sheet>
  );
}
