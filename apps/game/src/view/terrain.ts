import { drawCampaignFarms } from './campaign-farms';
import { drawCampaignRidge } from './campaign-ridges';
import { color, distance, isWithin, joinRing, rng, Surface, tint } from './geometry';
import type { BoardBounds } from './geometry';
import { settlementPaving } from './settlement-paving';
import { drawTacticalCamp } from './tactical-camp';
import { drawTacticalGroundDetails } from './tactical-ground-detail';
import { drawTacticalLand } from './tactical-relief';
import type { tacticalRelief } from './tactical-relief';
import { tacticalVegetation } from './tactical-vegetation';
import { drawTerrainCities } from './terrain-city-models';
import { bankDetails, drawTacticalCrag, foliageMeshes } from './terrain-cover';
import type { Elevation } from './terrain-cover';
import { drawCrossings } from './terrain-crossings';
import { continentalGround, groundTiles, oceanTiles, woodlandGround } from './terrain-ground';
import { areaOf } from './terrain-ownership';
import { drawRiverMouth, waterAndRoads } from './terrain-river-details';
import { contains, extents, forestAreas, forestAt, intersects, landAreas } from './terrain-spatial';
import type { Material } from '@babylonjs/core/Materials/material';
import type { Scene } from '@babylonjs/core/scene';
import {
  atlas, cityCourtyard, landCost, landscape, riverMouths, settlementElevation, settlementElevationBounds,
  settlementLaneAt, settlementObstructs, tacticalCampContains, tributaryWidth, worldCoastlines,
} from '@crownmere/simulation';
import type { Point, SettlementPlan, TacticalCampPlan } from '@crownmere/simulation';

export { boardSurfaceHeight } from './terrain-crossings';
export { drawCampaignCities, type CampaignCityProfile } from './terrain-city-models';
export type { GateVisual } from './settlement-fortification-models';
export { WORLD_BOUNDS } from './terrain-spatial';
export { drawOwnership } from './terrain-ownership';
export type { ProvinceColor } from './terrain-ownership';

export function battleBackdrop(bounds: BoardBounds, aspect: number, verticalProjection: number): BoardBounds {
  const width = bounds.maxX - bounds.minX;
  const height = bounds.maxY - bounds.minY;
  // Reserve enough painted terrain for a live landscape/portrait resize at the same camera scale.
  const wide = Math.max(3, Math.min(5, aspect));
  const tall = Math.min(0.45, Math.max(0.25, aspect));
  const marginX = Math.max(24, (height * wide * verticalProjection * 1.08 - width) / 2 + width * 0.1);
  const marginY = Math.max(24, (width * 1.08 / (tall * verticalProjection) - height) / 2 + height * 0.1);
  return { minX: bounds.minX - marginX, minY: bounds.minY - marginY,
    maxX: bounds.maxX + marginX, maxY: bounds.maxY + marginY };
}

function tacticalPerimeter(surface: Surface, { minX, minY, maxX, maxY }: BoardBounds) {
  const corners: readonly Point[] = [[minX, minY], [maxX, minY], [maxX, maxY], [minX, maxY]];
  for (let index = 0; index < corners.length; index += 1) {
    const [x, y] = corners[index];
    const [nextX, nextY] = corners[(index + 1) % corners.length];
    const length = Math.hypot(nextX - x, nextY - y);
    const [dx, dy] = [(nextX - x) / length, (nextY - y) / length];
    for (let travel = 0; travel < length; travel += 5.6) {
      const end = Math.min(travel + 2.4, length);
      surface.ribbon([[x + dx * travel, y + dy * travel], [x + dx * end, y + dy * end]], 0.15, 0.176, '#D7CFAD');
    }
  }
}

function cityGround(surface: Surface, bounds: BoardBounds, plan: SettlementPlan, elevation: (point: Point) => number) {
  const hill = settlementElevationBounds(plan);
  const step = 1.15;
  const sample = (x: number, y: number) => {
    const random = rng(Math.round(x * 9277 + y * 6803 + 81));
    const point: Point = [x + (random() - 0.5) * step * 0.48, y + (random() - 0.5) * step * 0.48];
    return { point, dry: Number.isFinite(landCost(point)), height: elevation(point) };
  };
  const startX = Math.floor(Math.max(bounds.minX, hill.minX) / step) * step;
  const startY = Math.floor(Math.max(bounds.minY, hill.minY) / step) * step;
  const endX = Math.min(bounds.maxX, hill.maxX);
  const endY = Math.min(bounds.maxY, hill.maxY);
  const landAroundHill = landAreas.filter(({ bounds: area }) => intersects(area, hill));
  const hillStone = color(plan.profile === 'coast' ? '#9B947E' : plan.profile === 'ridge' ? '#888779' : '#A79070');
  for (let x = startX; x <= endX; x += step) {
    for (let y = startY; y <= endY; y += step) {
      const points = [sample(x, y), sample(x + step, y), sample(x + step, y + step), sample(x, y + step)];
      const center: Point = [x + step / 2, y + step / 2];
      const land = landAroundHill.find(({ ring, bounds: area }) => isWithin(center, area) && contains(center, ring));
      if (!land) continue;
      const forest = forestAt(center, forestAreas);
      const { base, moist } = continentalGround[land.id];
      const humidity = 0.5 + 0.21 * Math.sin(x * 0.018 + y * 0.011) + 0.18 * Math.cos(y * 0.019 - x * 0.009);
      const broad = 0.06 * (Math.cos(x * 0.037 + y * 0.029) + Math.sin(y * 0.043 - x * 0.012));
      const natural = color(base).scale(1 - humidity * 0.39).add(color(moist).scale(humidity * 0.39));
      const pigment = forest ? woodlandGround[forest.palette] : natural;
      const [northwest, northeast, southeast, southwest] = points;
      const eastward = (northeast.height + southeast.height - northwest.height - southwest.height) / (step * 2);
      const southward = (southeast.height + southwest.height - northeast.height - northwest.height) / (step * 2);
      const grade = Math.hypot(eastward, southward);
      const rock = Math.min(0.82, Math.max(0, (grade - 0.10) * 3.4));
      for (const [a, b, c] of [[points[0], points[1], points[3]], [points[1], points[2], points[3]]]) {
        if (!(a.dry && b.dry && c.dry) || a.height + b.height + c.height < 0.003) continue;
        const face = (point: Point): Elevation => [point[0], point[1], 0.035];
        const height = Math.max(a.height, b.height, c.height);
        const exposure = (eastward * 0.22 + southward * 0.19) * Math.min(1, height * 4);
        const seams = Math.sin((a.height + b.height + c.height) * 1.65 + x * 0.13 - y * 0.17) * 0.085;
        const shade = color(pigment).scale(1 - rock).add(hillStone.scale(rock * (1 + seams)));
        surface.triangle(face(a.point), face(b.point), face(c.point), tint(shade, 1.04 + broad + exposure));
      }
    }
  }
}

function builtArea(plan: SettlementPlan) {
  const clearAreas = [...plan.citadel.terraces, ...plan.districts.map(({ outline }) => outline),
    ...(plan.markets ?? []).map(({ outline }) => outline), ...(plan.neighborhoods ?? []).map(({ outline }) => outline)];
  const yards = clearAreas.map((ring) => ({ ring, bounds: extents(ring) }));
  const industry = plan.unique?.outline;
  const industryBounds = industry?.length ? extents(industry) : undefined;
  const ramparts = plan.siege?.walls?.map(({ from, to }) => {
    const length = distance(from, to);
    return { from, length, dx: (to[0] - from[0]) / length, dy: (to[1] - from[1]) / length, bounds: extents([from, to]) };
  });
  return (point: Point) => !!(plan.port && distance(point, plan.port.center) < distance(plan.port.shore, plan.port.center) + 6.5)
    || Boolean(industryBounds && isWithin(point, industryBounds, 1.65))
    || settlementLaneAt(plan, point) || settlementObstructs(plan, point)
    || yards.some(({ ring, bounds }) => isWithin(point, bounds) && contains(point, ring))
    || ramparts?.some(({ from, length, dx, dy, bounds }) => {
      if (!isWithin(point, bounds, 1.25)) return false;
      const x = point[0] - from[0];
      const y = point[1] - from[1];
      const run = x * dx + y * dy;
      return run >= -0.5 && run <= length + 0.5 && Math.abs(x * dy - y * dx) < 1.25;
    }) === true;
}

function backdropCourtyards(bounds: BoardBounds, settlement?: SettlementPlan, camp?: TacticalCampPlan) {
  const yards = atlas.provinces.filter(({ id, gate }) => id !== settlement?.cityId && id !== camp?.cityId && isWithin(gate, bounds, 32))
    .map((city) => {
      const ring = cityCourtyard(city);
      return { ring, bounds: extents(ring) };
    });
  if (yards.length) return (point: Point) =>
    yards.some(({ bounds: outline, ring }) => isWithin(point, outline) && contains(point, ring));
}

export function drawTerrain(scene: Scene, material: Material, bounds: BoardBounds, campaign: boolean,
  arena?: BoardBounds, settlement?: SettlementPlan, dynamicCampaignCities = false, relief?: ReturnType<typeof tacticalRelief>,
  camp?: TacticalCampPlan) {
  const surface = new Surface(bounds);
  const elevation = settlement || relief ? (point: Point) => (relief?.height(point) ?? 0)
    + (settlement ? settlementElevation(settlement, point) : 0) : undefined;
  const raised = elevation ? new Surface(bounds, elevation) : surface;
  const inCourtyard = campaign ? undefined : backdropCourtyards(bounds, settlement, camp);
  const settlementArea = settlement ? builtArea(settlement) : undefined;
  const developed = camp || settlementArea || inCourtyard
    ? (point: Point) => Boolean((camp && tacticalCampContains(camp, point)) || settlementArea?.(point) || inCourtyard?.(point))
    : undefined;
  let vegetation: ReturnType<typeof tacticalVegetation>;
  if (campaign) {
    // The camera can pan past the shoreline even with the whole atlas in view.
    const width = bounds.maxX - bounds.minX;
    const oceanBounds = { minX: bounds.minX - width, maxX: bounds.maxX + width,
      minY: bounds.minY - width * 2, maxY: bounds.maxY + width * 2 };
    const ocean = new Surface(oceanBounds);
    oceanTiles(ocean, oceanBounds);
    ocean.mesh('Open sea beyond the atlas', scene, material).freezeWorldMatrix();
  } else {
    oceanTiles(surface, bounds);
  }
  groundTiles(surface, bounds, campaign);
  const farmland = campaign ? drawCampaignFarms(surface, bounds) : undefined;
  if (relief && settlement) {
    // The finer city mesh supplies the mound. Coarse natural-relief triangles stay below it.
    const naturalLand = new Surface(bounds, relief.height);
    drawTacticalLand(naturalLand, relief);
    naturalLand.mesh('Tactical natural relief', scene, material).freezeWorldMatrix();
  } else if (relief) drawTacticalLand(raised, relief);
  if (settlement && elevation) cityGround(raised, bounds, settlement, elevation);
  if (!campaign && arena) {
    const apron = { minX: Math.max(bounds.minX, arena.minX - 18), minY: Math.max(bounds.minY, arena.minY - 18),
      maxX: Math.min(bounds.maxX, arena.maxX + 18), maxY: Math.min(bounds.maxY, arena.maxY + 18) };
    const planted = drawTacticalGroundDetails(raised, apron, developed, elevation);
    vegetation = tacticalVegetation(scene, material, apron, (point) => !!developed?.(point) || planted(point), elevation);
  }
  // The siege plan supplies its own streets and gate approaches inside the curtain.
  waterAndRoads(surface, bounds, campaign, raised, settlement?.musterGrounds && settlement.fortifications?.perimeter,
    settlement ? settlementPaving(settlement).cut : undefined, inCourtyard);
  if (camp) drawTacticalCamp(raised, camp);
  for (const crag of landscape.crags) if (intersects(extents(crag.ring), bounds)) {
    if (campaign) drawCampaignRidge(surface, crag);
    else drawTacticalCrag(raised, crag);
  }
  if (campaign) {
    for (const ring of worldCoastlines) bankDetails(surface, bounds, joinRing(ring), 0.2, Math.sign(areaOf(ring)));
    for (const river of atlas.water.tributaries) bankDetails(surface, bounds, river.centerline.slice(0, -1), tributaryWidth / 2);
    for (const river of landscape.streams) bankDetails(surface, bounds, river.centerline, river.width / 2);
  }
  drawCrossings(surface, bounds, !campaign);
  const models = campaign && dynamicCampaignCities ? { gates: [], wallSections: [], towers: [] }
    : drawTerrainCities(surface, scene, material, bounds, campaign, settlement, raised, elevation, camp);
  if (arena) tacticalPerimeter(raised, arena);
  surface.mesh('Crownmere atlas terrain', scene, material).freezeWorldMatrix();
  if (raised !== surface) raised.mesh('Tactical relief and roads', scene, material).freezeWorldMatrix();
  const outlets = riverMouths.flatMap(({ channels }) => channels).filter(({ ring }) => intersects(extents(ring), bounds));
  if (outlets.length) {
    const mouths = new Surface(bounds);
    for (const outlet of outlets) drawRiverMouth(mouths, outlet);
    mouths.mesh('River mouths', scene, material).freezeWorldMatrix();
  }
  const decor = arena ? {
    minX: Math.max(bounds.minX, arena.minX - 40), minY: Math.max(bounds.minY, arena.minY - 38),
    maxX: Math.min(bounds.maxX, arena.maxX + 40), maxY: Math.min(bounds.maxY, arena.maxY + 38),
  } : bounds;
  foliageMeshes(scene, material, decor, campaign, farmland ?? developed, elevation);
  return { ...models, vegetation };
}
