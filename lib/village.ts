"use client";
import { useCallback, useEffect, useState } from "react";
import { supabase } from "./supabase";

export type Village = {
  team: number;
  hp: number;
  max_hp: number;
  levels: number[];
  points: number;
  last_points: number;
  shield_until: string | null;
  members: number;
  hits_today: number;
};
export type Skill = { id: string; name: string; kind: "attack" | "repair" | "passive"; effect: string; th: string; unlocked: boolean; progress: number; total: number };
export type LogEntry = { id: number; at: string; kind: "attack" | "repair" | "upgrade"; from: number; to: number; amount: number; note: string | null; who: string | null };
export type VillageState = {
  my_team: number | null;
  siege_until: string | null;
  today: { attacks: number; repairs: number; streak: number; attack_cap: number };
  villages: Village[];
  skills: Skill[];
  log: LogEntry[];
};

// 建築照馬斯洛需求層次，由下往上
export const TIERS = [
  { name: "糧倉", need: "生理需求", effect: "村莊血量上限 +20／級", color: "#e9b872" },
  { name: "城牆", need: "安全需求", effect: "受到的傷害 −8%／級", color: "#9aa5ad" },
  { name: "廣場", need: "愛與隸屬", effect: "隊友修復量 +2／級", color: "#f6a5c0" },
  { name: "學堂", need: "尊重需求", effect: "攻擊傷害 +8%／級", color: "#6fa8dc" },
  { name: "燈塔", need: "自我實現", effect: "每次答對多拿 1 金幣／級", color: "#ffd166" },
];

export function useMyClass(userId?: string) {
  const [cls, setCls] = useState<{ id: string; name: string; code: string; teacher: boolean } | null>(null);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    if (!supabase || !userId) {
      setLoaded(true);
      return;
    }
    (async () => {
      const want = localStorage.getItem("edpsy-class") || localStorage.getItem("edpsy-teach");
      const { data: mem } = await supabase!
        .from("class_members")
        .select("class_id, classes(name, code)")
        .eq("user_id", userId)
        .order("joined_at", { ascending: false });
      const rows = (mem || []).map((r) => {
        const c = r.classes as unknown as { name: string; code: string };
        return { id: r.class_id as string, name: c?.name, code: c?.code, teacher: false };
      });
      const { data: own } = await supabase!.from("classes").select("id, name, code").eq("teacher_id", userId).order("created_at", { ascending: false });
      const all = [...rows, ...(own || []).map((c) => ({ ...c, teacher: true }))];
      setCls(all.find((c) => c.id === want) || all[0] || null);
      setLoaded(true);
    })();
  }, [userId]);
  return { cls, loaded };
}

export function useVillageState(classId: string | null, every = 5000) {
  const [state, setState] = useState<VillageState | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    if (!supabase || !classId) return;
    const { data, error: e } = await supabase.rpc("village_state", { p_class: classId });
    if (e) setError(e.message);
    else {
      setError("");
      setState(data as VillageState);
    }
  }, [classId]);
  useEffect(() => {
    load();
    const t = window.setInterval(load, every);
    const vis = () => document.visibilityState === "visible" && load();
    document.addEventListener("visibilitychange", vis);
    return () => {
      window.clearInterval(t);
      document.removeEventListener("visibilitychange", vis);
    };
  }, [load, every]);
  return { state, error, reload: load };
}

// 建築記憶度（遺忘曲線）與多元智能職業
export type Extra = {
  fresh: Record<string, { fresh: number; factor: number; review_days: number; last_review_at: string }>;
  job: string | null;
  job_locked: boolean;
  can_pick: boolean;
  jobs: { id: string; name: string; effect: string }[];
};
export function useVillageExtra(classId: string | null, every = 10000) {
  const [extra, setExtra] = useState<Extra | null>(null);
  const load = useCallback(() => {
    if (!supabase || !classId) return;
    supabase.rpc("village_extra", { p_class: classId }).then(({ data, error }) => !error && setExtra(data as Extra));
  }, [classId]);
  useEffect(() => {
    load();
    const t = window.setInterval(load, every);
    return () => window.clearInterval(t);
  }, [load, every]);
  return { extra, reloadExtra: load };
}
