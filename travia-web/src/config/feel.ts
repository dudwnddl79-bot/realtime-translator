/**
 * 타격감/연출/사운드 파라미터를 한 곳에 모은 파일.
 * 게임 중 ` (백틱) 키로 여는 디버그 패널(lil-gui)이 이 객체를 직접 수정하므로
 * 값을 바꾸면 즉시 반영된다. 마음에 드는 값을 찾으면 여기 기본값으로 옮겨 적으면 된다.
 */
export type Tier = 'basic' | 'skill' | 'crit';

export const FEEL = {
  /** 히트스톱(ms). 피격자 기준, 공격자는 attackerScale 배만큼 멈춘다 */
  hitstop: { basic: 50, skill: 75, crit: 115, attackerScale: 0.7 },
  /** 카메라 흔들림. trauma(0~1) 누적 방식 → 실제 흔들림 = trauma² × maxOffset */
  shake: { basic: 0.16, skill: 0.42, crit: 0.62, playerHurt: 0.32, maxOffset: 0.55, maxRoll: 0.03, decay: 2.4, freq: 26 },
  /** 줌 펀치(카메라 줌 순간 확대량) */
  zoomPunch: { skill: 0.025, crit: 0.06, stiffness: 260, damping: 16 },
  /** 넉백 속도(유닛/초). 몬스터 knockResist 만큼 감소 */
  knockback: { basic: 3.2, skill: 7, crit: 9, friction: 11 },
  /** 피격 흰색 플래시 */
  flash: { ms: 100, intensity: 1.8 },
  /** 피격 squash & stretch 세기와 스프링 */
  squash: { basic: 2.2, skill: 3.6, crit: 4.8, stiffness: 320, damping: 13 },
  /** 히트스톱 중 피격자 떨림 폭 */
  hitJitter: 0.07,
  /** 데미지 숫자 */
  damageText: { life: 0.95, rise: 46, gravity: 120, spread: 60, critScale: 1.45, skillScale: 1.15, popCrit: 0.55, popNormal: 0.35 },
  /** 타격 파티클 개수 */
  particles: { basic: 12, skill: 22, crit: 36, death: 46 },
  /** 처치 슬로모션 (게임 시간 배율) */
  slowmo: { duration: 0.15, scale: 0.3, bossDuration: 0.9, bossScale: 0.2 },
  /** 블룸(빛 번짐) */
  /** threshold 1.0: 햇빛 받은 지면은 번지지 않고, 밝기 >1 인 이펙트(가산 혼합/발광)만 번진다 */
  bloom: { enabled: true, strength: 0.6, radius: 0.42, threshold: 1.0 },
  combat: { critChance: 0.15, critMult: 1.8 },
  audio: {
    master: 0.85, bgm: 0.5, sfx: 0.9, ui: 0.6,
    /** 재생마다 피치 랜덤(±비율) */
    pitchRand: 0.08,
    /** 재생마다 볼륨 랜덤(±비율) */
    volRand: 0.12,
    /** 큰 타격 시 BGM 덕킹 (남는 비율, 유지 ms) */
    duckTo: 0.45, duckMs: 260,
    reverbSend: 0.16,
    muted: false,
  },
  camera: { viewHeight: 15, follow: 7, pitchDeg: 38, azimuthDeg: 45, distance: 40 },
};

export type Feel = typeof FEEL;
