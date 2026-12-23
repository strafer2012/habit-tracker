-- 2.2.0: уведомление, когда в чате ответили именно тебе.
--  * Запись в колокольчике (user_notifications, kind 'chat_reply') со ссылкой на сообщение.
--  * Пуш через push_outbox, если settings.chat_reply_push включён; не приходит, если чат открыт.
--  * Скрытые фильтром и теневым мутом ответы уведомлений не создают.
--  * Ответ удалили или его скрыл фильтр после правки — уведомление и неотправленный пуш исчезают.

alter table public.settings add column chat_reply_push boolean not null default true;

alter table public.user_notifications drop constraint user_notifications_kind_check;
alter table public.user_notifications add constraint user_notifications_kind_check check (kind in ('habit_copied', 'chat_reply'));
alter table public.user_notifications
  add column body text check (char_length(body) <= 200),
  add column message_id bigint references public.chat_messages(id) on delete cascade;
create unique index user_notifications_message_idx on public.user_notifications (message_id) where message_id is not null;

alter table public.push_outbox add column message_id bigint references public.chat_messages(id) on delete cascade;
create index push_outbox_message_idx on public.push_outbox (message_id) where message_id is not null;

create or replace function public.chat_reply_notify() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  target uuid;
  nick text;
  quote text := left(new.text, 160) || case when char_length(new.text) > 160 then '…' else '' end;
begin
  if new.kind <> 'user' or new.reply_to is null then return null; end if;

  if tg_op = 'UPDATE' then
    if new.deleted_at is not null or new.hidden_reason is not null then
      delete from user_notifications where message_id = new.id;
      delete from push_outbox where message_id = new.id;
    elsif new.text is distinct from old.text then
      update user_notifications set body = quote where message_id = new.id;
      update push_outbox set payload = payload || jsonb_build_object('body', quote) where message_id = new.id;
    end if;
    return null;
  end if;

  if new.hidden_reason is not null then return null; end if;
  select m.user_id into target from chat_messages m
   where m.id = new.reply_to and m.kind = 'user' and m.deleted_at is null;
  if target is null or target = new.user_id then return null; end if;
  select p.nickname into nick from profiles p where p.user_id = new.user_id;

  insert into user_notifications (user_id, kind, text, body, actor_id, message_id)
  values (target, 'chat_reply', nick || ' отвечает тебе в чате', quote, new.user_id, new.id);

  if exists (select 1 from settings s where s.user_id = target and s.chat_reply_push)
     and exists (select 1 from push_subscriptions s where s.user_id = target) then
    insert into push_outbox (user_id, message_id, payload) values (target, new.id, jsonb_build_object(
      'title', '↩ ' || nick || ' отвечает тебе', 'body', quote,
      'tag', 'reply-' || new.id, 'url', '#/chat/' || new.id));
  end if;
  return null;
end $$;
revoke execute on function public.chat_reply_notify() from public, anon, authenticated;
create trigger chat_reply_notify after insert or update on public.chat_messages
  for each row execute function public.chat_reply_notify();

-- Тестовое уведомление: ограничение «раз в 10 секунд» не должно срабатывать из-за ответов в чате
create or replace function public.push_test() returns integer
language plpgsql security definer set search_path = public as $$
declare me uuid := auth.uid();
begin
  if me is null then raise exception 'Нужно войти'; end if;
  if not exists (select 1 from push_outbox where user_id = me and message_id is null
                 and created_at > now() - interval '10 seconds') then
    insert into push_outbox (user_id, payload) values (me, jsonb_build_object(
      'title', '🔔 Напоминания работают',
      'body', 'Так будет выглядеть напоминание о привычке. Нажми, чтобы открыть трекер.',
      'tag', 'test'));
  end if;
  return (select count(*)::integer from push_subscriptions where user_id = me);
end $$;

create or replace function public.push_collect(p_commit boolean)
returns table (user_id uuid, payload jsonb)
language plpgsql security definer set search_path = public as $$
#variable_conflict use_column
declare
  u record;
  lnow timestamp;
  ld date;
  due uuid[];
  snz uuid[];
  ids uuid[];
  titles text[];
  tok uuid;
  planned integer;
  done_n integer;
  o record;
  adv_ids uuid[];
  adv_txt text[];
begin
  for u in
    select distinct s.user_id as uid, coalesce(st.timezone, 'Asia/Bangkok') as tz, st.summary_at
      from push_subscriptions s
      join profiles p on p.user_id = s.user_id and not p.blocked
      left join settings st on st.user_id = s.user_id
  loop
    lnow := now() at time zone u.tz;
    ld := lnow::date;

    -- привычки, у которых сейчас время напоминания
    select coalesce(array_agg(h.id), '{}') into due from habits h
     where h.user_id = u.uid and h.remind_at is not null and h.archived_at is null
       and public.push_window(lnow, h.remind_at)
       and not exists (select 1 from push_sent r where r.user_id = u.uid and r.kind = 'habit'
                       and r.habit_id = h.id and r.date = ld)
       and public.habit_pending(h, ld);
    -- отложенные «через час», если всё ещё не сделаны
    select coalesce(array_agg(distinct h.id), '{}') into snz from habits h
     where h.user_id = u.uid and h.archived_at is null
       and h.id in (select unnest(z.habit_ids) from push_snoozes z where z.user_id = u.uid and z.due_at <= now())
       and public.habit_pending(h, ld);
    ids := array(select distinct x from unnest(due || snz) x);

    if p_commit then
      insert into push_sent (user_id, kind, habit_id, date)
        select u.uid, 'habit', x, ld from unnest(due) x on conflict do nothing;
      delete from push_snoozes z where z.user_id = u.uid and z.due_at <= now();
    end if;

    if cardinality(ids) > 0 then
      select array_agg(h.title order by h.category, h.sort_order) into titles from habits h where h.id = any(ids);
      tok := null;
      if p_commit then
        insert into push_tokens (user_id, habit_ids, date) values (u.uid, ids, ld) returning token into tok;
      end if;
      user_id := u.uid;
      payload := case when cardinality(ids) = 1 then jsonb_build_object(
          'title', '⏰ ' || titles[1],
          'body', 'Ещё не отмечено сегодня. Отметь, чтобы не потерять серию 🔥',
          'actions', jsonb_build_array('done', 'snooze'))
        else jsonb_build_object(
          'title', '⏰ Осталось ' || cardinality(ids) || ' ' ||
                   case when cardinality(ids) % 10 between 2 and 4 and cardinality(ids) % 100 not between 12 and 14
                        then 'привычки' else 'привычек' end,
          'body', array_to_string(titles, ', '),
          'actions', jsonb_build_array('snooze'))
        end || jsonb_build_object('tag', 'remind-' || ld || '-' || extract(epoch from now())::bigint,
                                  'token', tok, 'url', '#/today');
      return next;
    end if;

    -- заранее: «через N дней» для привычек по числам месяца
    select coalesce(array_agg(h.id order by h.remind_before, h.category, h.sort_order), '{}'),
           coalesce(array_agg(case h.remind_before when 1 then 'завтра' when 3 then 'через 3 дня'
                                 else 'через неделю' end || ': ' || h.title
                              order by h.remind_before, h.category, h.sort_order), '{}')
      into adv_ids, adv_txt
      from habits h
     where h.user_id = u.uid and h.schedule_type = 'monthdays' and h.remind_before is not null
       and h.archived_at is null
       and public.push_window(lnow, coalesce(h.remind_at, time '10:00'))
       and not exists (select 1 from push_sent r where r.user_id = u.uid and r.kind = 'advance'
                       and r.habit_id = h.id and r.date = ld)
       and public.is_scheduled(h, ld + h.remind_before);
    if cardinality(adv_ids) > 0 then
      if p_commit then
        insert into push_sent (user_id, kind, habit_id, date)
          select u.uid, 'advance', x, ld from unnest(adv_ids) x on conflict do nothing;
      end if;
      user_id := u.uid;
      payload := case when cardinality(adv_ids) = 1 then jsonb_build_object(
          'title', '📅 ' || upper(left(adv_txt[1], 1)) || substr(adv_txt[1], 2),
          'body', 'Напоминаю заранее, чтобы ничего не забыть')
        else jsonb_build_object(
          'title', '📅 Скоро ' || cardinality(adv_ids) || ' ' ||
                   case when cardinality(adv_ids) % 10 between 2 and 4 and cardinality(adv_ids) % 100 not between 12 and 14
                        then 'дела' else 'дел' end,
          'body', array_to_string(adv_txt, '; '))
        end || jsonb_build_object('tag', 'advance-' || ld, 'url', '#/today');
      return next;
    end if;

    -- вечерняя сводка
    if public.push_window(lnow, u.summary_at)
       and not exists (select 1 from push_sent r where r.user_id = u.uid and r.kind = 'summary' and r.date = ld) then
      select count(*) filter (where public.is_scheduled(h, ld)),
             count(*) filter (where public.is_scheduled(h, ld)
                              and exists (select 1 from habit_logs l where l.habit_id = h.id and l.date = ld and l.done))
        into planned, done_n
        from habits h where h.user_id = u.uid and h.archived_at is null;
      select array_agg(h.title order by h.category, h.sort_order) into titles
        from habits h where h.user_id = u.uid and h.archived_at is null
         and h.schedule_type <> 'times_per_week' and public.habit_pending(h, ld);
      if p_commit then
        insert into push_sent (user_id, kind, date) values (u.uid, 'summary', ld) on conflict do nothing;
      end if;
      if cardinality(titles) > 0 then
        user_id := u.uid;
        payload := jsonb_build_object(
          'title', '🌙 Итог дня: ' || done_n || ' из ' || planned,
          'body', 'Осталось: ' || array_to_string(titles, ', '),
          'tag', 'summary-' || ld, 'url', '#/today');
        return next;
      end if;
    end if;

    -- разовые сообщения
    -- (ответ в чате: ждём 10 с и не шлём, если участник уже видел его в открытом чате)
    for o in select x.id, x.payload from push_outbox x where x.user_id = u.uid
               and (x.message_id is null or (x.created_at < now() - interval '10 seconds'
                 and not exists (select 1 from settings st where st.user_id = u.uid
                                 and st.chat_seen_at >= x.created_at - interval '5 seconds')))
             order by x.id loop
      user_id := u.uid;
      payload := jsonb_build_object('url', '#/settings') || o.payload;
      return next;
      if p_commit then delete from push_outbox where id = o.id; end if;
    end loop;
  end loop;

  if p_commit then
    delete from push_tokens where created_at < now() - interval '2 days';
    delete from push_sent where sent_at < now() - interval '3 days';
    delete from push_outbox where created_at < now() - interval '1 hour';
  end if;
end $$;
