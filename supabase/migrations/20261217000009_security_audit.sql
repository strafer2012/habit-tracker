-- Аудит безопасности и трафика (декабрь 2026).
--
-- 1. КРИТИЧНО: view public_profiles принадлежит postgres и автообновляемый, а у роли
--    authenticated оставались права INSERT/UPDATE/DELETE по умолчанию. Через него любой
--    участник мог переименовать, удалить или «переписать на себя» чужой профиль (в т.ч.
--    админский) в обход RLS. Оставляем только чтение.
-- 2. Регистрация «первого пользователя без кода» (он же админ) срабатывала, если таблица
--    profiles пуста — после удаления профилей это давало вход без приглашения и роль админа.
--    Теперь «первый» — только если в auth.users вообще нет других пользователей.
-- 3. Гигиена прав: anon не получает ничего, кроме двух функций для регистрации;
--    TRUNCATE/TRIGGER/REFERENCES ни у кого; то же по умолчанию для будущих объектов.
-- 4. Пределы против засорения базы: заметки до 500 символов, не больше 100 привычек,
--    аватар — эмодзи или картинка data:image.
-- 5. Трафик: рейтинг и профили отдают «версию» аватара (8 символов), а сами картинки
--    клиент берёт только при её смене и хранит у себя.

-- ---------- 1. public_profiles: только чтение, плюс версия аватара ----------
create or replace view public.public_profiles
with (security_barrier = true) as
  select user_id, nickname, avatar,
    case when show_in_leaderboard then level else null::integer end as level,
    left(md5(avatar), 8) as avatar_v
  from public.profiles p
  where auth.uid() is not null;

revoke all on public.public_profiles from public, anon, authenticated;
grant select on public.public_profiles to authenticated;

-- ---------- 3. гигиена прав ----------
do $$
declare t record;
begin
  for t in select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'public' and c.relkind in ('r', 'v', 'm', 'p') loop
    execute format('revoke all on public.%I from anon', t.relname);
    execute format('revoke truncate, trigger, references on public.%I from authenticated', t.relname);
  end loop;
end $$;
revoke all on all sequences in schema public from anon;

-- функции: всё, что было доступно authenticated, остаётся ему; anon и public — нет
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig, has_function_privilege('authenticated', p.oid, 'execute') as auth_ok
           from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.prokind = 'f' loop
    if f.auth_ok then execute format('grant execute on function %s to authenticated', f.sig); end if;
    execute format('revoke execute on function %s from public, anon', f.sig);
  end loop;
end $$;
grant execute on function public.check_invite(text) to anon;
grant execute on function public.nickname_free(text) to anon;

-- будущие таблицы и функции — без прав для anon и без «опасных» прав для authenticated
alter default privileges for role postgres in schema public revoke all on tables from anon;
alter default privileges for role postgres in schema public revoke truncate, trigger, references on tables from authenticated;
alter default privileges for role postgres in schema public revoke all on sequences from anon;
alter default privileges for role postgres in schema public revoke execute on functions from anon;
alter default privileges for role postgres revoke execute on functions from public;

-- ---------- 2. «первый пользователь» — только в пустой базе ----------
create or replace function public.check_invite(code text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from invites i where i.code = upper(trim(check_invite.code))
                 and i.used_count < i.max_uses and (i.expires_at is null or i.expires_at > now()))
      or not exists (select 1 from auth.users);
$$;

do $$
declare src text;
begin
  select pg_get_functiondef('public.handle_new_user'::regproc) into src;
  if position('first_user := not exists (select 1 from profiles);' in src) = 0 then
    raise exception 'handle_new_user: не найдено место для правки';
  end if;
  execute replace(src, 'first_user := not exists (select 1 from profiles);',
    'first_user := not exists (select 1 from auth.users u where u.id <> new.id);');
end $$;

-- ---------- 4. пределы ----------
update public.habits set note = left(note, 500) where char_length(note) > 500;
update public.habit_logs set note = left(note, 500) where char_length(note) > 500;
alter table public.habits add constraint habits_note_len check (note is null or char_length(note) <= 500);
alter table public.habit_logs add constraint habit_logs_note_len check (note is null or char_length(note) <= 500);

update public.profiles set avatar = null
  where avatar is not null and char_length(avatar) > 16 and avatar !~ '^data:image/(webp|jpeg|png);base64,';
alter table public.profiles add constraint avatar_format check (
  avatar is null or char_length(avatar) <= 16 or avatar ~ '^data:image/(webp|jpeg|png);base64,');

create or replace function public.habits_limit()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from habits where user_id = new.user_id) >= 100 then
    raise exception 'Слишком много привычек: максимум 100';
  end if;
  return new;
end $$;
revoke execute on function public.habits_limit() from public, anon, authenticated;
create trigger habits_limit before insert on public.habits
  for each row execute function public.habits_limit();

-- ---------- 5. рейтинг без картинок: только версия аватара ----------
drop function public.leaderboard(text, text, integer);
create function public.leaderboard(period text DEFAULT 'week'::text, metric text DEFAULT 'xp'::text, max_rows integer DEFAULT 50)
 RETURNS TABLE(rank integer, user_id uuid, nickname text, avatar_v text, level integer, value integer, is_me boolean)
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
end $function$;
revoke execute on function public.leaderboard(text, text, integer) from public, anon;
grant execute on function public.leaderboard(text, text, integer) to authenticated;

-- ---------- служебные функции: только для внутренних вызовов ----------
-- Клиент их не вызывает; внутри security definer функций и триггеров они работают как раньше.
-- (user_tz/user_today раскрывали часовой пояс любого участника, chat_norm — лишняя нагрузка на CPU.)
revoke execute on function public.user_tz(uuid), public.user_today(uuid), public.cfg_int(text),
  public.is_blocked(), public.chat_norm(text, boolean), public.chat_has_link(text),
  public.level_floor(integer), public.level_for(integer), public.is_paused(public.habits, date),
  public.is_scheduled(public.habits, date),
  public.streak_calc(smallint[], boolean, boolean)
  from authenticated;
