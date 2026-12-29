"use client";
import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { supabase } from "@/lib/supabase";

function Callback() {
  const router = useRouter();
  const params = useSearchParams();
  const [msg, setMsg] = useState("登入中…");

  useEffect(() => {
    let saved: string | null = null;
    try {
      saved = localStorage.getItem("edpsy-after-login");
      localStorage.removeItem("edpsy-after-login");
    } catch {
      saved = null;
    }
    const next = params.get("next") || saved || "/";
    const safe = next.startsWith("/") && !next.startsWith("//") ? next : "/";
    if (!supabase) return router.replace(safe);
    const err = params.get("error_description");
    if (err) {
      setMsg(`登入失敗：${err}`);
      return;
    }
    // supabase-js 會自動用網址上的 code 換成登入狀態，這裡等它完成
    let done = false;
    const go = () => {
      if (!done) {
        done = true;
        // 老師從首頁登入，直接帶到老師主控台
        if (safe === "/") supabase!.rpc("my_role").then(({ data }) => router.replace(data === "teacher" ? "/teacher" : "/"));
        else router.replace(safe);
      }
    };
    const { data } = supabase.auth.onAuthStateChange((_e, s) => s && go());
    supabase.auth.getSession().then(({ data: d }) => d.session && go());
    const t = window.setTimeout(() => setMsg("登入好像卡住了，請回首頁再試一次。"), 8000);
    return () => {
      data.subscription.unsubscribe();
      window.clearTimeout(t);
    };
  }, [params, router]);

  return (
    <main className="wrap">
      <p>{msg}</p>
    </main>
  );
}

export default function Page() {
  return (
    <Suspense fallback={<main className="wrap"><p>登入中…</p></main>}>
      <Callback />
    </Suspense>
  );
}
