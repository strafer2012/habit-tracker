-- 2.9.0: «Заполнить прошлое» — отметить разом все дни привычки с выбранной даты.
--  * Только добавляет отметки и только за дни старше backfill_days: ни очков, ни рейтинга, ни рубежей они не дают
--    (on_time = false, см. 20261228000020). Свежие дни отмечаются обычным способом.
--  * Пересчёт серий — один раз на всю пачку, а не на каждую строку.

create or replace function public.habit_logs_xp() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if current_setting('opora.bulk_fill', true) = '1' then return new; end if; -- ставит только fill_past
  if tg_op = 'DELETE' then
    perform public.xp_recompute(old.user_id, old.date, old.habit_id);
    return old;
  end if;
  if tg_op = 'UPDATE' and new.done is not distinct from old.done then
    return new;
  end if;
  perform public.xp_recompute(new.user_id, new.date, new.habit_id);
  return new;
end $$;

create function public.fill_past(p_habit uuid, p_start date, p_days date[]) returns integer
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  today date;
  last_d date;
  h habits;
  n integer;
begin
  if uid is null then raise exception 'Нужно войти'; end if;
  select * into h from habits where id = p_habit and user_id = uid and archived_at is null for update;
  if h.id is null then raise exception 'Привычка не найдена'; end if;
  if h.schedule_type = 'times_per_week' then raise exception 'Для привычки «N раз в неделю» это не работает'; end if;
  today := public.user_today(uid);
  last_d := today - public.cfg_int('backfill_days') - 1;
  if p_start is null or p_start > last_d or p_start < today - 730 then
    raise exception 'Дата начала — не раньше чем два года назад и не позже %', to_char(last_d, 'DD.MM.YYYY');
  end if;
  if coalesce(cardinality(p_days), 0) not between 1 and 731 then raise exception 'Нет дней для отметки'; end if;

  if p_start < h.start_date then
    update habits set start_date = p_start where id = h.id returning * into h;
  end if;
  perform set_config('opora.bulk_fill', '1', true);
  insert into habit_logs (user_id, habit_id, date, done)
    select distinct uid, h.id, x.d, true from unnest(p_days) x(d)
     where x.d between p_start and last_d and public.is_scheduled(h, x.d)
  on conflict (habit_id, date) do update set done = true where not habit_logs.done;
  get diagnostics n = row_count;
  perform set_config('opora.bulk_fill', '', true);

  perform public.refresh_user_stats(uid);
  perform public.award_badges(uid);
  perform public.refresh_xp_total(uid);
  return n;
end $$;
revoke execute on function public.fill_past(uuid, date, date[]) from public, anon;
grant execute on function public.fill_past(uuid, date, date[]) to authenticated;
