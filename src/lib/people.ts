import { useSyncExternalStore } from 'react';
import { supabase } from './supabase';

// Общий кеш ников и аватаров других участников (чат, рейтинг).
// Аватар-картинка весит несколько КБ, поэтому сервер отдаёт её «версию» (avatar_v, 8 символов),
// а саму картинку клиент скачивает только при смене версии и хранит в localStorage между запусками.

export interface Person { user_id: string; nickname: string; avatar: string | null; avatar_v: string | null }
type Lite = Pick<Person, 'user_id' | 'nickname' | 'avatar_v'>;

const KEY = 'habits-people-v1';
let people = new Map<string, Person>();
try { people = new Map(Object.entries(JSON.parse(localStorage.getItem(KEY) || '{}'))); } catch { /* пусто */ }
const checked = new Set<string>(); // уже сверены с сервером в этом запуске
const subs = new Set<() => void>();
let version = 0;
let saveTimer: ReturnType<typeof setTimeout> | undefined;

function changed() {
  version++;
  subs.forEach((f) => f());
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try { localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(people))); } catch { /* места нет — не страшно */ }
  }, 500);
}

export function person(id: string): Person | undefined { return people.get(id); }

/** Перерисовка при обновлении кеша */
export function usePeopleVersion(): number {
  return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => version);
}

/** Применить ники/версии (например, из рейтинга) и докачать только изменившиеся аватары */
export async function applyLite(rows: Lite[]): Promise<void> {
  const need: string[] = [];
  let dirty = false;
  for (const r of rows) {
    checked.add(r.user_id);
    const p = people.get(r.user_id);
    if (p && p.avatar_v === r.avatar_v) {
      if (p.nickname !== r.nickname) { people.set(r.user_id, { ...p, nickname: r.nickname }); dirty = true; }
    } else if (!r.avatar_v) {
      people.set(r.user_id, { ...r, avatar: null }); dirty = true;
    } else {
      if (!p) { people.set(r.user_id, { ...r, avatar: null, avatar_v: null }); dirty = true; }
      need.push(r.user_id);
    }
  }
  if (need.length) {
    const { data } = await supabase.from('public_profiles').select('user_id, nickname, avatar, avatar_v').in('user_id', need);
    data?.forEach((p) => people.set(p.user_id, p as Person));
    dirty = true;
  }
  if (dirty) changed();
}

/** Сверить с сервером тех, кого ещё не сверяли в этом запуске (лёгкий запрос без картинок) */
export async function syncPeople(ids: string[]): Promise<void> {
  const todo = [...new Set(ids)].filter((id) => !checked.has(id));
  if (!todo.length) return;
  todo.forEach((id) => checked.add(id));
  const { data, error } = await supabase.from('public_profiles').select('user_id, nickname, avatar_v').in('user_id', todo);
  if (error) { todo.forEach((id) => checked.delete(id)); return; }
  await applyLite(data as Lite[]);
}

/** Сброс при выходе из аккаунта */
export function clearPeople() {
  people = new Map();
  checked.clear();
  try { localStorage.removeItem(KEY); } catch { /* ignore */ }
  changed();
}
