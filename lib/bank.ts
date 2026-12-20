"use client";
import { useEffect, useState } from "react";
import { supabase } from "./supabase";

export type Theory = { id: string; name: string };
export type Chapter = { id: number; name: string; short: string; color: string; theories: Theory[] };
export type Link = { a: string; b: string; label: string };
export type Exam = { id: string; year: number; level: string; subject: string; source: string; note: string };
export type Question = {
  id: string;
  exam: string;
  no: string;
  t: "s" | "m" | "a";
  ch: number;
  th: string;
  q: string;
  kw?: string;
  o?: [string, string][];
  ans?: number[];
  h?: string;
  k?: string[];
  pts?: number;
  sec?: number;
  topic?: string;
  ref?: boolean;
};
export type Unit = { id: number; name: string; sub: string };
export type Bank = { meta: { chapters: Chapter[]; links: Link[]; units: Unit[] }; exams: Exam[]; questions: Question[] };

let cache: Promise<Bank> | null = null;
let custom: Promise<Bank> | null = null;

export function loadBank(): Promise<Bank> {
  if (!cache) cache = fetch("/data/bank.json").then((r) => r.json());
  return cache;
}

// 登入後再合併老師用 Excel 匯入的自訂題目
async function loadWithCustom(): Promise<Bank> {
  const base = await loadBank();
  if (!supabase) return base;
  const { data: sess } = await supabase.auth.getSession();
  if (!sess.session) return base;
  const [{ data: rows }, { data: keys }] = await Promise.all([
    supabase.from("custom_questions").select("id, data").order("created_at"),
    supabase.rpc("custom_keys"),
  ]);
  if (!rows || rows.length === 0) return base;
  const k = (keys || {}) as Record<string, number[]>;
  const exams = [...base.exams];
  const questions = [...base.questions];
  for (const r of rows) {
    const d = r.data as Question & { year: number; level: string; subject: string };
    if (!exams.some((e) => e.id === d.exam)) {
      exams.push({ id: d.exam, year: d.year, level: d.level, subject: d.subject, source: "老師匯入", note: "" });
    }
    questions.push({ ...d, id: r.id, ans: k[r.id] });
  }
  return { ...base, exams, questions };
}

export function reloadBank() {
  custom = null;
}

export function useBank() {
  const [bank, setBank] = useState<Bank | null>(null);
  useEffect(() => {
    loadBank().then(setBank);
    if (!custom) custom = loadWithCustom().catch(() => loadBank());
    custom.then(setBank);
  }, []);
  return bank;
}

export const LETTERS = ["A", "B", "C", "D", "E", "F"];
// 課堂同步戰的選項色塊（Kahoot 式：顏色＋形狀，色弱也分得出來）
export const TILES = [
  { color: "#e2574c", shape: "▲" },
  { color: "#3b7fc4", shape: "◆" },
  { color: "#d99a12", shape: "●" },
  { color: "#3f9d5a", shape: "■" },
];
export function shortNo(no: string) {
  const m = no.match(/^(選|問|綜)(\d+)$/);
  if (!m) return no;
  return `${m[1] === "選" ? "選擇題" : m[1] === "問" ? "問答題" : "綜合題"}第 ${m[2]} 題`;
}

export function examLabel(bank: Bank, q: Question) {
  const e = bank.exams.find((x) => x.id === q.exam);
  return e ? `${e.year} 年${e.level}教檢｜${e.subject}｜${shortNo(q.no)}` : q.no;
}

export function theoryOf(bank: Bank, id: string) {
  for (const c of bank.meta.chapters) {
    const t = c.theories.find((x) => x.id === id);
    if (t) return { chapter: c, theory: t };
  }
  return null;
}

export function sameSet(a: number[], b: number[]) {
  if (a.length !== b.length) return false;
  const s = [...a].sort().join(",");
  return s === [...b].sort().join(",");
}
