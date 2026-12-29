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
