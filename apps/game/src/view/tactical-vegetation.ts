import type { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { Scene } from '@babylonjs/core/scene';
import type { Point } from '@crownmere/simulation';
import { Surface, type BoardBounds } from './geometry';
import { drawGroundPlant, type GroundPlant } from './tactical-plant-models';
import { planTacticalPlants } from './tactical-plant-placement';

type Patch = { x: number; y: number; plants: GroundPlant[]; mesh?: Mesh };
const patchSize = 16;
const margin = 1.5;
const detailEnter = 13;
const detailExit = 11;
const patchesPerFrame = 2;

export function tacticalVegetation(scene: Scene, material: StandardMaterial, bounds: BoardBounds,
  excluded?: (point: Point) => boolean, elevation?: (point: Point) => number) {
  const { cover, detail } = planTacticalPlants(bounds, excluded, elevation);
  if (!cover.length && !detail.length) return;

  function meshPlants(name: string, plants: readonly GroundPlant[]) {
    // Chunks are assigned by the root of each plant, so stems are not clipped at tile boundaries.
    const surface = new Surface(undefined, elevation);
    for (const plant of plants) drawGroundPlant(surface, plant);
    const mesh = surface.mesh(name, scene, material);
    mesh.freezeWorldMatrix();
    return mesh;
  }
  if (cover.length) meshPlants('Tactical grass and shrubs', cover);

  const grid = new Map<string, Patch>();
  for (const plant of detail) {
    const x = Math.floor(plant.point[0] / patchSize) * patchSize;
    const y = Math.floor(plant.point[1] / patchSize) * patchSize;
    const key = `${x}/${y}`;
    const patch = grid.get(key);
    if (patch) patch.plants.push(plant);
    else grid.set(key, { x, y, plants: [plant] });
  }
  const patches = [...grid.values()];
  let visibleDetail = false;
  let pending: Patch[] = [];

  return {
    setView(view: BoardBounds, pixelsPerStep: number) {
      if (pixelsPerStep < (visibleDetail ? detailExit : detailEnter)) {
        if (visibleDetail) for (const patch of patches) patch.mesh?.setEnabled(false);
        visibleDetail = false;
        pending = [];
        return;
      }

      visibleDetail = true;
      pending = [];
      for (const patch of patches) {
        const shown = patch.x <= view.maxX + margin && patch.y <= view.maxY + margin
          && patch.x + patchSize >= view.minX - margin && patch.y + patchSize >= view.minY - margin;
        if (patch.mesh) patch.mesh.setEnabled(shown);
        else if (shown) pending.push(patch);
      }
      const x = (view.minX + view.maxX - patchSize) / 2;
      const y = (view.minY + view.maxY - patchSize) / 2;
      const distanceFromCenter = (patch: Patch) => (patch.x - x) ** 2 + (patch.y - y) ** 2;
      pending.sort((a, b) => distanceFromCenter(a) - distanceFromCenter(b));
    },
    prepareFrame() {
      for (const patch of pending.splice(0, patchesPerFrame)) {
        patch.mesh = meshPlants('Tactical wildflowers and fine grass', patch.plants);
      }
      return pending.length > 0;
    },
  };
}
