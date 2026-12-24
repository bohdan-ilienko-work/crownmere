import { imperialCapitalId, landCost, minLandCost, provinceAt, worldForestAt } from './atlas';
import type { LandRoute, Point } from './atlas';
import { landUnitCanFight, landUnitIsCavalry } from './battle';
import { landUnitIsRangedSiege } from './battle-siege-weapons';
import { treatyPartner } from './diplomacy';
import { heroForGroup, heroRank } from './heroes';
import { cityFieldCapacity, cityFortification, cityGateCapacity } from './realm-development';
import { realmDiplomaticIntel } from './realm-diplomatic-intel';
import { realmRulerProfile } from './realm-dynasty';
import type { RealmCityIntel } from './realm-intel';
import { atWar, authorizedRealmRoute, CONTACT_COST, CONTACT_RANGE, directLegal, distance, MAX_RELIEF_COST,
  planRealmMarch, province, realmArmyInContact, realmTerrainRoute, REINFORCEMENT_RANGE } from './realm-land';
import { realmArmyOnLand } from './realm-model';
import type { RealmAction, RealmArmy, RealmCity, RealmSighting, RealmState, RealmUnit } from './realm-model';

type Intel = Record<string, RealmCityIntel>;
type Threat = RealmSighting & { route: LandRoute };
type Manoeuvre = 'evacuate' | 'reserve' | 'detach' | 'ambush' | 'intercept';
type Response = { intent: Manoeuvre | 'relieve' | 'cover'; score: number; action: RealmAction };
interface DefencePlan {
  // Garrison and outlying units needed here are unavailable for raids or embarking.
  committed: Set<string>;
  response?: Response;
}

const fitToFight = ({ kind, strength }: RealmUnit) => strength > 0 && landUnitCanFight(kind);
const strength = (units: RealmUnit[]) => units.filter(fitToFight).reduce((sum, unit) => sum + unit.strength, 0);
const onLand = (point: Point) => Number.isFinite(landCost(point));
const at = (from: Point, angle: number, radius: number): Point =>
  [from[0] + Math.cos(angle) * radius, from[1] + Math.sin(angle) * radius];

// A nearby marker across a river can still be several turns away. Predict
// approaches on the public terrain, never by reading a rival's march orders.
function approaches(gate: Point, visible: RealmSighting[]): Threat[] {
  return visible.flatMap((sighting) => {
    if (distance(gate, sighting.position) > 55) return [];
    const route = realmTerrainRoute(sighting.position, gate);
    return route && route.cost <= 100 ? [{ ...sighting, route }] : [];
  }).sort((a, b) => b.strength / (b.route.cost + 24) - a.strength / (a.route.cost + 24));
}

// The leading force arrives first. Other hostile factions are not assumed
// to coordinate their attacks unless they belong to the same army group.
function attackPower(threats: Threat[], lead: Threat): number {
  return threats.reduce((sum, threat) => sum + threat.strength *
    (threat === lead ? 1 : threat.owner === lead.owner ? 0.85 : 0.45), 0);
}

function supportCost(state: RealmState, intel: Intel, position: Point, gate: Point): number | undefined {
  if (distance(position, gate) > REINFORCEMENT_RANGE) return;
  const route = authorizedRealmRoute(state, state.turn, position, gate, undefined, intel);
  if (route && route.cost <= MAX_RELIEF_COST) return route.cost;
}

function reinforceUncoveredCity(state: RealmState, city: RealmCity, armies: readonly RealmArmy[], enemies: Threat[],
  committed: ReadonlySet<string>): Response | undefined {
  if (city.armyId || city.siegeArmyId || !enemies.length) return;
  const gate = province(city.id).gate;
  const garrison = strength(city.garrison);
  const danger = attackPower(enemies, enemies[0]);
  if (danger <= garrison) return;
  const candidates = armies.filter((army) => !army.cityId && !army.marchOrder && !army.siegeCityId && !army.portBlockadeId
    && !army.retreated && !committed.has(army.id) && !state.botGroups[army.id] && army.movement >= CONTACT_COST
    && army.units.length <= cityFieldCapacity(city) && distance(army.position, gate) <= army.movement / minLandCost
    && strength(army.units) + garrison >= danger);
  candidates.sort((a, b) => distance(a.position, gate) - distance(b.position, gate) || a.id.localeCompare(b.id));
  for (const army of candidates.slice(0, 3)) {
    const route = planRealmMarch(state, army.id, gate);
    if (!route || route.contact || distance(route.stop, gate) > 0.1) continue;
    return { intent: 'cover', score: 60 + Math.min(7, (danger - garrison) / 40),
      action: { type: 'march', armyId: army.id, target: gate } };
  }
}

// Search the actual banks of the likely line of march, including bends near
// bridges. A screen must cover the road with its contact radius from dry land.
function woodlandScreens(threat: Threat, gate: Point) {
  const sites: { target: Point; cover: number }[] = [];
  const { points } = threat.route;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    const length = distance(a, b);
    const bearing = Math.atan2(b[1] - a[1], b[0] - a[0]);
    for (let offset = 0; offset < length; offset += 3) {
      const road = at(a, bearing, offset);
      if (distance(road, gate) < CONTACT_RANGE * 1.5 || distance(road, gate) > 32) continue;
      for (const shift of [0, -3, 3, -6, 6]) {
        const site = at(road, bearing + Math.PI / 2, shift);
        if (!worldForestAt(site) || !directLegal(road, site, onLand)) continue;
        // A thin verge can conceal the campaign marker but leave the deployed
        // ranks in plain view. Probe behind the projected point of contact.
        const inward = bearing + Math.asin(shift / CONTACT_RANGE);
        let cover = 0;
        for (const depth of [6, 11]) for (const across of [-5, 0, 5]) {
          if (worldForestAt(at(at(site, inward, depth), inward + Math.PI / 2, across))) cover++;
        }
        if (cover) sites.push({ target: site, cover });
      }
    }
  }
  return sites;
}

function defendCity(state: RealmState, city: RealmCity, army: RealmArmy, cities: RealmCity[], intel: Intel,
  enemies: RealmSighting[], threats: Threat[], support: number): Response | undefined {
  const gate = province(city.id).gate;
  const enemy = threats[0];
  const power = attackPower(threats, enemy);
  const field = strength(army.units);
  const guards = strength(city.garrison);
  const hero = heroForGroup(state.heroes, army.id);
  const dynasty = state.dynasties?.find(({ factionId }) => factionId === state.turn);
  const ruler = dynasty?.members.find(({ id }) => id === dynasty.rulerId);
  const value = hero ? heroRank(hero) + Number(hero.id === ruler?.commanderId) * 2 : 0;
  const traits = realmRulerProfile(state, state.turn)?.temperament;
  const bold = (hero?.trait === 'initiative' ? 1 : hero?.trait === 'careful' ? -1 : 0)
    + (traits === 'hotheaded' ? 0.6 : traits === 'friendly' ? -0.5 : 0);
  const fortress = cityFortification(city);
  const intact = city.gate / cityGateCapacity(city);
  const walls = (0.18 + fortress.gateProtection) * intact;
  const defence = (guards + field) * (1 + walls) + support;
  const pressure = power / Math.max(1, defence);
  const mustHold = cities.length === 1 || city.id === imperialCapitalId;
  const contact = realmArmyInContact(state, army, true);
  const nearest = (point: Point) => Math.min(...enemies.map(({ position }) => distance(position, point)));
  const home = (point: Point) => intel[provinceAt(point)?.id ?? '']?.owner === state.turn;
  const occupied = [...state.armies.filter((group) => group.faction === state.turn && realmArmyOnLand(group)),
    ...(state.seen[state.turn] ?? []).filter(({ visible, kind }) => visible && kind === 'army')];
  const bearing = Math.atan2(gate[1] - enemy.position[1], gate[0] - enemy.position[0]);
  const candidates: { intent: Manoeuvre; target: Point; score: number; unit?: RealmUnit }[] = [];
  const hold = 30 + walls * 28 + (hero?.trait === 'protector' ? 4 : 0) + (mustHold ? 8 : 0);

  // The farther withdrawal is deliberately *outside* automatic relief range.
  // Never trade the final seat or the imperial objective for an officer.
  if (!mustHold && pressure > 1.35 && value && army.movement > 32) {
    const fallback = cities.filter((other) => !other.siegeArmyId && !other.armyId && cityFieldCapacity(other) >= army.units.length)
      .map(({ id }) => province(id).gate);
    const safety = nearest(gate);
    const shelter = fallback.concat([54, 75].flatMap((radius) =>
      Array.from({ length: 13 }, (_, i) => at(gate, bearing + (i - 6) * Math.PI / 12, radius))));
    for (const target of shelter) {
      const gap = distance(gate, target);
      const safe = nearest(target);
      if (gap <= REINFORCEMENT_RANGE || gap * minLandCost > army.movement || safe < Math.max(46, safety + 16) || !home(target)) continue;
      const refuge = fallback.includes(target) ? 10 : worldForestAt(target) ? 3 : 0;
      candidates.push({ intent: 'evacuate', target,
        score: 18 + Math.min(4, pressure - 1.35) * 36 + value * 5 + refuge + Math.min(8, (safe - safety) / 8) - bold * 5 });
    }
  }

  const soldiers = army.units.filter(fitToFight);
  const mounted = soldiers.filter(({ kind }) => landUnitIsCavalry(kind)).sort((a, b) => b.strength - a.strength);
  const woodland = soldiers.filter(({ kind }) => !landUnitIsCavalry(kind) && !landUnitIsRangedSiege(kind));
  // A cavalry wing has more value counterattacking from outside than waiting
  // on the stairs. Keep the commander with the main force when splitting.
  const wing = mounted[0];
  const separate = wing && wing.strength >= 65 && soldiers.length >= 3 && !contact
    && field - wing.strength + guards >= power * 0.68;
  if (guards > 0 && support < 45 && pressure > 0.53 && (hero || mounted.length) && !army.retreated) {
    for (const radius of [18, 27, 35]) for (let step = -5; step <= 5; step++) {
      const target = at(gate, bearing + step * Math.PI / 9, radius);
      const cover = worldForestAt(target);
      const gap = nearest(target);
      if (!home(target) || gap < CONTACT_RANGE + 10) continue;
      const flank = Math.abs(Math.sin(step * Math.PI / 9));
      const position = Math.min(5, (gap - nearest(gate)) / 4) + flank * 7 - Math.abs(radius - 22) * 0.25;
      if (separate && !cover) {
        candidates.push({ intent: 'detach', target, unit: wing, score: 43 + position + bold * 3 });
      } else if (guards >= Math.min(65, power * 0.25)) {
        const mobile = mounted.length / soldiers.length;
        const suitability = cover ? 3 - mobile * 10 : mobile * 5;
        candidates.push({ intent: 'reserve', target, score: 23 + position + suitability
          + Math.min(1.6, pressure) * 9 + value * 2.5 - bold * 2 });
      }
    }
  }

  // The garrison cannot leave for a field engagement. Count only the force
  // which can actually intercept, not defenders left manning the walls.
  const advantage = field / power;
  if (guards && !contact && !army.retreated && advantage >= 0.83 && threats.length === 1 && woodland.length * 2 >= soldiers.length) {
    for (const { target, cover } of woodlandScreens(enemy, gate)) {
      if (!home(target) || nearest(target) <= CONTACT_RANGE + 1) continue;
      candidates.push({ intent: 'ambush', target, score: 51 + cover * 2 + woodland.length * 2 - Math.abs(distance(gate, target) - 20) / 4
        + (traits === 'deceitful' ? 6 : 0) - Math.max(0, advantage - 1.5) * 7 });
    }
  }
  if (guards && !contact && threats.length === 1 && advantage > 1.22 && !army.retreated) {
    candidates.push({ intent: 'intercept', target: enemy.position, score: 36 + Math.min(2, advantage - 1.22) * 12 + bold * 5 });
  }

  // Bound pathfinding per option so an inaccessible group of trees can never
  // exhaust the alternatives. Only issue regular legal single-turn orders.
  const checked = new Map<Manoeuvre, number>();
  for (const { intent, target, score, unit } of candidates.sort((a, b) => b.score - a.score)) {
    if (score <= hold) break;
    if (intent !== 'intercept' && occupied.some(({ position }) => distance(position, target) < 1)) continue;
    const attempts = checked.get(intent) ?? 0;
    if (attempts >= 3) continue;
    checked.set(intent, attempts + 1);
    const plan = planRealmMarch(state, army.id, target);
    if (!plan || plan.route.cost <= 0.01) continue;
    if (intent === 'intercept') {
      if (plan.contact?.kind !== 'army' || plan.contact.id !== enemy.id || plan.movement < CONTACT_COST) continue;
    } else {
      if (plan.contact || distance(plan.stop, target) > 0.0001) continue;
      if (intent !== 'evacuate' && supportCost(state, intel, target, gate) === undefined) continue;
    }
    const action: RealmAction = unit ? { type: 'march-unit', armyId: army.id, target, unitId: unit.id }
      : { type: 'march', armyId: army.id, target };
    return { intent, score, action };
  }
}

/** Re-evaluate only observed danger, including the cost of relief over actual
 * terrain. A garrison kept in place has to be reserved as explicitly as a
 * marching force, or the next AI action will assign it to an unrelated raid. */
export function planRealmDefence(state: RealmState, cities: RealmCity[], mobile: RealmArmy[], intel: Intel): DefencePlan {
  const committed = new Set<string>();
  if (state.tutorial || !mobile.length) return { committed };
  const visible = (state.seen[state.turn] ?? []).filter(({ kind, visible, strength }) => kind === 'army' && visible && strength > 0);
  const enemies = visible.filter(({ owner, id }) => atWar(state, state.turn, owner)
    && !state.armies.some((army) => army.id === id && army.cityId));
  if (!enemies.length) return { committed };
  const ally = treatyPartner(state.diplomacy, state.turn, 'alliance');
  let response: Response | undefined;
  for (const city of cities) {
    const gate = province(city.id).gate;
    const stationed = mobile.find(({ id }) => id === city.armyId);
    const nearby = mobile.filter((army) => !army.cityId && !army.siegeCityId && !army.marchOrder && !army.retreated
      && distance(army.position, gate) <= REINFORCEMENT_RANGE);
    if (!stationed && !nearby.length) continue;
    const threats = approaches(gate, enemies.filter(({ id }) => id === city.siegeArmyId
      || !state.armies.some((army) => army.id === id && army.siegeCityId)));
    if (!threats.length) continue;
    const rival = threats.find(({ id }) => id === city.siegeArmyId) ?? threats[0];
    const danger = attackPower(threats, rival);
    const defenders = strength(city.garrison) + (stationed ? strength(stationed.units) : 0);
    let support = 0;
    for (const group of nearby) {
      const picket = group.marchPath?.length && distance(group.marchPath[0], gate) < 0.1;
      if (!picket && !city.siegeArmyId && defenders + support > danger * 1.2) continue;
      const cost = supportCost(state, intel, group.position, gate);
      if (cost === undefined) continue;
      const power = strength(group.units);
      support += power * (0.95 - 0.3 * cost / MAX_RELIEF_COST);
      committed.add(group.id);
      if (group.movement < CONTACT_COST || state.botGroups[group.id] >= 3 || !power) continue;
      const target = threats.find(({ position, strength }) => distance(position, group.position) <= CONTACT_RANGE + 0.00001
        && power >= Math.max(strength * 0.9, danger * 0.78) && directLegal(position, group.position, onLand));
      if (target) {
        const score = 75 + Math.min(20, power / target.strength);
        if (!response || score > response.score) response = { intent: 'intercept', score,
          action: { type: 'engage', armyId: group.id, targetId: target.id } };
      } else if (city.siegeArmyId === rival.id && power > danger * 1.15 && !state.botGroups[group.id]) {
        const plan = planRealmMarch(state, group.id, rival.position);
        if (plan?.contact?.id === rival.id && plan.movement >= CONTACT_COST && plan.route.cost > 0.01
          && (!response || response.score < 70)) response = { intent: 'relieve', score: 70,
          action: { type: 'march', armyId: group.id, target: rival.position } };
      }
    }
    if (ally !== undefined && rival.owner !== null && realmDiplomaticIntel(state, state.turn, ally, rival.owner)?.pair.status === 'war') {
      for (const group of visible) if (group.owner === ally && supportCost(state, intel, group.position, gate) !== undefined
        && state.armies.some((army) => army.id === group.id && !army.cityId && !army.siegeCityId && !army.retreated)) {
        support += group.strength * 0.65;
      }
    }
    if (!stationed || stationed.marchOrder || !strength(stationed.units)) continue;
    if (city.siegeArmyId) {
      // City watchmen cannot sortie. Weigh only troops that will actually
      // fight outside, and prefer the walls while they can still buy time.
      if (city.gate > 0 && strength(stationed.units) + support < danger * 0.9) committed.add(stationed.id);
      continue;
    }
    committed.add(stationed.id);
    if (state.botGroups[stationed.id] || stationed.movement < CONTACT_COST) continue;
    const choice = defendCity(state, city, stationed, cities, intel, enemies, threats, support);
    if (choice && (!response || choice.score > response.score)) response = choice;
  }
  // An evacuation can finish at another town or in open terrain beyond the
  // reinforcement radius. Don't immediately spend leftover movement doubling back.
  for (const group of mobile) {
    if (!group.marchPath?.length || !state.botGroups[group.id] || group.marchOrder || group.siegeCityId) continue;
    const start = group.marchPath[0];
    if (cities.some(({ id }) => distance(start, province(id).gate) < 0.1)
      && !realmArmyInContact(state, group, true) && enemies.some(({ position }) => distance(position, start) <= 55)) committed.add(group.id);
  }
  for (const city of cities) {
    if (city.armyId || city.siegeArmyId) continue;
    const threats = approaches(province(city.id).gate, enemies);
    const choice = reinforceUncoveredCity(state, city, mobile, threats, committed);
    if (choice && (!response || choice.score > response.score)) response = choice;
  }
  return { committed, response };
}
