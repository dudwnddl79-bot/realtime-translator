import * as THREE from 'three';
import { T } from './Grid';
import type { PropKind, ZoneDef } from './zones';
import { makeNoise, rr } from '../core/util';
import type { Effects } from '../fx/Effects';
import { makeCircleTexture } from '../fx/Effects';
import { applyWind, makeGroundMaterial, makeWaterMaterial } from '../gfx/materials';
import { brickTex, cobwebTex, plasterTex, roofTex, woodTex } from '../gfx/textures';
import * as P from '../gfx/props';

export interface WorldView {
  group: THREE.Group;
  update: (dt: number, t: number) => void;
  dispose: () => void;
}

const disposables: { dispose: () => void }[] = [];
function track<T2 extends { dispose: () => void }>(x: T2): T2 {
  disposables.push(x);
  return x;
}

/** 그림자를 드리우고 받는 메시 */
function shadowy<O extends THREE.Object3D>(o: O, cast = true, receive = true): O {
  o.castShadow = cast;
  o.receiveShadow = receive;
  return o;
}

function instanced(geo: THREE.BufferGeometry, mat: THREE.Material, n: number): THREE.InstancedMesh {
  const m = new THREE.InstancedMesh(track(geo), track(mat), Math.max(1, n));
  m.count = n;
  return m;
}

/**
 * 위치 기준 12×12 칸 단위로 인스턴스를 나눠 여러 InstancedMesh로 만든다.
 * InstancedMesh는 메시 전체 단위로만 화면 밖 판정(컬링)을 하므로,
 * 맵 전체를 한 덩어리로 두면 화면 밖 나무/풀까지 그림자까지 전부 그리게 된다.
 */
function chunked<I extends { x: number; z: number }>(
  parent: THREE.Object3D,
  list: I[],
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  set: (im: THREE.InstancedMesh, k: number, item: I) => void,
  cast = true,
  receive = true,
): void {
  if (!list.length) return;
  track(geo);
  track(mat);
  const CH = 12;
  const groups = new Map<string, I[]>();
  for (const it of list) {
    const key = `${Math.floor(it.x / CH)},${Math.floor(it.z / CH)}`;
    const arr = groups.get(key) ?? [];
    arr.push(it);
    groups.set(key, arr);
  }
  for (const arr of groups.values()) {
    const im = new THREE.InstancedMesh(geo, mat, arr.length);
    arr.forEach((it, k) => set(im, k, it));
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    im.computeBoundingSphere();
    im.castShadow = cast;
    im.receiveShadow = receive;
    parent.add(im);
  }
}

const vcMat = (o: THREE.MeshStandardMaterialParameters = {}): THREE.MeshStandardMaterial => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, metalness: 0, ...o });

export function buildWorld(z: ZoneDef, fx: Effects, grassDensity: number, focus: () => THREE.Vector3): WorldView {
  disposables.length = 0;
  const group = new THREE.Group();
  const grid = z.grid;
  const W = grid.w;
  const H = grid.h;
  const noise = makeNoise(z.dark ? 9 : 3);
  const updaters: ((dt: number, t: number) => void)[] = [];
  const m4 = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3();
  const p = new THREE.Vector3();
  const e = new THREE.Euler();
  const c = new THREE.Color();
  const place = (x: number, y: number, zz: number, ry: number, sc: number | THREE.Vector3): THREE.Matrix4 => {
    q.setFromEuler(e.set(0, ry, 0));
    if (typeof sc === 'number') s.setScalar(sc);
    else s.copy(sc);
    return m4.compose(p.set(x, y, zz), q, s);
  };

  // ---------- 지면: 4종 텍스처 스플랫 ----------
  const ground = new THREE.PlaneGeometry(W, H, W, H);
  ground.rotateX(-Math.PI / 2);
  ground.translate(W / 2, 0, H / 2);
  const pos = ground.getAttribute('position') as THREE.BufferAttribute;
  const splat = new Float32Array(pos.count * 4);
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const vx = Math.round(pos.getX(i));
    const vz = Math.round(pos.getZ(i));
    const w = [0, 0, 0, 0];
    let wet = 0;
    let n = 0;
    for (const [ox, oz] of [[0, 0], [-1, 0], [0, -1], [-1, -1]]) {
      const cx = vx + ox;
      const cz = vz + oz;
      if (!grid.inside(cx, cz)) continue;
      const tile = grid.tile[grid.idx(cx, cz)];
      const ch = tile === T.Grass ? 0 : tile === T.Dirt || tile === T.Water ? 1 : tile === T.Stone ? 2 : 3;
      if (tile === T.Water) wet++;
      w[ch]++;
      n++;
    }
    const k = n || 1;
    splat.set([w[0] / k, w[1] / k, w[2] / k, w[3] / k], i * 4);
    // 미세한 밝기 변화 + 물가는 젖은 듯 어둡게
    const v = (0.93 + noise(vx * 0.7 + 50, vz * 0.7) * 0.14) * (1 - (wet / k) * 0.45);
    colors.set([v, v, v], i * 3);
  }
  ground.setAttribute('aSplat', new THREE.BufferAttribute(splat, 4));
  ground.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const groundMesh = shadowy(new THREE.Mesh(track(ground), track(makeGroundMaterial(!z.dark))), false, true);
  groundMesh.name = 'ground';
  group.add(groundMesh);

  // ---------- 나무 (3종) ----------
  if (z.trees.length) {
    const geos = [P.conifer(), P.broadleafTree(1), P.broadleafTree(2)];
    geos.forEach((geo, kind) => {
      const list = z.trees.filter((t) => t.kind === kind);
      if (!list.length) return;
      chunked(group, list, geo, applyWind(vcMat({ roughness: 0.9 }), 0.03, 1.0, 1.6, true), (im, k, t) => {
        im.setMatrixAt(k, place(t.x, 0, t.z, rr(0, Math.PI * 2), t.s));
        c.setHSL(kind === 0 ? 0.36 : 0.25 + rr(-0.03, 0.05), rr(0.15, 0.35), rr(0.82, 1));
        im.setColorAt(k, c);
      });
    });
  }

  // ---------- 바위 ----------
  chunked(group, z.rocks, P.rock(), vcMat({ roughness: 0.95 }), (im, k, r) => {
    im.setMatrixAt(k, place(r.x, 0, r.z, rr(0, 6), r.s));
    im.setColorAt(k, c.setScalar(rr(0.85, 1.05)));
  });

  // ---------- 풀 (그래픽 품질에 따라 밀도 조절) ----------
  const grass = z.grass.filter((g) => g.r < grassDensity);
  chunked(group, grass, P.grassTuft(), applyWind(vcMat({ side: THREE.DoubleSide, roughness: 1 }), 1.6, 0.0, 2.2), (im, k, t) => {
    im.setMatrixAt(k, place(t.x, 0, t.z, t.r * 6.28, t.s));
    c.setHSL(0.25 + rr(-0.03, 0.04), rr(0.6, 0.9), rr(0.85, 1.05));
    im.setColorAt(k, c);
  }, false, true);
  if (z.flowers.length) {
    const head = instanced(new THREE.IcosahedronGeometry(0.075, 0).translate(0, 0.2, 0), new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0x181818 }), z.flowers.length);
    const stem = instanced(new THREE.CylinderGeometry(0.008, 0.01, 0.2, 3).translate(0, 0.1, 0), new THREE.MeshStandardMaterial({ color: 0x3a6a2a }), z.flowers.length);
    z.flowers.forEach((f, i) => {
      head.setMatrixAt(i, place(f.x, 0, f.z, 0, 1));
      stem.setMatrixAt(i, m4);
      head.setColorAt(i, c.setHex(f.c));
    });
    group.add(head, stem);
  }

  // ---------- 울타리 ----------
  if (z.fences.length) {
    const wood = new THREE.MeshStandardMaterial({ color: 0xa07850, map: woodTex(), roughness: 0.9 });
    const post = shadowy(instanced(new THREE.BoxGeometry(0.15, 0.9, 0.15).translate(0, 0.45, 0), wood, z.fences.length));
    const cap = shadowy(instanced(new THREE.ConeGeometry(0.12, 0.14, 4).translate(0, 0.97, 0), wood, z.fences.length));
    const rail = shadowy(instanced(new THREE.BoxGeometry(1, 0.1, 0.06), wood, z.fences.length * 2));
    z.fences.forEach((f, i) => {
      post.setMatrixAt(i, place(f.x + 0.5, 0, f.z + 0.5, Math.PI / 4, 1));
      cap.setMatrixAt(i, m4);
      for (let k = 0; k < 2; k++) rail.setMatrixAt(i * 2 + k, place(f.x + 0.5, 0.32 + k * 0.3, f.z + 0.5, f.horiz ? 0 : Math.PI / 2, 1));
    });
    group.add(post, cap, rail);
  }

  // ---------- 집 (회벽 + 목재 골조 + 기와) ----------
  const plaster = track(new THREE.MeshStandardMaterial({ map: plasterTex(), roughness: 0.95 }));
  const beam = track(new THREE.MeshStandardMaterial({ color: 0x6a4a2e, map: woodTex(), roughness: 0.85 }));
  const stoneBase = track(new THREE.MeshStandardMaterial({ color: 0x8a857a, roughness: 0.95 }));
  const winMat = track(new THREE.MeshStandardMaterial({ color: 0xffd890, emissive: 0xffa040, emissiveIntensity: 1.6 }));
  for (const h of z.houses) {
    const hg = new THREE.Group();
    hg.position.set(h.x + h.w / 2, 0, h.z + h.d / 2);
    const ww = h.w - 0.15;
    const dd = h.d - 0.15;
    const wall = shadowy(new THREE.Mesh(track(new THREE.BoxGeometry(ww, 1.8, dd)), plaster));
    wall.position.y = 0.9;
    const base = shadowy(new THREE.Mesh(track(new THREE.BoxGeometry(ww + 0.12, 0.3, dd + 0.12)), stoneBase));
    base.position.y = 0.15;
    hg.add(wall, base);
    // 골조: 모서리 기둥 + 가로 보
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
      const b = shadowy(new THREE.Mesh(track(new THREE.BoxGeometry(0.14, 1.85, 0.14)), beam));
      b.position.set((sx * ww) / 2, 0.92, (sz * dd) / 2);
      hg.add(b);
    }
    for (const sz of [-1, 1]) {
      const b = new THREE.Mesh(track(new THREE.BoxGeometry(ww + 0.05, 0.12, 0.08)), beam);
      b.position.set(0, 1.25, (sz * dd) / 2);
      hg.add(b);
      const b2 = new THREE.Mesh(track(new THREE.BoxGeometry(ww + 0.05, 0.12, 0.08)), beam);
      b2.position.set(0, 1.83, (sz * dd) / 2);
      hg.add(b2);
    }
    for (const sx of [-1, 1]) {
      const b = new THREE.Mesh(track(new THREE.BoxGeometry(0.08, 0.12, dd + 0.05)), beam);
      b.position.set((sx * ww) / 2, 1.25, 0);
      hg.add(b);
    }
    // 지붕
    const rt = roofTex().clone();
    rt.repeat.set(4, 2);
    rt.needsUpdate = true;
    track(rt);
    const roofMat = track(new THREE.MeshStandardMaterial({ color: h.roof, map: rt, roughness: 0.75 }));
    const R = Math.max(h.w, h.d) * 0.8;
    const roof = shadowy(new THREE.Mesh(track(new THREE.ConeGeometry(R, 1.5, 4, 1, true)), roofMat));
    roof.rotation.y = Math.PI / 4;
    roof.scale.set(h.w / Math.max(h.w, h.d), 1, h.d / Math.max(h.w, h.d));
    roof.position.y = 2.55;
    hg.add(roof);
    // 문 + 창문(발광) + 창틀
    const door = new THREE.Mesh(track(new THREE.BoxGeometry(0.62, 1.05, 0.08)), beam);
    door.position.set(0, 0.62, dd / 2 + 0.01);
    const step = shadowy(new THREE.Mesh(track(new THREE.BoxGeometry(0.9, 0.12, 0.4)), stoneBase));
    step.position.set(0, 0.06, dd / 2 + 0.2);
    hg.add(door, step);
    for (const sx of [-1, 1]) {
      const w = new THREE.Mesh(track(new THREE.BoxGeometry(0.42, 0.38, 0.04)), winMat);
      w.position.set(sx * (ww / 4 + 0.18), 1.0, dd / 2 + 0.03);
      const fr = new THREE.Mesh(track(new THREE.BoxGeometry(0.52, 0.06, 0.08)), beam);
      fr.position.set(w.position.x, 0.78, dd / 2 + 0.05);
      const cross = new THREE.Mesh(track(new THREE.BoxGeometry(0.04, 0.38, 0.06)), beam);
      cross.position.set(w.position.x, 1.0, dd / 2 + 0.05);
      hg.add(w, fr, cross);
      const sw = new THREE.Mesh(track(new THREE.BoxGeometry(0.04, 0.36, 0.36)), winMat);
      sw.position.set((sx * ww) / 2 + sx * 0.02, 1.0, 0);
      hg.add(sw);
    }
    if (h.chimney) {
      const ch = shadowy(new THREE.Mesh(track(new THREE.BoxGeometry(0.4, 1.2, 0.4)), stoneBase));
      ch.position.set(ww * 0.25, 2.8, -dd * 0.15);
      hg.add(ch);
      const cx = hg.position.x + ww * 0.25;
      const cz = hg.position.z - dd * 0.15;
      const sc = new THREE.Color(0x2a2a2a);
      updaters.push(() => {
        if (Math.random() < 0.3) fx.particles.emit({ x: cx + rr(-0.08, 0.08), y: 3.45, z: cz + rr(-0.08, 0.08), vx: rr(0.1, 0.35), vy: rr(0.6, 1.0), vz: rr(-0.1, 0.2), life: rr(1.6, 2.6), size: rr(0.25, 0.4), sizeEnd: 0.9, color: sc, grav: 0, drag: 0.3 });
      });
    }
    group.add(hg);
  }

  // ---------- 분수 ----------
  if (z.fountain) {
    const fg = new THREE.Group();
    fg.position.set(z.fountain.x, 0, z.fountain.z);
    const stone = track(new THREE.MeshStandardMaterial({ color: 0xc8c2b0, roughness: 0.8 }));
    const basin = shadowy(new THREE.Mesh(track(new THREE.CylinderGeometry(1.15, 1.25, 0.5, 20)), stone));
    basin.position.y = 0.25;
    const rim = shadowy(new THREE.Mesh(track(new THREE.TorusGeometry(1.15, 0.09, 6, 24)), stone));
    rim.rotation.x = Math.PI / 2;
    rim.position.y = 0.5;
    const water = new THREE.Mesh(track(new THREE.CircleGeometry(1.05, 24)), track(makeWaterMaterial()));
    water.rotation.x = -Math.PI / 2;
    water.position.y = 0.44;
    const pillar = shadowy(new THREE.Mesh(track(new THREE.CylinderGeometry(0.14, 0.24, 1.1, 10)), stone));
    pillar.position.y = 0.85;
    const top = shadowy(new THREE.Mesh(track(new THREE.CylinderGeometry(0.5, 0.25, 0.18, 14)), stone));
    top.position.y = 1.4;
    const orb = new THREE.Mesh(track(new THREE.SphereGeometry(0.14, 12, 10)), track(new THREE.MeshStandardMaterial({ color: 0xbfe8ff, emissive: 0x4aa8ff, emissiveIntensity: 1.6 })));
    orb.position.y = 1.62;
    fg.add(basin, rim, water, pillar, top, orb);
    group.add(fg);
    const fc = new THREE.Color();
    updaters.push(() => {
      for (let i = 0; i < 2; i++) {
        const a = Math.random() * Math.PI * 2;
        fc.setHex(Math.random() < 0.5 ? 0x9fd8ff : 0xe0f4ff);
        fx.particles.emit({ x: z.fountain!.x, y: 1.5, z: z.fountain!.z, vx: Math.cos(a) * 1.0, vy: 2.5, vz: Math.sin(a) * 1.0, life: 0.75, size: 0.1, color: fc, grav: 7, drag: 0.3 });
      }
    });
  }

  // ---------- 연못 ----------
  if (z.water) {
    const wd = z.water;
    const wm = new THREE.Mesh(track(new THREE.PlaneGeometry(wd.r * 2 + 1, wd.r * 2 + 1)), track(makeWaterMaterial()));
    wm.rotation.x = -Math.PI / 2;
    wm.position.set(wd.x, 0.07, wd.z);
    wm.renderOrder = 3;
    group.add(wm);
    const pad = instanced(new THREE.CircleGeometry(0.28, 10, 0.3, Math.PI * 1.8).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x4a8a3a, side: THREE.DoubleSide }), 7);
    for (let i = 0; i < 7; i++) {
      const a = rr(0, Math.PI * 2);
      const r = rr(0.6, wd.r * 0.75);
      pad.setMatrixAt(i, place(wd.x + Math.cos(a) * r, 0.09, wd.z + Math.sin(a) * r, rr(0, 6), rr(0.7, 1.2)));
    }
    group.add(pad);
    // 연못가 갈대
    const reeds: { x: number; z: number }[] = [];
    for (let i = 0; i < 26; i++) {
      const a = rr(0, Math.PI * 2);
      const r = wd.r + rr(-0.2, 0.6);
      reeds.push({ x: wd.x + Math.cos(a) * r, z: wd.z + Math.sin(a) * r });
    }
    const reed = instanced(new THREE.ConeGeometry(0.03, 0.9, 3).translate(0, 0.45, 0), applyWind(new THREE.MeshStandardMaterial({ color: 0x6a8a3a }), 0.3, 0.1), reeds.length);
    reeds.forEach((r, i) => reed.setMatrixAt(i, place(r.x, 0, r.z, 0, rr(0.7, 1.3))));
    group.add(reed);
  }

  // ---------- 소품 ----------
  const byKind = new Map<PropKind, typeof z.props>();
  for (const pr of z.props) {
    const list = byKind.get(pr.kind) ?? [];
    list.push(pr);
    byKind.set(pr.kind, list);
  }
  const geoFor: Partial<Record<PropKind, () => THREE.BufferGeometry>> = {
    bush: P.bush, log: P.log, stump: P.stump, mushrooms: P.mushrooms, barrel: P.barrel, crate: P.crate, lamp: P.lampPost,
    stall: P.stall, well: P.well, signpost: P.signpost, hay: P.hay, pillar: P.pillar, brokenPillar: P.brokenPillar,
    brazier: P.brazier, skull: P.skull, rubble: P.rubble, banner: P.bannerPole,
  };
  for (const [kind, list] of byKind) {
    const mk = geoFor[kind];
    if (!mk) continue;
    const mat = kind === 'bush' ? applyWind(vcMat(), 0.12, 0.2) : vcMat();
    const small = kind === 'skull' || kind === 'mushrooms' || kind === 'rubble';
    chunked(group, list, mk(), mat, (im, k, pr) => {
      im.setMatrixAt(k, place(pr.x, 0, pr.z, pr.rot, pr.s));
      im.setColorAt(k, c.setScalar(rr(0.88, 1.05)));
    }, !small, true);
  }
  // 가로등 유리: 따뜻하게 발광 (블룸)
  const lamps = byKind.get('lamp') ?? [];
  if (lamps.length) {
    const glass = instanced(P.lampGlass(), new THREE.MeshStandardMaterial({ color: 0xffe0a0, emissive: 0xffb050, emissiveIntensity: 2.4 }), lamps.length);
    lamps.forEach((pr, i) => glass.setMatrixAt(i, place(pr.x, 0, pr.z, pr.rot, pr.s)));
    group.add(glass);
  }
  // 깃발 천 (색별)
  const banners = byKind.get('banner') ?? [];
  const bColors = [...new Set(banners.map((b) => b.color ?? 0xc0302a))];
  for (const bc of bColors) {
    const list = banners.filter((b) => (b.color ?? 0xc0302a) === bc);
    const cloth = shadowy(instanced(P.bannerCloth(bc), applyWind(vcMat({ side: THREE.DoubleSide }), 0.22, 1.3, 2.6), list.length));
    list.forEach((pr, i) => cloth.setMatrixAt(i, place(pr.x, 0, pr.z, pr.rot, pr.s)));
    group.add(cloth);
  }
  // 화로 불꽃
  for (const br of byKind.get('brazier') ?? []) {
    const fc = new THREE.Color();
    updaters.push(() => {
      for (let i = 0; i < 2; i++) {
        fc.setHex([0xff4010, 0xff8a20, 0xffd060][Math.floor(Math.random() * 3)]);
        fx.particles.emit({ x: br.x + rr(-0.2, 0.2), y: 1.1, z: br.z + rr(-0.2, 0.2), vx: rr(-0.15, 0.15), vy: rr(1.0, 2.0), vz: rr(-0.15, 0.15), life: rr(0.35, 0.7), size: rr(0.25, 0.45), sizeEnd: 0.05, color: fc, grav: -0.5, drag: 1 });
      }
    });
  }
  // 거미줄
  const webs = byKind.get('cobweb') ?? [];
  if (webs.length) {
    const wmat = track(new THREE.MeshBasicMaterial({ map: cobwebTex(), transparent: true, depthWrite: false, side: THREE.DoubleSide, opacity: 0.8 }));
    for (const wb of webs) {
      const m = new THREE.Mesh(track(new THREE.PlaneGeometry(1.4 * wb.s, 1.4 * wb.s)), wmat);
      m.position.set(wb.x + 0.5, 1.2, wb.z + 0.5);
      m.rotation.set(0, Math.PI / 4 + wb.rot, Math.PI);
      group.add(m);
    }
  }

  // ---------- 던전 벽 (안쪽 벽은 높게, 카메라 쪽 벽은 낮게) ----------
  if (z.walls.length) {
    const bt = brickTex();
    for (const low of [false, true]) {
      const list = z.walls.filter((w) => w.low === low);
      if (!list.length) continue;
      const h = low ? 0.55 : 1.8;
      const wm = shadowy(instanced(new THREE.BoxGeometry(1, h, 1).translate(0, h / 2, 0), new THREE.MeshStandardMaterial({ map: bt, roughness: 0.92 }), list.length));
      const capM = shadowy(instanced(new THREE.BoxGeometry(1.04, 0.12, 1.04).translate(0, h + 0.06, 0), new THREE.MeshStandardMaterial({ color: 0x2a2632, roughness: 0.9 }), list.length));
      list.forEach((w, i) => {
        const hh = low ? 1 : 0.92 + noise(w.x * 0.5, w.z * 0.5) * 0.22;
        wm.setMatrixAt(i, place(w.x + 0.5, 0, w.z + 0.5, 0, new THREE.Vector3(1, hh, 1)));
        wm.setColorAt(i, c.setScalar(rr(0.75, 1.0)));
        capM.setMatrixAt(i, place(w.x + 0.5, (h * hh - h), w.z + 0.5, 0, 1));
      });
      group.add(wm, capM);
    }
  }

  // ---------- 보스방 룬 문양 ----------
  if (z.runeCircle) {
    const rc = z.runeCircle;
    const mat = track(new THREE.MeshBasicMaterial({ map: track(makeCircleTexture()), color: 0xff3a20, transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false }));
    const m = new THREE.Mesh(track(new THREE.PlaneGeometry(rc.r * 2, rc.r * 2)), mat);
    m.rotation.x = -Math.PI / 2;
    m.position.set(rc.x, 0.03, rc.z);
    group.add(m);
    updaters.push((_dt, t) => {
      m.rotation.z = t * 0.08;
      mat.opacity = 0.25 + Math.sin(t * 1.5) * 0.1;
    });
  }

  // ---------- 횃불 (조명 수는 존마다 고정) ----------
  for (const tc of z.torches) {
    let ox = 0;
    let oz = 0;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) if (grid.canWalk(tc.x + dx, tc.z + dz) || grid.tile[grid.idx(tc.x + dx, tc.z + dz)] === T.Floor) { ox = dx; oz = dz; break; }
    const tx = tc.x + 0.5 + ox * 0.6;
    const tz = tc.z + 0.5 + oz * 0.6;
    const stick = new THREE.Mesh(track(new THREE.CylinderGeometry(0.05, 0.04, 0.45, 6)), track(new THREE.MeshStandardMaterial({ color: 0x4a3420 })));
    stick.position.set(tx, 1.35, tz);
    stick.rotation.set(oz * 0.35, 0, -ox * 0.35);
    const flame = new THREE.Mesh(track(new THREE.ConeGeometry(0.1, 0.3, 6)), track(new THREE.MeshBasicMaterial({ color: 0xffc060 })));
    flame.position.set(tx, 1.68, tz);
    group.add(stick, flame);
    const L = new THREE.PointLight(0xff9a40, 10, 9, 1.4);
    L.position.set(tx, 1.9, tz);
    group.add(L);
    const seed = Math.random() * 10;
    const fc = new THREE.Color();
    updaters.push((_dt, t) => {
      const fl = 0.85 + Math.sin(t * 13 + seed) * 0.08 + Math.sin(t * 29 + seed * 2) * 0.07;
      L.intensity = 10 * fl;
      flame.scale.set(1, fl * 1.1, 1);
      if (Math.random() < 0.35) {
        fc.setHex(Math.random() < 0.5 ? 0xff7020 : 0xffd080);
        fx.particles.emit({ x: tx + rr(-0.05, 0.05), y: 1.75, z: tz + rr(-0.05, 0.05), vx: rr(-0.2, 0.2), vy: rr(0.6, 1.2), vz: rr(-0.2, 0.2), life: rr(0.3, 0.6), size: rr(0.12, 0.22), sizeEnd: 0.03, color: fc, grav: -0.5 });
      }
    });
  }

  // ---------- 포탈 ----------
  for (const pt of z.portals) {
    const pg = new THREE.Group();
    pg.position.set(pt.x, 0, pt.z);
    const ringM = new THREE.Mesh(track(new THREE.TorusGeometry(1.0, 0.09, 8, 40)), track(new THREE.MeshStandardMaterial({ color: 0xb080ff, emissive: 0x8040ff, emissiveIntensity: 2.2 })));
    ringM.rotation.x = -Math.PI / 2;
    ringM.position.y = 0.06;
    const discMat = track(new THREE.MeshBasicMaterial({ map: track(makeCircleTexture()), color: 0xa070ff, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false }));
    const disc = new THREE.Mesh(track(new THREE.CircleGeometry(0.98, 40)), discMat);
    disc.rotation.x = -Math.PI / 2;
    disc.position.y = 0.05;
    const stones = track(new THREE.MeshStandardMaterial({ color: 0x5a5468, roughness: 0.9 }));
    const rune = track(new THREE.MeshStandardMaterial({ color: 0xc0a0ff, emissive: 0x7040ff, emissiveIntensity: 1.8 }));
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2;
      const hgt = 1.0 + (i % 2) * 0.5;
      const st = shadowy(new THREE.Mesh(track(new THREE.BoxGeometry(0.28, hgt, 0.28)), stones));
      st.position.set(Math.cos(a) * 1.4, hgt / 2, Math.sin(a) * 1.4);
      st.rotation.y = -a;
      const rn = new THREE.Mesh(track(new THREE.BoxGeometry(0.05, 0.3, 0.12)), rune);
      rn.position.set(Math.cos(a) * 1.25, hgt * 0.6, Math.sin(a) * 1.25);
      rn.rotation.y = -a;
      pg.add(st, rn);
    }
    pg.add(ringM, disc);
    group.add(pg);
    const pc = new THREE.Color();
    updaters.push((_dt, t) => {
      discMat.opacity = 0.4 + Math.sin(t * 3) * 0.12;
      disc.rotation.z = -t * 0.6;
      ringM.rotation.z = t * 0.8;
      for (let i = 0; i < 2; i++) {
        const a = t * 2 + i * Math.PI + Math.random() * 0.5;
        pc.setHex(Math.random() < 0.6 ? 0xb080ff : 0xffffff);
        fx.particles.emit({ x: pt.x + Math.cos(a) * 0.9, y: 0.1, z: pt.z + Math.sin(a) * 0.9, vx: -Math.cos(a) * 0.4, vy: rr(1.2, 2.4), vz: -Math.sin(a) * 0.4, life: rr(0.6, 1.0), size: rr(0.1, 0.2), color: pc, grav: 0, drag: 0.5 });
      }
    });
  }

  // ---------- 주변 분위기 파티클: 초원은 꽃가루/반딧불, 던전은 먼지와 불씨 ----------
  const ac = new THREE.Color();
  updaters.push(() => {
    const f = focus();
    if (Math.random() < (z.dark ? 0.5 : 0.35)) {
      const x = f.x + rr(-12, 12);
      const zz = f.z + rr(-12, 12);
      if (z.dark) {
        ac.setHex(Math.random() < 0.7 ? 0x6a6080 : 0xff7a30);
        fx.particles.emit({ x, y: rr(0.2, 2.2), z: zz, vx: rr(-0.15, 0.15), vy: rr(0.05, 0.3), vz: rr(-0.15, 0.15), life: rr(2.5, 4.5), size: rr(0.05, 0.1), sizeEnd: 0.05, color: ac, grav: 0, drag: 0.1 });
      } else {
        ac.setHex(Math.random() < 0.6 ? 0xfff2a0 : 0xd8ff9a);
        fx.particles.emit({ x, y: rr(0.3, 1.8), z: zz, vx: rr(-0.25, 0.25), vy: rr(-0.05, 0.2), vz: rr(-0.25, 0.25), life: rr(2.5, 5), size: rr(0.06, 0.11), sizeEnd: 0.04, color: ac, grav: 0, drag: 0.05 });
      }
    }
  });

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
