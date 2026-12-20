"use client";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { useBank, type Link as TheoryLink } from "@/lib/bank";
import { useProgress, masteryOf } from "@/lib/progress";
import { useSession, useProfile, signInWithGoogle, supabase } from "@/lib/supabase";
import type { IslandData } from "@/components/Islands";
import { useAvatar, DEFAULT_AVATAR, type Avatar } from "@/lib/avatar";
import { useWorld } from "@/lib/presence";
import { islandCenter, type V2 } from "@/lib/world";
import AvatarPicker from "@/components/AvatarPicker";
import { useMyClass, useVillageState } from "@/lib/village";
import { useRouter } from "next/navigation";

const Islands = dynamic(() => import("@/components/Islands"), {
  ssr: false,
  loading: () => <div className="hint" style={{ top: 80, bottom: "auto" }}>群島載入中…</div>,
});

export default function Lobby() {
  const bank = useBank();
  const { session } = useSession();
  const { map } = useProgress(session?.user.id);
  const [selected, setSelected] = useState<number | null>(null);
  const [showLinks, setShowLinks] = useState(false);
  const [touring, setTouring] = useState(false);
  const [pickedLink, setPickedLink] = useState<TheoryLink | null>(null);
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<string | null>(null);
  const [lowPower, setLowPower] = useState(false);
  const [panelOpen, setPanelOpen] = useState(true);
  const profile = useProfile(session?.user.id);
  const { avatar, save: saveAvatar } = useAvatar(session?.user.id);
  const [walking, setWalking] = useState(false);
  const [picking, setPicking] = useState(false);
  const pos = useRef<V2>({ x: 0, z: 0 });
  const router = useRouter();
  const { cls: myClass } = useMyClass(session?.user.id);
  const { state: vstate } = useVillageState(myClass?.id || null);
  const teamIslands = useMemo(
    () =>
      (vstate?.villages || [])
        .filter((v) => v.members > 0)
        .map((v) => ({
          team: v.team,
          hp: v.hp,
          max_hp: v.max_hp,
          levels: v.levels,
          points: v.points,
          mine: v.team === vstate?.my_team,
          shielded: !!v.shield_until && new Date(v.shield_until).getTime() > Date.now(),
        })),
    [vstate]
  );
  const myName = profile?.display_name || "我";
  const others = useWorld(walking && session ? { id: session.user.id, name: myName } : null, walking ? avatar : null, pos);

  // 角色的起點：上次的位置，沒有就站在第 1 座島
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem("edpsy-pos") || "null");
      if (saved && typeof saved.x === "number") {
        pos.current = saved;
        return;
      }
    } catch {
      /* ignore */
    }
    const [x, , z] = islandCenter(0, 8);
    pos.current = { x, z: z + 1.6 };
  }, []);
  useEffect(() => {
    if (!walking) return;
    const t = window.setInterval(() => localStorage.setItem("edpsy-pos", JSON.stringify(pos.current)), 3000);
    return () => window.clearInterval(t);
  }, [walking]);

  const startWalk = () => {
    if (!avatar) setPicking(true);
    else {
      setWalking(true);
      setTouring(false);
    }
  };
  useEffect(() => {
    if (session && avatar !== undefined && new URLSearchParams(window.location.search).get("walk") === "1") {
      window.history.replaceState(null, "", "/");
      if (avatar) setWalking(true);
      else setPicking(true);
    }
  }, [session, avatar]);

  useEffect(() => {
    setLowPower(window.matchMedia("(pointer: coarse)").matches || window.innerWidth < 760);
  }, []);

  const islands: IslandData[] = useMemo(() => {
    if (!bank) return [];
    return bank.meta.chapters.map((c) => {
      const chQ = bank.questions.filter((q) => q.ch === c.id).map((q) => q.id);
      return {
        chapter: c,
        mastery: masteryOf(map, chQ),
        theories: c.theories.map((t) => {
          const ids = bank.questions.filter((q) => q.th === t.id).map((q) => q.id);
          return { id: t.id, name: t.name, count: ids.length, mastery: masteryOf(map, ids) };
        }),
      };
    });
  }, [bank, map]);

  // 巡島：照 1→8 章依序拜訪
  useEffect(() => {
    if (!touring || islands.length === 0) return;
    let i = selected ? islands.findIndex((d) => d.chapter.id === selected) : -1;
    const step = () => {
      i = (i + 1) % islands.length;
      setSelected(islands[i].chapter.id);
      setPanelOpen(true);
    };
    step();
    const timer = window.setInterval(step, 4500);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [touring, islands.length]);

  const select = (id: number | null) => {
    setTouring(false);
    setSelected(id);
    setPanelOpen(true);
    setPickedLink(null);
  };

  const search = (e: React.FormEvent) => {
    e.preventDefault();
    if (!bank || !query.trim()) return;
    const qy = query.trim().toLowerCase();
    for (const c of bank.meta.chapters) {
      const t = c.theories.find((x) => x.name.toLowerCase().includes(qy));
      if (t || c.name.includes(qy) || c.short.includes(qy)) {
        select(c.id);
        setFound(t ? `第 ${c.id} 章・${t.name}` : `第 ${c.id} 章・${c.short}`);
        return;
      }
    }
    const q = bank.questions.find((x) => x.q.toLowerCase().includes(qy) || (x.kw || "").toLowerCase().includes(qy));
    if (q) {
      select(q.ch);
      setFound(`在第 ${q.ch} 章的考古題找到「${query.trim()}」`);
    } else setFound(`找不到「${query.trim()}」`);
  };

  const sel = islands.find((d) => d.chapter.id === selected);
  const total = bank?.questions.length || 0;
  const allIds = bank?.questions.map((q) => q.id) || [];
  const overall = masteryOf(map, allIds);

  return (
    <main className="lobby">
      <div className="stage">
        {bank && (
          <Islands
            islands={islands}
            links={bank.meta.links}
            showLinks={showLinks}
            selected={selected}
            onSelect={select}
            onPickLink={(l) => {
              setPickedLink(l);
              setPanelOpen(true);
            }}
            lowPower={lowPower}
            teams={teamIslands}
            onPickTeam={(t) => router.push(`/village?team=${t}`)}
            walk={
              walking && avatar
                ? {
                    avatar,
                    name: myName,
                    others,
                    pos,
                    onIsland: (id: number) => {
                      setSelected(id);
                      setPickedLink(null);
                    },
                  }
                : null
            }
          />
        )}
      </div>
      {walking && (
        <div className="walk-hint">
          {lowPower ? "點島上任一處走過去" : "點地面走過去・WASD／方向鍵移動・拖曳轉視角"}
          {others.length > 0 && `・島上還有 ${others.length} 位同學`}
          {supabase && !session && (
            <button className="link-chip" style={{ marginLeft: 8, color: "var(--ink)" }} onClick={() => signInWithGoogle("/?walk=1")}>登入讓同學看到你</button>
          )}
        </div>
      )}
      {picking && (
        <AvatarPicker
          initial={avatar || DEFAULT_AVATAR}
          name={myName}
          onClose={() => setPicking(false)}
          onSave={async (a: Avatar) => {
            await saveAvatar(a);
            setPicking(false);
            setWalking(true);
            setTouring(false);
          }}
        />
      )}

      <div className="tools">
        <form className="search" onSubmit={search} role="search">
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜尋理論或關鍵字，例如：鷹架、增強"
            aria-label="搜尋理論或關鍵字"
          />
          <button className="pill" style={{ boxShadow: "none", background: "var(--sand)" }}>找</button>
        </form>
        <button className="pill" aria-pressed={showLinks} onClick={() => setShowLinks((v) => !v)}>
          協作線
        </button>
        <button className="pill" aria-pressed={touring} onClick={() => { setWalking(false); setTouring((v) => !v); }}>
          {touring ? "停止巡島" : "巡島"}
        </button>
        <button className="pill" onClick={() => { setWalking(false); select(null); }}>全覽</button>
        <button className="pill" aria-pressed={walking} onClick={() => (walking ? setWalking(false) : startWalk())} style={walking ? undefined : { background: "var(--coral)", color: "#fff" }}>
          {walking ? "結束散步" : "上島散步"}
        </button>
        {(walking || avatar) && (
          <button className="pill" onClick={() => setPicking(true)}>我的角色</button>
        )}
      </div>

      <div className="hint">拖曳旋轉・滾輪縮放・點島嶼看章節</div>

      {panelOpen && (
        <aside className="panel card" aria-live="polite">
          <button className="close" aria-label="收起面板" onClick={() => setPanelOpen(false)}>×</button>
          {found && <p className="chip" style={{ marginTop: 0 }}>{found}</p>}
          {pickedLink && bank && (
            <div className="linkbox">
              <b>協作線</b>：{pickedLink.label}
            </div>
          )}
          {sel ? (
            <>
              <p className="mute" style={{ margin: "4px 0 0" }}>第 {sel.chapter.id} 章</p>
              <h2>{sel.chapter.name}</h2>
              {sel.mastery === null ? (
                <p className="mute">這一章目前還沒有考古題。</p>
              ) : (
                <>
                  <div className="meter" aria-hidden="true"><i style={{ width: `${Math.round(sel.mastery * 100)}%` }} /></div>
                  <p className="mute" style={{ margin: 0 }}>掌握度 {Math.round(sel.mastery * 100)}%（答對過的考古題比例）</p>
                </>
              )}
              <ul className="thlist">
                {sel.theories.map((t) => (
                  <li key={t.id}>
                    <b>{t.name}</b>
                    {t.count > 0 ? (
                      <Link className="btn small sea" href={`/study?th=${t.id}`}>練 {t.count} 題</Link>
                    ) : (
                      <span className="chip">待補題目</span>
                    )}
                    <small>
                      {t.mastery === null ? "建築還是藍圖" : t.mastery === 0 ? "還沒答對過，建築未蓋" : t.mastery >= 1 ? "全部答對，插上金旗" : `已答對 ${Math.round(t.mastery * 100)}%，建築長高中`}
                    </small>
                  </li>
                ))}
              </ul>
              {sel.mastery !== null && (
                <Link className="btn" href={`/study?ch=${sel.chapter.id}`} style={{ width: "100%" }}>練整章考古題</Link>
              )}
              {bank && (
                <>
                  <h3 style={{ fontSize: 18, marginTop: 18 }}>相關協作線</h3>
                  {bank.meta.links
                    .filter((l) => sel.theories.some((t) => t.id === l.a || t.id === l.b))
                    .map((l) => (
                      <p key={l.a + l.b} style={{ margin: "6px 0", fontSize: 15 }}>・{l.label}</p>
                    ))}
                </>
              )}
            </>
          ) : (
            <>
              <h2>教心群島</h2>
              <p style={{ marginTop: 6 }}>
                8 座島是教育心理學的 8 章，島上的建築是各章的理論。答對考古題，建築就會長高；一個理論的題目全部答對，就插上金旗。
              </p>
              {bank && (
                <>
                  <div className="meter" aria-hidden="true"><i style={{ width: `${Math.round((overall || 0) * 100)}%` }} /></div>
                  <p className="mute" style={{ margin: 0 }}>
                    全部 {total} 題考古題，已答對 {Math.round((overall || 0) * 100)}%
                  </p>
                  <p className="mute" style={{ fontSize: 14 }}>
                    題目來源：{bank.exams.map((e) => `${e.year} 年${e.level}教檢「${e.subject}」`).join("、")}
                  </p>
                </>
              )}
              <div className="row" style={{ marginTop: 12 }}>
                <Link className="btn" href="/study">開始自學</Link>
                <Link className="btn sea" href="/class">加入課堂同步戰</Link>
              </div>
              {!session && (
                <p className="mute" style={{ fontSize: 14, marginTop: 12 }}>
                  沒登入也能自學，進度存在這台裝置。登入後進度會跟著帳號走，也能賺金幣。
                </p>
              )}
            </>
          )}
        </aside>
      )}
      {!panelOpen && (
        <button className="pill" style={{ position: "absolute", right: 12, bottom: 12, zIndex: 50 }} onClick={() => setPanelOpen(true)}>
          打開面板
        </button>
      )}
    </main>
  );
}
