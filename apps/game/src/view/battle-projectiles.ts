import '@babylonjs/core/Meshes/thinInstanceMesh';
import type { Material } from '@babylonjs/core/Materials/material';
import { Matrix, Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { Scene } from '@babylonjs/core/scene';
import { BATTLE_TICK_MS, tacticalToWorld, type BattleEvent, type BattleWindow, type Point } from '@crownmere/simulation';
import { offset, rng, Surface } from './geometry';

type Shot = Extract<BattleEvent, { type: 'artillery-shot' | 'ranged-shot' }>;
type Anchor = readonly [x: number, y: number, height: number];
type Projectile = 'arrow' | 'bolt' | 'stone';
export type ProjectileLog = { tick: number; logs: readonly BattleEvent[] };
type Flight = {
  kind: Projectile; from: Anchor; to: Anchor; arc: number;
  duration: number; elapsed: number; size: number;
  firedAt?: number; impactTick?: number;
};
const maxFlights = 240;
const dustSeconds = .36;

class ProjectileBatch {
  private readonly matrices = new Float32Array(maxFlights * 16);
  private count = 0;

  constructor(private readonly mesh: Mesh) {
    mesh.isPickable = false;
    mesh.alwaysSelectAsActiveMesh = true;
    mesh.doNotSyncBoundingInfo = true;
    mesh.thinInstanceSetBuffer('matrix', this.matrices, 16, false);
    mesh.setEnabled(false);
  }

  add(matrix: Matrix) {
    matrix.copyToArray(this.matrices, this.count++ * 16);
  }

  finish() {
    this.mesh.setEnabled(this.count > 0);
    if (this.count) {
      this.mesh.thinInstanceCount = this.count;
      this.mesh.thinInstanceBufferUpdated('matrix');
    }
    this.count = 0;
  }
}

export class BattleProjectiles {
  private readonly flights: Flight[] = [];
  private batches?: Record<Projectile | 'dust', ProjectileBatch>;
  private tick?: number;
  private readonly rotation = new Quaternion();
  private readonly matrix = new Matrix();
  private readonly size = new Vector3();
  private readonly position = new Vector3();

  constructor(private readonly scene: Scene, private readonly material: Material, private readonly field: BattleWindow) {}

  set(log: ProjectileLog | undefined, canSee: (id: string) => boolean, fire: (id: string, to: Point) => Anchor[]) {
    if (!log || this.tick === undefined || log.tick < this.tick) {
      this.flights.length = 0;
      this.finish();
      this.tick = log?.tick;
      return;
    }
    if (log.tick === this.tick) return;
    const shots: Shot[] = [];
    for (let i = log.logs.length - 1; i >= 0; i--) {
      const event = log.logs[i];
      if (event.tick <= this.tick) break;
      if ((event.type === 'artillery-shot' || event.type === 'ranged-shot') && canSee(event.unitId)) shots.push(event);
    }
    this.tick = log.tick;
    for (const shot of shots.reverse()) this.launch(shot, fire);
    if (this.flights.length > maxFlights) this.flights.splice(0, this.flights.length - maxFlights);
  }

  frame(delta: number) {
    const batches = this.batches;
    if (!batches) return false;
    for (let i = this.flights.length - 1; i >= 0; i--) {
      const flight = this.flights[i];
      const { from, to, duration, arc, size, kind, firedAt, impactTick } = flight;
      if (firedAt !== undefined && impactTick !== undefined && this.tick !== undefined) {
        const tickSeconds = BATTLE_TICK_MS / 1000;
        const elapsed = (this.tick - firedAt) * tickSeconds;
        // Keep the stone short of contact until the simulation resolves its hit.
        flight.elapsed = this.tick >= impactTick ? elapsed
          : Math.min(Math.max(elapsed, flight.elapsed + delta), elapsed + tickSeconds * 0.99);
      } else flight.elapsed += delta;
      if (flight.elapsed < 0) continue;
      const progress = flight.elapsed / duration;
      const dx = to[0] - from[0], dy = to[1] - from[1], dz = to[2] - from[2];
      if (progress < 1) {
        this.position.set(from[0] + dx * progress, from[2] + dz * progress + 4 * arc * progress * (1 - progress),
          -from[1] - dy * progress);
        this.size.setAll(size);
        if (kind === 'stone') {
          Quaternion.RotationYawPitchRollToRef(progress * 13, progress * 7, progress * 9, this.rotation);
        } else {
          const pitch = -Math.atan2(dz + 4 * arc * (1 - 2 * progress), Math.hypot(dx, dy));
          Quaternion.RotationYawPitchRollToRef(Math.atan2(dx, -dy), pitch, 0, this.rotation);
        }
        Matrix.ComposeToRef(this.size, this.rotation, this.position, this.matrix);
        batches[kind].add(this.matrix);
      } else {
        const impact = (flight.elapsed - duration) / dustSeconds;
        if (kind !== 'stone' || impact >= 1) {
          this.flights.splice(i, 1);
          continue;
        }
        this.position.set(to[0], to[2] + impact * .6, -to[1]);
        this.size.set(.33 + impact * 1.35, (1 - impact) * .9, .33 + impact * 1.35);
        Quaternion.RotationYawPitchRollToRef(Math.atan2(dx, -dy), 0, 0, this.rotation);
        Matrix.ComposeToRef(this.size, this.rotation, this.position, this.matrix);
        batches.dust.add(this.matrix);
      }
    }
    this.finish();
    return this.flights.length > 0;
  }

  private launch(shot: Shot, fire: (id: string, to: Point) => Anchor[]) {
    this.batches ??= this.createBatches();
    const from = tacticalToWorld(shot.from, this.field);
    const to = tacticalToWorld(shot.to, this.field);
    const aim = fire(shot.unitId, to);
    const start: Anchor = [...from, shot.fromElevation];
    const end: Anchor = [...to, shot.toElevation];
    const length = Math.hypot(shot.to[0] - shot.from[0], shot.to[1] - shot.from[1]);
    if (shot.type === 'artillery-shot') {
      const duration = shot.impactTick === undefined ? Math.max(.4, Math.min(1.16, length * .0095))
        : (shot.impactTick - shot.tick) * BATTLE_TICK_MS / 1000;
      this.flights.push({ kind: 'stone', from: start, to: end, arc: shot.arcHeight,
        size: shot.kind === 'TREB' ? .64 : .43, duration, elapsed: 0, firedAt: shot.tick, impactTick: shot.impactTick });
      return;
    }
    const bolt = shot.projectile === 'bolt';
    const count = bolt ? 1 : Math.max(2, Math.min(10, Math.ceil(aim.length / 4)));
    const random = rng(shot.tick ^ Math.round(shot.from[0] * 273));
    for (let i = 0; i < count; i++) {
      const origin = bolt || !aim.length ? start : aim[Math.min(aim.length - 1, Math.floor((i + random()) * aim.length / count))];
      const spread = bolt ? 0 : .65 + length * .017;
      const target: Anchor = [end[0] + (random() - .5) * spread, end[1] + (random() - .5) * spread, end[2]];
      this.flights.push({ kind: shot.projectile, from: origin, to: target, arc: bolt ? .22 : .8 + length * .037,
        size: bolt ? 1.2 : .91 + random() * .23, duration: Math.max(.22, Math.min(.95, length * (bolt ? .007 : .013))),
        elapsed: -i * .018 });
    }
  }

  private createBatches() {
    const shaft = (bolt: boolean) => {
      const surface = new Surface();
      const length = bolt ? 1.76 : 1.16, width = bolt ? .11 : .062;
      surface.box([0, .22], width, length + .43, -width * .49, width * .49, '#937246');
      surface.triangle([-.13, -.67, 0], [.13, -.67, 0], [0, -.99, 0], '#FFF0BA');
      surface.triangle([0, -.67, -.13], [0, -.67, .13], [0, -.99, 0], '#EBE7C3');
      surface.triangle([-.13, .52, .03], [.13, .52, .03], [0, length * .55 + .37, .03], '#DDD294');
      return surface;
    };
    const stone = new Surface();
    stone.tower([0, 0], -.41, -.07, .56, .94, '#777363', 7);
    stone.tower([.06, -.06], -.07, .56, .91, .21, '#D7C6A0', 7);
    const dust = new Surface();
    const random = rng(414);
    for (let i = 0; i < 12; i++) {
      const position = offset([0, 0], random() * .88, 0, random() * 2 * Math.PI);
      const height = .13 + random() * .55;
      dust.tower(position, height * .48, height, .16 + random() * .28, .10, i % 2 ? '#C3AB82' : '#E5CFAA', 5);
    }
    return {
      arrow: new ProjectileBatch(shaft(false).mesh('Arrow flight', this.scene, this.material)),
      bolt: new ProjectileBatch(shaft(true).mesh('Ballista bolt flight', this.scene, this.material)),
      stone: new ProjectileBatch(stone.mesh('Stone flight', this.scene, this.material)),
      dust: new ProjectileBatch(dust.mesh('Stone impact dust', this.scene, this.material)),
    };
  }

  private finish() {
    if (this.batches) for (const batch of Object.values(this.batches)) batch.finish();
  }
}
