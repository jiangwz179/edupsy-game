-- 008：區分老師與學生（2026-12-29）
--   · 老師名單用 Google 帳號（email）管理；不在名單上的人一律是學生
--   · 只有老師能建立班級、匯入題目、管理老師名單
--   · 老師也可以用同一個帳號加入班級當學生（方便測試）
-- 在 Supabase SQL Editor 整段執行一次即可，可以重複執行。

create table if not exists public.teacher_emails (
  email text primary key check (email = lower(trim(email))),
  added_by uuid references public.profiles on delete set null,
  added_at timestamptz not null default now()
);
alter table public.teacher_emails enable row level security;
-- 不開放直接讀寫，只能透過下面的函式

-- 第一位老師，以及已經建立過班級的帳號
insert into public.teacher_emails (email) values ('jiangwz179@gmail.com') on conflict do nothing;
insert into public.teacher_emails (email)
select distinct lower(u.email) from public.classes c join auth.users u on u.id = c.teacher_id
 where u.email is not null
on conflict do nothing;

create or replace function public.my_role() returns text
language sql stable security definer set search_path = public as $$
  select case when exists (
    select 1 from teacher_emails t join auth.users u on lower(u.email) = t.email where u.id = auth.uid()
  ) then 'teacher' else 'student' end;
$$;

create or replace function public.create_class(p_name text) returns public.classes
language plpgsql security definer set search_path = public as $$
declare
  v_code text;
  v_row classes;
  v_chars text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
begin
  if auth.uid() is null then raise exception '請先登入'; end if;
  if my_role() <> 'teacher' then raise exception '只有老師帳號可以建立班級，請找管理的老師把你的 Google 帳號加進老師名單'; end if;
  loop
    v_code := '';
    for i in 1..6 loop
      v_code := v_code || substr(v_chars, 1 + floor(random() * length(v_chars))::int, 1);
    end loop;
    exit when not exists (select 1 from classes where code = v_code);
  end loop;
  insert into classes (code, name, teacher_id)
  values (v_code, coalesce(nullif(trim(p_name), ''), '我的班級'), auth.uid())
  returning * into v_row;
  return v_row;
end $$;

-- 老師名單管理（只有老師能用）
create or replace function public.list_teachers() returns table (email text, added_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if my_role() <> 'teacher' then raise exception '只有老師可以看老師名單'; end if;
  return query select t.email, t.added_at from teacher_emails t order by t.added_at;
end $$;

create or replace function public.add_teacher(p_email text) returns void
language plpgsql security definer set search_path = public as $$
declare
  e text := lower(trim(p_email));
begin
  if my_role() <> 'teacher' then raise exception '只有老師可以新增老師'; end if;
  if e !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'email 格式不對'; end if;
  insert into teacher_emails (email, added_by) values (e, auth.uid()) on conflict do nothing;
end $$;

create or replace function public.remove_teacher(p_email text) returns void
language plpgsql security definer set search_path = public as $$
declare
  e text := lower(trim(p_email));
begin
  if my_role() <> 'teacher' then raise exception '只有老師可以移除老師'; end if;
  if e = (select lower(email) from auth.users where id = auth.uid()) then raise exception '不能把自己移出老師名單'; end if;
  if (select count(*) from teacher_emails) <= 1 then raise exception '至少要留一位老師'; end if;
  delete from teacher_emails where email = e;
end $$;

-- 匯入題目：改成看老師身分
create or replace function public.import_questions_guard() returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if my_role() <> 'teacher' then raise exception '只有老師帳號可以匯入題目'; end if;
end $$;

do $$
declare
  src text;
begin
  select pg_get_functiondef('public.import_questions(jsonb)'::regprocedure) into src;
  if position('import_questions_guard' in src) = 0 then
    src := replace(src,
      'if not exists (select 1 from classes where teacher_id = auth.uid()) then raise exception ''先建立一個班級，才能匯入題目''; end if;',
      'perform import_questions_guard();');
    execute src;
  end if;
end $$;

grant execute on function public.my_role(), public.create_class(text), public.list_teachers(),
  public.add_teacher(text), public.remove_teacher(text) to authenticated;
revoke execute on function public.import_questions_guard() from anon, public;
grant execute on function public.import_questions_guard() to authenticated;
