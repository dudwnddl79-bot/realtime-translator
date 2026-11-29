import * as THREE from 'three';
import { FEEL } from '../config/feel';
import { Spring, dampAngle, rr } from '../core/util';
import type { Grid } from '../world/Grid';
import { animate, type AnimState, type Rig } from './models';

let shadowTex: THREE.Texture | null = null;
function blobShadowTexture(): THREE.Texture {
  if (shadowTex) return shadowTex;
  const S = 64;
  const cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const g = cv.getContext('2d')!;
  const grd = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  // 실시간 그림자가 있으므로 발밑 접촉 그림자 정도로만 옅게
  grd.addColorStop(0, 'rgba(0,0,0,0.42)');
  grd.addColorStop(0.5, 'rgba(0,0,0,0.18)');
  grd.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, S, S);
  shadowTex = new THREE.CanvasTexture(cv);
  return shadowTex;
}
const shadowGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
const proxyMat = new THREE.MeshBasicMaterial({ visible: false });

let nextId = 1;

export abstract class Entity {
  readonly id = nextId++;
  readonly rig: Rig;
  readonly pos: THREE.Vector3;
  facing = 0;
  targetFacing = 0;
  radius: number;
  hp = 1;
  maxHp = 1;
  dead = false;
  /** 남은 히트스톱(초, 실제 시간) */
  hitstop = 0;
  private flashT = 0;
  private flashColor = new THREE.Color(1, 1, 1);
  readonly knock = new THREE.Vector3();
  readonly squash = new Spring(FEEL.squash.stiffness, FEEL.squash.damping);
  readonly anim: AnimState = { moving: false, walkPhase: 0, attack: -1, cast: -1, spin: -1, t: Math.random() * 10 };
  readonly shadow: THREE.Mesh;
  readonly proxy: THREE.Mesh;
  hovered = false;
  /** 사망 후 페이드 진행 */
  protected fade = 1;

  constructor(rig: Rig, radius: number) {
    this.rig = rig;
    this.radius = radius;
    this.pos = rig.root.position;
    const sm = new THREE.MeshBasicMaterial({ map: blobShadowTexture(), transparent: true, depthWrite: false });
    this.shadow = new THREE.Mesh(shadowGeo, sm);
    this.shadow.scale.setScalar(radius * 2.6);
    this.shadow.position.y = 0.025;
    this.shadow.renderOrder = 2;
    rig.root.add(this.shadow);
    // 클릭 판정용 보이지 않는 원기둥 (실제 모델보다 넉넉하게)
    const h = rig.height + 0.3;
    this.proxy = new THREE.Mesh(new THREE.CylinderGeometry(radius * 1.5 + 0.15, radius * 1.5 + 0.15, h, 8), proxyMat);
    this.proxy.position.y = h / 2;
    this.proxy.userData.entity = this;
    rig.root.add(this.proxy);
  }

  get height(): number {
    return this.rig.height;
  }

  /** 마우스를 올렸을 때 외곽광 색 (몬스터 = 붉게, NPC = 금색) */
  protected hoverRim = new THREE.Color(0.9, 0.25, 0.15);

  /**
   * 가려짐 실루엣: 같은 지오메트리를 "더 깊은 곳에서만 그려지는" 가산 재질로 한 번 더 그린다.
   * 렌더 순서: 월드(0) → 실루엣(1) → 본체(2). 본체보다 먼저 그려서 자기 몸에 가려진 부분은 제외.
   */
  addSilhouette(color: number): void {
    const mat = new THREE.MeshBasicMaterial({ color, depthFunc: THREE.GreaterDepth, depthWrite: false, blending: THREE.AdditiveBlending, transparent: false });
    const meshes: THREE.Mesh[] = [];
    this.rig.body.traverse((o) => {
      if (o instanceof THREE.Mesh) meshes.push(o);
    });
    for (const m of meshes) {
      const s = new THREE.Mesh(m.geometry, mat);
      s.renderOrder = 1;
      s.castShadow = false;
      m.add(s);
      m.renderOrder = 2;
    }
  }

  /** 몸 중앙 높이의 월드 좌표 */
  center(out = new THREE.Vector3()): THREE.Vector3 {
    return out.set(this.pos.x, this.rig.height * 0.55, this.pos.z);
  }

  faceTo(x: number, z: number): void {
    const dx = x - this.pos.x;
    const dz = z - this.pos.z;
    if (dx * dx + dz * dz > 1e-6) this.targetFacing = Math.atan2(dx, dz);
  }

  flash(color = 0xffffff, ms = FEEL.flash.ms): void {
    this.flashColor.setHex(color);
    this.flashT = ms / 1000;
  }

  /** 그리드 충돌을 고려한 이동 (축별로 미끄러짐) */
  moveBy(dx: number, dz: number, grid: Grid): void {
    const r = this.radius * 0.7;
    const nx = this.pos.x + dx;
    if (grid.canStand(nx, this.pos.z, r)) this.pos.x = nx;
    const nz = this.pos.z + dz;
    if (grid.canStand(this.pos.x, nz, r)) this.pos.z = nz;
  }

  /**
   * 공통 물리/연출 갱신. 히트스톱 중이면 true 를 반환하고,
   * 하위 클래스는 그 프레임의 이동/AI/애니메이션을 건너뛴다.
   */
  protected baseUpdate(dt: number, realDt: number, grid: Grid): boolean {
    const frozen = this.hitstop > 0;
    this.hitstop = Math.max(0, this.hitstop - realDt);
    // 플래시
    this.flashT = Math.max(0, this.flashT - realDt);
    const k = (this.flashT / (FEEL.flash.ms / 1000)) * FEEL.flash.intensity;
    const mats = this.rig.mats;
    for (let i = 0; i < mats.length; i++) {
      const base = this.rig.baseEmissive[i];
      mats[i].emissive.setRGB(base.r + this.flashColor.r * k, base.g + this.flashColor.g * k, base.b + this.flashColor.b * k);
      mats[i].emissiveIntensity = 1;
    }
    // 외곽광: 마우스 올림 강조
    this.rig.rim.lerp(this.hovered ? this.hoverRim : this.rig.baseRim, Math.min(1, realDt * 18));
    // squash & stretch (히트스톱 중에도 값은 유지, 진행은 멈춤)
    this.squash.k = FEEL.squash.stiffness;
    this.squash.c = FEEL.squash.damping;
    if (!frozen) this.squash.update(dt);
    const s = Math.max(-0.6, Math.min(0.6, this.squash.x));
    const body = this.rig.body;
    body.scale.set(1 + s * 0.5, 1 - s, 1 + s * 0.5);
    // 히트스톱 동안 피격자 덜덜 떨림
    if (frozen && this.flashT > 0) {
      body.position.set(rr(-1, 1) * FEEL.hitJitter, 0, rr(-1, 1) * FEEL.hitJitter);
    } else body.position.set(0, 0, 0);
    if (frozen) return true;
    // 넉백
    if (this.knock.lengthSq() > 0.0001) {
      this.moveBy(this.knock.x * dt, this.knock.z * dt, grid);
      this.knock.multiplyScalar(Math.exp(-FEEL.knockback.friction * dt));
    }
    this.facing = dampAngle(this.facing, this.targetFacing, 16, dt);
    this.rig.root.rotation.y = this.facing;
    this.anim.t += dt;
    return false;
  }

  protected animateRig(): void {
    animate(this.rig, this.anim);
  }

  setOpacity(a: number): void {
    if (a === this.fade) return;
    this.fade = a;
    for (const m of this.rig.mats) {
      m.transparent = a < 1;
      m.opacity = a;
    }
    (this.shadow.material as THREE.MeshBasicMaterial).opacity = a;
  }
}
