import type { ClassId } from './classes';

export type ItemKind = 'weapon' | 'armor' | 'potion_hp' | 'potion_mp' | 'junk';
export type Rarity = 'normal' | 'magic' | 'rare';

export interface ItemStats {
  atk?: number;
  def?: number;
  hp?: number;
  mp?: number;
}

export interface ItemTemplate {
  id: string;
  name: string;
  kind: ItemKind;
  price: number;
  stats?: ItemStats;
  cls?: ClassId;
  /** 물약 회복량 */
  heal?: number;
  stack?: boolean;
  icon: string;
  color: string;
}

/** 인벤토리에 들어가는 실제 아이템 (직렬화 가능한 순수 데이터) */
export interface Item {
  uid: number;
  id: string;
  name: string;
  kind: ItemKind;
  rarity: Rarity;
  qty: number;
  stats: ItemStats;
}

export const ITEMS: Record<string, ItemTemplate> = {
  potion_hp: { id: 'potion_hp', name: '빨간 물약', kind: 'potion_hp', price: 20, heal: 70, stack: true, icon: 'HP', color: '#e0443c' },
  potion_mp: { id: 'potion_mp', name: '파란 물약', kind: 'potion_mp', price: 24, heal: 50, stack: true, icon: 'MP', color: '#3c7be0' },
  jelly: { id: 'jelly', name: '슬라임 젤리', kind: 'junk', price: 6, stack: true, icon: '젤', color: '#6fd36a' },
  pelt: { id: 'pelt', name: '늑대 가죽', kind: 'junk', price: 12, stack: true, icon: '피', color: '#9a8a78' },
  arrowhead: { id: 'arrowhead', name: '고블린 화살촉', kind: 'junk', price: 9, stack: true, icon: '촉', color: '#b0b8a0' },
  golem_core: { id: 'golem_core', name: '골렘의 핵', kind: 'junk', price: 400, stack: true, icon: '핵', color: '#ff9a3a' },
  sword_0: { id: 'sword_0', name: '낡은 검', kind: 'weapon', cls: 'warrior', price: 10, stats: { atk: 2 }, icon: '검', color: '#b8b8b8' },
  sword_1: { id: 'sword_1', name: '강철 검', kind: 'weapon', cls: 'warrior', price: 120, stats: { atk: 6 }, icon: '검', color: '#d6dde6' },
  sword_2: { id: 'sword_2', name: '기사의 장검', kind: 'weapon', cls: 'warrior', price: 380, stats: { atk: 12, hp: 20 }, icon: '검', color: '#9fd8ff' },
  sword_3: { id: 'sword_3', name: '수호자의 대검', kind: 'weapon', cls: 'warrior', price: 1200, stats: { atk: 22, hp: 60 }, icon: '검', color: '#ffb340' },
  staff_0: { id: 'staff_0', name: '견습 지팡이', kind: 'weapon', cls: 'mage', price: 10, stats: { atk: 2, mp: 10 }, icon: '杖', color: '#c8a070' },
  staff_1: { id: 'staff_1', name: '수정 지팡이', kind: 'weapon', cls: 'mage', price: 120, stats: { atk: 6, mp: 25 }, icon: '杖', color: '#9fe3ff' },
  staff_2: { id: 'staff_2', name: '서리 지팡이', kind: 'weapon', cls: 'mage', price: 380, stats: { atk: 12, mp: 45 }, icon: '杖', color: '#7fb0ff' },
  staff_3: { id: 'staff_3', name: '불꽃 군주의 지팡이', kind: 'weapon', cls: 'mage', price: 1200, stats: { atk: 23, mp: 80 }, icon: '杖', color: '#ff7a2a' },
  bow_0: { id: 'bow_0', name: '사냥꾼의 활', kind: 'weapon', cls: 'archer', price: 10, stats: { atk: 2 }, icon: '궁', color: '#a07a4a' },
  bow_1: { id: 'bow_1', name: '주목 장궁', kind: 'weapon', cls: 'archer', price: 120, stats: { atk: 6 }, icon: '궁', color: '#c09a5a' },
  bow_2: { id: 'bow_2', name: '바람의 장궁', kind: 'weapon', cls: 'archer', price: 380, stats: { atk: 12, hp: 15 }, icon: '궁', color: '#8affd8' },
  bow_3: { id: 'bow_3', name: '은빛 수호궁', kind: 'weapon', cls: 'archer', price: 1200, stats: { atk: 22, hp: 40 }, icon: '궁', color: '#e0f0ff' },
  armor_1: { id: 'armor_1', name: '가죽 갑옷', kind: 'armor', price: 90, stats: { def: 3, hp: 18 }, icon: '갑', color: '#a07850' },
  armor_2: { id: 'armor_2', name: '사슬 갑옷', kind: 'armor', price: 320, stats: { def: 7, hp: 40 }, icon: '갑', color: '#b8c0c8' },
  armor_3: { id: 'armor_3', name: '수호자의 판금', kind: 'armor', price: 1100, stats: { def: 13, hp: 90 }, icon: '갑', color: '#ffcf6a' },
};

let uidSeq = Date.now() % 100000;

export function makeItem(id: string, qty = 1, rarity: Rarity = 'normal'): Item {
  const t = ITEMS[id];
  const k = rarity === 'rare' ? 1.6 : rarity === 'magic' ? 1.25 : 1;
  const stats: ItemStats = {};
  if (t.stats) {
    for (const key of ['atk', 'def', 'hp', 'mp'] as const) {
      const v = t.stats[key];
      if (v) stats[key] = Math.round(v * k);
    }
  }
  const prefix = rarity === 'rare' ? '전설의 ' : rarity === 'magic' ? '빛나는 ' : '';
  return { uid: ++uidSeq, id, name: prefix + t.name, kind: t.kind, rarity, qty, stats };
}

/** 드롭 시 등급 굴림 (장비만) */
export function rollRarity(): Rarity {
  const r = Math.random();
  return r < 0.05 ? 'rare' : r < 0.25 ? 'magic' : 'normal';
}

export function sellPrice(item: Item): number {
  const base = ITEMS[item.id].price;
  const k = item.rarity === 'rare' ? 2.2 : item.rarity === 'magic' ? 1.4 : 1;
  return Math.max(1, Math.floor(base * 0.4 * k));
}

export const SHOP_STOCK: string[] = ['potion_hp', 'potion_mp', 'sword_1', 'staff_1', 'bow_1', 'armor_1', 'sword_2', 'staff_2', 'bow_2', 'armor_2'];
