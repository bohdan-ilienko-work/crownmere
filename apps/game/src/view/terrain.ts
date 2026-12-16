import type { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { Scene } from '@babylonjs/core/scene';
import {
  atlas, cityCourtyard, crossingOutline, crossings, lakeShoalWidth, landCost, tributaryWidth,
  waterCost, willowThickets, type Point,
} from '@crownmere/simulation';
import { Surface, distance, isWithin, joinRing, offset, rng, tint, type BoardBounds } from './geometry';

const ground = '#859461';
const palette = {
  clay: '#C5A677',
  shoal: '#60958C',
  water: '#275861',
  road: '#E6CF9B',
  thicket: '#455F45',
  rail: '#564936',
  gravel: '#C9B384',
  leaf: ['#536B43', '#6D7E48', '#3E5E47', '#778D54', '#536E53'],
};

export const WORLD_BOUNDS: BoardBounds = { minX: 0, minY: 0, maxX: 720, maxY: 540 };

export interface GateVisual {
  point: Point;
  closed: Mesh;
  opened: Mesh;
}

function groundTiles(surface: Surface, bounds: BoardBounds) {
  const step = 12;
  const lattice = (x: number, y: number) => {
    const random = rng(x * 9277 + y * 6803 + 81);
    return [x + step * (random() * 0.49 - 0.245), y + step * (random() * 0.49 - 0.245), 0] as const;
  };
  for (let x = Math.floor(bounds.minX / step) * step - step; x < bounds.maxX + step; x += step) {
    for (let y = Math.floor(bounds.minY / step) * step - step; y < bounds.maxY + step; y += step) {
      const random = rng(x * 9277 + y * 6803 + 41);
      const broad = 0.045 * (Math.cos(x * 0.049 + y * 0.034) + Math.sin(y * 0.057 - x * 0.012));
      const shade = 1.00 + broad + random() * 0.045;
      const tiling = [x + step * (0.32 + random() * 0.35), y + step * (0.32 + random() * 0.35), 0] as const;
      const corners = [lattice(x, y), lattice(x + step, y), lattice(x + step, y + step), lattice(x, y + step)];
      for (let index = 0; index < corners.length; index += 1) {
        surface.triangle(corners[index], corners[(index + 1) % corners.length], tiling, tint(ground, shade + random() * 0.045));
      }
    }
  }
}

function inset(ring: readonly Point[], amount: number): Point[] {
  return ring.map((point, index) => {
    const before = ring[(index + ring.length - 1) % ring.length];
    const after = ring[(index + 1) % ring.length];
    const prevLength = distance(before, point);
    const nextLength = distance(point, after);
    const a = [(before[1] - point[1]) / prevLength, (point[0] - before[0]) / prevLength];
    const b = [(point[1] - after[1]) / nextLength, (after[0] - point[0]) / nextLength];
    const scale = amount / Math.max(0.35, 1 + a[0] * b[0] + a[1] * b[1]);
    return [point[0] + scale * (a[0] + b[0]), point[1] + scale * (a[1] + b[1])];
  });
}

function waterAndRoads(surface: Surface, campaign: boolean) {
  const lake = atlas.water.lakeOuterRing;
  surface.ribbon(joinRing(lake), 3.2, 0.05, palette.clay, true);
  surface.polygon(lake, 0.09, palette.shoal);
  surface.polygon(inset(lake, lakeShoalWidth), 0.12, palette.water);
  surface.ribbon(joinRing(inset(lake, 1.4)), 0.28, 0.14, '#82A79A');
  surface.ribbon(joinRing(atlas.water.beaconIslandRing), 2.2, 0.16, '#B4996A', true);
  surface.polygon(atlas.water.beaconIslandRing, 0.17, '#899764');

  // Province cells overlap water. Draw boundaries lower than the lake surface.
  if (campaign) {
    atlas.provinces.forEach((province) => {
      surface.ribbon(joinRing(province.unclippedLandCell), 0.65, 0.026, '#798657');
    });
  }
  for (const patch of willowThickets) surface.polygon(patch, 0.04, palette.thicket);
  for (const road of atlas.roads) {
    surface.ribbon(road.centerline, road.width + 0.75, 0.047, '#AB9E6C', true);
    surface.ribbon(road.centerline, road.width, 0.054, palette.road, true);
    surface.ribbon(road.centerline, 0.27, 0.061, '#D4B682', true);
  }
  for (const river of atlas.water.tributaries) {
    surface.ribbon(river.centerline, tributaryWidth + 1.25, 0.072, palette.clay, true);
    surface.ribbon(river.centerline, tributaryWidth, 0.084, '#4D8078', true);
    surface.ribbon(river.centerline, 0.8, 0.09, '#66968D', true);
  }
}

function drawCrossings(surface: Surface, bounds: BoardBounds) {
  for (const crossing of crossings) {
    if (!isWithin(crossing.center, bounds, 10)) continue;
    const outline = crossingOutline(crossing);
    const [start, end] = crossing.centerline;
    const length = distance(start, end);
    const angle = Math.atan2(end[1] - start[1], end[0] - start[0]);
    if (crossing.kind === 'ford') {
      const depth = tributaryWidth + 0.75;
      surface.box(crossing.center, depth, crossing.width, 0.10, 0.108, '#76A192', angle);
      const random = rng(crossing.center[0] * 73 + crossing.center[1] * 119);
      for (let index = 0; index < 19; index += 1) {
        const stone = offset(crossing.center, (random() - 0.5) * depth, (random() - 0.5) * crossing.width, angle);
        surface.disc(stone, 0.09 + random() * 0.19, 0.112, index % 2 ? '#ABC1A0' : '#679489', 5);
      }
      for (const direction of [-1, 1]) {
        const stake = offset(crossing.center, direction * (length / 2 - 0.1), crossing.width / 2 + 0.15, angle);
        surface.box(stake, 0.35, 0.35, 0.08, 1.2, '#887553');
        surface.box(stake, 0.34, 0.34, 1.2, 1.5, '#EBD9A9');
      }
      continue;
    }
    surface.prism(outline, 0.095, 0.30, '#AD7947');
    const boards = Math.ceil(length / 0.5);
    for (let index = 0; index < boards; index += 1) {
      const point = offset(crossing.center, length * ((index + 0.5) / boards - 0.5), 0, angle);
      const shades = ['#C89155', '#D6A465', '#B5804D', '#E0AE70'];
      surface.box(point, length / boards - 0.035, crossing.width, 0.3, 0.35, shades[index % shades.length], angle);
    }
    for (const direction of [-1, 1]) {
      surface.box(offset(crossing.center, 0, direction * (crossing.width / 2 + 0.075), angle), length, 0.15, 0.4, 0.94, '#805F3D', angle);
      for (const tip of [-1, 1]) {
        const stake = offset(crossing.center, tip * (length / 2 - 0.12), direction * (crossing.width / 2 + 0.13), angle);
        surface.tower(stake, 0.19, 1.65, 0.19, 0.16, '#7F6147', 5);
        surface.tower(stake, 1.36, 1.50, 0.19, 0.19, '#D9C08E', 5);
      }
    }
  }
}

function farmhouse(surface: Surface, center: Point, width: number, depth: number, height: number, angle: number, roof: string, bottom = 0.10) {
  surface.disc(offset(center, 0.45, 0.35, angle), width * 0.82, bottom - 0.025, '#727C4F', 7, 0.69);
  surface.box(center, width, depth, bottom, height, '#D8C197', angle);
  const a = offset(center, -width * 0.55, -depth * 0.57, angle);
  const b = offset(center, width * 0.55, -depth * 0.57, angle);
  const c = offset(center, width * 0.55, depth * 0.57, angle);
  const d = offset(center, -width * 0.55, depth * 0.57, angle);
  const tipA = offset(center, -width * 0.55, 0, angle);
  const tipB = offset(center, width * 0.55, 0.04, angle);
  const tip = height + depth * 0.37;
  surface.quad([a[0], a[1], height], [b[0], b[1], height], [tipB[0], tipB[1], tip], [tipA[0], tipA[1], tip], tint(roof, 1.08));
  surface.quad([d[0], d[1], height], [c[0], c[1], height], [tipB[0], tipB[1], tip], [tipA[0], tipA[1], tip], roof);
  surface.triangle([b[0], b[1], height], [c[0], c[1], height], [tipB[0], tipB[1], tip], tint(roof, 0.76));
  surface.triangle([a[0], a[1], height], [d[0], d[1], height], [tipA[0], tipA[1], tip], tint(roof, 0.88));
  surface.box(offset(center, -width * 0.16, depth * 0.501, angle), width * 0.26, 0.13, bottom, height * 0.71, '#64523E', angle);
}

function wall(surface: Surface, start: Point, end: Point) {
  const length = distance(start, end);
  const angle = Math.atan2(end[1] - start[1], end[0] - start[0]);
  const middle = offset(start, length / 2, 0, angle);
  surface.box(middle, length, 0.44, 0.06, 1.78, '#AE8150', angle);
  surface.box(middle, length, 0.48, 1.21, 1.35, '#73543E', angle);
  const stakes = Math.round(length / 0.52);
  for (let index = 0; index < stakes; index += 1) {
    const point = offset(start, length * (index + 0.5) / stakes, 0, angle);
    surface.tower(point, 1.78, 2.13 + (index % 2) * 0.14, 0.27, 0, '#D2A976', 4);
  }
}

function gateLeaf(surface: Surface, pivot: Point, angle: number, width: number, direction: number) {
  const center = offset(pivot, width * direction / 2, 0, angle);
  surface.box(center, width, 0.33, 0.07, 1.88, '#775537', angle);
  surface.box(center, width, 0.36, 1.31, 1.5, '#C19562', angle);
  surface.box(center, width, 0.36, 0.55, 0.67, '#C19562', angle);
  for (let index = 1; index < 4; index += 1) {
    const rib = offset(pivot, width * direction * (index / 4), 0, angle);
    surface.box(rib, 0.04, 0.35, 0.07, 1.88, '#9C744E', angle);
  }
}

function cityModels(surface: Surface, scene: Scene, material: StandardMaterial, bounds: BoardBounds): GateVisual[] {
  const gates: GateVisual[] = [];
  for (const city of atlas.provinces) {
    if (!isWithin(city.gate, bounds, 32)) continue;
    const courtyard = cityCourtyard(city);
    const [frontLeft, frontRight, backRight, backLeft] = courtyard;
    const angle = Math.atan2(frontRight[1] - frontLeft[1], frontRight[0] - frontLeft[0]);
    const halfGap = 1.8;
    const leftPost = offset(city.gate, -halfGap, 0, angle);
    const rightPost = offset(city.gate, halfGap, 0, angle);
    surface.polygon(courtyard, 0.065, palette.gravel);
    wall(surface, frontLeft, leftPost);
    wall(surface, rightPost, frontRight);
    wall(surface, frontRight, backRight);
    wall(surface, backRight, backLeft);
    wall(surface, backLeft, frontLeft);
    for (const post of [leftPost, rightPost]) {
      surface.box(post, 0.55, 0.7, 0.1, 2.55, '#A27850', angle);
      surface.tower(post, 2.55, 2.86, 0.39, 0.05, '#8C623F', 4);
    }
    const closed = new Surface(bounds);
    const opened = new Surface(bounds);
    gateLeaf(closed, leftPost, angle, halfGap, 1);
    gateLeaf(closed, rightPost, angle, halfGap, -1);
    gateLeaf(opened, leftPost, angle + Math.PI * 0.45, halfGap, 1);
    gateLeaf(opened, rightPost, angle - Math.PI * 0.45, halfGap, -1);
    const closedMesh = closed.mesh(`${city.id} closed gates`, scene, material);
    const openMesh = opened.mesh(`${city.id} open gates`, scene, material);
    openMesh.setEnabled(false);
    gates.push({ point: city.gate, closed: closedMesh, opened: openMesh });

    const rear: Point = [(backLeft[0] + backRight[0]) / 2, (backLeft[1] + backRight[1]) / 2];
    const clearY = (rear[0] - city.gate[0]) * -Math.sin(angle) + (rear[1] - city.gate[1]) * Math.cos(angle);
    const inside = Math.sign(clearY);
    const left = offset(city.gate, -2.85, 6.2 * inside, angle);
    const right = offset(city.gate, 2.8, 6.0 * inside, angle);
    if (city.type === 'marketTown') {
      for (const [index, point] of [left, right].entries()) {
        const roof = index === 0 ? '#BB684B' : '#A58D51';
        farmhouse(surface, point, 3.4, 2.8, 2, angle, roof);
        surface.box(offset(point, 0, inside * -1.6, angle), 3.8, 0.64, 1.32, 1.43, index === 0 ? '#EDD0A3' : '#D0AD69', angle);
      }
    } else {
      const roof = city.type === 'capital' ? '#9D5740' : '#B87D4F';
      farmhouse(surface, left, 3.8, 3.2, city.type === 'capital' ? 3.2 : 2.2, angle, roof);
      if (city.type === 'hamlet') {
        surface.tower(right, 0.08, 1.55, 1.16, 0.18, '#C5A454');
      } else {
        farmhouse(surface, right, 2.9, 2.8, 1.9, angle, '#946746');
      }
    }
    if (city.dock) {
      const portAngle = Math.atan2(city.dock[1] - city.gate[1], city.dock[0] - city.gate[0]);
      const length = distance(city.gate, city.dock);
      const middle = offset(city.dock, -length * 0.27, 0, portAngle);
      surface.box(middle, length * 0.63, 1.9, 0.11, 0.21, '#9B6F48', portAngle);
      surface.box(offset(city.dock, -0.5, 1.5, portAngle), 2.3, 5.2, 0.13, 0.28, '#BE9260', portAngle);
      for (const index of [-2, 0, 2]) {
        const post = offset(city.dock, -1.0, index + 1.5, portAngle);
        surface.tower(post, 0.11, 1.02, 0.23, 0.21, '#795B40', 5);
      }
    }
  }
  return gates;
}

function drawBeacon(surface: Surface) {
  const beacon = atlas.water.beacon;
  surface.tower(beacon, 0.18, 1.6, 6.1, 3.6, '#B7A073', 8);
  surface.tower(beacon, 1.6, 8.5, 3.35, 2.25, '#E4D2A3', 8);
  surface.tower(beacon, 3.6, 4.65, 3.05, 2.9, '#AF6244', 8);
  surface.tower(beacon, 7.65, 9.0, 2.35, 2.60, '#8B6650', 8);
  surface.tower(beacon, 9.0, 11.6, 2.12, 2.12, '#EFCC7E', 8);
  surface.tower(beacon, 11.6, 15.9, 3.05, 0.0, '#A96444', 8);
  for (const entrance of atlas.water.tradeEntrances) {
    const ring = Array.from({ length: 10 }, (_, index): Point => {
      const angle = index * Math.PI / 5;
      return offset(entrance.point, Math.cos(angle) * 2.1, Math.sin(angle) * 2.1);
    });
    surface.ribbon(joinRing(ring), 0.45, 0.15, '#D2B97B');
  }
}

function foliageAndRipples(surface: Surface, bounds: BoardBounds) {
  const step = 5;
  for (let x = Math.floor(bounds.minX / step) * step; x < bounds.maxX; x += step) {
    for (let y = Math.floor(bounds.minY / step) * step; y < bounds.maxY; y += step) {
      const random = rng(x * 161291 + y * 23447 + 1921);
      const point: Point = [x + random() * step, y + random() * step];
      const chance = random();
      const water = waterCost(point);
      if (Number.isFinite(water)) {
        if (chance > 0.22) continue;
        const width = 0.9 + random() * 3.4;
        const shade = water === 1 ? '#3A6870' : '#82A79A';
        surface.ribbon([offset(point, -width / 2, 0), offset(point, width / 2, 0)], 0.12 + random() * 0.18, 0.155, shade);
        if (water === 2 && chance < 0.061) {
          surface.disc(offset(point, 1.65, 0.45), 0.31 + random() * 0.72, 0.162, '#718E60', 5, 0.78);
        }
        continue;
      }
      const cost = landCost(point);
      if (!(cost === 1 || cost === 1.5)) continue;
      const grove = 0.4 + Math.sin(x * 0.093 + y * 0.117) * Math.cos(y * 0.072 - x * 0.043) * 0.6;
      if (cost === 1.5 || chance < 0.135 * grove) {
        const canopy = 0.65 + random() * 1.4;
        const height = canopy * (1.45 + random() * 1.25);
        const shade = palette.leaf[Math.floor(random() * palette.leaf.length)];
        surface.disc(offset(point, 0.45, 0.48), canopy * 0.93, 0.041, cost === 1.5 ? '#3F583F' : '#748254', 6, 0.7);
        surface.tower(point, 0.03, height * 0.84, 0.16, 0.08, '#706044', 4);
        surface.tower(point, height * 0.38, height * 0.67, canopy * 0.85, canopy, tint(shade, 0.93), 5);
        surface.tower(offset(point, 0.15, 0), height * 0.67, height + canopy * 0.3, canopy, 0.06, shade, 5);
      } else if (chance < 0.15) {
        const width = 0.20 + random() * 0.36;
        surface.tower(point, 0.034, width * 0.43, width, width * 0.54, '#A8A17B', 5);
      } else if (chance > 0.63) {
        const blade = 0.32 + random() * 0.63;
        const shade = chance < 0.82 ? '#788753' : '#A1A773';
        surface.triangle([point[0] - 0.09, point[1], 0.03], [point[0] + 0.10, point[1], 0.03],
          [point[0] + 0.22, point[1] - 0.11, blade], shade);
      }
    }
  }
}

export function drawTerrain(scene: Scene, material: StandardMaterial, bounds: BoardBounds, campaign: boolean) {
  const surface = new Surface(bounds);
  groundTiles(surface, bounds);
  waterAndRoads(surface, campaign);
  drawCrossings(surface, bounds);
  if (isWithin(atlas.water.beacon, bounds, 55)) drawBeacon(surface);
  foliageAndRipples(surface, bounds);
  const gates = cityModels(surface, scene, material, bounds);
  surface.mesh('Crownmere atlas terrain', scene, material).freezeWorldMatrix();
  return gates;
}
