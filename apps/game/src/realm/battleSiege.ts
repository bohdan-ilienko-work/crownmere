import { battleGateStrength, battleSiegeEntries, battleUnitCanAct, battleUnitElevation, landUnitCanAttackGate, landUnitCanClimb,
  landUnitCanUseWall, tacticalToWorld } from "@crownmere/simulation";
import type { BattleOrder, BattleSide, BattleState, BattleTerrain, BattleUnit, BattleWall, BattleWindow, Point } from "@crownmere/simulation";
import type { BoardMarker } from "../view/Board";

const gateNames: Record<BattleWall, string> = {
  front: "Главные ворота", left: "Левые ворота", right: "Правые ворота", back: "Тыловые ворота",
};
const wallNames: Record<BattleWall, string> = {
  front: "Передняя стена", left: "Левая стена", right: "Правая стена", back: "Тыловая стена",
};
const flanks: Record<BattleWall, string> = {
  front: "центр", left: "левый фланг", right: "правый фланг", back: "тыл",
};

export type SiegeSite = {
  id: string;
  label: string;
  point: Point;
} & (
  | { kind: "gate"; strength: number; capacity: number; inside: Point }
  | { kind: "ladder" }
  | { kind: "wall"; elevation: number; occupied: boolean }
);

type SiegeAction = { enabled: boolean; reason?: string } & (
  { order: BattleOrder; unitId?: string } | { deployUnitId: string | undefined }
);

export function siegeActionFor(site: SiegeSite, units: readonly BattleUnit[], side: BattleSide, deploying: boolean): SiegeAction | undefined {
  if (side === "attacker" && !deploying && site.kind === "gate") {
    const enabled = site.strength ? units.some((unit) => !unit.commander && landUnitCanAttackGate(unit.kind)) : units.length > 0;
    return { enabled,
      reason: "Выберите отряд, способный повредить ворота.", order: site.strength ? { type: "gate", gateId: site.id } : { type: "move", to: site.inside } };
  }
  if (side === "attacker" && !deploying && site.kind === "ladder") {
    return { enabled: units.some((unit) => landUnitCanClimb(unit.kind)),
      reason: "Выберите пехоту для подъёма.", order: { type: "climb", entryId: site.id } };
  }
  if (side === "defender" && site.kind === "wall") {
    const archer = units.find((unit) => landUnitCanUseWall(unit.kind));
    const status = { enabled: !!archer && !site.occupied,
      reason: site.occupied ? "На посту уже есть отряд." : "Выберите пеших лучников." };
    return deploying ? { ...status, deployUnitId: archer?.id }
      : { ...status, unitId: archer?.id, order: { type: "wall", stationId: site.id } };
  }
}

export function battleUnitWallView(state: BattleState, unit: BattleUnit, terrain: BattleTerrain) {
  if (!unit.wallStationId && !unit.wallTraversal) return undefined;
  const station = state.spec.siege?.wallPositions.find(({ id }) => id === unit.wallStationId);
  const elevation = Math.max(0, battleUnitElevation(state, unit, terrain) - (terrain.elevationAt?.(unit.position) ?? 0));
  return { elevation, climbing: !!unit.wallTraversal, wallHeading: station
    ? Math.atan2(station.position[0] - station.access[0], station.access[1] - station.position[1]) : undefined };
}

export function battleSiegeSites(state: BattleState): SiegeSite[] {
  const { siege } = state.spec;
  if (!siege) return [];
  const inner = (id?: string) => siege.walls?.some((wall) => wall.id === id && wall.layer === "inner");
  const sites = battleSiegeEntries(state).map((entry): SiegeSite => entry.kind === "gate" ? {
    id: entry.id, kind: "gate", point: entry.position, label: inner(entry.wallId) ? "Ворота цитадели" : gateNames[entry.wall], inside: entry.inside,
    strength: battleGateStrength(state, entry.id), capacity: entry.capacity ?? 100,
  } : {
    id: entry.id, kind: "ladder", point: entry.position, label: `Лестница · ${flanks[entry.wall]}`,
  });
  const occupied = new Set(state.units.filter(battleUnitCanAct).map((unit) => unit.wallStationId));
  for (const [index, station] of siege.wallPositions.entries()) {
    const peers = siege.wallPositions.filter(({ wall }) => wall === station.wall);
    const positionNumber = peers.length > 1 ? ` · ${siege.wallPositions.slice(0, index + 1).filter(({ wall }) => wall === station.wall).length}` : "";
    sites.push({ id: station.id, kind: "wall", point: station.position, label: (inner(station.wallId) ? "Стена цитадели" : wallNames[station.wall]) + positionNumber,
      elevation: station.elevation, occupied: occupied.has(station.id) });
  }
  return sites;
}

export const siegeMarkerId = (id: string) => `siege/${id}`;

export function siegeSiteMarkers(sites: readonly SiegeSite[], field: BattleWindow,
  groundElevation?: (point: Point) => number): BoardMarker[] {
  return sites.map((site) => ({
    id: siegeMarkerId(site.id), kind: site.kind === "gate" ? "gate" : "landmark", point: tacticalToWorld(site.point, field),
    label: site.kind === "gate" ? `${site.label} · ${site.strength ? `${site.strength}/${site.capacity}` : "пролом"}`
      : site.kind === "ladder" ? "Лестница" : site.occupied ? `${site.label} · занято` : site.label,
    color: site.kind === "gate" ? site.strength ? "#F0C777" : "#afcc8b" : site.kind === "ladder" ? "#dcbd83" : "#b0d7b6",
    ...(site.kind === "gate" ? { gateId: site.id, strength: site.strength } : {}),
    ...(site.kind === "wall" ? { elevation: Math.max(0, site.elevation - (groundElevation?.(site.point) ?? 0)) } : {}),
  }));
}
