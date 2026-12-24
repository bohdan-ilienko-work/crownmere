import { atlas, battleWindow, cityCourtyard, imperialCapitalId, landscape, landCost, portLandingPoint, worldContinentAt } from './atlas';
import type { Point, Province } from './atlas';
import { cityDevelopment } from './realm-development';
import type { RealmCity } from './realm-model';
import { fortifiedRing, ringContains, ringDistance } from './settlement-fortifications';
import type { SettlementWallRing } from './settlement-fortifications';
import { add, clamp, distance, lineDistance, rectangle, sampleFootprint } from './settlement-plan-geometry';
import type { Frame } from './settlement-plan-geometry';
import type { SettlementProfile } from './settlement-plan-model';
import { settlementWallHeight, settlementWallMaterial } from './settlement-plan-walls';

const places = new Map(atlas.provinces.map((province) => [province.id, province]));

export function dryLine(line: readonly Point[], halfWidth = 0): boolean {
  return line.slice(1).every((end, index) => {
    const [ax, ay] = line[index];
    const dx = end[0] - ax;
    const dy = end[1] - ay;
    const length = Math.hypot(dx, dy);
    if (!length) return Number.isFinite(landCost(end));
    const samples = Math.ceil(length * 2);
    for (let step = 0; step <= samples; step++) {
      for (const margin of halfWidth ? [-halfWidth, 0, halfWidth] : [0]) {
        if (!Number.isFinite(landCost([ax + dx * step / samples - dy / length * margin,
          ay + dy * step / samples + dx / length * margin]))) return false;
      }
    }
    return true;
  });
}

export function profileOf(place: Province): SettlementProfile {
  const { gate } = place;
  if (place.dock || Array.from({ length: 12 }, (_, index) => {
    const angle = index * Math.PI / 6;
    return [gate[0] + Math.cos(angle) * 15, gate[1] + Math.sin(angle) * 15] as Point;
  }).some((point) => !worldContinentAt(point))) return 'coast';
  if (atlas.water.tributaries.some(({ centerline }) => lineDistance(gate, centerline) < 28)
    || landscape.streams.some(({ centerline }) => lineDistance(gate, centerline) < 13)) return 'river';
  if (landscape.crags.some(({ ridgeline }) => lineDistance(gate, ridgeline.map(({ point }) => point)) < 36)) return 'ridge';
  return 'vale';
}

interface FortressGround {
  gate: Point;
  facing: Point;
  width: number;
  depth: number;
  anchorInWard?: boolean;
}

const fortressGrounds = new Map<string, FortressGround>();
const largeFortressGrounds = new Map<string, FortressGround>();
const fortressCourts = new Map<string, { courtWidth: number; courtDepth: number; outer?: Point[] }>();
const fortressHeadings = [0, -12, 12, -24, 24, -39, 39, -55, 55, -72, 72];
const narrowFortressHeadings = [0, -24, 24, -48, 48, -72, 72, -96, 96, -120, 120, -144, 144, 180];
const fortressProportions: readonly Point[] = [
  [1, 1], [1, 0.88], [0.86, 1], [1, 0.75], [0.87, 0.87],
  [0.74, 1], [0.85, 0.73], [0.74, 0.84], [0.65, 0.95], [0.98, 0.62],
  [0.69, 0.76], [0.81, 0.62], [0.59, 0.83], [0.71, 0.62],
  [0.61, 0.64], [0.55, 0.77], [0.63, 0.53], [0.48, 0.88], [0.71, 0.42],
  [0.44, 0.76], [0.50, 0.57], [0.57, 0.48], [0.37, 0.82], [0.36, 0.82], [0.36, 0.80],
  [0.35, 0.80], [0.31, 0.89], [0.67, 0.4],
  [0.43, 0.5], [0.39, 0.6], [0.35, 0.51], [0.4, 0.42],
];

function fortressFrame(gate: Point, facing: Point): Frame {
  return (across, inward) => [gate[0] + facing[0] * inward - facing[1] * across,
    gate[1] + facing[1] * inward + facing[0] * across];
}

function chooseFortressGround(place: Province, dry: (point: Point) => boolean): FortressGround {
  const cached = fortressGrounds.get(place.id);
  if (cached) return cached;
  const authoredCourt = cityCourtyard(place);
  const rear: Point = [(authoredCourt[2][0] + authoredCourt[3][0]) / 2, (authoredCourt[2][1] + authoredCourt[3][1]) / 2];
  const heading = Math.atan2(rear[1] - place.gate[1], rear[0] - place.gate[0]);
  const authoredFacing: Point = [Math.cos(heading), Math.sin(heading)];
  const imperial = place.id === imperialCapitalId;
  const maximumWidth = imperial ? 46 : 39;
  const maximumDepth = imperial ? 36 : 32;
  const shore = portLandingPoint(place);
  const buildable = (point: Point) => dry(point) && (!shore || distance(point, shore) >= 2.45);
  let best: FortressGround = { gate: place.gate, facing: authoredFacing, width: 11, depth: 9 };
  let bestScore = 0;
  const capacity = (width: number, depth: number) => width * depth
    - Math.max(0, 18 - width) * 24 - Math.max(0, 17 - depth) * 22;
  const shapes = fortressProportions.map(([width, depth]) => [maximumWidth * width, maximumDepth * depth] as const)
    .sort(([a, b], [c, d]) => capacity(c, d) - capacity(a, b));

  function consider(gate: Point, offsets: readonly number[], minimumScore = 0, allowInteriorAnchor = false) {
    const shift = distance(gate, place.gate);
    for (const [width, depth] of shapes) {
      const base = capacity(width, depth) - shift * 3.2;
      if (base <= Math.max(minimumScore, bestScore)) break;
      for (const offset of offsets) {
        const score = base - Math.abs(offset) * 1.15;
        if (score <= Math.max(minimumScore, bestScore)) continue;
        const angle = heading + offset * Math.PI / 180;
        const facing: Point = offset ? [Math.cos(angle), Math.sin(angle)] : authoredFacing;
        const [pinX, pinY] = [place.gate[0] - gate[0], place.gate[1] - gate[1]];
        const pinDepth = pinX * facing[0] + pinY * facing[1];
        const pinAcross = pinY * facing[0] - pinX * facing[1];
        const anchorInWard = allowInteriorAnchor && pinDepth >= 1 && pinDepth <= Math.min(9.4, depth * 0.43)
          && Math.abs(pinAcross) < 2.5;
        if (shift && pinDepth > -0.5 && !anchorInWard) continue;
        const at = fortressFrame(gate, facing);
        const approach = [-1.4, 0, 1.4].every((across) => dry(at(across, -1.5)) && dry(at(across, -3.25)));
        if (!approach || !buildable(at(0, depth / 2)) || !buildable(at(0, depth))
          || !rectangle(at, 0, depth / 2, width, depth).every(buildable)) continue;
        // A sparse pass rejects most wet or rocky parcels cheaply. Check every
        // surviving ward at finer intervals before committing to this site.
        const link = anchorInWard ? [place.gate, gate, at(0, -3.25)] : [place.gate, at(0, -3.25), gate];
        if (shift && !dryLine(link, 1)) continue;
        if (!sampleFootprint(at, 0, depth / 2, width, depth, buildable, 1.6)
          || !sampleFootprint(at, 0, depth / 2, width, depth, buildable)) continue;
        best = { gate, facing, width, depth, ...(anchorInWard ? { anchorInWard } : {}) };
        bestScore = score;
        break;
      }
    }
  }

  consider(place.gate, fortressHeadings);
  if (best.width * best.depth < (imperial ? 950 : 680)) {
    // Narrow river mouths and coastal bluffs can place the atlas gate at the
    // edge of a usable lot. The new gate must have a walkable connection to it.
    const at = fortressFrame(place.gate, authoredFacing);
    const alternatives: readonly Point[] = [
      [0, 5], [-5, 0], [5, 0], [-4, 5], [4, 5], [0, 10], [-9, 0], [9, 0],
      [-7, 8], [7, 8], [-11, -5], [11, -5], [-12, 9], [12, 9], [0, 17], [-10, 15], [10, 15],
    ];
    const minimumScore = bestScore + (best.width * best.depth >= 480 ? 120 : 0);
    for (const [across, inward] of alternatives) {
      const gate = at(across, inward);
      if (!dryLine([place.gate, gate], 1)) continue;
      consider(gate, narrowFortressHeadings.slice(0, 9), minimumScore);
      if (best.width * best.depth >= maximumWidth * maximumDepth * 0.94) break;
    }
    if (best.width * best.depth < 620) {
      consider(place.gate, narrowFortressHeadings);
      for (const radius of [5, 10, 15, 21, 28, 35]) {
        for (let bearing = 0; bearing < 360; bearing += 24) {
          const angle = bearing * Math.PI / 180;
          const gate = at(Math.cos(angle) * radius, Math.sin(angle) * radius);
          if (dryLine([place.gate, gate], 0.7)) consider(gate, narrowFortressHeadings, minimumScore);
        }
        if (best.width * best.depth >= 680) break;
      }
      if (best.width * best.depth < 620) {
        const base = best.gate;
        const offset = Math.atan2(best.facing[1], best.facing[0]) - heading;
        const reference = Math.atan2(Math.sin(offset), Math.cos(offset)) * 180 / Math.PI;
        const offsets = [0, -9, 9, -18, 18].map((delta) => reference + delta);
        for (const [x, y] of [[0, 0], [-2.5, 0], [2.5, 0], [0, -2.5], [0, 2.5],
          [-3, -3], [3, -3], [-3, 3], [3, 3]]) {
          const gate = [base[0] + x, base[1] + y] as const;
          if (dryLine([place.gate, gate], 0.7)) consider(gate, offsets, minimumScore);
        }
      }
    }
    if (best.width * best.depth < 360) {
      // Some hamlets have a dry shelf on which the old atlas pin marks the
      // market or yard. Fit the wall around it and keep it on the entrance lane.
      for (let x = -8.75; x <= 8.75; x += 1.75) {
        for (let y = -8.75; y <= 8.75; y += 1.75) {
          const gate = [place.gate[0] + x, place.gate[1] + y] as const;
          if (dryLine([place.gate, gate], 1)) consider(gate, [
            0, -9, 9, -18, 18, -36, 36, -54, 54, -72, 72, -90, 90, -108, 108, -126, 126, -144, 144, -162, 162, 180,
          ], minimumScore, true);
        }
      }
      const base = best.gate;
      const difference = Math.atan2(best.facing[1], best.facing[0]) - heading;
      const direction = Math.atan2(Math.sin(difference), Math.cos(difference)) * 180 / Math.PI;
      const angles = [0, -3, 3, -6, 6].map((delta) => direction + delta);
      for (const x of [-1.25, -0.625, 0, 0.625, 1.25]) {
        for (const y of [-1.25, -0.625, 0, 0.625, 1.25]) {
          consider([base[0] + x, base[1] + y], angles, minimumScore, true);
        }
      }
    }
  }
  fortressGrounds.set(place.id, best);
  return best;
}

function chooseLargeFortressGround(place: Province, standard: FortressGround, dry: (point: Point) => boolean): FortressGround {
  const cached = largeFortressGrounds.get(place.id);
  if (cached) return cached;
  const shore = portLandingPoint(place);
  const buildable = (point: Point) => dry(point) && (!shore || distance(point, shore) >= 2.9);
  const centerHeading = Math.atan2(standard.facing[1], standard.facing[0]);
  const gates = [standard.gate, place.gate];
  for (const radius of [7, 14, 22, 32, 42]) for (let step = 0; step < 16; step++) {
    const angle = centerHeading + step * Math.PI / 8;
    const gate = add(place.gate, [Math.cos(angle), Math.sin(angle)], radius);
    if (dryLine([place.gate, gate], 0.75)) gates.push(gate);
  }
  const headings = [0, -12, 12, -24, 24, -42, 42, -60, 60, -78, 78, -96, 96, -120, 120, -150, 150, 180]
    .map((offset) => {
      const angle = centerHeading + offset * Math.PI / 180;
      return { facing: [Math.cos(angle), Math.sin(angle)] as Point, turn: Math.abs(offset) };
    });
  const ratios = [[1, 1], [1.12, 0.89], [0.89, 1.12], [1.25, 0.80], [0.80, 1.25]] as const;
  const sizes = [1.8, 1.68, 1.56, 1.43, 1.31, 1.19].flatMap((scale) => ratios.map(([width, depth]) =>
    [standard.width * scale * width, standard.depth * scale * depth] as Point));
  let best = standard;
  let bestScore = standard.width * standard.depth;
  for (const [width, depth] of sizes) {
    const area = width * depth;
    if (area <= bestScore || width < 18.5 || depth < 22) continue;
    for (const gate of gates) {
      const shift = distance(gate, place.gate);
      if (area - shift * 3.2 <= bestScore) continue;
      for (const { facing, turn } of headings) {
        const score = area - shift * 3.2 - turn * 1.2;
        if (score <= bestScore) continue;
        const at = fortressFrame(gate, facing);
        const offset = add(place.gate, gate, -1);
        const pinDepth = offset[0] * facing[0] + offset[1] * facing[1];
        const pinAcross = offset[1] * facing[0] - offset[0] * facing[1];
        const anchorInWard = shift > 0.05 && pinDepth >= 1 && pinDepth <= Math.min(20, depth * 0.43)
          && Math.abs(pinAcross) < 3.3;
        if (shift > 0.05 && pinDepth > -0.5 && !anchorInWard) continue;
        if (!rectangle(at, 0, depth / 2, width, depth).every(buildable) || !buildable(at(0, depth / 2))
          || ![-1.45, 0, 1.45].every((across) => dry(at(across, -1.6)) && dry(at(across, -3.25)))) continue;
        if (!sampleFootprint(at, 0, depth / 2, width, depth, buildable, 3.2)
          || !sampleFootprint(at, 0, depth / 2, width, depth, buildable)) continue;
        if (shift > 0.05 && !dryLine(anchorInWard ? [place.gate, gate, at(0, -3.25)]
          : [place.gate, at(0, -3.25), gate], 1)) continue;
        best = { gate, facing, width, depth, ...(anchorInWard ? { anchorInWard } : {}) };
        bestScore = score;
      }
    }
    // At the preferred scale choose the best dry approach; smaller candidates
    // are useful only when the geography rules out the full footprint.
    if (bestScore >= area * 0.96) break;
  }
  largeFortressGrounds.set(place.id, best);
  return best;
}

export function fortifiedSite(city: Pick<RealmCity, 'id' | 'development'>) {
  const place = places.get(city.id);
  if (!place) throw new RangeError(`Unknown settlement ${city.id}`);
  const { level, districts: ranks } = cityDevelopment(city);
  const serial = Number.parseInt(city.id.slice(1), 10);
  const wallRank = ranks.walls ?? 0;
  const tier = clamp(Math.ceil((level + Number(wallRank >= 2)) / 2), 1, 3);
  const imperial = city.id === imperialCapitalId;
  const groundAt = (frame: ReturnType<typeof battleWindow>) => (point: Point) =>
    Number.isFinite(landCost(point, { window: frame, cityId: city.id, gateOpen: true }));
  const localDry = groundAt(battleWindow(place.gate));
  const largeDry = groundAt(battleWindow(place.gate, 2));
  const standard = chooseFortressGround(place, localDry);
  const multilayer = level >= 5 && wallRank >= 2 && standard.width >= 15.5 && standard.depth >= 22;
  const ground = multilayer ? chooseLargeFortressGround(place, standard, largeDry) : standard;
  const expanded = ground !== standard;
  const dry = expanded ? largeDry : localDry;
  const { gate, facing } = ground;
  const at = fortressFrame(gate, facing);
  const progress = [0, 0, imperial ? 0.075 : 0.12, 0.29, 0.50, 0.74, 1][level];
  const narrow = ground.width * ground.depth < 620;
  const yardWidth = Math.max(11, Math.min(imperial ? 23 : 21.5, ground.width * (narrow ? 0.88 : 0.82)));
  const yardDepth = Math.min(narrow ? 20 : 18, ground.depth * (narrow ? 0.85 : 0.82));
  const width = yardWidth + (ground.width - yardWidth) * progress;
  const depth = yardDepth + (ground.depth - yardDepth) * progress;
  const options = [[width, depth], [width * 0.96, depth], [width, depth * 0.96], [width * 0.92, depth * 0.92], [11, 9]];
  const hallWidth = 3.2 + tier * 1.42 + level * 0.4;
  const hallDepth = 2.8 + tier * 0.92 + level * 0.33;
  const hallHeight = 2.4 + tier * 1.25 + level * 0.55;
  const ringIsDry = (ring: readonly Point[]) => ring.every((vertex, index) => {
    const end = ring[(index + 1) % ring.length];
    const samples = Math.ceil(distance(vertex, end) * 3);
    for (let step = 0; step <= samples; step++) {
      const progress = step / samples;
      if (!dry([vertex[0] + (end[0] - vertex[0]) * progress, vertex[1] + (end[1] - vertex[1]) * progress])) return false;
    }
    return true;
  });
  // A diagonal segment can cross a thin strip of water between the dry
  // samples of a rectangular lot. Try a smaller ward before giving up.
  const courtKey = `${city.id}:${level}:${expanded}`;
  let geometry = fortressCourts.get(courtKey);
  if (!geometry) {
    geometry = { courtWidth: 11, courtDepth: 9 };
    for (const [span, length] of options) {
      if (span < 11 || length < 9 || !sampleFootprint(at, 0, length / 2, span, length, dry)) continue;
      const ring = [1, 0.72, 0.4].map((detail) => fortifiedRing(at, span / 2, 0, length, serial, detail)).find(ringIsDry);
      if (!ring) continue;
      geometry = { courtWidth: span, courtDepth: length, outer: ring };
      break;
    }
    fortressCourts.set(courtKey, geometry);
  }
  const { courtWidth, courtDepth, outer } = geometry;
  const court = rectangle(at, 0, courtDepth / 2, courtWidth, courtDepth);
  const outerMaterial = settlementWallMaterial(city.id, level, wallRank, 'outer');
  const wallElevation = settlementWallHeight(level, wallRank, outerMaterial);
  const layers: SettlementWallRing[] = outer ? [{ id: 'outer', material: outerMaterial, perimeter: outer, height: wallElevation }] : [];
  const innerFront = Math.max(5.5, courtDepth * 0.45);
  const innerBack = courtDepth - 3.55;
  const innerHalf = Math.min(courtWidth * (imperial ? 0.195 : 0.31), courtWidth / 2 - 3.65);
  const innerObjectiveDepth = innerFront + 2.05;
  const enclosedHallDepth = Math.min(hallDepth, innerBack - innerObjectiveDepth - 2.6);
  const enclosedHallWidth = Math.min(hallWidth, innerHalf * 2 - 2.85);
  const inner = outer && level >= 5 && wallRank >= 2 && innerHalf >= 4.65 && enclosedHallDepth >= 2.2
    ? fortifiedRing(at, innerHalf, innerFront, innerBack, serial + 17, 0.75) : undefined;
  const innerKeepCenter = innerBack - 1.15 - enclosedHallDepth / 2;
  const enclosure = inner && outer && ringIsDry(inner) && inner.every((vertex) => ringContains(vertex, outer) && ringDistance(vertex, outer) >= 2.65)
    && rectangle(at, 0, innerKeepCenter, enclosedHallWidth, enclosedHallDepth).every((point) =>
      dry(point) && ringContains(point, inner) && ringDistance(point, inner) >= 0.72) ? inner : undefined;
  if (enclosure) {
    const material = settlementWallMaterial(city.id, level, wallRank, 'inner');
    layers.push({ id: 'inner', material, perimeter: enclosure, height: settlementWallHeight(level, wallRank, material) + 0.95 });
  }
  // The keep owns the rear of the innermost ward. Reserve it and a clear
  // approach before laying out any streets, even in a small coastal fort.
  const keepWidth = enclosure ? enclosedHallWidth : Math.min(hallWidth, courtWidth * 0.54);
  const keepDepth = enclosure ? enclosedHallDepth : Math.min(hallDepth, Math.max(2.4, courtDepth - 8.35));
  const keepCenter = enclosure ? innerKeepCenter : courtDepth - 1.15 - keepDepth / 2;
  const squareLimit = keepCenter - keepDepth / 2 - 1.2;
  const objectiveDepth = enclosure ? innerObjectiveDepth : Math.min(squareLimit, Math.max(5, courtDepth * 0.49));
  return { place, gate, level, ranks, serial, facing, at, wallRank, tier, imperial, dry, keepWidth, keepDepth, expanded, anchorInWard: ground.anchorInWard,
    hallHeight, courtWidth, courtDepth, court, outer, wallElevation, layers, innerFront, objectiveDepth, keepCenter, enclosure };
}

// This is also the strategic miniature's test. Do not generate any of the
// streets, docks, houses or tactical navigation to look up the second wall.
export function settlementHasInnerWall(city: Pick<RealmCity, 'id' | 'development'>): boolean {
  const { level, districts } = cityDevelopment(city);
  return level >= 5 && (districts.walls ?? 0) >= 2 && !!fortifiedSite(city).enclosure;
}
