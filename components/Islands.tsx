"use client";
import { Canvas, useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { Html, OrbitControls, QuadraticBezierLine } from "@react-three/drei";
import { useMemo, useRef, useState, useEffect } from "react";
import * as THREE from "three";
import type { Chapter, Link } from "@/lib/bank";
import Scholar, { SCHOLARS } from "./Scholar";
import { Player, Others, ClickMarker } from "./Walker";
import TeamIslands, { type TeamIslandData } from "./TeamIslands";
import type { Avatar } from "@/lib/avatar";
import type { Other } from "@/lib/presence";
import { locate, type V2 } from "@/lib/world";

export type WalkProps = {
  avatar: Avatar;
  name: string;
  others: Other[];
  pos: React.MutableRefObject<V2>;
  onIsland: (chapterId: number) => void;
};

export type TheoryState = { id: string; name: string; count: number; mastery: number | null };
export type IslandData = { chapter: Chapter; mastery: number | null; theories: TheoryState[] };

type Props = {
  islands: IslandData[];
  links: Link[];
  showLinks: boolean;
  selected: number | null;
  onSelect: (id: number | null) => void;
  onPickLink: (l: Link) => void;
  lowPower: boolean;
  walk?: WalkProps | null;
  teams?: TeamIslandData[];
  onPickTeam?: (team: number) => void;
};

const RX = 15.5;
const RZ = 11.5;

export function islandCenter(i: number, n: number): [number, number, number] {
  const a = (i / n) * Math.PI * 2 - Math.PI / 2;
  return [Math.cos(a) * RX, 0, Math.sin(a) * RZ];
}

function buildingOffset(j: number, n = 3): [number, number, number] {
  const a = (j / n) * Math.PI * 2 + Math.PI / 6;
  return [Math.cos(a) * 1.7, 0.78, Math.sin(a) * 1.7];
}

function shade(hex: string, amt: number) {
  const c = new THREE.Color(hex);
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  c.setHSL(hsl.h, hsl.s, Math.min(1, Math.max(0, hsl.l + amt)));
  return `#${c.getHexString()}`;
}

// 決定性的亂數，讓每座島的形狀固定
function rng(seed: number) {
  let s = seed * 9301 + 49297;
  return () => {
    s = (s * 9301 + 49297) % 233280;
    return s / 233280;
  };
}

// 不規則的圓形島：邊緣起伏，頂面有緩坡
function blobGeometry(seed: number, radius: number, height: number, bulge: number, segs = 28) {
  const r = rng(seed);
  const amps = Array.from({ length: 5 }, () => r() * 0.12);
  const phases = Array.from({ length: 5 }, () => r() * Math.PI * 2);
  const g = new THREE.CylinderGeometry(radius, radius, height, segs, 1, false);
  const pos = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const y = pos.getY(i);
    const a = Math.atan2(z, x);
    let k = 1;
    for (let h = 0; h < 5; h++) k += Math.sin(a * (h + 2) + phases[h]) * amps[h] * 0.6;
    const d = Math.hypot(x, z);
    pos.setX(i, x * k);
    pos.setZ(i, z * k);
    if (y > 0 && d < 0.01) pos.setY(i, y + bulge);
  }
  g.computeVertexNormals();
  return g;
}

const WALL = "#fff6e6";

// 學者站在建築前方（朝鏡頭那一側），不被房子擋住
function scholarSpot([x, y, z]: [number, number, number]): [number, number, number] {
  let sx = x + 0.15;
  let sz = z + 1.0;
  const d = Math.hypot(sx, sz);
  if (d > 3.0) {
    sx *= 3.0 / d;
    sz *= 3.0 / d;
  }
  return [sx, y, sz];
}

function Building({ kind, t, color, shadows }: { kind: number; t: TheoryState; color: string; shadows: boolean }) {
  const m = t.mastery;
  const h = 0.75 + 1.4 * (m ?? 0);
  const blueprint = m === null;
  const unbuilt = m === 0;
  const wall = blueprint ? "#ffffff" : unbuilt ? "#e7dccb" : WALL;
  const roof = blueprint ? "#ffffff" : unbuilt ? "#c4b8a3" : shade(color, -0.18);
  const mat = (c: string) => (
    <meshStandardMaterial color={c} flatShading transparent={blueprint} opacity={blueprint ? 0.4 : 1} roughness={0.8} />
  );
  const win = !blueprint && !unbuilt;
  const bodyH = kind === 1 ? h * 0.75 : kind === 2 ? h * 0.6 : h;
  return (
    <group>
      {/* 石頭地基 */}
      <mesh position={[0, 0.04, 0]} receiveShadow>
        <cylinderGeometry args={[0.78, 0.82, 0.08, 8]} />
        {mat("#d9cdb8")}
      </mesh>
      {kind === 0 && (
        <>
          <mesh position={[0, bodyH / 2 + 0.08, 0]} castShadow={shadows}>
            <boxGeometry args={[0.72, bodyH, 0.72]} />
            {mat(wall)}
          </mesh>
          <mesh position={[0, bodyH + 0.08 + 0.32, 0]} rotation={[0, Math.PI / 4, 0]} castShadow={shadows}>
            <coneGeometry args={[0.62, 0.64, 4]} />
            {mat(roof)}
          </mesh>
        </>
      )}
      {kind === 1 && (
        <>
          <mesh position={[0, bodyH / 2 + 0.08, 0]} castShadow={shadows}>
            <cylinderGeometry args={[0.52, 0.56, bodyH, 12]} />
            {mat(wall)}
          </mesh>
          <mesh position={[0, bodyH + 0.08, 0]} castShadow={shadows}>
            <sphereGeometry args={[0.56, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2]} />
            {mat(roof)}
          </mesh>
        </>
      )}
      {kind === 2 && (
        <>
          <mesh position={[0, bodyH / 2 + 0.08, 0]} castShadow={shadows}>
            <boxGeometry args={[1.1, bodyH, 0.72]} />
            {mat(wall)}
          </mesh>
          <mesh position={[0, bodyH + 0.08 + 0.24, 0]} rotation={[0, 0, Math.PI / 2]} castShadow={shadows}>
            <cylinderGeometry args={[0.42, 0.42, 1.22, 3]} />
            {mat(roof)}
          </mesh>
        </>
      )}
      {win && (
        <>
          {/* 門與窗 */}
          <mesh position={[0, 0.3, kind === 1 ? 0.55 : 0.37]}>
            <boxGeometry args={[0.2, 0.32, 0.02]} />
            <meshStandardMaterial color="#8a5a3b" />
          </mesh>
          {bodyH > 0.9 &&
            [-0.2, 0.2].map((x) => (
              <mesh key={x} position={[x, bodyH - 0.1, kind === 1 ? 0.53 : 0.37]}>
                <boxGeometry args={[0.14, 0.14, 0.02]} />
                <meshStandardMaterial color="#ffe9a8" emissive="#ffcc55" emissiveIntensity={0.35} />
              </mesh>
            ))}
        </>
      )}
      {m !== null && m >= 1 && (
        <group position={[0, bodyH + (kind === 0 ? 0.72 : kind === 1 ? 0.62 : 0.6), 0]}>
          <mesh position={[0, 0.3, 0]}>
            <cylinderGeometry args={[0.02, 0.02, 0.6, 4]} />
            <meshStandardMaterial color="#5b4a3a" />
          </mesh>
          <mesh position={[0.16, 0.48, 0]}>
            <boxGeometry args={[0.3, 0.18, 0.02]} />
            <meshStandardMaterial color="#f2b134" emissive="#f2b134" emissiveIntensity={0.35} />
          </mesh>
        </group>
      )}
    </group>
  );
}

function Tree({ kind, s, shadows }: { kind: number; s: number; shadows: boolean }) {
  if (kind === 0)
    return (
      <group scale={s}>
        <mesh position={[0, 0.25, 0]}><cylinderGeometry args={[0.06, 0.09, 0.5, 6]} /><meshStandardMaterial color="#8a5a3b" flatShading /></mesh>
        <mesh position={[0, 0.72, 0]} castShadow={shadows}><icosahedronGeometry args={[0.42, 0]} /><meshStandardMaterial color="#5fae6b" flatShading /></mesh>
        <mesh position={[0.16, 0.95, 0.08]} castShadow={shadows}><icosahedronGeometry args={[0.26, 0]} /><meshStandardMaterial color="#79c27f" flatShading /></mesh>
      </group>
    );
  return (
    <group scale={s}>
      <mesh position={[0, 0.15, 0]}><cylinderGeometry args={[0.05, 0.07, 0.3, 6]} /><meshStandardMaterial color="#7a4f33" flatShading /></mesh>
      <mesh position={[0, 0.55, 0]} castShadow={shadows}><coneGeometry args={[0.38, 0.6, 7]} /><meshStandardMaterial color="#3f8a5a" flatShading /></mesh>
      <mesh position={[0, 0.88, 0]} castShadow={shadows}><coneGeometry args={[0.28, 0.48, 7]} /><meshStandardMaterial color="#4fa067" flatShading /></mesh>
    </group>
  );
}

function Island({
  data,
  index,
  n,
  selected,
  onSelect,
  lowPower,
  still,
  onGround,
}: {
  data: IslandData;
  index: number;
  n: number;
  selected: boolean;
  onSelect: (id: number) => void;
  lowPower: boolean;
  still: boolean;
  onGround?: (p: THREE.Vector3) => void;
}) {
  const ref = useRef<THREE.Group>(null);
  const [hover, setHover] = useState(false);
  const center = islandCenter(index, n);
  const c = data.chapter.color;
  const shadows = !lowPower;
  const seed = data.chapter.id * 17 + 3;

  const geos = useMemo(
    () => ({
      rock: blobGeometry(seed, 3.5, 2.6, 0, 22),
      sand: blobGeometry(seed, 4.05, 0.42, 0, 32),
      grass: blobGeometry(seed, 3.45, 0.34, 0.12, 32),
    }),
    [seed]
  );

  // 樹、花、石頭的位置：避開建築
  const deco = useMemo(() => {
    const r = rng(seed + 5);
    const trees: { x: number; z: number; s: number; k: number }[] = [];
    const flowers: { x: number; z: number; c: string }[] = [];
    const nb = data.theories.length;
    const blocked = data.theories.flatMap((_, j) => {
      const b = buildingOffset(j, nb);
      return [b, scholarSpot(b)];
    });
    const free = (x: number, z: number, d: number) =>
      blocked.every(([bx, , bz]) => Math.hypot(bx - x, bz - z) > d) && Math.hypot(x, z) > 0.7;
    let tries = 0;
    while (trees.length < (lowPower ? 4 : 7) && tries++ < 200) {
      const a = r() * Math.PI * 2;
      const d = 2.2 + r() * 0.9;
      const x = Math.cos(a) * d;
      const z = Math.sin(a) * d;
      if (free(x, z, 1.15) && trees.every((t) => Math.hypot(t.x - x, t.z - z) > 0.7)) trees.push({ x, z, s: 0.7 + r() * 0.5, k: r() < 0.55 ? 0 : 1 });
    }
    const pal = ["#f6a5c0", "#fff3b0", "#ffffff", "#c9a7ee", shade(c, 0.05)];
    tries = 0;
    while (flowers.length < (lowPower ? 6 : 16) && tries++ < 300) {
      const a = r() * Math.PI * 2;
      const d = 0.9 + r() * 2.3;
      const x = Math.cos(a) * d;
      const z = Math.sin(a) * d;
      if (free(x, z, 0.85)) flowers.push({ x, z, c: pal[Math.floor(r() * pal.length)] });
    }
    return { trees, flowers };
  }, [seed, data.theories, lowPower, c]);

  useFrame((_, dt) => {
    if (!ref.current) return;
    const target = onGround ? 0 : selected ? 0.35 : hover ? 0.15 : 0;
    ref.current.position.y += (target - ref.current.position.y) * Math.min(1, dt * 6);
  });

  const pct = data.mastery === null ? "尚無題目" : `${Math.round(data.mastery * 100)}%`;

  return (
    <group
      ref={ref}
      position={center}
      onClick={(e: ThreeEvent<MouseEvent>) => {
        e.stopPropagation();
        if (onGround) onGround(e.point);
        else onSelect(data.chapter.id);
      }}
      onPointerOver={(e) => {
        e.stopPropagation();
        setHover(true);
        document.body.style.cursor = "pointer";
      }}
      onPointerOut={() => {
        setHover(false);
        document.body.style.cursor = "";
      }}
    >
      {/* 岩壁、沙灘、草地 */}
      <mesh geometry={geos.rock} position={[0, -1.25, 0]} scale={[1, 1, 1]}>
        <meshStandardMaterial color="#b08d6a" flatShading roughness={1} />
      </mesh>
      <mesh geometry={geos.rock} position={[0, -2.2, 0]} scale={[0.72, 0.6, 0.72]}>
        <meshStandardMaterial color="#8f6f52" flatShading roughness={1} />
      </mesh>
      <mesh geometry={geos.sand} position={[0, 0.12, 0]} receiveShadow>
        <meshStandardMaterial color="#f3dfb0" flatShading roughness={1} />
      </mesh>
      <mesh geometry={geos.grass} position={[0, 0.46, 0]} receiveShadow>
        <meshStandardMaterial color="#8fcf7a" flatShading roughness={0.95} />
      </mesh>
      {/* 浪花 */}
      <mesh position={[0, -0.12, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[4.05, 4.6, 40]} />
        <meshBasicMaterial color="#ffffff" transparent opacity={0.45} />
      </mesh>
      {/* 中央旗竿：章節色旗子 */}
      <group position={[0, 0.62, 0]}>
        <mesh position={[0, 0.9, 0]}><cylinderGeometry args={[0.04, 0.05, 1.8, 6]} /><meshStandardMaterial color="#efe6d6" /></mesh>
        <mesh position={[0.34, 1.55, 0]} castShadow={shadows}><boxGeometry args={[0.62, 0.4, 0.03]} /><meshStandardMaterial color={c} flatShading /></mesh>
        <mesh position={[0, 1.84, 0]}><sphereGeometry args={[0.07, 8, 6]} /><meshStandardMaterial color="#f2b134" metalness={0.4} /></mesh>
      </group>
      {deco.trees.map((t, k) => (
        <group key={k} position={[t.x, 0.6, t.z]} rotation={[0, k, 0]}>
          <Tree kind={t.k} s={t.s} shadows={shadows} />
        </group>
      ))}
      {deco.flowers.map((f, k) => (
        <mesh key={`f${k}`} position={[f.x, 0.66, f.z]}>
          <sphereGeometry args={[0.07, 6, 4]} />
          <meshStandardMaterial color={f.c} flatShading />
        </mesh>
      ))}
      {data.theories.map((t, j) => {
        const [x, y, z] = buildingOffset(j, data.theories.length);
        const spec = SCHOLARS[t.id];
        // 學者站在建築靠外側、偏向鏡頭的位置
        const a = Math.atan2(z, x);
        const [sx, , sz] = scholarSpot([x, y, z]);
        return (
          <group key={t.id}>
            <group position={[x, y - 0.1, z]} rotation={[0, -a + Math.PI / 2, 0]}>
              <Building kind={j % 3} t={t} color={c} shadows={shadows} />
            </group>
            {spec && (
              <group position={[sx, 0.6, sz]} rotation={[0, (j - 1) * 0.25, 0]} scale={1.35}>
                <Scholar spec={spec} coat={c} still={still || lowPower} phase={j * 1.7 + index} />
                {selected && (
                  <Html position={[0, 1.45, 0]} center distanceFactor={14} zIndexRange={[30, 11]} style={{ pointerEvents: "none" }}>
                    <div className="name-tag">{spec.name}<small>{t.name === spec.name ? "" : t.name}</small></div>
                  </Html>
                )}
              </group>
            )}
          </group>
        );
      })}
      <Html position={[0, 4.6, 0]} center distanceFactor={22} zIndexRange={[30, 11]} style={{ pointerEvents: "none" }}>
        <div className={`isle-tag${selected ? " on" : ""}`} style={{ ["--c" as string]: c }}>
          <b>{data.chapter.id}</b>
          <span>{data.chapter.short}</span>
          <em>{pct}</em>
        </div>
      </Html>
    </group>
  );
}


// 木拱橋：從一座島的岸邊連到下一座島
function Bridge({ from, to, shadows, onGround }: { from: [number, number, number]; to: [number, number, number]; shadows: boolean; onGround?: (p: THREE.Vector3) => void }) {
  const { planks, rails, len, rotY, mid } = useMemo(() => {
    const a = new THREE.Vector3(...from);
    const b = new THREE.Vector3(...to);
    const dir = b.clone().sub(a).setY(0).normalize();
    const start = a.clone().add(dir.clone().multiplyScalar(3.55));
    const end = b.clone().sub(dir.clone().multiplyScalar(3.55));
    const len = start.distanceTo(end);
    const count = Math.max(6, Math.round(len / 0.32));
    const arch = Math.min(1.1, 0.25 + len * 0.12);
    const planks = Array.from({ length: count }, (_, i) => {
      const t = (i + 0.5) / count;
      const x = (t - 0.5) * len;
      const y = 0.42 + Math.sin(t * Math.PI) * arch;
      const slope = Math.cos(t * Math.PI) * arch * Math.PI / len;
      return { x, y, tilt: Math.atan(slope), shade: i % 2 };
    });
    const rails = [-1, 1].flatMap((side) =>
      Array.from({ length: count + 1 }, (_, i) => {
        const t = i / count;
        return { x: (t - 0.5) * len, y: 0.42 + Math.sin(t * Math.PI) * arch, z: side * 0.42, post: i % 3 === 0 };
      })
    );
    const mid = start.clone().add(end).multiplyScalar(0.5);
    return { planks, rails, len, rotY: Math.atan2(-dir.z, dir.x), mid };
  }, [from, to]);
  return (
    <group
      position={[mid.x, 0, mid.z]}
      rotation={[0, rotY, 0]}
      onClick={onGround ? (e: ThreeEvent<MouseEvent>) => { e.stopPropagation(); onGround(e.point); } : undefined}
    >
      {planks.map((p, i) => (
        <mesh key={i} position={[p.x, p.y, 0]} rotation={[0, 0, p.tilt]} castShadow={shadows} receiveShadow>
          <boxGeometry args={[len / planks.length * 0.88, 0.07, 0.86]} />
          <meshStandardMaterial color={p.shade ? "#b07a4f" : "#c48d5c"} flatShading roughness={0.9} />
        </mesh>
      ))}
      {rails.filter((r) => r.post).map((r, i) => (
        <mesh key={`p${i}`} position={[r.x, r.y + 0.2, r.z]}>
          <cylinderGeometry args={[0.035, 0.035, 0.42, 5]} />
          <meshStandardMaterial color="#8a5a3b" flatShading />
        </mesh>
      ))}
      {[-1, 1].map((side) => {
        const pts = rails.filter((r) => Math.sign(r.z) === side).map((r) => new THREE.Vector3(r.x, r.y + 0.4, r.z));
        return (
          <mesh key={side}>
            <tubeGeometry args={[new THREE.CatmullRomCurve3(pts), 24, 0.025, 5, false]} />
            <meshStandardMaterial color="#e9dcc2" />
          </mesh>
        );
      })}
    </group>
  );
}

function Water({ lowPower }: { lowPower: boolean }) {
  const ref = useRef<THREE.Mesh>(null);
  const seg = lowPower ? 24 : 56;
  const geo = useMemo(() => {
    const g = new THREE.PlaneGeometry(320, 320, seg, seg);
    g.rotateX(-Math.PI / 2);
    return g;
  }, [seg]);
  const base = useMemo(() => Float32Array.from(geo.attributes.position.array as Float32Array), [geo]);
  const still = useRef(false);
  useEffect(() => {
    still.current = lowPower || window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }, [lowPower]);
  useFrame(({ clock }) => {
    if (still.current || !ref.current) return;
    const t = clock.getElapsedTime();
    const pos = geo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const x = base[i * 3];
      const z = base[i * 3 + 2];
      pos.setY(i, Math.sin(x * 0.25 + t * 0.9) * 0.18 + Math.cos(z * 0.3 + t * 0.7) * 0.15);
    }
    pos.needsUpdate = true;
    geo.computeVertexNormals();
  });
  return (
    <mesh ref={ref} geometry={geo} position={[0, -0.25, 0]} receiveShadow={false}>
      <meshStandardMaterial color="#38a9bd" flatShading roughness={0.3} metalness={0.05} transparent opacity={0.94} />
    </mesh>
  );
}

function CameraRig({ selected, centers, far, wide }: { selected: number | null; centers: Map<number, [number, number, number]>; far: boolean; wide: boolean }) {
  const { camera, controls } = useThree() as unknown as {
    camera: THREE.PerspectiveCamera;
    controls: { target: THREE.Vector3; update: () => void } | null;
  };
  const anim = useRef(0);
  const home = far
    ? new THREE.Vector3(0, wide ? 66 : 44, wide ? 60 : 40)
    : new THREE.Vector3(0, wide ? 40 : 26, wide ? 46 : 30);
  const goal = useRef({ pos: home.clone(), target: new THREE.Vector3(0, 0, 0) });
  useEffect(() => {
    if (selected !== null && centers.has(selected)) {
      const [x, , z] = centers.get(selected)!;
      goal.current.target.set(x, 1, z);
      const out = new THREE.Vector3(x, 0, z).normalize();
      goal.current.pos.set(x + out.x * 9, 11, z + out.z * 9 + 7);
    } else {
      goal.current.target.set(0, far ? -4 : 0, far ? 4 : 0);
      goal.current.pos.copy(home);
    }
    anim.current = 1.4;
  }, [selected, centers, far, wide]); // eslint-disable-line react-hooks/exhaustive-deps
  useFrame((_, dt) => {
    if (anim.current <= 0 || !controls) return;
    anim.current -= dt;
    const k = Math.min(1, dt * 3.2);
    camera.position.lerp(goal.current.pos, k);
    controls.target.lerp(goal.current.target, k);
    controls.update();
  });
  return null;
}

export default function Islands({ islands, links, showLinks, selected, onSelect, onPickLink, lowPower, walk, teams, onPickTeam }: Props) {
  const wide = !!teams && teams.length > 0;
  const n = islands.length;
  const [goal, setGoal] = useState<{ p: V2; at: number; y: number } | null>(null);
  const onGround = walk
    ? (pt: THREE.Vector3) => {
        if (locate(n, pt.x, pt.z)) setGoal({ p: { x: pt.x, z: pt.z }, at: performance.now(), y: pt.y });
      }
    : undefined;
  const [still, setStill] = useState(false);
  useEffect(() => setStill(window.matchMedia("(prefers-reduced-motion: reduce)").matches), []);
  const centers = useMemo(() => {
    const m = new Map<number, [number, number, number]>();
    islands.forEach((d, i) => m.set(d.chapter.id, islandCenter(i, n)));
    return m;
  }, [islands, n]);

  const theoryPos = useMemo(() => {
    const m = new Map<string, THREE.Vector3>();
    islands.forEach((d, i) => {
      const c = islandCenter(i, n);
      d.theories.forEach((t, j) => {
        const [x, y, z] = buildingOffset(j, d.theories.length);
        m.set(t.id, new THREE.Vector3(c[0] + x, y + 1.6, c[2] + z));
      });
    });
    return m;
  }, [islands, n]);

  const names = useMemo(() => {
    const m = new Map<string, string>();
    islands.forEach((d) => d.theories.forEach((t) => m.set(t.id, t.name)));
    return m;
  }, [islands]);

  return (
    <Canvas
      shadows={!lowPower}
      dpr={lowPower ? [1, 1.5] : [1, 2]}
      camera={{ position: lowPower ? [0, 44, 40] : [0, 26, 30], fov: lowPower ? 55 : 45, near: 0.5, far: 300 }}
      gl={{ antialias: !lowPower, alpha: true, powerPreference: lowPower ? "low-power" : "high-performance" }}
      onPointerMissed={() => onSelect(null)}
    >
      <fog attach="fog" args={["#cdeaf0", wide ? 70 : 48, wide ? 170 : 120]} />
      <hemisphereLight args={["#f4fbff", "#e8cfa0", 1.05]} />
      <ambientLight intensity={0.25} />
      <directionalLight
        position={[14, 26, 12]}
        intensity={1.9}
        color="#fff1dc"
        castShadow={!lowPower}
        shadow-mapSize={[2048, 2048]}
        shadow-camera-left={-24}
        shadow-camera-right={24}
        shadow-camera-top={20}
        shadow-camera-bottom={-20}
        shadow-camera-far={70}
        shadow-bias={-0.0008}
      />
      <Water lowPower={lowPower} />
      {/* drei Html 會吃掉第一個建立的標籤，先放一個看不見的佔位 */}
      <Html position={[0, -50, 0]} style={{ display: "none" }}><span /></Html>
      {islands.map((d, i) => (
        <Bridge key={`br${i}`} from={islandCenter(i, n)} to={islandCenter((i + 1) % n, n)} shadows={!lowPower} onGround={onGround} />
      ))}
      {islands.map((d, i) => (
        <Island key={d.chapter.id} data={d} index={i} n={n} selected={selected === d.chapter.id} onSelect={onSelect} lowPower={lowPower} still={still} onGround={onGround} />
      ))}
      {showLinks &&
        links.map((l, i) => {
          const a = theoryPos.get(l.a);
          const b = theoryPos.get(l.b);
          if (!a || !b) return null;
          const mid = a.clone().add(b).multiplyScalar(0.5);
          mid.y = 7 + (i % 3);
          const lit =
            selected !== null &&
            islands.find((d) => d.chapter.id === selected)?.theories.some((t) => t.id === l.a || t.id === l.b);
          return (
            <group key={`${l.a}-${l.b}`}>
              <QuadraticBezierLine
                start={a}
                end={b}
                mid={mid}
                color={lit ? "#ef6f53" : "#ffffff"}
                lineWidth={lit ? 3 : 2}
                dashed
                dashScale={2}
                dashSize={1}
                gapSize={0.6}
              />
              <Html position={[mid.x, mid.y * 0.62 + 1, mid.z]} center distanceFactor={26} zIndexRange={[30, 11]}>
                <button className={`link-chip${lit ? " on" : ""}`} onClick={() => onPickLink(l)}>
                  {names.get(l.a)} ⇄ {names.get(l.b)}
                </button>
              </Html>
            </group>
          );
        })}
      <OrbitControls
        makeDefault
        enablePan={false}
        minDistance={8}
        maxDistance={wide ? 90 : 60}
        maxPolarAngle={Math.PI / 2.25}
        enableDamping
      />
      {!walk && <CameraRig selected={selected} centers={centers} far={lowPower} wide={wide} />}
      {wide && <TeamIslands teams={teams!} onPick={(t) => onPickTeam?.(t)} />}
      {walk && (
        <>
          <Player
            avatar={walk.avatar}
            name={walk.name}
            n={n}
            goal={goal}
            pos={walk.pos}
            still={still}
            onIsland={(i) => walk.onIsland(islands[i].chapter.id)}
          />
          <Others others={walk.others} n={n} />
          <ClickMarker goal={goal} />
        </>
      )}
    </Canvas>
  );
}
