# Сброс пароля по почте — настройка (один раз)

Письма «Сброс пароля» уходят с Gmail-ящика автора через SMTP. Пароль приложения Google вводится **только в панели Supabase** — не в репозиторий и не в чат.

## 1. Google: пароль приложения
1. https://myaccount.google.com/security → «Двухэтапная аутентификация» должна быть **включена**.
2. https://myaccount.google.com/apppasswords → название `Supabase` → «Создать».
3. Скопировать 16 букв (пробелы не нужны). Окно больше не покажет пароль.

## 2. Supabase → Authentication → Emails → SMTP Settings
Включить «Enable custom SMTP» и заполнить:

| Поле | Значение |
|---|---|
| Sender email | адрес Gmail, где создан пароль приложения |
| Sender name | `Формула Дисциплины` |
| Host | `smtp.gmail.com` |
| Port | `465` |
| Minimum interval | `60` |
| Username | тот же адрес Gmail |
| Password | пароль приложения из шага 1 |

## 3. Supabase → Authentication → URL Configuration
- Site URL: `https://strafer2012.github.io/habit-tracker/`
- Redirect URLs → Add URL: `https://strafer2012.github.io/habit-tracker/`

## 4. Supabase → Authentication → Emails → Templates → Reset password
- Subject: `Сброс пароля — Формула Дисциплины`
- Body: содержимое `supabase/templates/recovery.html`

## 5. (Желательно) Уведомление «Пароль изменён»
Authentication → Emails → уведомления безопасности → «Password changed» → включить.
Subject `Пароль изменён — Формула Дисциплины`, body — `supabase/templates/password_changed.html`.

## Не включать
«Confirm email» — регистрация по приглашениям работает без подтверждения почты.

## Проверка
Выйти из приложения → «Забыли пароль?» → свой email → письмо → «Задать новый пароль».
