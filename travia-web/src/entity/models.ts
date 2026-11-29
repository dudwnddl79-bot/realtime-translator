import * as THREE from 'three';
import { clamp, easeInCubic, easeOutCubic } from '../core/util';

export type ModelKind = 'warrior' | 'mage' | 'slime' | 'wolf' | 'goblin' | 'golem' | 'merchant' | 'healer';

/**
 * 계층: root(위치/방향) → body(squash, 피격 떨림) → anim(걷기 흔들림, 돌진 오프셋) → 파츠
 * 모델은 +z 방향을 바라본다.
 */
export interface Rig {
  kind: ModelKind;
  root: THREE.Group;
  body: THREE.Group;
  anim: THREE.Group;
  parts: Record<string, THREE.Object3D>;
  mats: THREE.MeshStandardMaterial[];
  baseEmissive: THREE.Color[];
  height: number;
  /** 무기 끝 (궤적/투사체 발사 위치) */
  tip: THREE.Object3D;
}

export interface AnimState {
  moving: boolean;
  walkPhase: number;
  /** 평타 진행도 0~1, 없으면 -1 */
  attack: number;
  /** 시전 진행도 0~1, 없으면 -1 */
  cast: number;
  /** 회오리 베기 등 특수 모션 진행도 */
  spin: number;
  t: number;
}

const geoCache = new Map<string, THREE.BufferGeometry>();
function geo(key: string, make: () => THREE.BufferGeometry): THREE.BufferGeometry {
  let g = geoCache.get(key);
  if (!g) {
    g = make();
    geoCache.set(key, g);
  }
  return g;
}
const box = (w: number, h: number, d: number): THREE.BufferGeometry => geo(`b${w},${h},${d}`, () => new THREE.BoxGeometry(w, h, d));
const sph = (r: number, ws = 10, hs = 8): THREE.BufferGeometry => geo(`s${r},${ws},${hs}`, () => new THREE.SphereGeometry(r, ws, hs));
const cyl = (rt: number, rb: number, h: number, s = 8): THREE.BufferGeometry => geo(`c${rt},${rb},${h},${s}`, () => new THREE.CylinderGeometry(rt, rb, h, s));
const cone = (r: number, h: number, s = 8): THREE.BufferGeometry => geo(`k${r},${h},${s}`, () => new THREE.ConeGeometry(r, h, s));

class Builder {
  mats: THREE.MeshStandardMaterial[] = [];
  mat(color: number, o: { emissive?: number; ei?: number; metal?: number; rough?: number } = {}): THREE.MeshStandardMaterial {
    const m = new THREE.MeshStandardMaterial({
      color,
      roughness: o.rough ?? 0.72,
      metalness: o.metal ?? 0.05,
      flatShading: true,
      emissive: o.emissive ?? 0x000000,
      emissiveIntensity: o.ei ?? 1,
    });
    this.mats.push(m);
    return m;
  }
  mesh(g: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0, parent?: THREE.Object3D): THREE.Mesh {
    const me = new THREE.Mesh(g, m);
    me.position.set(x, y, z);
    if (parent) parent.add(me);
    return me;
  }
  group(x = 0, y = 0, z = 0, parent?: THREE.Object3D): THREE.Group {
    const gr = new THREE.Group();
    gr.position.set(x, y, z);
    if (parent) parent.add(gr);
    return gr;
  }
}

function finish(kind: ModelKind, b: Builder, root: THREE.Group, body: THREE.Group, anim: THREE.Group, parts: Record<string, THREE.Object3D>, height: number, tip: THREE.Object3D): Rig {
  return { kind, root, body, anim, parts, mats: b.mats, baseEmissive: b.mats.map((m) => m.emissive.clone().multiplyScalar(m.emissiveIntensity)), height, tip };
}

interface HumanoidOpts {
  skin: number;
  cloth: number;
  pants: number;
  accent: number;
  robe?: boolean;
  scale?: number;
}

/** 공통 인간형 몸체 */
function humanoid(b: Builder, o: HumanoidOpts): { root: THREE.Group; body: THREE.Group; anim: THREE.Group; parts: Record<string, THREE.Object3D> } {
  const root = new THREE.Group();
  const body = b.group(0, 0, 0, root);
  const anim = b.group(0, 0, 0, body);
  const s = o.scale ?? 1;
  anim.scale.setScalar(s);
  const skin = b.mat(o.skin);
  const cloth = b.mat(o.cloth);
  const pants = b.mat(o.pants);
  const accent = b.mat(o.accent, { metal: 0.3, rough: 0.5 });
  const parts: Record<string, THREE.Object3D> = {};

  const legL = b.group(-0.11, 0.5, 0, anim);
  const legR = b.group(0.11, 0.5, 0, anim);
  b.mesh(box(0.15, 0.46, 0.17), pants, 0, -0.23, 0, legL);
  b.mesh(box(0.15, 0.46, 0.17), pants, 0, -0.23, 0, legR);
  b.mesh(box(0.17, 0.08, 0.22), accent, 0, -0.46, 0.03, legL);
  b.mesh(box(0.17, 0.08, 0.22), accent, 0, -0.46, 0.03, legR);
  if (o.robe) {
    const robe = b.mesh(cone(0.38, 0.78, 8), cloth, 0, 0.42, 0, anim);
    robe.scale.set(1, 1, 0.85);
    legL.visible = false;
    legR.visible = false;
  }
  const torso = b.group(0, 0.78, 0, anim);
  b.mesh(box(0.44, 0.5, 0.27), cloth, 0, 0, 0, torso);
  b.mesh(box(0.46, 0.07, 0.29), accent, 0, -0.22, 0, torso);
  const head = b.group(0, 0.44, 0, torso);
  b.mesh(sph(0.18, 10, 8), skin, 0, 0.0, 0, head);
  // 눈
  const eye = b.mat(0x1a1a22);
  b.mesh(box(0.04, 0.05, 0.02), eye, -0.06, 0.02, 0.165, head);
  b.mesh(box(0.04, 0.05, 0.02), eye, 0.06, 0.02, 0.165, head);

  const armL = b.group(-0.29, 0.2, 0, torso);
  const armR = b.group(0.29, 0.2, 0, torso);
  b.mesh(box(0.13, 0.44, 0.14), cloth, 0, -0.2, 0, armL);
  b.mesh(box(0.13, 0.44, 0.14), cloth, 0, -0.2, 0, armR);
  const handL = b.group(0, -0.44, 0, armL);
  const handR = b.group(0, -0.44, 0, armR);
  b.mesh(sph(0.075, 6, 5), skin, 0, 0, 0, handL);
  b.mesh(sph(0.075, 6, 5), skin, 0, 0, 0, handR);

  Object.assign(parts, { legL, legR, torso, head, armL, armR, handL, handR });
  return { root, body, anim, parts };
}

function buildWarrior(): Rig {
  const b = new Builder();
  const h = humanoid(b, { skin: 0xf0c8a0, cloth: 0x5a6a8a, pants: 0x3a3f4a, accent: 0xc0c6d0 });
  const steel = b.mat(0xd8dee8, { metal: 0.85, rough: 0.28 });
  const gold = b.mat(0xe0b040, { metal: 0.8, rough: 0.35 });
  // 투구 + 깃털
  const helm = b.mesh(sph(0.2, 10, 6), steel, 0, 0.05, 0, h.parts.head);
  helm.scale.set(1, 0.75, 1);
  b.mesh(box(0.3, 0.05, 0.05), steel, 0, 0.0, 0.17, h.parts.head);
  const plume = b.mesh(box(0.05, 0.16, 0.26), b.mat(0xc8302a), 0, 0.22, -0.03, h.parts.head);
  plume.rotation.x = -0.2;
  // 어깨 갑옷
  b.mesh(box(0.2, 0.1, 0.22), steel, -0.29, 0.25, 0, h.parts.torso);
  b.mesh(box(0.2, 0.1, 0.22), steel, 0.29, 0.25, 0, h.parts.torso);
  // 검: 손에서 앞쪽 위로 뻗음
  const sword = b.group(0, 0, 0, h.parts.handR);
  sword.rotation.x = Math.PI / 2 + 0.25;
  b.mesh(box(0.05, 0.16, 0.05), b.mat(0x5a3a22), 0, 0, 0, sword);
  b.mesh(box(0.26, 0.05, 0.07), gold, 0, 0.1, 0, sword);
  b.mesh(box(0.08, 0.86, 0.025), steel, 0, 0.55, 0, sword);
  b.mesh(cone(0.045, 0.12, 4), steel, 0, 1.04, 0, sword).rotation.y = Math.PI / 4;
  const tip = b.group(0, 1.0, 0, sword);
  // 방패
  const shield = b.group(-0.06, 0.05, 0.05, h.parts.handL);
  b.mesh(box(0.06, 0.46, 0.36), b.mat(0x2f4f8a, { metal: 0.3 }), 0, 0, 0, shield);
  b.mesh(box(0.07, 0.12, 0.12), gold, -0.01, 0, 0, shield);
  shield.rotation.y = -0.3;
  h.parts.sword = sword;
  return finish('warrior', b, h.root, h.body, h.anim, h.parts, 1.5, tip);
}

function buildMage(): Rig {
  const b = new Builder();
  const h = humanoid(b, { skin: 0xf0c8a0, cloth: 0x3d2d7a, pants: 0x2a2440, accent: 0xd9b04a, robe: true });
  const hatM = b.mat(0x2e2266);
  const brim = b.mesh(cyl(0.3, 0.3, 0.03, 12), hatM, 0, 0.12, 0, h.parts.head);
  brim.rotation.x = -0.08;
  const hat = b.mesh(cone(0.19, 0.5, 10), hatM, 0, 0.38, -0.03, h.parts.head);
  hat.rotation.x = -0.25;
  b.mesh(cyl(0.2, 0.2, 0.05, 12), b.mat(0xd9b04a, { metal: 0.6 }), 0, 0.16, 0, h.parts.head);
  // 지팡이 + 빛나는 오브
  const staff = b.group(0, 0, 0, h.parts.handR);
  b.mesh(cyl(0.028, 0.035, 1.35, 6), b.mat(0x6a4a2a), 0, 0.25, 0, staff);
  b.mesh(cyl(0.09, 0.05, 0.12, 6), b.mat(0xd9b04a, { metal: 0.7 }), 0, 0.92, 0, staff);
  const orb = b.mesh(sph(0.1, 10, 8), b.mat(0x8fe8ff, { emissive: 0x3fc8ff, ei: 2.2 }), 0, 1.04, 0, staff);
  const tip = b.group(0, 0, 0, orb);
  h.parts.staff = staff;
  h.parts.orb = orb;
  return finish('mage', b, h.root, h.body, h.anim, h.parts, 1.5, tip);
}

function buildNpc(kind: 'merchant' | 'healer'): Rig {
  const b = new Builder();
  const merchant = kind === 'merchant';
  const h = humanoid(b, {
    skin: 0xe8bc94,
    cloth: merchant ? 0x8a5a2a : 0xf2efe6,
    pants: merchant ? 0x4a3420 : 0xd8d2c0,
    accent: merchant ? 0x5a8a3a : 0xe0b040,
    robe: !merchant,
  });
  if (merchant) {
    b.mesh(cyl(0.26, 0.26, 0.04, 10), b.mat(0x4a3420), 0, 0.14, 0, h.parts.head);
    b.mesh(cyl(0.15, 0.17, 0.16, 10), b.mat(0x4a3420), 0, 0.24, 0, h.parts.head);
    const bag = b.mesh(box(0.3, 0.3, 0.18), b.mat(0x6a4a2a), 0, 0, -0.22, h.parts.torso);
    bag.rotation.z = 0.1;
  } else {
    const hood = b.mesh(sph(0.21, 10, 6), b.mat(0xf2efe6), 0, 0.04, -0.03, h.parts.head);
    hood.scale.set(1, 1, 1.05);
    b.mesh(box(0.06, 0.24, 0.02), b.mat(0xe0b040, { emissive: 0xb08020, ei: 0.6 }), 0, 0.02, 0.14, h.parts.torso);
    b.mesh(box(0.18, 0.06, 0.02), b.mat(0xe0b040, { emissive: 0xb08020, ei: 0.6 }), 0, 0.07, 0.14, h.parts.torso);
  }
  return finish(kind, b, h.root, h.body, h.anim, h.parts, 1.55, h.parts.handR);
}

function buildGoblin(tint: number): Rig {
  const b = new Builder();
  const h = humanoid(b, { skin: tint, cloth: 0x6a4a2a, pants: 0x4a3420, accent: 0x8a7a5a, scale: 0.85 });
  const skinM = b.mat(tint);
  const earL = b.mesh(cone(0.06, 0.22, 4), skinM, -0.2, 0.04, 0, h.parts.head);
  earL.rotation.z = Math.PI / 2 + 0.3;
  const earR = b.mesh(cone(0.06, 0.22, 4), skinM, 0.2, 0.04, 0, h.parts.head);
  earR.rotation.z = -Math.PI / 2 - 0.3;
  b.mesh(cone(0.04, 0.1, 4), skinM, 0, -0.01, 0.2, h.parts.head).rotation.x = Math.PI / 2;
  // 눈을 붉게 빛나게
  b.mesh(box(0.05, 0.03, 0.02), b.mat(0xff4030, { emissive: 0xff2010, ei: 1.5 }), -0.06, 0.03, 0.172, h.parts.head);
  b.mesh(box(0.05, 0.03, 0.02), b.mat(0xff4030, { emissive: 0xff2010, ei: 1.5 }), 0.06, 0.03, 0.172, h.parts.head);
  // 활
  const bow = b.group(0, 0, 0.05, h.parts.handL);
  const arc = b.mesh(new THREE.TorusGeometry(0.34, 0.025, 4, 12, Math.PI), b.mat(0x6a4a2a), 0, 0, 0, bow);
  arc.rotation.set(0, Math.PI / 2, Math.PI / 2);
  const tip = b.group(0, 0, 0.1, bow);
  b.mesh(box(0.16, 0.36, 0.1), b.mat(0x5a3a22), 0.0, 0.0, -0.2, h.parts.torso);
  h.parts.bow = bow;
  return finish('goblin', b, h.root, h.body, h.anim, h.parts, 1.25, tip);
}

function buildSlime(tint: number, s: number): Rig {
  const b = new Builder();
  const root = new THREE.Group();
  const body = b.group(0, 0, 0, root);
  const anim = b.group(0, 0, 0, body);
  anim.scale.setScalar(s);
  const c = new THREE.Color(tint);
  const blobM = b.mat(tint, { emissive: c.clone().multiplyScalar(0.25).getHex(), ei: 1, rough: 0.25, metal: 0.0 });
  const blob = b.group(0, 0, 0, anim);
  const m = b.mesh(sph(0.46, 14, 10), blobM, 0, 0.36, 0, blob);
  m.scale.set(1, 0.78, 1);
  b.mesh(sph(0.12, 6, 5), b.mat(0xffffff, { emissive: 0xffffff, ei: 0.5, rough: 0.1 }), -0.16, 0.56, 0.18, blob).scale.set(1, 0.6, 0.6);
  const eye = b.mat(0x151515, { rough: 0.2 });
  const white = b.mat(0xffffff, { rough: 0.3 });
  for (const sx of [-1, 1]) {
    b.mesh(sph(0.1, 8, 6), white, sx * 0.15, 0.44, 0.36, blob).scale.set(1, 1.2, 0.6);
    b.mesh(sph(0.055, 6, 5), eye, sx * 0.15, 0.43, 0.41, blob);
  }
  const parts: Record<string, THREE.Object3D> = { blob };
  return finish('slime', b, root, body, anim, parts, 0.75 * s, blob);
}

function buildWolf(tint: number, s: number): Rig {
  const b = new Builder();
  const root = new THREE.Group();
  const body = b.group(0, 0, 0, root);
  const anim = b.group(0, 0, 0, body);
  anim.scale.setScalar(s);
  const fur = b.mat(tint);
  const dark = b.mat(new THREE.Color(tint).multiplyScalar(0.6).getHex());
  const torso = b.group(0, 0.55, 0, anim);
  b.mesh(box(0.38, 0.34, 0.82), fur, 0, 0, 0, torso);
  b.mesh(box(0.42, 0.38, 0.3), fur, 0, 0.04, 0.26, torso);
  const head = b.group(0, 0.12, 0.48, torso);
  b.mesh(box(0.28, 0.26, 0.28), fur, 0, 0, 0, head);
  b.mesh(box(0.16, 0.13, 0.22), dark, 0, -0.05, 0.22, head);
  b.mesh(box(0.06, 0.05, 0.04), b.mat(0x111111), 0, -0.01, 0.34, head);
  const eyeM = b.mat(0xffd040, { emissive: 0xffa000, ei: 1.6 });
  b.mesh(box(0.05, 0.04, 0.02), eyeM, -0.08, 0.05, 0.14, head);
  b.mesh(box(0.05, 0.04, 0.02), eyeM, 0.08, 0.05, 0.14, head);
  b.mesh(cone(0.06, 0.14, 4), fur, -0.09, 0.18, -0.04, head);
  b.mesh(cone(0.06, 0.14, 4), fur, 0.09, 0.18, -0.04, head);
  const tail = b.group(0, 0.08, -0.42, torso);
  b.mesh(box(0.1, 0.1, 0.38), fur, 0, 0, -0.16, tail);
  tail.rotation.x = 0.5;
  const legs: THREE.Group[] = [];
  for (const [x, z] of [[-0.13, 0.28], [0.13, 0.28], [-0.13, -0.28], [0.13, -0.28]]) {
    const leg = b.group(x, 0.42, z, anim);
    b.mesh(box(0.1, 0.42, 0.11), dark, 0, -0.21, 0, leg);
    legs.push(leg);
  }
  const parts: Record<string, THREE.Object3D> = { torso, head, tail, l0: legs[0], l1: legs[1], l2: legs[2], l3: legs[3] };
  return finish('wolf', b, root, body, anim, parts, 0.9 * s, head);
}

function buildGolem(tint: number): Rig {
  const b = new Builder();
  const root = new THREE.Group();
  const body = b.group(0, 0, 0, root);
  const anim = b.group(0, 0, 0, body);
  const stone = b.mat(tint, { rough: 0.95 });
  const darkStone = b.mat(new THREE.Color(tint).multiplyScalar(0.65).getHex(), { rough: 0.95 });
  const glow = b.mat(0xffa040, { emissive: 0xff7010, ei: 2.6 });
  const torso = b.group(0, 1.55, 0, anim);
  b.mesh(box(1.25, 1.0, 0.85), stone, 0, 0, 0, torso);
  b.mesh(box(1.45, 0.36, 0.95), darkStone, 0, 0.42, 0, torso);
  const core = b.mesh(geo('ico', () => new THREE.IcosahedronGeometry(0.2, 0)), glow, 0, 0.05, 0.45, torso);
  const head = b.group(0, 0.75, 0.1, torso);
  b.mesh(box(0.55, 0.42, 0.5), stone, 0, 0, 0, head);
  b.mesh(box(0.38, 0.07, 0.04), glow, 0, 0.02, 0.26, head);
  const armL = b.group(-0.85, 0.3, 0, torso);
  const armR = b.group(0.85, 0.3, 0, torso);
  for (const arm of [armL, armR]) {
    b.mesh(box(0.42, 0.75, 0.45), darkStone, 0, -0.35, 0, arm);
    b.mesh(box(0.5, 0.55, 0.52), stone, 0, -0.95, 0.05, arm);
  }
  const legL = b.group(-0.38, 1.05, 0, anim);
  const legR = b.group(0.38, 1.05, 0, anim);
  for (const leg of [legL, legR]) b.mesh(box(0.45, 1.05, 0.5), darkStone, 0, -0.52, 0, leg);
  // 등 뒤 바위 돌기
  for (let i = 0; i < 3; i++) {
    const r = b.mesh(cone(0.16, 0.4, 4), darkStone, -0.35 + i * 0.35, 0.6, -0.35, torso);
    r.rotation.x = -0.5;
  }
  const parts: Record<string, THREE.Object3D> = { torso, head, armL, armR, legL, legR, core };
  return finish('golem', b, root, body, anim, parts, 2.6, core);
}

export function buildModel(kind: ModelKind, tint = 0xffffff, scale = 1): Rig {
  switch (kind) {
    case 'warrior': return buildWarrior();
    case 'mage': return buildMage();
    case 'merchant': return buildNpc('merchant');
    case 'healer': return buildNpc('healer');
    case 'goblin': return buildGoblin(tint);
    case 'slime': return buildSlime(tint, scale);
    case 'wolf': return buildWolf(tint, scale);
    case 'golem': return buildGolem(tint);
  }
}

/** 0~1 구간을 a~b 부분 구간 진행도로 변환 */
const seg = (p: number, a: number, b: number): number => clamp((p - a) / (b - a), 0, 1);

export function animate(rig: Rig, s: AnimState): void {
  const P = rig.parts;
  const sw = Math.sin(s.walkPhase);
  const mv = s.moving ? 1 : 0;
  switch (rig.kind) {
    case 'warrior':
    case 'mage':
    case 'goblin':
    case 'merchant':
    case 'healer': {
      P.legL.rotation.x = sw * 0.75 * mv;
      P.legR.rotation.x = -sw * 0.75 * mv;
      rig.anim.position.y = Math.abs(Math.cos(s.walkPhase)) * 0.06 * mv;
      P.torso.rotation.set(0.06 * mv, 0, 0);
      P.torso.scale.y = 1 + Math.sin(s.t * 2.2) * 0.015;
      let armR = -sw * 0.5 * mv;
      let armL = sw * 0.5 * mv;
      let armRz = 0;
      let armLz = 0;
      if (s.attack >= 0) {
        const p = s.attack;
        if (rig.kind === 'warrior') {
          // 크게 들어올림 → 빠르게 내려벰 → 복귀
          const up = easeOutCubic(seg(p, 0, 0.42));
          const down = easeInCubic(seg(p, 0.42, 0.55));
          const back = easeOutCubic(seg(p, 0.6, 1));
          armR = -2.7 * up + 2.45 * down + 0.25 * back;
          P.torso.rotation.y = 0.45 * up - 0.75 * down + 0.3 * back;
        } else if (rig.kind === 'goblin') {
          // 활 당기기
          armL = -1.5 * easeOutCubic(seg(p, 0, 0.3)) * (1 - seg(p, 0.75, 1));
          armR = -1.4 * easeOutCubic(seg(p, 0.1, 0.4)) * (1 - seg(p, 0.6, 0.66));
          armRz = 0.3;
        } else {
          // 지팡이 앞으로 찌르기
          const up = easeOutCubic(seg(p, 0, 0.4));
          const thrust = easeOutCubic(seg(p, 0.4, 0.5));
          const back = seg(p, 0.6, 1);
          armR = (-1.0 * up - 0.6 * thrust) * (1 - back);
          P.torso.rotation.y = 0.25 * up * (1 - back);
        }
      }
      if (s.cast >= 0) {
        const c = easeOutCubic(seg(s.cast, 0, 0.6));
        armR = -2.8 * c;
        armL = -2.4 * c;
        armRz = -0.25 * c;
        armLz = 0.25 * c;
        rig.anim.position.y += 0.08 * c;
      }
      if (s.spin >= 0) {
        armR = -1.55;
        armL = -1.2;
        armRz = 0.6;
      }
      P.armR.rotation.set(armR, 0, armRz);
      P.armL.rotation.set(armL, 0, armLz);
      if (P.orb) {
        const k = 1 + Math.sin(s.t * 6) * 0.12 + (s.cast >= 0 ? 0.5 : 0);
        P.orb.scale.setScalar(k);
      }
      break;
    }
    case 'slime': {
      const blob = P.blob;
      const bounce = Math.abs(Math.sin(s.walkPhase));
      let sy = 1 + Math.sin(s.t * 3) * 0.04;
      let jump = 0;
      if (s.moving) {
        sy = 0.8 + bounce * 0.38;
        jump = bounce * 0.22;
      }
      let lunge = 0;
      if (s.attack >= 0) {
        const p = s.attack;
        const crouch = seg(p, 0, 0.45);
        const leap = seg(p, 0.45, 0.6);
        const back = seg(p, 0.65, 1);
        sy = 1 - 0.35 * crouch + 0.6 * leap - 0.25 * back * (1 - back) * 4 * 0;
        lunge = 0.65 * leap * (1 - back);
        jump = 0.3 * Math.sin(leap * Math.PI) * (1 - back);
        if (back > 0) sy = 1 + (1 - back) * 0.2;
      }
      const sx = 1 / Math.sqrt(Math.max(0.3, sy));
      blob.scale.set(sx, sy, sx);
      blob.position.set(0, jump, lunge);
      break;
    }
    case 'wolf': {
      const gal = s.walkPhase * 1.2;
      P.l0.rotation.x = Math.sin(gal) * 0.8 * mv;
      P.l1.rotation.x = Math.sin(gal + 0.6) * 0.8 * mv;
      P.l2.rotation.x = Math.sin(gal + Math.PI) * 0.8 * mv;
      P.l3.rotation.x = Math.sin(gal + Math.PI + 0.6) * 0.8 * mv;
      rig.anim.position.y = Math.abs(Math.sin(gal)) * 0.08 * mv;
      P.tail.rotation.y = Math.sin(s.t * 6) * 0.4;
      P.torso.rotation.x = Math.sin(gal) * 0.06 * mv;
      P.head.rotation.x = 0;
      let lunge = 0;
      if (s.attack >= 0) {
        const p = s.attack;
        const crouch = seg(p, 0, 0.4);
        const bite = seg(p, 0.4, 0.55);
        const back = seg(p, 0.6, 1);
        lunge = (-0.15 * crouch + 0.75 * bite) * (1 - back);
        P.head.rotation.x = (-0.4 * crouch + 0.7 * bite) * (1 - back);
        P.torso.rotation.x = 0.15 * crouch * (1 - bite);
      }
      rig.anim.position.z = lunge;
      break;
    }
    case 'golem': {
      P.legL.rotation.x = sw * 0.4 * mv;
      P.legR.rotation.x = -sw * 0.4 * mv;
      rig.anim.position.y = Math.abs(Math.cos(s.walkPhase)) * 0.08 * mv;
      P.torso.rotation.set(0, Math.sin(s.walkPhase) * 0.08 * mv, Math.sin(s.walkPhase) * 0.05 * mv);
      let a = -sw * 0.3 * mv;
      let az = 0;
      if (s.attack >= 0) {
        const p = s.attack;
        const up = easeOutCubic(seg(p, 0, 0.5));
        const slam = easeInCubic(seg(p, 0.5, 0.62));
        const back = seg(p, 0.75, 1);
        a = (-2.9 * up + 2.6 * slam) * (1 - back);
        P.torso.rotation.x = (-0.15 * up + 0.35 * slam) * (1 - back);
      }
      if (s.cast >= 0) {
        // 지면 강타 준비: 양팔 벌리고 몸 젖힘
        const c = easeOutCubic(seg(s.cast, 0, 0.7));
        const hit = seg(s.cast, 0.85, 1);
        a = -1.6 * c * (1 - hit) + 0.4 * hit;
        az = 0.9 * c * (1 - hit);
        P.torso.rotation.x = -0.25 * c + 0.5 * hit;
      }
      P.armR.rotation.set(a, 0, -az);
      P.armL.rotation.set(s.attack >= 0 || s.cast >= 0 ? a : sw * 0.3 * mv, 0, az);
      P.core.rotation.y = s.t * 2;
      const pulse = 1 + Math.sin(s.t * 5) * 0.15;
      P.core.scale.setScalar(pulse);
      break;
    }
  }
}
