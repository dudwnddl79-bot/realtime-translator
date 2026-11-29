import * as THREE from 'three';
import { clamp, easeInCubic, easeOutCubic } from '../core/util';
import { applyRim } from '../gfx/materials';

export type ModelKind = 'warrior' | 'mage' | 'archer' | 'slime' | 'wolf' | 'goblin' | 'golem' | 'merchant' | 'healer';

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
  /** 외곽광 색 (이 리그의 모든 재질이 공유) */
  rim: THREE.Color;
  baseRim: THREE.Color;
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
const sph = (r: number, ws = 14, hs = 10): THREE.BufferGeometry => geo(`s${r},${ws},${hs}`, () => new THREE.SphereGeometry(r, ws, hs));
const hemi = (r: number): THREE.BufferGeometry => geo(`h${r}`, () => new THREE.SphereGeometry(r, 14, 6, 0, Math.PI * 2, 0, Math.PI / 2));
const cyl = (rt: number, rb: number, h: number, s = 12): THREE.BufferGeometry => geo(`c${rt},${rb},${h},${s}`, () => new THREE.CylinderGeometry(rt, rb, h, s));
const cone = (r: number, h: number, s = 12): THREE.BufferGeometry => geo(`k${r},${h},${s}`, () => new THREE.ConeGeometry(r, h, s));
const cap = (r: number, l: number): THREE.BufferGeometry => geo(`p${r},${l}`, () => new THREE.CapsuleGeometry(r, l, 4, 10));
const tor = (r: number, t: number, arc = Math.PI * 2): THREE.BufferGeometry => geo(`t${r},${t},${arc}`, () => new THREE.TorusGeometry(r, t, 6, 24, arc));

class Builder {
  mats: THREE.MeshStandardMaterial[] = [];
  rim: THREE.Color;
  constructor(rim: number) {
    this.rim = new THREE.Color(rim);
  }
  mat(color: number, o: { emissive?: number; ei?: number; metal?: number; rough?: number; flat?: boolean; side?: THREE.Side } = {}): THREE.MeshStandardMaterial {
    const m = new THREE.MeshStandardMaterial({
      color,
      roughness: o.rough ?? 0.7,
      metalness: o.metal ?? 0.05,
      flatShading: o.flat ?? false,
      emissive: o.emissive ?? 0x000000,
      emissiveIntensity: o.ei ?? 1,
      side: o.side ?? THREE.FrontSide,
    });
    applyRim(m, this.rim);
    this.mats.push(m);
    return m;
  }
  mesh(g: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0, parent?: THREE.Object3D): THREE.Mesh {
    const me = new THREE.Mesh(g, m);
    me.position.set(x, y, z);
    me.castShadow = true;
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
  return {
    kind, root, body, anim, parts, mats: b.mats,
    baseEmissive: b.mats.map((m) => m.emissive.clone().multiplyScalar(m.emissiveIntensity)),
    height, tip, rim: b.rim, baseRim: b.rim.clone(),
  };
}

interface HumanoidOpts {
  skin: number;
  cloth: number;
  pants: number;
  accent: number;
  boots?: number;
  hair?: number;
  robe?: number;
  cape?: number;
  scale?: number;
}

/** 공통 인간형 몸체 (캡슐 팔다리, 매끈한 음영) */
function humanoid(b: Builder, o: HumanoidOpts): { root: THREE.Group; body: THREE.Group; anim: THREE.Group; parts: Record<string, THREE.Object3D> } {
  const root = new THREE.Group();
  const body = b.group(0, 0, 0, root);
  const anim = b.group(0, 0, 0, body);
  anim.scale.setScalar(o.scale ?? 1);
  const skin = b.mat(o.skin, { rough: 0.6 });
  const cloth = b.mat(o.cloth, { rough: 0.8 });
  const pants = b.mat(o.pants, { rough: 0.85 });
  const accent = b.mat(o.accent, { metal: 0.4, rough: 0.45 });
  const boots = b.mat(o.boots ?? 0x3a2818, { rough: 0.6 });
  const parts: Record<string, THREE.Object3D> = {};

  const legL = b.group(-0.11, 0.52, 0, anim);
  const legR = b.group(0.11, 0.52, 0, anim);
  for (const leg of [legL, legR]) {
    b.mesh(cap(0.078, 0.28), pants, 0, -0.2, 0, leg);
    b.mesh(cyl(0.085, 0.095, 0.17, 10), boots, 0, -0.42, 0.0, leg);
    b.mesh(box(0.15, 0.07, 0.2), boots, 0, -0.48, 0.04, leg);
  }
  if (o.robe !== undefined) {
    const prof: THREE.Vector2[] = [];
    for (let i = 0; i <= 6; i++) {
      const t = i / 6;
      prof.push(new THREE.Vector2(0.38 - t * 0.17 + Math.sin(t * Math.PI) * 0.02, t * 0.78));
    }
    const robeG = geo('robe', () => new THREE.LatheGeometry(prof, 16));
    const robe = b.mesh(robeG, b.mat(o.robe, { rough: 0.85, side: THREE.DoubleSide }), 0, 0.02, 0, anim);
    robe.scale.set(1, 1, 0.85);
    b.mesh(tor(0.37, 0.025), accent, 0, 0.05, 0, anim).rotation.x = Math.PI / 2;
    legL.visible = false;
    legR.visible = false;
  }
  const torso = b.group(0, 0.8, 0, anim);
  const chest = b.mesh(cyl(0.21, 0.17, 0.5, 14), cloth, 0, 0, 0, torso);
  chest.scale.set(1, 1, 0.68);
  const belt = b.mesh(tor(0.175, 0.028), b.mat(0x4a3018, { rough: 0.6 }), 0, -0.2, 0, torso);
  belt.rotation.x = Math.PI / 2;
  belt.scale.set(1, 0.7, 1);
  b.mesh(box(0.07, 0.06, 0.03), accent, 0, -0.2, 0.125, torso);
  b.mesh(cyl(0.06, 0.07, 0.1, 10), skin, 0, 0.28, 0, torso);
  const head = b.group(0, 0.47, 0, torso);
  b.mesh(sph(0.17, 18, 14), skin, 0, 0, 0, head);
  if (o.hair !== undefined) {
    const hair = b.mesh(hemi(0.182), b.mat(o.hair, { rough: 0.9 }), 0, 0.01, -0.015, head);
    hair.rotation.x = -0.25;
  }
  const eye = b.mat(0x1a1a22, { rough: 0.2 });
  b.mesh(sph(0.022, 8, 6), eye, -0.06, 0.02, 0.152, head);
  b.mesh(sph(0.022, 8, 6), eye, 0.06, 0.02, 0.152, head);
  b.mesh(sph(0.025, 8, 6), skin, 0, -0.02, 0.17, head);

  const armL = b.group(-0.27, 0.2, 0, torso);
  const armR = b.group(0.27, 0.2, 0, torso);
  for (const arm of [armL, armR]) {
    b.mesh(cap(0.062, 0.3), cloth, 0, -0.2, 0, arm);
  }
  const handL = b.group(0, -0.44, 0, armL);
  const handR = b.group(0, -0.44, 0, armR);
  b.mesh(sph(0.068, 10, 8), skin, 0, 0, 0, handL);
  b.mesh(sph(0.068, 10, 8), skin, 0, 0, 0, handR);
  if (o.cape !== undefined) {
    // 망토: 어깨에 매달려 이동하면 뒤로 펄럭인다
    const capeG = b.group(0, 0.2, -0.13, torso);
    const cm = b.mat(o.cape, { rough: 0.85, side: THREE.DoubleSide });
    const sheet = b.mesh(geo('cape', () => new THREE.PlaneGeometry(0.46, 0.8, 1, 4).translate(0, -0.4, 0)), cm, 0, 0, 0, capeG);
    sheet.rotation.y = Math.PI;
    parts.cape = capeG;
  }
  Object.assign(parts, { legL, legR, torso, head, armL, armR, handL, handR });
  return { root, body, anim, parts };
}

function buildWarrior(): Rig {
  const b = new Builder(0x2a3448);
  const h = humanoid(b, { skin: 0xf0c8a0, cloth: 0x3a4a6a, pants: 0x2a2f3a, accent: 0xd8b040, boots: 0x3a2a1c, cape: 0xa82a26 });
  const steel = b.mat(0xd8dee8, { metal: 0.9, rough: 0.28 });
  const gold = b.mat(0xe0b040, { metal: 0.85, rough: 0.3 });
  // 흉갑
  const plate = b.mesh(cyl(0.225, 0.19, 0.38, 14), steel, 0, 0.04, 0, h.parts.torso);
  plate.scale.set(1, 1, 0.72);
  b.mesh(box(0.05, 0.3, 0.02), gold, 0, 0.04, 0.165, h.parts.torso);
  // 견갑
  for (const sx of [-1, 1]) {
    const p = b.mesh(hemi(0.12), steel, sx * 0.27, 0.24, 0, h.parts.torso);
    p.scale.set(1.15, 0.85, 1.05);
    b.mesh(tor(0.118, 0.012), gold, sx * 0.27, 0.24, 0, h.parts.torso).rotation.x = Math.PI / 2;
  }
  // 투구 + 코가리개 + 깃털
  const helm = b.mesh(sph(0.195, 16, 12), steel, 0, 0.03, -0.01, h.parts.head);
  helm.scale.set(1, 0.92, 1.02);
  b.mesh(box(0.035, 0.12, 0.03), steel, 0, -0.02, 0.18, h.parts.head);
  b.mesh(tor(0.196, 0.016), gold, 0, -0.03, -0.01, h.parts.head).rotation.x = Math.PI / 2;
  const plume = b.mesh(cap(0.035, 0.26), b.mat(0xc8302a), 0, 0.2, -0.06, h.parts.head);
  plume.rotation.x = -1.1;
  // 팔 보호대
  for (const hand of [h.parts.handL, h.parts.handR]) b.mesh(cyl(0.075, 0.07, 0.12, 10), steel, 0, 0.09, 0, hand);
  // 장검: 칼날에 은은한 룬 발광
  const sword = b.group(0, 0, 0, h.parts.handR);
  sword.rotation.x = Math.PI / 2 + 0.25;
  b.mesh(cyl(0.025, 0.025, 0.18, 8), b.mat(0x4a2a18), 0, 0, 0, sword);
  b.mesh(sph(0.04, 8, 6), gold, 0, -0.1, 0, sword);
  b.mesh(box(0.3, 0.05, 0.07), gold, 0, 0.1, 0, sword);
  b.mesh(box(0.085, 0.9, 0.022), steel, 0, 0.57, 0, sword);
  b.mesh(box(0.02, 0.75, 0.024), b.mat(0x9fd8ff, { emissive: 0x4aa8ff, ei: 1.3 }), 0, 0.52, 0, sword);
  b.mesh(cone(0.06, 0.16, 4), steel, 0, 1.1, 0, sword).rotation.y = Math.PI / 4;
  const tip = b.group(0, 1.05, 0, sword);
  // 원형 방패
  const shield = b.group(-0.07, 0.02, 0.06, h.parts.handL);
  const disc = b.mesh(cyl(0.26, 0.26, 0.05, 20), b.mat(0x2a4a8a, { metal: 0.3, rough: 0.5 }), 0, 0, 0, shield);
  disc.rotation.z = Math.PI / 2;
  b.mesh(tor(0.26, 0.022), gold, 0, 0, 0, shield).rotation.y = Math.PI / 2;
  b.mesh(hemi(0.07), steel, -0.03, 0, 0, shield).rotation.z = Math.PI / 2;
  shield.rotation.y = -0.3;
  h.parts.sword = sword;
  return finish('warrior', b, h.root, h.body, h.anim, h.parts, 1.5, tip);
}

function buildMage(): Rig {
  const b = new Builder(0x3a2a5a);
  const h = humanoid(b, { skin: 0xf0c8a0, cloth: 0x3d2d7a, pants: 0x2a2440, accent: 0xd9b04a, robe: 0x2e2266, hair: 0xd8d0c0 });
  const hatM = b.mat(0x2a1e5e, { rough: 0.85 });
  const gold = b.mat(0xd9b04a, { metal: 0.7, rough: 0.35 });
  // 어깨 망토
  const mantle = b.mesh(hemi(0.27), b.mat(0x4a3a9a, { rough: 0.8 }), 0, 0.12, 0, h.parts.torso);
  mantle.scale.set(1, 0.6, 0.85);
  b.mesh(sph(0.04, 8, 6), gold, 0, 0.13, 0.2, h.parts.torso);
  // 수염
  b.mesh(cone(0.09, 0.22, 8), b.mat(0xe8e0d0, { rough: 0.95 }), 0, -0.15, 0.1, h.parts.head).rotation.x = Math.PI;
  // 모자
  b.mesh(cyl(0.32, 0.32, 0.025, 24), hatM, 0, 0.11, 0, h.parts.head).rotation.x = -0.08;
  const hat = b.mesh(cone(0.19, 0.55, 16), hatM, 0, 0.4, -0.04, h.parts.head);
  hat.rotation.x = -0.3;
  b.mesh(cyl(0.195, 0.195, 0.05, 20), gold, 0, 0.15, 0, h.parts.head);
  // 지팡이 + 떠 있는 수정 + 공전하는 빛 알갱이
  const staff = b.group(0, 0, 0, h.parts.handR);
  const wood = b.mat(0x5a3a1e, { rough: 0.7 });
  b.mesh(cyl(0.026, 0.034, 1.4, 8), wood, 0, 0.25, 0, staff);
  for (let i = 0; i < 3; i++) {
    const prong = b.mesh(cone(0.025, 0.22, 6), gold, Math.cos(i * 2.1) * 0.06, 1.0, Math.sin(i * 2.1) * 0.06, staff);
    prong.rotation.set(Math.sin(i * 2.1) * 0.4, 0, -Math.cos(i * 2.1) * 0.4);
  }
  const crystal = b.mesh(geo('oct', () => new THREE.OctahedronGeometry(0.1, 0)), b.mat(0x9ff0ff, { emissive: 0x3fc8ff, ei: 2.4, rough: 0.1, flat: true }), 0, 1.13, 0, staff);
  crystal.scale.set(1, 1.6, 1);
  const motes = b.group(0, 1.13, 0, staff);
  for (let i = 0; i < 3; i++) b.mesh(sph(0.022, 6, 4), b.mat(0xffffff, { emissive: 0x9fe8ff, ei: 3 }), Math.cos(i * 2.1) * 0.17, 0, Math.sin(i * 2.1) * 0.17, motes);
  const tip = b.group(0, 0, 0, crystal);
  h.parts.staff = staff;
  h.parts.orb = crystal;
  h.parts.motes = motes;
  return finish('mage', b, h.root, h.body, h.anim, h.parts, 1.5, tip);
}

function buildArcher(): Rig {
  const b = new Builder(0x2a4030);
  const h = humanoid(b, { skin: 0xf0c8a0, cloth: 0x3a6a3a, pants: 0x5a4430, accent: 0xb08a50, boots: 0x4a3420, hair: 0x8a5a2a, cape: 0x2a5a32 });
  const leather = b.mat(0x6a4a2a, { rough: 0.6 });
  const hoodM = b.mat(0x2e5a34, { rough: 0.85, side: THREE.DoubleSide });
  // 가죽 조끼 + 견대
  const vest = b.mesh(cyl(0.222, 0.185, 0.34, 14), leather, 0, 0.02, 0, h.parts.torso);
  vest.scale.set(1, 1, 0.71);
  const strap = b.mesh(box(0.05, 0.6, 0.02), b.mat(0x3a2414), 0, 0.02, 0.14, h.parts.torso);
  strap.rotation.z = 0.7;
  // 후드
  const hood = b.mesh(sph(0.2, 16, 12, ), hoodM, 0, 0.03, -0.03, h.parts.head);
  hood.scale.set(1.05, 1.05, 1.1);
  const point = b.mesh(cone(0.08, 0.2, 10), hoodM, 0, 0.08, -0.2, h.parts.head);
  point.rotation.x = -2.1;
  // 손목 보호대
  for (const hand of [h.parts.handL, h.parts.handR]) b.mesh(cyl(0.072, 0.068, 0.13, 10), leather, 0, 0.1, 0, hand);
  // 화살통 + 깃
  const quiver = b.group(0.08, 0.05, -0.17, h.parts.torso);
  quiver.rotation.set(0.15, 0, -0.35);
  b.mesh(cyl(0.065, 0.06, 0.5, 10), b.mat(0x5a3a1e, { rough: 0.6 }), 0, 0, 0, quiver);
  const fletch = b.mat(0xe8e0d0, { rough: 0.9 });
  for (let i = 0; i < 4; i++) b.mesh(box(0.012, 0.12, 0.05), fletch, Math.cos(i * 1.6) * 0.03, 0.3, Math.sin(i * 1.6) * 0.03, quiver);
  // 장궁 (왼손) + 시위
  const bow = b.group(0.02, 0, 0.04, h.parts.handL);
  const limb = b.mat(0x7a4a22, { rough: 0.5 });
  const arc = b.mesh(tor(0.55, 0.022, Math.PI * 0.78), limb, 0, 0, 0, bow);
  arc.rotation.set(0, Math.PI / 2, Math.PI / 2 + Math.PI * 0.11);
  arc.position.z = -0.42;
  b.mesh(cyl(0.032, 0.032, 0.14, 8), b.mat(0x3a2414), 0, 0, 0, bow);
  const string = b.mesh(cyl(0.004, 0.004, 1.02, 3), b.mat(0xf0e8d0), 0, 0, -0.26, bow);
  string.scale.y = 1;
  const tip = b.group(0, 0, 0.05, bow);
  h.parts.bow = bow;
  h.parts.string = string;
  return finish('archer', b, h.root, h.body, h.anim, h.parts, 1.5, tip);
}

function buildNpc(kind: 'merchant' | 'healer'): Rig {
  const b = new Builder(0x3a3020);
  const merchant = kind === 'merchant';
  const h = humanoid(b, {
    skin: 0xe8bc94,
    cloth: merchant ? 0x8a5a2a : 0xf2efe6,
    pants: merchant ? 0x4a3420 : 0xd8d2c0,
    accent: merchant ? 0x5a8a3a : 0xe0b040,
    robe: merchant ? undefined : 0xf2efe6,
    hair: merchant ? 0x4a2a14 : undefined,
  });
  if (merchant) {
    b.mesh(cyl(0.27, 0.27, 0.03, 20), b.mat(0x4a3420), 0, 0.13, 0, h.parts.head);
    b.mesh(cyl(0.15, 0.17, 0.17, 16), b.mat(0x4a3420), 0, 0.23, 0, h.parts.head);
    b.mesh(cyl(0.172, 0.172, 0.04, 16), b.mat(0xc04030), 0, 0.17, 0, h.parts.head);
    b.mesh(box(0.34, 0.36, 0.02), b.mat(0xe8dcc0), 0, -0.05, 0.135, h.parts.torso);
    const bag = b.mesh(sph(0.15, 10, 8), b.mat(0x6a4a2a), 0.22, -0.2, -0.05, h.parts.torso);
    bag.scale.set(0.8, 1, 0.7);
    b.mesh(cone(0.06, 0.12, 8), b.mat(0x3a2414), 0, -0.04, 0.12, h.parts.head).rotation.x = Math.PI;
  } else {
    const hood = b.mesh(sph(0.21, 16, 12), b.mat(0xf2efe6, { side: THREE.DoubleSide }), 0, 0.04, -0.03, h.parts.head);
    hood.scale.set(1, 1, 1.05);
    const glow = b.mat(0xffe080, { emissive: 0xffc040, ei: 1.4 });
    b.mesh(box(0.05, 0.24, 0.02), glow, 0, 0.02, 0.14, h.parts.torso);
    b.mesh(box(0.17, 0.05, 0.02), glow, 0, 0.07, 0.14, h.parts.torso);
    const halo = b.mesh(tor(0.16, 0.012), glow, 0, 0.3, -0.02, h.parts.head);
    halo.rotation.x = Math.PI / 2 - 0.2;
    h.parts.halo = halo;
  }
  return finish(kind, b, h.root, h.body, h.anim, h.parts, 1.55, h.parts.handR);
}

function buildGoblin(tint: number): Rig {
  const b = new Builder(0x203018);
  const h = humanoid(b, { skin: tint, cloth: 0x6a4a2a, pants: 0x4a3420, accent: 0x8a7a5a, scale: 0.85, boots: 0x2a1e12 });
  const skinM = b.mat(tint, { rough: 0.6 });
  const earL = b.mesh(cone(0.065, 0.26, 8), skinM, -0.2, 0.04, -0.02, h.parts.head);
  earL.rotation.z = Math.PI / 2 + 0.35;
  const earR = b.mesh(cone(0.065, 0.26, 8), skinM, 0.2, 0.04, -0.02, h.parts.head);
  earR.rotation.z = -Math.PI / 2 - 0.35;
  b.mesh(cone(0.04, 0.13, 8), skinM, 0, -0.01, 0.2, h.parts.head).rotation.x = Math.PI / 2;
  const red = b.mat(0xff4030, { emissive: 0xff2010, ei: 2 });
  b.mesh(sph(0.03, 8, 6), red, -0.06, 0.03, 0.15, h.parts.head);
  b.mesh(sph(0.03, 8, 6), red, 0.06, 0.03, 0.15, h.parts.head);
  // 뼈 목걸이 + 가죽 두건
  b.mesh(tor(0.12, 0.015), b.mat(0xe0d8c4), 0, 0.22, 0.02, h.parts.torso).rotation.x = Math.PI / 2 - 0.3;
  const band = b.mesh(tor(0.175, 0.03), b.mat(0x5a2a1a), 0, 0.06, 0, h.parts.head);
  band.rotation.x = Math.PI / 2 + 0.15;
  // 활
  const bow = b.group(0, 0, 0.05, h.parts.handL);
  const arc = b.mesh(tor(0.36, 0.022, Math.PI), b.mat(0x6a4a2a), 0, 0, 0, bow);
  arc.rotation.set(0, Math.PI / 2, Math.PI / 2);
  const tip = b.group(0, 0, 0.1, bow);
  b.mesh(cyl(0.06, 0.055, 0.4, 8), b.mat(0x5a3a22), 0.06, 0.0, -0.18, h.parts.torso).rotation.z = -0.3;
  h.parts.bow = bow;
  return finish('goblin', b, h.root, h.body, h.anim, h.parts, 1.25, tip);
}

function buildSlime(tint: number, s: number): Rig {
  const b = new Builder(0x406040);
  b.rim.setRGB(0.35, 0.45, 0.35);
  const root = new THREE.Group();
  const body = b.group(0, 0, 0, root);
  const anim = b.group(0, 0, 0, body);
  anim.scale.setScalar(s);
  const c = new THREE.Color(tint);
  const blobM = b.mat(tint, { emissive: c.clone().multiplyScalar(0.3).getHex(), ei: 1, rough: 0.12, metal: 0.0 });
  const blob = b.group(0, 0, 0, anim);
  const m = b.mesh(sph(0.46, 24, 18), blobM, 0, 0.36, 0, blob);
  m.scale.set(1, 0.78, 1);
  // 안쪽 핵 (진한 색) + 하이라이트
  b.mesh(sph(0.16, 12, 10), b.mat(c.clone().multiplyScalar(0.45).getHex(), { rough: 0.4 }), 0.06, 0.28, -0.05, blob);
  b.mesh(sph(0.11, 10, 8), b.mat(0xffffff, { emissive: 0xffffff, ei: 0.6, rough: 0.05 }), -0.17, 0.58, 0.16, blob).scale.set(1, 0.55, 0.6);
  const eye = b.mat(0x151515, { rough: 0.2 });
  const white = b.mat(0xffffff, { rough: 0.3 });
  for (const sx of [-1, 1]) {
    b.mesh(sph(0.1, 12, 10), white, sx * 0.15, 0.44, 0.36, blob).scale.set(1, 1.2, 0.6);
    b.mesh(sph(0.055, 10, 8), eye, sx * 0.15, 0.43, 0.41, blob);
  }
  const parts: Record<string, THREE.Object3D> = { blob };
  return finish('slime', b, root, body, anim, parts, 0.75 * s, blob);
}

function buildWolf(tint: number, s: number): Rig {
  const b = new Builder(0x303040);
  const root = new THREE.Group();
  const body = b.group(0, 0, 0, root);
  const anim = b.group(0, 0, 0, body);
  anim.scale.setScalar(s);
  const fur = b.mat(tint, { rough: 0.9 });
  const dark = b.mat(new THREE.Color(tint).multiplyScalar(0.6).getHex(), { rough: 0.9 });
  const light = b.mat(new THREE.Color(tint).lerp(new THREE.Color(0xffffff), 0.35).getHex(), { rough: 0.9 });
  const torso = b.group(0, 0.56, 0, anim);
  const trunk = b.mesh(cap(0.19, 0.5), fur, 0, 0, 0, torso);
  trunk.rotation.x = Math.PI / 2;
  const belly = b.mesh(cap(0.14, 0.4), light, 0, -0.07, 0.02, torso);
  belly.rotation.x = Math.PI / 2;
  // 갈기
  for (let i = 0; i < 5; i++) {
    const m = b.mesh(cone(0.09, 0.22, 6), dark, (i - 2) * 0.06, 0.16, 0.18 - Math.abs(i - 2) * 0.03, torso);
    m.rotation.x = -0.9;
  }
  const head = b.group(0, 0.14, 0.42, torso);
  b.mesh(sph(0.15, 14, 12), fur, 0, 0, 0, head).scale.set(1, 0.95, 1.1);
  const snout = b.mesh(cap(0.07, 0.14), light, 0, -0.04, 0.17, head);
  snout.rotation.x = Math.PI / 2;
  b.mesh(sph(0.03, 8, 6), b.mat(0x111111, { rough: 0.2 }), 0, -0.02, 0.29, head);
  const eyeM = b.mat(0xffd040, { emissive: 0xffa000, ei: 2 });
  b.mesh(sph(0.025, 8, 6), eyeM, -0.07, 0.04, 0.12, head);
  b.mesh(sph(0.025, 8, 6), eyeM, 0.07, 0.04, 0.12, head);
  b.mesh(cone(0.05, 0.14, 6), dark, -0.08, 0.15, -0.02, head);
  b.mesh(cone(0.05, 0.14, 6), dark, 0.08, 0.15, -0.02, head);
  const tail = b.group(0, 0.06, -0.4, torso);
  const tm = b.mesh(cap(0.055, 0.3), fur, 0, 0, -0.17, tail);
  tm.rotation.x = Math.PI / 2;
  tail.rotation.x = 0.5;
  const legs: THREE.Group[] = [];
  for (const [x, z] of [[-0.11, 0.25], [0.11, 0.25], [-0.11, -0.25], [0.11, -0.25]]) {
    const leg = b.group(x, 0.44, z, anim);
    b.mesh(cap(0.05, 0.3), dark, 0, -0.2, 0, leg);
    b.mesh(sph(0.055, 8, 6), dark, 0, -0.41, 0.03, leg);
    legs.push(leg);
  }
  const parts: Record<string, THREE.Object3D> = { torso, head, tail, l0: legs[0], l1: legs[1], l2: legs[2], l3: legs[3] };
  return finish('wolf', b, root, body, anim, parts, 0.9 * s, head);
}

function buildGolem(tint: number): Rig {
  const b = new Builder(0x403020);
  const root = new THREE.Group();
  const body = b.group(0, 0, 0, root);
  const anim = b.group(0, 0, 0, body);
  const stone = b.mat(tint, { rough: 0.95, flat: true });
  const darkStone = b.mat(new THREE.Color(tint).multiplyScalar(0.62).getHex(), { rough: 0.95, flat: true });
  const mossM = b.mat(0x4a6a2a, { rough: 1, flat: true });
  const glow = b.mat(0xffa040, { emissive: 0xff7010, ei: 3 });
  const dodeca = (r: number): THREE.BufferGeometry => geo(`d${r}`, () => new THREE.DodecahedronGeometry(r, 0));
  const torso = b.group(0, 1.55, 0, anim);
  b.mesh(box(1.25, 1.0, 0.85), stone, 0, 0, 0, torso);
  b.mesh(box(1.45, 0.36, 0.95), darkStone, 0, 0.42, 0, torso);
  b.mesh(box(1.3, 0.1, 0.8), mossM, 0, 0.62, 0, torso);
  const core = b.mesh(geo('ico', () => new THREE.IcosahedronGeometry(0.22, 0)), glow, 0, 0.05, 0.45, torso);
  // 가슴 균열 발광
  for (const [x, y, r] of [[-0.3, 0.2, 0.5], [0.32, -0.15, -0.6], [0.05, -0.32, 0.2]]) b.mesh(box(0.04, 0.32, 0.02), glow, x, y, 0.43, torso).rotation.z = r;
  const head = b.group(0, 0.75, 0.1, torso);
  b.mesh(box(0.55, 0.42, 0.5), stone, 0, 0, 0, head);
  b.mesh(box(0.38, 0.07, 0.04), glow, 0, 0.02, 0.26, head);
  b.mesh(box(0.6, 0.08, 0.55), mossM, 0, 0.22, 0, head);
  const armL = b.group(-0.85, 0.3, 0, torso);
  const armR = b.group(0.85, 0.3, 0, torso);
  for (const arm of [armL, armR]) {
    b.mesh(box(0.42, 0.75, 0.45), darkStone, 0, -0.35, 0, arm);
    b.mesh(box(0.5, 0.55, 0.52), stone, 0, -0.95, 0.05, arm);
    b.mesh(box(0.05, 0.4, 0.02), glow, 0, -0.35, 0.235, arm);
    b.mesh(dodeca(0.22), darkStone, 0, 0.12, 0, arm);
  }
  const legL = b.group(-0.38, 1.05, 0, anim);
  const legR = b.group(0.38, 1.05, 0, anim);
  for (const leg of [legL, legR]) b.mesh(box(0.45, 1.05, 0.5), darkStone, 0, -0.52, 0, leg);
  for (let i = 0; i < 3; i++) {
    const r = b.mesh(cone(0.16, 0.42, 5), darkStone, -0.35 + i * 0.35, 0.65, -0.35, torso);
    r.rotation.x = -0.5;
  }
  // 머리 주위를 도는 바위 파편
  const shards = b.group(0, 0.95, 0, torso);
  for (let i = 0; i < 4; i++) b.mesh(dodeca(0.12), darkStone, Math.cos(i * 1.57) * 0.75, Math.sin(i * 2.1) * 0.1, Math.sin(i * 1.57) * 0.75, shards);
  const parts: Record<string, THREE.Object3D> = { torso, head, armL, armR, legL, legR, core, shards };
  return finish('golem', b, root, body, anim, parts, 2.6, core);
}

export function buildModel(kind: ModelKind, tint = 0xffffff, scale = 1): Rig {
  switch (kind) {
    case 'warrior': return buildWarrior();
    case 'mage': return buildMage();
    case 'archer': return buildArcher();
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
    case 'archer':
    case 'goblin':
    case 'merchant':
    case 'healer': {
      P.legL.rotation.x = sw * 0.75 * mv;
      P.legR.rotation.x = -sw * 0.75 * mv;
      rig.anim.position.y = Math.abs(Math.cos(s.walkPhase)) * 0.06 * mv;
      P.torso.rotation.set(0.07 * mv, 0, 0);
      P.torso.scale.y = 1 + Math.sin(s.t * 2.2) * 0.015;
      P.head.rotation.set(0, Math.sin(s.t * 0.7) * 0.15 * (1 - mv), 0);
      let armR = -sw * 0.5 * mv;
      let armL = sw * 0.5 * mv;
      let armRz = 0.05;
      let armLz = -0.05;
      let armRy = 0;
      let armLy = 0;
      if (s.attack >= 0) {
        const p = s.attack;
        if (rig.kind === 'warrior') {
          // 크게 들어올림 → 빠르게 내려벰 → 복귀
          const up = easeOutCubic(seg(p, 0, 0.42));
          const down = easeInCubic(seg(p, 0.42, 0.55));
          const back = easeOutCubic(seg(p, 0.6, 1));
          armR = -2.7 * up + 2.45 * down + 0.25 * back;
          P.torso.rotation.y = 0.45 * up - 0.75 * down + 0.3 * back;
        } else if (rig.kind === 'goblin' || rig.kind === 'archer') {
          // 활 시위 당기기 → 놓기
          const raise = easeOutCubic(seg(p, 0, 0.3));
          const draw = easeOutCubic(seg(p, 0.1, 0.45));
          const release = seg(p, 0.58, 0.64);
          const back = seg(p, 0.75, 1);
          armL = -1.5 * raise * (1 - back);
          armLy = 0.15 * raise * (1 - back);
          armR = -1.45 * draw * (1 - release) - 1.2 * release * (1 - back);
          armRz = 0.05 + 0.55 * draw * (1 - release);
          armRy = -0.6 * draw * (1 - release);
          P.torso.rotation.y = 0.35 * raise * (1 - back);
          if (P.string) P.string.position.z = -0.26 - 0.16 * draw * (1 - release);
        } else {
          // 지팡이 앞으로 찌르기
          const up = easeOutCubic(seg(p, 0, 0.4));
          const thrust = easeOutCubic(seg(p, 0.4, 0.5));
          const back = seg(p, 0.6, 1);
          armR = (-1.0 * up - 0.6 * thrust) * (1 - back);
          P.torso.rotation.y = 0.25 * up * (1 - back);
        }
      } else if (P.string) P.string.position.z = -0.26;
      if (s.cast >= 0) {
        const c = easeOutCubic(seg(s.cast, 0, 0.6));
        if (rig.kind === 'archer') {
          // 하늘을 향해 활을 겨눔
          armL = -2.2 * c;
          armR = -2.0 * c;
          armRz = 0.4 * c;
          P.torso.rotation.x = -0.2 * c;
          if (P.string) P.string.position.z = -0.26 - 0.16 * c;
        } else {
          armR = -2.8 * c;
          armL = -2.4 * c;
          armRz = -0.25 * c;
          armLz = 0.25 * c;
          rig.anim.position.y += 0.08 * c;
        }
      }
      if (s.spin >= 0) {
        armR = -1.55;
        armL = -1.2;
        armRz = 0.6;
      }
      P.armR.rotation.set(armR, armRy, armRz);
      P.armL.rotation.set(armL, armLy, armLz);
      if (P.cape) P.cape.rotation.x = 0.12 + 0.55 * mv + Math.sin(s.t * 3.1) * 0.05 + (s.spin >= 0 ? 0.9 : 0);
      if (P.orb) {
        const k = 1 + Math.sin(s.t * 6) * 0.08 + (s.cast >= 0 ? 0.4 : 0);
        P.orb.scale.set(k, 1.6 * k, k);
        P.orb.rotation.y = s.t * 1.5;
        P.orb.position.y = 1.13 + Math.sin(s.t * 2.5) * 0.03;
      }
      if (P.motes) P.motes.rotation.y = s.t * (s.cast >= 0 ? 9 : 2.5);
      if (P.halo) P.halo.position.y = 0.3 + Math.sin(s.t * 2) * 0.015;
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
        sy = 1 - 0.35 * crouch + 0.6 * leap;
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
      P.head.rotation.x = Math.sin(s.t * 1.3) * 0.05 * (1 - mv);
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
        const c = easeOutCubic(seg(s.cast, 0, 0.7));
        const hit = seg(s.cast, 0.85, 1);
        a = -1.6 * c * (1 - hit) + 0.4 * hit;
        az = 0.9 * c * (1 - hit);
        P.torso.rotation.x = -0.25 * c + 0.5 * hit;
      }
      P.armR.rotation.set(a, 0, -az);
      P.armL.rotation.set(s.attack >= 0 || s.cast >= 0 ? a : sw * 0.3 * mv, 0, az);
      P.core.rotation.y = s.t * 2;
      P.core.scale.setScalar(1 + Math.sin(s.t * 5) * 0.15);
      P.shards.rotation.y = s.t * 0.9;
      P.shards.position.y = 0.95 + Math.sin(s.t * 1.7) * 0.08;
      break;
    }
  }
}
