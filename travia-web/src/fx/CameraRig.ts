import * as THREE from 'three';
import { FEEL } from '../config/feel';
import { Spring, damp } from '../core/util';

/** 부드러운 의사 난수 (여러 사인파 합) — 화면 흔들림 방향용 */
const wobble = (t: number, s: number): number => Math.sin(t * 1.0 + s) * 0.5 + Math.sin(t * 2.31 + s * 1.7) * 0.3 + Math.sin(t * 4.67 + s * 2.9) * 0.2;

/**
 * 고정 쿼터뷰 직교 카메라. 회전 없이 플레이어를 따라가며
 * trauma 기반 흔들림(trauma²)과 스프링 줌 펀치를 지원한다.
 */
export class CameraRig {
  readonly camera: THREE.OrthographicCamera;
  readonly focus = new THREE.Vector3();
  private trauma = 0;
  private t = 0;
  private zoom = new Spring(FEEL.zoomPunch.stiffness, FEEL.zoomPunch.damping);
  private aspect = 1;
  private offset = new THREE.Vector3();

  constructor() {
    this.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 200);
    this.recalcOffset();
  }

  recalcOffset(): void {
    const c = FEEL.camera;
    const az = THREE.MathUtils.degToRad(c.azimuthDeg);
    const pitch = THREE.MathUtils.degToRad(c.pitchDeg);
    this.offset.set(Math.sin(az) * Math.cos(pitch), Math.sin(pitch), Math.cos(az) * Math.cos(pitch)).multiplyScalar(c.distance);
  }

  resize(w: number, h: number): void {
    this.aspect = w / h;
    this.applyFrustum();
  }

  private applyFrustum(): void {
    const vh = FEEL.camera.viewHeight;
    const cam = this.camera;
    cam.left = (-vh * this.aspect) / 2;
    cam.right = (vh * this.aspect) / 2;
    cam.top = vh / 2;
    cam.bottom = -vh / 2;
    cam.updateProjectionMatrix();
  }

  snap(p: THREE.Vector3): void {
    this.focus.copy(p);
  }

  addTrauma(a: number): void {
    this.trauma = Math.min(1, this.trauma + a);
  }

  punch(a: number): void {
    this.zoom.kick(a * 30);
  }

  update(realDt: number, target: THREE.Vector3): void {
    const f = FEEL.camera;
    this.t += realDt;
    this.focus.x = damp(this.focus.x, target.x, f.follow, realDt);
    this.focus.z = damp(this.focus.z, target.z, f.follow, realDt);
    this.focus.y = 0;
    const cam = this.camera;
    cam.position.copy(this.focus).add(this.offset);
    cam.lookAt(this.focus);

    this.trauma = Math.max(0, this.trauma - FEEL.shake.decay * realDt);
    const s = this.trauma * this.trauma;
    if (s > 0.0001) {
      const tf = this.t * FEEL.shake.freq;
      cam.translateX(FEEL.shake.maxOffset * s * wobble(tf, 1.3));
      cam.translateY(FEEL.shake.maxOffset * s * wobble(tf, 7.1));
      cam.rotateZ(FEEL.shake.maxRoll * s * wobble(tf, 3.7));
    }
    this.zoom.k = FEEL.zoomPunch.stiffness;
    this.zoom.c = FEEL.zoomPunch.damping;
    this.zoom.update(realDt);
    cam.zoom = 1 + this.zoom.x;
    this.applyFrustum();
  }

  /** 월드 1유닛이 화면에서 몇 픽셀인지 (파티클 크기 보정) */
  pxPerUnit(bufferHeight: number): number {
    return (bufferHeight / FEEL.camera.viewHeight) * this.camera.zoom;
  }
}
