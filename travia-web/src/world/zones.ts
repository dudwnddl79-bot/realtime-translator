import { Grid, T } from './Grid';
import { Rng, makeNoise } from '../core/util';
import type { MonsterId } from '../config/monsters';

export type ZoneId = 'field' | 'dungeon';

export interface TreeInst { x: number; z: number; s: number; kind: 0 | 1 }
export interface RockInst { x: number; z: number; s: number }
export interface FenceInst { x: number; z: number; horiz: boolean }
export interface HouseInst { x: number; z: number; w: number; d: number; roof: number }
export interface NpcSpawn { kind: 'merchant' | 'healer'; x: number; z: number; name: string }
export interface PortalDef { x: number; z: number; to: ZoneId; label: string; arrive: { x: number; z: number } }
export interface SpawnDef { monster: MonsterId; x: number; z: number; r: number; count: number; level: number }

export interface ZoneDef {
  id: ZoneId;
  name: string;
  grid: Grid;
  spawn: { x: number; z: number };
  trees: TreeInst[];
  rocks: RockInst[];
  fences: FenceInst[];
  houses: HouseInst[];
  walls: { x: number; z: number }[];
  torches: { x: number; z: number }[];
  flowers: { x: number; z: number; c: number }[];
  grass: { x: number; z: number; s: number }[];
  npcs: NpcSpawn[];
  portals: PortalDef[];
  spawns: SpawnDef[];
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

  // 0 없음, 1 나무, 2 바위, 3 울타리, 4 건물, 5 분수
  const obs = new Uint8Array(W * H);
  const id = (x: number, z: number): number => z * W + x;
  const inTown = (x: number, z: number, m = 0): boolean => x >= town.x0 - m && x <= town.x1 + m && z >= town.z0 - m && z <= town.z1 + m;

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

  const spawns: SpawnDef[] = [
    { monster: 'slime', x: 57, z: 56, r: 6, count: 7, level: 1 },
    { monster: 'slime', x: 24, z: 57, r: 5, count: 5, level: 2 },
    { monster: 'goblin', x: 59, z: 21, r: 6, count: 5, level: 3 },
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
    { x: 33, z: 34, w: 4, d: 3, roof: 0xb4483a },
    { x: 43, z: 34, w: 5, d: 3, roof: 0x3a6db4 },
    { x: 33, z: 44, w: 4, d: 3, roof: 0x6b8a3a },
    { x: 44, z: 44, w: 4, d: 3, roof: 0x9a5ab4 },
  ];
  for (const h of houses) for (let z = h.z; z < h.z + h.d; z++) for (let x = h.x; x < h.x + h.w; x++) obs[id(x, z)] = 4;
  const fountain = { x: 40, z: 40 };
  for (let z = 39; z <= 40; z++) for (let x = 39; x <= 40; x++) obs[id(x, z)] = 5;

  // 들판의 나무/바위 군락
  for (let z = 2; z < H - 2; z++) {
    for (let x = 2; x < W - 2; x++) {
      if (inTown(x, z, 3)) continue;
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
  const grass: { x: number; z: number; s: number }[] = [];
  const flowerColors = [0xff6b8b, 0xffe066, 0xc08bff, 0xffffff, 0x7fd1ff];
  for (let z = 0; z < H; z++) {
    for (let x = 0; x < W; x++) {
      const o = obs[id(x, z)];
      if (o === 1) trees.push({ x: x + 0.5 + rng.range(-0.2, 0.2), z: z + 0.5 + rng.range(-0.2, 0.2), s: rng.range(0.85, 1.35), kind: rng.next() < 0.55 ? 0 : 1 });
      else if (o === 2) rocks.push({ x: x + 0.5, z: z + 0.5, s: rng.range(0.7, 1.3) });
      else if (o === 0 && g.tile[id(x, z)] === T.Grass) {
        if (rng.next() < 0.05) flowers.push({ x: x + rng.range(0.1, 0.9), z: z + rng.range(0.1, 0.9), c: flowerColors[rng.int(0, flowerColors.length - 1)] });
        const tufts = rng.int(0, 2);
        for (let k = 0; k < tufts; k++) grass.push({ x: x + rng.range(0, 1), z: z + rng.range(0, 1), s: rng.range(0.6, 1.2) });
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
    npcs: [
      { kind: 'merchant', x: 38.5, z: 37.8, name: '상인 로웰' },
      { kind: 'healer', x: 44.5, z: 39.4, name: '사제 엘리나' },
    ],
    portals: [{ x: portal.x + 0.5, z: portal.z + 0.5, to: 'dungeon', label: '잊혀진 지하묘지', arrive: { x: 9.5, z: 41.5 } }],
    spawns,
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

  const walls: { x: number; z: number }[] = [];
  const torches: { x: number; z: number }[] = [];
  for (let z = 0; z < H; z++) {
    for (let x = 0; x < W; x++) {
      if (g.walk[g.idx(x, z)] === 1) continue;
      let near = false;
      let side = false;
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
        if (g.canWalk(x + dx, z + dz)) {
          near = true;
          if (Math.abs(dx) + Math.abs(dz) === 1) side = true;
        }
      }
      if (near) {
        walls.push({ x, z });
        if (side && rng.next() < 0.09 && torches.length < 12) {
          if (torches.every((t) => Math.hypot(t.x - x, t.z - z) > 6)) torches.push({ x, z });
        }
      }
    }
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
    npcs: [],
    portals: [{ x: 5.5, z: 41.5, to: 'field', label: '초원으로 나가기', arrive: { x: 15.5, z: 15.5 } }],
    spawns: [
      { monster: 'shadow_wolf', x: 23, z: 40, r: 3, count: 3, level: 6 },
      { monster: 'cave_goblin', x: 40, z: 41, r: 3, count: 3, level: 7 },
      { monster: 'magma_slime', x: 38, z: 24, r: 3, count: 3, level: 8 },
      { monster: 'shadow_wolf', x: 38, z: 24, r: 3, count: 2, level: 8 },
      { monster: 'golem', x: boss.x, z: boss.z - 1, r: 0, count: 1, level: 10 },
    ],
    dark: true,
  };
}
