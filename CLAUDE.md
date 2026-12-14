# CLAUDE.md — трекер привычек

Мобильный PWA-трекер привычек с очками, рейтингом и чатом. Интерфейс на русском, основное устройство — телефон Android (Chrome).
Сайт: https://strafer2012.github.io/habit-tracker/

## Стек
- Vite + React 19 + TypeScript + Tailwind 3. Без тяжёлых библиотек: графики на SVG, иконки — `src/lib/icons.tsx`.
- Supabase: Auth (email + пароль), Postgres + RLS, Realtime (чат, флаги).
- PWA: `vite-plugin-pwa` (кеш оболочки), офлайн-очередь отметок в `src/lib/store.ts`.
- Деплой: GitHub Actions → GitHub Pages (`.github/workflows/deploy.yml`).

## Структура
```
src/
  App.tsx              оболочка: шапка (тема, профиль), нижняя навигация, роутинг
  lib/                 общее: store (состояние, кеш, офлайн-очередь), supabase, dates, schedule,
                       streaks (серии, зеркало SQL), stats, router (hash), theme, ui, icons, types
  modules/
    auth/              вход и регистрация по коду
    today/             главный экран
    habits/            список, форма, шаблоны, группы
    calendar/          месячная сетка и правка дня
    stats/             статистика
    xp/                уровень, очки, значки (данные считает сервер)
    leaderboard/       рейтинг
    chat/              чат и счётчик непрочитанных
    admin/             приглашения, участники, флаги, правила очков
    settings/          профиль, тема, часовой пояс, экспорт/импорт, пароль
supabase/migrations/   версионные SQL-миграции (единственный способ менять схему)
tests/unit/            vitest: серии, расписание, статистика
tests/db/run.mjs       интеграционные тесты базы: RLS, приглашения, очки, рейтинг, чат, флаги
tests/e2e/smoke.mjs    сквозная проверка в браузере (Playwright), запускается вручную
```

## Команды
```
npm install
npm run db:start        # локальная Supabase в Docker (миграции применяются автоматически)
npm run db:reset        # пересоздать локальную базу с нуля
npm run dev             # .env.local: VITE_SUPABASE_URL=http://127.0.0.1:54321, VITE_SUPABASE_ANON_KEY из `npx supabase status`
npm test                # unit-тесты
npm run test:db         # тесты базы (на ЧИСТОЙ базе: сначала db:reset, подождать ~15 с для Realtime)
npm run build           # tsc + сборка в dist/
# E2E: npm run build && npx vite preview --port 4173 & node tests/e2e/smoke.mjs /tmp/shots
```
Деплой — автоматически при пуше в `main`: тесты → миграции в боевую базу (если заданы секреты) → GitHub Pages.

## Ключевые правила
- **Очки считает только сервер**: триггер `habit_logs_xp` → `xp_recompute`. Клиент не может писать в `xp_events`, `user_badges`, колонки `profiles.xp_total/level/role/blocked` (column privileges). Числа — в таблице `xp_config`, меняются в админке.
- **Дата отметки — локальная дата пользователя** (`settings.timezone`, по умолчанию Asia/Bangkok). На сервере `user_today(uid)`, на клиенте `todayIn(tz)`. Будущие даты сервер отклоняет.
- **Серии**: логика в двух местах — `src/lib/streaks.ts` и SQL `streak_calc`. Меняешь одну — меняй вторую и тесты.
- Привычки не удаляются, только `archived_at` (дата). DELETE для `habits` отозван.
- Регистрация: триггер `handle_new_user` на `auth.users` проверяет код из `raw_user_meta_data.invite_code`. Первый пользователь — админ, без кода, получает личный набор привычек (`seed_owner_habits`).
- Приватность: чужие профили — только через view `public_profiles` (ник, аватар, уровень при участии в рейтинге). Рейтинг — функция `leaderboard()`; названия привычек — только `is_public` через `public_habits()`.
- Любой новый RPC: `security definer set search_path = public`, проверка `auth.uid()`/`is_admin()`, явный `grant execute ... to authenticated`; внутренние — `revoke execute ... from public, anon, authenticated`.

## Как добавить модуль
1. Папка `src/modules/<name>/` с экраном `<Name>Screen.tsx`.
2. Маршрут в `src/lib/router.ts` (тип `Route` и массив `ROUTES`) и в `screens` в `App.tsx`; вкладка — в `tabs`, если нужна.
3. Если функция новая для участников — флаг: миграция с `insert into feature_flags (key, enabled, admin_only, description) values ('<name>', true, true, '…')` (сначала только админу), в коде `flagOn('<name>')`.
4. Запись в CHANGELOG.md.

## Как добавить миграцию
1. `supabase/migrations/YYYYMMDDHHMMSS_<что>.sql` (новый файл, старые не править).
2. `npm run db:reset && npm run test:db` — всё зелёное.
3. Новые таблицы: `enable row level security`, политики, `revoke all ... from anon`, минимальные grants.
4. Пуш в main применит миграцию к боевой базе (`supabase db push`).

## Стиль
- Тексты интерфейса — по-русски, дружелюбно, без давления (никаких таймеров, штрафов, красных предупреждений).
- Цели касания ≥ 48 px (строки привычек ≥ 56 px), никакой горизонтальной прокрутки на 360 px.
- Цвета только через токены Tailwind (`bg`, `surface`, `surface2`, `line`, `ink`, `muted`, `gold`, `goldink`, `onGold`), темы — CSS-переменные в `src/index.css`.
