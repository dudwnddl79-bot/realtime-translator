import * as THREE from 'three';
import { Rng } from '../core/util';

/**
 * 캔버스로 그리는 절차적(이음매 없는) 텍스처.
 * 외부 이미지 없이 잔디/흙/돌길/던전 바닥/벽돌/회벽/나무판/기와를 생성한다.
 */
type Draw = (g: CanvasRenderingContext2D, S: number, r: Rng) => void;

const cache = new Map<string, THREE.CanvasTexture>();
let maxAniso = 4;
export function setMaxAnisotropy(n: number): void {
  maxAniso = n;
}

function make(key: string, size: number, seed: number, draw: Draw, srgb = true): THREE.CanvasTexture {
  const hit = cache.get(key);
  if (hit) return hit;
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const g = cv.getContext('2d')!;
  draw(g, size, new Rng(seed));
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = maxAniso;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  cache.set(key, t);
  return t;
}

/** 가장자리를 넘는 도형은 반대편에도 그려서 이음매를 없앤다 */
function wrap(S: number, x: number, y: number, r: number, fn: (x: number, y: number) => void): void {
  for (const dx of [-S, 0, S]) {
    for (const dy of [-S, 0, S]) {
      const px = x + dx;
      const py = y + dy;
      if (px + r < 0 || py + r < 0 || px - r > S || py - r > S) continue;
      fn(px, py);
    }
  }
}

const hsl = (h: number, s: number, l: number, a = 1): string => `hsla(${h},${s}%,${l}%,${a})`;

function blotches(g: CanvasRenderingContext2D, S: number, r: Rng, n: number, rad: [number, number], color: () => string): void {
  for (let i = 0; i < n; i++) {
    const x = r.range(0, S);
    const y = r.range(0, S);
    const rr = r.range(rad[0], rad[1]);
    const c = color();
    wrap(S, x, y, rr, (px, py) => {
      const grd = g.createRadialGradient(px, py, 0, px, py, rr);
      grd.addColorStop(0, c);
      grd.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = grd;
      g.fillRect(px - rr, py - rr, rr * 2, rr * 2);
    });
  }
}

function specks(g: CanvasRenderingContext2D, S: number, r: Rng, n: number, color: () => string, size = 1.5): void {
  for (let i = 0; i < n; i++) {
    g.fillStyle = color();
    g.fillRect(r.range(0, S), r.range(0, S), size, size);
  }
}

export function grassTex(): THREE.CanvasTexture {
  return make('grass', 512, 11, (g, S, r) => {
    g.fillStyle = '#4d7a30';
    g.fillRect(0, 0, S, S);
    blotches(g, S, r, 90, [30, 90], () => hsl(r.range(80, 110), r.range(35, 55), r.range(22, 40), 0.35));
    // 풀잎 획
    for (let i = 0; i < 9000; i++) {
      const x = r.range(0, S);
      const y = r.range(0, S);
      const len = r.range(3, 9);
      const a = r.range(0, Math.PI * 2);
      g.strokeStyle = hsl(r.range(78, 112), r.range(40, 65), r.range(24, 52), r.range(0.45, 0.9));
      g.lineWidth = r.range(0.8, 1.8);
      wrap(S, x, y, len, (px, py) => {
        g.beginPath();
        g.moveTo(px, py);
        g.lineTo(px + Math.cos(a) * len, py + Math.sin(a) * len);
        g.stroke();
      });
    }
    specks(g, S, r, 300, () => hsl(r.range(50, 70), 70, r.range(60, 75), 0.7), 1.6);
  });
}

export function dirtTex(): THREE.CanvasTexture {
  return make('dirt', 512, 22, (g, S, r) => {
    g.fillStyle = '#8a6b46';
    g.fillRect(0, 0, S, S);
    blotches(g, S, r, 120, [20, 70], () => hsl(r.range(25, 38), r.range(25, 45), r.range(22, 45), 0.35));
    specks(g, S, r, 22000, () => hsl(r.range(25, 40), 30, r.range(20, 60), 0.35), 1.2);
    // 자갈
    for (let i = 0; i < 260; i++) {
      const x = r.range(0, S);
      const y = r.range(0, S);
      const rx = r.range(2, 6);
      const ry = rx * r.range(0.6, 1);
      const l = r.range(38, 62);
      wrap(S, x, y, rx, (px, py) => {
        g.fillStyle = 'rgba(30,20,10,0.35)';
        g.beginPath();
        g.ellipse(px + 1, py + 1.5, rx, ry, 0, 0, Math.PI * 2);
        g.fill();
        g.fillStyle = hsl(30, 12, l);
        g.beginPath();
        g.ellipse(px, py, rx, ry, 0, 0, Math.PI * 2);
        g.fill();
        g.fillStyle = 'rgba(255,255,255,0.18)';
        g.beginPath();
        g.ellipse(px - rx * 0.3, py - ry * 0.3, rx * 0.45, ry * 0.4, 0, 0, Math.PI * 2);
        g.fill();
      });
    }
  });
}

/** 돌 조각(불규칙 다각형) 배치 공통 함수 — 돌길/던전 바닥 */
function stones(g: CanvasRenderingContext2D, S: number, r: Rng, cols: number, rows: number, base: [number, number, number], mortar: string, jitter: number, cracks: boolean): void {
  g.fillStyle = mortar;
  g.fillRect(0, 0, S, S);
  const cw = S / cols;
  const ch = S / rows;
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const cx = (i + 0.5 + (j % 2) * 0.5) * cw + r.range(-jitter, jitter);
      const cy = (j + 0.5) * ch + r.range(-jitter, jitter);
      const n = r.int(6, 9);
      const pts: [number, number][] = [];
      for (let k = 0; k < n; k++) {
        const a = (k / n) * Math.PI * 2 + r.range(-0.2, 0.2);
        pts.push([Math.cos(a) * cw * r.range(0.38, 0.47), Math.sin(a) * ch * r.range(0.38, 0.47)]);
      }
      const l = base[2] + r.range(-7, 7);
      const h = base[0] + r.range(-8, 8);
      const s = base[1] + r.range(-4, 4);
      wrap(S, cx, cy, Math.max(cw, ch), (px, py) => {
        const path = (): void => {
          g.beginPath();
          pts.forEach(([x, y], k) => (k ? g.lineTo(px + x, py + y) : g.moveTo(px + x, py + y)));
          g.closePath();
        };
        g.save();
        g.translate(1.5, 2);
        path();
        g.fillStyle = 'rgba(0,0,0,0.35)';
        g.fill();
        g.restore();
        path();
        const grd = g.createLinearGradient(px - cw / 2, py - ch / 2, px + cw / 2, py + ch / 2);
        grd.addColorStop(0, hsl(h, s, l + 8));
        grd.addColorStop(1, hsl(h, s, l - 6));
        g.fillStyle = grd;
        g.fill();
        g.save();
        g.clip();
        for (let k = 0; k < 60; k++) {
          g.fillStyle = hsl(h, s, l + r.range(-12, 12), 0.25);
          g.fillRect(px + r.range(-cw / 2, cw / 2), py + r.range(-ch / 2, ch / 2), 2, 2);
        }
        if (cracks && r.next() < 0.35) {
          g.strokeStyle = 'rgba(0,0,0,0.45)';
          g.lineWidth = 1.2;
          g.beginPath();
          let x = px + r.range(-cw / 3, cw / 3);
          let y = py + r.range(-ch / 3, ch / 3);
          g.moveTo(x, y);
          for (let k = 0; k < 4; k++) {
            x += r.range(-14, 14);
            y += r.range(-14, 14);
            g.lineTo(x, y);
          }
          g.stroke();
        }
        g.restore();
      });
    }
  }
}

export function cobbleTex(): THREE.CanvasTexture {
  return make('cobble', 512, 33, (g, S, r) => stones(g, S, r, 8, 8, [38, 10, 58], '#4c473f', 4, false));
}

export function flagTex(): THREE.CanvasTexture {
  return make('flag', 512, 44, (g, S, r) => {
    stones(g, S, r, 4, 4, [265, 8, 30], '#16131a', 6, true);
    blotches(g, S, r, 30, [20, 60], () => `rgba(40,60,30,${r.range(0.05, 0.15)})`);
  });
}

export function brickTex(): THREE.CanvasTexture {
  return make('brick', 512, 55, (g, S, r) => {
    g.fillStyle = '#1e1b22';
    g.fillRect(0, 0, S, S);
    const rows = 8;
    const cols = 4;
    const bh = S / rows;
    const bw = S / cols;
    for (let j = 0; j < rows; j++) {
      for (let i = -1; i < cols + 1; i++) {
        const x = i * bw + (j % 2) * bw * 0.5 + 3;
        const y = j * bh + 3;
        const l = r.range(22, 34);
        const grd = g.createLinearGradient(x, y, x, y + bh);
        grd.addColorStop(0, hsl(265, 8, l + 6));
        grd.addColorStop(1, hsl(265, 8, l - 4));
        g.fillStyle = grd;
        g.fillRect(x, y, bw - 6, bh - 6);
        for (let k = 0; k < 40; k++) {
          g.fillStyle = hsl(265, 8, l + r.range(-10, 10), 0.3);
          g.fillRect(x + r.range(0, bw - 8), y + r.range(0, bh - 8), 2, 2);
        }
      }
    }
    blotches(g, S, r, 20, [20, 50], () => `rgba(50,70,40,${r.range(0.06, 0.16)})`);
  });
}

export function plasterTex(): THREE.CanvasTexture {
  return make('plaster', 256, 66, (g, S, r) => {
    g.fillStyle = '#eae0c8';
    g.fillRect(0, 0, S, S);
    blotches(g, S, r, 40, [10, 40], () => `rgba(150,120,80,${r.range(0.04, 0.12)})`);
    specks(g, S, r, 4000, () => `rgba(120,100,70,${r.range(0.05, 0.2)})`, 1);
  });
}

export function woodTex(): THREE.CanvasTexture {
  return make('wood', 256, 77, (g, S, r) => {
    const planks = 4;
    const w = S / planks;
    for (let i = 0; i < planks; i++) {
      const l = r.range(28, 40);
      g.fillStyle = hsl(28, 40, l);
      g.fillRect(i * w, 0, w, S);
      for (let k = 0; k < 18; k++) {
        g.strokeStyle = hsl(26, 40, l - r.range(5, 12), 0.5);
        g.lineWidth = r.range(0.6, 1.6);
        const x = i * w + r.range(3, w - 3);
        g.beginPath();
        g.moveTo(x, 0);
        g.bezierCurveTo(x + r.range(-4, 4), S * 0.3, x + r.range(-4, 4), S * 0.7, x, S);
        g.stroke();
      }
      g.fillStyle = 'rgba(0,0,0,0.5)';
      g.fillRect(i * w, 0, 2, S);
    }
  });
}

/** 회색조 기와 — 재질 색이 곱해져 지붕마다 다른 색이 된다 */
export function roofTex(): THREE.CanvasTexture {
  return make('roof', 256, 88, (g, S, r) => {
    // 지붕 색이 곱해지므로 밝은 회색 기반 (어두우면 지붕이 검게 보임)
    g.fillStyle = '#9a9a9a';
    g.fillRect(0, 0, S, S);
    const rows = 8;
    const h = S / rows;
    for (let j = 0; j < rows; j++) {
      const n = 8;
      const w = S / n;
      for (let i = -1; i <= n; i++) {
        const x = i * w + (j % 2) * w * 0.5;
        const y = j * h;
        const l = r.range(185, 235);
        const grd = g.createLinearGradient(x, y, x, y + h);
        grd.addColorStop(0, `rgb(${l},${l},${l})`);
        grd.addColorStop(1, `rgb(${l * 0.7},${l * 0.7},${l * 0.7})`);
        g.fillStyle = grd;
        g.beginPath();
        g.moveTo(x + 1, y);
        g.lineTo(x + w - 1, y);
        g.lineTo(x + w - 1, y + h * 0.7);
        g.quadraticCurveTo(x + w / 2, y + h * 1.15, x + 1, y + h * 0.7);
        g.closePath();
        g.fill();
      }
    }
  });
}

/** 부드러운 원형 그라데이션 (빛 번짐/그림자/거미줄 등) */
export function radialTex(): THREE.CanvasTexture {
  return make('radial', 128, 1, (g, S) => {
    const grd = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
    grd.addColorStop(0, 'rgba(255,255,255,1)');
    grd.addColorStop(0.4, 'rgba(255,255,255,0.45)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, S, S);
  }, false);
}

export function cobwebTex(): THREE.CanvasTexture {
  return make('web', 256, 99, (g, S, r) => {
    g.clearRect(0, 0, S, S);
    g.strokeStyle = 'rgba(230,230,240,0.55)';
    g.lineWidth = 1;
    const spokes = 9;
    for (let i = 0; i < spokes; i++) {
      const a = (i / spokes) * Math.PI * 0.5;
      g.beginPath();
      g.moveTo(0, 0);
      g.lineTo(Math.cos(a) * S, Math.sin(a) * S);
      g.stroke();
    }
    for (let k = 1; k < 9; k++) {
      const rad = (k / 9) * S * r.range(0.95, 1.05);
      g.beginPath();
      for (let i = 0; i <= spokes; i++) {
        const a = (i / spokes) * Math.PI * 0.5;
        const x = Math.cos(a) * rad;
        const y = Math.sin(a) * rad;
        if (i === 0) g.moveTo(x, y);
        else g.quadraticCurveTo(Math.cos(a - 0.08) * rad * 0.94, Math.sin(a - 0.08) * rad * 0.94, x, y);
      }
      g.stroke();
    }
  });
}
