import type { Material } from '@babylonjs/core/Materials/material';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { Scene } from '@babylonjs/core/scene';
import {
  atlas, cityCourtyard, imperialCapitalId, landCost, portLandingPoint, settlementHasInnerWall, settlementWallHeight,
  settlementWallMaterial, type DistrictType, type Point, type SettlementPlan, type SettlementWallSegment, type TacticalCampPlan,
} from '@crownmere/simulation';
import { Surface, distance, isWithin, offset, type BoardBounds } from './geometry';
import { boardSurfaceHeight } from './terrain-crossings';
import { bastion, damageableFortification, drawGate, drawWallRun, gateLeaf, wallFinish, wallSides, wallSteps,
  type FortificationVisual, type GateSite, type GateVisual, type WallSide } from './settlement-fortification-models';
import { campaignDistrict, campaignKeep, dockScene, farmhouse, palaceScene, settlementScene } from './settlement-building-models';
import { drawCourtyardFortifications } from './courtyard-fortifications';
import { drawTacticalCourtyard } from './courtyard-details';
import { drawDistrictDamage, type CityDamageVisual, type DistrictDamageSite } from './district-damage';
import { drawHarbor } from './harbor';
import { drawSettlement } from './settlements';
import { drawTowerDamage, drawTowerRubble, drawWallDamage, drawWallRubble } from './wall-damage';
import { timberRoof, woodenWatchtower, type WallWalk } from './wooden-fortifications';

export interface CampaignCityProfile {
  id: string;
  portLevel?: number;
  marketLevel?: number;
  uniqueLevel?: number;
  level: number;
  districts: Partial<Record<DistrictType, number>>;
  damage?: CityDamageVisual;
}

type WallRenderSegment = Pick<SettlementWallSegment, 'from' | 'to' | 'inward'>
  & Partial<Pick<SettlementWallSegment, 'id' | 'layer' | 'height'>> & { side?: WallSide };

const courtyardGravel = '#C9B384';

export function drawTerrainCities(surface: Surface, scene: Scene, material: Material, bounds: BoardBounds, campaign: boolean,
  settlement?: SettlementPlan, raised?: Surface, elevation?: (point: Point) => number, camp?: TacticalCampPlan) {
  const gates: GateVisual[] = [];
  const wallSections: FortificationVisual[] = [];
  const towers: FortificationVisual[] = [];
  for (const city of atlas.provinces) {
    const plan = settlement?.cityId === city.id ? settlement : undefined;
    if (!plan && camp?.cityId === city.id) continue;
    if (!plan && !isWithin(city.gate, bounds, 32)) continue;
    const imperial = city.id === imperialCapitalId;
    const foundations = raised ?? surface;
    const fortifications = plan?.fortifications;
    const rank = fortifications?.rank ?? 0;
    const level = plan?.level ?? 1;
    const materialOf = (layer: 'outer' | 'inner') => fortifications?.layers?.find(({ id }) => id === layer)?.material
      ?? settlementWallMaterial(city.id, level, rank, layer);
    const courtyard = plan?.court ?? cityCourtyard(city);
    const perimeter = fortifications?.perimeter.length === 4 ? fortifications.perimeter : courtyard;
    const gate = plan?.gate ?? city.gate;
    const [frontLeft, frontRight, backRight, backLeft] = courtyard;
    const angle = Math.atan2(frontRight[1] - frontLeft[1], frontRight[0] - frontLeft[0]);
    const rear: Point = [(backLeft[0] + backRight[0]) / 2, (backLeft[1] + backRight[1]) / 2];
    const clearY = (rear[0] - gate[0]) * -Math.sin(angle) + (rear[1] - gate[1]) * Math.cos(angle);
    const entries = plan?.siege?.entries ?? [];
    const plannedGates = entries.filter(({ kind }) => kind === 'gate');
    const gateSites: readonly GateSite[] = plannedGates.length ? plannedGates : [{
      position: gate, wall: 'front', openingWidth: plan?.openingWidth ?? 8 / atlas.coordinates.tacticalUnitsPerStep,
    }];
    const center = offset(gate, 0, clearY / 2, angle);
    const wallSegments: readonly WallRenderSegment[] = plan?.siege?.walls ?? wallSides.map((side, index) => {
      const from = perimeter[index];
      return { from, to: perimeter[(index + 1) % perimeter.length], side, inward: [center[0] - from[0], center[1] - from[1]] };
    });
    if (!plan) foundations.polygon(courtyard, 0.065, courtyardGravel);
    for (const { id, from: start, to: end, height, layer, side, inward } of wallSegments) {
      const length = distance(start, end);
      if (!length) continue;
      const wallAngle = Math.atan2(end[1] - start[1], end[0] - start[0]);
      const cos = Math.cos(wallAngle);
      const sin = Math.sin(wallAngle);
      const lateral = ([x, y]: Point) => (y - start[1]) * cos - (x - start[0]) * sin;
      const along = ([x, y]: Point) => (x - start[0]) * cos + (y - start[1]) * sin;
      const inside = Math.sign(inward[1] * cos - inward[0] * sin) || 1;
      const wallMaterial = materialOf(layer ?? 'outer');
      const finish = wallFinish(wallMaterial, layer ?? 'outer', imperial);
      const touchesWall = (feature: { wallId?: string; wall: WallSide }) => id ? feature.wallId === id : feature.wall === side;
      const stations = plan?.siege?.wallPositions.filter(touchesWall) ?? [];
      const crest = height ?? stations[0]?.elevation ?? settlementWallHeight(level, rank, wallMaterial);
      const walk = (stations.length || (height !== undefined && wallMaterial !== 'palisade')) ? {
        inside, depth: Math.max(1.34, ...stations.map(({ position }) => Math.abs(lateral(position)) + 0.57)),
      } : undefined;
      const onWall = (pin: number) => offset(start, pin, 0, wallAngle);
      const drawWall = (target: Surface, a: number, b: number) => {
        drawWallRun(target, onWall(a), onWall(b), wallMaterial, finish, crest, rank, walk, layer);
      };
      const drawSteps = (target: Surface, station: typeof stations[number]) => {
        wallSteps(target, station.access, station.position, station.elevation, finish, wallMaterial === 'stone');
        target.disc(station.position, 0.29, station.elevation + 0.025, finish.crown, 6);
      };
      const gateGaps = gateSites.filter(touchesWall).map((entry) => {
        const pin = along(entry.position);
        const gateScale = crest / (wallMaterial === 'palisade' ? 1.98 : entry.wall === 'front' ? 2.35 : 2.58);
        gates.push(drawGate(foundations, scene, material, bounds, city.id, entry, wallAngle, inside, gateScale,
          finish, wallMaterial, plan, elevation));
        return { begin: pin - entry.openingWidth / 2, end: pin + entry.openingWidth / 2 };
      });
      const sections = (plan?.siege?.sections ?? []).flatMap((section) => {
        if (section.wallId !== id) return [];
        const from = along(section.from);
        const to = along(section.to);
        const begin = Math.max(0, Math.min(from, to));
        const end = Math.min(length, Math.max(from, to));
        return end > begin + 0.02 ? [{ section, begin, end }] : [];
      });
      const gaps = [...gateGaps, ...sections].sort((a, b) => a.begin - b.begin);
      let cursor = 0;
      for (const gap of gaps) {
        if (gap.begin > cursor) drawWall(foundations, cursor, gap.begin);
        cursor = Math.max(cursor, gap.end);
      }
      if (cursor < length) drawWall(foundations, cursor, length);
      const sectionStations = new Map<string, typeof stations>();
      for (const station of stations) {
        const pin = along(station.position);
        const owner = sections.find(({ begin, end }) => pin >= begin && pin <= end)?.section;
        if (owner) {
          const own = sectionStations.get(owner.id) ?? [];
          sectionStations.set(owner.id, [...own, station]);
        } else drawSteps(foundations, station);
      }
      for (const { section, begin, end } of sections) {
        const intact = new Surface(bounds, elevation);
        drawWall(intact, begin, end);
        for (const station of sectionStations.get(section.id) ?? []) drawSteps(intact, station);
        const wall = { from: onWall(begin), to: onWall(end), height: crest, inside, material: wallMaterial, finish };
        wallSections.push(damageableFortification(scene, material, bounds, elevation,
          { id: section.id, name: `${city.id} ${section.id}`, strength: section.strength }, intact,
          (target) => drawWallDamage(target, wall), (target) => drawWallRubble(target, wall)));
      }
    }
    const siegeTowers = new Map((plan?.siege?.towers ?? []).map((tower) => [tower.id, tower]));
    for (const { id, position, radius, height, layerId } of fortifications?.bastions ?? []) {
      const layer = layerId ?? 'outer';
      const towerMaterial = materialOf(layer);
      const finish = wallFinish(towerMaterial, layer, imperial);
      const siegeTower = id ? siegeTowers.get(id) : undefined;
      const model = siegeTower ? new Surface(bounds, elevation) : foundations;
      if (towerMaterial === 'stone') bastion(model, position, radius, height, finish);
      else woodenWatchtower(model, position, radius, height, towerMaterial === 'timber', angle);
      if (siegeTower) {
        const tower = { point: position, radius, height, material: towerMaterial, finish, angle };
        towers.push(damageableFortification(scene, material, bounds, elevation,
          { id: siegeTower.id, name: `${city.id} ${siegeTower.id}`, strength: siegeTower.strength }, model,
          (target) => drawTowerDamage(target, tower), (target) => drawTowerRubble(target, tower)));
      }
    }

    if (plan && elevation) {
      drawSettlement(surface, foundations, plan, (point) => boardSurfaceHeight(point) + elevation(point));
    } else if (!campaign) {
      const court = { id: city.id, kind: city.type, gate, angle, inward: Math.sign(clearY), imperial };
      drawTacticalCourtyard(foundations, court, farmhouse);
      drawCourtyardFortifications(foundations, { ...court, material: materialOf('outer'), openingWidth: gateSites[0].openingWidth });
    } else if (imperial) palaceScene(surface, city.gate, angle, Math.sign(clearY));
    else settlementScene(surface, city.type, city.gate, angle, Math.sign(clearY));
    if (plan?.port) drawHarbor(foundations, surface, plan.port);
    else if (city.dock) dockScene(surface, city.gate, city.dock);
  }
  return { gates, wallSections, towers };
}

export function drawCampaignCities(scene: Scene, material: Material, bounds: BoardBounds,
  profiles: readonly CampaignCityProfile[] = [], damageSites: DistrictDamageSite[] = []): Mesh {
  const surface = new Surface(bounds);
  const known = new Map(profiles.map((profile) => [profile.id, profile]));
  for (const city of atlas.provinces) {
    if (!isWithin(city.gate, bounds, 32)) continue;
    const profile = known.get(city.id);
    const imperial = city.id === imperialCapitalId;
    const fort = profile?.districts.walls ?? 0;
    const level = profile?.level ?? 1;
    const outer = settlementWallMaterial(city.id, level, fort, 'outer');
    const finish = wallFinish(outer, 'outer', imperial);
    const outerHeight = settlementWallHeight(level, fort, outer) * 0.83;
    const court = cityCourtyard(city);
    const [left, right, backRight, backLeft] = court;
    const angle = Math.atan2(right[1] - left[1], right[0] - left[0]);
    const rear: Point = [(backLeft[0] + backRight[0]) / 2, (backLeft[1] + backRight[1]) / 2];
    const inside = Math.sign((rear[0] - city.gate[0]) * -Math.sin(angle) + (rear[1] - city.gate[1]) * Math.cos(angle));
    const at = (x: number, depth: number) => offset(city.gate, x, depth * inside, angle);
    const recordDamage = (point: Point, severity: number | undefined, options: Omit<DistrictDamageSite, 'point' | 'severity'> = {}) => {
      if (!severity) return;
      const site = { point, severity, ...options };
      damageSites.push(site);
      drawDistrictDamage(surface, site);
    };
    surface.polygon(court, 0.085, courtyardGravel);
    if (!imperial) {
      // The unscouted settlement gets inhabited streets without leaking
      // information about its owner, district upgrades or military strength.
      surface.ribbon([at(0, 0), at(0, 3.9)], 1.42, 0.088, '#D7BF91');
      if (!profile || level < 4) {
        farmhouse(surface, at(-3.52, 2.13), 2.1, 1.8, 1.26, angle, '#66736B', 0.1, false);
        const well = at(3.54, 2.19);
        surface.tower(well, 0.09, 0.55, 0.74, 0.65, '#928262', 7);
        surface.disc(well, 0.561, 0.56, '#486762', 7);
      }
    }
    const walls: readonly (readonly [Point, Point])[] = [[left, at(-0.95, 0)], [at(0.95, 0), right],
      [right, backRight], [backRight, backLeft], [backLeft, left]];
    for (const [start, end] of walls) {
      drawWallRun(surface, start, end, outer, finish, outerHeight, fort);
    }
    if (fort || outer === 'timber') for (const point of fort >= 2 ? court : [left, right]) {
      const radius = 0.54 + fort * 0.17;
      const height = 2.33 + fort * 0.39;
      if (outer === 'stone') bastion(surface, point, radius, height, finish);
      else woodenWatchtower(surface, point, radius, height, outer === 'timber', angle);
    }
    if (!imperial && profile && level >= 5 && fort >= 2 && settlementHasInnerWall({ id: city.id, development: {
      level, districts: profile.districts, portLevel: profile.portLevel, project: null,
    } })) {
      const inner = settlementWallMaterial(city.id, level, fort, 'inner');
      const innerGate = at(0, 3.28);
      const innerHalf = 3.63;
      const ring = [at(-innerHalf, 3.28), at(innerHalf, 3.28), at(innerHalf, 8.53), at(-innerHalf, 8.53)];
      const dry = ring.every((a, index) => {
        const b = ring[(index + 1) % ring.length];
        return [0, 0.25, 0.5, 0.75].every((t) => Number.isFinite(landCost([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t])));
      });
      if (dry) {
        const innerFinish = wallFinish(inner, 'inner', imperial);
        const innerHeight = settlementWallHeight(level, fort, inner) * 0.93;
        const lines: readonly (readonly [Point, Point])[] = [[ring[0], at(-0.72, 3.28)], [at(0.72, 3.28), ring[1]],
          [ring[1], ring[2]], [ring[2], ring[3]], [ring[3], ring[0]]];
        for (const [start, end] of lines) drawWallRun(surface, start, end, inner, innerFinish, innerHeight, fort);
        gateLeaf(surface, offset(innerGate, -0.74, 0, angle), angle, 1.48, 1, innerFinish, inner, 0.92);
      }
    }
    gateLeaf(surface, at(-0.95, 0), angle, 1.9, 1, finish, outer, outerHeight / 2.12);
    if (outer === 'timber') timberRoof(surface, city.gate, 2.76, 0.99, outerHeight - 0.12, outerHeight + 0.37, '#684B43', angle);
    if (city.dock) dockScene(surface, city.gate, city.dock, !!profile, profile?.portLevel, portLandingPoint(city));
    if (imperial) palaceScene(surface, city.gate, angle, inside);
    else if (!profile) settlementScene(surface, city.type, city.gate, angle, inside);
    else campaignKeep(surface, at(0, 5.79), angle, profile.level);
    if (!profile) continue;

    const damage = profile.damage ?? {};
    recordDamage(at(1.7, 0.6), damage.walls, { height: outerHeight * 0.8 });
    recordDamage(at(-1.6, 6.15), damage.keep, { height: 1.65 + level * 0.67 });
    if (city.dock) recordDamage(city.dock, damage.port, { height: 0.44, wet: true });
    const districts = (['barracks', 'sword-school', 'spear-school', 'forge', 'stables', 'workshop', 'works'] as const).flatMap((district) => {
      const rank = profile.districts[district];
      return rank || damage[district] ? [{ district, rank: rank ?? 0 }] : [];
    });
    const market = city.type === 'marketTown' || !!city.dock || (profile.marketLevel ?? 1) > 1;
    const layout = [
      ...(market ? [{ district: 'market' as const, rank: profile.marketLevel ?? 1 }] : []),
      ...(profile.uniqueLevel || damage.unique ? [{ district: 'unique' as const, rank: profile.uniqueLevel ?? 0 }] : []),
      ...districts,
    ];
    const occupied: Point[] = [];
    for (const { district, rank } of layout) {
      const lots = district === 'market' ? [[-6.8, 2.9], [6.8, 2.9], [-7.3, 5.7], [7.3, 5.7]]
        : [[-6.8, 7.5], [6.8, 7.5], [-2.45, 10.64], [2.45, 10.64], [-7.5, 3.24], [7.5, 3.24]];
      const spare = [[-7.5, 11.6], [7.5, 11.6], [-3.45, 14.0], [3.45, 14.0], [-9.0, -0.95], [9.0, -0.95]];
      for (const available of [1, 0.75]) {
        const clearance = (district === 'market' ? 1.60 : 1.50) * available;
        const closer = available < 1 ? [[-3.1, 2.2], [3.1, 2.2], [-3.5, 8.6], [3.5, 8.6]] : [];
        const location = [...lots, ...spare, ...closer].map(([x, y]) => at(x, y)).find((point) => {
          if (occupied.some((neighbor) => distance(neighbor, point) < 3.78) ||
            atlas.provinces.some((neighbor) => neighbor.id !== city.id && distance(neighbor.gate, point) < 5.6)) return false;
          return [-1, 0, 1].every((x) => [-1, 0, 1].every((y) => {
            const sample = offset(point, x * 1.38 * clearance, y * clearance, angle);
            const cost = landCost(sample);
            return Number.isFinite(cost) && (x !== 0 || y !== 0 || cost !== 0.7);
          }));
        });
        if (!location) continue;
        if (rank) campaignDistrict(surface, location, angle, district, rank, available);
        const scar = rank ? offset(location, 0, (1.14 + rank * 0.13) * inside * available, angle) : location;
        recordDamage(scar, damage[district], { height: rank ? 1.04 + rank * 0.19 : 0.42, ruin: !rank });
        occupied.push(location);
        break;
      }
    }
    if (damage.irrigation) {
      const point = [[-4.9, 0.5], [4.9, 0.5], [2.4, -2.35], [-2.4, -2.35]].map(([x, y]) => at(x, y))
        .find((point) => Number.isFinite(landCost(point)) && occupied.every((lot) => distance(point, lot) >= 2.8));
      if (point) recordDamage(point, damage.irrigation, { ruin: true, wet: true });
    }
  }
  const mesh = surface.mesh('Campaign city models', scene, material);
  mesh.freezeWorldMatrix();
  return mesh;
}
