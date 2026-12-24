import type { Material } from '@babylonjs/core/Materials/material';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { Scene } from '@babylonjs/core/scene';
import { createUnitModel } from './actor-models';
import type { Actor } from './actor-state';
import { infantryGaitAttribute, infantryLegAttribute } from './infantry-gait';

export function bindFigureInstances(actor: Actor, mesh: Mesh, matrices = actor.matrices) {
  if (!matrices) return;
  mesh.thinInstanceSetBuffer('matrix', matrices, 16, false);
  if (mesh.isVerticesDataPresent(infantryLegAttribute)) {
    actor.gait ??= new Float32Array(actor.capacity * 2);
    mesh.thinInstanceSetBuffer(infantryGaitAttribute, actor.gait, 2, false);
  }
}

export function updateDetail(scene: Scene, models: Material, actor: Actor, pixels: number, drawBow: boolean) {
  if (!actor.model || !actor.matrices) return;
  const isNear = actor.model === actor.nearModel;
  const dense = actor.capacity >= 40;
  const near = isNear ? pixels >= (dense ? 25 : 21) : pixels > (dense ? 33 : 27);
  const slot = drawBow ? 'shootingModel' : near ? 'nearModel' : 'distantModel';
  if (!actor[slot]) {
    actor[slot] = createUnitModel(actor.marker, scene, models, near, drawBow);
    bindFigureInstances(actor, actor[slot]);
  }
  if (actor.model === actor[slot]) return;
  actor.model.setEnabled(false);
  actor.model = actor[slot];
  actor.lastPose = undefined;
}

export function updateLadderBatch(scene: Scene, models: Material, actor: Actor, mesh: Mesh, onLadder: boolean) {
  if (actor.ladderBatch?.groundMesh && (actor.ladderBatch.groundMesh !== mesh || !onLadder)) {
    bindFigureInstances(actor, actor.ladderBatch.groundMesh);
    actor.ladderBatch.groundMesh = undefined;
  }
  if (!onLadder) {
    actor.ladderBatch?.mesh.setEnabled(false);
    if (actor.ladderBatch) actor.ladderBatch.approach = undefined;
    return;
  }
  if (!actor.ladderBatch) {
    const climbers = new Float32Array(actor.capacity * 16);
    const ladder = createUnitModel(actor.marker, scene, models, true, false, true);
    bindFigureInstances(actor, ladder, climbers);
    actor.ladderBatch = { mesh: ladder, climbers, ground: new Float32Array(climbers.length), joining: 1 };
  }
  if (!actor.ladderBatch.groundMesh) {
    bindFigureInstances(actor, mesh, actor.ladderBatch.ground);
    actor.ladderBatch.groundMesh = mesh;
  }
  return actor.ladderBatch;
}
