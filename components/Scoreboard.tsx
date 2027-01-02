"use client";
// Kahoot 式排行榜與頒獎台
import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { TEAM_NAMES, TEAM_COLORS } from "@/lib/live";
import { drumroll, fanfare } from "@/lib/sound";

export type BoardRow = {
  user_id: string; display_name: string; seat_no: number; team: number;
  points: number; last_points: number; streak: number; correct: number; rank: number; prev_rank: number;
};

export async function fetchSessionBoard(classId: string): Promise<BoardRow[] | null> {
  const { data, error } = await supabase!.rpc("session_board", { p_class: classId });
  if (error) return null;
  return (data as BoardRow[]) || [];
}

function Move({ r }: { r: BoardRow }) {
  const d = r.prev_rank - r.rank;
  // 之前還沒得分的人，不算「掉名次」
  if (r.points - r.last_points === 0 && d <= 0) return <span className="mv same">—</span>;
  if (d > 0) return <span className="mv up">▲{d}</span>;
  if (d < 0) return <span className="mv down">▼{-d}</span>;
  return <span className="mv same">—</span>;
}

export default function Scoreboard({ rows, big }: { rows: BoardRow[]; big?: boolean }) {
  const top = rows.slice(0, 5);
  const teams = new Map<number, number>();
  rows.forEach((r) => teams.set(r.team, (teams.get(r.team) || 0) + r.points));
  const teamList = [...teams.entries()].filter(([t]) => t > 0).sort((a, b) => b[1] - a[1]);
  return (
    <div className={`scoreboard${big ? " big" : ""}`}>
      <h2>排行榜</h2>
      {top.length === 0 || top[0].points === 0 ? (
        <p className="mute">揭曉第一題後就會出現名次。</p>
      ) : (
        <ol>
          {top.map((r, i) => (
            <li key={r.user_id} style={{ ["--tc" as string]: TEAM_COLORS[r.team] || "#999", animationDelay: `${i * 0.12}s` } as React.CSSProperties}>
              <b className="rk">{r.rank}</b>
              <span className="nm">{r.seat_no} 號 {r.display_name}<small>{TEAM_NAMES[r.team]}</small></span>
              <span className="gain">{r.last_points > 0 ? `+${r.last_points}` : ""}{r.streak >= 2 && <em>🔥{r.streak}</em>}</span>
              <span className="pt">{r.points.toLocaleString()}</span>
              <Move r={r} />
            </li>
          ))}
        </ol>
      )}
      {teamList.length > 1 && (
        <div className="team-score">
          {teamList.map(([t, p]) => (
            <span key={t} className="chip" style={{ borderLeft: `6px solid ${TEAM_COLORS[t]}` }}>{TEAM_NAMES[t]} {p.toLocaleString()}</span>
          ))}
        </div>
      )}
    </div>
  );
}

// 頒獎台：第三名 → 第二名 → 第一名依序出場
export function Podium({ rows, sound, onClose }: { rows: BoardRow[]; sound: boolean; onClose: () => void }) {
  const [step, setStep] = useState(0);
  const top = rows.filter((r) => r.points > 0).slice(0, 3);
  useEffect(() => {
    if (sound) drumroll(1.4);
    const ts = [1500, 2700, 4100].map((ms, i) =>
      window.setTimeout(() => {
        setStep(i + 1);
        if (sound && i === 2) fanfare();
      }, ms)
    );
    return () => ts.forEach((t) => window.clearTimeout(t));
  }, [sound]);
  const place = (i: number) => top[i];
  const col = (i: number, h: number, showAt: number) => {
    const r = place(i);
    return (
      <div className={`pd-col p${i + 1}${step >= showAt ? " show" : ""}`}>
        {r && step >= showAt && (
          <div className="pd-who">
            <b>{r.display_name}</b>
            <small>{r.seat_no} 號・{TEAM_NAMES[r.team]}</small>
            <span>{r.points.toLocaleString()} 分</span>
          </div>
        )}
        <div className="pd-block" style={{ height: h, ["--tc" as string]: r ? TEAM_COLORS[r.team] : "#ccc" } as React.CSSProperties}>
          {i + 1}
        </div>
      </div>
    );
  };
  return (
    <div className="podium-back" role="dialog" aria-modal="true" aria-label="頒獎台">
      <div className="podium-stage">
        <h2>{step >= 3 ? "🏆 恭喜！" : "頒獎台"}</h2>
        {top.length === 0 ? (
          <p>這一場還沒有人得分。</p>
        ) : (
          <div className="pd-row">
            {col(1, 170, 2)}
            {col(0, 230, 3)}
            {col(2, 120, 1)}
          </div>
        )}
        <button className="btn" onClick={onClose}>關閉</button>
      </div>
      {step >= 3 && <div className="confetti" aria-hidden="true">{Array.from({ length: 40 }, (_, i) => <i key={i} style={{ left: `${(i * 37) % 100}%`, animationDelay: `${(i % 10) * 0.15}s`, background: ["#ef6f53", "#e2b13c", "#3f9bb5", "#7bc47f", "#b07cc6"][i % 5] }} />)}</div>}
    </div>
  );
}
