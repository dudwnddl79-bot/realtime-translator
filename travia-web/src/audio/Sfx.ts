/**
 * sfxr 스타일 프로시저럴 효과음.
 * 각 효과음은 OfflineAudioContext 그래프로 정의하고, 시작 시 변형 3종을 미리 렌더링해
 * AudioBuffer 로 보관한다 (재생 비용 최소화 + 반복 피로 방지용 변형 순환).
 */

export type SfxId =
  | 'impact_light' | 'impact_heavy' | 'mat_metal' | 'mat_blunt' | 'mat_flesh' | 'mat_magic' | 'mat_fire' | 'mat_lightning'
  | 'sparkle' | 'crit_ting' | 'swing' | 'swing_heavy' | 'whirl' | 'bolt_cast' | 'charge_up' | 'fire_cast' | 'explosion'
  | 'meteor_fall' | 'lightning_zap' | 'dash' | 'shockwave' | 'footstep_grass' | 'footstep_stone' | 'coin' | 'pickup'
  | 'levelup' | 'ui_click' | 'ui_open' | 'ui_close' | 'ui_error' | 'ui_buy' | 'player_hurt' | 'slime_cry' | 'slime_die'
  | 'wolf_cry' | 'wolf_die' | 'goblin_cry' | 'goblin_die' | 'golem_cry' | 'golem_die' | 'telegraph' | 'arrow_shot'
  | 'heal' | 'portal' | 'kill_whump' | 'stun' | 'drop' | 'potion' | 'skill_up'
  | 'bow_draw' | 'bow_release' | 'arrow_thunk' | 'arrow_rain';

type Ctx = BaseAudioContext;
type Rnd = () => number;

interface SfxDef {
  dur: number;
  render: (ctx: Ctx, out: AudioNode, v: number, r: Rnd) => void;
}

// ---------- 그래프 헬퍼 ----------
const noiseCache = new WeakMap<Ctx, AudioBuffer>();
function noiseBuf(ctx: Ctx): AudioBuffer {
  let b = noiseCache.get(ctx);
  if (!b) {
    const len = Math.floor(ctx.sampleRate * 2.5);
    b = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    noiseCache.set(ctx, b);
  }
  return b;
}

function env(g: AudioParam, t0: number, a: number, dur: number, peak: number): void {
  g.setValueAtTime(0.0001, t0);
  g.linearRampToValueAtTime(peak, t0 + Math.max(0.001, a));
  g.exponentialRampToValueAtTime(0.0001, t0 + Math.max(a + 0.01, dur));
}

interface ToneO {
  type?: OscillatorType;
  f0: number;
  f1?: number;
  t?: number;
  dur: number;
  a?: number;
  peak: number;
  sweep?: number;
  dist?: number;
}
function tone(ctx: Ctx, out: AudioNode, o: ToneO): OscillatorNode {
  const t0 = o.t ?? 0;
  const osc = ctx.createOscillator();
  osc.type = o.type ?? 'sine';
  osc.frequency.setValueAtTime(o.f0, t0);
  if (o.f1 !== undefined) osc.frequency.exponentialRampToValueAtTime(Math.max(1, o.f1), t0 + (o.sweep ?? o.dur));
  const g = ctx.createGain();
  env(g.gain, t0, o.a ?? 0.003, o.dur, o.peak);
  if (o.dist) {
    const ws = ctx.createWaveShaper();
    ws.curve = distCurve(o.dist);
    osc.connect(ws).connect(g);
  } else osc.connect(g);
  g.connect(out);
  osc.start(t0);
  osc.stop(t0 + o.dur + 0.05);
  return osc;
}

interface NoiseO {
  type?: BiquadFilterType;
  f0: number;
  f1?: number;
  q?: number;
  t?: number;
  dur: number;
  a?: number;
  peak: number;
}
function noise(ctx: Ctx, out: AudioNode, o: NoiseO): BiquadFilterNode {
  const t0 = o.t ?? 0;
  const src = ctx.createBufferSource();
  src.buffer = noiseBuf(ctx);
  src.loop = true;
  const f = ctx.createBiquadFilter();
  f.type = o.type ?? 'lowpass';
  f.Q.value = o.q ?? 0.8;
  f.frequency.setValueAtTime(o.f0, t0);
  if (o.f1 !== undefined) f.frequency.exponentialRampToValueAtTime(Math.max(20, o.f1), t0 + o.dur);
  const g = ctx.createGain();
  env(g.gain, t0, o.a ?? 0.002, o.dur, o.peak);
  src.connect(f).connect(g).connect(out);
  src.start(t0, Math.random() * 1.5);
  src.stop(t0 + o.dur + 0.05);
  return f;
}

const distCache = new Map<number, Float32Array>();
function distCurve(k: number): Float32Array {
  let c = distCache.get(k);
  if (!c) {
    c = new Float32Array(1024);
    for (let i = 0; i < 1024; i++) {
      const x = (i / 1023) * 2 - 1;
      c[i] = Math.tanh(k * x) / Math.tanh(k);
    }
    distCache.set(k, c);
  }
  return c;
}

function crackle(ctx: Ctx, out: AudioNode, r: Rnd, n: number, span: number, peak: number, t0 = 0): void {
  for (let i = 0; i < n; i++) {
    noise(ctx, out, { type: 'highpass', f0: 2500 + r() * 4000, t: t0 + r() * span, dur: 0.01 + r() * 0.025, peak: peak * (0.4 + r() * 0.6) });
  }
}

/** 주파수 LFO (비브라토/트레몰로) */
function lfo(ctx: Ctx, target: AudioParam, freq: number, depth: number, dur: number, type: OscillatorType = 'sine'): void {
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.value = freq;
  const g = ctx.createGain();
  g.gain.value = depth;
  o.connect(g).connect(target);
  o.start(0);
  o.stop(dur + 0.05);
}

function chain(ctx: Ctx, out: AudioNode, type: BiquadFilterType, f: number, q = 1): BiquadFilterNode {
  const b = ctx.createBiquadFilter();
  b.type = type;
  b.frequency.value = f;
  b.Q.value = q;
  b.connect(out);
  return b;
}

// ---------- 효과음 정의 ----------
const DEFS: Record<SfxId, SfxDef> = {
  impact_light: {
    dur: 0.28,
    render: (c, o, v) => {
      tone(c, o, { f0: 170 + v * 12, f1: 52, sweep: 0.12, dur: 0.2, peak: 0.95 });
      noise(c, o, { f0: 1100, f1: 220, dur: 0.08, peak: 0.55 });
    },
  },
  impact_heavy: {
    dur: 0.6,
    render: (c, o, v) => {
      tone(c, o, { f0: 130 - v * 8, f1: 36, sweep: 0.3, dur: 0.42, peak: 1, dist: 3 });
      tone(c, o, { type: 'triangle', f0: 75, f1: 32, sweep: 0.4, dur: 0.5, peak: 0.5 });
      noise(c, o, { f0: 1600, f1: 140, dur: 0.22, peak: 0.75 });
    },
  },
  mat_metal: {
    dur: 0.55,
    render: (c, o, v, r) => {
      noise(c, o, { type: 'bandpass', f0: 4200 + v * 300, q: 2, dur: 0.06, peak: 0.6 });
      noise(c, o, { type: 'highpass', f0: 7000, dur: 0.035, peak: 0.4 });
      const base = [1180, 1730, 2410, 3170];
      base.forEach((f, i) => tone(c, o, { f0: f * (1 + v * 0.045 + (r() - 0.5) * 0.02), dur: 0.45 - i * 0.07, peak: 0.16 - i * 0.025 }));
    },
  },
  mat_blunt: {
    dur: 0.3,
    render: (c, o, v) => {
      noise(c, o, { f0: 750 - v * 80, q: 1, dur: 0.13, peak: 0.9 });
      tone(c, o, { f0: 230, f1: 90, dur: 0.12, peak: 0.45 });
    },
  },
  mat_flesh: {
    dur: 0.25,
    render: (c, o, v) => {
      noise(c, o, { type: 'bandpass', f0: 1300 + v * 150, f1: 450, q: 0.9, dur: 0.11, peak: 0.85 });
      tone(c, o, { type: 'triangle', f0: 320, f1: 120, dur: 0.09, peak: 0.3 });
    },
  },
  mat_magic: {
    dur: 0.65,
    render: (c, o, v) => {
      const car = c.createOscillator();
      const mod = c.createOscillator();
      const mg = c.createGain();
      const g = c.createGain();
      const f = 880 * (1 + v * 0.07);
      car.frequency.value = f;
      mod.frequency.value = f * 2.71;
      mg.gain.setValueAtTime(700, 0);
      mg.gain.exponentialRampToValueAtTime(1, 0.32);
      env(g.gain, 0, 0.003, 0.55, 0.32);
      mod.connect(mg).connect(car.frequency);
      car.connect(g).connect(o);
      car.start(0);
      mod.start(0);
      car.stop(0.6);
      mod.stop(0.6);
      noise(c, o, { type: 'highpass', f0: 5000, dur: 0.12, peak: 0.28 });
      tone(c, o, { f0: 220, f1: 80, dur: 0.1, peak: 0.35 });
    },
  },
  mat_fire: {
    dur: 0.6,
    render: (c, o, v, r) => {
      noise(c, o, { f0: 4200 - v * 300, f1: 280, dur: 0.48, peak: 0.7 });
      crackle(c, o, r, 12, 0.45, 0.35);
      tone(c, o, { f0: 95, f1: 40, dur: 0.22, peak: 0.45 });
    },
  },
  mat_lightning: {
    dur: 0.45,
    render: (c, o, v, r) => {
      const hp = noise(c, o, { type: 'highpass', f0: 2200, dur: 0.32, peak: 0.45 });
      void hp;
      const saw = c.createOscillator();
      saw.type = 'sawtooth';
      for (let t = 0; t < 0.3; t += 0.018) saw.frequency.setValueAtTime(90 + r() * 260 + v * 20, t);
      const g = c.createGain();
      env(g.gain, 0, 0.002, 0.3, 0.26);
      saw.connect(chain(c, g, 'lowpass', 3200)).connect(g);
      g.connect(o);
      saw.start(0);
      saw.stop(0.35);
      noise(c, o, { type: 'highpass', f0: 4500, dur: 0.04, peak: 0.7 });
    },
  },
  sparkle: {
    dur: 0.2,
    render: (c, o, v) => {
      noise(c, o, { type: 'highpass', f0: 6500, dur: 0.06, peak: 0.45 });
      tone(c, o, { f0: 2600 + v * 200, f1: 5400, dur: 0.11, peak: 0.16 });
      tone(c, o, { f0: 3950 + v * 150, dur: 0.08, peak: 0.1 });
    },
  },
  crit_ting: {
    dur: 1.1,
    render: (c, o, v) => {
      const k = 1 + v * 0.03;
      tone(c, o, { f0: 2093 * k, dur: 0.95, peak: 0.2 });
      tone(c, o, { f0: 3136 * k, dur: 0.6, peak: 0.13 });
      tone(c, o, { f0: 4186 * k, dur: 0.4, peak: 0.07 });
      tone(c, o, { f0: 62, f1: 28, dur: 0.55, peak: 0.85, dist: 2 });
      noise(c, o, { f0: 450, dur: 0.35, peak: 0.5 });
    },
  },
  swing: {
    dur: 0.28,
    render: (c, o, v) => {
      const f = noise(c, o, { type: 'bandpass', f0: 500, q: 1.6, dur: 0.24, a: 0.06, peak: 0.5 });
      f.frequency.cancelScheduledValues(0);
      f.frequency.setValueAtTime(450 + v * 60, 0);
      f.frequency.linearRampToValueAtTime(2500 + v * 200, 0.09);
      f.frequency.linearRampToValueAtTime(700, 0.24);
    },
  },
  swing_heavy: {
    dur: 0.45,
    render: (c, o, v) => {
      const f = noise(c, o, { type: 'bandpass', f0: 300, q: 1.3, dur: 0.38, a: 0.1, peak: 0.65 });
      f.frequency.cancelScheduledValues(0);
      f.frequency.setValueAtTime(260 + v * 40, 0);
      f.frequency.linearRampToValueAtTime(1700, 0.16);
      f.frequency.linearRampToValueAtTime(380, 0.38);
      tone(c, o, { f0: 110, f1: 60, t: 0.08, dur: 0.25, peak: 0.25 });
    },
  },
  whirl: {
    dur: 0.8,
    render: (c, o, v) => {
      const f = noise(c, o, { type: 'bandpass', f0: 400, q: 1.4, dur: 0.75, a: 0.05, peak: 0.55 });
      f.frequency.cancelScheduledValues(0);
      for (let i = 0; i < 3; i++) {
        f.frequency.setValueAtTime(380 + v * 40, i * 0.24);
        f.frequency.linearRampToValueAtTime(2000, i * 0.24 + 0.12);
        f.frequency.linearRampToValueAtTime(420, i * 0.24 + 0.24);
      }
    },
  },
  bolt_cast: {
    dur: 0.4,
    render: (c, o, v) => {
      tone(c, o, { f0: 500 + v * 40, f1: 1500, dur: 0.22, peak: 0.25 });
      tone(c, o, { type: 'triangle', f0: 1000, f1: 2900, dur: 0.2, peak: 0.12 });
      noise(c, o, { type: 'highpass', f0: 3200, dur: 0.16, peak: 0.22 });
    },
  },
  charge_up: {
    dur: 0.75,
    render: (c, o, v) => {
      const saw = c.createOscillator();
      saw.type = 'sawtooth';
      saw.frequency.setValueAtTime(180 + v * 15, 0);
      saw.frequency.exponentialRampToValueAtTime(900, 0.65);
      const lp = c.createBiquadFilter();
      lp.frequency.setValueAtTime(400, 0);
      lp.frequency.exponentialRampToValueAtTime(3200, 0.65);
      const g = c.createGain();
      g.gain.setValueAtTime(0.0001, 0);
      g.gain.exponentialRampToValueAtTime(0.18, 0.6);
      g.gain.exponentialRampToValueAtTime(0.0001, 0.72);
      saw.connect(lp).connect(g).connect(o);
      saw.start(0);
      saw.stop(0.75);
      tone(c, o, { f0: 420, f1: 1900, sweep: 0.65, dur: 0.7, a: 0.5, peak: 0.12 });
      noise(c, o, { type: 'highpass', f0: 1500, f1: 7000, dur: 0.68, a: 0.55, peak: 0.25 });
    },
  },
  fire_cast: {
    dur: 0.55,
    render: (c, o, v) => {
      noise(c, o, { type: 'bandpass', f0: 600, f1: 2600 + v * 200, q: 1, dur: 0.45, a: 0.08, peak: 0.55 });
      tone(c, o, { f0: 200, f1: 520, dur: 0.32, peak: 0.2 });
    },
  },
  explosion: {
    dur: 1.5,
    render: (c, o, v, r) => {
      noise(c, o, { f0: 3200 - v * 200, f1: 180, dur: 1.25, a: 0.004, peak: 1 });
      tone(c, o, { f0: 95, f1: 28, sweep: 0.7, dur: 0.85, peak: 1, dist: 3.5 });
      noise(c, o, { type: 'bandpass', f0: 420, q: 0.7, dur: 0.6, peak: 0.45 });
      crackle(c, o, r, 22, 0.9, 0.3, 0.05);
    },
  },
  meteor_fall: {
    dur: 1.0,
    render: (c, o, v) => {
      tone(c, o, { f0: 1900 + v * 100, f1: 240, sweep: 0.95, dur: 0.98, a: 0.2, peak: 0.16 });
      noise(c, o, { type: 'bandpass', f0: 3200, f1: 380, q: 0.9, dur: 0.98, a: 0.8, peak: 0.45 });
    },
  },
  lightning_zap: {
    dur: 0.6,
    render: (c, o, v, r) => {
      noise(c, o, { type: 'highpass', f0: 3800, dur: 0.05, peak: 0.85 });
      noise(c, o, { type: 'bandpass', f0: 1800, q: 0.6, dur: 0.45, peak: 0.5 });
      const saw = c.createOscillator();
      saw.type = 'square';
      for (let t = 0; t < 0.4; t += 0.015) saw.frequency.setValueAtTime(70 + r() * 340 + v * 30, t);
      const g = c.createGain();
      env(g.gain, 0, 0.002, 0.42, 0.2);
      saw.connect(chain(c, g, 'lowpass', 4000)).connect(g);
      g.connect(o);
      saw.start(0);
      saw.stop(0.45);
      tone(c, o, { f0: 80, f1: 35, dur: 0.3, peak: 0.6 });
    },
  },
  dash: {
    dur: 0.5,
    render: (c, o, v) => {
      noise(c, o, { type: 'bandpass', f0: 300, f1: 2200 + v * 150, q: 1.2, dur: 0.3, a: 0.04, peak: 0.6 });
      tone(c, o, { f0: 190, f1: 55, t: 0.22, dur: 0.25, peak: 0.55 });
    },
  },
  shockwave: {
    dur: 0.9,
    render: (c, o, v) => {
      tone(c, o, { f0: 75 - v * 4, f1: 28, sweep: 0.6, dur: 0.7, peak: 0.95, dist: 2.5 });
      noise(c, o, { f0: 900, f1: 90, dur: 0.65, peak: 0.6 });
    },
  },
  footstep_grass: {
    dur: 0.1,
    render: (c, o, v) => {
      noise(c, o, { type: 'bandpass', f0: 1700 + v * 250, q: 0.7, dur: 0.06, peak: 0.25 });
      noise(c, o, { f0: 320, dur: 0.05, peak: 0.2 });
    },
  },
  footstep_stone: {
    dur: 0.1,
    render: (c, o, v) => {
      noise(c, o, { type: 'highpass', f0: 2600 + v * 300, dur: 0.03, peak: 0.2 });
      tone(c, o, { f0: 185 + v * 15, f1: 120, dur: 0.035, peak: 0.16 });
    },
  },
  coin: {
    dur: 0.35,
    render: (c, o, v) => {
      const lp = chain(c, o, 'lowpass', 6000);
      tone(c, lp, { type: 'square', f0: 988 * (1 + v * 0.02), dur: 0.07, peak: 0.1 });
      tone(c, lp, { type: 'square', f0: 1319 * (1 + v * 0.02), t: 0.07, dur: 0.25, peak: 0.1 });
    },
  },
  pickup: {
    dur: 0.3,
    render: (c, o, v) => {
      tone(c, o, { type: 'triangle', f0: 660 + v * 40, f1: 1320, dur: 0.16, peak: 0.25 });
      tone(c, o, { f0: 1980, t: 0.08, dur: 0.18, peak: 0.08 });
    },
  },
  levelup: {
    dur: 1.8,
    render: (c, o) => {
      const notes = [523.25, 659.25, 783.99, 1046.5];
      notes.forEach((f, i) => {
        tone(c, o, { type: 'triangle', f0: f, t: i * 0.11, dur: 0.6 + (i === 3 ? 0.9 : 0), peak: 0.22 });
        tone(c, o, { type: 'square', f0: f * 2, t: i * 0.11, dur: 0.18, peak: 0.03 });
      });
      [1046.5, 1318.5, 1568].forEach((f) => tone(c, o, { f0: f, t: 0.44, dur: 1.3, a: 0.05, peak: 0.08 }));
      noise(c, o, { type: 'highpass', f0: 7000, t: 0.44, dur: 1.1, a: 0.1, peak: 0.12 });
    },
  },
  ui_click: {
    dur: 0.06,
    render: (c, o, v) => {
      tone(c, chain(c, o, 'lowpass', 4000), { type: 'square', f0: 1500 + v * 100, dur: 0.03, peak: 0.07 });
      noise(c, o, { type: 'highpass', f0: 5000, dur: 0.01, peak: 0.1 });
    },
  },
  ui_open: {
    dur: 0.2,
    render: (c, o) => {
      tone(c, o, { type: 'triangle', f0: 520, f1: 920, dur: 0.13, peak: 0.14 });
    },
  },
  ui_close: {
    dur: 0.2,
    render: (c, o) => {
      tone(c, o, { type: 'triangle', f0: 920, f1: 520, dur: 0.13, peak: 0.12 });
    },
  },
  ui_error: {
    dur: 0.28,
    render: (c, o) => {
      const lp = chain(c, o, 'lowpass', 2500);
      tone(c, lp, { type: 'square', f0: 220, dur: 0.1, peak: 0.1 });
      tone(c, lp, { type: 'square', f0: 175, t: 0.11, dur: 0.14, peak: 0.1 });
    },
  },
  ui_buy: {
    dur: 0.5,
    render: (c, o) => {
      const lp = chain(c, o, 'lowpass', 6000);
      tone(c, lp, { type: 'square', f0: 1319, dur: 0.06, peak: 0.08 });
      tone(c, lp, { type: 'square', f0: 1760, t: 0.06, dur: 0.3, peak: 0.08 });
      tone(c, o, { f0: 2637, t: 0.08, dur: 0.35, peak: 0.05 });
    },
  },
  player_hurt: {
    dur: 0.32,
    render: (c, o, v) => {
      const bp = chain(c, o, 'bandpass', 900 + v * 80, 2);
      tone(c, bp, { type: 'sawtooth', f0: 270 + v * 15, f1: 150, dur: 0.2, peak: 0.55 });
      noise(c, o, { f0: 1500, dur: 0.08, peak: 0.4 });
    },
  },
  slime_cry: {
    dur: 0.55,
    render: (c, o, v) => {
      const os = tone(c, o, { f0: 390 + v * 40, f1: 250, dur: 0.45, a: 0.03, peak: 0.28 });
      lfo(c, os.frequency, 14, 45, 0.5);
      tone(c, o, { f0: 180, f1: 420, dur: 0.1, peak: 0.25 });
    },
  },
  slime_die: {
    dur: 0.7,
    render: (c, o, v) => {
      const os = tone(c, o, { f0: 320 + v * 30, f1: 75, dur: 0.45, peak: 0.3 });
      lfo(c, os.frequency, 18, 50, 0.5);
      noise(c, o, { f0: 1400, f1: 180, dur: 0.32, peak: 0.65 });
    },
  },
  wolf_cry: {
    dur: 1.0,
    render: (c, o, v) => {
      const lp = chain(c, o, 'lowpass', 2400);
      const bp = chain(c, lp, 'bandpass', 1100 + v * 80, 2.5);
      const os = c.createOscillator();
      os.type = 'sawtooth';
      os.frequency.setValueAtTime(360 + v * 25, 0);
      os.frequency.linearRampToValueAtTime(740, 0.35);
      os.frequency.linearRampToValueAtTime(540, 0.9);
      lfo(c, os.frequency, 6, 12, 0.95);
      const g = c.createGain();
      g.gain.setValueAtTime(0.0001, 0);
      g.gain.linearRampToValueAtTime(0.6, 0.12);
      g.gain.linearRampToValueAtTime(0.45, 0.6);
      g.gain.exponentialRampToValueAtTime(0.0001, 0.95);
      os.connect(g).connect(bp);
      os.start(0);
      os.stop(1);
    },
  },
  wolf_die: {
    dur: 0.65,
    render: (c, o, v) => {
      const bp = chain(c, o, 'bandpass', 950, 2);
      tone(c, bp, { type: 'sawtooth', f0: 640 + v * 40, f1: 190, dur: 0.5, peak: 0.6 });
      noise(c, o, { f0: 1200, dur: 0.12, peak: 0.35 });
    },
  },
  goblin_cry: {
    dur: 0.5,
    render: (c, o, v, r) => {
      const bp = chain(c, o, 'bandpass', 1500, 1.5);
      for (let i = 0; i < 6; i++) tone(c, bp, { type: 'square', f0: 480 + r() * 450 + v * 30, t: i * 0.065, dur: 0.06, peak: 0.25 });
    },
  },
  goblin_die: {
    dur: 0.55,
    render: (c, o, v) => {
      const bp = chain(c, o, 'bandpass', 1300, 1.4);
      tone(c, bp, { type: 'square', f0: 820 + v * 50, f1: 200, dur: 0.42, peak: 0.3 });
      noise(c, o, { f0: 1600, dur: 0.1, peak: 0.3 });
    },
  },
  golem_cry: {
    dur: 1.5,
    render: (c, o, v) => {
      const lp = chain(c, o, 'lowpass', 520);
      const g = c.createGain();
      g.gain.setValueAtTime(0.0001, 0);
      g.gain.linearRampToValueAtTime(0.55, 0.25);
      g.gain.exponentialRampToValueAtTime(0.0001, 1.4);
      const trem = c.createGain();
      trem.gain.value = 0.7;
      lfo(c, trem.gain, 9, 0.3, 1.45);
      const ws = c.createWaveShaper();
      ws.curve = distCurve(4);
      g.connect(trem).connect(ws).connect(lp);
      for (const f of [68 + v * 3, 70.5 + v * 3, 102]) {
        const os = c.createOscillator();
        os.type = 'sawtooth';
        os.frequency.setValueAtTime(f, 0);
        os.frequency.linearRampToValueAtTime(f * 0.8, 1.3);
        os.connect(g);
        os.start(0);
        os.stop(1.45);
      }
      noise(c, o, { f0: 300, dur: 1.2, a: 0.2, peak: 0.35 });
    },
  },
  golem_die: {
    dur: 2.4,
    render: (c, o, v, r) => {
      noise(c, o, { f0: 420, f1: 70, dur: 2.1, a: 0.02, peak: 0.95 });
      tone(c, o, { f0: 52 - v * 2, f1: 24, sweep: 1.8, dur: 2.0, peak: 0.95, dist: 3 });
      crackle(c, o, r, 30, 1.6, 0.35, 0.1);
      noise(c, o, { type: 'bandpass', f0: 700, q: 0.6, dur: 0.5, peak: 0.6 });
    },
  },
  telegraph: {
    dur: 0.7,
    render: (c, o) => {
      tone(c, o, { f0: 220, dur: 0.6, a: 0.05, peak: 0.14 });
      tone(c, o, { f0: 233, dur: 0.6, a: 0.05, peak: 0.14 });
      tone(c, o, { type: 'sawtooth', f0: 110, dur: 0.6, a: 0.1, peak: 0.05 });
    },
  },
  arrow_shot: {
    dur: 0.32,
    render: (c, o, v) => {
      tone(c, o, { type: 'triangle', f0: 190 + v * 12, f1: 120, dur: 0.13, peak: 0.32 });
      noise(c, o, { type: 'bandpass', f0: 2500, f1: 900, q: 1, dur: 0.22, a: 0.02, peak: 0.3 });
    },
  },
  bow_draw: {
    dur: 0.4,
    render: (c, o, v) => {
      // 나무 활대가 휘는 삐걱임 + 시위 마찰음
      const bp = chain(c, o, 'bandpass', 900 + v * 120, 4);
      const saw = c.createOscillator();
      saw.type = 'sawtooth';
      saw.frequency.setValueAtTime(70 + v * 6, 0);
      saw.frequency.linearRampToValueAtTime(110, 0.35);
      const g = c.createGain();
      g.gain.setValueAtTime(0.0001, 0);
      g.gain.linearRampToValueAtTime(0.35, 0.25);
      g.gain.exponentialRampToValueAtTime(0.0001, 0.38);
      saw.connect(g).connect(bp);
      saw.start(0);
      saw.stop(0.4);
      noise(c, o, { type: 'bandpass', f0: 3000, f1: 4500, q: 2, dur: 0.32, a: 0.2, peak: 0.12 });
    },
  },
  bow_release: {
    dur: 0.4,
    render: (c, o, v) => {
      // 시위 튕김 "퉁" + 화살 바람 가르는 소리
      tone(c, o, { type: 'triangle', f0: 165 + v * 10, f1: 95, sweep: 0.12, dur: 0.2, peak: 0.55 });
      tone(c, o, { f0: 330 + v * 20, f1: 190, dur: 0.12, peak: 0.2 });
      noise(c, o, { type: 'bandpass', f0: 1800, f1: 4200, q: 1.2, dur: 0.25, a: 0.01, peak: 0.4 });
    },
  },
  arrow_thunk: {
    dur: 0.3,
    render: (c, o, v) => {
      noise(c, o, { type: 'bandpass', f0: 900 + v * 120, f1: 380, q: 1.3, dur: 0.09, peak: 0.85 });
      tone(c, o, { f0: 260 + v * 15, f1: 110, dur: 0.1, peak: 0.45 });
      tone(c, o, { type: 'triangle', f0: 520, dur: 0.15, peak: 0.08 });
    },
  },
  arrow_rain: {
    dur: 1.5,
    render: (c, o, v, r) => {
      // 수십 발이 연달아 내리꽂히는 소리
      noise(c, o, { type: 'bandpass', f0: 2500, f1: 900, q: 0.8, dur: 1.3, a: 0.15, peak: 0.35 });
      for (let i = 0; i < 26; i++) {
        const t = 0.15 + r() * 1.15;
        noise(c, o, { type: 'bandpass', f0: 700 + r() * 600 + v * 40, q: 1.5, t, dur: 0.05, peak: 0.25 + r() * 0.3 });
      }
    },
  },
  heal: {
    dur: 1.3,
    render: (c, o) => {
      [784, 988, 1175, 1568].forEach((f, i) => tone(c, o, { f0: f, t: i * 0.08, dur: 1.0, a: 0.15, peak: 0.08 }));
      noise(c, o, { type: 'highpass', f0: 6500, dur: 1.0, a: 0.2, peak: 0.1 });
    },
  },
  portal: {
    dur: 1.5,
    render: (c, o) => {
      const os = tone(c, o, { f0: 200, f1: 820, sweep: 1.2, dur: 1.4, a: 0.2, peak: 0.2 });
      lfo(c, os.frequency, 7, 30, 1.4);
      noise(c, o, { type: 'bandpass', f0: 400, f1: 3000, q: 2, dur: 1.3, a: 0.4, peak: 0.3 });
    },
  },
  kill_whump: {
    dur: 0.7,
    render: (c, o, v) => {
      tone(c, o, { f0: 120 - v * 6, f1: 38, sweep: 0.4, dur: 0.5, peak: 0.85, dist: 2 });
      noise(c, o, { f0: 650, f1: 120, dur: 0.25, peak: 0.5 });
    },
  },
  stun: {
    dur: 0.5,
    render: (c, o) => {
      const os = tone(c, o, { f0: 1400, f1: 1000, dur: 0.42, peak: 0.1 });
      lfo(c, os.frequency, 16, 160, 0.45);
    },
  },
  drop: {
    dur: 0.3,
    render: (c, o, v) => {
      tone(c, o, { f0: 1250 + v * 120, dur: 0.18, peak: 0.08 });
      tone(c, o, { f0: 620, f1: 300, dur: 0.08, peak: 0.12 });
    },
  },
  potion: {
    dur: 0.55,
    render: (c, o, v, r) => {
      for (let i = 0; i < 8; i++) tone(c, o, { f0: 420 + r() * 520, t: i * 0.04, dur: 0.035, peak: 0.12 });
      tone(c, o, { f0: 330 + v * 20, f1: 950, t: 0.2, dur: 0.3, peak: 0.12 });
    },
  },
  skill_up: {
    dur: 0.7,
    render: (c, o) => {
      [659, 880, 1319].forEach((f, i) => tone(c, o, { type: 'triangle', f0: f, t: i * 0.07, dur: 0.45, peak: 0.16 }));
      noise(c, o, { type: 'highpass', f0: 6500, t: 0.1, dur: 0.4, peak: 0.1 });
    },
  },
};

export const VARIANTS = 3;
export type SfxBank = Map<SfxId, AudioBuffer[]>;

/** 모든 효과음 × 변형을 미리 렌더링 */
export async function renderBank(sampleRate: number): Promise<SfxBank> {
  const bank: SfxBank = new Map();
  const jobs: Promise<void>[] = [];
  for (const id of Object.keys(DEFS) as SfxId[]) {
    const def = DEFS[id];
    const arr: AudioBuffer[] = [];
    bank.set(id, arr);
    for (let v = 0; v < VARIANTS; v++) {
      const ctx = new OfflineAudioContext(1, Math.ceil((def.dur + 0.05) * sampleRate), sampleRate);
      let seed = (id.length * 131 + v * 977) >>> 0;
      const rnd = (): number => {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        return seed / 4294967296;
      };
      const out = ctx.createGain();
      out.connect(ctx.destination);
      def.render(ctx, out, v, rnd);
      jobs.push(
        ctx.startRendering().then((buf) => {
          arr[v] = buf;
        }),
      );
    }
  }
  await Promise.all(jobs);
  return bank;
}
