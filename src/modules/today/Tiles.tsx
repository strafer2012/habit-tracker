import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { IconDown } from '../../lib/icons';

export interface Tile { id: string; title: string; sub: string; subGold?: boolean; icon: ReactNode; body: ReactNode }

const KEY = 'today:open';

/** Плитки по две в ряд; список открытой плитки раскрывается сразу под её рядом. Открыта одна, выбор запоминается. */
export function Tiles({ tiles }: { tiles: Tile[] }) {
  const [open, setOpen] = useState<string>(() => localStorage.getItem(KEY)
    // первый запуск после обновления: открываем первую группу, если раньше её не сворачивали
    ?? tiles.find((t) => localStorage.getItem(`collapsed:${t.id}`) !== '1')?.id ?? '');
  const refs = useRef(new Map<string, HTMLButtonElement>());
  const hold = useRef<{ id: string; top: number } | null>(null);

  function flip(id: string) {
    const next = open === id ? '' : id;
    hold.current = { id, top: refs.current.get(id)?.getBoundingClientRect().top ?? 0 };
    localStorage.setItem(KEY, next);
    setOpen(next);
  }
  // список выше закрылся — нажатая плитка остаётся под пальцем
  useLayoutEffect(() => {
    const h = hold.current;
    hold.current = null;
    const el = h && refs.current.get(h.id);
    if (h && el) window.scrollBy(0, el.getBoundingClientRect().top - h.top);
  }, [open]);

  const rows: Tile[][] = [];
  for (let i = 0; i < tiles.length; i += 2) rows.push(tiles.slice(i, i + 2));
  return (
    <div className="flex flex-col gap-2.5 mb-3">
      {rows.map((row) => {
        const cur = row.find((t) => t.id === open);
        return (
          <div key={row[0].id} className="flex flex-col gap-2.5">
            <div className={`grid gap-2.5 ${row.length > 1 ? 'grid-cols-2' : 'grid-cols-1'}`}>
              {row.map((t) => {
                const on = t === cur;
                return (
                  <button key={t.id} ref={(el) => { if (el) refs.current.set(t.id, el); else refs.current.delete(t.id); }}
                    onClick={() => flip(t.id)} aria-expanded={on} aria-label={`${t.title}: ${t.sub}`}
                    className={`min-w-0 min-h-[118px] flex flex-col justify-between rounded-2xl border px-3.5 py-3 text-left transition active:scale-[0.98]
                      ${on ? 'bg-sel/15 border-sel/60' : 'bg-surface border-line'}`} style={{ boxShadow: 'var(--card-shadow)' }}>
                    <span className="flex items-start justify-between">
                      {t.icon}
                      <IconDown size={20} className={`transition ${on ? 'text-goldink' : 'text-muted -rotate-90'}`} />
                    </span>
                    <span className="flex items-baseline justify-between gap-2 mt-2">
                      <span className="min-w-0 truncate text-[17px] font-bold tracking-tight">{t.title}</span>
                      <span className={`shrink-0 text-[13px] font-semibold tabular-nums ${t.subGold ? 'text-goldink' : 'text-muted'}`}>{t.sub}</span>
                    </span>
                  </button>
                );
              })}
            </div>
            {cur && <section aria-label={cur.title} className="card overflow-hidden divide-y divide-line">{cur.body}</section>}
          </div>
        );
      })}
    </div>
  );
}
