import type { ClassId } from './classes';

export type SkillTarget = 'enemy' | 'ground' | 'self';

export interface SkillDef {
  id: string;
  cls: ClassId;
  name: string;
  /** 단축바 아이콘에 쓰는 짧은 글자 */
  short: string;
  desc: string;
  mp: number;
  cd: number;
  range: number;
  target: SkillTarget;
  reqLevel: number;
  maxLevel: number;
  /** 공격력 배율 + 강화 레벨당 증가 */
  mult: number;
  multPer: number;
  /** 시전 준비 시간(초) — 이 동안 마법진/차징 연출 */
  castTime: number;
  radius: number;
  color: number;
}

export const SKILLS: Record<string, SkillDef> = {
  power_strike: {
    id: 'power_strike', cls: 'warrior', name: '강타', short: '강타',
    desc: '검에 힘을 모아 내려찍는다. 큰 넉백과 강한 충격.',
    mp: 8, cd: 4, range: 1.2, target: 'enemy', reqLevel: 1, maxLevel: 10,
    mult: 2.6, multPer: 0.3, castTime: 0.34, radius: 1.4, color: 0xffb340,
  },
  whirlwind: {
    id: 'whirlwind', cls: 'warrior', name: '회오리 베기', short: '회전',
    desc: '몸을 회전시켜 주변의 모든 적을 3회 벤다.',
    mp: 16, cd: 7, range: 0, target: 'self', reqLevel: 3, maxLevel: 10,
    mult: 1.0, multPer: 0.12, castTime: 0.16, radius: 2.9, color: 0x9fd8ff,
  },
  charge: {
    id: 'charge', cls: 'warrior', name: '돌진', short: '돌진',
    desc: '대상에게 돌진해 충격파로 주변을 기절시킨다.',
    mp: 12, cd: 9, range: 9, target: 'enemy', reqLevel: 6, maxLevel: 10,
    mult: 2.0, multPer: 0.22, castTime: 0.12, radius: 2.2, color: 0xff6a3a,
  },
  fireball: {
    id: 'fireball', cls: 'mage', name: '화염구', short: '화염',
    desc: '폭발하는 화염구를 날려 주변까지 불태운다.',
    mp: 10, cd: 2.5, range: 9, target: 'enemy', reqLevel: 1, maxLevel: 10,
    mult: 2.1, multPer: 0.24, castTime: 0.36, radius: 2.2, color: 0xff7a2a,
  },
  meteor: {
    id: 'meteor', cls: 'mage', name: '메테오', short: '운석',
    desc: '지정한 위치에 거대한 운석을 떨어뜨린다.',
    mp: 30, cd: 12, range: 10, target: 'ground', reqLevel: 3, maxLevel: 10,
    mult: 4.2, multPer: 0.45, castTime: 0.6, radius: 3.4, color: 0xff4a1a,
  },
  piercing_shot: {
    id: 'piercing_shot', cls: 'archer', name: '관통 사격', short: '관통',
    desc: '힘껏 당긴 화살이 일직선상의 모든 적을 꿰뚫는다.',
    mp: 9, cd: 4, range: 10, target: 'enemy', reqLevel: 1, maxLevel: 10,
    mult: 2.4, multPer: 0.28, castTime: 0.42, radius: 0.9, color: 0x9fffb0,
  },
  arrow_rain: {
    id: 'arrow_rain', cls: 'archer', name: '화살 비', short: '화살비',
    desc: '하늘로 쏘아 올린 화살이 지정한 지역에 비처럼 쏟아진다.',
    mp: 24, cd: 10, range: 10, target: 'ground', reqLevel: 3, maxLevel: 10,
    mult: 0.75, multPer: 0.09, castTime: 0.5, radius: 3, color: 0xd8ff8a,
  },
  multishot: {
    id: 'multishot', cls: 'archer', name: '다발 사격', short: '다발',
    desc: '화살 다섯 발을 동시에 날려 주변 적들을 추적한다.',
    mp: 15, cd: 6, range: 9, target: 'enemy', reqLevel: 6, maxLevel: 10,
    mult: 1.4, multPer: 0.16, castTime: 0.26, radius: 6, color: 0x8affd8,
  },
  chain_lightning: {
    id: 'chain_lightning', cls: 'mage', name: '연쇄 번개', short: '번개',
    desc: '번개가 최대 5명의 적을 타고 튄다.',
    mp: 18, cd: 6, range: 9, target: 'enemy', reqLevel: 6, maxLevel: 10,
    mult: 1.9, multPer: 0.2, castTime: 0.26, radius: 5, color: 0x8fd0ff,
  },
};

export function skillMult(def: SkillDef, lv: number): number {
  return def.mult + def.multPer * Math.max(0, lv - 1);
}
