import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { flagOn, getState, updateSettings, useStore } from '../../lib/store';

/** Счётчик непрочитанных для бейджа на вкладке «Чат» */
export function useChatUnread(onChat: boolean): number {
  const s = useStore();
  const [unread, setUnread] = useState(0);
  const enabled = flagOn('chat');

  useEffect(() => {
    if (!enabled || !s.userId) return;
    supabase.rpc('chat_unread').then(({ data }) => { if (typeof data === 'number') setUnread(data); });
    const ch = supabase.channel('unread')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'chat_messages' }, (p) => {
        const m = p.new as { user_id: string };
        if (m.user_id !== getState().userId && !location.hash.startsWith('#/chat')) setUnread((n) => n + 1);
      })
      .subscribe();
    return () => { void ch.unsubscribe(); };
  }, [enabled, s.userId]);

  useEffect(() => {
    if (!onChat) return;
    setUnread(0);
    void updateSettings({ chat_read_at: new Date().toISOString() });
    return () => { void updateSettings({ chat_read_at: new Date().toISOString() }); };
  }, [onChat]);

  return enabled ? unread : 0;
}
