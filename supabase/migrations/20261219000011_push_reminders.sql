-- Пуш-напоминания о привычках.
--  * habits.remind_at — во сколько напомнить (по местному времени участника), null = не напоминать.
--  * settings.summary_at — вечерняя сводка «сделано N из M, осталось …», null = выключена.
--  * push_subscriptions — устройства, на которые можно слать пуши (одна строка на браузер/телефон).
--  * Таймер pg_cron раз в минуту: если кому-то пора напомнить — будит Edge Function `push`,
--    она забирает сообщения (push_claim) и отправляет их через Google/Apple.
--  * Ключи VAPID хранятся только в базе (схема private, без доступа через API);
--    их создаёт сама функция при первом запуске.
--  * Напоминание приходит, только если привычка ещё не отмечена; не больше одного в день на привычку.

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table private.push_config (
  id boolean primary key default true check (id),
  functions_url text,
  vapid_public text,
  vapid_private text
);
insert into private.push_config default values;

-- ---------------- настройки ----------------
alter table public.habits add column remind_at time;
grant insert (remind_at), update (remind_at) on public.habits to authenticated;
alter table public.settings add column summary_at time;

-- ---------------- подписки устройств ----------------
create table public.push_subscriptions (
  id bigserial primary key,
  user_id uuid not null references public.profiles(user_id) on delete cascade,
  endpoint text not null unique check (endpoint ~ '^https://' and char_length(endpoint) <= 1000),
  p256dh text not null check (char_length(p256dh) <= 200),
  auth text not null check (char_length(auth) <= 100),
  ua text check (char_length(ua) <= 200),
  created_at timestamptz not null default now()
);
create index push_subscriptions_user_idx on public.push_subscriptions (user_id);
alter table public.push_subscriptions enable row level security;
create policy push_subscriptions_own on public.push_subscriptions for select to authenticated
  using (user_id = (select auth.uid()));
revoke all on public.push_subscriptions from anon, authenticated;
grant select (id, ua, created_at) on public.push_subscriptions to authenticated;

-- Служебные таблицы — только для сервера
create table public.push_sent (           -- что уже напомнили сегодня (защита от повторов)
  user_id uuid not null references public.profiles(user_id) on delete cascade,
  kind text not null check (kind in ('habit', 'summary')),
  habit_id uuid references public.habits(id) on delete cascade,
  date date not null,
  sent_at timestamptz not null default now()
);
create unique index push_sent_once on public.push_sent
  (user_id, kind, coalesce(habit_id, '00000000-0000-0000-0000-000000000000'::uuid), date);
create table public.push_tokens (         -- кнопки «Сделал» / «Через час» в уведомлении
  token uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(user_id) on delete cascade,
  habit_ids uuid[] not null,
  date date not null,
  created_at timestamptz not null default now()
);
create table public.push_snoozes (        -- «Через час»
  id bigserial primary key,
  user_id uuid not null references public.profiles(user_id) on delete cascade,
  habit_ids uuid[] not null,
  due_at timestamptz not null
);
create table public.push_outbox (         -- разовые сообщения (тестовое уведомление)
  id bigserial primary key,
  user_id uuid not null references public.profiles(user_id) on delete cascade,
  payload jsonb not null,
  created_at timestamptz not null default now()
);
alter table public.push_sent enable row level security;
alter table public.push_tokens enable row level security;
alter table public.push_snoozes enable row level security;
alter table public.push_outbox enable row level security;
revoke all on public.push_sent, public.push_tokens, public.push_snoozes, public.push_outbox from anon, authenticated;
revoke all on sequence public.push_subscriptions_id_seq, public.push_snoozes_id_seq, public.push_outbox_id_seq
  from anon, authenticated;

-- ---------------- для приложения ----------------
create or replace function public.push_public_key() returns text
language sql stable security definer set search_path = public, private as $$
  select vapid_public from private.push_config;
$$;

create or replace function public.push_subscribe(p_endpoint text, p_p256dh text, p_auth text, p_ua text)
returns void language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'Нужно войти'; end if;
  insert into push_subscriptions (user_id, endpoint, p256dh, auth, ua)
  values (me, p_endpoint, p_p256dh, p_auth, left(p_ua, 200))
  on conflict (endpoint) do update
    set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth, ua = excluded.ua;
  -- не больше 10 устройств: самые старые отключаются
  delete from push_subscriptions where user_id = me and id not in
    (select id from push_subscriptions where user_id = me order by created_at desc, id desc limit 10);
end $$;

create or replace function public.push_unsubscribe(p_endpoint text)
returns void language sql security definer set search_path = public as $$
  delete from push_subscriptions where endpoint = p_endpoint and user_id = auth.uid();
$$;

-- Тестовое уведомление на все свои устройства (не чаще раза в 10 секунд)
create or replace function public.push_test() returns integer
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'Нужно войти'; end if;
  if not exists (select 1 from push_outbox where user_id = me and created_at > now() - interval '10 seconds') then
    insert into push_outbox (user_id, payload) values (me, jsonb_build_object(
      'title', '🔔 Напоминания работают',
      'body', 'Так будет выглядеть напоминание о привычке. Нажми, чтобы открыть трекер.',
      'tag', 'test'));
  end if;
  return (select count(*)::integer from push_subscriptions where user_id = me);
end $$;

-- ---------------- расчёт напоминаний (только сервер) ----------------
-- Привычка ещё не сделана на день d и по расписанию её нужно сделать
create or replace function public.habit_pending(h public.habits, d date) returns boolean
language sql stable security definer set search_path = public as $$
  select case
    when h.schedule_type = 'times_per_week' then
      d >= h.start_date and (h.archived_at is null or d < h.archived_at) and not public.is_paused(h, d)
      and not exists (select 1 from habit_logs l where l.habit_id = h.id and l.date = d and l.done)
      and (select count(*) from habit_logs l where l.habit_id = h.id and l.done
             and l.date between date_trunc('week', d)::date and d) < coalesce(h.times_per_week, 1)
    else
      public.is_scheduled(h, d)
      and not exists (select 1 from habit_logs l where l.habit_id = h.id and l.date = d and l.done)
  end;
$$;

-- Окно срабатывания: от назначенного времени и 30 минут после (если таймер пропустил минуту)
create or replace function public.push_window(lnow timestamp, at time) returns boolean
language sql immutable as $$
  select at is not null and lnow >= lnow::date + at and lnow < lnow::date + at + interval '30 minutes';
$$;

-- Сообщения, которые пора отправить. p_commit = false — только проверить, ничего не меняя.
create or replace function public.push_collect(p_commit boolean)
returns table (user_id uuid, payload jsonb)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare
  u record;
  lnow timestamp;
  ld date;
  due uuid[];
  snz uuid[];
  ids uuid[];
  titles text[];
  tok uuid;
  planned integer;
  done_n integer;
  o record;
begin
  for u in
    select distinct s.user_id as uid, coalesce(st.timezone, 'Asia/Bangkok') as tz, st.summary_at
      from push_subscriptions s
      join profiles p on p.user_id = s.user_id and not p.blocked
      left join settings st on st.user_id = s.user_id
  loop
    lnow := now() at time zone u.tz;
    ld := lnow::date;

    -- привычки, у которых сейчас время напоминания
    select coalesce(array_agg(h.id), '{}') into due from habits h
     where h.user_id = u.uid and h.remind_at is not null and h.archived_at is null
       and public.push_window(lnow, h.remind_at)
       and not exists (select 1 from push_sent r where r.user_id = u.uid and r.kind = 'habit'
                       and r.habit_id = h.id and r.date = ld)
       and public.habit_pending(h, ld);
    -- отложенные «через час», если всё ещё не сделаны
    select coalesce(array_agg(distinct h.id), '{}') into snz from habits h
     where h.user_id = u.uid and h.archived_at is null
       and h.id in (select unnest(z.habit_ids) from push_snoozes z where z.user_id = u.uid and z.due_at <= now())
       and public.habit_pending(h, ld);
    ids := array(select distinct x from unnest(due || snz) x);

    if p_commit then
      insert into push_sent (user_id, kind, habit_id, date)
        select u.uid, 'habit', x, ld from unnest(due) x on conflict do nothing;
      delete from push_snoozes z where z.user_id = u.uid and z.due_at <= now();
    end if;

    if cardinality(ids) > 0 then
      select array_agg(h.title order by h.category, h.sort_order) into titles from habits h where h.id = any(ids);
      tok := null;
      if p_commit then
        insert into push_tokens (user_id, habit_ids, date) values (u.uid, ids, ld) returning token into tok;
      end if;
      user_id := u.uid;
      payload := case when cardinality(ids) = 1 then jsonb_build_object(
          'title', '⏰ ' || titles[1],
          'body', 'Ещё не отмечено сегодня. Отметь, чтобы не потерять серию 🔥',
          'actions', jsonb_build_array('done', 'snooze'))
        else jsonb_build_object(
          'title', '⏰ Осталось ' || cardinality(ids) || ' ' ||
                   case when cardinality(ids) % 10 between 2 and 4 and cardinality(ids) % 100 not between 12 and 14
                        then 'привычки' else 'привычек' end,
          'body', array_to_string(titles, ', '),
          'actions', jsonb_build_array('snooze'))
        end || jsonb_build_object('tag', 'remind-' || ld || '-' || extract(epoch from now())::bigint,
                                  'token', tok, 'url', '#/today');
      return next;
    end if;

    -- вечерняя сводка
    if public.push_window(lnow, u.summary_at)
       and not exists (select 1 from push_sent r where r.user_id = u.uid and r.kind = 'summary' and r.date = ld) then
      select count(*) filter (where public.is_scheduled(h, ld)),
             count(*) filter (where public.is_scheduled(h, ld)
                              and exists (select 1 from habit_logs l where l.habit_id = h.id and l.date = ld and l.done))
        into planned, done_n
        from habits h where h.user_id = u.uid and h.archived_at is null;
      select array_agg(h.title order by h.category, h.sort_order) into titles
        from habits h where h.user_id = u.uid and h.archived_at is null
         and h.schedule_type <> 'times_per_week' and public.habit_pending(h, ld);
      if p_commit then
        insert into push_sent (user_id, kind, date) values (u.uid, 'summary', ld) on conflict do nothing;
      end if;
      if cardinality(titles) > 0 then
        user_id := u.uid;
        payload := jsonb_build_object(
          'title', '🌙 Итог дня: ' || done_n || ' из ' || planned,
          'body', 'Осталось: ' || array_to_string(titles, ', '),
          'tag', 'summary-' || ld, 'url', '#/today');
        return next;
      end if;
    end if;

    -- разовые сообщения
    for o in select x.id, x.payload from push_outbox x where x.user_id = u.uid order by x.id loop
      user_id := u.uid;
      payload := o.payload || jsonb_build_object('url', '#/settings');
      return next;
      if p_commit then delete from push_outbox where id = o.id; end if;
    end loop;
  end loop;

  if p_commit then
    delete from push_tokens where created_at < now() - interval '2 days';
    delete from push_sent where sent_at < now() - interval '3 days';
    delete from push_outbox where created_at < now() - interval '1 hour';
  end if;
end $$;

-- Забрать сообщения к отправке: по строке на каждое устройство участника
create or replace function public.push_claim()
returns table (endpoint text, p256dh text, auth text, payload jsonb)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
begin
  perform pg_advisory_xact_lock(hashtext('push_claim'));
  return query
    select s.endpoint, s.p256dh, s.auth, c.payload
      from public.push_collect(true) c join push_subscriptions s on s.user_id = c.user_id;
end $$;

create or replace function public.push_pending() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.push_collect(false));
$$;

-- Кнопка в уведомлении: 'done' — отметить привычку, 'snooze' — напомнить через час
create or replace function public.push_action(p_token uuid, p_action text) returns text
language plpgsql security definer set search_path = public as $$
declare t push_tokens;
begin
  select * into t from push_tokens where token = p_token and created_at > now() - interval '20 hours';
  if t.token is null then return 'expired'; end if;
  if p_action = 'done' and cardinality(t.habit_ids) = 1 then
    insert into habit_logs (user_id, habit_id, date, done)
      select t.user_id, h.id, t.date, true from habits h
       where h.id = t.habit_ids[1] and h.user_id = t.user_id and h.archived_at is null
    on conflict (habit_id, date) do update set done = true;
    return 'done';
  elsif p_action = 'snooze' then
    if not exists (select 1 from push_snoozes where user_id = t.user_id and habit_ids = t.habit_ids
                   and due_at > now()) then
      insert into push_snoozes (user_id, habit_ids, due_at) values (t.user_id, t.habit_ids, now() + interval '1 hour');
    end if;
    return 'snoozed';
  end if;
  return 'unknown';
end $$;

create or replace function public.push_remove_endpoint(p_endpoint text) returns void
language sql security definer set search_path = public as $$
  delete from push_subscriptions where endpoint = p_endpoint;
$$;

-- Функция сообщает свой адрес и (один раз) создаёт ключи VAPID; ключи не перезаписываются
create or replace function public.push_set_config(p_url text, p_public text, p_private text) returns void
language sql security definer set search_path = public, private as $$
  update private.push_config set
    functions_url = coalesce(p_url, functions_url),
    vapid_public = coalesce(vapid_public, p_public),
    vapid_private = coalesce(vapid_private, p_private);
$$;

-- Таймер: раз в минуту будит функцию, только если есть что отправить
create or replace function public.push_tick() returns void
language plpgsql security definer set search_path = public, private as $$
declare url text := (select functions_url from private.push_config);
begin
  if url is null or not public.push_pending() then return; end if;
  perform net.http_post(url := url, body := '{"kick":true}'::jsonb,
                        headers := '{"Content-Type":"application/json"}'::jsonb, timeout_milliseconds := 10000);
end $$;

revoke execute on function public.push_public_key(), public.push_subscribe(text, text, text, text),
  public.push_unsubscribe(text), public.push_test() from public, anon;
grant execute on function public.push_public_key(), public.push_subscribe(text, text, text, text),
  public.push_unsubscribe(text), public.push_test() to authenticated;
revoke execute on function public.habit_pending(public.habits, date), public.push_window(timestamp, time),
  public.push_collect(boolean), public.push_claim(), public.push_pending(), public.push_action(uuid, text),
  public.push_remove_endpoint(text), public.push_set_config(text, text, text), public.push_tick()
  from public, anon, authenticated;

create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron;
do $$ begin
  if exists (select 1 from cron.job where jobname = 'push-reminders') then
    perform cron.unschedule('push-reminders');
  end if;
  perform cron.schedule('push-reminders', '* * * * *', 'select public.push_tick()');
end $$;
