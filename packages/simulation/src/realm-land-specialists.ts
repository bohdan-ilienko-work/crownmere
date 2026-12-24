import { crossings, tacticalToWorld } from './atlas';
import type { Point } from './atlas';
import { createBattle, landUnitIsCavalry } from './battle';
import type { BattleTerrain, BattleUnitSpec } from './battle';
import { battleDeploymentZone, deploymentZoneFits } from './battle-deployment';
import { battleReachability, crossesWall, dot, insideBattleCourt, subtract } from './battle-navigation';
import { footprintFits, nearbyBattlePoints } from './battle-placement';
import { landUnitIsRangedSiege } from './battle-siege-weapons';
import { openingZone, siegeOpeningClearance, type CampBattleRanks, type OpeningRoom, type siegeDeploymentTerrain } from './realm-land-deployment-zones';
import { add, directLegal, distance, EPSILON } from './realm-land-routes';
import type { RealmLandEncounter } from './realm-model';
import { planTacticalCamp, tacticalCampContains, whiteBraidCampCity } from './tactical-camp';

export function openingRole(unit: BattleUnitSpec): 'cavalry' | 'artillery' | 'ram' | undefined {
  if (unit.commander) return;
  if (landUnitIsCavalry(unit.kind)) return 'cavalry';
  if (landUnitIsRangedSiege(unit.kind)) return 'artillery';
  if (unit.kind === 'RAM' || unit.kind === 'S') return 'ram';
}

export function placeOpeningSpecialists(encounter: RealmLandEncounter, deployment: ReturnType<typeof siegeDeploymentTerrain>,
  room: OpeningRoom, ranks?: readonly [CampBattleRanks, CampBattleRanks]): BattleUnitSpec[] {
  const { battle, field } = encounter;
  const { terrain, state: siege } = deployment;
  const { approach } = battle;
  const across: Point = [-approach[1], approach[0]];
  const meeting = battle.meeting!;
  const camp = battle.fieldCamp && planTacticalCamp(field, whiteBraidCampCity,
    battle.fieldCamp === true ? 'original' : 'populated');
  const lateral = (point: Point) => dot(subtract(point, meeting), across);
  const signedDepth = (point: Point) => dot(subtract(point, meeting), approach);
  const elevation = terrain.elevationAt ?? (() => 0);
  const openGround = (point: Point) => footprintFits(point, 5, (sample) => !terrain.forestAt?.(sample));
  const narrowApproach = encounter.mode === 'field' && crossings.some(({ kind, center }) =>
    kind === 'bridge' && distance(center, encounter.point) <= 5);
  let routing = siege;

  return (['attacker', 'defender'] as const).flatMap((side, index) => {
    const units = battle.units.filter((unit) => unit.side === side);
    if (!units.some(openingRole)) return units;
    const compactCrossing = narrowApproach && units.length <= 10;
    const troops = units.filter(({ commander }) => !commander);
    const infantry = troops.filter((unit) => !openingRole(unit));
    const anchors = infantry.length ? infantry : troops;
    const zone = battleDeploymentZone(battle, side);
    const sign = side === 'attacker' ? -1 : 1;
    const depth = (point: Point) => sign * signedDepth(point);
    const ranksForSide = ranks?.[index];
    const approachClear = openingZone(battle, side === 'attacker', room, ranksForSide);
    const deployed = units.map((unit) => ({ ...unit }));
    const front = Math.min(...anchors.map(({ position }) => depth(position)));
    const rear = Math.max(...anchors.map(({ position }) => depth(position)));
    const left = Math.min(...anchors.map(({ position }) => lateral(position)));
    const right = Math.max(...anchors.map(({ position }) => lateral(position)));
    const center = (left + right) / 2;
    const fitsSpacing = (minimum: number) => units.every(({ position }, i) =>
      units.slice(i + 1).every((other) => distance(position, other.position) >= minimum - EPSILON));
    const spacing = battle.gate ? 12 : fitsSpacing(23) ? 23 : fitsSpacing(18) ? 18 : 14;
    const groundHeight = anchors.reduce((total, { position }) => total + elevation(position), 0) / anchors.length;
    const at = (offset: number, back: number) => add(add(meeting, across, offset), approach, sign * back);
    const flankDepth = front + (rear - front) * 0.4;
    const siegeApproach = battle.gate && side === 'attacker' && room.gateBuffer > 0;
    const rangedDepth = siegeApproach ? front + spacing * 2 : rear + (infantry.length ? spacing : 0);
    const rankMiddle = anchors.map(({ position }) => depth(position)).sort((a, b) => a - b)[Math.floor(anchors.length / 2)];
    const ramDepth = !infantry.length ? rear : battle.gate && side === 'attacker' ? front + spacing : rear + spacing;
    const campClear = (point: Point) => !camp || !tacticalCampContains(camp, tacticalToWorld(point, field), 4.1);
    const legal = ([x, y]: Point) => x > 0 && y > 0 && x < battle.size[0] && y < battle.size[1]
      && Number.isFinite(terrain.costAt([x, y]));
    const flank = [-1, 1].map((direction) => at((direction < 0 ? left : right) + direction * spacing, flankDepth));
    const targets = {
      cavalry: flank.flatMap((point) => [...nearbyBattlePoints(point, 11)]),
      ram: [battle.gate ? 0 : center, (left + center) / 2, (right + center) / 2]
        .flatMap((offset) => [...nearbyBattlePoints(at(offset, ramDepth), 9)]),
    };
    const specialists = deployed.filter(openingRole).sort((a, b) => Number(openingRole(b) === 'ram') - Number(openingRole(a) === 'ram'));
    let nextFlank = -1;

    for (const unit of specialists) {
      const role = openingRole(unit)!;
      const start = unit.position;
      // Keep approach order in a small crossing unless a nearby clearing rescues a wooded unit.
      if (compactCrossing && !terrain.forestAt?.(start)) continue;
      const outside = siege && insideBattleCourt(siege, start);
      const inner = siege && insideBattleCourt(siege, start, 'inner');
      const inCompartment = (point: Point) => !siege || insideBattleCourt(siege, point) === outside
        && insideBattleCourt(siege, point, 'inner') === inner;
      const artilleryDepth = siegeApproach ? Math.max(rangedDepth, siegeOpeningClearance(battle, room, unit.kind) + 4) : rangedDepth;
      const score = (point: Point) => {
        const x = lateral(point);
        const back = depth(point);
        const woodland = openGround(point) ? 0 : terrain.forestAt?.(point) ? 320 : 160;
        const travel = distance(start, point) * 0.15;
        if (role === 'cavalry') {
          const direction = x < center ? -1 : 1;
          const wing = direction < 0 ? left - x : x - right;
          return woodland + travel + Math.abs(back - flankDepth) * 0.5
            + Math.min(Math.abs(wing - spacing), Math.abs(wing - spacing * 2)) + Math.max(0, spacing - wing) * 2
            + (direction === nextFlank ? 0 : 7);
        }
        if (role === 'ram') return woodland + travel + Math.abs(back - ramDepth) * 1.8
          + Math.abs(x - (battle.gate ? 0 : center)) * 0.9;
        const height = elevation(point);
        const grade = Math.max(...[[-5, 0], [5, 0], [0, -5], [0, 5]]
          .map(([dx, dy]) => Math.abs(elevation([point[0] + dx, point[1] + dy]) - height)));
        const rise = Math.min(4, Math.max(0, height - groundHeight));
        return woodland + travel + Math.abs(back - artilleryDepth) * 1.2 + Math.abs(x - center) * 0.35
          + Math.max(0, grade - 1.2) * 14 - rise * 4;
      };
      const originalScore = score(start);
      const points = role === 'artillery' ? [center, (left + center) / 2, (right + center) / 2, left, right]
        .flatMap((offset) => [...nearbyBattlePoints(at(offset, artilleryDepth), 10)]) : targets[role];
      const choices = points.map((point) => ({ point, cost: score(point) }))
        .filter(({ cost }) => cost < originalScore - EPSILON).sort((a, b) => a.cost - b.cost);
      const available = (point: Point) => approachClear(point, unit.kind) && deploymentZoneFits(zone, point, 5) && campClear(point)
        && (!siegeApproach || role === 'cavalry' || openGround(point))
        && (!compactCrossing || distance(start, point) <= 16 && openGround(point))
        && deployed.every((other) => other === unit || distance(other.position, point) >= spacing - EPSILON)
        && footprintFits(point, 5, (sample) => legal(sample) && inCompartment(sample));
      const straight = (point: Point) => (!siege || !crossesWall(siege, start, point))
        && directLegal(start, point, (sample) => footprintFits(sample, 2, legal), 2);
      let preferred = choices.find(({ point }) => available(point) && straight(point))?.point;
      const behindRank = (point: Point) => !ranksForSide || role !== 'artillery' || depth(point) > rankMiddle + EPSILON;
      if (role !== 'cavalry' && !compactCrossing && (!openGround(preferred ?? start) || !behindRank(preferred ?? start))) {
        const clear = choices.filter(({ point }) => behindRank(point) && openGround(point) && available(point));
        routing ??= createBattle(battle);
        const routeTerrain: BattleTerrain = siege ? { costAt: (point) => inCompartment(point) ? terrain.costAt(point) : Infinity } : terrain;
        const reachable = battleReachability(routing, start, routeTerrain);
        let open = clear.find(({ point }) => reachable(point))?.point;
        if (!open) {
          // A narrow clearing can fit an engine between the regular rank slots.
          const back = role === 'artillery' ? artilleryDepth : ramDepth;
          const pockets: { point: Point; cost: number }[] = [];
          const sample = 2;
          const firstRow = Math.ceil((back - spacing * 3) / sample) * sample;
          const firstOffset = Math.ceil((left - spacing * 6) / sample) * sample;
          for (let row = firstRow; row <= back + spacing * 2; row += sample) {
            for (let offset = firstOffset; offset <= right + spacing * 6; offset += sample) {
              const point = at(offset, row);
              if (behindRank(point) && available(point) && openGround(point)) pockets.push({ point, cost: score(point) });
            }
          }
          pockets.sort((a, b) => a.cost - b.cost);
          open = pockets.find(({ point }) => reachable(point))?.point;
        }
        preferred = open ?? preferred;
      }
      if (preferred) unit.position = preferred;
      if (role === 'cavalry') nextFlank = lateral(unit.position) < center ? 1 : -1;
    }
    return deployed;
  });
}
