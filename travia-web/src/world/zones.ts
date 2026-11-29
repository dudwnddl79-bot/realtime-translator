import { Grid, T } from './Grid';
import { Rng, makeNoise } from '../core/util';
import type { MonsterId } from '../config/monsters';

export type ZoneId = 'field' | 'dungeon';

/** kind 0 = 침엽수, 1/2 = 활엽수 변형 */
export interface TreeInst { x: number; z: number; s: number; kind: 0 | 1 | 2 }
export interface RockInst { x: number; z: number; s: number }
export interface FenceInst { x: number; z: number; horiz: boolean }
export interface HouseInst { x: number; z: number; w: number; d: number; roof: number; chimney: boolean }
export interface NpcSpawn { kind: 'merchant' | 'healer'; x: number; z: number; name: string }
export interface PortalDef { x: number; z: number; to: ZoneId; label: string; arrive: { x: number; z: number } }
export interface SpawnDef { monster: MonsterId; x: number; z: number; r: number; count: number; level: number }

export type PropKind =
  | 'bush' | 'log' | 'stump' | 'mushrooms' | 'barrel' | 'crate' | 'lamp' | 'stall' | 'well' | 'banner' | 'signpost' | 'hay'
  | 'pillar' | 'brokenPillar' | 'brazier' | 'skull' | 'rubble' | 'cobweb';
export interface PropInst { kind: PropKind; x: number; z: number; rot: number; s: number; color?: number }

export interface ZoneDef {
  id: ZoneId;
  name: string;
  grid: Grid;
  spawn: { x: number; z: number };
  trees: TreeInst[];
  rocks: RockInst[];
  fences: FenceInst[];
  houses: HouseInst[];
  walls: { x: number; z: number; low: boolean }[];
  torches: { x: number; z: number }[];
  flowers: { x: number; z: number; c: number }[];
  grass: { x: number; z: number; s: number; r: number }[];
  props: PropInst[];
  npcs: NpcSpawn[];
  portals: PortalDef[];
  spawns: SpawnDef[];
  water?: { x: number; z: number; r: number };
  runeCircle?: { x: number; z: number; r: number };
  town?: { x0: number; z0: number; x1: number; z1: number };
  fountain?: { x: number; z: number };
  dark: boolean;
}

/**
 * 초원 + 마을. 화면 위쪽(월드 -x,-z 방향)에 던전 입구가 있다.
 * 카메라가 +x,+z 쪽에서 내려다보므로 월드 (0,0) 모서리가 화면 맨 위.
 */
export function makeField(): ZoneDef {
  const W = 80;
  const H = 80;
  const g = new Grid(W, H);
  const rng = new Rng(20101);
  const noise = makeNoise(77);
  const town = { x0: 31, z0: 32, x1: 49, z1: 48 };
  const portal = { x: 12, z: 12 };
  const pond = { x: 61, z: 31.5, r: 3.6 };

  // 0 없음, 1 나무, 2 바위, 3 울타리, 4 건물, 5 분수, 6 물, 7 막는 소품
  const obs = new Uint8Array(W * H);
  const id = (x: number, z: number): number => z * W + x;
  const inTown = (x: number, z: number, m = 0): boolean => x >= town.x0 - m && x <= town.x1 + m && z >= town.z0 - m && z <= town.z1 + m;
  const nearPond = (x: number, z: number, m = 0): boolean => Math.hypot(x + 0.5 - pond.x, z + 0.5 - pond.z) < pond.r + m;

  for (let z = 0; z < H; z++) for (let x = 0; x < W; x++) g.tile[id(x, z)] = inTown(x, z) ? T.Stone : T.Grass;

  // 흙길: 마을 문에서 바깥으로, 노이즈로 굽이치게
  const carvePath = (ax: number, az: number, bx: number, bz: number, wobble: number): void => {
    const d = Math.hypot(bx - ax, bz - az);
    const nx = -(bz - az) / d;
    const nz = (bx - ax) / d;
    for (let s = 0; s <= d; s += 0.4) {
      const t = s / d;
      const off = Math.sin(t * Math.PI * 3 + ax) * wobble * Math.sin(t * Math.PI);
      const px = ax + (bx - ax) * t + nx * off;
      const pz = az + (bz - az) * t + nz * off;
      for (let oz = -1; oz <= 1; oz++) {
        for (let ox = -1; ox <= 1; ox++) {
          if (Math.abs(ox) + Math.abs(oz) > 1) continue;
          const cx = Math.floor(px + ox * 0.8);
          const cz = Math.floor(pz + oz * 0.8);
          if (g.inside(cx, cz) && !inTown(cx, cz)) g.tile[id(cx, cz)] = T.Dirt;
        }
      }
    }
  };
  carvePath(40, 31, portal.x + 2, portal.z + 2, 4);
  carvePath(40, 49, 41, 77, 3);
  carvePath(30, 40, 3, 38, 3);
  carvePath(50, 40, 77, 42, 3);

  // 연못 (물가는 모래빛 흙)
  for (let z = 0; z < H; z++) {
    for (let x = 0; x < W; x++) {
      if (nearPond(x, z)) {
        obs[id(x, z)] = 6;
        g.tile[id(x, z)] = T.Water;
      } else if (nearPond(x, z, 1.2)) g.tile[id(x, z)] = T.Dirt;
    }
  }

  const spawns: SpawnDef[] = [
    { monster: 'slime', x: 57, z: 56, r: 6, count: 7, level: 1 },
    { monster: 'slime', x: 24, z: 57, r: 5, count: 5, level: 2 },
    { monster: 'goblin', x: 59, z: 19, r: 5, count: 5, level: 3 },
    { monster: 'wolf', x: 21, z: 25, r: 6, count: 5, level: 4 },
    { monster: 'wolf', x: 66, z: 66, r: 5, count: 3, level: 5 },
  ];

  // 테두리 숲
  for (let z = 0; z < H; z++) for (let x = 0; x < W; x++) if (x < 2 || z < 2 || x >= W - 2 || z >= H - 2) obs[id(x, z)] = 1;

  // 울타리 (문 4개)
  const fences: FenceInst[] = [];
  for (let x = town.x0; x <= town.x1; x++) {
    for (const z of [town.z0, town.z1]) {
      if (Math.abs(x - 40) <= 1) continue;
      obs[id(x, z)] = 3;
      fences.push({ x, z, horiz: true });
    }
  }
  for (let z = town.z0 + 1; z < town.z1; z++) {
    for (const x of [town.x0, town.x1]) {
      if (Math.abs(z - 40) <= 1) continue;
      obs[id(x, z)] = 3;
      fences.push({ x, z, horiz: false });
    }
  }

  const houses: HouseInst[] = [
    { x: 33, z: 34, w: 4, d: 3, roof: 0xb4483a, chimney: true },
    { x: 43, z: 34, w: 5, d: 3, roof: 0x3a6db4, chimney: false },
    { x: 33, z: 44, w: 4, d: 3, roof: 0x6b8a3a, chimney: false },
    { x: 44, z: 44, w: 4, d: 3, roof: 0x9a5ab4, chimney: true },
  ];
  for (const h of houses) for (let z = h.z; z < h.z + h.d; z++) for (let x = h.x; x < h.x + h.w; x++) obs[id(x, z)] = 4;
  const fountain = { x: 40, z: 40 };
  for (let z = 39; z <= 40; z++) for (let x = 39; x <= 40; x++) obs[id(x, z)] = 5;

  // ---- 마을 소품 (막는 것은 칸을 막음) ----
  const props: PropInst[] = [];
  const block = (x: number, z: number): void => {
    obs[id(Math.floor(x), Math.floor(z))] = 7;
  };
  const prop = (kind: PropKind, x: number, z: number, rot = 0, s = 1, blocks = false, color?: number): void => {
    props.push({ kind, x, z, rot, s, color });
    if (blocks) block(x, z);
  };
  prop('stall', 38.0, 34.6, 0, 1, false);
  block(37.5, 34.6);
  block(38.5, 34.6);
  for (const [x, z] of [[38.5, 38.5], [41.5, 38.5], [38.5, 41.5], [41.5, 41.5]]) prop('lamp', x, z, Math.atan2(40 - z, 40 - x) - Math.PI / 2 + Math.PI, 1, true);
  prop('well', 35.5, 38.5, 0.3, 1, true);
  for (const [x, z, k] of [[32.5, 37.6, 'barrel'], [32.6, 38.4, 'barrel'], [32.5, 42.6, 'crate'], [47.5, 37.5, 'crate'], [47.4, 36.7, 'crate'], [47.5, 42.5, 'barrel'], [37.6, 44.5, 'barrel'], [42.5, 47.3, 'crate'], [48.0, 47.0, 'hay'], [32.6, 47.2, 'hay']] as [number, number, PropKind][]) {
    prop(k, x, z, rng.range(0, Math.PI * 2), rng.range(0.9, 1.1), true);
  }
  const bannerColors = [0xc0302a, 0x2a5ac0];
  [[40, town.z0, true], [40, town.z1, true], [town.x0, 40, false], [town.x1, 40, false]].forEach(([gx, gz, horiz], i) => {
    const c = bannerColors[i % 2];
    if (horiz) {
      prop('banner', (gx as number) - 1.5, (gz as number) + 0.5, 0, 1, false, c);
      prop('banner', (gx as number) + 2.5, (gz as number) + 0.5, 0, 1, false, c);
    } else {
      prop('banner', (gx as number) + 0.5, (gz as number) - 1.5, Math.PI / 2, 1, false, c);
      prop('banner', (gx as number) + 0.5, (gz as number) + 2.5, Math.PI / 2, 1, false, c);
    }
  });
  prop('signpost', 41.8, 29.8, 0.4);
  prop('signpost', 28.6, 41.8, 1.2);
  prop('signpost', 51.5, 38.4, -0.8);

  // 들판의 나무/바위 군락
  for (let z = 2; z < H - 2; z++) {
    for (let x = 2; x < W - 2; x++) {
      if (inTown(x, z, 3) || nearPond(x, z, 1.5)) continue;
      if (g.tile[id(x, z)] === T.Dirt) continue;
      if (Math.hypot(x - portal.x, z - portal.z) < 5) continue;
      let k = 1;
      for (const s of spawns) if (Math.hypot(x - s.x, z - s.z) < s.r + 1) k = 0.2;
      const n = noise(x * 0.11, z * 0.11);
      const r = rng.next();
      if (n > 0.62 && r < 0.6 * k) obs[id(x, z)] = 1;
      else if (r < 0.02 * k) obs[id(x, z)] = 1;
      else if (r < 0.032 * k) obs[id(x, z)] = 2;
    }
  }

  // 주요 지점까지 통로 확보
  const clearLine = (ax: number, az: number, bx: number, bz: number): void => {
    const d = Math.hypot(bx - ax, bz - az);
    for (let s = 0; s <= d; s += 0.5) {
      const px = ax + ((bx - ax) * s) / d;
      const pz = az + ((bz - az) * s) / d;
      for (let oz = -1; oz <= 1; oz++) for (let ox = -1; ox <= 1; ox++) {
        const cx = Math.floor(px) + ox;
        const cz = Math.floor(pz) + oz;
        if (cx < 2 || cz < 2 || cx >= W - 2 || cz >= H - 2) continue;
        const o = obs[id(cx, cz)];
        if (o === 1 || o === 2) obs[id(cx, cz)] = 0;
      }
    }
  };
  for (const s of spawns) clearLine(40, 30, s.x, s.z);
  clearLine(40, 30, portal.x, portal.z);

  for (let i = 0; i < W * H; i++) g.walk[i] = obs[i] === 0 ? 1 : 0;
  const spawn = { x: 40.5, z: 43.5 };
  g.sealUnreachable(Math.floor(spawn.x), Math.floor(spawn.z));

  const trees: TreeInst[] = [];
  const rocks: RockInst[] = [];
  const flowers: { x: number; z: number; c: number }[] = [];
  const grass: { x: number; z: number; s: number; r: number }[] = [];
  const flowerColors = [0xff6b8b, 0xffe066, 0xc08bff, 0xffffff, 0x7fd1ff];
  for (let z = 0; z < H; z++) {
    for (let x = 0; x < W; x++) {
      const o = obs[id(x, z)];
      const tile = g.tile[id(x, z)];
      if (o === 1) {
        const kind = (rng.next() < 0.45 ? 0 : rng.next() < 0.5 ? 1 : 2) as 0 | 1 | 2;
        trees.push({ x: x + 0.5 + rng.range(-0.2, 0.2), z: z + 0.5 + rng.range(-0.2, 0.2), s: rng.range(0.85, 1.3), kind });
        if (rng.next() < 0.12) prop('mushrooms', x + rng.range(0, 1), z + rng.range(0, 1), rng.range(0, 6), rng.range(0.8, 1.3));
      } else if (o === 2) {
        const r = rng.next();
        if (r < 0.6) rocks.push({ x: x + 0.5, z: z + 0.5, s: rng.range(0.8, 1.35) });
        else if (r < 0.8) prop('log', x + 0.5, z + 0.5, rng.range(0, Math.PI), rng.range(0.85, 1.1));
        else prop('stump', x + 0.5, z + 0.5, rng.range(0, 6), rng.range(0.9, 1.2));
      } else if (o === 0 && tile === T.Grass) {
        if (rng.next() < 0.05) flowers.push({ x: x + rng.range(0.1, 0.9), z: z + rng.range(0.1, 0.9), c: flowerColors[rng.int(0, flowerColors.length - 1)] });
        if (rng.next() < 0.022) prop('bush', x + rng.range(0.2, 0.8), z + rng.range(0.2, 0.8), rng.range(0, 6), rng.range(0.7, 1.15));
        // 풀은 최대 밀도로 만들어 두고, 그래픽 품질에 따라 WorldView 에서 일부만 그린다
        const tufts = 2 + rng.int(0, 2);
        for (let k = 0; k < tufts; k++) grass.push({ x: x + rng.range(0, 1), z: z + rng.range(0, 1), s: rng.range(0.7, 1.35), r: rng.next() });
      } else if (o === 0 && tile === T.Dirt && rng.next() < 0.25) {
        grass.push({ x: x + rng.range(0, 1), z: z + rng.range(0, 1), s: rng.range(0.5, 0.8), r: rng.next() });
      }
    }
  }

  return {
    id: 'field',
    name: '아스테라 초원',
    grid: g,
    spawn,
    trees,
    rocks,
    fences,
    houses,
    walls: [],
    torches: [],
    flowers,
    grass,
    props,
    npcs: [
      { kind: 'merchant', x: 38.0, z: 35.9, name: '상인 로웰' },
      { kind: 'healer', x: 44.5, z: 39.4, name: '사제 엘리나' },
    ],
    portals: [{ x: portal.x + 0.5, z: portal.z + 0.5, to: 'dungeon', label: '잊혀진 지하묘지', arrive: { x: 9.5, z: 41.5 } }],
    spawns,
    water: pond,
    town,
    fountain,
    dark: false,
  };
}

/** 방 5개를 복도로 이은 지하 던전. 마지막 방에 보스 */
export function makeDungeon(): ZoneDef {
  const W = 50;
  const H = 50;
  const g = new Grid(W, H);
  const rng = new Rng(4242);
  g.walk.fill(0);
  g.tile.fill(T.Wall);
  const rooms = [
    { x: 4, z: 37, w: 9, h: 9 },
    { x: 18, z: 35, w: 10, h: 10 },
    { x: 35, z: 36, w: 10, h: 10 },
    { x: 33, z: 19, w: 11, h: 10 },
    { x: 11, z: 3, w: 19, h: 15 },
  ];
  const open = (x: number, z: number): void => {
    if (x <= 0 || z <= 0 || x >= W - 1 || z >= H - 1) return;
    g.walk[g.idx(x, z)] = 1;
    g.tile[g.idx(x, z)] = T.Floor;
  };
  for (const r of rooms) for (let z = r.z; z < r.z + r.h; z++) for (let x = r.x; x < r.x + r.w; x++) open(x, z);
  const center = (r: { x: number; z: number; w: number; h: number }): { x: number; z: number } => ({ x: Math.floor(r.x + r.w / 2), z: Math.floor(r.z + r.h / 2) });
  for (let i = 0; i < rooms.length - 1; i++) {
    const a = center(rooms[i]);
    const b = center(rooms[i + 1]);
    for (let x = Math.min(a.x, b.x); x <= Math.max(a.x, b.x); x++) for (let o = -1; o <= 1; o++) open(x, a.z + o);
    for (let z = Math.min(a.z, b.z); z <= Math.max(a.z, b.z); z++) for (let o = -1; o <= 1; o++) open(b.x + o, z);
  }

  // ---- 소품: 기둥/화로는 칸을 막는다 ----
  const props: PropInst[] = [];
  const prop = (kind: PropKind, x: number, z: number, rot = 0, s = 1, blocks = false): void => {
    props.push({ kind, x, z, rot, s });
    if (blocks) g.walk[g.idx(Math.floor(x), Math.floor(z))] = 0;
  };
  const pillarAt: [number, number, boolean][] = [
    [19.5, 36.5, true], [26.5, 36.5, false], [19.5, 43.5, true], [26.5, 43.5, true],
    [13.5, 5.5, true], [27.5, 5.5, true], [13.5, 15.5, true], [27.5, 15.5, false],
    [36.5, 37.5, true], [43.5, 44.5, false],
  ];
  for (const [x, z, whole] of pillarAt) prop(whole ? 'pillar' : 'brokenPillar', x, z, rng.range(0, 6), 1, true);
  for (const [x, z] of [[15.5, 10.5], [25.5, 10.5], [43.5, 37.5], [38.0, 21.5], [41.5, 27.0]]) prop('brazier', x, z, 0, 1, true);

  const walls: { x: number; z: number; low: boolean }[] = [];
  const torches: { x: number; z: number }[] = [];
  for (let z = 0; z < H; z++) {
    for (let x = 0; x < W; x++) {
      if (g.tile[g.idx(x, z)] !== T.Wall) continue;
      let near = false;
      let side = false;
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx;
        const nz = z + dz;
        if (g.inside(nx, nz) && g.tile[g.idx(nx, nz)] === T.Floor) {
          near = true;
          if (Math.abs(dx) + Math.abs(dz) === 1) side = true;
        }
      }
      if (!near) continue;
      // 카메라(+x,+z) 쪽 벽은 낮게: 바닥이 이 벽의 -x/-z 쪽에 있으면 바닥과 카메라 사이에 놓인 벽
      const floorAt = (dx: number, dz: number): boolean => g.inside(x + dx, z + dz) && g.tile[g.idx(x + dx, z + dz)] === T.Floor;
      const low = floorAt(-1, 0) || floorAt(0, -1) || floorAt(-1, -1);
      walls.push({ x, z, low });
      if (!low && side && rng.next() < 0.12 && torches.length < 12) {
        if (torches.every((t) => Math.hypot(t.x - x, t.z - z) > 6)) torches.push({ x, z });
      }
    }
  }

  // 해골/잔해/거미줄 장식 (막지 않음)
  for (let i = 0; i < 70; i++) {
    const x = rng.range(1, W - 1);
    const z = rng.range(1, H - 1);
    if (!g.canWalkWorld(x, z)) continue;
    prop(rng.next() < 0.55 ? 'skull' : 'rubble', x, z, rng.range(0, 6), rng.range(0.8, 1.3));
  }
  for (const r of rooms) {
    // 방의 안쪽(카메라 반대편) 모서리에 거미줄
    prop('cobweb', r.x, r.z, 0, rng.range(0.9, 1.4));
    if (rng.next() < 0.6) prop('cobweb', r.x + r.w, r.z, Math.PI / 2, rng.range(0.8, 1.2));
  }

  const boss = center(rooms[4]);
  return {
    id: 'dungeon',
    name: '잊혀진 지하묘지',
    grid: g,
    spawn: { x: 9.5, z: 41.5 },
    trees: [],
    rocks: [],
    fences: [],
    houses: [],
    walls,
    torches,
    flowers: [],
    grass: [],
    props,
    npcs: [],
    portals: [{ x: 5.5, z: 41.5, to: 'field', label: '초원으로 나가기', arrive: { x: 15.5, z: 15.5 } }],
    spawns: [
      { monster: 'shadow_wolf', x: 23, z: 40, r: 3, count: 3, level: 6 },
      { monster: 'cave_goblin', x: 40, z: 41, r: 3, count: 3, level: 7 },
      { monster: 'magma_slime', x: 38, z: 24, r: 3, count: 3, level: 8 },
      { monster: 'shadow_wolf', x: 38, z: 24, r: 3, count: 2, level: 8 },
      { monster: 'golem', x: boss.x, z: boss.z - 1, r: 0, count: 1, level: 10 },
    ],
    runeCircle: { x: boss.x + 0.5, z: boss.z - 0.5, r: 4.5 },
    dark: true,
  };
}
