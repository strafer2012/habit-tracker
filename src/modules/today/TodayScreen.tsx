import { useEffect, useMemo, useRef, useState } from 'react';
import { useStore, toggle, today as getToday, key } from '../../lib/store';
import { addDays, diffDays, humanDate, weekdayName, type ISODate } from '../../lib/dates';
import { inDays, isActiveOn, isPaused, isScheduled, nextOccurrence } from '../../lib/schedule';
import { habitStreak, weekCount } from '../../lib/streaks';
import { IconCheck, IconDown, IconFlame, IconLeft, IconRight } from '../../lib/icons';
import { navigate } from '../../lib/router';
import { Ring } from '../../lib/Ring';
import type { Habit } from '../../lib/types';
import { DayCard } from './DayCard';
import { Tiles, type Tile } from './Tiles';
import { RatingInvite } from './RatingInvite';
import { StarterTemplates } from '../habits/StarterTemplates';
import { CircleNo, groupByCategory, useHabitNumbers } from '../habits/categories';
import { soonEvents, type YearEvent } from '../../lib/events';
import { EventForm, EventRow, EventsToday, shortDate } from '../events/Events';
import { fireConfetti } from './celebrate';

const MAX_BACK = 2; // доотметка вчера и позавчера; старые дни — через календарь

export function TodayScreen() {
  const s = useStore();
  const today = getToday();
  const [date, setDate] = useState<ISODate>(today);
  const day = date > today ? today : date;
  const back = diffDays(today, day);
  const soft = !!s.settings?.soft_streak;
  const doneFn = (id: string) => (d: ISODate) => s.done.has(key(id, d));

  const active = useMemo(() => s.habits.filter((h) => isActiveOn(h, day)), [s.habits, day]);
  const planned = active.filter((h) => isScheduled(h, day));
  const weekly = active.filter((h) => h.schedule_type === 'times_per_week' && !isPaused(h, day));
  // привычки по числам месяца в остальные дни не мешают: они в блоке «Скоро»
  const notToday = active.filter((h) => !planned.includes(h) && !weekly.includes(h)
    && (h.schedule_type !== 'monthdays' || s.done.has(key(h.id, day))));
  const soon = useMemo(() => s.habits
    .filter((h) => h.schedule_type === 'monthdays' && !h.archived_at)
    .map((h) => ({ h, d: nextOccurrence(h, today, 7) }))
    .filter((x): x is { h: Habit; d: ISODate } => !!x.d)
    .sort((a, b) => a.d.localeCompare(b.d)), [s.habits, today]);
  const soonEv = useMemo(() => soonEvents(s.events, today, 7), [s.events, today]);
  const [event, setEvent] = useState<YearEvent | 'new' | null>(null);
  const doneCount = planned.filter((h) => s.done.has(key(h.id, day))).length;

  const streaks = useMemo(() => {
    const m = new Map<string, number>();
    for (const h of s.habits) {
      if (h.archived_at) continue;
      m.set(h.id, habitStreak(h, doneFn(h.id), today, soft).current);
    }
    return m;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.habits, s.done, today, soft]);

  const title = back === 0 ? 'Сегодня' : back === 1 ? 'Вчера' : 'Позавчера';
  const allDone = planned.length > 0 && doneCount === planned.length;

  // Праздник — только в момент, когда отмечена последняя привычка сегодня (не при открытии экрана)
  const prevAllDone = useRef<{ day: ISODate; value: boolean } | null>(null);
  const [party, setParty] = useState(false);
  useEffect(() => {
    const prev = prevAllDone.current;
    prevAllDone.current = { day, value: allDone };
    if (!prev || prev.day !== day || back !== 0) return;
    if (allDone && !prev.value) {
      fireConfetti();
      setParty(true);
    }
  }, [allDone, day, back]);
  useEffect(() => {
    if (!party) return;
    const t = setTimeout(() => setParty(false), 2800);
    return () => clearTimeout(t);
  }, [party]);

  if (s.habits.filter((h) => !h.archived_at).length === 0) {
    return (
      <div className="px-4 pt-2 pb-6 max-w-xl mx-auto">
        <h1 className="h1 mb-1">Сегодня</h1>
        <div className="text-muted mb-6">{humanDate(today)}, {weekdayName(today)}</div>
        <StarterTemplates />
      </div>
    );
  }

  const isDone = (h: Habit) => s.done.has(key(h.id, day));
  const doneIn = (list: Habit[]) => list.filter(isDone).length;
  const groups = groupByCategory(planned);
  const tiles: Tile[] = groups.map(([cat, list]) => ({
    id: cat, title: cat, sub: `${doneIn(list)} из ${list.length}`,
    icon: <Ring size={50} done={doneIn(list)} total={list.length}><b className="tabular-nums">{doneIn(list)}</b></Ring>,
    body: list.map((h) => (
      <HabitRow key={h.id} habit={h} done={isDone(h)} streak={streaks.get(h.id) ?? 0} onTap={() => toggle(h.id, day)} />
    )),
  }));
  if (weekly.length > 0) {
    const count = (h: Habit) => weekCount(h, doneFn(h.id), day);
    const closed = weekly.filter((h) => count(h) >= (h.times_per_week ?? 1)).length;
    tiles.push({
      id: '__weekly', title: 'За неделю', sub: `${closed} из ${weekly.length}`,
      icon: <Ring size={50} done={closed} total={weekly.length}><b className="tabular-nums">{closed}</b></Ring>,
      body: weekly.map((h) => (
        <HabitRow key={h.id} habit={h} done={isDone(h)} streak={streaks.get(h.id) ?? 0} streakUnit="нед"
          extra={`${count(h)} из ${h.times_per_week} за неделю`} onTap={() => toggle(h.id, day)} />
      )),
    });
  }
  const near = [...soon, ...soonEv].sort((a, b) => a.d.localeCompare(b.d));
  if (back === 0 && near.length > 0) {
    tiles.push({
      id: '__soon', title: 'Скоро', // «послезавтра» на узком экране не помещается рядом с названием
      sub: inDays(today, near[0].d).replace('послезавтра', 'через 2 дн'), subGold: true,
      icon: (
        <span className="w-[50px] h-[50px] rounded-full grid place-items-center border-2 border-dashed border-goldink/70 text-lg font-extrabold text-goldink tabular-nums">
          {Number(near[0].d.slice(8))}
        </span>
      ),
      body: (
        <>
          {near.map((x) => ('e' in x
            ? <EventRow key={x.e.id} e={x.e} d={x.d} onOpen={setEvent} />
            : <SoonHabit key={x.h.id} h={x.h} d={x.d} today={today} />))}
          <button className="w-full min-h-[48px] px-4 text-left text-sm font-semibold text-goldink" onClick={() => navigate('habits', 'events')}>Все события →</button>
        </>
      ),
    });
  }

  return (
    <div className="px-4 pt-2 pb-6 max-w-xl mx-auto">
      {party && (
        <div className="fixed inset-0 z-[65] grid place-items-center pointer-events-none px-6" role="status" aria-live="polite">
          <div className="celebrate-pop card px-7 py-6 text-center shadow-2xl border-sel/60">
            <div className="text-5xl mb-2">🔥</div>
            <div className="text-2xl font-extrabold">Красавчик!</div>
            <div className="text-muted mt-1">Всё на сегодня сделано</div>
          </div>
        </div>
      )}
      <div className="flex items-center justify-between gap-2 mb-4">
        <button
          className="w-12 h-12 grid place-items-center rounded-full bg-surface2 disabled:opacity-30"
          onClick={() => setDate(addDays(day, -1))}
          disabled={back >= MAX_BACK}
          aria-label="Предыдущий день"
        ><IconLeft /></button>
        <div className="text-center min-w-0">
          <h1 className="h1">{title}</h1>
          <div className="text-muted">{humanDate(day)}, {weekdayName(day)}</div>
        </div>
        <button
          className="w-12 h-12 grid place-items-center rounded-full bg-surface2 disabled:opacity-30"
          onClick={() => setDate(addDays(day, 1))}
          disabled={back === 0}
          aria-label="Следующий день"
        ><IconRight /></button>
      </div>

      {back === 0 && <EventsToday onOpen={setEvent} />}

      <DayCard parts={groups.map(([id, list]) => ({ id, done: doneIn(list), total: list.length }))} back={back} />

      {back === 0 && <RatingInvite />}

      <Tiles tiles={tiles} />
      {event && <EventForm event={event === 'new' ? null : event} onClose={() => setEvent(null)} />}

      {notToday.length > 0 && (
        <NotToday>
          {notToday.map((h) => (
            <HabitRow key={h.id} habit={h} done={s.done.has(key(h.id, day))} streak={streaks.get(h.id) ?? 0}
              extra={isPaused(h, day) ? 'пауза' : 'не по расписанию'} onTap={() => toggle(h.id, day)} quiet />
          ))}
        </NotToday>
      )}
    </div>
  );
}

/** Привычка «по числам месяца», до которой осталось несколько дней */
function SoonHabit({ h, d, today }: { h: Habit; d: ISODate; today: ISODate }) {
  return (
    <div className="min-h-[56px] flex items-center gap-3 px-4 py-2.5">
      <span className="shrink-0 w-8 h-8 rounded-full grid place-items-center border-2 border-dashed border-muted/40 text-xs font-bold text-muted tabular-nums">
        {Number(d.slice(8))}
      </span>
      <span className="flex-1 min-w-0 font-semibold leading-snug break-words">{h.title}</span>
      <span className="shrink-0 text-right text-xs leading-tight">
        <span className="block font-bold text-goldink">{shortDate(d)}</span>
        <span className="block text-muted">{inDays(today, d)}</span>
      </span>
    </div>
  );
}

/** «Не сегодня»: свёрнутая строка внизу экрана */
function NotToday({ children }: { children: React.ReactNode }) {
  const storageKey = 'collapsed:__not_today';
  const [open, setOpen] = useState(() => localStorage.getItem(storageKey) === '0');
  const flip = () => {
    localStorage.setItem(storageKey, open ? '1' : '0');
    setOpen(!open);
  };
  return (
    <section>
      <button onClick={flip} className="w-full flex items-center justify-between min-h-[48px] px-1 font-semibold text-muted" aria-expanded={open}>
        Не сегодня
        <IconDown size={20} className={`transition ${open ? '' : '-rotate-90'}`} />
      </button>
      {open && <div className="card overflow-hidden divide-y divide-line">{children}</div>}
    </section>
  );
}

function HabitRow({ habit, done, streak, onTap, extra, quiet, streakUnit }: {
  habit: Habit; done: boolean; streak: number; onTap: () => void; extra?: string; quiet?: boolean; streakUnit?: string;
}) {
  const nums = useHabitNumbers();
  return (
    <button
      onClick={onTap}
      aria-pressed={done}
      className={`w-full min-h-[56px] flex items-center gap-3 px-4 py-2.5 text-left transition active:bg-surface2 ${quiet && !done ? 'opacity-70' : ''}`}
    >
      <span className={`shrink-0 w-8 h-8 rounded-full grid place-items-center transition
        ${done ? 'bg-done text-onDone' : 'border-2 border-muted/40'}`}>
        {done ? <IconCheck size={20} strokeWidth={3} /> : <CircleNo n={nums.get(habit.id)} />}
      </span>
      <span className="flex-1 min-w-0">
        <span className={`block font-semibold leading-snug break-words ${done ? 'opacity-85' : ''}`}>{habit.title}</span>
        {extra && <span className="block text-xs text-muted mt-0.5">{extra}</span>}
      </span>
      {streak > 0 && (
        <span className="shrink-0 flex items-center gap-0.5 text-sm font-bold text-goldink tabular-nums" title="Серия подряд">
          <IconFlame size={16} />
          {streak}{streakUnit ? <span className="text-xs font-medium ml-0.5">{streakUnit}</span> : null}
        </span>
      )}
    </button>
  );
}
