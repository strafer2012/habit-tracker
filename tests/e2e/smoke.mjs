// Сквозная проверка интерфейса на чистой локальной базе:
//   npx supabase db reset && npm run build && npx vite preview --port 4173 &
//   node tests/e2e/smoke.mjs [папка-для-скриншотов]
// Работает в любой день: число привычек на сегодня и уже отмеченных берётся с экрана.
// (Личный набор админа содержит отметки на 14.12.2026 — в этот день стартовое «выполнено» не 0.)
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('playwright');
import assert from 'node:assert/strict';
import fs from 'node:fs';

const BASE = process.env.APP_URL || 'http://localhost:4173/habit-tracker/';
const OUT = process.argv[2] || 'test-results';
fs.mkdirSync(OUT, { recursive: true });
const rnd = Math.random().toString(36).slice(2, 6);
const errors = [];

const browser = await chromium.launch();
async function ctx(viewport) {
  const c = await browser.newContext({ viewport, deviceScaleFactor: 1, locale: 'ru-RU', timezoneId: 'Asia/Bangkok' });
  const p = await c.newPage();
  p.on('pageerror', (e) => errors.push(e.message));
  p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|WebSocket/.test(m.text())) errors.push(m.text()); });
  return { c, p };
}
async function noHScroll(p, label) {
  const w = await p.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  assert.ok(w[0] <= w[1], `${label}: горизонтальная прокрутка ${w[0]} > ${w[1]}`);
}
// плитка группы на «Сегодня»: открыть, если закрыта
async function openTile(p, title) {
  const t = p.getByRole('button', { name: new RegExp(`^${title}: `) });
  await t.waitFor();
  if ((await t.getAttribute('aria-expanded')) !== 'true') await t.click();
  await p.getByRole('region', { name: title }).waitFor();
}
const step = (s) => console.log('  •', s);
const TODAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(new Date());
const DOW = ((new Date(TODAY + 'T00:00:00Z').getUTCDay() + 6) % 7) + 1; // 1 = Пн

// ---------- админ ----------
const A = await ctx({ width: 360, height: 800 });
await A.p.goto(BASE);
await A.p.getByRole('button', { name: /Зарегистрироваться/ }).click();
await A.p.getByLabel('Email').fill(`alex_${rnd}@test.local`);
await A.p.getByLabel('Пароль').fill('secret-pass-123');
await A.p.getByLabel(/Ник/).fill('Александр');
await A.p.getByLabel('Код приглашения').fill('-');
await A.p.locator('form button.btn-gold').click();
const counter = A.p.getByText(/^\d+ из \d+$/).first();
await counter.waitFor({ timeout: 15000 });
const [D0, N] = (await counter.innerText()).match(/\d+/g).map(Number);
assert.ok(N > 0, 'есть привычки на сегодня');
step(`первый пользователь зарегистрирован, видит ${N} привычек на сегодня (уже отмечено ${D0})`);
await A.p.screenshot({ path: `${OUT}/today-dark-360.png`, fullPage: true });
await noHScroll(A.p, 'today 360');

// Бокс только по субботам: в остальные дни он не в основном списке
await openTile(A.p, 'Тело');
const main = await A.p.getByRole('region', { name: 'Тело' }).innerText();
assert.equal(main.includes('Бокс'), DOW === 6, 'бокс в основном списке только в субботу');
step(`расписание: бокс ${DOW === 6 ? 'сегодня в списке (суббота)' : 'в «Не сегодня»'}`);

// Тап отмечает и снимает отметку
await openTile(A.p, 'Блог');
assert.equal(await A.p.getByRole('region', { name: 'Тело' }).count(), 0, 'открыта одна плитка');
await A.p.screenshot({ path: `${OUT}/today-open-360.png`, fullPage: true });
const row = A.p.getByRole('button', { name: /Пост в Telegram/ });
await row.click();
await A.p.getByText(new RegExp(`^${D0 + 1} из ${N}$`)).first().waitFor();
assert.equal(await row.getAttribute('aria-pressed'), 'true');
await row.click();
assert.equal(await row.getAttribute('aria-pressed'), 'false');
await row.click();
step('тап отмечает и снимает отметку, счётчик обновляется');
await A.p.waitForTimeout(1500);

// После перезагрузки отметка на месте
await A.p.reload();
await A.p.getByText(new RegExp(`из ${N}$`)).first().waitFor();
assert.equal(await A.p.getByRole('button', { name: /Пост в Telegram/ }).getAttribute('aria-pressed'), 'true');
step('после перезагрузки сессия и отметки на месте');

// Второе устройство того же пользователя: инкрементальная синхронизация
const A2 = await ctx({ width: 390, height: 844 });
await A2.p.goto(BASE);
await A2.p.getByLabel('Email').fill(`alex_${rnd}@test.local`);
await A2.p.getByLabel('Пароль').fill('secret-pass-123');
await A2.p.locator('form button.btn-gold').click();
await A2.p.getByText(new RegExp(`^${D0 + 1} из ${N}$`)).first().waitFor({ timeout: 15000 });
await openTile(A2.p, 'Блог');
await A.p.getByRole('button', { name: /Длинный YouTube/ }).click();
await A.p.getByRole('button', { name: /Пост в Telegram/ }).click(); // снять
await A.p.waitForTimeout(1500);
await A2.p.reload();
await A2.p.getByText(new RegExp(`^${D0 + 1} из ${N}$`)).first().waitFor({ timeout: 15000 });
assert.equal(await A2.p.getByRole('button', { name: /Длинный YouTube/ }).getAttribute('aria-pressed'), 'true');
assert.equal(await A2.p.getByRole('button', { name: /Пост в Telegram/ }).getAttribute('aria-pressed'), 'false');
const cursor = await A2.p.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('cache:')).map((k) => JSON.parse(localStorage.getItem(k)).cursor)[0]);
assert.ok(cursor, 'курсор синхронизации сохранён');
await A.p.getByRole('button', { name: /Пост в Telegram/ }).click(); // вернуть как было
await A.p.getByRole('button', { name: /Длинный YouTube/ }).click();
await A.p.waitForTimeout(1500);
await A2.c.close();
step('второе устройство: отметки и снятия подтягиваются только изменениями');

// Тема: переключение и сохранение
await A.p.getByRole('button', { name: /Тёмная тема/ }).click();
assert.equal(await A.p.evaluate(() => document.documentElement.dataset.theme), 'light');
await A.p.waitForTimeout(800);
await A.p.screenshot({ path: `${OUT}/today-light-360.png`, fullPage: true });
await A.p.reload();
await A.p.getByText(new RegExp(`из ${N}$`)).first().waitFor();
assert.equal(await A.p.evaluate(() => document.documentElement.dataset.theme), 'light');
step('тема переключается и сохраняется после перезагрузки');

// Верхняя карточка: с большими числами уровня строки не переносятся и не вылезают
{
  await A.p.route('**/rpc/my_summary', async (r) => {
    const res = await r.fetch(); const j = await res.json();
    await r.fulfill({ response: res, json: j.map((x) => ({ ...x, level: 15, level_floor: 10500, level_next: 12000, xp_total: 11734, xp_today: 270, win_current: 128, win_best: 128 })) });
  });
  await A.p.reload();
  const card = A.p.getByRole('button', { name: /Уровень 15: 1234 из 1500/ });
  await card.waitFor();
  const bad = await card.evaluate((c) => { const m = c.getBoundingClientRect(); return [...c.querySelectorAll('span')].filter((e) => e.scrollWidth > e.clientWidth + 1 && e.clientWidth > 0 || e.getBoundingClientRect().right > m.right).map((e) => e.textContent); });
  assert.deepEqual(bad, [], 'строки карточки помещаются на 360 px');
  await A.p.screenshot({ path: `${OUT}/daycard-big-360.png` });
  await A.p.unroute('**/rpc/my_summary');
  await A.p.reload();
}

// Все экраны на 360 и 390 без горизонтальной прокрутки
for (const vp of [{ width: 360, height: 800 }, { width: 390, height: 844 }]) {
  await A.p.setViewportSize(vp);
  for (const r of ['today', 'calendar', 'stats', 'habits', 'rating', 'chat', 'settings', 'admin']) {
    await A.p.goto(`${BASE}#/${r}`);
    await A.p.waitForTimeout(700);
    await noHScroll(A.p, `${r} ${vp.width}`);
    if (vp.width === 390) await A.p.screenshot({ path: `${OUT}/${r}-light-390.png`, fullPage: true });
  }
}
step('все экраны на 360×800 и 390×844 без горизонтальной прокрутки');

// Тёмная тема обратно, скриншоты тёмной
await A.p.goto(`${BASE}#/settings`);
await A.p.getByRole('tab', { name: 'Тёмная' }).click();
await A.p.setViewportSize({ width: 390, height: 844 });
for (const r of ['calendar', 'stats', 'habits']) {
  await A.p.goto(`${BASE}#/${r}`);
  await A.p.waitForTimeout(600);
  await A.p.screenshot({ path: `${OUT}/${r}-dark-390.png`, fullPage: true });
}

// Календарь: тап по дню открывает правку
await A.p.goto(`${BASE}#/calendar`);
await A.p.getByRole('button', { name: new RegExp(TODAY) }).click();
await A.p.getByRole('dialog').getByText(new RegExp(`из ${N} выполнено`)).waitFor();
await A.p.screenshot({ path: `${OUT}/calendar-day-390.png` });
await A.p.keyboard.press('Escape');
step('календарь: тап по дню открывает правку');

// Привычка: добавить, изменить, архивировать
await A.p.goto(`${BASE}#/habits`);
await A.p.getByRole('button', { name: 'Привычка', exact: true }).click();
await A.p.getByLabel('Название').fill('Холодный душ');
await A.p.getByRole('tab', { name: 'По дням' }).click();
await A.p.getByRole('button', { name: 'Вт', exact: true }).click();
await A.p.screenshot({ path: `${OUT}/habit-form-390.png` });
await A.p.getByRole('dialog').getByRole('button', { name: 'Добавить' }).click();
await A.p.getByText('Холодный душ').waitFor();
await A.p.getByText('Холодный душ').click();
await A.p.getByRole('button', { name: /Изменить/ }).click();
await A.p.getByLabel('Название').fill('Контрастный душ');
await A.p.getByRole('button', { name: 'Сохранить' }).click();
await A.p.getByRole('heading', { name: 'Контрастный душ' }).waitFor();
A.p.once('dialog', (d) => d.accept());
await A.p.getByRole('button', { name: /В архив/ }).click();
await A.p.getByRole('button', { name: /Вернуть/ }).waitFor();
await A.p.goto(`${BASE}#/habits`);
await A.p.getByText(/Архив \(1\)/).waitFor();
step('привычка добавлена, изменена и архивирована');

// Приглашение
await A.p.goto(`${BASE}#/admin`);
await A.p.getByRole('button', { name: 'Создать код' }).click();
await A.p.locator('div.font-mono').first().waitFor();
const code = (await A.p.locator('div.font-mono').first().innerText()).trim();
assert.match(code, /^[A-Z0-9]{8}$/);
step(`админ создал код приглашения ${code}`);

// ---------- участник ----------
const B = await ctx({ width: 390, height: 844 });
await B.p.goto(`${BASE}?invite=${code}`);
await B.p.getByLabel('Email').fill(`bob_${rnd}@test.local`);
await B.p.getByLabel('Пароль').fill('secret-pass-123');
await B.p.getByLabel(/Ник/).fill('Боб');
const ratingBox = B.p.getByRole('checkbox', { name: /Показывать меня в рейтинге/ });
assert.equal(await ratingBox.isChecked(), true, 'по умолчанию галочка стоит');
await ratingBox.uncheck(); // Боб не хочет в рейтинг — дальше проверяем, что его не видно
await B.p.locator('form button.btn-gold').click();
await B.p.getByText('Добавь первую привычку').waitFor({ timeout: 15000 });
assert.equal(await B.p.getByText('Участвовать в рейтинге?').count(), 0, 'уже решил при регистрации — не спрашиваем');
await B.p.screenshot({ path: `${OUT}/new-member-390.png`, fullPage: true });
await B.p.getByRole('button', { name: 'Приседания' }).click();
await B.p.getByRole('button', { name: 'Чтение' }).click();
await B.p.getByRole('button', { name: /Добавить выбранные/ }).click();
await B.p.getByText(/из 2/).first().waitFor();
await openTile(B.p, 'Тело');
await B.p.getByRole('button', { name: /Приседания/ }).click();
await openTile(B.p, 'Голова');
await B.p.getByRole('button', { name: /Чтение/ }).click();
await B.p.getByText(/Всё на сегодня сделано/).first().waitFor();
await B.p.locator('#confetti').waitFor({ state: 'attached', timeout: 3000 });
await B.p.getByText('Красавчик!').waitFor();
await B.p.waitForTimeout(400);
await B.p.screenshot({ path: `${OUT}/celebrate-390.png` });
step('идеальный день: конфетти и «Красавчик!»');
await B.p.waitForTimeout(1500);
await B.p.reload();
await B.p.getByRole('button', { name: /Очков сегодня: 50\./ }).getByText('50', { exact: true }).waitFor({ timeout: 10000 }); // 2×10 + 30 идеальный день
await B.p.screenshot({ path: `${OUT}/member-done-390.png`, fullPage: true });
step('участник по приглашению: шаблоны, всё отмечено, +50 XP (2×10 + 30 за идеальный день)');

// Участник не видит чужих привычек
const bHabits = await B.p.evaluate(() => document.body.innerText.includes('Йога'));
assert.equal(bHabits, false);

// ---------- чат в реальном времени ----------
await A.p.goto(`${BASE}#/chat`);
await B.p.goto(`${BASE}#/chat`);
await A.p.waitForTimeout(2500);
await B.p.getByPlaceholder('Сообщение').fill('Всем привет! Сегодня всё сделал 💪');
await B.p.getByRole('button', { name: 'Отправить' }).click();
await A.p.getByText('Всем привет! Сегодня всё сделал').waitFor({ timeout: 15000 });
step('сообщение пришло другому участнику без перезагрузки');
await A.p.getByText('Всем привет! Сегодня всё сделал').click();
await A.p.getByRole('dialog').getByRole('button', { name: '🔥' }).click();
await B.p.getByRole('button', { name: /🔥 1/ }).waitFor({ timeout: 10000 });
step('реакция пришла в реальном времени');
await A.p.getByText('Всем привет! Сегодня всё сделал').click();
await A.p.getByRole('dialog').getByRole('button', { name: 'Ответить' }).click();
await A.p.getByPlaceholder('Сообщение').fill('Красавчик!');
await A.p.getByRole('button', { name: 'Отправить' }).click();
await B.p.getByText('Красавчик!').waitFor({ timeout: 10000 });
await B.p.screenshot({ path: `${OUT}/chat-390.png` });
// ответ именно Бобу — запись в колокольчике, кнопка ведёт к сообщению в чате
await B.p.goto(`${BASE}#/today`);
await B.p.getByRole('button', { name: /^Уведомления/ }).click();
await B.p.getByRole('dialog').getByText(/Александр отвечает тебе в чате/).waitFor({ timeout: 10000 });
await B.p.screenshot({ path: `${OUT}/bell-reply-390.png` });
await B.p.getByRole('dialog').getByRole('button', { name: /Открыть в чате/ }).first().click();
await B.p.locator('[id^=msg-] .ring-4').getByText('Красавчик!').waitFor({ timeout: 10000 });
await B.p.screenshot({ path: `${OUT}/chat-reply-390.png` });
step('ответ в чате: уведомление в колокольчике открывает нужное сообщение');
A.p.once('dialog', (d) => d.accept());
await A.p.getByText('Всем привет! Сегодня всё сделал').first().click();
await A.p.getByRole('dialog').getByRole('button', { name: /Удалить \(админ\)/ }).click();
await B.p.getByText('Всем привет! Сегодня всё сделал').first().waitFor({ state: 'detached', timeout: 10000 }); // исчезло без следа, и из цитаты тоже
assert.equal(await B.p.getByText(/удалено/i).count(), 0, 'никаких пометок у участника');
await A.p.getByText('Удалено админом').waitFor({ timeout: 10000 });
await A.p.getByText('Всем привет! Сегодня всё сделал').waitFor();
step('ответ с цитатой; удалённое админом исчезло у автора, админ видит его с пометкой');
// автор удаляет своё сам
await B.p.waitForTimeout(3000); // антифлуд 5 с между сообщениями
const box = B.p.getByPlaceholder('Сообщение');
const boxH = async () => Math.round((await box.boundingBox()).height);
const h0 = await boxH();
await box.fill('Ой, не туда\nвторая строка\nтретья\nчетвёртая');
assert.ok(await boxH() > h0 + 40, 'поле растёт под длинный текст');
await B.p.getByRole('button', { name: 'Отправить' }).click();
await A.p.getByText('Ой, не туда').waitFor({ timeout: 10000 });
await B.p.waitForFunction(() => document.querySelector('textarea').value === '');
assert.equal(await boxH(), h0, 'после отправки поле снова обычной высоты');
await B.p.getByText('Ой, не туда').click();
await B.p.getByRole('dialog').getByRole('button', { name: 'Изменить' }).click();
assert.ok(await boxH() > h0 + 40, 'при правке поле по размеру сообщения');
await B.p.getByRole('button', { name: 'Отменить' }).click();
assert.equal(await boxH(), h0, 'после отмены правки — обычная высота');
step('поле ввода: растёт под текст, после отправки и отмены правки — обычная высота');
B.p.once('dialog', (d) => d.accept());
await B.p.getByText('Ой, не туда').click();
await B.p.getByRole('dialog').getByRole('button', { name: 'Удалить' }).click();
await B.p.getByText('Ой, не туда').waitFor({ state: 'detached', timeout: 10000 });
await A.p.getByText('Удалено автором').waitFor({ timeout: 10000 });
await A.p.getByText('Ой, не туда').waitFor();
await noHScroll(A.p, 'чат с удалёнными');
await A.p.screenshot({ path: `${OUT}/chat-deleted-admin-390.png` });
await B.p.screenshot({ path: `${OUT}/chat-deleted-member-390.png` });
await A.p.reload();
await A.p.getByText('Ой, не туда').waitFor({ timeout: 15000 });
await B.p.reload();
await B.p.getByText('Красавчик!').first().waitFor({ timeout: 15000 });
assert.equal(await B.p.getByText('Ой, не туда').count(), 0);
step('автор удалил сообщение: у него исчезло, у админа осталось с пометкой, после перезагрузки так же');

// ---------- рейтинг ----------
await B.p.goto(`${BASE}#/rating`);
await B.p.getByText('Александр').waitFor();
await B.p.getByText(/Боб · ты/).waitFor();
await B.p.getByText(/^сегодня \d+ из \d+$/).first().waitFor();
await noHScroll(B.p, 'рейтинг');
await B.p.screenshot({ path: `${OUT}/rating-390.png`, fullPage: true });
await B.p.getByRole('tab', { name: '% плана' }).click();
await B.p.getByRole('tab', { name: '30 дней' }).click();
await B.p.getByText(/Сделано от запланированного/).waitFor();
await B.p.getByText(/^\d+ из \d+$|^нет плана$/).first().waitFor();
await noHScroll(B.p, 'рейтинг: % плана');
await B.p.getByRole('tab', { name: 'Серия' }).click();
await B.p.getByRole('tab', { name: 'Рекорд' }).click();
await B.p.getByText(/Идеальные дни подряд/).waitFor();
step('рейтинг: «% плана», «Серия» — сейчас и рекорд');
await A.p.goto(`${BASE}#/rating`);
await A.p.waitForTimeout(1500);
assert.equal(await A.p.getByText('Боб').count(), 0, 'Боб не включил участие — не виден');
step('рейтинг: участник без согласия не виден другим, себя видит');

// ---------- «👁» просмотры: Боб видел ответ админа (вышел из чата), админ видит кто ----------
await A.p.goto(`${BASE}#/chat`);
const msgA = A.p.getByRole('button', { name: /Красавчик!/ });
await msgA.getByLabel('Видели: 1').waitFor({ timeout: 15000 });
await msgA.click();
await A.p.getByRole('dialog').getByRole('button', { name: /Кто видел \(1\)/ }).click();
await A.p.getByRole('dialog').getByText('Боб').waitFor({ timeout: 10000 });
await A.p.screenshot({ path: `${OUT}/chat-viewers-390.png` });
await A.p.getByRole('dialog').getByRole('button', { name: 'Закрыть' }).click();
await A.p.getByRole('dialog').waitFor({ state: 'detached' });
step('чат: «👁 1» у сообщения, админ видит, кто прочитал');

// ---------- офлайн ----------
await B.p.goto(`${BASE}#/today`);
await B.p.getByText(/из 2/).first().waitFor();
await B.c.setOffline(true);
await B.p.getByRole('button', { name: /Чтение/ }).click();
await B.p.getByRole('status', { name: 'не синхронизировано' }).waitFor();
await B.p.reload().catch(() => {});
await B.p.getByText(/из 2/).first().waitFor({ timeout: 10000 });
step('без сети: приложение открывается из кеша, отметка в очереди');
await B.c.setOffline(false);
await B.p.evaluate(() => window.dispatchEvent(new Event('online')));
await B.p.getByRole('status', { name: 'не синхронизировано' }).waitFor({ state: 'detached', timeout: 15000 });
step('после появления сети очередь отправлена');

// ---------- выключение функции флагом ----------
await A.p.goto(`${BASE}#/admin`);
await A.p.getByRole('switch', { name: /Общий чат/ }).click();
await B.p.getByRole('link', { name: /Чат/ }).waitFor({ state: 'detached', timeout: 15000 });
step('выключение чата флагом убрало вкладку у участника без перезагрузки');
await A.p.getByRole('switch', { name: /Общий чат/ }).click();
await B.p.getByRole('link', { name: /Чат/ }).waitFor({ timeout: 15000 });

// ---------- «Взять себе» чужую публичную привычку ----------
await A.p.goto(`${BASE}#/habits`);
await A.p.getByRole('button', { name: /Йога/ }).first().click();
await A.p.getByRole('button', { name: /Изменить/ }).click();
await A.p.getByRole('switch', { name: /Публичная привычка/ }).click();
await A.p.getByRole('button', { name: 'Сохранить' }).click();
await A.p.getByText(/публичная/).first().waitFor();
await B.p.goto(`${BASE}#/rating`);
await B.p.getByText('Александр').first().click();
await B.p.getByRole('dialog').getByRole('button', { name: /Йога/ }).click();
await B.p.getByRole('dialog').getByText(/Привычка участника/).waitFor();
await B.p.getByRole('dialog').getByRole('button', { name: 'Голова' }).click();
await B.p.screenshot({ path: `${OUT}/take-habit-390.png` });
await B.p.getByRole('button', { name: 'Взять себе' }).click();
await B.p.getByText(/«Йога» теперь у тебя/).waitFor();
await B.p.getByRole('dialog').getByText(/у тебя/).first().waitFor();
await B.p.keyboard.press('Escape');
await B.p.goto(`${BASE}#/habits`);
await B.p.getByText('↪ Александр').waitFor();
await B.p.screenshot({ path: `${OUT}/habits-copied-390.png` });
// Админ уже в приложении: уведомление прилетает без перезагрузки
await A.p.getByRole('button', { name: /Уведомления/ }).click();
await A.p.getByText('Боб теперь тоже делает твою привычку «Йога»').waitFor({ timeout: 15000 });
await A.p.screenshot({ path: `${OUT}/bell-390.png` });
await A.p.keyboard.press('Escape');
step('участник взял себе публичную привычку, у автора — уведомление в колокольчике');

// ---------- архив уведомлений ----------
{
  const dlg = A.p.getByRole('dialog');
  const copied = 'Боб теперь тоже делает твою привычку «Йога»';
  await A.p.getByRole('button', { name: /Уведомления/ }).click();
  await dlg.getByRole('listitem').filter({ hasText: copied }).getByRole('button', { name: 'В архив' }).click();
  await dlg.getByRole('listitem').filter({ hasText: copied }).waitFor({ state: 'detached' });
  await dlg.getByRole('button', { name: /^Архив/ }).click();
  const inArch = dlg.getByRole('listitem').filter({ hasText: copied });
  await inArch.waitFor();
  await A.p.screenshot({ path: `${OUT}/bell-archive-390.png`, fullPage: true });
  await inArch.getByRole('button', { name: 'Вернуть' }).click();
  await dlg.getByRole('listitem').filter({ hasText: copied }).getByRole('button', { name: 'В архив' }).waitFor();
  await dlg.getByRole('button', { name: /Всё в архив/ }).click();
  await dlg.getByText(/Пока пусто/).waitFor();
  await A.p.keyboard.press('Escape');
  await A.p.reload();
  await A.p.getByRole('button', { name: /Уведомления/ }).click();
  await dlg.getByText(/Пока пусто/).waitFor();
  await A.p.keyboard.press('Escape');
}
step('уведомления: в архив по одному и все сразу, архив открывается, «Вернуть»');

// ---------- «Как набираются очки» ----------
await A.p.goto(`${BASE}#/today`);
await A.p.getByRole('button', { name: /Как набираются очки/ }).click();
await A.p.getByRole('dialog').getByText(/ты здесь/).waitFor();
await A.p.getByRole('dialog').getByText('Идеальный день — выполнено всё, что запланировано на сегодня').waitFor();
await A.p.screenshot({ path: `${OUT}/points-help-390.png` });
await A.p.getByRole('button', { name: 'Понятно' }).click();
step('справка «Как набираются очки» открывается с карточки уровня');

// ---------- напоминания ----------
await A.p.goto(`${BASE}#/habits`);
await A.p.getByRole('button', { name: /Ягодичный мост/ }).first().click();
await A.p.getByRole('button', { name: /Изменить/ }).click();
await A.p.getByRole('dialog').getByRole('switch', { name: /Напоминание/ }).click();
await A.p.getByRole('dialog').getByLabel('Время напоминания').fill('21:30');
await A.p.getByRole('button', { name: 'Сохранить' }).click();
await A.p.getByText(/⏰ 21:30/).waitFor();
await A.p.goto(`${BASE}#/settings`);
await A.p.getByRole('switch', { name: /Вечерняя сводка/ }).click();
await A.p.getByLabel('Время сводки').waitFor();
await A.p.screenshot({ path: `${OUT}/reminders-390.png`, fullPage: true });
step('напоминание у привычки и вечерняя сводка сохраняются');

// ---------- по числам месяца ----------
{
  const t = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Bangkok' }).format(new Date());
  const d = new Date(t + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + 4);
  const n = String(d.getUTCDate());
  await A.p.goto(`${BASE}#/habits`);
  await A.p.getByRole('button', { name: 'Привычка', exact: true }).click();
  const dlg = A.p.getByRole('dialog');
  await dlg.getByLabel('Название').fill('Оплата интернета');
  await dlg.getByRole('tab', { name: 'По числам' }).click();
  await dlg.getByRole('group', { name: 'Числа месяца' }).getByRole('button', { name: n, exact: true }).click();
  await dlg.getByRole('switch', { name: /Повторять каждый месяц/ }).click();
  await dlg.getByRole('button', { name: 'За 1 день' }).click();
  await dlg.getByText(`Выбрано: ${n} числа`).waitFor();
  await dlg.getByRole('group', { name: 'Числа месяца' }).evaluate((e) => e.scrollIntoView({ block: 'start' }));
  await A.p.screenshot({ path: `${OUT}/monthdays-form-390.png` });
  await dlg.getByRole('button', { name: 'Добавить' }).click();
  await A.p.getByText(`${n} числа · разово`).waitFor();
  await A.p.goto(`${BASE}#/today`);
  await A.p.getByRole('button', { name: 'Скоро: через 4 дн' }).getByText(n, { exact: true }).waitFor();
  await openTile(A.p, 'Скоро');
  const soon = A.p.getByRole('region', { name: 'Скоро' });
  await soon.getByText('Оплата интернета').waitFor();
  await soon.getByText('через 4 дн').waitFor();
  await A.p.screenshot({ path: `${OUT}/monthdays-today-390.png`, fullPage: true });
}
step('привычка по числам месяца: разовая, «заранее» и блок «Скоро» на Сегодня');

// ---------- события раз в год ----------
const plus = (n) => { const d = new Date(TODAY + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
async function addEvent(kind, title, date, year) {
  await A.p.getByRole('button', { name: 'Событие', exact: true }).click();
  const f = A.p.getByRole('dialog');
  await f.getByRole('button', { name: kind }).click();
  await f.getByLabel('Название').fill(title);
  await f.getByLabel('Месяц').selectOption(String(Number(date.slice(5, 7))));
  await f.getByLabel('День', { exact: true }).selectOption(String(Number(date.slice(8))));
  await f.getByLabel('Год').fill(String(year));
  await f.getByRole('button', { name: 'За 3 дня' }).click();
  if (kind === 'День рождения') await A.p.screenshot({ path: `${OUT}/event-form-390.png` });
  await f.getByRole('button', { name: 'Добавить', exact: true }).click();
  await f.waitFor({ state: 'detached' });
}
await A.p.goto(`${BASE}#/habits`);
await A.p.getByRole('tab', { name: 'События · 0' }).click();
await addEvent('Годовщина', 'Годовщина свадьбы', TODAY, Number(TODAY.slice(0, 4)) - 10);
const in4 = plus(4);
await addEvent('День рождения', 'День рождения мамы', in4, Number(in4.slice(0, 4)) - 60);
await A.p.getByRole('tab', { name: 'События · 2' }).waitFor();
await noHScroll(A.p, 'события');
await A.p.screenshot({ path: `${OUT}/events-tab-390.png`, fullPage: true });
await A.p.goto(`${BASE}#/today`);
await A.p.getByText('сегодня · 10 лет').waitFor();
await openTile(A.p, 'Скоро');
await A.p.getByRole('region', { name: 'Скоро' }).getByText('исполнится 60 лет').waitFor();
await A.p.screenshot({ path: `${OUT}/events-today-390.png`, fullPage: true });
await A.p.getByRole('button', { name: /Все события/ }).click();
await A.p.reload();
A.p.once('dialog', (d) => d.accept());
await A.p.getByRole('button', { name: /Годовщина свадьбы/ }).click();
await A.p.getByRole('dialog').getByRole('button', { name: 'Удалить' }).click();
await A.p.getByRole('button', { name: /Годовщина свадьбы/ }).waitFor({ state: 'detached' });
step('события: вкладка в «Привычках», карточка в сам день, «Скоро», удаление');
await A.p.getByRole('button', { name: 'Событие', exact: true }).click();
await A.p.getByRole('dialog').getByRole('button', { name: /из Google/ }).click();
await A.p.getByRole('dialog').getByText('Из контактов').waitFor();
await A.p.screenshot({ path: `${OUT}/import-help-390.png` });
await A.p.getByLabel('Файл с днями рождения').setInputFiles({ name: 'contacts.vcf', mimeType: 'text/vcard', buffer: Buffer.from(
  `BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Анна Петрова\r\nBDAY:1990-05-12\r\nEND:VCARD\r\nBEGIN:VCARD\r\nFN:Олег\r\nBDAY:--0703\r\nEND:VCARD\r\nBEGIN:VCARD\r\nFN:Такси\r\nEND:VCARD\r\n`) });
await A.p.getByText('12 мая 1990').waitFor();
await A.p.getByRole('checkbox', { name: /Олег/ }).click();
await noHScroll(A.p, 'импорт событий');
await A.p.screenshot({ path: `${OUT}/import-list-390.png` });
await A.p.getByRole('button', { name: 'Добавить 1 событие' }).click();
await A.p.getByRole('tab', { name: 'События · 2' }).waitFor();
await A.p.getByText('Анна Петрова').waitFor();
step('дни рождения из файла Google: выбор и добавление');

// ---------- карточка привычки ----------
await A.p.goto(`${BASE}#/habits`);
await A.p.getByRole('button', { name: /Дыхательная практика/ }).first().click();
await A.p.getByRole('heading', { name: 'Дыхательная практика' }).waitFor();
for (const t of ['Все дни', 'Выполнение', 'Итоги', 'выполнение с начала']) await A.p.getByText(t, { exact: true }).first().waitFor();
await A.p.getByRole('tab', { name: 'Месяцы' }).click();
const mark = A.p.getByRole('button', { name: /Отметить сегодня|Сделано/ });
const before = await mark.getAttribute('aria-pressed');
await mark.click();
await A.p.getByRole('button', { name: before === 'true' ? /Отметить сегодня/ : /^Сделано$/ }).waitFor();
await noHScroll(A.p, 'карточка привычки');
await A.p.screenshot({ path: `${OUT}/card-390.png`, fullPage: true });
await A.p.getByRole('button', { name: 'Заполнить прошлое' }).click();
const fill = A.p.getByRole('dialog');
const ago = (n) => new Date(Date.now() + 7 * 3600e3 - n * 864e5).toISOString().slice(0, 10);
await fill.locator('input[type=date]').fill(ago(60));
await fill.getByRole('button', { name: `${ago(20)}: ` }).or(fill.getByRole('button', { name: 'Предыдущий месяц' })).first().waitFor();
if (ago(20).slice(0, 7) !== ago(3).slice(0, 7)) await fill.getByRole('button', { name: 'Предыдущий месяц' }).click();
await fill.getByRole('button', { name: `${ago(20)}: сделано` }).click();
await fill.getByRole('button', { name: `${ago(20)}: пропуск` }).waitFor();
await noHScroll(A.p, 'заполнить прошлое');
await A.p.screenshot({ path: `${OUT}/fill-390.png` });
await fill.getByRole('button', { name: /^Сохранить \d+ отмет/ }).click();
await A.p.getByText(/^Добавлено: \d+ отмет/).waitFor();
await fill.waitFor({ state: 'detached' });
await A.p.screenshot({ path: `${OUT}/fill-card-390.png`, fullPage: true });
step('«Заполнить прошлое»: дни отмечены разом, пропуск снят, сохранено');
await A.p.getByRole('button', { name: /Изменить/ }).click();
await A.p.getByRole('dialog').getByText('Изменить привычку').waitFor();
await A.p.getByRole('dialog').getByRole('button', { name: 'Закрыть' }).click().catch(() => A.p.keyboard.press('Escape'));
await A.p.goto(`${BASE}#/stats`);
await A.p.getByRole('button', { name: /Карточка привычки Дыхательная практика/ }).click();
await A.p.getByRole('heading', { name: 'Дыхательная практика' }).waitFor();
step('карточка привычки: из списка и статистики, графики, «Отметить сегодня», «Изменить»');

await browser.close();
if (errors.length) {
  console.log('Ошибки в консоли браузера:\n' + [...new Set(errors)].join('\n'));
  process.exit(1);
}
console.log('E2E: всё прошло');
