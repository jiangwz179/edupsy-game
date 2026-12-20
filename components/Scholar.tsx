"use client";
import { useFrame } from "@react-three/fiber";
import { useRef } from "react";
import * as THREE from "three";

// 每個理論的 Q 版學者：通用的可愛角色，不模仿真人長相，靠名牌與道具辨認
export type ScholarSpec = {
  name: string;
  hair: string;
  style: "short" | "bald" | "bun" | "curly" | "side";
  beard?: boolean;
  glasses?: boolean;
  prop?: Prop;
};
export type Prop =
  | "box" | "bell" | "doll" | "blocks" | "ladder" | "spiral" | "stairs" | "scale" | "mirror"
  | "bulb" | "magnifier" | "books" | "pyramid" | "heart" | "flower" | "dice" | "trophy"
  | "target" | "puzzle" | "palette" | "flask" | "hands" | "board" | "scroll";

export const SCHOLARS: Record<string, ScholarSpec> = {
  research: { name: "馮德", hair: "#d9d4cc", style: "bald", beard: true, glasses: true, prop: "flask" },
  inclusion: { name: "融合教育", hair: "#3b2a20", style: "bun", prop: "hands" },
  teacher: { name: "戈登", hair: "#6b4a2e", style: "side", glasses: true, prop: "board" },
  philo: { name: "杜威", hair: "#cfc8bd", style: "side", glasses: true, prop: "scroll" },
  piaget: { name: "皮亞傑", hair: "#ece8e0", style: "curly", glasses: true, prop: "blocks" },
  vygotsky: { name: "維高斯基", hair: "#2e2620", style: "short", prop: "ladder" },
  bruner: { name: "布魯納", hair: "#8a8178", style: "side", glasses: true, prop: "spiral" },
  erikson: { name: "艾瑞克森", hair: "#efece6", style: "curly", prop: "stairs" },
  kohlberg: { name: "柯柏格", hair: "#5a4632", style: "short", glasses: true, prop: "scale" },
  self: { name: "薛爾曼", hair: "#4a3526", style: "side", prop: "mirror" },
  pavlov: { name: "巴夫洛夫", hair: "#e6e1d8", style: "bald", beard: true, prop: "bell" },
  skinner: { name: "史金納", hair: "#9a9087", style: "side", glasses: true, prop: "box" },
  bandura: { name: "班度拉", hair: "#3a2f28", style: "short", prop: "doll" },
  memory: { name: "米勒", hair: "#7a5a3a", style: "short", glasses: true, prop: "bulb" },
  meta: { name: "弗拉維爾", hair: "#b8b0a6", style: "bald", glasses: true, prop: "magnifier" },
  load: { name: "斯威勒", hair: "#5c4a3a", style: "short", prop: "books" },
  maslow: { name: "馬斯洛", hair: "#4b3a2c", style: "side", prop: "pyramid" },
  rogers: { name: "羅吉斯", hair: "#d8d2c8", style: "bald", glasses: true, prop: "heart" },
  combs: { name: "康布斯", hair: "#6e5640", style: "curly", prop: "flower" },
  weiner: { name: "溫納", hair: "#3a2c22", style: "short", glasses: true, prop: "dice" },
  efficacy: { name: "班度拉", hair: "#3a2f28", style: "short", prop: "trophy" },
  goal: { name: "成就目標", hair: "#a0522d", style: "bun", prop: "target" },
  intel: { name: "史坦柏格", hair: "#2b211b", style: "curly", glasses: true, prop: "puzzle" },
  creative: { name: "吉爾福", hair: "#c9c2b8", style: "side", glasses: true, prop: "palette" },
  style: { name: "羅森塔爾", hair: "#4a3a2e", style: "side", beard: true, prop: "magnifier" },
};

const SKIN = "#f6d3b3";
const m = (color: string, extra?: Partial<THREE.MeshStandardMaterialParameters>) => (
  <meshStandardMaterial color={color} roughness={0.75} flatShading {...extra} />
);

function PropModel({ prop, accent }: { prop: Prop; accent: string }) {
  switch (prop) {
    case "box": // 操作制約箱：箱子＋槓桿＋小燈
      return (
        <group>
          <mesh position={[0, 0.16, 0]}><boxGeometry args={[0.42, 0.32, 0.32]} />{m("#9fb7c4")}</mesh>
          <mesh position={[0.12, 0.2, 0.17]} rotation={[0, 0, -0.5]}><boxGeometry args={[0.14, 0.03, 0.03]} />{m("#5a5a5a")}</mesh>
          <mesh position={[-0.1, 0.26, 0.17]}><sphereGeometry args={[0.04, 8, 6]} />{m("#ffd34d", { emissive: "#ffb300", emissiveIntensity: 0.6 })}</mesh>
        </group>
      );
    case "bell":
      return (
        <group position={[0, 0.2, 0]}>
          <mesh><cylinderGeometry args={[0.06, 0.2, 0.26, 10, 1, true]} />{m("#e2b13c", { side: THREE.DoubleSide, metalness: 0.4 })}</mesh>
          <mesh position={[0, 0.15, 0]}><sphereGeometry args={[0.06, 8, 6]} />{m("#e2b13c", { metalness: 0.4 })}</mesh>
          <mesh position={[0, -0.14, 0]}><sphereGeometry args={[0.04, 8, 6]} />{m("#8a6d2b")}</mesh>
        </group>
      );
    case "doll": // 波波娃娃
      return (
        <group>
          <mesh position={[0, 0.14, 0]}><sphereGeometry args={[0.15, 10, 8]} />{m("#e2574c")}</mesh>
          <mesh position={[0, 0.34, 0]}><sphereGeometry args={[0.09, 10, 8]} />{m("#fff4e6")}</mesh>
          <mesh position={[0, 0.35, 0.085]}><sphereGeometry args={[0.025, 6, 4]} />{m("#e2574c")}</mesh>
        </group>
      );
    case "blocks":
      return (
        <group>
          <mesh position={[-0.08, 0.07, 0]}><boxGeometry args={[0.14, 0.14, 0.14]} />{m("#e2574c")}</mesh>
          <mesh position={[0.08, 0.07, 0]}><boxGeometry args={[0.14, 0.14, 0.14]} />{m("#3b7fc4")}</mesh>
          <mesh position={[0, 0.21, 0]} rotation={[0, 0.5, 0]}><boxGeometry args={[0.14, 0.14, 0.14]} />{m("#d99a12")}</mesh>
        </group>
      );
    case "ladder": // 鷹架
      return (
        <group>
          {[-0.1, 0.1].map((x) => <mesh key={x} position={[x, 0.3, 0]}><boxGeometry args={[0.03, 0.6, 0.03]} />{m("#a6764a")}</mesh>)}
          {[0.1, 0.25, 0.4, 0.55].map((y) => <mesh key={y} position={[0, y, 0]}><boxGeometry args={[0.2, 0.025, 0.03]} />{m("#c99a66")}</mesh>)}
        </group>
      );
    case "spiral": // 螺旋式課程
      return (
        <group>
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <mesh key={i} position={[Math.cos(i * 1.2) * 0.12, 0.06 + i * 0.07, Math.sin(i * 1.2) * 0.12]}>
              <sphereGeometry args={[0.045, 8, 6]} />{m(accent)}
            </mesh>
          ))}
        </group>
      );
    case "stairs": // 八個階段
      return (
        <group>
          {[0, 1, 2, 3].map((i) => <mesh key={i} position={[i * 0.09 - 0.13, 0.04 + i * 0.04, 0]}><boxGeometry args={[0.09, 0.08 + i * 0.08, 0.2]} />{m(i % 2 ? "#cfc6b5" : "#e8dfcc")}</mesh>)}
        </group>
      );
    case "scale": // 道德天平
      return (
        <group>
          <mesh position={[0, 0.2, 0]}><cylinderGeometry args={[0.015, 0.03, 0.4, 6]} />{m("#8a6d2b")}</mesh>
          <mesh position={[0, 0.38, 0]}><boxGeometry args={[0.4, 0.02, 0.02]} />{m("#8a6d2b")}</mesh>
          {[-0.18, 0.18].map((x) => <mesh key={x} position={[x, 0.3, 0]}><cylinderGeometry args={[0.08, 0.05, 0.03, 10]} />{m("#e2b13c", { metalness: 0.3 })}</mesh>)}
        </group>
      );
    case "mirror":
      return (
        <group position={[0, 0.25, 0]}>
          <mesh><torusGeometry args={[0.14, 0.025, 6, 16]} />{m("#a6764a")}</mesh>
          <mesh><circleGeometry args={[0.13, 16]} />{m("#cfe9f2", { metalness: 0.6, roughness: 0.2, side: THREE.DoubleSide })}</mesh>
          <mesh position={[0, -0.2, 0]}><boxGeometry args={[0.03, 0.14, 0.03]} />{m("#a6764a")}</mesh>
        </group>
      );
    case "bulb":
      return (
        <group position={[0, 0.25, 0]}>
          <mesh><sphereGeometry args={[0.13, 12, 10]} />{m("#fff3b0", { emissive: "#ffd34d", emissiveIntensity: 0.7 })}</mesh>
          <mesh position={[0, -0.15, 0]}><cylinderGeometry args={[0.06, 0.06, 0.08, 8]} />{m("#9a9a9a")}</mesh>
        </group>
      );
    case "magnifier":
      return (
        <group position={[0, 0.25, 0]} rotation={[0, 0, 0.5]}>
          <mesh><torusGeometry args={[0.11, 0.025, 6, 16]} />{m("#3a3a3a")}</mesh>
          <mesh><circleGeometry args={[0.1, 16]} />{m("#cfe9f2", { transparent: true, opacity: 0.6, side: THREE.DoubleSide })}</mesh>
          <mesh position={[0, -0.2, 0]}><boxGeometry args={[0.04, 0.18, 0.04]} />{m("#6b4a2e")}</mesh>
        </group>
      );
    case "books":
      return (
        <group>
          {["#e2574c", "#3b7fc4", "#3f9d5a"].map((c, i) => <mesh key={c} position={[0, 0.04 + i * 0.07, 0]} rotation={[0, i * 0.3, 0]}><boxGeometry args={[0.28, 0.06, 0.2]} />{m(c)}</mesh>)}
        </group>
      );
    case "pyramid": // 需求層次
      return (
        <group>
          {["#e2574c", "#d99a12", "#3f9d5a", "#3b7fc4", "#8e6cc0"].map((c, i) => (
            <mesh key={c} position={[0, 0.03 + i * 0.06, 0]}><cylinderGeometry args={[0.2 - i * 0.04 - 0.02, 0.2 - i * 0.04, 0.06, 4]} />{m(c)}</mesh>
          ))}
        </group>
      );
    case "heart":
      return (
        <group position={[0, 0.25, 0]} rotation={[0, 0, Math.PI / 4]}>
          <mesh><boxGeometry args={[0.16, 0.16, 0.08]} />{m("#ef6f8a")}</mesh>
          <mesh position={[-0.08, 0, 0]}><sphereGeometry args={[0.08, 10, 8]} />{m("#ef6f8a")}</mesh>
          <mesh position={[0, 0.08, 0]}><sphereGeometry args={[0.08, 10, 8]} />{m("#ef6f8a")}</mesh>
        </group>
      );
    case "flower":
      return (
        <group>
          <mesh position={[0, 0.15, 0]}><cylinderGeometry args={[0.012, 0.012, 0.3, 5]} />{m("#3f7d57")}</mesh>
          {[0, 1, 2, 3, 4].map((i) => <mesh key={i} position={[Math.cos(i * 1.256) * 0.07, 0.32, Math.sin(i * 1.256) * 0.07]}><sphereGeometry args={[0.05, 8, 6]} />{m("#f6a5c0")}</mesh>)}
          <mesh position={[0, 0.33, 0]}><sphereGeometry args={[0.045, 8, 6]} />{m("#ffd34d")}</mesh>
        </group>
      );
    case "dice": // 運氣：外在、不穩定
      return <mesh position={[0, 0.11, 0]} rotation={[0.4, 0.6, 0.2]}><boxGeometry args={[0.2, 0.2, 0.2]} />{m("#fffaf0")}</mesh>;
    case "trophy":
      return (
        <group>
          <mesh position={[0, 0.03, 0]}><boxGeometry args={[0.16, 0.06, 0.16]} />{m("#6b4a2e")}</mesh>
          <mesh position={[0, 0.12, 0]}><cylinderGeometry args={[0.02, 0.03, 0.12, 6]} />{m("#e2b13c", { metalness: 0.5 })}</mesh>
          <mesh position={[0, 0.25, 0]}><cylinderGeometry args={[0.12, 0.05, 0.16, 10]} />{m("#e2b13c", { metalness: 0.5 })}</mesh>
        </group>
      );
    case "target":
      return (
        <group position={[0, 0.25, 0]}>
          {["#e2574c", "#fffaf0", "#e2574c"].map((c, i) => <mesh key={i} position={[0, 0, 0.01 * i]}><circleGeometry args={[0.18 - i * 0.06, 18]} />{m(c, { side: THREE.DoubleSide })}</mesh>)}
          <mesh position={[0, -0.18, -0.02]}><boxGeometry args={[0.03, 0.2, 0.03]} />{m("#6b4a2e")}</mesh>
        </group>
      );
    case "puzzle": // 三元論：三塊拼圖
      return (
        <group>
          {["#e2574c", "#3b7fc4", "#d99a12"].map((c, i) => <mesh key={c} position={[Math.cos(i * 2.09) * 0.09, 0.06, Math.sin(i * 2.09) * 0.09]}><cylinderGeometry args={[0.08, 0.08, 0.1, 3]} />{m(c)}</mesh>)}
        </group>
      );
    case "palette":
      return (
        <group position={[0, 0.2, 0]} rotation={[-0.6, 0, 0]}>
          <mesh><cylinderGeometry args={[0.16, 0.16, 0.02, 14]} />{m("#c99a66")}</mesh>
          {["#e2574c", "#3b7fc4", "#3f9d5a", "#ffd34d"].map((c, i) => <mesh key={c} position={[Math.cos(i * 1.4) * 0.09, 0.02, Math.sin(i * 1.4) * 0.09]}><sphereGeometry args={[0.03, 6, 4]} />{m(c)}</mesh>)}
        </group>
      );
    case "flask":
      return (
        <group>
          <mesh position={[0, 0.1, 0]}><coneGeometry args={[0.12, 0.2, 10]} />{m("#bfe8e2", { transparent: true, opacity: 0.8 })}</mesh>
          <mesh position={[0, 0.24, 0]}><cylinderGeometry args={[0.035, 0.035, 0.1, 8]} />{m("#bfe8e2", { transparent: true, opacity: 0.8 })}</mesh>
          <mesh position={[0, 0.06, 0]}><coneGeometry args={[0.09, 0.1, 10]} />{m("#7fc8a9")}</mesh>
        </group>
      );
    case "hands": // 融合：圍成圈的三個小人
      return (
        <group>
          {["#e2574c", "#3b7fc4", "#d99a12"].map((c, i) => (
            <group key={c} position={[Math.cos(i * 2.09) * 0.12, 0, Math.sin(i * 2.09) * 0.12]}>
              <mesh position={[0, 0.08, 0]}><cylinderGeometry args={[0.03, 0.05, 0.16, 6]} />{m(c)}</mesh>
              <mesh position={[0, 0.2, 0]}><sphereGeometry args={[0.045, 8, 6]} />{m(SKIN)}</mesh>
            </group>
          ))}
        </group>
      );
    case "board":
      return (
        <group position={[0, 0.25, 0]}>
          <mesh><boxGeometry args={[0.42, 0.28, 0.03]} />{m("#2f4f3f")}</mesh>
          <mesh position={[0, 0, 0.02]}><boxGeometry args={[0.46, 0.32, 0.01]} />{m("#a6764a")}</mesh>
          <mesh position={[0, -0.22, 0]}><boxGeometry args={[0.03, 0.18, 0.03]} />{m("#a6764a")}</mesh>
        </group>
      );
    case "scroll":
      return (
        <group position={[0, 0.12, 0]} rotation={[0, 0, Math.PI / 2]}>
          <mesh><cylinderGeometry args={[0.06, 0.06, 0.3, 10]} />{m("#f3e6c4")}</mesh>
          {[-0.16, 0.16].map((y) => <mesh key={y} position={[0, y, 0]}><cylinderGeometry args={[0.035, 0.035, 0.04, 8]} />{m("#a6764a")}</mesh>)}
        </group>
      );
  }
}

export default function Scholar({ spec, coat, still, phase, walking }: { spec: ScholarSpec; coat: string; still: boolean; phase: number; walking?: { current: boolean } }) {
  const ref = useRef<THREE.Group>(null);
  useFrame(({ clock }) => {
    if (still || !ref.current) return;
    const fast = walking?.current;
    const t = clock.getElapsedTime() * (fast ? 9 : 2) + phase;
    ref.current.position.y = Math.abs(Math.sin(t)) * (fast ? 0.1 : 0.06);
    ref.current.rotation.z = Math.sin(t) * (fast ? 0.09 : 0.05);
  });
  const hairTop =
    spec.style === "bald" ? null : spec.style === "bun" ? (
      <>
        <mesh position={[0, 0.84, -0.02]} scale={[1, 0.8, 1]}><sphereGeometry args={[0.3, 14, 10, 0, Math.PI * 2, 0, Math.PI / 2]} />{m(spec.hair)}</mesh>
        <mesh position={[0, 1.12, -0.08]}><sphereGeometry args={[0.11, 10, 8]} />{m(spec.hair)}</mesh>
      </>
    ) : spec.style === "curly" ? (
      [0, 1, 2, 3, 4, 5, 6].map((i) => (
        <mesh key={i} position={[Math.cos(i * 0.9) * 0.22, 0.98 + (i % 2) * 0.05, Math.sin(i * 0.9) * 0.18 - 0.04]}>
          <sphereGeometry args={[0.11, 8, 6]} />{m(spec.hair)}
        </mesh>
      ))
    ) : (
      <mesh position={[spec.style === "side" ? 0.03 : 0, 0.86, -0.02]} rotation={[0, 0, spec.style === "side" ? -0.15 : 0]} scale={[1.02, 0.85, 1]}>
        <sphereGeometry args={[0.31, 14, 10, 0, Math.PI * 2, 0, Math.PI / 2]} />{m(spec.hair)}
      </mesh>
    );

  return (
    <group ref={ref}>
      {/* 身體：白袍＋章節色背心 */}
      <mesh position={[0, 0.26, 0]}><cylinderGeometry args={[0.14, 0.24, 0.44, 10]} />{m("#fffaf0")}</mesh>
      <mesh position={[0, 0.3, 0.03]}><cylinderGeometry args={[0.13, 0.2, 0.3, 10, 1, false, -0.9, 1.8]} />{m(coat)}</mesh>
      {/* 手 */}
      <mesh position={[-0.2, 0.3, 0.06]}><sphereGeometry args={[0.06, 8, 6]} />{m(SKIN)}</mesh>
      <mesh position={[0.2, 0.3, 0.06]}><sphereGeometry args={[0.06, 8, 6]} />{m(SKIN)}</mesh>
      {/* 大頭 */}
      <mesh position={[0, 0.78, 0]}><sphereGeometry args={[0.3, 16, 12]} />{m(SKIN)}</mesh>
      {hairTop}
      {spec.style === "bald" && [-1, 1].map((s) => (
        <mesh key={s} position={[s * 0.26, 0.82, -0.06]}><sphereGeometry args={[0.09, 8, 6]} />{m(spec.hair)}</mesh>
      ))}
      {/* 眼睛、腮紅 */}
      {[-1, 1].map((s) => (
        <group key={s}>
          <mesh position={[s * 0.1, 0.78, 0.27]}><sphereGeometry args={[0.035, 8, 6]} />{m("#2a1f1a")}</mesh>
          <mesh position={[s * 0.17, 0.7, 0.23]}><sphereGeometry args={[0.04, 8, 6]} />{m("#f4a3a0", { transparent: true, opacity: 0.8 })}</mesh>
        </group>
      ))}
      {spec.glasses && [-1, 1].map((s) => (
        <mesh key={`g${s}`} position={[s * 0.1, 0.78, 0.285]}><torusGeometry args={[0.065, 0.012, 6, 14]} />{m("#3a3a3a")}</mesh>
      ))}
      {spec.beard && <mesh position={[0, 0.6, 0.18]} scale={[1, 0.8, 0.7]}><sphereGeometry args={[0.16, 10, 8]} />{m(spec.hair)}</mesh>}
      {/* 道具放在身旁 */}
      {spec.prop && (
        <group position={[0.38, 0, 0.12]}>
          <PropModel prop={spec.prop} accent={coat} />
        </group>
      )}
    </group>
  );
}
