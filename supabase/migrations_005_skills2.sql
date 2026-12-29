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
