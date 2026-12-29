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
