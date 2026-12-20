"use client";
import { useFrame, useThree } from "@react-three/fiber";
import { Html } from "@react-three/drei";
import { useEffect, useRef } from "react";
import * as THREE from "three";
import Scholar from "./Scholar";
import { avatarSpec, type Avatar } from "@/lib/avatar";
import { heightAt, locate, route, walkable, type V2 } from "@/lib/world";
import type { Other } from "@/lib/presence";

const SPEED = 4.2;

// 玩家自己的角色：點地面走過去（自動走橋），或用 WASD／方向鍵
export function Player({
  avatar,
  name,
  n,
  goal,
  pos,
  onIsland,
  still,
}: {
  avatar: Avatar;
  name: string;
  n: number;
  goal: { p: V2; at: number } | null;
  pos: React.MutableRefObject<V2>;
  onIsland: (i: number) => void;
  still: boolean;
}) {
  const ref = useRef<THREE.Group>(null);
  const path = useRef<V2[]>([]);
  const walking = useRef(false);
  const keys = useRef(new Set<string>());
  const lastIsland = useRef(-1);
  const { camera, controls } = useThree() as unknown as {
    camera: THREE.PerspectiveCamera;
    controls: { target: THREE.Vector3; update: () => void } | null;
  };

  // 進入散步模式：鏡頭拉到角色身邊
  useEffect(() => {
    if (!controls) return;
    const p = pos.current;
    const y = heightAt(n, p.x, p.z);
    controls.target.set(p.x, y, p.z);
    camera.position.set(p.x, y + 9, p.z + 11);
    controls.update();
  }, [controls]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (goal) path.current = route(n, pos.current, goal.p);
  }, [goal, n, pos]);

  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT")) return;
      const k = e.key.toLowerCase();
      if (["w", "a", "s", "d", "arrowup", "arrowdown", "arrowleft", "arrowright"].includes(k)) {
        keys.current.add(k);
        path.current = [];
        e.preventDefault();
      }
    };
    const up = (e: KeyboardEvent) => keys.current.delete(e.key.toLowerCase());
    const blur = () => keys.current.clear();
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
    };
  }, []);

  useFrame((_, rawDt) => {
    const dt = Math.min(rawDt, 0.05);
    const g = ref.current;
    if (!g) return;
    const p = pos.current;
    let mx = 0;
    let mz = 0;
    const k = keys.current;
    if (k.size) {
      // 以鏡頭方向為前方
      const fwd = new THREE.Vector3();
      camera.getWorldDirection(fwd);
      fwd.y = 0;
      fwd.normalize();
      const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
      if (k.has("w") || k.has("arrowup")) { mx += fwd.x; mz += fwd.z; }
      if (k.has("s") || k.has("arrowdown")) { mx -= fwd.x; mz -= fwd.z; }
      if (k.has("d") || k.has("arrowright")) { mx += right.x; mz += right.z; }
      if (k.has("a") || k.has("arrowleft")) { mx -= right.x; mz -= right.z; }
      const l = Math.hypot(mx, mz);
      if (l > 0) {
        mx = (mx / l) * SPEED * dt;
        mz = (mz / l) * SPEED * dt;
        if (!walkable(n, p.x + mx, p.z + mz)) {
          // 撞到海邊就試著沿邊滑
          if (walkable(n, p.x + mx, p.z)) mz = 0;
          else if (walkable(n, p.x, p.z + mz)) mx = 0;
          else mx = mz = 0;
        }
      }
    } else if (path.current.length) {
      const t = path.current[0];
      const dx = t.x - p.x;
      const dz = t.z - p.z;
      const d = Math.hypot(dx, dz);
      const step = SPEED * dt;
      if (d <= step) {
        mx = dx;
        mz = dz;
        path.current.shift();
      } else {
        mx = (dx / d) * step;
        mz = (dz / d) * step;
      }
    }
    walking.current = mx !== 0 || mz !== 0;
    const ox = p.x;
    const oz = p.z;
    if (walking.current) {
      p.x += mx;
      p.z += mz;
      g.rotation.y = Math.atan2(mx, mz);
    }
    const y = heightAt(n, p.x, p.z);
    g.position.set(p.x, y, p.z);
    // 鏡頭跟著平移，保留玩家自己轉的角度
    if (controls && walking.current) {
      const ddx = p.x - ox;
      const ddz = p.z - oz;
      camera.position.x += ddx;
      camera.position.z += ddz;
      controls.target.x += ddx;
      controls.target.z += ddz;
      controls.target.y += (y - controls.target.y) * 0.1;
      controls.update();
    }
    const where = locate(n, p.x, p.z);
    if (where && "island" in where && where.island !== lastIsland.current) {
      lastIsland.current = where.island;
      onIsland(where.island);
    }
  });

  return (
    <group ref={ref}>
      <group scale={1.3}>
        <Scholar spec={avatarSpec(avatar, name)} coat={avatar.coat} still={still} phase={0} walking={walking} />
      </group>
      <mesh position={[0, 0.03, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[0.42, 0.55, 24]} />
        <meshBasicMaterial color="#ef6f53" transparent opacity={0.8} />
      </mesh>
      <Html position={[0, 1.75, 0]} center distanceFactor={14} zIndexRange={[35, 31]} style={{ pointerEvents: "none" }}>
        <div className="other-tag me">{name === "我" ? "我" : `${name}（我）`}</div>
      </Html>
    </group>
  );
}

// 其他同學：平滑移到最新位置
function OtherAvatar({ o, n }: { o: Other; n: number }) {
  const ref = useRef<THREE.Group>(null);
  const walking = useRef(false);
  const cur = useRef({ x: o.x, z: o.z });
  useFrame((_, dt) => {
    const g = ref.current;
    if (!g) return;
    const c = cur.current;
    const dx = o.x - c.x;
    const dz = o.z - c.z;
    const d = Math.hypot(dx, dz);
    walking.current = d > 0.03;
    if (d > 8) {
      c.x = o.x;
      c.z = o.z;
    } else if (walking.current) {
      const k = Math.min(1, dt * 6);
      c.x += dx * k;
      c.z += dz * k;
      g.rotation.y = Math.atan2(dx, dz);
    }
    g.position.set(c.x, heightAt(n, c.x, c.z), c.z);
  });
  return (
    <group ref={ref}>
      <group scale={1.3}>
        <Scholar spec={avatarSpec(o.avatar, o.name)} coat={o.avatar.coat} still={false} phase={o.name.length} walking={walking} />
      </group>
      <Html position={[0, 1.7, 0]} center distanceFactor={14} zIndexRange={[30, 11]} style={{ pointerEvents: "none" }}>
        <div className="other-tag">{o.name}</div>
      </Html>
    </group>
  );
}

export function Others({ others, n }: { others: Other[]; n: number }) {
  return (
    <>
      {others.map((o) => (
        <OtherAvatar key={o.id} o={o} n={n} />
      ))}
    </>
  );
}

// 點下去的位置出現一圈提示
export function ClickMarker({ goal }: { goal: { p: V2; at: number; y: number } | null }) {
  const ref = useRef<THREE.Mesh>(null);
  useFrame(() => {
    const m = ref.current;
    if (!m || !goal) return;
    const age = (performance.now() - goal.at) / 600;
    m.visible = age < 1;
    m.scale.setScalar(0.6 + age * 0.8);
    (m.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 0.9 - age);
  });
  if (!goal) return null;
  return (
    <mesh ref={ref} position={[goal.p.x, goal.y + 0.06, goal.p.z]} rotation={[-Math.PI / 2, 0, 0]}>
      <ringGeometry args={[0.3, 0.42, 24]} />
      <meshBasicMaterial color="#ffffff" transparent opacity={0.9} />
    </mesh>
  );
}
