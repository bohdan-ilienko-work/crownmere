import { atlas, COURTYARD_RADIUS, settlementWallMaterial, settlementWallNames, tacticalToWorld } from "@crownmere/simulation";
import type { BattleState, RealmCityDamage, SettlementPlan } from "@crownmere/simulation";
import type { BoardMarker } from "../view/Board";
import { battleFaction } from "./combat-view-model";
import type { CombatLocation } from "./combat-view-model";
import { factionColor } from "./ui";

export function battleStructureMarkers(state: BattleState, location: CombatLocation): BoardMarker[] {
  const structures = (state.structures ?? []).map<BoardMarker>(({ id, kind, side, position, facing, radius }) => {
    const point = tacticalToWorld(position, location.field);
    const edge = tacticalToWorld([position[0] + radius, position[1]], location.field);
    const diameter = 2 * Math.abs(edge[0] - point[0]);
    const faction = battleFaction(side, location);
    return { id: `fortification/${id}`, point, kind: "structure", structure: kind, structureWidth: diameter,
      structureDepth: diameter, heading: Math.atan2(facing[0], -facing[1]), faction, color: factionColor(faction) };
  });
  for (const { id, entry, progress, required } of state.ladders ?? []) {
    const point = tacticalToWorld(entry.outside, location.field);
    const top = tacticalToWorld(entry.position, location.field);
    const height = (entry.elevation ?? 3) + 0.42;
    structures.push({ id: `timber/${id}`, point, kind: "structure", structure: "ladder",
      ladder: { top, exit: tacticalToWorld(entry.inside, location.field), height, progress: progress / required }, color: "#b7834e",
      structureDepth: Math.hypot(top[0] - point[0], top[1] - point[1], height),
      heading: Math.atan2(top[0] - point[0], point[1] - top[1]) });
  }
  return structures;
}

export function battleSettlementMarkers(settlement?: SettlementPlan, breached = false, damage?: RealmCityDamage): BoardMarker[] {
  if (!settlement) return [];
  const { buildings, citadel, cityId, districts, level } = settlement;
  const damaged = (site: keyof RealmCityDamage) => damage?.[site] ? " · damaged" : "";
  const annotations: BoardMarker[] = [{ id: `${cityId}/citadel`, kind: "landmark", point: citadel.origin,
    label: `Citadel · lvl. ${level}${damage?.keep ? " · damaged" : ""}`,
    color: damage?.keep ? "#e6a180" : "#dcb472", annotation: true, prominent: true, labelAnchor: "above", elevation: buildings.find(({ kind }) => kind === "hall")?.height },
  ...districts.map(({ kind, name, center }): BoardMarker => ({ id: `${cityId}/${kind}`, kind: "landmark", point: center,
    label: damage?.[kind] ? `${name} · damaged` : name, color: damage?.[kind] ? "#e6a180" : "#a88761", annotation: true }))];
  if (settlement.fortifications?.rank) {
    const { rank, layers } = settlement.fortifications;
    const material = layers?.find(({ id }) => id === "outer")?.material ?? settlementWallMaterial(cityId, level, rank, "outer");
    annotations.push({ id: `${cityId}/perimeter`, kind: "landmark", point: settlement.fortifications.label,
      label: `${settlementWallNames[material]} · level ${rank}${damage?.walls ? " · damage" : ""}`,
      color: damage?.walls ? "#e6a180" : "#c6a378", annotation: true });
  }
  const { port, unique } = settlement;
  if (port) annotations.push({ id: `${cityId}/port`, kind: "landmark", point: port.center,
    label: `${port.condition < 45 ? "Port closed" : ["", "Pier", "Port", "Harbor"][port.level]} · level ${port.level}${damage?.port ? " · damage" : ""}`,
    color: damage?.port ? "#e6a180" : "#77beba", annotation: true });
  if (unique?.center && unique.level) annotations.push({ id: `${cityId}/unique`, kind: "landmark", point: unique.center,
    label: `${unique.name} · level ${unique.level}${damage?.unique ? " · damage" : ""}`,
    color: damage?.unique ? "#e6a180" : "#ecac55", annotation: true });
  const market = settlement.markets?.at(0);
  const stall = !market && buildings.find(({ kind }) => kind === "market");
  if (market) {
    annotations.push({ id: `${cityId}/market`, kind: "landmark", point: market.center,
      label: `Market · lvl. ${settlement.marketLevel ?? 1}${damaged("market")}`,
      color: damage?.market ? "#e6a180" : "#a88761", annotation: true });
  } else if (stall) {
    const [a, , b] = stall.footprint;
    annotations.push({ id: `${cityId}/market`, kind: "landmark", point: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2],
      label: "Market", color: "#a88761", annotation: true });
  }
  if (breached) annotations.push({ id: `${cityId}/objective`, kind: "landmark", point: settlement.objective,
    label: "Capture point", labelAnchor: "center", color: "#F0CB83", radius: COURTYARD_RADIUS / atlas.coordinates.tacticalUnitsPerStep });
  return annotations;
}
