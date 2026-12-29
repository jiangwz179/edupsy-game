"use client";
import { useEffect, useMemo, useState } from "react";
import { supabase, useSession, errText, useRole } from "@/lib/supabase";
import { useBank, shortNo } from "@/lib/bank";
import { useLatestRound, useCountdown, fetchStats, fetchBoard, TEAM_NAMES, TEAM_COLORS, type Stats, type Member } from "@/lib/live";
import QuestionView, { AnswerHeader } from "@/components/QuestionView";
import Distribution from "@/components/Distribution";
import Scoreboard, { Podium, fetchSessionBoard, type BoardRow } from "@/components/Scoreboard";
import { useSoundSetting, startMusic, stopMusic, tick, revealSfx } from "@/lib/sound";
import SignInGate from "@/components/SignInGate";
import { useVillageState, type LogEntry } from "@/lib/village";
import dynamic from "next/dynamic";
import { fxFromLog, type Fx } from "@/components/BattleStage";
import { useRef } from "react";

const BattleStage = dynamic(() => import("@/components/BattleStage"), { ssr: false, loading: () => <div className="battle-loading">戰場載入中…</div> });

type Cls = { id: string; name: string; code: string };
type Settings = { max_members: number; team_count: number; team_size: number; team_mode: "free" | "random"; lobby: boolean; team_min?: number };

export default function TeacherPage() {
  const { session, ready } = useSession();
  const role = useRole(session?.user.id);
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

  if (role === null) return <main className="wrap"><p>載入中…</p></main>;
  if (role === "student")
    return (
      <main className="wrap" style={{ maxWidth: 640 }}>
        <div className="card">
          <h1 style={{ fontSize: 28 }}>這裡是老師專用</h1>
          <p>你登入的帳號（{session.user.email}）是<b>學生</b>帳號。</p>
          <p className="mute">要上課請到「課堂同步戰」輸入老師給的班級代碼。如果你是老師，請請管理的老師在「老師名單」加入你的 Google 帳號，再重新整理這一頁。</p>
          <a className="btn" href="/class">去課堂同步戰</a>
        </div>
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
      {role === "teacher" && <TeacherList myEmail={session.user.email || ""} />}
    </main>
  );
}

// 老師名單：用 Google 帳號（email）決定誰是老師，不在名單上的都是學生
function TeacherList({ myEmail }: { myEmail: string }) {
  const [list, setList] = useState<{ email: string }[]>([]);
  const [email, setEmail] = useState("");
  const [err, setErr] = useState("");
  const load = () => supabase!.rpc("list_teachers").then(({ data }) => setList((data as { email: string }[]) || []));
  useEffect(() => { load(); }, []);
  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr("");
    const { error } = await supabase!.rpc("add_teacher", { p_email: email });
    if (error) return setErr(errText(error));
    setEmail("");
    load();
  };
  const remove = async (em: string) => {
    if (!window.confirm(`把 ${em} 移出老師名單？移出後這個帳號會變成學生，不能再開班或匯入題目。`)) return;
    setErr("");
    const { error } = await supabase!.rpc("remove_teacher", { p_email: em });
    if (error) return setErr(errText(error));
    load();
  };
  return (
    <div className="card" style={{ marginTop: 16 }}>
      <h2 style={{ fontSize: 22 }}>老師名單</h2>
      <p className="mute" style={{ marginTop: 4 }}>名單上的 Google 帳號登入後是「老師」，可以開班、出題、匯入題目；其他帳號一律是「學生」。</p>
      <ul style={{ margin: "8px 0", paddingLeft: 20 }}>
        {list.map((t) => (
          <li key={t.email} style={{ marginBottom: 4 }}>
            {t.email}
            {t.email === myEmail.toLowerCase() ? <span className="mute">（你）</span> : <button className="link-chip" style={{ marginLeft: 8 }} onClick={() => remove(t.email)}>移除</button>}
          </li>
        ))}
      </ul>
      <form className="row" onSubmit={add}>
        <input className="input" style={{ flex: "1 1 240px" }} type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="新增老師的 Google 帳號，例如 teacher@gmail.com" required />
        <button className="btn small">加入老師名單</button>
      </form>
      {err && <p className="err">{err}</p>}
    </div>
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
  const [cfg, setCfg] = useState<Settings | null>(null);
  const loadCfg = () =>
    supabase!.from("classes").select("max_members, team_count, team_size, team_mode, lobby, team_min").eq("id", cls.id).single()
      .then(({ data }) => data && setCfg(data as Settings));
  const [podium, setPodium] = useState<{ user_id: string; coins: number }[]>([]);
  const [showLive, setShowLive] = useState(false);
  const [project, setProject] = useState(false);
  const [mode, setMode] = useState<"home" | "quiz" | "siege">("home");
  const [picking, setPicking] = useState(true);
  const [boardRows, setBoardRows] = useState<BoardRow[] | null>(null);
  const [showBoard, setShowBoard] = useState(false);
  const [podiumOpen, setPodiumOpen] = useState(false);
  const sound = useSoundSetting(true);
  const [now, setNow] = useState(Date.now());
  const { state: village } = useVillageState(cls.id);
  const [used, setUsed] = useState<string[]>([]);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  // 投影模式＝瀏覽器全螢幕；按 Esc 離開時同步關掉
  useEffect(() => {
    const sync = () => setProject(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", sync);
    return () => document.removeEventListener("fullscreenchange", sync);
  }, []);
  useEffect(() => {
    document.body.classList.toggle("projecting", project);
    return () => document.body.classList.remove("projecting");
  }, [project]);
  const toggleProject = async () => {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      setProject((v) => !v); // 不支援全螢幕的瀏覽器（如 iPhone）就只放大版面
    }
  };
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);
  const siegeLeft = village?.siege_until ? Math.max(0, new Date(village.siege_until).getTime() - now) : 0;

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
      loadCfg();
      supabase!.rpc("start_problems", { p_class: cls.id }).then(({ data }) => setProblem((data as string) || null));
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

  // 揭曉後抓這一場的排行榜
  useEffect(() => {
    setShowBoard(false);
    if (round?.status === "revealed") fetchSessionBoard(cls.id).then(setBoardRows);
  }, [round?.id, round?.status]); // eslint-disable-line react-hooks/exhaustive-deps

  // 作答音樂：在題目畫面、作答中才播；剩 5 秒換成緊張版並滴答；揭曉時收尾
  const onQuiz = mode === "quiz" && !picking;
  const isOpenNow = round?.status === "open" && left > 0;
  const tense = isOpenNow && left <= 5;
  useEffect(() => {
    if (!sound.on || !onQuiz || !isOpenNow) { stopMusic(); return; }
    startMusic(tense);
    return () => stopMusic();
  }, [sound.on, onQuiz, isOpenNow, tense, round?.id]);
  useEffect(() => {
    if (sound.on && onQuiz && isOpenNow && left <= 5) tick(left <= 1);
  }, [left]); // eslint-disable-line react-hooks/exhaustive-deps
  const prevStatus = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (prevStatus.current === "open" && round?.status === "revealed" && sound.on && onQuiz) revealSfx();
    prevStatus.current = round?.status;
  }, [round?.status]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => stopMusic(), []);

  const pool = useMemo(() => (bank ? bank.questions.filter((x) => x.t !== "a") : []), [bank]);

  const open = async (qid: string) => {
    setErr("");
    setBusy(true);
    const { error } = await supabase!.rpc("open_round", { p_class: cls.id, p_qid: qid, p_seconds: seconds });
    setBusy(false);
    if (error) setErr(errText(error));
    else setPicking(false);
    loadCfg();
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const lobby = cfg?.lobby ?? !round;
  const blocked = round?.status === "open" || (lobby && !!problem);
  const teamCount = cfg?.team_count ?? 8;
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

  const header = (
    <div className="row" style={{ justifyContent: "space-between", marginBottom: 14 }}>
      <div className="row">
        {mode === "home" ? (
          <button className="btn ghost small" onClick={onBack}>← 班級</button>
        ) : (
          <button className="btn ghost small" onClick={() => setMode("home")}>← 全部隊伍</button>
        )}
        <h1 style={{ fontSize: 28 }}>{cls.name}{mode === "quiz" ? "・出題" : mode === "siege" ? "・攻防戰" : ""}</h1>
      </div>
      <div className="row">
        <span className="mute">班級代碼</span>
        <span style={{ font: "34px/1 var(--head)", letterSpacing: ".18em", background: "var(--paper)", padding: "6px 14px", borderRadius: 12, border: "1px solid var(--line)" }}>{cls.code}</span>
        <span className="chip">{board.length} 人已加入</span>
        <button className="pill" aria-pressed={sound.on} onClick={sound.toggle} title="作答音樂與音效">{sound.on ? "🔊 音效" : "🔇 靜音"}</button>
        <button className="pill" aria-pressed={project} onClick={toggleProject}>{project ? "離開投影（Esc）" : "投影模式"}</button>
        {!project && <a className="pill" href={`/teacher/data?class=${cls.id}`}>數據與成績</a>}
        {!project && <a className="pill" href="/teacher/import">匯入題目</a>}
      </div>
    </div>
  );

  // ① 全部隊伍
  if (mode === "home") {
    const vil = (t: number) => village?.villages.find((v) => v.team === t);
    const coinsOf = (t: number) => board.filter((b) => b.team === t).reduce((a, b) => a + b.coins, 0);
    return (
      <main className="wrap" style={{ maxWidth: project ? 1400 : 1080 }}>
        {header}
        <div className="card" style={{ marginBottom: 16 }}>
          <div className="row" style={{ justifyContent: "space-between" }}>
            <h2 style={{ fontSize: 24 }}>全部隊伍</h2>
            <span className="mute">學生打開網站 →「課堂同步戰」→ Google 登入 → 輸入代碼 <b>{cls.code}</b> 與座號{cfg?.team_mode === "random" ? "，系統自動分隊" : " → 自己選隊伍"}</span>
          </div>
          <div className="teams big-teams">
            {[...TEAM_NAMES.keys()].map((t) => {
              const mem = board.filter((b) => (t === 0 ? b.team === 0 || b.team > teamCount : b.team === t));
              if (t > teamCount) return null;
              if (t === 0 && mem.length === 0) return null;
              const v = vil(t);
              return (
                <div key={t} className="team" style={{ ["--tc" as string]: TEAM_COLORS[t] } as React.CSSProperties}>
                  <b>{t === 0 ? "還沒分到隊伍" : TEAM_NAMES[t]}</b>
                  <span className={(t > 0 && mem.length > 0 && mem.length < (cfg?.team_min ?? 2)) || (t === 0 && mem.length > 0) ? "warn" : ""}>
                    {mem.length}{t > 0 && cfg ? `/${cfg.team_size}` : ""} 人{t > 0 && mem.length > 0 && <>・<span className="coin">{coinsOf(t)}</span></>}
                  </span>
                  {t > 0 && v && mem.length > 0 && (
                    <span>村莊 {v.hp}/{v.max_hp}・{v.points} 分・建築 {v.levels.reduce((a, b) => a + b, 0)} 級</span>
                  )}
                  <small>{mem.map((m) => `${m.seat_no} ${m.display_name}`).join("、") || "還沒有人"}</small>
                </div>
              );
            })}
          </div>
          {lobby && problem && problem !== "讀取中" && <p className="notice" style={{ marginTop: 14 }}>還不能開始出題：{problem}</p>}
        </div>
        {cfg && <SessionSettings classId={cls.id} cfg={cfg} members={board.length} lobby={lobby} onSaved={() => { loadCfg(); fetchBoard(cls.id).then(setBoard); }} />}
        <div className="mode-pick">
          <button className="mode-btn" onClick={() => { setMode("quiz"); setPicking(!round || round.status === "revealed"); }}>
            <b>出題</b>
            <span>{round?.status === "open" ? "有一題正在作答，回到題目畫面" : "課堂同步戰：全班同時作答，看分布與解析"}</span>
          </button>
          <button className="mode-btn sea" onClick={() => setMode("siege")}>
            <b>攻防戰</b>
            <span>{siegeLeft > 0 ? `攻城戰進行中，剩 ${Math.ceil(siegeLeft / 60000)} 分鐘` : "開攻城戰、看各隊村莊與排行"}</span>
          </button>
        </div>
      </main>
    );
  }

  // ② 攻防戰
  if (mode === "siege") {
    return (
      <main className="wrap" style={{ maxWidth: project ? 1800 : 1080 }}>
        {header}
        <BattleBoard classId={cls.id} project={project} />
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: 16, alignItems: "start" }}>
          <SiegeCard classId={cls.id} />
          <div className="card">
            <h2 style={{ fontSize: 22, marginBottom: 8 }}>小隊金幣榜</h2>
            {teams.length === 0 ? (
              <p className="mute">還沒有學生加入。</p>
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

  // ③ 出題：先選題，出題後才是題目畫面
  const showQuestion = !!(round && q && !picking);
  return (
    <main className="wrap" style={{ maxWidth: project ? 1400 : 1080 }}>
      {header}

      {showQuestion && round && q && (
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
          {showBoard && round.status === "revealed" ? (
            <Scoreboard rows={boardRows || []} big={project} />
          ) : (
          <>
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
          </>
          )}
          {!showBoard && round.status === "revealed" && podium.length > 0 && (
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
                <button className="btn ghost" onClick={() => setPicking(true)}>自己選題</button>
                {boardRows && (
                  <button className="btn gold" onClick={() => setShowBoard((v) => !v)}>{showBoard ? "回到解析" : "🏅 看排行榜"}</button>
                )}
                {boardRows && boardRows.some((r) => r.points > 0) && (
                  <button className="btn ghost" onClick={() => setPodiumOpen(true)}>🏆 頒獎台</button>
                )}
              </>
            )}
          </div>
          {err && <p className="err">{err}</p>}
        </div>
      )}

      {podiumOpen && boardRows && <Podium rows={boardRows} sound={sound.on} onClose={() => setPodiumOpen(false)} />}
      {!showQuestion && (
        <div className="card">
          <div className="row" style={{ justifyContent: "space-between" }}>
            <h2 style={{ fontSize: 22 }}>選題目</h2>
            {round && q && <button className="btn ghost small" onClick={() => setPicking(false)}>回到上一題的結果</button>}
          </div>
          {lobby && problem && problem !== "讀取中" && <p className="notice">還不能開始：{problem}（回「全部隊伍」看各隊人數）</p>}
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
            <button className="btn small" onClick={openNext} disabled={busy || blocked}>照順序出題</button>
            <button className="btn small sea" onClick={openRandom} disabled={busy || blocked}>隨機</button>
          </div>
          {err && <p className="err">{err}</p>}
          <div style={{ display: "grid", gap: 8, maxHeight: 560, overflow: "auto", paddingRight: 4 }}>
            {pool.filter(inUnit).map((x) => (
              <div key={x.id} className="opt" style={{ gridTemplateColumns: "minmax(0,1fr) auto", cursor: "default", opacity: used.includes(x.id) ? 0.6 : 1 }}>
                <span>
                  <small className="mute">{yearOf(x.exam)} 年・{bank.exams.find((e) => e.id === x.exam)?.subject}・{shortNo(x.no)}・<b>{x.topic}</b>{used.includes(x.id) ? "・出過" : ""}</small>
                  <br />
                  {x.q.length > 70 ? x.q.slice(0, 70) + "…" : x.q}
                </span>
                <button className="btn small" onClick={() => open(x.id)} disabled={busy || blocked}>出這題</button>
              </div>
            ))}
          </div>
        </div>
      )}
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

// 這一場的設定：班級人數上限、隊伍數、每隊上限、分隊方式；每次開新的一場都可以改
function SessionSettings({ classId, cfg, members, lobby, onSaved }: { classId: string; cfg: Settings; members: number; lobby: boolean; onSaved: () => void }) {
  const [max, setMax] = useState(cfg.max_members);
  const [teams, setTeams] = useState(cfg.team_count);
  const [size, setSize] = useState(cfg.team_size);
  const [min, setMin] = useState(cfg.team_min ?? 2);
  const [mode, setMode] = useState<Settings["team_mode"]>(cfg.team_mode);
  const [regroup, setRegroup] = useState(true);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, Math.round(v) || a));
  const room = teams * size;
  const save = async (re: boolean) => {
    setErr(""); setMsg(""); setBusy(true);
    const { error } = await supabase!.rpc("set_class_settings", { p_class: classId, p_max: max, p_teams: teams, p_size: size, p_mode: mode, p_regroup: re, p_min: Math.min(min, size) });
    setBusy(false);
    if (error) return setErr(errText(error));
    setMsg(mode === "random" ? "已套用，學生已隨機分好隊。出第一題時會鎖定隊伍。" : "已套用，學生現在可以選隊伍。出第一題時會鎖定隊伍。");
    onSaved();
  };
  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <div className="row" style={{ justifyContent: "space-between" }}>
        <h2 style={{ fontSize: 22 }}>這一場的設定</h2>
        <span className="chip" style={{ background: lobby ? "#fff3d6" : "var(--good-bg)" }}>
          {lobby ? "分隊中：出第一題後鎖定" : "這一場進行中：隊伍已鎖定"}
        </span>
      </div>
      <div className="settings-grid">
        <label>班級人數上限
          <span className="row" style={{ gap: 6 }}><input className="input" type="number" inputMode="numeric" min={1} max={200} value={max} onChange={(e) => setMax(clamp(+e.target.value, 1, 200))} /> 人</span>
          <small className="mute">目前 {members} 人</small>
        </label>
        <label>隊伍數
          <span className="row" style={{ gap: 6 }}><input className="input" type="number" inputMode="numeric" min={2} max={8} value={teams} onChange={(e) => setTeams(clamp(+e.target.value, 2, 8))} /> 隊</span>
          <small className="mute">{TEAM_NAMES.slice(1, teams + 1).join("、")}</small>
        </label>
        <label>每隊人數上限
          <span className="row" style={{ gap: 6 }}><input className="input" type="number" inputMode="numeric" min={2} max={30} value={size} onChange={(e) => setSize(clamp(+e.target.value, 2, 30))} /> 人</span>
          <small className={room < members ? "err" : "mute"}>最多可放 {room} 人{room < members ? "，不夠放全班" : ""}</small>
        </label>
        <label>每隊最少人數
          <span className="row" style={{ gap: 6 }}><input className="input" type="number" inputMode="numeric" min={1} max={size} value={min} onChange={(e) => setMin(clamp(+e.target.value, 1, size))} /> 人</span>
          <small className="mute">有人的隊伍要達到這個人數才能開始{min === 1 ? "（1 人適合測試）" : ""}</small>
        </label>
        <fieldset>
          <legend>分隊方式</legend>
          <label className="radio"><input type="radio" name="tm" checked={mode === "free"} onChange={() => setMode("free")} /> 學生自由選隊</label>
          <label className="radio"><input type="radio" name="tm" checked={mode === "random"} onChange={() => setMode("random")} /> 老師隨機分配（平均分到各隊）</label>
        </fieldset>
      </div>
      <label className="radio" style={{ marginTop: 10 }}>
        <input type="checkbox" checked={regroup} onChange={(e) => setRegroup(e.target.checked)} /> 重新分隊（所有人先清空隊伍；不勾就保留目前的隊伍）
      </label>
      <p className="mute" style={{ fontSize: 14, margin: "6px 0 10px" }}>村莊、建築和金幣跟著隊伍編號走，不會因為重新分隊而消失。</p>
      <div className="row">
        <button className="btn" onClick={() => save(regroup)} disabled={busy}>套用並開始新的一場</button>
        {lobby && cfg.team_mode === "random" && <button className="btn ghost" onClick={() => save(true)} disabled={busy}>重新隨機分一次</button>}
      </div>
      {msg && <p className="notice" style={{ marginTop: 10 }}>{msg}</p>}
      {err && <p className="err">{err}</p>}
    </div>
  );
}

// 攻防戰大螢幕：即時把攻擊、修復、升級變成動畫
function BattleBoard({ classId, project }: { classId: string; project: boolean }) {
  const { state } = useVillageState(classId, 2000);
  const [fx, setFx] = useState<Fx[]>([]);
  const [feed, setFeed] = useState<LogEntry[]>([]);
  const seen = useRef<number | null>(null);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);

  const play = (items: Fx[]) => {
    setFx((x) => [...x, ...items]);
    const longest = Math.max(0, ...items.map((f) => f.t0)) + 3.4;
    window.setTimeout(() => setFx((x) => x.filter((f) => !items.includes(f))), longest * 1000);
  };

  useEffect(() => {
    if (!state) return;
    const log = [...state.log].sort((a, b) => a.id - b.id);
    setFeed([...state.log].sort((a, b) => b.id - a.id).slice(0, 8));
    const maxId = log.length ? log[log.length - 1].id : 0;
    if (seen.current === null) { seen.current = maxId; return; } // 剛打開：舊的戰報不重播
    const fresh = log.filter((l) => l.id > seen.current!);
    seen.current = Math.max(seen.current, maxId);
    const items = fresh.map((l, i) => fxFromLog(l, i * 0.8)).filter(Boolean) as Fx[];
    if (items.length) play(items);
  }, [state]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!state) return null;
  const active = state.villages.filter((v) => v.members > 0);
  const ranking = [...active].sort((a, b) => b.points - a.points);
  const left = state.siege_until ? Math.max(0, new Date(state.siege_until).getTime() - now) : 0;

  // 示範：還沒有學生在打的時候，讓老師先看效果（只在這個畫面播放，不會改到資料）
  const demo = () => {
    const teams = active.length >= 2 ? active.map((v) => v.team) : [1, 2, 3, 4];
    const pick = () => teams[Math.floor(Math.random() * teams.length)];
    const items: Fx[] = [];
    for (let i = 0; i < 4; i++) {
      const a = pick();
      let b = pick();
      while (b === a && teams.length > 1) b = pick();
      const dmg = 8 + Math.floor(Math.random() * 18);
      items.push({ key: `demo${Date.now()}${i}`, kind: "attack", from: a, to: b, amount: i === 2 ? 0 : dmg, label: i === 2 ? "答錯，沒打中" : `−${dmg}`, t0: i * 0.9 });
    }
    const r = pick();
    items.push({ key: `demo${Date.now()}r`, kind: "repair", from: r, to: r, amount: 12, label: "+12", t0: 3.8 });
    play(items);
  };

  const line = (l: LogEntry) => {
    const who = l.who || "同學";
    if (l.kind === "attack") return l.amount > 0 ? <>⚔️ <b>{who}</b>（{TEAM_NAMES[l.from]}）打中 <b>{TEAM_NAMES[l.to]}</b> <span className="bad">−{l.amount}</span></> : <>💨 <b>{who}</b>（{TEAM_NAMES[l.from]}）攻擊 {TEAM_NAMES[l.to]} 答錯了</>;
    if (l.kind === "repair") return l.amount > 0 ? <>🔧 <b>{who}</b> 修復 <b>{TEAM_NAMES[l.to]}</b> <span className="good">+{l.amount}</span></> : <>🔧 <b>{who}</b> 修復 {TEAM_NAMES[l.to]} 答錯了</>;
    return <>🏗 <b>{who}</b> 為{TEAM_NAMES[l.to]}蓋了 {l.note}</>;
  };

  return (
    <div className={`battle${project ? " big" : ""}`}>
      <div className="battle-map">
      <BattleStage villages={state.villages} fx={fx} />
      <div className="battle-top">
        {left > 0 ? (
          <div className="siege">⚔️ 攻城戰進行中：剩 {Math.floor(left / 60000)} 分 {String(Math.floor((left % 60000) / 1000)).padStart(2, "0")} 秒・傷害 ×2</div>
        ) : (
          <div className="battle-title">戰況大螢幕<small>學生攻擊、修復時會即時出現動畫</small></div>
        )}
        <button className="btn small ghost" onClick={demo}>播放示範動畫</button>
      </div>
      </div>
      <aside className="battle-side">
        <h3>本季排行</h3>
        <ol>
          {ranking.map((v) => {
            const pct = Math.round((v.hp / v.max_hp) * 100);
            return (
              <li key={v.team} style={{ ["--tc" as string]: TEAM_COLORS[v.team] } as React.CSSProperties}>
                <span className="nm">{TEAM_NAMES[v.team]}</span>
                <span className="pts">{v.points} 分</span>
                <span className="hp"><i style={{ width: `${pct}%`, background: pct <= 25 ? "#c2412d" : pct <= 60 ? "#e2a93c" : "#2f8f5b" }} /></span>
                <small>{v.hp}/{v.max_hp}</small>
              </li>
            );
          })}
          {ranking.length === 0 && <li className="mute">學生選好隊伍後就會出現</li>}
        </ol>
        <h3>戰報</h3>
        <ul className="feed">
          {feed.map((l) => <li key={l.id}>{line(l)}</li>)}
          {feed.length === 0 && <li className="mute">還沒有戰報</li>}
        </ul>
      </aside>
    </div>
  );
}
