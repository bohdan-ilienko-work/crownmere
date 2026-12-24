import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { Point } from '@crownmere/simulation';
import type { BoardMarker } from './actor-markers';
import type { FormationMotion } from './formation-motion';
import type { ClimbPath, WallFooting } from './wall-troops';

export interface Actor {
  marker: BoardMarker;
  point: Point;
  displayPoint?: Point;
  displayElevation?: number;
  badge: Mesh;
  model?: Mesh;
  distantModel?: Mesh;
  nearModel?: Mesh;
  shootingModel?: Mesh;
  ladderBatch?: { mesh: Mesh; groundMesh?: Mesh; climbers: Float32Array; ground: Float32Array;
    approach?: Float32Array; joining: number };
  rejoinAfterLadder?: boolean;
  visibleCount?: number;
  shot?: { target: Point; age: number };
  yieldLane?: { point: Point; across: Point; strength: number };
  wake?: Mesh;
  wakeStrength?: number;
  matrices?: Float32Array;
  gait?: Float32Array;
  motion?: FormationMotion;
  slots?: Uint16Array;
  assignedRanks?: FormationRanks;
  wasInPassage?: boolean;
  rankHeading?: number;
  reformNearWall?: boolean;
  wallShift?: Point;
  lastPose?: readonly (number | boolean)[];
  travel?: { points: readonly Point[]; offset: readonly number[]; total: number; elapsed: number; duration: number; startedAt?: number };
  capacity: number;
  soldiers?: readonly SoldierVariation[];
  groundRanks?: FormationRanks;
  previousRanks?: FormationRanks;
  rankBlend: number;
  passageRanks?: Map<number, FormationRanks>;
  passageId?: string;
  wallRanks?: FormationRanks;
  deckRanks?: FormationRanks;
  post?: WallFooting;
  climb?: ClimbPath;
  visualClimb?: number;
  heading: number;
  phase: number;
  spacing: number;
  contact?: GroundContact;
  visualKey: string;
}

export interface SoldierVariation {
  lateral: number;
  inward: number;
  phase: number;
  cadence: number;
}

export interface GroundContact {
  x: number;
  y: number;
  gap: number;
  blend: number;
}

export interface ContactFront extends GroundContact {
  edge: number;
  shift: number;
  halfWidth: number;
  activeDepth: number;
}

export interface FormationRanks {
  offsets: readonly Point[];
  extents: readonly Point[];
  scale: number;
}

export interface VisibleFormation {
  ranks: FormationRanks;
  count: number;
  width: number;
  depth: number;
  figureWidth: number;
  figureDepth: number;
  compression: number;
  point: Point;
  elevation: number;
  cos: number;
  sin: number;
  passage?: { ranks: FormationRanks; amount: number; heading: number; shift: Point };
}

export interface FormationPassage {
  id: string;
  center: Point;
  tangent: Point;
  normal: Point;
  halfWidth: number;
  halfRun?: number;
  strength: number;
}
