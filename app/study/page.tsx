"use client";
import { Suspense, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useBank, sameSet, type Question } from "@/lib/bank";
import { useProgress } from "@/lib/progress";
import { useSession, refreshProfile } from "@/lib/supabase";
import QuestionView from "@/components/QuestionView";

type Mode = "all" | "wrong" | "new";

function Study() {
  const bank = useBank();
  const params = useSearchParams();
  const router = useRouter();
  const { session } = useSession();
  const { map, record } = useProgress(session?.user.id);

  const [ch, setCh] = useState(params.get("ch") || "");
  const [th, setTh] = useState(params.get("th") || "");
  const [type, setType] = useState<"" | "mc" | "a">("");
  const [year, setYear] = useState("");
  const [mode, setMode] = useState<Mode>((params.get("mode") as Mode) || "all");
  const onlyQ = params.get("q");
  const [shuffle, setShuffle] = useState(false);
  const [idx, setIdx] = useState(0);
  const [chosen, setChosen] = useState<number[]>([]);
  const [revealed, setRevealed] = useState(false);
  const [draft, setDraft] = useState("");
  const [gain, setGain] = useState(0);
  const [seed, setSeed] = useState(1);

  // 篩選條件改了就從頭開始
  useEffect(() => {
    setIdx(0);
    setChosen([]);
    setRevealed(false);
    setDraft("");
  }, [ch, th, type, mode, shuffle, seed, year]);

  const list: Question[] = useMemo(() => {
    if (!bank) return [];
    let qs = bank.questions.filter(
      (q) =>
        (!ch || q.ch === Number(ch)) &&
        (!th || q.th === th) &&
        (!type || (type === "a" ? q.t === "a" : q.t !== "a")) &&
        (!year || bank.exams.find((e) => e.id === q.exam)?.year === Number(year))
    );
    if (onlyQ) return bank.questions.filter((q) => q.id === onlyQ);
    if (mode === "wrong") qs = qs.filter((q) => (map[q.id]?.wrong || 0) > 0 && !map[q.id]?.last);
    if (mode === "new") qs = qs.filter((q) => !map[q.id]);
    if (shuffle) {
      qs = [...qs];
      let s = seed * 9301 + 49297;
      for (let i = qs.length - 1; i > 0; i--) {
        s = (s * 9301 + 49297) % 233280;
        const j = Math.floor((s / 233280) * (i + 1));
        [qs[i], qs[j]] = [qs[j], qs[i]];
      }
    }
    return qs;
    // map 只在換模式時重算，避免答完一題清單就變動
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bank, ch, th, type, mode, shuffle, seed, year, onlyQ]);

  if (!bank) return <main className="wrap"><p>題庫載入中…</p></main>;

  const q = list[idx];
  const chapters = bank.meta.chapters;
  const theories = ch ? chapters.find((c) => c.id === Number(ch))?.theories || [] : chapters.flatMap((c) => c.theories);
  const done = list.filter((x) => map[x.id]).length;
  const wrongCount = bank.questions.filter((x) => (map[x.id]?.wrong || 0) > 0 && !map[x.id]?.last).length;

  const submitMc = async () => {
    if (!q || !q.ans || chosen.length === 0) return;
    const ok = sameSet(chosen, q.ans);
    setRevealed(true);
    const g = await record(q.id, ok);
    setGain(g);
    if (g) refreshProfile();
  };

  const selfRate = async (ok: boolean) => {
    if (!q) return;
    const g = await record(q.id, ok);
    setGain(g);
    if (g) refreshProfile();
    next();
  };

  const next = () => {
    setIdx((i) => i + 1);
    setChosen([]);
    setRevealed(false);
    setDraft("");
    setGain(0);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const setFilter = (k: "ch" | "th", v: string) => {
    if (k === "ch") {
      setCh(v);
      setTh("");
    } else setTh(v);
    const p = new URLSearchParams();
    if (k === "ch" ? v : ch) p.set("ch", k === "ch" ? v : ch);
    if (k === "th" && v) p.set("th", v);
    router.replace(`/study${p.toString() ? `?${p}` : ""}`, { scroll: false });
  };

  const ok = q?.ans ? sameSet(chosen, q.ans) : false;

  return (
    <main className="wrap">
      <div className="row" style={{ justifyContent: "space-between", marginBottom: 14 }}>
        <h1 style={{ fontSize: "clamp(28px, 4vw, 38px)" }}>自學道場</h1>
        <span className="mute">本組 {list.length} 題，做過 {done} 題・錯題本 {wrongCount} 題</span>
      </div>

      <div className="card" style={{ padding: 14, marginBottom: 16 }}>
        <div className="row">
          <select className="input" style={{ width: "auto", flex: "1 1 130px" }} value={year} onChange={(e) => setYear(e.target.value)} aria-label="考古題年度">
            <option value="">全部年度</option>
            {[...new Set(bank.exams.map((e) => e.year))].sort((a, b) => b - a).map((y) => <option key={y} value={y}>{y} 年考古題</option>)}
          </select>
          <select className="input" style={{ width: "auto", flex: "1 1 160px" }} value={ch} onChange={(e) => setFilter("ch", e.target.value)} aria-label="章節">
            <option value="">全部章節</option>
            {chapters.map((c) => (
              <option key={c.id} value={c.id}>第 {c.id} 章 {c.short}</option>
            ))}
          </select>
          <select className="input" style={{ width: "auto", flex: "1 1 160px" }} value={th} onChange={(e) => setFilter("th", e.target.value)} aria-label="理論">
            <option value="">全部理論</option>
            {theories.map((t) => (
              <option key={t.id} value={t.id}>{t.name}</option>
            ))}
          </select>
          <select className="input" style={{ width: "auto", flex: "1 1 130px" }} value={type} onChange={(e) => setType(e.target.value as "" | "mc" | "a")} aria-label="題型">
            <option value="">全部題型</option>
            <option value="mc">選擇題</option>
            <option value="a">問答與綜合題</option>
          </select>
          <select className="input" style={{ width: "auto", flex: "1 1 130px" }} value={mode} onChange={(e) => setMode(e.target.value as Mode)} aria-label="範圍">
            <option value="all">全部題目</option>
            <option value="new">還沒做過</option>
            <option value="wrong">錯題本</option>
          </select>
          <button className="pill" aria-pressed={shuffle} onClick={() => { setShuffle((v) => !v); setSeed((s) => s + 1); }}>
            隨機順序
          </button>
        </div>
      </div>

      {!q ? (
        <div className="card">
          <h2 style={{ fontSize: 24 }}>{list.length === 0 ? "這個範圍沒有題目" : "這一組做完了！"}</h2>
          <p className="mute">
            {list.length === 0
              ? mode === "wrong"
                ? "錯題本是空的，做得好。"
                : "換個章節或理論試試。"
              : "可以切到「錯題本」再練一次答錯的題目，或回群島看看建築長高了沒。"}
          </p>
          <div className="row">
            <button className="btn" onClick={() => setSeed((s) => s + 1)}>再來一輪</button>
            <a className="btn ghost" href="/">回群島</a>
          </div>
        </div>
      ) : (
        <div className="card">
          <p className="mute" style={{ margin: "0 0 6px", fontSize: 14 }}>第 {idx + 1} / {list.length} 題</p>
          <QuestionView
            bank={bank}
            q={q}
            chosen={chosen}
            revealed={revealed}
            onToggle={(i) =>
              setChosen((c) => (q.t === "m" ? (c.includes(i) ? c.filter((x) => x !== i) : [...c, i]) : [i]))
            }
          />

          {q.t !== "a" && !revealed && (
            <button className="btn" style={{ marginTop: 18, width: "100%" }} disabled={chosen.length === 0} onClick={submitMc}>
              送出答案
            </button>
          )}
          {q.t !== "a" && revealed && (
            <>
              <p className={`verdict ${ok ? "ok" : "no"}`}>{ok ? "答對了！" : "再想一下，看看每個選項的解析"}</p>
              {gain > 0 && <p className="coin" style={{ margin: 0 }}>+{gain} 金幣（第一次答對）</p>}
              <button className="btn sea" style={{ marginTop: 14, width: "100%" }} onClick={next}>下一題</button>
            </>
          )}

          {q.t === "a" && (
            <>
              <div className="field" style={{ marginTop: 6 }}>
                <label htmlFor="draft">先自己寫寫看（不會送出，只是幫你整理思路）</label>
                <textarea id="draft" className="input" value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="寫下你的答案要點…" />
              </div>
              {!revealed ? (
                <button className="btn" style={{ marginTop: 14, width: "100%" }} onClick={() => setRevealed(true)}>對照答題重點</button>
              ) : (
                <>
                  {q.h && <div className="kw"><b>考點提示</b>：{q.h}</div>}
                  <div className="kw" style={{ background: "var(--good-bg)" }}>
                    <b>答題重點（參考答案，官方未公布）</b>
                    <ul style={{ margin: "6px 0 0", paddingLeft: 20 }}>
                      {q.k?.map((k, i) => <li key={i} style={{ marginBottom: 4 }}>{k}</li>)}
                    </ul>
                  </div>
                  <p style={{ marginTop: 14 }}>對照之後，你有寫到這些重點嗎？</p>
                  <div className="row">
                    <button className="btn" onClick={() => selfRate(true)}>大部分有寫到</button>
                    <button className="btn ghost" onClick={() => selfRate(false)}>還差一些，放進錯題本</button>
                  </div>
                </>
              )}
            </>
          )}
        </div>
      )}
    </main>
  );
}

export default function StudyPage() {
  return (
    <Suspense fallback={<main className="wrap"><p>載入中…</p></main>}>
      <Study />
    </Suspense>
  );
}
