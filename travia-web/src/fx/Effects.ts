import * as THREE from 'three';
import { Particles } from './Particles';
import { FEEL, type Tier } from '../config/feel';
import { rr, easeOutCubic } from '../core/util';

interface Fx {
  obj: THREE.Object3D;
  t: number;
  life: number;
  update: (p: number, dt: number) => void;
  done?: () => void;
  dispose?: () => void;
}

export interface TelegraphHandle {
  readonly progress: number;
  cancel: () => void;
}

const tmpC = new THREE.Color();

/** 룬 문양 마법진 텍스처 (흰색 → 재질 색으로 틴트) */
function makeCircleTexture(): THREE.CanvasTexture {
  const S = 256;
  const cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const g = cv.getContext('2d')!;
  g.translate(S / 2, S / 2);
  g.strokeStyle = '#fff';
  g.fillStyle = '#fff';
  g.lineWidth = 3;
  const circ = (r: number, w: number): void => {
    g.lineWidth = w;
    g.beginPath();
    g.arc(0, 0, r, 0, Math.PI * 2);
    g.stroke();
  };
  circ(122, 4);
  circ(108, 2);
  circ(70, 3);
  // 육망성
  g.lineWidth = 2.5;
  for (let k = 0; k < 2; k++) {
    g.beginPath();
    for (let i = 0; i <= 3; i++) {
      const a = (i / 3) * Math.PI * 2 + k * Math.PI;
      const x = Math.sin(a) * 106;
      const y = -Math.cos(a) * 106;
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    }
    g.stroke();
  }
  // 룬 글자 (짧은 획 조합)
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    g.save();
    g.rotate(a);
    g.translate(0, -115);
    g.lineWidth = 2;
    g.beginPath();
    const kind = i % 4;
    if (kind === 0) {
      g.moveTo(-4, -4);
      g.lineTo(4, 4);
      g.moveTo(4, -4);
      g.lineTo(-4, 4);
    } else if (kind === 1) {
      g.moveTo(0, -5);
      g.lineTo(0, 5);
      g.moveTo(-4, 0);
      g.lineTo(4, 0);
    } else if (kind === 2) {
      g.arc(0, 0, 4, 0, Math.PI * 1.5);
    } else {
      g.moveTo(-4, 4);
      g.lineTo(0, -5);
      g.lineTo(4, 4);
    }
    g.stroke();
    g.restore();
  }
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    g.beginPath();
    g.arc(Math.sin(a) * 70, -Math.cos(a) * 70, 5, 0, Math.PI * 2);
    g.fill();
  }
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeRadialTexture(): THREE.CanvasTexture {
  const S = 128;
  const cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const g = cv.getContext('2d')!;
  const grd = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.4, 'rgba(255,255,255,0.45)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, S, S);
  return new THREE.CanvasTexture(cv);
}

/** 칼 궤적용 호(arc) 지오메트리: aT = 호를 따라 0~1, aR = 안쪽 0 / 바깥 1 */
function makeArcGeometry(segments = 40): THREE.BufferGeometry {
  const pos: number[] = [];
  const at: number[] = [];
  const ar: number[] = [];
  const idx: number[] = [];
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    pos.push(0, 0, 0, 0, 0, 0); // 실제 위치는 셰이더에서 계산
    at.push(t, t);
    ar.push(0, 1);
    if (i < segments) {
      const a = i * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aT', new THREE.Float32BufferAttribute(at, 1));
  g.setAttribute('aR', new THREE.Float32BufferAttribute(ar, 1));
  g.setIndex(idx);
  return g;
}

export class Effects {
  readonly group = new THREE.Group();
  readonly particles = new Particles();
  private fx: Fx[] = [];
  private circleTex = makeCircleTexture();
  private radialTex = makeRadialTexture();
  private arcGeo = makeArcGeometry();
  private ringGeo = new THREE.RingGeometry(0.86, 1, 56);
  private discGeo = new THREE.CircleGeometry(1, 48);
  private planeGeo = new THREE.PlaneGeometry(2, 2);
  private pillarGeo = new THREE.CylinderGeometry(1, 1, 1, 24, 1, true);
  private lights: { l: THREE.PointLight; t: number; life: number; i0: number }[] = [];

  constructor(scene: THREE.Scene) {
    scene.add(this.group);
    scene.add(this.particles.points);
    this.ringGeo.rotateX(-Math.PI / 2);
    this.discGeo.rotateX(-Math.PI / 2);
    this.planeGeo.rotateX(-Math.PI / 2);
    this.pillarGeo.translate(0, 0.5, 0);
    for (let i = 0; i < 5; i++) {
      const l = new THREE.PointLight(0xffffff, 0, 9, 1.6);
      scene.add(l);
      this.lights.push({ l, t: 0, life: 0, i0: 0 });
    }
  }

  private add(f: Fx): Fx {
    this.group.add(f.obj);
    this.fx.push(f);
    return f;
  }

  update(dt: number): void {
    for (let i = this.fx.length - 1; i >= 0; i--) {
      const f = this.fx[i];
      f.t += dt;
      const p = Math.min(1, f.t / f.life);
      f.update(p, dt);
      if (p >= 1) {
        this.fx.splice(i, 1);
        this.group.remove(f.obj);
        f.dispose?.();
        f.done?.();
      }
    }
    for (const L of this.lights) {
      if (L.life <= 0) continue;
      L.t += dt;
      const p = L.t / L.life;
      L.l.intensity = p >= 1 ? 0 : L.i0 * (1 - p) * (1 - p);
      if (p >= 1) L.life = 0;
    }
    this.particles.update(dt);
  }

  clear(): void {
    for (const f of this.fx) {
      this.group.remove(f.obj);
      f.dispose?.();
    }
    this.fx.length = 0;
    this.particles.clear();
    for (const L of this.lights) {
      L.life = 0;
      L.l.intensity = 0;
    }
  }

  // ---------------- 파티클 프리셋 ----------------
  burst(pos: THREE.Vector3, n: number, colors: number[], speed: number, o: { up?: number; grav?: number; size?: number; life?: number; drag?: number; spread?: number } = {}): void {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const el = (Math.random() - 0.2) * (o.spread ?? 1);
      const sp = speed * rr(0.35, 1);
      tmpC.setHex(colors[i % colors.length]);
      this.particles.emit({
        x: pos.x, y: pos.y, z: pos.z,
        vx: Math.cos(a) * sp, vy: (o.up ?? 0.6) * sp * (0.4 + el), vz: Math.sin(a) * sp,
        life: (o.life ?? 0.5) * rr(0.6, 1.2), size: (o.size ?? 0.22) * rr(0.6, 1.3), color: tmpC,
        grav: o.grav ?? 9, drag: o.drag ?? 3,
      });
    }
  }

  /** 방향성 스파크 (타격 방향으로 튐) */
  sparks(pos: THREE.Vector3, dir: THREE.Vector3, n: number, color: number, speed = 9): void {
    for (let i = 0; i < n; i++) {
      const a = Math.atan2(dir.z, dir.x) + rr(-1.0, 1.0);
      const sp = speed * rr(0.4, 1.1);
      tmpC.setHex(i % 3 === 0 ? 0xffffff : color);
      this.particles.emit({
        x: pos.x, y: pos.y, z: pos.z,
        vx: Math.cos(a) * sp, vy: rr(1, 6), vz: Math.sin(a) * sp,
        life: rr(0.18, 0.4), size: rr(0.1, 0.2), sizeEnd: 0.02, color: tmpC, grav: 18, drag: 4,
      });
    }
  }

  /** 등급별 타격 이펙트 묶음 */
  hitFx(pos: THREE.Vector3, dir: THREE.Vector3, tier: Tier, color: number): void {
    const n = FEEL.particles[tier];
    this.sparks(pos, dir, n, color, tier === 'basic' ? 8 : 12);
    this.burst(pos, Math.round(n * 0.4), [color, 0xffffff], tier === 'crit' ? 4 : 2.5, { up: 0.5, grav: 2, size: 0.32, life: 0.25, drag: 6 });
    this.flash(pos, color, tier === 'crit' ? 2.4 : tier === 'skill' ? 1.6 : 1.0, tier === 'crit' ? 0.4 : 0.25);
    this.impactStar(pos, tier === 'crit' ? 1.6 : tier === 'skill' ? 1.1 : 0.75, tier === 'crit' ? 0xfff0a0 : 0xffffff);
    if (tier !== 'basic') this.ring(pos.clone().setY(0.06), color, tier === 'crit' ? 2.4 : 1.6, 0.35);
    if (tier === 'crit') this.light(pos, 0xffe0a0, 14, 0.25);
  }

  /** 타격 순간 번쩍이는 십자 섬광 (카메라를 향하는 평면) */
  impactStar(pos: THREE.Vector3, size: number, color: number): void {
    const mat = new THREE.MeshBasicMaterial({ map: this.radialTex, color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false });
    const g = new THREE.Group();
    const a = new THREE.Mesh(new THREE.PlaneGeometry(1, 0.16), mat);
    const b = new THREE.Mesh(new THREE.PlaneGeometry(0.16, 1), mat);
    const c = new THREE.Mesh(new THREE.PlaneGeometry(0.6, 0.6), mat);
    g.add(a, b, c);
    g.position.copy(pos);
    g.rotation.z = rr(0, Math.PI);
    g.renderOrder = 20;
    this.add({
      obj: g, t: 0, life: 0.14,
      update: (p) => {
        g.quaternion.copy(this.cameraQuat);
        g.rotateZ(0.6);
        const s = size * (0.6 + easeOutCubic(p) * 0.9);
        g.scale.set(s, s, s);
        mat.opacity = (1 - p) * 1.4;
      },
      dispose: () => {
        mat.dispose();
        a.geometry.dispose();
        b.geometry.dispose();
        c.geometry.dispose();
      },
    });
  }

  cameraQuat = new THREE.Quaternion();

  flash(pos: THREE.Vector3, color: number, size: number, life: number): void {
    const mat = new THREE.MeshBasicMaterial({ map: this.radialTex, color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
    const m = new THREE.Mesh(this.planeGeo, mat);
    m.position.copy(pos).setY(0.08);
    this.add({
      obj: m, t: 0, life,
      update: (p) => {
        m.scale.setScalar(size * (0.5 + p));
        mat.opacity = (1 - p) * 0.9;
      },
      dispose: () => mat.dispose(),
    });
  }

  /** 바닥 충격파 링 */
  ring(pos: THREE.Vector3, color: number, maxR: number, life: number, opts: { width?: number; delay?: number } = {}): void {
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    const m = new THREE.Mesh(this.ringGeo, mat);
    m.position.copy(pos);
    m.position.y = Math.max(0.05, pos.y);
    const w = opts.width ?? 1;
    m.visible = !opts.delay;
    const delay = opts.delay ?? 0;
    this.add({
      obj: m, t: -delay, life,
      update: (p) => {
        if (p <= 0) return;
        m.visible = true;
        const e = easeOutCubic(p);
        m.scale.set(0.15 + maxR * e, 1, 0.15 + maxR * e);
        m.scale.y = w;
        mat.opacity = (1 - p) * 1.2;
      },
      dispose: () => mat.dispose(),
    });
  }

  /**
   * 칼 궤적. 호를 따라 빛나는 머리가 지나가며 꼬리가 사라진다.
   * tilt: 진행 방향 축 기준 회전 (0=수평 베기, π/2=내려찍기), flip: 진행 방향 반전
   */
  slash(pos: THREE.Vector3, facing: number, o: { radius?: number; width?: number; arc?: number; tilt?: number; flip?: boolean; color?: number; life?: number; yaw?: number } = {}): void {
    const radius = o.radius ?? 1.3;
    const width = o.width ?? 0.45;
    const arc = o.arc ?? Math.PI * 0.95;
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uHead: { value: 0 },
        uColor: { value: new THREE.Color(o.color ?? 0xbfe6ff) },
        uR0: { value: radius - width },
        uR1: { value: radius },
        uArc: { value: arc },
        uFade: { value: 1 },
      },
      vertexShader: /* glsl */ `
        attribute float aT;
        attribute float aR;
        uniform float uR0, uR1, uArc;
        varying float vT;
        varying float vR;
        void main() {
          vT = aT; vR = aR;
          float a = -uArc * 0.5 + aT * uArc;
          float r = mix(uR0, uR1, aR);
          vec3 p = vec3(sin(a) * r, 0.0, cos(a) * r);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform float uHead;
        uniform vec3 uColor;
        uniform float uFade;
        varying float vT;
        varying float vR;
        void main() {
          float behind = uHead - vT;
          if (behind < 0.0) discard;
          float tail = 1.0 - smoothstep(0.0, 0.55, behind);
          float edge = smoothstep(0.0, 0.35, vR) * (1.0 - smoothstep(0.85, 1.0, vR));
          float core = smoothstep(0.55, 0.95, vR) * (1.0 - smoothstep(0.95, 1.0, vR));
          vec3 col = mix(uColor, vec3(1.0), core * 0.8) * (1.4 + core);
          gl_FragColor = vec4(col, tail * edge * uFade);
        }`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(this.arcGeo, mat);
    mesh.frustumCulled = false;
    const holder = new THREE.Group();
    holder.position.copy(pos);
    holder.rotation.y = facing + (o.yaw ?? 0);
    const tiltG = new THREE.Group();
    tiltG.rotation.z = o.tilt ?? 0;
    holder.add(tiltG);
    tiltG.add(mesh);
    if (o.flip) mesh.scale.x = -1;
    holder.renderOrder = 15;
    const life = o.life ?? 0.24;
    this.add({
      obj: holder, t: 0, life,
      update: (p) => {
        mat.uniforms.uHead.value = easeOutCubic(Math.min(1, p * 1.6)) * 1.25;
        mat.uniforms.uFade.value = p < 0.6 ? 1 : 1 - (p - 0.6) / 0.4;
      },
      dispose: () => mat.dispose(),
    });
  }

  /** 시전/예고용 회전 마법진. 반환된 함수로 조기 종료 */
  magicCircle(pos: THREE.Vector3, color: number, radius: number, life: number, spin = 1.5): () => void {
    const mat = new THREE.MeshBasicMaterial({ map: this.circleTex, color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
    const m = new THREE.Mesh(this.planeGeo, mat);
    m.position.copy(pos).setY(0.04);
    const glowMat = new THREE.MeshBasicMaterial({ map: this.radialTex, color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.5 });
    const glow = new THREE.Mesh(this.planeGeo, glowMat);
    glow.position.y = -0.01;
    m.add(glow);
    let ending = false;
    const f = this.add({
      obj: m, t: 0, life,
      update: (p, dt) => {
        const pop = Math.min(1, f.t / 0.15);
        m.scale.setScalar(radius * (0.4 + 0.6 * easeOutCubic(pop)));
        m.rotation.y += spin * dt;
        const fade = p > 0.8 ? (1 - p) / 0.2 : 1;
        mat.opacity = fade * (0.85 + Math.sin(f.t * 20) * 0.1);
        glowMat.opacity = fade * 0.45;
        if (Math.random() < 0.5) {
          const a = Math.random() * Math.PI * 2;
          const r = radius * rr(0.3, 1);
          tmpC.setHex(color);
          this.particles.emit({ x: pos.x + Math.cos(a) * r, y: 0.1, z: pos.z + Math.sin(a) * r, vx: 0, vy: rr(1.5, 3.5), vz: 0, life: rr(0.3, 0.6), size: rr(0.1, 0.2), color: tmpC, grav: 0, drag: 1 });
        }
      },
      dispose: () => {
        mat.dispose();
        glowMat.dispose();
      },
    });
    return () => {
      if (ending) return;
      ending = true;
      // 남은 시간을 0.15초로 줄여 자연스럽게 사라지게
      f.life = f.t + 0.15;
    };
  }

  /** 적 공격 예고(빨간 범위). 채워지는 원으로 남은 시간을 보여준다 */
  telegraph(pos: THREE.Vector3, radius: number, dur: number, color = 0xff3020, onDone?: () => void): TelegraphHandle {
    const g = new THREE.Group();
    g.position.copy(pos).setY(0.05);
    const ringMat = new THREE.MeshBasicMaterial({ color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    const fillMat = new THREE.MeshBasicMaterial({ color, transparent: true, depthWrite: false, opacity: 0.25, blending: THREE.AdditiveBlending });
    const baseMat = new THREE.MeshBasicMaterial({ color, transparent: true, depthWrite: false, opacity: 0.12, blending: THREE.AdditiveBlending });
    const ring = new THREE.Mesh(this.ringGeo, ringMat);
    const fill = new THREE.Mesh(this.discGeo, fillMat);
    const base = new THREE.Mesh(this.discGeo, baseMat);
    ring.scale.set(radius, 1, radius);
    base.scale.set(radius, 1, radius);
    g.add(base, fill, ring);
    let cancelled = false;
    const f = this.add({
      obj: g, t: 0, life: dur,
      update: (p) => {
        fill.scale.set(radius * p, 1, radius * p);
        ringMat.opacity = 0.6 + Math.sin(f.t * 18) * 0.3;
        fillMat.opacity = 0.25 + p * 0.25;
      },
      done: () => {
        if (!cancelled) onDone?.();
      },
      dispose: () => {
        ringMat.dispose();
        fillMat.dispose();
        baseMat.dispose();
      },
    });
    return {
      get progress() {
        return Math.min(1, f.t / f.life);
      },
      cancel: () => {
        cancelled = true;
        f.life = f.t;
      },
    };
  }

  /** 빛기둥 (레벨업, 치유, 포탈 도착) */
  pillar(pos: THREE.Vector3, color: number, radius: number, height: number, life: number): void {
    const mat = new THREE.ShaderMaterial({
      uniforms: { uColor: { value: new THREE.Color(color) }, uA: { value: 1 } },
      vertexShader: /* glsl */ `varying float vY; void main(){ vY = position.y; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0);} `,
      fragmentShader: /* glsl */ `uniform vec3 uColor; uniform float uA; varying float vY; void main(){ float a = (1.0 - vY) * uA; gl_FragColor = vec4(uColor*1.15, a*a*0.7); }`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    const m = new THREE.Mesh(this.pillarGeo, mat);
    m.position.copy(pos).setY(0);
    this.add({
      obj: m, t: 0, life,
      update: (p) => {
        const e = easeOutCubic(Math.min(1, p * 3));
        m.scale.set(radius * (1.2 - p * 0.5), height * e, radius * (1.2 - p * 0.5));
        mat.uniforms.uA.value = 1 - p;
        if (Math.random() < 0.7) {
          const a = Math.random() * Math.PI * 2;
          tmpC.setHex(color);
          this.particles.emit({ x: pos.x + Math.cos(a) * radius, y: 0.1, z: pos.z + Math.sin(a) * radius, vx: 0, vy: rr(3, 6), vz: 0, life: rr(0.4, 0.8), size: rr(0.12, 0.22), color: tmpC, grav: 0, drag: 1 });
        }
      },
      dispose: () => mat.dispose(),
    });
  }

  /** 지그재그 번개 줄기 (매 프레임 모양이 바뀌어 지직거림) */
  lightning(from: THREE.Vector3, to: THREE.Vector3, color = 0x9fd8ff, life = 0.28): void {
    const N = 14;
    const makeRibbon = (w: number): { mesh: THREE.Mesh; geo: THREE.BufferGeometry; mat: THREE.MeshBasicMaterial } => {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array((N + 1) * 2 * 3), 3));
      const idx: number[] = [];
      for (let i = 0; i < N; i++) {
        const a = i * 2;
        idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
      geo.setIndex(idx);
      const mat = new THREE.MeshBasicMaterial({ color: w > 0.2 ? color : 0xffffff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.frustumCulled = false;
      mesh.userData.w = w;
      return { mesh, geo, mat };
    };
    const glow = makeRibbon(0.42);
    const core = makeRibbon(0.1);
    const g = new THREE.Group();
    g.add(glow.mesh, core.mesh);
    g.renderOrder = 18;
    const dir = new THREE.Vector3();
    const side = new THREE.Vector3();
    const camFwd = new THREE.Vector3();
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= N; i++) pts.push(new THREE.Vector3());
    let lastJ = -1;
    const rebuild = (): void => {
      dir.subVectors(to, from);
      const len = dir.length();
      dir.normalize();
      camFwd.set(0, 0, -1).applyQuaternion(this.cameraQuat);
      side.crossVectors(dir, camFwd).normalize();
      for (let i = 0; i <= N; i++) {
        const t = i / N;
        const j = i === 0 || i === N ? 0 : rr(-1, 1) * len * 0.08;
        pts[i].copy(from).addScaledVector(dir, len * t).addScaledVector(side, j).setY(from.y + (to.y - from.y) * t + rr(-0.15, 0.15) * (i % N ? 1 : 0));
      }
      for (const rb of [glow, core]) {
        const w = rb.mesh.userData.w as number;
        const arr = rb.geo.getAttribute('position') as THREE.BufferAttribute;
        for (let i = 0; i <= N; i++) {
          arr.setXYZ(i * 2, pts[i].x + side.x * w, pts[i].y + side.y * w, pts[i].z + side.z * w);
          arr.setXYZ(i * 2 + 1, pts[i].x - side.x * w, pts[i].y - side.y * w, pts[i].z - side.z * w);
        }
        arr.needsUpdate = true;
      }
    };
    rebuild();
    this.add({
      obj: g, t: 0, life,
      update: (p) => {
        const j = Math.floor(p * 6);
        if (j !== lastJ) {
          lastJ = j;
          rebuild();
        }
        const a = (1 - p) * (0.6 + Math.random() * 0.4);
        glow.mat.opacity = a * 0.7;
        core.mat.opacity = a;
      },
      dispose: () => {
        glow.geo.dispose();
        core.geo.dispose();
        glow.mat.dispose();
        core.mat.dispose();
      },
    });
  }

  /** 순간 조명 (폭발 시 주변을 밝힘) */
  light(pos: THREE.Vector3, color: number, intensity: number, life: number, dist = 9): void {
    let L = this.lights.find((x) => x.life <= 0);
    if (!L) L = this.lights.reduce((a, b) => (a.t / a.life > b.t / b.life ? a : b));
    L.l.position.copy(pos).setY(Math.max(1.2, pos.y + 0.6));
    L.l.color.setHex(color);
    L.l.distance = dist;
    L.i0 = intensity;
    L.l.intensity = intensity;
    L.t = 0;
    L.life = life;
  }

  /** 바닥 그을음 자국 */
  scorch(pos: THREE.Vector3, radius: number, life = 3): void {
    const mat = new THREE.MeshBasicMaterial({ map: this.radialTex, color: 0x000000, transparent: true, depthWrite: false, opacity: 0.6 });
    const m = new THREE.Mesh(this.planeGeo, mat);
    m.position.copy(pos).setY(0.03);
    m.scale.setScalar(radius);
    m.renderOrder = 1;
    this.add({
      obj: m, t: 0, life,
      update: (p) => {
        mat.opacity = 0.6 * (1 - p);
      },
      dispose: () => mat.dispose(),
    });
  }

  clickMarker(pos: THREE.Vector3, color = 0x9fe8a0): void {
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
    const m = new THREE.Mesh(this.ringGeo, mat);
    m.position.copy(pos).setY(0.05);
    this.add({
      obj: m, t: 0, life: 0.35,
      update: (p) => {
        const s = 0.6 * (1 - p) + 0.1;
        m.scale.set(s, 1, s);
        mat.opacity = 1 - p;
      },
      dispose: () => mat.dispose(),
    });
  }

  /** 임의의 메시를 수명 동안 콜백으로 움직이는 범용 이펙트 */
  custom(obj: THREE.Object3D, life: number, update: (p: number, dt: number) => void, done?: () => void): void {
    this.add({ obj, t: 0, life, update, done });
  }
}
