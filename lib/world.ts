// 群島的地理：島的位置、橋、可以走的地方、走路路線
export const RX = 15.5;
export const RZ = 11.5;
export const ISLAND_WALK = 3.6; // 可以走到沙灘邊
export const GRASS_Y = 0.62;
export const SAND_Y = 0.36;

export type V2 = { x: number; z: number };

export function islandCenter(i: number, n: number): [number, number, number] {
  const a = (i / n) * Math.PI * 2 - Math.PI / 2;
  return [Math.cos(a) * RX, 0, Math.sin(a) * RZ];
}

export type BridgeInfo = { from: number; to: number; sx: number; sz: number; ex: number; ez: number; len: number; arch: number; dx: number; dz: number };

export function bridges(n: number): BridgeInfo[] {
  return Array.from({ length: n }, (_, i) => {
    const [ax, , az] = islandCenter(i, n);
    const [bx, , bz] = islandCenter((i + 1) % n, n);
    const L = Math.hypot(bx - ax, bz - az);
    const dx = (bx - ax) / L;
    const dz = (bz - az) / L;
    const sx = ax + dx * 3.55;
    const sz = az + dz * 3.55;
    const ex = bx - dx * 3.55;
    const ez = bz - dz * 3.55;
    const len = Math.hypot(ex - sx, ez - sz);
    return { from: i, to: (i + 1) % n, sx, sz, ex, ez, len, arch: Math.min(1.1, 0.25 + len * 0.12), dx, dz };
  });
}

export function bridgeDeck(b: BridgeInfo, t: number) {
  return 0.42 + Math.sin(t * Math.PI) * b.arch;
}

// 在橋上：回傳 t（0 起點、1 終點）與離中線的距離
function onBridge(b: BridgeInfo, x: number, z: number) {
  const t = ((x - b.sx) * b.dx + (z - b.sz) * b.dz) / b.len;
  const side = Math.abs((x - b.sx) * -b.dz + (z - b.sz) * b.dx);
  return { t, side };
}

export function locate(n: number, x: number, z: number): { island: number } | { bridge: number; t: number } | null {
  for (let i = 0; i < n; i++) {
    const [cx, , cz] = islandCenter(i, n);
    if (Math.hypot(x - cx, z - cz) <= ISLAND_WALK) return { island: i };
  }
  const bs = bridges(n);
  for (let k = 0; k < bs.length; k++) {
    const { t, side } = onBridge(bs[k], x, z);
    if (t >= -0.05 && t <= 1.05 && side <= 0.42) return { bridge: k, t: Math.min(1, Math.max(0, t)) };
  }
  return null;
}

export function walkable(n: number, x: number, z: number) {
  return locate(n, x, z) !== null;
}

export function heightAt(n: number, x: number, z: number) {
  const bs = bridges(n);
  for (const b of bs) {
    const { t, side } = onBridge(b, x, z);
    if (t > 0 && t < 1 && side <= 0.45) return bridgeDeck(b, t) + 0.04;
  }
  for (let i = 0; i < n; i++) {
    const [cx, , cz] = islandCenter(i, n);
    const d = Math.hypot(x - cx, z - cz);
    if (d <= ISLAND_WALK) {
      if (d < 3.1) return GRASS_Y;
      return GRASS_Y + (SAND_Y - GRASS_Y) * Math.min(1, (d - 3.1) / 0.5);
    }
  }
  return SAND_Y;
}

// 走路路線：同一座島直接走；不同島就沿著橋一座一座走（選比較近的方向）
export function route(n: number, from: V2, to: V2): V2[] {
  const dest = locate(n, to.x, to.z);
  if (!dest) return [];
  const here = locate(n, from.x, from.z);
  const bs = bridges(n);
  const pts: V2[] = [];
  let cur: number;
  if (!here) return [to];
  if ("bridge" in here) {
    const b = bs[here.bridge];
    if ("bridge" in dest && dest.bridge === here.bridge) return [to];
    // 先走到比較近的橋頭
    if (here.t < 0.5) {
      pts.push({ x: b.sx, z: b.sz });
      cur = b.from;
    } else {
      pts.push({ x: b.ex, z: b.ez });
      cur = b.to;
    }
  } else cur = here.island;

  const target = "island" in dest ? dest.island : dest.t < 0.5 ? bs[dest.bridge].from : bs[dest.bridge].to;
  const cw = (target - cur + n) % n;
  const ccw = (cur - target + n) % n;
  while (cur !== target) {
    if (cw <= ccw) {
      const b = bs[cur];
      pts.push({ x: b.sx, z: b.sz }, { x: b.ex, z: b.ez });
      cur = b.to;
    } else {
      const b = bs[(cur - 1 + n) % n];
      pts.push({ x: b.ex, z: b.ez }, { x: b.sx, z: b.sz });
      cur = b.from;
    }
  }
  pts.push(to);
  return pts;
}
