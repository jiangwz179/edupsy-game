"use client";
import { Html } from "@react-three/drei";
import { useMemo } from "react";
import type { ThreeEvent } from "@react-three/fiber";
import { TEAM_NAMES, TEAM_COLORS } from "@/lib/live";

export type TeamIslandData = { team: number; hp: number; max_hp: number; levels: number[]; mine: boolean; shielded: boolean; points: number };

const R2X = 27;
const R2Z = 21;

export function teamIslandPos(team: number): [number, number, number] {
  const a = ((team - 1) / 8) * Math.PI * 2 - Math.PI / 2 + Math.PI / 8;
  return [Math.cos(a) * R2X, 0, Math.sin(a) * R2Z];
}

function Mat({ c }: { c: string }) {
  return <meshStandardMaterial color={c} flatShading roughness={0.85} />;
}

// 五層建築：糧倉、城牆、廣場、學堂、燈塔；等級越高越大
function Buildings({ levels, color }: { levels: number[]; color: string }) {
  const [barn, wall, plaza, school, tower] = levels;
  return (
    <group>
      {plaza > 0 && (
        <group>
          <mesh position={[0, 0.66, 0]}><cylinderGeometry args={[0.7 + plaza * 0.08, 0.7 + plaza * 0.08, 0.06, 16]} /><Mat c="#e8dcc6" /></mesh>
          <mesh position={[0, 0.82, 0]}><cylinderGeometry args={[0.22, 0.28, 0.26, 10]} /><Mat c="#cfd8dc" /></mesh>
          <mesh position={[0, 0.96, 0]}><sphereGeometry args={[0.12, 8, 6]} /><meshStandardMaterial color="#7fd3e6" emissive="#7fd3e6" emissiveIntensity={0.3} /></mesh>
        </group>
      )}
      {barn > 0 && (
        <group position={[-1.1, 0.64, 0.5]} scale={0.7 + barn * 0.12}>
          <mesh position={[0, 0.3, 0]}><boxGeometry args={[0.8, 0.6, 0.6]} /><Mat c="#c0504d" /></mesh>
          <mesh position={[0, 0.72, 0]} rotation={[0, 0, Math.PI / 2]}><cylinderGeometry args={[0.36, 0.36, 0.86, 3]} /><Mat c="#8a3b36" /></mesh>
        </group>
      )}
      {school > 0 && (
        <group position={[1.05, 0.64, 0.45]} scale={0.7 + school * 0.12}>
          <mesh position={[0, 0.35, 0]}><boxGeometry args={[0.9, 0.7, 0.6]} /><Mat c="#fff6e6" /></mesh>
          <mesh position={[0, 0.85, 0]} rotation={[0, Math.PI / 4, 0]}><coneGeometry args={[0.7, 0.4, 4]} /><Mat c={color} /></mesh>
          <mesh position={[0, 1.15, 0]}><sphereGeometry args={[0.08, 8, 6]} /><Mat c="#e2b13c" /></mesh>
        </group>
      )}
      {tower > 0 && (
        <group position={[0.2, 0.64, -1.1]}>
          {Array.from({ length: 2 + tower }, (_, i) => (
            <mesh key={i} position={[0, 0.25 + i * 0.5, 0]}>
              <cylinderGeometry args={[0.24 - i * 0.015, 0.28 - i * 0.015, 0.5, 10]} />
              <Mat c={i % 2 ? "#ef6f53" : "#fffaf0"} />
            </mesh>
          ))}
          <mesh position={[0, 0.25 + (2 + tower) * 0.5, 0]}>
            <sphereGeometry args={[0.2, 10, 8]} />
            <meshStandardMaterial color="#fff3b0" emissive="#ffd34d" emissiveIntensity={0.9} />
          </mesh>
        </group>
      )}
      {wall > 0 &&
        Array.from({ length: 12 }, (_, i) => {
          const a = (i / 12) * Math.PI * 2;
          return (
            <mesh key={i} position={[Math.cos(a) * 2.15, 0.64 + wall * 0.07, Math.sin(a) * 2.15]} rotation={[0, -a, 0]}>
              <boxGeometry args={[0.3, 0.14 * wall + 0.1, 1.0]} />
              <Mat c="#9aa5ad" />
            </mesh>
          );
        })}
    </group>
  );
}

export default function TeamIslands({ teams, onPick, labelFactor = 26 }: { teams: TeamIslandData[]; onPick: (team: number) => void; labelFactor?: number }) {
  const list = useMemo(() => teams.filter((t) => t.team >= 1 && t.team <= 8), [teams]);
  return (
    <>
      {list.map((t) => {
        const pos = teamIslandPos(t.team);
        const c = TEAM_COLORS[t.team];
        const pct = Math.round((t.hp / t.max_hp) * 100);
        return (
          <group
            key={t.team}
            position={pos}
            onClick={(e: ThreeEvent<MouseEvent>) => {
              e.stopPropagation();
              onPick(t.team);
            }}
            onPointerOver={(e) => {
              e.stopPropagation();
              document.body.style.cursor = "pointer";
            }}
            onPointerOut={() => (document.body.style.cursor = "")}
          >
            <mesh position={[0, -1, 0]}><cylinderGeometry args={[2.4, 1.2, 2.2, 9]} /><Mat c="#b08d6a" /></mesh>
            <mesh position={[0, 0.2, 0]}><cylinderGeometry args={[2.75, 2.6, 0.45, 18]} /><Mat c="#f3dfb0" /></mesh>
            <mesh position={[0, 0.48, 0]}><cylinderGeometry args={[2.3, 2.4, 0.3, 18]} /><Mat c="#8fcf7a" /></mesh>
            <mesh position={[0, -0.12, 0]} rotation={[-Math.PI / 2, 0, 0]}>
              <ringGeometry args={[2.75, 3.2, 32]} />
              <meshBasicMaterial color="#ffffff" transparent opacity={0.45} />
            </mesh>
            {/* 隊旗 */}
            <group position={[-0.9, 0.62, -0.7]}>
              <mesh position={[0, 1, 0]}><cylinderGeometry args={[0.04, 0.05, 2, 6]} /><meshStandardMaterial color="#efe6d6" /></mesh>
              <mesh position={[0.42, 1.7, 0]}><boxGeometry args={[0.8, 0.5, 0.03]} /><Mat c={c} /></mesh>
            </group>
            <Buildings levels={t.levels} color={c} />
            {t.shielded && (
              <mesh position={[0, 0.5, 0]}>
                <sphereGeometry args={[2.9, 20, 12, 0, Math.PI * 2, 0, Math.PI / 2]} />
                <meshStandardMaterial color="#9ad0ec" transparent opacity={0.18} />
              </mesh>
            )}
            <Html position={[0, 3.6, 0]} center distanceFactor={labelFactor} zIndexRange={[30, 11]} style={{ pointerEvents: "none" }}>
              <div className={`team-tag${t.mine ? " mine" : ""}`} style={{ ["--tc" as string]: c } as React.CSSProperties}>
                <b>{TEAM_NAMES[t.team]}{t.mine ? "（我）" : ""}{t.shielded ? " 🛡" : ""}</b>
                <span className="mini-hp"><i style={{ width: `${pct}%`, background: pct <= 25 ? "#c2412d" : "#2f8f5b" }} /></span>
                <small>{t.hp}/{t.max_hp}・{t.points} 分</small>
              </div>
            </Html>
          </group>
        );
      })}
    </>
  );
}
