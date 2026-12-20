"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "./supabase";

export type Round = {
  id: number;
  class_id: string;
  qid: string;
  status: "open" | "revealed";
  opened_at: string;
  closes_at: string;
  revealed_at: string | null;
};
export type Stats = {
  answered: number;
  members: number;
  correct: number;
  options: Record<string, number>;
  teams: { team: number; members: number; answered: number; correct: number }[];
  key: number[] | null;
};
export type Member = { user_id: string; display_name: string; seat_no: number; team: number; coins: number; xp: number };

// 訂閱某班最新一題。斷線、手機鎖屏回來、切回分頁時都重新抓一次，確保接回當下的題目
export function useLatestRound(classId: string | null) {
  const [round, setRound] = useState<Round | null>(null);
  const [online, setOnline] = useState(true);

  const fetchLatest = useCallback(async () => {
    if (!supabase || !classId) return;
    const { data } = await supabase
      .from("rounds")
      .select("*")
      .eq("class_id", classId)
      .order("id", { ascending: false })
      .limit(1)
      .maybeSingle();
    setRound((data as Round) || null);
  }, [classId]);

  useEffect(() => {
    if (!supabase || !classId) return;
    fetchLatest();
    const ch = supabase
      .channel(`rounds-${classId}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "rounds", filter: `class_id=eq.${classId}` }, () =>
        fetchLatest()
      )
      .subscribe((status) => {
        const ok = status === "SUBSCRIBED";
        setOnline(ok);
        if (ok) fetchLatest();
      });
    const onVisible = () => {
      if (document.visibilityState === "visible") fetchLatest();
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", fetchLatest);
    // 保險：每 15 秒對一次，即使某則即時訊息漏掉也接得回來
    const poll = window.setInterval(fetchLatest, 15000);
    return () => {
      supabase!.removeChannel(ch);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", fetchLatest);
      window.clearInterval(poll);
    };
  }, [classId, fetchLatest]);

  return { round, online, refetch: fetchLatest };
}

export async function fetchStats(roundId: number): Promise<Stats | null> {
  if (!supabase) return null;
  const { data, error } = await supabase.rpc("round_stats", { p_round: roundId });
  if (error) return null;
  return data as Stats;
}

export async function fetchBoard(classId: string): Promise<Member[]> {
  if (!supabase) return [];
  const { data } = await supabase.rpc("class_board", { p_class: classId });
  return (data as Member[]) || [];
}

// 以伺服器時間為準的倒數（用開題時間校正本機時鐘誤差）
export function useCountdown(round: Round | null) {
  const [left, setLeft] = useState(0);
  const offset = useRef(0);
  useEffect(() => {
    if (!round || round.status !== "open") {
      setLeft(0);
      return;
    }
    const end = new Date(round.closes_at).getTime();
    const tick = () => setLeft(Math.max(0, Math.ceil((end - Date.now() - offset.current) / 1000)));
    tick();
    const t = window.setInterval(tick, 250);
    return () => window.clearInterval(t);
  }, [round]);
  return left;
}

export const TEAM_NAMES = ["未選隊伍", "珊瑚隊", "海龜隊", "燈塔隊", "海鷗隊", "鯨魚隊", "椰子隊", "浪花隊", "星砂隊"];

export const TEAM_COLORS = ["#cfc6b5", "#ef6f53", "#3f9d5a", "#d99a12", "#3b7fc4", "#8e6cc0", "#2a9d8f", "#e76f9a", "#6c757d"];
