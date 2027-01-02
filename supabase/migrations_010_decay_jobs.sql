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
