import { useCallback, useEffect, useState } from 'react';
import { supabase, errText } from '../../lib/supabase';
import { getState } from '../../lib/store';
import { Sheet, toast } from '../../lib/ui';

export interface ChatStatus {
  user_id: string; muted_until: string | null; muted_forever: boolean; mute_reason: string | null;
  shadow_until: string | null; shadow_forever: boolean; warnings: number; messages_24h: number; hidden_24h: number;
}
interface Hist { id: number; kind: 'warn' | 'mute' | 'shadow'; reason: string | null; until: string | null; created_at: string; revoked_at: string | null; seen_at: string | null }

const DURATIONS: { label: string; min: number | null }[] = [
  { label: '1 час', min: 60 }, { label: '1 день', min: 1440 }, { label: '3 дня', min: 4320 },
  { label: '7 дней', min: 10080 }, { label: 'Навсегда', min: null },
];
const KIND = { warn: 'Предупреждение', mute: 'Мут', shadow: 'Теневой мут' };

export function fmtWhen(iso: string) {
  return new Date(iso).toLocaleString('ru-RU', {
    timeZone: getState().settings?.timezone ?? 'Asia/Bangkok', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
  });
}
export const isMuted = (s?: ChatStatus) => !!s && (s.muted_forever || !!s.muted_until);
export const isShadow = (s?: ChatStatus) => !!s && (s.shadow_forever || !!s.shadow_until);

/** Санкции админа к участнику чата: предупреждение, мут, теневой мут, удаление сообщений */
export function ModerationSheet({ userId, nickname, onClose, onChanged }: {
  userId: string; nickname: string; onClose: () => void; onChanged?: () => void;
}) {
  const [st, setSt] = useState<ChatStatus>();
  const [hist, setHist] = useState<Hist[]>([]);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [a, h] = await Promise.all([
      supabase.rpc('admin_chat_status'),
      supabase.rpc('admin_chat_history', { uid: userId }),
    ]);
    if (a.error) return toast(errText(a.error));
    setSt((a.data as ChatStatus[]).find((r) => r.user_id === userId));
    setHist((h.data as Hist[]) ?? []);
  }, [userId]);
  useEffect(() => { void load(); }, [load]);

  async function run(fn: () => PromiseLike<{ error: unknown; data?: unknown }>, done: string) {
    setBusy(true);
    const { error, data } = await fn();
    setBusy(false);
    if (error) return toast(errText(error));
    toast(typeof data === 'number' ? `${done}: ${data}` : done);
    void load();
    onChanged?.();
  }
  const sanction = (k: 'warn' | 'mute' | 'shadow', minutes: number | null, done: string) =>
    run(() => supabase.rpc('admin_chat_sanction', { uid: userId, k, minutes, why: reason.trim() || null }), done);
  const lift = (k: 'mute' | 'shadow' | 'warn', done: string) => run(() => supabase.rpc('admin_chat_lift', { uid: userId, k }), done);
  const purge = (hours: number | null) => {
    if (!confirm(hours ? `Удалить все сообщения ${nickname} за последние ${hours} ч?` : `Удалить ВСЕ сообщения ${nickname}?`)) return;
    void run(() => supabase.rpc('admin_chat_purge', { uid: userId, hours }), 'Удалено сообщений');
  };

  const muted = isMuted(st), shadow = isShadow(st);

  return (
    <Sheet open onClose={onClose} title={`Модерация: ${nickname}`}>
      {st && (
        <div className="card p-3 mb-4 text-sm flex flex-col gap-1">
          <div>За сутки: <b>{st.messages_24h}</b> сообщ.{st.hidden_24h > 0 && <>, скрыто фильтром: <b>{st.hidden_24h}</b></>}</div>
          <div>Предупреждений: <b>{st.warnings}</b></div>
          <div>Мут: <b>{st.muted_forever ? 'навсегда' : st.muted_until ? `до ${fmtWhen(st.muted_until)}` : 'нет'}</b>
            {st.mute_reason && <span className="text-muted"> · {st.mute_reason}</span>}</div>
          <div>Теневой мут: <b>{st.shadow_forever ? 'навсегда' : st.shadow_until ? `до ${fmtWhen(st.shadow_until)}` : 'нет'}</b></div>
        </div>
      )}

      <label className="block mb-4">
        <span className="label">Причина (увидит участник — кроме теневого мута)</span>
        <input className="input" maxLength={300} placeholder="Например: флуд, оскорбления" value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>

      <h3 className="font-bold mb-1">Предупреждение</h3>
      <p className="text-xs text-muted mb-2">Участник увидит его в чате и нажмёт «Понятно». Писать сможет дальше.</p>
      <button className="btn-ghost w-full mb-5" disabled={busy} onClick={() => sanction('warn', null, 'Предупреждение отправлено')}>Предупредить</button>

      <h3 className="font-bold mb-1">Мут</h3>
      <p className="text-xs text-muted mb-2">Не может писать и ставить реакции. Видит, до какого времени и почему.</p>
      <div className="grid grid-cols-3 gap-2 mb-2">
        {DURATIONS.map((d) => (
          <button key={d.label} className="btn-ghost !min-h-[44px] !px-2 text-sm" disabled={busy}
            onClick={() => sanction('mute', d.min, d.min ? `Мут на ${d.label}` : 'Чат отключён навсегда')}>{d.label}</button>
        ))}
      </div>
      {muted && <button className="btn-gold w-full mb-2" disabled={busy} onClick={() => lift('mute', 'Мут снят')}>Снять мут</button>}
      <div className="mb-5" />

      <h3 className="font-bold mb-1">Теневой мут</h3>
      <p className="text-xs text-muted mb-2">Пишет как обычно и думает, что все видят, но сообщения видят только он и ты.</p>
      <div className="grid grid-cols-3 gap-2 mb-2">
        {DURATIONS.map((d) => (
          <button key={d.label} className="btn-ghost !min-h-[44px] !px-2 text-sm" disabled={busy}
            onClick={() => sanction('shadow', d.min, `Теневой мут: ${d.label.toLowerCase()}`)}>{d.label}</button>
        ))}
      </div>
      {shadow && <button className="btn-gold w-full mb-2" disabled={busy} onClick={() => lift('shadow', 'Теневой мут снят')}>Снять теневой мут</button>}
      <div className="mb-5" />

      <h3 className="font-bold mb-1">Удалить сообщения</h3>
      <div className="grid grid-cols-2 gap-2 mb-5">
        <button className="btn-danger" disabled={busy} onClick={() => purge(24)}>За сутки</button>
        <button className="btn-danger" disabled={busy} onClick={() => purge(null)}>Все</button>
      </div>

      {hist.length > 0 && (
        <>
          <h3 className="font-bold mb-2">История</h3>
          <ul className="flex flex-col gap-1.5 text-sm">
            {hist.map((h) => (
              <li key={h.id} className="flex flex-wrap gap-x-1.5 text-muted">
                <span className="text-ink font-medium">{KIND[h.kind]}</span>
                {h.kind !== 'warn' && <span>{h.until ? `до ${fmtWhen(h.until)}` : 'навсегда'}</span>}
                {h.reason && <span>· {h.reason}</span>}
                <span>· {fmtWhen(h.created_at)}</span>
                {h.revoked_at && <span>· снято</span>}
                {h.kind === 'warn' && h.seen_at && <span>· прочитано</span>}
              </li>
            ))}
          </ul>
        </>
      )}
    </Sheet>
  );
}
