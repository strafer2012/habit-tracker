-- Копирование чужой публичной привычки («Взять себе») и уведомления участникам.
--  * habits.copied_from — у кого взята привычка. Ставит только сервер (copy_habit),
--    клиент это поле записать не может (права по столбцам).
--  * public_habits отдаёт id, группу и расписание, теперь и привычки «N раз в неделю»
--    (серия у них в неделях, как в приложении).
--  * user_notifications — колокольчик для всех: «X теперь тоже делает твою привычку».

-- ---------------- habits.copied_from ----------------
alter table public.habits add column copied_from uuid references public.profiles(user_id) on delete set null;

revoke insert, update on public.habits from authenticated;
grant insert (id, user_id, title, category, schedule_type, weekdays, times_per_week, start_date,
              archived_at, sort_order, note, pause_from, pause_to, is_public)
  on public.habits to authenticated;
grant update (title, category, schedule_type, weekdays, times_per_week, start_date,
              archived_at, sort_order, note, pause_from, pause_to, is_public)
  on public.habits to authenticated;

-- ---------------- уведомления участникам ----------------
create table public.user_notifications (
  id bigserial primary key,
  user_id uuid not null references public.profiles(user_id) on delete cascade,
  kind text not null check (kind in ('habit_copied')),
  text text not null check (char_length(text) <= 300),
  actor_id uuid references public.profiles(user_id) on delete set null,
  created_at timestamptz not null default now()
);
create index user_notifications_user_idx on public.user_notifications (user_id, created_at desc);

alter table public.user_notifications enable row level security;
create policy user_notifications_select on public.user_notifications for select to authenticated
  using (user_id = (select auth.uid()));
revoke all on public.user_notifications from anon, authenticated;
grant select on public.user_notifications to authenticated;
revoke all on sequence public.user_notifications_id_seq from anon, authenticated;

-- Один маркер прочтения колокольчика (у админа — и для его уведомлений)
alter table public.settings add column notes_read_at timestamptz not null default now();
update public.settings set notes_read_at = admin_read_at;

do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.user_notifications;
  end if;
end $$;

-- ---------------- серия «N раз в неделю» на сервере ----------------
-- Зеркало weeklyStates из src/lib/streaks.ts: недели Пн–Вс, 1 = норма выполнена,
-- -1 = на неделе была пауза и норма не выполнена, 0 = не выполнена.
create or replace function public.habit_week_states(h public.habits, to_d date) returns smallint[]
language plpgsql stable security definer set search_path = public as $$
declare
  ws date;
  d date;
  cnt integer;
  paused boolean;
  q integer := coalesce(h.times_per_week, 1);
  res smallint[] := '{}';
  done_days date[];
begin
  if h.start_date > to_d then return res; end if;
  -- как и у ежедневных, смотрим не дальше ~400 дней назад
  ws := date_trunc('week', greatest(h.start_date, to_d - 400))::date;
  select coalesce(array_agg(l.date), '{}') into done_days
    from habit_logs l where l.habit_id = h.id and l.done and l.date >= ws and l.date <= to_d;
  while ws <= to_d loop
    cnt := 0; paused := false;
    for i in 0..6 loop
      d := ws + i;
      exit when d > to_d;
      continue when d < h.start_date;
      continue when h.archived_at is not null and d >= h.archived_at;
      if public.is_paused(h, d) then paused := true; end if;
      if d = any(done_days) then cnt := cnt + 1; end if;
    end loop;
    res := res || (case when cnt >= q then 1 when paused then -1 else 0 end)::smallint;
    ws := ws + 7;
  end loop;
  return res;
end $$;
revoke execute on function public.habit_week_states(public.habits, date) from public, anon, authenticated;

-- ---------------- публичные привычки участника ----------------
drop function public.public_habits(uuid);
create function public.public_habits(uid uuid)
returns table (id uuid, title text, category text, schedule_type text, weekdays smallint[],
               times_per_week smallint, current_streak integer, best_streak integer)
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
    weekdays := h.weekdays; times_per_week := h.times_per_week;
    current_streak := r.current_streak; best_streak := r.best_streak;
    return next;
  end loop;
end $$;
revoke execute on function public.public_habits(uuid) from public, anon;
grant execute on function public.public_habits(uuid) to authenticated;

-- ---------------- «Взять себе» ----------------
-- Копируются название, группа и расписание (их можно поменять перед добавлением).
-- Заметка и серия автора не переносятся; повторно ту же привычку взять нельзя.
create or replace function public.copy_habit(src uuid, p_category text, p_schedule_type text,
  p_weekdays smallint[], p_times smallint)
returns public.habits
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  s habits;
  res habits;
  nick text;
  txt text;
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

  insert into habits (user_id, title, category, schedule_type, weekdays, times_per_week,
                      start_date, sort_order, is_public, copied_from)
  values (me, s.title,
          left(coalesce(nullif(btrim(p_category), ''), s.category), 30),
          coalesce(p_schedule_type, s.schedule_type),
          case when coalesce(p_schedule_type, s.schedule_type) = 'weekdays'
               then coalesce(p_weekdays, s.weekdays) else '{}' end,
          case when coalesce(p_schedule_type, s.schedule_type) = 'times_per_week'
               then coalesce(p_times, s.times_per_week, 3) end,
          public.user_today(me),
          coalesce((select max(x.sort_order) from habits x where x.user_id = me), 0) + 10,
          false, s.user_id)
  returning * into res;

  -- Автору — в колокольчик (одно уведомление на пару «кто + что» в сутки)
  select p.nickname into nick from profiles p where p.user_id = me;
  txt := left(coalesce(nick, 'Участник') || ' теперь тоже делает твою привычку «' || s.title || '»', 300);
  if not exists (select 1 from user_notifications n where n.user_id = s.user_id and n.actor_id = me
                 and n.text = txt and n.created_at > now() - interval '1 day') then
    insert into user_notifications (user_id, kind, text, actor_id) values (s.user_id, 'habit_copied', txt, me);
  end if;
  return res;
end $$;
revoke execute on function public.copy_habit(uuid, text, text, smallint[], smallint) from public, anon;
grant execute on function public.copy_habit(uuid, text, text, smallint[], smallint) to authenticated;
