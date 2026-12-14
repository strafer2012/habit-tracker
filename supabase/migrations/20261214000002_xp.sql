-- =====================================================================
-- 002 xp: очки, уровни, серии, значки. Всё считает сервер.
-- Клиент не может писать в xp_events / user_badges / profiles.xp_total.
-- =====================================================================

-- ---------- настройки начисления (меняются без переписывания кода) ----------
create table public.xp_config (
  key text primary key,
  value jsonb not null,
  description text
);
insert into public.xp_config (key, value, description) values
  ('habit_points',        '10',  'XP за выполненную привычку (раз в день)'),
  ('perfect_day_points',  '30',  'Бонус за идеальный день'),
  ('streak_milestones',   '{"7":50,"21":150,"50":300,"100":600}', 'Бонусы за рубежи серии по привычке'),
  ('backfill_days',       '2',   'Сколько дней назад отметка ещё даёт XP'),
  ('level_base',          '100', 'Уровень L требует base*(L-1)*L/2 XP'),
  ('max_habit_xp_per_day','30',  'Сколько привычек в день максимум приносят XP (защита от накрутки)');

alter table public.xp_config enable row level security;
create policy xp_config_read on public.xp_config for select to authenticated using (true);
create policy xp_config_admin on public.xp_config for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
revoke all on public.xp_config from anon;

create or replace function public.cfg_int(k text) returns integer
language sql stable security definer set search_path = public as $$
  select (value #>> '{}')::integer from xp_config where key = k;
$$;

-- ---------- xp_events ----------
create table public.xp_events (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  date date not null,
  kind text not null check (kind in ('habit','perfect_day','streak_milestone','badge')),
  habit_id uuid references public.habits(id) on delete set null,
  milestone integer,
  badge text,
  points integer not null,
  created_at timestamptz not null default now()
);
create index xp_events_user_date_idx on public.xp_events (user_id, date);
create unique index xp_events_habit_once on public.xp_events (user_id, habit_id, date) where kind = 'habit';
create unique index xp_events_perfect_once on public.xp_events (user_id, date) where kind = 'perfect_day';
create unique index xp_events_milestone_once on public.xp_events (habit_id, milestone) where kind = 'streak_milestone';
create unique index xp_events_badge_once on public.xp_events (user_id, badge) where kind = 'badge';

alter table public.xp_events enable row level security;
create policy xp_events_own on public.xp_events for select to authenticated using (user_id = auth.uid());
revoke all on public.xp_events from anon, authenticated;
grant select on public.xp_events to authenticated;

-- ---------- значки ----------
create table public.badges (
  code text primary key,
  title text not null,
  description text not null,
  icon text not null,
  points integer not null default 0,
  sort_order integer not null default 0
);
insert into public.badges (code, title, description, icon, points, sort_order) values
  ('first_check',  'Первый шаг',       'Первая отметка привычки',                 '🌱', 0,   1),
  ('streak_7',     'Первая неделя',    '7 дней подряд по одной привычке',         '🔥', 0,   2),
  ('streak_21',    '21 день',          '21 день подряд — привычка формируется',   '💪', 0,   3),
  ('streak_50',    '50 дней',          '50 дней подряд по одной привычке',        '🏅', 0,   4),
  ('streak_100',   '100 дней',         '100 дней подряд по одной привычке',       '👑', 0,   5),
  ('perfect_week', 'Идеальная неделя', '7 идеальных дней подряд',                 '✨', 100, 6);

create table public.user_badges (
  user_id uuid not null references auth.users(id) on delete cascade,
  badge text not null references public.badges(code),
  earned_at timestamptz not null default now(),
  primary key (user_id, badge)
);
alter table public.badges enable row level security;
alter table public.user_badges enable row level security;
create policy badges_read on public.badges for select to authenticated using (true);
create policy user_badges_own on public.user_badges for select to authenticated using (user_id = auth.uid());
revoke all on public.badges, public.user_badges from anon, authenticated;
grant select on public.badges, public.user_badges to authenticated;

-- =====================================================================
-- Серии
-- states: 1 = сделано, 0 = пропуск, -1 = не в счёт (не по расписанию / пауза)
-- Возвращает текущую и лучшую серию. Если last_pending и последний элемент
-- пропуск — он игнорируется (сегодняшний день ещё не закончился).
-- Мягкий режим: один пропуск подряд не обрывает серию, два — обрывают.
-- (Зеркало этой функции на TS: src/lib/streaks.ts — держать одинаковыми!)
-- =====================================================================
create or replace function public.streak_calc(states smallint[], soft boolean, last_pending boolean,
  out current_streak integer, out best_streak integer)
language plpgsql immutable as $$
declare
  n integer := coalesce(cardinality(states), 0);
  run integer := 0;
  misses integer := 0;
  s smallint;
begin
  best_streak := 0;
  if n > 0 and last_pending and states[n] = 0 then
    n := n - 1;
  end if;
  for i in 1..n loop
    s := states[i];
    continue when s = -1;
    if s = 1 then
      run := run + 1;
      misses := 0;
      best_streak := greatest(best_streak, run);
    else
      misses := misses + 1;
      if not soft or misses >= 2 then
        run := 0;
      end if;
    end if;
  end loop;
  current_streak := run;
end $$;

-- Состояния привычки по дням (daily / weekdays) в диапазоне
create or replace function public.habit_states(h public.habits, from_d date, to_d date) returns smallint[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(
           case when not public.is_scheduled(h, g.d::date) then -1
                when l.done then 1 else 0 end::smallint order by g.d), '{}')
  from generate_series(greatest(from_d, h.start_date), to_d, interval '1 day') g(d)
  left join habit_logs l on l.habit_id = h.id and l.date = g.d::date and l.done;
$$;

-- Серия привычки, заканчивающаяся днём d (d включительно)
create or replace function public.habit_streak_at(h public.habits, d date, soft boolean) returns integer
language sql stable security definer set search_path = public as $$
  select (public.streak_calc(public.habit_states(h, d - 400, d), soft, false)).current_streak;
$$;

-- Сводка по дням: сколько запланировано и сколько сделано (daily + weekdays)
create or replace function public.day_summary(uid uuid, from_d date, to_d date)
returns table (d date, planned integer, done integer)
language sql stable security definer set search_path = public as $$
  select g.d::date,
         count(h.id)::integer,
         count(l.id)::integer
  from generate_series(from_d, to_d, interval '1 day') g(d)
  left join habits h on h.user_id = uid and public.is_scheduled(h, g.d::date)
  left join habit_logs l on l.habit_id = h.id and l.date = g.d::date and l.done
  group by g.d
  order by g.d;
$$;

-- Серия идеальных дней (win-streak) пользователя
create or replace function public.win_streak(uid uuid, out current_streak integer, out best_streak integer)
language plpgsql stable security definer set search_path = public as $$
declare
  first_d date;
  today date := public.user_today(uid);
  soft boolean := coalesce((select soft_streak from settings where user_id = uid), false);
  st smallint[];
begin
  select min(start_date) into first_d from habits where user_id = uid;
  if first_d is null then current_streak := 0; best_streak := 0; return; end if;
  first_d := greatest(first_d, today - 730);
  select array_agg(case when s.planned = 0 then -1
                        when s.done >= s.planned then 1 else 0 end::smallint order by s.d)
    into st from public.day_summary(uid, first_d, today) s;
  select c.current_streak, c.best_streak into current_streak, best_streak
    from public.streak_calc(st, soft, true) c;
end $$;

-- Уровень: L требует base*(L-1)*L/2 XP (1 → 0, 2 → 100, 3 → 300, 4 → 600 …)
create or replace function public.level_for(xp integer) returns integer
language sql stable as $$
  select greatest(1, floor((1 + sqrt(1 + 8.0 * greatest(xp,0) / public.cfg_int('level_base'))) / 2)::integer);
$$;

create or replace function public.level_floor(lvl integer) returns integer
language sql stable as $$
  select public.cfg_int('level_base') * (lvl - 1) * lvl / 2;
$$;

-- =====================================================================
-- Пересчёт XP за день d после изменения отметки привычки hid
-- =====================================================================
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
  cap integer;
  sm record;
  inserted integer;
  old_ms integer[];
  dd date;
begin
  select * into h from habits where id = hid;
  select l.done into is_done from habit_logs l where l.habit_id = hid and l.date = d;
  is_done := coalesce(is_done, false);

  -- 1. XP за привычку
  if not is_done then
    delete from xp_events where user_id = uid and kind = 'habit' and habit_id = hid and date = d;
  elsif recent then
    select count(*) into cap from xp_events where user_id = uid and kind = 'habit' and date = d;
    if cap < public.cfg_int('max_habit_xp_per_day') then
      insert into xp_events (user_id, date, kind, habit_id, points)
      values (uid, d, 'habit', hid, public.cfg_int('habit_points'))
      on conflict do nothing;
    end if;
  end if;

  -- 3. рубежи серии (только для привычек по дням). Пересчитываются за дни от d до сегодня,
  -- потому что доотметка вчерашнего дня может «склеить» серию, заканчивающуюся сегодня.
  if h.schedule_type in ('daily','weekdays') then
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

  -- 2. бонус идеального дня: только если отмечено в тот же день
  select * into sm from public.day_summary(uid, d, d);
  if not (sm.planned > 0 and sm.done >= sm.planned) then
    delete from xp_events where user_id = uid and kind = 'perfect_day' and date = d;
  elsif d = today then
    insert into xp_events (user_id, date, kind, points)
    values (uid, d, 'perfect_day', public.cfg_int('perfect_day_points'))
    on conflict do nothing;
  end if;

  perform public.award_badges(uid);
  perform public.refresh_xp_total(uid);
end $$;

create or replace function public.refresh_xp_total(uid uuid) returns void
language plpgsql security definer set search_path = public as $$
declare total integer;
begin
  select coalesce(sum(points), 0) into total from xp_events where user_id = uid;
  update profiles set xp_total = total, level = public.level_for(total) where user_id = uid;
end $$;

-- Значки (не отзываются при снятии отметки — это награда, а не баланс)
create or replace function public.award_badges(uid uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  b record;
  ok boolean;
  ws record;
begin
  for b in select * from badges where code not in (select badge from user_badges where user_id = uid) loop
    ok := case b.code
      when 'first_check' then exists (select 1 from habit_logs where user_id = uid and done)
      when 'streak_7'    then exists (select 1 from xp_events where user_id = uid and kind = 'streak_milestone' and milestone >= 7)
      when 'streak_21'   then exists (select 1 from xp_events where user_id = uid and kind = 'streak_milestone' and milestone >= 21)
      when 'streak_50'   then exists (select 1 from xp_events where user_id = uid and kind = 'streak_milestone' and milestone >= 50)
      when 'streak_100'  then exists (select 1 from xp_events where user_id = uid and kind = 'streak_milestone' and milestone >= 100)
      when 'perfect_week' then (select w.best_streak >= 7 from public.win_streak(uid) w)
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

-- Хук на рубеж серии; реальная логика автопоста — в 003_social
create or replace function public.on_milestone(uid uuid, days integer) returns void
language plpgsql security definer set search_path = public as $$
begin
  null;
end $$;

create or replace function public.habit_logs_xp() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    perform public.xp_recompute(old.user_id, old.date, old.habit_id);
    return old;
  end if;
  if tg_op = 'UPDATE' and new.done is not distinct from old.done then
    return new;
  end if;
  perform public.xp_recompute(new.user_id, new.date, new.habit_id);
  return new;
end $$;
create trigger habit_logs_xp after insert or update or delete on public.habit_logs
  for each row execute function public.habit_logs_xp();

-- Внутренние функции не должны вызываться клиентом напрямую
revoke execute on function public.xp_recompute(uuid, date, uuid) from public, anon, authenticated;
revoke execute on function public.refresh_xp_total(uuid) from public, anon, authenticated;
revoke execute on function public.award_badges(uuid) from public, anon, authenticated;
revoke execute on function public.on_milestone(uuid, integer) from public, anon, authenticated;
revoke execute on function public.win_streak(uuid) from public, anon, authenticated;
revoke execute on function public.day_summary(uuid, date, date) from public, anon, authenticated;
revoke execute on function public.habit_states(public.habits, date, date) from public, anon, authenticated;
revoke execute on function public.habit_streak_at(public.habits, date, boolean) from public, anon, authenticated;

-- =====================================================================
-- Сводка для главного экрана
-- =====================================================================
create or replace function public.my_summary()
returns table (xp_total integer, level integer, level_floor integer, level_next integer,
               xp_today integer, win_current integer, win_best integer, perfect_days integer)
language plpgsql stable security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  p profiles;
  w record;
begin
  if uid is null then return; end if;
  select * into p from profiles where user_id = uid;
  select * into w from public.win_streak(uid);
  return query select
    p.xp_total, p.level, public.level_floor(p.level), public.level_floor(p.level + 1),
    coalesce((select sum(points)::integer from xp_events e where e.user_id = uid and e.date = public.user_today(uid)), 0),
    w.current_streak, w.best_streak,
    (select count(*)::integer from xp_events e where e.user_id = uid and e.kind = 'perfect_day');
end $$;
grant execute on function public.my_summary() to authenticated;
