import type { HitMaterial } from './monsters';

export type ClassId = 'warrior' | 'mage' | 'archer' | 'cleric';

export interface ClassDef {
  id: ClassId;
  name: string;
  desc: string;
  available: boolean;
  hp: number;
  hpPer: number;
  mp: number;
  mpPer: number;
  atk: number;
  atkPer: number;
  def: number;
  defPer: number;
  /** 초당 평타 횟수 */
  aps: number;
  /** 평타 사거리 (대상 가장자리까지) */
  range: number;
  ranged: boolean;
  speed: number;
  /** 평타 재질 (피격음 소재 레이어) */
  material: HitMaterial;
  skills: string[];
  starterWeapon: string;
}

export const CLASSES: Record<ClassId, ClassDef> = {
  warrior: {
    id: 'warrior', name: '전사', desc: '강철 검과 방패. 높은 체력과 묵직한 근접 타격.',
    available: true, hp: 130, hpPer: 24, mp: 40, mpPer: 5, atk: 14, atkPer: 3.3, def: 6, defPer: 1.5,
    aps: 1.15, range: 0.9, ranged: false, speed: 4.3, material: 'metal',
    skills: ['power_strike', 'whirlwind', 'charge'], starterWeapon: 'sword_0',
  },
  mage: {
    id: 'mage', name: '마법사', desc: '원소 마법으로 멀리서 적을 쓸어버리는 화력.',
    available: true, hp: 85, hpPer: 14, mp: 110, mpPer: 13, atk: 16, atkPer: 3.7, def: 3, defPer: 0.8,
    aps: 0.95, range: 7, ranged: true, speed: 4.1, material: 'magic',
    skills: ['fireball', 'meteor', 'chain_lightning'], starterWeapon: 'staff_0',
  },
  archer: {
    id: 'archer', name: '궁수', desc: '장궁으로 멀리서 꿰뚫는 사냥꾼. 빠른 연사와 넓은 화살 비.',
    available: true, hp: 100, hpPer: 17, mp: 70, mpPer: 9, atk: 15, atkPer: 3.5, def: 4, defPer: 1.1,
    aps: 1.25, range: 7.5, ranged: true, speed: 4.5, material: 'pierce',
    skills: ['piercing_shot', 'arrow_rain', 'multishot'], starterWeapon: 'bow_0',
  },
  cleric: {
    id: 'cleric', name: '성직자', desc: '준비 중 — 다음 단계에서 추가됩니다.',
    available: false, hp: 110, hpPer: 18, mp: 90, mpPer: 11, atk: 12, atkPer: 2.8, def: 5, defPer: 1.2,
    aps: 1.0, range: 1, ranged: false, speed: 4.1, material: 'blunt', skills: [], starterWeapon: 'sword_0',
  },
};

/** 레벨업에 필요한 경험치 */
export function expToNext(level: number): number {
  return Math.floor(22 * Math.pow(level, 1.6) + 14);
}

/** 스킬 포인트: 시작 1 + 4레벨마다 1 */
export function skillPointsForLevel(level: number): number {
  return 1 + Math.floor(level / 4);
}
