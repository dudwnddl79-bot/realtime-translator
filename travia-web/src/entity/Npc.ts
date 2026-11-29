import { Entity } from './Entity';
import { buildModel } from './models';
import type { Grid } from '../world/Grid';

export class Npc extends Entity {
  constructor(
    readonly kind: 'merchant' | 'healer',
    readonly name: string,
    x: number,
    z: number,
  ) {
    super(buildModel(kind), 0.35);
    this.pos.set(x, 0, z);
    this.facing = this.targetFacing = Math.PI / 4;
    this.hoverRim.setRGB(0.9, 0.75, 0.3);
  }

  update(dt: number, realDt: number, grid: Grid): void {
    if (this.baseUpdate(dt, realDt, grid)) return;
    this.anim.moving = false;
    this.animateRig();
  }
}
