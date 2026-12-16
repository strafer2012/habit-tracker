// Подключается в service worker (vite.config.ts → workbox.importScripts).
// Показывает пуш-напоминание и обрабатывает кнопки «Сделал» / «Через час».
self.addEventListener('push', (event) => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch { d = { body: event.data ? event.data.text() : '' }; }
  const scope = self.registration.scope;
  const actions = d.token
    ? (d.actions || []).map((a) => (a === 'done' ? { action: 'done', title: '✓ Сделал' } : { action: 'snooze', title: '⏰ Через час' }))
    : [];
  event.waitUntil(self.registration.showNotification(d.title || 'Формула Дисциплины', {
    body: d.body || '',
    tag: d.tag || undefined,
    renotify: Boolean(d.tag),
    icon: scope + 'icons/icon-192.png',
    badge: scope + 'icons/badge-96.png',
    data: { url: scope + (d.url || ''), fn: d.fn, token: d.token },
    actions,
  }));
});

self.addEventListener('notificationclick', (event) => {
  const n = event.notification;
  const d = n.data || {};
  n.close();
  if ((event.action === 'done' || event.action === 'snooze') && d.fn && d.token) {
    event.waitUntil(fetch(d.fn, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: event.action, token: d.token }),
    }).catch(() => {}));
    return;
  }
  const target = d.url || self.registration.scope;
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    const win = list.find((c) => c.url.startsWith(self.registration.scope));
    if (win) {
      win.postMessage({ type: 'open', url: target });
      return win.focus();
    }
    return self.clients.openWindow(target);
  }));
});
