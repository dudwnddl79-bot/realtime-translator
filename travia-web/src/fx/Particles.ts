import * as THREE from 'three';

export interface EmitOpts {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  size: number;
  sizeEnd?: number;
  color: THREE.Color;
  grav?: number;
  drag?: number;
}

/**
 * GPU 포인트 스프라이트 파티클 풀. 가산 혼합 + 밝기 >1 로 블룸에 걸리게 한다.
 * 죽은 파티클은 마지막 파티클과 자리를 바꿔 배열을 항상 앞쪽에 촘촘히 유지.
 */
export class Particles {
  readonly points: THREE.Points;
  private readonly max: number;
  private count = 0;
  private pos: Float32Array;
  private col: Float32Array;
  private size: Float32Array;
  private alpha: Float32Array;
  private vel: Float32Array;
  private life: Float32Array;
  private maxLife: Float32Array;
  private grav: Float32Array;
  private drag: Float32Array;
  private size0: Float32Array;
  private size1: Float32Array;
  private geo: THREE.BufferGeometry;
  private mat: THREE.ShaderMaterial;

  constructor(max = 6000) {
    this.max = max;
    this.pos = new Float32Array(max * 3);
    this.col = new Float32Array(max * 3);
    this.size = new Float32Array(max);
    this.alpha = new Float32Array(max);
    this.vel = new Float32Array(max * 3);
    this.life = new Float32Array(max);
    this.maxLife = new Float32Array(max);
    this.grav = new Float32Array(max);
    this.drag = new Float32Array(max);
    this.size0 = new Float32Array(max);
    this.size1 = new Float32Array(max);
    this.geo = new THREE.BufferGeometry();
    const attr = (a: Float32Array, n: number): THREE.BufferAttribute => new THREE.BufferAttribute(a, n).setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute('position', attr(this.pos, 3));
    this.geo.setAttribute('pcolor', attr(this.col, 3));
    this.geo.setAttribute('psize', attr(this.size, 1));
    this.geo.setAttribute('palpha', attr(this.alpha, 1));
    this.geo.setDrawRange(0, 0);
    this.mat = new THREE.ShaderMaterial({
      uniforms: { uScale: { value: 60 } },
      vertexShader: /* glsl */ `
        uniform float uScale;
        attribute float psize;
        attribute float palpha;
        attribute vec3 pcolor;
        varying vec3 vC;
        varying float vA;
        void main() {
          vC = pcolor;
          vA = palpha;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = psize * uScale;
        }`,
      fragmentShader: /* glsl */ `
        varying vec3 vC;
        varying float vA;
        void main() {
          vec2 d = gl_PointCoord - 0.5;
          float r = length(d) * 2.0;
          if (r > 1.0) discard;
          float a = 1.0 - r;
          a *= a;
          gl_FragColor = vec4(vC * (1.0 + (1.0 - r) * 1.6), a * vA);
        }`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.points = new THREE.Points(this.geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 10;
  }

  /** 화면 픽셀/월드 유닛 비율 (직교 카메라용 크기 보정) */
  setScale(pxPerUnit: number): void {
    this.mat.uniforms.uScale.value = pxPerUnit;
  }

  emit(o: EmitOpts): void {
    if (this.count >= this.max) return;
    const i = this.count++;
    const i3 = i * 3;
    this.pos[i3] = o.x;
    this.pos[i3 + 1] = o.y;
    this.pos[i3 + 2] = o.z;
    this.vel[i3] = o.vx;
    this.vel[i3 + 1] = o.vy;
    this.vel[i3 + 2] = o.vz;
    this.col[i3] = o.color.r;
    this.col[i3 + 1] = o.color.g;
    this.col[i3 + 2] = o.color.b;
    this.life[i] = o.life;
    this.maxLife[i] = o.life;
    this.size0[i] = o.size;
    this.size1[i] = o.sizeEnd ?? o.size * 0.2;
    this.size[i] = o.size;
    this.alpha[i] = 1;
    this.grav[i] = o.grav ?? 0;
    this.drag[i] = o.drag ?? 2;
  }

  private copy(from: number, to: number): void {
    const f3 = from * 3;
    const t3 = to * 3;
    for (let k = 0; k < 3; k++) {
      this.pos[t3 + k] = this.pos[f3 + k];
      this.vel[t3 + k] = this.vel[f3 + k];
      this.col[t3 + k] = this.col[f3 + k];
    }
    this.life[to] = this.life[from];
    this.maxLife[to] = this.maxLife[from];
    this.size0[to] = this.size0[from];
    this.size1[to] = this.size1[from];
    this.size[to] = this.size[from];
    this.alpha[to] = this.alpha[from];
    this.grav[to] = this.grav[from];
    this.drag[to] = this.drag[from];
  }

  update(dt: number): void {
    let i = 0;
    while (i < this.count) {
      this.life[i] -= dt;
      if (this.life[i] <= 0) {
        this.count--;
        if (i !== this.count) this.copy(this.count, i);
        continue;
      }
      const i3 = i * 3;
      const k = Math.exp(-this.drag[i] * dt);
      this.vel[i3] *= k;
      this.vel[i3 + 1] = this.vel[i3 + 1] * k - this.grav[i] * dt;
      this.vel[i3 + 2] *= k;
      this.pos[i3] += this.vel[i3] * dt;
      this.pos[i3 + 1] += this.vel[i3 + 1] * dt;
      this.pos[i3 + 2] += this.vel[i3 + 2] * dt;
      // 바닥에 닿으면 살짝 튕김
      if (this.pos[i3 + 1] < 0.02 && this.grav[i] > 0) {
        this.pos[i3 + 1] = 0.02;
        this.vel[i3 + 1] *= -0.3;
        this.vel[i3] *= 0.6;
        this.vel[i3 + 2] *= 0.6;
      }
      const t = 1 - this.life[i] / this.maxLife[i];
      this.size[i] = this.size0[i] + (this.size1[i] - this.size0[i]) * t;
      this.alpha[i] = t < 0.1 ? 1 : 1 - (t - 0.1) / 0.9;
      i++;
    }
    this.geo.setDrawRange(0, this.count);
    for (const name of ['position', 'pcolor', 'psize', 'palpha']) {
      const a = this.geo.getAttribute(name) as THREE.BufferAttribute;
      a.clearUpdateRanges();
      a.addUpdateRange(0, this.count * a.itemSize);
      a.needsUpdate = true;
    }
  }

  clear(): void {
    this.count = 0;
    this.geo.setDrawRange(0, 0);
  }
}
