import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { key, saveHabit, today as getToday, toggle, useStore } from '../../lib/store';
import { supabase } from '../../lib/supabase';
import { navigate } from '../../lib/router';
import { humanDate, parse, plural, WEEKDAYS_SHORT, type ISODate } from '../../lib/dates';
import { scheduleLabel } from '../../lib/schedule';
import { heatmap, isWeekly, milestones, periodBars, streakRuns, totals, unitStates, weekdayStats, type Cell } from '../../lib/habitCard';
import { IconArchive, IconCheck, IconEdit, IconFlame, IconLeft } from '../../lib/icons';
import { Segmented, toast } from '../../lib/ui';
import { CircleNo, useHabitNumbers } from './categories';
import { CopiedFrom } from './CopiedFrom';
import { FillPast } from './FillPast';
import { HabitForm } from './HabitForm';
import { DEFAULT_CFG, loadCfg } from '../xp/PointsHelp';

const MON = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
const MON_NOM = ['Янв', 'Фев', 'Мар', 'Апр', 'Май', 'Июн', 'Июл', 'Авг', 'Сен', 'Окт', 'Ноя', 'Дек'];
const WD_PREP = ['в понедельник', 'во вторник', 'в среду', 'в четверг', 'в пятницу', 'в субботу', 'в воскресенье'];
const short = (d: ISODate) => `${parse(d).getUTCDate()} ${MON[parse(d).getUTCMonth()]}`;
const longDate = (d: ISODate) => `${humanDate(d)} ${d.slice(0, 4)}`;

interface Extra { notes: { date: ISODate; note: string }[]; xp: number; ms: Set<number> }

/** Карточка привычки: история, серии, графики, рубежи и заметки */
export function HabitCard({ id }: { id: string }) {
  const s = useStore();
  const h = s.habits.find((x) => x.id === id);
  const today = getToday();
  const soft = !!s.settings?.soft_streak;
  const nums = useHabitNumbers();
  const [editing, setEditing] = useState(false);
  const [filling, setFilling] = useState(false);
  const [by, setBy] = useState<'week' | 'month'>('week');
  const [extra, setExtra] = useState<Extra | null>(null);
  const [cfg, setCfg] = useState(DEFAULT_CFG);

  useEffect(() => { loadCfg().then(setCfg).catch(() => {}); }, []);
  useEffect(() => {
    let alive = true;
    // после отметки сервер пересчитывает очки — читаем чуть позже
    const t = setTimeout(() => void Promise.all([
      supabase.from('habit_logs').select('date, note').eq('habit_id', id).not('note', 'is', null).neq('note', '')
        .order('date', { ascending: false }).limit(20),
      supabase.from('xp_events').select('kind, points, milestone').eq('habit_id', id),
    ]).then(([n, x]) => {
      if (!alive) return;
      const ev = (x.data ?? []) as { kind: string; points: number; milestone: number | null }[];
      setExtra({
        notes: (n.data ?? []) as Extra['notes'],
        xp: ev.reduce((a, e) => a + e.points, 0),
        ms: new Set(ev.filter((e) => e.kind === 'streak_milestone' && e.milestone).map((e) => e.milestone!)),
      });
    }), extra ? 1500 : 0);
    return () => { alive = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, s.done]);

  const data = useMemo(() => {
    if (!h) return null;
    const done = (d: ISODate) => s.done.has(key(h.id, d));
    const units = unitStates(h, done, today);
    return {
      runs: streakRuns(units, soft),
      tot: totals(h, units, today),
      heat: heatmap(h, done, today),
      bars: periodBars(h, done, today, by, by === 'week' ? 8 : 6),
      dows: isWeekly(h) || h.schedule_type === 'monthdays' ? [] : weekdayStats(units),
    };
  }, [h, s.done, today, soft, by]);

  if (!h || !data) {
    return (
      <div className="px-4 pt-4 max-w-xl mx-auto">
        <BackLink />
        <div className="card p-5 text-muted mt-4">Привычка не найдена.</div>
      </div>
    );
  }

  const weekly = isWeekly(h);
  const unitWord = (n: number) => weekly ? plural(n, 'неделя', 'недели', 'недель')
    : h.schedule_type === 'monthdays' ? plural(n, 'раз', 'раза', 'раз') : plural(n, 'день', 'дня', 'дней');
  const { runs, tot } = data;
  const doneToday = s.done.has(key(h.id, today));
  const ms = weekly ? null : milestones(cfg.milestones, extra?.ms ?? new Set(), runs.current);
  const dowBest = data.dows.length > 1 ? data.dows.reduce((a, b) => (b.percent > a.percent ? b : a)) : null;
  const dowWorst = data.dows.length > 1 ? data.dows.reduce((a, b) => (b.percent < a.percent ? b : a)) : null;
  const meta = [h.category, scheduleLabel(h), h.remind_at && `⏰ ${h.remind_at.slice(0, 5)}`, h.is_public && 'публичная',
    h.archived_at && `в архиве с ${short(h.archived_at)}`].filter(Boolean).join(' · ');

  async function archive() {
    if (!h) return;
    if (h.archived_at) {
      if (await saveHabit({ id: h.id, archived_at: null })) toast('Привычка возвращена');
      return;
    }
    if (!confirm('Убрать привычку в архив? История отметок сохранится.')) return;
    if (await saveHabit({ id: h.id, archived_at: today })) toast('Привычка в архиве');
  }

  return (
    <div className="px-4 pt-2 pb-6 max-w-xl mx-auto w-full">
      <div className="flex items-center justify-between gap-2 mb-3">
        <BackLink />
        <button className="btn-ghost !min-h-[44px] !px-3 text-sm text-goldink" onClick={() => setEditing(true)}>
          <IconEdit size={18} /> Изменить
        </button>
      </div>

      <div className="flex items-center gap-3">
        <span className="shrink-0 w-10 h-10 rounded-full grid place-items-center border-2 border-muted/40"><CircleNo n={nums.get(h.id)} /></span>
        <h1 className="h1 !leading-tight break-words min-w-0">{h.title}</h1>
      </div>
      <div className="text-sm text-muted mt-2">{meta}</div>
      <div className="mt-1 mb-4">
        Начата <b className="text-goldink">{longDate(h.start_date)}</b>
        {tot.dayNo > 0 && !h.archived_at && <> · идёт <b className="text-goldink">{tot.dayNo}-й день</b></>}
      </div>
      {h.copied_from && <CopiedFrom id={h.copied_from} />}

      <div className="grid grid-cols-2 gap-2 mb-3">
        <Kpi value={<span className="text-goldink flex items-center gap-1"><IconFlame size={22} />{runs.current}</span>}
          label={`текущая серия, ${weekly ? 'недель' : h.schedule_type === 'monthdays' ? 'раз' : 'дней'}`} />
        <Kpi value={runs.best} label={runs.best && runs.bestFrom
          ? `лучшая серия · ${runs.bestFrom === runs.bestTo ? short(runs.bestFrom) : `${short(runs.bestFrom)} – ${short(runs.bestTo!)}`}`
          : 'лучшая серия'} />
        <Kpi value={tot.done} label={weekly ? `недель с нормой из ${tot.planned}` : `выполнено раз из ${tot.planned}`} />
        <Kpi value={<span className="text-goldink">{tot.percent < 0 ? '—' : `${tot.percent}%`}</span>} label="выполнение с начала" />
      </div>

      <section className="card p-4 mb-3">
        <div className="flex justify-between items-baseline mb-2">
          <h2 className="font-bold">Все дни</h2>
          <span className="text-xs text-muted">с {humanDate(h.start_date)}</span>
        </div>
        <Heatmap weeks={data.heat} />
        <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-muted mt-2">
          <span><i className="inline-block w-2.5 h-2.5 rounded-sm gold-grad mr-1 align-[-1px]" />сделано</span>
          {!weekly && <span><i className="inline-block w-2.5 h-2.5 rounded-sm bg-danger/35 mr-1 align-[-1px]" />пропуск</span>}
          <span><i className="inline-block w-2.5 h-2.5 rounded-sm bg-surface2 mr-1 align-[-1px]" />{weekly ? 'без отметки' : 'не по расписанию'}</span>
          {!weekly && <span><i className="inline-block w-2.5 h-2.5 rounded-sm border-2 border-gold mr-1 align-[-1px]" />сегодня</span>}
        </div>
        {!weekly && !h.archived_at && <button className="btn-ghost w-full mt-3 text-[15px]" onClick={() => setFilling(true)}>Заполнить прошлое</button>}
        {weekly && <p className="text-xs text-muted mt-2">Норма — {h.times_per_week} раз в неделю.</p>}
      </section>

      <section className="card p-4 mb-3">
        <h2 className="font-bold mb-2">Выполнение</h2>
        <Segmented small value={by} onChange={setBy} options={[{ value: 'week', label: 'Недели' }, { value: 'month', label: 'Месяцы' }]} />
        <div className="flex gap-2 items-end h-36 mt-3" role="list" aria-label="Выполнение по периодам">
          {data.bars.map((b) => (
            <div key={b.from} role="listitem" className="flex-1 min-w-0 h-full flex flex-col items-center">
              <div className="text-[11px] font-bold text-goldink mb-0.5 tabular-nums">{b.percent < 0 ? '—' : `${b.percent}%`}</div>
              <div className="flex-1 w-full rounded-lg bg-surface2 flex items-end overflow-hidden">
                <div className="w-full gold-grad rounded-lg" style={{ height: `${Math.max(0, b.percent)}%` }} />
              </div>
              <div className="text-[10.5px] text-muted mt-1 whitespace-nowrap">
                {by === 'week' ? short(b.from) : MON_NOM[parse(b.from).getUTCMonth()]}
              </div>
            </div>
          ))}
        </div>
      </section>

      {data.dows.length > 1 && dowBest && dowWorst && (
        <section className="card p-4 mb-3">
          <div className="flex justify-between items-baseline mb-2 gap-2">
            <h2 className="font-bold">По дням недели</h2>
            <span className="text-xs text-muted">лучше всего — {WEEKDAYS_SHORT[dowBest.dow - 1]}</span>
          </div>
          {data.dows.map((d) => (
            <div key={d.dow} className="flex items-center gap-2 text-sm my-1.5">
              <span className="w-6 text-muted">{WEEKDAYS_SHORT[d.dow - 1]}</span>
              <div className="flex-1 h-2 rounded bg-surface2 overflow-hidden">
                <div className={`h-full rounded ${d === dowBest ? 'gold-grad' : d === dowWorst && dowWorst.percent < dowBest.percent ? 'bg-danger/60' : 'bg-sel/35'}`}
                  style={{ width: `${d.percent}%` }} />
              </div>
              <b className="w-10 text-right tabular-nums">{d.percent}%</b>
            </div>
          ))}
          {dowWorst.percent < dowBest.percent && dowWorst.percent < 100 && (
            <p className="text-xs text-muted mt-2">Чаще всего пропускаешь {WD_PREP[dowWorst.dow - 1]} ({dowWorst.percent}%).</p>
          )}
        </section>
      )}

      {ms && ms.list.length > 0 && (
        <section className="card p-4 mb-3">
          <div className="flex justify-between items-baseline mb-3 gap-2">
            <h2 className="font-bold">Рубежи серии</h2>
            {ms.next !== null && ms.left !== null && (
              <span className="text-xs text-muted text-right">до {ms.next} — ещё {ms.left} {unitWord(ms.left)}</span>
            )}
          </div>
          <div className="flex justify-between">
            {ms.list.map((m) => (
              <div key={m.days} className="text-center text-[11px] text-muted">
                <span className={`mx-auto mb-1 w-11 h-11 rounded-full grid place-items-center font-extrabold text-sm
                  ${m.status === 'ok' ? 'gold-grad text-onGold' : m.status === 'next' ? 'border-2 border-gold text-goldink' : 'border-2 border-line text-muted'}`}>
                  {m.days}
                </span>
                +{m.xp} XP
              </div>
            ))}
          </div>
          {ms.next !== null && (
            <div className="h-1.5 rounded-full bg-surface2 overflow-hidden mt-3">
              <div className="h-full gold-grad" style={{ width: `${Math.min(100, (runs.current / ms.next) * 100)}%` }} />
            </div>
          )}
        </section>
      )}

      {!!extra?.notes.length && (
        <section className="card p-4 mb-3">
          <h2 className="font-bold mb-1">Заметки</h2>
          {extra.notes.map((n) => (
            <div key={n.date} className="py-2 border-t border-line first-of-type:border-0 text-sm">
              <div className="text-xs text-muted">{humanDate(n.date)}</div>
              <div className="break-words whitespace-pre-line">{n.note}</div>
            </div>
          ))}
        </section>
      )}

      <section className="card p-4 mb-4">
        <h2 className="font-bold mb-1">Итоги</h2>
        <div className="py-2 border-t border-line text-sm">
          <div className="text-xs text-muted">{weekly ? 'Недель без нормы' : 'Пропусков всего'}</div>
          {tot.misses ? `${tot.misses} ${unitWord(tot.misses)}${tot.lastMiss ? ` · последний ${humanDate(tot.lastMiss)}` : ''}` : 'Ни одного 💪'}
        </div>
        {h.note && (
          <div className="py-2 border-t border-line text-sm">
            <div className="text-xs text-muted">Заметка к привычке</div>
            <div className="break-words whitespace-pre-line">{h.note}</div>
          </div>
        )}
        <div className="py-2 border-t border-line text-sm">
          <div className="text-xs text-muted">Очков принесла</div>
          {extra ? `${extra.xp.toLocaleString('ru-RU')} XP${extra.ms.size ? ` · ${extra.ms.size} ${plural(extra.ms.size, 'рубеж', 'рубежа', 'рубежей')}` : ''}` : '…'}
        </div>
      </section>

      <div className="flex gap-2">
        <button className="btn-ghost flex-1 !px-2 whitespace-nowrap text-[15px]" onClick={archive}>
          <IconArchive size={20} /> {h.archived_at ? 'Вернуть' : 'В архив'}
        </button>
        {!h.archived_at && (
          <button className={`${doneToday ? 'btn-ghost' : 'btn-gold'} flex-1 !px-2 whitespace-nowrap text-[15px]`} aria-pressed={doneToday} onClick={() => toggle(h.id, today)}>
            {doneToday ? <><IconCheck size={20} /> Сделано</> : 'Отметить сегодня'}
          </button>
        )}
      </div>

      {filling && <FillPast habit={h} onClose={() => setFilling(false)} />}
      {editing && <HabitForm habit={h} onClose={() => setEditing(false)} defaultStart={today} />}
    </div>
  );
}

function BackLink() {
  return (
    <button className="flex items-center gap-1 text-muted font-semibold min-h-[44px] -ml-1"
      onClick={() => (history.length > 1 ? history.back() : navigate('habits'))}>
      <IconLeft size={20} /> Назад
    </button>
  );
}

function Kpi({ value, label }: { value: ReactNode; label: string }) {
  return (
    <div className="card px-3.5 py-3">
      <div className="text-2xl font-extrabold tabular-nums leading-tight">{value}</div>
      <div className="text-xs text-muted mt-0.5 leading-snug">{label}</div>
    </div>
  );
}

const CELL: Record<Cell, string> = {
  done: 'gold-grad', miss: 'bg-danger/35', off: 'bg-surface2', today: 'border-2 border-gold', none: '',
};

/** Сетка дней: длинная история прокручивается внутри карточки, видна последняя часть */
function Heatmap({ weeks }: { weeks: { week: ISODate; cells: Cell[] }[] }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (ref.current) ref.current.scrollLeft = ref.current.scrollWidth; }, [weeks.length]);
  return (
    <div ref={ref} className="overflow-x-auto -mx-1 px-1 pb-1">
      <div className="inline-flex flex-col gap-1">
        <div className="flex gap-[3px] h-3.5 text-[10px] text-muted leading-none">
          {weeks.map((w, i) => {
            const m = parse(w.week).getUTCMonth();
            const prev = i > 0 ? parse(weeks[i - 1].week).getUTCMonth() : -1;
            return <span key={w.week} className="w-3 shrink-0 overflow-visible whitespace-nowrap">{m !== prev && i + 1 < weeks.length && parse(weeks[i + 1].week).getUTCMonth() === m ? MON[m] : ''}</span>;
          })}
        </div>
        <div className="flex gap-[3px]" role="img" aria-label="Все дни привычки">
          {weeks.map((w) => (
            <div key={w.week} className="flex flex-col gap-[3px]">
              {w.cells.map((c, i) => <i key={i} className={`block w-3 h-3 rounded-[3px] ${CELL[c]}`} />)}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
