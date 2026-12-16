// Обновление приложения (PWA). Сервис-воркер сам проверяет новую версию только при открытии,
// а приложение на телефоне может неделями висеть в фоне со старым кодом. Поэтому проверяем
// ещё и при возвращении в приложение, раз в полчаса и когда в данных есть то, чего старый код не знает.
// Новая версия ставится сама (registerType: 'autoUpdate') и страница перезагружается.
import { registerSW } from 'virtual:pwa-register';

let reg: ServiceWorkerRegistration | undefined;
let last = 0;

export function checkForUpdate(force = false) {
  if (!reg || !navigator.onLine) return;
  if (!force && Date.now() - last < 60_000) return;
  last = Date.now();
  void reg.update().catch(() => {});
}

export function initUpdates() {
  registerSW({
    immediate: true,
    onRegisteredSW(_url, r) {
      reg = r;
      setInterval(() => checkForUpdate(), 30 * 60_000);
    },
  });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkForUpdate(); });
  window.addEventListener('online', () => checkForUpdate());
}
