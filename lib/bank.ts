"use client";
import { useEffect, useState } from "react";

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
export function loadBank(): Promise<Bank> {
  if (!cache) cache = fetch("/data/bank.json").then((r) => r.json());
  return cache;
}

export function useBank() {
  const [bank, setBank] = useState<Bank | null>(null);
  useEffect(() => {
    loadBank().then(setBank);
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
