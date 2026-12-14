-- =====================================================================
-- 004 onboarding: регистрация только по приглашению, первый — админ,
-- личный набор привычек Александра (раздел 8 ТЗ) — только первому.
-- =====================================================================

-- Проверка кода до регистрации (доступна анонимно, ничего не раскрывает)
create or replace function public.check_invite(code text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from invites i where i.code = upper(trim(check_invite.code))
                 and i.used_count < i.max_uses and (i.expires_at is null or i.expires_at > now()))
      or not exists (select 1 from profiles);
$$;
grant execute on function public.check_invite(text) to anon, authenticated;

create or replace function public.nickname_free(nick text) returns boolean
language sql stable security definer set search_path = public as $$
  select not exists (select 1 from profiles where lower(nickname) = lower(trim(nick)));
$$;
grant execute on function public.nickname_free(text) to anon, authenticated;

create or replace function public.seed_owner_habits(uid uuid) returns void
language plpgsql security definer set search_path = public as $$
declare
  items text[][] := array[
    ['Дыхательная практика','Тело'], ['Йога','Тело'], ['Ягодичный мост','Тело'],
    ['Отжимания вперемешку с позой собаки','Тело'], ['Приседания','Тело'],
    ['Упражнения на пресс','Тело'], ['Вынос ноги под собой','Тело'], ['Плавание','Тело'],
    ['Загорание','Тело'], ['Свешивание ноги во время загорания','Тело'], ['Лежание на мячике','Тело'],
    ['Чтение','Голова'], ['Английский с репетитором','Голова'], ['Английский в Duolingo','Голова'],
    ['Пост в Telegram','Блог'], ['Кружок в Telegram','Блог'], ['Длинный YouTube','Блог'],
    ['Рилсы (минимум 2 в день)','Блог']];
  done_idx integer[] := array[1,2,3,4,5,6,7,8,9,11,12,13,14,16];
  start_d date;
  seed_d date := least('2026-12-14'::date, public.user_today(uid));
  hid uuid;
begin
  start_d := seed_d;
  for i in 1..array_length(items, 1) loop
    insert into habits (user_id, title, category, schedule_type, start_date, sort_order)
    values (uid, items[i][1], items[i][2], 'daily', start_d, i * 10)
    returning id into hid;
    if i = any(done_idx) then
      insert into habit_logs (user_id, habit_id, date, done) values (uid, hid, seed_d, true);
    end if;
  end loop;
  insert into habits (user_id, title, category, schedule_type, weekdays, start_date, sort_order) values
    (uid, 'Прогулка по набережной', 'Тело', 'weekdays', '{1,3,5}', start_d, 190),
    (uid, 'Бокс', 'Тело', 'weekdays', '{6}', start_d, 200);
end $$;
revoke execute on function public.seed_owner_habits(uuid) from public, anon, authenticated;

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_code text := upper(trim(coalesce(new.raw_user_meta_data ->> 'invite_code', '')));
  nick text := trim(coalesce(new.raw_user_meta_data ->> 'nickname', ''));
  tz text := coalesce(nullif(new.raw_user_meta_data ->> 'timezone', ''), 'Asia/Bangkok');
  first_user boolean;
  inv invites;
begin
  perform pg_advisory_xact_lock(42001);
  first_user := not exists (select 1 from profiles);

  if not first_user then
    select * into inv from invites where invites.code = v_code for update;
    if inv.code is null or inv.used_count >= inv.max_uses
       or (inv.expires_at is not null and inv.expires_at <= now()) then
      raise exception 'Регистрация только по действующему коду приглашения';
    end if;
    update invites set used_count = used_count + 1 where invites.code = inv.code;
    insert into invite_uses (code, user_id) values (inv.code, new.id);
  end if;

  if char_length(nick) < 2 then
    nick := split_part(new.email, '@', 1);
  end if;
  nick := left(nick, 24);
  if exists (select 1 from profiles where lower(nickname) = lower(nick)) then
    if new.raw_user_meta_data ? 'nickname' then
      raise exception 'Ник уже занят';
    end if;
    nick := left(nick, 19) || '_' || substr(md5(new.id::text), 1, 4);
  end if;

  begin
    perform now() at time zone tz;
  exception when others then
    tz := 'Asia/Bangkok';
  end;

  insert into profiles (user_id, nickname, role, show_in_leaderboard)
  values (new.id, nick, case when first_user then 'admin' else 'member' end, first_user);
  insert into settings (user_id, timezone) values (new.id, tz);

  if first_user then
    perform public.seed_owner_habits(new.id);
  end if;
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();
