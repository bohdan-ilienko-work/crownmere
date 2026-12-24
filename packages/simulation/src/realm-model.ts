import type { BattleWindow, LandRoute, Point, Province } from './atlas';
import type { BattleSide, BattleSpec, BattleState, LandUnitKind } from './battle';
import type { BattleReportRecord } from './battle-report-record';
import { canEnterLand, diplomaticStatus } from './diplomacy';
import type { Agreement, DiplomacyState, PeaceTreaty } from './diplomacy';
import type { HeroBranch, HeroRoster } from './heroes';
import type { Blockade, Fleet, NavalBattleResult, NavalEncounter, ShipKind, TradeVoyage } from './naval';
import type { CityDevelopment, CityProjectRequest, ProvinceCommodity, ProvinceStock } from './realm-development';
import type { UnitRank } from './unit-experience';

export type RealmDifficulty = 'calm' | 'current' | 'flood';

export interface RealmConfig {
  player: number;
  opponents?: number[];
  opponentCount?: number;
  difficulty?: RealmDifficulty;
  tutorial?: boolean;
  campaignStart?: import('./realm-start').RealmStartOptions;
}

export interface RealmUnit {
  id: string;
  kind: LandUnitKind;
  strength: number;
  battles?: number;
}

export type RealmAgentKind = 'ninja' | 'monk' | 'lawyer';
export type RealmAgentSkill = 'operations' | 'evasion' | 'mobility';
export type RealmAgentCounterMission = 'eliminate-agent' | 'arrest' | 'convert-agent';
export type RealmAgentDiplomaticMission = 'interrogate-diplomat' | 'bribe-diplomat' | 'persuade-diplomat';
export type RealmAgentMission = RealmAgentCounterMission | RealmAgentDiplomaticMission
  | 'scout' | 'network' | 'influence' | 'protect' | 'bribe-city' | 'bribe-army' | 'sabotage-army';

export interface RealmAgent {
  id: string;
  faction: number;
  kind: RealmAgentKind;
  position: Point;
  movement: number;
  experience: number;
  skills?: Partial<Record<RealmAgentSkill, number>>;
  armyId?: string;
  missionTurn?: number;
  detainedBy?: number;
  releaseTurn?: number;
  exposedTo?: Record<number, number>;
  transit?: { fromPortId: string; toPortId: string; route: Point[]; remainingTurns: number };
}

export interface RealmAgentNetwork {
  agentId: string;
  faction: number;
  cityId: string;
  kind: 'scout' | 'network';
  throughRound: number;
}

export type RealmAgentAction =
  | { type: 'recruit-agent'; cityId: string; kind: RealmAgentKind }
  | { type: 'agent-march'; agentId: string; target: Point }
  | { type: 'agent-mission'; agentId: string; mission: RealmAgentMission; targetId: string }
  | { type: 'learn-agent-skill'; agentId: string; skill: RealmAgentSkill }
  | { type: 'attach-agent'; agentId: string; armyId: string }
  | { type: 'detach-agent'; agentId: string }
  | { type: 'agent-voyage'; agentId: string; fromPortId: string; toPortId: string };

export interface RealmArmy {
  id: string;
  faction: number;
  held?: true;
  embarkedOn?: string;
  position: Point;
  dispatch?: { cityId?: string; destinationArmyId: string; departureTurn: number; replacementCommander?: string; route?: LandRoute };
  lastApproach?: Point;
  marchPath?: Point[];
  marchOrder?: RealmMarchOrder;
  movement: number;
  retreated: boolean;
  commanderId: string;
  cityId: string | null;
  siegeCityId: string | null;
  portBlockadeId?: string;
  portBlockadePolicy?: import('./realm-port-blockades').PortBlockadePolicy;
  units: RealmUnit[];
  loyalty?: number;
  agentInfluenceRound?: number;
  agentSabotageTurn?: number;
}

export interface RealmMarchOrder {
  target: Point;
  route: LandRoute;
  reason?: string;
  dockId?: string;
}

export function realmArmyOnLand(army: RealmArmy): boolean {
  return !army.held && !army.embarkedOn;
}

export function allowsRealmDock(state: Pick<RealmState, 'diplomacy'>, faction: number, owner: number | null): boolean {
  return owner !== null && (owner === faction || (diplomaticStatus(state.diplomacy, faction, owner) === 'peace' && canEnterLand(state.diplomacy, faction, owner)));
}

export interface RealmCity {
  id: string;
  capitalSeat?: true;
  historicalOwners?: number[];
  uprisingCooldownThrough?: number;
  conqueredRound?: number;
  plunderedRound?: number;
  owner: number | null;
  gate: number;
  flankGateDamage?: Record<string, number>;
  fortificationDamage?: Record<string, number>;
  garrison: RealmUnit[];
  armyId: string | null;
  siegeArmyId: string | null;
  servicesTurn: number;
  recruitUsed: boolean;
  refillUsed: boolean;
  shipRefillUsed: boolean;
  servicesBlocked: boolean;
  marineBlocked: boolean;
  development?: CityDevelopment;
  training?: RealmTrainingOrder[];
  structuralDamage?: import('./realm-tax').RealmStructuralDamage;
  loyalty?: number;
  taxOverride?: { owner: number; rate: import('./realm-tax').RealmTaxRate };
  unrest?: number;
  agentInfluenceRound?: number;
  agentProtectedThrough?: number;
  agentRecruitTurn?: number;
}

export type CityTrainingRequest = { type: 'recruit'; kind: LandUnitKind; destinationArmyId?: string } | { type: 'retrain'; kind: LandUnitKind; unitId: string }
  | { type: 'ship'; kind: ShipKind };

export interface RealmTrainingPayment {
  gold: number;
  reserves: number;
  materials?: Partial<ProvinceStock>;
}

export interface RealmTrainingOrder {
  id: string;
  faction: number;
  request: CityTrainingRequest;
  turns: number;
  remainingTurns: number;
  paid?: RealmTrainingPayment;
  lastProgressTurn?: number;
}

export interface RealmLedger {
  gold: number;
  reserves: number;
  taxGold?: number;
  taxDelta?: number;
  portIncome: number;
  treatyIncome: number;
  landUpkeep: number;
  fleetUpkeep: number;
  net: number;
  levelIncome?: number;
  production?: ProvinceStock;
  foodUse?: number;
  foodShortage?: number;
  tributePaid?: number;
  foodTributePaid?: number;
  materialTributePaid?: Partial<ProvinceStock>;
  tradeTributePaid?: number;
  tradeLevyPaid?: number;
  supportGold?: number;
  supportReserves?: number;
  voyages?: TradeVoyage[];
  round?: number;
}

export interface RealmFaction {
  id: number;
  uprising?: import('./realm-rebellion').RealmUprising;
  gold: number;
  reserves: number;
  streak: number;
  streakSince: number | null;
  eliminated: boolean;
  turns: number;
  ledger: RealmLedger | null;
  stock?: ProvinceStock;
  taxPolicy?: import('./realm-tax').RealmTaxRate;
}

export interface RealmSighting {
  id: string;
  kind: 'army' | 'fleet' | 'garrison';
  owner: number | null;
  position: Point;
  strength: number;
  round: number;
  visible: boolean;
}

export type RealmCaptureCause = 'assault' | 'unopposed' | 'surrender' | 'bribery' | 'restoration';

export interface RealmLogEntry {
  sequence: number;
  round: number;
  faction: number | null;
  type: 'turn' | 'income' | 'march' | 'recruit' | 'refill' | 'disband' | 'battle' | 'siege' | 'capture' | 'elimination' | 'streak' | 'victory' | 'diplomacy' | 'naval' | 'construction' | 'event' | 'promotion';
  text: string;
  visibleTo?: number[];
  details?: string;
  provinceId?: string;
  eventKind?: string;
  capture?: { from: number | null; to: number; cause?: RealmCaptureCause; actor?: number };
  battleReport?: RealmChronicleBattleReport;
}

export interface RealmLandEncounter {
  kind: 'land';
  phase: 'choice' | 'manual' | 'auto';
  mode: 'field' | 'assault' | 'sortie';
  id: string;
  attackerId: string;
  defenderId: string | null;
  attackerFaction: number;
  defenderFaction: number | null;
  cityId?: string;
  reliefPortId?: string;
  point: Point;
  field: BattleWindow;
  battle: BattleSpec;
  /** The player's armies may assist a battle led by two other factions. */
  playerReliefSide?: BattleSide;
  attackerPosition: Point;
  defenderPosition: Point;
  canRetreat: Point[];
}

export type RealmNavalEncounter = NavalEncounter & {
  id: string;
  kind: 'naval';
  phase: 'choice' | 'manual' | 'auto';
  attackerFaction: number;
  defenderFaction: number;
  canRetreat: Point[];
  reliefPortId?: string;
};

export interface RealmBattleReport {
  id: string;
  kind: 'land' | 'naval';
  winner: number | null;
  reason: string;
  ticks: number;
  remaining: Record<string, number>;
  cityId?: string;
  promotions?: {
    unitId: string;
    faction: number | null;
    kind: LandUnitKind;
    battles: number;
    previousRank: UnitRank;
    rank: UnitRank;
    garrison?: true;
  }[];
}

export interface RealmChronicleBattleReport extends BattleReportRecord {
  kind: 'land' | 'naval';
  id: string;
  attacker: number;
  defender: number | null;
  point?: Point;
  cityId?: string;
  reliefPortId?: string;
  playerReliefSide?: BattleSide;
  rulerFallen?: true;
}

export const BOT_NAVAL_RETRY_TURNS = 3;

interface TimeoutFleetSnapshot extends Pick<Fleet, 'id' | 'position'> {
  contact: Point;
  ships: Pick<Fleet['ships'][number], 'id' | 'condition'>[];
}

export interface RealmNavalTimeout {
  attacker: TimeoutFleetSnapshot;
  defender: TimeoutFleetSnapshot;
  attackerFaction: number;
  attackerTurn: number;
}

export interface RealmPassage {
  id: string;
  fleet?: true;
  armyId: string;
  visitor: number;
  owner: number;
  stage: 'notice' | 'visitor' | 'owner' | 'ultimatum' | 'refused' | 'standing' | 'withdrawing';
  provinceId?: string;
  exit?: LandRoute;
}

export interface RealmState {
  /** Kept separate from authored holdings so two campaigns need not repeat their events. */
  eventSeed?: number;
  weatherExtrasFromRound?: number;
  passages?: RealmPassage[];
  format: 1;
  mapVersion: string;
  player: number;
  difficulty: RealmDifficulty;
  tutorial: boolean;
  campaignStart?: import('./realm-start').RealmStartRecord;
  round: number;
  opener: number;
  turn: number;
  queue: number[];
  turnSerial: number;
  phase: 'orders' | 'deficit' | 'interruption' | 'finished';
  firstOrder: boolean;
  factions: RealmFaction[];
  cities: RealmCity[];
  armies: RealmArmy[];
  fleets: Fleet[];
  blockades: Blockade[];
  freeBlockade?: Blockade;
  diplomacy: DiplomacyState;
  tradeContracts?: import('./realm-commerce').RealmTradeContract[];
  tradeInterceptions?: import('./realm-trade-routes').RealmTradeInterception[];
  tradeSettlements?: Record<number, number>;
  eventsPending?: import('./realm-events').RealmProvinceEventOffer[];
  provinceEffects?: import('./realm-events').RealmProvinceEventEffect[];
  provinceEventMemory?: Record<number, import('./realm-events').RealmProvinceEventMemory>;
  heroes: HeroRoster;
  dynasties?: import('./realm-dynasty').RealmDynasty[];
  agents?: RealmAgent[];
  agentNetworks?: RealmAgentNetwork[];
  diplomaticIntel?: import('./realm-diplomatic-intel').RealmDiplomaticIntelligence;
  pending: RealmLandEncounter | RealmNavalEncounter | null;
  occupation?: import('./realm-occupation').RealmOccupation;
  report: RealmBattleReport | null;
  navalTimeouts?: RealmNavalTimeout[];
  winner: number | null;
  seen: Record<number, RealmSighting[]>;
  cityIntel?: Record<number, Record<string, import('./realm-intel').RealmCityObservation>>;
  log: RealmLogEntry[];
  lastNominationTurn?: Record<number, number>;
  fieldPromotions?: import('./realm-distinction').FieldPromotion[];
  applied: string[];
  serial: number;
  botActions: number;
  botGroups: Record<string, number>;
  botLandOperations?: Record<number, import('./realm-ai-operations').RealmLandOperation>;
  landAidPledges?: import('./realm-ai-operations').RealmLandAidPledge[];
}

export type RealmAction = (RealmAgentAction
  | { type: 'set-tax-policy'; rate: import('./realm-tax').RealmTaxRate; resetCityOverrides?: boolean }
  | { type: 'set-city-tax'; cityId: string; rate: import('./realm-tax').RealmTaxRate | null }
  | { type: 'resolve-occupation'; id: string; choice: 'annex' | 'plunder' | 'vassalize' | 'restore'; subject?: number }
  | { type: 'restore-vassal'; cityId: string; subject: number }
  | { type: 'answer-field-promotion'; id: string; choice: 'accept' | 'decline' }
  | { type: 'end-turn' }
  | { type: 'answer-passage'; id: string; choice: 'acknowledge' | 'withdraw' | 'ignore' | 'ultimatum' | 'refuse' | 'tolerate' | 'war' }
  | { type: 'stop-dispatch'; armyId: string }
  | { type: 'cancel-march'; groupId: string }
  | { type: 'march'; armyId: string; target: Point }
  | { type: 'march-unit'; armyId: string; unitId: string; target: Point }
  | { type: 'engage'; armyId: string; targetId: string }
  | { type: 'assault' | 'siege'; armyId: string; cityId: string }
  | { type: 'sortie'; cityId: string }
  | { type: 'raid-irrigation'; armyId: string; cityId: string }
  | { type: 'lift-siege'; armyId: string }
  | { type: 'recruit'; cityId: string; kind: LandUnitKind; queue?: boolean; destinationArmyId?: string }
  | { type: 'retrain'; cityId: string; kind: LandUnitKind; unitId: string; queue?: boolean }
  | { type: 'cancel-training'; cityId: string; orderId: string }
  | { type: 'build-city'; cityId: string; project: CityProjectRequest; queue?: boolean }
  | { type: 'cancel-construction'; cityId: string; orderId: string }
  | { type: 'trade-commodity'; cityId: string; partnerId: number; commodity: ProvinceCommodity; direction: 'buy' | 'sell' }
  | ({ type: 'sign-trade-contract'; deliveries: import('./realm-commerce').RealmTradeContractTerm; partnerPortId?: string }
    & import('./realm-commerce').CommodityOrder)
  | { type: 'cancel-trade-contract'; contractId: string }
  | { type: 'intercept-trade-route'; routeId: string; groupId: string; method: import('./realm-trade-routes').RealmTradeInterceptionMethod }
  | { type: 'lift-trade-interception'; routeId: string }
  | { type: 'set-vassal-trade-levy'; target: number; percent: import('./realm-trade-routes').RealmVassalTradeRate }
  | { type: 'answer-province-event'; eventId: string; choice: 'accept' | 'decline' }
  | { type: 'refill'; cityId: string; unitId: string }
  | { type: 'disband'; unitIds: string[] }
  | { type: 'transfer'; armyId: string; unitIds: string[]; targetArmyId?: string; target?: Point; replacementCommander?: string }
  | { type: 'reconsider-assault'; choice: 'withdraw' | 'siege' }
  | { type: 'answer-battle'; choice: 'manual' | 'auto' | 'retreat' | 'decline-relief'; target?: Point }
  | { type: 'apply-land-battle'; battle: BattleState }
  | { type: 'apply-naval-battle'; result: NavalBattleResult; stayAtPort?: boolean }
  | { type: 'dismiss-report' }
  | { type: 'fleet-march'; fleetId: string; target: Point }
  | { type: 'embark'; armyId: string; fleetId: string; portId: string; destinationPortId?: string }
  | { type: 'disembark'; armyId: string; fleetId: string; portId: string }
  | { type: 'transfer-cargo'; armyId: string; fromFleetId: string; toFleetId: string }
  | { type: 'engage-fleet'; fleetId: string; targetId: string }
  | { type: 'blockade'; fleetId: string; portId: string; policy?: import('./realm-port-blockades').PortBlockadePolicy }
  | { type: 'blockade-land'; armyId: string; portId: string; policy?: import('./realm-port-blockades').PortBlockadePolicy }
  | { type: 'lift-land-blockade'; armyId: string }
  | { type: 'port-blockade-policy'; portId: string; groupId: string; policy: import('./realm-port-blockades').PortBlockadePolicy }
  | { type: 'relieve-port'; portId: string; groupId: string; blockaderId: string }
  | { type: 'lift-blockade'; fleetId: string }
  | { type: 'recruit-ship'; cityId: string; kind: ShipKind; queue?: boolean }
  | { type: 'repair-ship'; cityId: string; shipId: string }
  | { type: 'transfer-ships'; fleetId: string; shipIds: string[]; targetFleetId?: string; target?: Point; replacementCommander?: string }
  | { type: 'offer'; target: number; treaty: Agreement }
  | { type: 'answer-offer'; id: string; accept: boolean }
  | { type: 'propose-vassalage'; target: number; as: 'suzerain' | 'vassal' }
  | { type: 'answer-vassalage'; id: string; accept: boolean }
  | { type: 'release-vassal'; target: number }
  | { type: 'independence'; target: number; confirmBreach?: boolean }
  | { type: 'acknowledge-campaign-start' }
  | { type: 'negotiate'; target: number; terms: import('./realm-negotiation').RealmNegotiationTerms; intent?: import('./diplomacy').NegotiationIntent }
  | { type: 'answer-negotiation'; id: string; response: import('./realm-negotiation').NegotiationResponse }
  | { type: 'war'; target: number; confirmBreach?: boolean }
  | { type: 'answer-call'; id: string; accept: boolean; confirmBreach?: boolean }
  | { type: 'terminate-treaty'; target: number; treaty: PeaceTreaty }
  | { type: 'learn-skill'; heroId: string; branch: HeroBranch }
  | { type: 'appoint'; groupId: string; heroId: string }) & { cancelTrainingIds?: string[] };

export interface RealmMarchPlan {
  target: Point;
  route: LandRoute;
  stop: Point;
  movement: number;
  contact: { kind: 'army' | 'city'; id: string } | null;
  explanation?: string;
}

export interface RealmUnitMarchPlan extends RealmMarchPlan {
  journey: RealmMarchOrder;
  detaches: boolean;
  parentMovement: number | null;
}

export function realmCityKind(city: Pick<RealmCity, 'capitalSeat'>, siteType: Province['type']): Province['type'] {
  return city.capitalSeat ? 'capital' : siteType;
}

export const realmCityYield: Record<Province['type'], readonly [number, number]> = {
  capital: [55, 8], settlement: [25, 16], marketTown: [55, 4], hamlet: [15, 22],
};

export const realmRecruitOptions: Record<LandUnitKind, {
  gold: number; reserves: number; upkeep: number; materials?: Partial<ProvinceStock>;
}> = {
  M: { gold: 35, reserves: 8, upkeep: 2, materials: { food: 2, timber: 1 } },
  L: { gold: 55, reserves: 12, upkeep: 4 }, P: { gold: 65, reserves: 12, upkeep: 5 },
  H: { gold: 95, reserves: 16, upkeep: 8 }, B: { gold: 75, reserves: 12, upkeep: 6 },
  R: { gold: 105, reserves: 15, upkeep: 9 }, S: { gold: 110, reserves: 18, upkeep: 10 },
  RS: { gold: 105, reserves: 15, upkeep: 9 }, RW: { gold: 115, reserves: 16, upkeep: 10 },
  RB: { gold: 125, reserves: 17, upkeep: 10 }, ENG: { gold: 90, reserves: 14, upkeep: 7 },
  RAM: { gold: 110, reserves: 18, upkeep: 10 }, BAL: { gold: 155, reserves: 22, upkeep: 12 },
  CAT: { gold: 185, reserves: 24, upkeep: 13, materials: { timber: 10, iron: 4 } },
  TREB: { gold: 280, reserves: 32, upkeep: 18, materials: { timber: 16, iron: 7 } },
};

const coreRecruits = ['L', 'P', 'H', 'B'] as const;
const campaignRecruits = ['M', ...coreRecruits, 'R', 'RS', 'RW', 'RB', 'ENG', 'S', 'RAM', 'BAL', 'CAT', 'TREB'] as const;
const tutorialRecruits = ['M', ...coreRecruits, 'R', 'S'] as const;

export function realmRecruitKinds(tutorial = false): readonly LandUnitKind[] {
  return tutorial ? tutorialRecruits : campaignRecruits;
}
