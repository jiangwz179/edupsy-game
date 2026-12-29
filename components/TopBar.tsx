"use client";
import { stageOf } from "@/lib/titles";
import { useRole } from "@/lib/supabase";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { supabase, useSession, useProfile, signInWithGoogle } from "@/lib/supabase";

const NAV = [
  { href: "/", label: "群島大廳" },
  { href: "/study", label: "自學道場" },
  { href: "/me", label: "我的學習" },
  { href: "/class", label: "課堂同步戰" },
  { href: "/village", label: "村莊攻防" },
  { href: "/teacher", label: "老師" },
];

export default function TopBar() {
  const path = usePathname();
  const { session } = useSession();
  const profile = useProfile(session?.user.id);
  const role = useRole(session?.user.id);

  return (
    <header className="topbar">
      <Link href="/" className="logo">
        <i aria-hidden="true" />
        教心群島
      </Link>
      <nav aria-label="主選單">
        {NAV.filter((n) => n.href !== "/teacher" || role === "teacher" || role === "unknown").map((n) => (
          <Link key={n.href} href={n.href} aria-current={path === n.href ? "page" : undefined}>
            {n.label}
          </Link>
        ))}
      </nav>
      <div className="right">
        {session && profile ? (
          <>
            {role === "teacher" && <span className="role-tag">老師</span>}
            <Link href="/me" className="stage-tag" title={`${stageOf(profile.xp).stage}・經驗值 ${profile.xp}`}>{stageOf(profile.xp).title}</Link>
            <span className="coin" aria-label={`金幣 ${profile.coins}`}>{profile.coins}</span>
            {profile.avatar_url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img className="avatar" src={profile.avatar_url} alt={profile.display_name} referrerPolicy="no-referrer" />
            ) : null}
            <button className="btn ghost small" style={{ color: "var(--foam)", borderColor: "rgba(217,240,238,.35)" }} onClick={() => supabase?.auth.signOut()}>
              登出
            </button>
          </>
        ) : supabase ? (
          <button className="btn small" onClick={() => signInWithGoogle(path || "/")}>Google 登入</button>
        ) : null}
      </div>
    </header>
  );
}
