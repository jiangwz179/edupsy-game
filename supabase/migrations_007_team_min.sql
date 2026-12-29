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
