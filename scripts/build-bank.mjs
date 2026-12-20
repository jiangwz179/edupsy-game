// 把 data/exams/*.json 的考古題合併成前端題庫與 Supabase 答案鍵。
// 新增一份考古題：照 110-elem-learner.json 的格式放進 data/exams/，再跑 npm run bank。
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const examDir = path.join(root, "data", "exams");
const meta = JSON.parse(fs.readFileSync(path.join(root, "data", "chapters.json"), "utf8"));

const exams = [];
const questions = [];
for (const file of fs.readdirSync(examDir).filter((f) => f.endsWith(".json")).sort()) {
  const doc = JSON.parse(fs.readFileSync(path.join(examDir, file), "utf8"));
  exams.push(doc.exam);
  for (const q of doc.questions) {
    const id = `${doc.exam.id}:${q.no}`;
    const ch = meta.chapters.find((c) => c.id === q.ch);
    if (!ch) throw new Error(`${id} 的章節 ${q.ch} 不存在`);
    if (!ch.theories.some((t) => t.id === q.th)) throw new Error(`${id} 的理論 ${q.th} 不在第 ${q.ch} 章`);
    if (q.t === "s" || q.t === "m") {
      if (!Array.isArray(q.o) || !Array.isArray(q.ans) || q.ans.length === 0) throw new Error(`${id} 缺少選項或答案`);
    }
    questions.push({ id, exam: doc.exam.id, ...q });
  }
}

// 依簡報單元排序（同單元內維持檔案中的順序）
questions.forEach((q, i) => (q.ord = i));
questions.sort((a, b) => (a.sec || 99) - (b.sec || 99) || a.ord - b.ord);
questions.forEach((q) => delete q.ord);

fs.mkdirSync(path.join(root, "public", "data"), { recursive: true });
fs.writeFileSync(
  path.join(root, "public", "data", "bank.json"),
  JSON.stringify({ meta, exams, questions })
);

const keyed = questions.filter((q) => q.t === "s" || q.t === "m");
const sql =
  "-- 自動產生（npm run bank）：課堂同步戰的答案鍵，只有伺服器函式讀得到\n" +
  "insert into public.question_keys (qid, qtype, correct, th) values\n" +
  keyed.map((q) => `  ('${q.id.replace(/'/g, "''")}', '${q.t}', '{${q.ans.join(",")}}', '${q.th}')`).join(",\n") +
  "\non conflict (qid) do update set qtype = excluded.qtype, correct = excluded.correct, th = excluded.th;\n";
fs.mkdirSync(path.join(root, "supabase"), { recursive: true });
fs.writeFileSync(path.join(root, "supabase", "seed_keys.sql"), sql);

console.log(`題庫：${exams.length} 份考古題、${questions.length} 題（選擇題 ${keyed.length} 題）`);
