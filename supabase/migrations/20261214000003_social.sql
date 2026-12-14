-- =====================================================================
-- 003 social: публичные профили, рейтинг, чат, реакции, флаги, админка
-- =====================================================================

-- ---------- feature_flags ----------
create table public.feature_flags (
  key text primary key,
  enabled boolean not null default false,
  admin_only boolean not null default true,   -- новая функция сначала только для админа
  description text
);
insert into public.feature_flags (key, enabled, admin_only, description) values
  ('xp',              true, false, 'Очки, уровни и значки'),
  ('leaderboard',     true, false, 'Вкладка «Рейтинг»'),
  ('chat',            true, false, 'Общий чат'),
  ('chat_auto_posts', true, false, 'Автопосты о достижениях в чат');

alter table public.feature_flags enable row level security;
create policy flags_read on public.feature_flags for select to authenticated using (true);
create policy flags_admin on public.feature_flags for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
revoke all on public.feature_flags from anon;

-- Включена ли функция для текущего пользователя
create or replace function public.flag_on(k text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select enabled and (not admin_only or public.is_admin())
                   from feature_flags where key = k), false);
$$;

-- ---------- публичные профили: только ник, аватар и уровень ----------
create or replace view public.public_profiles
with (security_barrier = true) as
  select p.user_id, p.nickname, p.avatar,
         case when p.show_in_leaderboard then p.level end as level
  from public.profiles p
  where auth.uid() is not null;
revoke all on public.public_profiles from anon;
grant select on public.public_profiles to authenticated;

-- Публичные привычки участника (только сделанные публичными), для карточки в рейтинге
create or replace function public.public_habits(uid uuid)
returns table (title text, current_streak integer, best_streak integer)
language plpgsql stable security definer set search_path = public as $$
declare
  h habits;
  soft boolean := coalesce((select soft_streak from settings where user_id = uid), false);
  today date := public.user_today(uid);
  r record;
begin
  if auth.uid() is null then return; end if;
  if not exists (select 1 from profiles where user_id = uid and show_in_leaderboard and not blocked)
     and uid <> auth.uid() then
    return;
  end if;
  for h in select * from habits where user_id = uid and is_public and archived_at is null
           and schedule_type in ('daily','weekdays') order by sort_order loop
    select * into r from public.streak_calc(public.habit_states(h, today - 400, today), soft, true);
    title := h.title; current_streak := r.current_streak; best_streak := r.best_streak;
    return next;
  end loop;
end $$;
grant execute on function public.public_habits(uuid) to authenticated;

-- ---------- рейтинг ----------
-- period: week | month | all ; metric: xp | current | best | perfect
create or replace function public.leaderboard(period text default 'week', metric text default 'xp')
returns table (rank integer, user_id uuid, nickname text, avatar text, level integer,
               value integer, is_me boolean)
language plpgsql stable security definer set search_path = public as $$
declare
  me uuid := auth.uid();
begin
  if me is null then return; end if;
  if not public.flag_on('leaderboard') then return; end if;
  return query
  with members as (
    select p.user_id, p.nickname, p.avatar, p.level
    from profiles p
    where (p.show_in_leaderboard and not p.blocked) or p.user_id = me
  ),
  bounds as (
    select m.user_id,
      case period
        when 'week'  then date_trunc('week', public.user_today(m.user_id))::date
        when 'month' then date_trunc('month', public.user_today(m.user_id))::date
        else '-infinity'::date end as from_d
    from members m
  ),
  vals as (
    select m.*,
      case metric
        when 'xp' then (select coalesce(sum(e.points),0) from xp_events e, bounds b
                        where b.user_id = m.user_id and e.user_id = m.user_id and e.date >= b.from_d)
        when 'perfect' then (select count(*) from xp_events e, bounds b
                        where b.user_id = m.user_id and e.user_id = m.user_id
                          and e.kind = 'perfect_day' and e.date >= b.from_d)
        when 'current' then (select w.current_streak from public.win_streak(m.user_id) w)
        when 'best'    then (select w.best_streak from public.win_streak(m.user_id) w)
        else 0 end::integer as v
    from members m
  )
  select (rank() over (order by v.v desc))::integer, v.user_id, v.nickname, v.avatar, v.level,
         v.v, v.user_id = me
  from vals v
  order by v.v desc, v.nickname;
end $$;
grant execute on function public.leaderboard(text, text) to authenticated;

-- ---------- чат ----------
create table public.chat_messages (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  kind text not null default 'user' check (kind in ('user','system')),
  text text not null check (char_length(text) between 1 and 1000),
  reply_to bigint references public.chat_messages(id) on delete set null,
  created_at timestamptz not null default now(),
  edited_at timestamptz,
  deleted_at timestamptz
);
create index chat_messages_created_idx on public.chat_messages (created_at desc);

create table public.chat_reactions (
  message_id bigint not null references public.chat_messages(id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  emoji text not null check (emoji in ('🔥','💪','👏','❤️','😂')),
  created_at timestamptz not null default now(),
  primary key (message_id, user_id, emoji)
);
alter table public.chat_reactions replica identity full;

alter table public.chat_messages enable row level security;
alter table public.chat_reactions enable row level security;

create or replace function public.is_blocked() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select blocked from profiles where user_id = auth.uid()), true);
$$;

create policy chat_select on public.chat_messages for select to authenticated
  using (public.flag_on('chat'));
create policy chat_insert on public.chat_messages for insert to authenticated
  with check (user_id = auth.uid() and kind = 'user' and not public.is_blocked() and public.flag_on('chat'));
create policy chat_update_own on public.chat_messages for update to authenticated
  using (user_id = auth.uid() and kind = 'user') with check (user_id = auth.uid());
create policy chat_update_admin on public.chat_messages for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
revoke all on public.chat_messages from anon, authenticated;
grant select on public.chat_messages to authenticated;
grant insert (text, reply_to) on public.chat_messages to authenticated;
grant update (text, deleted_at) on public.chat_messages to authenticated;

create policy reactions_select on public.chat_reactions for select to authenticated
  using (public.flag_on('chat'));
create policy reactions_insert on public.chat_reactions for insert to authenticated
  with check (user_id = auth.uid() and not public.is_blocked() and public.flag_on('chat'));
create policy reactions_delete on public.chat_reactions for delete to authenticated
  using (user_id = auth.uid());
revoke all on public.chat_reactions from anon, authenticated;
grant select, delete on public.chat_reactions to authenticated;
grant insert (message_id, emoji) on public.chat_reactions to authenticated;

-- лимит частоты, правка, удаление
create or replace function public.chat_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if new.kind = 'user' then
      if (select count(*) from chat_messages
          where user_id = new.user_id and created_at > now() - interval '10 seconds') >= 5
         or (select count(*) from chat_messages
          where user_id = new.user_id and created_at > now() - interval '1 minute') >= 20 then
        raise exception 'Слишком часто. Подожди немного.' using errcode = 'P0001';
      end if;
    end if;
    new.created_at := now();
    new.edited_at := null;
    new.deleted_at := null;
    return new;
  end if;
  -- UPDATE
  if old.deleted_at is not null then
    raise exception 'Сообщение уже удалено';
  end if;
  if new.text is distinct from old.text then
    if old.user_id <> auth.uid() then
      raise exception 'Править можно только свои сообщения';
    end if;
    new.edited_at := now();
  end if;
  if new.deleted_at is not null then
    new.deleted_at := now();
    new.text := '·';
  end if;
  new.user_id := old.user_id; new.kind := old.kind; new.created_at := old.created_at;
  new.reply_to := old.reply_to;
  return new;
end $$;
create trigger chat_guard before insert or update on public.chat_messages
  for each row execute function public.chat_guard();

-- Realtime
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.chat_messages, public.chat_reactions,
      public.feature_flags;
  end if;
end $$;

create or replace function public.chat_unread() returns integer
language sql stable security definer set search_path = public as $$
  select count(*)::integer from chat_messages m
  where m.created_at > coalesce((select chat_read_at from settings where user_id = auth.uid()), now())
    and m.user_id <> auth.uid() and m.deleted_at is null and public.flag_on('chat');
$$;
grant execute on function public.chat_unread() to authenticated;

-- Автопост о рубеже серии (если человек включил)
create or replace function public.on_milestone(uid uuid, days integer) returns void
language plpgsql security definer set search_path = public as $$
declare nick text;
begin
  if days < 21 then return; end if;          -- постим только заметные рубежи
  if not coalesce((select auto_posts from settings where user_id = uid), false) then return; end if;
  if not coalesce((select enabled from feature_flags where key = 'chat_auto_posts'), false) then return; end if;
  if not coalesce((select enabled from feature_flags where key = 'chat'), false) then return; end if;
  select nickname into nick from profiles where user_id = uid;
  insert into chat_messages (user_id, kind, text)
  values (uid, 'system', nick || ' закрыл(а) ' || days || ' дней серии 🔥');
end $$;
revoke execute on function public.on_milestone(uuid, integer) from public, anon, authenticated;

-- ---------- админ ----------
create or replace function public.admin_members()
returns table (user_id uuid, nickname text, avatar text, role text, blocked boolean,
               xp_total integer, level integer, habits integer, last_mark date,
               created_at timestamptz, show_in_leaderboard boolean)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Только для админа'; end if;
  return query
  select p.user_id, p.nickname, p.avatar, p.role, p.blocked, p.xp_total, p.level,
         (select count(*)::integer from habits h where h.user_id = p.user_id and h.archived_at is null),
         (select max(l.date) from habit_logs l where l.user_id = p.user_id and l.done),
         p.created_at, p.show_in_leaderboard
  from profiles p order by p.created_at;
end $$;
grant execute on function public.admin_members() to authenticated;

create or replace function public.admin_set_blocked(uid uuid, value boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Только для админа'; end if;
  if uid = auth.uid() then raise exception 'Нельзя заблокировать себя'; end if;
  update profiles set blocked = value where user_id = uid;
end $$;
grant execute on function public.admin_set_blocked(uuid, boolean) to authenticated;

create or replace function public.admin_overview()
returns table (members integer, active_today integer, marks_today integer,
               messages_week integer, invites_open integer)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Только для админа'; end if;
  return query select
    (select count(*)::integer from profiles),
    (select count(distinct l.user_id)::integer from habit_logs l where l.done and l.date = public.user_today(l.user_id)),
    (select count(*)::integer from habit_logs l where l.done and l.date = public.user_today(l.user_id)),
    (select count(*)::integer from chat_messages where created_at > now() - interval '7 days' and kind = 'user'),
    (select count(*)::integer from invites where used_count < max_uses and (expires_at is null or expires_at > now()));
end $$;
grant execute on function public.admin_overview() to authenticated;

create or replace function public.admin_create_invite(uses integer default 1, days_valid integer default 14, note text default null)
returns text
language plpgsql security definer set search_path = public as $$
declare c text;
begin
  if not public.is_admin() then raise exception 'Только для админа'; end if;
  c := upper(substr(translate(replace(gen_random_uuid()::text, '-', ''), '01', 'XY'), 1, 8));
  insert into invites (code, created_by, max_uses, expires_at, note)
  values (c, auth.uid(), greatest(uses,1),
          case when days_valid > 0 then now() + make_interval(days => days_valid) end, note);
  return c;
end $$;
grant execute on function public.admin_create_invite(integer, integer, text) to authenticated;
