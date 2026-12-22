import { Matrix, Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import '@babylonjs/core/Meshes/thinInstanceMesh';
import type { Scene } from '@babylonjs/core/scene';
import { tacticalToWorld, type BattleFallenBatch, type BattleSide, type BattleWindow, type Point } from '@crownmere/simulation';
import { drawTrooper } from './figurines';
import { offset, rng, Surface } from './geometry';

export interface BoardFallenFigures {
  batches?: readonly BattleFallenBatch[];
  attacker: number | null;
  defender: number | null;
}

type FigurePose = { point: Point; height: number; yaw: number; scale: number };
type SampleFigure = (id: string, index: number) => FigurePose | undefined;

interface Body extends FigurePose {
  faction: number;
  age: number;
  turn: number;
  back: boolean;
  airborne: number;
}

interface BodyInstances {
  mesh: Mesh;
  buffer: Float32Array;
  bodies: Body[];
}

const FALL_SECONDS = 0.47;

export class FallenFigures {
  private batches?: readonly BattleFallenBatch[];
  private seenBattle = false;
  private dirty = false;
  private animating = false;
  private bodies = new Map<string, Body>();
  private readonly models = new Map<number, BodyInstances>();
  private readonly position = new Vector3();
  private readonly rotation = new Quaternion();
  private readonly scale = new Vector3();
  private readonly matrix = new Matrix();

  constructor(private readonly scene: Scene, private readonly material: StandardMaterial, private readonly field: BattleWindow,
    private readonly groundHeight: (point: Point) => number) {}

  set(data: BoardFallenFigures | undefined, sample: SampleFigure) {
    const observed = this.seenBattle;
    this.seenBattle = !!data;
    if (this.batches === data?.batches) return;
    this.batches = data?.batches;
    const next = new Map<string, Body>();
    for (const batch of this.batches ?? []) {
      const { unitId, tick, first, count } = batch;
      for (let index = first; index < first + count; index += 1) {
        const key = `${tick}/${unitId}/${index}`;
        const body = this.bodies.get(key) ?? this.makeBody(batch, index, data, observed ? sample(unitId, index) : undefined, observed);
        next.set(key, body);
      }
    }
    this.bodies = next;
    for (const model of this.models.values()) model.bodies = [];
    for (const body of next.values()) this.group(body.faction).bodies.push(body);
    this.dirty = true;
  }

  private makeBody(batch: BattleFallenBatch, index: number, data: BoardFallenFigures | undefined, pose: FigurePose | undefined,
    animate: boolean): Body {
    let seed = Math.imul(batch.tick, 16777619) + index;
    for (const letter of batch.unitId) seed = Math.imul(seed ^ letter.charCodeAt(0), 16777619);
    const random = rng(seed);
    const yaw = pose?.yaw ?? Math.atan2(batch.facing[0], -batch.facing[1]);
    const center = tacticalToWorld(batch.position, this.field);
    const spread = batch.wallHeight > 0.5 ? 1 : Math.max(0.65, Math.sqrt(batch.capacity) * 0.46);
    const point = pose?.point ?? offset(center, (random() - 0.5) * spread, (random() - 0.5) * spread, yaw);
    const ground = this.groundHeight(point);
    const height = pose ? Math.max(ground, pose.height - 0.16) : ground + batch.wallHeight;
    const side: BattleSide = batch.side;
    return { point, height, yaw, scale: pose?.scale ?? (batch.capacity >= 40 ? batch.mounted ? 0.62 : 0.85 : 1),
      faction: batch.faction ?? data?.[side] ?? 0, age: animate ? 0 : FALL_SECONDS,
      turn: (random() - 0.5) * 1.65, back: random() > 0.46, airborne: batch.mounted && animate ? 0.58 : 0 };
  }

  private group(faction: number): BodyInstances {
    let model = this.models.get(faction);
    if (!model) {
      const surface = new Surface();
      drawTrooper(surface, { faction, detailed: false, fallen: true });
      const mesh = surface.mesh(`Fallen combatants · ${faction}`, this.scene, this.material);
      mesh.doNotSyncBoundingInfo = true;
      model = { mesh, bodies: [], buffer: new Float32Array(0) };
      this.models.set(faction, model);
    }
    return model;
  }

  frame(delta: number, paused: boolean): boolean {
    if (!this.dirty && !this.animating) return false;
    this.dirty = false;
    let animating = false;
    for (const { mesh, bodies } of this.models.values()) mesh.setEnabled(bodies.length > 0);
    for (const model of this.models.values()) {
      const { mesh, bodies } = model;
      if (!bodies.length) continue;
      const resize = model.buffer.length < bodies.length * 16;
      if (resize) model.buffer = new Float32Array(Math.max(8, 2 ** Math.ceil(Math.log2(bodies.length))) * 16);
      for (const [index, body] of bodies.entries()) {
        body.age = paused ? FALL_SECONDS : Math.min(FALL_SECONDS, body.age + delta);
        const t = body.age / FALL_SECONDS;
        animating ||= t < 1;
        const fall = t * t * (3 - 2 * t);
        const [x, y] = offset(body.point, body.turn * 0.12 * fall, (body.back ? 0.22 : -0.22) * fall, body.yaw);
        const floor = Math.max(body.height, this.groundHeight([x, y]));
        this.scale.setAll(body.scale);
        this.position.set(x, floor + body.scale * (0.075 + fall * 0.26) + body.airborne * (1 - fall), -y);
        Quaternion.RotationYawPitchRollToRef(body.yaw + body.turn * fall, (body.back ? -1 : 1) * 1.55 * fall,
          body.turn * (0.1 + 0.2 * fall), this.rotation);
        Matrix.ComposeToRef(this.scale, this.rotation, this.position, this.matrix);
        this.matrix.copyToArray(model.buffer, index * 16);
      }
      if (resize) mesh.thinInstanceSetBuffer('matrix', model.buffer, 16, false);
      mesh.thinInstanceCount = bodies.length;
      if (!resize) mesh.thinInstanceBufferUpdated('matrix');
      mesh.thinInstanceRefreshBoundingInfo();
    }
    this.animating = animating;
    return animating;
  }
}
