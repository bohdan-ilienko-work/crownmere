import { realmSightAreas } from "@crownmere/simulation";
import type { Point, RealmSightArea, RealmState } from "@crownmere/simulation";

type Interval = [from: number, through: number];
type GroupKind = "army" | "fleet";
const epsilon = 0.00001;
const width = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const pointAt = (a: Point, b: Point, t: number): Point => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

export interface ObservedMarch {
  id: string;
  faction: number;
  kind: GroupKind;
  spans: Point[][];
}

export interface MarchPlayback extends Omit<ObservedMarch, "spans"> {
  path: readonly Point[];
  durationMs: number;
}

function sightIntervals(a: Point, b: Point, areas: readonly RealmSightArea[], margin: number): Interval[] {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const lengthSquared = dx * dx + dy * dy;
  const intervals = areas.flatMap(({ point, range }): Interval[] => {
    const radius = range - margin;
    if (radius <= 0) return [];
    const [x, y] = [point[0] - a[0], point[1] - a[1]];
    const center = (dx * x + dy * y) / lengthSquared;
    const perpendicularSquared = (x - dx * center) ** 2 + (y - dy * center) ** 2;
    if (perpendicularSquared >= radius * radius) return [];
    const extent = Math.sqrt((radius * radius - perpendicularSquared) / lengthSquared);
    const from = Math.max(0, center - extent);
    const through = Math.min(1, center + extent);
    return through - from > epsilon ? [[from, through]] : [];
  }).sort((left, right) => left[0] - right[0]);
  const union: Interval[] = [];
  for (const interval of intervals) {
    const previous = union.at(-1);
    if (previous && interval[0] <= previous[1] + epsilon) previous[1] = Math.max(previous[1], interval[1]);
    else union.push(interval);
  }
  return union;
}

function sharedIntervals(before: Interval[], after: Interval[]): Interval[] {
  const spans: Interval[] = [];
  let left = 0;
  let right = 0;
  while (left < before.length && right < after.length) {
    const from = Math.max(before[left][0], after[right][0]);
    const through = Math.min(before[left][1], after[right][1]);
    if (through - from > epsilon) spans.push([from, through]);
    if (before[left][1] <= after[right][1]) left += 1;
    else right += 1;
  }
  return spans;
}

export function marchSightSpans(path: readonly Point[], before: readonly RealmSightArea[], after: readonly RealmSightArea[], margin: number): Point[][] {
  const tracks: Point[][] = [];
  let current: Point[] | undefined;
  for (let index = 1; index < path.length; index += 1) {
    const [a, b] = [path[index - 1], path[index]];
    if (width(a, b) < epsilon) continue;
    const spans = sharedIntervals(sightIntervals(a, b, before, margin), sightIntervals(a, b, after, margin));
    for (const [from, through] of spans) {
      const start = pointAt(a, b, from);
      if (!current || from > epsilon) {
        current = [start];
        tracks.push(current);
      }
      current.push(pointAt(a, b, through));
      if (through < 1 - epsilon) current = undefined;
    }
    if (!spans.length) current = undefined;
  }
  return tracks.filter((track) => track.reduce((distance, point, index) => index ? distance + width(track[index - 1], point) : 0, 0) >= 1);
}

function groups(state: RealmState) {
  return [
    ...state.armies.filter((army) => !army.held && !army.embarkedOn && army.faction !== state.player)
      .map((army) => ({ ...army, kind: "army" as const })),
    ...state.fleets.filter((fleet) => !fleet.held && fleet.faction !== state.player)
      .map((fleet) => ({ ...fleet, kind: "fleet" as const })),
  ];
}

export function observedMarches(before: RealmState, after: RealmState): ObservedMarch[] {
  const previous = new Map(groups(before).map((group) => [group.id, group]));
  const moves = groups(after).flatMap(({ id, faction, kind, position, marchPath }) => {
    const start = previous.get(id);
    if (!start || faction !== start.faction || kind !== start.kind || !marchPath || marchPath.length < 2
      || width(start.position, position) < 1 || width(start.position, marchPath[0]) > epsilon
      || width(position, marchPath[marchPath.length - 1]) > epsilon) return [];
    return [{ id, faction, kind, marchPath }];
  });
  if (!moves.length) return [];
  const oldSight = realmSightAreas(before, before.player);
  const newSight = realmSightAreas(after, after.player);
  return moves.flatMap(({ id, faction, kind, marchPath }) => {
    // Reserve room for the map glyph offset and the maximum woodland concealment.
    // Keeping shared sight in both states also prevents a moving observer unveiling its unseen route.
    const margin = kind === "army" ? 3 + (faction === 5 ? 6 : 3) : 1;
    const spans = marchSightSpans(marchPath, oldSight, newSight, margin);
    return spans.length ? [{ id, faction, kind, spans }] : [];
  });
}
