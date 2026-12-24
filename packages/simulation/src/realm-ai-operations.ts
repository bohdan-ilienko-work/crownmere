import { atlas, landCost, provinceAt, worldContinentAt, type Point } from './atlas';
import { canEnterLand, treatyPartner } from './diplomacy';
import { armyCombatStrength, type assessRealmFronts } from './realm-ai-fronts';
import { realmDiplomaticIntel } from './realm-diplomatic-intel';
import type { RealmCityIntel } from './realm-intel';
import { atWar, authorizedRealmRoute, clipRealmLandMarch, CONTACT_COST, CONTACT_RANGE, directLegal, distance,
  MAX_RELIEF_COST, planRealmMarchJourney, province, REINFORCEMENT_RANGE } from './realm-land';
import type { RealmAction, RealmArmy, RealmSighting, RealmState } from './realm-model';

type Intel = Record<string, RealmCityIntel>;
type Fronts = ReturnType<typeof assessRealmFronts>;

interface OperationSite {
  cityId: string;
  enemy: number;
  supporter: string;
  position: Point;
  expiresRound: number;
}

export type RealmLandOperation =
  | (OperationSite & { kind: 'offensive'; lead: string })
  | (OperationSite & { kind: 'allied-offensive' | 'allied-defence'; ally: number });

export interface RealmLandAidPledge {
  donor: number;
  beneficiary: number;
  enemy: number;
  cityId: string;
  expiresRound: number;
  compactId?: string;
}

interface OperationPlan {
  action?: RealmAction;
  update?: RealmLandOperation | null;
  committed: ReadonlySet<string>;
  objective?: string;
}

type AidBid = Pick<OperationSite, 'cityId' | 'enemy' | 'expiresRound'>
  & { ally: number; kind: 'allied-defence' | 'allied-offensive' };

const empty: OperationPlan = { committed: new Set() };
const onLand = (point: Point) => Number.isFinite(landCost(point));
const near = (a: Point, b: Point) => distance(a, b) < 0.1;

function commandable(state: RealmState, army: RealmArmy) {
  return !army.retreated && !army.portBlockadeId && armyCombatStrength(army) >= 60
    && !state.cities.some(({ id, siegeArmyId }) => id === army.cityId && siegeArmyId);
}

function readyToMarch(state: RealmState, army: RealmArmy) {
  return !army.marchOrder && !army.siegeCityId && army.movement >= CONTACT_COST && (state.botGroups[army.id] ?? 0) < 3;
}

function latestMutualEnemy(state: RealmState, partner: number, enemy: number) {
  const report = realmDiplomaticIntel(state, state.turn, partner, enemy);
  return atWar(state, state.turn, enemy) && report?.pair.status === 'war' && state.round - report.learnedRound <= 3;
}

function alliedPartner(state: RealmState, partner: number, enemy: number) {
  return treatyPartner(state.diplomacy, state.turn, 'alliance') === partner
    && treatyPartner(state.diplomacy, partner, 'alliance') === state.turn && latestMutualEnemy(state, partner, enemy);
}

function pledgedAid(state: RealmState, partner: number, enemy: number, cityId: string) {
  return state.landAidPledges?.find(({ donor, beneficiary, enemy: rival, cityId: city, expiresRound }) =>
    donor === state.turn && beneficiary === partner && rival === enemy && city === cityId && expiresRound >= state.round
      && !atWar(state, donor, beneficiary) && atWar(state, donor, rival) && atWar(state, beneficiary, rival));
}

function reliefAt(state: RealmState, station: Point, cityId: string, intel: Intel, beneficiary?: number): boolean {
  const gate = province(cityId).gate;
  return distance(station, gate) <= REINFORCEMENT_RANGE
    && (authorizedRealmRoute(state, state.turn, station, gate, beneficiary, intel)?.cost ?? Infinity) <= MAX_RELIEF_COST;
}

function march(state: RealmState, army: RealmArmy, target: Point, intel: Intel,
  visible: readonly RealmSighting[], targetCity?: string): RealmAction | undefined {
  if (!readyToMarch(state, army)) return;
  const journey = planRealmMarchJourney(state, army, target, true);
  if (!journey || journey.reason || journey.route.cost <= 0.01) return;
  const plan = clipRealmLandMarch(state, army, journey, true);
  if (plan.route.cost <= 0.01 || plan.contact && (plan.contact.kind !== 'city' || plan.contact.id !== targetCity)) return;
  if (state.armies.some(({ id, faction, position, held, embarkedOn }) => id !== army.id && faction === army.faction
    && !held && !embarkedOn && near(position, plan.stop)) || visible.some(({ kind, position }) => kind === 'army' && near(position, plan.stop))) return;
  // An operation may plan across surveyed country but cannot send an army
  // into an uncharted province or assume an allied border is open.
  const origin = provinceAt(army.position)?.id;
  function knownLand(point: Point) {
    const region = provinceAt(point)?.id;
    return !region || region === origin || intel[region]?.status !== 'unknown';
  }
  if (journey.route.points.slice(1).some((point, index) => !directLegal(journey.route.points[index], point, knownLand, 1))) return;
  return { type: 'march', armyId: army.id, target };
}

function stationFor(state: RealmState, army: RealmArmy, cityId: string, intel: Intel,
  visible: readonly RealmSighting[], beneficiary?: number) {
  const gate = province(cityId).gate;
  const direction = Math.atan2(army.position[1] - gate[1], army.position[0] - gate[0]);
  // Approach from our own side, reserve different ground from the main column,
  // and verify relief separately from the march under treaty passage.
  for (const [radius, turn] of [[21, 0.8], [21, -0.8], [28, 1.15], [28, -1.15], [33, 0], [40, 0], [39, 1.2], [39, -1.2]]) {
    const angle = direction + turn;
    const position: Point = [gate[0] + Math.cos(angle) * radius, gate[1] + Math.sin(angle) * radius];
    if (!onLand(position) || visible.some(({ kind, position: other, owner }) =>
      kind === 'army' && atWar(state, state.turn, owner) && distance(position, other) < CONTACT_RANGE + 4)) continue;
    const region = provinceAt(position)?.id;
    const report = region && intel[region];
    if (region && (!report || report.status === 'unknown' || !canEnterLand(state.diplomacy, state.turn, report.owner))) continue;
    if (!reliefAt(state, position, cityId, intel, beneficiary)) continue;
    const action = march(state, army, position, intel, visible);
    if (action) return { position, action };
  }
}

function observedAidFront(state: RealmState, intel: Intel, visible: readonly RealmSighting[],
  ally: number, enemy: number, cityId: string): 'allied-defence' | 'allied-offensive' | undefined {
  const report = intel[cityId];
  if ((report?.owner === ally || report?.status === 'unknown') && pledgedAid(state, ally, enemy, cityId)) return 'allied-defence';
  if (!alliedPartner(state, ally, enemy)) return;
  if (report?.status !== 'live') return;
  const gate = province(cityId).gate;
  if (report.owner === ally && visible.some(({ kind, owner, position, strength }) => kind === 'army' && owner === enemy
    && distance(position, gate) <= 43 && strength > Math.max(100, (report.details?.garrison ?? 100) * 0.7))) return 'allied-defence';
  if (report.owner === enemy && visible.some(({ id, kind, owner, position, strength }) => kind === 'army' && owner === ally && strength >= 160
    && (state.armies.some((army) => army.id === id && army.siegeCityId === cityId)
      || distance(position, gate) <= CONTACT_RANGE + 4))) return 'allied-offensive';
}

function resume(state: RealmState, stored: RealmLandOperation, armies: readonly RealmArmy[], fronts: Fronts,
  intel: Intel, visible: readonly RealmSighting[]): OperationPlan | undefined {
  if (stored.expiresRound < state.round || !atWar(state, state.turn, stored.enemy)) return;
  const support = armies.find(({ id }) => id === stored.supporter);
  if (!support || support.siegeCityId || !commandable(state, support)) return;
  const lead = stored.kind === 'offensive' ? armies.find(({ id }) => id === stored.lead) : undefined;
  const report = intel[stored.cityId];
  if (stored.kind === 'offensive') {
    if (!lead || !commandable(state, lead) || report?.owner !== stored.enemy
      || (lead.siegeCityId && lead.siegeCityId !== stored.cityId)
      || (report.status === 'live' && report.details?.sieged && lead.siegeCityId !== stored.cityId)) return;
  } else if (observedAidFront(state, intel, visible, stored.ally, stored.enemy, stored.cityId) !== stored.kind) return;
  if (!reliefAt(state, stored.position, stored.cityId, intel, stored.kind === 'offensive' ? undefined : stored.ally)) return;

  const committed = new Set(lead ? [lead.id, support.id] : [support.id]);
  const objective = stored.kind === 'allied-defence' ? undefined : stored.cityId;
  const reliefReady = !support.cityId && !support.marchOrder && reliefAt(state, support.position, stored.cityId, intel,
    stored.kind === 'offensive' ? undefined : stored.ally);
  if (!reliefReady && !support.marchOrder) {
    const action = march(state, support, stored.position, intel, visible);
    if (action) return { action, committed, objective };
    if (readyToMarch(state, support)) return;
  }
  if (!lead || lead.movement < CONTACT_COST || (state.botGroups[lead.id] ?? 0) >= 3 || lead.marchOrder) return { committed, objective };
  const gate = province(stored.cityId).gate;
  if (!lead.cityId && distance(lead.position, gate) <= CONTACT_RANGE + 0.00001 && directLegal(lead.position, gate, onLand)) {
    const assault = fronts.objective(stored.cityId).assault(lead);
    if (assault.ready) return { committed, objective, action: { type: 'assault', armyId: lead.id, cityId: stored.cityId } };
    if (reliefReady && !assault.outmatched && !lead.siegeCityId) {
      return { committed, objective, action: { type: 'siege', armyId: lead.id, cityId: stored.cityId } };
    }
    return { committed, objective };
  }
  const action = march(state, lead, gate, intel, visible, stored.cityId);
  return { action, committed, objective };
}

function abandon(state: RealmState, operation: RealmLandOperation): OperationPlan {
  const gate = province(operation.cityId).gate;
  const army = state.armies.find(({ faction, id, marchOrder }) => faction === state.turn && marchOrder
    && ((id === operation.supporter && near(marchOrder.target, operation.position))
      || (operation.kind === 'offensive' && id === operation.lead && near(marchOrder.target, gate))));
  return army ? { committed: new Set([army.id]), action: { type: 'cancel-march', groupId: army.id } }
    : { ...empty, update: null };
}

function stageAid(state: RealmState, bid: AidBid, available: readonly RealmArmy[], intel: Intel,
  visible: readonly RealmSighting[]): OperationPlan | undefined {
  const { cityId, ally: beneficiary } = bid;
  const gate = province(cityId).gate;
  const nearby = available.filter(({ position }) => distance(position, gate) <= 112)
    .sort((a, b) => distance(a.position, gate) - distance(b.position, gate) || a.id.localeCompare(b.id));
  for (const support of nearby.slice(0, 2)) {
    if (!support.cityId && reliefAt(state, support.position, cityId, intel, beneficiary)) {
      return { committed: new Set([support.id]), objective: bid.kind === 'allied-offensive' ? cityId : undefined,
        update: { ...bid, supporter: support.id, position: support.position } };
    }
    const station = stationFor(state, support, cityId, intel, visible, beneficiary);
    if (station) return { ...empty, action: station.action, update: { ...bid, supporter: support.id, position: station.position } };
  }
}

export function planRealmLandOperation(state: RealmState, armies: readonly RealmArmy[], fronts: Fronts, intel: Intel): OperationPlan {
  if (state.tutorial) return empty;
  const visible = (state.seen[state.turn] ?? []).filter(({ visible }) => visible);
  const stored = state.botLandOperations?.[state.turn];
  const available = armies.filter((army) => commandable(state, army) && readyToMarch(state, army));
  for (const pledge of state.landAidPledges ?? []) {
    const { beneficiary, enemy, cityId, expiresRound, donor } = pledge;
    if (donor !== state.turn || !pledgedAid(state, beneficiary, enemy, cityId)
      || (intel[cityId]?.owner !== beneficiary && intel[cityId]?.status !== 'unknown')) continue;
    if (stored?.kind === 'allied-defence' && stored.cityId === cityId && stored.enemy === enemy && stored.ally === beneficiary) break;
    const aid = stageAid(state, { cityId, enemy, ally: beneficiary, kind: 'allied-defence', expiresRound }, available, intel, visible);
    if (aid) {
      const cancellation = stored && abandon(state, stored);
      return cancellation?.action ? cancellation : aid;
    }
  }
  if (stored) return resume(state, stored, armies, fronts, intel, visible) ?? abandon(state, stored);
  if (!available.length) return empty;
  const ally = treatyPartner(state.diplomacy, state.turn, 'alliance');
  if (ally !== undefined) {
    const commonEnemies = state.factions.filter(({ id }) => latestMutualEnemy(state, ally, id));
    const alliedFronts: { bid: AidBid; score: number }[] = [];
    for (const city of atlas.provinces) {
      const report = intel[city.id];
      if (report?.status !== 'live') continue;
      const nearest = Math.min(...available.map(({ position }) => distance(position, city.gate)));
      if (nearest > 112) continue;
      for (const { id: enemy } of commonEnemies) {
        const kind = observedAidFront(state, intel, visible, ally, enemy, city.id);
        if (!kind) continue;
        const defence = kind === 'allied-defence';
        const score = (defence ? 20 + (report.details?.sieged ? 32 : 0) : 0) - nearest * 0.4;
        alliedFronts.push({ bid: { cityId: city.id, enemy, ally, kind, expiresRound: state.round + 2 }, score });
      }
    }
    alliedFronts.sort((a, b) => b.score - a.score || a.bid.cityId.localeCompare(b.bid.cityId) || a.bid.enemy - b.bid.enemy);
    for (const { bid } of alliedFronts) {
      const aid = stageAid(state, bid, available, intel, visible);
      if (aid) return aid;
    }
  }
  if (available.length < 2) return empty;
  const bids: { cityId: string; enemy: number; lead: RealmArmy; support: RealmArmy; score: number }[] = [];
  for (const city of atlas.provinces) {
    const report = intel[city.id];
    if (report?.status !== 'live' || report.details?.sieged || report.owner === null || !atWar(state, state.turn, report.owner)) continue;
    const nearby = available.filter(({ position }) => distance(position, city.gate) <= 140 && worldContinentAt(position)?.id === city.landmassId);
    if (nearby.length < 2) continue;
    nearby.sort((a, b) => armyCombatStrength(b) - armyCombatStrength(a) || a.id.localeCompare(b.id));
    const lead = nearby[0];
    const objective = fronts.objective(city.id);
    const alone = objective.assault(lead);
    if (alone.ready) continue;
    for (const support of nearby.slice(1, 4)) {
      const coordinated = objective.assault(lead, support);
      if (!coordinated.ready) continue;
      const score = coordinated.score - (distance(lead.position, city.gate) + distance(support.position, city.gate)) * 0.15;
      if (score > 0) bids.push({ cityId: city.id, enemy: report.owner, lead, support, score });
    }
  }
  bids.sort((a, b) => b.score - a.score || a.cityId.localeCompare(b.cityId) || a.support.id.localeCompare(b.support.id));
  for (const { cityId, enemy, lead, support } of bids.slice(0, 6)) {
    const gate = province(cityId).gate;
    if ((lead.cityId || distance(lead.position, gate) > CONTACT_RANGE)
      && !march(state, lead, gate, intel, visible, cityId)) continue;
    const station = stationFor(state, support, cityId, intel, visible);
    if (!station) continue;
    return { ...empty, action: station.action, update: { kind: 'offensive', cityId, enemy, lead: lead.id, supporter: support.id,
      position: station.position, expiresRound: state.round + 3 } };
  }
  return empty;
}
