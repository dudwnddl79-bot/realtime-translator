import type { ModelKind } from '../entity/models';
import type { SfxId } from '../audio/Sfx';

export type MonsterId = 'slime' | 'wolf' | 'goblin' | 'magma_slime' | 'shadow_wolf' | 'cave_goblin' | 'golem';
export type HitMaterial = 'metal' | 'blunt' | 'magic' | 'fire' | 'lightning' | 'flesh' | 'pierce';

export interface DropEntry {
  item: string;
  chance: number;
}

export interface MonsterDef {
  id: MonsterId;
  name: string;
  model: ModelKind;
  tint?: number;
  scale: number;
  radius: number;
  /** 레벨 1 기준 스탯, 레벨당 성장 */
  hp: number;
  hpPer: number;
  atk: number;
  atkPer: number;
  def: number;
  speed: number;
  /** 공격 사거리(가장자리 기준) */
  range: number;
  ranged: boolean;
  attackCd: number;
  /** 공격 모션 길이와 타격 시점(0~1) */
  attackTime: number;
  impactAt: number;
  aggro: number;
  exp: number;
  gold: [number, number];
  /** 넉백 저항 0~1 */
  knockResist: number;
  /** 피격 리액션 배율 (squash, 떨림) */
  hitReact: number;
  /** 몸체 재질 (피격음 소재 레이어) */
  body: HitMaterial;
  cry: SfxId;
  die: SfxId;
  drops: DropEntry[];
  boss?: boolean;
}

export const MONSTERS: Record<MonsterId, MonsterDef> = {
  slime: {
    id: 'slime', name: '초록 슬라임', model: 'slime', tint: 0x6fd36a, scale: 1, radius: 0.42,
    hp: 38, hpPer: 14, atk: 6, atkPer: 2.2, def: 1, speed: 2.1, range: 0.5, ranged: false,
    attackCd: 1.6, attackTime: 0.7, impactAt: 0.55, aggro: 5, exp: 9, gold: [2, 6],
    knockResist: 0, hitReact: 1.5, body: 'flesh', cry: 'slime_cry', die: 'slime_die',
    drops: [{ item: 'jelly', chance: 0.55 }, { item: 'potion_hp', chance: 0.15 }, { item: 'sword_1', chance: 0.04 }, { item: 'staff_1', chance: 0.04 }, { item: 'bow_1', chance: 0.04 }],
  },
  wolf: {
    id: 'wolf', name: '회색 늑대', model: 'wolf', tint: 0x8d8f96, scale: 1, radius: 0.5,
    hp: 70, hpPer: 18, atk: 11, atkPer: 2.8, def: 3, speed: 4.4, range: 0.6, ranged: false,
    attackCd: 1.15, attackTime: 0.55, impactAt: 0.5, aggro: 7, exp: 22, gold: [5, 12],
    knockResist: 0.25, hitReact: 1.0, body: 'flesh', cry: 'wolf_cry', die: 'wolf_die',
    drops: [{ item: 'pelt', chance: 0.5 }, { item: 'potion_hp', chance: 0.18 }, { item: 'armor_1', chance: 0.06 }, { item: 'sword_2', chance: 0.03 }, { item: 'staff_2', chance: 0.03 }, { item: 'bow_2', chance: 0.03 }],
  },
  goblin: {
    id: 'goblin', name: '고블린 궁수', model: 'goblin', tint: 0x77a24a, scale: 0.85, radius: 0.38,
    hp: 52, hpPer: 15, atk: 9, atkPer: 2.5, def: 2, speed: 3.2, range: 6.5, ranged: true,
    attackCd: 1.9, attackTime: 0.8, impactAt: 0.6, aggro: 8, exp: 16, gold: [4, 10],
    knockResist: 0.1, hitReact: 1.2, body: 'flesh', cry: 'goblin_cry', die: 'goblin_die',
    drops: [{ item: 'arrowhead', chance: 0.5 }, { item: 'potion_mp', chance: 0.2 }, { item: 'armor_1', chance: 0.05 }, { item: 'staff_2', chance: 0.03 }, { item: 'bow_2', chance: 0.03 }],
  },
  magma_slime: {
    id: 'magma_slime', name: '용암 슬라임', model: 'slime', tint: 0xff6a2a, scale: 1.35, radius: 0.55,
    hp: 120, hpPer: 20, atk: 14, atkPer: 3, def: 5, speed: 2.3, range: 0.6, ranged: false,
    attackCd: 1.5, attackTime: 0.7, impactAt: 0.55, aggro: 6, exp: 40, gold: [12, 24],
    knockResist: 0.2, hitReact: 1.4, body: 'flesh', cry: 'slime_cry', die: 'slime_die',
    drops: [{ item: 'jelly', chance: 0.6 }, { item: 'potion_hp', chance: 0.25 }, { item: 'potion_mp', chance: 0.2 }, { item: 'armor_2', chance: 0.05 }],
  },
  shadow_wolf: {
    id: 'shadow_wolf', name: '그림자 늑대', model: 'wolf', tint: 0x3b3550, scale: 1.15, radius: 0.55,
    hp: 110, hpPer: 20, atk: 15, atkPer: 3.2, def: 5, speed: 4.8, range: 0.65, ranged: false,
    attackCd: 1.0, attackTime: 0.5, impactAt: 0.5, aggro: 8, exp: 45, gold: [12, 26],
    knockResist: 0.3, hitReact: 1.0, body: 'flesh', cry: 'wolf_cry', die: 'wolf_die',
    drops: [{ item: 'pelt', chance: 0.55 }, { item: 'potion_hp', chance: 0.22 }, { item: 'sword_2', chance: 0.05 }, { item: 'staff_2', chance: 0.05 }, { item: 'bow_2', chance: 0.05 }],
  },
  cave_goblin: {
    id: 'cave_goblin', name: '동굴 고블린', model: 'goblin', tint: 0x5c7a7a, scale: 0.9, radius: 0.4,
    hp: 85, hpPer: 17, atk: 13, atkPer: 3, def: 4, speed: 3.4, range: 7, ranged: true,
    attackCd: 1.6, attackTime: 0.75, impactAt: 0.6, aggro: 9, exp: 38, gold: [10, 22],
    knockResist: 0.1, hitReact: 1.2, body: 'flesh', cry: 'goblin_cry', die: 'goblin_die',
    drops: [{ item: 'arrowhead', chance: 0.5 }, { item: 'potion_mp', chance: 0.25 }, { item: 'armor_2', chance: 0.05 }],
  },
  golem: {
    id: 'golem', name: '타락한 수호 골렘', model: 'golem', tint: 0x7a7468, scale: 1, radius: 1.1,
    hp: 1400, hpPer: 120, atk: 22, atkPer: 4, def: 9, speed: 2.0, range: 1.2, ranged: false,
    attackCd: 2.2, attackTime: 1.1, impactAt: 0.62, aggro: 9, exp: 600, gold: [180, 260],
    knockResist: 0.92, hitReact: 0.45, body: 'blunt', cry: 'golem_cry', die: 'golem_die',
    drops: [{ item: 'golem_core', chance: 1 }, { item: 'sword_3', chance: 0.5 }, { item: 'staff_3', chance: 0.5 }, { item: 'bow_3', chance: 0.5 }, { item: 'armor_3', chance: 0.6 }, { item: 'potion_hp', chance: 1 }],
    boss: true,
  },
};
