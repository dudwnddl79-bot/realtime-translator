import GUI from 'lil-gui';
import { FEEL } from '../config/feel';
import type { Game } from '../Game';

/**
 * 타격감 튜닝용 디버그 패널. FEEL 객체를 직접 수정하므로 즉시 반영된다.
 * "현재 값 복사"로 feel.ts 에 붙여넣을 JSON 을 얻을 수 있다.
 */
export class DebugPanel {
  private gui: GUI;

  constructor(private g: Game) {
    const gui = new GUI({ title: '타격감 튜닝 (` 로 닫기)', width: 300 });
    this.gui = gui;
    const F = FEEL;

    const hs = gui.addFolder('히트스톱 (ms)');
    hs.add(F.hitstop, 'basic', 0, 200, 1).name('평타');
    hs.add(F.hitstop, 'skill', 0, 250, 1).name('스킬');
    hs.add(F.hitstop, 'crit', 0, 300, 1).name('크리티컬');
    hs.add(F.hitstop, 'attackerScale', 0, 1.5, 0.05).name('공격자 배율');
    hs.add(F, 'hitJitter', 0, 0.3, 0.01).name('피격 떨림');

    const sh = gui.addFolder('카메라 흔들림');
    sh.add(F.shake, 'basic', 0, 1, 0.01).name('평타');
    sh.add(F.shake, 'skill', 0, 1, 0.01).name('스킬');
    sh.add(F.shake, 'crit', 0, 1, 0.01).name('크리티컬');
    sh.add(F.shake, 'playerHurt', 0, 1, 0.01).name('피격');
    sh.add(F.shake, 'maxOffset', 0, 2, 0.01).name('최대 이동');
    sh.add(F.shake, 'maxRoll', 0, 0.2, 0.005).name('최대 회전');
    sh.add(F.shake, 'decay', 0.2, 8, 0.1).name('감쇠');
    sh.add(F.shake, 'freq', 2, 60, 1).name('주파수');

    const zp = gui.addFolder('줌 펀치');
    zp.add(F.zoomPunch, 'skill', 0, 0.2, 0.005).name('스킬');
    zp.add(F.zoomPunch, 'crit', 0, 0.2, 0.005).name('크리티컬');
    zp.add(F.zoomPunch, 'stiffness', 20, 800, 5).name('강성');
    zp.add(F.zoomPunch, 'damping', 1, 60, 1).name('감쇠');

    const kb = gui.addFolder('넉백 / 플래시 / 스쿼시');
    kb.add(F.knockback, 'basic', 0, 20, 0.1).name('넉백 평타');
    kb.add(F.knockback, 'skill', 0, 30, 0.1).name('넉백 스킬');
    kb.add(F.knockback, 'crit', 0, 30, 0.1).name('넉백 크리');
    kb.add(F.knockback, 'friction', 1, 30, 0.5).name('넉백 마찰');
    kb.add(F.flash, 'ms', 0, 300, 5).name('플래시 ms');
    kb.add(F.flash, 'intensity', 0, 4, 0.1).name('플래시 세기');
    kb.add(F.squash, 'basic', 0, 10, 0.1).name('스쿼시 평타');
    kb.add(F.squash, 'skill', 0, 10, 0.1).name('스쿼시 스킬');
    kb.add(F.squash, 'crit', 0, 12, 0.1).name('스쿼시 크리');
    kb.add(F.squash, 'stiffness', 20, 900, 5).name('스쿼시 강성');
    kb.add(F.squash, 'damping', 1, 40, 0.5).name('스쿼시 감쇠');

    const pt = gui.addFolder('파티클 / 슬로모션 / 숫자');
    pt.add(F.particles, 'basic', 0, 80, 1).name('평타 파티클');
    pt.add(F.particles, 'skill', 0, 120, 1).name('스킬 파티클');
    pt.add(F.particles, 'crit', 0, 160, 1).name('크리 파티클');
    pt.add(F.particles, 'death', 0, 200, 1).name('처치 파티클');
    pt.add(F.slowmo, 'duration', 0, 1, 0.01).name('처치 슬로 시간');
    pt.add(F.slowmo, 'scale', 0.05, 1, 0.01).name('처치 슬로 배율');
    pt.add(F.damageText, 'critScale', 1, 3, 0.05).name('크리 숫자 크기');
    pt.add(F.combat, 'critChance', 0, 1, 0.01).name('치명타 확률');

    const bl = gui.addFolder('블룸');
    bl.add(F.bloom, 'enabled').name('켜기').onChange(() => g.applyBloom());
    bl.add(F.bloom, 'strength', 0, 3, 0.05).name('세기');
    bl.add(F.bloom, 'radius', 0, 1.5, 0.05).name('반경');
    bl.add(F.bloom, 'threshold', 0, 1.5, 0.01).name('임계값');

    const au = gui.addFolder('오디오');
    const apply = (): void => g.audio.applyVolumes();
    au.add(F.audio, 'master', 0, 1, 0.01).name('전체').onChange(apply);
    au.add(F.audio, 'bgm', 0, 1, 0.01).name('BGM').onChange(apply);
    au.add(F.audio, 'sfx', 0, 1, 0.01).name('효과음').onChange(apply);
    au.add(F.audio, 'pitchRand', 0, 0.3, 0.005).name('피치 랜덤 ±');
    au.add(F.audio, 'volRand', 0, 0.5, 0.01).name('볼륨 랜덤 ±');
    au.add(F.audio, 'duckTo', 0, 1, 0.01).name('덕킹 남는 비율');
    au.add(F.audio, 'duckMs', 0, 1000, 10).name('덕킹 유지 ms');
    au.add(F.audio, 'reverbSend', 0, 1, 0.01).name('리버브').onChange(apply);

    const cam = gui.addFolder('카메라');
    cam.add(F.camera, 'viewHeight', 8, 30, 0.5).name('시야 높이(줌)').onChange(() => g.cam.resize(window.innerWidth, window.innerHeight));
    cam.add(F.camera, 'pitchDeg', 20, 75, 1).name('피치(°)').onChange(() => g.cam.recalcOffset());
    cam.add(F.camera, 'follow', 1, 20, 0.5).name('따라가기 속도');

    const ch = gui.addFolder('치트');
    const pl = g.player;
    ch.add({ f: () => g.cheat('level') }, 'f').name('레벨 +1');
    ch.add({ f: () => g.cheat('gold') }, 'f').name('골드 +1000');
    ch.add({ f: () => g.cheat('potions') }, 'f').name('물약 +10');
    ch.add({ f: () => g.cheat('heal') }, 'f').name('HP/MP 회복');
    ch.add(pl, 'invincible').name('무적');
    ch.add({ f: () => g.cheat('dungeon') }, 'f').name('던전(보스 앞)으로');
    ch.add({ f: () => g.cheat('field') }, 'f').name('마을로');

    gui.add({ f: () => this.copy() }, 'f').name('현재 값 복사 (feel.ts용)');
    for (const f of gui.folders) f.close();
  }

  private copy(): void {
    const json = JSON.stringify(FEEL, null, 2);
    try {
      void navigator.clipboard.writeText(json);
      this.g.hud.log('타격감 설정을 클립보드에 복사했습니다.', 'sys');
    } catch {
      console.log(json);
      this.g.hud.log('복사 실패 — 콘솔에 출력했습니다.', 'warn');
    }
  }

  toggle(): void {
    this.gui.show(this.gui._hidden);
  }
}
