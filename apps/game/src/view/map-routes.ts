import type { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial';
import type { Mesh } from '@babylonjs/core/Meshes/mesh';
import type { Scene } from '@babylonjs/core/scene';
import type { Point } from '@crownmere/simulation';
import { distance, offset, Surface, type BoardBounds } from './geometry';

export interface BoardTradeRoute {
  id: string;
  mode: 'land' | 'sea';
  segments: readonly (readonly Point[])[];
  active: boolean;
}

export interface BoardMarchLeg {
  turn: number;
  points: readonly Point[];
}

type TradePart = { route: BoardTradeRoute; points: readonly Point[]; bounds: BoardBounds };
type MarchEdge = { from: Point; dx: number; dy: number; length: number; bounds: BoardBounds };

const tradeColors = {
  land: { base: '#C6A777', highlight: '#FFE1A0', shadow: '#675035', dash: 2.45, gap: 2.55 },
  sea: { base: '#94C5BC', highlight: '#CEF5E2', shadow: '#2D584F', dash: 3.55, gap: 3.00 },
};
const marchColors = ['#F8CB75', '#93D9CE', '#F3A88F', '#C9B6F0', '#C9DF92'];
const tradeHitRadius = 10;

function pathBounds(points: readonly Point[]): BoardBounds {
  const [x, y] = points[0];
  const bounds = { minX: x, maxX: x, minY: y, maxY: y };
  for (const [px, py] of points) {
    bounds.minX = Math.min(bounds.minX, px);
    bounds.minY = Math.min(bounds.minY, py);
    bounds.maxX = Math.max(bounds.maxX, px);
    bounds.maxY = Math.max(bounds.maxY, py);
  }
  return bounds;
}

function pointAlong(a: Point, b: Point, amount: number): Point {
  return [a[0] + (b[0] - a[0]) * amount, a[1] + (b[1] - a[1]) * amount];
}

function dashPath(points: readonly Point[], dash: number, gap: number, draw: (from: Point, to: Point, edge: number) => void) {
  let painting = true;
  let remaining = dash;
  for (let index = 1; index < points.length; index += 1) {
    const from = points[index - 1];
    const to = points[index];
    const length = distance(from, to);
    for (let walked = 0; walked + 0.00001 < length;) {
      const step = Math.min(remaining, length - walked);
      if (painting) draw(pointAlong(from, to, walked / length), pointAlong(from, to, (walked + step) / length), index);
      remaining -= step;
      walked += step;
      if (remaining > 0.00001) continue;
      painting = !painting;
      remaining = painting ? dash : gap;
    }
  }
}

function coveredByMarch(from: Point, to: Point, edges: readonly MarchEdge[]) {
  const [x, y] = pointAlong(from, to, 0.5);
  const dx = to[0] - from[0], dy = to[1] - from[1];
  const length = Math.hypot(dx, dy);
  for (const edge of edges) {
    const { bounds } = edge;
    if (x < bounds.minX - 0.8 || x > bounds.maxX + 0.8 || y < bounds.minY - 0.8 || y > bounds.maxY + 0.8) continue;
    if (Math.abs(dx * edge.dy - dy * edge.dx) > length * edge.length * 0.38) continue;
    const ax = x - edge.from[0], ay = y - edge.from[1];
    if (Math.abs(ax * edge.dy - ay * edge.dx) < edge.length * 0.75) return true;
  }
  return false;
}

function layTrade(surface: Surface, { route, points }: TradePart, selected: boolean, drawnEdges: Set<string>, march: readonly MarchEdge[]) {
  const style = tradeColors[route.mode];
  const y = selected ? 0.435 : 0.355;
  const width = selected ? 1.18 : route.mode === 'sea' ? 0.95 : 0.78;
  const ink = route.active ? selected ? style.highlight : style.base : selected ? '#F3BCA1' : '#AD9588';
  // Several routes can use the same stretch of road or approach to a port.
  // Keep the shared stretch dashed instead of filling its gaps with a second phase.
  const visible = points.map((point, index) => {
    if (!index) return false;
    const from = points[index - 1].join(',');
    const to = point.join(',');
    const key = `${route.mode}:${from < to ? `${from}/${to}` : `${to}/${from}`}`;
    if (drawnEdges.has(key)) return false;
    drawnEdges.add(key);
    return true;
  });
  dashPath(points, style.dash, style.gap, (a, b, edge) => {
    if (!visible[edge] || coveredByMarch(a, b, march)) return;
    surface.ribbon([a, b], width + 0.34, y, route.active ? style.shadow : '#685145');
    surface.ribbon([a, b], width, y + 0.012, ink);
  });
}

function endArrow(surface: Surface, from: Point, to: Point, size: number, ink: string) {
  const direction = Math.atan2(to[1] - from[1], to[0] - from[0]);
  const tip = (point: Point, y: number) => [point[0], point[1], y] as const;
  for (const [scale, height, shade] of [[1.14, 0.542, '#5F4537'], [1, 0.559, ink]] as const) {
    const left = offset(to, -size * scale, size * 0.62 * scale, direction);
    const right = offset(to, -size * scale, -size * 0.62 * scale, direction);
    const notch = offset(to, -size * 0.76, 0, direction);
    surface.quad(tip(to, height), tip(left, height), tip(notch, height), tip(right, height), shade);
  }
}

function marchPath(surface: Surface, { turn, points }: BoardMarchLeg) {
  if (points.length < 2) return;
  const end = points.at(-1)!;
  const length = points.reduce((span, point, index) => span + (index ? distance(point, points[index - 1]) : 0), 0);
  if (length < 0.06) return;
  const size = Math.min(2.65, length * 0.78);
  const color = marchColors[turn % marchColors.length] ?? marchColors[0];
  const width = turn === 0 ? 1.07 : 0.94;
  const stops = [...points];
  let trim = size * 0.76;
  while (trim > 0) {
    const last = stops.pop()!;
    const before = stops.at(-1)!;
    const edge = distance(last, before);
    if (edge > trim) {
      stops.push(pointAlong(last, before, trim / edge));
      break;
    }
    trim -= edge;
  }
  dashPath(stops, 2.2, 1.7, (a, b) => {
    surface.ribbon([a, b], width + 0.45, 0.50, '#5F4537');
    surface.ribbon([a, b], width, 0.520, color);
  });
  endArrow(surface, stops.at(-1)!, end, size, color);
}

export class CampaignRoutes {
  private parts: TradePart[] = [];
  private network?: Mesh;
  private highlight?: Mesh;
  private march?: Mesh;
  private networkKey?: string;
  private marchKey?: string;
  private marchEdges: MarchEdge[] = [];
  private selected?: string;

  constructor(private readonly scene: Scene, private readonly material: StandardMaterial, private readonly bounds: BoardBounds,
    private readonly landHeight: (point: Point) => number) {}

  trade(routes?: readonly BoardTradeRoute[], selected?: string) {
    const key = routes?.length ? `${JSON.stringify(routes.map(({ id, mode, segments, active }) =>
      [id, mode, active, segments]))}/${this.marchKey ?? ''}` : undefined;
    const changed = key !== this.networkKey;
    if (changed) {
      this.networkKey = key;
      this.network?.dispose();
      this.parts = (routes ?? []).flatMap((route) => route.segments.filter((points) => points.length > 1)
        .map((points) => ({ route, points, bounds: pathBounds(points) })));
      this.network = this.tradeMesh(this.parts, false);
    }
    if (changed || selected !== this.selected) {
      this.selected = selected;
      this.highlight?.dispose();
      this.highlight = selected ? this.tradeMesh(this.parts.filter(({ route }) => route.id === selected), true) : undefined;
    }
  }

  movement(legs?: readonly BoardMarchLeg[]) {
    const key = legs?.length ? JSON.stringify(legs.map(({ turn, points }) => [turn, points])) : undefined;
    if (key === this.marchKey) return;
    this.marchKey = key;
    this.march?.dispose();
    this.march = undefined;
    this.marchEdges = [];
    if (!legs?.length) return;
    const surface = new Surface(this.bounds, this.landHeight);
    for (const leg of legs) {
      marchPath(surface, leg);
      for (let index = 1; index < leg.points.length; index++) {
        const from = leg.points[index - 1], to = leg.points[index];
        const length = distance(from, to);
        if (length > 0) this.marchEdges.push({ from, dx: to[0] - from[0], dy: to[1] - from[1], length, bounds: pathBounds([from, to]) });
      }
    }
    this.march = surface.mesh('Campaign march stages', this.scene, this.material);
    this.march.freezeWorldMatrix();
  }

  hit(pixel: Point, world: Point, worldPadding: number, project: (point: Point, height: number) => Point) {
    let best = tradeHitRadius;
    let match: { id: string; point: Point } | undefined;
    for (const { route, points, bounds } of this.parts) {
      if (world[0] < bounds.minX - worldPadding || world[0] > bounds.maxX + worldPadding
        || world[1] < bounds.minY - worldPadding || world[1] > bounds.maxY + worldPadding) continue;
      const routeHeight = (point: Point) => (route.mode === 'sea' ? 0 : this.landHeight(point)) + (route.id === this.selected ? 0.435 : 0.355);
      let a = project(points[0], routeHeight(points[0]));
      for (let index = 1; index < points.length; index++) {
        const to = points[index];
        const b = project(to, routeHeight(to));
        const dx = b[0] - a[0];
        const dy = b[1] - a[1];
        const fraction = Math.max(0, Math.min(1, ((pixel[0] - a[0]) * dx + (pixel[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
        const score = distance(pixel, pointAlong(a, b, fraction));
        if (score < best - 0.0001 || (score <= best && route.id === this.selected)) {
          best = score;
          match = { id: route.id, point: pointAlong(points[index - 1], to, fraction) };
        }
        a = b;
      }
    }
    return match;
  }

  private tradeMesh(parts: readonly TradePart[], selected: boolean) {
    if (!parts.length) return undefined;
    const surfaces = { land: new Surface(this.bounds, this.landHeight), sea: new Surface(this.bounds) };
    const drawnEdges = new Set<string>();
    for (const part of [...parts].sort((a, b) => Number(b.route.active) - Number(a.route.active))) {
      layTrade(surfaces[part.route.mode], part, selected, drawnEdges, this.marchEdges);
    }
    const root = surfaces.land.mesh(selected ? 'Selected land trade route' : 'Land trade routes', this.scene, this.material);
    const sea = surfaces.sea.mesh(selected ? 'Selected sea trade route' : 'Sea trade routes', this.scene, this.material);
    sea.parent = root;
    root.freezeWorldMatrix();
    sea.freezeWorldMatrix();
    return root;
  }
}
