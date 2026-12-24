import { expect, it } from 'vitest';
import { advanceDiplomacy, declareWar, recordDiplomaticEvent, recordDiplomaticMemory } from './diplomacy';
import { actRealm, createRealm } from './realm';
import { chooseRealmBotAction } from './realm-ai';
import { assessRealmFronts } from './realm-ai-fronts';
import { realmDiplomaticIntel } from './realm-diplomatic-intel';
import { realmCitiesIntel, refreshRealmSight } from './realm-intel';
import { province, realmFaction } from './realm-land';
import { buildRealmFleet } from './realm-turn';

function border() {
  const state = createRealm({ player: 2, opponents: [1, 3, 4] });
  state.round = 2;
  advanceDiplomacy(state.diplomacy, state.round);
  const army = state.armies.find(a => a.faction === state.turn)!;
  const city = state.cities.find(c => c.id === 'P03')!;
  city.owner = 2;
  state.cities.find(c => c.id === army.cityId)!.armyId = null;
  army.cityId = null;
  army.position = [434, 70];
  army.movement = 85;
  refreshRealmSight(state);
  return { state, army, city, treasury: realmFaction(state, state.turn)!,
    fronts: () => assessRealmFronts(state, realmCitiesIntel(state, state.turn)) };
}

it('weighs a new front against a threatened home town and troops left to defend it', () => {
  const { state, army, treasury } = border();
  expect(declareWar(state.diplomacy, 1, 3).ok).toBe(true);
  const opening = { type: 'war', target: 2, confirmBreach: false };
  expect(chooseRealmBotAction(state)).toEqual(opening);
  const capital = province('P01');
  state.seen[1].push({ id: 'enemy', owner: 3, kind: 'army', position: [363, 132], visible: true, strength: 525, round: 2 });
  expect(chooseRealmBotAction(state).type).not.toBe('war');
  state.armies.push({ ...army, id: 'cover', position: capital.gate, cityId: capital.id,
    units: army.units.map(u => ({ ...u, id: 'guard-' + u.id })) });
  state.cities.find(c => c.id === capital.id)!.armyId = 'cover';
  expect(chooseRealmBotAction(state)).toEqual(opening);
  treasury.gold = 10;
  treasury.ledger!.foodShortage = 3;
  expect(chooseRealmBotAction(state).type).not.toBe('war');
});

it('does not open a new war immediately after a negotiated exit in either direction', () => {
  for (const [from, to] of [[1, 2], [2, 1]]) {
    const { state } = border();
    recordDiplomaticEvent(state.diplomacy, 'vassalage-released', from, to);
    expect(chooseRealmBotAction(state).type).not.toBe('war');
    state.round += 4;
    advanceDiplomacy(state.diplomacy, state.round);
    expect(chooseRealmBotAction(state)).toMatchObject({ type: 'war', target: 2 });
    recordDiplomaticMemory(state.diplomacy, 'long-friendship', 1, 2, 'help', 70, 5);
    expect(chooseRealmBotAction(state).type).not.toBe('war');
  }
});

it('counts actual sightings of relief troops and ages reports about third-party wars', () => {
  const { state, army, fronts } = border();
  const baseline = fronts().openingCost(2, army);
  const remote = state.armies.find(a => a.faction === 2)!;
  remote.units = Array.from({ length: 20 }, (_, i) => ({ kind: 'H', id: 'hidden-' + i, strength: 100 }));
  expect(declareWar(state.diplomacy, 2, 3).ok).toBe(true);
  expect(fronts().openingCost(2, army)).toBe(baseline);
  const report = realmDiplomaticIntel(state, 2, 2, 3)!;
  state.diplomaticIntel = { meetings: [], observers: { 1: { leads: [], results: [], reports: {
    '2/3': { order: 1, intel: { ...report, source: 'report' } },
  } } } };
  expect(fronts().openingCost(2, army)).toBeLessThan(baseline);
  state.round += 6;
  advanceDiplomacy(state.diplomacy, state.round);
  expect(fronts().openingCost(2, army)).toBe(baseline);
  expect(chooseRealmBotAction(state)).toMatchObject({ type: 'war', target: 2 });
  state.seen[1].push({ id: remote.id, owner: 2, kind: 'army', position: [429, 75], strength: 900, visible: true, round: state.round });
  expect(chooseRealmBotAction(state).type).not.toBe('war');
});

it('prioritizes recovering a lost city only until the claim cools or the occupier changes', () => {
  const { state, city, army, fronts } = border();
  const score = () => fronts().objective(city.id).assault(army).score;
  const baseline = score();
  state.log.push({ type: 'capture', sequence: state.log.length + 1, round: state.round, faction: 2, text: '',
    capture: { from: 1, to: 2 }, provinceId: city.id });
  expect(score()).toBeGreaterThan(baseline);
  city.owner = 3;
  expect(score()).toBe(baseline);
  city.owner = 2;
  state.round += 4;
  expect(score()).toBe(baseline);
});

it('waits for attrition against healthy gates but attacks with a suitable siege train', () => {
  const { state, army, city, treasury } = border();
  expect(declareWar(state.diplomacy, 1, 2).ok).toBe(true);
  state.botActions = 1;
  treasury.gold = 0;
  state.fleets = [];
  city.garrison = Array.from({ length: 3 }, (_, i) => ({ kind: 'P', strength: 100, id: 'garrison-' + i }));
  refreshRealmSight(state);
  const siege = chooseRealmBotAction(state);
  expect(siege).toEqual({ type: 'siege', cityId: city.id, armyId: army.id });
  expect(actRealm(state, siege).error).toBeUndefined();
  army.units.push({ kind: 'RAM', id: 'ram', strength: 100 });
  const assault = chooseRealmBotAction(state);
  expect(assault).toEqual({ type: 'assault', cityId: city.id, armyId: army.id });
  expect(actRealm(state, assault).error).toBeUndefined();
});

it('checks the landing before picking a naval war, including the prospective enemy’s own fleet', () => {
  const state = createRealm({ player: 1, opponents: [2, 3] });
  state.turn = 2;
  state.round = 5;
  advanceDiplomacy(state.diplomacy, state.round);
  state.armies.find(a => a.faction === 2)!.movement = 100;
  state.fleets.find(f => f.faction === 2)!.movement = 120;
  state.cities.find(c => c.id === 'P26')!.owner = 1;
  const dock = province('P26').dock!;
  buildRealmFleet(state, 2, [dock[0] + 15, dock[1]], [{ id: 'scout', kind: 'boat', condition: 100 }]);
  refreshRealmSight(state);
  expect(chooseRealmBotAction(state)).toMatchObject({ type: 'war', target: 1 });
  buildRealmFleet(state, 1, dock, Array.from({ length: 5 }, (_, i) => ({ id: 'coast-' + i, kind: 'swift', condition: 100 })));
  refreshRealmSight(state);
  expect(chooseRealmBotAction(state).type).not.toBe('war');
});
