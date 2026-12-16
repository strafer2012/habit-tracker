-- Архив уведомлений колокольчика: убрать из списка, открыть архив, вернуть обратно.
--  * archived_at у личных (user_notifications) и админских (admin_notifications) уведомлений.
--  * Клиент таблицы только читает; архивирует и возвращает — RPC notifications_archive,
--    личные — только свои, админские — только админ.

alter table public.user_notifications add column archived_at timestamptz;
alter table public.admin_notifications add column archived_at timestamptz;
create index user_notifications_active_idx on public.user_notifications (user_id, created_at desc) where archived_at is null;

create or replace function public.notifications_archive(p_user bigint[], p_admin bigint[], p_archive boolean)
returns integer
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  n integer := 0;
  k integer;
begin
  if me is null then raise exception 'Нужно войти'; end if;
  if cardinality(coalesce(p_user, '{}')) + cardinality(coalesce(p_admin, '{}')) > 500 then
    raise exception 'Слишком много за раз';
  end if;
  update user_notifications set archived_at = case when p_archive then now() end
   where user_id = me and id = any(coalesce(p_user, '{}'))
     and (archived_at is null) = p_archive;
  get diagnostics n = row_count;
  if cardinality(coalesce(p_admin, '{}')) > 0 then
    if not public.is_admin() then raise exception 'Только для админа'; end if;
    update admin_notifications set archived_at = case when p_archive then now() end
     where id = any(p_admin) and (archived_at is null) = p_archive;
    get diagnostics k = row_count;
    n := n + k;
  end if;
  return n;
end $$;
revoke execute on function public.notifications_archive(bigint[], bigint[], boolean) from public, anon;
grant execute on function public.notifications_archive(bigint[], bigint[], boolean) to authenticated;
