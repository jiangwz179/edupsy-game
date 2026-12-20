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
  const [tab, setTab] = useState<"q" | "s">("q");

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
        <button className="tog" role="tab" aria-pressed={tab === "q"} onClick={() => setTab("q")}>各題答錯率</button>
        <button className="tog" role="tab" aria-pressed={tab === "s"} onClick={() => setTab("s")}>學生成績</button>
      </div>

      {tab === "q" ? (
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
