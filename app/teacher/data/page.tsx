"use client";
import { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { supabase, useSession, errText } from "@/lib/supabase";
import { useBank, examLabel, theoryOf, LETTERS } from "@/lib/bank";
import { TEAM_NAMES } from "@/lib/live";
import SignInGate from "@/components/SignInGate";

type Stat = { qid: string; live_answered: number; live_correct: number; study_tries: number; study_wrong: number; study_students: number };
type Row = {
  seat_no: number; display_name: string; email: string | null; team: number; coins: number; xp: number;
  live_answered: number; live_correct: number; live_total: number; mastered: number; wrong_total: number;
};

function csvCell(v: unknown) {
  const s = String(v ?? "");
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

// 下載成 Excel 打得開的 CSV（加 BOM 才不會亂碼）
function downloadCsv(name: string, rows: (string | number)[][]) {
  const text = "\uFEFF" + rows.map((r) => r.map(csvCell).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

function DataPage() {
  const { session, ready } = useSession();
  const bank = useBank();
  const params = useSearchParams();
  const [classes, setClasses] = useState<{ id: string; name: string }[]>([]);
  const [clsId, setClsId] = useState(params.get("class") || "");
  const [stats, setStats] = useState<Stat[]>([]);
  const [report, setReport] = useState<Row[]>([]);
  const [err, setErr] = useState("");
  const [tab, setTab] = useState<"w" | "q" | "s">("w");
  const [wy, setWy] = useState<number | 0>(0);

  useEffect(() => {
    if (!supabase || !session) return;
    supabase.from("classes").select("id, name").eq("teacher_id", session.user.id).order("created_at", { ascending: false })
      .then(({ data }) => {
        setClasses(data || []);
        if (!clsId && data?.[0]) setClsId(data[0].id);
      });
  }, [session]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!supabase || !clsId) return;
    setErr("");
    Promise.all([supabase.rpc("class_question_stats", { p_class: clsId }), supabase.rpc("class_report", { p_class: clsId })]).then(([a, b]) => {
      if (a.error || b.error) setErr(errText(a.error || b.error));
      setStats((a.data as Stat[]) || []);
      setReport((b.data as Row[]) || []);
    });
  }, [clsId]);

  const rows = useMemo(() => {
    if (!bank) return [];
    return stats
      .map((s) => {
        const q = bank.questions.find((x) => x.id === s.qid);
        const tries = s.live_answered + s.study_tries;
        const wrong = s.live_answered - s.live_correct + s.study_wrong;
        return { s, q, tries, wrong, rate: tries ? wrong / tries : 0 };
      })
      .filter((r) => r.q)
      .sort((a, b) => b.rate - a.rate || b.tries - a.tries);
  }, [stats, bank]);

  // 弱點分析：年度 × 理論的答錯率
  const years = useMemo(() => (bank ? [...new Set(bank.exams.map((e) => e.year))].sort((a, b) => b - a) : []), [bank]);
  const weak = useMemo(() => {
    if (!bank) return { cells: new Map<string, { tries: number; wrong: number }>(), theories: [] as { id: string; name: string; ch: number; color: string }[] };
    const yearOf = (exam: string) => bank.exams.find((e) => e.id === exam)?.year || 0;
    const cells = new Map<string, { tries: number; wrong: number }>();
    const add = (k: string, tries: number, wrong: number) => {
      const c = cells.get(k) || { tries: 0, wrong: 0 };
      cells.set(k, { tries: c.tries + tries, wrong: c.wrong + wrong });
    };
    for (const r of rows) {
      const y = yearOf(r.q!.exam);
      add(`${y}|${r.q!.th}`, r.tries, r.wrong);
      add(`0|${r.q!.th}`, r.tries, r.wrong);
      add(`${y}|*`, r.tries, r.wrong);
      add(`0|*`, r.tries, r.wrong);
    }
    const theories = bank.meta.chapters.flatMap((c) => c.theories.map((t) => ({ id: t.id, name: t.name, ch: c.id, color: c.color })))
      .filter((t) => cells.has(`0|${t.id}`));
    return { cells, theories };
  }, [rows, bank]);
  const cell = (y: number, th: string) => {
    const c = weak.cells.get(`${y}|${th}`);
    return c && c.tries ? { rate: c.wrong / c.tries, ...c } : null;
  };
  const heat = (rate: number) => (rate >= 0.4 ? "#f6c9bf" : rate >= 0.2 ? "#fbe3a8" : "#cfe9d6");

  if (!ready) return <main className="wrap"><p>載入中…</p></main>;
  if (!supabase || !session) return <main className="wrap"><SignInGate next="/teacher/data" title="數據與成績" text="看各題答錯率、學生成績，並匯出成 Excel。" /></main>;

  const clsName = classes.find((c) => c.id === clsId)?.name || "班級";
  const exportReport = () =>
    downloadCsv(`${clsName}-成績.csv`, [
      ["座號", "姓名", "Email", "隊伍", "金幣", "經驗值", "同步戰作答題數", "同步戰答對題數", "同步戰總題數", "同步戰答對率", "答對過的考古題數", "累計答錯次數"],
      ...report.map((r) => [
        r.seat_no, r.display_name, r.email || "", TEAM_NAMES[r.team], r.coins, r.xp, r.live_answered, r.live_correct, r.live_total,
        r.live_answered ? `${Math.round((r.live_correct / r.live_answered) * 100)}%` : "", r.mastered, r.wrong_total,
      ]),
    ]);
  const exportQuestions = () =>
    downloadCsv(`${clsName}-各題答錯率.csv`, [
      ["題目", "主題", "理論", "同步戰作答", "同步戰答對", "自學作答次數", "自學答錯次數", "整體答錯率"],
      ...rows.map((r) => [
        examLabel(bank!, r.q!), r.q!.topic || "", theoryOf(bank!, r.q!.th)?.theory.name || "", r.s.live_answered, r.s.live_correct,
        r.s.study_tries, r.s.study_wrong, `${Math.round(r.rate * 100)}%`,
      ]),
    ]);

  return (
    <main className="wrap">
      <div className="row" style={{ justifyContent: "space-between", marginBottom: 14 }}>
        <div className="row">
          <Link className="btn ghost small" href="/teacher">← 老師主控台</Link>
          <h1 style={{ fontSize: 30 }}>數據與成績</h1>
        </div>
        <select className="input" style={{ width: "auto" }} value={clsId} onChange={(e) => setClsId(e.target.value)} aria-label="班級">
          {classes.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </div>
      {err && <p className="notice">讀不到資料：{err}。請確認已在 Supabase 執行 migrations_004_teacher.sql。</p>}
      <div className="seg" role="tablist" style={{ display: "inline-flex", marginBottom: 14 }}>
        <button className="tog" role="tab" aria-pressed={tab === "w"} onClick={() => setTab("w")}>各年度弱點分析</button>
        <button className="tog" role="tab" aria-pressed={tab === "q"} onClick={() => setTab("q")}>各題答錯率</button>
        <button className="tog" role="tab" aria-pressed={tab === "s"} onClick={() => setTab("s")}>學生成績</button>
      </div>

      {tab === "w" ? (
        <div className="card">
          <div className="row" style={{ justifyContent: "space-between", marginBottom: 6 }}>
            <p className="mute" style={{ margin: 0 }}>全班在每一年度考古題、每一個理論的答錯率（課堂同步戰＋自學合計）。紅色答錯率 40% 以上、黃色 20～39%、綠色低於 20%。</p>
            <button className="btn small" disabled={!weak.theories.length} onClick={() =>
              downloadCsv(`${clsName}-各年度弱點分析.csv`, [
                ["章", "理論", "全部年度", ...years.map((y) => `${y} 年`)],
                ...weak.theories.map((t) => [t.ch, t.name, ...[0, ...years].map((y) => { const c = cell(y, t.id); return c ? `${Math.round(c.rate * 100)}%（${c.wrong}/${c.tries}）` : ""; })]),
              ])}>匯出 Excel（CSV）</button>
          </div>
          {weak.theories.length === 0 ? <p className="mute">還沒有作答紀錄。學生在課堂同步戰或自學道場作答後，這裡就會出現分析。</p> : (
            <>
              <h3 style={{ fontSize: 18, margin: "14px 0 8px" }}>每年最弱的三個理論</h3>
              <div className="weak-years">
                {[0, ...years].map((y) => {
                  const top = weak.theories.map((t) => ({ t, c: cell(y, t.id) })).filter((x) => x.c && x.c.tries >= 1).sort((a, b) => b.c!.rate - a.c!.rate || b.c!.tries - a.c!.tries).slice(0, 3);
                  const all = cell(y, "*");
                  return (
                    <button key={y} className={`weak-year${wy === y ? " on" : ""}`} onClick={() => setWy(y)}>
                      <b>{y ? `${y} 年` : "全部年度"}</b>
                      <small className="mute">{all ? `答錯率 ${Math.round(all.rate * 100)}%・作答 ${all.tries} 次` : "還沒有人作答"}</small>
                      <ol>{top.map(({ t, c }) => <li key={t.id}>{t.name} <b style={{ color: c!.rate >= 0.4 ? "var(--bad)" : "inherit" }}>{Math.round(c!.rate * 100)}%</b></li>)}</ol>
                    </button>
                  );
                })}
              </div>
              <h3 style={{ fontSize: 18, margin: "18px 0 8px" }}>年度 × 理論答錯率</h3>
              <div className="tablewrap">
                <table className="dtable heat">
                  <thead><tr><th>理論</th><th>全部</th>{years.map((y) => <th key={y}>{y}</th>)}</tr></thead>
                  <tbody>
                    {[...weak.theories].sort((a, b) => (cell(wy, b.id)?.rate ?? -1) - (cell(wy, a.id)?.rate ?? -1)).map((t) => (
                      <tr key={t.id}>
                        <td><span className="dot" style={{ background: t.color }} />第 {t.ch} 章・{t.name}</td>
                        {[0, ...years].map((y) => {
                          const c = cell(y, t.id);
                          return (
                            <td key={y} style={{ background: c ? heat(c.rate) : undefined, outline: y === wy ? "2px solid var(--ink)" : undefined }} title={c ? `答錯 ${c.wrong} / 作答 ${c.tries}` : "這一年沒有這個理論的題目被作答"}>
                              {c ? <><b>{Math.round(c.rate * 100)}%</b><small className="mute"> {c.tries} 次</small></> : <span className="mute">—</span>}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="mute" style={{ fontSize: 13 }}>點上面的年度卡片，表格會依那一年的答錯率排序。「—」代表那一年沒有這個理論的題目，或還沒有人作答。作答次數少時答錯率僅供參考。</p>
            </>
          )}
        </div>
      ) : tab === "q" ? (
        <div className="card">
          <div className="row" style={{ justifyContent: "space-between", marginBottom: 10 }}>
            <p className="mute" style={{ margin: 0 }}>合計課堂同步戰與這班學生的自學紀錄，答錯率高的排前面，適合挑來上課檢討。</p>
            <button className="btn small" onClick={exportQuestions} disabled={!rows.length}>匯出 Excel（CSV）</button>
          </div>
          {rows.length === 0 ? <p className="mute">還沒有作答紀錄。</p> : (
            <div className="tablewrap">
              <table className="dtable">
                <thead><tr><th>題目</th><th>理論</th><th>作答</th><th>答錯率</th><th>同步戰最多人選</th></tr></thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.s.qid}>
                      <td><small className="mute">{examLabel(bank!, r.q!)}</small><br />{r.q!.topic && <b>{r.q!.topic}：</b>}{r.q!.q.slice(0, 50)}{r.q!.q.length > 50 ? "…" : ""}</td>
                      <td>{theoryOf(bank!, r.q!.th)?.theory.name}</td>
                      <td>{r.tries}</td>
                      <td>
                        <div className="rate"><i style={{ width: `${Math.round(r.rate * 100)}%` }} /></div>
                        <b>{Math.round(r.rate * 100)}%</b>
                      </td>
                      <td>{r.s.live_answered ? `答對 ${r.s.live_correct}/${r.s.live_answered}` : "—"}{r.q!.ans && <small className="mute"><br />正解 {r.q!.ans.map((i) => LETTERS[i]).join("")}</small>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        <div className="card">
          <div className="row" style={{ justifyContent: "space-between", marginBottom: 10 }}>
            <p className="mute" style={{ margin: 0 }}>{report.length} 位學生。匯出的檔案可以直接用 Excel 或 Google 試算表打開。</p>
            <button className="btn small" onClick={exportReport} disabled={!report.length}>匯出成績（CSV）</button>
          </div>
          <div className="tablewrap">
            <table className="dtable">
              <thead><tr><th>座號</th><th>姓名</th><th>隊伍</th><th>金幣</th><th>同步戰</th><th>答對過</th><th>累計答錯</th></tr></thead>
              <tbody>
                {report.map((r) => (
                  <tr key={r.seat_no}>
                    <td>{r.seat_no}</td><td>{r.display_name}</td><td>{TEAM_NAMES[r.team]}</td><td>{r.coins}</td>
                    <td>{r.live_correct}/{r.live_total}{r.live_answered ? `（${Math.round((r.live_correct / r.live_answered) * 100)}%）` : ""}</td>
                    <td>{r.mastered} 題</td><td>{r.wrong_total}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </main>
  );
}

export default function Page() {
  return (
    <Suspense fallback={<main className="wrap"><p>載入中…</p></main>}>
      <DataPage />
    </Suspense>
  );
}
