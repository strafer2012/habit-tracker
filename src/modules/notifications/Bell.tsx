import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { getState, isAdmin, updateSettings, useStore } from '../../lib/store';
import { navigate } from '../../lib/router';
import { Sheet, toast } from '../../lib/ui';
import { IconArchive, IconBell, IconDown } from '../../lib/icons';
import { errText } from '../../lib/supabase';

// Колокольчик в шапке — у всех участников.
//  • user_notifications — личные (например, «X теперь тоже делает твою привычку»);
//  • admin_notifications — только у админа (новые участники, скрытые фильтром сообщения).
// Один маркер прочтения: settings.notes_read_at.
// Архив: уведомление можно убрать кнопкой «В архив» (или все сразу) и вернуть из архива.

interface Note { key: string; id: number; src: 'u' | 'a'; text: string; created_at: string }
interface Row { id: number; text: string; created_at: string }

const LIMIT = 30;

function when(iso: string): string {
  return new Date(iso).toLocaleString('ru-RU', {
    timeZone: getState().settings?.timezone ?? 'Asia/Bangkok',
    day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit',
  });
}

const merge = (xs: Note[], ys: Note[]) => {
  const seen = new Set<string>();
  return [...xs, ...ys]
    .filter((n) => !seen.has(n.key) && !!seen.add(n.key))
    .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))
    .slice(0, LIMIT);
};

export function Bell() {
  const s = useStore();
  const admin = isAdmin();
  const [items, setItems] = useState<Note[]>([]);
  const [open, setOpen] = useState(false);
  const readAt = s.settings?.notes_read_at ?? null;
  // Время прочтения на момент открытия — чтобы новые подсвечивались, пока список открыт
  const [seenBefore, setSeenBefore] = useState<string | null>(null);

  useEffect(() => {
    const uid = s.userId;
    if (!uid) return;
    const as = (prefix: 'u' | 'a') => (r: Row): Note => ({ key: prefix + r.id, id: r.id, src: prefix, text: r.text, created_at: r.created_at });
    const load = (table: string, prefix: 'u' | 'a') => {
      let q = supabase.from(table).select('id, text, created_at').is('archived_at', null)
        .order('created_at', { ascending: false }).limit(LIMIT);
      if (table === 'user_notifications') q = q.eq('user_id', uid);
      void q.then(({ data }) => { if (data) setItems((xs) => merge(xs, (data as Row[]).map(as(prefix)))); });
    };
    load('user_notifications', 'u');
    if (admin) load('admin_notifications', 'a');
    let ch = supabase.channel('bell-' + uid)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'user_notifications', filter: `user_id=eq.${uid}` },
        (p) => setItems((xs) => merge([as('u')(p.new as Row)], xs)));
    if (admin) {
      ch = ch.on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'admin_notifications' },
        (p) => setItems((xs) => merge([as('a')(p.new as Row)], xs)));
    }
    ch.subscribe();
    return () => { setItems([]); void ch.unsubscribe(); };
  }, [s.userId, admin]);

  const isNew = (n: Note, ref: string | null) => !ref || Date.parse(n.created_at) > Date.parse(ref);
  const unread = items.filter((n) => isNew(n, readAt)).length;

  const show = () => {
    setSeenBefore(readAt);
    setOpen(true);
    if (unread) void updateSettings({ notes_read_at: new Date().toISOString() });
  };
  const close = useCallback(() => { setOpen(false); setShowArchive(false); }, []);

  // ---------- архив ----------
  const [showArchive, setShowArchive] = useState(false);
  const [archived, setArchived] = useState<Note[] | null>(null);
  const [busy, setBusy] = useState(false);

  async function loadArchive() {
    const uid = s.userId;
    if (!uid) return;
    const get = async (table: string, src: 'u' | 'a') => {
      let q = supabase.from(table).select('id, text, created_at').not('archived_at', 'is', null)
        .order('created_at', { ascending: false }).limit(50);
      if (table === 'user_notifications') q = q.eq('user_id', uid);
      const { data } = await q;
      return ((data ?? []) as Row[]).map((r): Note => ({ key: src + r.id, id: r.id, src, text: r.text, created_at: r.created_at }));
    };
    const [u, a] = await Promise.all([get('user_notifications', 'u'), admin ? get('admin_notifications', 'a') : []]);
    setArchived([...u, ...a].sort((x, y) => Date.parse(y.created_at) - Date.parse(x.created_at)));
  }

  async function move(list: Note[], toArchive: boolean) {
    if (!list.length || busy) return;
    setBusy(true);
    const { error } = await supabase.rpc('notifications_archive', {
      p_user: list.filter((n) => n.src === 'u').map((n) => n.id),
      p_admin: list.filter((n) => n.src === 'a').map((n) => n.id),
      p_archive: toArchive,
    });
    setBusy(false);
    if (error) return toast(errText(error));
    const keys = new Set(list.map((n) => n.key));
    if (toArchive) {
      setItems((xs) => xs.filter((n) => !keys.has(n.key)));
      setArchived((xs) => (xs ? [...list, ...xs].sort((x, y) => Date.parse(y.created_at) - Date.parse(x.created_at)) : xs));
      if (list.length > 1) toast('Все уведомления в архиве');
    } else {
      setArchived((xs) => (xs ?? []).filter((n) => !keys.has(n.key)));
      setItems((xs) => merge(list, xs));
    }
  }

  function toggleArchive() {
    if (!showArchive) void loadArchive();
    setShowArchive(!showArchive);
  }

  return (
    <>
      <button
        className="relative w-11 h-11 grid place-items-center rounded-full text-muted hover:text-ink"
        onClick={show}
        aria-label={unread ? `Уведомления: ${unread} новых` : 'Уведомления'}
        title="Уведомления"
      >
        <IconBell />
        {unread > 0 && (
          <span className="absolute top-2 right-2 min-w-[16px] h-[16px] px-1 rounded-full gold-grad text-onGold text-[10px] font-bold grid place-items-center">
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </button>
      <Sheet open={open} onClose={close} title="Уведомления">
        {items.length > 1 && (
          <div className="flex justify-end -mt-2 mb-2">
            <button className="text-sm text-muted font-semibold flex items-center gap-1.5 min-h-[40px] px-1" disabled={busy}
              onClick={() => void move(items, true)}><IconArchive size={18} /> Всё в архив</button>
          </div>
        )}
        {items.length === 0 ? (
          <p className="text-muted">
            Пока пусто. Здесь появится, например, кто взял себе твою публичную привычку.
            {admin && ' А ещё — новые участники (и по какой ссылке пришли) и скрытые фильтром сообщения чата.'}
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {items.map((n) => (
              <li key={n.key} className={`card p-3 ${isNew(n, seenBefore) ? 'border-sel/70' : ''}`}>
                <div className="flex items-start gap-2">
                  {isNew(n, seenBefore) && <span className="mt-2 w-2 h-2 shrink-0 rounded-full bg-gold" aria-label="новое" />}
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold break-words">{n.text}</div>
                    <div className="text-xs text-muted mt-0.5">{when(n.created_at)}</div>
                  </div>
                  <button className="shrink-0 w-11 h-11 -mr-1 -my-1 grid place-items-center rounded-full text-muted hover:text-ink"
                    aria-label="В архив" title="В архив" disabled={busy} onClick={() => void move([n], true)}>
                    <IconArchive size={20} />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}

        <button className="w-full flex items-center justify-between min-h-[48px] px-1 mt-3 text-muted font-bold"
          onClick={toggleArchive} aria-expanded={showArchive}>
          Архив{archived && archived.length > 0 ? ` (${archived.length}${archived.length >= 50 ? '+' : ''})` : ''}
          <IconDown size={20} className={showArchive ? '' : '-rotate-90'} />
        </button>
        {showArchive && (
          archived === null ? <p className="text-muted px-1">Загрузка…</p>
            : archived.length === 0 ? <p className="text-muted px-1">В архиве пока пусто.</p>
              : (
                <ul className="flex flex-col gap-2">
                  {archived.map((n) => (
                    <li key={n.key} className="card p-3 opacity-80">
                      <div className="flex items-start gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="break-words">{n.text}</div>
                          <div className="text-xs text-muted mt-0.5">{when(n.created_at)}</div>
                        </div>
                        <button className="shrink-0 btn-ghost !min-h-[40px] !px-3 text-sm" disabled={busy}
                          onClick={() => void move([n], false)}>Вернуть</button>
                      </div>
                    </li>
                  ))}
                </ul>
              )
        )}
        {admin && (
          <button className="btn-ghost w-full mt-4" onClick={() => { close(); navigate('admin'); }}>
            Открыть админ-раздел
          </button>
        )}
      </Sheet>
    </>
  );
}
