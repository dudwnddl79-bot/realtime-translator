import * as THREE from 'three';
import { ITEMS, type Item } from '../config/items';
import { rr } from '../core/util';
import { addItem } from '../state/PlayerState';
import type { Game } from '../Game';

interface Drop {
  obj: THREE.Group;
  vel: THREE.Vector3;
  age: number;
  landed: boolean;
  bounces: number;
  item: Item | null;
  gold: number;
  spin: number;
  fullWarned: boolean;
}

const coinGeo = new THREE.CylinderGeometry(0.16, 0.16, 0.05, 12);
const bagGeo = new THREE.BoxGeometry(0.3, 0.26, 0.3);
const potGeo = new THREE.SphereGeometry(0.14, 10, 8);
const ringGeo = new THREE.RingGeometry(0.3, 0.42, 24).rotateX(-Math.PI / 2);

/** 바닥에 튀어오르는 드롭 아이템/골드. 가까이 가면 자동 습득 */
export class Drops {
  private list: Drop[] = [];

  constructor(private g: Game) {}

  private spawn(pos: THREE.Vector3, obj: THREE.Group, item: Item | null, gold: number): void {
    obj.position.copy(pos).setY(0.6);
    this.g.scene.add(obj);
    const a = rr(0, Math.PI * 2);
    const sp = rr(1.2, 2.6);
    this.list.push({ obj, vel: new THREE.Vector3(Math.cos(a) * sp, rr(5, 7.5), Math.sin(a) * sp), age: 0, landed: false, bounces: 0, item, gold, spin: rr(4, 9), fullWarned: false });
  }

  gold(pos: THREE.Vector3, amount: number): void {
    const g = new THREE.Group();
    const m = new THREE.Mesh(coinGeo, new THREE.MeshStandardMaterial({ color: 0xffcc33, emissive: 0x996600, metalness: 0.8, roughness: 0.3 }));
    m.rotation.x = Math.PI / 2;
    g.add(m);
    this.spawn(pos, g, null, amount);
  }

  item(pos: THREE.Vector3, item: Item): void {
    const t = ITEMS[item.id];
    const g = new THREE.Group();
    const color = new THREE.Color(t.color);
    const isPotion = item.kind === 'potion_hp' || item.kind === 'potion_mp';
    const m = new THREE.Mesh(isPotion ? potGeo : bagGeo, new THREE.MeshStandardMaterial({ color, emissive: color.clone().multiplyScalar(0.35), roughness: 0.5 }));
    g.add(m);
    if (item.rarity !== 'normal' || item.kind === 'weapon' || item.kind === 'armor') {
      const rc = item.rarity === 'rare' ? 0xffa030 : item.rarity === 'magic' ? 0x50a0ff : 0xffffff;
      const ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: rc, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false }));
      ring.name = 'ring';
      g.add(ring);
    }
    this.spawn(pos, g, item, 0);
  }

  update(dt: number): void {
    const g = this.g;
    const pl = g.player;
    for (let i = this.list.length - 1; i >= 0; i--) {
      const d = this.list[i];
      d.age += dt;
      const o = d.obj;
      const ring = o.getObjectByName('ring');
      if (!d.landed) {
        d.vel.y -= 22 * dt;
        o.position.addScaledVector(d.vel, dt);
        o.rotation.y += d.spin * dt;
        if (!g.grid.canWalkWorld(o.position.x, o.position.z)) {
          o.position.x -= d.vel.x * dt;
          o.position.z -= d.vel.z * dt;
          d.vel.x *= -0.4;
          d.vel.z *= -0.4;
        }
        if (o.position.y <= 0.15) {
          o.position.y = 0.15;
          d.bounces++;
          if (d.bounces === 1) g.audio.play(d.gold ? 'coin' : 'drop', { pos: o.position, vol: 0.35 });
          if (d.bounces >= 3 || Math.abs(d.vel.y) < 1.5) {
            d.landed = true;
          } else {
            d.vel.y *= -0.45;
            d.vel.x *= 0.5;
            d.vel.z *= 0.5;
          }
        }
        if (ring) ring.position.y = -o.position.y + 0.06;
      } else {
        o.rotation.y += dt * 1.5;
        o.position.y = 0.15 + Math.sin(d.age * 3) * 0.04;
        if (ring) ring.position.y = -o.position.y + 0.06;
      }
      if (pl.dead || d.age < 0.45) continue;
      const dx = pl.pos.x - o.position.x;
      const dz = pl.pos.z - o.position.z;
      const dist = Math.hypot(dx, dz);
      // 자석: 가까우면 빨려옴
      if (dist < 2.2 && d.landed && !d.fullWarned) {
        const s = (2.2 - dist) * 6 * dt;
        o.position.x += (dx / Math.max(0.01, dist)) * s;
        o.position.z += (dz / Math.max(0.01, dist)) * s;
      }
      if (dist < 0.75) this.pickup(d, i);
    }
  }

  private pickup(d: Drop, i: number): void {
    const g = this.g;
    const pl = g.player;
    const at = pl.pos.clone().setY(pl.height + 0.6);
    if (d.gold) {
      pl.data.gold += d.gold;
      g.audio.play('coin', { vol: 0.6 });
      g.dmg.spawn(at, `+${d.gold} G`, 'gold');
    } else if (d.item) {
      if (!addItem(pl.data, d.item)) {
        if (!d.fullWarned) {
          d.fullWarned = true;
          g.hud.warn('가방이 가득 찼습니다');
        }
        return;
      }
      g.audio.play('pickup', { vol: 0.7 });
      const label = d.item.qty > 1 ? `${d.item.name} x${d.item.qty}` : d.item.name;
      g.hud.log(`획득: ${label}`, d.item.rarity === 'rare' ? 'rare' : d.item.rarity === 'magic' ? 'magic' : 'item');
      g.hud.refreshInventory();
    }
    g.fx.burst(d.obj.position, 8, [d.gold ? 0xffd040 : 0xffffff], 2, { grav: 0, size: 0.14, life: 0.3, up: 1.2 });
    this.remove(i);
  }

  private remove(i: number): void {
    const d = this.list[i];
    this.g.scene.remove(d.obj);
    d.obj.traverse((o) => {
      if (o instanceof THREE.Mesh) (o.material as THREE.Material).dispose();
    });
    this.list.splice(i, 1);
  }

  clear(): void {
    for (let i = this.list.length - 1; i >= 0; i--) this.remove(i);
  }
}
