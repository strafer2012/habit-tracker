-- Привычки по числам месяца («5, 16 и 25 числа», «последний день»).
--  * schedule_type 'monthdays' + month_days: 1..31, 32 = последний день месяца.
--    Если в месяце нет такого числа (31 в феврале) — срабатывает в последний день.
--  * month_repeat = false — разовая: только ближайшие даты, end_date — последняя из них,
--    после неё приложение переносит привычку в архив.
--  * remind_before — напомнить заранее за 1 / 3 / 7 дней (пуш в remind_at, иначе в 10:00).

alter table public.habits
  add column month_days smallint[] not null default '{}',
  add column month_repeat boolean not null default true,
  add column remind_before smallint check (remind_before in (1, 3, 7)),
  add column end_date date;

alter table public.habits drop constraint habits_schedule_type_check;
alter table public.habits add constraint habits_schedule_type_check
  check (schedule_type in ('daily', 'weekdays', 'times_per_week', 'monthdays'));
alter table public.habits drop constraint schedule_valid;
alter table public.habits add constraint schedule_valid check (
  (schedule_type <> 'weekdays' or cardinality(weekdays) > 0) and
  (schedule_type <> 'times_per_week' or times_per_week is not null) and
  (schedule_type <> 'monthdays' or (cardinality(month_days) > 0 and (month_repeat or end_date is not null)))
);
alter table public.habits add constraint month_days_valid check (
  month_days <@ array[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32]::smallint[]
  and cardinality(month_days) <= 32
);
alter table public.habits add constraint end_date_valid check (end_date is null or end_date >= start_date);

grant insert (month_days, month_repeat, remind_before, end_date),
      update (month_days, month_repeat, remind_before, end_date) on public.habits to authenticated;

-- Совпадает ли день d с одним из чисел (с учётом коротких месяцев)
create or replace function public.month_day_match(days smallint[], d date) returns boolean
language sql immutable as $$
  select exists (
    select 1 from unnest(days) n
     where least(n, extract(day from (date_trunc('month', d) + interval '1 month - 1 day'))::int)
           = extract(day from d)::int);
$$;
revoke execute on function public.month_day_match(smallint[], date) from public, anon, authenticated;

create or replace function public.is_scheduled(h public.habits, d date) returns boolean
language sql immutable as $$
  select d >= h.start_date
     and (h.archived_at is null or d < h.archived_at)
     and (h.end_date is null or d <= h.end_date)
     and not (h.pause_from is not null and d >= h.pause_from and d <= coalesce(h.pause_to, 'infinity'::date))
     and case h.schedule_type
           when 'daily' then true
           when 'weekdays' then extract(isodow from d)::smallint = any (h.weekdays)
           when 'monthdays' then public.month_day_match(h.month_days, d)
           else false
         end;
$$;

-- ---------------- пуш «заранее» ----------------
alter table public.push_sent drop constraint push_sent_kind_check;
alter table public.push_sent add constraint push_sent_kind_check check (kind in ('habit', 'summary', 'advance'));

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
  adv_ids uuid[];
  adv_txt text[];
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

    -- заранее: «через N дней» для привычек по числам месяца
    select coalesce(array_agg(h.id order by h.remind_before, h.category, h.sort_order), '{}'),
           coalesce(array_agg(case h.remind_before when 1 then 'завтра' when 3 then 'через 3 дня'
                                 else 'через неделю' end || ': ' || h.title
                              order by h.remind_before, h.category, h.sort_order), '{}')
      into adv_ids, adv_txt
      from habits h
     where h.user_id = u.uid and h.schedule_type = 'monthdays' and h.remind_before is not null
       and h.archived_at is null
       and public.push_window(lnow, coalesce(h.remind_at, time '10:00'))
       and not exists (select 1 from push_sent r where r.user_id = u.uid and r.kind = 'advance'
                       and r.habit_id = h.id and r.date = ld)
       and public.is_scheduled(h, ld + h.remind_before);
    if cardinality(adv_ids) > 0 then
      if p_commit then
        insert into push_sent (user_id, kind, habit_id, date)
          select u.uid, 'advance', x, ld from unnest(adv_ids) x on conflict do nothing;
      end if;
      user_id := u.uid;
      payload := case when cardinality(adv_ids) = 1 then jsonb_build_object(
          'title', '📅 ' || upper(left(adv_txt[1], 1)) || substr(adv_txt[1], 2),
          'body', 'Напоминаю заранее, чтобы ничего не забыть')
        else jsonb_build_object(
          'title', '📅 Скоро ' || cardinality(adv_ids) || ' ' ||
                   case when cardinality(adv_ids) % 10 between 2 and 4 and cardinality(adv_ids) % 100 not between 12 and 14
                        then 'дела' else 'дел' end,
          'body', array_to_string(adv_txt, '; '))
        end || jsonb_build_object('tag', 'advance-' || ld, 'url', '#/today');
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


-- ---------------- публичные привычки: + числа месяца ----------------
drop function public.public_habits(uuid);
create function public.public_habits(uid uuid)
returns table (id uuid, title text, category text, schedule_type text, weekdays smallint[],
               times_per_week smallint, month_days smallint[], current_streak integer, best_streak integer)
language plpgsql stable security definer set search_path = public as $$
declare
  h habits;
  soft boolean := coalesce((select s.soft_streak from settings s where s.user_id = uid), false);
  today date := public.user_today(uid);
  r record;
begin
  if auth.uid() is null then return; end if;
  if not exists (select 1 from profiles p where p.user_id = uid and p.show_in_leaderboard and not p.blocked)
     and uid <> auth.uid() then
    return;
  end if;
  for h in select * from habits x where x.user_id = uid and x.is_public and x.archived_at is null
           order by x.sort_order, x.created_at loop
    if h.schedule_type = 'times_per_week' then
      select * into r from public.streak_calc(public.habit_week_states(h, today), soft, true);
    else
      select * into r from public.streak_calc(public.habit_states(h, today - 400, today), soft, true);
    end if;
    id := h.id; title := h.title; category := h.category; schedule_type := h.schedule_type;
    weekdays := h.weekdays; times_per_week := h.times_per_week; month_days := h.month_days;
    current_streak := r.current_streak; best_streak := r.best_streak;
    return next;
  end loop;
end $$;
revoke execute on function public.public_habits(uuid) from public, anon;
grant execute on function public.public_habits(uuid) to authenticated;

-- ---------------- «Взять себе»: + числа месяца (копия всегда повторяется каждый месяц) ----------------
drop function public.copy_habit(uuid, text, text, smallint[], smallint);
create function public.copy_habit(src uuid, p_category text, p_schedule_type text,
  p_weekdays smallint[], p_times smallint, p_month_days smallint[] default null)
returns public.habits
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  s habits;
  res habits;
  nick text;
  txt text;
  st text;
begin
  if me is null then raise exception 'Нужно войти'; end if;
  if public.is_blocked() then raise exception 'Аккаунт заблокирован'; end if;
  select x.* into s from habits x
    join profiles p on p.user_id = x.user_id and p.show_in_leaderboard and not p.blocked
   where x.id = src and x.is_public and x.archived_at is null;
  if s.id is null then raise exception 'Эта привычка больше не публичная'; end if;
  if s.user_id = me then raise exception 'Это твоя привычка'; end if;
  if exists (select 1 from habits x where x.user_id = me and x.archived_at is null
             and lower(btrim(x.title)) = lower(btrim(s.title))) then
    raise exception 'Такая привычка у тебя уже есть';
  end if;
  st := coalesce(p_schedule_type, s.schedule_type);

  insert into habits (user_id, title, category, schedule_type, weekdays, times_per_week, month_days,
                      start_date, sort_order, is_public, copied_from)
  values (me, s.title,
          left(coalesce(nullif(btrim(p_category), ''), s.category), 30),
          st,
          case when st = 'weekdays' then coalesce(p_weekdays, s.weekdays) else '{}' end,
          case when st = 'times_per_week' then coalesce(p_times, s.times_per_week, 3) end,
          case when st = 'monthdays' then coalesce(p_month_days, nullif(s.month_days, '{}'), '{1}') else '{}' end,
          public.user_today(me),
          coalesce((select max(x.sort_order) from habits x where x.user_id = me), 0) + 10,
          false, s.user_id)
  returning * into res;

  select p.nickname into nick from profiles p where p.user_id = me;
  txt := left(coalesce(nick, 'Участник') || ' теперь тоже делает твою привычку «' || s.title || '»', 300);
  if not exists (select 1 from user_notifications n where n.user_id = s.user_id and n.actor_id = me
                 and n.text = txt and n.created_at > now() - interval '1 day') then
    insert into user_notifications (user_id, kind, text, actor_id) values (s.user_id, 'habit_copied', txt, me);
  end if;
  return res;
end $$;
revoke execute on function public.copy_habit(uuid, text, text, smallint[], smallint, smallint[]) from public, anon;
grant execute on function public.copy_habit(uuid, text, text, smallint[], smallint, smallint[]) to authenticated;
