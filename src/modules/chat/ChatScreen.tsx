import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { person, syncPeople, usePeopleVersion } from '../../lib/people';
import { supabase, errText } from '../../lib/supabase';
import { useStore, isAdmin } from '../../lib/store';
import { Avatar, Sheet, toast } from '../../lib/ui';
import { IconClose, IconEdit, IconEye, IconReply, IconSend, IconShield, IconTrash } from '../../lib/icons';
import { markChatSeen } from './useChatUnread';
import { ModerationSheet } from '../admin/ModerationSheet';

export const EMOJIS = ['🔥', '💪', '👏', '❤️', '😂'] as const;
const PAGE = 100;

interface Msg {
  id: number; user_id: string; kind: 'user' | 'system'; text: string; reply_to: number | null;
  created_at: string; edited_at: string | null; deleted_at: string | null;
  hidden_reason?: 'mat' | 'link' | 'shadow' | null;  // приходит только автору и админу
}
interface MyStatus {
  muted: boolean; muted_until: string | null; mute_reason: string | null;
  warn_id: number | null; warn_reason: string | null; warn_at: string | null; min_interval_sec: number;
}
interface Removed { text: string; deleted_by: string | null }
interface Reaction { message_id: number; user_id: string; emoji: string }

// Кеш чата между заходами на вкладку: при повторном открытии тянем только новое/изменённое
const cache = {
  userId: null as string | null,
  msgs: [] as Msg[],
  reactions: [] as Reaction[],
  removed: {} as Record<number, Removed>,  // тексты удалённых: приходят только админу
  syncedAt: null as string | null,
};
const OVERLAP_MS = 5 * 60 * 1000;

/** #/chat/<id> — открыть чат на конкретном сообщении (из пуша или колокольчика) */
function targetFromHash(): { id: number } | null {
  const id = /^#\/chat\/(\d+)$/.exec(location.hash)?.[1];
  return id ? { id: Number(id) } : null;
}

export function ChatScreen() {
  const s = useStore();
  const me = s.userId!;
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [reactions, setReactions] = useState<Reaction[]>([]);
  const [removed, setRemoved] = useState<Record<number, Removed>>(() => (cache.userId === me ? cache.removed : {}));
  usePeopleVersion();
  const [loading, setLoading] = useState(true);
  const [text, setText] = useState('');
  const input = useRef<HTMLTextAreaElement>(null);
  const [replyTo, setReplyTo] = useState<Msg | null>(null);
  const [editing, setEditing] = useState<Msg | null>(null);
  const [menu, setMenu] = useState<Msg | null>(null);
  const [who, setWho] = useState<{ msg: number; emoji: string } | null>(null);
  const [sending, setSending] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const [target, setTarget] = useState(targetFromHash);
  const [flash, setFlash] = useState<number | null>(null);
  const stick = useRef(!target);
  const [status, setStatus] = useState<MyStatus | null>(null);
  const [cooldownUntil, setCooldownUntil] = useState(0);
  const [now, setNow] = useState(Date.now());
  const [mod, setMod] = useState<{ id: string; nick: string } | null>(null);
  const [views, setViews] = useState<Record<number, number>>({});
  const [viewers, setViewers] = useState<{ id: number; list: { user_id: string; nickname: string }[] | null } | null>(null);
  const blocked = status ? status.muted : !!s.profile?.blocked;
  const cooldown = Math.max(0, Math.ceil((cooldownUntil - now) / 1000));

  const loadStatus = useCallback(async () => {
    const { data } = await supabase.rpc('chat_my_status');
    if (data?.[0]) setStatus(data[0] as MyStatus);
  }, []);
  useEffect(() => { void loadStatus(); }, [loadStatus]);
  // тик для обратного отсчёта на кнопке
  useEffect(() => {
    if (cooldownUntil <= Date.now()) return;
    const t = setInterval(() => { setNow(Date.now()); if (Date.now() >= cooldownUntil) clearInterval(t); }, 250);
    return () => clearInterval(t);
  }, [cooldownUntil]);

  const loadPeople = useCallback((ids: string[]) => syncPeople(ids), []);

  useEffect(() => {
    let alive = true;
    if (cache.userId !== me) {
      cache.userId = me; cache.msgs = []; cache.reactions = []; cache.removed = {}; cache.syncedAt = null;
    }
    (async () => {
      const startedAt = new Date().toISOString();
      let list: Msg[];
      if (cache.msgs.length && cache.syncedAt) {
        setMsgs(cache.msgs);
        setReactions(cache.reactions);
        setLoading(false);
        const lastId = cache.msgs[cache.msgs.length - 1].id;
        const since = new Date(new Date(cache.syncedAt).getTime() - OVERLAP_MS).toISOString();
        const m = await supabase.from('chat_messages').select('*')
          .or(`id.gt.${lastId},edited_at.gt.${since},deleted_at.gt.${since}`)
          .order('id').limit(500);
        if (!alive || m.error) return;
        const byId = new Map(cache.msgs.map((x) => [x.id, x]));
        (m.data as Msg[]).forEach((x) => byId.set(x.id, x));
        list = [...byId.values()].sort((a, b) => a.id - b.id).slice(-PAGE * 2);
      } else {
        let q = supabase.from('chat_messages').select('*');
        if (!isAdmin()) q = q.is('deleted_at', null);
        const m = await q.order('created_at', { ascending: false }).limit(PAGE);
        if (!alive) return;
        if (m.error) { toast(errText(m.error)); setLoading(false); return; }
        list = (m.data as Msg[]).reverse();
      }
      setMsgs(list);
      if (list.length) {
        const [r] = await Promise.all([
          supabase.from('chat_reactions').select('message_id, user_id, emoji').gte('message_id', list[0].id),
          loadPeople(list.map((x) => x.user_id)),
        ]);
        if (alive && r.data) setReactions(r.data);
      }
      cache.syncedAt = startedAt;
      setLoading(false);
    })();

    const ch = supabase.channel('chat')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'chat_messages' }, (p) => {
        if (p.eventType === 'INSERT') {
          const m = p.new as Msg;
          setMsgs((prev) => (prev.some((x) => x.id === m.id) ? prev : [...prev, m]));
          void loadPeople([m.user_id]);
          if (document.visibilityState === 'visible') markChatSeen();
        } else if (p.eventType === 'UPDATE') {
          const m = p.new as Msg;
          setMsgs((prev) => prev.map((x) => (x.id === m.id ? m : x)));
        }
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'chat_reactions' }, (p) => {
        if (p.eventType === 'INSERT') {
          const r = p.new as Reaction;
          setReactions((prev) => prev.some((x) => same(x, r)) ? prev : [...prev, r]);
          void loadPeople([r.user_id]);
        } else if (p.eventType === 'DELETE') {
          const r = p.old as Reaction;
          setReactions((prev) => prev.filter((x) => !same(x, r)));
        }
      })
      .subscribe();
    return () => { alive = false; void ch.unsubscribe(); };
  }, [loadPeople, me]);

  // Удалённое сообщение исчезает у всех. Чужие удалённые админ видит с пометкой, их тексты лежат отдельно (chat_deleted)
  const visible = msgs.filter((m) => !m.deleted_at || (isAdmin() && m.user_id !== me && !!removed[m.id]));
  const removedKey = isAdmin() ? msgs.filter((m) => m.deleted_at && m.user_id !== me).map((m) => m.id).slice(-300).join(',') : '';
  useEffect(() => {
    if (!removedKey) return;
    let alive = true;
    void supabase.from('chat_deleted').select('message_id, text, deleted_by').in('message_id', removedKey.split(',').map(Number)).then(({ data }) => {
      if (alive && data) setRemoved(Object.fromEntries(data.map((r) => [r.message_id, { text: r.text, deleted_by: r.deleted_by }])));
    });
    return () => { alive = false; };
  }, [removedKey]);

  // «👁 N»: сколько участников видели сообщение. Обновляем при заходе, раз в 30 с и при возвращении в приложение
  const idsKey = msgs.filter((m) => m.kind === 'user' && !m.deleted_at).map((m) => m.id).slice(-300).join(',');
  useEffect(() => {
    if (!idsKey) return;
    const ids = idsKey.split(',').map(Number);
    const load = async () => {
      const { data } = await supabase.rpc('chat_views', { p_ids: ids });
      if (data) setViews((prev) => ({ ...prev, ...Object.fromEntries((data as { id: number; views: number }[]).map((r) => [r.id, r.views])) }));
    };
    void load();
    const t = setInterval(() => { if (document.visibilityState === 'visible') void load(); }, 30000);
    const vis = () => { if (document.visibilityState === 'visible') { markChatSeen(); void load(); } };
    document.addEventListener('visibilitychange', vis);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', vis); };
  }, [idsKey]);

  async function openViewers(m: Msg) {
    setViewers({ id: m.id, list: null });
    const { data, error } = await supabase.rpc('chat_viewers', { p_id: m.id });
    if (error) { toast(errText(error)); setViewers(null); return; }
    const list = data as { user_id: string; nickname: string }[];
    void loadPeople(list.map((v) => v.user_id));
    setViewers({ id: m.id, list });
  }

  // держим кеш в актуальном состоянии
  useEffect(() => { cache.msgs = msgs; }, [msgs]);
  useEffect(() => { cache.reactions = reactions; }, [reactions]);
  useEffect(() => { cache.removed = removed; }, [removed]);

  // переход к сообщению: докачать, если его нет в загруженных, прокрутить и подсветить
  useEffect(() => {
    const on = () => { const t = targetFromHash(); if (t) { stick.current = false; setTarget(t); } };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  const hasTarget = !!target && visible.some((m) => m.id === target.id);
  useEffect(() => {
    if (!target || loading) return;
    let alive = true;
    const finish = () => { history.replaceState(history.state, '', '#/chat'); setTarget(null); };
    if (!hasTarget) {
      void supabase.from('chat_messages').select('*').gte('id', target.id - 20).order('id').limit(500).then(({ data, error }) => {
        if (!alive) return;
        const list = (data ?? []) as Msg[];
        if (error || !list.some((m) => m.id === target.id && !m.deleted_at)) { toast(error ? errText(error) : 'Это сообщение уже недоступно'); finish(); return; }
        void loadPeople(list.map((m) => m.user_id));
        setMsgs((prev) => {
          const byId = new Map([...prev, ...list].map((m) => [m.id, m]));
          return [...byId.values()].sort((a, b) => a.id - b.id);
        });
      });
      return () => { alive = false; };
    }
    const t = setTimeout(() => {
      document.getElementById(`msg-${target.id}`)?.scrollIntoView({ block: 'center' });
      setFlash(target.id);
      finish();
    }, 80);
    return () => { alive = false; clearTimeout(t); };
  }, [target, hasTarget, loading, loadPeople]);
  useEffect(() => {
    if (flash === null) return;
    const t = setTimeout(() => setFlash(null), 4000);
    return () => clearTimeout(t);
  }, [flash]);

  // автопрокрутка вниз, если пользователь и так внизу
  useLayoutEffect(() => {
    if (stick.current) bottomRef.current?.scrollIntoView({ block: 'end' });
  }, [visible.length, loading]);
  useEffect(() => {
    const on = () => {
      stick.current = window.innerHeight + window.scrollY >= document.body.scrollHeight - 160;
    };
    window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, []);

  // Высота поля — по тексту при любом его изменении: ввод, отправка, «Изменить», «Отменить»
  useLayoutEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(128, el.scrollHeight + el.offsetHeight - el.clientHeight)}px`;
  }, [text]);

  async function send() {
    const t = text.trim();
    if (!t || sending) return;
    if (t.length > 1000) return toast('Максимум 1000 символов');
    setSending(true);
    if (editing) {
      const { error } = await supabase.from('chat_messages').update({ text: t }).eq('id', editing.id);
      if (error) toast(errText(error));
      else { setEditing(null); setText(''); }
    } else {
      if (cooldown > 0) { setSending(false); return; }
      const { data, error } = await supabase.from('chat_messages').insert({ text: t, reply_to: replyTo?.id ?? null }).select().single();
      if (error) {
        toast(errText(error));
        const wait = /через (\d+) сек/.exec(error.message)?.[1];
        if (wait) { setCooldownUntil(Date.now() + +wait * 1000); setNow(Date.now()); }
        if (/ограничил|отключил/.test(error.message)) void loadStatus();
      } else {
        if (status?.min_interval_sec) { setCooldownUntil(Date.now() + status.min_interval_sec * 1000); setNow(Date.now()); }
        stick.current = true;
        setMsgs((prev) => (prev.some((x) => x.id === data.id) ? prev : [...prev, data as Msg]));
        setText(''); setReplyTo(null);
      }
    }
    setSending(false);
  }

  async function react(m: Msg, emoji: string) {
    const mine = reactions.find((r) => r.message_id === m.id && r.user_id === me && r.emoji === emoji);
    if (mine) {
      setReactions((prev) => prev.filter((x) => !same(x, mine)));
      const { error } = await supabase.from('chat_reactions').delete().match({ message_id: m.id, user_id: me, emoji });
      if (error) toast(errText(error));
    } else {
      const r = { message_id: m.id, user_id: me, emoji };
      setReactions((prev) => [...prev, r]);
      const { error } = await supabase.from('chat_reactions').insert({ message_id: m.id, emoji });
      if (error && !/duplicate/i.test(error.message)) toast(errText(error));
    }
  }

  async function remove(m: Msg) {
    if (!confirm('Удалить сообщение?')) return;
    const { error } = await supabase.from('chat_messages').update({ deleted_at: new Date().toISOString() }).eq('id', m.id);
    if (error) { toast(errText(error)); return; }
    // не ждём realtime: сообщение исчезает сразу
    setMsgs((prev) => prev.map((x) => (x.id === m.id ? { ...x, deleted_at: new Date().toISOString(), text: '·' } : x)));
  }

  const byId = new Map(msgs.map((m) => [m.id, m]));
  const name = (uid: string) => person(uid)?.nickname ?? 'участник';

  return (
    <div className="max-w-xl mx-auto px-3 pt-2">
      <h1 className="h1 px-1 mb-4">Чат</h1>
      {loading && <div className="text-muted px-1">Загрузка…</div>}
      {!loading && visible.length === 0 && <div className="card p-5 text-center text-muted">Здесь пока тихо. Напиши первым!</div>}

      <div className="flex flex-col gap-1.5 pb-36">
        {visible.map((m, i) => {
          const prev = visible[i - 1];
          const own = m.user_id === me && m.kind === 'user';
          const showHead = !own && m.kind === 'user' && (!prev || prev.user_id !== m.user_id || prev.kind !== 'user');
          const newDay = !prev || prev.created_at.slice(0, 10) !== m.created_at.slice(0, 10);
          const rs = reactions.filter((r) => r.message_id === m.id);
          const counts = EMOJIS.map((e) => ({ e, n: rs.filter((r) => r.emoji === e).length, mine: rs.some((r) => r.emoji === e && r.user_id === me) })).filter((x) => x.n > 0);
          const quoted = m.reply_to ? byId.get(m.reply_to) : null;
          return (
            <div key={m.id} id={`msg-${m.id}`}>
              {newDay && <div className="text-center text-xs text-muted my-3">{new Date(m.created_at).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })}</div>}
              {m.kind === 'system' ? (
                <div className="text-center my-2">
                  <span className="inline-block text-sm text-goldink bg-sel/10 border border-sel/30 rounded-full px-4 py-2">{m.text}</span>
                </div>
              ) : (
                <div className={`flex gap-2 ${own ? 'justify-end' : 'justify-start'} ${showHead ? 'mt-2' : ''}`}>
                  {!own && <div className="w-8 shrink-0">{showHead && <Avatar value={person(m.user_id)?.avatar} size={32} />}</div>}
                  <div className={`max-w-[80%] min-w-0 ${own ? 'items-end' : 'items-start'} flex flex-col`}>
                    {showHead && <div className="text-xs text-muted mb-0.5 px-1">{name(m.user_id)}</div>}
                    <button
                      onClick={() => !m.deleted_at && setMenu(m)}
                      className={`text-left rounded-2xl px-3.5 py-2 break-words whitespace-pre-wrap max-w-full transition-shadow duration-500 ${flash === m.id ? 'ring-4 ring-sel/60' : ''}
                        ${m.deleted_at ? 'text-muted bg-surface border border-dashed border-muted/40' : own ? 'bg-sel/20 border border-sel/30' : 'bg-surface border border-line/60'}`}
                    >
                      {quoted && !quoted.deleted_at && !m.deleted_at && (
                        <span className="block border-l-2 border-sel pl-2 mb-1 text-xs text-muted line-clamp-2">
                          <b>{name(quoted.user_id)}:</b> {quoted.text}
                        </span>
                      )}
                      {m.deleted_at ? removed[m.id].text : m.text}
                      <span className="flex items-center justify-end gap-1 text-[10px] text-muted mt-0.5">
                        {!m.deleted_at && views[m.id] !== undefined && (
                          <span className="inline-flex items-center gap-0.5 mr-1" aria-label={`Видели: ${views[m.id]}`}>
                            <IconEye size={12} /><span className="tabular-nums">{views[m.id]}</span>
                          </span>
                        )}
                        {m.edited_at && !m.deleted_at && 'изменено · '}
                        {new Date(m.created_at).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}
                      </span>
                    </button>
                    {m.deleted_at && (
                      <div className="text-[11px] text-muted mt-1 px-1 flex items-center gap-1">
                        <IconTrash size={12} className="shrink-0" />
                        {removed[m.id].deleted_by === m.user_id ? 'Удалено автором' : 'Удалено админом'} — видно только админу
                      </div>
                    )}
                    {m.hidden_reason && !m.deleted_at && isAdmin() && (
                      <div className="text-[11px] text-muted mt-1 px-1">
                        {m.hidden_reason === 'shadow' ? 'Теневой мут' : `Скрыто фильтром (${m.hidden_reason === 'mat' ? 'мат' : 'ссылка'})`} — видят только автор и админ
                      </div>
                    )}
                    {counts.length > 0 && !m.deleted_at && (
                      <div className="flex flex-wrap gap-1 mt-1">
                        {counts.map((c) => (
                          <ReactionChip key={c.e} emoji={c.e} n={c.n} mine={c.mine}
                            onTap={() => react(m, c.e)} onLong={() => setWho({ msg: m.id, emoji: c.e })} />
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          );
        })}
        <div ref={bottomRef} />
      </div>

      {/* поле ввода */}
      <div className="fixed inset-x-0 z-30 bg-nav backdrop-blur border-t border-line" style={{ bottom: 'calc(64px + env(safe-area-inset-bottom))' }}>
        <div className="max-w-xl mx-auto px-3 py-2">
          {status?.warn_id && (
            <div className="card border-sel/60 p-3 mb-2" role="alert">
              <div className="font-bold mb-1">Предупреждение от админа</div>
              {status.warn_reason && <p className="text-sm mb-1">Причина: {status.warn_reason}</p>}
              <p className="text-xs text-muted mb-2">Давай общаться уважительно — иначе писать в чат станет нельзя.</p>
              <button className="btn-gold w-full" onClick={async () => {
                await supabase.rpc('chat_ack_warning', { wid: status.warn_id });
                setStatus({ ...status, warn_id: null });
              }}>Понятно</button>
            </div>
          )}
          {(replyTo || editing) && (
            <div className="flex items-center gap-2 text-sm mb-2 px-1">
              <span className="text-goldink shrink-0">{editing ? <IconEdit size={16} /> : <IconReply size={16} />}</span>
              <span className="flex-1 min-w-0 truncate text-muted">
                {editing ? 'Редактирование' : <>Ответ <b>{name(replyTo!.user_id)}</b>: {replyTo!.text}</>}
              </span>
              <button className="w-9 h-9 grid place-items-center text-muted" onClick={() => { setReplyTo(null); if (editing) { setEditing(null); setText(''); } }} aria-label="Отменить"><IconClose size={18} /></button>
            </div>
          )}
          {blocked ? (
            <div className="text-center text-muted text-sm py-3 px-2">
              {status?.muted_until
                ? <>Админ ограничил тебе чат до {new Date(status.muted_until).toLocaleString('ru-RU', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}.</>
                : 'Админ отключил тебе возможность писать в чат.'}
              {status?.mute_reason && <> Причина: {status.mute_reason}</>}
            </div>
          ) : (
            <div className="flex items-end gap-2">
              <textarea
                ref={input}
                className="input !min-h-[48px] max-h-32 py-3 resize-none"
                rows={1}
                placeholder="Сообщение"
                value={text}
                maxLength={1000}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !('ontouchstart' in window)) { e.preventDefault(); void send(); } }}
              />
              <button className="btn-gold !px-0 w-12 shrink-0 tabular-nums font-bold" onClick={send} disabled={!text.trim() || sending || (cooldown > 0 && !editing)}
                aria-label={cooldown > 0 && !editing ? `Можно отправить через ${cooldown} сек` : 'Отправить'}>
                {cooldown > 0 && !editing ? cooldown : <IconSend size={20} />}
              </button>
            </div>
          )}
          {text.length > 900 && <div className="text-xs text-muted text-right mt-1">{text.length} / 1000</div>}
        </div>
      </div>

      <Sheet open={!!menu} onClose={() => setMenu(null)} title="Сообщение">
        {menu && (
          <>
            <div className="flex justify-between gap-2 mb-4">
              {EMOJIS.map((e) => {
                const mine = reactions.some((r) => r.message_id === menu.id && r.user_id === me && r.emoji === e);
                return (
                  <button key={e} className={`flex-1 h-14 rounded-2xl text-2xl ${mine ? 'bg-sel/20 border border-sel/50' : 'bg-surface2'}`}
                    onClick={() => { void react(menu, e); setMenu(null); }} aria-pressed={mine}>{e}</button>
                );
              })}
            </div>
            <div className="flex flex-col gap-2">
              {menu.kind === 'user' && !blocked && (
                <button className="btn-ghost justify-start" onClick={() => { setReplyTo(menu); setEditing(null); setMenu(null); }}><IconReply size={20} /> Ответить</button>
              )}
              {menu.user_id === me && menu.kind === 'user' && (
                <button className="btn-ghost justify-start" onClick={() => { setEditing(menu); setReplyTo(null); setText(menu.text); setMenu(null); }}><IconEdit size={20} /> Изменить</button>
              )}
              {isAdmin() && menu.kind === 'user' && (
                <button className="btn-ghost justify-start" onClick={() => { void openViewers(menu); setMenu(null); }}>
                  <IconEye size={20} /> Кто видел{views[menu.id] !== undefined ? ` (${views[menu.id]})` : ''}
                </button>
              )}
              {isAdmin() && menu.user_id !== me && menu.kind === 'user' && (
                <button className="btn-ghost justify-start" onClick={() => { setMod({ id: menu.user_id, nick: name(menu.user_id) }); setMenu(null); }}>
                  <IconShield size={20} /> Модерация: {name(menu.user_id)}
                </button>
              )}
              {(menu.user_id === me || isAdmin()) && (
                <button className="btn-danger justify-start" onClick={() => { void remove(menu); setMenu(null); }}><IconTrash size={20} /> Удалить{menu.user_id !== me ? ' (админ)' : ''}</button>
              )}
            </div>
          </>
        )}
      </Sheet>

      {mod && <ModerationSheet userId={mod.id} nickname={mod.nick} onClose={() => setMod(null)} />}

      <Sheet open={!!viewers} onClose={() => setViewers(null)} title="Кто видел сообщение">
        {viewers && (viewers.list === null ? <div className="text-muted py-2">Загрузка…</div>
          : viewers.list.length === 0 ? <div className="text-muted py-2">Пока никто, кроме автора.</div>
          : viewers.list.map((v) => (
            <div key={v.user_id} className="flex items-center gap-3 py-2">
              <Avatar value={person(v.user_id)?.avatar} size={36} />
              <span className="font-medium">{v.nickname}</span>
            </div>
          )))}
        {viewers?.list && viewers.list.length > 0 && <p className="text-xs text-muted mt-2">Видели — открывали чат после того, как сообщение появилось. Видно только админу.</p>}
      </Sheet>

      <Sheet open={!!who} onClose={() => setWho(null)} title={who ? `Реакция ${who.emoji}` : ''}>
        {who && reactions.filter((r) => r.message_id === who.msg && r.emoji === who.emoji).map((r) => (
          <div key={r.user_id} className="flex items-center gap-3 py-2">
            <Avatar value={person(r.user_id)?.avatar} size={36} />
            <span className="font-medium">{name(r.user_id)}</span>
          </div>
        ))}
      </Sheet>
    </div>
  );
}

function same(a: Reaction, b: Reaction) {
  return a.message_id === b.message_id && a.user_id === b.user_id && a.emoji === b.emoji;
}

/** Чип реакции: тап — поставить/снять, долгое нажатие — кто поставил */
function ReactionChip({ emoji, n, mine, onTap, onLong }: { emoji: string; n: number; mine: boolean; onTap: () => void; onLong: () => void }) {
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const long = useRef(false);
  return (
    <button
      className={`h-8 px-2.5 rounded-full text-sm flex items-center gap-1 border select-none ${mine ? 'bg-sel/20 border-sel/50' : 'bg-surface2 border-transparent'}`}
      onPointerDown={() => { long.current = false; timer.current = setTimeout(() => { long.current = true; onLong(); }, 450); }}
      onPointerUp={() => clearTimeout(timer.current)}
      onPointerLeave={() => clearTimeout(timer.current)}
      onContextMenu={(e) => { e.preventDefault(); onLong(); }}
      onClick={() => { if (!long.current) onTap(); }}
      aria-pressed={mine}
      aria-label={`${emoji} ${n}. Долгое нажатие — кто поставил`}
    >
      <span>{emoji}</span><span className="tabular-nums font-semibold">{n}</span>
    </button>
  );
}
