"use client";
// 攻防戰大螢幕：8 座隊伍島，攻擊時砲彈飛過去爆炸、修復時島上冒出綠光，數字飄起來
import { Canvas, useFrame } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import { useMemo, useRef, useState } from "react";
import * as THREE from "three";
import TeamIslands, { teamIslandPos, type TeamIslandData } from "./TeamIslands";
import { TEAM_NAMES, TEAM_COLORS } from "@/lib/live";
import type { LogEntry, Village } from "@/lib/village";

export type Fx = { key: string; kind: "attack" | "repair" | "upgrade"; from: number; to: number; amount: number; label: string; t0: number };

const FLY = 1.1; // 砲彈飛行秒數
const LIFE = 3.2; // 一個效果總長秒數

function Ocean() {
  return (
    <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.15, 0]}>
      <circleGeometry args={[160, 48]} />
      <meshStandardMaterial color="#5fb7c9" roughness={0.6} />
    </mesh>
  );
}

// 中央的小燈塔島，讓畫面有中心
function Hub() {
  const light = useRef<THREE.Mesh>(null);
  useFrame(({ clock }) => {
    if (light.current) (light.current.material as THREE.MeshStandardMaterial).emissiveIntensity = 0.6 + Math.sin(clock.elapsedTime * 2) * 0.4;
  });
  return (
    <group>
      <mesh position={[0, -0.6, 0]}><cylinderGeometry args={[3.2, 1.8, 1.6, 10]} /><meshStandardMaterial color="#b08d6a" flatShading /></mesh>
      <mesh position={[0, 0.25, 0]}><cylinderGeometry args={[3.4, 3.3, 0.4, 18]} /><meshStandardMaterial color="#f3dfb0" flatShading /></mesh>
      <mesh position={[0, 1.6, 0]}><cylinderGeometry args={[0.45, 0.65, 2.6, 10]} /><meshStandardMaterial color="#fffaf0" flatShading /></mesh>
      <mesh position={[0, 2.2, 0]}><cylinderGeometry args={[0.5, 0.5, 0.4, 10]} /><meshStandardMaterial color="#ef6f53" flatShading /></mesh>
      <mesh ref={light} position={[0, 3.15, 0]}><sphereGeometry args={[0.42, 12, 10]} /><meshStandardMaterial color="#fff3b0" emissive="#ffd34d" /></mesh>
    </group>
  );
}

function arc(a: THREE.Vector3, b: THREE.Vector3, t: number) {
  const mid = a.clone().lerp(b, 0.5);
  mid.y += 9 + a.distanceTo(b) * 0.18;
  const p = new THREE.Vector3();
  p.copy(a).multiplyScalar((1 - t) * (1 - t)).addScaledVector(mid, 2 * (1 - t) * t).addScaledVector(b, t * t);
  return p;
}

function Effect({ fx, now }: { fx: Fx; now: () => number }) {
  const ball = useRef<THREE.Mesh>(null);
  const trail = useRef<THREE.Group>(null);
  const boom = useRef<THREE.Mesh>(null);
  const ring = useRef<THREE.Mesh>(null);
  const sparks = useRef<THREE.Group>(null);
  const [hitShown, setHitShown] = useState(fx.kind !== "attack");
  const from = useMemo(() => new THREE.Vector3(...teamIslandPos(fx.from)).setY(3), [fx.from]);
  const to = useMemo(() => new THREE.Vector3(...teamIslandPos(fx.to)).setY(1.2), [fx.to]);
  const color = fx.kind === "attack" ? (fx.amount > 0 ? "#ff7a3d" : "#9fb3bd") : fx.kind === "repair" ? "#5be08a" : "#ffd34d";

  useFrame(() => {
    const t = now() - fx.t0;
    if (fx.kind === "attack") {
      const k = Math.min(1, Math.max(0, t / FLY));
      if (ball.current) {
        ball.current.visible = t < FLY;
        ball.current.position.copy(arc(from, to, k));
      }
      if (trail.current)
        trail.current.children.forEach((c, i) => {
          const kk = Math.max(0, k - (i + 1) * 0.035);
          c.position.copy(arc(from, to, kk));
          c.visible = t < FLY && kk > 0;
          c.scale.setScalar(1 - i * 0.12);
        });
      if (t >= FLY && !hitShown) setHitShown(true);
      if (boom.current) {
        const b = (t - FLY) / 0.7;
        boom.current.visible = b > 0 && b < 1;
        boom.current.scale.setScalar(0.5 + b * (fx.amount > 0 ? 4.5 : 2));
        (boom.current.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 0.85 * (1 - b));
      }
    } else {
      const b = t / 1.6;
      if (ring.current) {
        ring.current.visible = b < 1;
        ring.current.scale.setScalar(1 + b * 2.2);
        (ring.current.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 0.8 * (1 - b));
      }
      if (sparks.current)
        sparks.current.children.forEach((c, i) => {
          const a = (i / sparks.current!.children.length) * Math.PI * 2 + t * 1.5;
          c.position.set(Math.cos(a) * 1.8, 0.8 + ((t * 2.2 + i * 0.37) % 3.2), Math.sin(a) * 1.8);
          c.visible = t < 2.4;
        });
    }
  });

  return (
    <group>
      {fx.kind === "attack" && (
        <>
          <mesh ref={ball}>
            <sphereGeometry args={[0.55, 14, 10]} />
            <meshStandardMaterial color="#2b2b2b" emissive={color} emissiveIntensity={0.9} />
          </mesh>
          <group ref={trail}>
            {Array.from({ length: 7 }, (_, i) => (
              <mesh key={i}><sphereGeometry args={[0.32, 8, 6]} /><meshBasicMaterial color={color} transparent opacity={0.55 - i * 0.06} /></mesh>
            ))}
          </group>
          <mesh ref={boom} position={to} visible={false}>
            <sphereGeometry args={[1, 18, 12]} />
            <meshBasicMaterial color={color} transparent opacity={0.8} />
          </mesh>
        </>
      )}
      {fx.kind !== "attack" && (
        <group position={new THREE.Vector3(...teamIslandPos(fx.to))}>
          <mesh ref={ring} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.7, 0]}>
            <ringGeometry args={[2.2, 2.7, 40]} />
            <meshBasicMaterial color={color} transparent opacity={0.8} side={THREE.DoubleSide} />
          </mesh>
          <group ref={sparks}>
            {Array.from({ length: 14 }, (_, i) => (
              <mesh key={i}><octahedronGeometry args={[0.18]} /><meshBasicMaterial color={color} /></mesh>
            ))}
          </group>
        </group>
      )}
      {hitShown && (
        <Html position={[to.x, 6.4, to.z]} center zIndexRange={[60, 50]} style={{ pointerEvents: "none" }}>
          <div className={`fx-num ${fx.kind}${fx.kind === "attack" && fx.amount === 0 ? " miss" : ""}`}>{fx.label}</div>
        </Html>
      )}
    </group>
  );
}

function Effects({ list }: { list: Fx[] }) {
  const clock = useRef(0);
  useFrame(({ clock: c }) => {
    clock.current = c.elapsedTime;
  });
  const now = () => clock.current;
  return (
    <>
      {list.map((fx) => (
        <EffectStarter key={fx.key} fx={fx} clock={clock} now={now} />
      ))}
    </>
  );
}

function EffectStarter({ fx, clock, now }: { fx: Fx; clock: React.MutableRefObject<number>; now: () => number }) {
  const started = useMemo(() => ({ ...fx, t0: clock.current + fx.t0 }), []); // eslint-disable-line react-hooks/exhaustive-deps
  return <Effect fx={started} now={now} />;
}

export function fxFromLog(l: LogEntry, delay: number): Fx | null {
  if (l.kind === "attack") {
    return { key: `l${l.id}`, kind: "attack", from: l.from, to: l.to, amount: l.amount, t0: delay, label: l.amount > 0 ? `−${l.amount}` : "答錯，沒打中" };
  }
  if (l.kind === "repair") {
    return { key: `l${l.id}`, kind: "repair", from: l.to, to: l.to, amount: l.amount, t0: delay, label: l.amount > 0 ? `+${l.amount}` : "答錯，沒修到" };
  }
  if (l.kind === "upgrade") {
    return { key: `l${l.id}`, kind: "upgrade", from: l.to, to: l.to, amount: l.amount, t0: delay, label: `🏗 ${l.note || "升級"}` };
  }
  return null;
}

export default function BattleStage({ villages, fx, myTeam }: { villages: Village[]; fx: Fx[]; myTeam?: number | null }) {
  const now = Date.now();
  const teams: TeamIslandData[] = villages
    .filter((v) => v.members > 0)
    .map((v) => ({
      team: v.team, hp: v.hp, max_hp: v.max_hp, levels: v.levels, mine: v.team === myTeam, points: v.points,
      shielded: !!v.shield_until && new Date(v.shield_until).getTime() > now,
    }));
  return (
    <Canvas dpr={[1, 2]} camera={{ position: [0, 50, 36], fov: 46, near: 0.5, far: 400 }} onCreated={({ camera }) => camera.lookAt(0, 0, 2)} gl={{ antialias: true, alpha: true }}>
      <fog attach="fog" args={["#cdeaf0", 80, 190]} />
      <hemisphereLight args={["#f4fbff", "#e8cfa0", 1.1]} />
      <ambientLight intensity={0.3} />
      <directionalLight position={[20, 40, 16]} intensity={1.8} />
      <Html position={[0, -50, 0]} style={{ display: "none" }}><span /></Html>
      <Ocean />
      <Hub />
      <TeamIslands teams={teams} onPick={() => {}} labelFactor={52} />
      {/* 沒人的隊伍島淡淡畫出位置 */}
      {Array.from({ length: 8 }, (_, i) => i + 1)
        .filter((t) => !teams.some((x) => x.team === t))
        .map((t) => (
          <mesh key={t} position={teamIslandPos(t)} rotation={[-Math.PI / 2, 0, 0]}>
            <ringGeometry args={[1.6, 2.2, 24]} />
            <meshBasicMaterial color={TEAM_COLORS[t]} transparent opacity={0.25} />
          </mesh>
        ))}
      <Effects list={fx} />
    </Canvas>
  );
}

export function teamLabel(t: number) {
  return TEAM_NAMES[t] || `第 ${t} 隊`;
}
