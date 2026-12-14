import { useState } from 'react';
import { saveHabit, today, useStore } from '../../lib/store';
import { IconPlus } from '../../lib/icons';
import { navigate } from '../../lib/router';
import { toast } from '../../lib/ui';

// Готовые шаблоны для новых участников (раздел 17 ТЗ)
export const TEMPLATES: { title: string; category: string }[] = [
  { title: 'Приседания', category: 'Тело' },
  { title: 'Отжимания', category: 'Тело' },
  { title: 'Упражнения на пресс', category: 'Тело' },
  { title: 'Прогулка', category: 'Тело' },
  { title: 'Выпить 2 литра воды', category: 'Тело' },
  { title: 'Английский', category: 'Голова' },
  { title: 'Чтение', category: 'Голова' },
];

export function StarterTemplates() {
  const s = useStore();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const flip = (t: string) => {
    const n = new Set(picked);
    n.has(t) ? n.delete(t) : n.add(t);
    setPicked(n);
  };
  async function add() {
    setBusy(true);
    let i = s.habits.length;
    for (const t of TEMPLATES.filter((x) => picked.has(x.title))) {
      i++;
      await saveHabit({ title: t.title, category: t.category, schedule_type: 'daily', weekdays: [], start_date: today(), sort_order: i * 10 });
    }
    setBusy(false);
    toast('Привычки добавлены');
  }
  return (
    <div className="card p-5">
      <div className="h2 mb-1">Добавь первую привычку</div>
      <p className="text-muted mb-4">Выбери готовые или создай свою. Потом всё можно поменять.</p>
      <div className="flex flex-wrap gap-2 mb-5">
        {TEMPLATES.map((t) => (
          <button key={t.title} className={`chip ${picked.has(t.title) ? 'chip-on' : ''}`} onClick={() => flip(t.title)} aria-pressed={picked.has(t.title)}>
            {t.title}
          </button>
        ))}
      </div>
      <div className="flex flex-col gap-2">
        <button className="btn-gold" disabled={!picked.size || busy} onClick={add}>
          Добавить выбранные{picked.size ? ` (${picked.size})` : ''}
        </button>
        <button className="btn-ghost" onClick={() => navigate('habits', 'new')}><IconPlus size={20} /> Своя привычка</button>
      </div>
    </div>
  );
}
