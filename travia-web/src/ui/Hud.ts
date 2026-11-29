import * as THREE from 'three';
import { CLASSES, expToNext, type ClassId } from '../config/classes';
import { ITEMS, SHOP_STOCK, sellPrice, type Item } from '../config/items';
import { SKILLS, skillMult } from '../config/skills';
import { FEEL, saveGfx } from '../config/feel';
import { T } from '../world/Grid';
import { canUpgradeSkill, countItem, skillPointsLeft } from '../state/PlayerState';
import type { Npc } from '../entity/Npc';
import type { Monster } from '../entity/Monster';
import type { Game } from '../Game';

type LogKind = 'info' | 'warn' | 'exp' | 'gold' | 'item' | 'magic' | 'rare' | 'level' | 'sys';

const $ = <E extends HTMLElement = HTMLElement>(html: string): E => {
  const t = document.createElement('template');
  t.innerHTML = html.trim();
  return t.content.firstElementChild as E;
};
const esc = (s: string): string => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const hex = (n: number): string => '#' + n.toString(16).padStart(6, '0');

function skillIconHtml(id: string): string {
  const d = SKILLS[id];
  const c = hex(d.color);
  return `<div class="skill-icon" style="background:radial-gradient(circle at 35% 30%, ${c}, #1a120c 85%)">${esc(d.short)}</div>`;
}
function itemIconHtml(it: Item): string {
  const t = ITEMS[it.id];
  return `<div class="item-icon" style="background:radial-gradient(circle at 35% 30%, ${t.color}, #1a120c 90%)">${esc(t.icon)}</div>`;
}
function statText(it: Item): string {
  const s = it.stats;
  const parts: string[] = [];
  if (s.atk) parts.push(`공격력 +${s.atk}`);
  if (s.def) parts.push(`방어력 +${s.def}`);
  if (s.hp) parts.push(`최대 HP +${s.hp}`);
  if (s.mp) parts.push(`최대 MP +${s.mp}`);
  return parts.join('<br>');
}

interface LabelRec {
  el: HTMLDivElement;
  hp?: HTMLElement;
  nm?: HTMLElement;
}

export class Hud {
  private root: HTMLElement;
  private labelsLayer: HTMLElement;
  private els: Record<string, HTMLElement> = {};
  private slots: HTMLElement[] = [];
  private logBox!: HTMLElement;
  private mini!: HTMLCanvasElement;
  private miniStatic: HTMLCanvasElement | null = null;
  private labels = new Map<object, LabelRec>();
  private tooltip!: HTMLElement;
  private ghost!: HTMLElement;
  private lastWarn = '';
  private lastWarnT = 0;
  private ghostHp = 1;
  private miniT = 0;
  private drag: { src: string; x: number; y: number; started: boolean; el: HTMLElement } | null = null;

  constructor(private g: Game) {
    this.root = document.getElementById('hud')!;
    this.labelsLayer = document.getElementById('labels')!;
    this.build();
  }

  // =========================================================
  // 시작 화면
  // =========================================================
  showStart(hasSave: { cls: ClassId; level: number } | null): Promise<{ cls: ClassId; cont: boolean; name: string }> {
    const st = document.getElementById('start')!;
    const color: Record<ClassId, string> = { warrior: '#5a6a8a', mage: '#4a3a8a', archer: '#4a6a3a', cleric: '#8a7a4a' };
    const glyph: Record<ClassId, string> = { warrior: '검', mage: '마', archer: '궁', cleric: '성' };
    st.innerHTML = `
      <div class="inner">
        <h1>아스테라 연대기</h1>
        <h2>ASTERA CHRONICLE · 쿼터뷰 액션 MMORPG 프로토타입</h2>
        <div class="name-row"><label>캐릭터 이름</label><input id="pname" maxlength="10" value="모험가${Math.floor(1000 + Math.random() * 9000)}" spellcheck="false"></div>
        <div class="classes">
          ${(Object.keys(CLASSES) as ClassId[]).map((id) => {
            const c = CLASSES[id];
            return `<div class="cls-card panel ${c.available ? '' : 'off'}" data-cls="${id}">
              <div class="em" style="background:radial-gradient(circle at 35% 30%, ${color[id]}, #120e0a)">${glyph[id]}</div>
              <div class="n">${c.name}</div><div class="d">${esc(c.desc)}</div></div>`;
          }).join('')}
        </div>
        ${hasSave ? `<div class="cont"><button class="btn primary" data-cont="1">이어하기 — ${CLASSES[hasSave.cls].name} Lv.${hasSave.level}</button></div>` : ''}
        <div class="loading"></div>
        <div class="foot">클릭해서 직업을 고르면 시작합니다 (소리 켜짐)<br>
          모든 그래픽과 사운드는 브라우저에서 실시간 생성됩니다 · 원작 에셋 미사용</div>
      </div>`;
    return new Promise((resolve) => {
      st.addEventListener('click', (e) => {
        const t = e.target as HTMLElement;
        const card = t.closest<HTMLElement>('.cls-card');
        const cont = t.closest<HTMLElement>('[data-cont]');
        const name = (document.getElementById('pname') as HTMLInputElement | null)?.value ?? '';
        if (cont && hasSave) resolve({ cls: hasSave.cls, cont: true, name });
        else if (card && !card.classList.contains('off')) resolve({ cls: card.dataset.cls as ClassId, cont: false, name });
      });
    });
  }

  setLoading(text: string): void {
    const l = document.querySelector('#start .loading');
    if (l) l.textContent = text;
  }

  hideStart(): void {
    const st = document.getElementById('start')!;
    st.style.transition = 'opacity .5s';
    st.style.opacity = '0';
    setTimeout(() => st.remove(), 520);
  }

  // =========================================================
  // 구성
  // =========================================================
  private build(): void {
    const r = this.root;
    const add = <E extends HTMLElement>(id: string, html: string): E => {
      const e = $<E>(html);
      r.appendChild(e);
      this.els[id] = e;
      return e;
    };
    add('status', `<div id="status" class="panel">
      <div class="portrait"><span class="pg"></span><small class="lv">Lv.1</small></div>
      <div class="bars">
        <div class="who"><span class="cn"></span><span class="gold"></span></div>
        <div class="bar hp"><i class="ghost"></i><i class="fill"></i><b></b></div>
        <div class="bar mp"><i class="fill"></i><b></b></div>
        <div class="bar exp"><i class="fill"></i></div>
      </div></div>`);
    add('target', `<div id="target" class="panel"><div class="nm"></div><div class="bar hp"><i class="fill"></i><b></b></div></div>`);
    add('boss', `<div id="boss" class="panel"><div class="nm"></div><div class="bar hp"><i class="ghost"></i><i class="fill"></i><b></b></div></div>`);
    const mm = add('minimap', `<div id="minimap" class="panel"><canvas width="340" height="340"></canvas><div class="zn"></div><div class="xy"></div></div>`);
    this.mini = mm.querySelector('canvas')!;
    this.logBox = add('log', `<div id="log" class="panel"></div>`);

    const hb = add('hotbar', `<div id="hotbar" class="panel interactive"></div>`);
    for (let i = 0; i < 8; i++) {
      if (i === 6) hb.appendChild($(`<div class="sep"></div>`));
      const s = $(`<div class="slot" data-drop="bar:${i}" data-src="${i < 6 ? `bar:${i}` : ''}"><span class="key">${i + 1}</span><div class="ic"></div><span class="qty"></span><div class="cd"></div><div class="cdt"></div></div>`);
      s.addEventListener('click', () => this.g.useHotbar(i));
      s.addEventListener('mouseenter', () => this.showTipFor(`bar:${i}`, s));
      s.addEventListener('mouseleave', () => this.hideTip());
      hb.appendChild(s);
      this.slots.push(s);
    }
    const mb = $(`<div class="menu-btns"><button class="btn" data-w="inv">가방 I</button><button class="btn" data-w="skill">스킬 K</button><button class="btn" data-w="opt">설정 O</button></div>`);
    mb.addEventListener('click', (e) => {
      const w = (e.target as HTMLElement).dataset.w;
      if (w) this.toggle(w);
    });
    hb.appendChild(mb);

    add('help', `<div id="help"><b>좌클릭</b> 이동 · 몬스터 클릭 = 자동 공격 · <b>Tab</b> 가까운 적<br><b>1~6</b> 스킬 (마우스 위치 대상) · <b>7/8</b> 물약 · <b>휠</b> 줌<br><b>I</b> 가방 · <b>K</b> 스킬 · <b>O</b> 설정 · <b>M</b> 음소거 · <b>\`</b> 디버그</div>`);
    add('fps', `<div id="fps"></div>`);
    add('banner', `<div id="banner"></div>`);
    add('vignette', `<div id="vignette"></div>`);
    add('lowhp', `<div id="lowhp"></div>`);
    add('death', `<div id="death"><div>쓰러졌습니다<small>잠시 후 마을에서 부활합니다</small></div></div>`);
    add('fade', `<div id="fade"></div>`);

    // ---- 창 ----
    const win = (id: string, title: string): HTMLElement => {
      const w = add(id, `<div id="${id}" class="win panel"><header><span>${title}</span><span class="x">✕</span></header><div class="body"></div></div>`);
      w.querySelector('.x')!.addEventListener('click', () => this.close(id));
      w.addEventListener('pointerdown', (e) => e.stopPropagation());
      return w;
    };
    win('win-inv', '가방 · 장비');
    win('win-skill', '스킬');
    win('win-shop', '상점');
    win('win-heal', '치유소');
    win('win-opt', '설정');

    this.tooltip = $(`<div id="tooltip" class="panel"></div>`);
    document.body.appendChild(this.tooltip);
    this.ghost = $(`<div id="ghost"></div>`);
    document.body.appendChild(this.ghost);

    // 드래그 앤 드롭 (포인터 이벤트 기반)
    document.addEventListener('pointerdown', (e) => this.onDragDown(e), true);
    document.addEventListener('pointermove', (e) => this.onDragMove(e));
    document.addEventListener('pointerup', (e) => this.onDragUp(e));
    document.addEventListener('contextmenu', (e) => {
      const s = (e.target as HTMLElement).closest<HTMLElement>('[data-src]');
      e.preventDefault();
      if (s?.dataset.src) this.onRightClick(s.dataset.src);
    });
  }

  // =========================================================
  // 매 프레임
  // =========================================================
  update(dt: number): void {
    const g = this.g;
    const p = g.player;
    const d = p.data;
    const st = p.stats;
    const S = this.els.status;
    S.querySelector('.pg')!.textContent = d.cls === 'mage' ? '마' : d.cls === 'archer' ? '궁' : '검';
    const fpsEl = this.els.fps;
    fpsEl.style.display = FEEL.gfx.showFps ? 'block' : 'none';
    if (FEEL.gfx.showFps) fpsEl.textContent = `${Math.round(g.fps)} FPS`;
    S.querySelector('.lv')!.textContent = `Lv.${d.level}`;
    S.querySelector('.cn')!.textContent = CLASSES[d.cls].name;
    S.querySelector('.gold')!.textContent = `${d.gold.toLocaleString()} G`;
    const hpR = Math.max(0, d.hp / st.maxHp);
    this.ghostHp = Math.max(hpR, this.ghostHp - dt * 0.6);
    this.setBar(S.querySelector('.bar.hp')!, hpR, `${Math.ceil(Math.max(0, d.hp))} / ${st.maxHp}`, this.ghostHp);
    this.setBar(S.querySelector('.bar.mp')!, d.mp / st.maxMp, `${Math.floor(d.mp)} / ${st.maxMp}`);
    this.setBar(S.querySelector('.bar.exp')!, d.exp / expToNext(d.level));
    (this.els.lowhp as HTMLElement).style.opacity = hpR < 0.3 && !p.dead ? String(0.5 + Math.sin(g.time * 6) * 0.3) : '0';

    // 대상 / 보스 프레임
    const boss = g.monsters.find((m) => m.spec.boss && m.engaged && !m.dead) ?? null;
    const hov = g.hoverMonster && !g.hoverMonster.dead ? g.hoverMonster : null;
    const tgt: Monster | null = hov ?? (p.target && !p.target.dead ? p.target : null);
    const B = this.els.boss;
    if (boss) {
      B.style.display = 'block';
      B.querySelector('.nm')!.textContent = `${boss.name}  Lv.${boss.level}${boss.enraged ? ' · 분노' : ''}`;
      const r = boss.hp / boss.maxHp;
      const ghost = B.querySelector<HTMLElement>('.ghost')!;
      this.setBar(B.querySelector('.bar')!, r, `${Math.max(0, Math.ceil(boss.hp))} / ${boss.maxHp}`);
      ghost.style.width = `${Math.max(r, parseFloat(ghost.style.width || '100') / 100 - dt * 0.25) * 100}%`;
    } else B.style.display = 'none';
    const TG = this.els.target;
    if (tgt && tgt !== boss) {
      TG.style.display = 'block';
      TG.querySelector('.nm')!.innerHTML = `${esc(tgt.name)}<em>Lv.${tgt.level}</em>`;
      this.setBar(TG.querySelector('.bar')!, tgt.hp / tgt.maxHp, `${Math.max(0, Math.ceil(tgt.hp))} / ${tgt.maxHp}`);
    } else TG.style.display = 'none';

    // 단축바
    for (let i = 0; i < 8; i++) this.updateSlot(i);

    // 미니맵 (10fps)
    this.miniT -= dt;
    if (this.miniT <= 0) {
      this.miniT = 0.1;
      this.drawMinimap();
    }
    this.updateLabels();
  }

  private setBar(bar: HTMLElement, r: number, text?: string, ghost?: number): void {
    const f = bar.querySelector<HTMLElement>('.fill')!;
    f.style.width = `${Math.max(0, Math.min(1, r)) * 100}%`;
    if (ghost !== undefined) {
      const gh = bar.querySelector<HTMLElement>('.ghost');
      if (gh) gh.style.width = `${Math.max(0, Math.min(1, ghost)) * 100}%`;
    }
    if (text !== undefined) {
      const b = bar.querySelector('b');
      if (b && b.textContent !== text) b.textContent = text;
    }
  }

  private slotKey = new Map<number, string>();
  private updateSlot(i: number): void {
    const s = this.slots[i];
    const p = this.g.player;
    const ic = s.querySelector<HTMLElement>('.ic')!;
    const qty = s.querySelector<HTMLElement>('.qty')!;
    const cd = s.querySelector<HTMLElement>('.cd')!;
    const cdt = s.querySelector<HTMLElement>('.cdt')!;
    let key = '';
    if (i < 6) {
      const id = p.data.hotbar[i];
      key = id ?? '';
      if (this.slotKey.get(i) !== key) ic.innerHTML = id ? skillIconHtml(id) : '';
      if (id) {
        const def = SKILLS[id];
        const left = p.cooldowns.get(id) ?? 0;
        const a = left > 0 ? (left / def.cd) * 360 : 0;
        cd.style.setProperty('--a', `${a}deg`);
        cdt.textContent = left > 0 ? (left >= 1 ? String(Math.ceil(left)) : left.toFixed(1)) : '';
        s.classList.toggle('nomp', p.data.mp < def.mp);
        s.classList.toggle('locked', p.data.level < def.reqLevel);
      } else {
        cd.style.setProperty('--a', '0deg');
        cdt.textContent = '';
        s.classList.remove('nomp', 'locked');
      }
      qty.textContent = '';
    } else {
      const id = i === 6 ? 'potion_hp' : 'potion_mp';
      key = id;
      if (this.slotKey.get(i) !== key) ic.innerHTML = `<div class="item-icon" style="background:radial-gradient(circle at 35% 30%, ${ITEMS[id].color}, #1a120c 90%)">${ITEMS[id].icon}</div>`;
      const n = countItem(p.data, id);
      qty.textContent = String(n);
      s.classList.toggle('locked', n === 0);
      const left = this.g.potionCd;
      cd.style.setProperty('--a', `${left > 0 ? (left / 0.8) * 360 : 0}deg`);
      cdt.textContent = '';
    }
    this.slotKey.set(i, key);
  }

  flashSlot(i: number): void {
    const s = this.slots[i];
    s.classList.remove('flash');
    void s.offsetWidth;
    s.classList.add('flash');
  }

  // =========================================================
  // 이름표 / 몬스터 체력바
  // =========================================================
  private label(key: object, cls: string, html: string): LabelRec {
    let L = this.labels.get(key);
    if (!L) {
      const el = $<HTMLDivElement>(`<div class="label ${cls}">${html}</div>`);
      this.labelsLayer.appendChild(el);
      L = { el, hp: el.querySelector<HTMLElement>('.hpb > i') ?? undefined, nm: el.querySelector<HTMLElement>('.nm') ?? undefined };
      this.labels.set(key, L);
    }
    return L;
  }

  private tmpV = new THREE.Vector3();
  private place(L: LabelRec, x: number, y: number, z: number, show: boolean): void {
    if (!show) {
      if (L.el.style.display !== 'none') L.el.style.display = 'none';
      return;
    }
    const v = this.tmpV.set(x, y, z).project(this.g.cam.camera);
    const w = window.innerWidth;
    const h = window.innerHeight;
    if (L.el.style.display === 'none') L.el.style.display = '';
    L.el.style.transform = `translate(${(v.x * 0.5 + 0.5) * w}px, ${(-v.y * 0.5 + 0.5) * h}px) translate(-50%, -100%)`;
  }

  private updateLabels(): void {
    const g = this.g;
    const pl = g.player;
    const PL = this.label(pl, 'me', `<div class="nm"></div>`);
    const nm = `${pl.data.name ?? CLASSES[pl.data.cls].name}  Lv.${pl.data.level}`;
    if (PL.nm && PL.nm.textContent !== nm) PL.nm.textContent = nm;
    this.place(PL, pl.pos.x, pl.height + 0.5, pl.pos.z, !pl.dead);
    for (const n of g.npcs) {
      const L = this.label(n, 'npc', `<div class="role">${n.kind === 'merchant' ? '상점' : '치유'}</div><div class="nm">${esc(n.name)}</div>`);
      this.place(L, n.pos.x, n.height + 0.55, n.pos.z, true);
    }
    for (const pt of g.zone.portals) {
      const L = this.label(pt, 'portal', `<div class="nm">${esc(pt.label)}</div>`);
      this.place(L, pt.x, 2.2, pt.z, true);
    }
    for (const m of g.monsters) {
      if (m.spec.boss) continue;
      const L = this.label(m, 'mob', `<div class="nm">${esc(m.name)} Lv.${m.level}</div><div class="hpb"><i></i></div>`);
      const show = !m.dead && (m.hovered || (m.engaged && m.hp < m.maxHp));
      if (show && L.hp) L.hp.style.width = `${Math.max(0, m.hp / m.maxHp) * 100}%`;
      if (L.nm) L.nm.style.display = m.hovered ? '' : 'none';
      this.place(L, m.pos.x, m.height + 0.45, m.pos.z, show);
    }
  }

  clearLabels(): void {
    for (const L of this.labels.values()) L.el.remove();
    this.labels.clear();
  }

  // =========================================================
  // 미니맵
  // =========================================================
  onZone(): void {
    const z = this.g.zone;
    const grid = z.grid;
    const cv = document.createElement('canvas');
    cv.width = grid.w;
    cv.height = grid.h;
    const ctx = cv.getContext('2d')!;
    const img = ctx.createImageData(grid.w, grid.h);
    const col: Record<number, [number, number, number]> = {
      [T.Grass]: [70, 110, 52], [T.Dirt]: [140, 110, 72], [T.Stone]: [150, 145, 128], [T.Floor]: [92, 86, 104], [T.Wall]: [20, 18, 24],
    };
    for (let i = 0; i < grid.w * grid.h; i++) {
      let c = col[grid.tile[i]] ?? [0, 0, 0];
      if (!grid.walk[i] && grid.tile[i] !== T.Wall) c = z.dark ? [30, 28, 36] : [34, 62, 30];
      img.data[i * 4] = c[0];
      img.data[i * 4 + 1] = c[1];
      img.data[i * 4 + 2] = c[2];
      img.data[i * 4 + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    this.miniStatic = cv;
    this.els.minimap.querySelector('.zn')!.textContent = z.name;
    this.clearLabels();
  }

  private drawMinimap(): void {
    const g = this.g;
    const cv = this.mini;
    const ctx = cv.getContext('2d')!;
    const W = cv.width;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, W, W);
    if (!this.miniStatic) return;
    const p = g.player.pos;
    const scale = 5;
    ctx.save();
    ctx.beginPath();
    ctx.arc(W / 2, W / 2, W / 2, 0, Math.PI * 2);
    ctx.clip();
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, W, W);
    ctx.translate(W / 2, W / 2);
    // 화면 위쪽(월드 -x,-z)이 미니맵 위쪽이 되도록 45° 회전
    ctx.rotate(Math.PI / 4);
    ctx.scale(scale, scale);
    ctx.translate(-p.x, -p.z);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(this.miniStatic, 0, 0);
    const dot = (x: number, z: number, r: number, c: string): void => {
      ctx.fillStyle = c;
      ctx.beginPath();
      ctx.arc(x, z, r, 0, Math.PI * 2);
      ctx.fill();
    };
    for (const pt of g.zone.portals) dot(pt.x, pt.z, 1.4, '#c080ff');
    for (const n of g.npcs) dot(n.pos.x, n.pos.z, 0.9, '#ffe066');
    for (const m of g.monsters) if (!m.dead) dot(m.pos.x, m.pos.z, m.spec.boss ? 1.6 : 0.7, m.spec.boss ? '#ff3020' : '#ff6a5a');
    ctx.restore();
    // 플레이어 (항상 중앙)
    ctx.fillStyle = '#fff';
    ctx.strokeStyle = '#000';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(W / 2, W / 2, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = 'rgba(232,200,122,.8)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(W / 2, W / 2, W / 2 - 2, 0, Math.PI * 2);
    ctx.stroke();
    this.els.minimap.querySelector('.xy')!.textContent = `${Math.floor(p.x)}, ${Math.floor(p.z)}`;
  }

  // =========================================================
  // 로그 / 배너 / 오버레이
  // =========================================================
  log(text: string, kind: LogKind = 'info'): void {
    const ln = $(`<div class="ln ${kind}">${esc(text)}</div>`);
    this.logBox.appendChild(ln);
    while (this.logBox.children.length > 7) this.logBox.firstElementChild!.remove();
    setTimeout(() => (ln.style.opacity = '0.45'), 9000);
  }

  warn(text: string): void {
    const now = performance.now();
    if (text === this.lastWarn && now - this.lastWarnT < 1200) return;
    this.lastWarn = text;
    this.lastWarnT = now;
    this.log(text, 'warn');
    this.g.audio.ui('ui_error');
  }

  banner(text: string, kind: 'level' | 'warn' | 'zone' = 'level'): void {
    const b = this.els.banner;
    b.className = kind === 'level' ? '' : kind;
    b.textContent = text;
    void b.offsetWidth;
    b.classList.add('show');
  }

  hurtVignette(): void {
    const v = this.els.vignette;
    v.style.transition = 'none';
    v.style.opacity = '1';
    void v.offsetWidth;
    v.style.transition = 'opacity .45s';
    v.style.opacity = '0';
  }

  fade(on: boolean): Promise<void> {
    this.els.fade.style.opacity = on ? '1' : '0';
    return new Promise((r) => setTimeout(r, 360));
  }

  showDeath(on: boolean): void {
    this.els.death.style.display = on ? 'grid' : 'none';
  }

  // =========================================================
  // 창
  // =========================================================
  private isOpen(id: string): boolean {
    return this.els[`win-${id}`]?.classList.contains('open') ?? false;
  }

  toggle(id: string): void {
    if (this.isOpen(id)) this.close(`win-${id}`);
    else this.open(id);
  }

  open(id: string): void {
    const w = this.els[`win-${id}`];
    if (!w) return;
    if (id === 'shop' || id === 'heal') {
      this.close('win-shop', true);
      this.close('win-heal', true);
    }
    w.classList.add('open');
    this.g.audio.ui('ui_open');
    this.render(id);
  }

  close(winId: string, silent = false): void {
    const w = this.els[winId];
    if (!w || !w.classList.contains('open')) return;
    w.classList.remove('open');
    if (!silent) this.g.audio.ui('ui_close');
    this.hideTip();
  }

  closeAll(): boolean {
    let any = false;
    for (const id of ['win-inv', 'win-skill', 'win-shop', 'win-heal', 'win-opt']) {
      if (this.els[id].classList.contains('open')) {
        any = true;
        this.close(id, true);
      }
    }
    if (any) this.g.audio.ui('ui_close');
    return any;
  }

  openNpc(n: Npc): void {
    if (n.kind === 'merchant') {
      this.open('shop');
      if (!this.isOpen('inv')) this.open('inv');
    } else this.open('heal');
  }

  refreshInventory(): void {
    if (this.isOpen('inv')) this.render('inv');
    if (this.isOpen('shop')) this.render('shop');
  }

  refreshSkills(): void {
    if (this.isOpen('skill')) this.render('skill');
  }

  private render(id: string): void {
    const w = this.els[`win-${id}`];
    const body = w.querySelector<HTMLElement>('.body')!;
    const p = this.g.player;
    const d = p.data;
    if (id === 'inv') {
      const st = p.stats;
      const eq = (slot: 'weapon' | 'armor', ph: string): string => {
        const it = d.equip[slot];
        return `<div class="slot ${it ? `r-${it.rarity}` : ''}" data-src="${it ? `eq:${slot}` : ''}" data-drop="eq:${slot}" data-ph="${it ? '' : ph}">${it ? itemIconHtml(it) : ''}</div>`;
      };
      body.innerHTML = `
        <div class="equip"><div class="eqs">${eq('weapon', '무기')}${eq('armor', '갑옷')}</div>
          <div class="stats">공격력 <b>${Math.round(st.atk)}</b> · 방어력 <b>${Math.round(st.def)}</b><br>HP <b>${st.maxHp}</b> · MP <b>${st.maxMp}</b> · 치명 <b>${Math.round(st.crit * 100)}%</b></div></div>
        <div class="inv-grid">${d.inv.map((it, i) => `<div class="slot ${it ? `r-${it.rarity}` : ''}" data-src="${it ? `inv:${i}` : ''}" data-drop="inv:${i}">${it ? itemIconHtml(it) : ''}${it && it.qty > 1 ? `<span class="qty">${it.qty}</span>` : ''}</div>`).join('')}</div>
        <div class="gold-line">${d.gold.toLocaleString()} G</div>
        <div class="hint">드래그: 장착/이동 · 우클릭: 사용/장착${this.isOpen('shop') ? ' · <b>상점이 열려 있으면 우클릭 = 판매</b>' : ''}</div>`;
      this.bindTips(body);
    } else if (id === 'skill') {
      const pts = skillPointsLeft(d);
      body.innerHTML = `<div class="sp-line"><span>남은 스킬 포인트 <b>${pts}</b></span><span class="hint" style="margin:0">4레벨마다 1포인트</span></div>
        ${CLASSES[d.cls].skills.map((sid) => {
          const s = SKILLS[sid];
          const lv = d.skillLv[sid] ?? 0;
          const locked = d.level < s.reqLevel;
          return `<div class="sk-row ${locked ? 'locked' : ''}">
            <div class="slot" data-src="${locked ? '' : `skill:${sid}`}">${skillIconHtml(sid)}</div>
            <div class="info"><div class="t">${esc(s.name)}<em>Lv.${lv}/${s.maxLevel}</em></div>
              <div class="d">${esc(s.desc)}<br>MP ${s.mp} · 재사용 ${s.cd}초 · 위력 ${Math.round(skillMult(s, lv) * 100)}%${locked ? ` · <b>캐릭터 Lv.${s.reqLevel} 필요</b>` : ''}</div></div>
            <button class="btn" data-up="${sid}" ${canUpgradeSkill(d, sid) ? '' : 'disabled'}>강화</button></div>`;
        }).join('')}
        <div class="hint">스킬 아이콘을 단축바(1~6)로 끌어다 놓으세요. 단축바 밖으로 끌면 해제됩니다.</div>`;
      body.querySelectorAll<HTMLElement>('[data-up]').forEach((b) => b.addEventListener('click', () => this.g.upgradeSkill(b.dataset.up!)));
    } else if (id === 'shop') {
      body.innerHTML = `<div class="dialog">"어서 오게, 모험가. 필요한 건 다 있다네."</div>
        ${SHOP_STOCK.filter((sid) => !ITEMS[sid].cls || ITEMS[sid].cls === d.cls).map((sid) => {
          const t = ITEMS[sid];
          return `<div class="shop-row"><div class="item-icon" style="background:radial-gradient(circle at 35% 30%, ${t.color}, #1a120c 90%)">${esc(t.icon)}</div>
            <div class="nm">${esc(t.name)}</div><div class="pr">${t.price} G</div><button class="btn" data-buy="${sid}" ${d.gold < t.price ? 'disabled' : ''}>구매</button></div>`;
        }).join('')}
        <div class="hint" data-drop="shop">판매: 가방에서 이 창으로 끌어다 놓거나, 가방 아이템을 우클릭</div>`;
      body.querySelectorAll<HTMLElement>('[data-buy]').forEach((b) => b.addEventListener('click', () => this.g.buy(b.dataset.buy!)));
      w.dataset.drop = 'shop';
    } else if (id === 'heal') {
      body.innerHTML = `<div class="dialog">"빛의 가호가 함께하길. 상처를 치유해 드릴까요?"</div>
        <button class="btn primary" data-heal="1">치유받기 (무료)</button>`;
      body.querySelector('[data-heal]')!.addEventListener('click', () => this.g.healAtPriest());
    } else if (id === 'opt') {
      const a = FEEL.audio;
      const row = (key: 'master' | 'bgm' | 'sfx' | 'ui', label: string): string =>
        `<div class="opt-row"><label>${label}</label><input type="range" min="0" max="1" step="0.05" value="${a[key]}" data-vol="${key}"><span class="v">${Math.round(a[key] * 100)}</span></div>`;
      body.innerHTML = `${row('master', '전체')}${row('bgm', '배경음')}${row('sfx', '효과음')}${row('ui', 'UI')}
        <div class="opt-row"><label>음소거</label><input type="checkbox" data-mute ${a.muted ? 'checked' : ''}><span class="hint" style="margin:0">M 키</span></div>
        <div class="opt-row"><label>그래픽</label><select data-quality>
          <option value="high" ${FEEL.gfx.quality === 'high' ? 'selected' : ''}>높음 (그림자·풀 최대)</option>
          <option value="mid" ${FEEL.gfx.quality === 'mid' ? 'selected' : ''}>중간</option>
          <option value="low" ${FEEL.gfx.quality === 'low' ? 'selected' : ''}>낮음 (저사양)</option></select></div>
        <div class="opt-row"><label>빛 번짐</label><input type="checkbox" data-bloom ${FEEL.bloom.enabled ? 'checked' : ''}><span class="hint" style="margin:0">느리면 끄세요</span></div>
        <div class="opt-row"><label>FPS 표시</label><input type="checkbox" data-fps ${FEEL.gfx.showFps ? 'checked' : ''}></div>
        <div class="opt-row" style="margin-top:12px"><button class="btn" data-save>지금 저장</button><button class="btn" data-debug>디버그 패널 (\`)</button><button class="btn" data-reset>새로 시작</button></div>
        <div class="hint">진행은 30초마다 이 브라우저에 자동 저장됩니다.</div>`;
      body.querySelectorAll<HTMLInputElement>('[data-vol]').forEach((inp) =>
        inp.addEventListener('input', () => {
          const k = inp.dataset.vol as 'master' | 'bgm' | 'sfx' | 'ui';
          FEEL.audio[k] = parseFloat(inp.value);
          inp.nextElementSibling!.textContent = String(Math.round(FEEL.audio[k] * 100));
          this.g.audio.applyVolumes();
        }),
      );
      body.querySelector<HTMLInputElement>('[data-mute]')!.addEventListener('change', (e) => {
        FEEL.audio.muted = (e.target as HTMLInputElement).checked;
        this.g.audio.applyVolumes();
      });
      body.querySelector<HTMLInputElement>('[data-bloom]')!.addEventListener('change', (e) => {
        FEEL.bloom.enabled = (e.target as HTMLInputElement).checked;
        this.g.applyBloom();
      });
      body.querySelector<HTMLSelectElement>('[data-quality]')!.addEventListener('change', (e) => {
        FEEL.gfx.quality = (e.target as HTMLSelectElement).value as typeof FEEL.gfx.quality;
        saveGfx();
        this.g.applyQuality();
        this.log(`그래픽 품질: ${(e.target as HTMLSelectElement).selectedOptions[0].textContent}`, 'sys');
      });
      body.querySelector<HTMLInputElement>('[data-fps]')!.addEventListener('change', (e) => {
        FEEL.gfx.showFps = (e.target as HTMLInputElement).checked;
        saveGfx();
      });
      body.querySelector('[data-save]')!.addEventListener('click', () => this.g.save(true));
      body.querySelector('[data-debug]')!.addEventListener('click', () => this.g.toggleDebug());
      // confirm() 창이 막힌 환경(웹 임베드 등)이 있어 버튼을 두 번 누르는 방식으로 확인
      const reset = body.querySelector<HTMLButtonElement>('[data-reset]')!;
      let armed = false;
      reset.addEventListener('click', () => {
        if (armed) {
          this.g.resetSave();
          return;
        }
        armed = true;
        reset.textContent = '한 번 더 누르면 초기화';
        setTimeout(() => {
          armed = false;
          reset.textContent = '새로 시작';
        }, 3000);
      });
    }
  }

  // =========================================================
  // 툴팁
  // =========================================================
  private bindTips(root: HTMLElement): void {
    root.querySelectorAll<HTMLElement>('[data-src]').forEach((el) => {
      const src = el.dataset.src;
      if (!src) return;
      el.addEventListener('mouseenter', () => this.showTipFor(src, el));
      el.addEventListener('mouseleave', () => this.hideTip());
    });
  }

  private itemFrom(src: string): Item | null {
    const [kind, k] = src.split(':');
    const d = this.g.player.data;
    if (kind === 'inv') return d.inv[parseInt(k)] ?? null;
    if (kind === 'eq') return d.equip[k as 'weapon' | 'armor'];
    return null;
  }

  private showTipFor(src: string, el: HTMLElement): void {
    if (this.drag?.started) return;
    let html = '';
    const it = this.itemFrom(src);
    if (it) {
      const t = ITEMS[it.id];
      const kind = it.kind === 'weapon' ? '무기' : it.kind === 'armor' ? '갑옷' : it.kind === 'junk' ? '잡동사니' : '소비';
      html = `<div class="tt ${it.rarity}">${esc(it.name)}</div><div class="sub">${kind}${t.cls ? ` · ${CLASSES[t.cls].name} 전용` : ''}</div>`;
      if (t.heal) html += `<div class="st">${it.kind === 'potion_hp' ? 'HP' : 'MP'} ${t.heal} 회복</div>`;
      const s = statText(it);
      if (s) html += `<div class="st">${s}</div>`;
      html += `<div class="sub">판매가 ${sellPrice(it)} G</div>`;
    } else if (src.startsWith('bar:')) {
      const i = parseInt(src.slice(4));
      const id = i < 6 ? this.g.player.data.hotbar[i] : null;
      if (id) {
        const s = SKILLS[id];
        html = `<div class="tt">${esc(s.name)}</div><div class="sub">MP ${s.mp} · 재사용 ${s.cd}초 · 사거리 ${s.range || '주변'}</div><div>${esc(s.desc)}</div>`;
      } else if (i >= 6) {
        html = `<div class="tt">${i === 6 ? '빨간 물약' : '파란 물약'}</div><div class="sub">${i + 1} 키로 사용</div>`;
      } else html = `<div class="sub">빈 칸 — 스킬 창(K)에서 끌어다 놓으세요</div>`;
    }
    if (!html) return;
    this.tooltip.innerHTML = html;
    this.tooltip.style.display = 'block';
    const r = el.getBoundingClientRect();
    const tw = this.tooltip.offsetWidth;
    const th = this.tooltip.offsetHeight;
    let x = r.left + r.width / 2 - tw / 2;
    let y = r.top - th - 8;
    if (y < 8) y = r.bottom + 8;
    x = Math.max(8, Math.min(window.innerWidth - tw - 8, x));
    this.tooltip.style.left = `${x}px`;
    this.tooltip.style.top = `${y}px`;
  }

  private hideTip(): void {
    this.tooltip.style.display = 'none';
  }

  // =========================================================
  // 드래그 앤 드롭
  // =========================================================
  private onDragDown(e: PointerEvent): void {
    if (e.button !== 0) return;
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-src]');
    if (!el || !el.dataset.src) return;
    this.drag = { src: el.dataset.src, x: e.clientX, y: e.clientY, started: false, el };
  }

  private onDragMove(e: PointerEvent): void {
    const d = this.drag;
    if (!d) return;
    if (!d.started && Math.hypot(e.clientX - d.x, e.clientY - d.y) > 5) {
      d.started = true;
      this.hideTip();
      const ic = d.el.querySelector('.skill-icon, .item-icon');
      this.ghost.innerHTML = ic ? ic.outerHTML : '';
      this.ghost.style.display = 'block';
    }
    if (d.started) {
      this.ghost.style.left = `${e.clientX}px`;
      this.ghost.style.top = `${e.clientY}px`;
      document.querySelectorAll('.drop-hover').forEach((x) => x.classList.remove('drop-hover'));
      const t = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-drop]');
      t?.classList.add('drop-hover');
    }
  }

  private onDragUp(e: PointerEvent): void {
    const d = this.drag;
    this.drag = null;
    this.ghost.style.display = 'none';
    document.querySelectorAll('.drop-hover').forEach((x) => x.classList.remove('drop-hover'));
    if (!d || !d.started) return;
    const t = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-drop]');
    const dst = t?.dataset.drop ?? null;
    this.g.handleDrop(d.src, dst);
    this.refreshInventory();
    this.g.audio.ui('ui_click');
  }

  private onRightClick(src: string): void {
    const [kind, k] = src.split(':');
    if (kind === 'inv') {
      const i = parseInt(k);
      if (this.isOpen('shop')) this.g.sellInv(i);
      else this.g.useInvItem(i);
    } else if (kind === 'eq') this.g.handleDrop(src, null);
    this.refreshInventory();
  }
}
