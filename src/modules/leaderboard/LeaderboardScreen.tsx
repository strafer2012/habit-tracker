import { useEffect, useState } from 'react';
import { supabase, errText } from '../../lib/supabase';
import { useStore, updateProfile } from '../../lib/store';
import { Avatar, Screen, Segmented, Sheet } from '../../lib/ui';
import { IconFlame } from '../../lib/icons';
import { applyLite, person, usePeopleVersion } from '../../lib/people';

type Period = 'week' | 'month' | 'all';
type Metric = 'xp' | 'current' | 'best' | 'perfect';
interface Row { rank: number; user_id: string; nickname: string; avatar_v: string | null; level: number | null; value: number; is_me: boolean }

const TOP = 30;
const UNITS: Record<Metric, string> = { xp: 'XP', current: 'дн', best: 'дн', perfect: 'дн' };

export function LeaderboardScreen() {
  usePeopleVersion();
  const s = useStore();
  const [period, setPeriod] = useState<Period>('week');
  const [metric, setMetric] = useState<Metric>('xp');
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<Row | null>(null);
  const periodMatters = metric === 'xp' || metric === 'perfect';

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
          <button className="btn-gold !min-h-[40px] !px-3 text-sm shrink-0" onClick={() => updateProfile({ show_in_leaderboard: true })}>Участвовать</button>
        </div>
      )}
      <div className="flex flex-col gap-2 mb-4">
        <Segmented small value={metric} onChange={setMetric} options={[
          { value: 'xp', label: 'Очки' }, { value: 'current', label: 'Серия' },
          { value: 'best', label: 'Лучшая' }, { value: 'perfect', label: 'Идеальные' },
        ]} />
        {periodMatters ? (
          <Segmented small value={period} onChange={setPeriod} options={[
            { value: 'week', label: 'Неделя' }, { value: 'month', label: 'Месяц' }, { value: 'all', label: 'Всё время' },
          ]} />
        ) : (
          <div className="text-xs text-muted px-1">Серия идеальных дней подряд (все запланированные привычки выполнены)</div>
        )}
      </div>

      {error && <div className="text-red-400">{error}</div>}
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
      <p className="text-xs text-muted mt-4">Видны только ник, уровень, очки и серии. Названия привычек скрыты, если ты сам не сделал привычку публичной.</p>

      {open && <PublicCard row={open} onClose={() => setOpen(null)} />}
    </Screen>
  );
}

function LbRow({ r, unit, onOpen }: { r: Row; unit: string; onOpen: () => void }) {
  const medal = r.rank === 1 ? '🥇' : r.rank === 2 ? '🥈' : r.rank === 3 ? '🥉' : null;
  return (
    <button onClick={onOpen}
      className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-2xl border text-left min-h-[60px]
        ${r.is_me ? 'bg-gold/10 border-gold/50' : 'bg-surface border-line/60'}`}>
      <span className="w-8 text-center font-bold tabular-nums text-muted shrink-0">{medal ?? r.rank}</span>
      <Avatar value={person(r.user_id)?.avatar} size={38} />
      <span className="flex-1 min-w-0">
        <span className="block font-semibold truncate">{r.nickname}{r.is_me && <span className="text-goldink"> · ты</span>}</span>
        {r.level != null && <span className="block text-xs text-muted">уровень {r.level}</span>}
      </span>
      <span className="shrink-0 font-extrabold tabular-nums">{r.value}<span className="text-xs text-muted font-semibold ml-1">{unit}</span></span>
    </button>
  );
}

function PublicCard({ row, onClose }: { row: Row; onClose: () => void }) {
  const [habits, setHabits] = useState<{ title: string; current_streak: number; best_streak: number }[] | null>(null);
  useEffect(() => {
    supabase.rpc('public_habits', { uid: row.user_id }).then(({ data }) => setHabits(data ?? []));
  }, [row.user_id]);
  return (
    <Sheet open onClose={onClose} title={row.nickname}>
      <div className="flex items-center gap-4 mb-5">
        <Avatar value={person(row.user_id)?.avatar} size={64} />
        <div>
          <div className="text-muted">место {row.rank}</div>
          {row.level != null && <div className="font-bold">уровень {row.level}</div>}
        </div>
      </div>
      <div className="font-bold mb-2">Публичные привычки</div>
      {habits === null && <div className="text-muted">Загрузка…</div>}
      {habits?.length === 0 && <div className="text-muted">Нет публичных привычек.</div>}
      <div className="flex flex-col gap-2">
        {habits?.map((h) => (
          <div key={h.title} className="card px-4 py-3 flex justify-between gap-3">
            <span className="min-w-0 break-words">{h.title}</span>
            <span className="shrink-0 flex items-center gap-1 font-bold text-goldink"><IconFlame size={16} />{h.current_streak}<span className="text-muted text-xs font-normal">/ {h.best_streak}</span></span>
          </div>
        ))}
      </div>
    </Sheet>
  );
}
