import { useEffect, useState, type ReactNode } from 'react';
import { supabase } from '../../lib/supabase';
import { useStore } from '../../lib/store';
import { Sheet } from '../../lib/ui';
import { plural } from '../../lib/dates';

// «Как набираются очки». Цифры читаем из xp_config (админ может их менять),
// пока не загрузились — показываем значения по умолчанию из миграции.
export interface Cfg {
  habit: number; perfect: number; base: number; backfill: number; maxPerDay: number;
  milestones: [number, number][]; perfectWeek: number;
}
export const DEFAULT_CFG: Cfg = {
  habit: 10, perfect: 30, base: 100, backfill: 2, maxPerDay: 30,
  milestones: [[7, 50], [21, 150], [50, 300], [100, 600]], perfectWeek: 100,
};
let cached: Cfg | null = null;
/** Настройки очков (кешируются на сессию) */
export async function loadCfg(): Promise<Cfg> {
  if (!cached) cached = await fetchCfg();
  return cached;
}

async function fetchCfg(): Promise<Cfg> {
  const [{ data: rows }, { data: badge }] = await Promise.all([
    supabase.from('xp_config').select('key, value'),
    supabase.from('badges').select('points').eq('code', 'perfect_week').maybeSingle(),
  ]);
  const v = new Map((rows ?? []).map((r) => [r.key as string, r.value as unknown]));
  const num = (k: string, d: number) => { const x = Number(v.get(k)); return Number.isFinite(x) && x > 0 ? x : d; };
  const ms = v.get('streak_milestones');
  const milestones = ms && typeof ms === 'object'
    ? Object.entries(ms as Record<string, number>).map(([d, p]) => [Number(d), Number(p)] as [number, number]).sort((a, b) => a[0] - b[0])
    : DEFAULT_CFG.milestones;
  return {
    habit: num('habit_points', DEFAULT_CFG.habit), perfect: num('perfect_day_points', DEFAULT_CFG.perfect),
    base: num('level_base', DEFAULT_CFG.base), backfill: num('backfill_days', DEFAULT_CFG.backfill),
    maxPerDay: num('max_habit_xp_per_day', DEFAULT_CFG.maxPerDay), milestones,
    perfectWeek: Number(badge?.points ?? DEFAULT_CFG.perfectWeek),
  };
}

const fmt = (n: number) => n.toLocaleString('ru-RU');
const floorOf = (base: number, lvl: number) => (base * (lvl - 1) * lvl) / 2;
const days = (n: number) => `${n} ${plural(n, 'день', 'дня', 'дней')}`;

export function PointsHelp({ onClose }: { onClose: () => void }) {
  const { summary } = useStore();
  const [cfg, setCfg] = useState<Cfg>(cached ?? DEFAULT_CFG);
  useEffect(() => { loadCfg().then((c) => { cached = c; setCfg(c); }).catch(() => {}); }, []);

  const lvl = summary?.level ?? 1;
  const total = summary?.xp_total ?? 0;
  const next = floorOf(cfg.base, lvl + 1);
  // Уровни вокруг текущего: с 1-го, но не больше 8 строк
  const from = Math.max(1, Math.min(lvl - 2, lvl + 5 - 7));
  const levels = Array.from({ length: 8 }, (_, i) => from + i);

  return (
    <Sheet open onClose={onClose} title="Как набираются очки">
      {summary && (
        <div className="card p-4 mb-5">
          <div className="font-bold text-lg">У тебя уровень {lvl}</div>
          <div className="text-sm text-muted mt-1">
            Всего {fmt(total)} XP. До уровня {lvl + 1} осталось <b className="text-goldink">{fmt(Math.max(0, next - total))} XP</b>.
          </div>
        </div>
      )}

      <H>Уровни</H>
      <P>Уровень зависит только от очков (XP) за всё время. Каждый следующий требует на {cfg.base} XP больше предыдущего, последнего уровня нет.</P>
      <Table head={['Уровень', 'Всего XP']} rows={levels.map((l) => ({
        cells: [String(l), fmt(floorOf(cfg.base, l))], on: l === lvl,
      }))} />

      <H>За что дают очки</H>
      <Table head={['За что', 'XP']} rows={[
        { cells: ['Отметил привычку (каждую, раз в день)', `+${cfg.habit}`] },
        { cells: ['Идеальный день — выполнено всё, что запланировано на сегодня', `+${cfg.perfect}`] },
        ...cfg.milestones.map(([d, p]) => ({ cells: [`Одна привычка ${days(d)} подряд`, `+${fmt(p)}`] })),
        ...(cfg.perfectWeek > 0 ? [{ cells: ['Значок «Идеальная неделя» — 7 идеальных дней подряд', `+${fmt(cfg.perfectWeek)}`] }] : []),
      ]} />
      <P>Пример: выполнил все 20 привычек — {20 * cfg.habit} XP за отметки и ещё {cfg.perfect} за идеальный день.</P>

      <H>Цифры на карточке</H>
      <ul className="text-sm flex flex-col gap-2 mb-5">
        <Li b="Очков сегодня">сколько набрано за сегодня.</Li>
        <Li b="Идеальных дней подряд">сколько дней подряд выполнено всё запланированное. Пропуск обнуляет. Сегодня серия не рвётся до полуночи. Привычки «N раз в неделю» и дни паузы не мешают.</Li>
        <Li b="Лучшая серия">рекорд идеальных дней подряд.</Li>
        <Li b="Огонёк у привычки">её собственная серия — за неё бонусы {cfg.milestones.map(([d]) => d).join(', ')} дней.</Li>
      </ul>

      <H>Честная игра</H>
      <ul className="text-sm flex flex-col gap-2 mb-5">
        <Li b="Снял отметку">очки снимаются, поставил снова — возвращаются.</Li>
        <Li b="Задним числом">очки дают отметки за последние {days(cfg.backfill)}. Более старые попадут в твою статистику и серию, но не в очки, бонусы и рейтинг.</Li>
        <Li b="Будущие дни">отмечать нельзя.</Li>
        <Li b="Лимит">очки приносят не больше {cfg.maxPerDay} привычек в день.</Li>
        <Li b="Считает сервер">поменять очки из приложения нельзя.</Li>
      </ul>

      <P>Очки сравниваются в рейтинге (вкладка «Очки» — за неделю, месяц или всё время). Привычек у всех поровну не бывает, поэтому есть и вкладка «% плана»: сколько сделано от своего плана. Значки — в «Статистике».</P>
      <button className="btn-gold w-full mt-2" onClick={onClose}>Понятно</button>
    </Sheet>
  );
}

const H = ({ children }: { children: ReactNode }) => <h3 className="text-xs font-bold uppercase tracking-[0.18em] text-goldink mb-2">{children}</h3>;
const P = ({ children }: { children: ReactNode }) => <p className="text-sm text-muted mb-5">{children}</p>;
const Li = ({ b, children }: { b: string; children: ReactNode }) => (
  <li className="flex gap-2"><span className="text-goldink">•</span><span><b>{b}</b> — <span className="text-muted">{children}</span></span></li>
);

function Table({ head, rows }: { head: [string, string]; rows: { cells: [string, string] | string[]; on?: boolean }[] }) {
  return (
    <div className="card overflow-hidden mb-3">
      <div className="flex justify-between px-4 py-2 text-xs text-muted border-b border-line">
        <span>{head[0]}</span><span>{head[1]}</span>
      </div>
      {rows.map((r, i) => (
        <div key={i} className={`flex justify-between gap-3 px-4 py-2.5 text-sm ${i ? 'border-t border-line' : ''} ${r.on ? 'bg-sel/15 font-bold' : ''}`}>
          <span className="min-w-0">{r.cells[0]}{r.on && <span className="text-goldink"> — ты здесь</span>}</span>
          <span className="shrink-0 font-bold tabular-nums text-goldink">{r.cells[1]}</span>
        </div>
      ))}
    </div>
  );
}
