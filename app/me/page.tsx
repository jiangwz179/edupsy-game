"use client";
import { stageOf } from "@/lib/titles";
import { useMemo, useState } from "react";
import Link from "next/link";
import { useBank, examLabel, LETTERS, type Question } from "@/lib/bank";
import { useProgress } from "@/lib/progress";
import { useSession, supabase, signInWithGoogle, useProfile } from "@/lib/supabase";

type TheoryStat = {
  id: string;
  name: string;
  chapter: number;
  chapterName: string;
  color: string;
  total: number;
  done: number;
  mastered: number;
  correct: number;
  wrong: number;
  acc: number | null;
};

export default function MePage() {
  const bank = useBank();
  const { session } = useSession();
  const { map } = useProgress(session?.user.id);
  const profile = useProfile(session?.user.id);
  const [open, setOpen] = useState<string | null>(null);

  const stats: TheoryStat[] = useMemo(() => {
    if (!bank) return [];
    return bank.meta.chapters.flatMap((c) =>
      c.theories
        .map((t) => {
          const qs = bank.questions.filter((q) => q.th === t.id);
          let correct = 0;
          let wrong = 0;
          let done = 0;
          let mastered = 0;
          for (const q of qs) {
            const r = map[q.id];
            if (!r) continue;
            done++;
            correct += r.correct;
            wrong += r.wrong;
            if (r.correct > 0) mastered++;
          }
          return {
            id: t.id, name: t.name, chapter: c.id, chapterName: c.short, color: c.color,
            total: qs.length, done, mastered, correct, wrong,
            acc: correct + wrong > 0 ? correct / (correct + wrong) : null,
          };
        })
        .filter((s) => s.total > 0)
    );
  }, [bank, map]);

  const wrongQs: Question[] = useMemo(
    () => (bank ? bank.questions.filter((q) => (map[q.id]?.wrong || 0) > 0).sort((a, b) => Number(!!map[a.id]?.last) - Number(!!map[b.id]?.last) || (map[b.id]?.wrong || 0) - (map[a.id]?.wrong || 0)) : []),
    [bank, map]
  );

  if (!bank) return <main className="wrap"><p>載入中…</p></main>;

  const tried = stats.filter((s) => s.acc !== null);
  const weakest = [...tried].sort((a, b) => (a.acc! - b.acc!) || (b.wrong - a.wrong)).slice(0, 3);
  const untouched = stats.filter((s) => s.done === 0);
  const totalDone = stats.reduce((a, s) => a + s.done, 0);
  const totalQ = bank.questions.length;
  const allC = stats.reduce((a, s) => a + s.correct, 0);
  const allW = stats.reduce((a, s) => a + s.wrong, 0);

  return (
    <main className="wrap">
      <h1 style={{ fontSize: "clamp(28px, 4vw, 36px)", marginBottom: 6 }}>我的學習</h1>
      <p className="mute" style={{ marginTop: 0 }}>
        做過 {totalDone}/{totalQ} 題・整體答對率 {allC + allW ? Math.round((allC / (allC + allW)) * 100) : 0}%・錯題 {wrongQs.length} 題
        {supabase && !session && (
          <>　<button className="link-chip" onClick={() => signInWithGoogle("/me")}>登入讓紀錄跟著帳號走</button></>
        )}
      </p>

      {profile && (() => {
        const st = stageOf(profile.xp);
        return (
          <div className="card stage-card" style={{ marginBottom: 16 }}>
            <div className="row" style={{ justifyContent: "space-between" }}>
              <div>
                <small className="mute">艾瑞克森發展階段 {st.index + 1}／8・{st.stage}</small>
                <h2 style={{ fontSize: 26, margin: "2px 0" }}>{st.title}</h2>
              </div>
              <span className="chip">經驗值 {profile.xp}</span>
            </div>
            <p style={{ margin: "6px 0 10px" }}>這個階段的課題：{st.crisis}</p>
            <div className="stage-bar"><i style={{ width: `${Math.round(st.pct * 100)}%` }} /></div>
            <small className="mute">
              {st.next ? `再 ${st.toNext} 經驗值升到「${st.next.title}」（${st.next.stage}）。自學答對、課堂同步戰、攻防答題都會加經驗值。` : "已經走完八個階段！"}
            </small>
          </div>
        );
      })()}

      {totalDone === 0 ? (
        <div className="card">
          <h2 style={{ fontSize: 22 }}>還沒有作答紀錄</h2>
          <p className="mute">先到自學道場做幾題，這裡就會分析你哪個理論比較弱。</p>
          <Link className="btn" href="/study">去自學道場</Link>
        </div>
      ) : (
        <>
          <div className="card" style={{ marginBottom: 16 }}>
            <h2 style={{ fontSize: 22, marginBottom: 4 }}>最需要加強的理論</h2>
            <p className="mute" style={{ marginTop: 0, fontSize: 14 }}>依答對率由低到高；答對率是你在這個理論所有作答次數裡答對的比例。</p>
            <div className="weak">
              {weakest.map((s, i) => (
                <div key={s.id} className="weakcard" style={{ ["--tc" as string]: s.color } as React.CSSProperties}>
                  <span className="rank">{i + 1}</span>
                  <div>
                    <b>{s.name}</b>
                    <small className="mute">第 {s.chapter} 章 {s.chapterName}</small>
                    <div style={{ fontSize: 14 }}>答對率 <b style={{ color: s.acc! < 0.6 ? "var(--bad)" : "var(--ink)" }}>{Math.round(s.acc! * 100)}%</b>・答錯 {s.wrong} 次・掌握 {s.mastered}/{s.total} 題</div>
                  </div>
                  <Link className="btn small" href={`/study?th=${s.id}`}>練這個理論</Link>
                </div>
              ))}
            </div>
            {untouched.length > 0 && (
              <p style={{ fontSize: 14, marginBottom: 0 }}>
                還沒碰過：{untouched.map((s, i) => (
                  <span key={s.id}>{i > 0 && "、"}<Link href={`/study?th=${s.id}`}>{s.name}</Link></span>
                ))}
              </p>
            )}
          </div>

          <div className="card" style={{ marginBottom: 16 }}>
            <h2 style={{ fontSize: 22, marginBottom: 10 }}>各理論答對率</h2>
            <div className="thbars">
              {stats.map((s) => (
                <Link key={s.id} href={`/study?th=${s.id}`} className="thbar" title={`${s.name}：答對 ${s.correct} 次、答錯 ${s.wrong} 次`}>
                  <span className="nm"><i style={{ background: s.color }} />{s.name}</span>
                  <span className="track">
                    {s.acc !== null && <span className="fill" style={{ width: `${Math.round(s.acc * 100)}%`, background: s.acc < 0.6 ? "var(--bad)" : s.acc < 0.8 ? "var(--gold)" : "var(--good)" }} />}
                  </span>
                  <span className="pc">{s.acc === null ? "未作答" : `${Math.round(s.acc * 100)}%`}</span>
                </Link>
              ))}
            </div>
            <p className="mute" style={{ fontSize: 13, marginBottom: 0 }}>紅色低於 60%、黃色 60～79%、綠色 80% 以上。點理論名稱可以直接去練。</p>
          </div>

          <div className="card">
            <div className="row" style={{ justifyContent: "space-between" }}>
              <h2 style={{ fontSize: 22 }}>我的錯題（{wrongQs.length}）</h2>
              {wrongQs.length > 0 && <Link className="btn small" href="/study?mode=wrong">錯題本重練</Link>}
            </div>
            <p className="mute" style={{ fontSize: 14 }}>最近一次還是答錯的排前面；點題目可以看正解與每個選項的解析。</p>
            <div style={{ display: "grid", gap: 8 }}>
              {wrongQs.map((q) => {
                const r = map[q.id];
                const isOpen = open === q.id;
                return (
                  <div key={q.id} className="wrongq">
                    <button className="wq-head" onClick={() => setOpen(isOpen ? null : q.id)} aria-expanded={isOpen}>
                      <span>
                        <small className="mute">{examLabel(bank, q)}</small>
                        <br />
                        {q.topic && <b>{q.topic}：</b>}
                        {q.q.slice(0, 60)}{q.q.length > 60 ? "…" : ""}
                      </span>
                      <span className={`chip${r.last ? "" : " bad"}`}>{r.last ? "已訂正" : "還沒訂正"}・錯 {r.wrong} 次</span>
                    </button>
                    {isOpen && (
                      <div className="wq-body">
                        <p style={{ whiteSpace: "pre-wrap" }}>{q.q}</p>
                        {q.o?.map(([t, why], i) => (
                          <p key={i} style={{ margin: "4px 0", color: q.ans?.includes(i) ? "var(--good)" : undefined }}>
                            <b>{LETTERS[i]}. {t}</b>{q.ans?.includes(i) && "（正解）"}
                            <br /><small className="mute">{why}</small>
                          </p>
                        ))}
                        {q.k && <ul>{q.k.map((k, i) => <li key={i}>{k}</li>)}</ul>}
                        {q.kw && <div className="kw"><b>關鍵字</b>：{q.kw}</div>}
                        <Link className="btn small sea" style={{ marginTop: 8 }} href={`/study?q=${encodeURIComponent(q.id)}`}>再做一次這題</Link>
                      </div>
                    )}
                  </div>
                );
              })}
              {wrongQs.length === 0 && <p className="mute">目前沒有錯題，做得好！</p>}
            </div>
          </div>
        </>
      )}
    </main>
  );
}
