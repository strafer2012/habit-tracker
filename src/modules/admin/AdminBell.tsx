import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { getState, updateSettings, useStore } from '../../lib/store';
import { navigate } from '../../lib/router';
import { Sheet } from '../../lib/ui';
import { IconBell } from '../../lib/icons';

interface Note { id: number; kind: string; text: string; created_at: string }

const LIMIT = 30;

function when(iso: string): string {
  return new Date(iso).toLocaleString('ru-RU', {
    timeZone: getState().settings?.timezone ?? 'Asia/Bangkok',
    day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit',
  });
}

/** Колокольчик админа в шапке: новые участники и по какой ссылке пришли */
export function AdminBell() {
  const s = useStore();
  const [items, setItems] = useState<Note[]>([]);
  const [open, setOpen] = useState(false);
  const readAt = s.settings?.admin_read_at ?? null;
  // Время прочтения на момент открытия — чтобы новые подсвечивались, пока список открыт
  const [seenBefore, setSeenBefore] = useState<string | null>(null);

  useEffect(() => {
    if (!s.userId) return;
    supabase.from('admin_notifications').select('id, kind, text, created_at')
      .order('created_at', { ascending: false }).limit(LIMIT)
      .then(({ data }) => { if (data) setItems(data as Note[]); });
    const ch = supabase.channel('admin-notes')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'admin_notifications' }, (p) => {
        const n = p.new as Note;
        setItems((xs) => (xs.some((x) => x.id === n.id) ? xs : [n, ...xs].slice(0, LIMIT)));
      })
      .subscribe();
    return () => { void ch.unsubscribe(); };
  }, [s.userId]);

  const isNew = (n: Note, ref: string | null) => !ref || Date.parse(n.created_at) > Date.parse(ref);
  const unread = items.filter((n) => isNew(n, readAt)).length;

  const show = () => {
    setSeenBefore(readAt);
    setOpen(true);
    if (unread) void updateSettings({ admin_read_at: new Date().toISOString() });
  };
  const close = useCallback(() => setOpen(false), []);

  return (
    <>
      <button
        className="relative w-11 h-11 grid place-items-center rounded-full text-muted hover:text-ink"
        onClick={show}
        aria-label={unread ? `Уведомления админа: ${unread} новых` : 'Уведомления админа'}
        title="Уведомления админа"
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
          <p className="text-muted">Пока пусто. Здесь появятся новые участники (и по какой ссылке пришли) и скрытые фильтром сообщения чата.</p>
        ) : (
          <ul className="flex flex-col gap-2">
            {items.map((n) => (
              <li key={n.id} className={`card p-3 ${isNew(n, seenBefore) ? 'border-gold/70' : ''}`}>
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
        <button className="btn-ghost w-full mt-4" onClick={() => { close(); navigate('admin'); }}>
          Открыть админ-раздел
        </button>
      </Sheet>
    </>
  );
}
