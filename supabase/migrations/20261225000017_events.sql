-- 2.3.0: события раз в год — дни рождения, годовщины и другие даты.
--  * Это не привычки: отмечать не нужно, на очки, серии и «идеальный день» не влияют.
--  * year — год рождения/свадьбы, необязателен: по нему считается, сколько лет.
--  * 29 февраля в невисокосный год — 28 февраля (зеркало: src/lib/events.ts).
--  * remind_at — время пуша в сам день (null — без пушей), remind_before — ещё и заранее за 1 / 3 / 7 дней.

create table public.events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references public.profiles(user_id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 60),
  kind text not null default 'other' check (kind in ('birthday', 'anniversary', 'other')),
  month smallint not null check (month between 1 and 12),
  day smallint not null,
  year smallint check (year between 1900 and 2100),
  remind_at time default '10:00',
  remind_before smallint check (remind_before in (1, 3, 7)),
  created_at timestamptz not null default now(),
  constraint day_valid check (day between 1 and case when month = 2 then 29 when month in (4, 6, 9, 11) then 30 else 31 end)
);
create index events_user_idx on public.events (user_id);
alter table public.events enable row level security;
create policy events_own on public.events for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
revoke all on public.events from anon, authenticated;
grant select, delete on public.events to authenticated;
grant insert (title, kind, month, day, year, remind_at, remind_before),
      update (title, kind, month, day, year, remind_at, remind_before) on public.events to authenticated;

create or replace function public.events_limit() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from events where user_id = new.user_id) >= 200 then
    raise exception 'Слишком много событий: максимум 200';
  end if;
  return new;
end $$;
revoke execute on function public.events_limit() from public, anon, authenticated;
create trigger events_limit before insert on public.events
  for each row execute function public.events_limit();

-- Приходится ли событие (месяц, день) на дату d
create or replace function public.event_on(p_month smallint, p_day smallint, d date) returns boolean
language sql immutable as $$
  select extract(month from d) = p_month and extract(day from d) = least(p_day,
    extract(day from (date_trunc('month', d) + interval '1 month - 1 day'))::int);
$$;
revoke execute on function public.event_on(smallint, smallint, date) from public, anon, authenticated;

-- ---------------- пуши ----------------
alter table public.push_sent add column event_id uuid references public.events(id) on delete cascade;
alter table public.push_sent drop constraint push_sent_kind_check;
alter table public.push_sent add constraint push_sent_kind_check
  check (kind in ('habit', 'summary', 'advance', 'event', 'event_advance'));
drop index public.push_sent_once;
create unique index push_sent_once on public.push_sent
  (user_id, kind, coalesce(habit_id, event_id, '00000000-0000-0000-0000-000000000000'::uuid), date);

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
  ev record;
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

    -- события (дни рождения, годовщины): в сам день и заранее
    for ev in
      select e.id, e.kind, e.title, e.month, e.day, e.remind_before, k.k,
             extract(year from k.d)::integer - e.year as years
        from events e
        cross join lateral (values ('event', ld), ('event_advance', ld + e.remind_before)) k(k, d)
       where e.user_id = u.uid and public.push_window(lnow, e.remind_at)
         and k.d is not null and public.event_on(e.month, e.day, k.d)
         and not exists (select 1 from push_sent r where r.user_id = u.uid and r.kind = k.k
                         and r.event_id = e.id and r.date = ld)
       order by k.k, e.title
    loop
      if p_commit then
        insert into push_sent (user_id, kind, event_id, date) values (u.uid, ev.k, ev.id, ld) on conflict do nothing;
      end if;
      user_id := u.uid;
      payload := jsonb_build_object(
        'title', case when ev.k = 'event' then
            case ev.kind when 'birthday' then '🎂' when 'anniversary' then '💍' else '📌' end || ' Сегодня: '
          else '📅 ' || case ev.remind_before when 1 then 'Завтра' when 3 then 'Через 3 дня' else 'Через неделю' end || ': '
          end || ev.title,
        'body', case when ev.years > 0 then
            case when ev.kind <> 'birthday' then '' when ev.k = 'event' then 'Исполняется ' else 'Исполнится ' end
            || ev.years || ' ' || case
              when ev.years % 100 between 11 and 14 then 'лет'
              when ev.years % 10 = 1 then 'год'
              when ev.years % 10 between 2 and 4 then 'года' else 'лет' end
          when ev.k = 'event_advance' then 'Напоминаю заранее, чтобы ничего не забыть'
          when ev.kind = 'birthday' then 'Не забудь поздравить' else 'Хорошего дня!' end,
        'tag', ev.k || '-' || ev.id || '-' || ld, 'url', '#/today');
      return next;
    end loop;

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
