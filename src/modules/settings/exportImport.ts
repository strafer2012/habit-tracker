import { supabase } from '../../lib/supabase';
import { getState, fullResync } from '../../lib/store';
import type { YearEvent } from '../../lib/events';
import type { Habit } from '../../lib/types';

interface LogRow { habit_id: string; date: string; done: boolean; note: string | null; xp?: number }

async function allLogs(): Promise<LogRow[]> {
  const uid = getState().userId!;
  const out: LogRow[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase.from('habit_logs').select('habit_id, date, done, note, xp')
      .eq('user_id', uid).order('date').range(from, from + 999);
    if (error) throw error;
    out.push(...data);
    if (data.length < 1000) break;
  }
  return out;
}

function download(name: string, content: string, type: string) {
  const blob = new Blob([content], { type });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

const stamp = () => new Date().toISOString().slice(0, 10);

export async function exportJSON() {
  const s = getState();
  const logs = await allLogs();
  const { data: xp } = await supabase.from('xp_events').select('date, kind, habit_id, milestone, badge, points').order('date');
  const payload = {
    app: 'habit-tracker', version: 1, exported_at: new Date().toISOString(),
    profile: s.profile && { nickname: s.profile.nickname, theme: s.profile.theme },
    settings: s.settings && { timezone: s.settings.timezone, soft_streak: s.settings.soft_streak },
    habits: s.habits, events: s.events, logs, xp_events: xp ?? [],
  };
  download(`habits-${stamp()}.json`, JSON.stringify(payload, null, 2), 'application/json');
}

export async function exportCSV() {
  const s = getState();
  const logs = await allLogs();
  const byId = new Map(s.habits.map((h) => [h.id, h]));
  const esc = (v: string) => `"${v.replace(/"/g, '""')}"`;
  const rows = ['date,habit,category,done,note'];
  for (const l of logs) {
    const h = byId.get(l.habit_id);
    rows.push([l.date, esc(h?.title ?? l.habit_id), esc(h?.category ?? ''), l.done ? '1' : '0', esc(l.note ?? '')].join(','));
  }
  download(`habits-${stamp()}.csv`, '﻿' + rows.join('\n'), 'text/csv;charset=utf-8');
}

/** Импорт из JSON-экспорта. Привычки с тем же id обновляют отметки, новые создаются. */
export async function importJSON(file: File): Promise<string> {
  const data = JSON.parse(await file.text());
  if (!Array.isArray(data.habits) || !Array.isArray(data.logs)) throw new Error('Это не файл экспорта привычек');
  const s = getState();
  const mine = new Map(s.habits.map((h) => [h.id, h]));
  const idMap = new Map<string, string>();
  let created = 0;
  for (const h of data.habits as Habit[]) {
    if (mine.has(h.id)) { idMap.set(h.id, h.id); continue; }
    const { data: row, error } = await supabase.from('habits').insert({
      user_id: s.userId, title: h.title, category: h.category, schedule_type: h.schedule_type,
      weekdays: h.weekdays ?? [], times_per_week: h.times_per_week, start_date: h.start_date,
      month_days: h.month_days ?? [], month_repeat: h.month_repeat ?? true,
      remind_before: h.remind_before ?? null, end_date: h.end_date ?? null,
      archived_at: h.archived_at, sort_order: h.sort_order, note: h.note,
      pause_from: h.pause_from, pause_to: h.pause_to, is_public: false,
    }).select('id').single();
    if (error) throw error;
    idMap.set(h.id, row.id);
    created++;
  }
  const today = new Date().toISOString().slice(0, 10);
  const logs = (data.logs as LogRow[])
    .filter((l) => idMap.has(l.habit_id) && l.date <= today)
    .map((l) => ({ user_id: s.userId, habit_id: idMap.get(l.habit_id)!, date: l.date, done: !!l.done, note: l.note ?? null }));
  for (let i = 0; i < logs.length; i += 500) {
    const { error } = await supabase.from('habit_logs').upsert(logs.slice(i, i + 500), { onConflict: 'habit_id,date' });
    if (error) throw error;
  }
  // события: уже существующие (то же название и дата) не дублируем
  const have = new Set(s.events.map((e) => `${e.title}|${e.month}|${e.day}`));
  const events = ((data.events ?? []) as YearEvent[]).filter((e) => !have.has(`${e.title}|${e.month}|${e.day}`))
    .map(({ title, kind, month, day, year, remind_at, remind_before }) => ({ title, kind, month, day, year, remind_at, remind_before }));
  if (events.length) {
    const { error } = await supabase.from('events').insert(events);
    if (error) throw error;
  }
  await fullResync();
  return `Импортировано: ${created} новых привычек, ${logs.length} отметок${events.length ? `, ${events.length} событий` : ''}`;
}
