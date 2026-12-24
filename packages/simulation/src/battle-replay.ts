import { issueBattleOrder, stepBattle, withdrawBattleSide } from './battle';
import type { BattleEvent, BattleSide, BattleState, BattleTerrain } from './battle';
import { issueNavalOrder, navalTerrain, stepNavalBattle, withdrawNavalSide } from './naval-battle';
import type { NavalBattleEvent, NavalBattleState, NavalTerrain } from './naval-battle';

export type ReplayCombat = { kind: 'land'; state: BattleState } | { kind: 'naval'; state: NavalBattleState };
export type ReplayStatus = 'running' | 'complete' | 'mismatch';

interface ReplayCursor {
  status: ReplayStatus;
  cursor: number;
  rejected: boolean;
}

type LandOrderEvent = Extract<BattleEvent, { type: 'order' }>;
type FieldPlanEvent = Extract<BattleEvent, { type: 'field-plan' }>;
type NavalOrderEvent = Extract<NavalBattleEvent, { type: 'order' }>;

type LandReplay = ReplayCursor & {
  kind: 'land';
  state: BattleState;
  ending: BattleState;
  commands: (LandOrderEvent | FieldPlanEvent)[];
  terrain?: BattleTerrain;
};

type NavalReplay = ReplayCursor & {
  kind: 'naval';
  state: NavalBattleState;
  ending: NavalBattleState;
  commands: NavalOrderEvent[];
  terrain: NavalTerrain;
};

export type BattleReplaySession = LandReplay | NavalReplay;

function copyState<T>(state: T): T {
  return JSON.parse(JSON.stringify(state)) as T;
}

export function createBattleReplay(opening: ReplayCombat, ending: ReplayCombat, terrain?: BattleTerrain | NavalTerrain): BattleReplaySession | null {
  if (opening.state.id !== ending.state.id || opening.state.tick !== 0 || opening.state.result || !ending.state.result) return null;
  if ((opening.state.spec.weather ?? 'clear') !== (ending.state.spec.weather ?? 'clear')) return null;
  const cursor: ReplayCursor = { status: 'running', cursor: 0, rejected: false };
  let replay: BattleReplaySession;
  if (opening.kind === 'land' && ending.kind === 'land') {
    replay = {
      ...cursor, kind: 'land', state: copyState(opening.state), ending: ending.state, terrain,
      commands: ending.state.logs.filter((event): event is LandOrderEvent | FieldPlanEvent =>
        event.type === 'field-plan' || event.type === 'order' && !event.internal),
    };
  } else if (opening.kind === 'naval' && ending.kind === 'naval') {
    replay = {
      ...cursor, kind: 'naval', state: copyState(opening.state), ending: ending.state, terrain: terrain ?? navalTerrain(opening.state.spec),
      commands: ending.state.logs.filter((event): event is NavalOrderEvent => event.type === 'order'),
    };
  } else return null;
  replay.state.pending = [];
  const stats = replay.kind === 'land' ? replay.ending.result?.unitStats : replay.ending.result?.shipStats;
  if (stats) replay.state.trackCombatStats = true;
  else delete replay.state.trackCombatStats;
  if (replay.kind === 'land') {
    if (replay.ending.ballistaRangeRules) replay.state.ballistaRangeRules = true;
    else delete replay.state.ballistaRangeRules;
    if (replay.ending.mountRules) replay.state.mountRules = true;
    else delete replay.state.mountRules;
  }
  settleReplay(replay);
  return replay;
}

function opposite(side: BattleSide): BattleSide {
  return side === 'attacker' ? 'defender' : 'attacker';
}

function matches<T>(actual: T, expected: T): boolean {
  return JSON.stringify(actual) === JSON.stringify(expected);
}

function landMatches({ state, ending }: LandReplay): boolean {
  const units = (battle: BattleState) => battle.units.map(({ id, strength, morale, shield, position, routed, supplies, construction,
    wallStationId, wallTraversal, wallWalk, ladderDeployment, reinforcementArmyId, faction, allied, formation, pace, spacing, fatigue, dismounted,
    nextArtilleryShotTick, trafficYield, mountedFigures, footPosition, footFacing, footTrail, wedgeCharge, wedgeTurningUntil }) =>
    [id, strength, morale, shield, position, routed, supplies, construction, wallStationId, wallTraversal, wallWalk, ladderDeployment,
      reinforcementArmyId, faction, allied, formation, pace, spacing, fatigue, dismounted, nextArtilleryShotTick, trafficYield,
      mountedFigures, footPosition, footFacing, footTrail, wedgeCharge, wedgeTurningUntil]);
  const checkpoints = (battle: BattleState) => battle.logs.filter(({ type }) =>
    type === 'gate-open' || type === 'wall-breach' || type === 'tower-destroyed'
    || type === 'ladder-ready' || type === 'ladder-repelled' || type === 'reinforcement-arrived' || type === 'artillery-shot');
  const alliedOrders = (battle: BattleState) => {
    const alliedIds = new Set(battle.units.filter(({ allied }) => allied).map(({ id }) => id));
    return battle.logs.filter((event) => event.type === 'order' && alliedIds.has(event.unitId));
  };
  return matches(state.result, ending.result) && state.gateStrength === ending.gateStrength && state.courtyardTicks === ending.courtyardTicks
    && state.trafficRulesFrom === ending.trafficRulesFrom && state.artilleryFlightFrom === ending.artilleryFlightFrom
    && state.wallRoutingFrom === ending.wallRoutingFrom && state.ballistaRangeRules === ending.ballistaRangeRules
    && state.mountRules === ending.mountRules && matches(state.looseMounts ?? [], ending.looseMounts ?? [])
    && matches(state.gateStrengths ?? {}, ending.gateStrengths ?? {})
    && matches(state.wallSectionStrengths ?? {}, ending.wallSectionStrengths ?? {})
    && matches(state.towerStrengths ?? {}, ending.towerStrengths ?? {})
    && matches(state.structures ?? [], ending.structures ?? [])
    && matches(state.ladders ?? [], ending.ladders ?? [])
    && matches(state.arrivedReinforcements ?? [], ending.arrivedReinforcements ?? [])
    && matches(state.unavailableReinforcements ?? [], ending.unavailableReinforcements ?? [])
    && matches(state.reinforcementGraceSince ?? {}, ending.reinforcementGraceSince ?? {})
    && matches(checkpoints(state), checkpoints(ending))
    && matches(state.fieldPlans, ending.fieldPlans)
    && matches(alliedOrders(state), alliedOrders(ending))
    && matches(units(state), units(ending));
}

function navalMatches({ state, ending }: NavalReplay): boolean {
  return matches(state.result, ending.result) && matches(state.holdTicks, ending.holdTicks) && matches(state.weight, ending.weight)
    && matches(
      state.ships.map(({ id, condition, shield, position }) => [id, condition, shield, position]),
      ending.ships.map(({ id, condition, shield, position }) => [id, condition, shield, position]),
    );
}

function settleReplay(replay: BattleReplaySession): void {
  const expected = replay.ending.result!;
  if (!replay.state.result && replay.state.tick === expected.tick && expected.reason === 'withdrawal' && expected.winner) {
    const leaving = opposite(expected.winner);
    if (replay.kind === 'land') withdrawBattleSide(replay.state, leaving);
    else withdrawNavalSide(replay.state, leaving);
  }
  if (!replay.state.result && replay.state.tick < expected.tick) return;
  const same = replay.kind === 'land' ? landMatches(replay) : navalMatches(replay);
  replay.status = same && !replay.rejected ? 'complete' : 'mismatch';
}

function queueLandCommand(replay: LandReplay, event: LandOrderEvent): boolean {
  if (event.path) {
    replay.state.pending.push({ unitId: event.unitId, order: event.order, destination: event.destination ?? null, path: [...event.path],
      ...(event.groupMove ? { groupMove: true } : {}), ...(event.ai ? { ai: true } : {}), ...(event.wallWalk ? { wallWalk: event.wallWalk } : {}) });
    return true;
  }
  const oldGateTransition = event.order.type === 'move' && replay.state.gateStrength === 0
    && replay.state.units.some((unit) => unit.id === event.unitId && unit.order.type === 'gate')
    && matches(event.order.to, replay.state.spec.gate?.courtyard);
  return oldGateTransition || issueBattleOrder(replay.state, event.unitId, event.order, replay.terrain);
}

function queueNavalCommand(replay: NavalReplay, event: NavalOrderEvent): boolean {
  if (event.path) {
    replay.state.pending.push({ shipId: event.shipId, order: event.order, destination: event.destination ?? null, path: [...event.path] });
    return true;
  }
  return issueNavalOrder(replay.state, event.shipId, event.order, replay.terrain);
}

export function stepBattleReplay(replay: BattleReplaySession): BattleReplaySession {
  if (replay.status !== 'running') return replay;
  const tick = replay.state.tick + 1;
  if (replay.kind === 'land') {
    const fieldPlanEvents: FieldPlanEvent[] = [];
    while (replay.commands[replay.cursor]?.tick === tick) {
      const event = replay.commands[replay.cursor];
      if (event.type === 'field-plan') fieldPlanEvents.push(event);
      else if (!queueLandCommand(replay, event)) replay.rejected = true;
      replay.cursor++;
    }
    stepBattle(replay.state, replay.terrain, [], { replay: true, trafficRulesFrom: replay.ending.trafficRulesFrom,
      artilleryFlightFrom: replay.ending.artilleryFlightFrom, wallRoutingFrom: replay.ending.wallRoutingFrom, fieldPlanEvents });
  } else {
    while (replay.commands[replay.cursor]?.tick === tick) {
      if (!queueNavalCommand(replay, replay.commands[replay.cursor])) replay.rejected = true;
      replay.cursor++;
    }
    stepNavalBattle(replay.state, replay.terrain, []);
  }
  settleReplay(replay);
  return replay;
}
