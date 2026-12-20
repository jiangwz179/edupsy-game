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
