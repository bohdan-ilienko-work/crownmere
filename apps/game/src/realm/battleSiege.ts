import { battleGateStrength, battleSiegeEntries, battleSiegeTowerStrength, battleUnitCanAct, battleUnitCanReceiveOrders, battleUnitCombatKind, battleUnitElevation, battleWallClimbProgress, battleWallPostCovers,
  battleWallSectionOpenAt, battleWallSectionStrength,
  landUnitCanAttackGate, landUnitCanClimb, landUnitCanUseWall, tacticalToWorld } from "@crownmere/simulation";
import type { BattleOrder, BattleSide, BattleState, BattleTerrain, BattleUnit, BattleWall, BattleWindow, Point } from "@crownmere/simulation";
import type { BoardMarker } from "../view/Board";

const gateNames: Record<BattleWall, string> = {
  front: "Main gate", left: "Left gate", right: "Right gate", back: "Rear gate",
};
const wallNames: Record<BattleWall, string> = {
  front: "Front wall", left: "Left wall", right: "Right wall", back: "Rear wall",
};
const flanks: Record<BattleWall, string> = {
  front: "center", left: "left flank", right: "right flank", back: "rear",
};

export type SiegeSite = {
  id: string;
  label: string;
  point: Point;
} & (
  | { kind: "gate"; strength: number; capacity: number; inside: Point }
  | { kind: "ladder" }
  | { kind: "wall"; elevation: number; wallId?: string; occupant?: string; reservedBy?: string }
);

export type WallPost = Extract<SiegeSite, { kind: "wall" }>;
type SiegeAction = { enabled: boolean; reason: string; order: BattleOrder };

interface SiegeDamageSite {
  id: string;
  point: Point;
  elevation: number;
  label: string;
  strength: number;
  capacity: number;
}

export interface SiegeWallSection extends SiegeDamageSite {
  wallId: string;
  from: Point;
  to: Point;
  inside: Point;
}

export function canDefendWall(unit: BattleUnit): boolean {
  return unit.side === "defender" && !unit.commander && !unit.wallTraversal
    && battleUnitCanReceiveOrders(unit) && landUnitCanUseWall(battleUnitCombatKind(unit));
}

export function siegeActionFor(site: SiegeSite, units: readonly BattleUnit[], side: BattleSide, deploying: boolean): SiegeAction | undefined {
  if (side === "attacker" && !deploying && site.kind === "gate") {
    const enabled = site.strength ? units.some((unit) => !unit.commander && landUnitCanAttackGate(battleUnitCombatKind(unit))) : units.length > 0;
    return { enabled,
      reason: "Select a unit capable of damaging the gate.", order: site.strength ? { type: "gate", gateId: site.id } : { type: "move", to: site.inside } };
  }
  if (side === "attacker" && !deploying && site.kind === "ladder") {
    return { enabled: units.some((unit) => !unit.commander && landUnitCanClimb(battleUnitCombatKind(unit))),
      reason: "Select infantry to climb.", order: { type: "climb", entryId: site.id } };
  }
}

export function battleUnitWallView(state: BattleState, unit: BattleUnit, terrain: BattleTerrain) {
  if (!unit.wallStationId && !unit.wallTraversal && !unit.wallWalk) return undefined;
  const station = state.spec.siege?.wallPositions.find(({ id }) => id === unit.wallStationId);
  const traversal = unit.wallTraversal;
  const elevation = Math.max(0, battleUnitElevation(state, unit, terrain) - (terrain.elevationAt?.(unit.position) ?? 0));
  const wallWalk = unit.wallWalk && { wallId: unit.wallWalk.wallId, joiningWallId: unit.wallWalk.legs[0]?.joiningWallId };
  return { elevation, wallWalk, wallStationId: wallWalk ? undefined : unit.wallStationId, climbing: !!traversal, climbingProgress: battleWallClimbProgress(unit),
    climbingDirection: traversal?.direction, climbingEntryId: traversal?.id,
    climbingContested: traversal?.contestedBy ? true : undefined, climbingContestedBy: traversal?.contestedBy, climbingRepelled: traversal?.repelled,
    wallHeading: station ? Math.atan2(station.position[0] - station.access[0], station.access[1] - station.position[1]) : undefined };
}

function segmentDistance([x, y]: Point, [ax, ay]: Point, [bx, by]: Point) {
  const dx = bx - ax;
  const dy = by - ay;
  const fraction = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(x - ax - dx * fraction, y - ay - dy * fraction);
}

export function battleWallSectionSites(state: BattleState): SiegeWallSection[] {
  const siege = state.spec.siege;
  if (!siege?.sections?.length) return [];
  const walls = new Map(siege.walls?.map((wall) => [wall.id, wall]));
  return siege.sections.flatMap((section): SiegeWallSection[] => {
    const wall = walls.get(section.wallId);
    if (!wall) return [];
    const point: Point = [(section.from[0] + section.to[0]) / 2, (section.from[1] + section.to[1]) / 2];
    return [{
      ...section, point,
      inside: [point[0] + wall.inward[0] * 6, point[1] + wall.inward[1] * 6],
      elevation: wall.height,
      label: wall.layer === "inner" ? "Citadel wall" : "Outer wall",
      strength: battleWallSectionStrength(state, section.id),
      capacity: section.capacity ?? section.strength,
    }];
  });
}

export function nearestSiegeWallSection(sections: readonly SiegeWallSection[], wallId: string, point: Point) {
  let closest: SiegeWallSection | undefined;
  // The actual wall face is already hit-tested in screen space, so reject taps
  // over a neighbouring gate, tower or empty space on the same parent wall.
  let nearest = 3;
  for (const section of sections) {
    if (section.wallId !== wallId) continue;
    const distance = segmentDistance(point, section.from, section.to);
    if (distance >= nearest) continue;
    nearest = distance;
    closest = section;
  }
  return closest;
}

export function battleTowerSites(state: BattleState): SiegeDamageSite[] {
  const { siege, settlement } = state.spec;
  if (!siege?.towers?.length) return [];
  const heights = new Map(settlement?.siege?.towers?.map(({ id, height }) => [id, height]));
  return siege.towers.map((tower) => ({
    id: tower.id, point: tower.position, elevation: heights.get(tower.id) ?? 0,
    label: tower.layer === "inner" ? "Citadel tower" : "Outer wall tower",
    strength: battleSiegeTowerStrength(state, tower.id),
    capacity: tower.capacity ?? tower.strength,
  }));
}

export function nearestBattleWallPosts(state: BattleState, sites: readonly SiegeSite[], point: Point): WallPost[] {
  const walls = state.spec.siege?.walls ?? [];
  const tapped = walls.reduce<{ wall: typeof walls[number]; distance: number } | undefined>((best, wall) => {
    const distance = segmentDistance(point, wall.from, wall.to);
    return !best || distance < best.distance ? { wall, distance } : best;
  }, undefined)?.wall;
  const layer = tapped && new Set(walls.filter((wall) => wall.layer === tapped.layer).map(({ id }) => id));
  const edgeGates = tapped ? state.spec.siege?.entries.filter(({ kind, wallId }) => kind === "gate" && wallId === tapped.id) ?? [] : [];
  const approach = (state.ladders ?? []).map(({ entry }) => entry).find((entry) => entry.wallId === tapped?.id
    && Math.hypot(entry.position[0] - point[0], entry.position[1] - point[1]) <= 8);
  const positions = state.spec.siege?.wallPositions;
  const orderOnWall = ([x, y]: Point) => tapped ? x * (tapped.to[0] - tapped.from[0]) + y * (tapped.to[1] - tapped.from[1]) : 0;
  const at = orderOnWall(point);
  const gatePositions = edgeGates.map(({ position }) => orderOnWall(position));
  const priority = (post: WallPost) => {
    const positionOnWall = approach && positions?.find(({ id }) => id === post.id);
    if (approach && positionOnWall && battleWallPostCovers(state, positionOnWall, approach)) return 0;
    if (!tapped || post.wallId !== tapped.id) return 3;
    const position = orderOnWall(post.point);
    return gatePositions.some((gate) => (at - gate) * (position - gate) < 0) ? 2 : 1;
  };
  const distanceToTap = ({ point: [x, y] }: WallPost) => Math.hypot(x - point[0], y - point[1]);
  return sites.filter((site): site is WallPost => site.kind === "wall" && (!layer || !site.wallId || layer.has(site.wallId)))
    .sort((a, b) => priority(a) - priority(b) || distanceToTap(a) - distanceToTap(b));
}

export function wallRepulseNotice(state: BattleState, side: BattleSide): string | undefined {
  for (let index = state.logs.length - 1; index >= 0; index--) {
    const event = state.logs[index];
    if (state.tick - event.tick > 65) break;
    if (event.type !== "ladder-repelled") continue;
    if (side === "defender" && state.units.some((unit) => unit.id === event.defenderId && unit.side === side)) return "Assault repelled.";
    if (side === "attacker" && state.units.some((unit) => unit.id === event.unitId && unit.side === side)) return "We were pushed off the wall.";
  }
}

export function siegeDamageNotice(state: BattleState): string | undefined {
  for (let index = state.logs.length - 1; index >= 0; index--) {
    const event = state.logs[index];
    if (state.tick - event.tick >= 45) break;
    if (event.type === "wall-breach") return "A breach opened in the wall.";
    if (event.type === "tower-destroyed") return "Tower destroyed.";
  }
}

export function battleSiegeSites(state: BattleState): SiegeSite[] {
  const { siege } = state.spec;
  if (!siege) return [];
  const inner = (id?: string) => siege.walls?.some((wall) => wall.id === id && wall.layer === "inner");
  const sites = battleSiegeEntries(state).filter((entry) => entry.kind === "gate" || !battleWallSectionOpenAt(state, entry.wallId, entry.position))
    .map((entry): SiegeSite => entry.kind === "gate" ? {
    id: entry.id, kind: "gate", point: entry.position, label: inner(entry.wallId) ? "Citadel gate" : gateNames[entry.wall], inside: entry.inside,
    strength: battleGateStrength(state, entry.id), capacity: entry.capacity ?? 100,
  } : {
    id: entry.id, kind: "ladder", point: entry.position, label: `Ladder · ${flanks[entry.wall]}`,
  });
  const active = state.units.filter(battleUnitCanAct);
  const occupied = new Map(active.flatMap((unit) => unit.wallStationId ? [[unit.wallStationId, unit.id] as const] : []));
  const reserved = new Map(active.flatMap((unit) => {
    const order = state.pending.find(({ unitId }) => unitId === unit.id)?.order ?? unit.order;
    return order.type === "wall" ? [[order.stationId, unit.id] as const] : [];
  }));
  for (const [index, station] of siege.wallPositions.entries()) {
    if (battleWallSectionOpenAt(state, station.wallId, station.position)) continue;
    const peers = siege.wallPositions.filter(({ wall }) => wall === station.wall);
    const positionNumber = peers.length > 1 ? ` · ${siege.wallPositions.slice(0, index + 1).filter(({ wall }) => wall === station.wall).length}` : "";
    sites.push({ id: station.id, kind: "wall", point: station.position, label: (inner(station.wallId) ? "Citadel wall" : wallNames[station.wall]) + positionNumber,
      elevation: station.elevation, wallId: station.wallId, occupant: occupied.get(station.id), reservedBy: reserved.get(station.id) });
  }
  return sites;
}

export const siegeMarkerId = (id: string) => `siege/${id}`;

export function siegeSiteMarkers(sites: readonly SiegeSite[], field: BattleWindow, showWallLabels = true): BoardMarker[] {
  return sites.map((site) => ({
    id: siegeMarkerId(site.id), kind: site.kind === "gate" ? "gate" : "landmark", point: tacticalToWorld(site.point, field),
    label: site.kind === "gate" ? `${site.label} · ${site.strength ? `${site.strength}/${site.capacity}` : "breach"}`
      : site.kind === "ladder" ? "Ladder" : showWallLabels ? site.label : undefined,
    color: site.kind === "gate" ? site.strength ? "#F0C777" : "#afcc8b" : site.kind === "ladder" ? "#dcbd83" : site.occupant ? "#96ab9a" : "#b0d7b6",
    ...(site.kind === "gate" ? { gateId: site.id, strength: site.strength } : {}),
    ...(site.kind === "wall" ? { elevation: site.elevation } : {}),
  }));
}
