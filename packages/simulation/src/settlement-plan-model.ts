import type { Point } from './atlas';
import type { cityUniqueDistrict, DistrictType, ProvinceCommodity } from './realm-development';
import type { SettlementWall, SettlementWallLayer, SettlementWallRing, SettlementWallSection, SettlementWallSegment } from './settlement-fortifications';
import type { SettlementPort } from './settlement-port';

export type SettlementProfile = 'coast' | 'river' | 'ridge' | 'vale';

export interface SettlementLane {
  centerline: readonly Point[];
  width: number;
}

export interface SettlementMarket {
  center: Point;
  outline: readonly Point[];
  entrance: Point;
  yard: readonly Point[];
  buildingIds: readonly string[];
  sections?: readonly (readonly Point[])[];
}

export interface SettlementDistrict extends SettlementMarket {
  kind: DistrictType;
  name: string;
  rank: number;
  paddocks?: readonly (readonly Point[])[];
  specialty?: ProvinceCommodity;
}

export interface SettlementNeighborhood extends SettlementMarket {
  style: 'rowhouses' | 'shops' | 'terraces';
}

export interface SettlementCourtWard extends SettlementMarket {
  purpose: 'stores' | 'workyard' | 'homes' | 'garden' | 'guard';
  tier: number;
}

export interface SettlementBuilding {
  id: string;
  kind: DistrictType | 'house' | 'hall' | 'tower' | 'market' | 'industry';
  footprint: readonly Point[];
  height: number;
  trim: number;
  role?: 'stable-barn' | 'stable-stalls' | 'stable-storage' | 'market-stall' | 'market-hall' | 'market-storage'
    | 'market-canopy' | 'market-frontage' | 'rowhouse' | 'street-shop' | 'court-house' | 'longhouse' | 'workyard' | 'annex'
    | ReturnType<typeof cityUniqueDistrict>['kind'];
}

export interface SettlementBastion {
  id?: string;
  position: Point;
  radius: number;
  height: number;
  layerId?: SettlementWallLayer;
}

interface SettlementSiegeTower {
  id: string;
  position: Point;
  radius: number;
  height: number;
  layer: SettlementWallLayer;
  strength: number;
  damageResistance: number;
}

export interface SettlementSiegeEntry {
  id: string;
  kind: 'gate' | 'ladder';
  wall: SettlementWall;
  position: Point;
  outside: Point;
  inside: Point;
  openingWidth: number;
  approach: readonly Point[];
  strengthFactor?: number;
  elevation?: number;
  stationId?: string;
  wallId?: string;
}

export interface SettlementWallPosition {
  id: string;
  wall: SettlementWall;
  position: Point;
  access: Point;
  elevation: number;
  wallId?: string;
}

export interface SettlementSiege {
  entries: readonly SettlementSiegeEntry[];
  wallPositions: readonly SettlementWallPosition[];
  walls?: readonly SettlementWallSegment[];
  sections?: readonly SettlementWallSection[];
  towers?: readonly SettlementSiegeTower[];
}

export interface SettlementPlan {
  version: 1;
  cityId: string;
  level: number;
  profile: SettlementProfile;
  gate: Point;
  facing: Point;
  court: readonly Point[];
  objective: Point;
  openingWidth: number;
  lanes: SettlementLane[];
  districts: SettlementDistrict[];
  markets: SettlementMarket[];
  marketLevel?: number;
  unique?: ReturnType<typeof cityUniqueDistrict> & Partial<SettlementMarket>;
  port?: SettlementPort;
  neighborhoods?: readonly SettlementNeighborhood[];
  wards?: readonly SettlementCourtWard[];
  musterGrounds?: readonly (readonly Point[])[];
  buildings: SettlementBuilding[];
  citadel: { origin: Point; tier: number; terraces: readonly (readonly Point[])[] };
  fortifications?: {
    rank: number;
    perimeter: readonly Point[];
    bastions: readonly SettlementBastion[];
    label: Point;
    layers?: readonly SettlementWallRing[];
  };
  siege?: SettlementSiege;
}
