import { describe, expect, it } from 'vitest';
import { atlas, relocateEasternPoint, waterCost } from './atlas';
import type { Point } from './atlas';
import {
  applyNavalResult, autoResolveNavalBattle, calculateTrade, canBlockade, clearInvalidBlockades, createNavalBattle, deployNavalShip,
  findWaterRoute, fleetRetreat, fleetRetreatOptions, issueGroupNavalMove, issueNavalOrder, navalTerrain, planFleetApproach, planFleetMarch, prepareNavalEncounter,
  resetNavalDeployment, stepNavalBattle, waterLineCost, NAVAL_SHIPS,
} from './naval';
import type { Fleet, NavalBattleSpec, NavalBattleState, NavalPort, NavalShipSpec, ShipKind } from './naval';

const openWater = { costAt: () => 1 };
const war = (a: number, b: number) => a !== b;
const capitalDocks: NavalPort[] = atlas.factions.flatMap(({ id: owner, capital }) => {
  const dock = atlas.provinces.find(({ id }) => id === capital)?.dock;
  return dock ? [{ id: capital, owner, dock }] : [];
});
const zlatoplesk = capitalDocks[1];

function ship(id: string, side: 'attacker' | 'defender', kind: ShipKind, position: Point, shield = 0, condition = 100): NavalShipSpec {
  return { id, side, kind, condition, position, shield };
}

function battle(ships: NavalShipSpec[]): NavalBattleSpec {
  return { id: 'lake', field: { origin: [0, 0], size: [120, 90] }, size: [480, 360], meeting: [240, 180], approach: [1, 0], ships };
}

function advance(state: NavalBattleState, until: number): void {
  while (state.tick < until && !state.result) stepNavalBattle(state, openWater, []);
}

function fleet(id: string, faction: number, position: Point, types: ShipKind[] = ['boat']): Fleet {
  return {
    id, faction, position, movement: 120, retreated: false, commanderId: `captain-${id}`,
    ships: types.map((kind, index) => ({ id: `${id}-${index + 1}`, kind, condition: 100 })),
  };
}

describe('naval battles', () => {
  it('deploys in its own waters but rejects the neutral circle, enemy waters and isolated basins', () => {
    const state = createNavalBattle(battle([
      ship('a', 'attacker', 'boat', [155, 160]), ship('b', 'attacker', 'boat', [195, 160]),
      ship('z', 'defender', 'barge', [310, 160]),
    ]));
    expect(deployNavalShip(state, 'a', [200, 120], openWater)).toBe(true);
    expect(deployNavalShip(state, 'a', [195, 161], openWater)).toBe(false);
    expect(deployNavalShip(state, 'a', [240, 180], openWater)).toBe(false);
    expect(deployNavalShip(state, 'a', [335, 110], openWater)).toBe(false);
    expect(deployNavalShip(state, 'a', [1, 120], openWater)).toBe(false);
    const separated = { costAt: ([x]: Point) => x >= 174 && x <= 184 ? Infinity : 1 };
    expect(deployNavalShip(state, 'a', [200, 110], separated)).toBe(false);
    resetNavalDeployment(state);
    expect(state.ships[0].position).toEqual([155, 160]);
    advance(state, 1);
    expect(deployNavalShip(state, 'a', [180, 120], openWater)).toBe(false);
  });

  it('reserves the closest reachable group bearing by sailing cost', () => {
    const spec = battle([
      ship('x', 'attacker', 'boat', [152, 120]), ship('y', 'attacker', 'boat', [152, 150]),
      ship('z', 'defender', 'barge', [320, 180]),
    ]);
    const group = createNavalBattle(spec);
    expect(issueGroupNavalMove(group, ['y', 'x', 'x'], [220, 160], openWater)).toBe(2);
    expect(group.pending.map(({ shipId, destination }) => [shipId, destination])).toEqual([
      ['y', [220, 160]], ['x', [226, 160]],
    ]);
    const direct = createNavalBattle(spec);
    const single = createNavalBattle(spec);
    expect(issueNavalOrder(direct, 'x', { type: 'move', to: [220, 160] }, openWater)).toBe(true);
    expect(issueGroupNavalMove(single, ['x'], [220, 160], openWater)).toBe(1);
    expect(single).toEqual(direct);
  });

  it('waits near the circle when the shoreline leaves no berth inside', () => {
    const terrain = { costAt: ([x]: Point) => x <= 216 ? 1 : Infinity };
    const state = createNavalBattle(battle([
      ship('waiting', 'attacker', 'boat', [174, 180]), ship('other', 'defender', 'boat', [178, 100]),
    ]));
    expect(issueNavalOrder(state, 'waiting', { type: 'circle' }, terrain)).toBe(true);
    for (let tick = 0; tick < 90; tick++) stepNavalBattle(state, terrain, []);
    const waiting = state.ships.find(({ id }) => id === 'waiting')!;
    expect(waiting.position).toEqual([213, 180]);
    expect(waiting.order).toEqual({ type: 'circle' });
    expect(state.weight.attacker).toBe(0);
  });

  it('resolves destruction before circle control on tick 400, with and without a three-point shield', () => {
    const spec = (shield: number) => battle([
      ship('barge', 'attacker', 'barge', [236, 180], shield),
      ship('boat', 'defender', 'boat', [249, 180]),
    ]);
    const bare = createNavalBattle(spec(0));
    advance(bare, 399);
    expect(bare.holdTicks).toEqual({ attacker: 399, defender: 0 });
    advance(bare, 400);
    expect(bare.result).toMatchObject({ winner: 'defender', reason: 'destroyed', tick: 400, ships: { barge: 0, boat: 20 } });

    const shielded = createNavalBattle(spec(3));
    advance(shielded, 400);
    expect(shielded.result).toMatchObject({ winner: 'attacker', reason: 'circle', tick: 400, ships: { barge: 3, boat: 20 } });
  });

  it('lets the barge win if the first exchange occurs one second later', () => {
    const state = createNavalBattle(battle([
      ship('barge', 'attacker', 'barge', [234, 180]),
      ship('boat', 'defender', 'boat', [256, 180]),
    ]));
    advance(state, 20);
    expect(state.logs).toEqual([]);
    state.ships.find(({ id }) => id === 'boat')!.position = [249, 180];
    advance(state, 400);
    expect(state.result).toMatchObject({ winner: 'attacker', reason: 'circle', tick: 400, ships: { barge: 5, boat: 24 } });
  });

  it('applies simultaneous loss, allows a tie to reset hold, and gives the defender the timeout', () => {
    const simultaneous = createNavalBattle(battle([
      ship('att', 'attacker', 'boat', [236, 180], 0, 5),
      ship('def', 'defender', 'boat', [244, 180], 0, 5),
    ]));
    advance(simultaneous, 20);
    expect(simultaneous.result).toMatchObject({ winner: null, reason: 'mutual-destruction', ships: { att: 0, def: 0 } });

    const control = createNavalBattle(battle([
      ship('att', 'attacker', 'boat', [230, 180]),
      ship('def', 'defender', 'boat', [270, 180]),
    ]));
    advance(control, 150);
    expect(control.holdTicks.attacker).toBe(150);
    control.ships[1].position = [264, 180];
    advance(control, 151);
    expect(control.holdTicks).toEqual({ attacker: 0, defender: 0 });
    advance(control, 3000);
    expect(control.result).toMatchObject({ winner: 'defender', reason: 'timeout', tick: 3000 });
  });

  it('replays auto commands after a JSON checkpoint through the same engine', () => {
    const spec = battle([
      ship('a', 'attacker', 'barge', [163, 161]), ship('b', 'attacker', 'boat', [163, 189]),
      ship('c', 'defender', 'swift', [317, 169]), ship('d', 'defender', 'boat', [317, 194]),
    ]);
    const auto = autoResolveNavalBattle(spec, openWater);
    const commands = auto.logs.filter((event) => event.type === 'order');
    let replay = createNavalBattle(spec);
    while (!replay.result) {
      for (const command of commands.filter(({ tick }) => tick === replay.tick + 1)) {
        expect(issueNavalOrder(replay, command.shipId, command.order, openWater)).toBe(true);
      }
      stepNavalBattle(replay, openWater, []);
      if (replay.tick === 100) replay = JSON.parse(JSON.stringify(replay)) as NavalBattleState;
    }
    expect(replay).toEqual(auto);
  });

  it('sails at half speed on shoals and at 60 percent for Otters', () => {
    const shoals = { costAt: () => 2 };
    const spec = battle([
      { ...ship('otter', 'attacker', 'boat', [100, 100]), shoalSpeed: 0.6 },
      ship('carp', 'defender', 'boat', [380, 250]),
    ]);
    const state = createNavalBattle(spec);
    expect(issueNavalOrder(state, 'otter', { type: 'move', to: [160, 100] }, shoals)).toBe(true);
    expect(issueNavalOrder(state, 'carp', { type: 'move', to: [320, 250] }, shoals)).toBe(true);
    for (let tick = 0; tick < 20; tick++) stepNavalBattle(state, shoals, []);
    expect(state.ships.find(({ id }) => id === 'otter')!.position[0]).toBeCloseTo(108.4);
    expect(state.ships.find(({ id }) => id === 'carp')!.position[0]).toBeCloseTo(373);
  });
});

describe('fleets on the authored atlas', () => {
  it('routes through the open channel, respects enemy control and keeps shipping approaches available', () => {
    const north = atlas.water.tradeEntrances[0].point;
    const channelStart: Point = [360, 222];
    const channelEnd: Point = [360, 310];
    expect(waterLineCost(channelStart, channelEnd)).toBeCloseTo(88);
    expect(waterLineCost(channelStart, channelEnd, { blocked: [[360, 270]] })).toBe(Infinity);
    const route = findWaterRoute(channelStart, channelEnd, { blocked: [[360, 270]] })!;
    expect(route.cost).toBeGreaterThan(88);
    expect(route.points.every((point) => Number.isFinite(waterCost(point)))).toBe(true);
    const approach = planFleetApproach(fleet('contact', 1, [417, 219]), [445, 219], { blocked: [[445, 219]] });
    expect(approach).toMatchObject({ stop: [437, 219], movement: 100 });
    const merchant = { ...fleet('merchant', 1, capitalDocks[0].dock), movement: 900 };
    const plan = planFleetMarch(merchant, north)!;
    expect(plan.stop).not.toEqual(north);
    expect(Math.hypot(plan.stop[0] - north[0], plan.stop[1] - north[1]) + 1e-8).toBeGreaterThanOrEqual(8);
  });

  it('pays every unobstructed port, suppresses 25 + 8 while blocked, and leaves mere interception separate', () => {
    for (const port of capitalDocks) expect(calculateTrade(port.owner!, capitalDocks, [], war, []).portIncome).toBe(25);
    const partner = (_a: number, b: number) => b === 3;
    const blockader = fleet('frog', 1, relocateEasternPoint([485, 215]));
    expect(calculateTrade(2, capitalDocks, [], war, [], partner)).toMatchObject({ income: 33, portIncome: 25, treatyIncome: 8 });
    expect(canBlockade(blockader, zlatoplesk, 2, war, [blockader])).toBeNull();
    const intercepted = calculateTrade(2, capitalDocks, [blockader], war, [], partner);
    expect(intercepted).toMatchObject({ income: 0, voyages: [{ reason: 'intercepted' }] });
    const blockade = [{ portId: zlatoplesk.id, fleetId: blockader.id }];
    expect(calculateTrade(2, capitalDocks, [blockader], war, blockade, partner)).toMatchObject({ income: 0, voyages: [{ reason: 'blockade' }] });
    expect(clearInvalidBlockades(blockade, capitalDocks, [blockader], () => false)).toEqual([]);
  });

  it('sets at most one blockade after a port battle, or retreats the loser from its prebattle position', () => {
    const frogs = fleet('frog', 1, relocateEasternPoint([485, 215]), ['barge', 'boat', 'boat']);
    const carps = fleet('carp', 2, zlatoplesk.dock, ['swift']);
    const encounter = prepareNavalEncounter('port', frogs, carps, war, { portId: zlatoplesk.id })!;
    expect(encounter.spec.ships).toHaveLength(4);
    const terrain = navalTerrain(encounter.spec);
    expect(encounter.spec.ships.every(({ position }) => Number.isFinite(terrain.costAt(position)))).toBe(true);
    const resolved = autoResolveNavalBattle(encounter.spec, terrain);
    expect(resolved.result).toMatchObject({ winner: 'attacker' });
    const outcome = applyNavalResult(encounter, resolved.result!, [frogs, carps], [], war, capitalDocks, true)!;
    expect(outcome.blockades).toEqual([{ portId: zlatoplesk.id, fleetId: frogs.id }]);
    expect(outcome.fleets[0]).toMatchObject({ id: frogs.id, position: frogs.position, movement: 0 });
    expect(outcome.fleets[0].ships.every((remaining) => remaining.condition === resolved.result!.ships[remaining.id])).toBe(true);
    const routed = fleetRetreat(fleet('free', 2, [420, 219]), [417, 219]);
    expect(routed).toEqual([444, 219]);
    const exits = fleetRetreatOptions(fleet('free', 2, [420, 219]), [417, 219]);
    expect(exits[0]).toEqual(routed);
    expect(exits.length).toBeGreaterThan(1);
    expect(exits.every((exit) => Math.abs(Math.hypot(exit[0] - 420, exit[1] - 219) - 24) < 1e-8)).toBe(true);
    expect(NAVAL_SHIPS.swift).toMatchObject({ gold: 85, reserves: 8 });
  });
});
