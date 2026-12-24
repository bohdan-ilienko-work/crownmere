import { settlementWallMaterial, type Point, type SettlementPlan, type SettlementWall, type SettlementWallLayer } from '@crownmere/simulation';

type Curtain = { id?: string; side?: SettlementWall; from: Point; to: Point; layer: SettlementWallLayer };
type Aperture = { id: string; kind: 'gate' | 'section'; begin: number; end: number };

interface WallSpan {
  x: number;
  y: number;
  tx: number;
  ty: number;
  length: number;
  halfDepth: number;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  openings: readonly Aperture[];
}

interface NearbySpan {
  span: WallSpan;
  nx: number;
  ny: number;
  anchorAlong: number;
  anchorDepth: number;
}

export type GroundWallClamp = (point: Point, figureRadius?: number) => Point;

const sides = ['front', 'right', 'back', 'left'] as const;
const wallClearance = 0.035;
const minimumSpan = 0.001;

function collisionSpans(plan: SettlementPlan): WallSpan[] {
  const siege = plan.siege;
  if (!siege) return [];
  const fort = plan.fortifications;
  const ring = fort?.perimeter?.length === 4 ? fort.perimeter : plan.court;
  const walls: readonly Curtain[] = siege.walls?.length ? siege.walls : sides.map((side, index) => ({
    side, from: ring[index], to: ring[(index + 1) % ring.length], layer: 'outer',
  }));

  return walls.flatMap(({ id, side, from, to, layer }) => {
    const dx = to[0] - from[0];
    const dy = to[1] - from[1];
    const length = Math.hypot(dx, dy);
    if (length < minimumSpan) return [];
    const tx = dx / length;
    const ty = dy / length;
    const rank = fort?.rank ?? 0;
    const material = fort?.layers?.find(({ id }) => id === layer)?.material
      ?? settlementWallMaterial(plan.cityId, plan.level, rank, layer);
    const halfDepth = material === 'palisade' ? 0.32 : material === 'timber' ? 0.38
      : (id ? 0.72 + rank * 0.035 : 0.61 + rank * 0.07) / 2;
    const along = ([x, y]: Point) => (x - from[0]) * tx + (y - from[1]) * ty;
    const gateRanges = siege.entries.flatMap((gate): Aperture[] => {
      if (gate.kind !== 'gate' || (id ? gate.wallId !== id : gate.wall !== side)) return [];
      const center = along(gate.position);
      return [{ id: gate.id, kind: 'gate', begin: center - gate.openingWidth / 2, end: center + gate.openingWidth / 2 }];
    });
    const sectionRanges = (siege.sections ?? []).flatMap((section): Aperture[] => {
      if (section.wallId !== id) return [];
      const a = along(section.from);
      const b = along(section.to);
      return [{ id: section.id, kind: 'section', begin: Math.min(a, b), end: Math.max(a, b) }];
    });
    const openings = [...gateRanges, ...sectionRanges];
    const alongWall = (offset: number) => Math.max(0, Math.min(length, offset));
    const bounds = [0, length, ...openings.flatMap(({ begin, end }) => [alongWall(begin), alongWall(end)])].sort((a, b) => a - b);
    return bounds.slice(1).flatMap((end, index): WallSpan[] => {
      const begin = bounds[index];
      if (end - begin < minimumSpan) return [];
      const middle = (begin + end) / 2;
      const cuts = openings.filter((opening) => opening.begin < middle && opening.end > middle);
      const x = from[0] + begin * tx;
      const y = from[1] + begin * ty;
      const ex = from[0] + end * tx;
      const ey = from[1] + end * ty;
      const depth = cuts.some(({ kind }) => kind === 'gate') ? 0.19 : halfDepth;
      return [{ x, y, tx, ty, length: end - begin, halfDepth: depth, openings: cuts,
        minX: Math.min(x, ex) - depth, minY: Math.min(y, ey) - depth,
        maxX: Math.max(x, ex) + depth, maxY: Math.max(y, ey) + depth }];
    });
  });
}

/** Clip a ground formation's rendered figures independently of its simulated centre. */
export class GroundWallCollision {
  private readonly spans: readonly WallSpan[];
  private readonly sections: NonNullable<NonNullable<SettlementPlan['siege']>['sections']>;
  private readonly sectionOpen = new Set<string>();
  private readonly gateOpen = new Set<string>();
  private active: readonly WallSpan[];

  constructor(plan?: SettlementPlan) {
    this.spans = plan ? collisionSpans(plan) : [];
    this.sections = plan?.siege?.sections ?? [];
    this.active = this.spans;
    this.setSections();
  }

  setSections(strengths?: Readonly<Record<string, number>>) {
    let changed = false;
    for (const { id, strength } of this.sections) {
      const open = (strengths?.[id] ?? strength) <= 0;
      if (open === this.sectionOpen.has(id)) continue;
      if (open) this.sectionOpen.add(id);
      else this.sectionOpen.delete(id);
      changed = true;
    }
    if (changed) this.refresh();
  }

  setGates(openIds: ReadonlySet<string>) {
    let changed = openIds.size !== this.gateOpen.size;
    if (!changed) for (const id of openIds) {
      if (this.gateOpen.has(id)) continue;
      changed = true;
      break;
    }
    if (!changed) return;
    this.gateOpen.clear();
    for (const id of openIds) this.gateOpen.add(id);
    this.refresh();
  }

  private refresh() {
    this.active = this.spans.filter(({ openings }) => !openings.some(({ id, kind }) =>
      (kind === 'gate' ? this.gateOpen : this.sectionOpen).has(id)));
  }

  nearby(anchor: Point, reach: number, previous = anchor): GroundWallClamp | undefined {
    if (!this.active.length) return undefined;
    const nearby: NearbySpan[] = [];
    const [x, y] = anchor;
    for (const span of this.active) {
      if (span.minX > x + reach || span.maxX < x - reach || span.minY > y + reach || span.maxY < y - reach) continue;
      const { x: sx, y: sy, tx, ty, halfDepth } = span;
      const offsetX = x - sx;
      const offsetY = y - sy;
      const depth = offsetY * tx - offsetX * ty;
      // The centre may be between the faces for a frame when crossing an open gate.
      const sideDepth = Math.abs(depth) < halfDepth ? (previous[1] - sy) * tx - (previous[0] - sx) * ty : depth;
      const side = Math.sign(sideDepth) || Math.sign(depth) || 1;
      nearby.push({ span, nx: -ty * side, ny: tx * side,
        anchorAlong: offsetX * tx + offsetY * ty, anchorDepth: depth * side });
    }
    if (!nearby.length) return undefined;

    return (point, figureRadius = 0.25) => {
      let [x, y] = point;
      const margin = figureRadius + wallClearance;
      // A projection along one face can bring the figure into its neighbouring wall at a corner.
      for (let pass = 0; pass < 2; pass++) {
        let changed = false;
        for (const { span, nx, ny, anchorAlong, anchorDepth } of nearby) {
          const dx = x - span.x;
          const dy = y - span.y;
          const depth = dx * nx + dy * ny;
          const face = span.halfDepth + margin;
          if (depth >= face - minimumSpan) continue;

          // Test only the part of the ray crossing the wall's thickness. A diagonal ray
          // through an opening is clear unless its footprint touches an intact jamb.
          const delta = anchorDepth - depth;
          const enter = anchorDepth > face ? (anchorDepth - face) / delta : 0;
          const exit = depth < -face && delta > 0 ? (anchorDepth + face) / delta : 1;
          if (enter > exit) continue;
          const along = dx * span.tx + dy * span.ty;
          const alongDelta = along - anchorAlong;
          const a = anchorAlong + alongDelta * enter;
          const b = anchorAlong + alongDelta * exit;
          if (Math.max(a, b) < -margin || Math.min(a, b) > span.length + margin) continue;

          x += nx * (face - depth);
          y += ny * (face - depth);
          changed = true;
        }
        if (!changed) break;
      }
      return x === point[0] && y === point[1] ? point : [x, y];
    };
  }
}
