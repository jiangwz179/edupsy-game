"use client";
import { supabase, signInWithGoogle } from "@/lib/supabase";

export default function SignInGate({ next, title, text }: { next: string; title: string; text: string }) {
  if (!supabase) {
    return (
      <div className="card">
        <h2 style={{ fontSize: 24 }}>{title}</h2>
        <p className="notice" style={{ marginTop: 12 }}>
          這個網站還沒接上 Supabase，課堂同步戰暫時不能用。請在 Vercel 設定 NEXT_PUBLIC_SUPABASE_URL 與 NEXT_PUBLIC_SUPABASE_ANON_KEY 後重新部署。自學道場不受影響。
        </p>
      </div>
    );
  }
  return (
    <div className="card" style={{ textAlign: "center", padding: "40px 20px" }}>
      <h2 style={{ fontSize: 28 }}>{title}</h2>
      <p className="mute" style={{ maxWidth: 420, margin: "10px auto 20px" }}>{text}</p>
      <button className="btn" onClick={() => signInWithGoogle(next)}>用 Google 帳號登入</button>
    </div>
  );
}
