import { expect, it } from 'vitest';
import { atlas, provinceAt } from './atlas';
import { autoResolveBattle } from './battle';
import { getDiplomaticPair } from './diplomacy';
import { prepareRealmLandBattle } from './realm-land';
import { createRealm, actRealm, advanceRealmBot, nextRealmOpener, planRealmMarch, realmBattleTerrain, realmIncome, selectRealmOpponents } from './realm';
import type { RealmAction, RealmState } from './realm';

function act(realm: RealmState, action: RealmAction) {
  const result = actRealm(realm, action);
  expect(result.error).toBeUndefined();
  return result.state;
}

it('starts the authored factions and pays an opening ledger once', () => {
  expect(selectRealmOpponents(1, [], 1)).toEqual([4]);
  expect(selectRealmOpponents(1, [2], 2)).toEqual([2, 4]);
  const duel = createRealm({ player: 1, opponentCount: 1 });
  expect(duel.cities.filter(({ owner }) => owner === null)).toHaveLength(20);
  expect(duel.queue).toEqual([1, 4]);
  expect(duel.factions[0]).toMatchObject({ gold: 338, reserves: 79, turns: 1 });
  expect(duel.factions[1]).toMatchObject({ gold: 260, reserves: 55, turns: 0 });
  expect(nextRealmOpener(duel)).toBe(4);
  const all = createRealm({ player: 6 });
  expect(all.cities.filter(({ owner }) => owner === null)).toHaveLength(12);
  expect(all.armies).toHaveLength(6);
  expect(all.fleets).toHaveLength(6);
});

it('rotates the first faction even when the last actor receives consecutive turns', () => {
  let duel = createRealm({ player: 1, opponentCount: 1 });
  duel = act(duel, { type: 'end-turn' });
  expect([duel.turn, duel.round]).toEqual([4, 1]);
  duel = act(duel, { type: 'end-turn' });
  expect([duel.turn, duel.round, duel.queue]).toEqual([4, 2, [4, 1]]);
  expect(duel.factions[1].turns).toBe(2);
});

it('shares the naval and land recruitment order in a port', () => {
  let duel = createRealm({ player: 1, opponentCount: 1 });
  const capital = duel.armies.find(({ faction }) => faction === 1)!;
  duel = act(duel, { type: 'recruit-ship', cityId: 'P01', kind: 'barge' });
  expect(duel.factions[0]).toMatchObject({ gold: 238, reserves: 69 });
  expect(duel.armies.find(({ id }) => id === capital.id)?.movement).toBe(100);
  expect(duel.fleets[0]).toMatchObject({ movement: 0 });
  expect(actRealm(duel, { type: 'recruit', cityId: 'P01', kind: 'L' }).state).toBe(duel);
  duel = act(duel, { type: 'recruit', cityId: 'P02', kind: 'L' });
  expect(duel.factions[0]).toMatchObject({ gold: 183, reserves: 57 });
  expect(realmIncome(duel, 1).net).toBe(67);
});

it('returns losses from the authored Willow Ford assault, applying capture once', () => {
  let duel = createRealm({ player: 1, opponentCount: 1 });
  const army = duel.armies[0];
  const city = atlas.provinces[2];
  const plan = planRealmMarch(duel, army.id, city.gate)!;
  expect(plan.contact).toEqual({ kind: 'city', id: 'P03' });
  expect(Math.hypot(plan.stop[0] - city.gate[0], plan.stop[1] - city.gate[1])).toBeCloseTo(8);
  duel = act(duel, { type: 'march', armyId: army.id, target: city.gate });
  duel = act(duel, { type: 'assault', armyId: army.id, cityId: city.id });
  expect(duel.pending?.kind).toBe('land');
  duel = act(duel, { type: 'answer-battle', choice: 'auto' });
  const encounter = duel.pending;
  if (encounter?.kind !== 'land') throw new Error('Expected land battle');
  const battle = autoResolveBattle(encounter.battle, realmBattleTerrain(encounter));
  expect(battle.result?.winner).toBe('attacker');
  duel = act(duel, { type: 'apply-land-battle', battle });
  expect(duel.cities[2]).toMatchObject({ owner: 1, armyId: army.id, garrison: [{ strength: 50 }] });
  expect(duel.report?.remaining).toEqual(battle.result?.units);
  const once = act(duel, { type: 'apply-land-battle', battle });
  expect(once.applied).toEqual([battle.id]);
  expect(once.log).toEqual(duel.log);
});

it('keeps new services closed and updates siege strength for the besieger only', () => {
  let duel = createRealm({ player: 1, opponentCount: 1 });
  const army = duel.armies[0];
  duel = act(duel, { type: 'march', armyId: army.id, target: atlas.provinces[2].gate });
  duel = act(duel, { type: 'siege', armyId: army.id, cityId: 'P03' });
  expect(duel.cities[2].gate).toBe(100);
  for (let i = 0; i < 3; i++) duel = act(duel, { type: 'end-turn' });
  expect(duel.turn).toBe(1);
  expect(duel.cities[2].gate).toBe(75);
  expect(duel.cities[2].owner).toBeNull();
});

it('runs the deterministic bot and preserves its progress through a JSON round trip', () => {
  const duel = act(createRealm({ player: 1, opponentCount: 1 }), { type: 'end-turn' });
  const restored = JSON.parse(JSON.stringify(duel)) as RealmState;
  expect(advanceRealmBot(restored)).toEqual(advanceRealmBot(duel));
  expect(advanceRealmBot(duel)).not.toEqual(duel);
});

it('pays a deficit only after disbanding enough parts and never repeats revenue', () => {
  let duel = createRealm({ player: 1, opponentCount: 1 });
  const faction = duel.factions[0];
  const farm = duel.cities.find(({ id }) => id === 'P04')!;
  for (const city of duel.cities) if (city.owner === 1) city.owner = null;
  farm.owner = 1;
  faction.gold = 2;
  duel.armies[0].units = [
    { id: 'mounted', kind: 'R', strength: 100 }, { id: 'heavy', kind: 'H', strength: 100 }, { id: 'light', kind: 'L', strength: 100 },
  ];
  duel.fleets = duel.fleets.filter(({ faction }) => faction !== 1);
  for (let i = 0; i < 3; i++) duel = act(duel, { type: 'end-turn' });
  expect(duel.phase).toBe('deficit');
  expect(duel.factions[0]).toMatchObject({ gold: 17, reserves: 101, turns: 2 });
  duel = act(duel, { type: 'disband', unitIds: ['light'] });
  expect(duel.phase).toBe('orders');
  expect(duel.factions[0]).toMatchObject({ gold: 0, reserves: 101, turns: 2 });
  expect(duel.factions[0].ledger?.landUpkeep).toBe(17);
});

it('requires five full round checks even if only one faction remains', () => {
  let duel = createRealm({ player: 1, opponentCount: 1 });
  duel.factions[1].eliminated = true;
  duel.armies = duel.armies.filter(({ faction }) => faction === 1);
  duel.fleets = duel.fleets.filter(({ faction }) => faction === 1);
  duel.cities.forEach((city, index) => { city.owner = index < 10 ? 1 : null; });
  for (let round = 1; round <= 4; round++) {
    duel = act(duel, { type: 'end-turn' });
    expect(duel.phase).toBe('orders');
    expect(duel.factions[0].streak).toBe(round);
    expect(duel.winner).toBeNull();
  }
  duel = act(duel, { type: 'end-turn' });
  expect(duel.phase).toBe('finished');
  expect(duel.winner).toBe(1);
});

it('keeps a neutral port blockade through a round boundary', () => {
  let duel = createRealm({ player: 1, opponentCount: 1 });
  const neutralPort = atlas.provinces.find(({ id }) => id === 'P05')!;
  const fleet = duel.fleets[0];
  fleet.position = neutralPort.dock!;
  duel = act(duel, { type: 'blockade', fleetId: fleet.id, portId: neutralPort.id });
  duel = act(duel, { type: 'end-turn' });
  duel = act(duel, { type: 'end-turn' });
  expect(duel.round).toBe(2);
  expect(duel.blockades).toEqual([{ fleetId: fleet.id, portId: neutralPort.id }]);
});

it('resets the tenth-city run when a province is lost before the end of the round', () => {
  let duel = createRealm({ player: 1, opponentCount: 1 });
  duel.cities.forEach((city, index) => { if (index < 10) city.owner = 1; });
  const faction = duel.factions[0];
  faction.streak = 4;
  faction.streakSince = 1;
  const victim = duel.cities[9];
  victim.garrison.forEach((unit) => { unit.strength = 0; });
  duel = act(duel, { type: 'war', target: 4 });
  duel = act(duel, { type: 'end-turn' });
  const invader = duel.armies.find(({ faction }) => faction === 4)!;
  invader.position = atlas.provinces[9].gate;
  invader.cityId = null;
  duel = act(duel, { type: 'assault', armyId: invader.id, cityId: victim.id });
  expect(duel.factions[0]).toMatchObject({ streak: 0, streakSince: null });
  expect(duel.cities[9].owner).toBe(4);
});

it('evicts a guest army before declaring war on its former passage partner', () => {
  let duel = createRealm({ player: 1, opponents: [2] });
  const pair = getDiplomaticPair(duel.diplomacy, 1, 2)!;
  pair.treaties.push({ kind: 'passage', signedRound: 1 });
  const guest = duel.armies[0];
  duel.cities[0].armyId = null;
  guest.cityId = null;
  guest.position = [500, 198];
  expect(duel.cities.find(({ id }) => id === provinceAt(guest.position)?.id)?.owner).toBe(2);
  duel = act(duel, { type: 'war', target: 2, confirmBreach: true });
  const expelled = duel.armies.find(({ id }) => id === guest.id)!;
  expect(expelled.movement).toBe(0);
  expect(expelled.retreated).toBe(false);
  expect(duel.cities.find(({ id }) => id === provinceAt(expelled.position)?.id)?.owner).not.toBe(2);
});

it('finds legal initial positions on a shore-facing encounter after the regular formation meets the lake', () => {
  const duel = createRealm({ player: 1, opponents: [2] });
  const attacker = { ...duel.armies[0], position: [448.9932037, 174.4421673] as const, cityId: null };
  const defender = { ...duel.armies[1], position: [448.2959578, 166.4726097] as const, cityId: null };
  const encounter = prepareRealmLandBattle(duel, 'shore-contact', attacker, 'field', defender)!;
  expect(encounter.battle.units).toHaveLength(8);
  const terrain = realmBattleTerrain(encounter);
  for (const unit of encounter.battle.units) expect(Number.isFinite(terrain.costAt(unit.position))).toBe(true);
  expect(encounter.field.size).toEqual([120, 90]);
});
