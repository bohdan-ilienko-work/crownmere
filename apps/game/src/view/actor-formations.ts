import { BATTLE_COMMANDER_GUARD, LAND_UNITS, crossings, landUnitIsHeavyEngine, type LandUnitKind,
  type Point, type SettlementPlan } from '@crownmere/simulation';
import { atWall, figureKind, mounted, type BoardMarker } from './actor-markers';
import type { Actor, FormationPassage, FormationRanks, SoldierVariation, VisibleFormation } from './actor-state';
import { distance } from './geometry';
import type { WallFooting } from './wall-troops';

export const bridgePassages = crossings.flatMap(({ kind, center, centerline: [from, to], width }, index): FormationPassage[] => {
  if (kind !== 'bridge') return [];
  const length = distance(from, to);
  if (!length) return [];
  const normal: Point = [(to[0] - from[0]) / length, (to[1] - from[1]) / length];
  return [{ id: `bridge/${index}`, center, normal, tangent: [-normal[1], normal[0]], halfWidth: width / 2,
    halfRun: length / 2, strength: 0 }];
});

export function figureCapacity(marker: BoardMarker) {
  if (marker.kind !== 'unit') return 0;
  return marker.figures ?? (marker.commander ? BATTLE_COMMANDER_GUARD.figures : LAND_UNITS[marker.unitType as LandUnitKind]?.figures ?? 20);
}

function rankSpacing(marker: BoardMarker, capacity: number) {
  const expanded = capacity >= 40;
  const kind = figureKind(marker);
  if (marker.commander) return { files: 3, gap: 0.94, rankGap: 0.95, scale: 1 };
  if (mounted(kind)) return expanded ? { files: 8, gap: 0.93, rankGap: 1.03, scale: 0.62 }
    : { files: 4, gap: 1.53, rankGap: 1.62, scale: 1 };
  if (kind === 'P') return expanded ? { files: 10, gap: 0.55, rankGap: 0.70, scale: 0.85 }
    : { files: 6, gap: 0.87, rankGap: 0.79, scale: 1 };
  if (expanded) return { files: kind === 'B' ? 9 : 8, gap: 0.65, rankGap: 0.59, scale: 0.85 };
  return { files: 5, gap: 0.94, rankGap: 0.79, scale: 1 };
}

export function soldierVariations(id: string, count: number): SoldierVariation[] {
  let seed = 2166136261;
  for (let index = 0; index < id.length; index += 1) seed = Math.imul(seed ^ id.charCodeAt(index), 16777619);
  const next = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
    return (seed >>> 0) / 4294967296;
  };
  return Array.from({ length: count }, () => ({ lateral: next() - 0.5, inward: next() - 0.5,
    phase: next() * Math.PI * 2, cadence: 0.88 + next() * 0.25 }));
}

export function mountedWedge(marker: BoardMarker) {
  return marker.formation === 'wedge' && mounted(figureKind(marker));
}

export function mountedWedgeCount(marker: BoardMarker, capacity: number) {
  return Math.min(capacity, marker.groupFigures ?? Math.ceil((marker.strength ?? 100) * capacity / 100));
}

export function formationRanks(marker: BoardMarker, capacity: number, soldiers: readonly SoldierVariation[], maxFiles = Infinity): FormationRanks {
  const { files: preferredFiles, gap, rankGap, scale } = rankSpacing(marker, capacity);
  const constrained = Number.isFinite(maxFiles);
  const cavalryWedge = mountedWedge(marker);
  const wedge = cavalryWedge && !constrained;
  const files = Math.min(preferredFiles, marker.formation === 'column' ? Math.min(4, Math.ceil(preferredFiles / 2)) : Infinity, maxFiles);
  const loose = !constrained && marker.spacing === 'loose';
  const equipment = landUnitIsHeavyEngine(marker.unitType);
  const openGround = !constrained && !equipment;
  const normalGap = gap * (openGround ? 1.68 : 1) * (loose ? 1.32 : 1);
  const depthGap = rankGap * (openGround ? 1.65 : 1) * (loose ? 1.34 : 1);
  const total = cavalryWedge ? mountedWedgeCount(marker, capacity) : Math.min(capacity, marker.groupFigures ?? capacity);
  const lineRows = Math.max(1, Math.ceil(total / files));
  const rows = wedge ? Math.max(1, Math.ceil(Math.sqrt(total))) : lineRows;
  const width = Math.floor(total / rows);
  const remainder = total % rows;
  const rearFiles = total - Math.round(total * ((rows - 1) / rows) ** 2);
  const lineSpan = normalGap * (Math.ceil(total / lineRows) - 1);
  // Match the ordinary line's frontage while leaving room for each mount.
  const lateralGap = wedge ? Math.min(normalGap * .83, Math.max(1.48 * scale, lineSpan / Math.max(1, rearFiles - 1))) : normalGap;
  const offsets: Point[] = [];
  for (let row = 0; row < rows; row += 1) {
    // Cumulative square numbers form 1, 3, 5… ranks. Scale them to the
    // surviving riders so a short last rank still forms a broad rear.
    const count = wedge ? Math.round(total * ((row + 1) / rows) ** 2) - offsets.length
      : width + (row < remainder ? 1 : 0);
    const positionInRow = Array.from({ length: count }, (_, index) => (index - (count - 1) / 2) * lateralGap);
    // Survivors in an incomplete rank remain centered as strength falls.
    positionInRow.sort((a, b) => Math.abs(a) - Math.abs(b));
    const depth = (row - (rows - 1) / 2) * depthGap;
    const drift = loose && !wedge ? Math.sin(row * 1.71 + (soldiers[0]?.phase ?? 0)) * lateralGap * 0.27 : 0;
    for (const column of positionInRow) {
      const { lateral, inward } = soldiers[offsets.length];
      const stagger = constrained || wedge ? 0 : loose ? 0.54 : 0.15;
      // Spread ranks follow a shallow, uneven arc instead of a scaled rectangle.
      const bow = loose && !wedge ? (column / Math.max(lateralGap, count * lateralGap * 0.5)) ** 2 * depthGap * 0.32 : 0;
      offsets.push([column + drift + lateral * lateralGap * stagger, depth + bow + inward * depthGap * stagger]);
    }
  }
  return { offsets, extents: rankExtents(offsets), scale };
}

function rankExtents(offsets: readonly Point[]): Point[] {
  let across = 0;
  let depth = 0;
  return offsets.map(([x, y]): Point => {
    across = Math.max(across, Math.abs(x));
    depth = Math.max(depth, Math.abs(y));
    return [across, depth];
  });
}

export function rankPoint(x: number, y: number, column: number, row: number, cos: number, sin: number): Point {
  return [x + column * cos - row * sin, y + column * sin + row * cos];
}

export function wallReformShift(clamp: (point: Point, radius: number) => Point, slotAt: (slot: number) => Point,
  count: number, radius: number): Point {
  let dx = 0;
  let dy = 0;
  for (let slot = 0; slot < count; slot += 1) {
    const [x, y] = slotAt(slot);
    const target = clamp([x + dx, y + dy], radius);
    dx = target[0] - x;
    dy = target[1] - y;
  }
  const limit = Math.min(1, 4.8 / Math.max(0.001, Math.hypot(dx, dy)));
  return [dx * limit, dy * limit];
}

export function headingStep(turn: number, delta: number) {
  return Math.abs(turn) < 0.004 ? turn : Math.max(-3.75 * delta, Math.min(3.75 * delta, turn * (1 - Math.exp(-delta * 10))));
}

export function wallRanks(marker: BoardMarker, capacity: number, post?: WallFooting): FormationRanks {
  const { scale } = rankSpacing(marker, capacity);
  const gap = modelsExtent(figureKind(marker))[0] * scale;
  const bound = post?.tangentLimit ?? 1.16;
  const columns = Math.min(7, Math.floor(bound / gap) * 2 + 1);
  const closest = post?.closestRow ?? -0.07;
  const farthest = post?.farthestRow ?? 0.16;
  const secondRow = farthest - closest >= 0.20;
  const offsets = Array.from({ length: Math.min(capacity, columns * (secondRow ? 2 : 1)) }, (_, index): Point => {
    const file = index % columns;
    return [Math.ceil(file / 2) * (file % 2 ? -gap : gap), index < columns ? closest : farthest];
  });
  return { offsets, extents: rankExtents(offsets), scale };
}

export function deckRanks(marker: BoardMarker, capacity: number): FormationRanks {
  const { scale } = rankSpacing(marker, capacity);
  const count = Math.min(capacity, 10);
  const offsets = Array.from({ length: count }, (_, index): Point =>
    [index % 2 ? 0.21 : -0.21, (Math.floor(index / 2) - Math.floor((count - 1) / 2) / 2) * 0.49]);
  return { offsets, extents: rankExtents(offsets), scale };
}

export type WalkableWall = NonNullable<NonNullable<SettlementPlan['siege']>['walls']>[number];

export function wallDeckPoint(point: Point, wall: WalkableWall): Point {
  const [x, y] = wall.from;
  const length = distance(wall.from, wall.to);
  if (!length) return point;
  const dx = (wall.to[0] - x) / length;
  const dy = (wall.to[1] - y) / length;
  const [nx, ny] = wall.inward;
  const along = Math.max(0, Math.min(length, (point[0] - x) * dx + (point[1] - y) * dy));
  const depth = Math.max(0.74, Math.min(1.02, (point[0] - x) * nx + (point[1] - y) * ny));
  return [x + dx * along + nx * depth, y + dy * along + ny * depth];
}

function modelsExtent(kind?: string): Point {
  if (kind === 'TREB') return [2.28, 2.58];
  if (kind === 'CAT') return [1.84, 1.68];
  if (kind === 'RAM' || kind === 'BAL') return [1.50, kind === 'RAM' ? 1.94 : 1.80];
  if (kind === 'S') return [0.83, 1.28];
  if (kind === 'RS') return [0.86, 1.53];
  if (mounted(kind)) return [0.86, 1.31];
  return [kind === 'L' || kind === 'H' ? 0.79 : 0.67, 0.55];
}

function formationPassage(actor: Actor, passages: readonly FormationPassage[], ranks: FormationRanks, count: number,
  figureAcross: number, figureInward: number): VisibleFormation['passage'] {
  if (count < 2) return undefined;
  const { marker, point, heading, capacity } = actor;
  const [across] = ranks.extents[count - 1];
  const [x, y] = point;
  const forward = marker.heading ?? heading;
  const forwardX = Math.sin(forward);
  const forwardY = -Math.cos(forward);
  const { gap } = rankSpacing(marker, capacity);
  let best: VisibleFormation['passage'];
  let current: string | undefined;
  for (const { id, center: [cx, cy], tangent: [tx, ty], normal: [nx, ny], halfWidth, halfRun = 0 } of passages) {
    const dx = x - cx;
    const dy = y - cy;
    if (Math.abs(dx) > 13 + halfRun || Math.abs(dy) > 13 + halfRun) continue;
    const direction = nx * forwardX + ny * forwardY;
    const along = dx * tx + dy * ty;
    const depth = dx * nx + dy * ny;
    const onDeck = halfRun > 0 && Math.abs(depth) <= halfRun && Math.abs(along) <= halfWidth;
    if (!marker.moving && actor.passageId !== id && !onDeck) continue;
    const aperture = halfWidth - 0.18 - figureAcross * ranks.scale;
    if ((!onDeck && aperture >= across) || Math.abs(along) > halfWidth + 1.15) continue;
    if (!onDeck && actor.passageId !== id) {
      if (Math.abs(direction) < 0.42) continue;
      const crossing = along - depth * (tx * forwardX + ty * forwardY) / direction;
      if (Math.abs(crossing) > halfWidth + 0.05) continue;
    }
    const files = Math.max(1, Math.floor(aperture * 2 / gap) + 1);
    actor.passageRanks ??= new Map();
    let narrowed = actor.passageRanks.get(files);
    if (!narrowed) {
      narrowed = formationRanks(marker, capacity, actor.soldiers ?? [], files);
      actor.passageRanks.set(files, narrowed);
    }
    const [narrowWidth, narrowDepth] = narrowed.extents[count - 1];
    const clearDepth = halfRun + narrowDepth + figureInward * ranks.scale + 0.35;
    const blend = Math.max(0, Math.min(1, (clearDepth + 2.4 - Math.abs(depth)) / 2.4));
    const amount = blend * blend * (3 - 2 * blend);
    if (amount <= (best?.amount ?? 0)) continue;
    const sign = direction < 0 ? -1 : 1;
    const targetHeading = Math.atan2(nx * sign, -ny * sign);
    const turn = Math.atan2(Math.sin(targetHeading - heading), Math.cos(targetHeading - heading));
    const remaining = Math.max(0, aperture - narrowWidth);
    const shift = (Math.max(-remaining, Math.min(remaining, along)) - along) * amount;
    best = { ranks: narrowed, amount, heading: heading + turn * amount, shift: [tx * shift, ty * shift] };
    current = id;
  }
  actor.passageId = current;
  return best;
}

export function formationFor(actor: Actor, elevation: number, passages: readonly FormationPassage[]): VisibleFormation | undefined {
  const { marker, point, heading, capacity } = actor;
  const wall = atWall(marker);
  const ranks = marker.wallWalk ? actor.deckRanks : wall ? actor.wallRanks : actor.groundRanks;
  if (!ranks || !(capacity && (marker.strength ?? 100) > 0)) return undefined;
  const shown = actor.climb?.ladder ? capacity : marker.climbing ? 4 : ranks.offsets.length;
  const available = Math.min(shown, capacity);
  const count = mountedWedge(marker) ? Math.min(available, mountedWedgeCount(marker, capacity))
    : marker.groupFigures === undefined ? Math.max(1, Math.ceil((marker.strength ?? 100) * available / 100))
      : Math.min(available, marker.groupFigures);
  if (count < 1) return undefined;
  const [figureAcross, figureInward] = modelsExtent(figureKind(marker));
  const figureWidth = figureAcross * ranks.scale;
  const figureDepth = figureInward * ranks.scale;
  const passage = !wall && passages.length ? formationPassage(actor, passages, ranks, count, figureAcross, figureInward) : undefined;
  const axis = wall ? actor.climb?.heading ?? actor.post?.heading ?? marker.wallHeading ?? heading
    : passage?.heading ?? actor.rankHeading ?? heading;
  let [across, inward] = marker.climbing ? [0, (count - 1) * 0.115] : ranks.extents[count - 1];
  if (passage) {
    const [width, depth] = passage.ranks.extents[count - 1];
    across += (width - across) * passage.amount;
    inward += (depth - inward) * passage.amount;
  } else if (!wall && actor.previousRanks) {
    const [width, depth] = actor.previousRanks.extents[count - 1];
    across = width + (across - width) * actor.rankBlend;
    inward = depth + (inward - depth) * actor.rankBlend;
  }
  return { ranks, count, width: across + figureWidth, depth: inward + figureDepth, figureWidth, figureDepth,
    compression: 1, point, elevation, cos: Math.cos(axis), sin: Math.sin(axis), passage };
}
