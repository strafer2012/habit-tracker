-- 2.4.0: в рейтинге виден прогресс за сегодня — «6 из 8».
--  * Только числа и только у тех, кто сам участвует в рейтинге (условие members не менялось).
--  * «Сегодня» — локальный день каждого участника; считаются те же привычки, что в «N из M» на экране «Сегодня».
--  * Тем, кто уже участвует, — разовое уведомление в колокольчик: видно стало больше, чем при согласии.

drop function public.leaderboard(text, text, integer);
create function public.leaderboard(period text DEFAULT 'week'::text, metric text DEFAULT 'xp'::text, max_rows integer DEFAULT 50)
 RETURNS TABLE(rank integer, user_id uuid, nickname text, avatar_v text, level integer, value integer, is_me boolean,
               today_done integer, today_planned integer)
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
  select r.rk, r.user_id, r.nickname, r.avatar, r.level, r.v, r.user_id = me,
         coalesce(t.done, 0)::integer, coalesce(t.planned, 0)::integer
  from ranked r
  left join lateral public.day_summary(r.user_id, public.user_today(r.user_id), public.user_today(r.user_id)) t on true
  where r.rn <= max_rows or r.user_id = me
  order by r.rn;
end $function$;
revoke execute on function public.leaderboard(text, text, integer) from public, anon;
grant execute on function public.leaderboard(text, text, integer) to authenticated;

alter table public.user_notifications drop constraint user_notifications_kind_check;
alter table public.user_notifications add constraint user_notifications_kind_check
  check (kind in ('habit_copied', 'chat_reply', 'info'));
insert into public.user_notifications (user_id, kind, text)
select p.user_id, 'info', 'Новое в рейтинге: участники видят, сколько привычек сделано за сегодня, например «6 из 8». '
  || 'Только числа, названия скрыты. Не хочешь — выключи «Участвовать в рейтинге» в Настройках.'
from public.profiles p where p.show_in_leaderboard and not p.blocked;
