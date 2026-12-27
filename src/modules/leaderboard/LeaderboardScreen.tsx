import { useEffect, useState } from 'react';
import { supabase, errText } from '../../lib/supabase';
import { useStore, updateProfile, updateSettings, copyHabit } from '../../lib/store';
import { Avatar, Screen, Segmented, Sheet, toast } from '../../lib/ui';
import { IconCheck, IconFlame, IconLeft, IconRight } from '../../lib/icons';
import { scheduleLabel } from '../../lib/schedule';
import { plural } from '../../lib/dates';
import type { ScheduleType } from '../../lib/types';
import { allCategories } from '../habits/categories';
import { CategoryPicker, ScheduleFields } from '../habits/HabitFields';
import { applyLite, person, usePeopleVersion } from '../../lib/people';

type Period = 'week' | 'month' | 'all';
type Metric = 'xp' | 'percent' | 'current' | 'best' | 'perfect';
interface Row { rank: number; user_id: string; nickname: string; avatar_v: string | null; level: number | null; value: number; is_me: boolean; today_done?: number; today_planned?: number; plan_done?: number; plan_total?: number }

const TOP = 30;
const UNITS: Record<Metric, string> = { xp: 'XP', percent: '%', current: 'дн', best: 'дн', perfect: 'дн' };

export function LeaderboardScreen() {
  usePeopleVersion();
  const s = useStore();
  const [period, setPeriod] = useState<Period>('week');
  const [metric, setMetric] = useState<Metric>('xp');
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<Row | null>(null);
  const streak = metric === 'current' || metric === 'best';

  useEffect(() => {
    let alive = true;
    setRows(null);
    supabase.rpc('leaderboard', { period, metric }).then(({ data, error }) => {
      if (!alive) return;
      if (error) setError(errText(error));
      else { setError(null); setRows(data as Row[]); void applyLite(data as Row[]); }
    });
    return () => { alive = false; };
  }, [period, metric, s.summary?.xp_total]);

  const top = rows?.slice(0, TOP) ?? [];
  const me = rows?.find((r) => r.is_me);
  const meBelow = me && !top.includes(me);

  return (
    <Screen title="Рейтинг">
      {!s.profile?.show_in_leaderboard && (
        <div className="card p-4 mb-4 flex items-center justify-between gap-3">
          <div className="text-sm text-muted">Другие тебя не видят. Ты видишь своё место только сам.</div>
          <button className="btn-gold !min-h-[40px] !px-3 text-sm shrink-0" onClick={() => { void updateProfile({ show_in_leaderboard: true }); void updateSettings({ rating_asked: true }); }}>Участвовать</button>
        </div>
      )}
      <div className="flex flex-col gap-2 mb-4">
        <Segmented<Metric> small value={streak ? 'current' : metric} onChange={setMetric} options={[
          { value: 'xp', label: 'Очки' }, { value: 'percent', label: '% плана' },
          { value: 'current', label: 'Серия' }, { value: 'perfect', label: 'Идеальные' },
        ]} />
        {!streak ? (
          <Segmented small value={period} onChange={setPeriod} options={[
            { value: 'week', label: metric === 'percent' ? '7 дней' : 'Неделя' },
            { value: 'month', label: metric === 'percent' ? '30 дней' : 'Месяц' }, { value: 'all', label: 'Всё время' },
          ]} />
        ) : (
          <Segmented<Metric> small value={metric} onChange={setMetric} options={[
            { value: 'current', label: 'Сейчас' }, { value: 'best', label: 'Рекорд' },
          ]} />
        )}
        {streak && (
          <div className="text-xs text-muted px-1">Идеальные дни подряд: выполнено всё запланированное. Считаются дни, отмеченные вовремя — в тот же день или в ближайшие два.</div>
        )}
        {metric === 'percent' && (
          <div className="text-xs text-muted px-1">Сделано от запланированного, считаются отметки вовремя. Сегодня не считается, пока день не закончился. При равном проценте выше тот, у кого больше отметок.</div>
        )}
      </div>

      {error && <div className="text-danger">{error}</div>}
      {!rows && !error && <div className="text-muted">Загрузка…</div>}
      {rows && rows.length === 0 && <div className="text-muted">Пока никого нет.</div>}

      <div className="flex flex-col gap-2">
        {top.map((r) => <LbRow key={r.user_id} r={r} unit={UNITS[metric]} onOpen={() => setOpen(r)} />)}
        {meBelow && (
          <>
            <div className="text-center text-muted">···</div>
            <LbRow r={me!} unit={UNITS[metric]} onOpen={() => setOpen(me!)} />
          </>
        )}
      </div>
      <p className="text-xs text-muted mt-4">Видны только ник, уровень, очки, серии, процент плана и сколько сделано за сегодня. Названия привычек скрыты, если ты сам не сделал привычку публичной.</p>

      {open && <PublicCard row={open} onClose={() => setOpen(null)} />}
    </Screen>
  );
}

/** Аватар в кольце прогресса за сегодня; без запланированных привычек кольца нет */
function TodayRing({ r }: { r: Row }) {
  const planned = r.today_planned ?? 0;
  const p = planned ? Math.min(1, (r.today_done ?? 0) / planned) : 0;
  const len = 2 * Math.PI * 22;
  return (
    <span className="relative w-12 h-12 grid place-items-center shrink-0">
      {planned > 0 && (
        <svg className="absolute inset-0 -rotate-90" viewBox="0 0 48 48" fill="none" strokeWidth="3.5" aria-hidden="true">
          <circle cx="24" cy="24" r="22" className="stroke-line" />
          {p > 0 && <circle cx="24" cy="24" r="22" className={p >= 1 ? 'stroke-done' : 'stroke-gold'}
            strokeLinecap="round" strokeDasharray={`${len * p} ${len}`} />}
        </svg>
      )}
      <Avatar value={person(r.user_id)?.avatar} size={38} />
    </span>
  );
}

function LbRow({ r, unit, onOpen }: { r: Row; unit: string; onOpen: () => void }) {
  const none = unit === '%' && !r.plan_total;
  const medal = none ? '·' : r.rank === 1 ? '🥇' : r.rank === 2 ? '🥈' : r.rank === 3 ? '🥉' : null;
  const all = !!r.today_planned && r.today_done! >= r.today_planned;
  return (
    <button onClick={onOpen}
      className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-2xl border text-left min-h-[60px]
        ${r.is_me ? 'bg-sel/10 border-sel/50' : 'bg-surface border-line'}`}>
      <span className="w-8 text-center font-bold tabular-nums text-muted shrink-0">{medal ?? r.rank}</span>
      <TodayRing r={r} />
      <span className="flex-1 min-w-0">
        <span className="block font-semibold truncate">{r.nickname}{r.is_me && <span className="text-goldink"> · ты</span>}</span>
        {r.level != null && <span className="block text-xs text-muted">{(unit !== '%' || !r.today_planned) && `уровень ${r.level}`}{!!r.today_planned && <>
          {unit !== '%' && ' · '}<span className={`whitespace-nowrap ${all ? 'text-done font-semibold' : ''}`}>сегодня {r.today_done} из {r.today_planned}</span></>}</span>}
      </span>
      {unit === '%' ? (
        <span className="shrink-0 text-right tabular-nums">
          <span className="block font-extrabold">{r.plan_total ? `${r.value}%` : '—'}</span>
          <span className="block text-xs text-muted whitespace-nowrap">{r.plan_total ? `${r.plan_done} из ${r.plan_total}` : 'нет плана'}</span>
        </span>
      ) : <span className="shrink-0 font-extrabold tabular-nums">{r.value}<span className="text-xs text-muted font-semibold ml-1">{unit}</span></span>}
    </button>
  );
}

interface PubHabit {
  id: string; title: string; category: string; schedule_type: ScheduleType; weekdays: number[];
  times_per_week: number | null; month_days?: number[]; current_streak: number; best_streak: number;
}

const norm = (t: string) => t.trim().toLowerCase();
const unit = (h: PubHabit) => (h.schedule_type === 'times_per_week' ? 'нед' : h.schedule_type === 'monthdays' ? 'раз' : 'дн');

function PublicCard({ row, onClose }: { row: Row; onClose: () => void }) {
  const s = useStore();
  const [habits, setHabits] = useState<PubHabit[] | null>(null);
  const [pick, setPick] = useState<PubHabit | null>(null);
  useEffect(() => {
    supabase.rpc('public_habits', { uid: row.user_id }).then(({ data }) => setHabits((data as PubHabit[]) ?? []));
  }, [row.user_id]);
  const mine = new Set(s.habits.filter((h) => !h.archived_at).map((h) => norm(h.title)));
  const canTake = !row.is_me;

  if (pick) return <TakeHabit habit={pick} author={row.nickname} onBack={() => setPick(null)} onClose={onClose} />;
  return (
    <Sheet open onClose={onClose} title={row.nickname}>
      <div className="flex items-center gap-4 mb-5">
        <Avatar value={person(row.user_id)?.avatar} size={64} />
        <div>
          <div className="text-muted">место {row.rank}</div>
          {row.level != null && <div className="font-bold">уровень {row.level}</div>}
        </div>
      </div>
      <div className="font-bold mb-1">Публичные привычки</div>
      {canTake && !!habits?.length && <p className="text-xs text-muted mb-3">Нажми на привычку, чтобы взять её себе.</p>}
      {habits === null && <div className="text-muted">Загрузка…</div>}
      {habits?.length === 0 && <div className="text-muted">Нет публичных привычек.</div>}
      <div className="flex flex-col gap-2">
        {habits?.map((h) => {
          const have = canTake && mine.has(norm(h.title));
          const inner = (
            <>
              <span className="min-w-0 flex-1">
                <span className="block break-words font-semibold">{h.title}</span>
                <span className="block text-xs text-muted mt-0.5">{h.category} · {scheduleLabel(h)}</span>
              </span>
              <span className="shrink-0 flex items-center gap-1 font-bold text-goldink">
                <IconFlame size={16} />{h.current_streak}<span className="text-muted text-xs font-normal">/ {h.best_streak} {unit(h)}</span>
              </span>
              {canTake && (have
                ? <span className="shrink-0 text-xs font-semibold text-muted flex items-center gap-1"><IconCheck size={14} />у тебя</span>
                : <IconRight size={18} className="shrink-0 text-muted" />)}
            </>
          );
          return canTake && !have
            ? <button key={h.id} className="card px-4 py-3 flex items-center gap-3 text-left w-full active:scale-[0.99] transition" onClick={() => setPick(h)}>{inner}</button>
            : <div key={h.id} className="card px-4 py-3 flex items-center gap-3">{inner}</div>;
        })}
      </div>
    </Sheet>
  );
}

/** Окно «Взять себе»: название, серия автора, группа и расписание под себя */
function TakeHabit({ habit, author, onBack, onClose }: { habit: PubHabit; author: string; onBack: () => void; onClose: () => void }) {
  const s = useStore();
  const [category, setCategory] = useState(habit.category);
  const [newCat, setNewCat] = useState('');
  const [type, setType] = useState<ScheduleType>(habit.schedule_type === 'times_per_week' ? 'daily' : habit.schedule_type);
  const [weekdays, setWeekdays] = useState<number[]>(habit.weekdays?.length ? habit.weekdays : [1, 3, 5]);
  const [times, setTimes] = useState(habit.times_per_week ?? 3);
  const [monthDays, setMonthDays] = useState<number[]>(habit.month_days?.length ? habit.month_days : [1]);
  const [busy, setBusy] = useState(false);
  const cats = [...new Set([...allCategories(s.habits), habit.category])];

  async function take() {
    if (type === 'weekdays' && weekdays.length === 0) return toast('Выбери хотя бы один день недели');
    if (type === 'monthdays' && monthDays.length === 0) return toast('Выбери хотя бы одно число месяца');
    const cat = (newCat.trim() || category).slice(0, 30);
    setBusy(true);
    const h = await copyHabit(habit.id, { category: cat, schedule_type: type, weekdays, times_per_week: times, month_days: monthDays });
    setBusy(false);
    if (h) { toast(`«${h.title}» теперь у тебя — в группе «${h.category}»`); onBack(); }
  }

  return (
    <Sheet open onClose={onClose} title={
      <button className="flex items-center gap-1 -ml-1 text-muted text-base font-semibold" onClick={onBack} aria-label="Назад к участнику">
        <IconLeft size={20} />{author}
      </button>
    }>
      <div className="text-sm text-muted">Привычка участника <b className="text-ink">{author}</b></div>
      <h3 className="text-2xl font-extrabold leading-tight mt-1 mb-1.5 break-words">{habit.title}</h3>
      <div className="flex items-center gap-1 font-bold text-goldink mb-5">
        <IconFlame size={18} />
        {habit.current_streak > 0
          ? <>Серия автора: {habit.current_streak} {habit.schedule_type === 'times_per_week' ? plural(habit.current_streak, 'неделя', 'недели', 'недель') : habit.schedule_type === 'monthdays' ? plural(habit.current_streak, 'раз', 'раза', 'раз') : plural(habit.current_streak, 'день', 'дня', 'дней')} подряд</>
          : <>Серия автора только начинается</>}
      </div>
      <CategoryPicker cats={cats} category={category} setCategory={setCategory} newCat={newCat} setNewCat={setNewCat} />
      <ScheduleFields type={type} setType={setType} weekdays={weekdays} setWeekdays={setWeekdays} times={times} setTimes={setTimes}
        monthDays={monthDays} setMonthDays={setMonthDays} />
      <p className="text-xs text-muted mb-4">Серия начнётся с сегодняшнего дня. Заметки автора не переносятся, а {author} получит уведомление, что ты взял(а) привычку.</p>
      <button className="btn-gold w-full mb-3" disabled={busy} onClick={take}>Взять себе</button>
      <button className="btn-ghost w-full" onClick={onBack}>Отмена</button>
    </Sheet>
  );
}

