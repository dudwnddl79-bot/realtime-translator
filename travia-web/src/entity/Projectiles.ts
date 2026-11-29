import * as THREE from 'three';
import { rr } from '../core/util';
import type { Entity } from './Entity';
import type { Effects } from '../fx/Effects';

interface Proj {
  obj: THREE.Object3D;
  /** 포물선 높이를 뺀 실제 비행 위치 (유도 계산용) */
  flat: THREE.Vector3;
  target: Entity;
  last: THREE.Vector3;
  speed: number;
  onHit: () => void;
  trail: (p: Proj, dt: number) => void;
  life: number;
  t: number;
  arc: number;
  dist0: number;
  dispose: () => void;
}

const tmp = new THREE.Vector3();
const look = new THREE.Vector3();
const col = new THREE.Color();

const shaftGeo = new THREE.CylinderGeometry(0.018, 0.018, 0.72, 5).rotateX(Math.PI / 2);
const headGeo = new THREE.ConeGeometry(0.045, 0.14, 4).rotateX(Math.PI / 2).translate(0, 0, 0.42);
const fletchGeo = new THREE.BoxGeometry(0.005, 0.07, 0.14).translate(0, 0, -0.3);

/** 화살 메시 (촉 + 대 + 깃 3장). 빛나는 화살은 촉이 발광한다 */
export function arrowMesh(glow?: number): { obj: THREE.Group; dispose: () => void } {
  const g = new THREE.Group();
  const wood = new THREE.MeshStandardMaterial({ color: 0xc8a878, roughness: 0.6 });
  const tip = new THREE.MeshStandardMaterial({ color: glow ?? 0xb8c0c8, metalness: glow ? 0 : 0.8, roughness: 0.3, emissive: glow ?? 0x000000, emissiveIntensity: glow ? 2.5 : 0 });
  const feather = new THREE.MeshStandardMaterial({ color: glow ? 0xffffff : 0xe8e0d0, side: THREE.DoubleSide });
  g.add(new THREE.Mesh(shaftGeo, wood), new THREE.Mesh(headGeo, tip));
  for (let i = 0; i < 3; i++) {
    const f = new THREE.Mesh(fletchGeo, feather);
    f.rotation.z = (i / 3) * Math.PI * 2;
    g.add(f);
  }
  return { obj: g, dispose: () => [wood, tip, feather].forEach((m) => m.dispose()) };
}

/** 투사체 (유도형). 대상이 죽으면 마지막 위치까지 날아가 사라진다 */
export class Projectiles {
  private list: Proj[] = [];
  private orbGeo = new THREE.SphereGeometry(1, 12, 10);

  constructor(
    private scene: THREE.Scene,
    private fx: Effects,
  ) {}

  private spawn(obj: THREE.Object3D, from: THREE.Vector3, target: Entity, speed: number, onHit: () => void, trail: Proj['trail'], arc: number, dispose: () => void): void {
    obj.position.copy(from);
    this.scene.add(obj);
    const last = target.center();
    this.list.push({ obj, flat: from.clone(), target, last, speed, onHit, trail, life: 3, t: 0, arc, dist0: Math.max(0.5, from.distanceTo(last)), dispose });
  }

  private orb(color: number, r: number, glow: number): { obj: THREE.Group; dispose: () => void } {
    const g = new THREE.Group();
    const core = new THREE.Mesh(this.orbGeo, new THREE.MeshBasicMaterial({ color: 0xffffff }));
    core.scale.setScalar(r * 0.55);
    const halo = new THREE.Mesh(this.orbGeo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false }));
    halo.scale.setScalar(r * glow);
    g.add(core, halo);
    // 주의: 투사체마다 PointLight를 붙이면 씬 조명 개수가 바뀌어 모든 셰이더가 재컴파일된다(끊김).
    // 조명은 Effects 의 고정 풀만 사용한다.
    return {
      obj: g,
      dispose: () => {
        (core.material as THREE.Material).dispose();
        (halo.material as THREE.Material).dispose();
      },
    };
  }

  bolt(from: THREE.Vector3, target: Entity, onHit: () => void): void {
    const o = this.orb(0x5fd0ff, 0.16, 1.9);
    this.spawn(o.obj, from, target, 17, onHit, (p) => {
      col.setHex(Math.random() < 0.5 ? 0x7fe0ff : 0xffffff);
      this.fx.particles.emit({ x: p.obj.position.x + rr(-0.05, 0.05), y: p.obj.position.y, z: p.obj.position.z + rr(-0.05, 0.05), vx: rr(-0.4, 0.4), vy: rr(-0.4, 0.4), vz: rr(-0.4, 0.4), life: rr(0.15, 0.3), size: rr(0.12, 0.22), color: col, grav: 0, drag: 3 });
    }, 0.25, o.dispose);
  }

  fireball(from: THREE.Vector3, target: Entity, onHit: () => void): void {
    const o = this.orb(0xff6a20, 0.3, 2.0);
    this.spawn(o.obj, from, target, 13, onHit, (p) => {
      const q = p.obj.position;
      for (let i = 0; i < 3; i++) {
        col.setHex([0xff4a10, 0xffa030, 0xffe080][i]);
        this.fx.particles.emit({ x: q.x + rr(-0.12, 0.12), y: q.y + rr(-0.12, 0.12), z: q.z + rr(-0.12, 0.12), vx: rr(-0.6, 0.6), vy: rr(0.2, 1.4), vz: rr(-0.6, 0.6), life: rr(0.2, 0.45), size: rr(0.22, 0.42), sizeEnd: 0.05, color: col, grav: -1, drag: 2 });
      }
    }, 0.5, o.dispose);
  }

  /** 몬스터(고블린) 화살 */
  arrow(from: THREE.Vector3, target: Entity, onHit: () => void): void {
    const a = arrowMesh();
    this.spawn(a.obj, from, target, 15, onHit, (p) => {
      if (Math.random() < 0.5) {
        col.setHex(0xfff0d0);
        const q = p.obj.position;
        this.fx.particles.emit({ x: q.x, y: q.y, z: q.z, vx: 0, vy: 0, vz: 0, life: 0.15, size: 0.08, color: col, grav: 0 });
      }
    }, 0.9, a.dispose);
  }

  /** 플레이어(궁수) 화살: 빛나는 촉 + 바람 줄기 궤적 */
  playerArrow(from: THREE.Vector3, target: Entity, onHit: () => void, color = 0xb8ffc8, speed = 24): void {
    const a = arrowMesh(color);
    this.spawn(a.obj, from, target, speed, onHit, (p) => {
      const q = p.obj.position;
      for (let i = 0; i < 2; i++) {
        col.setHex(i ? color : 0xffffff);
        this.fx.particles.emit({ x: q.x + rr(-0.03, 0.03), y: q.y + rr(-0.03, 0.03), z: q.z + rr(-0.03, 0.03), vx: 0, vy: 0, vz: 0, life: rr(0.12, 0.22), size: rr(0.1, 0.16), sizeEnd: 0.02, color: col, grav: 0 });
      }
    }, 0.6, a.dispose);
  }

  update(dt: number): void {
    for (let i = this.list.length - 1; i >= 0; i--) {
      const p = this.list[i];
      p.t += dt;
      if (!p.target.dead) p.target.center(p.last);
      tmp.subVectors(p.last, p.flat);
      const d = tmp.length();
      const step = p.speed * dt;
      if (d <= Math.max(0.3, step) || p.t > p.life) {
        this.scene.remove(p.obj);
        p.dispose();
        this.list.splice(i, 1);
        if (!p.target.dead) p.onHit();
        else this.fx.burst(p.flat, 8, [0xffffff], 2, { grav: 0, size: 0.15, life: 0.25 });
        continue;
      }
      p.flat.addScaledVector(tmp, step / d);
      // 포물선: 진행도 k 에 대해 높이 4·arc·k(1-k) — 출발/도착에서 0, 중간에서 최고
      const k = 1 - Math.min(1, d / p.dist0);
      const lift = 4 * p.arc * k * (1 - k) * Math.min(1, p.dist0 / 8);
      look.copy(p.obj.position);
      p.obj.position.set(p.flat.x, p.flat.y + lift, p.flat.z);
      // 진행 방향(포물선 접선)을 바라보게
      look.subVectors(p.obj.position, look);
      if (look.lengthSq() > 1e-8) p.obj.lookAt(look.add(p.obj.position));
      p.trail(p, dt);
    }
  }

  clear(): void {
    for (const p of this.list) {
      this.scene.remove(p.obj);
      p.dispose();
    }
    this.list.length = 0;
  }
}
