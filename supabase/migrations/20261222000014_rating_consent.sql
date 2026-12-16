-- Участие в рейтинге (вариант А):
--  * в форме регистрации галочка «Показывать меня в рейтинге» (по умолчанию стоит) —
--    handle_new_user берёт её из raw_user_meta_data.show_in_leaderboard;
--  * settings.rating_asked — человек уже решил (при регистрации или в разовой карточке на «Сегодня»).
--    Тем, кто ещё не участвует и не решал, приложение один раз предложит участвовать.

alter table public.settings add column rating_asked boolean not null default false;
update public.settings s set rating_asked = true
  from public.profiles p where p.user_id = s.user_id and p.show_in_leaderboard;

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_code text := upper(trim(coalesce(new.raw_user_meta_data ->> 'invite_code', '')));
  nick text := trim(coalesce(new.raw_user_meta_data ->> 'nickname', ''));
  tz text := coalesce(nullif(new.raw_user_meta_data ->> 'timezone', ''), 'Asia/Bangkok');
  -- галочка «Показывать меня в рейтинге» в форме регистрации (нет галочки — не участвует)
  asked boolean := new.raw_user_meta_data ? 'show_in_leaderboard';
  rating boolean := coalesce(new.raw_user_meta_data ->> 'show_in_leaderboard', '') = 'true';
  first_user boolean;
  inv invites;
begin
  perform pg_advisory_xact_lock(42001);
  -- первым считается только самый первый аккаунт вообще (защита из аудита безопасности 1.9.0)
  first_user := not exists (select 1 from auth.users u where u.id <> new.id);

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
  values (new.id, nick, case when first_user then 'admin' else 'member' end, first_user or rating);
  insert into settings (user_id, timezone, rating_asked) values (new.id, tz, first_user or asked);

  if first_user then
    perform public.seed_owner_habits(new.id);
  end if;
  return new;
end $$;
