-- =====================================================================
-- 001 core: профили, настройки, приглашения, привычки, отметки
-- =====================================================================


-- ---------- profiles ----------
create table public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  nickname text not null,
  avatar text,                                   -- эмодзи или data:image (≤ 20 КБ)
  role text not null default 'member' check (role in ('admin','member')),
  theme text not null default 'dark' check (theme in ('dark','light','auto')),
  show_in_leaderboard boolean not null default false,
  xp_total integer not null default 0,
  level integer not null default 1,
  blocked boolean not null default false,
  created_at timestamptz not null default now(),
  constraint nickname_len check (char_length(nickname) between 2 and 24),
  constraint avatar_len check (avatar is null or char_length(avatar) <= 20000)
);
create unique index profiles_nickname_key on public.profiles (lower(nickname));

-- ---------- settings ----------
create table public.settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  timezone text not null default 'Asia/Bangkok',
  soft_streak boolean not null default false,
  auto_posts boolean not null default false,     -- автопосты о достижениях в чат
  chat_read_at timestamptz not null default now(),
  constraint tz_valid check (now() at time zone timezone is not null)
);

-- ---------- invites ----------
create table public.invites (
  code text primary key,
  created_by uuid references auth.users(id) on delete set null,
  max_uses integer not null default 1 check (max_uses > 0),
  used_count integer not null default 0,
  expires_at timestamptz,
  note text,
  created_at timestamptz not null default now()
);

create table public.invite_uses (
  code text not null references public.invites(code) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  used_at timestamptz not null default now(),
  primary key (code, user_id)
);

-- ---------- habits ----------
create table public.habits (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  title text not null check (char_length(title) between 1 and 80),
  category text not null default 'Тело' check (char_length(category) between 1 and 30),
  schedule_type text not null default 'daily' check (schedule_type in ('daily','weekdays','times_per_week')),
  weekdays smallint[] not null default '{}',     -- ISO: 1 = Пн … 7 = Вс
  times_per_week smallint check (times_per_week between 1 and 7),
  start_date date not null default current_date,
  archived_at date,                              -- локальная дата архивации, null = активна
  sort_order integer not null default 0,
  note text,
  pause_from date,
  pause_to date,
  is_public boolean not null default false,      -- название видно другим участникам
  created_at timestamptz not null default now(),
  constraint weekdays_valid check (weekdays <@ array[1,2,3,4,5,6,7]::smallint[]),
  constraint schedule_valid check (
    (schedule_type <> 'weekdays' or cardinality(weekdays) > 0) and
    (schedule_type <> 'times_per_week' or times_per_week is not null)
  ),
  constraint pause_valid check (pause_to is null or pause_from is null or pause_to >= pause_from)
);
create index habits_user_idx on public.habits (user_id, sort_order);

-- ---------- habit_logs ----------
create table public.habit_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  habit_id uuid not null references public.habits(id) on delete cascade,
  date date not null,
  done boolean not null default true,
  note text,
  updated_at timestamptz not null default now(),
  unique (habit_id, date)
);
create index habit_logs_user_date_idx on public.habit_logs (user_id, date);

-- =====================================================================
-- Вспомогательные функции
-- =====================================================================

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where user_id = auth.uid() and role = 'admin');
$$;

create or replace function public.user_tz(uid uuid) returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select timezone from settings where user_id = uid), 'Asia/Bangkok');
$$;

-- Локальная «сегодняшняя» дата пользователя (день меняется в полночь по его поясу)
create or replace function public.user_today(uid uuid) returns date
language sql stable security definer set search_path = public as $$
  select (now() at time zone public.user_tz(uid))::date;
$$;

-- Запланирована ли привычка на день d (для daily / weekdays).
-- times_per_week не привязана к конкретному дню → false.
create or replace function public.is_scheduled(h public.habits, d date) returns boolean
language sql immutable as $$
  select d >= h.start_date
     and (h.archived_at is null or d < h.archived_at)
     and not (h.pause_from is not null and d >= h.pause_from and d <= coalesce(h.pause_to, 'infinity'::date))
     and case h.schedule_type
           when 'daily' then true
           when 'weekdays' then extract(isodow from d)::smallint = any (h.weekdays)
           else false
         end;
$$;

create or replace function public.is_paused(h public.habits, d date) returns boolean
language sql immutable as $$
  select h.pause_from is not null and d >= h.pause_from and d <= coalesce(h.pause_to, 'infinity'::date);
$$;

-- =====================================================================
-- RLS
-- =====================================================================
alter table public.profiles    enable row level security;
alter table public.settings    enable row level security;
alter table public.invites     enable row level security;
alter table public.invite_uses enable row level security;
alter table public.habits      enable row level security;
alter table public.habit_logs  enable row level security;

-- profiles: своя строка (публичные поля других — через view public_profiles)
create policy profiles_select on public.profiles for select to authenticated
  using (user_id = auth.uid() or public.is_admin());
create policy profiles_update on public.profiles for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy profiles_admin_update on public.profiles for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- Колонки role, xp_total, level, blocked меняет только сервер / админ-функции
revoke insert, update, delete on public.profiles from anon, authenticated;
grant select on public.profiles to authenticated;
grant update (nickname, avatar, theme, show_in_leaderboard) on public.profiles to authenticated;

create policy settings_all on public.settings for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
revoke all on public.settings from anon;
grant select, update on public.settings to authenticated;

-- invites: только админ
create policy invites_admin on public.invites for all to authenticated
  using (public.is_admin()) with check (public.is_admin());
revoke all on public.invites from anon;
create policy invite_uses_admin on public.invite_uses for select to authenticated
  using (public.is_admin());
revoke all on public.invite_uses from anon;

-- habits: только свои
create policy habits_all on public.habits for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
revoke all on public.habits from anon;
-- Физическое удаление запрещено (только архивация), чтобы не терять историю
revoke delete on public.habits from authenticated;

-- habit_logs: только свои и только для своих привычек
create policy logs_select on public.habit_logs for select to authenticated
  using (user_id = auth.uid());
create policy logs_insert on public.habit_logs for insert to authenticated
  with check (user_id = auth.uid()
    and exists (select 1 from public.habits h where h.id = habit_id and h.user_id = auth.uid()));
create policy logs_update on public.habit_logs for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid()
    and exists (select 1 from public.habits h where h.id = habit_id and h.user_id = auth.uid()));
create policy logs_delete on public.habit_logs for delete to authenticated
  using (user_id = auth.uid());
revoke all on public.habit_logs from anon;

-- Отметки в будущее запрещены; updated_at
create or replace function public.habit_logs_guard() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.date > public.user_today(new.user_id) then
    raise exception 'Нельзя отмечать будущие дни';
  end if;
  if tg_op = 'UPDATE' and (new.habit_id <> old.habit_id or new.date <> old.date or new.user_id <> old.user_id) then
    raise exception 'Нельзя менять привычку или дату отметки';
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger habit_logs_guard before insert or update on public.habit_logs
  for each row execute function public.habit_logs_guard();
