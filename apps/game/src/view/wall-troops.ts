import type { Point, SettlementPlan } from '@crownmere/simulation';
import { distance } from './geometry';

type WallPost = NonNullable<SettlementPlan['siege']>['wallPositions'][number];

export interface WallFooting {
  station: WallPost;
  heading: number;
  tangentLimit: number;
  closestRow: number;
  farthestRow: number;
}

export interface ClimbPath {
  foot: Point;
  crest: Point;
  exit: Point;
  height: number;
  heading: number;
  ladder: boolean;
}

export interface LadderOptions {
  groundOffsets?: readonly Point[];
  /** Available half-width along the wall, measured in world coordinates. */
  tangentLimit?: number;
  contested?: boolean;
  repelled?: boolean;
}

export interface LadderFooting {
  point: Point;
  /** Offset above the ground at point, not the height at the centre of the unit. */
  height: number;
  yaw: number;
  phase: 'waiting' | 'climbing' | 'crest' | 'descending' | 'landed';
}

export const unitInterval = (value: number) => Math.max(0, Math.min(1, value));

export function interpolatePoint(from: Point, to: Point, progress: number): Point {
  return [from[0] + (to[0] - from[0]) * progress, from[1] + (to[1] - from[1]) * progress];
}

/**
 * The simulation reaches the lip at 1 and the court at 2. Until the guard
 * yields only the head of the file can reach the lip. Reversing the same
 * clock sends the whole column back down, including after a replay seek.
 */
export function ladderFooting(path: ClimbPath, progression: number, figureIndex: number, count: number,
  heightAt: (point: Point) => number, options?: LadderOptions): LadderFooting {
  const { foot, crest, exit, height, heading } = path;
  const sin = Math.sin(heading), cos = Math.cos(heading);
  const offset = (origin: Point, across: number, forward: number): Point => [
    origin[0] + across * cos + forward * sin, origin[1] + across * sin - forward * cos,
  ];
  const limit = Math.max(0, options?.tangentLimit ?? 3);
  const up = Math.max(1.7, Math.hypot(distance(foot, crest), height + 0.42) / 1.48);
  const cross = 1.12;
  const down = Math.max(1.6, height / 1.36);
  const clear = cross + down;
  const released = options?.contested || options?.repelled ? 0 : unitInterval((progression - 1) / 0.94);
  // Distances are in places in the queue. No dependence on FPS or wall-clock
  // time. Leave the last few ticks for reforming after the tail touches down.
  const place = (unitInterval(progression) - 1) * up + released * (count + clear) - figureIndex;
  if (place < -up || place >= clear) {
    const waiting = place < -up;
    const slots = waiting ? -up - place : place - clear;
    // Alternate files merge into a single approach and fan out on the far
    // side. Restrict the number of files near corners instead of stacking
    // the outermost ones at the boundary.
    // Keep the same files after losses, even if the fight at the lip costs
    // enough men to change the ideal width of a fresh formation.
    const capacity = options?.groundOffsets?.length || count;
    const half = Math.min(3, Math.floor(limit / 0.9), Math.floor(Math.sqrt(capacity) / 2));
    const files = 1 + 2 * half;
    const file = figureIndex % files;
    const lateral = Math.ceil(file / 2) * (file % 2 ? -0.9 : 0.9);
    const rank = options?.groundOffsets?.[figureIndex];
    const variation = rank ? Math.sin(rank[0] * 2.3 + rank[1]) : 0;
    const spread = unitInterval(slots / 3.2);
    const across = Math.max(-limit, Math.min(limit, lateral + variation * 0.06)) * spread;
    const depth = 0.60 * Math.min(3, slots) + 0.88 * Math.max(0, slots - 3) / files;
    const point = offset(waiting ? foot : exit, across, waiting ? -depth : depth);
    const yaw = heading + (waiting ? -1 : 1) * Math.atan2(across, depth + 0.4) * (waiting ? 0.8 : 0.52);
    return { point, height: 0, yaw, phase: waiting ? 'waiting' : 'landed' };
  }
  if (place < 0) {
    const fraction = unitInterval(1 + place / up);
    const point = interpolatePoint(foot, crest, fraction);
    const base = heightAt(foot);
    const top = heightAt(crest) + height + 0.42;
    return { point, height: base + (top - base) * fraction - heightAt(point), yaw: heading, phase: 'climbing' };
  }
  const flank = figureIndex % 2 ? -1 : 1;
  const lane = flank * Math.min(limit, 0.55);
  const run = distance(crest, exit);
  const deck = Math.min(0.75, run * 0.6);
  if (place < cross) {
    const stride = unitInterval(place / cross);
    const point = offset(crest, lane * stride, deck * stride);
    return { point, height: height + 0.42 * (1 - stride), yaw: heading + flank * 0.4 * Math.sin(Math.PI * stride), phase: 'crest' };
  }
  const progress = unitInterval((place - cross) / down);
  // Step across the gallery first, then descend on its courtyard side.
  const point = interpolatePoint(offset(crest, lane, deck), exit, 1 - (1 - progress) ** 3);
  const drop = unitInterval((progress - 0.18) / 0.82);
  return { point, height: height * (1 - drop), yaw: heading, phase: 'descending' };
}

export function wallFootings(plan?: SettlementPlan): Map<string, WallFooting> {
  const posts = new Map<string, WallFooting>();
  const siege = plan?.siege;
  if (!siege) return posts;
  for (const station of siege.wallPositions) {
    const { position, access } = station;
    const wall = siege.walls?.find(({ id }) => id === station.wallId);
    const heading = Math.atan2(position[0] - access[0], access[1] - position[1]);
    let tangentLimit = 1.16;
    let closestRow = -0.07;
    let farthestRow = 0.16;
    if (wall) {
      const length = distance(wall.from, wall.to);
      if (length > 0) {
        const [dx, dy] = [(wall.to[0] - wall.from[0]) / length, (wall.to[1] - wall.from[1]) / length];
        const projection = ([x, y]: Point) => (x - wall.from[0]) * dx + (y - wall.from[1]) * dy;
        const setbackAt = ([x, y]: Point) => (x - wall.from[0]) * wall.inward[0] + (y - wall.from[1]) * wall.inward[1];
        const onWall = projection(position);
        const setback = setbackAt(position);
        const depth = Math.max(1.34, ...siege.wallPositions.filter(({ wallId }) => wallId === wall.id)
          .map(({ position: point }) => setbackAt(point) + 0.57));
        tangentLimit = Math.min(onWall, length - onWall);
        for (const gate of siege.entries) {
          if (gate.kind !== 'gate' || gate.wallId !== wall.id) continue;
          tangentLimit = Math.min(tangentLimit, Math.abs(onWall - projection(gate.position)) - gate.openingWidth / 2 - 0.28);
        }
        for (const tower of plan?.fortifications?.bastions ?? []) {
          if (tower.layerId && tower.layerId !== wall.layer || Math.abs(setbackAt(tower.position)) > tower.radius + 0.15) continue;
          tangentLimit = Math.min(tangentLimit, Math.abs(onWall - projection(tower.position)) - tower.radius * 0.85);
        }
        tangentLimit = Math.max(0.06, tangentLimit - 0.26);
        closestRow = Math.max(-0.15, 0.56 - setback);
        farthestRow = Math.max(closestRow, Math.min(0.20, depth - setback - 0.30));
      }
    }
    posts.set(station.id, { station, heading, tangentLimit, closestRow, farthestRow });
  }
  return posts;
}

export function climbFooting(path: ClimbPath, progression: number, figureIndex: number,
  heightAt: (point: Point) => number) {
  const { foot, crest, exit, height, heading, ladder } = path;
  const facing: Point = [Math.sin(heading), -Math.cos(heading)];
  const spaced = progression - figureIndex * (ladder ? 0.18 : 0.15);
  const outside = Math.max(0, -spaced);
  if (outside) return { point: [foot[0] - facing[0] * outside * 2.8, foot[1] - facing[1] * outside * 2.8] as Point, height: 0 };
  if (spaced > 1) {
    const progress = unitInterval(spaced - 1);
    const point = interpolatePoint(crest, exit, progress);
    return { point, height: (heightAt(crest) + height) * (1 - progress) + heightAt(exit) * progress - heightAt(point) };
  }
  const point = interpolatePoint(foot, crest, spaced);
  const rise = heightAt(crest) + height - heightAt(foot);
  return { point, height: heightAt(foot) + rise * spaced - heightAt(point) };
}
