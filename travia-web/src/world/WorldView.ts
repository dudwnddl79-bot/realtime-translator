import * as THREE from 'three';
import { T } from './Grid';
import type { ZoneDef } from './zones';
import { makeNoise, rr } from '../core/util';
import type { Effects } from '../fx/Effects';

export interface WorldView {
  group: THREE.Group;
  update: (dt: number, t: number) => void;
  dispose: () => void;
}

const TILE_COL: Record<number, number[]> = {
  [T.Grass]: [0x5d8a3c, 0x6a9a44, 0x527d36],
  [T.Dirt]: [0x9a7a50, 0x8a6c46, 0xa88a5c],
  [T.Stone]: [0xa29c8a, 0x928c7c, 0xb0aa96],
  [T.Floor]: [0x4a4552, 0x433e4a, 0x524c5a],
  [T.Wall]: [0x2a2630, 0x2a2630, 0x2a2630],
};

const disposables: { dispose: () => void }[] = [];
function track<T2 extends { dispose: () => void }>(x: T2): T2 {
  disposables.push(x);
  return x;
}

function instanced(geo: THREE.BufferGeometry, mat: THREE.Material, n: number): THREE.InstancedMesh {
  const m = new THREE.InstancedMesh(track(geo), track(mat), Math.max(1, n));
  m.count = n;
  return m;
}

export function buildWorld(z: ZoneDef, fx: Effects): WorldView {
  disposables.length = 0;
  const group = new THREE.Group();
  const grid = z.grid;
  const W = grid.w;
  const H = grid.h;
  const noise = makeNoise(z.dark ? 9 : 3);
  const updaters: ((dt: number, t: number) => void)[] = [];

  // ---------- 지면: 칸마다 색을 정하고 꼭짓점에서 섞는다 ----------
  const ground = new THREE.PlaneGeometry(W, H, W, H);
  ground.rotateX(-Math.PI / 2);
  ground.translate(W / 2, 0, H / 2);
  const pos = ground.getAttribute('position') as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  const acc = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const vx = Math.round(pos.getX(i));
    const vz = Math.round(pos.getZ(i));
    acc.setRGB(0, 0, 0);
    let n = 0;
    for (const [ox, oz] of [[0, 0], [-1, 0], [0, -1], [-1, -1]]) {
      const cx = vx + ox;
      const cz = vz + oz;
      if (!grid.inside(cx, cz)) continue;
      const tile = grid.tile[grid.idx(cx, cz)];
      const pal = TILE_COL[tile];
      const k = noise(cx * 0.35, cz * 0.35);
      c.setHex(pal[Math.min(2, Math.floor(k * 3))]);
      if (tile === T.Stone && (cx + cz) % 2 === 0) c.multiplyScalar(0.94);
      acc.add(c);
      n++;
    }
    if (n) acc.multiplyScalar(1 / n);
    const v = 0.92 + noise(vx * 0.9 + 50, vz * 0.9) * 0.16;
    colors[i * 3] = acc.r * v;
    colors[i * 3 + 1] = acc.g * v;
    colors[i * 3 + 2] = acc.b * v;
  }
  ground.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const groundMesh = new THREE.Mesh(track(ground), track(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0 })));
  groundMesh.name = 'ground';
  group.add(groundMesh);

  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3();
  const p = new THREE.Vector3();
  const e = new THREE.Euler();

  // ---------- 나무 ----------
  if (z.trees.length) {
    const trunk = instanced(new THREE.CylinderGeometry(0.11, 0.17, 0.9, 6).translate(0, 0.45, 0), new THREE.MeshStandardMaterial({ color: 0x6a4a2e, flatShading: true }), z.trees.length);
    const coniferG = new THREE.ConeGeometry(0.72, 1.7, 7).translate(0, 1.55, 0);
    const roundG = new THREE.IcosahedronGeometry(0.8, 0).translate(0, 1.45, 0);
    const leafMat = new THREE.MeshStandardMaterial({ color: 0xffffff, flatShading: true, roughness: 0.9 });
    const con = instanced(coniferG, leafMat, z.trees.filter((t) => t.kind === 0).length);
    const rnd = instanced(roundG, leafMat.clone(), z.trees.filter((t) => t.kind === 1).length);
    let ci = 0;
    let ri = 0;
    z.trees.forEach((t, i) => {
      q.setFromEuler(e.set(0, rr(0, Math.PI * 2), 0));
      s.setScalar(t.s);
      m4.compose(p.set(t.x, 0, t.z), q, s);
      trunk.setMatrixAt(i, m4);
      const hue = t.kind === 0 ? 0.33 : 0.27;
      c.setHSL(hue + rr(-0.03, 0.03), 0.45 + rr(-0.1, 0.1), 0.28 + rr(-0.05, 0.06));
      if (t.kind === 0) {
        con.setMatrixAt(ci, m4);
        con.setColorAt(ci++, c);
      } else {
        rnd.setMatrixAt(ri, m4);
        rnd.setColorAt(ri++, c);
      }
    });
    group.add(trunk, con, rnd);
  }

  // ---------- 바위 ----------
  if (z.rocks.length) {
    const rk = instanced(new THREE.DodecahedronGeometry(0.45, 0).translate(0, 0.25, 0), new THREE.MeshStandardMaterial({ color: 0xffffff, flatShading: true, roughness: 0.95 }), z.rocks.length);
    z.rocks.forEach((r, i) => {
      q.setFromEuler(e.set(rr(0, 1), rr(0, 6), rr(0, 1)));
      m4.compose(p.set(r.x, 0, r.z), q, s.set(r.s, r.s * 0.8, r.s));
      rk.setMatrixAt(i, m4);
      rk.setColorAt(i, c.setHSL(0.08, 0.05, 0.42 + rr(-0.06, 0.06)));
    });
    group.add(rk);
  }

  // ---------- 풀/꽃 ----------
  if (z.grass.length) {
    const gr = instanced(new THREE.ConeGeometry(0.05, 0.28, 3).translate(0, 0.14, 0), new THREE.MeshStandardMaterial({ color: 0xffffff, flatShading: true }), z.grass.length);
    z.grass.forEach((t, i) => {
      q.setFromEuler(e.set(rr(-0.3, 0.3), rr(0, 6), rr(-0.3, 0.3)));
      m4.compose(p.set(t.x, 0, t.z), q, s.setScalar(t.s));
      gr.setMatrixAt(i, m4);
      gr.setColorAt(i, c.setHSL(0.27 + rr(-0.03, 0.04), 0.5, 0.32 + rr(-0.05, 0.08)));
    });
    group.add(gr);
  }
  if (z.flowers.length) {
    const fl = instanced(new THREE.IcosahedronGeometry(0.07, 0).translate(0, 0.14, 0), new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0x222222 }), z.flowers.length);
    z.flowers.forEach((f, i) => {
      m4.compose(p.set(f.x, 0, f.z), q.identity(), s.setScalar(1));
      fl.setMatrixAt(i, m4);
      fl.setColorAt(i, c.setHex(f.c));
    });
    group.add(fl);
  }

  // ---------- 울타리 ----------
  if (z.fences.length) {
    const wood = new THREE.MeshStandardMaterial({ color: 0x8a6440, flatShading: true });
    const post = instanced(new THREE.BoxGeometry(0.14, 0.8, 0.14).translate(0, 0.4, 0), wood, z.fences.length);
    const rail = instanced(new THREE.BoxGeometry(1, 0.09, 0.06), wood.clone(), z.fences.length * 2);
    z.fences.forEach((f, i) => {
      m4.compose(p.set(f.x + 0.5, 0, f.z + 0.5), q.identity(), s.setScalar(1));
      post.setMatrixAt(i, m4);
      q.setFromEuler(e.set(0, f.horiz ? 0 : Math.PI / 2, 0));
      for (let k = 0; k < 2; k++) {
        m4.compose(p.set(f.x + 0.5, 0.3 + k * 0.28, f.z + 0.5), q, s.setScalar(1));
        rail.setMatrixAt(i * 2 + k, m4);
      }
    });
    group.add(post, rail);
  }

  // ---------- 집 ----------
  for (const h of z.houses) {
    const hg = new THREE.Group();
    hg.position.set(h.x + h.w / 2, 0, h.z + h.d / 2);
    const wall = new THREE.Mesh(track(new THREE.BoxGeometry(h.w - 0.15, 1.7, h.d - 0.15)), track(new THREE.MeshStandardMaterial({ color: 0xe8dcc0, flatShading: true })));
    wall.position.y = 0.85;
    const beam = track(new THREE.MeshStandardMaterial({ color: 0x6a4a2e }));
    for (const sx of [-1, 1]) {
      const b = new THREE.Mesh(track(new THREE.BoxGeometry(0.12, 1.7, 0.12)), beam);
      b.position.set(sx * (h.w / 2 - 0.1), 0.85, h.d / 2 - 0.1);
      hg.add(b);
    }
    const roof = new THREE.Mesh(track(new THREE.ConeGeometry(Math.max(h.w, h.d) * 0.78, 1.4, 4)), track(new THREE.MeshStandardMaterial({ color: h.roof, flatShading: true })));
    roof.rotation.y = Math.PI / 4;
    roof.scale.set(h.w / Math.max(h.w, h.d), 1, h.d / Math.max(h.w, h.d));
    roof.position.y = 2.4;
    const door = new THREE.Mesh(track(new THREE.BoxGeometry(0.6, 1.0, 0.05)), beam);
    door.position.set(0, 0.5, h.d / 2 - 0.05);
    const winMat = track(new THREE.MeshStandardMaterial({ color: 0xffe08a, emissive: 0xffb040, emissiveIntensity: 0.8 }));
    for (const sx of [-1, 1]) {
      const w = new THREE.Mesh(track(new THREE.BoxGeometry(0.4, 0.35, 0.05)), winMat);
      w.position.set(sx * (h.w / 4 + 0.15), 1.1, h.d / 2 - 0.05);
      hg.add(w);
    }
    hg.add(wall, roof, door);
    group.add(hg);
  }

  // ---------- 분수 ----------
  if (z.fountain) {
    const fg = new THREE.Group();
    fg.position.set(z.fountain.x, 0, z.fountain.z);
    const stone = track(new THREE.MeshStandardMaterial({ color: 0xbab4a4, flatShading: true }));
    const basin = new THREE.Mesh(track(new THREE.CylinderGeometry(1.15, 1.25, 0.45, 14)), stone);
    basin.position.y = 0.22;
    const water = new THREE.Mesh(track(new THREE.CylinderGeometry(1.0, 1.0, 0.05, 14)), track(new THREE.MeshStandardMaterial({ color: 0x4aa8e8, emissive: 0x1a5a9a, roughness: 0.1, metalness: 0.2 })));
    water.position.y = 0.42;
    const pillar = new THREE.Mesh(track(new THREE.CylinderGeometry(0.16, 0.22, 1.1, 8)), stone);
    pillar.position.y = 0.8;
    const top = new THREE.Mesh(track(new THREE.CylinderGeometry(0.45, 0.3, 0.15, 10)), stone);
    top.position.y = 1.35;
    fg.add(basin, water, pillar, top);
    group.add(fg);
    const fc = new THREE.Color();
    updaters.push(() => {
      for (let i = 0; i < 2; i++) {
        const a = Math.random() * Math.PI * 2;
        fc.setHex(Math.random() < 0.5 ? 0x9fd8ff : 0xe0f4ff);
        fx.particles.emit({ x: z.fountain!.x, y: 1.45, z: z.fountain!.z, vx: Math.cos(a) * 1.0, vy: 2.5, vz: Math.sin(a) * 1.0, life: 0.75, size: 0.1, color: fc, grav: 7, drag: 0.3 });
      }
    });
  }

  // ---------- 던전 벽 ----------
  if (z.walls.length) {
    const wm = instanced(new THREE.BoxGeometry(1, 1.15, 1).translate(0, 0.575, 0), new THREE.MeshStandardMaterial({ color: 0xffffff, flatShading: true, roughness: 0.95 }), z.walls.length);
    z.walls.forEach((w, i) => {
      const hh = 0.9 + noise(w.x * 0.5, w.z * 0.5) * 0.35;
      m4.compose(p.set(w.x + 0.5, 0, w.z + 0.5), q.identity(), s.set(1, hh, 1));
      wm.setMatrixAt(i, m4);
      wm.setColorAt(i, c.setHSL(0.72, 0.08, 0.2 + rr(-0.03, 0.04)));
    });
    group.add(wm);
    // 바닥 균열/뼈 조각 장식
    const bones = z.grid;
    const deco: { x: number; z: number }[] = [];
    for (let i = 0; i < 160; i++) {
      const x = rr(1, W - 1);
      const zz = rr(1, H - 1);
      if (bones.canWalkWorld(x, zz)) deco.push({ x, z: zz });
    }
    const dm = instanced(new THREE.BoxGeometry(0.22, 0.05, 0.06), new THREE.MeshStandardMaterial({ color: 0xd8d0c0 }), deco.length);
    deco.forEach((d, i) => {
      q.setFromEuler(e.set(0, rr(0, 6), 0));
      m4.compose(p.set(d.x, 0.03, d.z), q, s.setScalar(rr(0.6, 1.4)));
      dm.setMatrixAt(i, m4);
    });
    group.add(dm);
  }

  // ---------- 횃불 (조명 수는 존마다 고정) ----------
  const torchLights: THREE.PointLight[] = [];
  for (const tc of z.torches) {
    // 벽 칸에서 가장 가까운 바닥 방향으로 살짝 내민다
    let ox = 0;
    let oz = 0;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (grid.canWalk(tc.x + dx, tc.z + dz)) { ox = dx; oz = dz; break; }
    const tx = tc.x + 0.5 + ox * 0.55;
    const tz = tc.z + 0.5 + oz * 0.55;
    const stick = new THREE.Mesh(track(new THREE.CylinderGeometry(0.05, 0.05, 0.5, 5)), track(new THREE.MeshStandardMaterial({ color: 0x4a3420 })));
    stick.position.set(tx, 1.2, tz);
    const flame = new THREE.Mesh(track(new THREE.ConeGeometry(0.11, 0.3, 6)), track(new THREE.MeshBasicMaterial({ color: 0xffb040 })));
    flame.position.set(tx, 1.55, tz);
    group.add(stick, flame);
    const L = new THREE.PointLight(0xff9a40, 9, 8, 1.4);
    L.position.set(tx, 1.8, tz);
    group.add(L);
    torchLights.push(L);
    const seed = Math.random() * 10;
    const fc = new THREE.Color();
    updaters.push((_dt, t) => {
      const fl = 0.85 + Math.sin(t * 13 + seed) * 0.08 + Math.sin(t * 29 + seed * 2) * 0.07;
      L.intensity = 9 * fl;
      flame.scale.set(1, fl * 1.1, 1);
      if (Math.random() < 0.15) {
        fc.setHex(Math.random() < 0.5 ? 0xffa030 : 0xffe080);
        fx.particles.emit({ x: tx + rr(-0.05, 0.05), y: 1.65, z: tz + rr(-0.05, 0.05), vx: rr(-0.2, 0.2), vy: rr(0.6, 1.2), vz: rr(-0.2, 0.2), life: rr(0.4, 0.8), size: rr(0.06, 0.12), color: fc, grav: -0.5 });
      }
    });
  }

  // ---------- 포탈 ----------
  for (const pt of z.portals) {
    const pg = new THREE.Group();
    pg.position.set(pt.x, 0, pt.z);
    const ringM = new THREE.Mesh(track(new THREE.TorusGeometry(1.0, 0.09, 8, 32)), track(new THREE.MeshStandardMaterial({ color: 0xb080ff, emissive: 0x8040ff, emissiveIntensity: 2 })));
    ringM.rotation.x = -Math.PI / 2;
    ringM.position.y = 0.06;
    const discMat = track(new THREE.MeshBasicMaterial({ color: 0x9a60ff, transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false }));
    const disc = new THREE.Mesh(track(new THREE.CircleGeometry(0.95, 32)), discMat);
    disc.rotation.x = -Math.PI / 2;
    disc.position.y = 0.05;
    const stones = track(new THREE.MeshStandardMaterial({ color: 0x5a5468, flatShading: true }));
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const st = new THREE.Mesh(track(new THREE.BoxGeometry(0.25, 0.9 + (i % 2) * 0.4, 0.25)), stones);
      st.position.set(Math.cos(a) * 1.35, 0.45, Math.sin(a) * 1.35);
      st.rotation.y = -a;
      pg.add(st);
    }
    pg.add(ringM, disc);
    group.add(pg);
    const pc = new THREE.Color();
    updaters.push((_dt, t) => {
      discMat.opacity = 0.3 + Math.sin(t * 3) * 0.1;
      ringM.rotation.z = t * 0.8;
      for (let i = 0; i < 2; i++) {
        const a = t * 2 + i * Math.PI + Math.random() * 0.5;
        pc.setHex(Math.random() < 0.6 ? 0xb080ff : 0xffffff);
        fx.particles.emit({ x: pt.x + Math.cos(a) * 0.9, y: 0.1, z: pt.z + Math.sin(a) * 0.9, vx: -Math.cos(a) * 0.4, vy: rr(1.2, 2.4), vz: -Math.sin(a) * 0.4, life: rr(0.6, 1.0), size: rr(0.1, 0.2), color: pc, grav: 0, drag: 0.5 });
      }
    });
  }

  return {
    group,
    update: (dt, t) => {
      for (const u of updaters) u(dt, t);
    },
    dispose: () => {
      for (const d of disposables) d.dispose();
      disposables.length = 0;
    },
  };
}
