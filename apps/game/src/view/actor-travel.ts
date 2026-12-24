import type { Point } from '@crownmere/simulation';
import { markerPoint, type BoardMarker } from './actor-markers';
import type { Actor } from './actor-state';
import { distance } from './geometry';

export function beginTravel(actor: Actor, marker: BoardMarker) {
  if (distance(actor.marker.point, marker.point) < 0.02) return;
  if (!marker.previousPoint) { actor.travel = undefined; return; }
  const end = markerPoint(marker);
  const path = marker.movementPath?.slice(1).map((point) => markerPoint({ ...marker, point })) ?? [];
  if (path.length && distance(path[path.length - 1], end) > 0.05) {
    // Contact can stop the group on an intermediate leg of the confirmed route.
    const candidates = [actor.point, ...path];
    let nearest = Infinity;
    let endIndex = 0;
    for (let index = 1; index < candidates.length; index += 1) {
      const [a, b] = [candidates[index - 1], candidates[index]];
      const length = distance(a, b);
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const progress = length ? Math.max(0, Math.min(1, ((end[0] - a[0]) * dx + (end[1] - a[1]) * dy) / (length * length))) : 0;
      const dist = distance([a[0] + dx * progress, a[1] + dy * progress], end);
      if (dist < nearest) { nearest = dist; endIndex = index - 1; }
    }
    if (nearest < 1) path.splice(endIndex);
  }
  const points = [actor.point, ...path, end].filter((point, index, list) => index === 0 || distance(point, list[index - 1]) > 0.02);
  const offset = [0];
  for (let index = 1; index < points.length; index += 1) offset.push(offset[index - 1] + distance(points[index - 1], points[index]));
  const total = offset[offset.length - 1];
  if (total) actor.travel = { points, offset, total, elapsed: 0,
    duration: marker.observedMarchMs ? marker.observedMarchMs / 1000 : Math.min(0.90, 0.30 + total * 0.0045) };
}

export function travelPoint(actor: Actor, delta: number, paused: boolean, otherwise: Point): Point | undefined {
  const travel = actor.travel;
  if (!travel) return undefined;
  if (actor.marker.observedMarchMs) {
    const now = performance.now();
    travel.startedAt ??= now;
    travel.elapsed = (now - travel.startedAt) / 1000;
  } else travel.elapsed += delta;
  if (paused || travel.elapsed >= travel.duration) {
    actor.travel = undefined;
    return otherwise;
  }
  const fraction = Math.min(1, travel.elapsed / travel.duration);
  const traveled = (fraction * fraction * (3 - 2 * fraction)) * travel.total;
  const found = travel.offset.findIndex((length) => length > traveled);
  const index = found < 1 ? travel.points.length - 1 : found;
  const [a, b] = [travel.points[index - 1], travel.points[index]];
  const t = (traveled - travel.offset[index - 1]) / (travel.offset[index] - travel.offset[index - 1]);
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}
