import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { FEEL, qualityParams } from './config/feel';
import { GLOBAL } from './gfx/materials';
import { setMaxAnisotropy } from './gfx/textures';
import { CLASSES } from './config/classes';
import { ITEMS, makeItem, rollRarity, sellPrice } from './config/items';
import { SKILLS } from './config/skills';
import { dist2, ri, rr } from './core/util';
import { Timers } from './core/Timers';
import { CameraRig } from './fx/CameraRig';
import { Effects } from './fx/Effects';
import { DamageText } from './fx/DamageText';
import { AudioEngine } from './audio/AudioEngine';
import type { TrackId } from './audio/Music';
import { Combat } from './combat/Combat';
import { Skills } from './combat/Skills';
import { Player } from './entity/Player';
import { Monster } from './entity/Monster';
import { Npc } from './entity/Npc';
import { Projectiles } from './entity/Projectiles';
import { Drops } from './entity/Drops';
import type { Entity } from './entity/Entity';
import { Hud } from './ui/Hud';
import type { Grid } from './world/Grid';
import { makeDungeon, makeField, type ZoneDef, type ZoneId } from './world/zones';
import { buildWorld, type WorldView } from './world/WorldView';
import {
  addExp, addItem, canUpgradeSkill, clearSave, consumeItem, countItem, loadGame, newPlayerData, saveGame, skillPointsLeft, type PlayerData,
} from './state/PlayerState';
import { expToNext, skillPointsForLevel } from './config/classes';

export class Game {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly cam = new CameraRig();
  private composer!: EffectComposer;
  private bloom!: UnrealBloomPass;
  private grade!: ShaderPass;
  /** 그림자를 드리우는 해 (플레이어를 따라다니며 그림자 범위를 유지) */
  private sun = new THREE.DirectionalLight(0xfff0d8, 2);
  private musicCand: TrackId | null = null;
  private musicCandT = 0;
  fps = 60;
  private bufSize = new THREE.Vector2();
  private tmpV = new THREE.Vector3();
  readonly fx: Effects;
  readonly audio = new AudioEngine();
  readonly dmg: DamageText;
  readonly hud: Hud;
  readonly combat = new Combat(this);
  readonly skills = new Skills(this);
  readonly timers = new Timers();
  readonly projectiles: Projectiles;
  readonly drops = new Drops(this);

  zone!: ZoneDef;
  private world: WorldView | null = null;
  private zoneCache = new Map<ZoneId, ZoneDef>();
  private zoneLights: THREE.Object3D[] = [];
  private playerLight = new THREE.PointLight(0xffc890, 0, 10, 1.5);
  player!: Player;
  monsters: Monster[] = [];
  npcs: Npc[] = [];

  time = 0;
  private slowT = 0;
  private slowScale = 1;
  potionCd = 0;
  private saveT = 30;
  private transitioning = false;
  private portalLock = 0;
  private running = false;
  private last = 0;

  // 입력/피킹
  private mouse = new THREE.Vector2();
  private mouseInside = false;
  private holding = false;
  private holdT = 0;
  private raycaster = new THREE.Raycaster();
  private groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  hoverMonster: Monster | null = null;
  private hoverNpc: Npc | null = null;
  hoverPoint: THREE.Vector3 | null = null;
  private hoverRing: THREE.Mesh;
  private targetRing: THREE.Mesh;
  private debug: { toggle: () => void } | null = null;

  constructor(private canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    setMaxAnisotropy(Math.min(8, this.renderer.capabilities.getMaxAnisotropy()));
    this.fx = new Effects(this.scene);
    this.projectiles = new Projectiles(this.scene, this.fx);
    this.dmg = new DamageText(document.getElementById('dmg')!);
    this.hud = new Hud(this);
    this.scene.add(this.playerLight);

    // 해: 그림자 카메라는 플레이어 주변 ±24 유닛만 덮어 해상도를 아낀다
    const sc = this.sun.shadow.camera;
    sc.left = -24;
    sc.right = 24;
    sc.top = 24;
    sc.bottom = -24;
    sc.near = 1;
    sc.far = 90;
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.03;
    this.scene.add(this.sun, this.sun.target);
    this.buildComposer();

    const ringGeo = new THREE.RingGeometry(0.85, 1, 40).rotateX(-Math.PI / 2);
    this.hoverRing = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55, depthWrite: false }));
    this.targetRing = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0xff4030, transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending }));
    this.hoverRing.visible = this.targetRing.visible = false;
    this.scene.add(this.hoverRing, this.targetRing);

    this.resize();
    window.addEventListener('resize', () => this.resize());
    this.bindInput();
  }

  get grid(): Grid {
    return this.zone.grid;
  }

  /**
   * 후처리 파이프라인: 장면(MSAA 렌더 타깃) → 블룸 → 톤매핑/sRGB → 색보정·비네트.
   * 이전 버전은 후처리 타깃에 MSAA가 없어 계단 현상이 있었다.
   */
  private buildComposer(): void {
    const qp = qualityParams(FEEL.gfx.quality);
    this.composer?.dispose();
    const w = window.innerWidth;
    const h = window.innerHeight;
    const pr = Math.min(window.devicePixelRatio, qp.pixelRatio);
    this.renderer.setPixelRatio(pr);
    const rt = new THREE.WebGLRenderTarget(w * pr, h * pr, { type: THREE.HalfFloatType, samples: qp.msaa });
    this.composer = new EffectComposer(this.renderer, rt);
    this.composer.setPixelRatio(pr);
    this.composer.addPass(new RenderPass(this.scene, this.cam.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(w / 2, h / 2), FEEL.bloom.strength, FEEL.bloom.radius, FEEL.bloom.threshold);
    this.bloom.enabled = FEEL.bloom.enabled && qp.bloom;
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    this.grade = new ShaderPass({
      uniforms: { tDiffuse: { value: null }, uVig: { value: 0.32 }, uSat: { value: 1.12 }, uCon: { value: 1.06 }, uWarm: { value: 0.02 } },
      vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D tDiffuse; uniform float uVig, uSat, uCon, uWarm; varying vec2 vUv;
        void main(){
          vec3 c = texture2D(tDiffuse, vUv).rgb;
          float l = dot(c, vec3(0.299, 0.587, 0.114));
          c = mix(vec3(l), c, uSat);
          c = (c - 0.5) * uCon + 0.5;
          c += vec3(uWarm, uWarm * 0.4, -uWarm);
          vec2 d = vUv - 0.5;
          c *= 1.0 - uVig * smoothstep(0.35, 0.85, length(d * vec2(1.2, 1.0)));
          gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
        }`,
    });
    this.composer.addPass(this.grade);
    this.composer.setSize(w, h);
    // 그림자 품질
    const shadowOn = qp.shadow > 0;
    this.renderer.shadowMap.enabled = shadowOn;
    this.sun.castShadow = shadowOn;
    if (shadowOn && this.sun.shadow.mapSize.x !== qp.shadow) {
      this.sun.shadow.mapSize.set(qp.shadow, qp.shadow);
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
    }
  }

  /** 그래픽 품질 변경: 후처리/그림자 재구성 + 풀 밀도 반영을 위해 월드 메시만 다시 만든다 */
  applyQuality(): void {
    this.buildComposer();
    this.scene.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
      if (!m) return;
      for (const mm of Array.isArray(m) ? m : [m]) mm.needsUpdate = true;
    });
    if (this.world && this.zone) {
      this.scene.remove(this.world.group);
      this.world.dispose();
      this.world = buildWorld(this.zone, this.fx, qualityParams(FEEL.gfx.quality).grass, () => this.cam.focus);
      this.scene.add(this.world.group);
    }
  }

  // =========================================================
  // 시작
  // =========================================================
  async start(): Promise<void> {
    const saved = loadGame();
    const choice = await this.hud.showStart(saved ? { cls: saved.cls, level: saved.level } : null);
    this.hud.setLoading('사운드 합성 중...');
    // 사용자 클릭 직후 → AudioContext 생성/resume 가능
    await this.audio.init();
    this.hud.setLoading('월드 생성 중...');
    await new Promise((r) => setTimeout(r, 30));
    const data: PlayerData = choice.cont && saved ? saved : newPlayerData(choice.cls, choice.name);
    this.player = new Player(data, this);
    this.scene.add(this.player.rig.root);
    this.loadZone('field', null);
    this.hud.hideStart();
    this.hud.banner(this.zone.name, 'zone');
    this.hud.log(`${CLASSES[data.cls].name}로 모험을 시작합니다.`, 'sys');
    this.hud.log('몬스터를 클릭하면 자동으로 공격합니다. 1~6 키로 스킬을 사용하세요.', 'sys');
    this.running = true;
    this.last = performance.now();
    requestAnimationFrame((t) => this.frame(t));
    window.addEventListener('beforeunload', () => this.save(false));
    if (new URLSearchParams(location.search).has('debug')) this.toggleDebug();
    // 테스트/디버그용 핸들
    (window as unknown as { __game: Game; __feel: typeof FEEL }).__game = this;
    (window as unknown as { __feel: typeof FEEL }).__feel = FEEL;
  }

  private getZone(id: ZoneId): ZoneDef {
    let z = this.zoneCache.get(id);
    if (!z) {
      z = id === 'field' ? makeField() : makeDungeon();
      this.zoneCache.set(id, z);
    }
    return z;
  }

  loadZone(id: ZoneId, at: { x: number; z: number } | null): void {
    // 정리
    for (const m of this.monsters) this.scene.remove(m.rig.root);
    for (const n of this.npcs) this.scene.remove(n.rig.root);
    this.monsters = [];
    this.npcs = [];
    this.projectiles.clear();
    this.drops.clear();
    this.fx.clear();
    this.timers.clear();
    this.dmg.clear();
    if (this.world) {
      this.scene.remove(this.world.group);
      this.world.dispose();
    }
    for (const l of this.zoneLights) this.scene.remove(l);
    this.zoneLights = [];

    const z = this.getZone(id);
    this.zone = z;
    this.world = buildWorld(z, this.fx, qualityParams(FEEL.gfx.quality).grass, () => this.cam.focus);
    this.scene.add(this.world.group);

    // 조명: 하늘빛(반구광) + 해(그림자) + 약한 환경광. 해는 존이 바뀌어도 같은 객체를 재사용
    const hemi = new THREE.HemisphereLight(z.dark ? 0x8a8ac0 : 0xcfe4ff, z.dark ? 0x2a2234 : 0x6a5a3a, z.dark ? 1.3 : 0.95);
    const amb = new THREE.AmbientLight(0xffffff, z.dark ? 0.22 : 0.18);
    this.zoneLights.push(hemi, amb);
    this.scene.add(hemi, amb);
    this.sun.color.setHex(z.dark ? 0x8a8ab8 : 0xffe8c8);
    this.sun.intensity = z.dark ? 0.35 : 2.6;
    // 안개: 화면 위쪽(먼 곳)이 살짝 흐려져 깊이감이 생긴다
    this.scene.background = new THREE.Color(z.dark ? 0x07060a : 0x9fb4b8);
    this.scene.fog = z.dark ? new THREE.Fog(0x07060a, 48, 80) : new THREE.Fog(0xa8bcc0, 42, 80);
    this.playerLight.intensity = z.dark ? 12 : 0;
    this.playerLight.distance = 13;

    // 엔티티
    for (const n of z.npcs) {
      const npc = new Npc(n.kind, n.name, n.x, n.z);
      this.npcs.push(npc);
      this.scene.add(npc.rig.root);
    }
    for (const s of z.spawns) {
      for (let i = 0; i < s.count; i++) {
        let p = new THREE.Vector3(s.x, 0, s.z);
        for (let k = 0; k < 20 && s.r > 0; k++) {
          const a = rr(0, Math.PI * 2);
          const r = rr(0, s.r);
          const c = new THREE.Vector3(s.x + 0.5 + Math.cos(a) * r, 0, s.z + 0.5 + Math.sin(a) * r);
          if (z.grid.canStand(c.x, c.z, 0.45)) {
            p = c;
            break;
          }
        }
        const m = new Monster(s.monster, s.level, p, s.r, this);
        this.monsters.push(m);
        this.scene.add(m.rig.root);
      }
    }
    const pl = this.player;
    pl.clearOrders();
    const spawn = at ?? z.spawn;
    pl.pos.set(spawn.x, 0, spawn.z);
    this.cam.snap(pl.pos);
    this.hud.onZone();
    this.portalLock = 1.2;
    this.updateMusic(true);
  }

  private async travel(to: ZoneId, at: { x: number; z: number }): Promise<void> {
    if (this.transitioning) return;
    this.transitioning = true;
    this.audio.play('portal', { vol: 0.9 });
    this.fx.pillar(this.player.pos, 0xb080ff, 0.9, 5, 0.6);
    await this.hud.fade(true);
    this.loadZone(to, at);
    this.fx.pillar(this.player.pos, 0xb080ff, 0.9, 5, 0.7);
    await this.hud.fade(false);
    this.hud.banner(this.zone.name, 'zone');
    this.transitioning = false;
  }

  // =========================================================
  // 루프
  // =========================================================
  private frame(t: number): void {
    if (!this.running) return;
    requestAnimationFrame((tt) => this.frame(tt));
    const realDt = Math.min(0.05, Math.max(0, (t - this.last) / 1000));
    this.last = t;
    this.update(realDt);
    this.render();
  }

  /** 처치 슬로모션 등 게임 시간 배율 */
  slowmo(duration: number, scale: number): void {
    if (this.slowT > 0 && this.slowScale <= scale) {
      this.slowT = Math.max(this.slowT, duration);
      return;
    }
    this.slowT = duration;
    this.slowScale = scale;
  }

  update(realDt: number): void {
    let scale = 1;
    if (this.slowT > 0) {
      this.slowT -= realDt;
      scale = this.slowScale;
    }
    const dt = realDt * scale;
    this.time += dt;
    GLOBAL.uTime.value += realDt;
    if (realDt > 0) this.fps += (1 / realDt - this.fps) * 0.05;
    this.potionCd = Math.max(0, this.potionCd - dt);
    this.portalLock = Math.max(0, this.portalLock - realDt);

    this.updatePick();
    if (this.holding && this.mouseInside && this.hoverPoint && !this.player.dead) {
      this.holdT -= realDt;
      if (this.holdT <= 0) {
        this.holdT = 0.18;
        if (!this.player.target && !this.player.interact && !this.player.cast) this.player.moveTo(this.hoverPoint);
      }
    }

    this.timers.update(dt);
    this.player.update(dt, realDt);
    for (const m of this.monsters) m.update(dt, realDt);
    for (const n of this.npcs) n.update(dt, realDt, this.grid);
    this.separate();
    this.projectiles.update(dt);
    this.drops.update(dt);
    this.world?.update(dt, this.time);
    this.fx.update(dt);

    // 포탈
    if (!this.transitioning && this.portalLock <= 0 && !this.player.dead) {
      for (const pt of this.zone.portals) {
        if (dist2(this.player.pos, new THREE.Vector3(pt.x, 0, pt.z)) < 1.1) {
          void this.travel(pt.to, pt.arrive);
          break;
        }
      }
    }

    this.cam.update(realDt, this.player.pos);
    this.fx.cameraQuat.copy(this.cam.camera.quaternion);
    this.playerLight.position.set(this.player.pos.x, 2.6, this.player.pos.z);
    // 해를 카메라 초점에 붙여 그림자 범위 유지. 그림자 텍셀 단위로 맞춰 걸을 때 그림자 떨림 방지
    const texel = 48 / Math.max(1, this.sun.shadow.mapSize.x);
    const fx0 = Math.round(this.cam.focus.x / texel) * texel;
    const fz0 = Math.round(this.cam.focus.z / texel) * texel;
    this.sun.target.position.set(fx0, 0, fz0);
    this.sun.position.set(fx0 - 18, 40, fz0 + 10);
    this.audio.setListener(this.player.pos);
    this.updateMusic(false);
    this.audio.update();
    this.updateRings();
    this.dmg.update(realDt, this.cam.camera, window.innerWidth, window.innerHeight);
    this.hud.update(realDt);

    this.saveT -= realDt;
    if (this.saveT <= 0) {
      this.saveT = 30;
      this.save(false);
    }
  }

  private render(): void {
    const buf = this.renderer.getDrawingBufferSize(this.bufSize);
    this.fx.particles.setScale(this.cam.pxPerUnit(buf.y));
    // 나무 투시 효과용: 플레이어의 화면 픽셀 위치와 카메라 깊이
    if (this.player) {
      const cam = this.cam.camera;
      const c = this.player.center(this.tmpV);
      GLOBAL.uPlayerDepth.value = -c.clone().applyMatrix4(cam.matrixWorldInverse).z;
      c.project(cam);
      GLOBAL.uPlayerPx.value.set((c.x * 0.5 + 0.5) * buf.x, (c.y * 0.5 + 0.5) * buf.y);
      GLOBAL.uFadeR.value = (buf.y / 720) * 130 * (15 / FEEL.camera.viewHeight);
    }
    this.bloom.strength = FEEL.bloom.strength;
    this.bloom.radius = FEEL.bloom.radius;
    this.bloom.threshold = FEEL.bloom.threshold;
    this.composer.render();
  }

  applyBloom(): void {
    this.bloom.enabled = FEEL.bloom.enabled && qualityParams(FEEL.gfx.quality).bloom;
  }

  private resize(): void {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.composer.setSize(w, h);
    this.cam.resize(w, h);
  }

  /** 마우스 휠 줌 */
  zoom(delta: number): void {
    const c = FEEL.camera;
    c.viewHeight = Math.max(c.minView, Math.min(c.maxView, c.viewHeight + delta));
    this.cam.resize(window.innerWidth, window.innerHeight);
  }

  /** Tab: 가장 가까운 살아있는 몬스터를 대상으로 지정 */
  targetNearest(): void {
    const pl = this.player;
    let best: Monster | null = null;
    let bd = 14;
    for (const m of this.monsters) {
      if (m.dead || m === pl.target) continue;
      const d = dist2(m.pos, pl.pos);
      if (d < bd) {
        bd = d;
        best = m;
      }
    }
    if (best) {
      pl.attack(best);
      this.audio.ui('ui_click');
    } else this.hud.warn('주변에 대상이 없습니다');
  }

  /** 몬스터끼리, 몬스터와 플레이어가 겹치지 않게 밀어냄 */
  private separate(): void {
    const ents: Entity[] = this.monsters.filter((m) => !m.dead);
    const pl = this.player;
    for (let i = 0; i < ents.length; i++) {
      const a = ents[i];
      for (let j = i + 1; j < ents.length; j++) {
        const b = ents[j];
        const dx = b.pos.x - a.pos.x;
        const dz = b.pos.z - a.pos.z;
        const d = Math.hypot(dx, dz);
        const min = (a.radius + b.radius) * 0.9;
        if (d < min && d > 1e-4) {
          const push = (min - d) * 0.5;
          a.moveBy((-dx / d) * push, (-dz / d) * push, this.grid);
          b.moveBy((dx / d) * push, (dz / d) * push, this.grid);
        }
      }
      if (!pl.dead && !pl.dash) {
        const dx = a.pos.x - pl.pos.x;
        const dz = a.pos.z - pl.pos.z;
        const d = Math.hypot(dx, dz);
        const min = (a.radius + pl.radius) * 0.9;
        if (d < min && d > 1e-4) a.moveBy((dx / d) * (min - d), (dz / d) * (min - d), this.grid);
      }
    }
  }

  private updateRings(): void {
    const hm = this.hoverMonster;
    this.hoverRing.visible = !!hm || !!this.hoverNpc;
    const h = hm ?? this.hoverNpc;
    if (h) {
      this.hoverRing.position.set(h.pos.x, 0.04, h.pos.z);
      this.hoverRing.scale.setScalar(h.radius * 1.6 + 0.15);
      (this.hoverRing.material as THREE.MeshBasicMaterial).color.setHex(hm ? 0xff9a80 : 0xffe080);
    }
    const t = this.player.target;
    this.targetRing.visible = !!t && !t.dead;
    if (t && !t.dead) {
      this.targetRing.position.set(t.pos.x, 0.045, t.pos.z);
      const s = (t.radius * 1.5 + 0.2) * (1 + Math.sin(this.time * 8) * 0.06);
      this.targetRing.scale.setScalar(s);
    }
  }

  private updateMusic(force: boolean): void {
    const m = this.audio.music;
    if (!m) return;
    let track: TrackId;
    const boss = this.monsters.find((x) => x.spec.boss && x.engaged && !x.dead);
    if (this.zone.id === 'dungeon') track = boss ? 'boss' : 'dungeon';
    else {
      const t = this.zone.town!;
      const p = this.player.pos;
      track = p.x >= t.x0 - 1 && p.x <= t.x1 + 1 && p.z >= t.z0 - 1 && p.z <= t.z1 + 1 ? 'town' : 'field';
    }
    // 마을 경계에서 왔다갔다 할 때 곡이 계속 바뀌지 않도록, 새 구역에 1.2초 머물러야 전환
    if (force) m.play(track);
    else if (m.current !== track) {
      if (this.musicCand !== track) {
        this.musicCand = track;
        this.musicCandT = 0;
      }
      this.musicCandT += 1 / Math.max(10, this.fps);
      if (this.musicCandT > 1.2 || track === 'boss') m.play(track);
    } else this.musicCand = null;
    const fighting = this.player.combatT < 4 || this.monsters.some((x) => !x.dead && (x.state === 'chase' || x.state === 'attack' || x.state === 'cast'));
    m.setCombat(fighting && !this.player.dead);
  }

  // =========================================================
  // 입력
  // =========================================================
  private bindInput(): void {
    const c = this.canvas;
    c.addEventListener('pointermove', (e) => {
      this.mouse.set((e.clientX / window.innerWidth) * 2 - 1, -(e.clientY / window.innerHeight) * 2 + 1);
      this.mouseInside = true;
    });
    c.addEventListener('pointerleave', () => {
      this.mouseInside = false;
      this.holding = false;
    });
    c.addEventListener('pointerdown', (e) => {
      if (!this.running || e.button !== 0) return;
      this.mouse.set((e.clientX / window.innerWidth) * 2 - 1, -(e.clientY / window.innerHeight) * 2 + 1);
      this.mouseInside = true;
      this.updatePick();
      this.click();
    });
    window.addEventListener('pointerup', () => (this.holding = false));
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    c.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.zoom(Math.sign(e.deltaY) * 1.2);
      },
      { passive: false },
    );
    window.addEventListener('keydown', (e) => {
      if (!this.running) return;
      const tag = (e.target as HTMLElement).tagName;
      if (tag === 'INPUT' || tag === 'SELECT') return;
      const k = e.key;
      if (k >= '1' && k <= '8') {
        this.useHotbar(parseInt(k) - 1);
        e.preventDefault();
      } else if (k === 'i' || k === 'I' || k === 'ㅑ') this.hud.toggle('inv');
      else if (k === 'k' || k === 'K' || k === 'ㅏ') this.hud.toggle('skill');
      else if (k === 'o' || k === 'O' || k === 'ㅐ') this.hud.toggle('opt');
      else if (k === 'm' || k === 'M' || k === 'ㅡ') {
        FEEL.audio.muted = !FEEL.audio.muted;
        this.audio.applyVolumes();
        this.hud.log(FEEL.audio.muted ? '소리 꺼짐' : '소리 켜짐', 'sys');
      } else if (k === '`' || k === '~' || k === 'F2') {
        this.toggleDebug();
        e.preventDefault();
      } else if (k === 'Escape') {
        if (!this.hud.closeAll()) this.player.clearOrders();
      } else if (k === 'Tab') {
        e.preventDefault();
        this.targetNearest();
      }
    });
  }

  private updatePick(): void {
    for (const m of this.monsters) m.hovered = false;
    for (const n of this.npcs) n.hovered = false;
    this.hoverMonster = null;
    this.hoverNpc = null;
    this.hoverPoint = null;
    if (!this.mouseInside || !this.player) return;
    this.raycaster.setFromCamera(this.mouse, this.cam.camera);
    const proxies: THREE.Object3D[] = [];
    for (const m of this.monsters) if (!m.dead) proxies.push(m.proxy);
    for (const n of this.npcs) proxies.push(n.proxy);
    const hits = this.raycaster.intersectObjects(proxies, false);
    if (hits.length) {
      const e = hits[0].object.userData.entity as Entity;
      if (e instanceof Monster) {
        this.hoverMonster = e;
        e.hovered = true;
      } else if (e instanceof Npc) {
        this.hoverNpc = e;
        e.hovered = true;
      }
    }
    const p = new THREE.Vector3();
    if (this.raycaster.ray.intersectPlane(this.groundPlane, p)) this.hoverPoint = p;
    this.canvas.classList.toggle('cursor-attack', !!this.hoverMonster);
    this.canvas.classList.toggle('cursor-talk', !!this.hoverNpc);
  }

  private click(): void {
    const pl = this.player;
    if (pl.dead) return;
    if (this.hoverMonster) {
      pl.attack(this.hoverMonster);
      this.holding = false;
    } else if (this.hoverNpc) {
      pl.talk(this.hoverNpc);
      this.holding = false;
    } else if (this.hoverPoint) {
      if (pl.cast || pl.dash || pl.spin >= 0) return;
      if (pl.moveTo(this.hoverPoint)) this.fx.clickMarker(this.hoverPoint);
      else this.fx.clickMarker(this.hoverPoint, 0xff6050);
      this.holding = true;
      this.holdT = 0.25;
    }
  }

  // =========================================================
  // 단축바 / 아이템
  // =========================================================
  useHotbar(i: number): void {
    const pl = this.player;
    if (!pl || pl.dead) return;
    this.hud.flashSlot(i);
    if (i < 6) {
      const id = pl.data.hotbar[i];
      if (id) pl.useSkill(id, this.hoverMonster, this.hoverPoint);
    } else this.usePotion(i === 6 ? 'potion_hp' : 'potion_mp');
  }

  usePotion(id: 'potion_hp' | 'potion_mp'): void {
    const pl = this.player;
    if (this.potionCd > 0) return;
    if (countItem(pl.data, id) <= 0) {
      this.hud.warn(`${ITEMS[id].name}이 없습니다`);
      return;
    }
    const isHp = id === 'potion_hp';
    const max = isHp ? pl.stats.maxHp : pl.stats.maxMp;
    const cur = isHp ? pl.data.hp : pl.data.mp;
    if (cur >= max) {
      this.hud.warn(isHp ? 'HP가 가득 찼습니다' : 'MP가 가득 찼습니다');
      return;
    }
    consumeItem(pl.data, id);
    const amount = Math.round(ITEMS[id].heal! + pl.data.level * (isHp ? 8 : 5));
    if (isHp) pl.data.hp = Math.min(max, cur + amount);
    else pl.data.mp = Math.min(max, cur + amount);
    this.potionCd = 0.8;
    this.audio.play('potion', { vol: 0.7 });
    this.audio.play('heal', { vol: 0.35, rate: isHp ? 1 : 1.2 });
    const c = isHp ? 0x6aff8a : 0x6aa8ff;
    this.fx.burst(pl.pos.clone().setY(0.4), 22, [c, 0xffffff], 2.2, { up: 2.4, grav: -1, size: 0.18, life: 0.7 });
    this.fx.ring(pl.pos.clone(), c, 1.2, 0.4);
    this.dmg.spawn(pl.pos.clone().setY(pl.height + 0.5), `+${amount}`, isHp ? 'heal' : 'mana');
    this.hud.refreshInventory();
  }

  useInvItem(i: number): void {
    const it = this.player.data.inv[i];
    if (!it) return;
    if (it.kind === 'potion_hp' || it.kind === 'potion_mp') this.usePotion(it.kind);
    else if (it.kind === 'weapon' || it.kind === 'armor') this.equipFromInv(i);
    else this.hud.log(`${it.name}: 상점에 팔 수 있는 물건입니다`, 'info');
  }

  equipFromInv(i: number): void {
    const d = this.player.data;
    const it = d.inv[i];
    if (!it || (it.kind !== 'weapon' && it.kind !== 'armor')) return;
    const t = ITEMS[it.id];
    if (t.cls && t.cls !== d.cls) {
      this.hud.warn(`${CLASSES[t.cls].name} 전용 장비입니다`);
      return;
    }
    const slot = it.kind;
    const prev = d.equip[slot];
    d.equip[slot] = it;
    d.inv[i] = prev;
    this.player.recalc();
    this.audio.ui('pickup');
    this.hud.log(`장착: ${it.name}`, 'item');
    this.hud.refreshInventory();
  }

  handleDrop(src: string, dst: string | null): void {
    const d = this.player.data;
    const [sk, sv] = src.split(':');
    const [dk, dv] = dst ? dst.split(':') : [null, null];
    if (sk === 'skill') {
      if (dk === 'bar') {
        const i = parseInt(dv!);
        if (i >= 6) return;
        const prev = d.hotbar.indexOf(sv);
        if (prev >= 0) d.hotbar[prev] = d.hotbar[i];
        d.hotbar[i] = sv;
      }
      return;
    }
    if (sk === 'bar') {
      const i = parseInt(sv);
      if (dk === 'bar') {
        const j = parseInt(dv!);
        if (j >= 6) return;
        [d.hotbar[i], d.hotbar[j]] = [d.hotbar[j], d.hotbar[i]];
      } else d.hotbar[i] = null;
      return;
    }
    if (sk === 'inv') {
      const i = parseInt(sv);
      if (dk === 'inv') {
        const j = parseInt(dv!);
        if (i === j) return;
        const a = d.inv[i];
        const b = d.inv[j];
        if (a && b && a.id === b.id && ITEMS[a.id].stack) {
          b.qty += a.qty;
          d.inv[i] = null;
        } else {
          d.inv[i] = b;
          d.inv[j] = a;
        }
      } else if (dk === 'eq') {
        const it = d.inv[i];
        if (it && it.kind === dv) this.equipFromInv(i);
        else this.hud.warn('그 칸에는 장착할 수 없습니다');
      } else if (dk === 'shop') this.sellInv(i);
      return;
    }
    if (sk === 'eq') {
      const slot = sv as 'weapon' | 'armor';
      const it = d.equip[slot];
      if (!it) return;
      let j = dk === 'inv' ? parseInt(dv!) : d.inv.findIndex((x) => x === null);
      if (j < 0) {
        this.hud.warn('가방이 가득 찼습니다');
        return;
      }
      const other = d.inv[j];
      if (other && other.kind !== slot) {
        j = d.inv.findIndex((x) => x === null);
        if (j < 0) return;
      }
      const swap = d.inv[j];
      if (swap && ITEMS[swap.id].cls && ITEMS[swap.id].cls !== d.cls) return;
      d.inv[j] = it;
      d.equip[slot] = swap && swap.kind === slot ? swap : null;
      this.player.recalc();
      this.hud.log(`해제: ${it.name}`, 'info');
    }
  }

  sellInv(i: number): void {
    const d = this.player.data;
    const it = d.inv[i];
    if (!it) return;
    const price = sellPrice(it) * it.qty;
    d.gold += price;
    d.inv[i] = null;
    this.audio.ui('ui_buy');
    this.hud.log(`판매: ${it.name}${it.qty > 1 ? ` x${it.qty}` : ''} (+${price} G)`, 'gold');
    this.hud.refreshInventory();
  }

  buy(id: string): void {
    const d = this.player.data;
    const t = ITEMS[id];
    if (d.gold < t.price) {
      this.hud.warn('골드가 부족합니다');
      return;
    }
    if (!addItem(d, makeItem(id))) {
      this.hud.warn('가방이 가득 찼습니다');
      return;
    }
    d.gold -= t.price;
    this.audio.ui('ui_buy');
    this.hud.log(`구매: ${t.name} (-${t.price} G)`, 'gold');
    this.hud.refreshInventory();
  }

  upgradeSkill(id: string): void {
    const d = this.player.data;
    if (!canUpgradeSkill(d, id)) return;
    d.skillLv[id] = (d.skillLv[id] ?? 0) + 1;
    d.spentPoints++;
    this.audio.ui('skill_up');
    this.fx.burst(this.player.pos.clone().setY(1), 20, [SKILLS[id].color, 0xffffff], 3, { grav: -1, size: 0.18, life: 0.6, up: 1.5 });
    this.hud.log(`${SKILLS[id].name} Lv.${d.skillLv[id]} 강화!`, 'level');
    this.hud.refreshSkills();
  }

  healAtPriest(): void {
    const pl = this.player;
    pl.data.hp = pl.stats.maxHp;
    pl.data.mp = pl.stats.maxMp;
    this.audio.play('heal', { vol: 0.9 });
    this.fx.pillar(pl.pos, 0xfff0a0, 0.8, 4, 1.0);
    this.fx.ring(pl.pos.clone(), 0xfff0a0, 1.6, 0.6);
    this.hud.log('빛의 가호로 모든 상처가 치유되었습니다.', 'sys');
    this.hud.close('win-heal');
  }

  // =========================================================
  // 처치 / 레벨업 / 사망
  // =========================================================
  killMonster(m: Monster, crit: boolean, dir: THREE.Vector3): void {
    const pl = this.player;
    m.die();
    m.knock.copy(dir).multiplyScalar(m.spec.boss ? 0 : 7);
    if (pl.target === m) pl.target = null;
    const boss = !!m.spec.boss;
    this.slowmo(boss ? FEEL.slowmo.bossDuration : FEEL.slowmo.duration, boss ? FEEL.slowmo.bossScale : FEEL.slowmo.scale);
    const c = m.center();
    const tint = m.spec.tint ?? 0xffffff;
    this.fx.burst(c, FEEL.particles.death * (boss ? 4 : 1), [tint, 0xffffff, crit ? 0xffd060 : tint], boss ? 12 : 6, { up: 1.2, grav: 10, size: boss ? 0.35 : 0.22, life: boss ? 1.4 : 0.7 });
    this.fx.ring(m.pos.clone(), crit ? 0xffd060 : 0xffffff, boss ? 6 : 1.8, boss ? 0.9 : 0.35);
    this.fx.light(c, crit ? 0xffd060 : 0xffffff, boss ? 18 : 6, boss ? 0.8 : 0.2);
    this.audio.play(m.spec.die, { pos: m.pos, vol: 0.9 });
    this.audio.play('kill_whump', { pos: m.pos, vol: boss ? 1 : 0.55, rate: boss ? 0.6 : 1 });
    this.audio.duck(boss ? 1 : 0.4);
    if (boss) {
      this.cam.addTrauma(1);
      this.cam.punch(0.08);
      this.fx.pillar(m.pos, 0xffd060, 2.2, 14, 2.5);
      this.hud.banner('보스 처치!');
      this.audio.play('levelup', { vol: 0.8, rate: 0.8 });
    }

    // 보상
    const ups = addExp(pl.data, m.exp);
    this.dmg.spawn(c.clone().setY(m.height + 0.9), `+${m.exp} EXP`, 'exp');
    const gold = ri(m.spec.gold[0], m.spec.gold[1]) * (1 + Math.floor((m.level - 1) * 0.15));
    const at = m.pos.clone();
    const coins = boss ? 6 : 1;
    for (let i = 0; i < coins; i++) this.drops.gold(at, Math.max(1, Math.round(gold / coins)));
    for (const d of m.spec.drops) {
      if (Math.random() >= d.chance) continue;
      const t = ITEMS[d.item];
      const equip = t.kind === 'weapon' || t.kind === 'armor';
      this.drops.item(at, makeItem(d.item, 1, equip ? rollRarity() : 'normal'));
    }
    if (ups > 0) this.onLevelUp(ups);
  }

  private onLevelUp(ups: number): void {
    const pl = this.player;
    const d = pl.data;
    pl.recalc();
    pl.data.hp = pl.stats.maxHp;
    pl.data.mp = pl.stats.maxMp;
    this.audio.play('levelup', { vol: 0.9 });
    this.fx.pillar(pl.pos, 0xffd060, 1.0, 7, 1.6);
    this.fx.ring(pl.pos.clone(), 0xffd060, 3, 0.7);
    this.fx.burst(pl.pos.clone().setY(1), 60, [0xffd060, 0xffffff, 0xfff0a0], 5, { up: 2, grav: 2, size: 0.22, life: 1.2 });
    this.hud.banner(`LEVEL UP!  Lv.${d.level}`);
    this.hud.log(`레벨 업! Lv.${d.level} — 능력치가 올랐습니다.`, 'level');
    const before = skillPointsForLevel(d.level - ups);
    if (skillPointsForLevel(d.level) > before) this.hud.log(`스킬 포인트 획득! (남은 포인트 ${skillPointsLeft(d)}) — K 키로 강화`, 'level');
    for (const sid of CLASSES[d.cls].skills) {
      const s = SKILLS[sid];
      if (s.reqLevel > d.level - ups && s.reqLevel <= d.level) this.hud.log(`새 스킬 사용 가능: ${s.name}`, 'level');
    }
    this.hud.refreshSkills();
    this.hud.refreshInventory();
    this.save(false);
  }

  onPlayerDeath(): void {
    const pl = this.player;
    if (pl.dead) return;
    pl.dead = true;
    pl.data.hp = 0;
    pl.clearOrders();
    pl.rig.anim.rotation.x = -Math.PI / 2.2;
    pl.rig.anim.position.y = 0.2;
    this.audio.play('player_hurt', { vol: 1, rate: 0.6 });
    this.audio.play('kill_whump', { vol: 0.8, rate: 0.7 });
    this.slowmo(0.6, 0.25);
    this.hud.showDeath(true);
    this.hud.log('쓰러졌습니다. 경험치를 조금 잃었습니다.', 'warn');
    pl.data.exp = Math.floor(pl.data.exp * 0.9);
    setTimeout(() => void this.respawn(), 3500);
  }

  private async respawn(): Promise<void> {
    const pl = this.player;
    await this.hud.fade(true);
    pl.dead = false;
    pl.rig.anim.rotation.x = 0;
    pl.rig.anim.position.y = 0;
    pl.data.hp = pl.stats.maxHp;
    pl.data.mp = pl.stats.maxMp;
    this.hud.showDeath(false);
    this.loadZone('field', null);
    await this.hud.fade(false);
    this.fx.pillar(pl.pos, 0xfff0a0, 0.8, 4, 1.0);
    this.audio.play('heal', { vol: 0.8 });
  }

  // =========================================================
  // 저장 / 디버그
  // =========================================================
  save(notify: boolean): void {
    if (!this.player) return;
    const ok = saveGame(this.player.data);
    if (notify) this.hud.log(ok ? '저장했습니다.' : '저장할 수 없는 환경입니다 (브라우저 저장소 차단).', ok ? 'sys' : 'warn');
  }

  resetSave(): void {
    clearSave();
    this.running = false;
    location.reload();
  }

  toggleDebug(): void {
    if (this.debug) {
      this.debug.toggle();
      return;
    }
    void import('./debug/DebugPanel').then(({ DebugPanel }) => {
      this.debug = new DebugPanel(this);
    });
  }

  /** 디버그 치트 */
  cheat(kind: 'level' | 'gold' | 'potions' | 'dungeon' | 'field' | 'heal'): void {
    const pl = this.player;
    if (kind === 'level') {
      const ups = addExp(pl.data, Math.max(1, expToNext(pl.data.level) - pl.data.exp));
      if (ups) this.onLevelUp(ups);
    } else if (kind === 'gold') pl.data.gold += 1000;
    else if (kind === 'potions') {
      addItem(pl.data, makeItem('potion_hp', 10));
      addItem(pl.data, makeItem('potion_mp', 10));
    } else if (kind === 'dungeon') void this.travel('dungeon', { x: 20, z: 20 });
    else if (kind === 'field') void this.travel('field', this.getZone('field').spawn);
    else if (kind === 'heal') {
      pl.data.hp = pl.stats.maxHp;
      pl.data.mp = pl.stats.maxMp;
    }
    this.hud.refreshInventory();
  }
}
