-- 2.8.0: в рейтинг и бонусы за серии идут только дни, отмеченные вовремя
-- (в тот же день или в ближайшие backfill_days — то же правило, что у очков).
--  * Личные серии (win_current / win_best, серия привычки) не меняются: прошлое можно заполнять свободно.
--  * День до появления привычки в приложении, не отмеченный вовремя, для рейтинга «не в счёт»:
--    перенос «Считать с даты» в прошлое честную серию не рвёт и не растит.
--  * Уже полученные очки, рубежи и значки ни у кого не отнимаются.

-- 1. Признак «вовремя» у отметки. Ставит только сервер (у клиента нет права писать эту колонку).
alter table public.habit_logs add column on_time boolean not null default false;
alter table public.habit_logs disable trigger user;
update public.habit_logs l set on_time = true
 where l.done and (l.xp > 0
   or (l.updated_at at time zone public.user_tz(l.user_id))::date <= l.date + public.cfg_int('backfill_days'));
alter table public.habit_logs enable trigger user;

create or replace function public.habit_logs_xp_before() returns trigger
language plpgsql security definer set search_path = public as $$
declare cnt integer;
begin
  if not new.done then
    new.xp := 0;
    new.on_time := false;
    return new;
  end if;
  -- уже засчитанная отметка остаётся вовремя; остальное решает дата
  new.on_time := (tg_op = 'UPDATE' and old.done and old.on_time)
    or new.date >= public.user_today(new.user_id) - public.cfg_int('backfill_days');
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

-- 2. Серия привычки для рубежей — только по отметкам вовремя
create or replace function public.habit_streak_at(h public.habits, d date, soft boolean) returns integer
language sql stable security definer set search_path = public as $$
  select (public.streak_calc((
    select coalesce(array_agg(
             case when not public.is_scheduled(h, g.d::date) then -1
                  when l.on_time then 1
                  when g.d::date < (h.created_at at time zone public.user_tz(h.user_id))::date then -1
                  else 0 end::smallint order by g.d), '{}')
    from generate_series(greatest(habit_streak_at.d - 400, h.start_date), habit_streak_at.d, interval '1 day') g(d)
    left join habit_logs l on l.habit_id = h.id and l.date = g.d::date and l.done
  ), soft, false)).current_streak;
$$;

-- 3. Серия идеальных дней для рейтинга
create function public.rank_streak(uid uuid, out current_streak integer, out best_streak integer)
language plpgsql stable security definer set search_path = public as $$
declare
  today date := public.user_today(uid);
  tz text := public.user_tz(uid);
  soft boolean := coalesce((select soft_streak from settings where user_id = uid), false);
  first_d date;
  st smallint[];
begin
  select greatest(min(start_date), today - 730) into first_d from habits where user_id = uid;
  if first_d is null then current_streak := 0; best_streak := 0; return; end if;
  select array_agg(case when x.planned = 0 then -1 when x.done >= x.planned then 1 else 0 end::smallint order by x.d)
    into st
  from (
    select g.d, count(h.id) as planned, count(l.habit_id) as done
    from generate_series(first_d, today, interval '1 day') g(d)
    left join (habits h left join lateral (select (h.created_at at time zone tz)::date as born) b on true)
      on h.user_id = uid and public.is_scheduled(h, g.d::date)
     and (b.born <= g.d::date
          or exists (select 1 from habit_logs e where e.habit_id = h.id and e.date = g.d::date and e.on_time))
    left join habit_logs l on l.habit_id = h.id and l.date = g.d::date and l.on_time
    group by g.d
  ) x;
  select c.current_streak, c.best_streak into current_streak, best_streak
    from public.streak_calc(st, soft, true) c;
end $$;
revoke execute on function public.rank_streak(uuid) from public, anon, authenticated;

alter table public.user_stats
  add column rank_current integer not null default 0,
  add column rank_best integer not null default 0;

create or replace function public.refresh_user_stats(uid uuid) returns void
language plpgsql security definer set search_path = public as $$
declare w record; r record;
begin
  select * into w from public.win_streak(uid);
  select * into r from public.rank_streak(uid);
  insert into user_stats (user_id, win_current, win_best, rank_current, rank_best, computed_for, updated_at)
  values (uid, w.current_streak, w.best_streak, r.current_streak, r.best_streak, public.user_today(uid), now())
  on conflict (user_id) do update set
    win_current = excluded.win_current,
    win_best = greatest(user_stats.win_best, excluded.win_best),
    rank_current = excluded.rank_current,
    rank_best = greatest(user_stats.rank_best, excluded.rank_best),
    computed_for = excluded.computed_for,
    updated_at = now();
end $$;

-- Кто ничего не заполнял задним числом, сохраняет рекорд как есть (расписание с тех пор могло измениться)
update public.user_stats s set rank_best = s.win_best
 where not exists (select 1 from public.habit_logs l where l.user_id = s.user_id and l.done and not l.on_time);
do $$ declare r record; begin
  for r in select user_id from public.profiles loop perform public.refresh_user_stats(r.user_id); end loop;
end $$;

-- 4. Рубежи и значок «Идеальная неделя» — по тем же правилам
create or replace function public.xp_recompute(uid uuid, d date, hid uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  today date := public.user_today(uid);
  recent boolean := d >= today - public.cfg_int('backfill_days');
  soft boolean := coalesce((select soft_streak from settings where user_id = uid), false);
  h habits;
  is_done boolean;
  s integer;
  s_full integer;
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
          s_full := (public.streak_calc(public.habit_states(h, dd - 400, dd), soft, false)).current_streak;
          for m in select key::integer as days, value::integer as pts
                   from jsonb_each_text((select value from xp_config where key = 'streak_milestones'))
                   order by 1 loop
            -- рубежи, полученные до 2.8.0 за заполненное прошлое, не отнимаем
            if s >= m.days or (m.days = any (old_ms) and s_full >= m.days) then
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
      when 'perfect_week' then coalesce((select rank_best >= 7 from user_stats where user_id = uid), false)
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

-- 5. Рейтинг: «Серия» и «Лучшая» — из новых чисел
create or replace function public.leaderboard(period text DEFAULT 'week'::text, metric text DEFAULT 'xp'::text, max_rows integer DEFAULT 50)
 RETURNS TABLE(rank integer, user_id uuid, nickname text, avatar_v text, level integer, value integer, is_me boolean,
               today_done integer, today_planned integer)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
    select p.user_id, p.nickname, left(md5(p.avatar), 8) as avatar, p.level, p.xp_total,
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
        when 'current' then coalesce(s.rank_current, 0)
        when 'best'    then coalesce(s.rank_best, 0)
        else 0 end)::integer as v
    from members m left join user_stats s on s.user_id = m.user_id
  ),
  ranked as (
    select v.*, rank() over (order by v.v desc)::integer as rk,
           row_number() over (order by v.v desc, v.nickname) as rn
    from vals v
  )
  select r.rk, r.user_id, r.nickname, r.avatar, r.level, r.v, r.user_id = me,
         coalesce(t.done, 0)::integer, coalesce(t.planned, 0)::integer
  from ranked r
  left join lateral public.day_summary(r.user_id, public.user_today(r.user_id), public.user_today(r.user_id)) t on true
  where r.rn <= max_rows or r.user_id = me
  order by r.rn;
end $function$;
