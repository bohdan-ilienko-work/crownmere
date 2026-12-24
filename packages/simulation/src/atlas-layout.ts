import source from './Crownmere-Atlas.json';
import { archipelagoRoads, archipelagoSettlements } from './archipelago-settlements';
import { easternFactions, provinceLandCell, relocateEasternPoint, shippingExits, worldDimensions } from './continent-world';
import type { WorldLandmass } from './continent-world';
import { buildRiverMouths } from './river-mouths';

export type Point = readonly [number, number];

export interface Province {
  id: string;
  name: string;
  sector: number;
  landmassId: WorldLandmass['id'];
  type: 'capital' | 'settlement' | 'marketTown' | 'hamlet';
  gate: Point;
  dock: Point | null;
  unclippedLandCell: readonly Point[];
}

export interface Road {
  id: string;
  from: string;
  to: string;
  width: number;
  costPerStep: number;
  centerline: readonly Point[];
}

export interface Tributary {
  id: string;
  fleetAccess: false;
  centerline: readonly Point[];
  ford: { center: Point; width: number; costPerStep: number };
  bridge: { center: Point; width: number; onRoad: string };
}

type AuthoredAtlas = Omit<typeof source, 'coordinates' | 'example' | 'provinces' | 'roads' | 'water'> & {
  coordinates: Omit<typeof source.coordinates, 'dimensions' | 'windowSizes'> & {
    dimensions: Point;
    windowSizes: readonly Point[];
  };
  example: Omit<typeof source.example, 'origin' | 'window' | 'tacticalSize' | 'landmarks'> & {
    origin: Point;
    window: Point;
    tacticalSize: Point;
    landmarks: readonly { kind: string; world: Point; tactical: Point }[];
  };
  provinces: readonly Omit<Province, 'landmassId'>[];
  roads: readonly Road[];
  water: Pick<typeof source.water, 'tradeEntranceNoParkingRadius'> & {
    lakeOuterRing: readonly Point[];
    tributaries: readonly Tributary[];
  };
};

export const imperialCapitalId = 'P11';
export const authored = source as unknown as AuthoredAtlas;
const onEasternMainland = (sector: number) => easternFactions.some((id) => id === sector);
// Anchorage points in final world coordinates. Each faces a dry landing in its own province.
const coastalDocks: Partial<Record<string, Point>> = {
  P03: [459, 87], P04: [388, 9], P06: [713, 276], P15: [663, 607], P42: [1100, 461], P49: [960, 235],
};
const settlementSites: readonly Omit<Province, 'unclippedLandCell'>[] = [
  ...authored.provinces.map((city) => ({
    ...city,
    name: city.id === imperialCapitalId ? 'Crown Court' : city.name,
    ...(onEasternMainland(city.sector)
      ? { landmassId: 'east' as const, gate: relocateEasternPoint(city.gate), dock: city.dock && relocateEasternPoint(city.dock) }
      : { landmassId: 'west' as const }),
  })),
  { id: 'P25', name: 'Cedar Harbor', sector: 1, landmassId: 'cedar', type: 'marketTown', gate: [522, 305], dock: [508, 281] },
  { id: 'P26', name: 'Salt Cape', sector: 6, landmassId: 'cedar', type: 'hamlet', gate: [570, 320], dock: [600, 342] },
  { id: 'P27', name: 'Amber Roads', sector: 3, landmassId: 'amber', type: 'marketTown', gate: [510, 558], dock: [514, 521] },
  ...archipelagoSettlements,
];
const settlements = settlementSites.map((city) => ({ ...city, dock: coastalDocks[city.id] ?? city.dock }));

const mainlandRoads = authored.roads.flatMap((road): Road[] => {
  const from = settlements.find(({ id }) => id === road.from);
  const to = settlements.find(({ id }) => id === road.to);
  if (!from || !to || from.landmassId !== to.landmassId) return [];
  return [from.landmassId === 'east' ? { ...road, centerline: road.centerline.map(relocateEasternPoint) } : road];
});

const easternRiverIds = new Set(['S2', 'S3', 'S4']);
const tributaries = authored.water.tributaries.map((river) => easternRiverIds.has(river.id) ? {
  ...river, centerline: river.centerline.map(relocateEasternPoint),
  bridge: { ...river.bridge, center: relocateEasternPoint(river.bridge.center) },
  ford: { ...river.ford, center: relocateEasternPoint(river.ford.center) },
} : river);

const settlementGates = new Map(settlements.map(({ id, gate }) => [id, gate]));
export const roadAnchors: readonly Road[] = [...mainlandRoads, {
  id: 'R31', from: 'P25', to: 'P26', width: 3, costPerStep: 0.7, centerline: [[522, 305], [546, 312], [570, 320]],
}, ...archipelagoRoads.map(([from, to, via], index) => ({
  id: `R${index + 32}`, from, to, width: 3.2, costPerStep: 0.7, centerline: [settlementGates.get(from)!, ...via, settlementGates.get(to)!],
}))];

let mappedRoads = roadAnchors;

export const atlas = {
  ...authored,
  coordinates: { ...authored.coordinates, dimensions: worldDimensions },
  provinceRule: {
    ...authored.provinceRule,
    clipping: 'Boundaries follow the closest city gates on the same continent or island and stop at the coast.',
  },
  provinces: settlements.map((province): Province => ({
    ...province,
    unclippedLandCell: provinceLandCell(province.gate, settlements
      .filter(({ landmassId }) => landmassId === province.landmassId).map(({ gate }) => gate)),
  })),
  get roads() { return mappedRoads; },
  water: {
    tradeEntrances: shippingExits.map((point, index) => ({ id: index + 1, point })),
    tradeEntranceNoParkingRadius: authored.water.tradeEntranceNoParkingRadius,
    tributaries,
  },
};

export function startingRealmProvinces(factionId: number): readonly string[] {
  const faction = atlas.factions.find(({ id }) => id === factionId);
  if (!faction) return [];
  const holdings = [...faction.startIfActive];
  const extra = factionId === 2 || factionId === 5 || factionId === 6 ? ['hamlet', 'marketTown'] : ['hamlet'];
  const home = onEasternMainland(factionId) ? 'east' : 'west';
  for (const kind of extra) {
    const province = atlas.provinces.find(({ sector, type, id, landmassId }) =>
      sector === factionId && type === kind && landmassId === home && id !== imperialCapitalId);
    if (province) holdings.push(province.id);
  }
  return holdings;
}
export const tributaryWidth = 4;
export const riverMouths = buildRiverMouths(tributaries, tributaryWidth);
export const lakeShoalWidth = 5;
export const willowBridge = atlas.water.tributaries[0].bridge.center;
export const willowFord = atlas.water.tributaries[0].ford.center;

// The atlas supplies landmark positions and centerlines. These prototype
// outlines complete the common terrain without changing those positions.
export const willowThickets: readonly (readonly Point[])[] = [
  [[370, 77], [382, 73], [389, 79], [390, 91], [382, 100], [372, 96], [368, 86]],
  [[376, 110], [381, 112], [383, 119], [378, 126], [370, 124], [368, 118]],
];

export function setAtlasRoads(roads: readonly Road[]): void {
  mappedRoads = roads;
}

export function previousDockForProvince(id: string): Point | undefined {
  return authored.provinces.find((province) => province.id === id)?.dock ?? undefined;
}
