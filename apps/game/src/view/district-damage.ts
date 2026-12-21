import type { Scene } from '@babylonjs/core/scene';
import {
  landCost, settlementLaneAt, settlementObstructs, type Point, type RealmCityDamage, type SettlementPlan,
} from '@crownmere/simulation';
import { boardMaterial, distance, isWithin, offset, rng, Surface, type BoardBounds } from './geometry';

export type CityDamageVisual = Readonly<RealmCityDamage>;
type DamagedQuarter = keyof CityDamageVisual;

export interface DistrictDamageSite {
  point: Point;
  severity: number;
  height?: number;
  ruin?: boolean;
  wet?: boolean;
}

const rubble = ['#50463A', '#786854', '#69584A', '#9E8868'];
const ashes = ['#51463A', '#605243', '#72634F'];

export function drawDistrictDamage(surface: Surface, site: DistrictDamageSite, size = 1) {
  const { point, severity, ruin, wet } = site;
  const strength = severity;
  const random = rng(Math.round(point[0] * 4621 + point[1] * 7953));
  const radius = (0.63 + strength * 0.62) * size;
  const angle = random() * Math.PI;
  surface.disc(point, radius, 0.242, wet ? '#5D6558' : '#5D4C3D', 8, 0.72);
  surface.disc(offset(point, radius * 0.27, -radius * 0.23, angle), radius * 0.67, 0.246,
    wet ? '#676B55' : '#514338', 7, 0.62);
  if (ruin) {
    for (const side of [-1, 1]) {
      const foundation = offset(point, side * radius * 0.65, 0, angle);
      surface.box(foundation, radius * 0.32, radius * 1.27, 0.231, size * (0.31 + random() * 0.24), '#726353', angle);
      surface.box(offset(foundation, 0.08, -0.37 * radius, angle), radius * 0.30, radius * 0.34, 0.29, size * 0.69, '#8D7860', angle);
    }
  }
  const fragments = ruin ? 9 : 4 + Math.round(2 * strength);
  for (let index = 0; index < fragments; index += 1) {
    const piece = offset(point, (random() - 0.5) * radius * 1.8, (random() - 0.5) * radius * 1.15, angle);
    const width = (0.13 + random() * 0.18) * size;
    surface.box(piece, width, width * (0.48 + random() * 0.56), 0.246, 0.263 + random() * 0.21 * size,
      (wet ? ashes : rubble)[index % (wet ? ashes.length : rubble.length)], random() * Math.PI);
  }
  if (!wet && strength > 0.22) {
    for (const side of [-1, 1]) {
      const ember = offset(point, side * radius * 0.24, side * radius * 0.17, angle);
      surface.disc(ember, 0.10 * size, 0.25, side === 1 ? '#A96A42' : '#BD8955', 5, 0.65);
    }
  }
}

export function drawDistrictSmoke(scene: Scene, sites: readonly DistrictDamageSite[], bounds: BoardBounds,
  heightAt: (point: Point) => number, scale: number) {
  if (!sites.length) return undefined;
  const material = boardMaterial(scene);
  material.name = 'Damaged-quarter smoke';
  material.disableDepthWrite = true;
  const surface = new Surface(bounds);
  for (const { point, severity, height = 0.62, wet } of sites) {
    const random = rng(Math.round(point[0] * 3287 + point[1] * 6829));
    const strength = severity;
    const size = scale * (0.91 + strength * 0.54);
    const base = heightAt(point) + height;
    const axis = 0.25 + random() * 0.85;
    const puffs = wet ? 4 : 6;
    for (let index = 0; index < puffs; index += 1) {
      const travel = index / (puffs - 1);
      const center = offset(point, size * (0.09 + travel * travel * 2.45), size * (random() - 0.5) * 0.44, axis);
      const radius = size * (0.46 + travel * 0.59) * (0.87 + random() * 0.25);
      const altitude = base + size * (0.40 + index * (wet ? 0.58 : 0.78));
      const alpha = (0.45 + 0.24 * strength) * (1 - travel * 0.59) * (wet ? 0.73 : 1);
      const lower = [center[0], center[1], altitude - radius * 0.68] as const;
      const upper = [center[0] + radius * 0.17, center[1] + radius * 0.08, altitude + radius * 0.63] as const;
      const equator = Array.from({ length: 6 }, (_, index) => {
        const angle = axis + index * Math.PI / 3;
        const [x, y] = offset(center, radius * (0.81 + random() * 0.26), 0, angle);
        return [x, y, altitude + radius * (random() - 0.5) * 0.30] as const;
      });
      for (let side = 0; side < equator.length; side += 1) {
        const from = equator[side], to = equator[(side + 1) % equator.length];
        surface.triangle(lower, from, to, wet ? '#75867F' : '#4C4944', alpha * 0.73);
        surface.triangle(upper, to, from, wet ? '#C3CCC0' : travel > 0.4 ? '#B7B5A7' : '#78756B', alpha);
      }
    }
  }
  const mesh = surface.mesh('Damaged-quarter smoke plumes', scene, material);
  mesh.freezeWorldMatrix();
  return mesh;
}

export function tacticalDamageSites(plan: SettlementPlan, damage: CityDamageVisual, bounds: BoardBounds): DistrictDamageSite[] {
  const wards = new Map<DamagedQuarter, { center: Point; entrance?: Point }>();
  for (const district of plan.districts) wards.set(district.kind, district);
  const market = plan.markets[0];
  if (market) wards.set('market', market);
  if (plan.unique?.center) wards.set('unique', { center: plan.unique.center, entrance: plan.unique.entrance });
  const footprint = plan.fortifications?.perimeter ?? plan.court;
  const radius = footprint.reduce((max, point) => Math.max(max, distance(point, plan.objective)), 5);
  const facing = Math.atan2(plan.facing[1], plan.facing[0]);
  const sites: DistrictDamageSite[] = [];
  for (const [kind, severity] of Object.entries(damage) as [DamagedQuarter, number][]) {
    if (!(severity > 0)) continue;
    const ward = wards.get(kind);
    if (ward) {
      const point = ward.entrance
        ? [ward.entrance[0] * 0.61 + ward.center[0] * 0.39, ward.entrance[1] * 0.61 + ward.center[1] * 0.39] as const
        : ward.center;
      if (isWithin(point, bounds)) sites.push({ point, severity, height: 1.2 });
      continue;
    }
    if (kind === 'walls' || kind === 'keep') {
      const point = kind === 'walls' ? plan.gate : plan.citadel.origin;
      if (isWithin(point, bounds)) sites.push({ point, severity, height: kind === 'walls' ? 2.1 : 3.2 });
      continue;
    }
    if (kind === 'port' && plan.port) {
      const point = plan.port.shore;
      if (isWithin(point, bounds)) sites.push({ point, severity, wet: true });
      continue;
    }
    const wet = kind === 'irrigation' || kind === 'port';
    const search = wet && plan.port ? plan.port.shore : plan.objective;
    const distances = wet && plan.port ? [3.8, 6, 9.4] : [radius + 2.2, radius + 5.3, radius + 8.7, radius * 0.72];
    for (const distanceFromTown of distances) {
      const location = Array.from({ length: 16 }, (_, index) => offset(search, distanceFromTown, 0, facing + index * Math.PI / 8))
        .find((point) => isWithin(point, bounds, -2) && sites.every((site) => distance(site.point, point) > 3.2)
          && [[0, 0], [1.1, 0], [-1.1, 0], [0, 1.1], [0, -1.1]].every(([x, y]) => {
            const probe = offset(point, x, y);
            return Number.isFinite(landCost(probe)) && !settlementObstructs(plan, probe) && !settlementLaneAt(plan, probe);
          }));
      if (location) {
        sites.push({ point: location, severity, ruin: true, wet });
        break;
      }
    }
  }
  return sites;
}
