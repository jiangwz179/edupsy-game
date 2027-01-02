"use client";
import { createClient, type SupabaseClient, type Session } from "@supabase/supabase-js";
import { useEffect, useState } from "react";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

// 還沒設定 Supabase 時回傳 null：大廳與自學照常可用，進度存在這台裝置
export const supabase: SupabaseClient | null =
  url && key
    ? createClient(url, key, {
        auth: { flowType: "pkce", persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
        realtime: { params: { eventsPerSecond: 20 } },
      })
    : null;

export type Profile = { id: string; display_name: string; avatar_url: string | null; coins: number; xp: number };

export function useSession() {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(!supabase);
  useEffect(() => {
    if (!supabase) return;
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setReady(true);
    });
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);
  return { session, ready };
}

const listeners = new Set<() => void>();
export function refreshProfile() {
  listeners.forEach((f) => f());
}

export function useProfile(userId: string | undefined) {
  const [profile, setProfile] = useState<Profile | null>(null);
  useEffect(() => {
    if (!supabase || !userId) {
      setProfile(null);
      return;
    }
    const load = () =>
      supabase!
        .from("profiles")
        .select("id, display_name, avatar_url, coins, xp")
        .eq("id", userId)
        .single()
        .then(({ data }) => data && setProfile(data as Profile));
    load();
    listeners.add(load);
    return () => {
      listeners.delete(load);
    };
  }, [userId]);
  return profile;
}

export function signInWithGoogle(next: string) {
  if (!supabase) return;
  // 登入後要回到的頁面存在瀏覽器，回呼網址不帶參數，Supabase 比對允許清單時才不會失敗
  try {
    localStorage.setItem("edpsy-after-login", next);
  } catch {
    /* ignore */
  }
  supabase.auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo: `${window.location.origin}/auth/callback` },
  });
}

export function errText(e: unknown) {
  if (e && typeof e === "object" && "message" in e) return String((e as { message: string }).message);
  return "發生錯誤，請再試一次";
}

// 老師或學生：看 Google 帳號是否在老師名單上（資料庫還沒更新時視為「未知」，維持原本的畫面）
export type Role = "teacher" | "student" | "unknown";
const roleCache = new Map<string, Role>();
export function useRole(userId: string | undefined): Role | null {
  const [role, setRole] = useState<Role | null>(userId ? roleCache.get(userId) ?? null : null);
  useEffect(() => {
    if (!supabase || !userId) return setRole(null);
    if (roleCache.has(userId)) return setRole(roleCache.get(userId)!);
    supabase.rpc("my_role").then(({ data, error }) => {
      if (error) console.warn("[教心群島] 讀不到老師／學生身分：", error.code, error.message);
      const r: Role = error ? "unknown" : data === "teacher" ? "teacher" : "student";
      roleCache.set(userId, r);
      setRole(r);
    });
  }, [userId]);
  return role;
}
