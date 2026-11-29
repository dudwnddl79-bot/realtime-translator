/** 게임 시간(슬로모션 반영) 기준 지연 실행. 스킬의 다단히트/지연 폭발 등에 사용 */
interface Timer {
  t: number;
  fn: () => void;
}

export class Timers {
  private list: Timer[] = [];

  after(sec: number, fn: () => void): void {
    this.list.push({ t: sec, fn });
  }

  update(dt: number): void {
    for (let i = this.list.length - 1; i >= 0; i--) {
      const tm = this.list[i];
      tm.t -= dt;
      if (tm.t <= 0) {
        this.list.splice(i, 1);
        tm.fn();
      }
    }
  }

  clear(): void {
    this.list.length = 0;
  }
}
