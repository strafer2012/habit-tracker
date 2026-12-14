-- Фильтр чата: сообщения с матом или ссылками видят только автор и админ («теневое» скрытие).
-- Автор не узнаёт, что сообщение скрыто. Список слов редактирует админ (таблица chat_filter_words).

-- ---------- список слов ----------
-- Синтаксис шаблона: буквы; «*» в начале — перед корнем могут быть буквы (приставка, середина слова),
-- «*» в конце — после корня могут быть буквы (окончания). Без звёздочек — слово целиком.
create table public.chat_filter_words (
  pattern text primary key check (pattern ~ '^\*?[а-яёa-z]{2,40}\*?$'),
  created_at timestamptz not null default now()
);
alter table public.chat_filter_words enable row level security;
create policy chat_filter_words_admin on public.chat_filter_words for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
revoke all on public.chat_filter_words from anon, authenticated;
grant select, insert, delete on public.chat_filter_words to authenticated;

insert into public.chat_filter_words (pattern) values
  -- х..
  ('хуй*'), ('хуе*'), ('хуя*'), ('хуи*'), ('хую*'), ('нахуй*'), ('нахуя*'), ('похуй*'), ('похуи*'), ('похуе*'),
  ('нихуя*'), ('охуе*'), ('охуи*'), ('охуя*'), ('расхуя*'), ('отхуя*'),
  -- п..
  ('*пизд*'), ('*пизж*'),
  -- е..
  ('еб*'), ('заеб*'), ('наеб*'), ('поеб*'), ('уеб*'), ('выеб*'), ('доеб*'), ('проеб*'), ('приеб*'),
  ('отъеб*'), ('съеб*'), ('въеб*'), ('разъеб*'), ('подъеб*'), ('изъеб*'), ('недоеб*'), ('долбоеб*'), ('долбаеб*'),
  -- б..
  ('бля'), ('бляд*'), ('блят*'),
  -- прочее
  ('мудак*'), ('мудил*'), ('мудозвон*'), ('*пидор*'), ('*пидар*'), ('*пидр*'), ('гандон*'), ('гондон*'), ('*залуп*'),
  ('манда'), ('манды'), ('манде'), ('манду'), ('мандой'), ('мандавош*'), ('*шлюх*'), ('*дроч*'),
  ('сука'), ('суки'), ('суке'), ('суку'), ('сукой'), ('сучара*'), ('сучий'), ('сучье*'), ('ублюд*'),
  ('херня*'), ('нахер'), ('похер'), ('нихера'), ('хера'), ('херов*'),
  ('жоп*'), ('говн*'), ('гавн*'), ('мразь'), ('мрази'),
  -- english
  ('*fuck*'), ('*shit*'), ('bitch*'), ('cunt*'), ('asshole*'), ('dickhead*'), ('whore*'), ('slut*'), ('pussy*'), ('nigga*')
on conflict do nothing;

-- ---------- нормализация ----------
-- cyr=true: латинские двойники и цифры → кириллица (xуй, 6ля, n0х…)
create or replace function public.chat_norm(t text, cyr boolean) returns text
language plpgsql immutable set search_path = public as $$
declare s text := lower(coalesce(t, ''));
begin
  s := translate(s, 'ё', 'е');
  if cyr then
    s := translate(s, 'aeopcxykmtbh3064@', 'аеорсхукмтвнзобча');
  end if;
  -- х.у.й, х-у-й, х*у*й → хуй
  s := regexp_replace(s, '([a-zа-я])[*._\-]+(?=[a-zа-я])', '\1', 'g');
  s := regexp_replace(s, '[^a-zа-я]+', ' ', 'g');
  -- бляяяя → бля
  s := regexp_replace(s, '([a-zа-я])\1+', '\1', 'g');
  return ' ' || s || ' ';
end $$;

create or replace function public.chat_is_profane(t text) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare
  a text := public.chat_norm(t, false);
  b text := public.chat_norm(t, true);
  w record;
  core text;
  re text;
begin
  for w in select pattern from chat_filter_words loop
    core := btrim(public.chat_norm(replace(w.pattern, '*', ''), false));
    continue when core = '';
    re := case when left(w.pattern, 1) = '*' then '' else ' ' end || core
       || case when right(w.pattern, 1) = '*' then '' else ' ' end;
    if strpos(a, re) > 0 or strpos(b, re) > 0 then return true; end if;
  end loop;
  return false;
end $$;
revoke execute on function public.chat_is_profane(text) from public, anon, authenticated;

create or replace function public.chat_has_link(t text) returns boolean
language sql immutable set search_path = public as $$
  select lower(coalesce(t, '')) ~ (
    'https?://|www\.|t\.me/|telegram\.me/|wa\.me/|'
    || '(^|[^a-zа-я0-9@._-])[a-zа-я0-9-]{2,}(\.[a-zа-я0-9-]{2,})*\.'
    || '(ru|com|net|org|me|io|info|biz|xyz|app|dev|tv|be|ly|gg|link|site|online|shop|pro|club|su|by|kz|ua|co|us|uk|de|top|store|live|vip|cc|to|рф)'
    || '([^a-zа-я0-9]|$)');
$$;

-- ---------- скрытие ----------
alter table public.chat_messages add column hidden_reason text check (hidden_reason in ('mat', 'link'));

alter table public.admin_notifications drop constraint admin_notifications_kind_check;
alter table public.admin_notifications add constraint admin_notifications_kind_check
  check (kind in ('new_user', 'chat_hidden'));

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
    when public.chat_is_profane(new.text) then 'mat'
    when not author_admin and public.chat_has_link(new.text) then 'link'
  end;
  if new.hidden_reason is not null and (tg_op = 'INSERT' or old.hidden_reason is null) then
    select nickname into nick from profiles where user_id = new.user_id;
    insert into admin_notifications (kind, text, user_id)
    values ('chat_hidden',
            'Скрыто сообщение в чате (' || case new.hidden_reason when 'mat' then 'мат' else 'ссылка' end || ') от '
              || coalesce(nick, '?') || ': «' || left(new.text, 80) || case when length(new.text) > 80 then '…' else '' end || '»',
            new.user_id);
  end if;
  return new;
end $$;
revoke execute on function public.chat_filter() from public, anon, authenticated;
create trigger chat_filter before insert or update on public.chat_messages
  for each row execute function public.chat_filter();

-- Остальные не видят скрытые сообщения; автор и админ — видят
alter policy chat_select on public.chat_messages using (
  (select public.flag_on('chat'))
  and (hidden_reason is null or user_id = (select auth.uid()) or (select public.is_admin())));

create or replace function public.chat_unread() returns integer
language sql stable security definer set search_path = public as $$
  select count(*)::integer from chat_messages m
  where m.created_at > coalesce((select chat_read_at from settings where user_id = auth.uid()), now())
    and m.user_id <> auth.uid() and m.deleted_at is null and m.hidden_reason is null and public.flag_on('chat');
$$;
