"use client";
import { useEffect, useMemo, useState } from "react";
import { supabase, useSession, useProfile, refreshProfile, errText } from "@/lib/supabase";
import { useBank, LETTERS } from "@/lib/bank";
import { useLatestRound, useCountdown, fetchStats, fetchBoard, TEAM_NAMES, TEAM_COLORS, type Stats, type Member } from "@/lib/live";
import QuestionView, { AnswerHeader } from "@/components/QuestionView";
import Distribution from "@/components/Distribution";
import { fetchSessionBoard, type BoardRow } from "@/components/Scoreboard";
import { useSoundSetting, soundOn, correctSfx, wrongSfx } from "@/lib/sound";
import SignInGate from "@/components/SignInGate";

type MyClass = { class_id: string; seat_no: number; team: number; name: string; code: string };

const CONF = [
  { v: 1, label: "用猜的", note: "答對 ×1・答錯 0" },
  { v: 2, label: "有點把握", note: "答對 ×1.5・答錯 −2" },
  { v: 3, label: "很有把握", note: "答對 ×2・答錯 −5" },
];

export default function ClassPage() {
  const { session, ready } = useSession();
  const [cls, setCls] = useState<MyClass | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!supabase || !session) {
      setLoading(false);
      return;
    }
    const want = localStorage.getItem("edpsy-class");
    supabase
      .from("class_members")
      .select("class_id, seat_no, team, classes(name, code)")
      .eq("user_id", session.user.id)
      .order("joined_at", { ascending: false })
      .then(({ data }) => {
        const rows = (data || []).map((r) => {
          const c = r.classes as unknown as { name: string; code: string };
          return { class_id: r.class_id, seat_no: r.seat_no, team: r.team, name: c?.name, code: c?.code };
        });
        setCls(rows.find((r) => r.class_id === want) || rows[0] || null);
        setLoading(false);
      });
  }, [session]);

  if (!ready || loading) return <main className="wrap"><p>載入中…</p></main>;
  if (!supabase || !session)
    return (
      <main className="wrap">
        <SignInGate next="/class" title="課堂同步戰" text="全班一起作答同一題，作答後看全班分布、一起檢討。答對賺金幣，也幫小隊加分。" />
      </main>
    );
  if (!cls) return <main className="wrap"><JoinForm onJoined={setCls} /></main>;
  return <Arena cls={cls} userId={session.user.id} onLeave={() => setCls(null)} />;
}

function JoinForm({ onJoined }: { onJoined: (c: MyClass) => void }) {
  const [code, setCode] = useState("");
  const [seat, setSeat] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const join = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr("");
    setBusy(true);
    const { data, error } = await supabase!.rpc("join_class", { p_code: code.trim(), p_seat: Number(seat) });
    setBusy(false);
    if (error) return setErr(errText(error));
    const { data: c } = await supabase!.from("classes").select("name, code").eq("id", data).single();
    localStorage.setItem("edpsy-class", data as string);
    const s = Number(seat);
    onJoined({ class_id: data as string, seat_no: s, team: 0, name: c?.name || "", code: c?.code || "" });
  };
  return (
    <form className="card" onSubmit={join} style={{ maxWidth: 460, margin: "24px auto" }}>
      <h1 style={{ fontSize: 30 }}>加入班級</h1>
      <p className="mute">輸入老師投影在黑板上的班級代碼，再填你的座號。加入後就能自己選隊伍。</p>
      <div className="field" style={{ marginTop: 12 }}>
        <label htmlFor="code">班級代碼</label>
        <input id="code" className="input" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="例如 K7QH3M" autoCapitalize="characters" required maxLength={6} style={{ letterSpacing: ".2em", fontSize: 22 }} />
      </div>
      <div className="field" style={{ marginTop: 12 }}>
        <label htmlFor="seat">座號</label>
        <input id="seat" className="input" type="number" inputMode="numeric" min={1} max={99} value={seat} onChange={(e) => setSeat(e.target.value)} required />
      </div>
      {err && <p className="err">{err}</p>}
      <button className="btn" style={{ width: "100%", marginTop: 16 }} disabled={busy}>{busy ? "加入中…" : "加入"}</button>
    </form>
  );
}

function Arena({ cls, userId, onLeave }: { cls: MyClass; userId: string; onLeave: () => void }) {
  const bank = useBank();
  const profile = useProfile(userId);
  const { round, online } = useLatestRound(cls.class_id);
  const left = useCountdown(round);
  const [chosen, setChosen] = useState<number[]>([]);
  const [conf, setConf] = useState(2);
  const [submitted, setSubmitted] = useState<number | null>(null);
  const [err, setErr] = useState("");
  const [stats, setStats] = useState<Stats | null>(null);
  const [mine, setMine] = useState<{ is_correct: boolean; coins: number; choice: number[]; points?: number; streak?: number } | null>(null);
  const [me, setMe] = useState<BoardRow | null>(null);
  const [boardSize, setBoardSize] = useState(0);
  const sound = useSoundSetting(false);
  const [board, setBoard] = useState<Member[]>([]);
  const [teamErr, setTeamErr] = useState("");
  const myTeam = board.find((b) => b.user_id === userId)?.team ?? cls.team;
  const [cfg, setCfg] = useState<{ lobby: boolean; team_count: number; team_size: number; team_mode: string; team_min?: number } | null>(null);
  const [cfgFailed, setCfgFailed] = useState(false);
  const loadCfg = () =>
    supabase!.from("classes").select("lobby, team_count, team_size, team_mode, team_min").eq("id", cls.class_id).single()
      .then(({ data, error }) => (data ? setCfg(data) : error && setCfgFailed(true)));
  // 這一場還在分隊（老師開了新的一場）就回到選隊畫面；設定還沒讀到前先不要閃出舊題目
  const started = cfg ? !cfg.lobby : cfgFailed ? !!round : undefined;

  // 還沒開始：每 4 秒更新隊伍名單與老師的設定
  useEffect(() => {
    loadCfg();
    if (started) return;
    const t = window.setInterval(() => { fetchBoard(cls.class_id).then(setBoard); loadCfg(); }, 4000);
    return () => window.clearInterval(t);
  }, [started, cls.class_id, round?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const pickTeam = async (team: number) => {
    setTeamErr("");
    const { error } = await supabase!.rpc("choose_team", { p_class: cls.class_id, p_team: team });
    if (error) setTeamErr(errText(error));
    fetchBoard(cls.class_id).then(setBoard);
  };

  const q = useMemo(() => bank?.questions.find((x) => x.id === round?.qid), [bank, round?.qid]);

  // 換題時重置
  useEffect(() => {
    setChosen([]);
    setErr("");
    setStats(null);
    setMine(null);
    setMe(null);
    const saved = round ? Number(sessionStorage.getItem(`edpsy-sub-${round.id}`)) : 0;
    setSubmitted(saved ? round!.id : null);
  }, [round?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // 揭曉：抓分布、自己的結果、排行
  useEffect(() => {
    if (!round || round.status !== "revealed") return;
    fetchStats(round.id).then(setStats);
    supabase!
      .from("responses")
      .select("is_correct, coins, choice, points, streak")
      .eq("round_id", round.id)
      .eq("user_id", userId)
      .maybeSingle()
      .then(({ data, error }) => {
        if (error) {
          // 資料庫還沒更新（沒有 points 欄位）時退回舊的欄位
          supabase!.from("responses").select("is_correct, coins, choice").eq("round_id", round.id).eq("user_id", userId).maybeSingle().then(({ data: d }) => setMine(d));
          return;
        }
        setMine(data);
        if (soundOn() && sound.on) (data ? (data.is_correct ? correctSfx : wrongSfx) : wrongSfx)();
      });
    fetchSessionBoard(cls.class_id).then((rows) => {
      if (!rows) return;
      setBoardSize(rows.length);
      setMe(rows.find((r) => r.user_id === userId) || null);
    });
    fetchBoard(cls.class_id).then(setBoard);
    refreshProfile();
  }, [round?.id, round?.status]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    fetchBoard(cls.class_id).then(setBoard);
  }, [cls.class_id]);

  const submit = async () => {
    if (!round || chosen.length === 0) return;
    setErr("");
    const { error } = await supabase!.rpc("submit_answer", { p_round: round.id, p_choice: chosen, p_confidence: conf });
    if (error && !errText(error).includes("已經作答")) return setErr(errText(error));
    sessionStorage.setItem(`edpsy-sub-${round.id}`, "1");
    setSubmitted(round.id);
  };

  const teams = useMemo(() => {
    const m = new Map<number, number>();
    board.forEach((b) => m.set(b.team, (m.get(b.team) || 0) + b.coins));
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [board]);

  const isOpen = round?.status === "open";
  const timeUp = isOpen && left === 0;
  const done = submitted === round?.id;

  return (
    <main className="wrap" style={{ maxWidth: 820 }}>
      <div className="row" style={{ justifyContent: "space-between", marginBottom: 12 }}>
        <div>
          <h1 style={{ fontSize: 26 }}>{cls.name || "課堂同步戰"}</h1>
          <span className="mute" style={{ fontSize: 14 }}>
            {cls.seat_no} 號・{myTeam ? `${TEAM_NAMES[myTeam]}（第 ${myTeam} 隊）` : "還沒選隊伍"}・{profile?.display_name}
          </span>
        </div>
        <div className="row">
          {!online && <span className="chip" style={{ background: "#fff3d6" }}>重新連線中…</span>}
          <button className="pill small-pill" aria-pressed={sound.on} onClick={sound.toggle} title="答對答錯音效">{sound.on ? "🔊" : "🔇"}</button>
          <span className="coin" style={{ fontSize: 20 }}>{profile?.coins ?? 0}</span>
          <button className="btn ghost small" onClick={() => { localStorage.removeItem("edpsy-class"); onLeave(); }}>換班級</button>
        </div>
      </div>

      {started === undefined ? (
        <div className="card" style={{ textAlign: "center", padding: "48px 20px" }}><p className="mute">載入中…</p></div>
      ) : !started ? (
        <div className="card">
          {(() => {
            const count = cfg?.team_count ?? 8;
            const size = cfg?.team_size ?? 99;
            const random = cfg?.team_mode === "random";
            const inTeam = myTeam > 0 && myTeam <= count;
            return (
              <>
                <h2 style={{ fontSize: 26 }}>
                  {inTeam ? `你在${TEAM_NAMES[myTeam]}，等老師開始…` : random ? "等老師分隊…" : "先選一個隊伍"}
                </h2>
                <p className="mute" style={{ marginTop: 4 }}>
                  {random
                    ? "這一場由老師隨機分隊，分好就會顯示你在哪一隊。"
                    : `開始前可以自由換隊。這一場有 ${count} 隊，每隊最多 ${size} 人、至少 ${cfg?.team_min ?? 2} 人，老師才能開始第一題。`}
                </p>
                <div className="teams">
                  {TEAM_NAMES.slice(1, count + 1).map((nm, i) => {
                    const t = i + 1;
                    const mem = board.filter((b) => b.team === t);
                    const full = mem.length >= size && myTeam !== t;
                    return (
                      <button key={t} className={`team${myTeam === t ? " mine" : ""}`} style={{ ["--tc" as string]: TEAM_COLORS[t] } as React.CSSProperties}
                        onClick={() => pickTeam(t)} aria-pressed={myTeam === t} disabled={random || full}>
                        <b>{nm}</b>
                        <span className={mem.length > 0 && mem.length < (cfg?.team_min ?? 2) ? "warn" : ""}>
                          {mem.length}{cfg ? `/${size}` : ""} 人{full ? "・已滿" : mem.length > 0 && mem.length < (cfg?.team_min ?? 2) ? `・還差 ${(cfg?.team_min ?? 2) - mem.length} 人` : ""}
                        </span>
                        <small>{mem.map((m) => m.display_name).join("、") || "還沒有人"}</small>
                      </button>
                    );
                  })}
                </div>
              </>
            );
          })()}
          {teamErr && <p className="err">{teamErr}</p>}
        </div>
      ) : !q || !bank ? (
        <div className="card" style={{ textAlign: "center", padding: "48px 20px" }}>
          <h2 style={{ fontSize: 26 }}>等老師出題…</h2>
        </div>
      ) : isOpen ? (
        <div className="card">
          <div className="row" style={{ justifyContent: "space-between", marginBottom: 8 }}>
            <span className="chip">作答中</span>
            <span style={{ font: "28px/1 var(--head)", color: left <= 5 ? "var(--bad)" : "var(--ink)" }} aria-live="polite">{left} 秒</span>
          </div>
          <div className="meter" aria-hidden="true">
            <i style={{ width: `${Math.min(100, (left / Math.max(1, (new Date(round.closes_at).getTime() - new Date(round.opened_at).getTime()) / 1000)) * 100)}%`, background: left <= 5 ? "var(--bad)" : "var(--sea)" }} />
          </div>
          <QuestionView
            bank={bank}
            q={q}
            chosen={chosen}
            revealed={false}
            disabled={done || timeUp}
            tiles
            onToggle={(i) => setChosen((c) => (q.t === "m" ? (c.includes(i) ? c.filter((x) => x !== i) : [...c, i]) : [i]))}
          />
          {done ? (
            <p className="verdict" style={{ color: "var(--sea)" }}>已送出 {chosen.length ? chosen.map((i) => LETTERS[i]).join("") : ""}，等老師揭曉</p>
          ) : timeUp ? (
            <p className="verdict no">時間到了，等老師揭曉</p>
          ) : (
            <>
              <p style={{ margin: "18px 0 8px" }}><b>你有多少把握？</b><span className="mute" style={{ fontSize: 14 }}>（越有把握，答對賺越多、答錯扣越多）</span></p>
              <div className="row" role="radiogroup" aria-label="把握程度">
                {CONF.map((c) => (
                  <button key={c.v} className="pill" aria-pressed={conf === c.v} onClick={() => setConf(c.v)} style={{ flex: "1 1 120px", flexDirection: "column", padding: "6px 12px", lineHeight: 1.3 }}>
                    <span>{c.label}</span>
                    <small style={{ opacity: 0.8 }}>{c.note}</small>
                  </button>
                ))}
              </div>
              {err && <p className="err">{err}</p>}
              <button className="btn" style={{ width: "100%", marginTop: 16 }} disabled={chosen.length === 0} onClick={submit}>送出答案</button>
            </>
          )}
        </div>
      ) : (
        <div className="card">
          {mine ? (
            <p className={`verdict ${mine.is_correct ? "ok" : "no"}`} style={{ marginTop: 0 }}>
              {mine.is_correct ? "答對了！" : "這題答錯了"}
              <span className="coin" style={{ marginLeft: 12, fontSize: 18 }}>{mine.coins >= 0 ? `+${mine.coins}` : mine.coins}</span>
            </p>
          ) : null}
          {me && (
            <div className="my-rank">
              <span className="big">第 {me.rank} 名<small> / {boardSize} 人</small></span>
              <span>
                {mine?.points ? <b className="gain">+{mine.points.toLocaleString()} 分</b> : <b className="mute">+0 分</b>}
                {(mine?.streak ?? 0) >= 2 && <b className="streak">🔥 連對 {mine!.streak}</b>}
                {me.prev_rank > me.rank && <b className="up">▲ 上升 {me.prev_rank - me.rank} 名</b>}
              </span>
              <small className="mute">這一場總分 {me.points.toLocaleString()}・越快答對分數越高，連續答對有加成</small>
            </div>
          )}
          {!mine && <p className="verdict" style={{ marginTop: 0 }}>這題你沒有作答</p>}
          {stats && (
            <>
              <h3 style={{ fontSize: 18, margin: "8px 0" }}>全班作答分布（{stats.answered}/{stats.members} 人作答，答對率 {stats.answered ? Math.round((stats.correct / stats.answered) * 100) : 0}%）</h3>
              <Distribution q={q} stats={stats} showKey />
            </>
          )}
          <div style={{ marginTop: 22 }}><AnswerHeader q={q} /></div>
          <QuestionView bank={bank} q={q} chosen={mine?.choice || []} revealed />
        </div>
      )}

      {started && teams.length > 0 && (
        <div className="card" style={{ marginTop: 16 }}>
          <h3 style={{ fontSize: 20, marginBottom: 8 }}>小隊金幣榜</h3>
          <ol style={{ margin: 0, paddingLeft: 22 }}>
            {teams.map(([t, c]) => (
              <li key={t} style={{ fontWeight: t === myTeam ? 700 : 400 }}>
                {TEAM_NAMES[t]} <span className="coin" style={{ marginLeft: 6 }}>{c}</span>
              </li>
            ))}
          </ol>
        </div>
      )}
    </main>
  );
}
