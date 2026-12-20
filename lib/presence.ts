"use client";
import { useEffect, useRef, useState } from "react";
import type { RealtimeChannel } from "@supabase/supabase-js";
import { supabase } from "./supabase";
import type { Avatar } from "./avatar";

export type Other = { id: string; name: string; avatar: Avatar; x: number; z: number; t: number };

// 島上的同學：presence 記錄誰在線與外觀，broadcast 傳位置（每秒最多 5 次）
export function useWorld(me: { id: string; name: string } | null, avatar: Avatar | null, pos: React.MutableRefObject<{ x: number; z: number }>) {
  const [others, setOthers] = useState<Record<string, Other>>({});
  const chRef = useRef<RealtimeChannel | null>(null);

  useEffect(() => {
    if (!supabase || !me || !avatar) return;
    const ch = supabase.channel("island-world", { config: { presence: { key: me.id }, broadcast: { self: false } } });
    chRef.current = ch;
    ch.on("presence", { event: "sync" }, () => {
      const state = ch.presenceState<{ name: string; avatar: Avatar; x: number; z: number }>();
      setOthers((prev) => {
        const next: Record<string, Other> = {};
        for (const [id, metas] of Object.entries(state)) {
          if (id === me.id || !metas[0]) continue;
          const m = metas[0];
          next[id] = prev[id] ? { ...prev[id], name: m.name, avatar: m.avatar } : { id, name: m.name, avatar: m.avatar, x: m.x, z: m.z, t: Date.now() };
        }
        return next;
      });
    })
      .on("broadcast", { event: "pos" }, ({ payload }) => {
        const p = payload as { id: string; x: number; z: number };
        setOthers((prev) => (prev[p.id] ? { ...prev, [p.id]: { ...prev[p.id], x: p.x, z: p.z, t: Date.now() } } : prev));
      })
      .subscribe((status) => {
        if (status === "SUBSCRIBED") ch.track({ name: me.name, avatar, x: pos.current.x, z: pos.current.z });
      });

    let last = { x: NaN, z: NaN };
    const timer = window.setInterval(() => {
      const p = pos.current;
      if (Math.abs(p.x - last.x) + Math.abs(p.z - last.z) < 0.05) return;
      last = { ...p };
      ch.send({ type: "broadcast", event: "pos", payload: { id: me.id, x: +p.x.toFixed(2), z: +p.z.toFixed(2) } });
    }, 200);
    // 每 20 秒更新一次 presence 的位置，給剛進來的人看
    const slow = window.setInterval(() => ch.track({ name: me.name, avatar, x: pos.current.x, z: pos.current.z }), 20000);
    return () => {
      window.clearInterval(timer);
      window.clearInterval(slow);
      supabase!.removeChannel(ch);
      chRef.current = null;
    };
  }, [me?.id, me?.name, avatar]); // eslint-disable-line react-hooks/exhaustive-deps

  return Object.values(others);
}
