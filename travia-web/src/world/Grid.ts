/** 타일 종류 (지면 색/발소리 결정) */
export const T = { Grass: 0, Dirt: 1, Stone: 2, Floor: 3, Wall: 4, Water: 5 } as const;
export type TileId = (typeof T)[keyof typeof T];

export interface P2 {
  x: number;
  z: number;
}

/** 1유닛 = 1칸. 칸 (cx, cz)의 중심은 월드 (cx+0.5, cz+0.5) */
export class Grid {
  readonly walk: Uint8Array;
  readonly tile: Uint8Array;
  private g: Float32Array;
  private parent: Int32Array;
  private openStamp: Uint32Array;
  private closedStamp: Uint32Array;
  private gen = 1;
  // 이진 힙 (A* open list)
  private heap: Int32Array;
  private heapF: Float32Array;
  private heapSize = 0;

  constructor(
    readonly w: number,
    readonly h: number,
  ) {
    const n = w * h;
    this.walk = new Uint8Array(n).fill(1);
    this.tile = new Uint8Array(n);
    this.g = new Float32Array(n);
    this.parent = new Int32Array(n);
    this.openStamp = new Uint32Array(n);
    this.closedStamp = new Uint32Array(n);
    this.heap = new Int32Array(n * 2);
    this.heapF = new Float32Array(n * 2);
  }

  idx(x: number, z: number): number {
    return z * this.w + x;
  }
  inside(x: number, z: number): boolean {
    return x >= 0 && z >= 0 && x < this.w && z < this.h;
  }
  canWalk(cx: number, cz: number): boolean {
    return this.inside(cx, cz) && this.walk[this.idx(cx, cz)] === 1;
  }
  canWalkWorld(x: number, z: number): boolean {
    return this.canWalk(Math.floor(x), Math.floor(z));
  }
  /** 반지름 r 인 원(정사각 근사)이 서 있을 수 있는지 */
  canStand(x: number, z: number, r: number): boolean {
    return (
      this.canWalkWorld(x - r, z - r) &&
      this.canWalkWorld(x + r, z - r) &&
      this.canWalkWorld(x - r, z + r) &&
      this.canWalkWorld(x + r, z + r)
    );
  }
  tileAtWorld(x: number, z: number): number {
    const cx = Math.floor(x);
    const cz = Math.floor(z);
    return this.inside(cx, cz) ? this.tile[this.idx(cx, cz)] : T.Grass;
  }

  /** 직선 시야(이동 가능) 검사 */
  los(ax: number, az: number, bx: number, bz: number, r = 0.3): boolean {
    const dx = bx - ax;
    const dz = bz - az;
    const d = Math.hypot(dx, dz);
    const steps = Math.max(1, Math.ceil(d / 0.25));
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      if (!this.canStand(ax + dx * t, az + dz * t, r)) return false;
    }
    return true;
  }

  nearestWalkable(cx: number, cz: number, maxR = 6): P2 | null {
    if (this.canWalk(cx, cz)) return { x: cx, z: cz };
    for (let r = 1; r <= maxR; r++) {
      for (let dz = -r; dz <= r; dz++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
          if (this.canWalk(cx + dx, cz + dz)) return { x: cx + dx, z: cz + dz };
        }
      }
    }
    return null;
  }

  private push(i: number, f: number): void {
    let k = this.heapSize++;
    this.heap[k] = i;
    this.heapF[k] = f;
    while (k > 0) {
      const p = (k - 1) >> 1;
      if (this.heapF[p] <= this.heapF[k]) break;
      this.swap(p, k);
      k = p;
    }
  }
  private pop(): number {
    const top = this.heap[0];
    this.heapSize--;
    if (this.heapSize > 0) {
      this.heap[0] = this.heap[this.heapSize];
      this.heapF[0] = this.heapF[this.heapSize];
      let k = 0;
      for (;;) {
        const l = k * 2 + 1;
        const r = l + 1;
        let m = k;
        if (l < this.heapSize && this.heapF[l] < this.heapF[m]) m = l;
        if (r < this.heapSize && this.heapF[r] < this.heapF[m]) m = r;
        if (m === k) break;
        this.swap(m, k);
        k = m;
      }
    }
    return top;
  }
  private swap(a: number, b: number): void {
    const ti = this.heap[a];
    this.heap[a] = this.heap[b];
    this.heap[b] = ti;
    const tf = this.heapF[a];
    this.heapF[a] = this.heapF[b];
    this.heapF[b] = tf;
  }

  /**
   * A* (8방향, 모서리 끼기 금지) + 시야 기반 경로 단순화.
   * 반환: 출발점을 제외한 월드 좌표 웨이포인트 목록. 도달 불가면 null.
   */
  findPath(sx: number, sz: number, tx: number, tz: number, maxIter = 7000): P2[] | null {
    let s = this.nearestWalkable(Math.floor(sx), Math.floor(sz), 2);
    const t = this.nearestWalkable(Math.floor(tx), Math.floor(tz), 5);
    if (!s || !t) return null;
    const exactTarget = this.canWalkWorld(tx, tz);
    if (s.x === t.x && s.z === t.z) return [exactTarget ? { x: tx, z: tz } : { x: t.x + 0.5, z: t.z + 0.5 }];

    this.gen++;
    const gen = this.gen;
    this.heapSize = 0;
    const si = this.idx(s.x, s.z);
    const ti = this.idx(t.x, t.z);
    this.g[si] = 0;
    this.parent[si] = -1;
    this.openStamp[si] = gen;
    const hfn = (x: number, z: number): number => {
      const dx = Math.abs(x - t.x);
      const dz = Math.abs(z - t.z);
      return dx + dz + (Math.SQRT2 - 2) * Math.min(dx, dz);
    };
    this.push(si, hfn(s.x, s.z));
    let found = false;
    let iter = 0;
    while (this.heapSize > 0 && iter++ < maxIter) {
      const cur = this.pop();
      if (this.closedStamp[cur] === gen) continue;
      this.closedStamp[cur] = gen;
      if (cur === ti) {
        found = true;
        break;
      }
      const cx = cur % this.w;
      const cz = (cur / this.w) | 0;
      for (let dz = -1; dz <= 1; dz++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dz === 0) continue;
          const nx = cx + dx;
          const nz = cz + dz;
          if (!this.canWalk(nx, nz)) continue;
          if (dx !== 0 && dz !== 0 && (!this.canWalk(cx + dx, cz) || !this.canWalk(cx, cz + dz))) continue;
          const ni = this.idx(nx, nz);
          if (this.closedStamp[ni] === gen) continue;
          const ng = this.g[cur] + (dx !== 0 && dz !== 0 ? Math.SQRT2 : 1);
          if (this.openStamp[ni] !== gen || ng < this.g[ni]) {
            this.openStamp[ni] = gen;
            this.g[ni] = ng;
            this.parent[ni] = cur;
            this.push(ni, ng + hfn(nx, nz));
          }
        }
      }
    }
    if (!found) return null;

    const cells: P2[] = [];
    for (let c = ti; c !== -1; c = this.parent[c]) {
      cells.push({ x: (c % this.w) + 0.5, z: ((c / this.w) | 0) + 0.5 });
    }
    cells.reverse();
    if (exactTarget) cells[cells.length - 1] = { x: tx, z: tz };
    // 시야가 닿는 가장 먼 점으로 건너뛰며 지그재그 제거
    const pts: P2[] = [{ x: sx, z: sz }, ...cells.slice(1)];
    const out: P2[] = [];
    let i = 0;
    while (i < pts.length - 1) {
      let j = pts.length - 1;
      while (j > i + 1 && !this.los(pts[i].x, pts[i].z, pts[j].x, pts[j].z)) j--;
      out.push(pts[j]);
      i = j;
    }
    return out;
  }

  /** 시작 칸에서 닿지 않는 고립된 빈 칸을 막는다 (클릭/스폰이 갇히지 않도록) */
  sealUnreachable(sx: number, sz: number): void {
    const n = this.w * this.h;
    const seen = new Uint8Array(n);
    const stack: number[] = [this.idx(sx, sz)];
    seen[stack[0]] = 1;
    while (stack.length) {
      const c = stack.pop()!;
      const cx = c % this.w;
      const cz = (c / this.w) | 0;
      const nb = [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ];
      for (const [dx, dz] of nb) {
        const nx = cx + dx;
        const nz = cz + dz;
        if (!this.canWalk(nx, nz)) continue;
        const ni = this.idx(nx, nz);
        if (seen[ni]) continue;
        seen[ni] = 1;
        stack.push(ni);
      }
    }
    for (let i = 0; i < n; i++) if (this.walk[i] === 1 && !seen[i]) this.walk[i] = 0;
  }
}
