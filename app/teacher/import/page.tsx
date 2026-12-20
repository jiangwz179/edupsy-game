"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import * as XLSX from "xlsx";
import { supabase, useSession, errText } from "@/lib/supabase";
import { useBank, reloadBank, type Bank } from "@/lib/bank";
import SignInGate from "@/components/SignInGate";

const HEADERS = ["年度", "類科", "科目", "題號", "單元", "主題", "章", "理論", "題目", "選項A", "解析A", "選項B", "解析B", "選項C", "解析C", "選項D", "解析D", "答案", "關鍵字"];

type Parsed = { id: string; ok: boolean; problems: string[]; row: Record<string, unknown> };

function downloadTemplate(bank: Bank) {
  const wb = XLSX.utils.book_new();
  const sample = [
    HEADERS,
    [111, "國小", "學習者發展與適性輔導", "選1", 1, "增強時制", 4, "操作制約", "（題目文字）", "選項 A", "為什麼不是 A", "選項 B", "為什麼不是 B", "選項 C", "為什麼不是 C", "選項 D", "為什麼是 D", "D", "關鍵字"],
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(sample), "題目");
  const guide = [
    ["欄位", "說明"],
    ["年度", "民國年，例如 111"],
    ["類科", "國小、中等、幼兒園"],
    ["題號", "例如 選1、選15"],
    ["單元", "1 學習理論、2 認知心理學、3 學習動機與個別差異、4 社會與道德發展與班級經營、5 教育理念與實務"],
    ["章／理論", "對應群島的章節與理論，見右邊的清單；理論可以填中文名稱"],
    ["答案", "填字母；多選題寫在一起，例如 AC"],
    ["解析", "每個選項為什麼對或錯，揭曉時會顯示"],
    [],
    ["章", "理論名稱"],
    ...bank.meta.chapters.flatMap((c) => c.theories.map((t) => [`${c.id} ${c.short}`, t.name])),
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(guide), "填寫說明");
  XLSX.writeFile(wb, "教心群島-題目匯入範本.xlsx");
}

function parseRows(bank: Bank, rows: Record<string, unknown>[]): Parsed[] {
  return rows
    .filter((r) => String(r["題目"] ?? "").trim())
    .map((r) => {
      const problems: string[] = [];
      const year = Number(r["年度"]);
      const level = String(r["類科"] ?? "國小").trim() || "國小";
      const subject = String(r["科目"] ?? "").trim() || "自訂題目";
      const no = String(r["題號"] ?? "").trim();
      const ch = Number(r["章"]);
      const chapter = bank.meta.chapters.find((c) => c.id === ch);
      const thRaw = String(r["理論"] ?? "").trim();
      const th = chapter?.theories.find((t) => t.name === thRaw || t.id === thRaw)?.id || chapter?.theories[0]?.id;
      const opts: [string, string][] = [];
      for (const L of ["A", "B", "C", "D"]) {
        const o = String(r[`選項${L}`] ?? "").trim();
        if (o) opts.push([o, String(r[`解析${L}`] ?? "").trim()]);
      }
      const ans = String(r["答案"] ?? "").toUpperCase().replace(/[^A-D]/g, "").split("").map((c) => c.charCodeAt(0) - 65);
      if (!year) problems.push("缺年度");
      if (!no) problems.push("缺題號");
      if (!chapter) problems.push("章要填 1～8");
      if (opts.length < 2) problems.push("至少要兩個選項");
      if (!ans.length || ans.some((i) => i >= opts.length)) problems.push("答案要填 A～D 且對得到選項");
      const exam = `custom-${year}-${level}-${subject}`.replace(/\s+/g, "");
      const id = `${exam}:${no}`;
      return {
        id,
        ok: problems.length === 0,
        problems,
        row: {
          id, exam, year, level, subject, no, t: ans.length > 1 ? "m" : "s",
          sec: Number(r["單元"]) || undefined, topic: String(r["主題"] ?? "").trim() || undefined,
          ch, th, q: String(r["題目"]).trim(), o: opts, ans, kw: String(r["關鍵字"] ?? "").trim() || undefined,
        },
      };
    });
}

export default function ImportPage() {
  const { session, ready } = useSession();
  const bank = useBank();
  const [parsed, setParsed] = useState<Parsed[]>([]);
  const [msg, setMsg] = useState("");
  const [mine, setMine] = useState<{ id: string; data: { q: string; year: number; subject: string; no: string } }[]>([]);
  const load = () => {
    if (!supabase || !session) return;
    supabase.from("custom_questions").select("id, data").eq("owner", session.user.id).order("created_at", { ascending: false })
      .then(({ data }) => setMine((data as typeof mine) || []));
  };
  useEffect(load, [session]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!ready || !bank) return <main className="wrap"><p>載入中…</p></main>;
  if (!supabase || !session) return <main className="wrap"><SignInGate next="/teacher/import" title="匯入題目" text="用 Excel 範本整理考古題，一次匯入，全班的自學、同步戰和村莊攻防都能用。" /></main>;

  const onFile = async (f: File) => {
    setMsg("");
    const wb = XLSX.read(await f.arrayBuffer());
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[wb.SheetNames[0]], { defval: "" });
    setParsed(parseRows(bank, rows));
  };
  const doImport = async () => {
    const good = parsed.filter((p) => p.ok).map((p) => p.row);
    const { data, error } = await supabase!.rpc("import_questions", { p_rows: good });
    if (error) return setMsg(errText(error));
    setMsg(`匯入完成：${data} 題。學生重新整理網頁後就看得到。`);
    setParsed([]);
    reloadBank();
    load();
  };
  const del = async (id: string) => {
    await supabase!.rpc("delete_custom_question", { p_id: id });
    reloadBank();
    load();
  };

  return (
    <main className="wrap" style={{ maxWidth: 960 }}>
      <div className="row" style={{ marginBottom: 14 }}>
        <Link className="btn ghost small" href="/teacher">← 老師主控台</Link>
        <h1 style={{ fontSize: 30 }}>匯入題目</h1>
      </div>
      <div className="card">
        <ol style={{ margin: 0, paddingLeft: 20, lineHeight: 2 }}>
          <li>下載範本，照第二頁「填寫說明」一題一列填好（可以用 Excel 或 Google 試算表，存成 .xlsx）。</li>
          <li>上傳檔案，先看預覽，有問題的列會標出原因。</li>
          <li>按「匯入」。答案只存在伺服器，學生端看不到；題目會出現在自學、同步戰出題清單和村莊攻防。</li>
        </ol>
        <div className="row" style={{ marginTop: 14 }}>
          <button className="btn sea" onClick={() => downloadTemplate(bank)}>下載 Excel 範本</button>
          <label className="btn" style={{ cursor: "pointer" }}>
            選擇檔案上傳
            <input type="file" accept=".xlsx,.xls,.csv" hidden onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} />
          </label>
        </div>
        {msg && <p className="notice" style={{ marginTop: 12 }}>{msg}</p>}
      </div>

      {parsed.length > 0 && (
        <div className="card" style={{ marginTop: 16 }}>
          <div className="row" style={{ justifyContent: "space-between" }}>
            <h2 style={{ fontSize: 22 }}>預覽：{parsed.filter((p) => p.ok).length} 題可匯入，{parsed.filter((p) => !p.ok).length} 題有問題</h2>
            <button className="btn" onClick={doImport} disabled={!parsed.some((p) => p.ok)}>匯入 {parsed.filter((p) => p.ok).length} 題</button>
          </div>
          <div className="tablewrap" style={{ marginTop: 10 }}>
            <table className="dtable">
              <thead><tr><th>題號</th><th>題目</th><th>答案</th><th>狀態</th></tr></thead>
              <tbody>
                {parsed.map((p, i) => (
                  <tr key={i}>
                    <td>{String(p.row.year)} {String(p.row.no)}</td>
                    <td>{String(p.row.q).slice(0, 60)}</td>
                    <td>{(p.row.ans as number[]).map((x) => "ABCD"[x]).join("")}</td>
                    <td style={{ color: p.ok ? "var(--good)" : "var(--bad)" }}>{p.ok ? "可匯入" : p.problems.join("、")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="card" style={{ marginTop: 16 }}>
        <h2 style={{ fontSize: 22, marginBottom: 8 }}>我匯入的題目（{mine.length}）</h2>
        {mine.length === 0 ? <p className="mute">還沒有。</p> : (
          <div style={{ display: "grid", gap: 6 }}>
            {mine.map((m) => (
              <div key={m.id} className="row" style={{ justifyContent: "space-between", borderBottom: "1px solid var(--line)", paddingBottom: 6 }}>
                <span><small className="mute">{m.data.year} 年・{m.data.subject}・{m.data.no}</small> {m.data.q.slice(0, 40)}</span>
                <button className="btn ghost small" onClick={() => del(m.id)}>刪除</button>
              </div>
            ))}
          </div>
        )}
      </div>
    </main>
  );
}
