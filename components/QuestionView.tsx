"use client";
import { LETTERS, TILES, examLabel, shortNo, theoryOf, type Bank, type Question } from "@/lib/bank";

type Props = {
  bank: Bank;
  q: Question;
  chosen: number[];
  revealed: boolean;
  disabled?: boolean;
  onToggle?: (i: number) => void;
  big?: boolean;
  tiles?: boolean; // 課堂同步戰：Kahoot 式色塊
};

export default function QuestionView({ bank, q, chosen, revealed, disabled, onToggle, big, tiles }: Props) {
  const th = theoryOf(bank, q.th);
  const num = q.no.replace(/^\D+/, "");
  return (
    <div>
      {tiles ? (
        <div className="qhead">
          <span className="qbadge">第<b>{num}</b>題</span>
          <div>
            <div className="qtopic">{q.topic || th?.theory.name}</div>
            <small className="mute">{examLabel(bank, q)}</small>
          </div>
        </div>
      ) : (
        <div className="qmeta">
          <span className="chip">{examLabel(bank, q)}</span>
          {q.topic && <span className="chip" style={{ fontWeight: 700 }}>{q.topic}</span>}
          {th && (
            <span className="chip" style={{ background: th.chapter.color, borderColor: "transparent" }}>
              第 {th.chapter.id} 章・{th.theory.name}
            </span>
          )}
        </div>
      )}
      <div className="row" style={{ gap: 6, marginBottom: 8 }}>
        {q.t === "m" && <span className="chip">多選</span>}
        {q.pts && <span className="chip">{q.pts} 分</span>}
        {q.ref && <span className="chip" style={{ background: "#fff3d6" }}>官方未公布答案，以參考答案計</span>}
      </div>
      <p className="qtext" style={big ? { fontSize: "clamp(22px, 2.8vw, 34px)" } : undefined}>{q.q}</p>
      {q.o && (
        <div className={tiles ? "tiles" : "opts"} role={q.t === "m" ? "group" : "radiogroup"}>
          {q.o.map(([text, why], i) => {
            const isAns = q.ans?.includes(i);
            const picked = chosen.includes(i);
            const cls = revealed ? (isAns ? "ok" : picked ? "no" : "dim") : picked ? "sel" : "";
            const tile = TILES[i % TILES.length];
            return (
              <button
                key={i}
                className={`${tiles ? "tile" : "opt"} ${cls}`}
                disabled={disabled || revealed}
                aria-pressed={picked}
                aria-label={`${LETTERS[i]}：${text}`}
                onClick={() => onToggle?.(i)}
                style={tiles ? ({ ["--t" as string]: tile.color, fontSize: big ? 22 : undefined } as React.CSSProperties) : big ? { fontSize: 20 } : undefined}
              >
                <span className="l">{tiles ? <>{tile.shape}<em>{LETTERS[i]}</em></> : LETTERS[i]}</span>
                <span className="t">{text}</span>
                {revealed && (
                  <span className="why">
                    {isAns ? <b>正確！</b> : picked ? "✗ " : ""}
                    {why}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}
      {revealed && q.kw && (
        <div className="kw">
          <b>關鍵字</b>：{q.kw}
        </div>
      )}
    </div>
  );
}

export function AnswerHeader({ q }: { q: Question }) {
  return (
    <h3 style={{ fontSize: 22, margin: "0 0 10px" }}>
      {shortNo(q.no)}｜{q.topic}
    </h3>
  );
}
