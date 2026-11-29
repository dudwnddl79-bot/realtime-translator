import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * 소품 지오메트리 공장. 여러 기본 도형을 변환 → 꼭짓점 색(위아래 그라데이션) → 하나로 병합.
 * 결과는 InstancedMesh 하나로 수백 개를 한 번에 그릴 수 있다.
 */
const m4 = new THREE.Matrix4();
const q = new THREE.Quaternion();
const e = new THREE.Euler();
const v = new THREE.Vector3();
const s = new THREE.Vector3();
const ca = new THREE.Color();
const cb = new THREE.Color();

export interface Xf {
  x?: number; y?: number; z?: number;
  rx?: number; ry?: number; rz?: number;
  sx?: number; sy?: number; sz?: number; s?: number;
}

/** 같은 위치의 꼭짓점은 같은 값으로 밀어내는 해시 지터 (갈라짐 없음) */
function jitter(g: THREE.BufferGeometry, amp: number): void {
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    const h = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453;
    const k = (h - Math.floor(h) - 0.5) * 2 * amp;
    const len = Math.hypot(x, y, z) || 1;
    p.setXYZ(i, x + (x / len) * k, y + (y / len) * k, z + (z / len) * k);
  }
}

/**
 * 도형 하나를 준비: 비인덱스화 + 변환 + 색.
 * color 가 [아래, 위] 배열이면 높이에 따라 그라데이션.
 */
export function part(geo: THREE.BufferGeometry, color: number | [number, number], t: Xf = {}, jit = 0): THREE.BufferGeometry {
  let g = geo.clone();
  if (jit) {
    // 꼭짓점 병합 → 지터 → 부드러운 법선 (울퉁불퉁하지만 매끈한 잎 덩어리)
    g.deleteAttribute('normal');
    g.deleteAttribute('uv');
    g = mergeVertices(g);
    jitter(g, jit);
    g.computeVertexNormals();
  }
  if (g.index) g = g.toNonIndexed();
  if (!g.getAttribute('uv')) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.getAttribute('position').count * 2), 2));
  e.set(t.rx ?? 0, t.ry ?? 0, t.rz ?? 0);
  q.setFromEuler(e);
  const sc = t.s ?? 1;
  s.set((t.sx ?? 1) * sc, (t.sy ?? 1) * sc, (t.sz ?? 1) * sc);
  m4.compose(v.set(t.x ?? 0, t.y ?? 0, t.z ?? 0), q, s);
  g.applyMatrix4(m4);
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  const col = new Float32Array(pos.count * 3);
  if (Array.isArray(color)) {
    g.computeBoundingBox();
    const bb = g.boundingBox!;
    ca.setHex(color[0]);
    cb.setHex(color[1]);
    for (let i = 0; i < pos.count; i++) {
      const k = (pos.getY(i) - bb.min.y) / Math.max(1e-4, bb.max.y - bb.min.y);
      col[i * 3] = ca.r + (cb.r - ca.r) * k;
      col[i * 3 + 1] = ca.g + (cb.g - ca.g) * k;
      col[i * 3 + 2] = ca.b + (cb.b - ca.b) * k;
    }
  } else {
    ca.setHex(color);
    for (let i = 0; i < pos.count; i++) {
      col[i * 3] = ca.r;
      col[i * 3 + 1] = ca.g;
      col[i * 3 + 2] = ca.b;
    }
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

export function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const keep = ['position', 'normal', 'uv', 'color'];
  for (const p of parts) for (const k of Object.keys(p.attributes)) if (!keep.includes(k)) p.deleteAttribute(k);
  const g = mergeGeometries(parts, false)!;
  g.computeBoundingSphere();
  return g;
}

/** 꼭대기 쪽 법선이 위를 향하면 이끼색을 섞는다 (바위/통나무) */
function moss(g: THREE.BufferGeometry, color: number, amount: number): THREE.BufferGeometry {
  const n = g.getAttribute('normal') as THREE.BufferAttribute;
  const c = g.getAttribute('color') as THREE.BufferAttribute;
  ca.setHex(color);
  for (let i = 0; i < n.count; i++) {
    const k = Math.max(0, n.getY(i) - 0.45) * amount;
    c.setXYZ(i, c.getX(i) + (ca.r - c.getX(i)) * k, c.getY(i) + (ca.g - c.getY(i)) * k, c.getZ(i) + (ca.b - c.getZ(i)) * k);
  }
  return g;
}

const ico = (r: number, d = 1): THREE.BufferGeometry => new THREE.IcosahedronGeometry(r, d);
const cyl = (rt: number, rb: number, h: number, seg = 8): THREE.BufferGeometry => new THREE.CylinderGeometry(rt, rb, h, seg);
const box = (w: number, h: number, d: number): THREE.BufferGeometry => new THREE.BoxGeometry(w, h, d);
const cone = (r: number, h: number, seg = 8): THREE.BufferGeometry => new THREE.ConeGeometry(r, h, seg);

// ----------------------------------------------------------------- 자연물
export function broadleafTree(seed: number): THREE.BufferGeometry {
  const r = (k: number): number => {
    const x = Math.sin(seed * 91.7 + k * 13.1) * 9187.3;
    return x - Math.floor(x);
  };
  const bark: [number, number] = [0x3a2716, 0x6a4a2e];
  const parts = [
    part(cyl(0.13, 0.22, 1.5, 7), bark, { y: 0.75 }),
    part(cyl(0.05, 0.09, 0.8, 5), bark, { x: 0.25, y: 1.3, rz: -0.8 }),
    part(cyl(0.05, 0.09, 0.7, 5), bark, { x: -0.22, y: 1.4, rz: 0.9, ry: 0.6 }),
    // 뿌리
    part(cone(0.32, 0.35, 7), bark, { y: 0.15 }),
  ];
  const leaf: [number, number] = [0x2a4a1c, 0x7aa848];
  const blobs = [
    [0, 2.15, 0, 0.85],
    [0.5, 1.85, 0.2, 0.62],
    [-0.45, 1.9, -0.15, 0.6],
    [0.1, 1.75, -0.5, 0.55],
    [-0.15, 2.6, 0.1, 0.55],
    [0.2, 1.8, 0.45, 0.5],
  ];
  blobs.forEach(([x, y, z, rad], i) => parts.push(part(ico(rad * (0.85 + r(i) * 0.3), 1), leaf, { x, y, z, sy: 0.85 }, 0.09)));
  return merge(parts);
}

export function conifer(): THREE.BufferGeometry {
  const parts = [part(cyl(0.1, 0.18, 1.0, 6), [0x3a2716, 0x5a3a22], { y: 0.5 })];
  const tiers = [
    [0.95, 1.1, 0.95],
    [0.78, 1.0, 1.55],
    [0.6, 0.9, 2.1],
    [0.38, 0.8, 2.6],
  ];
  for (const [rad, h, y] of tiers) parts.push(part(cone(rad, h, 9), [0x1c3a22, 0x4f8a48], { y }, 0.05));
  return merge(parts);
}

export function bush(): THREE.BufferGeometry {
  const c: [number, number] = [0x2a4a1c, 0x6a9a40];
  return merge([
    part(ico(0.42, 1), c, { y: 0.3, sy: 0.8 }, 0.07),
    part(ico(0.33, 1), c, { x: 0.32, y: 0.22, z: 0.1, sy: 0.8 }, 0.06),
    part(ico(0.3, 1), c, { x: -0.28, y: 0.2, z: -0.12, sy: 0.8 }, 0.06),
  ]);
}

/** 풀 한 다발: 휘어진 잎 5장, 뿌리는 어둡고 끝은 밝게 */
export function grassTuft(): THREE.BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];
  const base = new THREE.Color(0x2c4a1a);
  const tip = new THREE.Color(0x9cc860);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + i;
    const h = 0.28 + ((i * 37) % 10) * 0.018;
    const w = 0.035;
    const lean = 0.08 + (i % 3) * 0.03;
    const cx = Math.cos(a);
    const cz = Math.sin(a);
    const px = -cz * w;
    const pz = cx * w;
    const bx = cx * 0.04;
    const bz = cz * 0.04;
    const mx = bx + cx * lean * 0.5;
    const mz = bz + cz * lean * 0.5;
    const tx = bx + cx * lean * 1.4;
    const tz = bz + cz * lean * 1.4;
    const quad = [
      [bx - px, 0, bz - pz, 0], [bx + px, 0, bz + pz, 0], [mx + px * 0.6, h * 0.55, mz + pz * 0.6, 0.55],
      [bx - px, 0, bz - pz, 0], [mx + px * 0.6, h * 0.55, mz + pz * 0.6, 0.55], [mx - px * 0.6, h * 0.55, mz - pz * 0.6, 0.55],
      [mx - px * 0.6, h * 0.55, mz - pz * 0.6, 0.55], [mx + px * 0.6, h * 0.55, mz + pz * 0.6, 0.55], [tx, h, tz, 1],
    ];
    for (const [x, y, z, k] of quad) {
      pos.push(x, y, z);
      col.push(base.r + (tip.r - base.r) * k, base.g + (tip.g - base.g) * k, base.b + (tip.b - base.b) * k);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  // 풀은 위에서 빛을 받는 느낌이 자연스러우므로 법선을 위로 기울임
  const n = g.getAttribute('normal') as THREE.BufferAttribute;
  for (let i = 0; i < n.count; i++) n.setXYZ(i, n.getX(i) * 0.3, 1, n.getZ(i) * 0.3);
  return g;
}

export function rock(): THREE.BufferGeometry {
  const g = part(new THREE.DodecahedronGeometry(0.5, 1), [0x5a564e, 0x9a958a], { y: 0.22, sy: 0.7 }, 0.08);
  return merge([moss(g, 0x5a7a3a, 1.4), moss(part(new THREE.DodecahedronGeometry(0.26, 0), [0x5a564e, 0x8a857a], { x: 0.42, y: 0.1, z: 0.15 }, 0.04), 0x5a7a3a, 1.2)]);
}

export function log(): THREE.BufferGeometry {
  const bark: [number, number] = [0x3a2716, 0x6a4a2e];
  return merge([
    moss(part(cyl(0.2, 0.22, 1.5, 9), bark, { y: 0.2, rz: Math.PI / 2 }), 0x5a7a3a, 1.0),
    part(cyl(0.17, 0.17, 0.02, 9), 0xb08a5a, { x: 0.76, y: 0.2, rz: Math.PI / 2 }),
    part(cyl(0.19, 0.19, 0.02, 9), 0xb08a5a, { x: -0.76, y: 0.2, rz: Math.PI / 2 }),
  ]);
}

export function stump(): THREE.BufferGeometry {
  return merge([
    part(cyl(0.26, 0.34, 0.4, 9), [0x3a2716, 0x6a4a2e], { y: 0.2 }),
    part(cyl(0.25, 0.25, 0.02, 9), 0xc09a68, { y: 0.41 }),
    part(cone(0.42, 0.2, 9), 0x3a2716, { y: 0.06 }),
  ]);
}

export function mushrooms(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const spots = [[0, 0, 1], [0.18, 0.08, 0.7], [-0.12, 0.14, 0.55]];
  for (const [x, z, k] of spots) {
    parts.push(part(cyl(0.035 * k, 0.045 * k, 0.18 * k, 6), 0xeee6d0, { x, y: 0.09 * k, z }));
    parts.push(part(new THREE.SphereGeometry(0.11 * k, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), [0xa01c14, 0xe8483a], { x, y: 0.17 * k, z, sy: 0.8 }));
  }
  return merge(parts);
}

// ----------------------------------------------------------------- 마을
export function barrel(): THREE.BufferGeometry {
  const prof: THREE.Vector2[] = [];
  for (let i = 0; i <= 8; i++) {
    const t = i / 8;
    prof.push(new THREE.Vector2(0.27 + Math.sin(t * Math.PI) * 0.06, t * 0.7));
  }
  const body = new THREE.LatheGeometry(prof, 12);
  return merge([
    part(body, [0x6a4426, 0x9a6a3e]),
    part(new THREE.TorusGeometry(0.315, 0.018, 4, 14), 0x2a2a2e, { y: 0.17, rx: Math.PI / 2 }),
    part(new THREE.TorusGeometry(0.315, 0.018, 4, 14), 0x2a2a2e, { y: 0.53, rx: Math.PI / 2 }),
    part(cyl(0.27, 0.27, 0.02, 12), 0x5a3a20, { y: 0.69 }),
  ]);
}

export function crate(): THREE.BufferGeometry {
  const wood = 0x8a6038;
  const dark = 0x4a3018;
  const parts = [part(box(0.62, 0.62, 0.62), [0x7a5430, 0xa07448], { y: 0.31 })];
  for (const y of [0.03, 0.59]) {
    parts.push(part(box(0.66, 0.07, 0.07), dark, { y, z: 0.3 }));
    parts.push(part(box(0.66, 0.07, 0.07), dark, { y, z: -0.3 }));
    parts.push(part(box(0.07, 0.07, 0.66), dark, { y, x: 0.3 }));
    parts.push(part(box(0.07, 0.07, 0.66), dark, { y, x: -0.3 }));
  }
  parts.push(part(box(0.06, 0.8, 0.02), wood, { y: 0.31, z: 0.32, rz: 0.78 }));
  return merge(parts);
}

export function lampPost(): THREE.BufferGeometry {
  const iron = 0x26262c;
  return merge([
    part(cyl(0.16, 0.2, 0.18, 8), 0x5a5a60, { y: 0.09 }),
    part(cyl(0.05, 0.06, 2.3, 6), iron, { y: 1.2 }),
    part(box(0.42, 0.05, 0.05), iron, { y: 2.25, x: 0.18 }),
    part(cone(0.18, 0.16, 4), iron, { y: 2.32, x: 0.36, ry: Math.PI / 4 }),
    part(box(0.03, 0.34, 0.03), iron, { y: 2.06, x: 0.36 + 0.12 }),
    part(box(0.03, 0.34, 0.03), iron, { y: 2.06, x: 0.36 - 0.12 }),
  ]);
}

/** 가로등 유리(발광 재질로 따로 그림) */
export function lampGlass(): THREE.BufferGeometry {
  return merge([part(box(0.2, 0.28, 0.2), 0xffffff, { y: 2.06, x: 0.36 })]);
}

export function stall(): THREE.BufferGeometry {
  const wood: [number, number] = [0x5a3a20, 0x8a6038];
  const parts = [
    part(box(1.8, 0.7, 0.7), wood, { y: 0.35 }),
    part(box(1.9, 0.06, 0.8), 0x9a7048, { y: 0.72 }),
  ];
  for (const [x, z] of [[-0.88, -0.35], [0.88, -0.35], [-0.88, 0.35], [0.88, 0.35]]) parts.push(part(box(0.08, 1.9, 0.08), 0x5a3a20, { x, y: 0.95, z }));
  // 줄무늬 차양
  for (let i = 0; i < 6; i++) parts.push(part(box(0.34, 0.05, 1.15), i % 2 ? 0xe8e0d0 : 0xc0302a, { x: -0.85 + i * 0.34, y: 1.95, z: 0.12, rx: 0.32 }));
  // 진열품: 과일/병/천
  const goods = [0xe84a3a, 0xf0c040, 0x7ac040, 0xe08a30, 0x9a4ac0];
  for (let i = 0; i < 9; i++) parts.push(part(new THREE.SphereGeometry(0.07, 6, 5), goods[i % 5], { x: -0.7 + i * 0.17, y: 0.81, z: 0.15 + (i % 2) * 0.12 }));
  parts.push(part(cyl(0.05, 0.06, 0.2, 6), 0x3a7ac0, { x: 0.6, y: 0.85, z: -0.15 }));
  parts.push(part(cyl(0.05, 0.06, 0.24, 6), 0x40a060, { x: 0.45, y: 0.87, z: -0.15 }));
  parts.push(part(box(0.4, 0.08, 0.3), 0x6a4ab0, { x: -0.5, y: 0.79, z: -0.15 }));
  return merge(parts);
}

export function well(): THREE.BufferGeometry {
  const stone: [number, number] = [0x6a665e, 0xa8a296];
  const parts = [part(cyl(0.62, 0.68, 0.7, 14), stone, { y: 0.35 }, 0.02), part(cyl(0.5, 0.5, 0.02, 14), 0x1a3040, { y: 0.6 })];
  for (const x of [-0.58, 0.58]) parts.push(part(box(0.1, 1.5, 0.1), 0x5a3a20, { x, y: 1.1 }));
  parts.push(part(cone(0.95, 0.6, 4), [0x8a3a2a, 0xb0503a], { y: 2.05, ry: Math.PI / 4, sz: 0.75 }));
  parts.push(part(cyl(0.04, 0.04, 1.2, 6), 0x4a3018, { y: 1.55, rz: Math.PI / 2 }));
  parts.push(part(cyl(0.1, 0.08, 0.16, 8), 0x7a5430, { y: 1.2 }));
  return merge(parts);
}

export function bannerPole(): THREE.BufferGeometry {
  return merge([part(cyl(0.04, 0.05, 2.8, 6), 0x4a3018, { y: 1.4 }), part(new THREE.SphereGeometry(0.07, 8, 6), 0xd8b040, { y: 2.85 })]);
}

/** 깃발 천: 위쪽 기준으로 아래로 늘어짐. 바람 재질로 흔들린다 */
export function bannerCloth(color: number): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(0.6, 1.1, 4, 6);
  return merge([part(g, [new THREE.Color(color).multiplyScalar(0.6).getHex(), color], { x: 0.33, y: 2.1 }), part(box(0.62, 0.05, 0.03), 0xd8b040, { x: 0.33, y: 2.66 })]);
}

export function signpost(): THREE.BufferGeometry {
  return merge([
    part(cyl(0.05, 0.06, 1.5, 6), 0x5a3a20, { y: 0.75 }),
    part(box(0.75, 0.2, 0.05), [0x7a5430, 0xa07448], { x: 0.25, y: 1.3, ry: 0.2 }),
    part(box(0.65, 0.18, 0.05), [0x7a5430, 0xa07448], { x: -0.2, y: 1.02, ry: -0.5 }),
  ]);
}

export function hay(): THREE.BufferGeometry {
  return merge([part(cyl(0.38, 0.38, 0.6, 12), [0xa08a40, 0xe0c870], { y: 0.38, rz: Math.PI / 2 }, 0.015)]);
}

// ----------------------------------------------------------------- 던전
export function pillar(): THREE.BufferGeometry {
  const st: [number, number] = [0x34303c, 0x6a6474];
  return merge([
    part(box(0.95, 0.25, 0.95), 0x403a48, { y: 0.12 }),
    part(cyl(0.34, 0.38, 2.6, 10), st, { y: 1.55 }, 0.015),
    part(box(0.9, 0.25, 0.9), 0x4a4454, { y: 2.95 }),
  ]);
}

export function brokenPillar(): THREE.BufferGeometry {
  return merge([
    part(box(0.95, 0.25, 0.95), 0x403a48, { y: 0.12 }),
    part(cyl(0.34, 0.38, 1.1, 10), [0x34303c, 0x6a6474], { y: 0.8 }, 0.04),
    part(new THREE.DodecahedronGeometry(0.3, 0), 0x5a5464, { x: 0.6, y: 0.2, z: 0.3 }),
  ]);
}

export function brazier(): THREE.BufferGeometry {
  const iron = 0x2a2830;
  const parts = [part(new THREE.SphereGeometry(0.42, 12, 6, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), iron, { y: 1.05, rx: 0 }), part(cyl(0.3, 0.3, 0.06, 12), 0xff7020, { y: 0.98 })];
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    parts.push(part(box(0.06, 1.0, 0.06), iron, { x: Math.cos(a) * 0.25, y: 0.5, z: Math.sin(a) * 0.25, rz: Math.cos(a) * 0.25, rx: -Math.sin(a) * 0.25 }));
  }
  return merge(parts);
}

export function skull(): THREE.BufferGeometry {
  const bone = 0xe0d8c4;
  return merge([
    part(new THREE.SphereGeometry(0.1, 10, 8), bone, { y: 0.1 }),
    part(box(0.12, 0.06, 0.08), bone, { y: 0.04, z: 0.04 }),
    part(new THREE.SphereGeometry(0.025, 6, 4), 0x101010, { x: -0.035, y: 0.11, z: 0.085 }),
    part(new THREE.SphereGeometry(0.025, 6, 4), 0x101010, { x: 0.035, y: 0.11, z: 0.085 }),
  ]);
}

export function rubble(): THREE.BufferGeometry {
  const st: [number, number] = [0x34303c, 0x5a5464];
  return merge([
    part(new THREE.DodecahedronGeometry(0.25, 0), st, { y: 0.1 }),
    part(new THREE.DodecahedronGeometry(0.18, 0), st, { x: 0.3, y: 0.06, z: 0.1 }),
    part(new THREE.DodecahedronGeometry(0.14, 0), st, { x: -0.2, y: 0.05, z: 0.25 }),
    part(box(0.3, 0.1, 0.15), 0x4a4454, { x: 0.1, y: 0.05, z: -0.3, ry: 0.5 }),
  ]);
}
