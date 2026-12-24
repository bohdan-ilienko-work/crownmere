import type { Point } from './atlas';
import type { Road } from './atlas-layout';
import { ringContains } from './settlement-fortifications';
import { neighborhoodLayout } from './settlement-neighborhoods';
import { add, clamp, closestOnSegment, distance, lineDistance, rectangle, segmentHits, wardOutline } from './settlement-plan-geometry';
import type { Box, Frame } from './settlement-plan-geometry';
import type { SettlementBuilding, SettlementCourtWard, SettlementLane, SettlementNeighborhood, SettlementProfile } from './settlement-plan-model';
import { dryLine } from './settlement-plan-site';
import type { fortifiedSite } from './settlement-plan-site';

interface TownPlannerInput {
  site: ReturnType<typeof fortifiedSite>;
  cityId: string;
  profile: SettlementProfile;
  insideLots: readonly Point[];
  sides: readonly number[];
  roads: readonly Road[];
  harborObstacles: readonly (readonly Point[])[];
  occupied: Box[];
  buildings: SettlementBuilding[];
  lanes: SettlementLane[];
  neighborhoods: SettlementNeighborhood[];
  wards: SettlementCourtWard[];
  parcel(across: number, inward: number, angle: number, frame?: Frame): Frame;
  freeLot(across: number, inward: number, width: number, depth: number, gap?: number,
    inside?: boolean | 'inner', rotation?: number): Box | undefined;
  addBuilding(kind: SettlementBuilding['kind'], across: number, inward: number, width: number, depth: number,
    height: number, role?: SettlementBuilding['role'], frame?: Frame): { building: SettlementBuilding };
  connectBlock(entrance: Point, maxGap?: number, approach?: Point, frontageDepth?: number): SettlementLane | undefined;
}

export function settlementTownPlanner({ site, cityId, profile, insideLots, sides, roads, harborObstacles, occupied, buildings,
  lanes, neighborhoods, wards, parcel, freeLot, addBuilding, connectBlock }: TownPlannerInput) {
  const { at, court, courtDepth, courtWidth, enclosure, expanded, facing, gate, imperial, level, objectiveDepth, outer, serial, tier } = site;

  function fillCourtWards() {
    const purpose: SettlementCourtWard['purpose'][] = profile === 'coast' ? ['stores', 'guard', 'workyard', 'homes', 'garden']
      : profile === 'ridge' ? ['guard', 'workyard', 'garden', 'stores', 'homes']
        : profile === 'river' ? ['stores', 'homes', 'guard', 'garden', 'workyard']
          : ['guard', 'homes', 'stores', 'garden', 'workyard'];
    const goal = expanded ? Math.min(14, level + Math.round(courtWidth * courtDepth / 540))
      : Math.min(7, level + Number(imperial));
    const courtLots = [...insideLots, ...insideLots.map(([x, y]): Point => [x + 0.96, y - 0.63])]
      .filter(([across]) => Math.abs(across) > 4.4);
    const nearby = courtLots.map(([across, inward]) => ({ across, inward, distance: lotStreetDistance([across, inward], 4.6) }))
      .filter(({ distance }) => distance < 10);
    const wing = (side: number, inner: boolean) => nearby
      .filter(({ across, inward }) => Boolean(enclosure && ringContains(at(across, inward), enclosure)) === inner)
      .sort((a, b) => Number(a.across * side < 0) - Number(b.across * side < 0)
        || a.distance - b.distance || Math.abs(a.inward - objectiveDepth) - Math.abs(b.inward - objectiveDepth));
    for (let index = 0; index < goal; index += 1) {
      const inner = index === 1 && Boolean(enclosure) && level >= 5;
      const kind = inner ? 'garden' : purpose[index % purpose.length];
      const sign = sides[index % 2];
      const outerLots = wing(sign, false);
      const innerLots = wing(sign, true);
      const chosen = (inner ? placeCourtWard(kind, innerLots, 'inner') : undefined)
        ?? placeCourtWard(kind, outerLots, true)
        ?? (enclosure && !inner ? placeCourtWard(kind, innerLots, 'inner') : undefined)
        ?? placeCourtWard(kind, outerLots, true, true)
        ?? (enclosure ? placeCourtWard(kind, innerLots, 'inner', true) : undefined);
      if (chosen) wards.push(chosen);
      else if (index >= 1 && !inner && !expanded) break;
    }
  }

  function placeCourtWard(purpose: SettlementCourtWard['purpose'],
    sites: readonly { across: number; inward: number }[], chamber: true | 'inner', alcove = false): SettlementCourtWard | undefined {
    const scales = alcove ? [1.0, 0.83] : level <= 2 ? [0.83, 0.63] : [1, 0.8, 0.62, 0.48];
    for (const scale of scales) {
      const width = (alcove ? 2.45 : level >= 5 ? 7.15 : level >= 3 ? 5.9 : 5.25) * scale;
      const depth = (alcove ? 2.55 : level >= 5 ? 6.3 : level >= 3 ? 5.25 : 4.7) * scale;
      const margin = 0.22 * scale;
      for (const { across, inward } of sites) for (const turn of [-Math.sign(across) * Math.PI / 2, 0, Math.PI]) {
        const rotation = turn + ((serial + wards.length * 3) % 7 - 3) * .044;
        const bounds = freeLot(across, inward, width, depth, alcove ? .29 : .52, chamber, rotation);
        if (!bounds) continue;
        const shape = parcel(across, inward, rotation);
        const front = -depth / 2;
        const entrance = shape(0, front);
        const yardDepth = depth * (purpose === 'garden' ? .74 : .48);
        const yard = rectangle(shape, 0, front + margin + yardDepth / 2, width * .83, yardDepth);
        const frontage = shape(0, front + .83);
        const axis = add(frontage, entrance, -1);
        const heading: Point = [axis[0] / .83, axis[1] / .83];
        const start = buildings.length;
        const insideWidth = width - margin * 2;
        const back = depth * .275;
        const buildingDepth = depth * (purpose === 'garden' ? .20 : .39);
        const role = purpose === 'stores' ? 'annex' : purpose === 'workyard' ? 'workyard'
          : purpose === 'homes' ? 'court-house' : 'longhouse';
        const houseHeight = 1.26 + tier * .29 + ((serial + wards.length) % 3) * .20;
        if (alcove) {
          addBuilding('house', insideWidth * .12, back, insideWidth * .77, buildingDepth, houseHeight * .74, role, shape);
        } else if (purpose === 'garden') {
          addBuilding('house', insideWidth * .31, depth * .34, insideWidth * .28, buildingDepth, houseHeight * .74, 'annex', shape);
        } else {
          const sign = sides[wards.length % 2];
          addBuilding('house', sign * insideWidth * .21, back, insideWidth * .50, buildingDepth, houseHeight, role, shape);
          addBuilding('house', -sign * insideWidth * .31, back + depth * .033, insideWidth * .26, buildingDepth * .75,
            houseHeight * .73, purpose === 'homes' ? 'rowhouse' : 'annex', shape);
        }
        const street = connectBlock(entrance, 13, heading, alcove ? 0.62 : 1.15);
        if (!street) {
          buildings.length = start;
          continue;
        }
        const outline = rectangle(shape, 0, 0, width, depth);
        occupied.push(bounds);
        lanes.push(street);
        return { center: shape(0, 0), purpose, tier, entrance, yard, outline,
          buildingIds: buildings.slice(start).map(({ id }) => id) };
      }
    }
  }

  function fillStreetFronts() {
    const approaches = roads.filter(({ from, to }) => from === cityId || to === cityId);
    const localStreets = lanes.filter(({ centerline }) => centerline.length >= 2 && centerline
      .some((point) => distance(point, gate) < courtWidth * 0.7 + 7));
    const streets = [...approaches, ...localStreets];
    const parcels = streets.flatMap(({ centerline, width }, streetIndex) => {
      return centerline.slice(1).flatMap((end, index) => {
        const start = centerline[index];
        const length = distance(start, end);
        const separation = streetIndex < approaches.length ? 4.65 : 5.6;
        const samples = Math.floor(length / separation);
        if (!samples) return [];
        const along: Point = [(end[0] - start[0]) / length, (end[1] - start[1]) / length];
        return Array.from({ length: samples }, (_, step) => {
          const progress = (step + 0.5) * length / samples;
          return { edge: add(start, along, progress), along, width, streetIndex, step };
        });
      });
    }).filter(({ edge }) => distance(edge, gate) >= 5.5 && distance(edge, gate) <= (imperial ? 44 : 33));
    parcels.sort((a, b) => distance(a.edge, gate) - distance(b.edge, gate) || a.streetIndex - b.streetIndex);
    const desired = level >= 4 ? level * (imperial ? 4 : 3) : level + 1;
    let placed = 0;
    for (const { edge, along, width: streetWidth, streetIndex, step } of parcels) {
      if (placed >= desired) break;
      const variant = (serial + streetIndex * 3 + step) % 7;
      const totalWidth = variant < 3 ? 5.2 + variant * 0.52 : 3.15 + (variant - 2) * 0.39;
      const totalDepth = variant < 3 ? 3.1 : 2.45 + variant * 0.095;
      for (const bank of sides) {
        const normal: Point = [-along[1] * bank, along[0] * bank];
        const center = add(edge, normal, streetWidth / 2 + totalDepth / 2 + (variant % 2 ? 0.97 : 1.24));
        const dx = center[0] - gate[0];
        const dy = center[1] - gate[1];
        const across = dy * facing[0] - dx * facing[1];
        const inward = dx * facing[0] + dy * facing[1];
        const rotation = Math.atan2(normal[0] * -facing[1] + normal[1] * facing[0], normal[0] * facing[0] + normal[1] * facing[1]);
        const plot = parcel(across, inward, -rotation);
        const doorway = plot(0, -totalDepth / 2 - 0.18);
        const inside = ringContains(center, outer ?? court);
        const bounds = freeLot(across, inward, totalWidth, totalDepth, 0.46, inside, -rotation);
        if (!bounds || !dryLine([doorway, edge], 0.43)
          || buildings.some(({ footprint }) => segmentHits(doorway, edge, footprint))
          || harborObstacles.some((footprint) => segmentHits(doorway, edge, footprint))) continue;
        occupied.push(bounds);
        const height = 1.45 + level * 0.31 + variant * 0.14;
        if (variant < 3) {
          const wing = totalWidth * (variant === 2 ? 0.38 : 0.29);
          const main = totalWidth - wing;
          const sign = variant % 2 ? -1 : 1;
          addBuilding('house', -sign * wing / 2, 0, main, totalDepth, height,
            variant === 0 ? 'street-shop' : 'longhouse', plot);
          addBuilding('house', sign * main / 2, variant === 1 ? 0.15 : 0.45, wing, totalDepth * 0.67,
            height * 0.68, 'annex', plot);
        } else {
          addBuilding('house', 0, 0, totalWidth, totalDepth, height,
            variant % 2 ? 'street-shop' : 'longhouse', plot);
        }
        lanes.push({ centerline: [edge, doorway], width: variant < 3 ? 0.94 : 0.78 });
        placed++;
      }
    }
  }

  function placeNeighborhood(style: SettlementNeighborhood['style'], sites: readonly Point[], inside: boolean,
    riverside = false): SettlementNeighborhood | undefined {
    const seen = new Set<string>();
    for (const scale of [1, 0.87, 0.74, 0.63, 0.54, 0.46]) {
      const desired = (imperial ? [12, 8, 10, 5, 10, 8, 5, 12] : [8, 5, 10, 8, 3])[neighborhoods.length];
      const count = Math.min(desired, scale >= 0.74 ? 12 : scale >= 0.54 ? 8 : 5);
      const seed = serial + neighborhoods.length * 5 + (style === 'shops' ? 1 : 0);
      const layout = neighborhoodLayout(seed, count);
      const plotWidth = (count > 8 ? 12.35 : 10.1) * scale;
      const plotDepth = 11.6 * scale;
      const ordered = sites.map((site) => ({ site, streetDistance: lotStreetDistance(site, plotDepth) }))
        .filter(({ streetDistance }) => streetDistance <= (riverside ? 26 : 18))
        .sort((a, b) => riverside ? Number(a.site[0] > -29) - Number(b.site[0] > -29) || a.streetDistance - b.streetDistance
          : a.streetDistance - b.streetDistance);
      for (const { site: [across, inward] } of ordered) {
        const key = `${across}:${inward}:${scale}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const angle = streetAngle(at(across, inward - plotDepth / 2));
        for (const rotation of [angle, -angle * 0.68, 0]) {
          const block = parcel(across, inward, rotation);
          const alleys = layout.alley.map(([x, y]) => block(x * scale, y * scale));
          const entrance = alleys[0];
          const frontage = alleys[1];
          const approach = add(frontage, entrance, -1);
          const length = distance(entrance, frontage);
          const alleyHeading: Point = [approach[0] / length, approach[1] / length];
          const footprint = freeLot(across, inward, plotWidth, plotDepth, 0.8, inside, rotation);
          if (!footprint) continue;
          const newBuildings = buildings.length;
          const ids: string[] = [];
          for (const [index, [x, y, width, depth, turn, connected]] of layout.homes.entries()) {
            const role = connected ?? (y < -2.6 && style === 'shops' ? 'street-shop'
              : width > 2.7 ? 'longhouse' : style === 'rowhouses' ? 'rowhouse' : 'court-house');
            const height = (1.6 + level * 0.23 + ((serial + index * 3) % 5) * 0.3)
              * (0.57 + 0.43 * scale) * (connected ? 0.64 : 1);
            const local = parcel(x * scale, y * scale, turn, block);
            ids.push(addBuilding('house', 0, 0, width * scale, depth * scale, height, role, local).building.id);
          }
          const street = connectBlock(entrance, riverside ? 26 : 20, alleyHeading);
          if (!street) {
            buildings.length = newBuildings;
            continue;
          }
          occupied.push(footprint);
          lanes.push(street, { centerline: alleys, width: Math.max(0.68, 1.35 * scale) });
          const center = block(0, 0);
          const yard = layout.yard.map(([x, y]) => block(x * scale, y * scale));
          const shape = [...buildings.slice(newBuildings).flatMap(({ footprint }) => footprint), ...yard, entrance];
          const outline = wardOutline(shape.map((point) => add(point, add(point, center, -1), 0.045)));
          return { center, outline, entrance, yard, buildingIds: ids, style };
        }
      }
    }
  }

  function lotStreetDistance([across, inward]: Point, plotDepth: number): number {
    const frontage = at(across, inward - plotDepth / 2 - 1.15);
    return [...roads, ...lanes].reduce((minimum, { centerline }) => Math.min(minimum, lineDistance(frontage, centerline)), Infinity);
  }

  function streetAngle(entrance: Point): number {
    const streets = [...lanes, ...roads].flatMap(({ centerline }) =>
      centerline.slice(1).map((end, index) => ({ start: centerline[index], end })));
    let bestDistance = Infinity;
    let rotation = 0;
    for (const { start, end } of streets) {
      if (distance(start, end) < 0.45) continue;
      const gap = distance(entrance, closestOnSegment(entrance, start, end));
      if (gap >= bestDistance) continue;
      const [x, y] = add(end, start, -1);
      const forward = x * facing[0] + y * facing[1];
      const sideways = y * facing[0] - x * facing[1];
      rotation = Math.atan2(forward, sideways);
      if (rotation > Math.PI / 2) rotation -= Math.PI;
      if (rotation < -Math.PI / 2) rotation += Math.PI;
      bestDistance = gap;
    }
    const variation = ((serial + neighborhoods.length * 3) % 7 - 3) * 0.041;
    return clamp(rotation * 0.64 + variation, -0.39, 0.39);
  }

  return { fillCourtWards, fillStreetFronts, placeNeighborhood };
}
