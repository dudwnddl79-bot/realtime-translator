import * as THREE from 'three';
import { rr } from '../core/util';
import type { Entity } from './Entity';
import type { Effects } from '../fx/Effects';

interface Proj {
  obj: THREE.Object3D;
  pos: THREE.Vector3;
  target: Entity;
  last: THREE.Vector3;
  speed: number;
  onHit: () => void;
  trail: (p: Proj, dt: number) => void;
  life: number;
  t: number;
  arc: number;
  start: THREE.Vector3;
  dist0: number;
  dispose: () => void;
}

const tmp = new THREE.Vector3();
const col = new THREE.Color();

/** 투사체 (유도형). 대상이 죽으면 마지막 위치까지 날아가 사라진다 */
export class Projectiles {
  private list: Proj[] = [];
  private orbGeo = new THREE.SphereGeometry(1, 12, 10);
  private arrowGeo = new THREE.BoxGeometry(0.05, 0.05, 0.7);

  constructor(
    private scene: THREE.Scene,
    private fx: Effects,
  ) {}

  private spawn(obj: THREE.Object3D, from: THREE.Vector3, target: Entity, speed: number, onHit: () => void, trail: Proj['trail'], arc: number, dispose: () => void): void {
    obj.position.copy(from);
    this.scene.add(obj);
    const last = target.center();
    this.list.push({ obj, pos: obj.position, target, last, speed, onHit, trail, life: 3, t: 0, arc, start: from.clone(), dist0: from.distanceTo(last), dispose });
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
      this.fx.particles.emit({ x: p.pos.x + rr(-0.05, 0.05), y: p.pos.y, z: p.pos.z + rr(-0.05, 0.05), vx: rr(-0.4, 0.4), vy: rr(-0.4, 0.4), vz: rr(-0.4, 0.4), life: rr(0.15, 0.3), size: rr(0.12, 0.22), color: col, grav: 0, drag: 3 });
    }, 0.4, o.dispose);
  }

  fireball(from: THREE.Vector3, target: Entity, onHit: () => void): void {
    const o = this.orb(0xff6a20, 0.3, 2.0);
    this.spawn(o.obj, from, target, 13, onHit, (p) => {
      for (let i = 0; i < 3; i++) {
        col.setHex([0xff4a10, 0xffa030, 0xffe080][i]);
        this.fx.particles.emit({ x: p.pos.x + rr(-0.12, 0.12), y: p.pos.y + rr(-0.12, 0.12), z: p.pos.z + rr(-0.12, 0.12), vx: rr(-0.6, 0.6), vy: rr(0.2, 1.4), vz: rr(-0.6, 0.6), life: rr(0.2, 0.45), size: rr(0.22, 0.42), sizeEnd: 0.05, color: col, grav: -1, drag: 2 });
      }
    }, 0.8, o.dispose);
  }

  arrow(from: THREE.Vector3, target: Entity, onHit: () => void): void {
    const mat = new THREE.MeshStandardMaterial({ color: 0xd8c8a8, emissive: 0x402010 });
    const g = new THREE.Group();
    const shaft = new THREE.Mesh(this.arrowGeo, mat);
    g.add(shaft);
    this.spawn(g, from, target, 15, onHit, (p) => {
      if (Math.random() < 0.5) {
        col.setHex(0xfff0d0);
        this.fx.particles.emit({ x: p.pos.x, y: p.pos.y, z: p.pos.z, vx: 0, vy: 0, vz: 0, life: 0.15, size: 0.08, color: col, grav: 0 });
      }
    }, 1.2, () => mat.dispose());
  }

  update(dt: number): void {
    for (let i = this.list.length - 1; i >= 0; i--) {
      const p = this.list[i];
      p.t += dt;
      if (!p.target.dead) p.target.center(p.last);
      tmp.subVectors(p.last, p.pos);
      const d = tmp.length();
      const step = p.speed * dt;
      if (d <= Math.max(0.3, step) || p.t > p.life) {
        this.scene.remove(p.obj);
        p.dispose();
        this.list.splice(i, 1);
        if (!p.target.dead) p.onHit();
        else this.fx.burst(p.pos, 8, [0xffffff], 2, { grav: 0, size: 0.15, life: 0.25 });
        continue;
      }
      p.pos.addScaledVector(tmp, step / d);
      // 포물선: 출발~도착 진행도에 따라 위로 볼록
      const prog = 1 - Math.min(1, d / Math.max(0.01, p.dist0));
      p.obj.position.y = p.pos.y + Math.sin(prog * Math.PI) * p.arc * dt * 4;
      p.obj.lookAt(p.last);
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
