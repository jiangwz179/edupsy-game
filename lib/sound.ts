"use client";
// 用 Web Audio 即時合成的音樂與音效（不用下載任何音檔）
import { useEffect, useState } from "react";

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
let loopTimer: number | null = null;
const KEY = "edpsy-sound";

function ac() {
  if (typeof window === "undefined") return null;
  if (!ctx) {
    const C = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!C) return null;
    ctx = new C();
    master = ctx.createGain();
    master.gain.value = 0.5;
    master.connect(ctx.destination);
  }
  if (ctx.state === "suspended") ctx.resume();
  return ctx;
}

function tone(freq: number, at: number, dur: number, type: OscillatorType = "triangle", vol = 0.2) {
  const c = ac();
  if (!c || !master) return;
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.value = freq;
  g.gain.setValueAtTime(0, at);
  g.gain.linearRampToValueAtTime(vol, at + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  o.connect(g).connect(master);
  o.start(at);
  o.stop(at + dur + 0.05);
}

const N = (semi: number) => 261.63 * Math.pow(2, semi / 12); // 以 C4 為 0

export function soundOn() {
  try {
    return localStorage.getItem(KEY) !== "off";
  } catch {
    return true;
  }
}

export function useSoundSetting(defaultOn = true) {
  const [on, setOn] = useState(defaultOn);
  useEffect(() => {
    try {
      const v = localStorage.getItem(KEY);
      setOn(v === null ? defaultOn : v === "on");
    } catch {}
  }, [defaultOn]);
  const toggle = () => {
    const next = !on;
    setOn(next);
    try {
      localStorage.setItem(KEY, next ? "on" : "off");
    } catch {}
    if (next) ac();
    else stopMusic();
  };
  return { on, toggle };
}

// 作答背景音樂：輕快的琶音循環；剩 5 秒時加快、升高
export function startMusic(tense = false) {
  stopMusic();
  const c = ac();
  if (!c) return;
  const prog = [[0, 4, 7, 11], [-3, 0, 4, 7], [-7, -3, 0, 4], [-5, -1, 2, 7]]; // Cmaj7 Am Fmaj F/G 感
  const beat = tense ? 0.13 : 0.18;
  let bar = 0;
  const playBar = () => {
    const t0 = c.currentTime + 0.05;
    const ch = prog[bar % prog.length];
    for (let i = 0; i < 8; i++) {
      tone(N(ch[i % 4] + (i >= 4 ? 12 : 0) + (tense ? 2 : 0)), t0 + i * beat, beat * 0.9, "triangle", 0.09);
    }
    tone(N(ch[0] - 12 + (tense ? 2 : 0)), t0, beat * 3.5, "sine", 0.16);
    tone(N(ch[0] - 12 + (tense ? 2 : 0)), t0 + beat * 4, beat * 3.5, "sine", 0.16);
    bar++;
  };
  playBar();
  loopTimer = window.setInterval(playBar, beat * 8 * 1000);
}

export function stopMusic() {
  if (loopTimer !== null) {
    window.clearInterval(loopTimer);
    loopTimer = null;
  }
}

export function tick(last = false) {
  const c = ac();
  if (!c) return;
  tone(last ? 1320 : 990, c.currentTime, 0.08, "square", 0.08);
}

export function correctSfx() {
  const c = ac();
  if (!c) return;
  const t = c.currentTime;
  [0, 4, 7, 12].forEach((s, i) => tone(N(s + 12), t + i * 0.08, 0.25, "triangle", 0.18));
}

export function wrongSfx() {
  const c = ac();
  if (!c) return;
  const t = c.currentTime;
  tone(N(-2), t, 0.25, "sawtooth", 0.08);
  tone(N(-6), t + 0.18, 0.4, "sawtooth", 0.08);
}

export function revealSfx() {
  const c = ac();
  if (!c) return;
  const t = c.currentTime;
  tone(N(-12), t, 0.5, "sine", 0.25);
  [7, 12, 16].forEach((s, i) => tone(N(s), t + 0.05 + i * 0.06, 0.6, "triangle", 0.12));
}

export function fanfare() {
  const c = ac();
  if (!c) return;
  const t = c.currentTime;
  const seq: [number, number, number][] = [[7, 0, 0.18], [7, 0.2, 0.18], [7, 0.4, 0.18], [12, 0.6, 0.6], [9, 1.25, 0.2], [12, 1.5, 0.9]];
  seq.forEach(([s, d, l]) => {
    tone(N(s), t + d, l, "square", 0.08);
    tone(N(s + 4), t + d, l, "triangle", 0.1);
  });
  tone(N(-12), t + 0.6, 1.8, "sine", 0.2);
}

export function drumroll(seconds = 1.6) {
  const c = ac();
  if (!c) return;
  const t = c.currentTime;
  for (let i = 0; i < seconds / 0.05; i++) tone(180 + Math.random() * 40, t + i * 0.05, 0.05, "square", 0.03 + (i / (seconds / 0.05)) * 0.05);
}
