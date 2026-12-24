-- 2.7.0: удалённое сообщение исчезает у всех, а админ видит его текст с пометкой.
-- В chat_messages, как и раньше, остаётся строка с '·' и deleted_at: по ней приложения участников
-- в реальном времени убирают сообщение. Сам текст лежит отдельно, читать его может только админ.
create table public.chat_deleted (
  message_id bigint primary key references public.chat_messages(id) on delete cascade,
  text text not null,
  deleted_by uuid references auth.users(id) on delete set null,
  deleted_at timestamptz not null default now()
);
alter table public.chat_deleted enable row level security;
create policy chat_deleted_select on public.chat_deleted for select to authenticated
  using ((select public.is_admin()));
revoke all on public.chat_deleted from anon, authenticated;
grant select on public.chat_deleted to authenticated;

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
    -- текст остаётся только для админа
    insert into chat_deleted (message_id, text, deleted_by) values (old.id, old.text, auth.uid())
      on conflict (message_id) do nothing;
    new.text := '·';
  end if;
  new.user_id := old.user_id; new.kind := old.kind; new.created_at := old.created_at;
  new.reply_to := old.reply_to;
  return new;
end $$;
