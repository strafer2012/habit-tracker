import { useSyncExternalStore } from 'react';
import { supabase, recoveryLink } from '../../lib/supabase';

// Режим «задай новый пароль»: включается, когда человек пришёл по ссылке из письма сброса.
// Держим флаг в sessionStorage, чтобы он пережил перезагрузку вкладки.
const KEY = 'habits-recovery';
let on = recoveryLink || sessionStorage.getItem(KEY) === '1';
if (on) sessionStorage.setItem(KEY, '1');
const subs = new Set<() => void>();
function set(v: boolean) {
  on = v;
  if (v) sessionStorage.setItem(KEY, '1'); else sessionStorage.removeItem(KEY);
  subs.forEach((f) => f());
}
supabase.auth.onAuthStateChange((e) => {
  if (e === 'PASSWORD_RECOVERY') set(true);
  if (e === 'SIGNED_OUT') set(false);
});
export const endRecovery = () => set(false);
export function useRecovery() {
  return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => on);
}
