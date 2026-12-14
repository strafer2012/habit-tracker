-- =====================================================================
-- 005 perf: экономия места и трафика, кеш серий для рейтинга, быстрые RLS.
-- Миграция переносит существующие данные без потерь.
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1. XP за привычку хранится прямо в отметке (habit_logs.xp), а не отдельной
--    строкой xp_events на каждую отметку. База для отметок меньше примерно вдвое.
-- ---------------------------------------------------------------------
alter table public.habit_logs add column xp smallint not null default 0;

update public.habit_logs l set xp = e.points
  from public.xp_events e
  where e.kind = 'habit' and e.habit_id = l.habit_id and e.date = l.date and e.user_id = l.user_id;
delete from public.xp_events where kind = 'habit';
drop index if exists public.xp_events_habit_once;
alter table public.xp_events drop constraint xp_events_kind_check;
alter table public.xp_events add constraint xp_events_kind_check
  check (kind in ('perfect_day', 'streak_milestone', 'badge'));

-- ---------------------------------------------------------------------
-- 2. Компактный ключ отметки: (habit_id, date) вместо отдельного uuid.
--    Минус 16 байт на строку и минус один индекс.
-- ---------------------------------------------------------------------
alter table public.habit_logs drop constraint habit_logs_pkey;
alter table public.habit_logs drop constraint habit_logs_habit_id_date_key;
alter table public.habit_logs drop column id;
alter table public.habit_logs add primary key (habit_id, date);

-- Клиент может писать только эти колонки; xp ставит сервер
revoke insert, update on public.habit_logs from authenticated;
grant insert (user_id, habit_id, date, done, note) on public.habit_logs to authenticated;
grant update (user_id, habit_id, date, done, note) on public.habit_logs to authenticated;

-- XP за отметку: считается до записи строки.
-- Снятие отметки → 0. Повторная запись уже оплаченной отметки → без изменений.
-- Отметка старше backfill_days → 0. Не больше max_habit_xp_per_day оплачиваемых привычек в день.
create or replace function public.habit_logs_xp_before() returns trigger
language plpgsql security definer set search_path = public as $$
declare cnt integer;
begin
  if not new.done then
    new.xp := 0;
    return new;
  end if;
  if tg_op = 'UPDATE' and old.done and old.xp > 0 then
    new.xp := old.xp;
    return new;
  end if;
  if new.date < public.user_today(new.user_id) - public.cfg_int('backfill_days') then
    new.xp := 0;
    return new;
  end if;
  select count(*) into cnt from habit_logs
    where user_id = new.user_id and date = new.date and xp > 0 and habit_id <> new.habit_id;
  new.xp := case when cnt < public.cfg_int('max_habit_xp_per_day') then public.cfg_int('habit_points') else 0 end;
  return new;
end $$;
create trigger habit_logs_xp_before before insert or update on public.habit_logs
  for each row execute function public.habit_logs_xp_before();

create or replace function public.day_summary(uid uuid, from_d date, to_d date)
returns table (d date, planned integer, done integer)
language sql stable security definer set search_path = public as $$
  select g.d::date, count(h.id)::integer, count(l.habit_id)::integer
  from generate_series(from_d, to_d, interval '1 day') g(d)
  left join habits h on h.user_id = uid and public.is_scheduled(h, g.d::date)
  left join habit_logs l on l.habit_id = h.id and l.date = g.d::date and l.done
  group by g.d
  order by g.d;
$$;

-- ---------------------------------------------------------------------
-- 3. Кеш серий идеальных дней (user_stats). Пересчёт — при отметке,
--    изменении расписания и раз в час для тех, у кого наступил новый день.
--    Рейтинг и главный экран читают готовые числа.
-- ---------------------------------------------------------------------
create table public.user_stats (
  user_id uuid primary key references auth.users(id) on delete cascade,
  win_current integer not null default 0,
  win_best integer not null default 0,
  computed_for date,
  updated_at timestamptz not null default now()
);
alter table public.user_stats enable row level security;
create policy user_stats_own on public.user_stats for select to authenticated
  using (user_id = (select auth.uid()));
revoke all on public.user_stats from anon, authenticated;
grant select on public.user_stats to authenticated;

create or replace function public.refresh_user_stats(uid uuid) returns void
language plpgsql security definer set search_path = public as $$
declare w record;
begin
  select * into w from public.win_streak(uid);
  insert into user_stats (user_id, win_current, win_best, computed_for, updated_at)
  values (uid, w.current_streak, w.best_streak, public.user_today(uid), now())
  on conflict (user_id) do update set
    win_current = excluded.win_current,
    win_best = greatest(user_stats.win_best, excluded.win_best),
    computed_for = excluded.computed_for,
    updated_at = now();
end $$;

create or replace function public.refresh_stale_user_stats() returns integer
language plpgsql security definer set search_path = public as $$
declare r record; n integer := 0;
begin
  for r in select p.user_id from profiles p left join user_stats s on s.user_id = p.user_id
           where s.computed_for is null or s.computed_for < public.user_today(p.user_id) loop
    perform public.refresh_user_stats(r.user_id);
    n := n + 1;
  end loop;
  return n;
end $$;

insert into public.user_stats (user_id) select user_id from public.profiles on conflict do nothing;
select public.refresh_stale_user_stats();

-- Раз в час пересчитать тех, у кого сменился день (если pg_cron доступен)
do $$
begin
  create extension if not exists pg_cron with schema pg_catalog;
  perform cron.schedule('refresh-user-stats', '7 * * * *', 'select public.refresh_stale_user_stats()');
exception when others then
  raise notice 'pg_cron недоступен (%), серии будут пересчитываться при чтении', sqlerrm;
end $$;

-- Изменение расписания привычки / мягкой серии меняет серию
create or replace function public.habits_stats_trigger() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.refresh_user_stats(new.user_id);
  return new;
end $$;
create trigger habits_stats_ins after insert on public.habits
  for each row execute function public.habits_stats_trigger();
create trigger habits_stats_upd after update on public.habits
  for each row when (
    old.schedule_type is distinct from new.schedule_type or old.weekdays is distinct from new.weekdays
    or old.start_date is distinct from new.start_date or old.archived_at is distinct from new.archived_at
    or old.pause_from is distinct from new.pause_from or old.pause_to is distinct from new.pause_to)
  execute function public.habits_stats_trigger();
create trigger settings_stats_upd after update on public.settings
  for each row when (old.soft_streak is distinct from new.soft_streak or old.timezone is distinct from new.timezone)
  execute function public.habits_stats_trigger();

-- ---------------------------------------------------------------------
-- 4. Пересчёт XP после отметки (без строк xp_events на каждую привычку)
-- ---------------------------------------------------------------------
create or replace function public.xp_recompute(uid uuid, d date, hid uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  today date := public.user_today(uid);
  recent boolean := d >= today - public.cfg_int('backfill_days');
  soft boolean := coalesce((select soft_streak from settings where user_id = uid), false);
  h habits;
  is_done boolean;
  s integer;
  m record;
  sm record;
  inserted integer;
  old_ms integer[];
  dd date;
begin
  select * into h from habits where id = hid;
  select l.done into is_done from habit_logs l where l.habit_id = hid and l.date = d;
  is_done := coalesce(is_done, false);

  -- рубежи серии (по дням от d до сегодня: доотметка вчера может «склеить» серию)
  if h.schedule_type in ('daily', 'weekdays') then
    if not is_done then
      delete from xp_events where user_id = uid and kind = 'streak_milestone' and habit_id = hid and date = d;
    end if;
    if recent then
      select coalesce(array_agg(milestone), '{}') into old_ms from xp_events
        where kind = 'streak_milestone' and habit_id = hid;
      delete from xp_events where user_id = uid and kind = 'streak_milestone' and habit_id = hid and date >= d;
      dd := d;
      while dd <= today loop
        if exists (select 1 from habit_logs l where l.habit_id = hid and l.date = dd and l.done) then
          s := public.habit_streak_at(h, dd, soft);
          for m in select key::integer as days, value::integer as pts
                   from jsonb_each_text((select value from xp_config where key = 'streak_milestones'))
                   order by 1 loop
            if s >= m.days then
              insert into xp_events (user_id, date, kind, habit_id, milestone, points)
              values (uid, dd, 'streak_milestone', hid, m.days, m.pts)
              on conflict do nothing;
              get diagnostics inserted = row_count;
              if inserted > 0 and not (m.days = any (old_ms)) then
                perform public.on_milestone(uid, m.days);
              end if;
            end if;
          end loop;
        end if;
        dd := dd + 1;
      end loop;
    end if;
  end if;

  -- бонус идеального дня: только если отмечено в тот же день
  select * into sm from public.day_summary(uid, d, d);
  if not (sm.planned > 0 and sm.done >= sm.planned) then
    delete from xp_events where user_id = uid and kind = 'perfect_day' and date = d;
  elsif d = today then
    insert into xp_events (user_id, date, kind, points)
    values (uid, d, 'perfect_day', public.cfg_int('perfect_day_points'))
    on conflict do nothing;
  end if;

  perform public.refresh_user_stats(uid);
  perform public.award_badges(uid);
  perform public.refresh_xp_total(uid);
end $$;

create or replace function public.refresh_xp_total(uid uuid) returns void
language plpgsql security definer set search_path = public as $$
declare total integer;
begin
  select coalesce((select sum(xp) from habit_logs where user_id = uid), 0)
       + coalesce((select sum(points) from xp_events where user_id = uid), 0)
    into total;
  update profiles set xp_total = total, level = public.level_for(total) where user_id = uid;
end $$;

create or replace function public.award_badges(uid uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  b record;
  ok boolean;
begin
  for b in select * from badges where code not in (select badge from user_badges where user_id = uid) loop
    ok := case b.code
      when 'first_check' then exists (select 1 from habit_logs where user_id = uid and done)
      when 'streak_7'    then exists (select 1 from xp_events where user_id = uid and kind = 'streak_milestone' and milestone >= 7)
      when 'streak_21'   then exists (select 1 from xp_events where user_id = uid and kind = 'streak_milestone' and milestone >= 21)
      when 'streak_50'   then exists (select 1 from xp_events where user_id = uid and kind = 'streak_milestone' and milestone >= 50)
      when 'streak_100'  then exists (select 1 from xp_events where user_id = uid and kind = 'streak_milestone' and milestone >= 100)
      when 'perfect_week' then coalesce((select win_best >= 7 from user_stats where user_id = uid), false)
      else false end;
    if ok then
      insert into user_badges (user_id, badge) values (uid, b.code) on conflict do nothing;
      if b.points > 0 then
        insert into xp_events (user_id, date, kind, badge, points)
        values (uid, public.user_today(uid), 'badge', b.code, b.points) on conflict do nothing;
      end if;
    end if;
  end loop;
end $$;

revoke execute on function public.habit_logs_xp_before() from public, anon, authenticated;
revoke execute on function public.refresh_user_stats(uuid) from public, anon, authenticated;
revoke execute on function public.refresh_stale_user_stats() from public, anon, authenticated;
revoke execute on function public.habits_stats_trigger() from public, anon, authenticated;
revoke execute on function public.xp_recompute(uuid, date, uuid) from public, anon, authenticated;
revoke execute on function public.refresh_xp_total(uuid) from public, anon, authenticated;
revoke execute on function public.award_badges(uuid) from public, anon, authenticated;

-- Пересчитать итоги по новой схеме (суммы не меняются)
do $$ declare r record; begin
  for r in select user_id from public.profiles loop perform public.refresh_xp_total(r.user_id); end loop;
end $$;

-- ---------------------------------------------------------------------
-- 5. Сводка для главного экрана — из кеша
-- ---------------------------------------------------------------------
drop function if exists public.my_summary();
create function public.my_summary()
returns table (xp_total integer, level integer, level_floor integer, level_next integer,
               xp_today integer, win_current integer, win_best integer, perfect_days integer)
language plpgsql volatile security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  p profiles;
  st user_stats;
  today date;
begin
  if uid is null then return; end if;
  today := public.user_today(uid);
  select * into st from user_stats where user_id = uid;
  if st.computed_for is null or st.computed_for < today then
    perform public.refresh_user_stats(uid);
    select * into st from user_stats where user_id = uid;
  end if;
  select * into p from profiles where user_id = uid;
  return query select
    p.xp_total, p.level, public.level_floor(p.level), public.level_floor(p.level + 1),
    (coalesce((select sum(l.xp)::integer from habit_logs l where l.user_id = uid and l.date = today), 0)
      + coalesce((select sum(e.points)::integer from xp_events e where e.user_id = uid and e.date = today), 0)),
    st.win_current, st.win_best,
    (select count(*)::integer from xp_events e where e.user_id = uid and e.kind = 'perfect_day');
end $$;
grant execute on function public.my_summary() to authenticated;

-- ---------------------------------------------------------------------
-- 6. Рейтинг: из кеша, не больше max_rows строк (+ всегда своя строка)
-- ---------------------------------------------------------------------
drop function if exists public.leaderboard(text, text);
create function public.leaderboard(period text default 'week', metric text default 'xp', max_rows integer default 50)
returns table (rank integer, user_id uuid, nickname text, avatar text, level integer,
               value integer, is_me boolean)
language plpgsql volatile security definer set search_path = public as $$
declare
  me uuid := auth.uid();
begin
  if me is null then return; end if;
  if not public.flag_on('leaderboard') then return; end if;
  max_rows := least(greatest(coalesce(max_rows, 50), 1), 200);

  -- серии обычно уже свежие (pg_cron раз в час); если нет — освежаем устаревшие
  if metric in ('current', 'best') then
    perform public.refresh_user_stats(p.user_id)
      from profiles p left join user_stats s on s.user_id = p.user_id
      where ((p.show_in_leaderboard and not p.blocked) or p.user_id = me)
        and (s.computed_for is null or s.computed_for < public.user_today(p.user_id));
  end if;

  return query
  with members as (
    select p.user_id, p.nickname, p.avatar, p.level, p.xp_total,
      case period
        when 'week'  then date_trunc('week', public.user_today(p.user_id))::date
        when 'month' then date_trunc('month', public.user_today(p.user_id))::date
        else null end as from_d
    from profiles p
    where (p.show_in_leaderboard and not p.blocked) or p.user_id = me
  ),
  vals as (
    select m.user_id, m.nickname, m.avatar, m.level,
      (case metric
        when 'xp' then
          case when m.from_d is null then m.xp_total
          else coalesce((select sum(l.xp) from habit_logs l where l.user_id = m.user_id and l.date >= m.from_d), 0)
             + coalesce((select sum(e.points) from xp_events e where e.user_id = m.user_id and e.date >= m.from_d), 0) end
        when 'perfect' then (select count(*) from xp_events e where e.user_id = m.user_id
                             and e.kind = 'perfect_day' and (m.from_d is null or e.date >= m.from_d))
        when 'current' then coalesce(s.win_current, 0)
        when 'best'    then coalesce(s.win_best, 0)
        else 0 end)::integer as v
    from members m left join user_stats s on s.user_id = m.user_id
  ),
  ranked as (
    select v.*, rank() over (order by v.v desc)::integer as rk,
           row_number() over (order by v.v desc, v.nickname) as rn
    from vals v
  )
  select r.rk, r.user_id, r.nickname, r.avatar, r.level, r.v, r.user_id = me
  from ranked r
  where r.rn <= max_rows or r.user_id = me
  order by r.rn;
end $$;
grant execute on function public.leaderboard(text, text, integer) to authenticated;

-- ---------------------------------------------------------------------
-- 7. Аватар: не больше ~9 КБ (клиент сжимает до 96×96). Старые не трогаем.
-- ---------------------------------------------------------------------
alter table public.profiles drop constraint avatar_len;
alter table public.profiles add constraint avatar_len
  check (avatar is null or char_length(avatar) <= 12000) not valid;

-- ---------------------------------------------------------------------
-- 8. RLS: auth.uid() и проверки флагов вычисляются один раз на запрос,
--    а не на каждую строку (рекомендация Supabase по производительности)
-- ---------------------------------------------------------------------
alter policy profiles_select on public.profiles
  using (user_id = (select auth.uid()) or (select public.is_admin()));
alter policy profiles_update on public.profiles
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
alter policy profiles_admin_update on public.profiles
  using ((select public.is_admin())) with check ((select public.is_admin()));
alter policy settings_all on public.settings
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
alter policy invites_admin on public.invites
  using ((select public.is_admin())) with check ((select public.is_admin()));
alter policy invite_uses_admin on public.invite_uses using ((select public.is_admin()));
alter policy habits_all on public.habits
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
alter policy logs_select on public.habit_logs using (user_id = (select auth.uid()));
alter policy logs_insert on public.habit_logs
  with check (user_id = (select auth.uid())
    and exists (select 1 from public.habits h where h.id = habit_id and h.user_id = (select auth.uid())));
alter policy logs_update on public.habit_logs
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid())
    and exists (select 1 from public.habits h where h.id = habit_id and h.user_id = (select auth.uid())));
alter policy logs_delete on public.habit_logs using (user_id = (select auth.uid()));
alter policy xp_config_admin on public.xp_config
  using ((select public.is_admin())) with check ((select public.is_admin()));
alter policy xp_events_own on public.xp_events using (user_id = (select auth.uid()));
alter policy user_badges_own on public.user_badges using (user_id = (select auth.uid()));
alter policy flags_admin on public.feature_flags
  using ((select public.is_admin())) with check ((select public.is_admin()));
alter policy chat_select on public.chat_messages using ((select public.flag_on('chat')));
alter policy chat_insert on public.chat_messages
  with check (user_id = (select auth.uid()) and kind = 'user'
    and not (select public.is_blocked()) and (select public.flag_on('chat')));
alter policy chat_update_own on public.chat_messages
  using (user_id = (select auth.uid()) and kind = 'user') with check (user_id = (select auth.uid()));
alter policy chat_update_admin on public.chat_messages
  using ((select public.is_admin())) with check ((select public.is_admin()));
alter policy reactions_select on public.chat_reactions using ((select public.flag_on('chat')));
alter policy reactions_insert on public.chat_reactions
  with check (user_id = (select auth.uid()) and not (select public.is_blocked()) and (select public.flag_on('chat')));
alter policy reactions_delete on public.chat_reactions using (user_id = (select auth.uid()));

