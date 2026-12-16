import { useEffect, useState } from 'react';
import { ChatFilterSection } from './ChatFilterSection';
import { ModerationSheet, fmtWhen, isMuted, isShadow, type ChatStatus } from './ModerationSheet';
import { supabase, errText } from '../../lib/supabase';
import { setFlags, useStore, type Flag } from '../../lib/store';
import { Avatar, Screen, Toggle, toast } from '../../lib/ui';

interface Invite { code: string; max_uses: number; used_count: number; expires_at: string | null; note: string | null; created_at: string }
interface Member { user_id: string; nickname: string; avatar: string | null; role: string; blocked: boolean; xp_total: number; level: number; habits: number; last_mark: string | null; show_in_leaderboard: boolean }
interface Overview { members: number; active_today: number; marks_today: number; messages_week: number; invites_open: number }
interface Rule { key: string; value: number; description: string }
interface Cfg { key: string; value: unknown; description: string | null }

export function AdminScreen() {
  const s = useStore();
  const [ov, setOv] = useState<Overview | null>(null);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [members, setMembers] = useState<Member[]>([]);
  const [cfg, setCfg] = useState<Cfg[]>([]);
  const [chatSt, setChatSt] = useState<Map<string, ChatStatus>>(new Map());
  const [rules, setRules] = useState<Rule[]>([]);
  const [mod, setMod] = useState<Member | null>(null);
  const [uses, setUses] = useState(1);
  const [days, setDays] = useState(14);
  const [note, setNote] = useState('');

  async function load() {
    const [o, i, m, c, cs, r] = await Promise.all([
      supabase.rpc('admin_overview'),
      supabase.from('invites').select('*').order('created_at', { ascending: false }).limit(50),
      supabase.rpc('admin_members'),
      supabase.from('xp_config').select('*').order('key'),
      supabase.rpc('admin_chat_status'),
      supabase.from('chat_rules').select('*').order('key'),
    ]);
    if (o.error) return toast(errText(o.error));
    setOv(o.data?.[0] ?? null);
    setInvites(i.data ?? []);
    setMembers(m.data ?? []);
    setCfg(c.data ?? []);
    setChatSt(new Map(((cs.data ?? []) as ChatStatus[]).map((x) => [x.user_id, x])));
    setRules(r.data ?? []);
  }
  useEffect(() => { void load(); }, []);

  const link = (code: string) => `${location.origin}${location.pathname}?invite=${code}`;

  async function createInvite() {
    const { data, error } = await supabase.rpc('admin_create_invite', { uses, days_valid: days, note: note.trim() || null });
    if (error) return toast(errText(error));
    try { await navigator.clipboard.writeText(link(data)); toast(`Код ${data} создан, ссылка скопирована`); } catch { toast(`Код ${data} создан`); }
    setNote('');
    void load();
  }


  async function saveFlag(f: Flag, patch: Partial<Flag>) {
    const { error } = await supabase.from('feature_flags').update(patch).eq('key', f.key);
    if (error) return toast(errText(error));
    setFlags(Object.values({ ...s.flags, [f.key]: { ...f, ...patch } }));
  }

  async function saveCfg(c: Cfg, raw: string) {
    let value: unknown;
    try { value = JSON.parse(raw); } catch { return toast('Неверное значение (нужно число или JSON)'); }
    const { error } = await supabase.from('xp_config').update({ value }).eq('key', c.key);
    if (error) return toast(errText(error));
    toast('Сохранено');
    void load();
  }

  return (
    <Screen title="Админ">
      {ov && (
        <div className="grid grid-cols-6 gap-2 mb-6">
          {[
            [ov.members, 'участников'], [ov.active_today, 'отметились сегодня'], [ov.marks_today, 'отметок сегодня'],
            [ov.messages_week, 'сообщений за неделю'], [ov.invites_open, 'открытых кодов'],
          ].map(([v, l], i) => (
            // 3 плитки в первом ряду, 2 широкие во втором — без пустой ячейки
            <div key={l as string} className={`card p-3 text-center flex flex-col justify-center ${i < 3 ? 'col-span-2' : 'col-span-3'}`}>
              <div className="text-xl font-extrabold tabular-nums">{v}</div>
              <div className="text-[11px] text-muted leading-tight">{l}</div>
            </div>
          ))}
        </div>
      )}

      <h2 className="h2 mb-3">Приглашения</h2>
      <div className="card p-4 mb-3">
        <div className="grid grid-cols-2 gap-2 mb-2">
          <label className="min-w-0"><span className="label whitespace-nowrap">Сколько раз</span>
            <input className="input" type="number" min={1} max={500} value={uses} onChange={(e) => setUses(Math.max(1, +e.target.value || 1))} /></label>
          <label className="min-w-0"><span className="label whitespace-nowrap">Срок, дней</span>
            <input className="input" type="number" min={0} max={365} value={days} onChange={(e) => setDays(Math.max(0, +e.target.value || 0))} /></label>
        </div>
        <p className="text-xs text-muted mb-3">Срок 0 — код действует без ограничения по времени.</p>
        <input className="input mb-3" placeholder="Заметка (для кого)" value={note} onChange={(e) => setNote(e.target.value)} />
        <button className="btn-gold w-full" onClick={createInvite}>Создать код</button>
      </div>
      <div className="flex flex-col gap-2 mb-8">
        {invites.map((i) => {
          const expired = i.expires_at && new Date(i.expires_at) < new Date();
          const used = i.used_count >= i.max_uses;
          return (
            <div key={i.code} className={`card px-4 py-3 flex items-center gap-3 ${expired || used ? 'opacity-50' : ''}`}>
              <div className="flex-1 min-w-0">
                <div className="font-mono font-bold tracking-widest">{i.code}</div>
                <div className="text-xs text-muted">
                  {i.used_count}/{i.max_uses} использовано
                  {i.expires_at && ` · до ${new Date(i.expires_at).toLocaleDateString('ru-RU')}`}
                  {i.note && ` · ${i.note}`}
                </div>
              </div>
              {!expired && !used && (
                <div className="flex gap-1.5 shrink-0">
                  <button className="btn-ghost !min-h-[40px] !px-3 text-sm" onClick={async () => {
                    try { await navigator.clipboard.writeText(link(i.code)); toast('Ссылка скопирована'); } catch { toast(link(i.code)); }
                  }}>Ссылка</button>
                  <button className="btn-ghost !min-h-[40px] !px-3 text-sm text-muted" aria-label={`Отключить код ${i.code}`} onClick={async () => {
                    if (!confirm(`Отключить код ${i.code}? По нему больше нельзя будет зарегистрироваться.`)) return;
                    const { error } = await supabase.from('invites').update({ expires_at: new Date().toISOString() }).eq('code', i.code);
                    if (error) toast(errText(error)); else void load();
                  }}>Откл.</button>
                </div>
              )}
            </div>
          );
        })}
      </div>

      <h2 className="h2 mb-3">Участники</h2>
      <div className="flex flex-col gap-2 mb-8">
        {members.map((m) => (
          <div key={m.user_id} className="card px-4 py-3 flex items-center gap-3">
            <Avatar value={m.avatar} size={40} />
            <div className="flex-1 min-w-0">
              <div className="font-semibold truncate">{m.nickname}{m.role === 'admin' && <span className="text-goldink text-xs"> · админ</span>}</div>
              <div className="text-xs text-muted">ур. {m.level} · {m.xp_total} XP · {m.habits} привычек · последняя отметка {m.last_mark ?? '—'}</div>
              <div className={`text-xs mt-0.5 ${m.show_in_leaderboard ? 'text-goldink' : 'text-muted'}`}>
                {m.show_in_leaderboard ? '🏆 в рейтинге' : 'не в рейтинге'}
              </div>
              <ChatBadges st={chatSt.get(m.user_id)} />
            </div>
            {m.role !== 'admin' && (
              <button className="btn-ghost !min-h-[44px] !px-3 text-sm" onClick={() => setMod(m)} aria-label={`Модерация: ${m.nickname}`}>Чат</button>
            )}
          </div>
        ))}
      </div>

      <h2 className="h2 mb-1">Функции</h2>
      <p className="text-sm text-muted mb-3">Включаются и выключаются сразу, без деплоя. «Только мне» — функцию видит только админ.</p>
      <div className="flex flex-col gap-2 mb-8">
        {Object.values(s.flags).sort((a, b) => a.key.localeCompare(b.key)).map((f) => (
          <div key={f.key} className="card px-4">
            <Toggle checked={f.enabled} onChange={(v) => saveFlag(f, { enabled: v })} label={f.description ?? f.key} hint={f.key} />
            {f.enabled && (
              <div className="border-t border-line/60">
                <Toggle checked={f.admin_only} onChange={(v) => saveFlag(f, { admin_only: v })} label="Только мне" />
              </div>
            )}
          </div>
        ))}
      </div>

      <ChatFilterSection />

      <h2 className="h2 mb-1">Правила чата (антифлуд)</h2>
      <p className="text-sm text-muted mb-3">На админа не действуют. Меняются сразу, без деплоя.</p>
      <div className="flex flex-col gap-2 mb-8">
        {rules.map((r) => <RuleRow key={r.key} r={r} onSaved={load} />)}
      </div>

      <h2 className="h2 mb-1">Правила очков</h2>
      <p className="text-sm text-muted mb-3">Меняются без переписывания кода. Действуют для новых начислений.</p>
      <div className="flex flex-col gap-2">
        {cfg.map((c) => <CfgRow key={c.key} c={c} onSave={(raw) => saveCfg(c, raw)} />)}
      </div>
      {mod && <ModerationSheet userId={mod.user_id} nickname={mod.nickname} onClose={() => setMod(null)} onChanged={load} />}
    </Screen>
  );
}

function ChatBadges({ st }: { st?: ChatStatus }) {
  if (!st) return null;
  const items: string[] = [];
  if (isMuted(st)) items.push(st.muted_forever ? 'чат отключён' : `мут до ${fmtWhen(st.muted_until!)}`);
  if (isShadow(st)) items.push(st.shadow_forever ? 'теневой мут' : `теневой до ${fmtWhen(st.shadow_until!)}`);
  if (st.warnings) items.push(`предупр.: ${st.warnings}`);
  if (st.hidden_24h) items.push(`скрыто за сутки: ${st.hidden_24h}`);
  if (!items.length) return null;
  return <div className="text-xs text-goldink mt-0.5">{items.join(' · ')}</div>;
}

function RuleRow({ r, onSaved }: { r: Rule; onSaved: () => void }) {
  const [v, setV] = useState(String(r.value));
  async function save() {
    const n = Math.round(+v);
    if (!Number.isFinite(n) || n < 0 || n > 3600) return toast('Нужно число от 0 до 3600');
    const { error } = await supabase.from('chat_rules').update({ value: n }).eq('key', r.key);
    if (error) return toast(errText(error));
    toast('Сохранено'); onSaved();
  }
  return (
    <div className="card p-4">
      <div className="text-sm mb-2">{r.description}</div>
      <div className="flex gap-2">
        <input className="input font-mono text-sm" inputMode="numeric" value={v} onChange={(e) => setV(e.target.value)} aria-label={r.description} />
        <button className="btn-ghost shrink-0" disabled={v === String(r.value)} onClick={save}>OK</button>
      </div>
    </div>
  );
}

function CfgRow({ c, onSave }: { c: Cfg; onSave: (raw: string) => void }) {
  const [v, setV] = useState(JSON.stringify(c.value));
  return (
    <div className="card p-4">
      <div className="text-sm mb-2">{c.description}</div>
      <div className="flex gap-2">
        <input className="input font-mono text-sm" value={v} onChange={(e) => setV(e.target.value)} aria-label={c.key} />
        <button className="btn-ghost shrink-0" disabled={v === JSON.stringify(c.value)} onClick={() => onSave(v)}>OK</button>
      </div>
    </div>
  );
}
