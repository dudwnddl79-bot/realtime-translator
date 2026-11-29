/**
 * Web Audio 시퀀서로 만드는 루프 BGM.
 * 각 트랙은 "기본 레이어"와 "전투 레이어"(드럼/베이스 강화)를 가지며,
 * 전투 중에는 전투 레이어 볼륨이 올라가는 적응형 구조다.
 */
export type TrackId = 'town' | 'field' | 'dungeon' | 'boss';

interface TrackDef {
  bpm: number;
  root: number;
  scale: number[];
  prog: number[];
  pad: { oct: number; vol: number; cutoff: number };
  arp?: { pattern: number[]; oct: number; vol: number; inst: 'pluck' | 'bell'; combatOnly?: boolean };
  bass?: { pattern: string; oct: number; vol: number; combatOnly?: boolean };
  bass2?: { pattern: string; oct: number; vol: number };
  drums?: { k: string; s: string; h: string; t?: string; vol: number; always?: boolean };
  lead?: { vol: number; oct: number; combatOnly?: boolean };
  drone?: { vol: number };
}

const MAJOR = [0, 2, 4, 5, 7, 9, 11];
const MINOR = [0, 2, 3, 5, 7, 8, 10];
const HARM = [0, 2, 3, 5, 7, 8, 11];
const PHRYG = [0, 1, 3, 5, 7, 8, 10];

const TRACKS: Record<TrackId, TrackDef> = {
  town: {
    bpm: 88, root: 60, scale: MAJOR, prog: [0, 5, 3, 4, 0, 5, 1, 4],
    pad: { oct: 0, vol: 0.05, cutoff: 1400 },
    arp: { pattern: [0, -1, 1, -1, 2, -1, 1, -1, 3, -1, 2, -1, 1, -1, 2, -1], oct: 1, vol: 0.06, inst: 'bell' },
    bass: { pattern: 'x.......x...f...', oct: -2, vol: 0.12 },
    drums: { k: 'x.......x.......', s: '................', h: '..x...x...x...x.', vol: 0.5 },
    lead: { vol: 0.035, oct: 1 },
  },
  field: {
    bpm: 108, root: 57, scale: MINOR, prog: [0, 5, 2, 6, 0, 5, 3, 4],
    pad: { oct: 0, vol: 0.045, cutoff: 1600 },
    arp: { pattern: [0, 1, 2, 3, 2, 1, 0, 1, 2, 3, 4, 3, 2, 1, 2, 3], oct: 1, vol: 0.045, inst: 'pluck' },
    bass: { pattern: 'x...x...x...x.o.', oct: -2, vol: 0.13 },
    bass2: { pattern: 'x.xox.x.x.xox.xo', oct: -2, vol: 0.1 },
    drums: { k: 'x...x...x...x..x', s: '....x.......x...', h: 'x.x.x.x.x.x.x.xx', vol: 0.75 },
    lead: { vol: 0.035, oct: 1, combatOnly: true },
  },
  dungeon: {
    bpm: 92, root: 50, scale: PHRYG, prog: [0, 1, 0, 6, 0, 1, 5, 4],
    pad: { oct: 0, vol: 0.05, cutoff: 900 },
    arp: { pattern: [0, -1, -1, 2, -1, -1, 1, -1, 0, -1, -1, 3, -1, 2, -1, -1], oct: 0, vol: 0.05, inst: 'pluck' },
    bass2: { pattern: 'x..x..x.x..x..x.', oct: -2, vol: 0.12 },
    drums: { k: 'x.....x...x.....', s: '........x.......', h: '..x...x...x...x.', t: '...........x.x.x', vol: 0.75 },
    drone: { vol: 0.05 },
  },
  boss: {
    bpm: 142, root: 52, scale: HARM, prog: [0, 5, 3, 4, 0, 5, 6, 4],
    pad: { oct: 0, vol: 0.04, cutoff: 1800 },
    arp: { pattern: [0, 2, 4, 2, 0, 2, 4, 2, 1, 3, 5, 3, 1, 3, 5, 3], oct: 1, vol: 0.04, inst: 'pluck' },
    bass: { pattern: 'xoxoxoxoxoxoxoxo', oct: -2, vol: 0.12 },
    drums: { k: 'x...x...x...x.xx', s: '....x.......x...', h: 'xxxxxxxxxxxxxxxx', t: '..............xx', vol: 0.8, always: true },
    lead: { vol: 0.045, oct: 1 },
    drone: { vol: 0.035 },
  },
};

const mtof = (m: number): number => 440 * Math.pow(2, (m - 69) / 12);

interface TrackState {
  id: TrackId;
  def: TrackDef;
  out: GainNode;
  base: GainNode;
  combat: GainNode;
  step: number;
  next: number;
  dying: number;
}

export class Music {
  private tracks: TrackState[] = [];
  private combatOn = false;
  private noise: AudioBuffer;
  private melodySeed = 1;

  constructor(
    private ctx: AudioContext,
    private out: AudioNode,
  ) {
    const len = ctx.sampleRate;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  }

  get current(): TrackId | null {
    const live = this.tracks.filter((t) => t.dying < 0);
    return live.length ? live[live.length - 1].id : null;
  }

  play(id: TrackId): void {
    if (this.current === id) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    for (const t of this.tracks) {
      if (t.dying >= 0) continue;
      t.out.gain.cancelScheduledValues(now);
      t.out.gain.setTargetAtTime(0, now, 0.5);
      t.dying = now + 2.5;
    }
    const outG = ctx.createGain();
    outG.gain.setValueAtTime(0.0001, now);
    outG.gain.setTargetAtTime(1, now, 0.6);
    outG.connect(this.out);
    const base = ctx.createGain();
    const combat = ctx.createGain();
    combat.gain.value = this.combatOn ? 1 : 0;
    base.connect(outG);
    combat.connect(outG);
    this.tracks.push({ id, def: TRACKS[id], out: outG, base, combat, step: 0, next: now + 0.15, dying: -1 });
  }

  setCombat(on: boolean): void {
    if (on === this.combatOn) return;
    this.combatOn = on;
    const now = this.ctx.currentTime;
    for (const t of this.tracks) t.combat.gain.setTargetAtTime(on ? 1 : 0, now, on ? 0.25 : 1.2);
  }

  /** 매 프레임 호출: 앞으로 0.25초 분량의 음을 미리 예약 */
  tick(): void {
    const ctx = this.ctx;
    const horizon = ctx.currentTime + 0.25;
    for (let i = this.tracks.length - 1; i >= 0; i--) {
      const t = this.tracks[i];
      if (t.dying >= 0 && ctx.currentTime > t.dying) {
        t.out.disconnect();
        this.tracks.splice(i, 1);
        continue;
      }
      // 탭이 백그라운드였다가 돌아온 경우 밀린 음을 몰아서 치지 않도록 건너뛴다
      if (t.next < ctx.currentTime - 0.3) t.next = ctx.currentTime + 0.05;
      const stepDur = 60 / t.def.bpm / 4;
      while (t.next < horizon) {
        this.schedule(t, t.step, t.next, stepDur);
        t.step++;
        t.next += stepDur;
      }
    }
  }

  private chord(def: TrackDef, bar: number): number[] {
    const deg = def.prog[bar % def.prog.length];
    const sc = def.scale;
    const note = (k: number): number => def.root + sc[k % 7] + 12 * Math.floor(k / 7);
    return [note(deg), note(deg + 2), note(deg + 4), note(deg + 7), note(deg + 9), note(deg + 11)];
  }

  private schedule(ts: TrackState, step: number, time: number, sd: number): void {
    const d = ts.def;
    const s = step % 16;
    const bar = Math.floor(step / 16);
    const ch = this.chord(d, bar);
    const bassDest = (combatOnly?: boolean): GainNode => (combatOnly ? ts.combat : ts.base);

    if (s === 0) {
      this.pad(ts.base, time, ch.slice(0, 3).map((m) => mtof(m + 12 * d.pad.oct)), sd * 16, d.pad.vol, d.pad.cutoff);
      if (d.drone) this.drone(ts.base, time, mtof(ch[0] - 24), sd * 16, d.drone.vol);
    }
    if (d.arp) {
      const idx = d.arp.pattern[s];
      if (idx >= 0) {
        const f = mtof(ch[idx % ch.length] + 12 * d.arp.oct);
        const dest = d.arp.combatOnly ? ts.combat : ts.base;
        if (d.arp.inst === 'bell') this.bell(dest, time, f, d.arp.vol);
        else this.pluck(dest, time, f, d.arp.vol);
      }
    }
    const bassHit = (pat: string, oct: number, vol: number, dest: GainNode): void => {
      const c = pat[s];
      if (c === '.' || c === undefined) return;
      const m = c === 'o' ? ch[0] + 12 : c === 'f' ? ch[2] : ch[0];
      this.bass(dest, time, mtof(m + 12 * oct), sd * 1.8, vol);
    };
    if (d.bass) bassHit(d.bass.pattern, d.bass.oct, d.bass.vol, bassDest(d.bass.combatOnly));
    if (d.bass2) bassHit(d.bass2.pattern, d.bass2.oct, d.bass2.vol, ts.combat);
    if (d.drums) {
      const dest = d.drums.always ? ts.base : ts.combat;
      const v = d.drums.vol;
      if (d.drums.k[s] === 'x') this.kick(dest, time, v);
      if (d.drums.s[s] === 'x') this.snare(dest, time, v);
      if (d.drums.h[s] === 'x') this.hat(dest, time, v * (s % 4 === 2 ? 1 : 0.6));
      if (d.drums.t && d.drums.t[s] === 'x') this.tom(dest, time, mtof(ch[0] - 12 + (s % 3) * 3), v);
    }
    if (d.lead && (s % 4 === 0 || s % 4 === 3)) {
      // 화음 구성음 기반의 간단한 결정적 멜로디 (8마디 반복)
      const k = this.rand((bar % 8) * 16 + s);
      if (k < 0.55) {
        const f = mtof(ch[Math.floor(this.rand(bar * 31 + s * 7) * 4)] + 12 * d.lead.oct);
        this.lead(d.lead.combatOnly ? ts.combat : ts.base, time, f, sd * (s % 4 === 0 ? 3 : 1), d.lead.vol);
      }
    }
  }

  private rand(n: number): number {
    const x = Math.sin(n * 12.9898 + this.melodySeed * 78.233) * 43758.5453;
    return x - Math.floor(x);
  }

  // ---------- 악기 ----------
  private envGain(dest: AudioNode, t: number, a: number, hold: number, r: number, peak: number): GainNode {
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + a);
    g.gain.setValueAtTime(peak, t + a + hold);
    g.gain.exponentialRampToValueAtTime(0.0001, t + a + hold + r);
    g.connect(dest);
    return g;
  }

  private osc(type: OscillatorType, f: number, t: number, dur: number, dest: AudioNode, detune = 0): OscillatorNode {
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.value = f;
    o.detune.value = detune;
    o.connect(dest);
    o.start(t);
    o.stop(t + dur + 0.05);
    return o;
  }

  private pad(dest: AudioNode, t: number, freqs: number[], dur: number, vol: number, cutoff: number): void {
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(cutoff * 0.6, t);
    lp.frequency.linearRampToValueAtTime(cutoff, t + dur * 0.5);
    lp.frequency.linearRampToValueAtTime(cutoff * 0.7, t + dur);
    const g = this.envGain(dest, t, 0.6, Math.max(0, dur - 1.0), 0.9, vol);
    lp.connect(g);
    for (const f of freqs) {
      this.osc('sawtooth', f, t, dur + 1, lp, -8);
      this.osc('sawtooth', f, t, dur + 1, lp, 8);
    }
  }

  private drone(dest: AudioNode, t: number, f: number, dur: number, vol: number): void {
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 320;
    const g = this.envGain(dest, t, 0.8, Math.max(0, dur - 1.2), 1.0, vol);
    lp.connect(g);
    this.osc('sawtooth', f, t, dur + 1, lp);
    this.osc('sine', f / 2, t, dur + 1, g);
  }

  private pluck(dest: AudioNode, t: number, f: number, vol: number): void {
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(3200, t);
    lp.frequency.exponentialRampToValueAtTime(500, t + 0.25);
    const g = this.envGain(dest, t, 0.004, 0, 0.38, vol);
    lp.connect(g);
    this.osc('triangle', f, t, 0.45, lp);
    const sq = this.ctx.createGain();
    sq.gain.value = 0.3;
    sq.connect(lp);
    this.osc('square', f, t, 0.45, sq, 5);
  }

  private bell(dest: AudioNode, t: number, f: number, vol: number): void {
    const g = this.envGain(dest, t, 0.003, 0, 1.3, vol);
    this.osc('sine', f, t, 1.4, g);
    const h2 = this.ctx.createGain();
    h2.gain.value = 0.3;
    h2.connect(g);
    this.osc('sine', f * 2.0, t, 1.4, h2);
    const h3 = this.ctx.createGain();
    h3.gain.value = 0.12;
    h3.connect(g);
    this.osc('sine', f * 3.01, t, 1.4, h3);
  }

  private bass(dest: AudioNode, t: number, f: number, dur: number, vol: number): void {
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(700, t);
    lp.frequency.exponentialRampToValueAtTime(260, t + dur);
    const g = this.envGain(dest, t, 0.005, dur * 0.6, dur * 0.5, vol);
    lp.connect(g);
    this.osc('sawtooth', f, t, dur + 0.2, lp);
    this.osc('sine', f / 2, t, dur + 0.2, g);
  }

  private lead(dest: AudioNode, t: number, f: number, dur: number, vol: number): void {
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 2400;
    const g = this.envGain(dest, t, 0.02, dur * 0.7, 0.25, vol);
    lp.connect(g);
    const o = this.osc('square', f, t, dur + 0.3, lp);
    const o2 = this.osc('sawtooth', f, t, dur + 0.3, lp, 7);
    const vib = this.ctx.createOscillator();
    vib.frequency.value = 5.5;
    const vg = this.ctx.createGain();
    vg.gain.setValueAtTime(0, t);
    vg.gain.linearRampToValueAtTime(f * 0.012, t + 0.25);
    vib.connect(vg);
    vg.connect(o.frequency);
    vg.connect(o2.frequency);
    vib.start(t);
    vib.stop(t + dur + 0.3);
  }

  private noiseSrc(t: number, dur: number): AudioBufferSourceNode {
    const s = this.ctx.createBufferSource();
    s.buffer = this.noise;
    s.start(t, Math.random() * 0.5);
    s.stop(t + dur);
    return s;
  }

  private kick(dest: AudioNode, t: number, vol: number): void {
    const o = this.ctx.createOscillator();
    o.frequency.setValueAtTime(150, t);
    o.frequency.exponentialRampToValueAtTime(42, t + 0.12);
    const g = this.envGain(dest, t, 0.002, 0.02, 0.22, 0.55 * vol);
    o.connect(g);
    o.start(t);
    o.stop(t + 0.3);
  }

  private snare(dest: AudioNode, t: number, vol: number): void {
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1900;
    bp.Q.value = 0.7;
    const g = this.envGain(dest, t, 0.002, 0, 0.16, 0.32 * vol);
    bp.connect(g);
    this.noiseSrc(t, 0.2).connect(bp);
    const tg = this.envGain(dest, t, 0.002, 0, 0.08, 0.18 * vol);
    this.osc('triangle', 210, t, 0.1, tg);
  }

  private hat(dest: AudioNode, t: number, vol: number): void {
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 7500;
    const g = this.envGain(dest, t, 0.001, 0, 0.035, 0.12 * vol);
    hp.connect(g);
    this.noiseSrc(t, 0.06).connect(hp);
  }

  private tom(dest: AudioNode, t: number, f: number, vol: number): void {
    const o = this.ctx.createOscillator();
    o.frequency.setValueAtTime(f * 1.4, t);
    o.frequency.exponentialRampToValueAtTime(f * 0.7, t + 0.2);
    const g = this.envGain(dest, t, 0.002, 0, 0.25, 0.35 * vol);
    o.connect(g);
    o.start(t);
    o.stop(t + 0.3);
  }
}
