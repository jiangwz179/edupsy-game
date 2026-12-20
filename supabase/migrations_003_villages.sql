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
