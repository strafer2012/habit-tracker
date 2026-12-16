// Пуш-напоминания на этом устройстве: разрешение, подписка, отписка.
// Отправляет их сервер (supabase/functions/push), см. миграцию …_push_reminders.sql.
import { useCallback, useEffect, useState } from 'react';
import { supabase, url as apiUrl } from './supabase';

export type PushState = 'loading' | 'unsupported' | 'ios-install' | 'denied' | 'off' | 'on';

export const FN_URL = `${(apiUrl || '').replace(/\/$/, '')}/functions/v1/push`;

const isIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent)
  || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = () => window.matchMedia?.('(display-mode: standalone)').matches
  || (navigator as unknown as { standalone?: boolean }).standalone === true;
const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

export function isAndroid() { return /Android/.test(navigator.userAgent); }

function deviceName(): string {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua) || isIOS()) return 'iPad';
  if (/Android/.test(ua)) return 'Android';
  if (/Mac/.test(ua)) return 'Mac';
  if (/Windows/.test(ua)) return 'Windows';
  return 'Браузер';
}

async function currentSub(): Promise<PushSubscription | null> {
  if (!supported()) return null;
  const reg = await navigator.serviceWorker.getRegistration();
  return (await reg?.pushManager.getSubscription()) ?? null;
}

export async function pushState(): Promise<PushState> {
  if (!supported()) return isIOS() && !standalone() ? 'ios-install' : 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  if (Notification.permission !== 'granted') return 'off';
  return (await currentSub()) ? 'on' : 'off';
}

function b64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const s = atob((b64 + '='.repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(new ArrayBuffer(s.length));
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

async function save(sub: PushSubscription) {
  const j = sub.toJSON();
  const { error } = await supabase.rpc('push_subscribe', {
    p_endpoint: sub.endpoint, p_p256dh: j.keys?.p256dh ?? '', p_auth: j.keys?.auth ?? '', p_ua: deviceName(),
  });
  if (error) throw error;
}

/** Разбудить функцию отправки (тестовое уведомление уйдёт сразу, а не по таймеру) */
export function kickPush() {
  void fetch(FN_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).catch(() => {});
}

async function publicKey(): Promise<string> {
  let { data } = await supabase.rpc('push_public_key');
  if (!data) { // ключи ещё не созданы — функция создаст их при первом запуске
    await fetch(FN_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).catch(() => {});
    ({ data } = await supabase.rpc('push_public_key'));
  }
  if (!data) throw new Error('Сервер напоминаний ещё не настроен. Попробуй позже.');
  return data as string;
}

export async function enablePush(): Promise<PushState> {
  if (!supported()) return pushState();
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') return perm === 'denied' ? 'denied' : 'off';
  const reg = await navigator.serviceWorker.ready;
  const key = b64ToBytes(await publicKey());
  let sub = await reg.pushManager.getSubscription();
  if (sub) {
    // подписка со старым ключом не подойдёт — переподписаться
    const old = sub.options?.applicationServerKey;
    if (old && new Uint8Array(old).join() !== key.join()) { await sub.unsubscribe(); sub = null; }
  }
  if (!sub) {
    try {
      sub = await Promise.race([
        reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }),
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error('timeout')), 20000)),
      ]);
    } catch (e) {
      const m = String((e as Error)?.message ?? e);
      if (/incognito|private/i.test(m)) throw new Error('В режиме инкогнито уведомления не работают — открой трекер в обычном окне');
      if (/timeout/.test(m)) throw new Error('Сервис уведомлений не ответил. Проверь интернет и попробуй ещё раз');
      throw new Error('Не удалось включить уведомления в этом браузере: ' + m);
    }
  }
  await save(sub);
  return 'on';
}

export async function disablePush(): Promise<PushState> {
  const sub = await currentSub();
  if (sub) {
    await supabase.rpc('push_unsubscribe', { p_endpoint: sub.endpoint });
    await sub.unsubscribe().catch(() => {});
  }
  return pushState();
}

/** После входа: обновить привязку устройства к аккаунту (раз за запуск) */
let synced = false;
export async function syncPush() {
  if (synced) return;
  synced = true;
  try {
    if (!supported() || Notification.permission !== 'granted') return;
    const sub = await currentSub();
    if (sub) await save(sub);
  } catch { synced = false; }
}

/** Перед выходом из аккаунта: другой человек на этом устройстве не должен получать чужие напоминания */
export async function dropPushOnSignOut() {
  synced = false;
  try {
    const sub = await currentSub();
    if (!sub) return;
    await supabase.rpc('push_unsubscribe', { p_endpoint: sub.endpoint });
    await sub.unsubscribe();
  } catch { /* без сети — сервер сам удалит подписку при первой неудачной отправке */ }
}

export function usePush() {
  const [state, setState] = useState<PushState>('loading');
  useEffect(() => { void pushState().then(setState); }, []);
  const wrap = useCallback((fn: () => Promise<PushState>) => async () => {
    setState('loading');
    try { setState(await fn()); } catch (e) { setState(await pushState()); throw e; }
  }, []);
  return { state, enable: wrap(enablePush), disable: wrap(disablePush) };
}
