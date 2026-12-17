-- 2.1.0: «👁 N» под сообщениями чата — сколько участников его видели; админу — кто именно.
-- chat_read_at ставится при регистрации (now()), поэтому по нему нельзя отличить «заходил в чат» от «ни разу не открывал».
-- Новая метка chat_seen_at ставится только когда участник реально открыл чат.
alter table public.settings add column chat_seen_at timestamptz;

-- Кто уже заходил в чат: chat_read_at сдвинулся позже регистрации
update public.settings s set chat_seen_at = s.chat_read_at
from public.profiles p
where p.user_id = s.user_id and s.chat_read_at > p.created_at + interval '1 minute';

-- Число просмотров для видимых всем сообщений (не автор; скрытые фильтром/теневым мутом видит только автор и админ — им 0)
create or replace function public.chat_views(p_ids bigint[])
returns table (id bigint, views integer)
language sql stable security definer set search_path = public as $$
  select m.id,
    case when m.hidden_reason is not null then 0 else
      (select count(*)::integer from settings s
       where s.user_id <> m.user_id and s.chat_seen_at >= m.created_at) end
  from chat_messages m
  where (select auth.uid()) is not null and (select public.flag_on('chat'))
    and m.id = any (p_ids[1:300]) and m.kind = 'user' and m.deleted_at is null;
$$;
revoke execute on function public.chat_views(bigint[]) from public, anon;
grant execute on function public.chat_views(bigint[]) to authenticated;

-- Кто видел сообщение — только админ
create or replace function public.chat_viewers(p_id bigint)
returns table (user_id uuid, nickname text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Только для админа'; end if;
  return query
    select p.user_id, p.nickname from chat_messages m
    join settings s on s.user_id <> m.user_id and s.chat_seen_at >= m.created_at
    join profiles p on p.user_id = s.user_id
    where m.id = p_id
    order by lower(p.nickname);
end $$;
revoke execute on function public.chat_viewers(bigint) from public, anon;
grant execute on function public.chat_viewers(bigint) to authenticated;
