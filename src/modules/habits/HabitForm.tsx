import { useState } from 'react';
import { saveHabit, today, useStore } from '../../lib/store';
import { Field, Sheet, Toggle, toast } from '../../lib/ui';
import { IconArchive } from '../../lib/icons';
import type { Habit, ScheduleType } from '../../lib/types';
import { CategoryPicker, ScheduleFields } from './HabitFields';
import { CopiedFrom } from './CopiedFrom';
import { ReminderField } from './ReminderField';
import { allCategories } from './categories';

export function HabitForm({ habit, onClose, defaultStart }: { habit: Habit | null; onClose: () => void; defaultStart: string }) {
  const s = useStore();
  const [title, setTitle] = useState(habit?.title ?? '');
  const [category, setCategory] = useState(habit?.category ?? 'Тело');
  const [newCat, setNewCat] = useState('');
  const [type, setType] = useState<ScheduleType>(habit?.schedule_type ?? 'daily');
  const [weekdays, setWeekdays] = useState<number[]>(habit?.weekdays ?? [1, 3, 5]);
  const [times, setTimes] = useState(habit?.times_per_week ?? 3);
  const [start, setStart] = useState(habit?.start_date ?? defaultStart);
  const [pause, setPause] = useState(!!habit?.pause_from);
  const [pauseFrom, setPauseFrom] = useState(habit?.pause_from ?? today());
  const [pauseTo, setPauseTo] = useState(habit?.pause_to ?? '');
  const [note, setNote] = useState(habit?.note ?? '');
  const [isPublic, setIsPublic] = useState(habit?.is_public ?? false);
  const [remind, setRemind] = useState(!!habit?.remind_at);
  const [remindAt, setRemindAt] = useState(habit?.remind_at?.slice(0, 5) ?? '09:00');
  const [busy, setBusy] = useState(false);
  const cats = allCategories(s.habits);

  async function submit() {
    const t = title.trim();
    if (!t) return toast('Напиши название');
    if (type === 'weekdays' && weekdays.length === 0) return toast('Выбери хотя бы один день недели');
    const cat = (newCat.trim() || category).slice(0, 30);
    setBusy(true);
    const ok = await saveHabit({
      id: habit?.id,
      title: t.slice(0, 80),
      category: cat,
      schedule_type: type,
      weekdays: type === 'weekdays' ? [...weekdays].sort() : [],
      times_per_week: type === 'times_per_week' ? times : null,
      start_date: start,
      pause_from: pause ? pauseFrom : null,
      pause_to: pause && pauseTo ? pauseTo : null,
      note: note.trim() || null,
      is_public: isPublic,
      remind_at: remind && remindAt ? remindAt : null,
      ...(habit ? {} : { sort_order: (Math.max(0, ...s.habits.map((h) => h.sort_order)) + 10) }),
    });
    setBusy(false);
    if (ok) { toast(habit ? 'Сохранено' : 'Привычка добавлена'); onClose(); }
  }

  async function archive() {
    if (!habit) return;
    if (!confirm('Убрать привычку в архив? История отметок сохранится.')) return;
    const ok = await saveHabit({ id: habit.id, archived_at: today() });
    if (ok) { toast('Привычка в архиве'); onClose(); }
  }

  return (
    <Sheet open onClose={onClose} title={habit ? 'Изменить привычку' : 'Новая привычка'}>
      <Field label="Название">
        <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} autoFocus={!habit} />
      </Field>

      {habit?.copied_from && <CopiedFrom id={habit.copied_from} />}
      <CategoryPicker cats={cats} category={category} setCategory={setCategory} newCat={newCat} setNewCat={setNewCat} />
      <ScheduleFields type={type} setType={setType} weekdays={weekdays} setWeekdays={setWeekdays} times={times} setTimes={setTimes} />

      <Field label="Считать с даты">
        <input className="input" type="date" value={start} onChange={(e) => setStart(e.target.value)} />
      </Field>

      <div className="card px-4 mb-4">
        <Toggle checked={pause} onChange={setPause} label="Пауза" hint="Болезнь, поездка. Дни паузы не ломают серию." />
        {pause && (
          <div className="grid grid-cols-2 gap-2 pb-4">
            <label><span className="label">С</span><input className="input" type="date" value={pauseFrom} onChange={(e) => setPauseFrom(e.target.value)} /></label>
            <label><span className="label">По (необяз.)</span><input className="input" type="date" value={pauseTo} min={pauseFrom} onChange={(e) => setPauseTo(e.target.value)} /></label>
          </div>
        )}
      </div>

      <ReminderField on={remind} setOn={setRemind} time={remindAt} setTime={setRemindAt} />

      <Field label="Заметка">
        <textarea className="input py-3 min-h-[80px]" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
      </Field>

      <div className="card px-4 mb-5">
        <Toggle checked={isPublic} onChange={setIsPublic} label="Публичная привычка"
          hint="Название и серию увидят участники в рейтинге. По умолчанию названия скрыты." />
      </div>

      <button className="btn-gold w-full mb-3" disabled={busy} onClick={submit}>{habit ? 'Сохранить' : 'Добавить'}</button>
      {habit && (
        <button className="btn-ghost w-full" onClick={archive}><IconArchive size={20} /> В архив</button>
      )}
    </Sheet>
  );
}
