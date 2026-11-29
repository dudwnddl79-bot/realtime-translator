import * as THREE from 'three';
import { FEEL, type Tier } from '../config/feel';
import type { HitMaterial } from '../config/monsters';
import { rr } from '../core/util';
import type { Monster } from '../entity/Monster';
import type { Game } from '../Game';

export interface HitOpts {
  mult: number;
  tier: Exclude<Tier, 'crit'>;
  material: HitMaterial;
  /** 이펙트 색 */
  color: number;
  /** 넉백 속도 덮어쓰기 */
  knock?: number;
  /** 넉백 방향 기준점 (기본: 플레이어 위치) */
  from?: THREE.Vector3;
  stun?: number;
  /** 범위기 보조 타격: 카메라/덕킹/임팩트음 생략 (여러 마리 동시 타격 시 과포화 방지) */
  quiet?: boolean;
}

const dir = new THREE.Vector3();
const hitPos = new THREE.Vector3();

/**
 * 타격 파이프라인. 데미지 계산 → 히트스톱 → 플래시/스쿼시/넉백 →
 * 카메라 흔들림/줌 펀치 → 파티클/섬광 → 3층 타격음 → BGM 덕킹 → 데미지 숫자 순으로 처리.
 */
export class Combat {
  constructor(private g: Game) {}

  playerHits(m: Monster, o: HitOpts): void {
    const g = this.g;
    if (m.dead) return;
    const pl = g.player;
    const crit = Math.random() < pl.stats.crit;
    let dmg = pl.stats.atk * o.mult * rr(0.9, 1.1) - m.defense * 0.5;
    dmg = Math.max(1, dmg);
    if (crit) dmg *= FEEL.combat.critMult;
    dmg = Math.round(dmg);
    const tier: Tier = crit ? 'crit' : o.tier;
    const react = m.spec.hitReact;

    m.hp -= dmg;
    m.onHurt();

    // 방향 (공격자 → 피격자)
    const from = o.from ?? pl.pos;
    dir.subVectors(m.pos, from).setY(0);
    if (dir.lengthSq() < 1e-6) dir.set(Math.sin(pl.facing), 0, Math.cos(pl.facing));
    dir.normalize();

    // 히트스톱: 피격자 + (근접이면) 공격자
    const hs = FEEL.hitstop[tier] / 1000;
    // 리액션 배율은 스쿼시에는 그대로, 히트스톱에는 0.6~1.2로 제한 (너무 길면 둔해 보임)
    m.hitstop = Math.max(m.hitstop, hs * Math.min(1.2, Math.max(0.6, react)));
    if (!o.quiet && o.material === 'metal') pl.hitstop = Math.max(pl.hitstop, hs * FEEL.hitstop.attackerScale);

    // 플래시 + 스쿼시 + 넉백
    m.flash(0xffffff);
    m.squash.kick(FEEL.squash[tier] * react);
    const kb = (o.knock ?? FEEL.knockback[tier]) * (1 - m.spec.knockResist) * (crit ? 1.25 : 1);
    m.knock.addScaledVector(dir, kb);

    // 카메라
    if (!o.quiet) {
      g.cam.addTrauma(FEEL.shake[tier]);
      if (tier === 'crit') g.cam.punch(FEEL.zoomPunch.crit);
      else if (tier === 'skill') g.cam.punch(FEEL.zoomPunch.skill);
    }

    // 이펙트
    m.center(hitPos).addScaledVector(dir, -m.radius * 0.6);
    g.fx.hitFx(hitPos, dir, tier, crit ? 0xffe08a : o.color);

    // 사운드
    if (o.quiet) {
      const id = o.material === 'metal' ? 'mat_metal' : o.material === 'fire' ? 'mat_fire' : o.material === 'lightning' ? 'mat_lightning' : o.material === 'pierce' ? 'arrow_thunk' : 'mat_flesh';
      g.audio.play(id, { pos: m.pos, vol: 0.55 });
    }
    else g.audio.hit(o.material, tier, hitPos);
    // 몸체 재질 레이어 (골렘 = 돌 소리)
    if (m.spec.body === 'blunt') g.audio.play('mat_blunt', { pos: m.pos, vol: 0.6, rate: 0.8 });
    if (!o.quiet && tier !== 'basic') g.audio.duck(tier === 'crit' ? 1 : 0.7);

    g.dmg.spawn(hitPos.clone().setY(m.height + 0.4), crit ? `${dmg}!` : String(dmg), crit ? 'crit' : tier === 'skill' ? 'skill' : 'normal');

    if (o.stun) m.stun(o.stun);
    if (m.spec.boss && !m.enraged && m.hp < m.maxHp * 0.5) {
      m.enraged = true;
      g.hud.banner('골렘이 분노했다!', 'warn');
      g.audio.play('golem_cry', { pos: m.pos, vol: 1, rate: 0.85 });
      g.fx.burst(m.center(), 40, [0xff5020, 0xffa040], 6, { up: 1, grav: 4, size: 0.3, life: 0.8 });
    }
    if (m.hp <= 0) g.killMonster(m, crit, dir.clone());
  }

  monsterHits(m: Monster, mult: number, knock = 0): void {
    const g = this.g;
    const pl = g.player;
    if (pl.dead || m.dead) return;
    let dmg = m.atk * mult * rr(0.85, 1.15) - pl.stats.def * 0.6;
    dmg = Math.max(1, Math.round(dmg));
    if (pl.invincible) dmg = 0;
    pl.data.hp -= dmg;
    pl.hp = pl.data.hp;
    pl.onHurt();
    dir.subVectors(pl.pos, m.pos).setY(0).normalize();
    pl.flash(0xff4a3a, 140);
    pl.squash.kick(1.6);
    pl.hitstop = Math.max(pl.hitstop, 0.045);
    m.hitstop = Math.max(m.hitstop, 0.035);
    if (knock > 0) pl.knock.addScaledVector(dir, knock);
    g.cam.addTrauma(FEEL.shake.playerHurt * (m.spec.boss ? 1.6 : 1));
    pl.center(hitPos).addScaledVector(dir, -0.2);
    g.fx.sparks(hitPos, dir, 10, 0xff5040, 6);
    g.audio.play('player_hurt', { vol: 0.8 });
    g.audio.play(m.spec.boss ? 'impact_heavy' : 'impact_light', { vol: 0.7 });
    g.dmg.spawn(hitPos.clone().setY(pl.height + 0.3), String(dmg), 'hurt');
    g.hud.hurtVignette();
    if (pl.data.hp <= 0) g.onPlayerDeath();
  }
}
