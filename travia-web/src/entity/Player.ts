import * as THREE from 'three';
import { CLASSES, type ClassDef } from '../config/classes';
import { SKILLS, type SkillDef } from '../config/skills';
import { calcStats, type PlayerData, type Stats } from '../state/PlayerState';
import { dist2, rr } from '../core/util';
import type { P2 } from '../world/Grid';
import { T } from '../world/Grid';
import { Entity } from './Entity';
import { buildModel } from './models';
import type { Monster } from './Monster';
import type { Npc } from './Npc';
import type { Game } from '../Game';

interface CastState {
  def: SkillDef;
  lv: number;
  target: Monster | null;
  point: THREE.Vector3;
  t: number;
  dur: number;
  released: boolean;
  recover: number;
  endCircle?: () => void;
}

interface Pending {
  def: SkillDef;
  lv: number;
  target: Monster | null;
  point: THREE.Vector3;
}

export interface Dash {
  from: THREE.Vector3;
  to: THREE.Vector3;
  t: number;
  dur: number;
  onArrive: () => void;
}

const tmpV = new THREE.Vector3();

export class Player extends Entity {
  readonly cls: ClassDef;
  stats!: Stats;
  path: P2[] = [];
  target: Monster | null = null;
  interact: Npc | null = null;
  private attackP = -1;
  private attackHit = false;
  private attackCd = 0;
  cast: CastState | null = null;
  private pending: Pending | null = null;
  readonly cooldowns = new Map<string, number>();
  dash: Dash | null = null;
  spin = -1;
  private repathT = 0;
  private footT = 0;
  /** 마지막 전투 행동 이후 경과 (BGM 전투 레이어 판단) */
  combatT = 99;
  respawnT = 0;
  invincible = false;

  constructor(
    readonly data: PlayerData,
    private g: Game,
  ) {
    super(buildModel(data.cls === 'mage' ? 'mage' : data.cls === 'archer' ? 'archer' : 'warrior'), 0.35);
    // 건물/나무에 가려져도 보이는 실루엣 + 금빛 외곽광
    this.addSilhouette(0x3a7ad8);
    this.rig.baseRim.setRGB(0.32, 0.28, 0.18);
    this.rig.rim.copy(this.rig.baseRim);
    this.cls = CLASSES[data.cls];
    this.recalc();
  }

  recalc(): void {
    this.stats = calcStats(this.data);
    this.maxHp = this.stats.maxHp;
    this.data.hp = Math.min(this.data.hp, this.stats.maxHp);
    this.data.mp = Math.min(this.data.mp, this.stats.maxMp);
    this.hp = this.data.hp;
  }

  get mp(): number {
    return this.data.mp;
  }

  /** 공격 사거리 판정: 내 가장자리 ~ 대상 가장자리 */
  edgeDist(e: Entity): number {
    return dist2(this.pos, e.pos) - this.radius - e.radius;
  }

  // ---------------- 명령 ----------------
  moveTo(p: THREE.Vector3): boolean {
    if (this.dead) return false;
    this.target = null;
    this.interact = null;
    this.pending = null;
    const path = this.g.grid.findPath(this.pos.x, this.pos.z, p.x, p.z);
    if (!path) return false;
    this.path = path;
    return true;
  }

  attack(m: Monster): void {
    if (this.dead || m.dead) return;
    this.interact = null;
    this.pending = null;
    if (this.target !== m) {
      this.target = m;
      this.path = [];
    }
  }

  talk(n: Npc): void {
    if (this.dead) return;
    this.target = null;
    this.pending = null;
    this.interact = n;
    this.path = [];
  }

  /** 스킬 사용 요청: 사거리 밖이면 다가간 뒤 시전 */
  useSkill(id: string, hoverMonster: Monster | null, hoverPoint: THREE.Vector3 | null): void {
    const def = SKILLS[id];
    if (!def || this.dead) return;
    const lv = this.data.skillLv[id] ?? 0;
    const ui = this.g.hud;
    if (this.data.level < def.reqLevel || lv <= 0) {
      ui.warn(`${def.name}: 레벨 ${def.reqLevel}부터 사용할 수 있습니다`);
      return;
    }
    if ((this.cooldowns.get(id) ?? 0) > 0) {
      ui.warn(`${def.name}: 재사용 대기 중`);
      return;
    }
    if (this.data.mp < def.mp) {
      ui.warn('마나가 부족합니다');
      return;
    }
    if (this.cast || this.dash || this.spin >= 0) return;
    let target: Monster | null = null;
    const point = new THREE.Vector3();
    if (def.target === 'enemy') {
      target = hoverMonster && !hoverMonster.dead ? hoverMonster : this.target && !this.target.dead ? this.target : null;
      if (!target) {
        ui.warn('대상을 지정하세요 (몬스터에 마우스를 올리고 사용)');
        return;
      }
      point.copy(target.pos);
    } else if (def.target === 'ground') {
      if (hoverPoint) point.copy(hoverPoint);
      else if (this.target && !this.target.dead) point.copy(this.target.pos);
      else {
        ui.warn('위치를 지정하세요');
        return;
      }
    } else point.copy(this.pos);
    this.pending = { def, lv, target, point };
    this.interact = null;
    if (target) this.target = target;
    this.path = [];
  }

  private inSkillRange(p: Pending): boolean {
    if (p.def.target === 'self') return true;
    if (p.target) return this.edgeDist(p.target) <= p.def.range;
    return dist2(this.pos, p.point) <= p.def.range;
  }

  private startCast(p: Pending): void {
    this.data.mp -= p.def.mp;
    this.cooldowns.set(p.def.id, p.def.cd);
    this.faceTo(p.point.x, p.point.z);
    this.attackP = -1;
    this.anim.attack = -1;
    this.path = [];
    // 회오리 베기는 회전 자체가 후딜이므로 별도 회복 모션 없음
    const recover = p.def.id === 'whirlwind' ? 0 : 0.18;
    const c: CastState = { def: p.def, lv: p.lv, target: p.target, point: p.point.clone(), t: 0, dur: p.def.castTime, released: false, recover };
    this.cast = c;
    this.combatT = 0;
    this.g.skills.begin(this, c.def, c.lv, c.target, c.point, (end) => (c.endCircle = end));
  }

  // ---------------- 갱신 ----------------
  update(dt: number, realDt: number): void {
    const g = this.g;
    if (this.baseUpdate(dt, realDt, g.grid)) return;
    for (const [k, v] of this.cooldowns) this.cooldowns.set(k, Math.max(0, v - dt));
    this.combatT += dt;
    this.hp = this.data.hp;

    if (this.dead) {
      this.anim.moving = false;
      this.animateRig();
      return;
    }

    // 자연 회복 (비전투 중 더 빠르게)
    const rest = this.combatT > 5 ? 3 : 1;
    this.data.hp = Math.min(this.stats.maxHp, this.data.hp + this.stats.maxHp * 0.006 * rest * dt);
    this.data.mp = Math.min(this.stats.maxMp, this.data.mp + this.stats.maxMp * 0.012 * rest * dt);
    this.hp = this.data.hp;

    let moving = false;

    if (this.dash) {
      const d = this.dash;
      d.t += dt;
      const p = Math.min(1, d.t / d.dur);
      this.pos.lerpVectors(d.from, d.to, p);
      this.anim.moving = true;
      this.anim.walkPhase += dt * 30;
      if (p >= 1) {
        this.dash = null;
        d.onArrive();
      }
      this.animateRig();
      return;
    }

    if (this.spin >= 0) {
      this.rig.root.rotation.y += dt * 22;
      this.facing = this.rig.root.rotation.y;
      this.targetFacing = this.facing;
      this.anim.spin = this.spin;
      this.animateRig();
      return;
    }
    this.anim.spin = -1;

    if (this.cast) {
      const c = this.cast;
      c.t += dt;
      if (c.target && !c.target.dead) this.faceTo(c.target.pos.x, c.target.pos.z);
      this.anim.cast = Math.min(1, c.t / Math.max(0.01, c.dur));
      if (!c.released && c.t >= c.dur) {
        c.released = true;
        c.endCircle?.();
        g.skills.release(this, c.def, c.lv, c.target, c.point);
      }
      if (c.released) {
        // 발동 후 회복 구간: 전사는 내려치기 모션, 마법사는 팔을 내림
        const rp = Math.min(1, (c.t - c.dur) / c.recover);
        if (this.cls.id === 'warrior') {
          this.anim.cast = -1;
          this.anim.attack = 0.45 + 0.55 * rp;
        } else this.anim.cast = 1 - rp * 0.4;
      }
      if (c.released && c.t >= c.dur + c.recover) {
        this.cast = null;
        this.anim.cast = -1;
        this.anim.attack = -1;
      }
      this.anim.moving = false;
      this.animateRig();
      return;
    }

    if (this.pending) {
      const p = this.pending;
      if (p.target && p.target.dead) {
        this.pending = null;
      } else {
        if (p.target) p.point.copy(p.target.pos);
        if (this.inSkillRange(p)) {
          this.pending = null;
          this.startCast(p);
          this.animateRig();
          return;
        }
        this.chase(p.point, dt);
      }
    } else if (this.target) {
      const m = this.target;
      if (m.dead) {
        this.target = null;
        this.attackP = -1;
      } else {
        const inRange = this.edgeDist(m) <= this.cls.range;
        if (inRange || this.attackP >= 0) {
          this.path = [];
          this.faceTo(m.pos.x, m.pos.z);
          this.combatT = 0;
          this.updateAttack(dt, m);
        } else {
          this.chase(m.pos, dt);
        }
      }
    } else if (this.interact) {
      const n = this.interact;
      if (dist2(this.pos, n.pos) <= 1.9) {
        this.path = [];
        this.interact = null;
        this.faceTo(n.pos.x, n.pos.z);
        n.faceTo(this.pos.x, this.pos.z);
        g.hud.openNpc(n);
      } else this.chase(n.pos, dt);
    }

    if (this.attackCd > 0) this.attackCd -= dt;
    if (!this.target || this.target.dead) {
      if (this.attackP >= 0) this.updateAttack(dt, null);
    }

    // 경로 따라 이동
    if (this.path.length && this.attackP < 0) {
      moving = this.followPath(dt);
    }
    this.anim.moving = moving;
    if (moving) {
      this.anim.walkPhase += dt * this.stats.speed * 2.3;
      this.footT += dt;
      if (this.footT > 0.31) {
        this.footT = 0;
        const tile = g.grid.tileAtWorld(this.pos.x, this.pos.z);
        g.audio.play(tile === T.Grass ? 'footstep_grass' : 'footstep_stone', { pos: this.pos, vol: 0.45 });
      }
    }
    this.animateRig();
  }

  private chase(p: THREE.Vector3, dt: number): void {
    this.repathT -= dt;
    if (this.repathT <= 0 || !this.path.length) {
      this.repathT = 0.3;
      if (this.g.grid.los(this.pos.x, this.pos.z, p.x, p.z, 0.25)) this.path = [{ x: p.x, z: p.z }];
      else this.path = this.g.grid.findPath(this.pos.x, this.pos.z, p.x, p.z) ?? [];
    }
  }

  private followPath(dt: number): boolean {
    const wp = this.path[0];
    const dx = wp.x - this.pos.x;
    const dz = wp.z - this.pos.z;
    const d = Math.hypot(dx, dz);
    const step = this.stats.speed * dt;
    if (d <= Math.max(0.05, step)) {
      this.pos.x = wp.x;
      this.pos.z = wp.z;
      this.path.shift();
      return this.path.length > 0;
    }
    this.faceTo(wp.x, wp.z);
    const bx = this.pos.x;
    const bz = this.pos.z;
    this.moveBy((dx / d) * step, (dz / d) * step, this.g.grid);
    // 막혀서 못 움직이면 경로 포기 (끼임 방지)
    if (Math.abs(this.pos.x - bx) + Math.abs(this.pos.z - bz) < step * 0.1) this.path = [];
    return true;
  }

  /** 평타 모션 진행 + 타격 프레임 처리 */
  private updateAttack(dt: number, m: Monster | null): void {
    const archer = this.cls.id === 'archer';
    const swing = archer ? 0.6 : this.cls.ranged ? 0.62 : 0.56;
    // 궁수는 시위를 놓는 순간(애니메이션 0.58~0.64)에 발사
    const impactAt = archer ? 0.6 : this.cls.ranged ? 0.48 : 0.47;
    if (this.attackP < 0) {
      if (this.attackCd > 0 || !m) return;
      this.attackP = 0;
      this.attackHit = false;
      if (archer) this.g.audio.play('bow_draw', { pos: this.pos, vol: 0.55 });
      else if (!this.cls.ranged) this.g.audio.play('swing', { pos: this.pos, vol: 0.7, delay: 0.17 });
    }
    this.attackP += dt / swing;
    this.anim.attack = Math.min(1, this.attackP);
    if (!this.attackHit && this.attackP >= impactAt) {
      this.attackHit = true;
      if (m && !m.dead) this.onImpact(m);
    }
    if (this.attackP >= 1) {
      this.attackP = -1;
      this.anim.attack = -1;
      this.attackCd = Math.max(0, 1 / this.stats.aps - swing);
    }
  }

  private onImpact(m: Monster): void {
    const g = this.g;
    if (this.cls.id === 'archer') {
      const from = this.rig.tip.getWorldPosition(tmpV).clone();
      g.audio.play('bow_release', { pos: this.pos, vol: 0.75 });
      g.projectiles.playerArrow(from, m, () => g.combat.playerHits(m, { mult: 1, tier: 'basic', material: 'pierce', color: 0xd8ffc0 }));
      return;
    }
    if (this.cls.ranged) {
      const from = this.rig.tip.getWorldPosition(tmpV).clone();
      g.audio.play('bolt_cast', { pos: this.pos, vol: 0.6 });
      g.projectiles.bolt(from, m, () => g.combat.playerHits(m, { mult: 1, tier: 'basic', material: 'magic', color: 0x7fe0ff }));
      return;
    }
    // 근접: 사거리 약간 여유 (모션 중 대상이 밀려나도 맞게)
    if (this.edgeDist(m) > this.cls.range + 0.7) return;
    const c = this.center();
    const flip = Math.random() < 0.5;
    g.fx.slash(c.setY(0.95), this.facing, { radius: 1.25, width: 0.5, tilt: Math.PI / 2 + rr(-0.35, 0.35), flip, color: 0xcfeaff, life: 0.22 });
    g.combat.playerHits(m, { mult: 1, tier: 'basic', material: 'metal', color: 0xfff2c0 });
  }

  /** 피격 시 시전/이동은 끊기지 않는다 (클래식 MMORPG 스타일) */
  onHurt(): void {
    this.combatT = 0;
  }

  clearOrders(): void {
    this.path = [];
    this.target = null;
    this.interact = null;
    this.pending = null;
    this.attackP = -1;
    this.anim.attack = -1;
    this.cast?.endCircle?.();
    this.cast = null;
    this.anim.cast = -1;
    this.dash = null;
    this.spin = -1;
  }
}
