import { useEffect, useState } from 'react';
import { supabase } from '../../lib/supabase';
import { useStore } from '../../lib/store';

interface Badge { code: string; title: string; description: string; icon: string; sort_order: number }

export function BadgesList() {
  const { summary } = useStore();
  const [badges, setBadges] = useState<Badge[]>([]);
  const [mine, setMine] = useState<Set<string>>(new Set());
  useEffect(() => {
    (async () => {
      const [b, u] = await Promise.all([
        supabase.from('badges').select('*').order('sort_order'),
        supabase.from('user_badges').select('badge'),
      ]);
      if (b.data) setBadges(b.data);
      if (u.data) setMine(new Set(u.data.map((x) => x.badge)));
    })();
  }, [summary?.xp_total]);
  if (!badges.length) return null;
  return (
    <div className="grid grid-cols-3 gap-2">
      {badges.map((b) => {
        const has = mine.has(b.code);
        return (
          <div key={b.code} className={`card p-3 text-center ${has ? 'border-gold/50' : 'opacity-50'}`} title={b.description}>
            <div className={`text-2xl mb-1 ${has ? '' : 'grayscale'}`}>{b.icon}</div>
            <div className="text-xs font-semibold leading-tight">{b.title}</div>
          </div>
        );
      })}
    </div>
  );
}
