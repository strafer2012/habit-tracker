# CLAUDE.md — трекер привычек

> Новый чат? Сначала прочитай `docs/HANDOFF.md`: там полный контекст проекта, решения и открытые вопросы.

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
    habits/            список, форма, шаблоны, группы, карточка привычки (#/habit/<id>, расчёты — lib/habitCard.ts)
    calendar/          месячная сетка и правка дня
    stats/             статистика
    xp/                уровень, очки, значки (данные считает сервер)
    leaderboard/       рейтинг
    events/            дни рождения и годовщины (карточка, «Скоро», форма)
    chat/              чат и счётчик непрочитанных
    admin/             приглашения, участники, флаги, правила очков
    settings/          профиль, тема, часовой пояс, экспорт/импорт, пароль
    about/             «О проекте»: автор и ссылки на каналы (AboutCard)
supabase/migrations/   версионные SQL-миграции (единственный способ менять схему)
tests/unit/            vitest: серии, расписание, статистика, события
tests/db/run.mjs       интеграционные тесты базы: RLS, приглашения, очки, рейтинг, чат, флаги
tests/e2e/smoke.mjs    сквозная проверка в браузере (Playwright), запускается и в CI при каждом пуше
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
Бэкап — `.github/workflows/backup.yml` раз в неделю (`scripts/backup.sh`, восстановление — BACKUP.md).
Деплой — автоматически при пуше в `main`: тесты → миграции в боевую базу (если заданы секреты) → GitHub Pages.

## Ключевые правила
- **Очки считает только сервер.** XP за привычку хранится в самой отметке `habit_logs.xp` (ставит BEFORE-триггер `habit_logs_xp_before`; клиент эту колонку писать не может). В `xp_events` — только редкие начисления: идеальный день, рубежи серии, значки (AFTER-триггер `habit_logs_xp` → `xp_recompute`). `xp_total = sum(habit_logs.xp) + sum(xp_events.points)`. Клиент не может писать в `xp_events`, `user_badges`, `user_stats`, колонки `profiles.xp_total/level/role/blocked`. Числа — в `xp_config`, меняются в админке.
- **Кеш серий** `user_stats` (win_current/win_best): обновляется при отметке, смене расписания/мягкой серии и раз в час pg_cron-задачей `refresh-user-stats` (для тех, у кого наступил новый день). Рейтинг и `my_summary` читают кеш.
- **Трафик.** Клиент синхронизирует отметки инкрементально: курсор `updated_at` в локальном кеше, запрос только `updated_at > курсор − 10 мин`. Полная загрузка — только при первом входе или `fullResync()`. Чат кеширует сообщения между заходами и грузит профили только участников переписки. Рейтинг отдаёт не больше 50 строк + свою. Аватар ≤ 96×96 WebP (≤ 12 000 символов).
- **RLS**: в политиках `(select auth.uid())` и `(select public.flag_on(...))` — считаются один раз на запрос.
- **Дата отметки — локальная дата пользователя** (`settings.timezone`, по умолчанию Asia/Bangkok). На сервере `user_today(uid)`, на клиенте `todayIn(tz)`. Будущие даты сервер отклоняет.
- **Серии**: логика в двух местах — `src/lib/streaks.ts` и SQL `streak_calc`. Меняешь одну — меняй вторую и тесты.
- **Расписание**: `src/lib/schedule.ts` — зеркало SQL `is_scheduled` / `month_day_match` (общие эталоны в `tests/fixtures/schedule.json`). Типы: daily, weekdays, times_per_week (с 2.5.0 новым привычкам не предлагается, старые работают; сервер поддерживает), monthdays (`month_days` 1..31, 32 = последний день; `month_repeat=false` + `end_date` — разовая, после `end_date` клиент архивирует).
- Привычки не удаляются, только `archived_at` (дата). DELETE для `habits` отозван.
- Регистрация: триггер `handle_new_user` на `auth.users` проверяет код из `raw_user_meta_data.invite_code`. Первый пользователь — админ, без кода, получает личный набор привычек (`seed_owner_habits`).
- Приватность: чужие профили — только через view `public_profiles` (ник, аватар, уровень при участии в рейтинге). Рейтинг — функция `leaderboard()`; названия привычек — только `is_public` через `public_habits()`.
- Уведомления админа: таблица `admin_notifications` (select только `is_admin()`, вставка только триггерами, напр. `notify_new_user` на `profiles`). Новый вид — расширить check `kind` миграцией. Колокольчик — `src/modules/notifications/Bell.tsx` (у всех; у админа ещё и admin_notifications; маркер прочтения `settings.notes_read_at`). Личные уведомления — `user_notifications` (select только свои, вставка только сервером).
- Фильтр чата: триггер `chat_filter` ставит `chat_messages.hidden_reason` ('mat' | 'link'); RLS `chat_select` показывает такие сообщения только автору и админу. Слова — таблица `chat_filter_words` (шаблоны `слово`, `корень*`, `*корень*`), нормализация — `chat_norm`.
- Модерация чата (миграция ..._chat_moderation): `chat_rules` (антифлуд, правит админ), `chat_sanctions` (warn/mute/shadow, без грантов — только через RPC `admin_chat_*`, `chat_my_status`, `chat_ack_warning`). Проверки — в триггере `chat_guard`; в политиках использовать `me_chat_muted()`. Теневой мут = hidden_reason 'shadow', участнику не раскрывается. UI — `admin/ModerationSheet.tsx`.
- Сброс пароля: `resetPasswordForEmail` (implicit flow — ссылка работает в любом браузере). Хеш `#…type=recovery` / `#error_code=` разбирается в `lib/supabase.ts` до роутера; режим «новый пароль» — `auth/recovery.ts` + `NewPasswordScreen`. SMTP (Gmail) и шаблоны в боевом проекте настраиваются в панели — см. docs/password-reset-setup.md; локально письма в Mailpit :54324 (не исключать mailpit при `supabase start`).
- Права ролей зафиксированы в `tests/db/privileges.json`; тест падает при любом новом праве anon/authenticated. Новая таблица/функция → осознанно выдать права в миграции и обновить снимок: `UPDATE_PRIVILEGES=1 npm run test:db`. Views — только `grant select` (view владельца postgres обходит RLS при записи!).
- Аватары других участников — через `lib/people.ts` (кеш в localStorage, `avatar_v` = left(md5(avatar),8) из `public_profiles`/`leaderboard`); не выбирать `avatar` пачкой.
- Иконки: после `scripts/make-icons.mjs` обязательно `python3 scripts/compress-icons.py`.
- Цвета только через переменные тем в `src/index.css` (тройки RGB; у surface/surface2/line/nav своя прозрачность `--*-a`). `gold-grad`/`text-onGold` — «главная заливка»: золото в тёмной, изумруд в светлой. Тинты выделения — `sel` (не `bg-gold/..`), выполнено — `done`, ошибки — `danger`. Непрозрачные окна — `bg-panel`. Никаких #000/серых.
- Серии/расписание существуют в SQL и TS; эталоны `tests/fixtures/*.json` проверяют обе стороны. Меняешь логику — перегенерируй эталоны из SQL.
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
- Знак «Опоры» (колонна) и словесный знак — `src/lib/Logo.tsx`; иконки PWA (и badge для пушей) генерирует `node scripts/make-icons.mjs` (фигуры те же — менять в обоих местах).
- Тексты интерфейса — по-русски, дружелюбно, без давления (никаких таймеров, штрафов, красных предупреждений).
- Цели касания ≥ 48 px (строки привычек ≥ 56 px), никакой горизонтальной прокрутки на 360 px.
- Цвета только через токены Tailwind (`bg`, `surface`, `surface2`, `line`, `ink`, `muted`, `gold`, `goldink`, `onGold`), темы — CSS-переменные в `src/index.css`.

## Номера привычек
`habitNumbers()` в `src/modules/habits/categories.tsx` — сквозная нумерация активных привычек (группы по порядку `groupByCategory`, внутри — sort_order). `CircleNo` — номер внутри кружка отметки (Сегодня, окно дня, Привычки), `HabitNo` — префикс «N.» (Статистика). Номер только на клиенте, в базе не хранится.

## «Взять себе»
RPC `copy_habit(src, p_category, p_schedule_type, p_weekdays, p_times)` (миграция 010): только публичная привычка видимого в рейтинге участника, не своя, без дублей по названию; ставит `habits.copied_from` (клиенту столбец не доступен — права по столбцам на habits) и пишет автору в `user_notifications`. `public_habits` отдаёт id/группу/расписание, серию «N в неделю» считает `habit_week_states` (зеркало weeklyStates). UI — `PublicCard`/`TakeHabit` в LeaderboardScreen, общие поля формы — `habits/HabitFields.tsx`, ярлык — `habits/CopiedFrom.tsx`. Новый столбец в habits — добавить в grant insert/update.

## Пуш-напоминания
Миграция 011: `habits.remind_at`, `settings.summary_at`, `push_subscriptions` (клиент — только rpc push_subscribe/unsubscribe/test/public_key), служебные push_sent/push_tokens/push_snoozes/push_outbox. Логика «кому пора» — `push_collect` (окно 30 мин, `habit_pending`), выдача — `push_claim` (с advisory lock). pg_cron `push-reminders` → `push_tick` → pg_net POST на Edge Function `supabase/functions/push` (Deno, npm:web-push + npm:postgres через SUPABASE_DB_URL, verify_jwt=false). Ключи VAPID и адрес функции — в `private.push_config`, их пишет сама функция (CI вызывает её после деплоя). Клиент: `src/lib/push.ts`, SW-обработчик `public/push-sw.js` (workbox.importScripts), UI — `settings/RemindersCard.tsx`, `habits/ReminderField.tsx`. Локально функцию можно запустить `deno run -A index.ts` с SUPABASE_DB_URL на локальную базу.

## Главный экран
`today/DayCard.tsx` — верхняя карточка (кольцо `DayRing` по группам + уровень, показатели из `my_summary`), `today/Tiles.tsx` — плитки групп, «За неделю», «Скоро» (открыта одна, `localStorage today:open`; список под рядом плитки, позиция прокрутки удерживается). Кольца — `lib/Ring.tsx`: золото — в процессе, `done` — закрыто. Управление событиями — вкладка `#/habits/events` (`EventsTab`), на «Сегодня» только карточка в сам день и «Скоро».

## Чат: просмотры и ответы
- «👁 N» (миграция 015): `chat_views(ids)` считает участников, у кого `settings.chat_seen_at` не раньше сообщения; ники видит только админ. Метку ставит `markChatSeen` в `chat/useChatUnread.ts` (не чаще раза в 5 с).
- Ответ именно тебе (миграция 016): триггер `chat_reply_notify` пишет `user_notifications` (kind `chat_reply`, `body` — цитата, `message_id`) и, если включён `settings.chat_reply_push`, строку в `push_outbox` с `message_id`. `push_collect` ждёт 10 с и не шлёт, если `chat_seen_at` не раньше ответа. Скрытые (`hidden_reason`) ответы не уведомляют, удалённые — убирают уведомление. Маршрут `#/chat/<id>` открывает чат на сообщении и подсвечивает его.
- Удаление (миграция 019): `chat_guard` переносит текст в `chat_deleted` (читает только `is_admin()`), а в `chat_messages` остаётся '·' + `deleted_at` — это сигнал клиентам убрать сообщение. Участникам удалённое не показываем никак; админу — чужие удалённые с пометкой, свои исчезают.
- `push_outbox.payload.url` задаёт, что откроется по нажатию (по умолчанию `#/settings`).

## События раз в год
Таблица `events` (миграция 017): birthday / anniversary / other, месяц + день, год необязателен, `remind_at` (null — без пушей), `remind_before` 1/3/7. Это не привычки: очки, серии и «N из M» их не видят. Своя RLS, настоящее удаление, лимит 200. Дата: `src/lib/events.ts` — зеркало SQL `event_on` (29 февраля → 28 в невисокосный год). Пуши — виды `event` / `event_advance` в `push_collect`, защита от повтора — `push_sent.event_id`.
Импорт из Google — `src/lib/importEvents.ts` (vcf, csv, ics, zip; разбор только на клиенте) + `events/ImportSheet.tsx`. Год из .ics не берём: это начало повторов, а не год рождения.

## Прогресс в рейтинге
`leaderboard()` отдаёт `today_done` / `today_planned` из `day_summary` за локальный день участника (миграция 018). Расширяешь, что видно другим, — обнови тексты согласия (LoginScreen, RatingInvite, SettingsScreen, сноска в LeaderboardScreen) и предупреди участников уведомлением kind `info`.

## Проверки локально
`tests/db/run.mjs` берёт первый контейнер `supabase_db_*`; если запущено несколько стеков — задай `DB_CONTAINER`.
