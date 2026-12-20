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
