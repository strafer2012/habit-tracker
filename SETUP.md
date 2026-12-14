# Первый запуск (≈5 минут, один раз)

## 1. Создать проект Supabase
1. https://supabase.com → **New project**. Регион: Singapore (ближе к Пхукету). Запиши пароль базы.
2. **Authentication → Sign In / Providers → Email**: выключи **Confirm email** (регистрация и так только по приглашению; иначе понадобится подтверждать почту).
3. **Authentication → URL Configuration → Site URL**: `https://strafer2012.github.io/habit-tracker/`.
4. **Authentication → Sessions** (если есть на тарифе): оставь без ограничения времени жизни — вход держится неделями.

## 2. Секреты в GitHub
Репозиторий → **Settings → Secrets and variables → Actions → New repository secret**:

| Имя | Где взять |
|---|---|
| `VITE_SUPABASE_URL` | Supabase → Project Settings → API → Project URL |
| `VITE_SUPABASE_ANON_KEY` | там же, ключ `anon` / `publishable` (публичный, безопасен благодаря RLS) |
| `SUPABASE_PROJECT_REF` | часть URL: `https://<ref>.supabase.co` |
| `SUPABASE_ACCESS_TOKEN` | https://supabase.com/dashboard/account/tokens → Generate new token |
| `SUPABASE_DB_PASSWORD` | пароль базы из шага 1 |

## 3. Включить GitHub Pages
Репозиторий → **Settings → Pages → Build and deployment → Source: GitHub Actions**.

## 4. Запустить деплой
**Actions → Test & Deploy → Run workflow** (или любой пуш в main). Пайплайн:
тесты → миграции в базу (`supabase db push`) → сборка → GitHub Pages.

## 5. Первый вход
Открой https://strafer2012.github.io/habit-tracker/ → «Есть код приглашения? Зарегистрироваться». **Первый** зарегистрированный становится админом и регистрируется без кода (в поле кода можно написать что угодно) — сделай это сразу после деплоя. Тебе загрузится личный набор из 20 привычек с отметками на 14 декабря.

Дальше: Настройки → Админ-раздел → «Создать код» → ссылка копируется, отправляешь участнику.

## Установка на телефон
Chrome → меню ⋮ → «Добавить на главный экран» / «Установить приложение».

## Без токена (вручную)
Если не хочешь давать access token: Supabase → SQL Editor → по очереди выполни файлы из `supabase/migrations/` (по возрастанию имени). Секреты `SUPABASE_*` тогда не нужны, шаг миграций в Actions пропустится. Новые миграции в будущем придётся выполнять так же.
