import * as THREE from 'three';
import { MONSTERS, type MonsterDef, type MonsterId } from '../config/monsters';
import { dist2, rr } from '../core/util';
import type { P2 } from '../world/Grid';
import type { TelegraphHandle } from '../fx/Effects';
import { Entity } from './Entity';
import { buildModel } from './models';
import type { Game } from '../Game';

type State = 'idle' | 'chase' | 'attack' | 'return' | 'cast' | 'dead';

const tmp = new THREE.Vector3();

export class Monster extends Entity {
  readonly spec: MonsterDef;
  readonly level: number;
  atk: number;
  defense: number;
  readonly exp: number;
  readonly home: THREE.Vector3;
  private spawnR: number;
  state: State = 'idle';
  private path: P2[] = [];
  private repathT = 0;
  private wanderT = rr(1, 4);
  private wanderTo: THREE.Vector3 | null = null;
  private attackP = -1;
  private attackHit = false;
  private cdT = 0;
  stunT = 0;
  private deadT = 0;
  private respawnT = 0;
  private cried = false;
  private stepT = 0;
  // 보스 전용
  private patternT = 4;
  private castT = 0;
  private castDur = 0;
  private tele: TelegraphHandle | null = null;
  enraged = false;
  engaged = false;

  constructor(
    id: MonsterId,
    level: number,
    home: THREE.Vector3,
    spawnR: number,
    private g: Game,
  ) {
    const spec = MONSTERS[id];
    super(buildModel(spec.model, spec.tint, spec.scale), spec.radius);
    this.spec = spec;
    this.level = level;
    const L = level - 1;
    this.maxHp = Math.round(spec.hp + spec.hpPer * L);
    this.hp = this.maxHp;
    this.atk = spec.atk + spec.atkPer * L;
    this.defense = spec.def + L * 0.8;
    this.exp = Math.round(spec.exp * (1 + L * 0.18));
    this.home = home.clone();
    this.spawnR = spawnR;
    this.pos.copy(home);
    this.facing = this.targetFacing = rr(0, Math.PI * 2);
  }

  get name(): string {
    return this.spec.name;
  }

  onHurt(): void {
    if (this.state === 'idle' || this.state === 'return') {
      this.state = 'chase';
      this.path = [];
    }
    this.engaged = true;
    if (!this.cried) this.cry();
    // 스턴/공격 모션 중이 아니면 공격 쿨을 조금 미뤄 피격 리액션이 보이게
    this.cdT = Math.max(this.cdT, 0.25);
  }

  private cry(): void {
    this.cried = true;
    this.g.audio.play(this.spec.cry, { pos: this.pos, vol: this.spec.boss ? 1 : 0.75 });
  }

  update(dt: number, realDt: number): void {
    const g = this.g;
    if (this.state === 'dead') {
      this.updateDead(dt);
      return;
    }
    if (this.baseUpdate(dt, realDt, g.grid)) return;
    this.cdT -= dt;
    const pl = g.player;
    const d = dist2(this.pos, pl.pos);
    const edge = d - this.radius - pl.radius;

    if (this.stunT > 0) {
      this.stunT -= dt;
      this.anim.moving = false;
      if (this.attackP >= 0) {
        this.attackP = -1;
        this.anim.attack = -1;
      }
      if (Math.random() < 0.25) {
        const a = g.time * 8 + Math.random();
        g.fx.particles.emit({ x: this.pos.x + Math.cos(a) * 0.35, y: this.height + 0.25, z: this.pos.z + Math.sin(a) * 0.35, vx: 0, vy: 0.3, vz: 0, life: 0.3, size: 0.14, color: new THREE.Color(0xffe066), grav: 0 });
      }
      this.animateRig();
      return;
    }

    let moving = false;
    switch (this.state) {
      case 'idle': {
        if (!pl.dead && d < this.spec.aggro) {
          this.state = 'chase';
          this.engaged = true;
          this.cry();
          break;
        }
        this.wanderT -= dt;
        if (this.wanderT <= 0) {
          this.wanderT = rr(2.5, 6);
          if (this.spawnR > 0) {
            const a = rr(0, Math.PI * 2);
            const r = rr(0, this.spawnR);
            const p = new THREE.Vector3(this.home.x + Math.cos(a) * r, 0, this.home.z + Math.sin(a) * r);
            if (g.grid.canStand(p.x, p.z, this.radius * 0.7)) this.wanderTo = p;
          }
        }
        if (this.wanderTo) {
          moving = this.stepToward(this.wanderTo, this.spec.speed * 0.4, dt);
          if (!moving) this.wanderTo = null;
        }
        break;
      }
      case 'chase': {
        if (pl.dead || dist2(this.pos, this.home) > 17) {
          this.state = 'return';
          this.path = [];
          break;
        }
        if (this.spec.boss) {
          this.patternT -= dt;
          if (this.patternT <= 0 && edge < 7) {
            this.startPattern();
            break;
          }
        }
        if (edge <= this.spec.range) {
          // 원거리: 너무 가까우면 뒤로 물러남
          if (this.spec.ranged && edge < 1.6 && this.cdT > 0.4) {
            tmp.subVectors(this.pos, pl.pos).setY(0).normalize().multiplyScalar(2).add(this.pos);
            moving = this.stepToward(tmp, this.spec.speed * 0.8, dt, true);
            break;
          }
          this.faceTo(pl.pos.x, pl.pos.z);
          if (this.cdT <= 0) {
            this.state = 'attack';
            this.attackP = 0;
            this.attackHit = false;
          }
        } else {
          moving = this.chaseTo(pl.pos, dt);
        }
        break;
      }
      case 'attack': {
        this.faceTo(pl.pos.x, pl.pos.z);
        this.attackP += dt / this.spec.attackTime;
        this.anim.attack = Math.min(1, this.attackP);
        if (!this.attackHit && this.attackP >= this.spec.impactAt) {
          this.attackHit = true;
          this.onImpact(edge);
        }
        if (this.attackP >= 1) {
          this.attackP = -1;
          this.anim.attack = -1;
          this.cdT = this.spec.attackCd * (this.enraged ? 0.7 : 1) * rr(0.85, 1.15);
          this.state = 'chase';
        }
        break;
      }
      case 'cast': {
        this.castT += dt;
        this.anim.cast = Math.min(1, this.castT / this.castDur);
        if (this.castT >= this.castDur + 0.35) {
          this.state = 'chase';
          this.anim.cast = -1;
          this.tele = null;
        }
        break;
      }
      case 'return': {
        this.hp = Math.min(this.maxHp, this.hp + this.maxHp * 0.5 * dt);
        moving = this.chaseTo(this.home, dt, 1.2);
        if (dist2(this.pos, this.home) < 1.5) {
          this.state = 'idle';
          this.hp = this.maxHp;
          this.cried = false;
          this.engaged = false;
        }
        break;
      }
    }
    this.anim.moving = moving;
    if (moving) {
      this.anim.walkPhase += dt * this.spec.speed * (this.spec.model === 'golem' ? 1.6 : 2.6);
      if (this.spec.boss) {
        this.stepT += dt;
        if (this.stepT > 0.55) {
          this.stepT = 0;
          g.audio.play('impact_light', { pos: this.pos, vol: 0.5, rate: 0.6 });
          if (dist2(this.pos, pl.pos) < 9) g.cam.addTrauma(0.08);
        }
      }
    }
    this.animateRig();
  }

  private chaseTo(p: THREE.Vector3, dt: number, speedMul = 1): boolean {
    const g = this.g;
    this.repathT -= dt;
    if (this.repathT <= 0 || !this.path.length) {
      this.repathT = rr(0.35, 0.6);
      if (g.grid.los(this.pos.x, this.pos.z, p.x, p.z, this.radius * 0.6)) this.path = [{ x: p.x, z: p.z }];
      else this.path = g.grid.findPath(this.pos.x, this.pos.z, p.x, p.z, 2500) ?? [];
    }
    if (!this.path.length) return false;
    const wp = this.path[0];
    tmp.set(wp.x, 0, wp.z);
    const moved = this.stepToward(tmp, this.spec.speed * speedMul, dt);
    if (!moved) this.path.shift();
    return true;
  }

  private stepToward(p: THREE.Vector3, speed: number, dt: number, backwards = false): boolean {
    const dx = p.x - this.pos.x;
    const dz = p.z - this.pos.z;
    const d = Math.hypot(dx, dz);
    if (d < 0.08) return false;
    const step = Math.min(d, speed * dt);
    if (!backwards) this.faceTo(p.x, p.z);
    const bx = this.pos.x;
    const bz = this.pos.z;
    this.moveBy((dx / d) * step, (dz / d) * step, this.g.grid);
    if (Math.abs(this.pos.x - bx) + Math.abs(this.pos.z - bz) < step * 0.1) {
      this.wanderTo = null;
      return false;
    }
    return true;
  }

  private onImpact(edge: number): void {
    const g = this.g;
    const pl = g.player;
    if (pl.dead) return;
    if (this.spec.ranged) {
      const from = this.rig.tip.getWorldPosition(new THREE.Vector3());
      g.audio.play('arrow_shot', { pos: this.pos, vol: 0.7 });
      g.projectiles.arrow(from, pl, () => g.combat.monsterHits(this, 1));
      return;
    }
    if (this.spec.boss) {
      // 보스 평타: 앞쪽 지면 강타
      tmp.set(Math.sin(this.facing), 0, Math.cos(this.facing)).multiplyScalar(1.6).add(this.pos);
      g.fx.ring(tmp, 0xffa060, 2.2, 0.4);
      g.fx.burst(tmp.clone().setY(0.2), 26, [0x8a7a68, 0x5a5048, 0xffa060], 6, { up: 1.2, grav: 18, size: 0.26, life: 0.7 });
      g.audio.play('impact_heavy', { pos: tmp, vol: 1, rate: 0.7 });
      g.audio.play('mat_blunt', { pos: tmp, vol: 1, rate: 0.7 });
      g.cam.addTrauma(0.35);
      if (dist2(tmp, pl.pos) < 2.2 + pl.radius) g.combat.monsterHits(this, 1.2, 4);
      return;
    }
    if (edge <= this.spec.range + 0.6) g.combat.monsterHits(this, 1);
  }

  /** 보스 패턴: 예고 범위 → 일정 시간 후 판정 */
  private startPattern(): void {
    const g = this.g;
    const pl = g.player;
    this.state = 'cast';
    this.castT = 0;
    this.patternT = this.enraged ? rr(3.5, 4.5) : rr(5.5, 7);
    const quake = Math.random() < 0.45;
    if (quake) {
      // 자신 주변 지진
      this.castDur = 1.35;
      const at = this.pos.clone();
      const R = 5.2;
      g.audio.play('golem_cry', { pos: this.pos, vol: 0.9 });
      g.audio.play('telegraph', { pos: at, vol: 0.9 });
      this.tele = g.fx.telegraph(at, R, this.castDur, 0xff3020, () => {
        if (this.dead) return;
        g.skills.bossQuake(this, at, R);
      });
    } else {
      // 플레이어 위치에 바위 낙하 3연속
      this.castDur = 1.0;
      g.audio.play('telegraph', { pos: pl.pos, vol: 0.9 });
      for (let i = 0; i < 3; i++) {
        const at = pl.pos.clone().add(new THREE.Vector3(rr(-1.6, 1.6) * (i ? 1 : 0), 0, rr(-1.6, 1.6) * (i ? 1 : 0)));
        const dur = 0.95 + i * 0.28;
        g.fx.telegraph(at, 1.9, dur, 0xff5020, () => {
          if (this.dead) return;
          g.skills.bossRock(this, at, 1.9);
        });
      }
    }
    this.faceTo(pl.pos.x, pl.pos.z);
  }

  stun(sec: number): void {
    if (this.spec.boss) sec *= 0.25;
    if (sec <= 0.05) return;
    this.stunT = Math.max(this.stunT, sec);
    this.g.audio.play('stun', { pos: this.pos, vol: 0.6 });
  }

  die(): void {
    this.dead = true;
    this.state = 'dead';
    this.deadT = 0;
    this.respawnT = this.spec.boss ? 90 : rr(12, 18);
    this.attackP = -1;
    this.anim.attack = -1;
    this.anim.cast = -1;
    this.anim.moving = false;
    this.tele?.cancel();
    this.tele = null;
    this.proxy.visible = false;
  }

  private updateDead(dt: number): void {
    this.deadT += dt;
    this.hitstop = 0;
    // 쓰러지며 가라앉고 투명해짐
    const p = Math.min(1, this.deadT / 0.9);
    this.rig.anim.rotation.x = -p * 0.4;
    this.rig.body.scale.set(1 + p * 0.2, 1 - p * 0.7, 1 + p * 0.2);
    this.setOpacity(1 - p);
    this.knock.multiplyScalar(0.9);
    this.moveBy(this.knock.x * dt, this.knock.z * dt, this.g.grid);
    if (p >= 1) this.rig.root.visible = false;
    this.respawnT -= dt;
    if (this.respawnT <= 0) this.respawn();
  }

  private respawn(): void {
    this.dead = false;
    this.state = 'idle';
    this.hp = this.maxHp;
    this.cried = false;
    this.engaged = false;
    this.enraged = false;
    this.stunT = 0;
    const a = rr(0, Math.PI * 2);
    const r = rr(0, this.spawnR);
    const x = this.home.x + Math.cos(a) * r;
    const z = this.home.z + Math.sin(a) * r;
    if (this.g.grid.canStand(x, z, this.radius * 0.7)) this.pos.set(x, 0, z);
    else this.pos.copy(this.home);
    this.rig.root.visible = true;
    this.rig.anim.rotation.x = 0;
    this.proxy.visible = true;
    this.setOpacity(1);
    this.g.fx.burst(this.pos.clone().setY(0.3), 14, [0xb0a0ff, 0xffffff], 2.5, { up: 1.5, grav: 0, size: 0.2, life: 0.5 });
  }
}
