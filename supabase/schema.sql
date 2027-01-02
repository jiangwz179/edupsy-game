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
-- 003：村莊攻防＋理論技能
-- 規則：
--   · 每隊一座村莊（隊伍島）。攻擊別隊、修復自己的村莊都要先答對一題。
--   · 不能把對方打到歸零：血量最低留 20%，被打到底線後有 1 小時保護。
--   · 每天上限：每人攻擊 5 次、修復 10 次；每座村莊每天最多被打中 15 次。
--   · 弱者加成：本季分數比對方低，傷害 ×1.5。新手保護：村莊建立後 24 小時不能被攻擊。
--   · 每週賽季（週一換季）：血量回滿、賽季分數歸零，建築保留。
--   · 攻城戰：老師開放的時段內，傷害 ×2，每人攻擊上限 +5、村莊被打上限 +10。
--   · 建築照馬斯洛需求層次：下一層要比這一層高，才能再往上蓋。
--   · 理論技能：該理論的考古題答對過一半就解鎖，攻擊或修復時裝備一個。

alter table public.question_keys add column if not exists th text;
alter table public.classes add column if not exists siege_until timestamptz;

create table if not exists public.villages (
  class_id uuid not null references public.classes on delete cascade,
  team integer not null check (team between 1 and 8),
  hp integer not null default 100,
  levels integer[] not null default '{0,0,0,0,0}',
  season text not null,
  season_points integer not null default 0,
  last_points integer not null default 0,
  shield_until timestamptz,
  created_at timestamptz not null default now(),
  primary key (class_id, team)
);

create table if not exists public.village_log (
  id bigint generated always as identity primary key,
  class_id uuid not null references public.classes on delete cascade,
  at timestamptz not null default now(),
  user_id uuid references public.profiles on delete set null,
  kind text not null,
  from_team integer,
  target_team integer,
  amount integer not null default 0,
  note text
);
create index if not exists village_log_class_idx on public.village_log (class_id, id desc);

create table if not exists public.attempts (
  id bigint generated always as identity primary key,
  class_id uuid not null references public.classes on delete cascade,
  user_id uuid not null references public.profiles on delete cascade,
  kind text not null check (kind in ('attack', 'repair')),
  target_team integer not null,
  qid text not null,
  skill text,
  created_at timestamptz not null default now(),
  resolved boolean not null default false
);

create table if not exists public.player_state (
  class_id uuid not null references public.classes on delete cascade,
  user_id uuid not null references public.profiles on delete cascade,
  day date not null,
  attacks integer not null default 0,
  repairs integer not null default 0,
  streak integer not null default 0,
  after_wrong boolean not null default false,
  primary key (class_id, user_id)
);

create table if not exists public.skills (
  id text primary key,
  th text not null,
  name text not null,
  kind text not null check (kind in ('attack', 'repair', 'passive')),
  effect text not null
);
insert into public.skills (id, th, name, kind, effect) values
  ('intermittent', 'skinner', '間歇增強', 'attack', '答對時有 30% 機率造成雙倍傷害，再多拿 5 金幣。變動比率增強最不容易消弱。'),
  ('modeling', 'bandura', '觀察學習', 'attack', '30 分鐘內有隊友打中別隊，你的傷害 +25%。看別人成功，自己也學會。'),
  ('accommodation', 'piaget', '調適', 'repair', '修復量 ×1.5。遇到新攻擊就調整基模，防禦更穩。'),
  ('metacognition', 'meta', '後設認知', 'attack', '押「很有把握」答對，傷害 ×1.6；押錯扣 3 金幣。知道自己會不會，才敢下注。'),
  ('chunking', 'memory', '意元集組', 'passive', '每天攻擊上限 +1。把訊息組成大單位，工作記憶裝得更多。'),
  ('mastery', 'goal', '精熟目標', 'attack', '連續答對，每次傷害再 +10%，最多 +50%。重視進步而非輸贏。'),
  ('effort', 'weiner', '努力歸因', 'attack', '上一次答錯後，下一次攻擊傷害 +40%。歸因努力：內在、不穩定、可控制。'),
  ('regard', 'rogers', '無條件積極關注', 'repair', '修復時額外 +5 血量並多拿 2 金幣。接納這個人，村莊更有安全感。')
on conflict (id) do update set th = excluded.th, name = excluded.name, kind = excluded.kind, effect = excluded.effect;

alter table public.villages enable row level security;
alter table public.village_log enable row level security;
alter table public.attempts enable row level security;
alter table public.player_state enable row level security;
alter table public.skills enable row level security;
drop policy if exists skills_read on public.skills;
create policy skills_read on public.skills for select to authenticated using (true);
grant select on public.skills to authenticated;

create or replace function public.tw_today() returns date language sql stable as $$ select (now() at time zone 'Asia/Taipei')::date $$;
create or replace function public.tw_season() returns text language sql stable as $$ select to_char(now() at time zone 'Asia/Taipei', 'IYYY-IW') $$;
create or replace function public.village_max_hp(p_levels integer[]) returns integer language sql immutable as $$ select 100 + 20 * coalesce(p_levels[1], 0) $$;

-- 取得村莊；沒有就建立（含 24 小時新手保護）；換季就回滿血、分數歸零
create or replace function public.ensure_village(p_class uuid, p_team integer) returns public.villages
language plpgsql security definer set search_path = public as $$
declare
  v villages;
begin
  select * into v from villages where class_id = p_class and team = p_team for update;
  if v is null then
    insert into villages (class_id, team, season, shield_until)
    values (p_class, p_team, tw_season(), now() + interval '24 hours')
    returning * into v;
  elsif v.season <> tw_season() then
    update villages
       set last_points = season_points, season_points = 0, hp = village_max_hp(levels), season = tw_season()
     where class_id = p_class and team = p_team
    returning * into v;
  end if;
  return v;
end $$;

create or replace function public.my_team(p_class uuid) returns integer
language sql stable security definer set search_path = public as $$
  select team from class_members where class_id = p_class and user_id = auth.uid();
$$;

create or replace function public.skill_unlocked(p_user uuid, p_skill text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((
    select count(*) filter (where p.correct > 0)::numeric / nullif(count(*), 0) >= 0.5
      from skills s
      join question_keys k on k.th = s.th
      left join progress p on p.qid = k.qid and p.user_id = p_user
     where s.id = p_skill
  ), false);
$$;

create or replace function public.ensure_player(p_class uuid) returns public.player_state
language plpgsql security definer set search_path = public as $$
declare
  st player_state;
begin
  insert into player_state (class_id, user_id, day) values (p_class, auth.uid(), tw_today())
  on conflict (class_id, user_id) do nothing;
  update player_state set day = tw_today(), attacks = 0, repairs = 0
   where class_id = p_class and user_id = auth.uid() and day <> tw_today();
  select * into st from player_state where class_id = p_class and user_id = auth.uid();
  return st;
end $$;

create or replace function public.start_attempt(p_class uuid, p_kind text, p_target integer, p_skill text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_team integer := my_team(p_class);
  v_target villages;
  st player_state;
  v_siege boolean;
  v_cap integer;
  v_hits integer;
  v_qid text;
  v_id bigint;
  v_kind text;
begin
  if v_team is null then raise exception '你不在這個班級'; end if;
  if v_team = 0 then raise exception '先到課堂同步戰選一個隊伍'; end if;
  select coalesce(siege_until > now(), false) into v_siege from classes where id = p_class;
  st := ensure_player(p_class);
  perform ensure_village(p_class, v_team);

  if p_skill is not null then
    select kind into v_kind from skills where id = p_skill;
    if v_kind is null or v_kind = 'passive' or v_kind <> p_kind then raise exception '這個技能不能用在這裡'; end if;
    if not skill_unlocked(auth.uid(), p_skill) then raise exception '這個技能還沒解鎖'; end if;
  end if;

  if p_kind = 'attack' then
    if p_target = v_team then raise exception '不能攻擊自己的村莊'; end if;
    v_target := ensure_village(p_class, p_target);
    if not exists (select 1 from class_members where class_id = p_class and team = p_target) then raise exception '這一隊還沒有人'; end if;
    if v_target.shield_until > now() then
      raise exception '對方在保護中，%後才能攻擊', to_char(v_target.shield_until at time zone 'Asia/Taipei', 'MM/DD HH24:MI');
    end if;
    v_cap := 5 + (case when skill_unlocked(auth.uid(), 'chunking') then 1 else 0 end) + (case when v_siege then 5 else 0 end);
    if st.attacks >= v_cap then raise exception '今天的攻擊次數用完了（%次），明天再來', v_cap; end if;
    select count(*) into v_hits from village_log
     where class_id = p_class and target_team = p_target and kind = 'attack' and amount > 0
       and (at at time zone 'Asia/Taipei')::date = tw_today();
    if v_hits >= 15 + (case when v_siege then 10 else 0 end) then raise exception '這座村莊今天被打太多次了，換一隊吧'; end if;
    update player_state set attacks = attacks + 1 where class_id = p_class and user_id = auth.uid();
  elsif p_kind = 'repair' then
    if p_target <> v_team then raise exception '只能修復自己隊的村莊'; end if;
    if st.repairs >= 10 then raise exception '今天的修復次數用完了（10 次）'; end if;
    update player_state set repairs = repairs + 1 where class_id = p_class and user_id = auth.uid();
  else
    raise exception '動作不對';
  end if;

  select qid into v_qid from question_keys order by random() limit 1;
  insert into attempts (class_id, user_id, kind, target_team, qid, skill)
  values (p_class, auth.uid(), p_kind, p_target, v_qid, p_skill)
  returning id into v_id;
  return jsonb_build_object('attempt', v_id, 'qid', v_qid);
end $$;

create or replace function public.resolve_attempt(p_attempt bigint, p_choice integer[], p_confidence smallint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  a attempts;
  k question_keys;
  ok boolean;
  v_team integer;
  mine villages;
  tgt villages;
  st player_state;
  v_siege boolean;
  mult numeric := 1;
  dmg integer := 0;
  heal integer := 0;
  v_coins integer := 0;
  floor_hp integer;
  new_hp integer;
  crit boolean := false;
  notes text[] := '{}';
begin
  select * into a from attempts where id = p_attempt and user_id = auth.uid();
  if a is null then raise exception '找不到這次挑戰'; end if;
  if a.resolved then raise exception '這題已經作答過了'; end if;
  if now() > a.created_at + interval '120 seconds' then
    update attempts set resolved = true where id = a.id;
    raise exception '超過作答時間了';
  end if;
  update attempts set resolved = true where id = a.id;
  select * into k from question_keys where qid = a.qid;
  ok := (select array_agg(x order by x) from unnest(p_choice) x) = (select array_agg(x order by x) from unnest(k.correct) x);
  v_team := my_team(a.class_id);
  select coalesce(siege_until > now(), false) into v_siege from classes where id = a.class_id;
  mine := ensure_village(a.class_id, v_team);
  select * into st from player_state where class_id = a.class_id and user_id = auth.uid();

  -- 也算進自學進度（技能解鎖看這個）
  insert into progress (user_id, qid, correct, wrong, last_correct, updated_at)
  values (auth.uid(), a.qid, ok::int, (not ok)::int, ok, now())
  on conflict (user_id, qid) do update
    set correct = progress.correct + excluded.correct, wrong = progress.wrong + excluded.wrong,
        last_correct = excluded.last_correct, updated_at = now();

  if a.kind = 'attack' then
    tgt := ensure_village(a.class_id, a.target_team);
    if ok then
      mult := mult * (1 + 0.08 * mine.levels[4]) * (1 - 0.08 * tgt.levels[2]);
      if mine.season_points < tgt.season_points then mult := mult * 1.5; notes := notes || '弱者加成 ×1.5'; end if;
      if v_siege then mult := mult * 2; notes := notes || '攻城戰 ×2'; end if;
      if a.skill = 'intermittent' and random() < 0.3 then mult := mult * 2; crit := true; v_coins := v_coins + 5; notes := notes || '間歇增強爆擊 ×2'; end if;
      if a.skill = 'modeling' and exists (
        select 1 from village_log where class_id = a.class_id and from_team = v_team and kind = 'attack' and amount > 0
          and user_id <> auth.uid() and at > now() - interval '30 minutes') then
        mult := mult * 1.25; notes := notes || '觀察學習 ×1.25';
      end if;
      if a.skill = 'metacognition' and p_confidence = 3 then mult := mult * 1.6; notes := notes || '後設認知 ×1.6'; end if;
      if a.skill = 'mastery' and st.streak > 0 then mult := mult * (1 + 0.1 * least(st.streak, 5)); notes := notes || format('精熟目標 +%s%%', 10 * least(st.streak, 5)); end if;
      if a.skill = 'effort' and st.after_wrong then mult := mult * 1.4; notes := notes || '努力歸因 ×1.4'; end if;
      dmg := greatest(1, round(12 * mult));
      floor_hp := ceil(village_max_hp(tgt.levels) * 0.2);
      new_hp := greatest(floor_hp, tgt.hp - dmg);
      dmg := tgt.hp - new_hp;
      update villages set hp = new_hp,
             shield_until = case when new_hp <= floor_hp then now() + interval '1 hour' else shield_until end
       where class_id = a.class_id and team = a.target_team;
      update villages set season_points = season_points + 5 + dmg / 2 where class_id = a.class_id and team = v_team;
      v_coins := v_coins + 4 + mine.levels[5];
      update player_state set streak = streak + 1, after_wrong = false where class_id = a.class_id and user_id = auth.uid();
    else
      if a.skill = 'metacognition' and p_confidence = 3 then v_coins := -3; notes := notes || '後設認知押錯 −3'; end if;
      update player_state set streak = 0, after_wrong = true where class_id = a.class_id and user_id = auth.uid();
    end if;
    insert into village_log (class_id, user_id, kind, from_team, target_team, amount, note)
    values (a.class_id, auth.uid(), 'attack', v_team, a.target_team, dmg, array_to_string(notes, '・'));
  else
    if ok then
      heal := 8 + 2 * mine.levels[3];
      if a.skill = 'accommodation' then heal := round(heal * 1.5); notes := notes || '調適 ×1.5'; end if;
      if a.skill = 'regard' then heal := heal + 5; v_coins := v_coins + 2; notes := notes || '無條件積極關注 +5'; end if;
      heal := least(heal, village_max_hp(mine.levels) - mine.hp);
      update villages set hp = hp + heal, season_points = season_points + 3 where class_id = a.class_id and team = v_team;
      v_coins := v_coins + 3 + mine.levels[5];
      update player_state set streak = streak + 1, after_wrong = false where class_id = a.class_id and user_id = auth.uid();
    else
      update player_state set streak = 0, after_wrong = true where class_id = a.class_id and user_id = auth.uid();
    end if;
    insert into village_log (class_id, user_id, kind, from_team, target_team, amount, note)
    values (a.class_id, auth.uid(), 'repair', v_team, v_team, heal, array_to_string(notes, '・'));
  end if;

  update profiles set coins = greatest(0, profiles.coins + v_coins), xp = xp + case when ok then 3 else 1 end where id = auth.uid();
  return jsonb_build_object('correct', ok, 'key', to_jsonb(k.correct), 'damage', dmg, 'heal', heal, 'coins', v_coins, 'crit', crit, 'notes', to_jsonb(notes));
end $$;

-- 升級建築：照馬斯洛需求層次，下一層要比這一層高才能再往上蓋
create or replace function public.upgrade_building(p_class uuid, p_tier integer) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_team integer := my_team(p_class);
  v villages;
  lv integer;
  cost integer;
  have integer;
  names text[] := array['糧倉（生理需求）', '城牆（安全需求）', '廣場（愛與隸屬）', '學堂（尊重需求）', '燈塔（自我實現）'];
begin
  if v_team is null or v_team = 0 then raise exception '先選一個隊伍'; end if;
  if p_tier not between 1 and 5 then raise exception '建築不對'; end if;
  v := ensure_village(p_class, v_team);
  lv := v.levels[p_tier];
  if lv >= 5 then raise exception '已經蓋到最高級了'; end if;
  if p_tier > 1 and v.levels[p_tier - 1] <= lv then
    raise exception '馬斯洛：要先把「%」蓋到 % 級，才能把「%」升到 % 級', names[p_tier - 1], lv + 1, names[p_tier], lv + 1;
  end if;
  cost := 30 * (lv + 1);
  select coins into have from profiles where id = auth.uid() for update;
  if have < cost then raise exception '金幣不夠：需要 %，你有 %', cost, have; end if;
  update profiles set coins = coins - cost where id = auth.uid();
  update villages
     set levels[p_tier] = lv + 1,
         hp = hp + case when p_tier = 1 then 20 else 0 end,
         season_points = season_points + cost / 10
   where class_id = p_class and team = v_team;
  insert into village_log (class_id, user_id, kind, from_team, target_team, amount, note)
  values (p_class, auth.uid(), 'upgrade', v_team, v_team, cost, names[p_tier] || ' → ' || (lv + 1) || ' 級');
  return jsonb_build_object('tier', p_tier, 'level', lv + 1, 'cost', cost);
end $$;

create or replace function public.start_siege(p_class uuid, p_minutes integer) returns timestamptz
language plpgsql security definer set search_path = public as $$
declare
  v timestamptz;
begin
  if not is_teacher(p_class) then raise exception '只有老師可以開攻城戰'; end if;
  update classes set siege_until = case when p_minutes <= 0 then null else now() + make_interval(mins => least(p_minutes, 180)) end
   where id = p_class returning siege_until into v;
  return v;
end $$;

-- 村莊頁需要的全部狀態
create or replace function public.village_state(p_class uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_team integer := my_team(p_class);
  st player_state;
  out jsonb;
begin
  if v_team is null and not is_teacher(p_class) then raise exception '你不在這個班級'; end if;
  perform ensure_village(p_class, t.team) from (select distinct team from class_members where class_id = p_class and team > 0) t;
  if v_team is not null then st := ensure_player(p_class); end if;
  select jsonb_build_object(
    'my_team', v_team,
    'siege_until', (select siege_until from classes where id = p_class),
    'today', jsonb_build_object('attacks', coalesce(st.attacks, 0), 'repairs', coalesce(st.repairs, 0), 'streak', coalesce(st.streak, 0),
      'attack_cap', 5 + case when skill_unlocked(auth.uid(), 'chunking') then 1 else 0 end
                      + case when (select siege_until > now() from classes where id = p_class) then 5 else 0 end),
    'villages', coalesce((
      select jsonb_agg(jsonb_build_object(
        'team', v.team, 'hp', v.hp, 'max_hp', village_max_hp(v.levels), 'levels', to_jsonb(v.levels),
        'points', v.season_points, 'last_points', v.last_points, 'shield_until', v.shield_until,
        'members', (select count(*) from class_members m where m.class_id = p_class and m.team = v.team),
        'hits_today', (select count(*) from village_log l where l.class_id = p_class and l.target_team = v.team and l.kind = 'attack' and l.amount > 0
                         and (l.at at time zone 'Asia/Taipei')::date = tw_today())
      ) order by v.team)
      from villages v where v.class_id = p_class), '[]'::jsonb),
    'skills', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', s.id, 'name', s.name, 'kind', s.kind, 'effect', s.effect, 'th', s.th,
        'unlocked', skill_unlocked(auth.uid(), s.id),
        'progress', (select count(*) filter (where p.correct > 0) from question_keys k left join progress p on p.qid = k.qid and p.user_id = auth.uid() where k.th = s.th),
        'total', (select count(*) from question_keys k where k.th = s.th)
      ) order by s.id) from skills s), '[]'::jsonb),
    'log', coalesce((
      select jsonb_agg(x order by x->>'id' desc) from (
        select jsonb_build_object('id', l.id, 'at', l.at, 'kind', l.kind, 'from', l.from_team, 'to', l.target_team, 'amount', l.amount,
                                  'note', l.note, 'who', p.display_name) x
          from village_log l left join profiles p on p.id = l.user_id
         where l.class_id = p_class order by l.id desc limit 20) y), '[]'::jsonb)
  ) into out;
  return out;
end $$;

grant execute on function
  public.start_attempt(uuid, text, integer, text), public.resolve_attempt(bigint, integer[], smallint),
  public.upgrade_building(uuid, integer), public.start_siege(uuid, integer), public.village_state(uuid)
to authenticated;
revoke execute on function public.ensure_village(uuid, integer), public.ensure_player(uuid) from anon, authenticated, public;
-- 004：老師後台（各題答錯率、成績匯出、Excel 匯入自訂題目）

create table if not exists public.custom_questions (
  id text primary key,
  owner uuid not null references public.profiles on delete cascade,
  data jsonb not null,
  created_at timestamptz not null default now()
);
alter table public.custom_questions enable row level security;
drop policy if exists custom_read on public.custom_questions;
create policy custom_read on public.custom_questions for select to authenticated using (true);
drop policy if exists custom_delete on public.custom_questions;
create policy custom_delete on public.custom_questions for delete to authenticated using (owner = (select auth.uid()));
grant select, delete on public.custom_questions to authenticated;

-- 匯入題目：答案只存進 question_keys（學生讀不到），題目內容不含答案
create or replace function public.import_questions(p_rows jsonb) returns integer
language plpgsql security definer set search_path = public as $$
declare
  r jsonb;
  n integer := 0;
begin
  if not exists (select 1 from classes where teacher_id = auth.uid()) then raise exception '先建立一個班級，才能匯入題目'; end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    if exists (select 1 from custom_questions where id = r->>'id' and owner <> auth.uid()) then
      raise exception '題目代碼 % 已被其他老師使用', r->>'id';
    end if;
    insert into custom_questions (id, owner, data) values (r->>'id', auth.uid(), r - 'ans')
    on conflict (id) do update set data = excluded.data;
    insert into question_keys (qid, qtype, correct, th)
    values (r->>'id', r->>'t', (select array_agg(x::int) from jsonb_array_elements_text(r->'ans') x), r->>'th')
    on conflict (qid) do update set qtype = excluded.qtype, correct = excluded.correct, th = excluded.th;
    n := n + 1;
  end loop;
  return n;
end $$;

-- 自學與檢討需要自訂題目的答案（和內建題庫一樣，自學模式查得到答案；同步戰仍在伺服器計分）
create or replace function public.custom_key(p_qid text) returns integer[]
language sql stable security definer set search_path = public as $$
  select correct from question_keys where qid = p_qid and exists (select 1 from custom_questions where id = p_qid);
$$;

create or replace function public.delete_custom_question(p_id text) returns void
language plpgsql security definer set search_path = public as $$
begin
  delete from custom_questions where id = p_id and owner = auth.uid();
  if found then delete from question_keys where qid = p_id and not exists (select 1 from rounds where qid = p_id); end if;
end $$;

-- 各題答錯率：課堂同步戰＋這班學生的自學紀錄
create or replace function public.class_question_stats(p_class uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_teacher(p_class) then raise exception '只有老師看得到'; end if;
  return coalesce((
    select jsonb_agg(row_to_json(t)) from (
      select k.qid,
             coalesce(live.answered, 0) as live_answered,
             coalesce(live.correct, 0) as live_correct,
             coalesce(st.tries, 0) as study_tries,
             coalesce(st.wrong, 0) as study_wrong,
             coalesce(st.students, 0) as study_students
        from question_keys k
        left join (
          select r.qid, count(*) answered, count(*) filter (where s.is_correct) correct
            from rounds r join responses s on s.round_id = r.id
           where r.class_id = p_class group by r.qid
        ) live on live.qid = k.qid
        left join (
          select p.qid, sum(p.correct + p.wrong) tries, sum(p.wrong) wrong, count(distinct p.user_id) students
            from progress p join class_members m on m.user_id = p.user_id and m.class_id = p_class
           group by p.qid
        ) st on st.qid = k.qid
       where live.qid is not null or st.qid is not null
    ) t), '[]'::jsonb);
end $$;

-- 成績匯出：每位學生一列
create or replace function public.class_report(p_class uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_teacher(p_class) then raise exception '只有老師看得到'; end if;
  return coalesce((
    select jsonb_agg(row_to_json(t) order by t.seat_no) from (
      select m.seat_no, p.display_name, u.email, m.team, p.coins, p.xp,
             (select count(*) from responses s join rounds r on r.id = s.round_id where r.class_id = p_class and s.user_id = m.user_id) as live_answered,
             (select count(*) from responses s join rounds r on r.id = s.round_id where r.class_id = p_class and s.user_id = m.user_id and s.is_correct) as live_correct,
             (select count(*) from rounds r where r.class_id = p_class) as live_total,
             (select count(*) from progress g where g.user_id = m.user_id and g.correct > 0) as mastered,
             (select coalesce(sum(g.wrong), 0) from progress g where g.user_id = m.user_id) as wrong_total
        from class_members m
        join profiles p on p.id = m.user_id
        left join auth.users u on u.id = m.user_id
       where m.class_id = p_class
    ) t), '[]'::jsonb);
end $$;

create or replace function public.custom_keys() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_object_agg(k.qid, to_jsonb(k.correct)), '{}'::jsonb)
    from question_keys k join custom_questions c on c.id = k.qid;
$$;

grant execute on function public.custom_keys(), public.import_questions(jsonb), public.custom_key(text), public.delete_custom_question(text),
  public.class_question_stats(uuid), public.class_report(uuid) to authenticated;


-- ===== migrations_005_skills2.sql =====
-- 第二批理論技能（2026-12-29）
-- 新技能：普墨克原則、自我效能四來源（攻擊）；鷹架、間隔複習（修復）；實用智能（被動）
-- 解鎖門檻改為：該理論考古題答對一半，最多 3 題就解鎖（題庫變多後才不會太難）
-- 在 Supabase SQL Editor 整段執行一次即可，可以重複執行。

insert into public.skills (id, th, name, kind, effect) values
  ('premack', 'skinner', '普墨克原則', 'attack', '先做不喜歡的，再做喜歡的：題目改從你答對率最低的理論抽，答對傷害 ×1.7、多拿 3 金幣。'),
  ('efficacy4', 'efficacy', '自我效能四來源', 'attack', '每滿足一項傷害 +15%：①上一題答對（精熟經驗）②30 分鐘內隊友打中別隊（替代經驗）③今天有隊友修過村莊（社會說服）④押「有點把握」以上（生理情緒）。'),
  ('scaffold', 'vygotsky', '鷹架', 'repair', '在近側發展區拉隊友一把：修復 +3、你多拿 2 金幣，隊上金幣最少的隊友也拿 3 金幣。'),
  ('spaced', 'memory', '間隔複習', 'repair', '對抗遺忘曲線：題目改抽你答錯過、或 3 天以上沒碰的題，答對修復量 ×2。'),
  ('practical', 'intel', '實用智能', 'passive', '每天修復上限 +3。史坦伯格三元論：在真實情境中解決問題的能力。')
on conflict (id) do update set th = excluded.th, name = excluded.name, kind = excluded.kind, effect = excluded.effect;

create or replace function public.skill_unlocked(p_user uuid, p_skill text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((
    select count(*) filter (where p.correct > 0) >= least(ceil(count(*) / 2.0), 3) and count(*) > 0
      from skills s
      join question_keys k on k.th = s.th
      left join progress p on p.qid = k.qid and p.user_id = p_user
     where s.id = p_skill
  ), false);
$$;

create or replace function public.start_attempt(p_class uuid, p_kind text, p_target integer, p_skill text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_team integer := my_team(p_class);
  v_target villages;
  st player_state;
  v_siege boolean;
  v_cap integer;
  v_hits integer;
  v_qid text;
  v_id bigint;
  v_kind text;
  v_rcap integer;
  v_weak text;
begin
  if v_team is null then raise exception '你不在這個班級'; end if;
  if v_team = 0 then raise exception '先到課堂同步戰選一個隊伍'; end if;
  select coalesce(siege_until > now(), false) into v_siege from classes where id = p_class;
  st := ensure_player(p_class);
  perform ensure_village(p_class, v_team);

  if p_skill is not null then
    select kind into v_kind from skills where id = p_skill;
    if v_kind is null or v_kind = 'passive' or v_kind <> p_kind then raise exception '這個技能不能用在這裡'; end if;
    if not skill_unlocked(auth.uid(), p_skill) then raise exception '這個技能還沒解鎖'; end if;
  end if;

  if p_kind = 'attack' then
    if p_target = v_team then raise exception '不能攻擊自己的村莊'; end if;
    v_target := ensure_village(p_class, p_target);
    if not exists (select 1 from class_members where class_id = p_class and team = p_target) then raise exception '這一隊還沒有人'; end if;
    if v_target.shield_until > now() then
      raise exception '對方在保護中，%後才能攻擊', to_char(v_target.shield_until at time zone 'Asia/Taipei', 'MM/DD HH24:MI');
    end if;
    v_cap := 5 + (case when skill_unlocked(auth.uid(), 'chunking') then 1 else 0 end) + (case when v_siege then 5 else 0 end);
    if st.attacks >= v_cap then raise exception '今天的攻擊次數用完了（%次），明天再來', v_cap; end if;
    select count(*) into v_hits from village_log
     where class_id = p_class and target_team = p_target and kind = 'attack' and amount > 0
       and (at at time zone 'Asia/Taipei')::date = tw_today();
    if v_hits >= 15 + (case when v_siege then 10 else 0 end) then raise exception '這座村莊今天被打太多次了，換一隊吧'; end if;
    update player_state set attacks = attacks + 1 where class_id = p_class and user_id = auth.uid();
  elsif p_kind = 'repair' then
    if p_target <> v_team then raise exception '只能修復自己隊的村莊'; end if;
    v_rcap := 10 + case when skill_unlocked(auth.uid(), 'practical') then 3 else 0 end;
    if st.repairs >= v_rcap then raise exception '今天的修復次數用完了（% 次）', v_rcap; end if;
    update player_state set repairs = repairs + 1 where class_id = p_class and user_id = auth.uid();
  else
    raise exception '動作不對';
  end if;

  -- 普墨克原則：先做最不拿手的——題目從你答對率最低的理論抽
  if p_skill = 'premack' then
    select k.th into v_weak
      from question_keys k left join progress p on p.qid = k.qid and p.user_id = auth.uid()
     where k.th is not null
     group by k.th
     order by coalesce(sum(p.correct)::numeric / nullif(sum(p.correct + p.wrong), 0), 0), coalesce(sum(p.wrong), 0) desc, random()
     limit 1;
    select qid into v_qid from question_keys where th = v_weak order by random() limit 1;
  -- 間隔複習（遺忘曲線）：抽你答錯過、或 3 天以上沒碰的題
  elsif p_skill = 'spaced' then
    select p.qid into v_qid from progress p join question_keys k on k.qid = p.qid
     where p.user_id = auth.uid() and (p.last_correct = false or p.updated_at < now() - interval '3 days')
     order by (p.last_correct = false) desc, random() limit 1;
    if v_qid is null then raise exception '目前沒有要複習的題：答錯過的題，或 3 天以上沒碰的題才會出現。先換別的技能吧'; end if;
  end if;
  if v_qid is null then
    select qid into v_qid from question_keys order by random() limit 1;
  end if;
  insert into attempts (class_id, user_id, kind, target_team, qid, skill)
  values (p_class, auth.uid(), p_kind, p_target, v_qid, p_skill)
  returning id into v_id;
  return jsonb_build_object('attempt', v_id, 'qid', v_qid);
end $$;

create or replace function public.resolve_attempt(p_attempt bigint, p_choice integer[], p_confidence smallint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  a attempts;
  k question_keys;
  ok boolean;
  v_team integer;
  mine villages;
  tgt villages;
  st player_state;
  v_siege boolean;
  mult numeric := 1;
  dmg integer := 0;
  heal integer := 0;
  v_coins integer := 0;
  floor_hp integer;
  new_hp integer;
  crit boolean := false;
  notes text[] := '{}';
  src_n integer := 0;
  buddy uuid;
begin
  select * into a from attempts where id = p_attempt and user_id = auth.uid();
  if a is null then raise exception '找不到這次挑戰'; end if;
  if a.resolved then raise exception '這題已經作答過了'; end if;
  if now() > a.created_at + interval '120 seconds' then
    update attempts set resolved = true where id = a.id;
    raise exception '超過作答時間了';
  end if;
  update attempts set resolved = true where id = a.id;
  select * into k from question_keys where qid = a.qid;
  ok := (select array_agg(x order by x) from unnest(p_choice) x) = (select array_agg(x order by x) from unnest(k.correct) x);
  v_team := my_team(a.class_id);
  select coalesce(siege_until > now(), false) into v_siege from classes where id = a.class_id;
  mine := ensure_village(a.class_id, v_team);
  select * into st from player_state where class_id = a.class_id and user_id = auth.uid();

  -- 也算進自學進度（技能解鎖看這個）
  insert into progress (user_id, qid, correct, wrong, last_correct, updated_at)
  values (auth.uid(), a.qid, ok::int, (not ok)::int, ok, now())
  on conflict (user_id, qid) do update
    set correct = progress.correct + excluded.correct, wrong = progress.wrong + excluded.wrong,
        last_correct = excluded.last_correct, updated_at = now();

  if a.kind = 'attack' then
    tgt := ensure_village(a.class_id, a.target_team);
    if ok then
      mult := mult * (1 + 0.08 * mine.levels[4]) * (1 - 0.08 * tgt.levels[2]);
      if mine.season_points < tgt.season_points then mult := mult * 1.5; notes := notes || '弱者加成 ×1.5'::text; end if;
      if v_siege then mult := mult * 2; notes := notes || '攻城戰 ×2'::text; end if;
      if a.skill = 'intermittent' and random() < 0.3 then mult := mult * 2; crit := true; v_coins := v_coins + 5; notes := notes || '間歇增強爆擊 ×2'::text; end if;
      if a.skill = 'modeling' and exists (
        select 1 from village_log where class_id = a.class_id and from_team = v_team and kind = 'attack' and amount > 0
          and user_id <> auth.uid() and at > now() - interval '30 minutes') then
        mult := mult * 1.25; notes := notes || '觀察學習 ×1.25'::text;
      end if;
      if a.skill = 'metacognition' and p_confidence = 3 then mult := mult * 1.6; notes := notes || '後設認知 ×1.6'::text; end if;
      if a.skill = 'mastery' and st.streak > 0 then mult := mult * (1 + 0.1 * least(st.streak, 5)); notes := notes || format('精熟目標 +%s%%', 10 * least(st.streak, 5)); end if;
      if a.skill = 'effort' and st.after_wrong then mult := mult * 1.4; notes := notes || '努力歸因 ×1.4'::text; end if;
      if a.skill = 'premack' then mult := mult * 1.7; v_coins := v_coins + 3; notes := notes || '普墨克原則：攻下弱點 ×1.7'::text; end if;
      if a.skill = 'efficacy4' then
        src_n := (case when st.streak > 0 then 1 else 0 end)
               + (case when exists (select 1 from village_log where class_id = a.class_id and from_team = v_team and kind = 'attack' and amount > 0
                        and user_id <> auth.uid() and at > now() - interval '30 minutes') then 1 else 0 end)
               + (case when exists (select 1 from village_log where class_id = a.class_id and target_team = v_team and kind = 'repair' and amount > 0
                        and user_id <> auth.uid() and (at at time zone 'Asia/Taipei')::date = tw_today()) then 1 else 0 end)
               + (case when p_confidence >= 2 then 1 else 0 end);
        mult := mult * (1 + 0.15 * src_n); notes := notes || format('自我效能 %s/4 來源 +%s%%', src_n, 15 * src_n);
      end if;
      dmg := greatest(1, round(12 * mult));
      floor_hp := ceil(village_max_hp(tgt.levels) * 0.2);
      new_hp := greatest(floor_hp, tgt.hp - dmg);
      dmg := tgt.hp - new_hp;
      update villages set hp = new_hp,
             shield_until = case when new_hp <= floor_hp then now() + interval '1 hour' else shield_until end
       where class_id = a.class_id and team = a.target_team;
      update villages set season_points = season_points + 5 + dmg / 2 where class_id = a.class_id and team = v_team;
      v_coins := v_coins + 4 + mine.levels[5];
      update player_state set streak = streak + 1, after_wrong = false where class_id = a.class_id and user_id = auth.uid();
    else
      if a.skill = 'metacognition' and p_confidence = 3 then v_coins := -3; notes := notes || '後設認知押錯 −3'::text; end if;
      update player_state set streak = 0, after_wrong = true where class_id = a.class_id and user_id = auth.uid();
    end if;
    insert into village_log (class_id, user_id, kind, from_team, target_team, amount, note)
    values (a.class_id, auth.uid(), 'attack', v_team, a.target_team, dmg, array_to_string(notes, '・'));
  else
    if ok then
      heal := 8 + 2 * mine.levels[3];
      if a.skill = 'accommodation' then heal := round(heal * 1.5); notes := notes || '調適 ×1.5'::text; end if;
      if a.skill = 'regard' then heal := heal + 5; v_coins := v_coins + 2; notes := notes || '無條件積極關注 +5'::text; end if;
      if a.skill = 'spaced' then heal := heal * 2; notes := notes || '間隔複習 ×2'::text; end if;
      if a.skill = 'scaffold' then
        heal := heal + 3; v_coins := v_coins + 2;
        select m.user_id into buddy from class_members m join profiles pr on pr.id = m.user_id
         where m.class_id = a.class_id and m.team = v_team and m.user_id <> auth.uid()
         order by pr.coins, random() limit 1;
        if buddy is not null then
          update profiles set coins = coins + 3 where id = buddy;
          notes := notes || '鷹架：隊上金幣最少的隊友 +3'::text;
        else notes := notes || '鷹架 +3'::text; end if;
      end if;
      heal := least(heal, village_max_hp(mine.levels) - mine.hp);
      update villages set hp = hp + heal, season_points = season_points + 3 where class_id = a.class_id and team = v_team;
      v_coins := v_coins + 3 + mine.levels[5];
      update player_state set streak = streak + 1, after_wrong = false where class_id = a.class_id and user_id = auth.uid();
    else
      update player_state set streak = 0, after_wrong = true where class_id = a.class_id and user_id = auth.uid();
    end if;
    insert into village_log (class_id, user_id, kind, from_team, target_team, amount, note)
    values (a.class_id, auth.uid(), 'repair', v_team, v_team, heal, array_to_string(notes, '・'));
  end if;

  update profiles set coins = greatest(0, profiles.coins + v_coins), xp = xp + case when ok then 3 else 1 end where id = auth.uid();
  return jsonb_build_object('correct', ok, 'key', to_jsonb(k.correct), 'damage', dmg, 'heal', heal, 'coins', v_coins, 'crit', crit, 'notes', to_jsonb(notes));
end $$;

grant execute on function public.start_attempt(uuid, text, integer, text) to authenticated;
grant execute on function public.resolve_attempt(bigint, integer[], smallint) to authenticated;


-- ===== migrations_006_session_settings.sql =====
-- 006：老師每一場回合戰的設定（2026-12-29）
--   · 班級人數上限、隊伍數（2～8 隊）、每隊人數上限
--   · 分隊方式：學生自由選，或老師隨機分配
--   · 「開始新的一場」會重新開放分隊；出第一題時自動鎖定隊伍
-- 在 Supabase SQL Editor 整段執行一次即可，可以重複執行。

alter table public.classes add column if not exists max_members integer not null default 60;
alter table public.classes add column if not exists team_count integer not null default 8;
alter table public.classes add column if not exists team_size integer not null default 10;
alter table public.classes add column if not exists team_mode text not null default 'free';
do $$ begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'classes' and column_name = 'lobby') then
    alter table public.classes add column lobby boolean not null default true;
    -- 已經出過題的舊班級：維持「已開始」，不要突然又開放換隊
    update public.classes c set lobby = false where exists (select 1 from public.rounds r where r.class_id = c.id);
  end if;
end $$;
alter table public.classes drop constraint if exists classes_settings_check;
alter table public.classes add constraint classes_settings_check check (
  max_members between 1 and 200 and team_count between 2 and 8 and team_size between 2 and 30 and team_mode in ('free', 'random'));

-- 把還沒分隊的學生放進人最少、還沒滿的隊（隨機分隊時用）
create or replace function public.place_in_smallest_team(p_class uuid, p_user uuid) returns integer
language plpgsql security definer set search_path = public as $$
declare
  c classes;
  t integer;
begin
  select * into c from classes where id = p_class;
  select g.t into t
    from generate_series(1, c.team_count) g(t)
    left join class_members m on m.class_id = p_class and m.team = g.t
   group by g.t
  having count(m.user_id) < c.team_size
   order by count(m.user_id), random()
   limit 1;
  update class_members set team = coalesce(t, 0) where class_id = p_class and user_id = p_user;
  return coalesce(t, 0);
end $$;
revoke execute on function public.place_in_smallest_team(uuid, uuid) from anon, authenticated, public;

create or replace function public.join_class(p_code text, p_seat integer) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  c classes;
  is_new boolean;
begin
  if auth.uid() is null then raise exception '請先登入'; end if;
  select * into c from classes where code = upper(trim(p_code));
  if c.id is null then raise exception '找不到這個班級代碼'; end if;
  if exists (select 1 from class_members where class_id = c.id and seat_no = p_seat and user_id <> auth.uid()) then
    raise exception '這個座號已經有人用了';
  end if;
  is_new := not exists (select 1 from class_members where class_id = c.id and user_id = auth.uid());
  if is_new and (select count(*) from class_members where class_id = c.id) >= c.max_members then
    raise exception '這個班級已經滿了（上限 % 人），請找老師', c.max_members;
  end if;
  insert into class_members (class_id, user_id, seat_no, team)
  values (c.id, auth.uid(), p_seat, 0)
  on conflict (class_id, user_id) do update set seat_no = excluded.seat_no;
  if is_new and c.lobby and c.team_mode = 'random' then
    perform place_in_smallest_team(c.id, auth.uid());
  end if;
  return c.id;
end $$;

create or replace function public.choose_team(p_class uuid, p_team integer) returns void
language plpgsql security definer set search_path = public as $$
declare
  c classes;
begin
  if not is_member(p_class) then raise exception '你不在這個班級'; end if;
  select * into c from classes where id = p_class;
  if not c.lobby then raise exception '這一場已經開始，不能換隊伍了'; end if;
  if c.team_mode = 'random' then raise exception '這一場由老師隨機分隊'; end if;
  if p_team not between 1 and c.team_count then raise exception '這一場只有 % 隊', c.team_count; end if;
  if (select count(*) from class_members where class_id = p_class and team = p_team and user_id <> auth.uid()) >= c.team_size then
    raise exception '這一隊已經滿了（每隊 % 人）', c.team_size;
  end if;
  update class_members set team = p_team where class_id = p_class and user_id = auth.uid();
end $$;

-- 老師套用設定：開始新的一場（重新開放分隊）
create or replace function public.set_class_settings(
  p_class uuid, p_max integer, p_teams integer, p_size integer, p_mode text, p_regroup boolean
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  n integer;
  r record;
  i integer := 0;
begin
  if not is_teacher(p_class) then raise exception '只有這個班的老師可以設定'; end if;
  if p_teams not between 2 and 8 then raise exception '隊伍數要在 2～8 隊之間'; end if;
  if p_size not between 2 and 30 then raise exception '每隊人數上限要在 2～30 人之間'; end if;
  if p_max not between 1 and 200 then raise exception '班級人數上限要在 1～200 人之間'; end if;
  if p_mode not in ('free', 'random') then raise exception '分隊方式不對'; end if;
  select count(*) into n from class_members where class_id = p_class;
  if n > p_max then raise exception '班上已經有 % 人，人數上限不能比這個少', n; end if;
  if n > p_teams * p_size then
    raise exception '% 隊 × 每隊 % 人只能放 % 人，班上有 % 人，請多開幾隊或提高每隊上限', p_teams, p_size, p_teams * p_size, n;
  end if;

  update classes set max_members = p_max, team_count = p_teams, team_size = p_size, team_mode = p_mode, lobby = true
   where id = p_class;
  perform reveal_round(id) from rounds where class_id = p_class and status = 'open';

  if p_regroup then
    update class_members set team = 0 where class_id = p_class;
  else
    -- 隊伍變少：多出來那幾隊的人變成未分隊
    update class_members set team = 0 where class_id = p_class and team > p_teams;
    -- 每隊上限變小：超過的人（座號大的）變成未分隊
    update class_members m set team = 0
      from (select user_id, row_number() over (partition by team order by seat_no) rn
              from class_members where class_id = p_class and team > 0) x
     where m.class_id = p_class and m.user_id = x.user_id and x.rn > p_size;
  end if;

  if p_mode = 'random' then
    if p_regroup then
      -- 打散後依序平均分到各隊
      for r in select user_id from class_members where class_id = p_class order by random() loop
        update class_members set team = (i % p_teams) + 1 where class_id = p_class and user_id = r.user_id;
        i := i + 1;
      end loop;
    else
      for r in select user_id from class_members where class_id = p_class and team = 0 order by random() loop
        perform place_in_smallest_team(p_class, r.user_id);
      end loop;
    end if;
  end if;

  return (select jsonb_build_object('max_members', max_members, 'team_count', team_count, 'team_size', team_size,
                                    'team_mode', team_mode, 'lobby', lobby) from classes where id = p_class);
end $$;

-- 開賽檢查：回傳要先解決的問題，沒有問題回傳 null
create or replace function public.start_problems(p_class uuid) returns text
language sql stable security definer set search_path = public as $$
  with c as (select * from classes where id = p_class)
  select nullif(concat_ws('；',
    (select case when count(*) > 0 then format('還有 %s 人沒分到隊伍', count(*)) end
       from class_members m, c where m.class_id = p_class and (m.team = 0 or m.team > c.team_count)),
    (select case when count(*) > 0 then '第 ' || string_agg(team::text, '、' order by team) || ' 隊只有 1 人，每隊至少要 2 人' end
       from (select team from class_members m, c where m.class_id = p_class and m.team between 1 and c.team_count
              group by team having count(*) = 1) t),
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
  -- 這一場的第一題：先檢查隊伍，沒問題就鎖定分隊
  if (select lobby from classes where id = p_class) then
    v_problem := start_problems(p_class);
    if v_problem is not null then raise exception '還不能開始：%', v_problem; end if;
    update classes set lobby = false where id = p_class;
  end if;
  perform reveal_round(id) from rounds where class_id = p_class and status = 'open';
  insert into rounds (class_id, qid, closes_at)
  values (p_class, p_qid, now() + make_interval(secs => greatest(10, least(p_seconds, 300))))
  returning * into v_row;
  return v_row;
end $$;

grant execute on function public.set_class_settings(uuid, integer, integer, integer, text, boolean),
  public.choose_team(uuid, integer), public.start_problems(uuid),
  public.join_class(text, integer), public.open_round(uuid, text, integer) to authenticated;


-- ===== migrations_007_team_min.sql =====
-- 007：每隊最少人數可以設定（1 人就能開始，方便測試）（2026-12-29）
-- 在 Supabase SQL Editor 整段執行一次即可，可以重複執行。

alter table public.classes add column if not exists team_min integer not null default 2;
alter table public.classes drop constraint if exists classes_team_min_check;
alter table public.classes add constraint classes_team_min_check check (team_min between 1 and 30);

drop function if exists public.set_class_settings(uuid, integer, integer, integer, text, boolean);

create or replace function public.set_class_settings(
  p_class uuid, p_max integer, p_teams integer, p_size integer, p_mode text, p_regroup boolean, p_min integer default 2
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  n integer;
  r record;
  i integer := 0;
begin
  if not is_teacher(p_class) then raise exception '只有這個班的老師可以設定'; end if;
  if p_teams not between 2 and 8 then raise exception '隊伍數要在 2～8 隊之間'; end if;
  if p_size not between 2 and 30 then raise exception '每隊人數上限要在 2～30 人之間'; end if;
  if p_min not between 1 and p_size then raise exception '每隊最少人數要在 1～% 人之間（不能超過每隊上限）', p_size; end if;
  if p_max not between 1 and 200 then raise exception '班級人數上限要在 1～200 人之間'; end if;
  if p_mode not in ('free', 'random') then raise exception '分隊方式不對'; end if;
  select count(*) into n from class_members where class_id = p_class;
  if n > p_max then raise exception '班上已經有 % 人，人數上限不能比這個少', n; end if;
  if n > p_teams * p_size then
    raise exception '% 隊 × 每隊 % 人只能放 % 人，班上有 % 人，請多開幾隊或提高每隊上限', p_teams, p_size, p_teams * p_size, n;
  end if;

  update classes set max_members = p_max, team_count = p_teams, team_size = p_size, team_min = p_min, team_mode = p_mode, lobby = true
   where id = p_class;
  perform reveal_round(id) from rounds where class_id = p_class and status = 'open';

  if p_regroup then
    update class_members set team = 0 where class_id = p_class;
  else
    update class_members set team = 0 where class_id = p_class and team > p_teams;
    update class_members m set team = 0
      from (select user_id, row_number() over (partition by team order by seat_no) rn
              from class_members where class_id = p_class and team > 0) x
     where m.class_id = p_class and m.user_id = x.user_id and x.rn > p_size;
  end if;

  if p_mode = 'random' then
    if p_regroup then
      for r in select user_id from class_members where class_id = p_class order by random() loop
        update class_members set team = (i % p_teams) + 1 where class_id = p_class and user_id = r.user_id;
        i := i + 1;
      end loop;
    else
      for r in select user_id from class_members where class_id = p_class and team = 0 order by random() loop
        perform place_in_smallest_team(p_class, r.user_id);
      end loop;
    end if;
  end if;

  return (select jsonb_build_object('max_members', max_members, 'team_count', team_count, 'team_size', team_size,
                                    'team_min', team_min, 'team_mode', team_mode, 'lobby', lobby) from classes where id = p_class);
end $$;

-- 開賽檢查：每個有人的隊伍要達到「每隊最少人數」
create or replace function public.start_problems(p_class uuid) returns text
language sql stable security definer set search_path = public as $$
  with c as (select * from classes where id = p_class)
  select nullif(concat_ws('；',
    (select case when count(*) > 0 then format('還有 %s 人沒分到隊伍', count(*)) end
       from class_members m, c where m.class_id = p_class and (m.team = 0 or m.team > c.team_count)),
    (select case when count(*) > 0 then '第 ' || string_agg(team::text, '、' order by team) || format(' 隊人數不足，每隊至少要 %s 人', min(n_min)) end
       from (select m.team, count(*) n, max(c.team_min) n_min from class_members m, c
              where m.class_id = p_class and m.team between 1 and c.team_count
              group by m.team having count(*) < max(c.team_min)) t),
    (select case when count(*) = 0 then '還沒有學生加入' end from class_members where class_id = p_class)
  ), '');
$$;

grant execute on function public.set_class_settings(uuid, integer, integer, integer, text, boolean, integer),
  public.start_problems(uuid) to authenticated;


-- ===== migrations_008_roles.sql =====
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


-- ===== migrations_009_kahoot.sql =====
-- 009：Kahoot 式計分與排行榜（2026-12-29）
--   · 每題分數：答對最多 1000 分，越快越高（最慢也有 500 分）；連續答對每題再加 100，最多 +500
--   · 分數只算「這一場」：老師按「套用並開始新的一場」就重新計分（金幣照舊，用來蓋建築）
--   · 排行榜只計算已揭曉的題目，作答中看不到分數
-- 在 Supabase SQL Editor 整段執行一次即可，可以重複執行。

alter table public.responses add column if not exists points integer not null default 0;
alter table public.responses add column if not exists streak integer not null default 0;
alter table public.classes add column if not exists session_started_at timestamptz not null default now();

-- 回到分隊狀態（開新的一場）就重新開始計分
create or replace function public.classes_session_reset() returns trigger
language plpgsql as $$
begin
  if new.lobby and not coalesce(old.lobby, false) then
    new.session_started_at := now();
  end if;
  return new;
end $$;
drop trigger if exists classes_session_reset on public.classes;
create trigger classes_session_reset before update of lobby on public.classes
  for each row execute function public.classes_session_reset();

create or replace function public.submit_answer(p_round bigint, p_choice integer[], p_confidence smallint) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_round rounds;
  v_key question_keys;
  v_ok boolean;
  v_total numeric;
  v_left numeric;
  v_coins integer;
  v_points integer := 0;
  v_streak integer := 0;
  v_prev responses;
  v_prev_round bigint;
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
  v_total := extract(epoch from v_round.closes_at - v_round.opened_at);
  v_left := greatest(0, extract(epoch from v_round.closes_at - now()));
  -- 後設認知：先押有把握程度。答對越有把握賺越多，答錯越有把握扣越多（金幣）
  if v_ok then
    v_coins := round((10 + 5 * v_left / nullif(v_total, 0)) * (array[1, 1.5, 2])[p_confidence]);
  else
    v_coins := -(array[0, 2, 5])[p_confidence];
  end if;
  -- 連對：看這一場的上一題自己有沒有答對（沒作答就中斷）
  select r.id into v_prev_round from rounds r, classes c
   where r.class_id = v_round.class_id and c.id = r.class_id and r.id < v_round.id and r.opened_at >= c.session_started_at
   order by r.id desc limit 1;
  if v_prev_round is not null then
    select * into v_prev from responses where round_id = v_prev_round and user_id = auth.uid();
  end if;
  if v_ok then
    v_streak := case when v_prev.is_correct then v_prev.streak + 1 else 1 end;
    v_points := round(1000 * (1 - 0.5 * (1 - v_left / nullif(v_total, 0)))) + 100 * least(v_streak - 1, 5);
  end if;
  insert into responses (round_id, user_id, choice, confidence, is_correct, coins, points, streak)
  values (p_round, auth.uid(), p_choice, p_confidence, v_ok, v_coins, v_points, v_streak);
exception when unique_violation then
  raise exception '你已經作答過了';
end $$;

-- 這一場的排行榜：總分、名次、上一題之前的名次（看升降）
create or replace function public.session_board(p_class uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  v_last bigint;
begin
  if not (is_member(p_class) or is_teacher(p_class)) then raise exception '你不在這個班級'; end if;
  select r.id into v_last from rounds r, classes c
   where r.class_id = p_class and c.id = p_class and r.status = 'revealed' and r.opened_at >= c.session_started_at
   order by r.id desc limit 1;
  return coalesce((
    select jsonb_agg(row_to_json(t) order by t.rank, t.seat_no) from (
      select x.*,
             rank() over (order by x.points desc) as rank,
             rank() over (order by x.points - x.last_points desc) as prev_rank
        from (
          select m.user_id, p.display_name, m.seat_no, m.team,
                 coalesce(sum(s.points), 0)::int as points,
                 coalesce(sum(s.points) filter (where s.round_id = v_last), 0)::int as last_points,
                 coalesce(max(s.streak) filter (where s.round_id = v_last), 0)::int as streak,
                 count(s.round_id) filter (where s.is_correct)::int as correct
            from class_members m
            join profiles p on p.id = m.user_id
            left join (
              select s.* from responses s join rounds r on r.id = s.round_id join classes c on c.id = r.class_id
               where r.class_id = p_class and r.status = 'revealed' and r.opened_at >= c.session_started_at
            ) s on s.user_id = m.user_id
           where m.class_id = p_class
           group by m.user_id, p.display_name, m.seat_no, m.team
        ) x
    ) t), '[]'::jsonb);
end $$;

grant execute on function public.submit_answer(bigint, integer[], smallint), public.session_board(uuid) to authenticated;


-- ===== migrations_010_decay_jobs.sql =====
-- 010：建築耗損（遺忘曲線）與多元智能職業（2027-01-02）
--   · 建築記憶度依艾賓豪斯遺忘曲線下降：R = e^(−天數 ÷ 穩定度)，穩定度 = 1.5 ×（1 + 複習天數）
--     記憶度 60% 以上建築效果全開、30～59% 效果減半、低於 30% 效果失效；建築等級不會掉，糧倉血量上限不受影響
--     隊上任何人攻擊或修復答對，就算全隊複習一次（每天算一天）
--   · 多元智能職業：答對 1 題智力理論後可以選，每季（每週）可以換一次
-- 在 Supabase SQL Editor 整段執行一次即可，可以重複執行。

alter table public.villages add column if not exists last_review_at timestamptz not null default now();
alter table public.villages add column if not exists review_days integer not null default 0;
alter table public.villages add column if not exists review_day date;
alter table public.player_state add column if not exists job text;
alter table public.player_state add column if not exists job_season text;

create or replace function public.village_fresh(v public.villages) returns numeric
language sql stable set search_path = public as $$
  select round(exp(-(extract(epoch from now() - v.last_review_at) / 86400.0) / (1.5 * (1 + v.review_days)))::numeric, 3);
$$;

create or replace function public.fresh_factor(v public.villages) returns numeric
language sql stable set search_path = public as $$
  select case when village_fresh(v) >= 0.6 then 1 when village_fresh(v) >= 0.3 then 0.5 else 0 end::numeric;
$$;

create or replace function public.eff_lv(v public.villages, i integer) returns numeric
language sql stable set search_path = public as $$
  select coalesce(v.levels[i], 0) * fresh_factor(v);
$$;

create table if not exists public.jobs (
  id text primary key,
  name text not null,
  effect text not null,
  sort integer not null
);
alter table public.jobs enable row level security;
drop policy if exists jobs_read on public.jobs;
create policy jobs_read on public.jobs for select to authenticated using (true);
insert into public.jobs (id, name, effect, sort) values
  ('linguistic', '語文智能・說書人', '修復量 +2。用文字把知識講清楚，村莊修得更牢。', 1),
  ('logical', '邏輯數學智能・軍師', '攻擊傷害 ×1.1。推理精準，一擊命中要害。', 2),
  ('spatial', '空間智能・建築師', '蓋建築少花 10% 金幣。腦中先有藍圖，材料不浪費。', 3),
  ('bodily', '肢體動覺智能・先鋒', '每天攻擊上限 +1。動作快、體力好，多衝一次。', 4),
  ('musical', '音樂智能・鼓手', '上一題答對時，攻擊傷害再 ×1.1。跟上節奏就停不下來。', 5),
  ('interpersonal', '人際智能・外交官', '修復答對時，隊上每位隊友各拿 1 金幣。懂得照顧團隊。', 6),
  ('intrapersonal', '內省智能・哲學家', '答錯也拿 1 金幣，後設認知押錯不扣錢。從錯誤中反思。', 7),
  ('naturalist', '自然觀察智能・探險家', '每次答對多拿 2 金幣。善於分類與發現，處處有收穫。', 8)
on conflict (id) do update set name = excluded.name, effect = excluded.effect, sort = excluded.sort;

create or replace function public.set_job(p_class uuid, p_job text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  st player_state;
begin
  if not is_member(p_class) then raise exception '你不在這個班級'; end if;
  if not exists (select 1 from jobs where id = p_job) then raise exception '沒有這個職業'; end if;
  if not exists (select 1 from progress p join question_keys k on k.qid = p.qid
                  where p.user_id = auth.uid() and k.th = 'intel' and p.correct > 0) then
    raise exception '先答對 1 題「智力理論」的考古題，才能選職業';
  end if;
  st := ensure_player(p_class);
  if st.job is not null and st.job_season = tw_season() and st.job <> p_job then
    raise exception '這一季已經選過職業了，下週一換季後才能換';
  end if;
  update player_state set job = p_job, job_season = tw_season() where class_id = p_class and user_id = auth.uid();
  return jsonb_build_object('job', p_job, 'season', tw_season());
end $$;

-- 村莊頁額外資訊：各隊建築記憶度、我的職業、職業清單
create or replace function public.village_extra(p_class uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  st player_state;
begin
  if not (is_member(p_class) or is_teacher(p_class)) then raise exception '你不在這個班級'; end if;
  select * into st from player_state where class_id = p_class and user_id = auth.uid();
  return jsonb_build_object(
    'fresh', coalesce((select jsonb_object_agg(v.team::text, jsonb_build_object(
                'fresh', village_fresh(v), 'factor', fresh_factor(v), 'review_days', v.review_days, 'last_review_at', v.last_review_at))
              from villages v where v.class_id = p_class), '{}'::jsonb),
    'job', st.job,
    'job_locked', st.job is not null and st.job_season = tw_season(),
    'can_pick', exists (select 1 from progress p join question_keys k on k.qid = p.qid
                         where p.user_id = auth.uid() and k.th = 'intel' and p.correct > 0),
    'jobs', (select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'effect', effect) order by sort) from jobs)
  );
end $$;

create or replace function public.start_attempt(p_class uuid, p_kind text, p_target integer, p_skill text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_team integer := my_team(p_class);
  v_target villages;
  st player_state;
  v_siege boolean;
  v_cap integer;
  v_hits integer;
  v_qid text;
  v_id bigint;
  v_kind text;
  v_rcap integer;
  v_weak text;
begin
  if v_team is null then raise exception '你不在這個班級'; end if;
  if v_team = 0 then raise exception '先到課堂同步戰選一個隊伍'; end if;
  select coalesce(siege_until > now(), false) into v_siege from classes where id = p_class;
  st := ensure_player(p_class);
  perform ensure_village(p_class, v_team);

  if p_skill is not null then
    select kind into v_kind from skills where id = p_skill;
    if v_kind is null or v_kind = 'passive' or v_kind <> p_kind then raise exception '這個技能不能用在這裡'; end if;
    if not skill_unlocked(auth.uid(), p_skill) then raise exception '這個技能還沒解鎖'; end if;
  end if;

  if p_kind = 'attack' then
    if p_target = v_team then raise exception '不能攻擊自己的村莊'; end if;
    v_target := ensure_village(p_class, p_target);
    if not exists (select 1 from class_members where class_id = p_class and team = p_target) then raise exception '這一隊還沒有人'; end if;
    if v_target.shield_until > now() then
      raise exception '對方在保護中，%後才能攻擊', to_char(v_target.shield_until at time zone 'Asia/Taipei', 'MM/DD HH24:MI');
    end if;
    v_cap := 5 + (case when skill_unlocked(auth.uid(), 'chunking') then 1 else 0 end) + (case when v_siege then 5 else 0 end)
           + (case when st.job = 'bodily' then 1 else 0 end);
    if st.attacks >= v_cap then raise exception '今天的攻擊次數用完了（%次），明天再來', v_cap; end if;
    select count(*) into v_hits from village_log
     where class_id = p_class and target_team = p_target and kind = 'attack' and amount > 0
       and (at at time zone 'Asia/Taipei')::date = tw_today();
    if v_hits >= 15 + (case when v_siege then 10 else 0 end) then raise exception '這座村莊今天被打太多次了，換一隊吧'; end if;
    update player_state set attacks = attacks + 1 where class_id = p_class and user_id = auth.uid();
  elsif p_kind = 'repair' then
    if p_target <> v_team then raise exception '只能修復自己隊的村莊'; end if;
    v_rcap := 10 + case when skill_unlocked(auth.uid(), 'practical') then 3 else 0 end;
    if st.repairs >= v_rcap then raise exception '今天的修復次數用完了（% 次）', v_rcap; end if;
    update player_state set repairs = repairs + 1 where class_id = p_class and user_id = auth.uid();
  else
    raise exception '動作不對';
  end if;

  -- 普墨克原則：先做最不拿手的——題目從你答對率最低的理論抽
  if p_skill = 'premack' then
    select k.th into v_weak
      from question_keys k left join progress p on p.qid = k.qid and p.user_id = auth.uid()
     where k.th is not null
     group by k.th
     order by coalesce(sum(p.correct)::numeric / nullif(sum(p.correct + p.wrong), 0), 0), coalesce(sum(p.wrong), 0) desc, random()
     limit 1;
    select qid into v_qid from question_keys where th = v_weak order by random() limit 1;
  -- 間隔複習（遺忘曲線）：抽你答錯過、或 3 天以上沒碰的題
  elsif p_skill = 'spaced' then
    select p.qid into v_qid from progress p join question_keys k on k.qid = p.qid
     where p.user_id = auth.uid() and (p.last_correct = false or p.updated_at < now() - interval '3 days')
     order by (p.last_correct = false) desc, random() limit 1;
    if v_qid is null then raise exception '目前沒有要複習的題：答錯過的題，或 3 天以上沒碰的題才會出現。先換別的技能吧'; end if;
  end if;
  if v_qid is null then
    select qid into v_qid from question_keys order by random() limit 1;
  end if;
  insert into attempts (class_id, user_id, kind, target_team, qid, skill)
  values (p_class, auth.uid(), p_kind, p_target, v_qid, p_skill)
  returning id into v_id;
  return jsonb_build_object('attempt', v_id, 'qid', v_qid);
end $$;

create or replace function public.resolve_attempt(p_attempt bigint, p_choice integer[], p_confidence smallint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  a attempts;
  k question_keys;
  ok boolean;
  v_team integer;
  mine villages;
  tgt villages;
  st player_state;
  v_siege boolean;
  mult numeric := 1;
  dmg integer := 0;
  heal integer := 0;
  v_coins integer := 0;
  floor_hp integer;
  new_hp integer;
  crit boolean := false;
  notes text[] := '{}';
  src_n integer := 0;
  buddy uuid;
  v_job text;
begin
  select * into a from attempts where id = p_attempt and user_id = auth.uid();
  if a is null then raise exception '找不到這次挑戰'; end if;
  if a.resolved then raise exception '這題已經作答過了'; end if;
  if now() > a.created_at + interval '120 seconds' then
    update attempts set resolved = true where id = a.id;
    raise exception '超過作答時間了';
  end if;
  update attempts set resolved = true where id = a.id;
  select * into k from question_keys where qid = a.qid;
  ok := (select array_agg(x order by x) from unnest(p_choice) x) = (select array_agg(x order by x) from unnest(k.correct) x);
  v_team := my_team(a.class_id);
  select coalesce(siege_until > now(), false) into v_siege from classes where id = a.class_id;
  mine := ensure_village(a.class_id, v_team);
  select * into st from player_state where class_id = a.class_id and user_id = auth.uid();
  v_job := coalesce(st.job, '');

  -- 也算進自學進度（技能解鎖看這個）
  insert into progress (user_id, qid, correct, wrong, last_correct, updated_at)
  values (auth.uid(), a.qid, ok::int, (not ok)::int, ok, now())
  on conflict (user_id, qid) do update
    set correct = progress.correct + excluded.correct, wrong = progress.wrong + excluded.wrong,
        last_correct = excluded.last_correct, updated_at = now();

  if fresh_factor(mine) < 1 then notes := notes || format('建築記憶度 %s%%：效果%s', round(100 * village_fresh(mine)), case when fresh_factor(mine) = 0 then '失效' else '減半' end); end if;
  if a.kind = 'attack' then
    tgt := ensure_village(a.class_id, a.target_team);
    if ok then
      mult := mult * (1 + 0.08 * eff_lv(mine, 4)) * (1 - 0.08 * eff_lv(tgt, 2));
      if v_job = 'logical' then mult := mult * 1.1; notes := notes || '邏輯數學 ×1.1'::text; end if;
      if v_job = 'musical' and st.streak > 0 then mult := mult * 1.1; notes := notes || '音樂：節奏連擊 ×1.1'::text; end if;
      if mine.season_points < tgt.season_points then mult := mult * 1.5; notes := notes || '弱者加成 ×1.5'::text; end if;
      if v_siege then mult := mult * 2; notes := notes || '攻城戰 ×2'::text; end if;
      if a.skill = 'intermittent' and random() < 0.3 then mult := mult * 2; crit := true; v_coins := v_coins + 5; notes := notes || '間歇增強爆擊 ×2'::text; end if;
      if a.skill = 'modeling' and exists (
        select 1 from village_log where class_id = a.class_id and from_team = v_team and kind = 'attack' and amount > 0
          and user_id <> auth.uid() and at > now() - interval '30 minutes') then
        mult := mult * 1.25; notes := notes || '觀察學習 ×1.25'::text;
      end if;
      if a.skill = 'metacognition' and p_confidence = 3 then mult := mult * 1.6; notes := notes || '後設認知 ×1.6'::text; end if;
      if a.skill = 'mastery' and st.streak > 0 then mult := mult * (1 + 0.1 * least(st.streak, 5)); notes := notes || format('精熟目標 +%s%%', 10 * least(st.streak, 5)); end if;
      if a.skill = 'effort' and st.after_wrong then mult := mult * 1.4; notes := notes || '努力歸因 ×1.4'::text; end if;
      if a.skill = 'premack' then mult := mult * 1.7; v_coins := v_coins + 3; notes := notes || '普墨克原則：攻下弱點 ×1.7'::text; end if;
      if a.skill = 'efficacy4' then
        src_n := (case when st.streak > 0 then 1 else 0 end)
               + (case when exists (select 1 from village_log where class_id = a.class_id and from_team = v_team and kind = 'attack' and amount > 0
                        and user_id <> auth.uid() and at > now() - interval '30 minutes') then 1 else 0 end)
               + (case when exists (select 1 from village_log where class_id = a.class_id and target_team = v_team and kind = 'repair' and amount > 0
                        and user_id <> auth.uid() and (at at time zone 'Asia/Taipei')::date = tw_today()) then 1 else 0 end)
               + (case when p_confidence >= 2 then 1 else 0 end);
        mult := mult * (1 + 0.15 * src_n); notes := notes || format('自我效能 %s/4 來源 +%s%%', src_n, 15 * src_n);
      end if;
      dmg := greatest(1, round(12 * mult));
      floor_hp := ceil(village_max_hp(tgt.levels) * 0.2);
      new_hp := greatest(floor_hp, tgt.hp - dmg);
      dmg := tgt.hp - new_hp;
      update villages set hp = new_hp,
             shield_until = case when new_hp <= floor_hp then now() + interval '1 hour' else shield_until end
       where class_id = a.class_id and team = a.target_team;
      update villages set season_points = season_points + 5 + dmg / 2 where class_id = a.class_id and team = v_team;
      v_coins := v_coins + 4 + floor(eff_lv(mine, 5))::int;
      update player_state set streak = streak + 1, after_wrong = false where class_id = a.class_id and user_id = auth.uid();
    else
      if a.skill = 'metacognition' and p_confidence = 3 and v_job <> 'intrapersonal' then v_coins := -3; notes := notes || '後設認知押錯 −3'::text; end if;
      if v_job = 'intrapersonal' then v_coins := v_coins + 1; notes := notes || '內省：從錯誤中反思 +1'::text; end if;
      update player_state set streak = 0, after_wrong = true where class_id = a.class_id and user_id = auth.uid();
    end if;
    insert into village_log (class_id, user_id, kind, from_team, target_team, amount, note)
    values (a.class_id, auth.uid(), 'attack', v_team, a.target_team, dmg, array_to_string(notes, '・'));
  else
    if ok then
      heal := 8 + round(2 * eff_lv(mine, 3))::int;
      if v_job = 'linguistic' then heal := heal + 2; notes := notes || '語文 +2'::text; end if;
      if a.skill = 'accommodation' then heal := round(heal * 1.5); notes := notes || '調適 ×1.5'::text; end if;
      if a.skill = 'regard' then heal := heal + 5; v_coins := v_coins + 2; notes := notes || '無條件積極關注 +5'::text; end if;
      if a.skill = 'spaced' then heal := heal * 2; notes := notes || '間隔複習 ×2'::text; end if;
      if a.skill = 'scaffold' then
        heal := heal + 3; v_coins := v_coins + 2;
        select m.user_id into buddy from class_members m join profiles pr on pr.id = m.user_id
         where m.class_id = a.class_id and m.team = v_team and m.user_id <> auth.uid()
         order by pr.coins, random() limit 1;
        if buddy is not null then
          update profiles set coins = coins + 3 where id = buddy;
          notes := notes || '鷹架：隊上金幣最少的隊友 +3'::text;
        else notes := notes || '鷹架 +3'::text; end if;
      end if;
      heal := least(heal, village_max_hp(mine.levels) - mine.hp);
      update villages set hp = hp + heal, season_points = season_points + 3 where class_id = a.class_id and team = v_team;
      v_coins := v_coins + 3 + floor(eff_lv(mine, 5))::int;
      if v_job = 'interpersonal' then
        update profiles set coins = coins + 1
         where id in (select user_id from class_members where class_id = a.class_id and team = v_team and user_id <> auth.uid());
        notes := notes || '人際：隊友每人 +1 金幣'::text;
      end if;
      update player_state set streak = streak + 1, after_wrong = false where class_id = a.class_id and user_id = auth.uid();
    else
      if v_job = 'intrapersonal' then v_coins := v_coins + 1; notes := notes || '內省：從錯誤中反思 +1'::text; end if;
      update player_state set streak = 0, after_wrong = true where class_id = a.class_id and user_id = auth.uid();
    end if;
    insert into village_log (class_id, user_id, kind, from_team, target_team, amount, note)
    values (a.class_id, auth.uid(), 'repair', v_team, v_team, heal, array_to_string(notes, '・'));
  end if;

  if ok and v_job = 'naturalist' then v_coins := v_coins + 2; notes := notes || '自然觀察 +2 金幣'::text; end if;
  -- 遺忘曲線：隊上有人答對，就算全隊複習一次（每天算一次，複習天數越多忘得越慢）
  if ok then
    update villages
       set last_review_at = now(),
           review_days = review_days + case when review_day is distinct from tw_today() then 1 else 0 end,
           review_day = tw_today()
     where class_id = a.class_id and team = v_team;
  end if;
  update profiles set coins = greatest(0, profiles.coins + v_coins), xp = xp + case when ok then 3 else 1 end where id = auth.uid();
  return jsonb_build_object('correct', ok, 'key', to_jsonb(k.correct), 'damage', dmg, 'heal', heal, 'coins', v_coins, 'crit', crit, 'notes', to_jsonb(notes));
end $$;

create or replace function public.upgrade_building(p_class uuid, p_tier integer) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_team integer := my_team(p_class);
  v villages;
  lv integer;
  cost integer;
  have integer;
  names text[] := array['糧倉（生理需求）', '城牆（安全需求）', '廣場（愛與隸屬）', '學堂（尊重需求）', '燈塔（自我實現）'];
begin
  if v_team is null or v_team = 0 then raise exception '先選一個隊伍'; end if;
  if p_tier not between 1 and 5 then raise exception '建築不對'; end if;
  v := ensure_village(p_class, v_team);
  lv := v.levels[p_tier];
  if lv >= 5 then raise exception '已經蓋到最高級了'; end if;
  if p_tier > 1 and v.levels[p_tier - 1] <= lv then
    raise exception '馬斯洛：要先把「%」蓋到 % 級，才能把「%」升到 % 級', names[p_tier - 1], lv + 1, names[p_tier], lv + 1;
  end if;
  cost := 30 * (lv + 1);
  if (select job from player_state where class_id = p_class and user_id = auth.uid()) = 'spatial' then cost := round(cost * 0.9); end if;
  select coins into have from profiles where id = auth.uid() for update;
  if have < cost then raise exception '金幣不夠：需要 %，你有 %', cost, have; end if;
  update profiles set coins = coins - cost where id = auth.uid();
  update villages
     set levels[p_tier] = lv + 1,
         hp = hp + case when p_tier = 1 then 20 else 0 end,
         season_points = season_points + cost / 10
   where class_id = p_class and team = v_team;
  insert into village_log (class_id, user_id, kind, from_team, target_team, amount, note)
  values (p_class, auth.uid(), 'upgrade', v_team, v_team, cost, names[p_tier] || ' → ' || (lv + 1) || ' 級');
  return jsonb_build_object('tier', p_tier, 'level', lv + 1, 'cost', cost);
end $$;

grant execute on function public.set_job(uuid, text), public.village_extra(uuid),
  public.start_attempt(uuid, text, integer, text), public.resolve_attempt(bigint, integer[], smallint),
  public.upgrade_building(uuid, integer) to authenticated;
