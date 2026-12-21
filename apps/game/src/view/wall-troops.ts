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

export const unitInterval = (value: number) => Math.max(0, Math.min(1, value));

export function interpolatePoint(from: Point, to: Point, progress: number): Point {
  return [from[0] + (to[0] - from[0]) * progress, from[1] + (to[1] - from[1]) * progress];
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
