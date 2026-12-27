// Интеграционные тесты базы (RLS, приглашения, очки, рейтинг, чат, флаги).
// Запускаются против локальной Supabase на чистой базе:
//   npx supabase start … && npx supabase db reset && npm run test:db
// URL/ключ берутся из `supabase status -o env`, либо из SUPABASE_URL / SUPABASE_ANON_KEY.
import { createClient } from '@supabase/supabase-js';
import { execSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';

function env() {
  if (process.env.SUPABASE_URL && process.env.SUPABASE_ANON_KEY) {
    return { url: process.env.SUPABASE_URL, key: process.env.SUPABASE_ANON_KEY };
  }
  const out = execSync('npx supabase status -o env', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  const get = (k) => out.match(new RegExp(`^${k}="?([^"\\n]+)"?`, 'm'))?.[1];
  return { url: get('API_URL'), key: get('ANON_KEY') };
}
const { url, key } = env();
const mk = () => createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

let passed = 0;
const failures = [];
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  ✓ ${name}`);
  } catch (e) {
    failures.push(name);
    console.log(`  ✗ ${name}\n      ${e?.message ?? e}`);
  }
}
const ok = (r, msg = '') => { if (r.error) throw new Error(`${msg} ${r.error.message}`); return r.data; };
const bad = (r, msg) => { assert.ok(r.error || (Array.isArray(r.data) && r.data.length === 0), msg); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rnd = Math.random().toString(36).slice(2, 7);
const tz = 'Asia/Bangkok';
const today = new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date());
const addDays = (d, n) => { const x = new Date(d + 'T00:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

async function signUp(email, meta) {
  const c = mk();
  const r = await c.auth.signUp({ email, password: 'secret-pass-123', options: { data: { timezone: tz, ...meta } } });
  return { c, r };
}
async function xp(c) {
  const p = ok(await c.from('profiles').select('xp_total, level').single());
  return p.xp_total;
}

const A = mk(); // админ (первый пользователь)
const dbContainer = process.env.DB_CONTAINER || execSync("docker ps --format '{{.Names}}'", { encoding: 'utf8' }).split('\n').find((n) => n.startsWith('supabase_db_'));
const psql = (sql) => execSync(`docker exec -i ${dbContainer} psql -U postgres -At -v ON_ERROR_STOP=1`, { input: sql, encoding: 'utf8' }).trim();
let B, C, aId, bId, bHabit;

console.log('Регистрация и приглашения');
await test('первый пользователь регистрируется без кода и становится админом', async () => {
  const { c, r } = await signUp(`admin_${rnd}@test.local`, { nickname: `Alex${rnd}` });
  ok(r);
  Object.assign(A, c);
  aId = r.data.user.id;
  const p = ok(await A.from('profiles').select('*').single());
  assert.equal(p.role, 'admin');
  assert.equal(p.show_in_leaderboard, true);
});
await test('админу загружен личный набор: 20 привычек, отметки на 14.12', async () => {
  const h = ok(await A.from('habits').select('id, title, schedule_type, weekdays'));
  assert.equal(h.length, 20);
  const box = h.find((x) => x.title === 'Бокс');
  assert.deepEqual(box.weekdays, [6]);
  const logs = ok(await A.from('habit_logs').select('date').eq('done', true));
  assert.equal(logs.length, 14);
});
await test('регистрация без кода невозможна', async () => {
  const { r } = await signUp(`nocode_${rnd}@test.local`, { nickname: `No${rnd}` });
  assert.ok(r.error, 'ожидали ошибку');
});
let code;
await test('админ создаёт одноразовый код, участник регистрируется', async () => {
  code = ok(await A.rpc('admin_create_invite', { uses: 1, days_valid: 7 }));
  assert.equal(ok(await mk().rpc('check_invite', { code })), true);
  const { c, r } = await signUp(`b_${rnd}@test.local`, { nickname: `Bob${rnd}`, invite_code: code });
  ok(r, 'signup B');
  B = c;
  bId = r.data.user.id;
  const p = ok(await B.from('profiles').select('*').single());
  assert.equal(p.role, 'member');
  assert.equal(p.show_in_leaderboard, false);
  assert.equal(ok(await B.from('settings').select('rating_asked').single()).rating_asked, false, 'не решал — предложим в приложении');
  assert.equal(ok(await B.from('habits').select('id')).length, 0, 'новому участнику пустой список');
});
await test('код одноразовый: второй раз не срабатывает', async () => {
  const { r } = await signUp(`c_${rnd}@test.local`, { nickname: `Cat${rnd}`, invite_code: code });
  assert.ok(r.error);
  assert.equal(ok(await mk().rpc('check_invite', { code })), false);
});
await test('третий участник по многоразовому коду', async () => {
  const c2 = ok(await A.rpc('admin_create_invite', { uses: 5, days_valid: 0 }));
  const { c, r } = await signUp(`c_${rnd}@test.local`, { nickname: `Cat${rnd}`, invite_code: c2.toLowerCase(), show_in_leaderboard: false });
  ok(r);
  C = c;
  assert.equal(ok(await C.from('profiles').select('show_in_leaderboard').single()).show_in_leaderboard, false, 'галочку сняли');
  assert.equal(ok(await C.from('settings').select('rating_asked').single()).rating_asked, true, 'уже решил — не спрашиваем');
});
await test('участник не может создавать приглашения и стать админом', async () => {
  bad(await B.rpc('admin_create_invite', { uses: 1 }), 'rpc должен упасть');
  bad(await B.from('invites').insert({ code: 'HACK' + rnd, max_uses: 9 }), 'insert invites');
  const r = await B.from('profiles').update({ role: 'admin' }).eq('user_id', bId);
  assert.ok(r.error, 'role нельзя менять');
});

console.log('RLS: изоляция данных');
await test('B создаёт привычку и отмечает сегодня', async () => {
  const h = ok(await B.from('habits').insert({ title: 'Приседания', category: 'Тело', start_date: addDays(today, -10) }).select().single());
  bHabit = h.id;
  ok(await B.from('habit_logs').upsert({ habit_id: bHabit, date: today, done: true }, { onConflict: 'habit_id,date' }));
});
await test('A не видит привычки и отметки B', async () => {
  const h = ok(await A.from('habits').select('id').eq('user_id', bId));
  assert.equal(h.length, 0);
  const l = ok(await A.from('habit_logs').select('habit_id').eq('habit_id', bHabit));
  assert.equal(l.length, 0);
  const x = ok(await A.from('xp_events').select('id').eq('user_id', bId));
  assert.equal(x.length, 0);
});
await test('C не может отметить или изменить привычку B', async () => {
  bad(await C.from('habit_logs').insert({ habit_id: bHabit, date: today, done: true }), 'insert');
  const u = ok(await C.from('habits').update({ title: 'взлом' }).eq('id', bHabit).select());
  assert.equal(u.length, 0);
  bad(await C.from('habit_logs').insert({ habit_id: bHabit, user_id: bId, date: today, done: true }), 'insert as B');
});
await test('аноним ничего не читает', async () => {
  const anon = mk();
  for (const t of ['habits', 'habit_logs', 'profiles', 'settings', 'xp_events', 'chat_messages', 'invites']) {
    const r = await anon.from(t).select('*').limit(1);
    assert.ok(r.error || r.data.length === 0, t);
  }
});
await test('привычки не удаляются физически', async () => {
  const r = await B.from('habits').delete().eq('id', bHabit);
  const still = ok(await B.from('habits').select('id').eq('id', bHabit));
  assert.ok(r.error || still.length === 1);
});

console.log('Очки');
await test('за отметку +10 и бонус идеального дня +30', async () => {
  assert.equal(await xp(B), 40);
});
await test('повторная отметка не начисляет повторно', async () => {
  ok(await B.from('habit_logs').upsert({ habit_id: bHabit, date: today, done: true }, { onConflict: 'habit_id,date' }));
  assert.equal(await xp(B), 40);
});
await test('снятие отметки откатывает очки, повторная — возвращает', async () => {
  ok(await B.from('habit_logs').upsert({ habit_id: bHabit, date: today, done: false }, { onConflict: 'habit_id,date' }));
  assert.equal(await xp(B), 0);
  ok(await B.from('habit_logs').upsert({ habit_id: bHabit, date: today, done: true }, { onConflict: 'habit_id,date' }));
  assert.equal(await xp(B), 40);
});
await test('накрутка напрямую невозможна', async () => {
  bad(await B.from('xp_events').insert({ user_id: bId, date: today, kind: 'habit', points: 9999 }), 'insert xp');
  const r = await B.from('profiles').update({ xp_total: 99999 }).eq('user_id', bId);
  assert.ok(r.error, 'xp_total нельзя менять');
  bad(await B.rpc('xp_recompute', { uid: bId, d: today, hid: bHabit }), 'rpc');
  const x = await B.from('habit_logs').upsert({ habit_id: bHabit, date: today, done: true, xp: 999 }, { onConflict: 'habit_id,date' });
  assert.ok(x.error, 'колонку xp клиент писать не может');
  bad(await B.rpc('refresh_user_stats', { uid: bId }), 'внутренняя функция');
  assert.equal(await xp(B), 40);
});
await test('отметка за позавчера: +10 без бонуса идеального дня', async () => {
  ok(await B.from('habit_logs').insert({ habit_id: bHabit, date: addDays(today, -2), done: true }));
  assert.equal(await xp(B), 50);
});
await test('отметка старше 2 дней очков не даёт', async () => {
  ok(await B.from('habit_logs').insert({ habit_id: bHabit, date: addDays(today, -3), done: true }));
  assert.equal(await xp(B), 50);
});
await test('будущие дни отмечать нельзя', async () => {
  bad(await B.from('habit_logs').insert({ habit_id: bHabit, date: addDays(today, 1), done: true }), 'future');
});
const stats = async () => { const [r] = ok(await B.from('user_stats').select('*')); return [r.win_current, r.rank_current]; };
// Как будто отметки ставили вовремя: сдвигаем в прошлое появление привычки и признак отметок
const asIfOnTime = (n) => psql(`alter table habit_logs disable trigger user; update habit_logs set on_time = true where habit_id = '${bHabit}' and date >= '${addDays(today, -n)}'; alter table habit_logs enable trigger user;
  update habits set created_at = now() - interval '${n} days' where id = '${bHabit}';`);
const remark = async (d) => { for (const done of [false, true]) ok(await B.from('habit_logs').upsert({ habit_id: bHabit, date: d, done }, { onConflict: 'habit_id,date' })); };
await test('заполненное прошлое растит личную серию, но не рейтинг и не бонусы', async () => {
  for (const n of [6, 5, 4]) ok(await B.from('habit_logs').insert({ habit_id: bHabit, date: addDays(today, -n), done: true }));
  assert.equal(await xp(B), 50);
  ok(await B.from('habit_logs').insert({ habit_id: bHabit, date: addDays(today, -1), done: true }));
  assert.equal(await xp(B), 60, 'только +10 за вчера, без рубежа и значка');
  assert.deepEqual(await stats(), [7, 3], 'дни до появления привычки рейтинг не растят и не рвут');
  assert.ok((await B.from('habit_logs').update({ on_time: true }).eq('habit_id', bHabit)).error, 'on_time клиент писать не может');
});
await test('поздняя отметка уже существовавшей привычки рвёт серию рейтинга, но не личную', async () => {
  asIfOnTime(6);
  psql(`alter table habit_logs disable trigger user; update habit_logs set on_time = false where habit_id = '${bHabit}' and date = '${addDays(today, -4)}'; alter table habit_logs enable trigger user;`);
  await remark(today);
  assert.deepEqual(await stats(), [7, 4]);
  assert.equal(await xp(B), 60);
});
await test('новая привычка с датой начала в прошлом не рвёт честную серию рейтинга', async () => {
  asIfOnTime(6);
  const h = ok(await B.from('habits').insert({ title: 'С августа', category: 'Тело', sort_order: 70, start_date: addDays(today, -100) }).select().single());
  ok(await B.from('habit_logs').insert({ habit_id: h.id, date: today, done: true }));
  assert.deepEqual(await stats(), [1, 7]);
  psql(`delete from habits where id = '${h.id}'; delete from user_badges where user_id = '${bId}' and badge = 'perfect_week';
    delete from xp_events where user_id = '${bId}' and badge = 'perfect_week'; update user_stats set rank_best = 0 where user_id = '${bId}'; select refresh_xp_total('${bId}');`);
});
await test('рубеж серии 7 дней вовремя: +50 и значок', async () => {
  await remark(today);
  // 30 + 30 (идеальный день) + рубеж 50 + «Идеальная неделя» 100
  assert.equal(await xp(B), 210);
  const badges = ok(await B.from('user_badges').select('badge'));
  assert.ok(badges.some((b) => b.badge === 'streak_7'));
  assert.ok(badges.some((b) => b.badge === 'first_check'));
  assert.ok(badges.some((b) => b.badge === 'perfect_week'));
});
await test('рубеж, полученный раньше за заполненное прошлое, не отнимается', async () => {
  psql(`alter table habit_logs disable trigger user; update habit_logs set on_time = false where habit_id = '${bHabit}' and date < '${addDays(today, -2)}'; alter table habit_logs enable trigger user;`);
  ok(await B.from('habit_logs').upsert({ habit_id: bHabit, date: addDays(today, -1), done: true }, { onConflict: 'habit_id,date' }));
  assert.equal(await xp(B), 210);
  asIfOnTime(6);
  await remark(today);
  assert.deepEqual(await stats(), [7, 7]);
});
await test('«Заполнить прошлое»: личная серия растёт, очки и рейтинг нет, чужое и свежие дни нельзя', async () => {
  const h = ok(await B.from('habits').insert({ title: 'Тренировка', category: 'Тело', sort_order: 71, start_date: today }).select().single());
  const [x0, [, r0]] = [await xp(B), await stats()];
  const days = Array.from({ length: 123 }, (_, i) => addDays(today, -i)).filter((_, i) => i !== 50); // со свежими днями и одним пропуском
  const args = { p_habit: h.id, p_start: addDays(today, -122), p_days: days };
  bad(await C.rpc('fill_past', args), 'чужая привычка');
  assert.ok((await mk().rpc('fill_past', args)).error, 'аноним');
  bad(await B.rpc('fill_past', { ...args, p_start: today }), 'свежая дата');
  bad(await B.rpc('fill_past', { ...args, p_start: addDays(today, -800) }), 'слишком давно');
  const t0 = Date.now();
  assert.equal(ok(await B.rpc('fill_past', args)), 119, '123 дня минус пропуск и три свежих');
  assert.ok(Date.now() - t0 < 3000, `долго: ${Date.now() - t0} мс`);
  assert.equal(ok(await B.rpc('fill_past', args)), 0, 'повтор ничего не добавляет');
  assert.equal(ok(await B.from('habits').select('start_date').eq('id', h.id).single()).start_date, addDays(today, -122));
  const logs = ok(await B.from('habit_logs').select('date, xp, on_time').eq('habit_id', h.id));
  assert.ok(logs.every((l) => l.xp === 0 && !l.on_time && l.date < addDays(today, -2)));
  assert.equal(await xp(B), x0);
  assert.equal((await stats())[1], r0, 'рейтинг не сдвинулся');
  ok(await B.from('habit_logs').insert({ habit_id: h.id, date: today, done: true }));
  assert.equal(await xp(B), x0 + 10, 'обычные отметки после заполнения считаются как всегда');
  psql(`delete from habits where id = '${h.id}'; select refresh_xp_total('${bId}'); select refresh_user_stats('${bId}');`);
});
await test('my_summary отдаёт уровень и серию идеальных дней', async () => {
  const s = ok(await B.rpc('my_summary'))[0];
  assert.equal(s.xp_total, 210);
  assert.equal(s.level, 2);
  assert.equal(s.level_next, 300);
  assert.equal(s.win_current, 7);
});

console.log('Рейтинг');
await test('рейтинг показывает только участвующих (и себя)', async () => {
  const la = ok(await A.rpc('leaderboard', { period: 'all', metric: 'xp' }));
  assert.ok(la.some((r) => r.user_id === aId && r.is_me));
  assert.ok(!la.some((r) => r.user_id === bId), 'B не включил участие');
  const lb = ok(await B.rpc('leaderboard', { period: 'week', metric: 'xp' }));
  assert.ok(lb.some((r) => r.user_id === bId && r.is_me));
  assert.ok(lb.some((r) => r.user_id === aId));
  assert.deepEqual(Object.keys(lb[0]).sort(), ['avatar_v', 'is_me', 'level', 'nickname', 'plan_done', 'plan_total', 'rank', 'today_done', 'today_planned', 'user_id', 'value']);
});
await test('рейтинг ограничен по числу строк, своя строка есть всегда', async () => {
  const l = ok(await B.rpc('leaderboard', { period: 'all', metric: 'xp', max_rows: 1 }));
  assert.ok(l.length <= 2);
  assert.ok(l.some((r) => r.is_me));
});
await test('кеш серий виден только себе', async () => {
  const own = ok(await B.from('user_stats').select('*'));
  assert.equal(own.length, 1);
  assert.equal(own[0].win_current, 7);
});
await test('после включения участия B виден всем', async () => {
  ok(await B.from('profiles').update({ show_in_leaderboard: true }).eq('user_id', bId));
  const la = ok(await A.rpc('leaderboard', { period: 'all', metric: 'current' }));
  const b = la.find((r) => r.user_id === bId);
  assert.ok(b);
  assert.equal(b.value, 7);
});
await test('названия привычек скрыты, пока привычка не публичная', async () => {
  assert.equal(ok(await A.rpc('public_habits', { uid: bId })).length, 0);
  ok(await B.from('habits').update({ is_public: true }).eq('id', bHabit));
  const ph = ok(await A.rpc('public_habits', { uid: bId }));
  assert.equal(ph[0].title, 'Приседания');
});

console.log('Копирование привычек');
let cCopy;
await test('публичные привычки отдают группу и расписание, «N в неделю» — с серией в неделях', async () => {
  const w = ok(await B.from('habits').insert({ title: 'Бассейн', category: 'Спорт', schedule_type: 'times_per_week',
    times_per_week: 1, start_date: addDays(today, -21), is_public: true, sort_order: 50 }).select().single());
  for (const d of [-7, -14]) ok(await B.from('habit_logs').insert({ user_id: bId, habit_id: w.id, date: addDays(today, d), done: true }));
  const ph = ok(await C.rpc('public_habits', { uid: bId }));
  const sq = ph.find((x) => x.title === 'Приседания');
  assert.equal(sq.id, bHabit);
  assert.equal(sq.category, 'Тело');
  assert.equal(sq.schedule_type, 'daily');
  const pool = ph.find((x) => x.title === 'Бассейн');
  assert.ok(pool, 'привычка «N раз в неделю» видна');
  assert.equal(pool.times_per_week, 1);
  assert.equal(pool.current_streak, 2);
});
await test('«Взять себе»: копия с выбранной группой и расписанием, без заметки и серии', async () => {
  ok(await B.from('habits').update({ note: 'личная заметка' }).eq('id', bHabit));
  cCopy = ok(await C.rpc('copy_habit', { src: bHabit, p_category: 'Голова', p_schedule_type: 'weekdays', p_weekdays: [1, 3], p_times: null }));
  assert.equal(cCopy.title, 'Приседания');
  assert.equal(cCopy.category, 'Голова');
  assert.equal(cCopy.schedule_type, 'weekdays');
  assert.deepEqual(cCopy.weekdays, [1, 3]);
  assert.equal(cCopy.note, null);
  assert.equal(cCopy.is_public, false);
  assert.equal(cCopy.copied_from, bId);
  assert.equal(cCopy.start_date, today);
  const mine = ok(await C.from('habits').select('id, copied_from').eq('id', cCopy.id));
  assert.equal(mine[0].copied_from, bId);
});
await test('повторно ту же привычку взять нельзя', async () => {
  const r = await C.rpc('copy_habit', { src: bHabit, p_category: null, p_schedule_type: null, p_weekdays: null, p_times: null });
  assert.match(r.error?.message ?? '', /уже есть/);
});
await test('автору приходит уведомление, другим его не видно', async () => {
  const nb = ok(await B.from('user_notifications').select('kind, text, actor_id'));
  assert.equal(nb.length, 1);
  assert.equal(nb[0].kind, 'habit_copied');
  assert.match(nb[0].text, /^Cat.* теперь тоже делает твою привычку «Приседания»$/);
  assert.equal(ok(await C.from('user_notifications').select('id')).length, 0);
  assert.equal(ok(await A.from('user_notifications').select('id')).length, 0, 'даже админ не видит чужие');
  bad(await C.from('user_notifications').insert({ user_id: bId, kind: 'habit_copied', text: 'фейк' }), 'писать уведомления нельзя');
});
await test('нельзя взять скрытую, свою или несуществующую привычку', async () => {
  const priv = ok(await B.from('habits').insert({ title: 'Секрет', category: 'Тело', sort_order: 60 }).select().single());
  assert.ok((await C.rpc('copy_habit', { src: priv.id, p_category: null, p_schedule_type: null, p_weekdays: null, p_times: null })).error);
  assert.match((await B.rpc('copy_habit', { src: bHabit, p_category: null, p_schedule_type: null, p_weekdays: null, p_times: null })).error?.message ?? '', /твоя/);
  assert.ok((await C.rpc('copy_habit', { src: '00000000-0000-0000-0000-000000000000', p_category: null, p_schedule_type: null, p_weekdays: null, p_times: null })).error);
});
await test('пометку «взята у…» нельзя подделать', async () => {
  bad(await C.from('habits').insert({ title: 'Фейк', category: 'Тело', copied_from: aId }).select(), 'insert copied_from');
  bad(await C.from('habits').update({ copied_from: aId }).eq('id', cCopy.id).select(), 'update copied_from');
  const h = ok(await C.from('habits').select('copied_from').eq('id', cCopy.id).single());
  assert.equal(h.copied_from, bId);
});
await test('свою копию можно спокойно менять и архивировать', async () => {
  ok(await C.from('habits').update({ title: 'Приседания 50', archived_at: today }).eq('id', cCopy.id));
});

console.log('Чат');
let msgId;
await test('сообщение приходит другим участникам в реальном времени', async () => {
  // Realtime после `db reset` поднимается несколько секунд — до 3 попыток
  let lastErr;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try { await realtimeOnce(attempt); return; } catch (e) { lastErr = e; }
  }
  throw lastErr;
});
async function realtimeOnce(attempt) {
  await B.realtime.setAuth((await B.auth.getSession()).data.session.access_token);
  const m = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('realtime timeout')), 20000);
    const ch = B.channel(`t-${rnd}-${attempt}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'chat_messages' }, (p) => {
        clearTimeout(timer); ch.unsubscribe(); resolve(p.new);
      })
      .subscribe(async (status, err) => {
        if (process.env.DEBUG_RT) console.log('      realtime:', status, err?.message ?? '');
        if (status === 'SUBSCRIBED') {
          await sleep(1500);
          ok(await A.from('chat_messages').insert({ text: 'Привет всем!' }));
        }
      });
  });
  assert.equal(m.text, 'Привет всем!');
}
await test('реакции ставятся один раз и снимаются', async () => {
  const m = ok(await B.from('chat_messages').insert({ text: 'Сегодня 7 дней!' }).select().single());
  msgId = m.id;
  ok(await A.from('chat_reactions').insert({ message_id: msgId, emoji: '🔥' }));
  bad(await A.from('chat_reactions').insert({ message_id: msgId, emoji: '🔥' }), 'дубль');
  ok(await C.from('chat_reactions').insert({ message_id: msgId, emoji: '🔥' }));
  assert.equal(ok(await B.from('chat_reactions').select('*').eq('message_id', msgId)).length, 2);
  ok(await A.from('chat_reactions').delete().eq('message_id', msgId).eq('emoji', '🔥'));
  assert.equal(ok(await B.from('chat_reactions').select('*').eq('message_id', msgId)).length, 1);
  bad(await A.from('chat_reactions').insert({ message_id: msgId, emoji: '💩' }), 'чужой эмодзи');
});
await test('нельзя править чужие сообщения, свои — можно', async () => {
  const u = await C.from('chat_messages').update({ text: 'взлом' }).eq('id', msgId).select();
  assert.ok(u.error || u.data.length === 0);
  const e = ok(await B.from('chat_messages').update({ text: 'Сегодня 7 дней подряд!' }).eq('id', msgId).select().single());
  assert.ok(e.edited_at);
});
await test('админ удаляет чужое сообщение', async () => {
  const d = ok(await A.from('chat_messages').update({ deleted_at: new Date().toISOString() }).eq('id', msgId).select().single());
  assert.ok(d.deleted_at);
  assert.equal(d.text, '·');
});
await test('текст удалённого сообщения видит только админ', async () => {
  const r = ok(await A.from('chat_deleted').select('*').eq('message_id', msgId).single());
  assert.equal(r.text, 'Сегодня 7 дней подряд!');
  assert.equal(r.deleted_by, aId);
  for (const c of [B, C]) assert.equal(ok(await c.from('chat_deleted').select('*')).length, 0);
  for (const c of [A, B]) bad(await c.from('chat_deleted').insert({ message_id: msgId, text: 'x' }), 'запись в chat_deleted');
  bad(await A.from('chat_deleted').delete().eq('message_id', msgId), 'удаление из chat_deleted');
});
await test('длина до 1000 символов и лимит частоты', async () => {
  bad(await C.from('chat_messages').insert({ text: 'x'.repeat(1001) }), 'длина');
  let err = null;
  for (let i = 0; i < 6; i++) {
    const r = await C.from('chat_messages').insert({ text: `спам ${i}` });
    if (r.error) { err = r.error; break; }
  }
  assert.ok(err, 'ожидали срабатывание лимита');
});
await test('нельзя писать от имени системы или другого человека', async () => {
  bad(await C.from('chat_messages').insert({ text: 'fake', kind: 'system' }), 'system');
  bad(await C.from('chat_messages').insert({ text: 'fake', user_id: aId }), 'impersonate');
});
await test('заблокированный участник не пишет в чат', async () => {
  ok(await A.rpc('admin_set_blocked', { uid: bId, value: true }));
  bad(await B.from('chat_messages').insert({ text: 'я тут' }), 'blocked');
  ok(await A.rpc('admin_set_blocked', { uid: bId, value: false }));
});

console.log('Флаги функций');
await test('выключение чата флагом работает без деплоя', async () => {
  ok(await A.from('feature_flags').update({ enabled: false }).eq('key', 'chat'));
  assert.equal(ok(await B.from('chat_messages').select('id')).length, 0);
  bad(await B.from('chat_messages').insert({ text: 'тест' }), 'insert при выключенном чате');
  ok(await A.from('feature_flags').update({ enabled: true }).eq('key', 'chat'));
  assert.ok(ok(await B.from('chat_messages').select('id')).length > 0);
});
await test('участник не может менять флаги', async () => {
  const r = ok(await B.from('feature_flags').update({ enabled: false }).eq('key', 'chat').select());
  assert.equal(r.length, 0);
});
await test('флаг только для админа скрывает рейтинг от участников', async () => {
  ok(await A.from('feature_flags').update({ admin_only: true }).eq('key', 'leaderboard'));
  assert.equal(ok(await B.rpc('leaderboard', { period: 'all', metric: 'xp' })).length, 0);
  assert.ok(ok(await A.rpc('leaderboard', { period: 'all', metric: 'xp' })).length > 0);
  ok(await A.from('feature_flags').update({ admin_only: false }).eq('key', 'leaderboard'));
});

console.log('Уведомления админа');
await test('админ видит «Новый пользователь» со ссылкой, участник — нет', async () => {
  const rows = ok(await A.from('admin_notifications').select('kind, text, invite_code').order('id'));
  const bob = rows.find((r) => r.text.includes(`Bob${rnd}`));
  assert.ok(bob, JSON.stringify(rows));
  assert.equal(bob.kind, 'new_user');
  assert.match(bob.text, /^Новый пользователь: Bob\w+ — по ссылке «/);
  assert.ok(bob.invite_code);
  assert.ok(!rows.some((r) => r.text.includes(`Alex${rnd}`)), 'про самого админа уведомления нет');
  assert.equal(ok(await B.from('admin_notifications').select('id')).length, 0);
});
await test('участник не может создавать уведомления', async () => {
  bad(await B.from('admin_notifications').insert({ kind: 'new_user', text: 'x' }), 'insert');
  bad(await A.from('admin_notifications').insert({ kind: 'new_user', text: 'x' }), 'insert admin');
});
await test('архив уведомлений: своё — в архив и обратно, чужое и админское участнику нельзя', async () => {
  const [an] = ok(await A.from('admin_notifications').select('id').is('archived_at', null).limit(1));
  const [bn] = ok(await B.from('user_notifications').select('id').limit(1));
  assert.ok(an && bn, 'есть уведомления для проверки');
  bad(await B.from('user_notifications').update({ archived_at: new Date().toISOString() }).eq('id', bn.id), 'update напрямую');
  assert.ok((await B.rpc('notifications_archive', { p_user: [], p_admin: [an.id], p_archive: true })).error, 'админское — только админу');
  assert.equal(ok(await C.rpc('notifications_archive', { p_user: [bn.id], p_admin: [], p_archive: true })), 0, 'чужое не трогается');
  assert.equal(ok(await B.rpc('notifications_archive', { p_user: [bn.id], p_admin: [], p_archive: true })), 1);
  assert.ok(ok(await B.from('user_notifications').select('archived_at').eq('id', bn.id).single()).archived_at);
  assert.equal(ok(await A.rpc('notifications_archive', { p_user: [], p_admin: [an.id], p_archive: true })), 1);
  assert.equal(ok(await A.rpc('notifications_archive', { p_user: [], p_admin: [an.id], p_archive: false })), 1, 'вернуть');
  assert.equal(ok(await B.rpc('notifications_archive', { p_user: [bn.id], p_admin: [], p_archive: false })), 1);
  assert.equal(ok(await B.from('user_notifications').select('archived_at').eq('id', bn.id).single()).archived_at, null);
});
await test('админ отмечает уведомления прочитанными', async () => {
  const t = new Date().toISOString();
  ok(await A.from('settings').update({ notes_read_at: t }).eq('user_id', aId));
  const st = ok(await A.from('settings').select('notes_read_at').single());
  assert.equal(Date.parse(st.notes_read_at), Date.parse(t));
});

console.log('Фильтр чата');
// с повтором: предыдущие тесты могли упереться в лимит частоты (20 сообщений в минуту)
const say = async (c, text) => {
  for (let i = 0; ; i++) {
    await sleep(2100);
    const r = await c.from('chat_messages').insert({ text }).select().single();
    if (r.error && /Слишком|Не так быстро/.test(r.error.message) && i < 30) { await sleep(5000); continue; }
    return ok(r);
  }
};
let matId, linkId;
await test('сообщение с матом видят только автор и админ', async () => {
  const m = await say(B, `ну это п.и.з.д.е.ц ${rnd}`);
  matId = m.id;
  assert.equal(m.hidden_reason, 'mat');
  assert.equal(ok(await B.from('chat_messages').select('id').eq('id', matId)).length, 1);
  assert.equal(ok(await C.from('chat_messages').select('id').eq('id', matId)).length, 0);
  assert.equal(ok(await A.from('chat_messages').select('hidden_reason').eq('id', matId).single()).hidden_reason, 'mat');
});
await test('сообщение со ссылкой участника скрыто, ссылка админа — нет', async () => {
  const m = await say(B, `заходите t.me/somechannel ${rnd}`);
  linkId = m.id;
  assert.equal(m.hidden_reason, 'link');
  assert.equal(ok(await C.from('chat_messages').select('id').eq('id', linkId)).length, 0);
  const a = await say(A, `мой канал https://example.com ${rnd}`);
  assert.equal(a.hidden_reason, null);
  assert.equal(ok(await C.from('chat_messages').select('id').eq('id', a.id)).length, 1);
});
await test('обычные слова не скрываются', async () => {
  const m = await say(C, `небо, хлеба, команда, оскорблять, застрахую, т.е. 3.5 км ${rnd}`);
  assert.equal(m.hidden_reason, null);
});
await test('автор не может снять скрытие; правка без мата открывает сообщение', async () => {
  const r = await B.from('chat_messages').update({ hidden_reason: null }).eq('id', matId);
  assert.ok(r.error, 'hidden_reason не должен быть доступен клиенту');
  ok(await B.from('chat_messages').update({ text: `всё отлично ${rnd}` }).eq('id', matId));
  assert.equal(ok(await C.from('chat_messages').select('id').eq('id', matId)).length, 1);
});
await test('скрытые сообщения не попадают в непрочитанные', async () => {
  ok(await C.from('settings').update({ chat_read_at: new Date(Date.now() - 1000).toISOString() }).eq('user_id', ok(await C.auth.getUser()).user.id));
  await say(B, `блядь ${rnd}`);
  assert.equal(ok(await C.rpc('chat_unread')), 0);
});
await test('админ получает уведомление о скрытом сообщении', async () => {
  const rows = ok(await A.from('admin_notifications').select('kind, text').eq('kind', 'chat_hidden'));
  assert.ok(rows.some((r) => r.text.includes('(ссылка)') && r.text.includes(`Bob${rnd}`)), JSON.stringify(rows));
  assert.ok(rows.some((r) => r.text.includes('(мат)')));
});
await test('список слов: админ правит, участник не видит', async () => {
  ok(await A.from('chat_filter_words').insert({ pattern: `тестслово${rnd.replace(/[^a-z]/g, '')}*` }));
  assert.equal(ok(await B.from('chat_filter_words').select('pattern')).length, 0);
  bad(await B.from('chat_filter_words').insert({ pattern: 'привет' }), 'insert участником');
  const m = await say(C, `тестслово${rnd.replace(/[^a-z]/g, '')}ами`);
  assert.equal(m.hidden_reason, 'mat');
});

console.log('Антифлуд и модерация');
const uid = async (c) => ok(await c.auth.getUser()).user.id;
await test('пауза между сообщениями и запрет повтора', async () => {
  await say(C, `первое ${rnd}`);
  const r = await C.from('chat_messages').insert({ text: `второе ${rnd}` });
  assert.match(r.error?.message ?? '', /Не так быстро: следующее сообщение через \d+ сек/);
  await sleep(5200);
  const d = await C.from('chat_messages').insert({ text: `  ПЕРВОЕ ${rnd} ` });
  assert.match(d.error?.message ?? '', /уже отправлено/);
});
await test('админа антифлуд не ограничивает', async () => {
  ok(await A.from('chat_messages').insert({ text: `объявление 1 ${rnd}` }));
  ok(await A.from('chat_messages').insert({ text: `объявление 2 ${rnd}` }));
});
await test('мут на время: нельзя писать и ставить реакции, видна причина; снятие', async () => {
  ok(await A.rpc('admin_chat_sanction', { uid: bId, k: 'mute', minutes: 60, why: 'флуд' }));
  const r = await B.from('chat_messages').insert({ text: `можно? ${rnd}` });
  assert.match(r.error?.message ?? '', /ограничил тебе чат до .*Причина: флуд/);
  bad(await B.from('chat_reactions').insert({ message_id: (await say(C, `для реакции ${rnd}`)).id, emoji: '🔥' }), 'реакция в муте');
  const st = ok(await B.rpc('chat_my_status'))[0];
  assert.equal(st.muted, true); assert.ok(st.muted_until); assert.equal(st.mute_reason, 'флуд');
  ok(await A.rpc('admin_chat_lift', { uid: bId, k: 'mute' }));
  assert.equal(ok(await B.rpc('chat_my_status'))[0].muted, false);
  await say(B, `снова тут ${rnd}`);
});
await test('мут навсегда', async () => {
  ok(await A.rpc('admin_chat_sanction', { uid: bId, k: 'mute', minutes: null, why: null }));
  const r = await B.from('chat_messages').insert({ text: `эй ${rnd}` });
  assert.match(r.error?.message ?? '', /отключил тебе возможность писать/);
  ok(await A.rpc('admin_chat_lift', { uid: bId, k: 'mute' }));
});
await test('теневой мут: пишет, но видят только он и админ; сам об этом не знает', async () => {
  ok(await A.rpc('admin_chat_sanction', { uid: bId, k: 'shadow', minutes: 1440, why: 'спам' }));
  const m = await say(B, `тень ${rnd}`);
  assert.equal(m.hidden_reason, 'shadow');
  assert.equal(ok(await C.from('chat_messages').select('id').eq('id', m.id)).length, 0);
  assert.equal(ok(await A.from('chat_messages').select('id').eq('id', m.id)).length, 1);
  const st = ok(await B.rpc('chat_my_status'))[0];
  assert.equal(st.muted, false);
  assert.ok(!('shadow' in st) && !JSON.stringify(st).includes('спам'));
  ok(await A.rpc('admin_chat_lift', { uid: bId, k: 'shadow' }));
  assert.equal((await say(B, `свет ${rnd}`)).hidden_reason, null);
});
await test('предупреждение: участник видит причину и подтверждает', async () => {
  const cId = await uid(C);
  ok(await A.rpc('admin_chat_sanction', { uid: cId, k: 'warn', minutes: null, why: 'без оскорблений, пожалуйста' }));
  const st = ok(await C.rpc('chat_my_status'))[0];
  assert.equal(st.warn_reason, 'без оскорблений, пожалуйста');
  ok(await C.rpc('chat_ack_warning', { wid: st.warn_id }));
  assert.equal(ok(await C.rpc('chat_my_status'))[0].warn_id, null);
  const s = ok(await A.rpc('admin_chat_status')).find((r) => r.user_id === cId);
  assert.equal(s.warnings, 1);
  assert.ok(ok(await A.rpc('admin_chat_history', { uid: cId })).length >= 1);
});
await test('удаление всех сообщений участника за сутки', async () => {
  const n = ok(await A.rpc('admin_chat_purge', { uid: bId, hours: 24 }));
  assert.ok(n > 0);
  assert.equal(ok(await C.from('chat_messages').select('id').eq('user_id', bId).is('deleted_at', null)).length, 0);
});
await test('участник не может модерировать, читать санкции и править правила; админа не замьютить', async () => {
  const cId = await uid(C);
  bad(await B.rpc('admin_chat_sanction', { uid: cId, k: 'mute', minutes: 60, why: 'x' }), 'санкция участником');
  bad(await B.rpc('admin_chat_status'), 'статус участником');
  bad(await B.from('chat_sanctions').select('*'), 'чтение санкций');
  const u = ok(await B.from('chat_rules').update({ value: 0 }).eq('key', 'min_interval_sec').select());
  assert.equal(u.length, 0);
  bad(await A.rpc('admin_chat_sanction', { uid: aId, k: 'mute', minutes: 60, why: 'x' }), 'мут себя');
  ok(await A.from('chat_rules').update({ value: 3 }).eq('key', 'min_interval_sec'));
  ok(await A.from('chat_rules').update({ value: 5 }).eq('key', 'min_interval_sec'));
});

console.log('Безопасность (аудит)');
// Прямой SQL к локальной базе — для проверки прав и сценариев, недоступных через API.

await test('через public_profiles нельзя менять, удалять и создавать профили', async () => {
  const before = ok(await A.from('profiles').select('nickname').eq('user_id', aId).single()).nickname;
  bad(await B.from('public_profiles').update({ nickname: 'HACKED' }).eq('user_id', aId).select(), 'переименование чужого');
  bad(await B.from('public_profiles').update({ nickname: 'HACKED' }).eq('user_id', bId).select(), 'запись в view');
  bad(await B.from('public_profiles').delete().eq('user_id', aId).select(), 'удаление чужого');
  bad(await B.from('public_profiles').insert({ user_id: crypto.randomUUID(), nickname: 'ghost' }).select(), 'вставка');
  const p = ok(await A.from('profiles').select('nickname, role').eq('user_id', aId).single());
  assert.equal(p.nickname, before);
  assert.equal(p.role, 'admin');
});
await test('аноним не вызывает функции участников и админа, но проверяет код приглашения', async () => {
  const anon = mk();
  for (const [f, args] of [['admin_overview', {}], ['admin_members', {}], ['leaderboard', {}], ['my_summary', {}],
    ['chat_my_status', {}], ['admin_chat_status', {}], ['user_today', { uid: aId }]]) {
    const r = await anon.rpc(f, args);
    assert.ok(r.error, `аноним вызвал ${f}`);
  }
  assert.equal(ok(await anon.rpc('check_invite', { code: 'NOPE0000' })), false);
  assert.equal(typeof ok(await anon.rpc('nickname_free', { nick: 'кто-то' })), 'boolean');
});
await test('пустая таблица профилей не открывает регистрацию без кода и роль админа', async () => {
  const out = psql(`begin;
    delete from public.chat_sanctions; delete from public.admin_notifications; delete from public.profiles;
    create temp table boot_result (v text);
    insert into boot_result select 'invite ' || public.check_invite('NOPE0000');
    do $$ begin
      insert into auth.users (id, email, raw_user_meta_data, aud, role)
      values (gen_random_uuid(), 'boot_${rnd}@test.local', '{"nickname":"Boot${rnd}"}', 'authenticated', 'authenticated');
      insert into boot_result values ('registered');
    exception when others then insert into boot_result values ('refused');
    end $$;
    select v from boot_result order by v;
    rollback;`);
  assert.deepEqual(out.split('\n').filter((x) => /^(invite|registered|refused)/.test(x)), ['invite false', 'refused']);
});
await test('аватар — только эмодзи или картинка, заметки до 500 символов', async () => {
  bad(await B.from('profiles').update({ avatar: 'https://evil.example/track.gif' }).eq('user_id', bId).select(), 'внешняя ссылка');
  ok(await B.from('profiles').update({ avatar: '🦊' }).eq('user_id', bId));
  ok(await B.from('profiles').update({ avatar: 'data:image/webp;base64,AAAA' }).eq('user_id', bId));
  bad(await B.from('habits').update({ note: 'x'.repeat(501) }).eq('id', bHabit).select(), 'длинная заметка');
  bad(await B.from('habit_logs').upsert({ user_id: bId, habit_id: bHabit, date: today, done: true, note: 'x'.repeat(501) }, { onConflict: 'habit_id,date' }).select(), 'длинная заметка отметки');
});
await test('не больше 100 привычек на человека', async () => {
  const have = ok(await C.from('habits').select('id')).length;
  const rows = Array.from({ length: 101 - have }, (_, i) => ({ user_id: undefined, title: `h${i}`, category: 'Тест', schedule_type: 'daily' }));
  const cId = await uid(C);
  rows.forEach((r) => { r.user_id = cId; });
  const r = await C.from('habits').insert(rows);
  assert.match(r.error?.message ?? '', /максимум 100/);
  assert.equal(ok(await C.from('habits').select('id')).length, have, 'частичная вставка');
});
await test('серии и расписание на сервере совпадают с эталоном (как и на клиенте)', async () => {
  const streaks = JSON.parse(readFileSync(new URL('../fixtures/streaks.json', import.meta.url)));
  const sql = streaks.map((c) => `select (public.streak_calc('{${c.states.join(',')}}'::smallint[], ${c.soft}, ${c.lastPending})).*;`).join('\n');
  const rows = psql(sql).split('\n');
  streaks.forEach((c, i) => assert.equal(rows[i], `${c.current}|${c.best}`, `streak_calc #${i} ${JSON.stringify(c)}`));
  const sched = JSON.parse(readFileSync(new URL('../fixtures/schedule.json', import.meta.url)));
  const sql2 = sched.map((c) => `select public.is_scheduled(jsonb_populate_record(null::public.habits, '${JSON.stringify(c.habit)}'::jsonb), '${c.date}');`).join('\n');
  const rows2 = psql(sql2).split('\n');
  sched.forEach((c, i) => assert.equal(rows2[i] === 't', c.scheduled, `is_scheduled #${i}`));
});
await test('права ролей anon/authenticated совпадают с утверждённым списком', async () => {
  // Любая новая таблица, view или функция с доступом для участников/анонимов меняет этот список:
  // тест падает, пока изменение не проверено и не внесено в tests/db/privileges.json
  // (обновить: UPDATE_PRIVILEGES=1 npm run test:db).
  const snap = psql(`
    select 'table ' || table_name || ' ' || grantee || ' ' || string_agg(privilege_type, ',' order by privilege_type)
      from information_schema.role_table_grants
      where table_schema = 'public' and grantee in ('anon', 'authenticated') group by table_name, grantee
    union all
    select 'column ' || table_name || ' ' || grantee || ' ' || privilege_type || ' ' || string_agg(column_name, ',' order by column_name)
      from information_schema.column_privileges
      where table_schema = 'public' and grantee in ('anon', 'authenticated') and privilege_type in ('INSERT', 'UPDATE')
        and (table_name, grantee, privilege_type) not in (select table_name, grantee, privilege_type from information_schema.role_table_grants where table_schema = 'public')
      group by table_name, grantee, privilege_type
    union all
    select 'function ' || p.proname || ' ' || r.rolname
      from pg_proc p join pg_namespace n on n.oid = p.pronamespace cross join (values ('anon'), ('authenticated')) r(rolname)
      where n.nspname = 'public' and p.prokind = 'f' and has_function_privilege(r.rolname, p.oid, 'execute')
        and p.prorettype <> 'trigger'::regtype
    order by 1;`).split('\n');
  const file = new URL('./privileges.json', import.meta.url);
  if (process.env.UPDATE_PRIVILEGES) writeFileSync(file, JSON.stringify(snap, null, 1) + '\n');
  const want = JSON.parse(readFileSync(file));
  const added = snap.filter((x) => !want.includes(x));
  const removed = want.filter((x) => !snap.includes(x));
  assert.deepEqual({ added, removed }, { added: [], removed: [] });
  assert.ok(!snap.some((x) => / anon /.test(x) && !/^function (check_invite|nickname_free) anon$/.test(x)), 'у anon лишние права');
  assert.ok(!snap.some((x) => /TRUNCATE|TRIGGER|REFERENCES/.test(x)), 'опасные права на таблицы');
  assert.ok(!snap.some((x) => /^table public_profiles .*(INSERT|UPDATE|DELETE)/.test(x)), 'запись в public_profiles');
});

console.log('Пуш-напоминания');
const localNow = "date_trunc('minute', now() at time zone 'Asia/Bangkok')::time";
const claim = () => psql('select payload::text from public.push_claim();').split('\n').filter(Boolean).map((x) => JSON.parse(x));
let pushHabit;
await test('устройство подписывается, чужие подписки и адреса не видны', async () => {
  ok(await B.rpc('push_subscribe', { p_endpoint: `https://push.example.com/${rnd}`, p_p256dh: 'k', p_auth: 'a', p_ua: 'test' }));
  ok(await B.rpc('push_subscribe', { p_endpoint: `https://push.example.com/${rnd}`, p_p256dh: 'k2', p_auth: 'a2', p_ua: 'test' }));
  assert.equal(ok(await B.from('push_subscriptions').select('id, ua')).length, 1, 'повторная подписка не дублируется');
  assert.equal(ok(await C.from('push_subscriptions').select('id')).length, 0);
  assert.ok((await B.from('push_subscriptions').select('endpoint')).error, 'адрес устройства клиенту не отдаётся');
  assert.ok((await B.rpc('push_subscribe', { p_endpoint: 'http://evil.local/x', p_p256dh: 'k', p_auth: 'a', p_ua: '' })).error, 'только https');
});
await test('рассылку и кнопки уведомлений вызывает только сервер', async () => {
  for (const f of ['push_claim', 'push_pending', 'push_tick']) assert.ok((await B.rpc(f)).error, f);
  assert.ok((await B.rpc('push_action', { p_token: '00000000-0000-0000-0000-000000000000', p_action: 'done' })).error);
  assert.ok((await B.rpc('push_set_config', { p_url: 'https://evil', p_public: 'x', p_private: 'y' })).error);
});
await test('напоминание приходит в своё время и только по неотмеченной привычке, один раз', async () => {
  pushHabit = ok(await B.from('habits').insert({ title: 'Растяжка', category: 'Тело', remind_at: '07:00', sort_order: 70 }).select().single());
  psql(`update habits set remind_at = ${localNow} where id in ('${pushHabit.id}', '${bHabit}');`); // bHabit уже отмечена сегодня
  assert.equal(psql('select public.push_pending();'), 't');
  const m = claim();
  assert.equal(m.length, 1);
  assert.equal(m[0].title, '⏰ Растяжка');
  assert.deepEqual(m[0].actions, ['done', 'snooze']);
  assert.ok(m[0].token);
  assert.equal(claim().length, 0, 'повторно в тот же день не приходит');
  assert.equal(psql('select public.push_pending();'), 'f');
  pushHabit.token = m[0].token;
});
await test('кнопка «Сделал» в уведомлении отмечает привычку', async () => {
  assert.equal(psql(`select public.push_action('${pushHabit.token}', 'done');`), 'done');
  const l = ok(await B.from('habit_logs').select('done').eq('habit_id', pushHabit.id).eq('date', today));
  assert.equal(l[0]?.done, true);
});
await test('несколько привычек в одно время — одно уведомление; «Через час» напоминает снова', async () => {
  const a = ok(await B.from('habits').insert({ title: 'Планка', category: 'Тело', sort_order: 71 }).select().single());
  const b = ok(await B.from('habits').insert({ title: 'Холодный душ', category: 'Тело', sort_order: 72 }).select().single());
  psql(`update habits set remind_at = ${localNow} where id in ('${a.id}', '${b.id}');`);
  const m = claim();
  assert.equal(m.length, 1);
  assert.equal(m[0].title, '⏰ Осталось 2 привычки');
  assert.match(m[0].body, /Планка/);
  assert.deepEqual(m[0].actions, ['snooze']);
  assert.equal(psql(`select public.push_action('${m[0].token}', 'snooze');`), 'snoozed');
  assert.equal(claim().length, 0, 'до срока не приходит');
  ok(await B.from('habit_logs').insert({ user_id: bId, habit_id: b.id, date: today, done: true }));
  psql(`update push_snoozes set due_at = now() - interval '1 minute';`);
  const m2 = claim();
  assert.equal(m2.length, 1);
  assert.equal(m2[0].title, '⏰ Планка', 'сделанная за час привычка уже не напоминается');
});
await test('вечерняя сводка: сколько сделано и что осталось', async () => {
  psql(`update settings set summary_at = ${localNow} where user_id = '${bId}';`);
  const m = claim();
  assert.equal(m.length, 1);
  assert.match(m[0].title, /^🌙 Итог дня: \d+ из \d+$/);
  assert.match(m[0].body, /^Осталось: .*Планка/);
  assert.equal(claim().length, 0);
});
await test('по числам месяца: правила расписания проверяет база', async () => {
  const bad = [
    { title: 'x', schedule_type: 'monthdays', month_days: [] },
    { title: 'x', schedule_type: 'monthdays', month_days: [33] },
    { title: 'x', schedule_type: 'monthdays', month_days: [5], month_repeat: false },
    { title: 'x', schedule_type: 'monthdays', month_days: [5], remind_before: 2 },
  ];
  for (const b of bad) assert.ok((await B.from('habits').insert(b)).error, JSON.stringify(b));
  const h = ok(await B.from('habits').insert({ title: 'Оплата', category: 'Дела', schedule_type: 'monthdays',
    month_days: [5, 16, 32], start_date: '2026-11-01', sort_order: 80 }).select().single());
  const sched = (d) => psql(`select public.is_scheduled(h, '${d}') from habits h where id = '${h.id}';`) === 't';
  assert.equal(sched('2026-12-05'), true);
  assert.equal(sched('2026-12-06'), false);
  assert.equal(sched('2027-02-28'), true, 'последний день февраля');
  ok(await B.from('habits').update({ month_repeat: false, end_date: '2026-12-16' }).eq('id', h.id));
  assert.equal(sched('2026-12-16'), true);
  assert.equal(sched('2027-01-05'), false, 'разовая после end_date не планируется');
  ok(await B.from('habits').update({ archived_at: today, end_date: null, month_repeat: true }).eq('id', h.id));
});
await test('«Напомнить заранее» приходит за N дней и один раз', async () => {
  const dt = new Date(today + 'T00:00:00Z'); dt.setUTCDate(dt.getUTCDate() + 3);
  const h = ok(await B.from('habits').insert({ title: 'Платёж по кредиту', category: 'Дела', schedule_type: 'monthdays',
    month_days: [dt.getUTCDate()], remind_before: 3, sort_order: 81 }).select().single());
  psql(`update habits set remind_at = ${localNow} where id = '${h.id}';`);
  const m = claim();
  assert.equal(m.length, 1);
  assert.equal(m[0].title, '📅 Через 3 дня: Платёж по кредиту');
  assert.equal(claim().length, 0, 'повторно не приходит');
  ok(await B.from('habits').update({ archived_at: today }).eq('id', h.id));
});
await test('тестовое уведомление уходит на устройства участника', async () => {
  assert.equal(ok(await B.rpc('push_test')), 1);
  const m = claim();
  assert.equal(m.length, 1);
  assert.match(m[0].title, /Напоминания работают/);
  assert.equal(ok(await C.rpc('push_test')), 0, 'у C нет устройств');
  assert.equal(claim().length, 0);
});
await test('ответ в чате: колокольчик и пуш адресату, себе — нет, при открытом чате пуша нет', async () => {
  const fast = () => psql("alter table chat_messages disable trigger user; update chat_messages set created_at = created_at - interval '3 minutes'; alter table chat_messages enable trigger user;");
  const ripe = () => psql("update push_outbox set created_at = now() - interval '20 seconds';");
  const replies = async (c) => ok(await c.from('user_notifications').select('id, text, body, message_id').eq('kind', 'chat_reply').order('id'));
  claim();
  ok(await B.from('settings').update({ chat_seen_at: new Date(Date.now() - 60000).toISOString() }).eq('user_id', bId));
  fast();
  const q = ok(await B.from('chat_messages').insert({ text: `вопрос ${rnd}` }).select().single());
  const r = ok(await A.from('chat_messages').insert({ text: `ответ ${rnd}`, reply_to: q.id }).select().single());
  const n = await replies(B);
  assert.equal(n.length, 1);
  assert.match(n[0].text, /^Alex.* отвечает тебе в чате$/);
  assert.equal(n[0].body, `ответ ${rnd}`);
  assert.equal(n[0].message_id, r.id);
  assert.equal((await replies(C)).length, 0, 'другим не видно');
  assert.equal(psql('select public.push_pending();'), 'f', 'первые 10 секунд ждём');
  ripe();
  let m = claim();
  assert.equal(m.length, 1);
  assert.match(m[0].title, /Alex.* отвечает тебе$/);
  assert.equal(m[0].url, `#/chat/${r.id}`);
  assert.equal(claim().length, 0, 'второй раз не приходит');
  // чат открыт
  ok(await A.from('chat_messages').insert({ text: `ещё ${rnd}`, reply_to: q.id }));
  ok(await B.from('settings').update({ chat_seen_at: new Date().toISOString() }).eq('user_id', bId));
  ripe();
  assert.equal(claim().length, 0, 'видел в чате — пуша нет');
  psql('delete from push_outbox;');
  // выключатель
  ok(await B.from('settings').update({ chat_reply_push: false, chat_seen_at: new Date(Date.now() - 60000).toISOString() }).eq('user_id', bId));
  const r3 = ok(await A.from('chat_messages').insert({ text: `третий ${rnd}`, reply_to: q.id }).select().single());
  ripe();
  assert.equal(claim().length, 0, 'пуш выключен');
  assert.equal((await replies(B)).length, 3, 'в колокольчике остаётся');
  // правка, удаление, ответ самому себе, скрытый фильтром
  ok(await A.from('chat_messages').update({ text: 'поправил' }).eq('id', r3.id));
  assert.equal((await replies(B))[2].body, 'поправил');
  ok(await A.from('chat_messages').update({ deleted_at: new Date().toISOString() }).eq('id', r3.id));
  assert.equal((await replies(B)).length, 2, 'удалённый ответ убран');
  fast();
  ok(await B.from('chat_messages').insert({ text: `сам себе ${rnd}`, reply_to: q.id }));
  assert.equal((await replies(B)).length, 2);
  fast();
  psql(`insert into chat_messages (user_id, text, reply_to) select '${bId}', 'смотри https://spam.example.com', ${r.id};`);
  assert.equal((await replies(A)).length, 0, 'скрытый фильтром ответ не уведомляет');
  ok(await B.from('settings').update({ chat_reply_push: true }).eq('user_id', bId));
});
await test('события раз в год: только свои, проверка даты, пуш в день и заранее по одному разу', async () => {
  const md = (d) => ({ month: Number(d.slice(5, 7)), day: Number(d.slice(8)) });
  const y = Number(today.slice(0, 4));
  const e = ok(await B.from('events').insert({ title: 'ДР мамы', kind: 'birthday', ...md(today), year: y - 61 }).select().single());
  const in3 = addDays(today, 3);
  const e2 = ok(await B.from('events').insert({ title: 'Свадьба', kind: 'anniversary', ...md(in3), year: Number(in3.slice(0, 4)) - 2, remind_before: 3 }).select().single());
  assert.equal(ok(await A.from('events').select('id')).length, 0, 'чужие события не видны даже админу');
  assert.equal(ok(await C.from('events').update({ title: 'взлом' }).eq('id', e.id).select()).length, 0);
  assert.equal(ok(await C.from('events').delete().eq('id', e.id).select()).length, 0);
  assert.ok((await C.from('events').insert({ title: 'x', month: 1, day: 1, user_id: bId })).error, 'за другого нельзя');
  assert.ok((await mk().from('events').select('id')).error, 'аноним');
  for (const b of [{ month: 2, day: 30 }, { month: 4, day: 31 }, { month: 13, day: 1 }, { month: 1, day: 0 }, { month: 1, day: 1, remind_before: 2 }, { month: 1, day: 1, kind: 'x' }]) {
    assert.ok((await B.from('events').insert({ title: 'x', ...b })).error, JSON.stringify(b));
  }
  psql(`update events set remind_at = ${localNow} where user_id = '${bId}';`);
  const m = claim();
  assert.deepEqual(m.map((x) => [x.title, x.body]).sort(), [
    ['🎂 Сегодня: ДР мамы', 'Исполняется 61 год'], ['📅 Через 3 дня: Свадьба', '2 года']].sort());
  assert.equal(claim().length, 0, 'повторно не приходит');
  assert.equal(psql("select public.event_on(2::smallint, 29::smallint, '2027-02-28'), public.event_on(2::smallint, 29::smallint, '2028-02-28');"), 't|f');
  ok(await B.from('events').delete().in('id', [e.id, e2.id]));
});
await test('рейтинг: «сегодня N из M» совпадает с отметками, «N раз в неделю» не считается', async () => {
  const row = async () => ok(await B.rpc('leaderboard', { period: 'all', metric: 'xp' })).find((r) => r.is_me);
  const r0 = await row();
  const h = ok(await B.from('habits').insert({ title: 'Для рейтинга', category: 'Тело', sort_order: 60 }).select().single());
  const w = ok(await B.from('habits').insert({ title: 'Недельная', category: 'Тело', schedule_type: 'times_per_week', times_per_week: 3, sort_order: 61 }).select().single());
  assert.deepEqual([(await row()).today_done, (await row()).today_planned], [r0.today_done, r0.today_planned + 1]);
  ok(await B.from('habit_logs').insert({ habit_id: h.id, user_id: bId, date: today, done: true }));
  assert.equal((await row()).today_done, r0.today_done + 1);
  ok(await B.from('habit_logs').delete().eq('habit_id', h.id));
  psql(`delete from habits where id in ('${h.id}', '${w.id}');`);
});
await test('рейтинг «% плана»: свой план, только вовремя, без сегодня, равный процент — по числу отметок', async () => {
  const code = ok(await A.rpc('admin_create_invite', { uses: 3, days_valid: 1 }));
  const mkUser = async (n, habits, missed) => { // habits привычек 10 дней назад, missed пропусков; сегодня не отмечено ничего
    const { c, r } = await signUp(`p${n}_${rnd}@test.local`, { nickname: `Pct${n}${rnd}`, invite_code: code, show_in_leaderboard: true });
    const id = ok(r).user.id;
    psql(`insert into habits(user_id,title,start_date,created_at) select '${id}', 'п'||g, user_today('${id}')-10, now()-interval '10 days' from generate_series(1,${habits}) g;
      alter table habit_logs disable trigger user;
      insert into habit_logs(user_id,habit_id,date,done,on_time) select user_id,id,start_date+g,true,true from habits, generate_series(0,9) g where user_id='${id}';
      delete from habit_logs where ctid in (select ctid from habit_logs where user_id='${id}' and date > user_today('${id}')-7 limit ${missed});
      alter table habit_logs enable trigger user;`);
    return { c, id };
  };
  const [p2, p8, p4] = [await mkUser(2, 2, 0), await mkUser(8, 8, 0), await mkUser(4, 4, 1)];
  const get = async (period) => { const l = ok(await A.rpc('leaderboard', { period, metric: 'percent', max_rows: 200 })); return (u) => l.find((x) => x.user_id === u.id); };
  const pick = (r) => [r.value, r.plan_done, r.plan_total];
  const w = await get('week'), m = await get('month');
  assert.deepEqual([pick(w(p2)), pick(w(p8)), pick(w(p4))], [[100, 14, 14], [100, 56, 56], [96, 27, 28]]);
  assert.deepEqual([pick(m(p2)), pick(m(p8)), pick(m(p4))], [[100, 20, 20], [100, 80, 80], [97, 39, 40]]);
  assert.ok(w(p8).rank < w(p2).rank && w(p2).rank < w(p4).rank, 'равный процент — выше у кого больше отметок');
  // заполненное прошлое не меняет процент; привычка без плана не попадает в список к другим
  const h = ok(await p2.c.from('habits').insert({ title: 'С августа', start_date: addDays(today, -100) }).select().single());
  ok(await p2.c.rpc('fill_past', { p_habit: h.id, p_start: addDays(today, -100), p_days: Array.from({ length: 90 }, (_, i) => addDays(today, -100 + i)) }));
  assert.deepEqual(pick((await get('all'))(p2)), [100, 20, 20]);
  psql(`update habits set archived_at = start_date where user_id = '${p4.id}';`);
  assert.equal((await get('week'))(p4), undefined, 'без плана другим не показываем');
  const own = ok(await p4.c.rpc('leaderboard', { period: 'week', metric: 'percent' })).find((x) => x.is_me);
  assert.equal(own.plan_total, 0, 'сам себя видит всегда');
  psql(`update profiles set show_in_leaderboard = false where user_id in ('${p2.id}', '${p8.id}', '${p4.id}');`);
});
await test('отписка устройства', async () => {
  ok(await B.rpc('push_unsubscribe', { p_endpoint: `https://push.example.com/${rnd}` }));
  assert.equal(ok(await B.from('push_subscriptions').select('id')).length, 0);
});

console.log('Согласие на рейтинг');
await test('галочка «Показывать меня в рейтинге» при регистрации', async () => {
  const c3 = ok(await A.rpc('admin_create_invite', { uses: 1, days_valid: 1 }));
  const { c, r } = await signUp(`d_${rnd}@test.local`, { nickname: `Dan${rnd}`, invite_code: c3, show_in_leaderboard: true });
  ok(r);
  assert.equal(ok(await c.from('profiles').select('show_in_leaderboard').single()).show_in_leaderboard, true);
  assert.equal(ok(await c.from('settings').select('rating_asked').single()).rating_asked, true);
  const lb = ok(await B.rpc('leaderboard', { period: 'all', metric: 'xp' }));
  assert.ok(lb.some((x) => x.nickname === `Dan${rnd}`), 'виден другим в рейтинге');
});

console.log('Просмотры в чате');
await test('«👁»: считаются только открывшие чат после сообщения, автор не считается', async () => {
  const m = ok(await A.from('chat_messages').insert({ text: `просмотры ${rnd}` }).select().single());
  const v0 = ok(await C.rpc('chat_views', { p_ids: [m.id] }));
  assert.deepEqual(v0, [{ id: m.id, views: 0 }], 'регистрация без захода в чат — не просмотр');
  ok(await A.from('settings').update({ chat_seen_at: new Date().toISOString() }).eq('user_id', aId));
  assert.equal(ok(await C.rpc('chat_views', { p_ids: [m.id] }))[0].views, 0, 'автор не считается');
  ok(await B.from('settings').update({ chat_seen_at: new Date(Date.now() + 1000).toISOString() }).eq('user_id', bId));
  assert.equal(ok(await C.rpc('chat_views', { p_ids: [m.id] }))[0].views, 1);
  const who = ok(await A.rpc('chat_viewers', { p_id: m.id }));
  assert.deepEqual(who.map((x) => x.nickname), [`Bob${rnd}`]);
  bad(await B.rpc('chat_viewers', { p_id: m.id }), 'кто видел — только админ');
  bad(await mk().rpc('chat_views', { p_ids: [m.id] }), 'аноним');
});

console.log('Удаление участника');
await test('участник удаляется целиком, у остальных ничего не меняется', async () => { // последним: Боба больше нет
  const n = (sql) => Number(psql(sql));
  assert.ok(n(`select count(*) from habit_logs where user_id='${bId}'`) > 0, 'есть отметки');
  assert.ok(n(`select count(*) from chat_messages where user_id='${bId}'`) > 0, 'есть сообщения');
  ok(await B.from('events').insert({ kind: 'birthday', title: 'Мама', month: 5, day: 5 }));
  const bobMsg = n(`select max(id) from chat_messages where user_id='${bId}'`);
  const reply = async (text) => ok(await A.from('chat_messages').insert({ text, reply_to: bobMsg }).select('id').single()).id;
  const live = await reply(`ответ Бобу ${rnd}`), gone = await reply(`удалённый ответ Бобу ${rnd}`);
  ok(await A.from('chat_messages').update({ deleted_at: new Date().toISOString() }).eq('id', gone));
  // xp_total и серии остальных до и после
  const others = () => psql(`select user_id, (select coalesce(sum(points),0) from xp_events x where x.user_id=p.user_id), (select count(*) from habit_logs l where l.user_id=p.user_id),
    (select count(*) from habits h where h.user_id=p.user_id), (select count(*) from chat_messages m where m.user_id=p.user_id),
    (select (win_best, rank_best) from user_stats s where s.user_id=p.user_id) from profiles p where user_id <> '${bId}' order by 1`);
  const before = others();
  psql(`delete from auth.users where id='${bId}';`);
  for (const t of psql(`select table_name from information_schema.columns c join information_schema.tables t using (table_schema, table_name)
      where table_schema='public' and column_name='user_id' and table_type='BASE TABLE'`).trim().split('\n'))
    assert.equal(n(`select count(*) from public.${t} where user_id='${bId}'`), 0, `остались строки в ${t}`);
  assert.equal(others(), before);
  assert.equal(psql(`select string_agg(coalesce(reply_to::text, 'нет') || ' ' || text, '; ' order by id) from chat_messages where id in (${live}, ${gone})`),
    `нет ответ Бобу ${rnd}; нет ·`, 'ответы целы и ни к чему не привязаны');
  assert.equal(n('select count(*) from chat_messages m where reply_to is not null and not exists (select 1 from chat_messages c where c.id = m.reply_to)'), 0);
});

console.log(`\n${passed} пройдено, ${failures.length} упало`);
if (failures.length) process.exit(1);
process.exit(0);
