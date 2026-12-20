"use client";
import { LETTERS, type Question } from "@/lib/bank";
import type { Stats } from "@/lib/live";

export default function Distribution({ q, stats, showKey }: { q: Question; stats: Stats; showKey: boolean }) {
  const total = Math.max(1, stats.answered);
  const key = stats.key || q.ans || [];
  return (
    <div className="dist" aria-label="全班作答分布">
      {q.o?.map(([text], i) => {
        const n = stats.options[String(i)] || 0;
        const pct = Math.round((n / total) * 100);
        const correct = showKey && key.includes(i);
        return (
          <div key={i} className={`bar${correct ? " correct" : ""}`}>
            <span className="l">{LETTERS[i]}</span>
            <div className="track">
              <div className="fill" style={{ width: `${pct}%` }} />
              <span className="opttext">{text}</span>
            </div>
            <span className="n">{n} 人・{pct}%</span>
          </div>
        );
      })}
    </div>
  );
}
