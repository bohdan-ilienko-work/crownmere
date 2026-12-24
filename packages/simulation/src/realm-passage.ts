import { realmFactionIdentity } from './realm-faction-identity';
import { atlas, findTerrainRoute, landCost, limitRoute, minLandCost, nearestWorldPosition, provinceAt, worldContinentAt } from './atlas';
import type { LandRoute, Point } from './atlas';
import { canEnterLand, declareWar, recordDiplomaticMemory, relationship, warAvailability } from './diplomacy';
import type { DiplomacyDecision } from './diplomacy';
import { realmRulerProfile } from './realm-dynasty';
import { atWar, directLegal, distance, realmCanEnter } from './realm-land';
import type { Fleet } from './naval';
import { allowsRealmDock, realmArmyOnLand } from './realm-model';
import type { RealmAction, RealmArmy, RealmPassage, RealmState } from './realm-model';
import { clearRealmSiege, leaveRealmCity, nextRealmId, noteRealm } from './realm-turn';

const ownerAt = (state: RealmState, p: Point) => {
  const territory = provinceAt(p);
  return state.cities.find((city) => city.id === territory?.id)?.owner ?? null;
};
const factionName = (id: number) => realmFactionIdentity(id)?.name ?? String(id);

export function realmPassageLocked(state: RealmState, armyId: string): boolean {
  return !!state.passages?.some((p) => p.armyId === armyId && p.stage !== 'notice');
}

export function realmPassageDecision(state: RealmState) {
  if (state.pending || state.report || state.phase !== 'orders' || state.diplomacy.pending || state.diplomacy.negotiation) return;
  return state.passages?.find((p) => (p.stage === 'notice' && p.visitor === state.player)
    || ((p.stage === 'visitor' || p.stage === 'ultimatum') && p.visitor === state.player)
    || ((p.stage === 'owner' || p.stage === 'refused') && p.owner === state.player));
}

export function realmPassageWarAllowed(state: RealmState, incident: RealmPassage) {
  return warAvailability(state.diplomacy, incident.owner, incident.visitor, true).ok;
}

// During a withdrawal the only additional permission is the province owner's
// territory. Stop at the first unoccupied legal point beyond that frontier.
function borderExit(state: RealmState, army: RealmArmy, owner: number): LandRoute | undefined {
  const from = army.position;
  const enemies = state.armies.filter((a) => realmArmyOnLand(a) && a.faction !== owner && atWar(state, army.faction, a.faction));
  const occupied = state.armies.filter(a => a !== army && realmArmyOnLand(a));
  const hostileGates = state.cities.filter(c => c.owner !== army.faction && atWar(state, army.faction, c.owner))
    .map(c => atlas.provinces.find(p => p.id === c.id)!.gate);
  const open = (point: Point) => Number.isFinite(landCost(point))
    && enemies.every((e) => distance(e.position, point) >= Math.min(8.01, distance(e.position, from)))
    && (ownerAt(state, point) === owner || realmCanEnter(state, army.faction, point));
  const safe = (point: Point) => ownerAt(state, point) !== owner && open(point)
    && !occupied.some(a => distance(a.position, point) < 1)
    && !hostileGates.some(gate => distance(gate, point) < 8);
  const close = nearestWorldPosition(from, (p) => safe(p) && directLegal(from, p, open), 80);
  const continent = worldContinentAt(from)?.id;
  const candidates = atlas.provinces.filter(({ gate }) => worldContinentAt(gate)?.id === continent
    && ownerAt(state, gate) !== owner && realmCanEnter(state, army.faction, gate))
    .sort((a, b) => distance(a.gate, from) - distance(b.gate, from)).map(({ gate }) => gate);
  if (close) candidates.unshift(close);
  for (const target of candidates) {
    const path = findTerrainRoute(from, target, { minCost: minLandCost, costAt: (p) => open(p) ? landCost(p) : Infinity });
    if (!path) continue;
    let spent = 0;
    for (let i = 0; i < path.segmentCosts.length; i++) {
      const start = path.points[i], end = path.points[i + 1];
      const samples = Math.ceil(distance(start, end) / 0.4);
      for (let j = 1; j <= samples; j++) {
        const part = j / samples;
        const point: Point = [start[0] + (end[0] - start[0]) * part, start[1] + (end[1] - start[1]) * part];
        if (safe(point)) return limitRoute(path, spent + part * path.segmentCosts[i]);
      }
      spent += path.segmentCosts[i];
    }
  }
}

function dismiss(state: RealmState, item: RealmPassage) {
  state.passages = state.passages?.filter((p) => p !== item);
  if (!state.passages?.length) delete state.passages;
}

function withdraw(state: RealmState, item: RealmPassage, army: RealmArmy) {
  item.stage = 'withdrawing';
  if (!item.exit) {
    // A completely enclosed force cannot cross water or impassable terrain.
    army.held = true;
    army.movement = 0;
    dismiss(state, item);
    noteRealm(state, 'diplomacy', 'The route to the border is closed. Troops await safe withdrawal.', army.faction, [item.owner, item.visitor]);
    return;
  }
  if (state.turn !== army.faction || army.movement <= 0) return;
  const step = limitRoute(item.exit, army.movement);
  army.marchPath = step.points;
  army.position = step.points.at(-1)!;
  army.movement = 0;
  if (ownerAt(state, army.position) !== item.owner) {
    dismiss(state, item);
    noteRealm(state, 'march', 'Troops withdrew across the border and await orders.', army.faction, [item.owner, item.visitor]);
  } else item.exit = borderExit(state, army, item.owner);
}

export function advanceRealmDepartures(state: RealmState, faction: number) {
  for (const item of state.passages ?? []) {
    if (item.visitor !== faction || (item.stage !== 'withdrawing' && item.stage !== 'standing')) continue;
    const army = state.armies.find((a) => a.id === item.armyId);
    if (!army || !realmArmyOnLand(army) || realmCanEnter(state, faction, army.position)) {
      dismiss(state, item);
      continue;
    }
    item.exit = borderExit(state, army, item.owner);
    if (item.stage === 'standing') {
      // A standoff lasts until the guest's next turn. No order to withdraw was given.
      item.stage = item.visitor === state.player ? 'visitor' : 'owner';
    } else withdraw(state, item, army);
  }
}

export function interruptRealmFleetPassage(state: RealmState, fleet: Fleet, owner: number, portId: string) {
  delete fleet.marchOrder;
  if (state.passages?.some((p) => p.armyId === fleet.id)) return;
  noteRealm(state, 'naval', 'Route cancelled. The pier is no longer available.', fleet.faction, [fleet.faction]);
  if (fleet.faction === state.player) (state.passages ??= []).push({
    id: nextRealmId(state, 'passage'), armyId: fleet.id, fleet: true, owner, visitor: fleet.faction,
    stage: 'notice', provinceId: portId,
  });
}

export function interruptRealmPassage(state: RealmState, army: RealmArmy, owner: number) {
  if (!realmArmyOnLand(army) || canEnterLand(state.diplomacy, army.faction, owner)) return;
  const inside = ownerAt(state, army.position) === owner;
  delete army.marchOrder;
  delete army.dispatch;
  const prior = state.passages?.find((item) => item.armyId === army.id);
  if (prior && (!inside || prior.stage !== 'notice')) return;
  if (prior) dismiss(state, prior);
  noteRealm(state, 'diplomacy', `Passage through the lands of ${factionName(owner)} is closed. The order was cancelled.`,
    army.faction, inside ? [army.faction, owner] : [army.faction]);
  if (!inside && army.faction !== state.player) return;
  const item: RealmPassage = {
    id: nextRealmId(state, 'passage'), armyId: army.id, visitor: army.faction, owner,
    stage: !inside ? 'notice' : army.faction === state.player ? 'visitor' : 'owner',
    provinceId: inside ? provinceAt(army.position)?.id : undefined,
  };
  (state.passages ??= []).push(item);
  if (!inside) return;
  clearRealmSiege(state, army);
  leaveRealmCity(state, army);
  item.exit = borderExit(state, army, owner);
}

export function reconcileRealmPassages(state: RealmState, before?: RealmState) {
  for (const item of state.passages ?? []) {
    if (item.fleet) {
      if (!state.fleets.some((f) => f.id === item.armyId) || allowsRealmDock(state, item.visitor, item.owner)) dismiss(state, item);
      continue;
    }
    const army = state.armies.find((a) => a.id === item.armyId);
    if (!army || !realmArmyOnLand(army) || canEnterLand(state.diplomacy, item.visitor, item.owner)
      || (item.stage !== 'notice' && ownerAt(state, army.position) !== item.owner)) dismiss(state, item);
  }
  if (!before) return;
  for (const army of state.armies) {
    if (!realmArmyOnLand(army) || realmPassageLocked(state, army.id)) continue;
    const owner = ownerAt(state, army.position);
    if (owner && !canEnterLand(state.diplomacy, army.faction, owner) &&
      (canEnterLand(before.diplomacy, army.faction, owner) || ownerAt(before, army.position) !== owner)) {
      interruptRealmPassage(state, army, owner);
    }
  }
}

function strengthNear(state: RealmState, army: RealmArmy, faction: number) {
  const troops = state.armies.filter(a => a.faction === faction && realmArmyOnLand(a) && distance(a.position, army.position) <= 65);
  return troops.reduce((sum, a) => sum + a.units.reduce((n, unit) => n + unit.strength, 0), 0);
}

function resolveWithdrawal(state: RealmState, item: RealmPassage, army: RealmArmy, accepted: boolean) {
  const { owner, visitor } = item;
  const name = factionName(visitor);
  noteRealm(state, 'diplomacy', accepted ? `${name} agreed to withdraw its troops.` : `${name} rejected the ultimatum.`, visitor, [owner, visitor]);
  if (accepted) {
    withdraw(state, item, army);
    return;
  }
  item.stage = 'refused';
  recordDiplomaticMemory(state.diplomacy, item.id + '/refusal', owner, visitor, 'threat', -15, 5);
}

function demandWithdrawal(state: RealmState, item: RealmPassage) {
  item.stage = 'ultimatum';
  noteRealm(state, 'diplomacy', `${factionName(item.owner)} demands the withdrawal of ${factionName(item.visitor)}’s troops.`,
    item.owner, [item.owner, item.visitor]);
}

function tolerate(state: RealmState, item: RealmPassage) {
  item.stage = 'standing';
  noteRealm(state, 'diplomacy', `${factionName(item.owner)} chose not to escalate the conflict. Troops remain without passage rights.`,
    item.owner, [item.owner, item.visitor]);
}

function startBorderWar(state: RealmState, item: RealmPassage) {
  const decision = declareWar(state.diplomacy, item.owner, item.visitor, { confirmBreach: true });
  if (!decision.war) return { error: 'Active obligations prohibit war.' };
  dismiss(state, item);
  return { war: decision.war };
}

// Both sides decide separately. Only the visitor can order a withdrawal, and
// only the owner can start a war over a rejected ultimatum.
export function settleBotPassages(state: RealmState): DiplomacyDecision['war'] {
  if (state.pending || state.report || state.phase !== 'orders' || state.diplomacy.pending || state.diplomacy.negotiation) return;
  for (const item of state.passages ?? []) {
    if (item.stage === 'standing' || item.stage === 'withdrawing' || item.stage === 'notice') continue;
    const { owner, visitor } = item;
    const army = state.armies.find(a => a.id === item.armyId);
    if (!army) continue;
    const hosts = strengthNear(state, army, owner);
    const guests = strengthNear(state, army, visitor);
    const hostMood = realmRulerProfile(state, owner)?.temperament;
    const attitude = relationship(state.diplomacy, owner, visitor);
    if (item.stage === 'owner' && owner !== state.player) {
      if (attitude >= 25 && hostMood !== 'hotheaded') tolerate(state, item);
      else demandWithdrawal(state, item);
    }
    if (item.stage === 'ultimatum' && visitor !== state.player) {
      const mood = realmRulerProfile(state, visitor)?.temperament;
      const trust = relationship(state.diplomacy, visitor, owner);
      const bold = mood === 'hotheaded' || mood === 'deceitful';
      const defiant = guests > Math.max(130, hosts * (bold ? 1.15 : 1.5)) && (trust < -15 || (bold && trust < 10));
      resolveWithdrawal(state, item, army, !defiant);
    }
    if (item.stage === 'refused' && owner !== state.player) {
      const anger = relationship(state.diplomacy, owner, visitor);
      const ready = hosts >= guests * (hostMood === 'hotheaded' ? 0.75 : 1.1);
      const escalate = ready && (anger <= -20 || hostMood === 'hotheaded')
        && warAvailability(state.diplomacy, owner, visitor).ok;
      if (escalate) return startBorderWar(state, item).war;
      tolerate(state, item);
    }
  }
}

export function answerRealmPassage(state: RealmState, action: Extract<RealmAction, { type: 'answer-passage' }>):
  { error?: string; war?: DiplomacyDecision['war'] } {
  const item = realmPassageDecision(state);
  if (!item || action.id !== item.id) return { error: 'This demand is no longer in force.' };
  const { owner, visitor, stage } = item;
  if (stage === 'notice') {
    if (action.choice !== 'acknowledge') return { error: 'Confirm cancellation of the order.' };
    dismiss(state, item);
    return {};
  }
  const army = state.armies.find(a => a.id === item.armyId);
  if (!army) { dismiss(state, item); return {}; }
  if (stage === 'visitor' && action.choice === 'withdraw') {
    withdraw(state, item, army);
  } else if (stage === 'visitor' && action.choice === 'ignore') {
    recordDiplomaticMemory(state.diplomacy, item.id + '/incursion', owner, visitor, 'threat', -10, 5);
    item.stage = 'owner';
  } else if (stage === 'owner' && action.choice === 'ultimatum') {
    demandWithdrawal(state, item);
  } else if (stage === 'ultimatum' && (action.choice === 'refuse' || action.choice === 'withdraw')) {
    resolveWithdrawal(state, item, army, action.choice === 'withdraw');
  } else if ((stage === 'owner' || stage === 'refused') && action.choice === 'tolerate') {
    tolerate(state, item);
  } else if (stage === 'refused' && action.choice === 'war') {
    return startBorderWar(state, item);
  } else return { error: 'Choose an available response.' };
  return {};
}
