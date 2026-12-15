import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { getState, isAdmin, updateSettings, useStore } from '../../lib/store';
import { navigate } from '../../lib/router';
import { Sheet } from '../../lib/ui';
import { IconBell } from '../../lib/icons';

// Колокольчик в шапке — у всех участников.
//  • user_notifications — личные (например, «X теперь тоже делает твою привычку»);
//  • admin_notifications — только у админа (новые участники, скрытые фильтром сообщения).
// Один маркер прочтения: settings.notes_read_at.

interface Note { key: string; text: string; created_at: string }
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
    const as = (prefix: string) => (r: Row): Note => ({ key: prefix + r.id, text: r.text, created_at: r.created_at });
    const load = (table: string, prefix: string) => {
      let q = supabase.from(table).select('id, text, created_at').order('created_at', { ascending: false }).limit(LIMIT);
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
  const close = useCallback(() => setOpen(false), []);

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
                  <div className="min-w-0">
                    <div className="font-semibold break-words">{n.text}</div>
                    <div className="text-xs text-muted mt-0.5">{when(n.created_at)}</div>
                  </div>
                </div>
              </li>
            ))}
          </ul>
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
