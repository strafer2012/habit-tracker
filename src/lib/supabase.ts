import { createClient } from '@supabase/supabase-js';

export const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const configured = Boolean(url && key);

// Ссылка из письма «Сброс пароля» открывает сайт с #access_token=…&type=recovery
// (или #error_code=… если ссылка устарела). Запоминаем это до того, как клиент разберёт и уберёт хеш.
const startHash = typeof location !== 'undefined' ? location.hash : '';
export const recoveryLink = /type=recovery/.test(startHash);
export const authLinkError: string | null = /error_code=|error=/.test(startHash)
  ? (/otp_expired/.test(startHash)
    ? 'Ссылка из письма устарела или уже использована. Запроси новую.'
    : 'Ссылка из письма не сработала. Запроси новую.')
  : null;
if (authLinkError) history.replaceState(null, '', location.pathname + location.search);

// Сессия хранится в localStorage и обновляется автоматически — вход держится неделями.
export const supabase = createClient(url || 'http://localhost', key || 'missing', {
  auth: { persistSession: true, autoRefreshToken: true, storageKey: 'habits-auth' },
});

/** Ошибка сети (нет связи) — такие операции ставим в очередь */
export function isNetworkError(e: unknown): boolean {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return true;
  const m = String((e as { message?: string })?.message ?? e);
  return /Failed to fetch|NetworkError|Load failed|network|fetch failed/i.test(m);
}

/** Человеческое сообщение из ошибки Postgres / Auth */
export function errText(e: unknown): string {
  const m = String((e as { message?: string })?.message ?? e ?? 'Ошибка');
  if (/Invalid login credentials/i.test(m)) return 'Неверный email или пароль';
  if (/Database error saving new user/i.test(m)) return 'Не получилось зарегистрироваться: проверь код приглашения и ник';
  if (/User already registered/i.test(m)) return 'Такой email уже зарегистрирован';
  if (/should be different from the old/i.test(m)) return 'Новый пароль совпадает со старым — придумай другой';
  if (/only request this after|rate limit/i.test(m)) return 'Слишком часто. Подожди минуту и попробуй снова';
  if (/Password should be at least/i.test(m)) return 'Пароль слишком короткий (минимум 6 символов)';
  if (/profiles_nickname_key|duplicate key.*nickname/i.test(m)) return 'Этот ник уже занят';
  if (isNetworkError(e)) return 'Нет связи с сервером';
  return m;
}
