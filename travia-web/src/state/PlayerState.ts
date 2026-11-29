import { CLASSES, expToNext, skillPointsForLevel, type ClassId } from '../config/classes';
import { ITEMS, makeItem, type Item } from '../config/items';
import { SKILLS } from '../config/skills';
import { FEEL } from '../config/feel';

/**
 * 플레이어의 "순수 데이터" 상태. 렌더링/씬과 분리되어 있어
 * JSON 직렬화(저장/서버 동기화)에 그대로 쓸 수 있다.
 */
export interface PlayerData {
  v: 1;
  cls: ClassId;
  /** 캐릭터 이름 (머리 위 이름표). 이전 저장에는 없을 수 있음 */
  name?: string;
  level: number;
  exp: number;
  gold: number;
  hp: number;
  mp: number;
  skillLv: Record<string, number>;
  /** 강화에 쓴 포인트 합 (남은 포인트 = 총 - 사용) */
  spentPoints: number;
  inv: (Item | null)[];
  equip: { weapon: Item | null; armor: Item | null };
  /** 단축바 1~6 스킬 id (7,8은 물약 고정) */
  hotbar: (string | null)[];
}

export const INV_SIZE = 24;

export interface Stats {
  maxHp: number;
  maxMp: number;
  atk: number;
  def: number;
  aps: number;
  crit: number;
  speed: number;
}

export function newPlayerData(cls: ClassId, name?: string): PlayerData {
  const c = CLASSES[cls];
  const inv: (Item | null)[] = new Array(INV_SIZE).fill(null);
  inv[0] = makeItem('potion_hp', 5);
  inv[1] = makeItem('potion_mp', 3);
  const skillLv: Record<string, number> = {};
  for (const s of c.skills) skillLv[s] = 1;
  const d: PlayerData = {
    v: 1, cls, name: (name ?? '').trim().slice(0, 10) || undefined, level: 1, exp: 0, gold: 50, hp: 1, mp: 1, skillLv, spentPoints: 0, inv,
    equip: { weapon: makeItem(c.starterWeapon), armor: null },
    hotbar: [...c.skills, null, null, null].slice(0, 6),
  };
  const st = calcStats(d);
  d.hp = st.maxHp;
  d.mp = st.maxMp;
  return d;
}

export function calcStats(d: PlayerData): Stats {
  const c = CLASSES[d.cls];
  const L = d.level - 1;
  let maxHp = c.hp + c.hpPer * L;
  let maxMp = c.mp + c.mpPer * L;
  let atk = c.atk + c.atkPer * L;
  let def = c.def + c.defPer * L;
  for (const it of [d.equip.weapon, d.equip.armor]) {
    if (!it) continue;
    maxHp += it.stats.hp ?? 0;
    maxMp += it.stats.mp ?? 0;
    atk += it.stats.atk ?? 0;
    def += it.stats.def ?? 0;
  }
  return { maxHp: Math.round(maxHp), maxMp: Math.round(maxMp), atk, def, aps: c.aps, crit: FEEL.combat.critChance, speed: c.speed };
}

export function skillPointsLeft(d: PlayerData): number {
  return skillPointsForLevel(d.level) - d.spentPoints;
}

/** 경험치 추가 → 오른 레벨 수 반환 */
export function addExp(d: PlayerData, amount: number): number {
  d.exp += amount;
  let ups = 0;
  while (d.exp >= expToNext(d.level)) {
    d.exp -= expToNext(d.level);
    d.level++;
    ups++;
  }
  if (ups > 0) {
    const st = calcStats(d);
    d.hp = st.maxHp;
    d.mp = st.maxMp;
  }
  return ups;
}

/** 아이템 넣기. 겹칠 수 있으면 합치고, 자리가 없으면 false */
export function addItem(d: PlayerData, item: Item): boolean {
  if (ITEMS[item.id].stack) {
    const same = d.inv.find((x) => x && x.id === item.id);
    if (same) {
      same.qty += item.qty;
      return true;
    }
  }
  const i = d.inv.findIndex((x) => x === null);
  if (i < 0) return false;
  d.inv[i] = item;
  return true;
}

export function countItem(d: PlayerData, id: string): number {
  return d.inv.reduce((n, x) => n + (x && x.id === id ? x.qty : 0), 0);
}

export function consumeItem(d: PlayerData, id: string): boolean {
  const i = d.inv.findIndex((x) => x && x.id === id);
  if (i < 0) return false;
  const it = d.inv[i]!;
  it.qty--;
  if (it.qty <= 0) d.inv[i] = null;
  return true;
}

export function canUpgradeSkill(d: PlayerData, id: string): boolean {
  const s = SKILLS[id];
  return !!s && d.level >= s.reqLevel && (d.skillLv[id] ?? 0) < s.maxLevel && skillPointsLeft(d) > 0;
}

// ---- 저장 (localStorage는 사생활 보호 모드 등에서 실패할 수 있어 항상 try/catch) ----
const SAVE_KEY = 'astera-chronicle-save-v1';

export function saveGame(d: PlayerData): boolean {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(d));
    return true;
  } catch {
    return false;
  }
}

export function loadGame(): PlayerData | null {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return null;
    const d = JSON.parse(raw) as PlayerData;
    if (d.v !== 1 || !CLASSES[d.cls]?.available) return null;
    if (!Array.isArray(d.inv) || d.inv.length !== INV_SIZE) return null;
    return d;
  } catch {
    return null;
  }
}

export function clearSave(): void {
  try {
    localStorage.removeItem(SAVE_KEY);
  } catch {
    /* 무시 */
  }
}
