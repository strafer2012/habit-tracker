-- Антифлуд и модерация чата: правила частоты (правятся админом), предупреждения, мут, теневой мут,
-- массовое удаление сообщений, журнал санкций.

-- ---------- правила чата ----------
create table public.chat_rules (
  key text primary key,
  value integer not null check (value >= 0),
  description text not null
);
alter table public.chat_rules enable row level security;
create policy chat_rules_select on public.chat_rules for select to authenticated using (true);
create policy chat_rules_admin on public.chat_rules for update to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
revoke all on public.chat_rules from anon, authenticated;
grant select on public.chat_rules to authenticated;
grant update (value) on public.chat_rules to authenticated;

insert into public.chat_rules (key, value, description) values
  ('min_interval_sec', 5, 'Пауза между сообщениями одного человека, секунд'),
  ('max_per_minute', 8, 'Сколько сообщений можно отправить за минуту'),
  ('duplicate_window_sec', 120, 'Одинаковое сообщение нельзя повторить в течение, секунд');

create or replace function public.chat_rule(k text, dflt integer) returns integer
language sql stable security definer set search_path = public as $$
  select coalesce((select value from chat_rules where key = k), dflt);
$$;
revoke execute on function public.chat_rule(text, integer) from public, anon, authenticated;

-- ---------- санкции ----------
create table public.chat_sanctions (
  id bigserial primary key,
  user_id uuid not null references public.profiles(user_id) on delete cascade,
  kind text not null check (kind in ('warn', 'mute', 'shadow')),
  reason text check (char_length(reason) <= 300),
  until timestamptz,                -- null = бессрочно (для warn не используется)
  created_by uuid references public.profiles(user_id) on delete set null,
  created_at timestamptz not null default now(),
  revoked_at timestamptz,           -- снято админом
  seen_at timestamptz               -- участник прочитал предупреждение
);
create index chat_sanctions_user_idx on public.chat_sanctions (user_id, created_at desc);
alter table public.chat_sanctions enable row level security;
-- только через функции ниже
revoke all on public.chat_sanctions from anon, authenticated;

create or replace function public.active_sanction(uid uuid, k text) returns public.chat_sanctions
language sql stable security definer set search_path = public as $$
  select * from chat_sanctions s
  where s.user_id = uid and s.kind = k and s.revoked_at is null and (s.until is null or s.until > now())
  order by s.created_at desc limit 1;
$$;
revoke execute on function public.active_sanction(uuid, text) from public, anon, authenticated;

create or replace function public.chat_muted(uid uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select blocked from profiles where user_id = uid), false)
      or (public.active_sanction(uid, 'mute')).id is not null;
$$;
revoke execute on function public.chat_muted(uuid) from public, anon, authenticated;
-- для RLS-политик: только про себя
create or replace function public.me_chat_muted() returns boolean
language sql stable security definer set search_path = public as $$
  select public.chat_muted(auth.uid());
$$;
grant execute on function public.me_chat_muted() to authenticated;

-- Мой статус в чате (для баннера и кулдауна в интерфейсе). Теневой мут участнику не сообщается.
create or replace function public.chat_my_status()
returns table (muted boolean, muted_until timestamptz, mute_reason text,
               warn_id bigint, warn_reason text, warn_at timestamptz, min_interval_sec integer)
language plpgsql stable security definer set search_path = public as $$
declare m chat_sanctions; w chat_sanctions;
begin
  m := public.active_sanction(auth.uid(), 'mute');
  select * into w from chat_sanctions
    where user_id = auth.uid() and kind = 'warn' and revoked_at is null and seen_at is null
    order by created_at desc limit 1;
  return query select
    public.chat_muted(auth.uid()), m.until, m.reason, w.id, w.reason, w.created_at,
    case when public.is_admin() then 0 else public.chat_rule('min_interval_sec', 5) end;
end $$;
grant execute on function public.chat_my_status() to authenticated;

create or replace function public.chat_ack_warning(wid bigint) returns void
language sql security definer set search_path = public as $$
  update chat_sanctions set seen_at = now()
  where id = wid and user_id = auth.uid() and kind = 'warn' and seen_at is null;
$$;
grant execute on function public.chat_ack_warning(bigint) to authenticated;

-- ---------- админ ----------
-- minutes: null — бессрочно; для warn игнорируется
create or replace function public.admin_chat_sanction(uid uuid, k text, minutes integer, why text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Только для админа'; end if;
  if uid = auth.uid() then raise exception 'Нельзя применить к себе'; end if;
  if exists (select 1 from profiles where user_id = uid and role = 'admin') then
    raise exception 'Нельзя применить к админу';
  end if;
  if k not in ('warn', 'mute', 'shadow') then raise exception 'Неизвестная санкция'; end if;
  if k <> 'warn' then   -- новая заменяет действующую того же вида
    update chat_sanctions set revoked_at = now()
    where user_id = uid and kind = k and revoked_at is null and (until is null or until > now());
  end if;
  insert into chat_sanctions (user_id, kind, reason, until, created_by)
  values (uid, k, nullif(btrim(why), ''),
          case when k = 'warn' or minutes is null then null else now() + make_interval(mins => minutes) end,
          auth.uid());
end $$;
grant execute on function public.admin_chat_sanction(uuid, text, integer, text) to authenticated;

create or replace function public.admin_chat_lift(uid uuid, k text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Только для админа'; end if;
  update chat_sanctions set revoked_at = now()
  where user_id = uid and kind = k and revoked_at is null and (until is null or until > now() or k = 'warn');
  if k = 'mute' then update profiles set blocked = false where user_id = uid; end if;
end $$;
grant execute on function public.admin_chat_lift(uuid, text) to authenticated;

-- Удалить сообщения участника за последние N часов (null — все)
create or replace function public.admin_chat_purge(uid uuid, hours integer) returns integer
language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  if not public.is_admin() then raise exception 'Только для админа'; end if;
  update chat_messages set deleted_at = now()
  where user_id = uid and kind = 'user' and deleted_at is null
    and (hours is null or created_at > now() - make_interval(hours => hours));
  get diagnostics n = row_count;
  return n;
end $$;
grant execute on function public.admin_chat_purge(uuid, integer) to authenticated;

-- Статус всех участников для админки
create or replace function public.admin_chat_status()
returns table (user_id uuid, muted_until timestamptz, muted_forever boolean, mute_reason text,
               shadow_until timestamptz, shadow_forever boolean, warnings integer,
               messages_24h integer, hidden_24h integer)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Только для админа'; end if;
  return query
  select p.user_id,
         (public.active_sanction(p.user_id, 'mute')).until,
         p.blocked or ((public.active_sanction(p.user_id, 'mute')).id is not null and (public.active_sanction(p.user_id, 'mute')).until is null),
         (public.active_sanction(p.user_id, 'mute')).reason,
         (public.active_sanction(p.user_id, 'shadow')).until,
         (public.active_sanction(p.user_id, 'shadow')).id is not null and (public.active_sanction(p.user_id, 'shadow')).until is null,
         (select count(*)::integer from chat_sanctions s where s.user_id = p.user_id and s.kind = 'warn' and s.revoked_at is null),
         (select count(*)::integer from chat_messages m where m.user_id = p.user_id and m.kind = 'user' and m.created_at > now() - interval '24 hours'),
         (select count(*)::integer from chat_messages m where m.user_id = p.user_id and m.hidden_reason is not null and m.created_at > now() - interval '24 hours')
  from profiles p;
end $$;
grant execute on function public.admin_chat_status() to authenticated;

create or replace function public.admin_chat_history(uid uuid)
returns table (id bigint, kind text, reason text, until timestamptz, created_at timestamptz,
               revoked_at timestamptz, seen_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Только для админа'; end if;
  return query select s.id, s.kind, s.reason, s.until, s.created_at, s.revoked_at, s.seen_at
    from chat_sanctions s where s.user_id = uid order by s.created_at desc limit 20;
end $$;
grant execute on function public.admin_chat_history(uuid) to authenticated;

-- ---------- антифлуд и мут при отправке ----------
create or replace function public.chat_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  m chat_sanctions;
  last_at timestamptz;
  gap integer;
  wait integer;
begin
  if tg_op = 'INSERT' then
    if new.kind = 'user' then
      if public.chat_muted(new.user_id) then
        m := public.active_sanction(new.user_id, 'mute');
        raise exception '%', case
          when m.until is not null then 'Админ ограничил тебе чат до ' || to_char(m.until at time zone public.user_tz(new.user_id), 'DD.MM HH24:MI')
          else 'Админ отключил тебе возможность писать в чат' end
          || coalesce('. Причина: ' || m.reason, '') using errcode = 'P0001';
      end if;
      if not public.is_admin() then
        select max(created_at) into last_at from chat_messages where user_id = new.user_id and kind = 'user';
        gap := public.chat_rule('min_interval_sec', 5);
        if last_at is not null and last_at > now() - make_interval(secs => gap) then
          wait := greatest(1, ceil(extract(epoch from last_at + make_interval(secs => gap) - now()))::integer);
          raise exception 'Не так быстро: следующее сообщение через % сек.', wait using errcode = 'P0001';
        end if;
        if (select count(*) from chat_messages
            where user_id = new.user_id and kind = 'user' and created_at > now() - interval '1 minute')
           >= public.chat_rule('max_per_minute', 8) then
          raise exception 'Слишком много сообщений подряд. Подожди минуту.' using errcode = 'P0001';
        end if;
        if exists (select 1 from chat_messages
                   where user_id = new.user_id and kind = 'user' and deleted_at is null
                     and created_at > now() - make_interval(secs => public.chat_rule('duplicate_window_sec', 120))
                     and lower(btrim(text)) = lower(btrim(new.text))) then
          raise exception 'Такое сообщение уже отправлено.' using errcode = 'P0001';
        end if;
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
    if public.chat_muted(old.user_id) then
      raise exception 'Сейчас тебе нельзя писать в чат' using errcode = 'P0001';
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

-- Реакции: замьюченный тоже не ставит
alter policy reactions_insert on public.chat_reactions
  with check (user_id = (select auth.uid()) and not (select public.me_chat_muted()) and (select public.flag_on('chat')));
alter policy chat_insert on public.chat_messages
  with check (user_id = (select auth.uid()) and kind = 'user'
    and not (select public.me_chat_muted()) and (select public.flag_on('chat')));

-- ---------- теневой мут: сообщения видит только автор (и админ) ----------
alter table public.chat_messages drop constraint chat_messages_hidden_reason_check;
alter table public.chat_messages add constraint chat_messages_hidden_reason_check
  check (hidden_reason in ('mat', 'link', 'shadow'));

create or replace function public.chat_filter() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  author_admin boolean;
  nick text;
begin
  if new.kind <> 'user' then new.hidden_reason := null; return new; end if;
  if tg_op = 'UPDATE' and new.text is not distinct from old.text then
    new.hidden_reason := old.hidden_reason;   -- клиент не может менять поле сам
    return new;
  end if;
  author_admin := exists (select 1 from profiles where user_id = new.user_id and role = 'admin');
  new.hidden_reason := case
    when not author_admin and (public.active_sanction(new.user_id, 'shadow')).id is not null then 'shadow'
    when public.chat_is_profane(new.text) then 'mat'
    when not author_admin and public.chat_has_link(new.text) then 'link'
  end;
  if new.hidden_reason in ('mat', 'link') and (tg_op = 'INSERT' or old.hidden_reason is null) then
    select nickname into nick from profiles where user_id = new.user_id;
    insert into admin_notifications (kind, text, user_id)
    values ('chat_hidden',
            'Скрыто сообщение в чате (' || case new.hidden_reason when 'mat' then 'мат' else 'ссылка' end || ') от '
              || coalesce(nick, '?') || ': «' || left(new.text, 80) || case when length(new.text) > 80 then '…' else '' end || '»',
            new.user_id);
  end if;
  return new;
end $$;
