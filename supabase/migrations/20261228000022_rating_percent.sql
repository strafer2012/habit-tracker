-- 2.10.0: вкладка рейтинга «% плана» — сделано от запланированного.
--  * Правила те же, что у rank_streak: только отметки вовремя; день до появления привычки не в счёт.
--  * Сегодня не считается, пока день не закончился. Равный процент — выше тот, у кого больше отметок.
--  * «N раз в неделю» не привязана к дням и не участвует (как и в идеальных днях).

create function public.plan_stats(uid uuid, days integer, out planned integer, out done integer)
language sql stable security definer set search_path = public as $$
  with me as (select public.user_today(uid) as today, public.user_tz(uid) as tz),
  hs as (
    select h, (h.created_at at time zone me.tz)::date as born,
           greatest(h.start_date, me.today - days) as from_d,
           least(me.today - 1, coalesce(h.end_date, me.today), coalesce(h.archived_at - 1, me.today)) as to_d
    from habits h, me where h.user_id = uid and h.schedule_type <> 'times_per_week'
  )
  select count(*)::integer, count(l.habit_id)::integer
  from hs cross join lateral generate_series(hs.from_d, hs.to_d, interval '1 day') g(d)
  left join habit_logs l on l.habit_id = (hs.h).id and l.date = g.d::date and l.done and l.on_time
  where public.is_scheduled(hs.h, g.d::date) and (hs.born <= g.d::date or l.habit_id is not null);
$$;
revoke execute on function public.plan_stats(uuid, integer) from public, anon, authenticated;

drop function public.leaderboard(text, text, integer);
create function public.leaderboard(period text DEFAULT 'week'::text, metric text DEFAULT 'xp'::text, max_rows integer DEFAULT 50)
 RETURNS TABLE(rank integer, user_id uuid, nickname text, avatar_v text, level integer, value integer, is_me boolean,
               today_done integer, today_planned integer,
               plan_done integer, plan_total integer)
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
        else null end as from_d,
      -- % плана: скользящие 7 / 30 дней до вчера, чтобы в понедельник и первого числа вкладка не была пустой
      case period when 'week' then 7 when 'month' then 30 else 730 end as plan_days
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
        when 'current' then coalesce(s.rank_current, 0)
        when 'best'    then coalesce(s.rank_best, 0)
        -- 99,6% не показываем как 100%
        when 'percent' then case when pl.planned > 0 then floor(100.0 * pl.done / pl.planned) else -1 end
        else 0 end)::integer as v,
      coalesce(pl.done, 0) as pdone, coalesce(pl.planned, 0) as pplan
    from members m left join user_stats s on s.user_id = m.user_id
    left join lateral public.plan_stats(m.user_id, m.plan_days) pl on metric = 'percent'
  ),
  ranked as (
    select v.*, rank() over (order by v.v desc, v.pdone desc)::integer as rk,
           row_number() over (order by v.v desc, v.pdone desc, v.nickname) as rn
    from vals v
    where v.v >= 0 or v.user_id = me -- без плана за период сравнивать нечего
  )
  select r.rk, r.user_id, r.nickname, r.avatar, r.level, r.v, r.user_id = me,
         coalesce(t.done, 0)::integer, coalesce(t.planned, 0)::integer, r.pdone::integer, r.pplan::integer
  from ranked r
  left join lateral public.day_summary(r.user_id, public.user_today(r.user_id), public.user_today(r.user_id)) t on true
  where r.rn <= max_rows or r.user_id = me
  order by r.rn;
end $function$;
revoke execute on function public.leaderboard(text, text, integer) from public, anon;
grant execute on function public.leaderboard(text, text, integer) to authenticated;

-- Участникам стало видно больше, чем при согласии, — разовое уведомление
insert into public.user_notifications (user_id, kind, text)
select p.user_id, 'info', 'Новая вкладка в рейтинге: «% плана». Видно, сколько сделано от запланированного, например «94% · 169 из 180». '
  || 'Только числа, названия скрыты. Не хочешь — выключи «Участвовать в рейтинге» в Настройках.'
from public.profiles p where p.show_in_leaderboard and not p.blocked;
