import { reconcileRealmUprisings } from './realm-rebellion';
import { realmFactionIdentity } from './realm-faction-identity';
import { realmWarHeadline } from './realm-chronicle';
import { answerFieldPromotion, reconcileFieldPromotions } from './realm-distinction';
import { atlas, landCost } from './atlas';
import type { Point } from './atlas';
import { landUnitCanFight } from './battle';
import {
  answerAllianceCall, declareIndependence, declareWar, diplomaticStatus, hasActiveCompact, notifyTreatyTermination, offerAgreement,
  proposeVassalage, releaseVassalage, respondToAgreement, respondVassalage,
} from './diplomacy';
import type { DiplomacyDecision } from './diplomacy';
import { learnSkill } from './heroes';
import { clearInvalidBlockades, navalContact } from './naval';
import { answerRealmBattle, applyRealmLandResult, beginRealmSortie, enterRealmLandBattle, enterRealmNavalBattle, finishRealmNavalResult } from './realm-combat';
import { atWar, clipRealmLandMarch, CONTACT_COST, CONTACT_RANGE, directLegal, distance, landRetreatOptions, planRealmMarchJourney, province, realmArmyInContact, realmFaction, refreshRealmSight } from './realm-land';
import { realmArmyOnLand } from './realm-model';
import { cancelRealmConstruction, refreshRealmConstruction, submitRealmConstruction } from './realm-construction';
import { dispatchOrderError } from './realm-dispatch';
import { beginRealmTraining, cancelRealmTraining, refreshRealmTraining, realmCityTraining } from './realm-training';
import { cancelRealmTradeContract, closeInvalidRealmTradeContracts, commodityOrderText, realmTradeContractText, signRealmTradeContract,
  tradeProvinceCommodity } from './realm-commerce';
import { interceptRealmTradeRoute, reconcileRealmTradeInterceptions, releaseRealmTradeInterception, setRealmVassalTradeLevy } from './realm-trade-routes';
import { applyRealmAgentAction, synchronizeRealmAgentAttachments } from './realm-agents';
import { observeRealmDiplomaticLeads } from './realm-diplomatic-intel';
import { blockadeRealmPortByLand, liftRealmLandPortBlockade, raidRealmIrrigation, realmPortBlockadeProblem, relieveRealmPort } from './realm-port-actions';
import { clearRealmLandPortBlockade, portBlockadePolicies, reconcileRealmLandPortBlockades, setRealmPortBlockadePolicy } from './realm-port-blockades';
import type { RealmAction, RealmArmy, RealmCity, RealmConfig, RealmState, RealmUnitMarchPlan } from './realm-model';
import { beginRealmEmbark, finishRealmDisembark, planRealmSeaPassage, synchronizeRealmCargo, transferRealmCargo } from './realm-transport';
import { answerRealmPassage, realmPassageDecision, realmPassageLocked, reconcileRealmPassages, settleBotPassages } from './realm-passage';
import { applyLandMarch, keepRealmMarchRemainder, reconcileRealmMarchPermissions, startRealmFleetMarch, startRealmMarch } from './realm-movement';
import { appointCommander, armyBesieged, disband, ownedArmy, ownedFleet, replenishLand, repairShip, transferLand,
  transferShips } from './realm-formation-orders';
import { chooseRealmBotAction } from './realm-ai';
import { acceptRealmBotAgreement, acceptRealmBotAllianceCall, acceptRealmBotVassalage } from './realm-ai-council';
import { changeRealmHonor } from './realm-dynasty';
import { answerRealmProvinceEvent, realmProvinceEventChoices, reconcileRealmProvinceEvents } from './realm-events';
import { advanceRealmNegotiations, proposeRealmNegotiation, resolveRealmBotNegotiation, respondRealmNegotiation } from './realm-negotiation';
import type { RealmNegotiationDecision } from './realm-negotiation';
import { resolveRealmOccupation, restoreRealmVassal } from './realm-occupation';
import { setRealmCityTax, setRealmTaxPolicy } from './realm-tax';
import {
  advanceRealmTurn, buildRealmArmy, clearRealmSiege, evictRealmGuests, initializeRealm,
  nextRealmId, noteRealm, noteRealmBlockade, noteRealmProvinceEvent, realmPorts,
} from './realm-turn';

export * from './realm-model';
export { realmCommanderAssignments } from './realm-formation-orders';
export { applyLandMarch } from './realm-movement';
export { planRealmAgentMarch, realmAgentAttachmentError, realmAgentCounterMission, realmAgentList, realmAgentMissionQuote, realmAgentMovement,
  realmAgentProgress, realmAgentRank, realmAgentRecruitQuote, realmAgentSkillQuote, realmAgentVisible, realmAgentVoyageQuote, realmArmyLoyalty,
  realmArmySupport, realmCityLoyalty, realmNinjaSpiesOn, REALM_AGENT_MISSIONS, REALM_AGENT_RULES, REALM_AGENT_SKILLS } from './realm-agents';
export type { RealmAgentMarchPlan, RealmAgentQuote } from './realm-agents';
export { HOSTILE_LANDING_COST, planRealmDisembark, realmCargoTransferProblem, realmDisembarkProblem, realmEmbarkProblem, realmFleetCargo, realmFleetTransportCapacity, realmFleetTransportLoad, realmTradeHarborPair } from './realm-transport';
export { cityCount, planRealmMarch, realmBattleTerrain, realmVisibleTo } from './realm-land';
export { realmSortieProblem } from './realm-combat';
export { realmOccupationDecision, realmOccupationLoot, realmRestorationCandidates } from './realm-occupation';
export type { RealmOccupation, RealmOccupationLoot } from './realm-occupation';
export { forecastRealmIncome, forecastRealmTrade, nextRealmOpener, realmAgreementForecast, realmIncome, realmPorts, selectRealmOpponents } from './realm-turn';

export const createRealm = (config: RealmConfig) => initializeRealm(config);

function marchLand(state: RealmState, armyId: string, target: Point): string | undefined {
  const army = ownedArmy(state, armyId);
  if (army && armyBesieged(state, army)) return 'The siege has closed the gates. The army can launch a sortie.';
  return army ? startRealmMarch(state, army, target) : 'This route is unavailable to the army.';
}

export function planRealmUnitMarch(state: RealmState, armyId: string, unitId: string, target: Point, visibleOnly = true): RealmUnitMarchPlan | null {
  const army = ownedArmy(state, armyId);
  const unit = army?.units.find(({ id, strength }) => id === unitId && strength > 0);
  if (!army || !unit || army.movement <= 0 || realmPassageLocked(state, army.id)) return null;
  const detaches = army.units.length > 1;
  if (detaches && (army.siegeCityId || realmArmyInContact(state, army, visibleOnly))) return null;
  const journey = planRealmMarchJourney(state, army, target, visibleOnly);
  if (!journey) return null;
  const plan = clipRealmLandMarch(state, army, journey, visibleOnly);
  if (plan.route.cost <= 0.000001) return null;
  if (!detaches) return { ...plan, journey, detaches, parentMovement: null };
  const movement = plan.contact && landUnitCanFight(unit.kind) && plan.movement + 0.000001 >= CONTACT_COST ? CONTACT_COST : 0;
  return { ...plan, journey, movement, detaches, parentMovement: Math.max(0, plan.movement - movement) };
}

function marchUnit(state: RealmState, action: Extract<RealmAction, { type: 'march-unit' }>): string | undefined {
  const source = ownedArmy(state, action.armyId);
  const unit = source?.units.find(({ id }) => id === action.unitId);
  if (!source || !unit) return 'Select a unit from your army.';
  if (source.units.length === 1) return marchLand(state, source.id, action.target);
  const plan = planRealmUnitMarch(state, source.id, unit.id, action.target, false);
  if (!plan) return 'The unit cannot follow this route.';
  const detached = buildRealmArmy(state, source.faction, source.position, [unit], null);
  detached.retreated = source.retreated;
  const error = applyLandMarch(state, detached, plan);
  if (error) return error;
  keepRealmMarchRemainder(detached, plan.journey, plan.route, Boolean(plan.contact));
  source.units = source.units.filter(({ id }) => id !== unit.id);
  source.movement = plan.parentMovement!;
}

function armyCanFight(army: RealmArmy | undefined): army is RealmArmy {
  return Boolean(army && realmArmyOnLand(army) && army.movement + 0.00001 >= CONTACT_COST
    && army.units.some(({ kind, strength }) => strength > 0 && landUnitCanFight(kind)));
}

export function realmAssaultProblem(state: RealmState, armyId: string, cityId: string): string | undefined {
  const army = ownedArmy(state, armyId);
  const city = state.cities.find(({ id }) => id === cityId);
  if (army && army.movement + 0.00001 < CONTACT_COST) return 'An assault or siege requires 10 MP.';
  if (!armyCanFight(army) || !city || !atWar(state, army.faction, city.owner)) return 'Assault and siege are unavailable.';
  if (army.cityId || (army.siegeCityId && army.siegeCityId !== city.id) || (city.siegeArmyId && city.siegeArmyId !== army.id)) return 'The siege position is already occupied.';
  const gate = province(city.id).gate;
  if (distance(army.position, gate) > CONTACT_RANGE + 0.00001 || !directLegal(army.position, gate, (point) => Number.isFinite(landCost(point)))) return 'Move within eight steps of the gates.';
}

function encircleCity(state: RealmState, army: RealmArmy, city: RealmCity) {
  clearRealmLandPortBlockade(army);
  city.siegeArmyId = army.id;
  city.servicesBlocked = true;
  army.siegeCityId = city.id;
  army.movement = 0;
  noteRealm(state, 'siege', `${province(city.id).name} · siege.`);
}

function reconsiderAssault(state: RealmState, choice: 'withdraw' | 'siege') {
  const match = state.pending;
  if (match?.kind !== 'land' || match.mode !== 'assault' || match.phase !== 'choice'
    || match.attackerFaction !== state.player || state.turn !== state.player) return 'The assault decision has already been made.';
  const army = ownedArmy(state, match.attackerId);
  const city = state.cities.find(({ id }) => id === match.cityId);
  if (!army || !city || (city.siegeArmyId && city.siegeArmyId !== army.id)) return 'The army is no longer near the city.';
  // The encounter already reserved the contact cost. No combat or relief has occurred.
  if (choice === 'siege') encircleCity(state, army, city);
  else {
    const exit = !army.retreated && landRetreatOptions(state, army, province(city.id).gate)[0];
    if (!exit) return 'There is no safe retreat route.';
    clearRealmSiege(state, army);
    army.marchPath = [army.position, exit];
    army.position = exit;
    army.movement = 0;
    army.retreated = true;
    noteRealm(state, 'march', `The army withdrew from ${province(city.id).name} without a fight.`, army.faction, [army.faction]);
  }
  state.pending = null;
  state.phase = 'orders';
}

function siegeOrAssault(state: RealmState, armyId: string, cityId: string, assault: boolean): string | undefined {
  const problem = realmAssaultProblem(state, armyId, cityId);
  if (problem) return problem;
  const army = ownedArmy(state, armyId)!;
  const city = state.cities.find(({ id }) => id === cityId)!;
  if (!assault) {
    if (city.siegeArmyId === army.id) return 'The army is already conducting a siege.';
    encircleCity(state, army, city);
    return;
  }
  return enterRealmLandBattle(state, army, 'assault', state.armies.find(({ id }) => id === city.armyId), city);
}

export function planRealmFleet(state: RealmState, fleetId: string, target: Point, visibleOnly = true) {
  const fleet = ownedFleet(state, fleetId);
  return fleet ? planRealmSeaPassage(state, fleet, target, visibleOnly) : null;
}

export function realmDiplomacyActor(state: RealmState): number | undefined {
  if (state.diplomacy.negotiation) return state.diplomacy.negotiation.to;
  const pending = state.diplomacy.pending;
  if (pending?.kind === 'offer' || pending?.kind === 'vassalage') return pending.to;
  if (pending?.kind === 'call') return pending.stage === 'invite' ? pending.defender : pending.ally;
}

function peaceCleanup(state: RealmState) {
  for (const army of state.armies) {
    const city = state.cities.find(({ id }) => id === army.siegeCityId);
    if (city && !atWar(state, army.faction, city.owner)) clearRealmSiege(state, army);
  }
  state.blockades = clearInvalidBlockades(state.blockades, realmPorts(state), state.fleets, (a, b) => atWar(state, a, b));
  evictRealmGuests(state);
}

const councilFactionName = (id: number) => realmFactionIdentity(id)?.name ?? String(id);

function finishWarDeclaration(state: RealmState, war: NonNullable<DiplomacyDecision['war']>, cause?: 'ultimatum' | 'alliance' | 'independence' | 'negotiation') {
  const betrayed = war.breachedPeace || war.broken.length > 0 || hasActiveCompact(state.diplomacy, war.from, war.to);
  if (betrayed) changeRealmHonor(state, war.from, -12, 'Broken obligation');
  advanceRealmNegotiations(state);
  evictRealmGuests(state, cause === 'ultimatum' ? undefined : war);
  const reason = cause === 'ultimatum' ? 'The province\'s ruler declared war after the troops refused to withdraw.'
    : cause === 'alliance' ? 'The realm entered the war in response to its ally\'s call.'
    : cause === 'independence' ? 'The vassal began a war of independence.' : cause === 'negotiation' ? 'The realm joined the war under a negotiated agreement.' : undefined;
  const details = [reason, betrayed ? 'The declaration of war violated existing commitments.' : undefined].filter(Boolean).join('\n');
  noteRealm(state, 'diplomacy', realmWarHeadline(war.from, war.to), war.from, state.diplomacy.factionIds, details);
}

function announceAlliance(state: RealmState, from: number, to: number) {
  noteRealm(state, 'diplomacy', `${councilFactionName(from)} and ${councilFactionName(to)} formed an alliance.`, from, state.diplomacy.factionIds);
}

function finishPeace(state: RealmState, peace: NonNullable<DiplomacyDecision['peace']>) {
  peaceCleanup(state);
  const { from, to } = peace;
  const treaty = diplomaticStatus(state.diplomacy, from, to) === 'truce' ? 'a truce' : 'a peace treaty';
  noteRealm(state, 'diplomacy', `${councilFactionName(from)} and ${councilFactionName(to)} agreed to ${treaty}.`, from, state.diplomacy.factionIds);
}

function announceTermination(state: RealmState, result: DiplomacyDecision) {
  const termination = result.termination;
  if (!termination) return;
  const { from, to, treaty, effectiveRound, compactId } = termination;
  const immediate = effectiveRound <= state.round;
  if (immediate) {
    changeRealmHonor(state, from, -10, 'Refusal to aid an ally');
    advanceRealmNegotiations(state);
    evictRealmGuests(state);
  } else if (compactId) changeRealmHonor(state, from, -5, 'Early treaty termination');
  const audience = treaty === 'alliance' ? state.diplomacy.factionIds : [from, to];
  const topic = treaty === 'alliance' ? 'alliance' : 'treaty';
  const first = councilFactionName(from);
  const second = councilFactionName(to);
  noteRealm(state, 'diplomacy', immediate
    ? `${first} and ${second} · ${topic} ended.`
    : `${first} and ${second} · ${topic} ends in round ${effectiveRound}.`, from, audience);
}

function noteNegotiation(state: RealmState, result: RealmNegotiationDecision, parties: readonly [number, number]) {
  if (result.peace) finishPeace(state, result.peace);
  if (result.independence) {
    const { vassal } = result.independence;
    evictRealmGuests(state);
    noteRealm(state, 'diplomacy', `The ${councilFactionName(vassal)} gained independence.`, vassal, state.diplomacy.factionIds);
  }
  if (result.outcome === 'accepted' && state.diplomacy.compacts?.at(-1)?.terms.some((term) => term.kind === 'treaty' && term.treaty === 'alliance')) {
    announceAlliance(state, ...parties);
  }
  for (const decision of result.foreignActions ?? []) {
    if (decision.war) finishWarDeclaration(state, decision.war, 'negotiation');
    announceTermination(state, decision);
  }
  const message = result.outcome === 'accepted' ? 'The council accepted the terms.'
    : result.outcome === 'rejected' ? 'The council rejected the terms.'
      : result.outcome === 'countered' ? 'The council made a counteroffer.' : undefined;
  if (message) noteRealm(state, 'diplomacy', message, parties[1], [...parties]);
}

function resolveBotsInCouncil(state: RealmState): void {
  for (let i = 0; i < 8; i++) {
    const pending = state.diplomacy.pending;
    const actor = realmDiplomacyActor(state);
    if (!actor || actor === state.player) break;
    const negotiation = state.diplomacy.negotiation;
    if (negotiation) {
      const decision = resolveRealmBotNegotiation(state, actor);
      if (!decision.ok) break;
      noteNegotiation(state, decision, [negotiation.from, negotiation.to]);
      continue;
    }
    if (!pending) break;
    if (pending.kind === 'offer') {
      const accept = acceptRealmBotAgreement(state, actor, pending.from, pending.treaty);
      const decision = respondToAgreement(state.diplomacy, actor, pending.id, accept);
      if (decision.peace) finishPeace(state, decision.peace);
      if (accept && decision.ok && pending.treaty === 'alliance') announceAlliance(state, pending.from, actor);
    } else if (pending.kind === 'vassalage') {
      const accept = acceptRealmBotVassalage(state, pending);
      const decision = respondVassalage(state.diplomacy, actor, pending.id, accept);
      noteVassalageResponse(state, pending, accept && decision.ok);
    } else {
      const accept = pending.stage === 'invite' || acceptRealmBotAllianceCall(state, pending.ally, pending.defender, pending.aggressor);
      const decision = answerAllianceCall(state.diplomacy, actor, pending.id, accept, accept);
      if (decision.war) finishWarDeclaration(state, decision.war, 'alliance');
      announceTermination(state, decision);
    }
  }
  state.phase = realmDiplomacyActor(state) ? 'interruption' : 'orders';
}

function noteVassalageResponse(state: RealmState, offer: { suzerain: number; vassal: number }, accepted: boolean) {
  const { suzerain, vassal } = offer;
  const message = accepted ? `The ${councilFactionName(vassal)} recognized the ${councilFactionName(suzerain)} as their suzerain.`
    : 'The Council rejected the vassalage proposal.';
  noteRealm(state, 'diplomacy', message, vassal, accepted ? state.diplomacy.factionIds : [suzerain, vassal]);
}

function perform(state: RealmState, action: RealmAction): string | undefined {
  if (action.type === 'resolve-occupation') return resolveRealmOccupation(state, action);
  if (state.occupation && action.type !== 'dismiss-report') return 'Decide the fate of the captured province first.';
  if (action.type === 'answer-passage') {
    const decision = answerRealmPassage(state, action);
    if (decision.war) {
      finishWarDeclaration(state, decision.war, 'ultimatum');
      resolveBotsInCouncil(state);
    }
    return decision.error;
  }
  if (realmPassageDecision(state)) return 'Resolve the troop passage dispute first.';
  if ('armyId' in action && action.armyId && realmPassageLocked(state, action.armyId)
    || action.type === 'transfer' && action.targetArmyId && realmPassageLocked(state, action.targetArmyId)) {
    return 'The army lacks right of passage. Wait for the border dispute to be resolved.';
  }
  if (action.type === 'acknowledge-campaign-start') {
    if (!state.campaignStart || state.round !== 1 || state.turn !== state.player) return 'The opening brief has already been dismissed.';
    state.campaignStart.briefingRead = true;
    return;
  }
  if (action.type === 'dismiss-report') { state.report = null; return; }
  if (action.type === 'apply-land-battle') return applyRealmLandResult(state, action.battle);
  if (action.type === 'apply-naval-battle') return finishRealmNavalResult(state, action.result, action.stayAtPort);
  if (action.type === 'reconsider-assault') return reconsiderAssault(state, action.choice);
  if (action.type === 'answer-battle') return answerRealmBattle(state, action.choice, action.target);
  if (action.type === 'answer-negotiation') {
    const pending = state.diplomacy.negotiation;
    if (!pending || pending.to !== state.player) return 'The Council is waiting for the other party.';
    const decision = respondRealmNegotiation(state, state.player, action.id, action.response);
    if (!decision.ok) return decision.error ?? 'You cannot respond right now.';
    noteNegotiation(state, decision, [pending.from, pending.to]);
    resolveBotsInCouncil(state);
    return;
  }
  if (action.type === 'answer-vassalage') {
    const pending = state.diplomacy.pending;
    if (pending?.kind !== 'vassalage' || pending.to !== state.player) return 'The Council is waiting for the other party.';
    const decision = respondVassalage(state.diplomacy, state.player, action.id, action.accept);
    if (!decision.ok) return decision.reason ?? 'Offer already considered.';
    noteVassalageResponse(state, pending, action.accept);
    resolveBotsInCouncil(state);
    return;
  }
  if (action.type === 'answer-offer' || action.type === 'answer-call') {
    if (realmDiplomacyActor(state) !== state.player) return 'The Council is waiting for the other party.';
    const pending = state.diplomacy.pending;
    const result = action.type === 'answer-offer' ? respondToAgreement(state.diplomacy, state.player, action.id, action.accept)
      : answerAllianceCall(state.diplomacy, state.player, action.id, action.accept, action.confirmBreach);
    if (!result.ok) return result.reason ?? 'The Council reached no decision.';
    if (result.peace) finishPeace(state, result.peace);
    if (result.war) finishWarDeclaration(state, result.war, 'alliance');
    if (action.accept && pending?.kind === 'offer' && pending.treaty === 'alliance') announceAlliance(state, pending.from, pending.to);
    announceTermination(state, result);
    noteRealm(state, 'diplomacy', action.accept ? 'The Council accepted the proposal.' : 'The Council rejected the proposal.', state.player);
    resolveBotsInCouncil(state);
    return;
  }
  if (state.phase === 'deficit' && action.type === 'disband') return disband(state, action.unitIds);
  if (state.phase !== 'orders' || state.report) return 'Resolve the current event first.';
  if (action.type === 'set-tax-policy') return setRealmTaxPolicy(state, action.rate, action.resetCityOverrides);
  if (action.type === 'set-city-tax') return setRealmCityTax(state, action.cityId, action.rate);
  if (action.type === 'propose-vassalage' || action.type === 'release-vassal' || action.type === 'independence') {
    if (state.tutorial) return 'Vassalage is unavailable in the tutorial campaign.';
    if (action.type === 'propose-vassalage' && state.firstOrder) return 'Proposals are available before your first order.';
    const result = action.type === 'propose-vassalage' ? proposeVassalage(state.diplomacy, state.turn, action.target, action.as)
      : action.type === 'release-vassal' ? releaseVassalage(state.diplomacy, state.turn, action.target)
        : declareIndependence(state.diplomacy, state.turn, action.target, action.confirmBreach);
    if (!result.ok) return result.reason ?? 'That action is unavailable.';
    if (result.war) finishWarDeclaration(state, result.war, 'independence');
    if (action.type === 'release-vassal') {
      evictRealmGuests(state);
      noteRealm(state, 'diplomacy', `The ${councilFactionName(action.target)} were released from vassalage.`,
        state.turn, state.diplomacy.factionIds);
    }
    resolveBotsInCouncil(state);
    return;
  }
  if (action.type === 'negotiate') {
    const decision = proposeRealmNegotiation(state, state.turn, action.target, action.terms, action.intent);
    if (!decision.ok) return decision.error ?? 'The offer is unavailable.';
    resolveBotsInCouncil(state);
    return;
  }
  if (action.type === 'offer' || action.type === 'war' || action.type === 'terminate-treaty') {
    if (action.type === 'offer' && state.firstOrder) return 'Proposals are available before your first order.';
    const decision = action.type === 'offer' ? offerAgreement(state.diplomacy, state.turn, action.target, action.treaty)
      : action.type === 'war' ? declareWar(state.diplomacy, state.turn, action.target, action) : notifyTreatyTermination(state.diplomacy, state.turn, action.target, action.treaty);
    if (!decision.ok) return decision.reason ?? 'This decision is unavailable.';
    if (decision.war) finishWarDeclaration(state, decision.war);
    announceTermination(state, decision);
    resolveBotsInCouncil(state);
    return;
  }
  if (action.type === 'answer-field-promotion') return answerFieldPromotion(state, action.id, action.choice);
  if (action.type === 'set-vassal-trade-levy') return setRealmVassalTradeLevy(state, action.target, action.percent);
  if (action.type === 'answer-province-event') {
    const result = answerRealmProvinceEvent(state, action.eventId, action.choice);
    if (result.error) return result.error;
    if (result.notice) noteRealmProvinceEvent(state, result.notice, state.turn);
    return;
  }
  if (action.type === 'end-turn') {
    if (state.turn === state.player && state.fieldPromotions?.length) return 'Decide on the promotion in the Chronicle.';
    if (state.turn === state.player && realmProvinceEventChoices(state).length) return 'Decide on the city\'s proposal in the Chronicle.';
    advanceRealmTurn(state);
    return;
  }
  state.firstOrder = true;
  switch (action.type) {
    case 'restore-vassal': return restoreRealmVassal(state, action);
    case 'recruit-agent':
    case 'agent-march':
    case 'agent-mission':
    case 'learn-agent-skill':
    case 'attach-agent':
    case 'detach-agent':
    case 'agent-voyage': return applyRealmAgentAction(state, action);
    case 'stop-dispatch': {
      const army = ownedArmy(state, action.armyId);
      if (!army?.dispatch) return 'The unit is currently under no orders to merge.';
      delete army.dispatch;
      return;
    }
    case 'cancel-march': {
      const army = ownedArmy(state, action.groupId);
      const group = army ?? ownedFleet(state, action.groupId);
      if (!group || (!group.marchOrder && !army?.dispatch)) return 'The formation has no route to cancel.';
      delete group.marchOrder;
      if (army) delete army.dispatch;
      return;
    }
    case 'march': return marchLand(state, action.armyId, action.target);
    case 'march-unit': return marchUnit(state, action);
    case 'recruit': return beginRealmTraining(state, action.cityId,
      { type: 'recruit', kind: action.kind, destinationArmyId: action.destinationArmyId }, action.queue);
    case 'retrain': return beginRealmTraining(state, action.cityId, { type: 'retrain', kind: action.kind, unitId: action.unitId }, action.queue);
    case 'cancel-training': return cancelRealmTraining(state, action.cityId, action.orderId);
    case 'build-city': return submitRealmConstruction(state, action.cityId, action.project, action.queue);
    case 'cancel-construction': return cancelRealmConstruction(state, action.cityId, action.orderId);
    case 'trade-commodity': {
      const error = tradeProvinceCommodity(state, action);
      if (error) return error;
      noteRealm(state, 'naval', `${province(action.cityId).name} · ${commodityOrderText(action, state.cities.find(({ id }) => id === action.cityId))}`,
        state.turn, [state.turn, action.partnerId]);
      return;
    }
    case 'sign-trade-contract': {
      const contract = signRealmTradeContract(state, action, action.deliveries);
      if (typeof contract === 'string') return contract;
      noteRealm(state, 'naval', `Contract signed · ${realmTradeContractText(contract)}.`, contract.faction, [contract.faction, contract.partnerId]);
      return;
    }
    case 'cancel-trade-contract': {
      const contract = cancelRealmTradeContract(state, action.contractId);
      if (!contract) return 'The contract has ended or belongs to another realm.';
      noteRealm(state, 'naval', `Contract ended · ${realmTradeContractText(contract)}`, state.turn, [contract.faction, contract.partnerId]);
      return;
    }
    case 'intercept-trade-route': return interceptRealmTradeRoute(state, action.routeId, action.groupId, action.method);
    case 'lift-trade-interception': return releaseRealmTradeInterception(state, action.routeId);
    case 'refill': return replenishLand(state, action.cityId, action.unitId);
    case 'disband': return disband(state, action.unitIds);
    case 'transfer': return transferLand(state, action);
    case 'siege': case 'assault': return siegeOrAssault(state, action.armyId, action.cityId, action.type === 'assault');
    case 'lift-siege': {
      const army = ownedArmy(state, action.armyId);
      if (!army?.siegeCityId) return 'The army is conducting no siege.';
      clearRealmSiege(state, army);
      return;
    }
    case 'engage': {
      const army = ownedArmy(state, action.armyId);
      const foe = state.armies.find((army) => realmArmyOnLand(army) && army.id === action.targetId && !army.cityId);
      if (!armyCanFight(army) || army.cityId || !foe || !atWar(state, army.faction, foe.faction)
        || distance(army.position, foe.position) > CONTACT_RANGE + 0.00001 || !directLegal(army.position, foe.position, (point) => Number.isFinite(landCost(point)))) {
        return 'No eligible field engagement. You need 10 MP and must be within eight steps.';
      }
      return enterRealmLandBattle(state, army, 'field', foe);
    }
    case 'sortie': return beginRealmSortie(state, action.cityId);
    case 'raid-irrigation': return raidRealmIrrigation(state, action.armyId, action.cityId);
    case 'blockade-land': return blockadeRealmPortByLand(state, action);
    case 'lift-land-blockade': return liftRealmLandPortBlockade(state, action.armyId);
    case 'fleet-march': {
      const fleet = ownedFleet(state, action.fleetId);
      return fleet ? startRealmFleetMarch(state, fleet, action.target) : 'This route is unavailable to the fleet.';
    }
    case 'embark': return beginRealmEmbark(state, action);
    case 'disembark': return finishRealmDisembark(state, action);
    case 'transfer-cargo': return transferRealmCargo(state, action);
    case 'engage-fleet': {
      const fleet = ownedFleet(state, action.fleetId);
      const target = state.fleets.find(({ id, held }) => id === action.targetId && !held);
      if (!fleet || !target || !navalContact(fleet, target, (a, b) => atWar(state, a, b))) return 'No valid naval encounter.';
      const port = realmPorts(state).find(({ dock, owner }) => owner === target.faction && distance(dock, target.position) < 0.01);
      const blockade = state.blockades.find(({ fleetId }) => fleetId === target.id);
      return enterRealmNavalBattle(state, fleet, target, port?.id ?? blockade?.portId);
    }
    case 'blockade': {
      if (action.policy !== undefined && !portBlockadePolicies.includes(action.policy)) return 'Choose a blockade policy.';
      const problem = realmPortBlockadeProblem(state, action.portId, action.fleetId);
      if (problem) return problem;
      const fleet = ownedFleet(state, action.fleetId);
      const port = realmPorts(state).find(({ id }) => id === action.portId);
      if (!fleet || !port) return 'Select a fleet and port you control.';
      const free = state.freeBlockade?.fleetId === fleet.id && state.freeBlockade.portId === port.id;
      if (free) delete state.freeBlockade;
      fleet.movement = 0;
      const blockade = { fleetId: fleet.id, portId: port.id, ...(action.policy && action.policy !== 'closed' ? { policy: action.policy } : {}) };
      state.blockades.push(blockade);
      noteRealmBlockade(state, blockade, nextRealmId(state, 'blockade'));
      return;
    }
    case 'port-blockade-policy': return setRealmPortBlockadePolicy(state, action.portId, action.groupId, action.policy);
    case 'relieve-port': return relieveRealmPort(state, action.portId, action.groupId, action.blockaderId);
    case 'lift-blockade': {
      if (!ownedFleet(state, action.fleetId)) return 'This fleet belongs to another realm.';
      state.blockades = state.blockades.filter(({ fleetId }) => fleetId !== action.fleetId);
      return;
    }
    case 'recruit-ship': return beginRealmTraining(state, action.cityId, { type: 'ship', kind: action.kind }, action.queue);
    case 'repair-ship': return repairShip(state, action);
    case 'transfer-ships': return transferShips(state, action);
    case 'learn-skill': {
      const group = state.heroes.heroes.find(({ id }) => id === action.heroId)?.groupId;
      if (!group || !(ownedArmy(state, group) || ownedFleet(state, group))) return 'The commander is currently unavailable.';
      return learnSkill(state.heroes, action.heroId, action.branch, { actingFaction: state.turn, freePhase: true }) ? undefined : 'This skill is unavailable.';
    }
    case 'appoint': return appointCommander(state, action.groupId, action.heroId);
  }
}

export function trainingInterruptedBy(state: RealmState, action: RealmAction) {
  if (action.type !== 'march' && action.type !== 'march-unit' && action.type !== 'embark' && action.type !== 'transfer') return [];
  const army = ownedArmy(state, action.armyId);
  if (!army?.cityId) return [];
  const ids = new Set(action.type === 'march-unit' ? [action.unitId] : action.type === 'transfer' ? action.unitIds : army.units.map(({ id }) => id));
  return realmCityTraining(state, army.cityId).orders.filter(({ request, paid }) =>
    paid && request.type === 'retrain' && ids.has(request.unitId)).map((order) => ({ cityId: army.cityId!, order }));
}

export function actRealm(state: RealmState, action: RealmAction): { state: RealmState; error?: string } {
  const next = JSON.parse(JSON.stringify(state)) as RealmState;
  if (action.type === 'recruit' && action.destinationArmyId !== undefined) {
    const problem = dispatchOrderError(state, action.destinationArmyId, action.cityId, action.kind);
    if (problem) return { state, error: problem };
  }
  for (const { cityId, order } of trainingInterruptedBy(state, action)) {
    if (!action.cancelTrainingIds?.includes(order.id)) return { state, error: 'Confirm the retraining cancellation first.' };
    const refusal = cancelRealmTraining(next, cityId, order.id);
    if (refusal) return { state, error: refusal };
  }
  const error = perform(next, action);
  if (error) return { state, error };
  // The victor holds the city during the occupation decision, but trade,
  // passage and the previous ruler's claims are settled by that decision.
  if (next.occupation?.secured) {
    if (action.type !== 'dismiss-report') refreshRealmSight(next);
    return { state: next };
  }
  for (const contract of closeInvalidRealmTradeContracts(next)) {
    noteRealm(next, 'naval', `Contract ended · ${realmTradeContractText(contract)}`, contract.faction, [contract.faction, contract.partnerId]);
  }
  if (action.type === 'march' || action.type === 'march-unit' || action.type === 'embark'
      || action.type === 'siege' || action.type === 'assault' || action.type === 'engage') {
    const army = next.armies.find(({ id }) => id === action.armyId);
    const split = action.type === 'march-unit' && (state.armies.find(({ id }) => id === action.armyId)?.units.length ?? 0) > 1;
    if (army && !split) {
      delete army.dispatch;
      if (action.type !== 'engage') clearRealmLandPortBlockade(army);
    }
    if (army && action.type !== 'march' && action.type !== 'march-unit') delete army.marchOrder;
  }
  if (action.type === 'transfer') {
    const army = next.armies.find(({ id }) => id === action.armyId);
    if (army) delete army.marchOrder;
  }
  if (action.type === 'blockade' || action.type === 'engage-fleet' || action.type === 'transfer-ships') {
    const fleet = next.fleets.find(({ id }) => id === action.fleetId);
    if (fleet) delete fleet.marchOrder;
  }
  if (action.type === 'intercept-trade-route') {
    const group = [...next.armies, ...next.fleets].find(({ id }) => id === action.groupId);
    if (group) delete group.marchOrder;
  }
  reconcileFieldPromotions(next);
  reconcileRealmMarchPermissions(next);
  reconcileRealmPassages(next, state);
  for (let war = settleBotPassages(next); war; war = settleBotPassages(next)) {
    finishWarDeclaration(next, war, 'ultimatum');
    resolveBotsInCouncil(next);
    reconcileRealmPassages(next);
  }
  reconcileRealmUprisings(next);
  synchronizeRealmCargo(next);
  synchronizeRealmAgentAttachments(next);
  reconcileRealmLandPortBlockades(next);
  reconcileRealmTradeInterceptions(next);
  reconcileRealmProvinceEvents(next);
  refreshRealmTraining(next);
  refreshRealmConstruction(next);
  for (const group of [...next.armies, ...next.fleets]) {
    const pathEnd = group.marchPath?.at(-1);
    if (pathEnd && distance(pathEnd, group.position) > 0.000001) delete group.marchPath;
    if (group.marchOrder && distance(group.marchOrder.route.points[0], group.position) > 0.000001) delete group.marchOrder;
  }
  if (action.type !== 'dismiss-report') refreshRealmSight(next);
  if (next.diplomacy.sequence !== state.diplomacy.sequence || next.round !== state.round
    || action.type === 'agent-mission' && action.mission === 'network') observeRealmDiplomaticLeads(next, state.diplomacy.sequence);
  return { state: next };
}

export function advanceRealmBot(state: RealmState): RealmState {
  if (state.turn === state.player || state.pending || state.occupation || realmPassageDecision(state) || realmDiplomacyActor(state)
    || state.phase === 'finished' || state.report) return state;
  let operation: NonNullable<RealmState['botLandOperations']>[number] | null | undefined;
  const action = chooseRealmBotAction(state, next => { operation = next; });
  const result = actRealm(state, action);
  if (result.error) {
    if (state.phase === 'deficit') return state;
    return actRealm(state, { type: 'end-turn' }).state;
  }
  if (operation === null && result.state.botLandOperations) delete result.state.botLandOperations[state.turn];
  else if (operation) (result.state.botLandOperations ??= {})[state.turn] = operation;
  if (action.type !== 'end-turn') {
    const next = result.state;
    next.botActions++;
    const group = 'agentId' in action ? action.agentId : 'armyId' in action ? action.armyId
      : 'fleetId' in action ? action.fleetId : action.type === 'recruit-agent' ? 'agent-hire' : undefined;
    if (group) next.botGroups[group] = (next.botGroups[group] ?? 0) + 1;
  }
  return result.state;
}

export function runRealmBots(state: RealmState): RealmState {
  let next = state;
  for (let i = 0; i < 100; i++) {
    const more = advanceRealmBot(next);
    if (more === next) break;
    next = more;
  }
  return next;
}
