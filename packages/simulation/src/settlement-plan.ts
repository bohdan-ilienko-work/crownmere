import { atlas, battleWindow } from './atlas';
import type { Point } from './atlas';
import { cityMarketLevel, cityProjectName, cityUniqueDistrict, districtTypes, provinceSpecialty } from './realm-development';
import type { DistrictType } from './realm-development';
import type { RealmCity } from './realm-model';
import { ringContains, ringDistance } from './settlement-fortifications';
import { reserveMusterGrounds } from './settlement-muster-grounds';
import { add, bastionOutline, boxOf, boxesOverlap, closestOnSegment, distance, inFootprint, lineDistance,
  outlinesCross, rectangle, sampleFootprint, segmentCrosses, segmentHits } from './settlement-plan-geometry';
import type { Box, Frame } from './settlement-plan-geometry';
import type { SettlementBuilding, SettlementCourtWard, SettlementDistrict, SettlementLane, SettlementMarket,
  SettlementNeighborhood, SettlementPlan } from './settlement-plan-model';
import { planWallSections, settlementSiege } from './settlement-plan-siege';
import { dryLine, fortifiedSite, profileOf } from './settlement-plan-site';
import { invalidateSettlementObstacles } from './settlement-plan-terrain';
import { settlementTowerStrength, settlementWallMaterial } from './settlement-plan-walls';
import { settlementTownPlanner } from './settlement-plan-town';
import { planSettlementPort } from './settlement-port';

export type { SettlementWall, SettlementWallLayer, SettlementWallMaterial, SettlementWallRing, SettlementWallSegment } from './settlement-fortifications';
export type { SettlementBastion, SettlementBuilding, SettlementCourtWard, SettlementDistrict, SettlementLane, SettlementMarket,
  SettlementNeighborhood, SettlementPlan, SettlementProfile, SettlementSiege, SettlementSiegeEntry, SettlementWallPosition } from './settlement-plan-model';
export { settlementHasInnerWall } from './settlement-plan-site';
export { settlementBlocksSight, settlementElevation, settlementElevationBounds, settlementLaneAt,
  settlementObstructs, tacticalSettlementTerrain } from './settlement-plan-terrain';
export { settlementGateStrengthFactor, settlementTowerStrength, settlementWallHeight, settlementWallMaterial,
  settlementWallNames, settlementWallSectionStrength } from './settlement-plan-walls';
export type { SettlementPort } from './settlement-port';

export function planSettlement(city: Pick<RealmCity, 'id' | 'development'>): SettlementPlan {
  const site = fortifiedSite(city);
  const { place, gate, level, ranks, serial, facing, at, wallRank, tier, imperial, dry, keepWidth, keepDepth,
    hallHeight, courtWidth, courtDepth, court, outer, wallElevation, layers, innerFront, objectiveDepth, keepCenter,
    enclosure, anchorInWard, expanded } = site;
  const profile = profileOf(place);
  const parcel = (across: number, inward: number, angle: number, frame: Frame = at): Frame => {
    const cosine = Math.cos(angle);
    const sine = Math.sin(angle);
    return (x, y) => frame(across + x * cosine - y * sine, inward + x * sine + y * cosine);
  };
  const harbor = planSettlementPort(place, city, outer ?? court, gate);
  const harborObstacles = harbor?.obstacles ?? [];
  const marketLevel = cityMarketLevel(city);
  const unique = cityUniqueDistrict(city);
  const buildable = (point: Point) => dry(point) && !harborObstacles.some((footprint) => ringContains(point, footprint));
  const objective = at(0, objectiveDepth);
  const perimeter: Box = { minX: -courtWidth / 2, minY: 0, maxX: courtWidth / 2, maxY: courtDepth };
  const innerTown = level >= 4 && courtWidth >= 13.5 && courtDepth >= 12;
  const approach = [at(0, -4.5), gate, at(0, 3.2)];
  const preferredOpening = Math.min(3.55 + level * 0.27, courtWidth * 0.31);
  const openingWidth = [preferredOpening, 3.5, 2.75, 2].find((width) =>
    width <= preferredOpening && dryLine(approach, width / 2)) ?? 2;
  const lanes: SettlementLane[] = [];
  if (harbor?.lane && dryLine(harbor.lane.centerline, harbor.lane.width / 2)) lanes.push(harbor.lane);
  const outerSquare = enclosure ? at(0, innerFront - 2.25) : objective;
  const avenue = gate === place.gate || anchorInWard ? [at(0, -7), gate, outerSquare]
    : [place.gate, at(0, -3.25), gate, outerSquare];
  const streetWidth = Math.max(2, openingWidth * 0.69);
  if (dryLine(avenue, streetWidth / 2)) lanes.push({ centerline: avenue, width: streetWidth });
  else {
    if (gate !== place.gate && !anchorInWard) lanes.push({ centerline: avenue.slice(0, 3), width: 2 });
    lanes.push({ centerline: [gate, outerSquare], width: streetWidth });
  }
  if (anchorInWard) lanes.push({ centerline: [place.gate, gate], width: 2 });
  const roads = atlas.roads.filter(({ centerline }) => lineDistance(gate, centerline) <= 46);
  for (const side of [-1, 1]) {
    if (level >= 3) {
      const gap = Math.min(innerTown ? imperial ? 3.1 : 3.65 : 4.5, courtWidth / 2 - 1.4) * side;
      const end = enclosure ? innerFront - 2.5 : Math.min(objectiveDepth + 0.7, keepCenter - keepDepth / 2 - 1);
      const line = [at(0, 1), at(gap * 0.83, 2.8), at(gap, end), outerSquare];
      if (dryLine(line, 0.8)) lanes.push({ centerline: line, width: 1.6 });
    }
    if (expanded && outer && enclosure) {
      const shoulder = courtWidth * side;
      const branch = [at(0, innerFront * 0.61), at(shoulder * 0.21, innerFront * 0.66),
        at(shoulder * 0.40, innerFront - 2.45), at(shoulder * 0.41, courtDepth * 0.69),
        at(shoulder * 0.39, courtDepth * 0.88)];
      if (dryLine(branch, 0.95) && branch.every((point) => ringContains(point, outer))) {
        lanes.push({ centerline: branch, width: 1.9 });
      }
    }
    const corner = (courtWidth / 2 + 5.5) * side;
    const line = [at(0, -5.5), at(corner * 0.7, -5 - (serial + side) % 4),
      at(corner, 2), at(corner * (profile === 'coast' ? 0.84 : 1.18), courtDepth + 7)];
    if (dryLine(line, 1)) lanes.push({ centerline: line, width: 1.8 });
  }
  const buildings: SettlementBuilding[] = [];
  const districts: SettlementDistrict[] = [];
  const markets: SettlementMarket[] = [];
  const neighborhoods: SettlementNeighborhood[] = [];
  const wards: SettlementCourtWard[] = [];
  const musterGrounds: Point[][] = [];
  const musterReservations: Box[] = [];
  const siegeClearance: SettlementLane[] = [];
  const occupied: Box[] = [];
  const parade: Box = { minX: -4.02, minY: 0, maxX: 4.02, maxY: objectiveDepth + 1.5 };
  const nearby = atlas.provinces.filter(({ id, gate: pin }) => id !== city.id && distance(gate, pin) < 60);
  const sides = serial % 2 ? [-1, 1] : [1, -1];
  const townFringe = Math.max(0, courtWidth / 2 - 11.5);
  const centerlineOffsets = (profile === 'coast' ? [10, 15, 21, 28, 35] : [10, 16, 23, 30, 36])
    .map((offset) => offset + townFringe * 0.62);
  const depths = profile === 'ridge' ? [12, 20, -7, 29, -15, 4]
    : profile === 'river' ? [12, -8, 20, 3, 28, -15]
      : profile === 'coast' ? [4, 12, 18, -9, 25, -18] : [12, -7, 5, 21, -16, 29];
  const lots: Point[] = centerlineOffsets.flatMap((offset) => depths.flatMap((depth) => sides.map((side): Point => [
    side * (offset + ((serial + Math.floor(depth)) % 5) * 0.42), depth,
  ])));
  const compactLots: Point[] = [];
  const suburbWidth = Math.max(46, courtWidth / 2 + 23);
  const suburbDepth = Math.max(44, courtDepth + 13);
  for (let inward = -42; inward <= suburbDepth; inward += 2) {
    for (let across = -Math.ceil(suburbWidth / 2) * 2; across <= suburbWidth; across += 2) {
      if (inward < 0 && Math.abs(across) < 4) continue;
      compactLots.push([across, inward]);
    }
  }
  compactLots.sort(([ax, ay], [bx, by]) => Math.hypot(ax, ay) - Math.hypot(bx, by));
  const insideLots = compactLots.filter(([across, inward]) => Math.abs(across) < courtWidth / 2 - 1
    && inward > 3 && inward < courtDepth - 1)
    .sort(([ax, ay], [bx, by]) => Math.abs(ay - objectiveDepth) - Math.abs(by - objectiveDepth) || Math.abs(bx) - Math.abs(ax));
  function freeLot(across: number, inward: number, width: number, depth: number, gap = 1.05, inside: boolean | 'inner' = false, rotation = 0): Box | undefined {
    const center = at(across, inward);
    if ((inward < -2 && inward > -15 && Math.abs(across) <= 1.8 + width / 2)
      || nearby.some(({ gate: pin }) => distance(center, pin) < 11)) return undefined;
    const lot = parcel(across, inward, rotation);
    const bounds = rotation ? boxOf(rectangle(parcel(across, inward, rotation, (x, y) => [x, y]), 0, 0, width, depth))
      : { minX: across - width / 2, minY: inward - depth / 2, maxX: across + width / 2, maxY: inward + depth / 2 };
    if (inside) {
      const verge = 1.08;
      if (bounds.minX < perimeter.minX + verge || bounds.maxX > perimeter.maxX - verge || bounds.minY < verge
        || bounds.maxY > perimeter.maxY - verge || boxesOverlap(bounds, parade, 0.26)) return undefined;
    } else if (boxesOverlap(bounds, perimeter, gap)) return undefined;
    if (occupied.some((other) => boxesOverlap(bounds, other, gap))
      || (inside && musterReservations.some((ground) => boxesOverlap(bounds, ground, 0.19)))) return undefined;
    const margin = 0.32;
    if (inside && outer) {
      const verge = rectangle(lot, 0, 0, width + 1.76, depth + 1.76);
      if (!verge.every((point) => ringContains(point, outer)) || outlinesCross(verge, outer)) return undefined;
    }
    if (inside && enclosure) {
      const verge = rectangle(lot, 0, 0, width + 2.08, depth + 2.08);
      if (inside === 'inner') {
        if (!verge.every((point) => ringContains(point, enclosure)) || outlinesCross(verge, enclosure)) return undefined;
      } else if (verge.some((point) => ringContains(point, enclosure)) || enclosure.some((vertex) => inFootprint(vertex, verge))
        || outlinesCross(verge, enclosure)) return undefined;
    }
    if (harborObstacles.length) {
      const verge = rectangle(lot, 0, 0, width + 0.8, depth + 0.8);
      if (harborObstacles.some((obstacle) => outlinesCross(verge, obstacle)
        || verge.some((point) => ringContains(point, obstacle)) || obstacle.some((point) => inFootprint(point, verge)))) return undefined;
    }
    const radius = Math.hypot(width / 2 + margin, depth / 2 + margin);
    const near = ({ centerline, width }: SettlementLane) => lineDistance(center, centerline) <= radius + width / 2 + 0.55;
    const localRoads = inside ? [] : roads.filter(near);
    const localLanes = lanes.filter(near);
    const localEntrances = siegeClearance.filter(near);
    const freeGround = (point: Point) =>
      buildable(point)
      && localRoads.every(({ width: roadWidth, centerline }) => lineDistance(point, centerline) > roadWidth / 2 + 0.4)
      && localLanes.every(({ width: laneWidth, centerline }) => lineDistance(point, centerline) > laneWidth / 2 + 0.5)
      && localEntrances.every(({ width: wayWidth, centerline }) => lineDistance(point, centerline) > wayWidth / 2 + 0.55);
    const legal = freeGround(center) && rectangle(lot, 0, 0, width + margin * 2, depth + margin * 2).every(freeGround)
      && sampleFootprint(lot, 0, 0, width + margin * 2, depth + margin * 2, freeGround);
    return legal ? bounds : undefined;
  }

  function addBuilding(kind: SettlementBuilding['kind'], across: number, inward: number, width: number, depth: number,
    height: number, role?: SettlementBuilding['role'], frame: Frame = at) {
    const footprint = rectangle(frame, across, inward, width, depth);
    const trim = (serial + buildings.length * 5) % 6;
    const building = { id: `${city.id}-${kind}-${buildings.length}`, kind, footprint, height, trim, ...(role ? { role } : {}) };
    buildings.push(building);
    return { center: frame(across, inward), across, inward, footprint, building };
  }

  function placeBuilding(kind: SettlementBuilding['kind'], candidates: readonly Point[], width: number, depth: number, height: number,
    gap?: number, inside = false) {
    for (const [across, inward] of candidates) {
      const bounds = freeLot(across, inward, width, depth, gap, inside);
      if (!bounds) continue;
      occupied.push(bounds);
      return addBuilding(kind, across, inward, width, depth, height);
    }
  }

  function placeBlock(kind: DistrictType | 'market' | 'industry', rank: number, candidates: readonly Point[], largest: number,
    inside = false): (SettlementMarket & { paddocks?: readonly (readonly Point[])[] }) | undefined {
    const stable = kind === 'stables';
    const market = kind === 'market';
    const industry = kind === 'industry';
    const standardWidth = market ? 1.86 + rank * 0.13 : stable ? 2.7 + rank * 0.22 : industry ? 2.6 : kind === 'workshop' ? 2.45 : 2.2;
    const standardDepth = market ? 1.48 : kind === 'works' || stable || industry ? 2.25 : 1.85;
    for (const scale of [1, 0.8, 0.63, 0.49, 0.42, 0.38].filter((size) => size <= largest)) {
      const count = market ? rank === 1 ? scale >= 0.8 ? 5 : 3 : rank === 2 ? 8 : scale >= 0.8 ? 12 : 10
        : rank === 1 ? 3 : rank === 2 ? 5 : industry ? 8 : 6;
      const rows = Math.ceil(count / 2);
      const houseWidth = standardWidth * scale;
      const houseDepth = standardDepth * scale;
      const courtGap = Math.max(1.22, (market ? 3.8 : stable ? 2.85 : 2.15) * scale);
      const separation = Math.max(0.26, 0.56 * scale);
      const margin = 0.27;
      const width = houseWidth * 2 + courtGap + margin * 2;
      const apron = (stable ? 2.1 + rank * 0.25 : market ? 2.25 + rank * 0.32 : industry ? 1.8 : 0) * scale;
      const barnExtension = stable ? (scale >= 0.63 ? 1.45 + rank * 0.27 : 0.7) * scale : 0;
      const hallExtension = market && rank >= 2 ? 0.85 * scale : 0;
      const depth = houseDepth * rows + separation * (rows - 1) + margin * 2 + apron + barnExtension + hallExtension;
      let sites = inside || scale >= 0.8 ? candidates : [...candidates, ...compactLots];
      if (inside && (stable || market)) {
        const wallSide = Math.max(0, courtWidth / 2 - width / 2 - 1.24);
        const front = depth / 2 + 1.27;
        const rear = courtDepth - depth / 2 - 1.27;
        const order = market ? [...sides].reverse() : sides;
        const wingSites = order.flatMap((sign) => [0.51, 0.65, 0.36, 0.8, 0.2, 1, 0]
          .map((progress): Point => [sign * wallSide, front + (rear - front) * progress]));
        sites = [...wingSites, ...sites];
      }
      for (const [across, inward] of sites) {
        const bounds = freeLot(across, inward, width, depth, scale > 0.63 ? 1.05 : 0.78, inside);
        if (!bounds) continue;
        occupied.push(bounds);
        const ids: string[] = [];
        for (let index = 0; index < count; index++) {
          const side = index % 2 === 0 ? sides[0] : sides[1];
          const row = Math.floor(index / 2);
          const x = across + side * (courtGap + houseWidth) / 2;
          const extension = stable && index === 0 ? barnExtension : market && index === 0 ? hallExtension : 0;
          const y = inward + depth / 2 - margin - houseDepth / 2 - row * (houseDepth + separation)
            - barnExtension - hallExtension + extension / 2;
          const role = stable ? (index === 0 ? 'stable-barn' : index % 4 === 3 ? 'stable-storage' : 'stable-stalls')
            : market ? (rank >= 2 && index === 0 ? 'market-hall' : rank >= 2 && index === 1 ? 'market-storage'
              : rank >= 2 && index === 2 ? 'market-canopy' : rank >= 3 && index === count - 1 ? 'market-frontage' : 'market-stall')
              : industry ? index === 0 ? unique.kind : 'workyard' : undefined;
          const height = market ? role === 'market-stall' ? 1.12 + (index % 2) * 0.22 : 1.7 + 0.35 * scale
            : (index === 0 ? 1.55 + rank * 0.53 : 1.12 + rank * 0.27 + (index % 3) * 0.19) * (0.53 + 0.47 * scale);
          const stall = role === 'market-stall';
          const breadth = houseWidth * (stall ? 0.62 + (index % 3) * 0.105 : index > 1 ? 0.81 + (index % 3) * 0.08 : 1);
          const length = stall ? houseDepth * (0.63 + (index % 3) * 0.11) : houseDepth + extension;
          const shift = side * Math.min((houseWidth - breadth) / 3, 0.22) * (row % 2 === 0 ? 1 : -1);
          const offset = (houseDepth + extension - length) * ((index % 3) - 1) * 0.31;
          const rotation = (index > 1 ? ((serial + index * 2) % 5 - 2) * 0.063 : 0) * (inside ? 0.7 : 1);
          ids.push(addBuilding(kind, 0, 0, breadth, length, height, role, parcel(x + shift, y + offset, rotation)).building.id);
        }
        const front = inward - depth / 2;
        const paddocks = stable ? sides.map((sign) => rectangle(at, across + sign * (courtGap + houseWidth) / 2,
          front + margin + apron / 2, houseWidth, apron * 0.85)) : undefined;
        const sections = market ? sides.map((sign) => rectangle(at, across + sign * (courtGap + houseWidth) / 2,
          inward + apron / 2, houseWidth + margin, depth - apron - margin)) : undefined;
        const yard = [at(across - courtGap * 0.44, front), at(across + courtGap * 0.44, front),
          at(across + courtGap * 0.5, inward + depth * 0.15), at(across + courtGap * 0.43, inward + depth / 2),
          at(across - courtGap * 0.47, inward + depth / 2), at(across - courtGap * 0.5, inward + depth * 0.14)];
        return { center: at(across, inward), outline: rectangle(at, across, inward, width, depth),
          entrance: at(across, front), yard, buildingIds: ids,
          ...(paddocks ? { paddocks } : {}), ...(sections ? { sections } : {}) };
      }
    }
  }

  const hall = addBuilding('hall', 0, keepCenter, keepWidth, keepDepth, hallHeight);
  occupied.push({ minX: -keepWidth / 2, maxX: keepWidth / 2, minY: keepCenter - keepDepth / 2, maxY: keepCenter + keepDepth / 2 });
  const terraces: Point[][] = [];
  const keepRing = enclosure ?? outer ?? court;
  for (let layer = 0; layer < tier; layer++) {
    const margin = (tier - layer) * 0.78;
    const outline = rectangle(at, 0, keepCenter, keepWidth + margin * 2, keepDepth + margin * 2);
    if (outline.every((point) => ringContains(point, keepRing) && ringDistance(point, keepRing) >= 0.16 && buildable(point))
      && !outlinesCross(outline, keepRing)) {
      terraces.push(outline);
    }
  }
  const completed = districtTypes.filter((kind) => kind !== 'walls' && (ranks[kind] ?? 0) > 0);
  const trades = marketLevel > 0 && Boolean(place.type === 'marketTown' || place.dock || level >= 4 || marketLevel >= 2);
  const marketLots = place.dock
    ? [...lots].sort(([a, b], [x, y]) => distance(at(a, b), place.dock!) - distance(at(x, y), place.dock!))
    : [...lots].sort((a, b) => Math.abs(a[1] + 4) - Math.abs(b[1] + 4));
  const foundationCount = occupied.length;
  const keepBuildings = buildings.length;
  for (const largest of [1, 0.8, 0.63, 0.49, 0.42, 0.38]) {
    buildings.length = keepBuildings;
    occupied.length = foundationCount;
    districts.length = 0;
    markets.length = 0;
    if (completed.includes('stables')) {
      const rank = ranks.stables!;
      const stable = (innerTown ? placeBlock('stables', rank, insideLots, imperial ? 1 : largest, true) : undefined)
        ?? placeBlock('stables', rank, lots, largest);
      if (stable) districts.push({ ...stable, kind: 'stables', name: cityProjectName(city.id, { kind: 'district', district: 'stables' }), rank });
    }
    if (trades) {
      const rank = marketLevel;
      const plaza = (innerTown ? placeBlock('market', rank, insideLots, imperial ? 1 : largest, true) : undefined)
        ?? placeBlock('market', rank, marketLots, largest);
      if (plaza) markets.push(plaza);
    }
    for (const [index, kind] of completed.entries()) {
      if (kind === 'stables') continue;
      const rank = ranks[kind]!;
      const sign = sides[index % 2];
      const sorted = [...lots].sort((a, b) => Number(a[0] * sign < 0) - Number(b[0] * sign < 0));
      const inside = innerTown && (kind === 'barracks' || kind === 'forge');
      const district = (inside ? placeBlock(kind, rank, insideLots, largest, true) : undefined)
        ?? placeBlock(kind, rank, sorted, largest);
      if (district) districts.push({ ...district, kind, name: cityProjectName(city.id, { kind: 'district', district: kind }), rank,
        ...(kind === 'works' ? { specialty: provinceSpecialty(city.id).commodity } : {}) });
    }
    if (districts.length === completed.length && (!trades || markets.length)) break;
  }
  districts.sort((a, b) => districtTypes.indexOf(a.kind) - districtTypes.indexOf(b.kind));
  const industryAnchor = harbor?.shore ?? at(sides[0] * (courtWidth / 2 + 11), courtDepth * 0.75);
  const industry = unique.level ? placeBlock('industry', unique.level, [...lots, ...compactLots]
    .map((point) => ({ point, distance: distance(at(...point), industryAnchor) }))
    .sort((a, b) => a.distance - b.distance).map(({ point }) => point), 1) : undefined;
  function connectBlock(entrance: Point, maxGap = 17, approach = facing, frontageDepth = 1.15): SettlementLane | undefined {
    const apron = add(entrance, approach, -frontageDepth);
    const connections = [...lanes, ...roads].flatMap(({ centerline }) =>
      centerline.slice(1).map((end, index) => closestOnSegment(apron, centerline[index], end)))
      .filter((point) => distance(apron, point) < maxGap).sort((a, b) => distance(apron, a) - distance(apron, b));
    const curtain = outer ?? court;
    const innerWard = enclosure && ringContains(entrance, enclosure) ? enclosure : undefined;
    const boundary = innerWard ?? curtain;
    const inside = ringContains(entrance, boundary);
    const towerBases = (planForBroaderTown?.fortifications?.bastions ?? []).map(({ position, radius }) => bastionOutline(position, radius));
    const footprints = [...(inside ? [] : [boundary]), ...(enclosure && !innerWard ? [enclosure] : []), ...harborObstacles,
      ...towerBases, ...buildings.map(({ footprint }) => footprint)];
    for (const connection of connections) {
      const bend = Math.min(1.7, distance(apron, connection) * 0.19);
      const middle = add(apron, add(connection, apron, -1), 0.52);
      const normal: Point = [-approach[1], approach[0]];
      for (const offset of bend > 0.42 ? [bend, -bend, 0] : [0]) {
        const link = offset ? [entrance, apron, add(middle, normal, offset), connection] : [entrance, apron, connection];
        if ((inside && !link.every((point) => ringContains(point, boundary))) || !dryLine(link, 0.47)) continue;
        if (link.slice(1).some((end, index) => {
          const start = link[index];
          return (inside && boundary.some((vertex, edge) => segmentCrosses(start, end, vertex, boundary[(edge + 1) % boundary.length])))
            || footprints.some((footprint) => segmentHits(start, end, footprint));
        })) continue;
        return { centerline: link, width: 0.94 };
      }
    }
  }
  let planForBroaderTown: SettlementPlan | undefined;
  for (const { entrance } of [...districts, ...markets, ...(industry ? [industry] : [])]) {
    const street = connectBlock(entrance);
    if (street) lanes.push(street);
  }
  if (tier >= 2 && !enclosure) {
    const towerLots: Point[] = sides.map((sign) => [sign * (keepWidth / 2 + 2.3), hall.inward - 1]);
    for (const site of towerLots.slice(0, tier - 1)) placeBuilding('tower', [site], 2.1, 2.1, 3.7 + tier * 0.8, 0.5, true);
  }
  if (level < 4) {
    for (let house = 0; house < 2 + level + serial % 3; house++) {
      placeBuilding('house', [...lots.slice(house * 3), ...lots.slice(0, house * 3)], 2.2 + (house % 3) * 0.3,
        2 + ((house + 1) % 3) * 0.27, 1.6 + ((serial + house) % 4) * 0.3);
    }
  }

  const towerRings = layers.length ? layers : [{ id: 'outer' as const, perimeter: court, height: wallElevation }];
  const bastions = wallRank ? towerRings.flatMap(({ id, perimeter: ring, height }) => ring.flatMap((position, index) => {
    if (wallRank < 3 && index % 2 !== 0 || (id === 'inner' && index % 2 !== 0)) return [];
    const largest = courtDepth <= 10.5 ? 0.94 : 0.83 + wallRank * 0.27;
    const radius = [largest, 0.8, 0.54].find((candidate) =>
      bastionOutline(position, candidate).every(buildable) && lanes.every(({ centerline, width }) =>
        lineDistance(position, centerline) >= candidate + width * 0.5 + 0.1)
      && buildings.every(({ footprint }) => !inFootprint(position, footprint) && ringDistance(position, footprint) >= candidate + 0.15));
    return radius ? [{ id: `tower-${id}-${index + 1}`, position, radius,
      height: height + 1.05 + wallRank * 0.21, layerId: id }] : [];
  })) : [];
  const fortifications = { rank: wallRank, perimeter: outer ?? court, bastions, label: at(-courtWidth * 0.31, 0),
    ...(layers.length ? { layers } : {}) };
  const plan: SettlementPlan = { version: 1, cityId: city.id, level, profile, gate, facing, court, objective, openingWidth,
    lanes, districts, markets, marketLevel, unique: { ...unique, ...industry }, ...(harbor ? { port: harbor } : {}), buildings, neighborhoods,
    citadel: { origin: hall.center, tier, terraces }, fortifications, musterGrounds, wards };
  planForBroaderTown = plan;
  plan.siege = settlementSiege(plan, battleWindow(expanded ? place.gate : gate, expanded ? 2 : 0));
  for (const entry of plan.siege.entries) {
    if (entry.id !== 'gate-front' && entry.approach.length > 1) lanes.push({ centerline: entry.approach, width: 1.25 });
    siegeClearance.push({ centerline: [entry.outside, entry.position, entry.inside], width: Math.max(1.3, entry.openingWidth) });
  }
  for (const { position, access } of plan.siege.wallPositions) siegeClearance.push({ centerline: [position, access], width: 1.4 });
  const { fillCourtWards, fillStreetFronts, placeNeighborhood } = settlementTownPlanner({ site, cityId: city.id, profile,
    insideLots, sides, roads, harborObstacles, occupied, buildings, lanes, neighborhoods, wards, parcel, freeLot,
    addBuilding, connectBlock });
  if (level >= 4) {
    const population = imperial ? 8 : level >= 6 ? 5 : 3;
    for (let index = 0; index < population; index++) {
      const style: SettlementNeighborhood['style'] = (profile === 'coast' || profile === 'river') && index % 3 === 0 ? 'shops'
        : profile === 'ridge' || index % 3 === 2 ? 'terraces' : 'rowhouses';
      const inside = innerTown && index % 3 === 1;
      const block = (inside ? placeNeighborhood(style, insideLots, true) : undefined)
        ?? placeNeighborhood(style, [...lots, ...compactLots], false, imperial && index === population - 1);
      if (block) neighborhoods.push(block);
    }
  }
  reserveMusterGrounds({ site, buildings, bastions, buildable, musterGrounds, musterReservations });
  fillCourtWards();
  fillStreetFronts();
  // Siege approaches only see the buildings placed before the final wards and street fronts.
  invalidateSettlementObstacles(plan);
  plan.siege.sections = planWallSections(plan, plan.siege, dry);
  plan.siege.towers = bastions.map(({ id, position, radius, height, layerId: layer }) => {
    const material = settlementWallMaterial(city.id, level, wallRank, layer);
    const stone = material === 'stone';
    const strength = settlementTowerStrength(material, level, wallRank, layer);
    return { id, position, radius, height, layer, strength, damageResistance: stone ? 0.39 : 0.19 };
  });
  return plan;
}
