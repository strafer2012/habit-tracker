// Глобальное состояние приложения: данные пользователя, локальный кеш и офлайн-очередь.
// Отметки применяются в интерфейсе сразу (оптимистично) и отправляются в фоне.
import { useSyncExternalStore } from 'react';
import { clearPeople } from './people';
import { supabase, isNetworkError, errText } from './supabase';
import { addDays, todayIn, type ISODate } from './dates';
import { unknownSchedule } from './schedule';
import { checkForUpdate } from './update';
import type { YearEvent } from './events';
import type { Habit, Profile, Settings, Summary, Theme } from './types';
import { applyTheme } from './theme';
import { dropPushOnSignOut } from './push';
import { toast } from './ui';

export interface Op { habit_id: string; date: ISODate; done: boolean }
export interface Flag { key: string; enabled: boolean; admin_only: boolean; description: string | null }

export interface State {
  status: 'loading' | 'signedOut' | 'ready';
  userId: string | null;
  email: string | null;
  profile: Profile | null;
  settings: Settings | null;
  habits: Habit[];
  events: YearEvent[];        // дни рождения, годовщины (раз в год)
  done: Set<string>;          // ключи `${habitId}|${date}` выполненных отметок
  pending: Op[];              // не отправленные в облако отметки
  syncing: boolean;
  online: boolean;
  summary: Summary | null;
  flags: Record<string, Flag>;
  loadedAt: number;
}

let state: State = {
  status: 'loading', userId: null, email: null, profile: null, settings: null, habits: [], events: [],
  done: new Set(), pending: [], syncing: false, online: typeof navigator === 'undefined' ? true : navigator.onLine,
  summary: null, flags: {}, loadedAt: 0,
};
const listeners = new Set<() => void>();

function set(patch: Partial<State>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}
export function getState() { return state; }
export function useStore(): State {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => state);
}

export const key = (habitId: string, date: ISODate) => `${habitId}|${date}`;
export function isDone(habitId: string, date: ISODate) { return state.done.has(key(habitId, date)); }

export function today(): ISODate {
  return todayIn(state.settings?.timezone || 'Asia/Bangkok');
}

export function isAdmin() { return state.profile?.role === 'admin'; }
export function flagOn(k: string): boolean {
  const f = state.flags[k];
  if (!f) return k === 'xp'; // до загрузки флагов показываем базовое
  return f.enabled && (!f.admin_only || isAdmin());
}

// ---------------- кеш ----------------
const cacheKey = (uid: string) => `cache:${uid}`;
const queueKey = (uid: string) => `queue:${uid}`;

function saveCache() {
  if (!state.userId) return;
  try {
    localStorage.setItem(cacheKey(state.userId), JSON.stringify({
      profile: state.profile, settings: state.settings, habits: state.habits, events: state.events,
      done: [...state.done], summary: state.summary, flags: state.flags, cursor: syncCursor,
    }));
  } catch { /* переполнение — не критично */ }
}
function saveQueue() {
  if (state.userId) localStorage.setItem(queueKey(state.userId), JSON.stringify(state.pending));
}
function loadCache(uid: string) {
  try {
    const c = JSON.parse(localStorage.getItem(cacheKey(uid)) || 'null');
    const q = JSON.parse(localStorage.getItem(queueKey(uid)) || '[]') as Op[];
    if (c) {
      const done = new Set<string>(c.done);
      for (const op of q) op.done ? done.add(key(op.habit_id, op.date)) : done.delete(key(op.habit_id, op.date));
      set({ profile: c.profile, settings: c.settings, habits: c.habits, events: c.events ?? [], done, summary: c.summary, flags: c.flags || {}, pending: q });
      syncCursor = typeof c.cursor === 'string' ? c.cursor : null;
      return true;
    }
    set({ pending: q });
  } catch { /* битый кеш */ }
  return false;
}

// ---------------- загрузка ----------------
// Курсор синхронизации: время последнего изменения отметок, которое мы уже видели.
// При повторных загрузках тянем только изменения после него — трафик почти не растёт с историей.
let syncCursor: string | null = null;
const OVERLAP_MS = 10 * 60 * 1000; // перекрытие на случай задержек фиксации транзакций

async function fetchLogs(uid: string): Promise<Set<string>> {
  const page = 1000;
  const incremental = syncCursor !== null;
  const out = incremental ? new Set(state.done) : new Set<string>();
  const since = incremental ? new Date(new Date(syncCursor!).getTime() - OVERLAP_MS).toISOString() : null;
  let cursor = syncCursor;
  for (let from = 0; ; from += page) {
    let q = supabase.from('habit_logs').select('habit_id, date, done, updated_at').eq('user_id', uid);
    q = since ? q.gt('updated_at', since) : q.eq('done', true);
    const { data, error } = await q.order('updated_at').order('habit_id').range(from, from + page - 1);
    if (error) throw error;
    for (const r of data) {
      const k = key(r.habit_id, r.date);
      r.done ? out.add(k) : out.delete(k);
      if (!cursor || r.updated_at > cursor) cursor = r.updated_at;
    }
    if (data.length < page) break;
  }
  syncCursor = cursor ?? new Date(0).toISOString();
  return out;
}

/** Полная перезагрузка отметок (например, после импорта) */
export async function fullResync() {
  syncCursor = null;
  await refresh();
}

export async function refresh() {
  const uid = state.userId;
  if (!uid) return;
  try {
    const [p, s, h, d, f, ev] = await Promise.all([
      supabase.from('profiles').select('*').eq('user_id', uid).single(),
      supabase.from('settings').select('*').eq('user_id', uid).single(),
      supabase.from('habits').select('*').eq('user_id', uid).order('sort_order').order('created_at'),
      fetchLogs(uid),
      supabase.from('feature_flags').select('*'),
      supabase.from('events').select(EVENT_COLS).limit(200),
    ]);
    if (p.error) throw p.error;
    if (s.error) throw s.error;
    if (h.error) throw h.error;
    const done = d;
    for (const op of state.pending) op.done ? done.add(key(op.habit_id, op.date)) : done.delete(key(op.habit_id, op.date));
    const flags: Record<string, Flag> = {};
    (f.data || []).forEach((x: Flag) => { flags[x.key] = x; });
    set({ profile: p.data, settings: s.data, habits: h.data, events: (ev.data as YearEvent[] | null) ?? state.events, done, flags, online: true, loadedAt: Date.now() });
    applyTheme(p.data.theme);
    saveCache();
    void refreshSummary();
    void flush();
    void archiveFinished();
    if ((h.data as Habit[]).some(unknownSchedule)) checkForUpdate(true);
  } catch (e) {
    if (isNetworkError(e)) set({ online: false });
    else toast(errText(e));
  }
}

let summaryTimer: ReturnType<typeof setTimeout> | undefined;
export function refreshSummary(delay = 0) {
  clearTimeout(summaryTimer);
  summaryTimer = setTimeout(async () => {
    const { data, error } = await supabase.rpc('my_summary');
    if (!error && data?.[0]) {
      set({ summary: data[0] as Summary });
      saveCache();
    }
  }, delay);
}

// ---------------- отметки ----------------
export function toggle(habitId: string, date: ISODate) {
  const k = key(habitId, date);
  const done = new Set(state.done);
  const now = !done.has(k);
  now ? done.add(k) : done.delete(k);
  const pending = [...state.pending.filter((o) => key(o.habit_id, o.date) !== k), { habit_id: habitId, date, done: now }];
  set({ done, pending });
  saveQueue();
  saveCache();
  if (navigator.vibrate) navigator.vibrate(8);
  void flush();
}

let flushing = false;
export async function flush() {
  if (flushing || !state.userId || state.pending.length === 0) return;
  flushing = true;
  set({ syncing: true });
  try {
    while (state.pending.length) {
      const op = state.pending[0];
      const { error } = await supabase.from('habit_logs').upsert(
        { user_id: state.userId, habit_id: op.habit_id, date: op.date, done: op.done },
        { onConflict: 'habit_id,date' },
      );
      if (error) {
        if (isNetworkError(error)) { set({ online: false }); break; }
        toast(errText(error));
        // отклонено сервером — возвращаем как было
        const done = new Set(state.done);
        op.done ? done.delete(key(op.habit_id, op.date)) : done.add(key(op.habit_id, op.date));
        set({ done });
      }
      // убираем только эту операцию (пока шёл запрос, могли добавиться новые)
      const first = state.pending[0];
      if (first === op) set({ pending: state.pending.slice(1) });
      saveQueue();
      set({ online: true });
    }
    saveCache();
    refreshSummary(400);
  } catch (e) {
    if (isNetworkError(e)) set({ online: false });
  } finally {
    flushing = false;
    set({ syncing: false });
  }
}

// ---------------- привычки ----------------
export async function saveHabit(h: Partial<Habit> & { id?: string }): Promise<Habit | null> {
  const { id, ...patch } = h;
  delete (patch as Partial<Habit>).user_id;
  delete (patch as Partial<Habit>).created_at;
  delete (patch as Partial<Habit>).copied_from;
  const q = id
    ? supabase.from('habits').update(patch).eq('id', id).select().single()
    : supabase.from('habits').insert({ ...patch, user_id: state.userId }).select().single();
  const { data, error } = await q;
  if (error) { toast(errText(error)); return null; }
  const habits = id ? state.habits.map((x) => (x.id === id ? data : x)) : [...state.habits, data];
  set({ habits });
  saveCache();
  return data as Habit;
}

// ---------------- события раз в год ----------------
const EVENT_COLS = 'id, title, kind, month, day, year, remind_at, remind_before';
export async function saveEvent({ id, ...patch }: Omit<YearEvent, 'id'> & { id?: string }): Promise<boolean> {
  const q = id
    ? supabase.from('events').update(patch).eq('id', id).select(EVENT_COLS).single()
    : supabase.from('events').insert(patch).select(EVENT_COLS).single();
  const { data, error } = await q;
  if (error) { toast(errText(error)); return false; }
  const e = data as YearEvent;
  set({ events: [...state.events.filter((x) => x.id !== e.id), e] });
  saveCache();
  return true;
}
/** Добавить сразу много (импорт дней рождения) */
export async function addEvents(list: Omit<YearEvent, 'id'>[]): Promise<boolean> {
  const { data, error } = await supabase.from('events').insert(list).select(EVENT_COLS);
  if (error) { toast(errText(error)); return false; }
  set({ events: [...state.events, ...(data as YearEvent[])] });
  saveCache();
  return true;
}
export async function deleteEvent(id: string): Promise<boolean> {
  const { error } = await supabase.from('events').delete().eq('id', id);
  if (error) { toast(errText(error)); return false; }
  set({ events: state.events.filter((x) => x.id !== id) });
  saveCache();
  return true;
}

/** Разовые привычки «по числам» после последней даты уходят в архив (история остаётся) */
async function archiveFinished() {
  const t = today();
  for (const h of state.habits) {
    if (h.end_date && !h.archived_at && h.end_date < t) {
      await saveHabit({ id: h.id, archived_at: addDays(h.end_date, 1) });
    }
  }
}

/** «Взять себе» чужую публичную привычку: копию создаёт сервер, автору уходит уведомление */
export async function copyHabit(src: string, p: {
  category: string; schedule_type: Habit['schedule_type']; weekdays: number[]; times_per_week: number | null;
  month_days: number[];
}): Promise<Habit | null> {
  const { data, error } = await supabase.rpc('copy_habit', {
    src, p_category: p.category, p_schedule_type: p.schedule_type,
    p_weekdays: p.schedule_type === 'weekdays' ? [...p.weekdays].sort() : [],
    p_times: p.schedule_type === 'times_per_week' ? p.times_per_week : null,
    p_month_days: p.schedule_type === 'monthdays' ? [...p.month_days].sort((a, b) => a - b) : null,
  });
  if (error) { toast(errText(error)); return null; }
  const h = data as Habit;
  set({ habits: [...state.habits, h] });
  saveCache();
  return h;
}

/** Отметить разом прошлые дни привычки; возвращает число новых отметок, null — ошибка (уже показана) */
export async function fillPast(habitId: string, start: ISODate, days: ISODate[]): Promise<number | null> {
  const { data, error } = await supabase.rpc('fill_past', { p_habit: habitId, p_start: start, p_days: days });
  if (error) { toast(errText(error)); return null; }
  await fullResync();
  refreshSummary();
  return data as number;
}

export async function reorder(ids: string[]) {
  const order = new Map(ids.map((id, i) => [id, (i + 1) * 10]));
  const changed = state.habits.filter((h) => order.has(h.id) && order.get(h.id) !== h.sort_order);
  const habits = state.habits.map((h) => (order.has(h.id) ? { ...h, sort_order: order.get(h.id)! } : h))
    .sort((a, b) => a.sort_order - b.sort_order);
  set({ habits });
  saveCache();
  const results = await Promise.all(changed.map((h) =>
    supabase.from('habits').update({ sort_order: order.get(h.id) }).eq('id', h.id)));
  const err = results.find((r) => r.error)?.error;
  if (err) toast(errText(err));
}

// ---------------- профиль и настройки ----------------
export async function updateProfile(patch: Partial<Pick<Profile, 'nickname' | 'avatar' | 'theme' | 'show_in_leaderboard'>>) {
  if (!state.profile) return false;
  const prev = state.profile;
  set({ profile: { ...prev, ...patch } });
  if (patch.theme) applyTheme(patch.theme as Theme);
  const { error } = await supabase.from('profiles').update(patch).eq('user_id', prev.user_id);
  if (error) {
    set({ profile: prev });
    toast(errText(error));
    return false;
  }
  saveCache();
  return true;
}

export async function updateSettings(patch: Partial<Omit<Settings, 'user_id'>>) {
  if (!state.settings) return false;
  const prev = state.settings;
  set({ settings: { ...prev, ...patch } });
  const { error } = await supabase.from('settings').update(patch).eq('user_id', prev.user_id);
  if (error) {
    set({ settings: prev });
    toast(errText(error));
    return false;
  }
  saveCache();
  if ('soft_streak' in patch) refreshSummary();
  return true;
}

export function setFlags(rows: Flag[]) {
  const flags: Record<string, Flag> = {};
  rows.forEach((x) => { flags[x.key] = x; });
  set({ flags });
  saveCache();
}

// ---------------- сессия ----------------
let flagsChannel: ReturnType<typeof supabase.channel> | null = null;

async function onSession(uid: string | null, email: string | null) {
  if (uid === state.userId && state.status === 'ready') return;
  if (!uid) {
    syncCursor = null;
    flagsChannel?.unsubscribe();
    flagsChannel = null;
    set({ status: 'signedOut', userId: null, email: null, profile: null, settings: null, habits: [], events: [], done: new Set(), pending: [], summary: null });
    return;
  }
  set({ userId: uid, email });
  syncCursor = null;
  const cached = loadCache(uid);
  if (cached) set({ status: 'ready' });
  await refresh();
  if (state.profile) set({ status: 'ready' });
  else if (!cached) set({ status: 'ready' });

  // флаги функций меняются без деплоя — слушаем их в реальном времени
  flagsChannel?.unsubscribe();
  flagsChannel = supabase.channel('flags')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'feature_flags' }, async () => {
      const { data } = await supabase.from('feature_flags').select('*');
      if (data) setFlags(data);
    })
    .subscribe();
}

export function initStore() {
  supabase.auth.getSession().then(({ data }) => {
    void onSession(data.session?.user.id ?? null, data.session?.user.email ?? null);
  });
  supabase.auth.onAuthStateChange((_e, session) => {
    setTimeout(() => void onSession(session?.user.id ?? null, session?.user.email ?? null), 0);
  });
  window.addEventListener('online', () => { set({ online: true }); void flush(); void refresh(); });
  window.addEventListener('offline', () => set({ online: false }));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && state.userId) {
      void flush();
      // если приложение долго было в фоне — подтянуть изменения с других устройств
      if (Date.now() - state.loadedAt > 60_000) void refresh();
    }
  });
  setInterval(() => { if (state.pending.length) void flush(); }, 30_000);
}

export async function signOut() {
  await dropPushOnSignOut();
  clearPeople();
  if (state.pending.length) await flush();
  if (state.userId) {
    localStorage.removeItem(cacheKey(state.userId));
  }
  await supabase.auth.signOut();
}
