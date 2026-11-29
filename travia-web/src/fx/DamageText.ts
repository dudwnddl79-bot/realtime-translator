import * as THREE from 'three';
import { FEEL } from '../config/feel';
import { rr } from '../core/util';

export type DmgKind = 'normal' | 'skill' | 'crit' | 'hurt' | 'heal' | 'exp' | 'gold' | 'info' | 'mana';

interface Active {
  el: HTMLDivElement;
  wp: THREE.Vector3;
  t: number;
  life: number;
  ox: number;
  oy: number;
  vx: number;
  vy: number;
  scale: number;
  kind: DmgKind;
}

const tmp = new THREE.Vector3();

/** 월드 좌표에서 튀어오르는 데미지 숫자 (DOM 풀링) */
export class DamageText {
  private pool: HTMLDivElement[] = [];
  private active: Active[] = [];

  constructor(private layer: HTMLElement) {}

  spawn(pos: THREE.Vector3, text: string, kind: DmgKind): void {
    const el = this.pool.pop() ?? document.createElement('div');
    el.className = `dmg dmg-${kind}`;
    el.textContent = text;
    this.layer.appendChild(el);
    const D = FEEL.damageText;
    const scale = kind === 'crit' ? D.critScale : kind === 'skill' ? D.skillScale : kind === 'exp' || kind === 'gold' || kind === 'info' ? 0.8 : 1;
    const floaty = kind === 'exp' || kind === 'gold' || kind === 'info' || kind === 'heal' || kind === 'mana';
    this.active.push({
      el,
      wp: pos.clone(),
      t: 0,
      life: floaty ? 1.3 : D.life,
      // 범위기로 여러 숫자가 동시에 뜰 때 겹치지 않게 흩뿌림
      ox: floaty ? rr(-8, 8) : rr(-26, 26),
      oy: floaty ? 0 : rr(-14, 6),
      vx: floaty ? 0 : rr(-D.spread, D.spread),
      vy: floaty ? -D.rise * 0.9 : -D.rise * (kind === 'crit' ? 4 : 3),
      scale,
      kind,
    });
  }

  update(dt: number, camera: THREE.Camera, w: number, h: number): void {
    const D = FEEL.damageText;
    for (let i = this.active.length - 1; i >= 0; i--) {
      const a = this.active[i];
      a.t += dt;
      const p = a.t / a.life;
      if (p >= 1) {
        a.el.remove();
        this.pool.push(a.el);
        this.active.splice(i, 1);
        continue;
      }
      const floaty = a.kind === 'exp' || a.kind === 'gold' || a.kind === 'info' || a.kind === 'heal' || a.kind === 'mana';
      if (!floaty) a.vy += D.gravity * 4 * dt;
      a.ox += a.vx * dt;
      a.oy += a.vy * dt;
      tmp.copy(a.wp).project(camera);
      const x = (tmp.x * 0.5 + 0.5) * w + a.ox;
      const y = (-tmp.y * 0.5 + 0.5) * h + a.oy;
      // 처음 0.12초 동안 크게 팝 → 기본 크기
      const pop = a.t < 0.12 ? 1 + (1 - a.t / 0.12) * (a.kind === 'crit' ? D.popCrit : D.popNormal) : 1;
      let jx = 0;
      if (a.kind === 'crit' && a.t < 0.25) jx = rr(-3, 3);
      const s = a.scale * pop;
      const alpha = p < 0.65 ? 1 : 1 - (p - 0.65) / 0.35;
      a.el.style.transform = `translate(${x + jx}px, ${y}px) translate(-50%, -50%) scale(${s})`;
      a.el.style.opacity = String(alpha);
    }
  }

  clear(): void {
    for (const a of this.active) {
      a.el.remove();
      this.pool.push(a.el);
    }
    this.active.length = 0;
  }
}
