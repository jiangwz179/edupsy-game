"use client";
import { useEffect, useMemo, useState } from "react";
import { supabase, useSession, errText } from "@/lib/supabase";
import { useBank, shortNo } from "@/lib/bank";
import { useLatestRound, useCountdown, fetchStats, fetchBoard, TEAM_NAMES, TEAM_COLORS, type Stats, type Member } from "@/lib/live";
import QuestionView, { AnswerHeader } from "@/components/QuestionView";
import Distribution from "@/components/Distribution";
import SignInGate from "@/components/SignInGate";
import { useVillageState } from "@/lib/village";

type Cls = { id: string; name: string; code: string };

export default function TeacherPage() {
  const { session, ready } = useSession();
  const [classes, setClasses] = useState<Cls[]>([]);
  const [current, setCurrent] = useState<Cls | null>(null);
  const [name, setName] = useState("");
  const [err, setErr] = useState("");

  useEffect(() => {
    if (!supabase || !session) return;
    supabase
      .from("classes")
      .select("id, name, code")
      .eq("teacher_id", session.user.id)
      .order("created_at", { ascending: false })
      .then(({ data }) => {
        setClasses(data || []);
        const last = localStorage.getItem("edpsy-teach");
        setCurrent((data || []).find((c) => c.id === last) || null);
      });
  }, [session]);

  if (!ready) return <main className="wrap"><p>載入中…</p></main>;
  if (!supabase || !session)
    return (
      <main className="wrap">
        <SignInGate next="/teacher" title="老師主控台" text="建立班級、推送考古題給全班、即時看作答分布，再一起揭曉檢討。" />
      </main>
    );

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr("");
    const { data, error } = await supabase!.rpc("create_class", { p_name: name });
    if (error) return setErr(errText(error));
    const c = data as Cls;
    setClasses((x) => [c, ...x]);
    pick(c);
    setName("");
  };
  const pick = (c: Cls) => {
    localStorage.setItem("edpsy-teach", c.id);
    setCurrent(c);
  };

  if (current) return <Console cls={current} onBack={() => setCurrent(null)} />;

  return (
    <main className="wrap" style={{ maxWidth: 720 }}>
      <div className="row" style={{ justifyContent: "space-between", marginBottom: 14 }}>
        <h1 style={{ fontSize: 34 }}>老師主控台</h1>
        <div className="row">
          <a className="pill" href="/teacher/data">數據與成績</a>
          <a className="pill" href="/teacher/import">匯入題目</a>
        </div>
      </div>
      <form className="card" onSubmit={create}>
        <h2 style={{ fontSize: 22 }}>建立新班級</h2>
        <div className="row" style={{ marginTop: 10 }}>
          <input className="input" style={{ flex: "1 1 220px" }} value={name} onChange={(e) => setName(e.target.value)} placeholder="班級名稱，例如：教心 115 上" required />
          <button className="btn">建立</button>
        </div>
        {err && <p className="err">{err}</p>}
      </form>
      {classes.length > 0 && (
        <div className="card" style={{ marginTop: 16 }}>
          <h2 style={{ fontSize: 22, marginBottom: 10 }}>我的班級</h2>
          <div style={{ display: "grid", gap: 8 }}>
            {classes.map((c) => (
              <button key={c.id} className="opt" style={{ gridTemplateColumns: "minmax(0,1fr) auto" }} onClick={() => pick(c)}>
                <span><b>{c.name}</b></span>
                <span className="chip" style={{ letterSpacing: ".15em" }}>{c.code}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </main>
  );
}

function Console({ cls, onBack }: { cls: Cls; onBack: () => void }) {
  const bank = useBank();
  const { round } = useLatestRound(cls.id);
  const left = useCountdown(round);
  const [stats, setStats] = useState<Stats | null>(null);
  const [board, setBoard] = useState<Member[]>([]);
  const [seconds, setSeconds] = useState(() => {
    if (typeof window === "undefined") return 30;
    return Number(localStorage.getItem("edpsy-secs")) || 30;
  });
  useEffect(() => {
    localStorage.setItem("edpsy-secs", String(seconds));
  }, [seconds]);
  const [unit, setUnit] = useState("");
  const [year, setYear] = useState("");
  const [problem, setProblem] = useState<string | null>("讀取中");
  const [podium, setPodium] = useState<{ user_id: string; coins: number }[]>([]);
  const [showLive, setShowLive] = useState(false);
  const [project, setProject] = useState(false);
  const [used, setUsed] = useState<string[]>([]);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  const q = useMemo(() => bank?.questions.find((x) => x.id === round?.qid), [bank, round?.qid]);

  // 作答秒數：常用秒數一鍵選，也可以自己輸入 10～300 秒
  const secondsPicker = (
    <span className="row" style={{ gap: 6 }}>
      <label className="mute" htmlFor="secs" style={{ fontSize: 14 }}>作答</label>
      <input
        id="secs"
        className="input"
        type="number"
        inputMode="numeric"
        min={10}
        max={300}
        value={seconds}
        onChange={(e) => setSeconds(Math.max(10, Math.min(300, Number(e.target.value) || 10)))}
        style={{ width: 84 }}
        aria-label="作答秒數"
      />
      <span className="mute" style={{ fontSize: 14 }}>秒</span>
      {[15, 30, 60, 90].map((v) => (
        <button key={v} type="button" className="pill small-pill" aria-pressed={seconds === v} onClick={() => setSeconds(v)}>{v}</button>
      ))}
    </span>
  );

  useEffect(() => {
    supabase!
      .from("rounds")
      .select("qid")
      .eq("class_id", cls.id)
      .then(({ data }) => setUsed((data || []).map((r) => r.qid)));
    fetchBoard(cls.id).then(setBoard);
  }, [cls.id, round?.id]);

  // 還沒開始或揭曉後：每 4 秒更新名單，看到誰剛加入、選了哪隊
  useEffect(() => {
    if (round?.status === "open") return;
    const load = () => {
      fetchBoard(cls.id).then(setBoard);
      if (!round) supabase!.rpc("start_problems", { p_class: cls.id }).then(({ data }) => setProblem((data as string) || null));
    };
    load();
    const t = window.setInterval(load, 4000);
    return () => window.clearInterval(t);
  }, [cls.id, round?.status, round]); // eslint-disable-line react-hooks/exhaustive-deps

  // 作答中：有人交卷就更新人數與分布
  useEffect(() => {
    if (!round) return;
    setShowLive(false);
    fetchStats(round.id).then(setStats);
    const ch = supabase!
      .channel(`resp-${round.id}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "responses", filter: `round_id=eq.${round.id}` }, () =>
        fetchStats(round.id).then(setStats)
      )
      .subscribe();
    const poll = window.setInterval(() => fetchStats(round.id).then(setStats), 4000);
    return () => {
      supabase!.removeChannel(ch);
      window.clearInterval(poll);
    };
  }, [round?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (round?.status === "revealed") {
      fetchStats(round.id).then(setStats);
      fetchBoard(cls.id).then(setBoard);
      supabase!
        .from("responses")
        .select("user_id, coins")
        .eq("round_id", round.id)
        .eq("is_correct", true)
        .order("coins", { ascending: false })
        .limit(5)
        .then(({ data }) => setPodium(data || []));
    } else setPodium([]);
  }, [round?.status]); // eslint-disable-line react-hooks/exhaustive-deps

  const pool = useMemo(() => (bank ? bank.questions.filter((x) => x.t !== "a") : []), [bank]);

  const open = async (qid: string) => {
    setErr("");
    setBusy(true);
    const { error } = await supabase!.rpc("open_round", { p_class: cls.id, p_qid: qid, p_seconds: seconds });
    setBusy(false);
    if (error) setErr(errText(error));
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const yearOf = (examId: string) => bank?.exams.find((e) => e.id === examId)?.year;
  const inUnit = (x: { sec?: number; exam: string }) => (!unit || x.sec === Number(unit)) && (!year || yearOf(x.exam) === Number(year));
  const years = bank ? [...new Set(bank.exams.map((e) => e.year))].sort((a, b) => b - a) : [];
  const openRandom = () => {
    const fresh = pool.filter((x) => !used.includes(x.id) && inUnit(x));
    const list = fresh.length ? fresh : pool.filter(inUnit);
    if (list.length) open(list[Math.floor(Math.random() * list.length)].id);
  };
  // 照簡報順序：目前這題之後、還沒出過的下一題
  const openNext = () => {
    const list = pool.filter(inUnit);
    const at = round ? list.findIndex((x) => x.id === round.qid) : -1;
    const after = [...list.slice(at + 1), ...list.slice(0, at + 1)];
    const nxt = after.find((x) => !used.includes(x.id)) || after[0];
    if (nxt) open(nxt.id);
  };
  const reveal = async () => {
    if (!round) return;
    setBusy(true);
    const { error } = await supabase!.rpc("reveal_round", { p_round: round.id });
    setBusy(false);
    if (error) setErr(errText(error));
  };

  const teams = useMemo(() => {
    const m = new Map<number, { coins: number; n: number }>();
    board.forEach((b) => {
      const t = m.get(b.team) || { coins: 0, n: 0 };
      m.set(b.team, { coins: t.coins + b.coins, n: t.n + 1 });
    });
    return [...m.entries()].sort((a, b) => b[1].coins - a[1].coins);
  }, [board]);

  if (!bank) return <main className="wrap"><p>題庫載入中…</p></main>;

  return (
    <main className="wrap" style={{ maxWidth: project ? 1280 : 1080 }}>
      <div className="row" style={{ justifyContent: "space-between", marginBottom: 14 }}>
        <div className="row">
          <button className="btn ghost small" onClick={onBack}>← 班級</button>
          <h1 style={{ fontSize: 28 }}>{cls.name}</h1>
        </div>
        <div className="row">
          <span className="mute">班級代碼</span>
          <span style={{ font: "34px/1 var(--head)", letterSpacing: ".18em", background: "var(--paper)", padding: "6px 14px", borderRadius: 12, border: "1px solid var(--line)" }}>{cls.code}</span>
          <span className="chip">{board.length} 人已加入</span>
          <button className="pill" aria-pressed={project} onClick={() => setProject((v) => !v)}>投影模式</button>
          <a className="pill" href={`/teacher/data?class=${cls.id}`}>數據與成績</a>
          <a className="pill" href="/teacher/import">匯入題目</a>
        </div>
      </div>

      {round && q && (
        <div className="card" style={{ marginBottom: 16 }}>
          <div className="row" style={{ justifyContent: "space-between", marginBottom: 10 }}>
            <span className="chip" style={{ background: round.status === "open" ? "#fff3d6" : "var(--good-bg)" }}>
              {round.status === "open" ? (left > 0 ? "作答中" : "時間到") : "已揭曉"}
            </span>
            {round.status === "open" && <span style={{ font: "36px/1 var(--head)" }}>{left} 秒</span>}
            <span style={{ fontSize: 18 }}>
              已作答 <b>{stats?.answered ?? 0}</b> / {stats?.members ?? board.length}
            </span>
          </div>
          {round.status === "revealed" && <AnswerHeader q={q} />}
          <QuestionView bank={bank} q={q} chosen={[]} revealed={round.status === "revealed"} big={project} tiles={round.status === "open"} disabled />
          {stats && (round.status === "revealed" || showLive) && (
            <div style={{ marginTop: 20 }}>
              <h3 style={{ fontSize: 20, marginBottom: 8 }}>
                全班作答分布
                {round.status === "revealed" && stats.answered > 0 && `（答對率 ${Math.round((stats.correct / stats.answered) * 100)}%）`}
              </h3>
              <Distribution q={q} stats={stats} showKey={round.status === "revealed"} />
              {round.status === "revealed" && stats.teams.length > 0 && (
                <div className="row" style={{ marginTop: 14 }}>
                  {stats.teams.map((t) => (
                    <span key={t.team} className="chip" style={{ fontSize: 14 }}>
                      {TEAM_NAMES[t.team]} {t.answered ? Math.round((t.correct / t.answered) * 100) : 0}%
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}
          {round.status === "revealed" && podium.length > 0 && (
            <div style={{ marginTop: 20 }}>
              <h3 style={{ fontSize: 20, marginBottom: 8 }}>本題最快答對</h3>
              <div className="podium">
                {podium.map((p, i) => {
                  const m = board.find((b) => b.user_id === p.user_id);
                  return (
                    <div key={p.user_id}>
                      <b>{i + 1}</b>
                      <span>{m ? `${m.seat_no} 號 ${m.display_name}・${TEAM_NAMES[m.team]}` : "同學"}</span>
                      <span className="coin">+{p.coins}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
          <div className="row" style={{ marginTop: 18 }}>
            {round.status === "open" ? (
              <>
                <button className="btn" onClick={reveal} disabled={busy}>揭曉答案與分布</button>
                <button className="pill" aria-pressed={showLive} onClick={() => setShowLive((v) => !v)}>
                  {showLive ? "隱藏即時分布" : "偷看即時分布（投影時建議先別開）"}
                </button>
              </>
            ) : (
              <>
                {secondsPicker}
                <button className="btn" onClick={openNext} disabled={busy}>照簡報順序出下一題</button>
                <button className="btn sea" onClick={openRandom} disabled={busy}>隨機出一題</button>
              </>
            )}
          </div>
          {err && <p className="err">{err}</p>}
        </div>
      )}

      {!round && (
        <div className="card" style={{ marginBottom: 16, textAlign: "center" }}>
          <p className="mute" style={{ margin: 0 }}>請學生打開網站 →「課堂同步戰」→ Google 登入 → 輸入代碼與座號</p>
          <div style={{ font: "clamp(48px, 9vw, 96px)/1.1 var(--head)", letterSpacing: ".2em", margin: "10px 0" }}>{cls.code}</div>
          <p style={{ fontSize: 18 }}>已加入 <b>{board.length}</b> 人・學生自己選隊伍</p>
          <div className="teams" style={{ textAlign: "left" }}>
            {[...TEAM_NAMES.keys()].map((t) => {
              const mem = board.filter((b) => b.team === t);
              if (t === 0 && mem.length === 0) return null;
              return (
                <div key={t} className="team" style={{ ["--tc" as string]: TEAM_COLORS[t] } as React.CSSProperties}>
                  <b>{TEAM_NAMES[t]}</b>
                  <span className={mem.length === 1 || t === 0 ? "warn" : ""}>{mem.length} 人</span>
                  <small>{mem.map((m) => `${m.seat_no} ${m.display_name}`).join("、") || "還沒有人"}</small>
                </div>
              );
            })}
          </div>
          {problem && problem !== "讀取中" && <p className="notice" style={{ marginTop: 14 }}>還不能開始：{problem}</p>}
          <div className="row" style={{ justifyContent: "center", marginTop: 18 }}>
            {secondsPicker}
            <button className="btn" onClick={openNext} disabled={busy || pool.length === 0 || !!problem}>開始第一題</button>
          </div>
          {err && <p className="err">{err}</p>}
        </div>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(300px, 1fr))", gap: 16, alignItems: "start" }}>
        <div className="card">
          <h2 style={{ fontSize: 22 }}>出題</h2>
          <div className="row" style={{ margin: "10px 0" }}>
            <select className="input" style={{ width: "auto", flex: "1 1 130px" }} value={year} onChange={(e) => setYear(e.target.value)} aria-label="考古題年度">
              <option value="">全部年度</option>
              {years.map((y) => <option key={y} value={y}>{y} 年考古題</option>)}
            </select>
            <select className="input" style={{ width: "auto", flex: "1 1 180px" }} value={unit} onChange={(e) => setUnit(e.target.value)} aria-label="單元">
              <option value="">全部單元</option>
              {bank.meta.units.map((u) => <option key={u.id} value={u.id}>{u.id}. {u.name}</option>)}
            </select>
            {secondsPicker}
            <button className="btn small" onClick={openNext} disabled={busy || round?.status === "open"}>照順序出題</button>
            <button className="btn small sea" onClick={openRandom} disabled={busy || round?.status === "open"}>隨機</button>
          </div>
          {!round && err && <p className="err">{err}</p>}
          <div style={{ display: "grid", gap: 8, maxHeight: 520, overflow: "auto", paddingRight: 4 }}>
            {pool
              .filter(inUnit)
              .map((x) => (
                <div key={x.id} className="opt" style={{ gridTemplateColumns: "minmax(0,1fr) auto", cursor: "default", opacity: used.includes(x.id) ? 0.6 : 1 }}>
                  <span>
                    <small className="mute">{yearOf(x.exam)} 年・{bank.exams.find((e) => e.id === x.exam)?.subject}・{shortNo(x.no)}・<b>{x.topic}</b>{used.includes(x.id) ? "・出過" : ""}</small>
                    <br />
                    {x.q.length > 70 ? x.q.slice(0, 70) + "…" : x.q}
                  </span>
                  <button className="btn small" onClick={() => open(x.id)} disabled={busy || round?.status === "open"}>出這題</button>
                </div>
              ))}
          </div>
        </div>

        <SiegeCard classId={cls.id} />

        <div className="card">
          <h2 style={{ fontSize: 22, marginBottom: 8 }}>小隊金幣榜</h2>
          {teams.length === 0 ? (
            <p className="mute">還沒有學生加入。請學生打開網站 →「課堂同步戰」→ 用 Google 登入 → 輸入代碼 <b>{cls.code}</b> 與座號。</p>
          ) : (
            <ol style={{ margin: 0, paddingLeft: 22 }}>
              {teams.map(([t, v]) => (
                <li key={t} style={{ marginBottom: 4 }}>
                  {TEAM_NAMES[t]}（{v.n} 人）<span className="coin" style={{ marginLeft: 6 }}>{v.coins}</span>
                </li>
              ))}
            </ol>
          )}
          {board.length > 0 && (
            <>
              <h3 style={{ fontSize: 18, margin: "16px 0 6px" }}>個人前十名</h3>
              <ol style={{ margin: 0, paddingLeft: 22 }}>
                {[...board].sort((a, b) => b.coins - a.coins).slice(0, 10).map((m) => (
                  <li key={m.user_id}>
                    {m.seat_no} 號 {m.display_name} <span className="coin" style={{ marginLeft: 6 }}>{m.coins}</span>
                  </li>
                ))}
              </ol>
            </>
          )}
        </div>
      </div>
    </main>
  );
}

function SiegeCard({ classId }: { classId: string }) {
  const { state, error, reload } = useVillageState(classId);
  const [now, setNow] = useState(Date.now());
  const [err, setErr] = useState("");
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);
  if (error) return <div className="card"><h2 style={{ fontSize: 22 }}>村莊攻防</h2><p className="mute">還沒啟用：請在 Supabase 執行 migrations_003_villages.sql。</p></div>;
  if (!state) return null;
  const left = state.siege_until ? Math.max(0, new Date(state.siege_until).getTime() - now) : 0;
  const set = async (m: number) => {
    setErr("");
    const { error: e } = await supabase!.rpc("start_siege", { p_class: classId, p_minutes: m });
    if (e) setErr(errText(e));
    reload();
  };
  const ranking = state.villages.filter((v) => v.members > 0).sort((a, b) => b.points - a.points);
  return (
    <div className="card">
      <h2 style={{ fontSize: 22, marginBottom: 6 }}>村莊攻防</h2>
      {left > 0 ? (
        <div className="siege" style={{ marginBottom: 10 }}>攻城戰進行中：剩 {Math.floor(left / 60000)} 分 {Math.floor((left % 60000) / 1000)} 秒（傷害 ×2、攻擊次數 +5）</div>
      ) : (
        <p className="mute" style={{ marginTop: 0 }}>平常學生隨時可以攻防。開攻城戰的時段內，傷害 ×2、每人攻擊次數 +5。</p>
      )}
      <div className="row">
        {[10, 20, 30].map((m) => <button key={m} className="btn small" onClick={() => set(m)}>開 {m} 分鐘攻城戰</button>)}
        {left > 0 && <button className="btn small ghost" onClick={() => set(0)}>結束攻城戰</button>}
      </div>
      {err && <p className="err">{err}</p>}
      <h3 style={{ fontSize: 18, margin: "14px 0 6px" }}>本季排行</h3>
      <ol style={{ margin: 0, paddingLeft: 22 }}>
        {ranking.map((v) => (
          <li key={v.team}>{TEAM_NAMES[v.team]}：{v.points} 分・血量 {v.hp}/{v.max_hp}・建築 {v.levels.reduce((a, b) => a + b, 0)} 級</li>
        ))}
        {ranking.length === 0 && <li className="mute">學生選好隊伍後就會出現。</li>}
      </ol>
    </div>
  );
}
