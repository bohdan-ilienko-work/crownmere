import { limitRoute, type Point } from './atlas';
import type { BattleAITemperament } from './battle';
import { heroForGroup } from './heroes';
import { FLEET_CONTACT_COST, FLEET_CONTACT_RANGE, fleetDockedAt, fleetRetreatOptions, NAVAL_SHIPS, navalContact,
  planFleetApproach, waterLineCost } from './naval-navigation';
import type { Fleet, NavalPort } from './naval-navigation';
import { realmRulerProfile } from './realm-dynasty';
import { atWar, distance, realmFaction } from './realm-land';
import { BOT_NAVAL_RETRY_TURNS } from './realm-model';
import type { RealmAction, RealmNavalTimeout, RealmState } from './realm-model';
import { realmPassageLocked } from './realm-passage';
import { realmPortBlockaders } from './realm-port-blockades';
import { planRealmDisembark, planRealmSeaPassage, realmFleetCargo, realmFleetTransportLoad, realmWaterRestrictions } from './realm-transport';

export function navalTemperament(state: RealmState, fleet: Fleet): BattleAITemperament {
  const trait = heroForGroup(state.heroes, fleet.id)?.trait;
  if (trait === 'initiative') return 'aggressive';
  if (trait === 'careful') return 'cautious';
  const ruler = realmRulerProfile(state, fleet.faction)?.temperament;
  if (ruler === 'hotheaded') return 'aggressive';
  return ruler === 'friendly' || ruler === 'deceitful' ? 'cautious' : 'balanced';
}

export function navalStrength(fleet: Fleet): number {
  return fleet.ships.reduce((sum, { kind, condition }) => {
    const ship = NAVAL_SHIPS[kind];
    return sum + condition * (ship.pressure + ship.weight + ship.speed / 10);
  }, 0);
}

function fleetStillMatches(fleet: Fleet, snapshot: RealmNavalTimeout['attacker']): boolean {
  const nearby = Math.min(distance(fleet.position, snapshot.position), distance(fleet.position, snapshot.contact));
  return nearby < FLEET_CONTACT_RANGE * 1.5
    && fleet.ships.length === snapshot.ships.length
    && fleet.ships.every((ship) => snapshot.ships.some((old) =>
      old.id === ship.id && Math.abs(old.condition - ship.condition) < 15));
}

export function avoidRepeatedNavalTimeout(state: RealmState, attacker: Fleet, defender: Fleet): boolean {
  if (attacker.faction === state.player || !state.navalTimeouts?.length) return false;
  const turn = realmFaction(state, attacker.faction)?.turns;
  if (turn === undefined) return false;
  return state.navalTimeouts.some((entry) => entry.attacker.id === attacker.id && entry.defender.id === defender.id
    && turn - entry.attackerTurn < BOT_NAVAL_RETRY_TURNS && fleetStillMatches(attacker, entry.attacker)
    && fleetStillMatches(defender, entry.defender));
}

function visibleOpponents(state: RealmState, faction: number): Fleet[] {
  const sightings = new Set(state.seen[faction]?.filter(item => item.kind === 'fleet' && item.visible).map(item => item.id));
  return state.fleets.filter(other => !other.held && sightings.has(other.id) && atWar(state, faction, other.faction)
    && other.ships.some(ship => ship.condition > 0));
}

function closest(point: Point, points: Point[]): number {
  return Math.min(Infinity, ...points.map(target => distance(point, target)));
}

// A legal escape is not necessarily a good one. Avoid another known pursuer and
// favour headings towards support, including when escaping a battle out of turn.
export function navalEscape(state: RealmState, fleet: Fleet, attacker: Fleet, ports: NavalPort[], options: Point[]) {
  const threats = visibleOpponents(state, fleet.faction).map(other => other.position);
  threats.push(attacker.position);
  const support = state.fleets.filter(other => !other.held && other.faction === fleet.faction && other.id !== fleet.id
    && !realmFleetTransportLoad(state, other.id)).map(other => other.position);
  const havens = ports.filter(port => port.owner === fleet.faction && !port.tradeBlockade).map(port => port.dock);
  const score = (point: Point) => closest(point, threats) - 0.4 * Math.min(140, closest(point, havens), closest(point, support));
  let best: Point | undefined;
  let high = -Infinity;
  for (const point of options) {
    const value = score(point);
    if (value > high) { best = point; high = value; }
  }
  return best;
}

function regroup(state: RealmState, first: Fleet, second: Fleet, ports: NavalPort[], enemies: Fleet[]): RealmAction | undefined {
  const war = (a: number, b: number) => atWar(state, a, b);
  for (const group of [first, second]) {
    if (group.marchOrder || state.blockades.some(({ fleetId }) => fleetId === group.id)
      || enemies.some(enemy => navalContact(group, enemy, war))
      || ports.some(port => atWar(state, group.faction, port.owner) && distance(port.dock, group.position) <= FLEET_CONTACT_RANGE + 0.00001)) return;
  }
  const experience = (fleet: Fleet) => heroForGroup(state.heroes, fleet.id)?.experience ?? -1;
  const [source, target] = experience(first) > experience(second) ? [second, first] : [first, second];
  if (distance(source.position, target.position) <= FLEET_CONTACT_RANGE && Number.isFinite(waterLineCost(source.position, target.position))) {
    return { type: 'transfer-ships', fleetId: source.id, targetFleetId: target.id, shipIds: source.ships.map(ship => ship.id) };
  }
  // Bring the exposed squadron back to its partner. Both need movement left for the transfer.
  const approach = planFleetApproach(first, second.position, realmWaterRestrictions(state, first, true));
  if (!approach || approach.route.cost < 0.01 || approach.movement < 1) return;
  // Stop a little inside the transfer radius even after rounding a diagonal route.
  const targetPoint: Point = [approach.stop[0] * 0.95 + second.position[0] * 0.05, approach.stop[1] * 0.95 + second.position[1] * 0.05];
  if (enemies.some(enemy => distance(targetPoint, enemy.position) <= FLEET_CONTACT_RANGE + 0.01)) return;
  const path = planRealmSeaPassage(state, first, targetPoint);
  if (path && path.movement > 0) return { type: 'fleet-march', fleetId: first.id, target: targetPoint };
}

// Stage out of contact when the squadron cannot pay for a battle this turn.
// Sail only the current leg. A mobile target must be sighted again tomorrow.
function intercept(state: RealmState, fleet: Fleet, enemy: Fleet, enemies: Fleet[], urgent: boolean): RealmAction | undefined {
  const path = planRealmSeaPassage(state, fleet, enemy.position);
  if (!path || path.route.cost < 0.01) return;
  const ready = path.movement >= FLEET_CONTACT_COST && distance(path.stop, enemy.position) <= FLEET_CONTACT_RANGE + 0.00001;
  if (!ready && (!urgent || state.botGroups[fleet.id])) return;
  const stage = !ready && distance(path.stop, enemy.position) < 20;
  const stop = stage ? limitRoute(path.route, path.route.cost - 16).points.at(-1)! : path.stop;
  if (distance(stop, fleet.position) < 1 || (!ready && distance(stop, enemy.position) < 18)) return;
  if (enemies.some(foe => foe !== enemy && distance(foe.position, stop) < 18 && navalStrength(foe) > navalStrength(fleet))) return;
  return { type: 'fleet-march', fleetId: fleet.id, target: ready ? enemy.position : stop };
}

interface FleetResponse {
  score: number;
  order: () => RealmAction | undefined;
}

export function planRealmFleetDefence(state: RealmState, ports: NavalPort[]) {
  const committed = new Set<string>();
  const own = state.fleets.filter(fleet => fleet.faction === state.turn && !fleet.held);
  const mobile = own.filter(fleet => fleet.movement > 0 && (state.botGroups[fleet.id] ?? 0) < 3 && !realmPassageLocked(state, fleet.id));
  const escorts = mobile.filter(fleet => !realmFleetTransportLoad(state, fleet.id));
  const transports = own.filter(fleet => realmFleetTransportLoad(state, fleet.id));
  const home = ports.filter(port => port.owner === state.turn);
  const enemies = visibleOpponents(state, state.turn);
  const responses: FleetResponse[] = [];
  const war = (a: number, b: number) => atWar(state, a, b);
  const blockaders = new Map<string, string>();
  for (const port of home) {
    if (!port.tradeBlockade) continue;
    for (const threat of realmPortBlockaders(state, port.id, state.turn)) {
      if (threat.kind !== 'sea') continue;
      const fleet = state.fleets.find(other => other.id === threat.groupId);
      if (fleet && !enemies.includes(fleet)) enemies.push(fleet);
      blockaders.set(threat.groupId, port.id);
    }
  }

  for (const enemy of enemies) {
    const portId = blockaders.get(enemy.id);
    const portGap = closest(enemy.position, home.map(port => port.dock));
    const convoyGap = closest(enemy.position, transports.map(fleet => fleet.position));
    const urgency = (portId ? 110 : Math.max(0, 48 - portGap)) + Math.max(0, 45 - convoyGap) * 2;
    const power = navalStrength(enemy);
    for (const fleet of mobile) {
      const gap = distance(fleet.position, enemy.position);
      const carrier = transports.includes(fleet);
      const temperament = navalTemperament(state, fleet);
      const minimum = carrier ? 1.25 : temperament === 'aggressive' ? 0.82 : temperament === 'cautious' ? 0.98 : 0.9;
      const ratio = navalStrength(fleet) / power;
      const contact = navalContact(fleet, enemy, war);
      if (ratio < minimum) {
        if (gap > 48 || (!contact && !Number.isFinite(waterLineCost(fleet.position, enemy.position)))) continue;
        committed.add(fleet.id);
        if (!carrier && !contact) {
          for (const ally of escorts) {
            if (ally === fleet || ally.ships.length + fleet.ships.length > 4 || distance(fleet.position, ally.position) > 40
              || navalStrength(ally) >= power * minimum || navalStrength(ally) + navalStrength(fleet) < power * minimum) continue;
            responses.push({ score: 76 + urgency - gap, order: () => regroup(state, fleet, ally, ports, enemies) });
          }
        }
        if (carrier) {
          const army = realmFleetCargo(state, fleet.id)[0];
          const port = ports.find(p => planRealmDisembark(state, army.id, fleet.id, p.id));
          if (port) responses.push({ score: 230, order: () => ({ type: 'disembark', armyId: army.id, fleetId: fleet.id, portId: port.id }) });
        }
        if (gap > (carrier ? 40 : 25) || state.botGroups[fleet.id] || (!contact && home.some(port => fleetDockedAt(fleet, port.dock)))) continue;
        responses.push({ score: (carrier ? 102 : 60) - gap, order: () => {
          const exits = fleetRetreatOptions(fleet, enemy.position, realmWaterRestrictions(state, fleet, true));
          const target = navalEscape(state, fleet, enemy, ports, exits);
          const path = target && planRealmSeaPassage(state, fleet, target);
          if (path && distance(path.stop, enemy.position) > gap + 1) return { type: 'fleet-march', fleetId: fleet.id, target: path.stop };
        } });
        continue;
      }
      if (carrier || avoidRepeatedNavalTimeout(state, fleet, enemy)) continue;
      if (contact || (portId && gap <= 45)) committed.add(fleet.id);
      if (fleet.movement < FLEET_CONTACT_COST) continue;
      const score = urgency + Math.min(2, ratio) * 18 - gap * 0.5;
      if (contact) {
        responses.push({ score: score + 90, order: () => portId
          ? { type: 'relieve-port', portId, groupId: fleet.id, blockaderId: enemy.id }
          : { type: 'engage-fleet', fleetId: fleet.id, targetId: enemy.id } });
      } else if (!fleet.marchOrder && !state.blockades.some(b => b.fleetId === fleet.id)
        && ((urgency > 0 && gap <= fleet.movement + (portId ? 80 : FLEET_CONTACT_RANGE))
          || (ratio > 1.1 && gap < (temperament === 'aggressive' ? 55 : 32)))) {
        responses.push({ score: score + 35, order: () => intercept(state, fleet, enemy, enemies, !!portId || convoyGap < 40) });
      }
    }
  }
  // Damaged ships from a sea fight need to make it back to a working wharf.
  for (const fleet of escorts) {
    if (committed.has(fleet.id) || fleet.marchOrder || fleet.ships.every(ship => ship.condition >= 55) || (realmFaction(state, state.turn)?.gold ?? 0) < 5) continue;
    const havens = home.filter(port => !port.tradeBlockade && port.capacity !== 0
      && !own.some(other => other !== fleet && fleetDockedAt(other, port.dock))
      && !enemies.some(enemy => distance(enemy.position, port.dock) < 24));
    const nearest = havens.sort((a, b) => distance(a.dock, fleet.position) - distance(b.dock, fleet.position))[0];
    if (!nearest) continue;
    committed.add(fleet.id);
    if (!fleetDockedAt(fleet, nearest.dock)) responses.push({ score: 45, order: () => {
      const path = planRealmSeaPassage(state, fleet, nearest.dock);
      if (path && path.route.cost > 0.01) return { type: 'fleet-march', fleetId: fleet.id, target: nearest.dock };
    } });
  }
  for (const response of responses.sort((a, b) => b.score - a.score)) {
    const action = response.order();
    if (action) return { action, committed, enemies };
  }
  return { action: undefined, committed, enemies };
}
