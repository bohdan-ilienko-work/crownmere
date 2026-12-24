import { landCost } from './atlas';
import type { Point } from './atlas';
import {
  answerAllianceCall, declareIndependence, declareWar, notifyTreatyTermination, offerAgreement,
  proposeVassalage, releaseVassalage, respondToAgreement, respondVassalage,
} from './diplomacy';
import { learnSkill } from './heroes';
import { navalContact } from './naval';
import { applyRealmAgentAction, synchronizeRealmAgentAttachments } from './realm-agents';
import { chooseRealmBotAction } from './realm-ai';
import {
  answerRealmBattle, applyRealmLandResult, beginRealmSortie, enterRealmLandBattle, enterRealmNavalBattle,
  finishRealmNavalResult,
} from './realm-combat';
import {
  cancelRealmTradeContract, closeInvalidRealmTradeContracts, commodityOrderText, realmTradeContractText,
  signRealmTradeContract, tradeProvinceCommodity,
} from './realm-commerce';
import { cancelRealmConstruction, refreshRealmConstruction, submitRealmConstruction } from './realm-construction';
import {
  announceAlliance, announceTermination, councilFactionName, finishPeace, finishWarDeclaration,
  noteNegotiation, noteVassalageResponse, realmDiplomacyActor, resolveBotsInCouncil,
} from './realm-council-actions';
import { observeRealmDiplomaticLeads } from './realm-diplomatic-intel';
import { dispatchOrderError } from './realm-dispatch';
import { answerFieldPromotion, reconcileFieldPromotions } from './realm-distinction';
import { answerRealmProvinceEvent, realmProvinceEventChoices, reconcileRealmProvinceEvents } from './realm-events';
import {
  appointCommander, disband, ownedArmy, ownedFleet, repairShip, replenishLand, transferLand, transferShips,
} from './realm-formation-orders';
import { atWar, CONTACT_RANGE, directLegal, distance, province, refreshRealmSight } from './realm-land';
import { armyCanFight, marchLand, marchUnit, reconsiderAssault, siegeOrAssault } from './realm-land-orders';
import { realmArmyOnLand } from './realm-model';
import type { RealmAction, RealmConfig, RealmState } from './realm-model';
import { reconcileRealmMarchPermissions, startRealmFleetMarch } from './realm-movement';
import { proposeRealmNegotiation, respondRealmNegotiation } from './realm-negotiation';
import { resolveRealmOccupation, restoreRealmVassal } from './realm-occupation';
import {
  answerRealmPassage, realmPassageDecision, realmPassageLocked, reconcileRealmPassages, settleBotPassages,
} from './realm-passage';
import {
  blockadeRealmPortByLand, liftRealmLandPortBlockade, raidRealmIrrigation, realmPortBlockadeProblem,
  relieveRealmPort,
} from './realm-port-actions';
import {
  clearRealmLandPortBlockade, portBlockadePolicies, reconcileRealmLandPortBlockades,
  setRealmPortBlockadePolicy,
} from './realm-port-blockades';
import { reconcileRealmUprisings } from './realm-rebellion';
import { setRealmCityTax, setRealmTaxPolicy } from './realm-tax';
import {
  interceptRealmTradeRoute, reconcileRealmTradeInterceptions, releaseRealmTradeInterception,
  setRealmVassalTradeLevy,
} from './realm-trade-routes';
import { beginRealmTraining, cancelRealmTraining, realmCityTraining, refreshRealmTraining } from './realm-training';
import {
  beginRealmEmbark, finishRealmDisembark, planRealmSeaPassage, synchronizeRealmCargo, transferRealmCargo,
} from './realm-transport';
import {
  advanceRealmTurn, clearRealmSiege, evictRealmGuests, initializeRealm, nextRealmId, noteRealm,
  noteRealmBlockade, noteRealmProvinceEvent, realmPorts,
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
export { realmDiplomacyActor } from './realm-council-actions';
export { planRealmUnitMarch, realmAssaultProblem } from './realm-land-orders';

export const createRealm = (config: RealmConfig) => initializeRealm(config);

export function planRealmFleet(state: RealmState, fleetId: string, target: Point, visibleOnly = true) {
  const fleet = ownedFleet(state, fleetId);
  return fleet ? planRealmSeaPassage(state, fleet, target, visibleOnly) : null;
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
