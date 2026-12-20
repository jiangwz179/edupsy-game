-- 教心群島：Supabase 資料庫結構
-- 用法：Supabase 後台 → SQL Editor → 貼上整份執行，再貼上 seed_keys.sql 執行。
-- 可重複執行。

-- ───────── 資料表 ─────────
create table if not exists public.profiles (
  id uuid primary key references auth.users on delete cascade,
  display_name text not null default '同學',
  avatar_url text,
  coins integer not null default 0 check (coins >= 0),
  xp integer not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.classes (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  teacher_id uuid not null references public.profiles on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.class_members (
  class_id uuid not null references public.classes on delete cascade,
  user_id uuid not null references public.profiles on delete cascade,
  seat_no integer not null check (seat_no between 1 and 99),
  team integer not null check (team between 1 and 8),
  joined_at timestamptz not null default now(),
  primary key (class_id, user_id),
  unique (class_id, seat_no)
);
create index if not exists class_members_user_idx on public.class_members (user_id);

-- 答案鍵：開啟 RLS 但不給任何政策，學生端讀不到，只有下面的函式讀得到
create table if not exists public.question_keys (
  qid text primary key,
  qtype text not null check (qtype in ('s', 'm')),
  correct integer[] not null
);

create table if not exists public.rounds (
  id bigint generated always as identity primary key,
  class_id uuid not null references public.classes on delete cascade,
  qid text not null references public.question_keys,
  status text not null default 'open' check (status in ('open', 'revealed')),
  opened_at timestamptz not null default now(),
  closes_at timestamptz not null,
  revealed_at timestamptz
);
create index if not exists rounds_class_idx on public.rounds (class_id, id desc);

create table if not exists public.responses (
  round_id bigint not null references public.rounds on delete cascade,
  user_id uuid not null references public.profiles on delete cascade,
  choice integer[] not null,
  confidence smallint not null check (confidence between 1 and 3),
  is_correct boolean not null,
  coins integer not null,
  answered_at timestamptz not null default now(),
  primary key (round_id, user_id)
);

create table if not exists public.progress (
  user_id uuid not null references public.profiles on delete cascade,
  qid text not null,
  correct integer not null default 0,
  wrong integer not null default 0,
  last_correct boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (user_id, qid)
);

-- ───────── 新使用者自動建立 profile ─────────
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, display_name, avatar_url)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name', split_part(new.email, '@', 1), '同學'),
    new.raw_user_meta_data->>'avatar_url'
  )
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ───────── 權限判斷 ─────────
create or replace function public.is_teacher(p_class uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from classes where id = p_class and teacher_id = auth.uid());
$$;

create or replace function public.is_member(p_class uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from class_members where class_id = p_class and user_id = auth.uid());
$$;

create or replace function public.shares_class(p_user uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from class_members a
    join class_members b on a.class_id = b.class_id
    where a.user_id = auth.uid() and b.user_id = p_user
  ) or exists (
    select 1 from classes c join class_members m on m.class_id = c.id
    where c.teacher_id = auth.uid() and m.user_id = p_user
  ) or exists (
    select 1 from classes c join class_members m on m.class_id = c.id
    where m.user_id = auth.uid() and c.teacher_id = p_user
  );
$$;

-- ───────── RLS ─────────
alter table public.profiles enable row level security;
alter table public.classes enable row level security;
alter table public.class_members enable row level security;
alter table public.question_keys enable row level security;
alter table public.rounds enable row level security;
alter table public.responses enable row level security;
alter table public.progress enable row level security;

drop policy if exists profiles_select on public.profiles;
create policy profiles_select on public.profiles for select to authenticated
  using (id = (select auth.uid()) or public.shares_class(id));

-- 只能改自己的顯示名稱；金幣與經驗只由伺服器函式改
revoke update on public.profiles from authenticated, anon;
grant update (display_name) on public.profiles to authenticated;
drop policy if exists profiles_update on public.profiles;
create policy profiles_update on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

drop policy if exists classes_select on public.classes;
create policy classes_select on public.classes for select to authenticated
  using (teacher_id = (select auth.uid()) or public.is_member(id));

drop policy if exists members_select on public.class_members;
create policy members_select on public.class_members for select to authenticated
  using (public.is_member(class_id) or public.is_teacher(class_id));

drop policy if exists rounds_select on public.rounds;
create policy rounds_select on public.rounds for select to authenticated
  using (public.is_member(class_id) or public.is_teacher(class_id));

-- 學生要等老師揭曉後才看得到自己答對沒
drop policy if exists responses_select on public.responses;
create policy responses_select on public.responses for select to authenticated
  using (
    exists (select 1 from public.rounds r where r.id = round_id and public.is_teacher(r.class_id))
    or (user_id = (select auth.uid())
        and exists (select 1 from public.rounds r where r.id = round_id and r.status = 'revealed'))
  );

drop policy if exists progress_select on public.progress;
create policy progress_select on public.progress for select to authenticated
  using (user_id = (select auth.uid()));

-- ───────── 遊戲函式 ─────────
create or replace function public.create_class(p_name text) returns public.classes
language plpgsql security definer set search_path = public as $$
declare
  v_code text;
  v_row classes;
  v_chars text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
begin
  if auth.uid() is null then raise exception '請先登入'; end if;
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

create or replace function public.join_class(p_code text, p_seat integer) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_class uuid;
begin
  if auth.uid() is null then raise exception '請先登入'; end if;
  select id into v_class from classes where code = upper(trim(p_code));
  if v_class is null then raise exception '找不到這個班級代碼'; end if;
  if exists (select 1 from class_members where class_id = v_class and seat_no = p_seat and user_id <> auth.uid()) then
    raise exception '這個座號已經有人用了';
  end if;
  insert into class_members (class_id, user_id, seat_no, team)
  values (v_class, auth.uid(), p_seat, least(8, ((p_seat - 1) / 5) + 1))
  on conflict (class_id, user_id) do update set seat_no = excluded.seat_no, team = excluded.team;
  return v_class;
end $$;

create or replace function public.open_round(p_class uuid, p_qid text, p_seconds integer) returns public.rounds
language plpgsql security definer set search_path = public as $$
declare
  v_row rounds;
begin
  if not is_teacher(p_class) then raise exception '只有這個班的老師可以出題'; end if;
  if not exists (select 1 from question_keys where qid = p_qid) then raise exception '這題不能用在同步戰'; end if;
  -- 還開著的題目先揭曉並發金幣
  perform reveal_round(id) from rounds where class_id = p_class and status = 'open';
  insert into rounds (class_id, qid, closes_at)
  values (p_class, p_qid, now() + make_interval(secs => greatest(10, least(p_seconds, 300))))
  returning * into v_row;
  return v_row;
end $$;

create or replace function public.submit_answer(p_round bigint, p_choice integer[], p_confidence smallint) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_round rounds;
  v_key question_keys;
  v_ok boolean;
  v_total numeric;
  v_left numeric;
  v_coins integer;
begin
  select * into v_round from rounds where id = p_round;
  if v_round is null then raise exception '題目不存在'; end if;
  if not is_member(v_round.class_id) then raise exception '你不在這個班級'; end if;
  if v_round.status <> 'open' or now() > v_round.closes_at + interval '3 seconds' then
    raise exception '這題已經截止了';
  end if;
  select * into v_key from question_keys where qid = v_round.qid;
  v_ok := (select array_agg(x order by x) from unnest(p_choice) x)
          = (select array_agg(x order by x) from unnest(v_key.correct) x);
  -- 後設認知：先押有把握程度。答對越有把握賺越多，答錯越有把握扣越多
  if v_ok then
    v_total := extract(epoch from v_round.closes_at - v_round.opened_at);
    v_left := greatest(0, extract(epoch from v_round.closes_at - now()));
    v_coins := round((10 + 5 * v_left / nullif(v_total, 0)) * (array[1, 1.5, 2])[p_confidence]);
  else
    v_coins := -(array[0, 2, 5])[p_confidence];
  end if;
  insert into responses (round_id, user_id, choice, confidence, is_correct, coins)
  values (p_round, auth.uid(), p_choice, p_confidence, v_ok, v_coins);
exception when unique_violation then
  raise exception '你已經作答過了';
end $$;

create or replace function public.reveal_round(p_round bigint) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_round rounds;
begin
  select * into v_round from rounds where id = p_round;
  if v_round is null or not is_teacher(v_round.class_id) then raise exception '只有老師可以揭曉'; end if;
  if v_round.status = 'revealed' then return; end if;
  update rounds set status = 'revealed', revealed_at = now() where id = p_round;
  update profiles p
     set coins = greatest(0, p.coins + r.coins),
         xp = p.xp + case when r.is_correct then 5 else 1 end
    from responses r
   where r.round_id = p_round and r.user_id = p.id;
  insert into progress (user_id, qid, correct, wrong, last_correct, updated_at)
  select user_id, v_round.qid, is_correct::int, (not is_correct)::int, is_correct, now()
    from responses where round_id = p_round
  on conflict (user_id, qid) do update
    set correct = progress.correct + excluded.correct,
        wrong = progress.wrong + excluded.wrong,
        last_correct = excluded.last_correct,
        updated_at = now();
end $$;

-- 作答分布：老師隨時可看；學生在揭曉後才看得到
create or replace function public.round_stats(p_round bigint) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_round rounds;
  v_out jsonb;
begin
  select * into v_round from rounds where id = p_round;
  if v_round is null then return null; end if;
  if not (is_teacher(v_round.class_id) or (is_member(v_round.class_id) and v_round.status = 'revealed')) then
    raise exception '揭曉後才能看分布';
  end if;
  select jsonb_build_object(
    'answered', (select count(*) from responses where round_id = p_round),
    'members', (select count(*) from class_members where class_id = v_round.class_id),
    'options', coalesce((
      select jsonb_object_agg(opt, n) from (
        select opt, count(*) n from responses, unnest(choice) opt where round_id = p_round group by opt
      ) t), '{}'::jsonb),
    'correct', (select count(*) from responses where round_id = p_round and is_correct),
    'teams', coalesce((
      select jsonb_agg(jsonb_build_object('team', team, 'members', members, 'answered', answered, 'correct', correct) order by team)
      from (
        select m.team, count(*) members, count(r.user_id) answered, count(*) filter (where r.is_correct) correct
        from class_members m
        left join responses r on r.user_id = m.user_id and r.round_id = p_round
        where m.class_id = v_round.class_id
        group by m.team
      ) t), '[]'::jsonb),
    'key', case when v_round.status = 'revealed' or is_teacher(v_round.class_id)
                then (select to_jsonb(correct) from question_keys where qid = v_round.qid) end
  ) into v_out;
  return v_out;
end $$;

create or replace function public.class_board(p_class uuid)
returns table (user_id uuid, display_name text, seat_no integer, team integer, coins integer, xp integer)
language sql stable security definer set search_path = public as $$
  select p.id, p.display_name, m.seat_no, m.team, p.coins, p.xp
    from class_members m join profiles p on p.id = m.user_id
   where m.class_id = p_class and (is_member(p_class) or is_teacher(p_class))
   order by m.seat_no;
$$;

-- 自學：第一次答對某題 +2 金幣，之後只記錄進度（避免刷同一題）
create or replace function public.record_study(p_qid text, p_correct boolean) returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_first boolean;
  v_gain integer := 0;
begin
  if auth.uid() is null then raise exception '請先登入'; end if;
  select not exists (select 1 from progress where user_id = auth.uid() and qid = p_qid and correct > 0) into v_first;
  insert into progress (user_id, qid, correct, wrong, last_correct, updated_at)
  values (auth.uid(), p_qid, p_correct::int, (not p_correct)::int, p_correct, now())
  on conflict (user_id, qid) do update
    set correct = progress.correct + excluded.correct,
        wrong = progress.wrong + excluded.wrong,
        last_correct = excluded.last_correct,
        updated_at = now();
  if p_correct and v_first then
    v_gain := 2;
    update profiles set coins = coins + 2, xp = xp + 1 where id = auth.uid();
  end if;
  return v_gain;
end $$;

revoke execute on function public.reveal_round(bigint) from anon;
revoke all on function public.handle_new_user() from anon, authenticated;

-- ───────── 即時連線 ─────────
do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'rounds') then
    alter publication supabase_realtime add table public.rounds;
  end if;
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'responses') then
    alter publication supabase_realtime add table public.responses;
  end if;
end $$;

-- ───────── 權限（新版 Supabase 預設不開放新資料表，要明確授權）─────────
grant usage on schema public to anon, authenticated;
grant select on public.profiles, public.classes, public.class_members, public.rounds, public.responses, public.progress to authenticated;
grant update (display_name) on public.profiles to authenticated;
grant execute on function
  public.is_teacher(uuid), public.is_member(uuid), public.shares_class(uuid),
  public.create_class(text), public.join_class(text, integer), public.open_round(uuid, text, integer),
  public.submit_answer(bigint, integer[], smallint), public.reveal_round(bigint), public.round_stats(bigint),
  public.class_board(uuid), public.record_study(text, boolean)
to authenticated;
-- 002：學生自己選隊伍；開始第一題前，每個有人的隊伍至少 2 人、所有人都要選好隊
alter table public.class_members drop constraint if exists class_members_team_check;
alter table public.class_members alter column team set default 0;
alter table public.class_members add constraint class_members_team_check check (team between 0 and 8);

create or replace function public.join_class(p_code text, p_seat integer) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_class uuid;
begin
  if auth.uid() is null then raise exception '請先登入'; end if;
  select id into v_class from classes where code = upper(trim(p_code));
  if v_class is null then raise exception '找不到這個班級代碼'; end if;
  if exists (select 1 from class_members where class_id = v_class and seat_no = p_seat and user_id <> auth.uid()) then
    raise exception '這個座號已經有人用了';
  end if;
  insert into class_members (class_id, user_id, seat_no, team)
  values (v_class, auth.uid(), p_seat, 0)
  on conflict (class_id, user_id) do update set seat_no = excluded.seat_no;
  return v_class;
end $$;

create or replace function public.choose_team(p_class uuid, p_team integer) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_member(p_class) then raise exception '你不在這個班級'; end if;
  if p_team not between 1 and 8 then raise exception '隊伍編號不對'; end if;
  if exists (select 1 from rounds where class_id = p_class) then raise exception '比賽已經開始，不能換隊伍了'; end if;
  update class_members set team = p_team where class_id = p_class and user_id = auth.uid();
end $$;

-- 開賽檢查：回傳要先解決的問題，沒有問題回傳 null
create or replace function public.start_problems(p_class uuid) returns text
language sql stable security definer set search_path = public as $$
  select nullif(concat_ws('；',
    (select case when count(*) > 0 then format('還有 %s 人沒選隊伍', count(*)) end
       from class_members where class_id = p_class and team = 0),
    (select case when count(*) > 0 then '第 ' || string_agg(team::text, '、' order by team) || ' 隊只有 1 人，每隊至少要 2 人' end
       from (select team from class_members where class_id = p_class and team > 0 group by team having count(*) = 1) t),
    (select case when count(*) = 0 then '還沒有學生加入' end from class_members where class_id = p_class)
  ), '');
$$;

create or replace function public.open_round(p_class uuid, p_qid text, p_seconds integer) returns public.rounds
language plpgsql security definer set search_path = public as $$
declare
  v_row rounds;
  v_problem text;
begin
  if not is_teacher(p_class) then raise exception '只有這個班的老師可以出題'; end if;
  if not exists (select 1 from question_keys where qid = p_qid) then raise exception '這題不能用在同步戰'; end if;
  -- 第一題開始前檢查隊伍
  if not exists (select 1 from rounds where class_id = p_class) then
    v_problem := start_problems(p_class);
    if v_problem is not null then raise exception '還不能開始：%', v_problem; end if;
  end if;
  perform reveal_round(id) from rounds where class_id = p_class and status = 'open';
  insert into rounds (class_id, qid, closes_at)
  values (p_class, p_qid, now() + make_interval(secs => greatest(10, least(p_seconds, 300))))
  returning * into v_row;
  return v_row;
end $$;

grant execute on function public.choose_team(uuid, integer), public.start_problems(uuid),
  public.join_class(text, integer), public.open_round(uuid, text, integer) to authenticated;
