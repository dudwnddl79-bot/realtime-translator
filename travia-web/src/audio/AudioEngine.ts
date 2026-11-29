import * as THREE from 'three';
import { FEEL, type Tier } from '../config/feel';
import type { HitMaterial } from '../config/monsters';
import { renderBank, VARIANTS, type SfxBank, type SfxId } from './Sfx';
import { Music } from './Music';

export type Bus = 'sfx' | 'ui';

export interface PlayOpts {
  pos?: THREE.Vector3;
  vol?: number;
  rate?: number;
  bus?: Bus;
  /** 피치/볼륨 랜덤 끄기 (UI 등) */
  exact?: boolean;
  delay?: number;
}

/**
 * 믹서 구조:
 *   sfx 버스 ─┬────────────────┐
 *            └→ 리버브 send ──┤
 *   ui 버스 ──────────────────┼→ 마스터 컴프레서 → 마스터 게인 → 출력
 *   bgm 버스 → 덕킹 게인 ─────┘ (bgm도 리버브 send)
 */
export class AudioEngine {
  ctx: AudioContext | null = null;
  private bank: SfxBank | null = null;
  private master!: GainNode;
  private comp!: DynamicsCompressorNode;
  private buses!: Record<Bus | 'bgm', GainNode>;
  private duckGain!: GainNode;
  private reverbIn!: GainNode;
  music: Music | null = null;
  private variantIdx = new Map<SfxId, number>();
  private active = new Map<SfxId, number>();
  private lastAt = new Map<SfxId, number>();
  private listenerPos = new THREE.Vector3();
  ready = false;

  /** 반드시 사용자 클릭/키 입력 핸들러 안에서 호출 (브라우저 autoplay 정책) */
  async init(): Promise<void> {
    if (this.ctx) {
      await this.ctx.resume();
      return;
    }
    const ctx = new AudioContext({ latencyHint: 'interactive' });
    this.ctx = ctx;
    await ctx.resume();
    this.comp = ctx.createDynamicsCompressor();
    this.comp.threshold.value = -14;
    this.comp.knee.value = 8;
    this.comp.ratio.value = 4;
    this.comp.attack.value = 0.004;
    this.comp.release.value = 0.18;
    this.master = ctx.createGain();
    this.comp.connect(this.master).connect(ctx.destination);
    this.buses = { sfx: ctx.createGain(), ui: ctx.createGain(), bgm: ctx.createGain() };
    this.duckGain = ctx.createGain();
    this.buses.sfx.connect(this.comp);
    this.buses.ui.connect(this.comp);
    this.buses.bgm.connect(this.duckGain).connect(this.comp);

    // 리버브: 생성한 임펄스 응답 (스테레오, 1.8초 감쇠)
    const conv = ctx.createConvolver();
    conv.buffer = this.makeImpulse(1.8);
    this.reverbIn = ctx.createGain();
    this.reverbIn.gain.value = FEEL.audio.reverbSend;
    const sfxSend = ctx.createGain();
    sfxSend.gain.value = 1;
    this.buses.sfx.connect(sfxSend).connect(this.reverbIn).connect(conv).connect(this.comp);
    // BGM 리버브는 덕킹 이후에서 보내야 볼륨/덕킹을 함께 따른다
    const bgmSend = ctx.createGain();
    bgmSend.gain.value = 0.35;
    this.duckGain.connect(bgmSend).connect(conv);

    this.applyVolumes();
    this.music = new Music(ctx, this.buses.bgm);
    this.bank = await renderBank(ctx.sampleRate);
    this.ready = true;
  }

  private makeImpulse(sec: number): AudioBuffer {
    const ctx = this.ctx!;
    const len = Math.floor(ctx.sampleRate * sec);
    const buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.2);
    }
    return buf;
  }

  applyVolumes(): void {
    if (!this.ctx) return;
    const a = FEEL.audio;
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(a.muted ? 0 : a.master, t, 0.03);
    this.buses.sfx.gain.setTargetAtTime(a.sfx, t, 0.03);
    this.buses.ui.gain.setTargetAtTime(a.ui, t, 0.03);
    this.buses.bgm.gain.setTargetAtTime(a.bgm, t, 0.03);
    this.reverbIn.gain.setTargetAtTime(a.reverbSend, t, 0.03);
  }

  setListener(pos: THREE.Vector3): void {
    this.listenerPos.copy(pos);
    const ctx = this.ctx;
    if (!ctx) return;
    const L = ctx.listener;
    // 쿼터뷰: 화면 위쪽 = 월드 (-1,0,-1) 방향
    const f = -Math.SQRT1_2;
    if (L.positionX) {
      L.positionX.value = pos.x;
      L.positionY.value = 3;
      L.positionZ.value = pos.z;
      L.forwardX.value = f;
      L.forwardY.value = 0;
      L.forwardZ.value = f;
      L.upX.value = 0;
      L.upY.value = 1;
      L.upZ.value = 0;
    } else {
      L.setPosition(pos.x, 3, pos.z);
      L.setOrientation(f, 0, f, 0, 1, 0);
    }
  }

  play(id: SfxId, o: PlayOpts = {}): void {
    const ctx = this.ctx;
    const bank = this.bank;
    if (!ctx || !bank || !this.ready) return;
    const bufs = bank.get(id);
    if (!bufs) return;
    const now = ctx.currentTime;
    // 같은 소리가 같은 순간 겹치면 소리만 커지고 탁해지므로 제한
    if ((this.active.get(id) ?? 0) >= 6) return;
    const last = this.lastAt.get(id) ?? -1;
    if (now - last < 0.018) return;
    this.lastAt.set(id, now);

    const vi = ((this.variantIdx.get(id) ?? -1) + 1) % VARIANTS;
    this.variantIdx.set(id, vi);
    const src = ctx.createBufferSource();
    src.buffer = bufs[vi];
    const a = FEEL.audio;
    const pr = o.exact ? 0 : (Math.random() * 2 - 1) * a.pitchRand;
    src.playbackRate.value = (o.rate ?? 1) * (1 + pr);
    const g = ctx.createGain();
    const vr = o.exact ? 0 : (Math.random() * 2 - 1) * a.volRand;
    g.gain.value = (o.vol ?? 1) * (1 + vr);
    src.connect(g);
    let tail: AudioNode = g;
    if (o.pos) {
      const p = ctx.createPanner();
      p.panningModel = 'equalpower';
      p.distanceModel = 'linear';
      p.refDistance = 5;
      p.maxDistance = 32;
      p.rolloffFactor = 1;
      if (p.positionX) {
        p.positionX.value = o.pos.x;
        p.positionY.value = 0.5;
        p.positionZ.value = o.pos.z;
      } else p.setPosition(o.pos.x, 0.5, o.pos.z);
      g.connect(p);
      tail = p;
    }
    tail.connect(this.buses[o.bus ?? 'sfx']);
    this.active.set(id, (this.active.get(id) ?? 0) + 1);
    src.onended = (): void => {
      this.active.set(id, Math.max(0, (this.active.get(id) ?? 1) - 1));
      tail.disconnect();
    };
    src.start(now + (o.delay ?? 0));
  }

  ui(id: SfxId): void {
    this.play(id, { bus: 'ui', exact: true });
  }

  /**
   * 타격음 3층 레이어: 저음 임팩트 + 소재음 + 고음 스파클.
   * 등급(약 < 스킬 < 크리)이 오를수록 피치를 낮춰 더 무겁고 길게.
   */
  hit(material: HitMaterial, tier: Tier, pos: THREE.Vector3): void {
    const rate = tier === 'crit' ? 0.82 : tier === 'skill' ? 0.9 : 1;
    const impact: SfxId = tier === 'basic' ? 'impact_light' : 'impact_heavy';
    const mat: SfxId =
      material === 'metal' ? 'mat_metal'
      : material === 'blunt' ? 'mat_blunt'
      : material === 'magic' ? 'mat_magic'
      : material === 'fire' ? 'mat_fire'
      : material === 'lightning' ? 'mat_lightning'
      : material === 'pierce' ? 'arrow_thunk'
      : 'mat_flesh';
    this.play(impact, { pos, vol: tier === 'basic' ? 0.75 : 1, rate });
    this.play(mat, { pos, vol: tier === 'basic' ? 0.7 : 0.9, rate });
    this.play('sparkle', { pos, vol: tier === 'crit' ? 0.9 : 0.5, rate: rate * 1.05 });
    if (tier === 'crit') this.play('crit_ting', { pos, vol: 0.9 });
  }

  /** 큰 타격 순간 BGM 볼륨을 잠깐 낮춘다 */
  duck(strength = 1): void {
    if (!this.ctx) return;
    const g = this.duckGain.gain;
    const t = this.ctx.currentTime;
    const to = 1 - (1 - FEEL.audio.duckTo) * strength;
    g.cancelScheduledValues(t);
    g.setValueAtTime(g.value, t);
    g.setTargetAtTime(to, t, 0.012);
    g.setTargetAtTime(1, t + FEEL.audio.duckMs / 1000, 0.14);
  }

  update(): void {
    this.music?.tick();
  }
}
