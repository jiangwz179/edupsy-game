"use client";
import { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { supabase, useSession, useProfile, refreshProfile, errText } from "@/lib/supabase";
import { useBank } from "@/lib/bank";
import { TEAM_NAMES, TEAM_COLORS } from "@/lib/live";
import { TIERS, useMyClass, useVillageState, useVillageExtra, type Village } from "@/lib/village";
import { theoryOf } from "@/lib/bank";
import QuestionView from "@/components/QuestionView";
import SignInGate from "@/components/SignInGate";

type Battle = {
  kind: "attack" | "repair";
  target: number;
  attempt?: number;
  qid?: string;
  chosen: number[];
  conf: number;
  result?: { correct: boolean; key: number[]; damage: number; heal: number; coins: number; crit: boolean; notes: string[] };
  err?: string;
  busy?: boolean;
};

function fmtTime(s: string) {
  return new Date(s).toLocaleTimeString("zh-TW", { hour: "2-digit", minute: "2-digit" });
}

function VillagePage() {
  const { session, ready } = useSession();
  const profile = useProfile(session?.user.id);
  const { cls, loaded } = useMyClass(session?.user.id);
  const { state, error, reload } = useVillageState(cls?.id || null);
  const { extra, reloadExtra } = useVillageExtra(cls?.id || null);
  const bank = useBank();
  const params = useSearchParams();
  const focus = Number(params.get("team")) || null;
  const [skill, setSkill] = useState<{ attack: string; repair: string }>({ attack: "", repair: "" });
  const [battle, setBattle] = useState<Battle | null>(null);
  const [msg, setMsg] = useState("");
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);

  const villages = useMemo(() => (state?.villages || []).filter((v) => v.members > 0), [state]);
  const mine = villages.find((v) => v.team === state?.my_team);
  const ranking = [...villages].sort((a, b) => b.points - a.points);
  const siegeLeft = state?.siege_until ? Math.max(0, new Date(state.siege_until).getTime() - now) : 0;

  if (!ready || !loaded) return <main className="wrap"><p>載入中…</p></main>;
  if (!supabase || !session)
    return (
      <main className="wrap">
        <SignInGate next="/village" title="村莊攻防" text="每一隊有自己的村莊島。答對考古題才能攻擊別隊、修復自己的村莊；用金幣照馬斯洛需求層次蓋建築。" />
      </main>
    );
  if (!cls)
    return (
      <main className="wrap">
        <div className="card">
          <h2 style={{ fontSize: 24 }}>先加入班級</h2>
          <p className="mute">村莊屬於班上的隊伍，請先到「課堂同步戰」輸入班級代碼並選好隊伍。</p>
          <Link className="btn" href="/class">去加入班級</Link>
        </div>
      </main>
    );
  if (error)
    return (
      <main className="wrap">
        <p className="notice">村莊還沒啟用：{error}。請老師在 Supabase 執行 migrations_003_villages.sql。</p>
      </main>
    );
  if (!state || !bank) return <main className="wrap"><p>村莊載入中…</p></main>;

  const begin = async (kind: "attack" | "repair", target: number) => {
    setMsg("");
    const sk = kind === "attack" ? skill.attack : skill.repair;
    setBattle({ kind, target, chosen: [], conf: 2, busy: true });
    const { data, error: e } = await supabase!.rpc("start_attempt", { p_class: cls.id, p_kind: kind, p_target: target, p_skill: sk || null });
    if (e) {
      setBattle(null);
      setMsg(errText(e));
      reload();
      return;
    }
    const d = data as { attempt: number; qid: string };
    setBattle({ kind, target, chosen: [], conf: 2, attempt: d.attempt, qid: d.qid });
  };

  const submit = async () => {
    if (!battle?.attempt) return;
    setBattle({ ...battle, busy: true });
    const { data, error: e } = await supabase!.rpc("resolve_attempt", { p_attempt: battle.attempt, p_choice: battle.chosen, p_confidence: battle.conf });
    if (e) return setBattle({ ...battle, busy: false, err: errText(e) });
    setBattle({ ...battle, busy: false, result: data as Battle["result"] });
    refreshProfile();
    reload();
    reloadExtra();
  };

  const pickJob = async (id: string) => {
    setMsg("");
    const { error: e } = await supabase!.rpc("set_job", { p_class: cls.id, p_job: id });
    if (e) setMsg(errText(e));
    reloadExtra();
    reload();
  };

  const upgrade = async (tier: number) => {
    setMsg("");
    const { error: e } = await supabase!.rpc("upgrade_building", { p_class: cls.id, p_tier: tier });
    if (e) setMsg(errText(e));
    refreshProfile();
    reload();
  };

  const q = battle?.qid ? bank.questions.find((x) => x.id === battle.qid) : null;
  const attackSkills = state.skills.filter((s) => s.kind === "attack");
  const repairSkills = state.skills.filter((s) => s.kind === "repair");
  const shielded = (v: Village) => v.shield_until && new Date(v.shield_until).getTime() > now;

  return (
    <main className="wrap">
      <div className="row" style={{ justifyContent: "space-between", marginBottom: 12 }}>
        <div>
          <h1 style={{ fontSize: "clamp(28px, 4vw, 36px)" }}>村莊攻防</h1>
          <span className="mute" style={{ fontSize: 14 }}>
            {cls.name}・{state.my_team ? `你是${TEAM_NAMES[state.my_team]}` : cls.teacher ? "老師" : "還沒選隊伍"}・今天攻擊 {state.today.attacks}/{state.today.attack_cap + (extra?.job === "bodily" ? 1 : 0)}・修復 {state.today.repairs}/{10 + (state.skills.find((x) => x.id === "practical")?.unlocked ? 3 : 0)}
            {state.today.streak > 1 && `・連續答對 ${state.today.streak}`}
          </span>
        </div>
        <span className="coin" style={{ fontSize: 22 }}>{profile?.coins ?? 0}</span>
      </div>

      {siegeLeft > 0 && (
        <div className="siege">⚔️ 攻城戰進行中！傷害 ×2、攻擊次數 +5・剩 {Math.floor(siegeLeft / 60000)} 分 {Math.floor((siegeLeft % 60000) / 1000)} 秒</div>
      )}
      {msg && <p className="notice" role="alert">{msg}</p>}
      {state.my_team === 0 && <p className="notice">你還沒選隊伍。請到「課堂同步戰」選隊伍（比賽開始前才能選）。</p>}

      <div className="vgrid">
        <section>
          <h2 className="vh">各隊村莊<small>本季分數排行・每週一換季（血量回滿、分數歸零，建築保留）</small></h2>
          <div className="vlist">
            {ranking.map((v, i) => {
              const isMine = v.team === state.my_team;
              const pct = Math.round((v.hp / v.max_hp) * 100);
              return (
                <div key={v.team} className={`vcard${isMine ? " mine" : ""}${focus === v.team ? " focus" : ""}`} style={{ ["--tc" as string]: TEAM_COLORS[v.team] } as React.CSSProperties}>
                  <div className="row" style={{ justifyContent: "space-between" }}>
                    <b>{i + 1}. {TEAM_NAMES[v.team]}{isMine && "（我的隊）"}</b>
                    <span className="mute" style={{ fontSize: 14 }}>{v.points} 分・{v.members} 人</span>
                  </div>
                  <div className="hpbar" aria-label={`血量 ${v.hp}/${v.max_hp}`}><i style={{ width: `${pct}%`, background: pct <= 25 ? "var(--bad)" : "var(--good)" }} /></div>
                  <div className="row" style={{ justifyContent: "space-between", fontSize: 13 }}>
                    <span>血量 {v.hp}/{v.max_hp}</span>
                    <span className="tiers">{TIERS.map((t, k) => <i key={k} title={`${t.name} ${v.levels[k]} 級`} style={{ background: v.levels[k] ? t.color : "#e8e0cf" }}>{v.levels[k] || ""}</i>)}</span>
                  </div>
                  {extra?.fresh[String(v.team)] && v.levels.some((x) => x > 0) && (() => {
                    const f = extra.fresh[String(v.team)];
                    const pctF = Math.round(f.fresh * 100);
                    return (
                      <div className={`fresh f${f.factor === 1 ? "ok" : f.factor > 0 ? "half" : "off"}`} title="艾賓豪斯遺忘曲線：隊上有人答對就算複習，複習天數越多忘得越慢">
                        🧠 建築記憶度 {pctF}%・{f.factor === 1 ? "效果全開" : f.factor > 0 ? "開始遺忘，效果減半" : "忘光了，建築效果失效"}
                        {isMine && f.factor < 1 && "・答對一題就能複習回來"}
                      </div>
                    );
                  })()}
                  <div className="row" style={{ marginTop: 6, justifyContent: "space-between" }}>
                    <small className="mute">{shielded(v) ? `🛡 保護到 ${fmtTime(v.shield_until!)}` : `今天被打中 ${v.hits_today} 次`}</small>
                    {state.my_team ? (
                      isMine ? (
                        <button className="btn small sea" onClick={() => begin("repair", v.team)} disabled={v.hp >= v.max_hp}>答題修復</button>
                      ) : (
                        <button className="btn small" onClick={() => begin("attack", v.team)} disabled={!!shielded(v)}>答題攻擊</button>
                      )
                    ) : null}
                  </div>
                </div>
              );
            })}
            {ranking.length === 0 && <p className="mute">還沒有隊伍。學生選好隊伍後，村莊就會出現。</p>}
          </div>
        </section>

        <section>
          {mine && (
            <div className="card" style={{ marginBottom: 16 }}>
              <h2 className="vh">蓋我們的村莊<small>照馬斯洛需求層次：下一層要比這一層高，才能再往上蓋</small></h2>
              <div className="pyramid">
                {[...TIERS.keys()].reverse().map((k) => {
                  const lv = mine.levels[k];
                  const blocked = k > 0 && mine.levels[k - 1] <= lv;
                  const cost = extra?.job === "spatial" ? Math.round(30 * (lv + 1) * 0.9) : 30 * (lv + 1);
                  return (
                    <div key={k} className="tier" style={{ ["--tc" as string]: TIERS[k].color, marginInline: `${k * 4}%` } as React.CSSProperties}>
                      <div>
                        <b>{TIERS[k].name}</b> <small>{TIERS[k].need}・{lv} 級</small>
                        <div className="mute" style={{ fontSize: 13 }}>{TIERS[k].effect}</div>
                      </div>
                      <button className="btn small" onClick={() => upgrade(k + 1)} disabled={lv >= 5 || blocked || (profile?.coins ?? 0) < cost} title={blocked ? `先把${TIERS[k - 1].name}蓋到 ${lv + 1} 級` : ""}>
                        {lv >= 5 ? "滿級" : blocked ? `先蓋${TIERS[k - 1].name}` : `升級 ${cost}`}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {extra && state.my_team ? (
            <div className="card" style={{ marginBottom: 16 }}>
              <h2 className="vh">多元智能職業<small>迦納（H. Gardner）八種智能：選一個發揮優勢，每季（每週一）可以換一次</small></h2>
              {!extra.can_pick && (
                <p className="notice">先答對 1 題「智力理論」的考古題才能選職業。<Link href="/study?th=intel">去練智力理論</Link></p>
              )}
              <div className="jobs">
                {extra.jobs.map((j) => {
                  const on = extra.job === j.id;
                  return (
                    <button key={j.id} className={`job${on ? " on" : ""}`} onClick={() => pickJob(j.id)} disabled={!extra.can_pick || on || extra.job_locked} aria-pressed={on}>
                      <b>{j.name}{on && "（本季）"}</b>
                      <small>{j.effect}</small>
                    </button>
                  );
                })}
              </div>
              {extra.job_locked && <p className="mute" style={{ fontSize: 13, margin: "8px 0 0" }}>這一季已經選好了，下週一換季後可以換別的職業。</p>}
            </div>
          ) : null}

          <div className="card" style={{ marginBottom: 16 }}>
            <h2 className="vh">理論技能<small>該理論的考古題答對一半就解鎖（最多只要 3 題）；攻擊或修復時裝備一個</small></h2>
            {(["attack", "repair"] as const).map((kind) => (
              <div key={kind} style={{ marginTop: 10 }}>
                <b style={{ fontSize: 15 }}>{kind === "attack" ? "攻擊時裝備" : "修復時裝備"}</b>
                <div className="skills">
                  <button className={`skill${!skill[kind] ? " on" : ""}`} onClick={() => setSkill((s) => ({ ...s, [kind]: "" }))}>
                    <b>不用技能</b>
                  </button>
                  {(kind === "attack" ? attackSkills : repairSkills).map((s) => (
                    <button key={s.id} className={`skill${skill[kind] === s.id ? " on" : ""}${s.unlocked ? "" : " locked"}`} disabled={!s.unlocked} onClick={() => setSkill((x) => ({ ...x, [kind]: s.id }))}>
                      <b>{s.unlocked ? "" : "🔒 "}{s.name}</b>
                      <small>{s.effect}</small>
                      {!s.unlocked && (
                        <small className="prog">
                          {theoryOf(bank, s.th)?.theory.name}：已答對 {s.progress}/{s.total}，需 {Math.min(Math.ceil(s.total / 2), 3)} 題・
                          <Link href={`/study?th=${s.th}`}>去練</Link>
                        </small>
                      )}
                    </button>
                  ))}
                </div>
              </div>
            ))}
            {state.skills.filter((s) => s.kind === "passive").map((s) => (
              <p key={s.id} style={{ fontSize: 14, marginBottom: 0 }}>
                {s.unlocked ? "✅" : "🔒"} <b>{s.name}</b>（被動）：{s.effect}
                {!s.unlocked && <span className="mute">（{theoryOf(bank, s.th)?.theory.name}：已答對 {s.progress}，需 {Math.min(Math.ceil(s.total / 2), 3)} 題）</span>}
              </p>
            ))}
          </div>

          <div className="card">
            <h2 className="vh">戰報</h2>
            <ul className="log">
              {state.log.map((l) => (
                <li key={l.id}>
                  <small className="mute">{fmtTime(l.at)}</small>{" "}
                  {l.kind === "attack"
                    ? l.amount > 0
                      ? <>{l.who}（{TEAM_NAMES[l.from]}）打中{TEAM_NAMES[l.to]} <b>−{l.amount}</b></>
                      : <>{l.who}（{TEAM_NAMES[l.from]}）攻擊{TEAM_NAMES[l.to]}失手</>
                    : l.kind === "repair"
                      ? l.amount > 0 ? <>{l.who} 修好{TEAM_NAMES[l.to]} <b>+{l.amount}</b></> : <>{l.who} 修復失敗</>
                      : <>{l.who} 為{TEAM_NAMES[l.to]}蓋了 {l.note}</>}
                  {l.note && l.kind !== "upgrade" && <small className="mute">（{l.note}）</small>}
                </li>
              ))}
              {state.log.length === 0 && <li className="mute">還沒有戰報。</li>}
            </ul>
          </div>
        </section>
      </div>

      {battle && (
        <div className="modal-back" role="dialog" aria-modal="true" aria-label={battle.kind === "attack" ? "攻擊挑戰" : "修復挑戰"}>
          <div className="modal card">
            {!battle.result && !battle.busy && <button className="close" aria-label="放棄" onClick={() => setBattle(null)}>×</button>}
            <h2 style={{ fontSize: 22, marginBottom: 8 }}>
              {battle.kind === "attack" ? `⚔️ 攻擊${TEAM_NAMES[battle.target]}` : `🔧 修復${TEAM_NAMES[battle.target]}`}
              {(battle.kind === "attack" ? skill.attack : skill.repair) && (
                <small className="chip" style={{ marginLeft: 8 }}>技能：{state.skills.find((s) => s.id === (battle.kind === "attack" ? skill.attack : skill.repair))?.name}</small>
              )}
            </h2>
            {!q ? (
              <p>出題中…</p>
            ) : (
              <>
                <QuestionView
                  bank={bank}
                  q={q}
                  chosen={battle.result ? battle.chosen : battle.chosen}
                  revealed={!!battle.result}
                  tiles={!battle.result}
                  disabled={battle.busy}
                  onToggle={(i) => setBattle((b) => b && { ...b, chosen: q.t === "m" ? (b.chosen.includes(i) ? b.chosen.filter((x) => x !== i) : [...b.chosen, i]) : [i] })}
                />
                {!battle.result ? (
                  <>
                    {skill.attack === "metacognition" && battle.kind === "attack" && (
                      <div className="row" style={{ marginTop: 12 }}>
                        <span>把握程度：</span>
                        {[1, 2, 3].map((c) => (
                          <button key={c} className="pill small-pill" aria-pressed={battle.conf === c} onClick={() => setBattle({ ...battle, conf: c })}>
                            {["", "用猜的", "有點把握", "很有把握 ×1.6"][c]}
                          </button>
                        ))}
                      </div>
                    )}
                    {battle.err && <p className="err">{battle.err}</p>}
                    <button className="btn" style={{ width: "100%", marginTop: 14 }} disabled={battle.chosen.length === 0 || battle.busy} onClick={submit}>
                      {battle.kind === "attack" ? "送出，發動攻擊！" : "送出，開始修復"}
                    </button>
                  </>
                ) : (
                  <div className={`verdict ${battle.result.correct ? "ok" : "no"}`}>
                    {battle.result.correct
                      ? battle.kind === "attack"
                        ? `${battle.result.crit ? "爆擊！" : "命中！"}對${TEAM_NAMES[battle.target]}造成 ${battle.result.damage} 點傷害`
                        : `修好了 ${battle.result.heal} 點血量`
                      : "答錯了，這次沒有效果。看看解析，下次會更好"}
                    <span className="coin" style={{ marginLeft: 10, fontSize: 18 }}>{battle.result.coins >= 0 ? `+${battle.result.coins}` : battle.result.coins}</span>
                    {battle.result.notes.length > 0 && <div style={{ fontSize: 14, color: "var(--mute)", marginTop: 4 }}>{battle.result.notes.join("・")}</div>}
                    {battle.result.correct && battle.kind === "attack" && battle.result.damage === 0 && <div style={{ fontSize: 14, color: "var(--mute)" }}>對方已經在血量底線，受到保護。</div>}
                  </div>
                )}
                {battle.result && <button className="btn sea" style={{ width: "100%", marginTop: 14 }} onClick={() => setBattle(null)}>回村莊</button>}
              </>
            )}
          </div>
        </div>
      )}
    </main>
  );
}

export default function Page() {
  return (
    <Suspense fallback={<main className="wrap"><p>載入中…</p></main>}>
      <VillagePage />
    </Suspense>
  );
}
