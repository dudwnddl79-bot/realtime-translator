import * as THREE from 'three';
import { skillMult, type SkillDef } from '../config/skills';
import { FEEL } from '../config/feel';
import { dist2, rr, easeInCubic } from '../core/util';
import type { Player } from '../entity/Player';
import type { Monster } from '../entity/Monster';
import type { Game } from '../Game';
import { arrowMesh } from '../entity/Projectiles';

const col = new THREE.Color();
const FIRE = [0xff3a10, 0xff7a20, 0xffb040, 0xffe8a0];

/**
 * 스킬 연출은 세 단계로 이어진다:
 *  1) begin  — 시전 준비: 발밑 마법진, 차징음, 모이는 파티클
 *  2) release — 발동: 궤적/투사체/돌진 + 발동음
 *  3) impact — 피격: Combat 파이프라인 + 범위 연출
 */
export class Skills {
  constructor(private g: Game) {}

  private monstersIn(at: THREE.Vector3, r: number): Monster[] {
    return this.g.monsters.filter((m) => !m.dead && dist2(m.pos, at) <= r + m.radius);
  }

  begin(p: Player, def: SkillDef, _lv: number, _target: Monster | null, point: THREE.Vector3, setEnd: (end: () => void) => void): void {
    const g = this.g;
    const cast = def.castTime;
    setEnd(g.fx.magicCircle(p.pos, def.color, def.id === 'meteor' ? 1.6 : 1.15, cast + 0.6, def.id === 'whirlwind' ? 6 : 2));
    if (cast >= 0.3) g.audio.play('charge_up', { pos: p.pos, vol: 0.55, rate: 0.7 / cast });
    if (def.id === 'meteor') {
      // 낙하 지점을 미리 보여줌
      g.fx.magicCircle(point, 0xff6020, def.radius, cast + 1.0, -1.2);
    }
    // 무기 끝으로 빛이 모여듦
    const n = Math.round(cast * 60);
    for (let i = 0; i < n; i++) {
      g.timers.after((i / n) * cast, () => {
        if (!p.cast) return;
        const tip = p.rig.tip.getWorldPosition(new THREE.Vector3());
        const a = rr(0, Math.PI * 2);
        const r = rr(0.8, 1.5);
        const from = tip.clone().add(new THREE.Vector3(Math.cos(a) * r, rr(-0.5, 0.8), Math.sin(a) * r));
        col.setHex(Math.random() < 0.3 ? 0xffffff : def.color);
        const tt = 0.18;
        g.fx.particles.emit({ x: from.x, y: from.y, z: from.z, vx: (tip.x - from.x) / tt, vy: (tip.y - from.y) / tt, vz: (tip.z - from.z) / tt, life: tt, size: 0.18, sizeEnd: 0.06, color: col, grav: 0, drag: 0 });
      });
    }
  }

  release(p: Player, def: SkillDef, lv: number, target: Monster | null, point: THREE.Vector3): void {
    const mult = skillMult(def, lv);
    switch (def.id) {
      case 'power_strike': return this.powerStrike(p, def, mult, target);
      case 'whirlwind': return this.whirlwind(p, def, mult);
      case 'charge': return this.charge(p, def, mult, target);
      case 'fireball': return this.fireball(p, def, mult, target);
      case 'meteor': return this.meteor(p, def, mult, point);
      case 'chain_lightning': return this.chain(p, def, mult, target);
      case 'piercing_shot': return this.piercing(p, def, mult, target);
      case 'arrow_rain': return this.arrowRain(p, def, mult, point);
      case 'multishot': return this.multishot(p, def, mult, target);
    }
  }

  // ---------------- 궁수 ----------------
  /** 관통 사격: 직선으로 날아가며 경로 위의 모든 적을 꿰뚫는다 */
  private piercing(p: Player, def: SkillDef, mult: number, m: Monster | null): void {
    const g = this.g;
    if (!m || m.dead) return;
    const start = p.rig.tip.getWorldPosition(new THREE.Vector3());
    start.y = 0.95;
    const dir = new THREE.Vector3().subVectors(m.pos, p.pos).setY(0).normalize();
    const len = 13;
    const a = arrowMesh(def.color);
    a.obj.scale.setScalar(1.7);
    a.obj.position.copy(start);
    a.obj.lookAt(start.clone().add(dir));
    const hit = new Set<Monster>();
    g.audio.play('bow_release', { pos: p.pos, vol: 1, rate: 0.75 });
    g.audio.play('swing_heavy', { pos: p.pos, vol: 0.7, rate: 1.3 });
    g.fx.ring(p.pos.clone(), def.color, 1.8, 0.3);
    g.cam.addTrauma(0.2);
    const cur = new THREE.Vector3();
    g.fx.custom(a.obj, len / 32, (pr) => {
      cur.copy(start).addScaledVector(dir, len * pr);
      a.obj.position.copy(cur);
      for (let i = 0; i < 4; i++) {
        col.setHex(i % 2 ? def.color : 0xffffff);
        g.fx.particles.emit({ x: cur.x + rr(-0.06, 0.06), y: cur.y + rr(-0.06, 0.06), z: cur.z + rr(-0.06, 0.06), vx: -dir.x * 2 + rr(-0.5, 0.5), vy: rr(-0.3, 0.3), vz: -dir.z * 2 + rr(-0.5, 0.5), life: rr(0.2, 0.35), size: rr(0.15, 0.28), sizeEnd: 0.03, color: col, grav: 0, drag: 2 });
      }
      for (const o of g.monsters) {
        if (o.dead || hit.has(o)) continue;
        if (dist2(o.pos, cur) <= def.radius + o.radius) {
          hit.add(o);
          g.combat.playerHits(o, { mult, tier: 'skill', material: 'pierce', color: def.color, knock: 8, from: cur.clone().addScaledVector(dir, -1), quiet: hit.size > 1 });
        }
      }
      if (!g.grid.canWalkWorld(cur.x, cur.z) && pr > 0.05) a.obj.visible = false;
    }, () => a.dispose());
  }

  /** 화살 비: 지정 지역에 10차례 화살이 쏟아진다 */
  private arrowRain(p: Player, def: SkillDef, mult: number, point: THREE.Vector3): void {
    const g = this.g;
    const at = point.clone().setY(0);
    g.audio.play('bow_release', { pos: p.pos, vol: 1, rate: 0.9 });
    // 하늘로 솟구치는 빛줄기
    const up = p.rig.tip.getWorldPosition(new THREE.Vector3());
    for (let i = 0; i < 24; i++) {
      col.setHex(i % 2 ? def.color : 0xffffff);
      g.fx.particles.emit({ x: up.x, y: up.y, z: up.z, vx: rr(-1, 1), vy: rr(14, 20), vz: rr(-1, 1), life: 0.35, size: rr(0.12, 0.2), sizeEnd: 0.05, color: col, grav: 0, drag: 0 });
    }
    g.fx.magicCircle(at, def.color, def.radius, 1.9, 0.8);
    const waves = 10;
    g.timers.after(0.35, () => g.audio.play('arrow_rain', { pos: at, vol: 1 }));
    for (let w = 0; w < waves; w++) {
      g.timers.after(0.35 + w * 0.12, () => {
        for (let k = 0; k < 4; k++) {
          const a = rr(0, Math.PI * 2);
          const r = Math.sqrt(Math.random()) * def.radius;
          const land = new THREE.Vector3(at.x + Math.cos(a) * r, 0.1, at.z + Math.sin(a) * r);
          const from = land.clone().add(new THREE.Vector3(-1.2, 8, -1.2));
          const ar = arrowMesh(def.color);
          ar.obj.position.copy(from);
          ar.obj.lookAt(land);
          g.fx.custom(ar.obj, 0.16, (pr) => ar.obj.position.lerpVectors(from, land, pr), () => {
            ar.dispose();
            g.fx.burst(land, 5, [0xb0a080, def.color], 2, { up: 1.2, grav: 12, size: 0.12, life: 0.3 });
          });
        }
        const targets = this.monstersIn(at, def.radius);
        targets.forEach((t, k) => g.combat.playerHits(t, { mult, tier: 'skill', material: 'pierce', color: def.color, knock: 1.5, from: at, quiet: k > 0 || w % 3 !== 0 }));
      });
    }
  }

  /** 다발 사격: 대상과 주변 적 최대 5명에게 유도 화살 */
  private multishot(p: Player, def: SkillDef, mult: number, m: Monster | null): void {
    const g = this.g;
    if (!m || m.dead) return;
    const others = g.monsters
      .filter((o) => !o.dead && o !== m && dist2(o.pos, m.pos) <= def.radius)
      .sort((a, b) => dist2(a.pos, m.pos) - dist2(b.pos, m.pos))
      .slice(0, 4);
    const targets = [m, ...others];
    const tip = p.rig.tip.getWorldPosition(new THREE.Vector3());
    g.audio.play('bow_release', { pos: p.pos, vol: 1, rate: 1.1 });
    g.timers.after(0.04, () => g.audio.play('bow_release', { pos: p.pos, vol: 0.7, rate: 1.25 }));
    for (let i = 0; i < 5; i++) {
      const t = targets[i % targets.length];
      // 부채꼴로 퍼져 나간 뒤 유도
      const side = new THREE.Vector3(Math.cos(p.facing), 0, -Math.sin(p.facing)).multiplyScalar((i - 2) * 0.25);
      const from = tip.clone().add(side);
      g.timers.after(i * 0.03, () => {
        g.projectiles.playerArrow(from, t, () => g.combat.playerHits(t, { mult, tier: 'skill', material: 'pierce', color: def.color, knock: 4, quiet: i > 0 }), def.color, 20);
      });
    }
  }

  // ---------------- 전사 ----------------
  private powerStrike(p: Player, def: SkillDef, mult: number, m: Monster | null): void {
    const g = this.g;
    g.audio.play('swing_heavy', { pos: p.pos, vol: 0.9 });
    const c = p.center().setY(1.0);
    g.fx.slash(c, p.facing, { radius: 1.6, width: 0.75, tilt: Math.PI / 2, color: def.color, life: 0.3 });
    if (!m || m.dead || p.edgeDist(m) > def.range + 0.9) return;
    g.timers.after(0.05, () => {
      if (m.dead) return;
      const at = m.pos.clone();
      g.combat.playerHits(m, { mult, tier: 'skill', material: 'metal', color: def.color, knock: 11, stun: 0.5 });
      g.fx.ring(at, def.color, 2.4, 0.4);
      g.fx.ring(at, 0xffffff, 1.4, 0.25);
      g.fx.burst(at.clone().setY(0.15), 26, [0x9a8060, 0x6a5a48, def.color], 6, { up: 1.3, grav: 20, size: 0.2, life: 0.6 });
      g.fx.light(at, def.color, 10, 0.3);
      g.audio.play('shockwave', { pos: at, vol: 0.6, rate: 1.3 });
    });
  }

  private whirlwind(p: Player, def: SkillDef, mult: number): void {
    const g = this.g;
    p.spin = 0;
    g.audio.play('whirl', { pos: p.pos, vol: 1 });
    const hits = 3;
    for (let i = 0; i < hits; i++) {
      g.timers.after(i * 0.22, () => {
        if (p.dead) return;
        const c = p.center().setY(0.85);
        g.fx.slash(c, p.facing, { radius: def.radius, width: 0.9, arc: Math.PI * 1.9, tilt: 0, color: def.color, life: 0.26, flip: i % 2 === 1 });
        g.fx.ring(p.pos.clone(), def.color, def.radius + 0.3, 0.3);
        const targets = this.monstersIn(p.pos, def.radius);
        targets.forEach((m, k) => g.combat.playerHits(m, { mult, tier: 'skill', material: 'metal', color: def.color, knock: 5, quiet: k > 0 }));
        if (!targets.length) g.audio.play('swing', { pos: p.pos, vol: 0.6, rate: 0.9 });
      });
    }
    g.timers.after(hits * 0.22, () => {
      p.spin = -1;
    });
  }

  private charge(p: Player, def: SkillDef, mult: number, m: Monster | null): void {
    const g = this.g;
    if (!m || m.dead) return;
    const dir = new THREE.Vector3().subVectors(m.pos, p.pos).setY(0);
    const dist = dir.length();
    dir.normalize();
    const stop = Math.max(0, dist - m.radius - p.radius - 0.15);
    const to = p.pos.clone().addScaledVector(dir, stop);
    if (!g.grid.los(p.pos.x, p.pos.z, to.x, to.z, 0.3)) {
      g.hud.warn('돌진 경로가 막혀 있습니다');
      p.data.mp += def.mp;
      p.cooldowns.set(def.id, 0);
      return;
    }
    g.audio.play('dash', { pos: p.pos, vol: 1 });
    p.faceTo(to.x, to.z);
    const dur = Math.max(0.08, stop / 24);
    // 잔상 파티클
    const trailObj = new THREE.Object3D();
    g.fx.custom(trailObj, dur, () => {
      for (let i = 0; i < 4; i++) {
        col.setHex(i % 2 ? def.color : 0xffffff);
        g.fx.particles.emit({ x: p.pos.x + rr(-0.25, 0.25), y: rr(0.2, 1.3), z: p.pos.z + rr(-0.25, 0.25), vx: -dir.x * 3, vy: 0.4, vz: -dir.z * 3, life: rr(0.2, 0.4), size: rr(0.18, 0.32), color: col, grav: 0, drag: 3 });
      }
    });
    p.dash = {
      from: p.pos.clone(),
      to,
      t: 0,
      dur,
      onArrive: () => {
        const at = p.pos.clone().addScaledVector(dir, 0.6);
        g.cam.addTrauma(0.55);
        g.cam.punch(0.04);
        g.audio.play('shockwave', { pos: at, vol: 1 });
        g.audio.duck(1);
        g.fx.ring(at, def.color, def.radius + 0.6, 0.45);
        g.fx.ring(at, 0xffffff, def.radius, 0.3, { delay: 0.05 });
        g.fx.burst(at.clone().setY(0.2), 40, [0x8a7a68, def.color, 0xffd0a0], 7, { up: 1.2, grav: 18, size: 0.24, life: 0.7 });
        g.fx.light(at, def.color, 12, 0.35);
        g.fx.slash(p.center().setY(0.9), p.facing, { radius: 1.5, width: 0.7, tilt: Math.PI / 2 - 0.4, color: def.color, life: 0.25 });
        const targets = this.monstersIn(at, def.radius);
        targets.forEach((t, k) => g.combat.playerHits(t, { mult, tier: 'skill', material: 'metal', color: def.color, knock: 7, from: p.pos, stun: 1.3, quiet: k > 0 }));
      },
    };
  }

  // ---------------- 마법사 ----------------
  private fireball(p: Player, def: SkillDef, mult: number, m: Monster | null): void {
    const g = this.g;
    if (!m || m.dead) return;
    const from = p.rig.tip.getWorldPosition(new THREE.Vector3());
    g.audio.play('fire_cast', { pos: p.pos, vol: 1 });
    g.fx.burst(from, 14, FIRE, 3, { grav: 0, size: 0.25, life: 0.3 });
    g.projectiles.fireball(from, m, () => this.explode(m.pos.clone(), def.radius, mult, def.color, 0.8, 'fire'));
  }

  /** 화염 폭발 (화염구/메테오 공통) */
  private explode(at: THREE.Vector3, radius: number, mult: number, color: number, scale: number, material: 'fire'): void {
    const g = this.g;
    const c = at.clone().setY(0.5);
    g.fx.burst(c, Math.round(60 * scale), FIRE, 9 * scale, { up: 1.1, grav: 4, size: 0.42 * scale + 0.1, life: 0.65, drag: 3.5 });
    g.fx.burst(c, Math.round(20 * scale), [0x3a3030, 0x555050], 4 * scale, { up: 1.5, grav: -1.5, size: 0.6 * scale, life: 1.1, drag: 2 });
    g.fx.ring(at, 0xffa040, radius + 0.5, 0.4);
    g.fx.ring(at, 0xffffff, radius * 0.7, 0.25);
    g.fx.flash(at, 0xff8030, radius * 1.6, 0.35);
    g.fx.light(at, 0xff7a30, 16 * scale, 0.45, 12);
    g.fx.scorch(at, radius * 0.9);
    g.audio.play('explosion', { pos: at, vol: 0.75 + scale * 0.25 });
    g.cam.addTrauma(0.35 * scale + 0.1);
    g.audio.duck(scale);
    const targets = this.monstersIn(at, radius);
    targets.forEach((t, k) => g.combat.playerHits(t, { mult, tier: 'skill', material, color, knock: 7 * scale, from: at, quiet: k > 0 }));
  }

  private meteor(_p: Player, def: SkillDef, mult: number, point: THREE.Vector3): void {
    const g = this.g;
    const at = point.clone().setY(0);
    const fall = 0.8;
    g.audio.play('meteor_fall', { pos: at, vol: 1, rate: 1 / fall });
    g.fx.telegraph(at, def.radius, fall, 0xff7a20);
    // 운석 본체
    const grp = new THREE.Group();
    const rock = new THREE.Mesh(new THREE.IcosahedronGeometry(0.7, 0), new THREE.MeshStandardMaterial({ color: 0x3a2018, emissive: 0xff4010, emissiveIntensity: 1.6, flatShading: true }));
    const halo = new THREE.Mesh(new THREE.SphereGeometry(1.2, 12, 10), new THREE.MeshBasicMaterial({ color: 0xff6a20, transparent: true, opacity: 0.4, blending: THREE.AdditiveBlending, depthWrite: false }));
    grp.add(rock, halo);
    const start = at.clone().add(new THREE.Vector3(-7, 16, -7));
    grp.position.copy(start);
    g.fx.custom(grp, fall, (pr) => {
      const e = easeInCubic(pr);
      grp.position.lerpVectors(start, at, e);
      rock.rotation.x += 0.3;
      rock.rotation.y += 0.2;
      for (let i = 0; i < 5; i++) {
        col.setHex(FIRE[i % 4]);
        g.fx.particles.emit({ x: grp.position.x + rr(-0.4, 0.4), y: grp.position.y + rr(-0.4, 0.4), z: grp.position.z + rr(-0.4, 0.4), vx: rr(-1, 1), vy: rr(0, 2), vz: rr(-1, 1), life: rr(0.3, 0.6), size: rr(0.4, 0.8), sizeEnd: 0.1, color: col, grav: -1, drag: 2 });
      }
    }, () => {
      rock.geometry.dispose();
      (rock.material as THREE.Material).dispose();
      halo.geometry.dispose();
      (halo.material as THREE.Material).dispose();
      // 착탄: 거대 폭발 + 지면 파편 + 다중 충격파
      this.explode(at, def.radius, mult, def.color, 1.6, 'fire');
      g.fx.ring(at, 0xffd080, def.radius + 2.2, 0.7, { delay: 0.08 });
      g.fx.ring(at, 0xff6020, def.radius + 3.5, 0.9, { delay: 0.16 });
      g.fx.pillar(at, 0xff7a20, def.radius * 0.6, 6, 0.5);
      g.fx.burst(at.clone().setY(0.2), 50, [0x6a5040, 0x4a3a30, 0x8a7060], 10, { up: 1.4, grav: 22, size: 0.25, life: 1.0 });
      g.audio.play('shockwave', { pos: at, vol: 1 });
      g.audio.play('impact_heavy', { pos: at, vol: 1, rate: 0.6 });
      g.cam.addTrauma(0.6);
      g.cam.punch(FEEL.zoomPunch.crit);
      g.slowmo(0.12, 0.35);
      for (const m of this.monstersIn(at, def.radius)) m.stun(0.6);
    });
  }

  private chain(p: Player, def: SkillDef, mult: number, first: Monster | null): void {
    const g = this.g;
    if (!first || first.dead) return;
    const hit = new Set<Monster>();
    let from = p.rig.tip.getWorldPosition(new THREE.Vector3());
    let cur: Monster | null = first;
    let k = 0;
    const jump = (): void => {
      if (!cur || cur.dead || k >= 5) return;
      const m: Monster = cur;
      hit.add(m);
      const to = m.center();
      g.fx.lightning(from, to, def.color, 0.3);
      g.fx.light(to, 0x9fd8ff, 9, 0.2);
      g.audio.play('lightning_zap', { pos: m.pos, vol: k === 0 ? 1 : 0.7 });
      g.combat.playerHits(m, { mult: mult * Math.pow(0.85, k), tier: 'skill', material: 'lightning', color: def.color, knock: 3, stun: 0.3, quiet: k > 1 });
      g.fx.burst(to, 14, [0xcfefff, 0x6fb8ff], 5, { grav: 0, size: 0.16, life: 0.25 });
      from = to;
      k++;
      let best: Monster | null = null;
      let bd = def.radius;
      for (const o of g.monsters) {
        if (o.dead || hit.has(o)) continue;
        const d = dist2(o.pos, m.pos);
        if (d < bd) {
          bd = d;
          best = o;
        }
      }
      cur = best;
      if (cur) g.timers.after(0.09, jump);
    };
    g.audio.play('bolt_cast', { pos: p.pos, vol: 0.8, rate: 0.7 });
    jump();
  }

  // ---------------- 보스 패턴 판정 ----------------
  bossQuake(m: Monster, at: THREE.Vector3, R: number): void {
    const g = this.g;
    g.audio.play('shockwave', { pos: at, vol: 1, rate: 0.8 });
    g.audio.play('golem_die', { pos: at, vol: 0.45, rate: 1.6 });
    g.cam.addTrauma(0.75);
    g.cam.punch(0.05);
    g.audio.duck(1);
    for (let i = 0; i < 3; i++) g.fx.ring(at, i === 0 ? 0xffffff : 0xff7040, R * (0.6 + i * 0.3), 0.55, { delay: i * 0.08 });
    g.fx.burst(at.clone().setY(0.2), 90, [0x7a6a5a, 0x5a4a3a, 0xff7040], 12, { up: 1.3, grav: 20, size: 0.28, life: 1.0 });
    g.fx.light(at, 0xff7040, 14, 0.4, 14);
    const pl = g.player;
    if (!pl.dead && dist2(pl.pos, at) <= R + pl.radius) g.combat.monsterHits(m, 1.6, 9);
  }

  bossRock(m: Monster, at: THREE.Vector3, r: number): void {
    const g = this.g;
    const rock = new THREE.Mesh(new THREE.DodecahedronGeometry(0.6, 0), new THREE.MeshStandardMaterial({ color: 0x6a5a4a, flatShading: true }));
    const start = at.clone().setY(9);
    rock.position.copy(start);
    g.fx.custom(rock, 0.22, (pr) => {
      rock.position.lerpVectors(start, at, pr * pr);
      rock.rotation.x += 0.4;
    }, () => {
      rock.geometry.dispose();
      (rock.material as THREE.Material).dispose();
      g.fx.burst(at.clone().setY(0.2), 34, [0x7a6a5a, 0x4a3a30, 0xb0a090], 8, { up: 1.3, grav: 22, size: 0.26, life: 0.8 });
      g.fx.ring(at, 0xffb070, r + 0.4, 0.35);
      g.audio.play('impact_heavy', { pos: at, vol: 0.9, rate: 0.75 });
      g.audio.play('mat_blunt', { pos: at, vol: 0.9, rate: 0.6 });
      g.cam.addTrauma(0.3);
      const pl = g.player;
      if (!pl.dead && dist2(pl.pos, at) <= r + pl.radius) g.combat.monsterHits(m, 1.3, 4);
    });
  }
}
