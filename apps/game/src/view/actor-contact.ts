import { atlas, BATTLE_TRAFFIC_PASS_DISTANCE, landCost, tacticalCampContains, tacticalCampObstructs,
  type Point, type TacticalCampPlan } from '@crownmere/simulation';
import type { Actor, ContactFront, GroundContact, VisibleFormation } from './actor-state';
import { offset } from './geometry';
import type { GroundWallCollision } from './wall-collision';

const yieldRadius = BATTLE_TRAFFIC_PASS_DISTANCE / atlas.coordinates.tacticalUnitsPerStep;

export function updateYieldLane(actor: Actor, passer: Actor | undefined, delta: number, paused: boolean) {
  const previous = actor.yieldLane;
  const step = paused || !delta ? 1 : Math.min(1, delta * 6);
  if (passer) {
    actor.yieldLane = {
      point: passer.point,
      across: [Math.cos(passer.heading), Math.sin(passer.heading)],
      strength: (previous?.strength ?? 0) + (1 - (previous?.strength ?? 0)) * step,
    };
  } else if (previous) {
    previous.strength *= 1 - step;
    if (previous.strength < .02) actor.yieldLane = undefined;
  }
  return actor.yieldLane;
}

export function yieldFigure(figure: Point, formationOrigin: Point, lane: NonNullable<Actor['yieldLane']>, inPassage: boolean): Point {
  const [nx, ny] = lane.across;
  const x = figure[0] - lane.point[0], y = figure[1] - lane.point[1];
  const side = x * nx + y * ny;
  const along = -x * ny + y * nx;
  const opening = inPassage ? .56 : .84;
  const taper = Math.max(0, 1 - Math.abs(along) / (yieldRadius * 1.65));
  const strength = Math.max(0, opening - Math.abs(side)) * taper * lane.strength;
  if (strength < .025) return figure;
  const preferred = (formationOrigin[0] - lane.point[0]) * nx + (formationOrigin[1] - lane.point[1]) * ny;
  const shift = (Math.abs(side) > .12 ? Math.sign(side) : Math.sign(preferred) || 1) * strength;
  const moved: Point = [figure[0] + nx * shift, figure[1] + ny * shift];
  return Number.isFinite(landCost(moved)) ? moved : figure;
}

export function compressionAt(left: VisibleFormation, right: VisibleFormation) {
  const x = right.point[0] - left.point[0];
  const y = right.point[1] - left.point[1];
  if (Math.abs(x) > 12 || Math.abs(y) > 12 || Math.abs(left.elevation - right.elevation) > 1.7) return 1;
  const separation = Math.hypot(x, y);
  const minimum = 0.94;
  if (separation < 0.03) return minimum;
  const projection = ({ width, depth, figureWidth, figureDepth, cos, sin }: VisibleFormation) => {
    const across = Math.abs(x * cos + y * sin) / separation;
    const inward = Math.abs(y * cos - x * sin) / separation;
    return { full: width * across + depth * inward, figure: figureWidth * across + figureDepth * inward };
  };
  const a = projection(left);
  const b = projection(right);
  const room = separation - 0.08 - a.figure - b.figure;
  const span = a.full + b.full - a.figure - b.figure;
  return Math.max(minimum, Math.min(1, room / Math.max(0.01, span)));
}

// Immediately after a partial remount, both centres can occupy the same point.
// Only offset the rendered ranks, leaving the two simulated positions unchanged.
export function trailingFootPoint(point: Point, foot: VisibleFormation, leader: Actor, riders: VisibleFormation, walls: GroundWallCollision): Point {
  if (riders.passage || foot.passage) return point;
  const dx = point[0] - leader.marker.point[0];
  const dy = point[1] - leader.marker.point[1];
  const { cos, sin } = riders;
  if (Math.abs(dx * cos + dy * sin) >= riders.width + foot.width) return point;
  const behind = dy * cos - dx * sin;
  const depth = riders.depth + foot.depth * Math.abs(foot.cos * cos + foot.sin * sin)
    + foot.width * Math.abs(foot.sin * cos - foot.cos * sin);
  const shift = depth - Math.max(0, behind);
  if (shift <= 0) return point;
  const clamp = walls.nearby(point, shift + foot.figureDepth);
  const target = offset(point, -sin * shift, cos * shift);
  const clear = clamp?.(target, foot.figureDepth) ?? target;
  return Number.isFinite(landCost(clear)) ? clear : point;
}

export function updateGroundContact(actor: Actor, target: Actor | undefined, delta: number, paused: boolean): GroundContact | undefined {
  const previous = actor.contact;
  const step = paused || !delta ? 1 : Math.min(1, delta * (target ? 5 : 3.8));
  if (!target) {
    if (!previous || previous.blend <= 0.015 || step === 1) return actor.contact = undefined;
    previous.blend *= 1 - step;
    return previous;
  }
  const dx = target.point[0] - actor.point[0];
  const dy = target.point[1] - actor.point[1];
  const gap = Math.hypot(dx, dy);
  const x = gap > 0.03 ? dx / gap : Math.sin(actor.heading);
  const y = gap > 0.03 ? dy / gap : -Math.cos(actor.heading);
  const existing = previous?.blend ?? 0;
  return actor.contact = { x, y, gap, blend: existing >= 0.99 ? 1 : existing + (1 - existing) * step };
}

export function contactFront(contact: GroundContact, layout: VisibleFormation, foe: VisibleFormation | undefined,
  cos: number, sin: number, spacing: number): ContactFront {
  const across = contact.x * cos + contact.y * sin;
  const inward = contact.y * cos - contact.x * sin;
  let front = -Infinity;
  let back = Infinity;
  for (let index = 0; index < layout.count; index += 1) {
    const [column, row] = layout.ranks.offsets[index];
    const reach = (column * across + row * inward) * spacing;
    front = Math.max(front, reach);
    back = Math.min(back, reach);
  }
  const edge = contact.gap * 0.5 - Math.max(0.63, layout.figureDepth * 0.78 + 0.22);
  const shift = Math.min(0.66, edge - front);
  const halfWidth = foe ? Math.max(0.65, (foe.width * Math.abs(contact.y * foe.cos - contact.x * foe.sin)
    + foe.depth * Math.abs(contact.y * foe.sin + contact.x * foe.cos)) * 0.77) : Math.max(1.1, layout.width);
  // Translate intact ranks apart when their tactical centers overlap, leaving space for the fighting line.
  return { ...contact, edge: front, shift, halfWidth, activeDepth: Math.min(1.38, Math.max(0.72, (front - back) * 0.33)) };
}

export function campCompression(camp: TacticalCampPlan, { point, width, depth, cos, sin, compression }: VisibleFormation) {
  if (!tacticalCampContains(camp, point, Math.hypot(width, depth))) return compression;
  for (const factor of [compression, compression * .83, compression * .66, compression * .49]) {
    let clear = true;
    for (const across of [-1, -.5, 0, .5, 1]) {
      for (const along of [-1, -.5, 0, .5, 1]) {
        const x = width * across * factor;
        const y = depth * along * factor;
        if (tacticalCampObstructs(camp, [point[0] + x * cos - y * sin, point[1] + x * sin + y * cos])) clear = false;
      }
      if (!clear) break;
    }
    if (clear) return factor;
  }
  return Math.min(compression, .34);
}
