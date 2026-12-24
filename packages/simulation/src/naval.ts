import { atlas, battleWindow, tacticalToWorld, waterCost, worldToTactical } from './atlas';
import type { Point } from './atlas';
import { add, direction, distance, dot, scale, subtract, tangent } from './battle-navigation';
import { findNavalBattlePath, navalTerrain } from './naval-battle';
import type { NavalBattleResult, NavalBattleSpec, NavalShipSpec } from './naval-battle';
import {
  canBlockade, clearInvalidBlockades, FLEET_CONTACT_COST, fleetRetreat, navalContact, waterLineCost,
} from './naval-navigation';
import type { Blockade, Fleet, NavalPort, NavalRelationship, Ship, ShipKind } from './naval-navigation';

export * from './naval-navigation';
export * from './naval-battle';

export interface NavalEncounter {
  attackerId: string;
  defenderId: string;
  attackerPosition: Point;
  defenderPosition: Point;
  portId?: string;
  spec: NavalBattleSpec;
}

export interface NavalEncounterOptions {
  portId?: string;
  approach?: Point;
  attackerShield?: number | ((ship: Ship) => number);
  defenderShield?: number | ((ship: Ship) => number);
  broadFormation?: boolean;
}

// Tactical half extents of hulls when the fleets form up facing the circle.
const hullClearance: Record<ShipKind, Point> = { boat: [3, 5.5], swift: [3, 7.5], barge: [5, 6.5] };

function placeShips(spec: NavalBattleSpec, fleet: Fleet, opponentSide: boolean, getShield: number | ((ship: Ship) => number) = 0,
  broadFormation = false): boolean {
  const side = opponentSide ? 'defender' : 'attacker';
  const axis = scale(spec.approach, opponentSide ? 1 : -1);
  const across = tangent(spec.approach);
  const fieldAnchor = tacticalToWorld(spec.meeting, spec.field);
  const terrain = navalTerrain(spec);
  const fleetShips = fleet.ships.filter(({ condition }) => condition > 0);
  const depths = [80, 72, 88, 64, 96, 60, 100, 54, 46, 38, 30, 22, 14, 8, 4];
  const columns = broadFormation ? Math.min(fleetShips.length, 9) : fleetShips.length;
  for (let index = 0; index < fleetShips.length; index++) {
    const ship = fleetShips[index];
    const rank = Math.floor(index / columns);
    const rankSize = Math.min(columns, fleetShips.length - rank * columns);
    const preferred = (index % columns - (rankSize - 1) / 2) * 13;
    const rankDepth = 80 + rank * 16;
    const candidates: Point[] = [];
    for (const depth of rank > 0 ? [rankDepth, ...depths] : depths) {
      for (let walk = 0; walk <= 60; walk += 6) {
        for (const offset of walk ? [preferred + walk, preferred - walk] : [preferred]) {
          if (Math.abs(offset) <= 60) candidates.push(add(spec.meeting, add(scale(axis, depth), scale(across, offset))));
        }
      }
    }
    const shoalSpeed = fleet.faction === 6 ? 0.6 : 0.5;
    const [halfWidth, halfLength] = hullClearance[ship.kind];
    let position: Point | undefined;
    for (const candidate of candidates) {
      if (candidate[0] < 0 || candidate[1] < 0 || candidate[0] > spec.size[0] || candidate[1] > spec.size[1]) continue;
      if (spec.ships.some((placed) => {
        if (!broadFormation) return distance(placed.position, candidate) < 6.1;
        const [width, length] = hullClearance[placed.kind];
        const gap = subtract(candidate, placed.position);
        return Math.abs(dot(gap, across)) < halfWidth + width + 0.75
          && Math.abs(dot(gap, axis)) < halfLength + length + 0.75;
      })) continue;
      const world = tacticalToWorld(candidate, spec.field);
      if (!Number.isFinite(waterCost(world))) continue;
      if (Number.isFinite(waterLineCost(world, fieldAnchor)) || findNavalBattlePath(spec, candidate, spec.meeting, terrain, shoalSpeed)) {
        position = candidate;
        break;
      }
    }
    if (!position) return false;
    spec.ships.push({ ...ship, position, side, shield: typeof getShield === 'function' ? getShield(ship) : getShield, shoalSpeed });
  }
  return true;
}

export function prepareNavalEncounter(
  id: string, attacker: Fleet, defender: Fleet, atWar: NavalRelationship, options: NavalEncounterOptions = {},
): NavalEncounter | null {
  if (attacker.movement < FLEET_CONTACT_COST || !navalContact(attacker, defender, atWar)) return null;
  const center = scale(add(attacker.position, defender.position), 0.5);
  const approach = distance(attacker.position, defender.position) > 1e-8
    ? direction(attacker.position, defender.position)
    : direction([0, 0], options.approach ?? [1, 0]);
  for (let index = 0; index < atlas.coordinates.windowSizes.length; index++) {
    const field = battleWindow(center, index);
    const spec: NavalBattleSpec = {
      id, field, approach, meeting: worldToTactical(center, field), ships: [], tacticalRules: 'paced',
      size: scale(field.size, atlas.coordinates.tacticalUnitsPerStep),
    };
    if (!placeShips(spec, attacker, false, options.attackerShield, options.broadFormation)
      || !placeShips(spec, defender, true, options.defenderShield, options.broadFormation)) continue;
    return {
      attackerId: attacker.id, defenderId: defender.id, attackerPosition: attacker.position, defenderPosition: defender.position,
      ...(options.portId ? { portId: options.portId } : {}), spec,
    };
  }
  return null;
}

export interface AppliedNavalResult {
  fleets: Fleet[];
  blockades: Blockade[];
}

export function applyNavalResult(
  encounter: NavalEncounter, result: NavalBattleResult, fleets: readonly Fleet[], blockades: readonly Blockade[],
  atWar: NavalRelationship, ports: readonly NavalPort[], stayAtPort = false,
): AppliedNavalResult | null {
  if (encounter.spec.id !== result.id) return null;
  const attacker = fleets.find(({ id }) => id === encounter.attackerId);
  const defender = fleets.find(({ id }) => id === encounter.defenderId);
  if (!attacker || !defender || attacker.held || defender.held) return null;
  const winner = result.winner === 'attacker' ? attacker : result.winner === 'defender' ? defender : null;
  const loser = result.winner === 'attacker' ? defender : result.winner === 'defender' ? attacker : null;
  const battlePositions = new Map([[attacker.id, encounter.attackerPosition], [defender.id, encounter.defenderPosition]]);
  const otherFleets = fleets.filter(({ id }) => !battlePositions.has(id));
  const activeOutsiders = otherFleets.filter(({ held }) => !held);
  const winnerPosition = winner && battlePositions.get(winner.id)!;
  const retained = (fleet: Fleet): Ship[] => fleet.ships.flatMap((ship) => result.ships[ship.id] > 0
    ? [{ ...ship, condition: result.ships[ship.id] }] : []);
  const survivors: Fleet[] = [...otherFleets];
  if (winner && winnerPosition) {
    const ships = retained(winner);
    if (ships.length) survivors.push({ ...winner, ships, position: winnerPosition, movement: 0 });
  }
  if (loser && winnerPosition) {
    const ships = retained(loser);
    const escaping = { ...loser, position: battlePositions.get(loser.id)! };
    const position = ships.length ? fleetRetreat(escaping, winnerPosition, {
      blocked: activeOutsiders.filter((fleet) => atWar(loser.faction, fleet.faction)).map(({ position }) => position),
      occupied: activeOutsiders.map(({ position }) => position),
      forbiddenDocks: ports.filter(({ owner }) => owner !== loser.faction).map(({ dock }) => dock),
      approach: result.winner === 'attacker' ? encounter.spec.approach : scale(encounter.spec.approach, -1),
    }) : null;
    if (position) survivors.push({ ...loser, ships, position, movement: 0, retreated: true });
  }
  const boats = new Map(survivors.map((fleet) => [fleet.id, fleet]));
  const updatedFleets = fleets.flatMap(({ id }) => {
    const fleet = boats.get(id);
    return fleet ? [fleet] : [];
  });
  const updatedBlockades = clearInvalidBlockades(blockades.filter(({ fleetId }) => !battlePositions.has(fleetId) || fleetId === winner?.id), ports, updatedFleets, atWar);
  const port = stayAtPort && winner?.id === attacker.id && ports.find(({ id }) => id === encounter.portId);
  const blockingFleet = boats.get(attacker.id);
  if (port && blockingFleet && !canBlockade(blockingFleet, port, port.owner, atWar, updatedFleets, updatedBlockades, true)) {
    updatedBlockades.push({ portId: port.id, fleetId: blockingFleet.id });
  }
  return { fleets: updatedFleets, blockades: updatedBlockades };
}
