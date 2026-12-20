"use client";
import { Canvas, useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { Html, OrbitControls, QuadraticBezierLine } from "@react-three/drei";
import { useMemo, useRef, useState, useEffect } from "react";
import * as THREE from "three";
import type { Chapter, Link } from "@/lib/bank";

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
};

const RX = 15;
const RZ = 11;

export function islandCenter(i: number, n: number): [number, number, number] {
  const a = (i / n) * Math.PI * 2 - Math.PI / 2;
  return [Math.cos(a) * RX, 0, Math.sin(a) * RZ];
}

function buildingOffset(j: number, n = 3): [number, number, number] {
  const a = (j / n) * Math.PI * 2 + Math.PI / 6;
  return [Math.cos(a) * 1.55, 0.72, Math.sin(a) * 1.55];
}

function shade(hex: string, amt: number) {
  const c = new THREE.Color(hex);
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  c.setHSL(hsl.h, hsl.s, Math.min(1, Math.max(0, hsl.l + amt)));
  return `#${c.getHexString()}`;
}

function Building({ kind, t, color }: { kind: number; t: TheoryState; color: string }) {
  const m = t.mastery;
  const h = 0.8 + 1.5 * (m ?? 0);
  const blueprint = m === null;
  const unbuilt = m === 0;
  const wall = blueprint ? "#ffffff" : unbuilt ? "#d9cfbd" : "#fffaf0";
  const roof = blueprint ? "#ffffff" : unbuilt ? "#b9ae9a" : shade(color, -0.12);
  const mat = (c: string) => (
    <meshStandardMaterial color={c} flatShading transparent={blueprint} opacity={blueprint ? 0.35 : 1} roughness={0.8} />
  );
  return (
    <group>
      {kind === 0 && (
        <>
          <mesh position={[0, h / 2, 0]}>
            <boxGeometry args={[0.75, h, 0.75]} />
            {mat(wall)}
          </mesh>
          <mesh position={[0, h + 0.35, 0]} rotation={[0, Math.PI / 4, 0]}>
            <coneGeometry args={[0.62, 0.7, 4]} />
            {mat(roof)}
          </mesh>
        </>
      )}
      {kind === 1 && (
        <>
          <mesh position={[0, (h * 0.7) / 2, 0]}>
            <cylinderGeometry args={[0.6, 0.65, h * 0.7, 8]} />
            {mat(wall)}
          </mesh>
          <mesh position={[0, h * 0.7, 0]}>
            <sphereGeometry args={[0.6, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2]} />
            {mat(roof)}
          </mesh>
        </>
      )}
      {kind === 2 && (
        <>
          <mesh position={[0, (h * 0.6) / 2, 0]}>
            <boxGeometry args={[1.25, h * 0.6, 0.8]} />
            {mat(wall)}
          </mesh>
          <mesh position={[0, h * 0.6 + 0.3, 0]} rotation={[0, Math.PI / 4, 0]} scale={[1.45, 1, 0.95]}>
            <coneGeometry args={[0.7, 0.6, 4]} />
            {mat(roof)}
          </mesh>
        </>
      )}
      {m !== null && m >= 1 && (
        <group position={[0, kind === 0 ? h + 0.7 : kind === 1 ? h * 0.7 + 0.6 : h * 0.6 + 0.6, 0]}>
          <mesh position={[0, 0.35, 0]}>
            <cylinderGeometry args={[0.025, 0.025, 0.7, 4]} />
            <meshStandardMaterial color="#5b4a3a" />
          </mesh>
          <mesh position={[0.18, 0.55, 0]}>
            <boxGeometry args={[0.36, 0.22, 0.02]} />
            <meshStandardMaterial color="#f2b134" emissive="#f2b134" emissiveIntensity={0.3} />
          </mesh>
        </group>
      )}
    </group>
  );
}

function Island({
  data,
  index,
  n,
  selected,
  onSelect,
}: {
  data: IslandData;
  index: number;
  n: number;
  selected: boolean;
  onSelect: (id: number) => void;
}) {
  const ref = useRef<THREE.Group>(null);
  const [hover, setHover] = useState(false);
  const center = islandCenter(index, n);
  const c = data.chapter.color;
  const trees = useMemo(() => {
    const out: [number, number, number, number][] = [];
    for (let k = 0; k < 4; k++) {
      const a = (k / 4) * Math.PI * 2 + index;
      out.push([Math.cos(a) * 2.75, 0.72, Math.sin(a) * 2.75, 0.5 + ((index * 7 + k * 3) % 5) * 0.08]);
    }
    return out;
  }, [index]);

  useFrame((_, dt) => {
    if (!ref.current) return;
    const target = selected ? 0.35 : hover ? 0.15 : 0;
    ref.current.position.y += (target - ref.current.position.y) * Math.min(1, dt * 6);
  });

  const pct = data.mastery === null ? "尚無題目" : `${Math.round(data.mastery * 100)}%`;

  return (
    <group
      ref={ref}
      position={center}
      onClick={(e: ThreeEvent<MouseEvent>) => {
        e.stopPropagation();
        onSelect(data.chapter.id);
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
      <mesh position={[0, -1.1, 0]}>
        <cylinderGeometry args={[3.3, 1.6, 2.4, 6]} />
        <meshStandardMaterial color="#9b8467" flatShading roughness={1} />
      </mesh>
      <mesh position={[0, 0.2, 0]}>
        <cylinderGeometry args={[3.6, 3.4, 0.5, 6]} />
        <meshStandardMaterial color="#efd9a7" flatShading roughness={1} />
      </mesh>
      <mesh position={[0, 0.55, 0]}>
        <cylinderGeometry args={[3.05, 3.15, 0.3, 6]} />
        <meshStandardMaterial color={shade(c, 0.05)} flatShading roughness={0.9} />
      </mesh>
      {trees.map(([x, y, z, s], k) => (
        <mesh key={k} position={[x, y + s, z]}>
          <coneGeometry args={[s * 0.55, s * 2, 5]} />
          <meshStandardMaterial color="#3f7d57" flatShading />
        </mesh>
      ))}
      {data.theories.map((t, j) => {
        const [x, y, z] = buildingOffset(j, data.theories.length);
        return (
          <group key={t.id} position={[x, y, z]}>
            <Building kind={j % 3} t={t} color={c} />
          </group>
        );
      })}
      <Html position={[0, 4.4, 0]} center distanceFactor={22} zIndexRange={[30, 11]} style={{ pointerEvents: "none" }}>
        <div className={`isle-tag${selected ? " on" : ""}`} style={{ ["--c" as string]: c }}>
          <b>{data.chapter.id}</b>
          <span>{data.chapter.short}</span>
          <em>{pct}</em>
        </div>
      </Html>
    </group>
  );
}

function Water({ lowPower }: { lowPower: boolean }) {
  const ref = useRef<THREE.Mesh>(null);
  const seg = lowPower ? 24 : 56;
  const geo = useMemo(() => {
    const g = new THREE.PlaneGeometry(140, 140, seg, seg);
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
      <meshStandardMaterial color="#2b93a8" flatShading roughness={0.35} metalness={0.05} transparent opacity={0.92} />
    </mesh>
  );
}

function CameraRig({ selected, centers, far }: { selected: number | null; centers: Map<number, [number, number, number]>; far: boolean }) {
  const { camera, controls } = useThree() as unknown as {
    camera: THREE.PerspectiveCamera;
    controls: { target: THREE.Vector3; update: () => void } | null;
  };
  const anim = useRef(0);
  const home = far ? new THREE.Vector3(0, 44, 40) : new THREE.Vector3(0, 26, 30);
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
  }, [selected, centers, far]); // eslint-disable-line react-hooks/exhaustive-deps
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

export default function Islands({ islands, links, showLinks, selected, onSelect, onPickLink, lowPower }: Props) {
  const n = islands.length;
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
      dpr={lowPower ? [1, 1.5] : [1, 2]}
      camera={{ position: lowPower ? [0, 44, 40] : [0, 26, 30], fov: lowPower ? 55 : 45, near: 0.5, far: 300 }}
      gl={{ antialias: !lowPower, alpha: true, powerPreference: lowPower ? "low-power" : "high-performance" }}
      onPointerMissed={() => onSelect(null)}
    >
      <fog attach="fog" args={["#cfe9ea", 45, 110]} />
      <hemisphereLight args={["#eef8ff", "#e3c99a", 1.15]} />
      <directionalLight position={[12, 22, 10]} intensity={1.7} />
      <Water lowPower={lowPower} />
      {/* drei Html 會吃掉第一個建立的標籤，先放一個看不見的佔位 */}
      <Html position={[0, -50, 0]} style={{ display: "none" }}><span /></Html>
      {islands.map((d, i) => (
        <Island key={d.chapter.id} data={d} index={i} n={n} selected={selected === d.chapter.id} onSelect={onSelect} />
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
        maxDistance={60}
        maxPolarAngle={Math.PI / 2.25}
        enableDamping
      />
      <CameraRig selected={selected} centers={centers} far={lowPower} />
    </Canvas>
  );
}
