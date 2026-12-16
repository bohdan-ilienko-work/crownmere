import type { Point } from './atlas';

export interface RoadCenterlineOptions {
  id: string;
  costAt(point: Point): number;
  lockedSegments?: readonly number[];
  variation?: number;
  width?: number;
}

interface Lane {
  point: Point;
  offset: number;
  total: number;
  previous?: Lane;
}

const distance = (a: Point, b: Point) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const interpolate = (a: Point, b: Point, t: number): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

function roadPreference(seed: string, span: number, variation: number) {
  let hash = 2166136261;
  for (const character of seed) hash = Math.imul(hash ^ character.charCodeAt(0), 16777619);
  const firstPhase = (hash & 255) / 255 * 2 * Math.PI;
  const secondPhase = ((hash >>> 8) & 255) / 255 * 2 * Math.PI;
  const frequency = 1.2 + ((hash >>> 16) & 255) / 255;
  const amplitude = Math.min(24, span * 0.19) * variation;
  return (t: number) => amplitude * Math.sin(Math.PI * t) * (
    0.74 * Math.sin(Math.PI * t * frequency + firstPhase) + 0.26 * Math.sin(3.2 * Math.PI * t + secondPhase)
  );
}

function edgeCost(a: Point, b: Point, costAt: RoadCenterlineOptions['costAt'], clearance = 0): number {
  const length = distance(a, b);
  if (!length) return 0;
  const slices = Math.ceil(length / 1.25);
  const nx = (a[1] - b[1]) / length * clearance;
  const nz = (b[0] - a[0]) / length * clearance;
  let total = 0;
  for (let step = 0; step <= slices; step++) {
    const point = interpolate(a, b, step / slices);
    const cost = costAt(point);
    if (!Number.isFinite(cost)) return Infinity;
    if (clearance && step > 0 && step < slices && (
      !Number.isFinite(costAt([point[0] + nx, point[1] + nz])) || !Number.isFinite(costAt([point[0] - nx, point[1] - nz]))
    )) return Infinity;
    total += cost * (step === 0 || step === slices ? 0.5 : 1);
  }
  return total * length / slices;
}

function searchSegment(a: Point, b: Point, options: RoadCenterlineOptions, preference: (t: number) => number,
  radius: number, clearance: number): Point[] | null {
  const length = distance(a, b);
  const layers = Math.ceil(length / 8);
  const advance = length / layers;
  const normal: Point = [(a[1] - b[1]) / length, (b[0] - a[0]) / length];
  const laneStep = Math.max(2, radius / 8);
  const lanes = Math.floor(radius / laneStep);
  const maxShift = Math.max(advance * 1.25, laneStep * 2);
  const guideScale = Math.max(3, Math.min(14, length * 0.11));
  let current: Lane[] = [{ point: a, offset: 0, total: 0 }];
  for (let layer = 1; layer <= layers; layer++) {
    const t = layer / layers;
    const guide = preference(t);
    const origin = layer === layers ? b : interpolate(a, b, t);
    const next: Lane[] = [];
    const last = layer === layers ? 0 : lanes;
    for (let lane = -last; lane <= last; lane++) {
      const offset = lane * laneStep;
      const point: Point = lane ? [origin[0] + offset * normal[0], origin[1] + offset * normal[1]] : origin;
      if (!Number.isFinite(options.costAt(point))) continue;
      const deviation = (offset - guide) / guideScale;
      const preferenceCost = advance * 0.55 * deviation * deviation;
      let total = Infinity;
      let previous: Lane | undefined;
      for (const prior of current) {
        if (Math.abs(offset - prior.offset) > maxShift || prior.total + preferenceCost >= total) continue;
        const score = prior.total + preferenceCost + edgeCost(prior.point, point, options.costAt, clearance);
        if (score < total) { total = score; previous = prior; }
      }
      if (previous) next.push({ point, offset, total, previous });
    }
    if (!next.length) return null;
    current = next;
  }
  const route: Point[] = [];
  for (let lane: Lane | undefined = current[0]; lane; lane = lane.previous) route.push(lane.point);
  return route.reverse();
}

function easeCorners(points: readonly Point[], costAt: RoadCenterlineOptions['costAt'], clearance: number): Point[] {
  const eased = [points[0]];
  for (let index = 1; index < points.length - 1; index++) {
    const corner = points[index];
    const before = interpolate(corner, points[index - 1], 0.27);
    const after = interpolate(corner, points[index + 1], 0.27);
    const chord = edgeCost(before, after, costAt, clearance);
    if (Number.isFinite(chord) && chord <= 1.13 * (edgeCost(before, corner, costAt, clearance) + edgeCost(corner, after, costAt, clearance))) {
      eased.push(before, after);
    } else eased.push(corner);
  }
  eased.push(points[points.length - 1]);
  return eased.slice(1).every((point, index) => Number.isFinite(edgeCost(eased[index], point, costAt, clearance))) ? eased : [...points];
}

/** Survey each authored span in order, preserving gates, waypoints, and any locked crossing approaches. */
export function windRoadCenterline(anchors: readonly Point[], options: RoadCenterlineOptions): Point[] | null {
  if (anchors.length < 2) return null;
  const centerline: Point[] = [anchors[0]];
  for (let index = 1; index < anchors.length; index++) {
    const a = anchors[index - 1];
    const b = anchors[index];
    const span = distance(a, b);
    if (span < 0.00001) continue;
    const clearance = Math.max(0, options.width ?? 0) * 0.42;
    const locked = options.lockedSegments?.includes(index - 1);
    if (!locked && span >= 10) {
      const preference = roadPreference(`${options.id}/${index}`, span, Math.max(0, options.variation ?? 1));
      const radius = Math.max(10, Math.min(36, span * 0.24));
      const fitting = searchSegment(a, b, options, preference, radius, clearance);
      if (fitting) {
        centerline.push(...easeCorners(fitting, options.costAt, clearance).slice(1));
        continue;
      }
      const fallback = searchSegment(a, b, options, preference, Math.min(72, radius * 2), 0);
      if (fallback) {
        centerline.push(...easeCorners(fallback, options.costAt, 0).slice(1));
        continue;
      }
    }
    if (!Number.isFinite(edgeCost(a, b, options.costAt))) return null;
    centerline.push(b);
  }
  return centerline.length >= 2 ? centerline : null;
}
