import { battleUnitCombatKind, type Point } from '@crownmere/simulation';
import { offset } from './geometry';

export interface BoardMarker {
  id: string;
  point: Point;
  label?: string;
  tooltip?: string;
  /** A displaced tactical label could point to a different side of a wall. */
  labelAnchor?: 'above' | 'center';
  color: string;
  kind: 'city' | 'army' | 'unit' | 'gate' | 'fleet' | 'landmark' | 'agent' | 'structure' | 'battle-monument' | 'mount';
  monumentAtSea?: boolean;
  parentUnitId?: string;
  faction?: number | null;
  imperial?: boolean;
  intel?: 'unknown' | 'remembered';
  prominent?: boolean;
  annotation?: true;
  sign?: string;
  radius?: number;
  side?: 'friendly' | 'enemy';
  selected?: boolean;
  selectionEligible?: boolean;
  strength?: number;
  count?: number;
  previousPoint?: Point;
  movementPath?: readonly Point[];
  observedMarchMs?: number;
  unitType?: string;
  formation?: 'line' | 'column' | 'wedge';
  spacing?: 'close' | 'loose';
  pace?: 'walk' | 'run';
  dismounted?: boolean;
  closeCombat?: boolean;
  meleeTargetId?: string;
  figures?: number;
  groupFigures?: number;
  fallenMounts?: number;
  commander?: boolean;
  routed?: boolean;
  heading?: number;
  moving?: boolean;
  battleTick?: number;
  snapMotion?: boolean;
  yieldingTo?: string;
  gateId?: string;
  elevation?: number;
  wallHeading?: number;
  wallStationId?: string;
  wallWalk?: { wallId: string; joiningWallId?: string };
  climbing?: boolean;
  climbingProgress?: number;
  climbingDirection?: 'up' | 'down' | 'assault';
  climbingEntryId?: string;
  climbingContested?: boolean;
  climbingContestedBy?: string;
  climbingRepelled?: boolean;
  structure?: 'stakes' | 'earthwork' | 'ladder';
  ladder?: { top: Point; exit: Point; height: number; progress: number };
  structureWidth?: number;
  structureDepth?: number;
}

export function mounted(kind: string | undefined): kind is 'R' | 'RS' | 'RB' | 'RW' {
  return kind === 'R' || kind === 'RS' || kind === 'RB' || kind === 'RW';
}

export function figureKind({ unitType, dismounted }: BoardMarker): string | undefined {
  return dismounted && mounted(unitType) ? battleUnitCombatKind({ kind: unitType, dismounted }) : unitType;
}

export function glyphKey(marker: BoardMarker) {
  if (marker.kind === 'structure') return `${marker.kind}/${marker.structure}/${marker.structureWidth}/${marker.structureDepth}`;
  if (marker.kind === 'battle-monument') return `${marker.kind}/${marker.color}/${marker.selected}/${marker.monumentAtSea}`;
  return `${marker.kind}/${marker.color}/${marker.side}/${marker.selected}/${marker.count === 1}/${marker.commander}/${marker.routed}/${atWall(marker)}/${!!marker.climbing}`;
}

export function atWall(marker: BoardMarker) {
  return marker.kind === 'unit' && (!!marker.climbing || !!marker.wallWalk || !!marker.wallStationId || (marker.elevation ?? 0) > 0.05);
}

export function climbsLadder(marker: BoardMarker) {
  return !!marker.climbing && (!marker.climbingDirection || marker.climbingDirection === 'assault');
}

export function hasDagger(marker: BoardMarker) {
  return marker.closeCombat === true && (marker.unitType === 'B' || marker.unitType === 'RB');
}

export function markerPoint(marker: BoardMarker): Point {
  if (marker.kind === 'city') return offset(marker.point, -1.65, -1.3);
  if (marker.kind === 'army') return offset(marker.point, 2.25, 1.5);
  return marker.point;
}
