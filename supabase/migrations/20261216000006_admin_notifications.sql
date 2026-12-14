-- Уведомления для админа (колокольчик в шапке): пока — о новых участниках
-- и по какой ссылке-приглашению они пришли.
-- Видит только админ; пишет только сервер (триггеры).

create table public.admin_notifications (
  id bigserial primary key,
  kind text not null check (kind in ('new_user')),
  text text not null,
  user_id uuid references public.profiles(user_id) on delete set null,
  invite_code text references public.invites(code) on delete set null,
  created_at timestamptz not null default now()
);
create index admin_notifications_created_idx on public.admin_notifications (created_at desc);

alter table public.admin_notifications enable row level security;
create policy admin_notifications_select on public.admin_notifications for select to authenticated
  using ((select public.is_admin()));
revoke all on public.admin_notifications from anon, authenticated;
grant select on public.admin_notifications to authenticated;

-- Когда админ последний раз открывал колокольчик
alter table public.settings add column admin_read_at timestamptz not null default now();

-- Новый участник (не первый пользователь-админ) → уведомление.
-- invite_uses пишется в handle_new_user раньше профиля, поэтому ссылка уже известна.
create or replace function public.notify_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_code text;
  v_note text;
begin
  if new.role = 'admin' then return null; end if;
  select u.code, i.note into v_code, v_note
  from invite_uses u join invites i on i.code = u.code
  where u.user_id = new.user_id
  order by u.used_at desc limit 1;
  insert into admin_notifications (kind, text, user_id, invite_code)
  values ('new_user',
          'Новый пользователь: ' || new.nickname
            || case when v_code is null then ''
                    else ' — по ссылке «' || coalesce(nullif(trim(v_note), ''), v_code) || '»'
                         || case when nullif(trim(v_note), '') is null then '' else ' (' || v_code || ')' end
               end,
          new.user_id, v_code);
  return null;
end $$;
revoke execute on function public.notify_new_user() from public, anon, authenticated;
create trigger profiles_notify_new_user after insert on public.profiles
  for each row execute function public.notify_new_user();

-- Мгновенная точка на колокольчике, если админ в приложении
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.admin_notifications;
  end if;
end $$;
