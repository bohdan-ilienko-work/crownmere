import type { BattleWindow, LandRoute, Point, Province } from './atlas';
import type { BattleSide, BattleSpec, BattleState, LandUnitKind } from './battle';
import { canEnterLand, diplomaticStatus } from './diplomacy';
import type { Agreement, DiplomacyState, PeaceTreaty } from './diplomacy';
import type { HeroBranch, HeroRoster } from './heroes';
import type { Blockade, Fleet, NavalBattleResult, NavalEncounter, ShipKind, TradeVoyage } from './naval';
import type { CityDevelopment, CityProjectRequest, ProvinceCommodity, ProvinceStock } from './realm-development';

export type RealmDifficulty = 'calm' | 'current' | 'flood';

export interface RealmConfig {
  player: number;
  opponents?: number[];
  opponentCount?: number;
  difficulty?: RealmDifficulty;
  tutorial?: boolean;
}

export interface RealmUnit {
  id: string;
  kind: LandUnitKind;
  strength: number;
}

export type RealmAgentKind = 'ninja' | 'monk' | 'lawyer';
export type RealmAgentMission = 'scout' | 'network' | 'influence' | 'protect' | 'arrest' | 'bribe-city' | 'bribe-army' | 'sabotage-army';

export interface RealmAgent {
  id: string;
  faction: number;
  kind: RealmAgentKind;
  position: Point;
  movement: number;
  experience: number;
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
  | { type: 'attach-agent'; agentId: string; armyId: string }
  | { type: 'detach-agent'; agentId: string }
  | { type: 'agent-voyage'; agentId: string; fromPortId: string; toPortId: string };

export interface RealmArmy {
  id: string;
  faction: number;
  held?: true;
  embarkedOn?: string;
  position: Point;
  lastApproach?: Point;
  marchPath?: Point[];
  movement: number;
  retreated: boolean;
  commanderId: string;
  cityId: string | null;
  siegeCityId: string | null;
  units: RealmUnit[];
  loyalty?: number;
  agentInfluenceRound?: number;
  agentSabotageTurn?: number;
}

export function realmArmyOnLand(army: RealmArmy): boolean {
  return !army.held && !army.embarkedOn;
}

export function allowsRealmDock(state: Pick<RealmState, 'diplomacy'>, faction: number, owner: number | null): boolean {
  return owner !== null && (owner === faction || (diplomaticStatus(state.diplomacy, faction, owner) === 'peace' && canEnterLand(state.diplomacy, faction, owner)));
}

export interface RealmCity {
  id: string;
  owner: number | null;
  gate: number;
  flankGateDamage?: Record<string, number>;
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
  loyalty?: number;
  agentInfluenceRound?: number;
  agentProtectedThrough?: number;
  agentRecruitTurn?: number;
}

export interface RealmLedger {
  gold: number;
  reserves: number;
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
  supportGold?: number;
  supportReserves?: number;
  voyages?: TradeVoyage[];
  round?: number;
}

export interface RealmFaction {
  id: number;
  gold: number;
  reserves: number;
  streak: number;
  streakSince: number | null;
  eliminated: boolean;
  turns: number;
  ledger: RealmLedger | null;
  stock?: ProvinceStock;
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

export interface RealmLogEntry {
  sequence: number;
  round: number;
  faction: number | null;
  type: 'turn' | 'income' | 'march' | 'recruit' | 'refill' | 'disband' | 'battle' | 'siege' | 'capture' | 'elimination' | 'streak' | 'victory' | 'diplomacy' | 'naval' | 'construction';
  text: string;
  visibleTo?: number[];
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
};

export interface RealmBattleReport {
  id: string;
  kind: 'land' | 'naval';
  winner: number | null;
  reason: string;
  ticks: number;
  remaining: Record<string, number>;
  cityId?: string;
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

export interface RealmState {
  format: 1;
  mapVersion: string;
  player: number;
  difficulty: RealmDifficulty;
  tutorial: boolean;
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
  heroes: HeroRoster;
  dynasties?: import('./realm-dynasty').RealmDynasty[];
  agents?: RealmAgent[];
  agentNetworks?: RealmAgentNetwork[];
  pending: RealmLandEncounter | RealmNavalEncounter | null;
  report: RealmBattleReport | null;
  navalTimeouts?: RealmNavalTimeout[];
  winner: number | null;
  seen: Record<number, RealmSighting[]>;
  cityIntel?: Record<number, Record<string, import('./realm-intel').RealmCityObservation>>;
  log: RealmLogEntry[];
  applied: string[];
  serial: number;
  botActions: number;
  botGroups: Record<string, number>;
}

export type RealmAction = RealmAgentAction
  | { type: 'end-turn' }
  | { type: 'march'; armyId: string; target: Point }
  | { type: 'march-unit'; armyId: string; unitId: string; target: Point }
  | { type: 'engage'; armyId: string; targetId: string }
  | { type: 'assault' | 'siege'; armyId: string; cityId: string }
  | { type: 'sortie'; cityId: string }
  | { type: 'lift-siege'; armyId: string }
  | { type: 'recruit'; cityId: string; kind: LandUnitKind }
  | { type: 'build-city'; cityId: string; project: CityProjectRequest }
  | { type: 'trade-commodity'; cityId: string; partnerId: number; commodity: ProvinceCommodity; direction: 'buy' | 'sell' }
  | { type: 'refill'; cityId: string; unitId: string }
  | { type: 'disband'; unitIds: string[] }
  | { type: 'transfer'; armyId: string; unitIds: string[]; targetArmyId?: string; target?: Point; replacementCommander?: string }
  | { type: 'answer-battle'; choice: 'manual' | 'auto' | 'retreat' | 'decline-relief'; target?: Point }
  | { type: 'apply-land-battle'; battle: BattleState }
  | { type: 'apply-naval-battle'; result: NavalBattleResult; stayAtPort?: boolean }
  | { type: 'dismiss-report' }
  | { type: 'fleet-march'; fleetId: string; target: Point }
  | { type: 'embark'; armyId: string; fleetId: string; portId: string; destinationPortId?: string }
  | { type: 'disembark'; armyId: string; fleetId: string; portId: string }
  | { type: 'transfer-cargo'; armyId: string; fromFleetId: string; toFleetId: string }
  | { type: 'engage-fleet'; fleetId: string; targetId: string }
  | { type: 'blockade'; fleetId: string; portId: string }
  | { type: 'lift-blockade'; fleetId: string }
  | { type: 'recruit-ship'; cityId: string; kind: ShipKind }
  | { type: 'repair-ship'; cityId: string; shipId: string }
  | { type: 'transfer-ships'; fleetId: string; shipIds: string[]; targetFleetId?: string; target?: Point; replacementCommander?: string }
  | { type: 'offer'; target: number; treaty: Agreement }
  | { type: 'answer-offer'; id: string; accept: boolean }
  | { type: 'negotiate'; target: number; terms: import('./realm-negotiation').RealmNegotiationTerms; intent?: import('./diplomacy').NegotiationIntent }
  | { type: 'answer-negotiation'; id: string; response: import('./realm-negotiation').NegotiationResponse }
  | { type: 'war'; target: number; confirmBreach?: boolean }
  | { type: 'answer-call'; id: string; accept: boolean; confirmBreach?: boolean }
  | { type: 'terminate-treaty'; target: number; treaty: PeaceTreaty }
  | { type: 'learn-skill'; heroId: string; branch: HeroBranch }
  | { type: 'appoint'; groupId: string; heroId: string };

export interface RealmMarchPlan {
  target: Point;
  route: LandRoute;
  stop: Point;
  movement: number;
  contact: { kind: 'army' | 'city'; id: string } | null;
  explanation?: string;
}

export interface RealmUnitMarchPlan extends RealmMarchPlan {
  detaches: boolean;
  parentMovement: number | null;
}

export const realmCityYield: Record<Province['type'], readonly [number, number]> = {
  capital: [55, 8], settlement: [25, 16], marketTown: [55, 4], hamlet: [15, 22],
};

export const realmRecruitOptions: Record<LandUnitKind, { gold: number; reserves: number; upkeep: number }> = {
  L: { gold: 55, reserves: 12, upkeep: 4 }, P: { gold: 65, reserves: 12, upkeep: 5 },
  H: { gold: 95, reserves: 16, upkeep: 8 }, B: { gold: 75, reserves: 12, upkeep: 6 },
  R: { gold: 105, reserves: 15, upkeep: 9 }, S: { gold: 110, reserves: 18, upkeep: 10 },
  RS: { gold: 105, reserves: 15, upkeep: 9 }, RW: { gold: 115, reserves: 16, upkeep: 10 },
  RB: { gold: 125, reserves: 17, upkeep: 10 }, ENG: { gold: 90, reserves: 14, upkeep: 7 },
  RAM: { gold: 110, reserves: 18, upkeep: 10 }, BAL: { gold: 155, reserves: 22, upkeep: 12 },
};

const coreRecruits = ['L', 'P', 'H', 'B'] as const;
const campaignRecruits = [...coreRecruits, 'RS', 'RW', 'RB', 'ENG', 'RAM', 'BAL'] as const;
const tutorialRecruits = [...coreRecruits, 'R', 'S'] as const;

export function realmRecruitKinds(tutorial = false): readonly LandUnitKind[] {
  return tutorial ? tutorialRecruits : campaignRecruits;
}
