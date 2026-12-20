"use client";
import { useCallback, useEffect, useState } from "react";
import { supabase } from "./supabase";

// 每題的作答紀錄：這台裝置一定存一份；登入後也寫進資料庫並合併
export type Rec = { correct: number; wrong: number; last: boolean };
export type ProgressMap = Record<string, Rec>;

const KEY = "edpsy-progress-v1";

function readLocal(): ProgressMap {
  try {
    return JSON.parse(localStorage.getItem(KEY) || "{}");
  } catch {
    return {};
  }
}
function writeLocal(p: ProgressMap) {
  try {
    localStorage.setItem(KEY, JSON.stringify(p));
  } catch {
    /* 無痕模式等情況存不了就算了 */
  }
}

const subs = new Set<(p: ProgressMap) => void>();

export function useProgress(userId?: string) {
  const [map, setMap] = useState<ProgressMap>({});

  useEffect(() => {
    setMap(readLocal());
    const on = (p: ProgressMap) => setMap(p);
    subs.add(on);
    return () => {
      subs.delete(on);
    };
  }, []);

  useEffect(() => {
    if (!supabase || !userId) return;
    supabase
      .from("progress")
      .select("qid, correct, wrong, last_correct")
      .eq("user_id", userId)
      .then(({ data }) => {
        if (!data) return;
        const merged = readLocal();
        for (const r of data) {
          const cur = merged[r.qid];
          if (!cur || r.correct + r.wrong >= cur.correct + cur.wrong) {
            merged[r.qid] = { correct: r.correct, wrong: r.wrong, last: r.last_correct };
          }
        }
        writeLocal(merged);
        subs.forEach((f) => f(merged));
      });
  }, [userId]);

  const record = useCallback(
    async (qid: string, ok: boolean): Promise<number> => {
      const p = readLocal();
      const cur = p[qid] || { correct: 0, wrong: 0, last: false };
      p[qid] = { correct: cur.correct + (ok ? 1 : 0), wrong: cur.wrong + (ok ? 0 : 1), last: ok };
      writeLocal(p);
      subs.forEach((f) => f({ ...p }));
      if (supabase && userId) {
        const { data } = await supabase.rpc("record_study", { p_qid: qid, p_correct: ok });
        return typeof data === "number" ? data : 0;
      }
      return 0;
    },
    [userId]
  );

  return { map, record };
}

export function masteryOf(map: ProgressMap, qids: string[]) {
  if (qids.length === 0) return null;
  const done = qids.filter((id) => (map[id]?.correct || 0) > 0).length;
  return done / qids.length;
}
