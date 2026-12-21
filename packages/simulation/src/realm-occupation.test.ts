import { expect, it } from 'vitest';
import { declareWar, diplomaticStatus, vassalageBetween } from './diplomacy';
import { actRealm, createRealm, forecastRealmIncome, realmOccupationDecision, realmOccupationLoot, realmRestorationCandidates } from './realm';
import { transferRealmCity } from './realm-combat';
import { cityDevelopment, cityPortCondition } from './realm-development';
import { realmDynastyView } from './realm-dynasty';
import { realmCommunityId } from './realm-faction-identity';
import { province } from './realm-land';
import type { RealmAction, RealmState } from './realm-model';
import { realmCityPopulation } from './realm-tax';

const cityId = 'P28';
const defender = 7;
const city = (state: RealmState) => state.cities.find(({ id }) => id === cityId)!;

function act(state: RealmState, action: RealmAction) {
  const result = actRealm(state, action);
  expect(result.error).toBeUndefined();
  return result.state;
}

function siegeFixture(bot = false) {
  let state = createRealm({ player: 1, opponents: [3, defender, 8] });
  if (bot) state = act(state, { type: 'end-turn' });
  const side = state.turn;
  const attacker = state.armies.find(({ faction }) => faction === side)!;
  state.cities.find(({ armyId }) => armyId === attacker.id)!.armyId = null;
  attacker.cityId = null;
  attacker.position = province(cityId).gate;
  attacker.movement = 100;
  const captured = city(state);
  captured.garrison = [];
  captured.armyId = null;
  state.armies = state.armies.filter(({ faction }) => faction !== defender);
  expect(declareWar(state.diplomacy, side, defender).ok).toBe(true);
  if (bot) expect(declareWar(state.diplomacy, side, 8).ok).toBe(true);
  return { state, action: { type: 'assault', armyId: attacker.id, cityId } as const, attacker, side };
}

it('preserves a surrender decision across saves and ends the war without destroying the vassal', () => {
  const { state, action, side } = siegeFixture();
  const before = realmDynastyView(state, defender, defender)!.ruler;
  const taken = act(state, action);
  expect(city(taken).owner).toBe(defender);
  const offer = realmOccupationDecision(taken)!;
  expect(offer).toMatchObject({ cityId, faction: side, defender, canVassalize: true, restoreFactions: [] });
  expect(realmOccupationDecision(taken, 8)).toBeUndefined();
  expect(actRealm(taken, { type: 'end-turn' }).state).toBe(taken);
  expect(actRealm(taken, { type: 'resolve-occupation', id: 'expired', choice: 'vassalize' }).state).toBe(taken);
  const restored = JSON.parse(JSON.stringify(taken)) as RealmState;
  const vassal = act(restored, { type: 'resolve-occupation', id: offer.id, choice: 'vassalize' });
  expect(vassal.occupation).toBeUndefined();
  expect(city(vassal).owner).toBe(defender);
  expect(vassal.factions.find(({ id }) => id === defender)?.eliminated).toBe(false);
  expect(vassal.fleets.some(({ faction }) => faction === defender)).toBe(true);
  expect(realmDynastyView(vassal, defender, defender)!.ruler).toEqual(before);
  expect(diplomaticStatus(vassal.diplomacy, side, defender)).toBe('peace');
  expect(vassalageBetween(vassal.diplomacy, side, defender)).toMatchObject({ suzerain: side, vassal: defender });
});

it('annexes the last province and can restore the historical faction without reviving stale war, fleets, or turn slots', () => {
  const { state, action, side } = siegeFixture();
  const sovereign = realmDynastyView(state, defender, defender)!.ruler;
  const winner = act(state, action);
  const choice = realmOccupationDecision(winner)!;
  const annexed = act(winner, { type: 'resolve-occupation', id: choice.id, choice: 'annex' });
  expect(city(annexed).owner).toBe(side);
  expect(city(annexed).historicalOwners).toContain(defender);
  expect(annexed.log).toContainEqual(expect.objectContaining({ type: 'capture', faction: side, provinceId: cityId,
    capture: { from: defender, to: side, cause: 'assault' }, text: expect.stringContaining('взяла провинцию') }));
  expect(city(annexed).conqueredRound).toBe(annexed.round);
  expect(annexed.factions.find(({ id }) => id === defender)?.eliminated).toBe(true);
  expect(annexed.fleets.some(({ faction }) => faction === defender)).toBe(false);
  expect(annexed.queue).not.toContain(defender);
  expect(realmRestorationCandidates(annexed, 8, cityId)).toEqual([]);
  const revolt = realmCommunityId(cityId, defender);
  annexed.factions.push({ ...annexed.factions.find(({ id }) => id === defender)!, id: revolt,
    uprising: { cityId, against: side, armyId: 'dismissed-revolt', startedRound: annexed.round } });
  expect(realmRestorationCandidates(annexed, side, cityId)).toEqual([defender]);
  expect(actRealm(annexed, { type: 'restore-vassal', cityId, subject: revolt }).state).toBe(annexed);

  const saved = JSON.parse(JSON.stringify(annexed)) as RealmState;
  const restored = act(saved, { type: 'restore-vassal', cityId, subject: defender });
  expect(city(restored).owner).toBe(defender);
  expect(restored.log).toContainEqual(expect.objectContaining({ type: 'capture', faction: defender, provinceId: cityId,
    capture: { from: side, to: defender, cause: 'restoration', actor: side }, text: expect.stringContaining('восстановлена держава') }));
  expect(city(restored).conqueredRound).toBeUndefined();
  expect(restored.factions.find(({ id }) => id === defender)?.eliminated).toBe(false);
  expect(restored.diplomacy.factionIds).toContain(defender);
  expect(restored.fleets.every(({ faction }) => faction !== defender)).toBe(true);
  expect(restored.queue).not.toContain(defender);
  expect(realmDynastyView(restored, defender, defender)!.ruler).toEqual(sovereign);
  expect(diplomaticStatus(restored.diplomacy, side, defender)).toBe('peace');
  expect(vassalageBetween(restored.diplomacy, side, defender)).toMatchObject({ suzerain: side, vassal: defender });
  expect(actRealm(restored, { type: 'restore-vassal', cityId, subject: defender }).state).toBe(restored);
});

it('lets a multi-front bot accept a surrender without blocking the turn for a human decision', () => {
  const { state, action, side } = siegeFixture(true);
  const settled = act(state, action);
  expect(settled.occupation).toBeUndefined();
  expect(city(settled).owner).toBe(defender);
  expect(vassalageBetween(settled.diplomacy, side, defender)).toMatchObject({ suzerain: side, vassal: defender });
});

it('offers occupation on an ordinary province and pays the quoted loot once while damaging its population and industry', () => {
  const { state, action, side } = siegeFixture();
  const defended = city(state);
  defended.owner = null;
  const waiting = act(state, action);
  const choice = realmOccupationDecision(waiting)!;
  expect(choice).toMatchObject({ canVassalize: false, canPlunder: true, restoreFactions: [] });
  expect(realmOccupationLoot(waiting, 'P02')).toBeUndefined();
  const quote = realmOccupationLoot(waiting, cityId)!;
  const annex = act(waiting, { type: 'resolve-occupation', id: choice.id, choice: 'annex' });
  const plunder = act(waiting, { type: 'resolve-occupation', id: choice.id, choice: 'plunder' });
  const fund = (result: RealmState) => result.factions.find(({ id }) => id === side)!;
  expect(city(annex).owner).toBe(side);
  expect(city(annex).loyalty).toBeGreaterThan(quote.loyalty);
  expect(city(plunder).owner).toBe(side);
  expect(city(plunder).loyalty).toBe(quote.loyalty);
  expect(city(plunder).plunderedRound).toBe(plunder.round);
  expect(city(plunder).unrest).toBe(45);
  expect(realmCityPopulation(city(annex)) - realmCityPopulation(city(plunder))).toBe(quote.populationLoss);
  expect(cityDevelopment(city(annex)).level - cityDevelopment(city(plunder)).level).toBe(quote.developmentLevels);
  expect(city(annex).gate - city(plunder).gate).toBe(quote.gateDamage);
  expect(cityPortCondition(city(annex)) - cityPortCondition(city(plunder))).toBe(quote.dockDamage);
  expect(fund(plunder).gold - fund(annex).gold).toBe(quote.gold);
  for (const [material, amount] of Object.entries(quote.materials)) {
    expect(fund(plunder).stock![material as keyof typeof quote.materials] - fund(annex).stock![material as keyof typeof quote.materials]).toBe(amount);
  }
  expect(forecastRealmIncome(plunder, side).reserves).toBeLessThan(forecastRealmIncome(annex, side).reserves);
  expect(actRealm(plunder, { type: 'resolve-occupation', id: choice.id, choice: 'plunder' }).state).toBe(plunder);
});

it('allows a cash-strapped bot to plunder on conquest, with no second payout from already plundered land', () => {
  const { state, action, side } = siegeFixture(true);
  city(state).owner = null;
  const treasury = state.factions.find(({ id }) => id === side)!;
  treasury.gold = 12;
  const alreadyRaided = JSON.parse(JSON.stringify(state)) as RealmState;
  city(alreadyRaided).plunderedRound = alreadyRaided.round;
  const captured = act(state, action);
  expect(captured.occupation).toBeUndefined();
  expect(city(captured)).toMatchObject({ owner: side, plunderedRound: state.round, unrest: 45 });
  expect(captured.factions.find(({ id }) => id === side)!.gold).toBeGreaterThan(treasury.gold);
  const annexed = act(alreadyRaided, action);
  expect(city(annexed).unrest).toBeUndefined();
  expect(annexed.factions.find(({ id }) => id === side)!.gold).toBe(treasury.gold);
});

it('allows a bot with one province to plunder only when its treasury cannot sustain the army', () => {
  const { state, action, side } = siegeFixture(true);
  city(state).owner = null;
  const holdings = state.cities.filter(({ owner }) => owner === side);
  for (const settlement of holdings.slice(1)) settlement.owner = null;
  const treasury = state.factions.find(({ id }) => id === side)!;
  const upkeep = (treasury.ledger?.landUpkeep ?? 0) + (treasury.ledger?.fleetUpkeep ?? 0);
  treasury.gold = upkeep + 20;
  expect(city(act(state, action)).plunderedRound).toBeUndefined();
  treasury.gold--;
  expect(city(act(state, action)).plunderedRound).toBe(state.round);
});

it('preserves the former level and district rank through repeated conquests and plundering', () => {
  const { state, action, side } = siegeFixture();
  const development = city(state).development!;
  development.level = 5;
  development.districts.stables = 2;
  const loot = (current: RealmState) => {
    const victory = act(current, action);
    return act(victory, { type: 'resolve-occupation', id: victory.occupation!.id, choice: 'plunder' });
  };
  const first = loot(state);
  expect(city(first).development).toMatchObject({ level: 4, districts: { stables: 1 } });
  expect(city(first).structuralDamage).toMatchObject({ level: 5, districts: { stables: 2 } });
  expect(declareWar(first.diplomacy, side, 8).ok).toBe(true);
  transferRealmCity(first, city(first), 8, 'counter-capture');
  city(first).garrison = [];
  first.armies.find(({ id }) => id === action.armyId)!.movement = 100;
  const second = loot(first);
  expect(city(second).development).toMatchObject({ level: 3, districts: { stables: 0 } });
  expect(city(second).structuralDamage).toMatchObject({ level: 5, districts: { stables: 2 } });
});
