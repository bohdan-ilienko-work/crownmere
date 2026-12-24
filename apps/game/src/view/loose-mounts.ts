import type { Material } from '@babylonjs/core/Materials/material';
import { Matrix, Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import '@babylonjs/core/Meshes/thinInstanceMesh';
import type { Scene } from '@babylonjs/core/scene';
import { landCost, type Point } from '@crownmere/simulation';
import type { BoardMarker } from './actors';
import { drawLooseMount } from './figurines';
import { offset, rng, Surface } from './geometry';
import type { GroundWallCollision } from './wall-collision';

type Anchor = readonly [x: number, y: number, height: number];

interface Animal {
  anchor: Anchor;
  scale: number;
  yaw: number;
  roll?: number;
}

interface MountGroup {
  key: string;
  faction: number;
  capacity: number;
  animals: Animal[];
  anchors: Anchor[];
}

interface MountBatch {
  mesh: Mesh;
  buffer: Float32Array;
  liveCount: number;
}

const spiralAngle = Math.PI * (3 - Math.sqrt(5));

export class LooseMounts {
  private groups = new Map<string, MountGroup>();
  private readonly batches = new Map<number, MountBatch>();
  private readonly position = new Vector3();
  private readonly scale = new Vector3();
  private readonly rotation = new Quaternion();
  private readonly matrix = new Matrix();

  constructor(private readonly scene: Scene, private readonly material: Material,
    private readonly groundHeight: (point: Point) => number, private readonly walls: GroundWallCollision) {}

  anchors(id: string) {
    return this.groups.get(id)?.anchors;
  }

  addContactShadows(add: (matrices: Float32Array, count: number, radius: number) => void) {
    for (const { mesh, buffer, liveCount } of this.batches.values()) {
      if (mesh.isEnabled() && liveCount) add(buffer, liveCount, .56);
    }
  }

  set(markers: readonly BoardMarker[]) {
    if (!markers.length && !this.groups.size) return;
    const groups = new Map<string, MountGroup>();
    let unchanged = markers.length === this.groups.size;
    for (const marker of markers) {
      const count = marker.count ?? marker.figures ?? 0;
      const fallen = marker.fallenMounts ?? 0;
      if (count + fallen < 1) continue;
      const { id, point, heading = 0 } = marker;
      const faction = marker.faction ?? 0;
      const previous = this.groups.get(id);
      const capacity = Math.max(count + fallen, marker.figures ?? 0, previous?.capacity ?? 0);
      const key = `${point[0]}/${point[1]}/${heading}/${faction}/${count}/${fallen}/${capacity}`;
      if (previous?.key === key) {
        groups.set(id, previous);
        continue;
      }
      unchanged = false;
      const animals = this.placements(marker, count, fallen, capacity, heading);
      groups.set(id, { key, faction, capacity, animals, anchors: animals.slice(0, count).map(({ anchor, scale }) =>
        [anchor[0], anchor[1], anchor[2] + scale * .49]) });
    }
    if (unchanged && groups.size === this.groups.size) return;
    this.groups = groups;
    const byFaction = new Map<number, Animal[]>();
    for (const { faction, animals } of groups.values()) {
      const batch = byFaction.get(faction);
      if (batch) batch.push(...animals);
      else byFaction.set(faction, [...animals]);
    }
    for (const [faction, batch] of this.batches) {
      if (!byFaction.has(faction)) batch.mesh.setEnabled(false);
    }
    for (const [faction, animals] of byFaction) this.write(faction, animals);
  }

  private placements(marker: BoardMarker, count: number, fallen: number, capacity: number, heading: number): Animal[] {
    let seed = 2166136261;
    for (const letter of marker.id) seed = Math.imul(seed ^ letter.charCodeAt(0), 16777619);
    const random = rng(seed);
    const spread = 1.35;
    const anchor = marker.point;
    const phase = random() * Math.PI * 2;
    const clamp = this.walls.nearby(anchor, Math.sqrt(capacity) * spread + 1);
    const animals: Animal[] = [];
    for (let index = 0; index < capacity; index += 1) {
      const angle = phase + index * spiralAngle + (random() - .5) * .17;
      const scale = .87 + random() * .11;
      const yaw = heading + (random() - .5) * 1.08;
      const lost = index >= capacity - fallen;
      if (index >= count && !lost) continue;
      const radius = Math.sqrt(index) * spread;
      const lateral = Math.cos(angle) * radius;
      const inward = Math.sin(angle) * radius;
      const target = offset(anchor, lateral, inward, heading);
      const clamped = clamp?.(target, .56) ?? target;
      const footprint = Number.isFinite(landCost(clamped)) ? clamped : anchor;
      animals.push({ anchor: [footprint[0], footprint[1], this.groundHeight(footprint)], scale, yaw,
        roll: lost ? (index % 2 ? -1.42 : 1.42) : undefined });
    }
    return animals;
  }

  private write(faction: number, animals: Animal[]) {
    let batch = this.batches.get(faction);
    if (!batch) {
      const surface = new Surface();
      drawLooseMount(surface, faction);
      const mesh = surface.mesh(`Loose mounts · ${faction}`, this.scene, this.material);
      mesh.doNotSyncBoundingInfo = true;
      batch = { mesh, buffer: new Float32Array(0), liveCount: 0 };
      this.batches.set(faction, batch);
    }
    const { mesh } = batch;
    animals.sort((a, b) => Number(a.roll !== undefined) - Number(b.roll !== undefined));
    const firstFallen = animals.findIndex(({ roll }) => roll !== undefined);
    batch.liveCount = firstFallen === -1 ? animals.length : firstFallen;
    const resize = batch.buffer.length < animals.length * 16;
    if (resize) batch.buffer = new Float32Array(Math.max(8, 2 ** Math.ceil(Math.log2(animals.length))) * 16);
    for (const [index, { anchor: [x, y, height], yaw, scale, roll }] of animals.entries()) {
      this.position.set(x, height + (roll === undefined ? 0 : .64 * scale), -y);
      this.scale.setAll(scale);
      Quaternion.RotationYawPitchRollToRef(yaw, 0, roll ?? 0, this.rotation);
      Matrix.ComposeToRef(this.scale, this.rotation, this.position, this.matrix);
      this.matrix.copyToArray(batch.buffer, index * 16);
    }
    if (resize) mesh.thinInstanceSetBuffer('matrix', batch.buffer, 16, false);
    mesh.thinInstanceCount = animals.length;
    if (!resize) mesh.thinInstanceBufferUpdated('matrix');
    mesh.thinInstanceRefreshBoundingInfo();
    mesh.setEnabled(true);
  }
}
