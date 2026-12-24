import { useEffect, useRef, useState } from 'react';
import { useStore, reorder, saveHabit, today } from '../../lib/store';
import { navigate, useRoute } from '../../lib/router';
import { scheduleLabel } from '../../lib/schedule';
import { IconDown, IconGrip, IconPlus, IconUp } from '../../lib/icons';
import { Screen, Segmented, toast } from '../../lib/ui';
import type { Habit } from '../../lib/types';
import { CircleNo, groupByCategory, useHabitNumbers } from './categories';
import { CopiedChip } from './CopiedFrom';
import { HabitForm } from './HabitForm';
import { EventForm, EventsTab } from '../events/Events';

export function HabitsScreen() {
  const s = useStore();
  const { param } = useRoute();
  const [editing, setEditing] = useState<Habit | 'new' | null>(null);
  const tab = param === 'events' ? 'events' : 'habits';
  const [newEvent, setNewEvent] = useState(false);
  const [showArchive, setShowArchive] = useState(false);

  useEffect(() => {
    if (param === 'new') setEditing('new');
  }, [param]);

  const active = s.habits.filter((h) => !h.archived_at);
  const archived = s.habits.filter((h) => h.archived_at);
  const groups = groupByCategory(active);

  function move(group: Habit[], from: number, to: number) {
    if (to < 0 || to >= group.length || from === to) return;
    const g = [...group];
    const [x] = g.splice(from, 1);
    g.splice(to, 0, x);
    const ids = groups.flatMap(([, list]) => (list === group ? g : list)).map((h) => h.id);
    void reorder(ids);
  }

  const close = () => { setEditing(null); if (param === 'new') navigate('habits'); };

  return (
    <Screen
      title="Привычки"
      right={<button className="btn-gold !px-3" onClick={() => (tab === 'events' ? setNewEvent(true) : setEditing('new'))}>
        <IconPlus size={20} /> {tab === 'events' ? 'Событие' : 'Привычка'}</button>}
    >
      <div className="mb-4">
        <Segmented value={tab} onChange={(t) => navigate('habits', t === 'events' ? 'events' : undefined)} options={[
          { value: 'habits', label: `Привычки · ${active.length}` },
          { value: 'events', label: `События · ${s.events.length}` },
        ]} />
      </div>
      {newEvent && <EventForm event={null} onClose={() => setNewEvent(false)} />}
      {tab === 'events' ? <EventsTab /> : <>
      {active.length === 0 && (
        <div className="card p-5 text-center text-muted mb-4">Пока пусто. Добавь первую привычку.</div>
      )}
      {groups.map(([cat, list]) => (
        <section key={cat} className="mb-6">
          <h2 className="text-xs font-bold uppercase tracking-[0.2em] text-goldink mb-2 px-1 min-h-[24px] flex items-end">{cat}</h2>
          <DragList items={list} onMove={(a, b) => move(list, a, b)} onOpen={(h) => navigate('habit', h.id)} />
        </section>
      ))}

      {archived.length > 0 && (
        <section className="mt-8">
          <button className="w-full flex items-center justify-between min-h-[48px] px-1 text-muted font-bold" onClick={() => setShowArchive(!showArchive)} aria-expanded={showArchive}>
            Архив ({archived.length})
            <IconDown size={20} className={showArchive ? '' : '-rotate-90'} />
          </button>
          {showArchive && (
            <div className="flex flex-col gap-2 mt-1">
              {archived.map((h) => (
                <div key={h.id} className="card flex items-center gap-3 px-4 py-3">
                  <button className="flex-1 min-w-0 text-left min-h-[44px]" onClick={() => navigate('habit', h.id)}>
                    <div className="font-semibold break-words">{h.title}</div>
                    <div className="text-xs text-muted">в архиве с {h.archived_at}</div>
                  </button>
                  <button className="btn-ghost !min-h-[40px] !px-3 text-sm" onClick={async () => {
                    if (await saveHabit({ id: h.id, archived_at: null })) toast('Привычка возвращена');
                  }}>Вернуть</button>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {editing && (
        <HabitForm
          habit={editing === 'new' ? null : editing}
          onClose={close}
          defaultStart={today()}
        />
      )}
      </>}
    </Screen>
  );
}

/** Список с перетаскиванием за «ручку» и запасными кнопками вверх/вниз */
function DragList({ items, onMove, onOpen }: { items: Habit[]; onMove: (from: number, to: number) => void; onOpen: (h: Habit) => void }) {
  const nums = useHabitNumbers();
  const [drag, setDrag] = useState<{ index: number; dy: number; target: number } | null>(null);
  const start = useRef({ y: 0, h: 72 });

  return (
    <div className="flex flex-col gap-2 select-none">
      {items.map((h, i) => {
        const isDragged = drag?.index === i;
        let shift = 0;
        if (drag && !isDragged) {
          if (drag.index < i && drag.target >= i) shift = -start.current.h;
          if (drag.index > i && drag.target <= i) shift = start.current.h;
        }
        return (
          <div
            key={h.id}
            className={`card flex items-center gap-1 pr-1 transition-transform ${isDragged ? 'z-10 relative shadow-xl border-sel/50 !transition-none' : ''}`}
            style={{ transform: `translateY(${isDragged ? drag!.dy : shift}px)` }}
          >
            <span
              className="w-11 self-stretch grid place-items-center text-muted cursor-grab touch-none"
              aria-label="Перетащить"
              onPointerDown={(e) => {
                const row = (e.currentTarget.parentElement as HTMLElement);
                start.current = { y: e.clientY, h: row.offsetHeight + 8 };
                e.currentTarget.setPointerCapture(e.pointerId);
                setDrag({ index: i, dy: 0, target: i });
              }}
              onPointerMove={(e) => {
                if (!drag || drag.index !== i) return;
                const dy = e.clientY - start.current.y;
                const target = Math.max(0, Math.min(items.length - 1, i + Math.round(dy / start.current.h)));
                setDrag({ index: i, dy, target });
              }}
              onPointerUp={() => {
                if (drag && drag.index === i) onMove(i, drag.target);
                setDrag(null);
              }}
              onPointerCancel={() => setDrag(null)}
            ><IconGrip size={20} /></span>
            <span className="shrink-0 w-8 h-8 rounded-full grid place-items-center border-2 border-muted/40 mr-2" aria-hidden><CircleNo n={nums.get(h.id)} /></span>
            <button className="flex-1 min-w-0 text-left py-3 min-h-[60px]" onClick={() => onOpen(h)}>
              <div className="font-semibold break-words leading-snug">{h.title}<CopiedChip id={h.copied_from} /></div>
              <div className="text-xs text-muted mt-0.5">
                {scheduleLabel(h)}
                {h.pause_from && ` · пауза с ${h.pause_from}${h.pause_to ? ` по ${h.pause_to}` : ''}`}
                {h.remind_at && ` · ⏰ ${h.remind_at.slice(0, 5)}`}
                {h.is_public && ' · публичная'}
              </div>
            </button>
            <div className="flex flex-col">
              <button className="w-10 h-9 grid place-items-center text-muted disabled:opacity-20" disabled={i === 0} onClick={() => onMove(i, i - 1)} aria-label="Выше"><IconUp size={18} /></button>
              <button className="w-10 h-9 grid place-items-center text-muted disabled:opacity-20" disabled={i === items.length - 1} onClick={() => onMove(i, i + 1)} aria-label="Ниже"><IconDown size={18} /></button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
