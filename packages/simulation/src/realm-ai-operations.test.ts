import { expect, it } from 'vitest';
import { canEnterLand, declareWar, offerAgreement, respondToAgreement } from './diplomacy';
import { actRealm, advanceRealmBot, createRealm } from './realm';
import { chooseRealmBotAction } from './realm-ai';
import { planRealmDefence } from './realm-ai-defence';
import { realmDiplomaticIntel } from './realm-diplomatic-intel';
import { realmCitiesIntel, refreshRealmSight } from './realm-intel';
import { authorizedRealmRoute, distance, MAX_RELIEF_COST, province, REINFORCEMENT_RANGE } from './realm-land';
import type { RealmArmy, RealmState, RealmUnit } from './realm-model';

function troops(name: string, count: number): RealmUnit[] {
  return Array.from({ length: count }, (_, index) => ({ id: name + '-' + index, kind: 'P', strength: 100 }));
}

function campaign() {
  const state = createRealm({ player: 2, opponents: [1, 3] });
  state.botActions = 1;
  state.agents = [];
  state.fleets = [];
  state.factions.find(({ id }) => id === 1)!.gold = 0;
  return state;
}

function removeFromCity(state: RealmState, army: RealmArmy, position: RealmArmy['position']) {
  if (army.cityId) state.cities.find(({ id }) => id === army.cityId)!.armyId = null;
  army.cityId = null;
  army.position = position;
  army.movement = 100;
}

it('stages an assault reserve, holds a separate front city, and resumes the shared objective on a new turn', () => {
  const state = campaign();
  expect(declareWar(state.diplomacy, 1, 2).ok).toBe(true);
  expect(declareWar(state.diplomacy, 1, 3).ok).toBe(true);
  const lead = state.armies.find(({ faction }) => faction === 1)!;
  removeFromCity(state, lead, [434, 70]);
  lead.units = troops('lead', 5);
  const support: RealmArmy = { ...lead, id: 'support', units: troops('support', 5), commanderId: '', position: [390, 102] };
  const cover: RealmArmy = { ...lead, id: 'city-cover', units: troops('cover', 2), commanderId: '',
    cityId: 'P01', position: province('P01').gate };
  state.armies.push(support, cover);
  const home = state.cities.find(({ id }) => id === 'P01')!;
  home.armyId = cover.id;
  home.garrison = troops('watch', 1);
  const target = state.cities.find(({ id }) => id === 'P03')!;
  target.owner = 2;
  target.garrison = troops('enemy-watch', 5);
  target.gate = 100;
  const rival = state.armies.find(({ faction }) => faction === 3)!;
  removeFromCity(state, rival, [399, 138]);
  rival.units = troops('independent-front', 3);
  refreshRealmSight(state);

  const defence = planRealmDefence(state, state.cities.filter(({ owner }) => owner === 1), [lead, support, cover], realmCitiesIntel(state, 1));
  expect(defence.committed).toEqual(new Set([cover.id]));
  expect(chooseRealmBotAction(state)).toMatchObject({ type: 'march', armyId: support.id });
  const staged = advanceRealmBot(state);
  expect(staged.botLandOperations?.[1]).toMatchObject({ kind: 'offensive', cityId: target.id, lead: lead.id, supporter: support.id });
  const resting = staged.armies.find(({ id }) => id === support.id)!;
  expect(resting.cityId).toBeNull();
  expect(distance(resting.position, province(target.id).gate)).toBeLessThan(REINFORCEMENT_RANGE);
  expect(staged.armies.find(({ id }) => id === cover.id)?.position).toEqual(province(home.id).gate);

  let resumed = JSON.parse(JSON.stringify(staged)) as RealmState;
  for (let turn = 0; turn < 6 && (resumed.turn !== 1 || resumed.round === staged.round); turn++) {
    const ended = actRealm(resumed, { type: 'end-turn' });
    expect(ended.error).toBeUndefined();
    resumed = ended.state;
  }
  expect(resumed.turn).toBe(1);
  expect(resumed.round).toBeGreaterThan(staged.round);
  resumed.botActions = 1;
  resumed.factions.find(({ id }) => id === 1)!.gold = 0;
  expect(chooseRealmBotAction(resumed)).toEqual({ type: 'assault', armyId: lead.id, cityId: target.id });
  const fought = advanceRealmBot(resumed);
  expect(fought.pending).toMatchObject({ kind: 'land', attackerId: lead.id, cityId: target.id });
  if (fought.pending?.kind !== 'land') throw new Error('Expected the committed city assault.');
  expect(fought.pending.battle.reinforcements).toContainEqual(expect.objectContaining({ armyId: support.id, side: 'attacker' }));
  expect(fought.pending.battle.reinforcements?.some(({ armyId }) => armyId === cover.id)).toBe(false);
  expect(fought.cities.find(({ id }) => id === home.id)?.armyId).toBe(cover.id);
});

it('sends an uncommitted army to fill a threatened own city before considering an expedition', () => {
  const state = campaign();
  expect(declareWar(state.diplomacy, 1, 3).ok).toBe(true);
  const reserve = state.armies.find(({ faction }) => faction === 1)!;
  removeFromCity(state, reserve, [338, 96]);
  reserve.units = troops('reserve', 4);
  const enemy = state.armies.find(({ faction }) => faction === 3)!;
  removeFromCity(state, enemy, [399, 138]);
  enemy.units = troops('enemy', 4);
  const city = state.cities.find(({ id }) => id === 'P01')!;
  city.garrison = troops('watch', 1);
  refreshRealmSight(state);
  expect(chooseRealmBotAction(state)).toEqual({ type: 'march', armyId: reserve.id, target: province(city.id).gate });
  expect(advanceRealmBot(state).cities.find(({ id }) => id === city.id)?.armyId).toBe(reserve.id);
});

it('backs a visible ally offensive against a reported common enemy and joins the resulting assault', () => {
  const state = campaign();
  expect(declareWar(state.diplomacy, 1, 3).ok).toBe(true);
  expect(declareWar(state.diplomacy, 2, 3).ok).toBe(true);
  expect(offerAgreement(state.diplomacy, 1, 2, 'alliance').ok).toBe(true);
  expect(respondToAgreement(state.diplomacy, 2, state.diplomacy.pending!.id, true).ok).toBe(true);
  const report = realmDiplomaticIntel(state, 2, 2, 3)!;
  state.diplomaticIntel = { meetings: [], observers: { 1: { leads: [], results: [], reports: {
    '2/3': { order: 1, intel: { ...report, source: 'report' } },
  } } } };
  const ally = state.armies.find(({ faction }) => faction === 2)!;
  removeFromCity(state, ally, [434, 70]);
  const donor = state.armies.find(({ faction }) => faction === 1)!;
  removeFromCity(state, donor, [390, 102]);
  const target = state.cities.find(({ id }) => id === 'P03')!;
  target.owner = 3;
  refreshRealmSight(state);

  let staged = advanceRealmBot(state);
  expect(staged.botLandOperations?.[1]).toMatchObject({ kind: 'allied-offensive', cityId: target.id, supporter: donor.id, enemy: 3, ally: 2 });
  staged = actRealm(staged, { type: 'end-turn' }).state;
  expect(staged.turn).toBe(2);
  const battle = actRealm(staged, { type: 'assault', armyId: ally.id, cityId: target.id });
  expect(battle.error).toBeUndefined();
  if (battle.state.pending?.kind !== 'land') throw new Error('Expected an allied siege assault.');
  expect(battle.state.pending.battle.reinforcements).toContainEqual(expect.objectContaining({ armyId: donor.id, faction: 1, allied: true }));
});

it('prioritizes a later, more distant allied town under siege over a nearer threatened town', () => {
  const state = campaign();
  expect(declareWar(state.diplomacy, 1, 3).ok).toBe(true);
  expect(declareWar(state.diplomacy, 2, 3).ok).toBe(true);
  expect(offerAgreement(state.diplomacy, 1, 2, 'alliance').ok).toBe(true);
  expect(respondToAgreement(state.diplomacy, 2, state.diplomacy.pending!.id, true).ok).toBe(true);
  const report = realmDiplomaticIntel(state, 2, 2, 3)!;
  state.diplomaticIntel = { meetings: [], observers: { 1: { leads: [], results: [], reports: {
    '2/3': { order: 1, intel: { ...report, source: 'report' } },
  } } } };
  const donor = state.armies.find(({ faction }) => faction === 1)!;
  const enemy = state.armies.find(({ faction }) => faction === 3)!;
  removeFromCity(state, donor, [338, 96]);
  removeFromCity(state, enemy, [399, 138]);
  const nearer = state.cities.find(({ id }) => id === 'P01')!;
  const farther = state.cities.find(({ id }) => id === 'P02')!;
  nearer.owner = 2;
  farther.owner = 2;
  const siegeArmy: RealmArmy = { ...enemy, id: 'later-front', position: [292, 71], commanderId: '', units: troops('later-front', 4) };
  state.armies.push(siegeArmy);
  refreshRealmSight(state);
  expect(distance(donor.position, province(nearer.id).gate)).toBeLessThan(distance(donor.position, province(farther.id).gate));

  const withoutSiege = advanceRealmBot(state);
  expect(withoutSiege.botLandOperations?.[1]).toMatchObject({ kind: 'allied-defence', cityId: nearer.id, supporter: donor.id });
  farther.siegeArmyId = siegeArmy.id;
  siegeArmy.siegeCityId = farther.id;
  refreshRealmSight(state);

  const withSiege = advanceRealmBot(state);
  expect(withSiege.botLandOperations?.[1]).toMatchObject({ kind: 'allied-defence', cityId: farther.id, supporter: donor.id });
  const reserve = withSiege.armies.find(({ id }) => id === donor.id)!;
  expect(reserve.position).not.toEqual(donor.position);
  expect(authorizedRealmRoute(withSiege, 1, reserve.position, province(farther.id).gate, 2)!.cost).toBeLessThan(MAX_RELIEF_COST);
});

it('honours a city-specific aid pledge without opening the beneficiary border or stationing permanently', () => {
  const state = campaign();
  expect(declareWar(state.diplomacy, 1, 3).ok).toBe(true);
  expect(declareWar(state.diplomacy, 2, 3).ok).toBe(true);
  const city = state.cities.find(({ id }) => id === 'P02')!;
  city.owner = 2;
  const donor = state.armies.find(({ faction }) => faction === 1)!;
  removeFromCity(state, donor, [347, 108]);
  const enemy = state.armies.find(({ faction }) => faction === 3)!;
  removeFromCity(state, enemy, [292, 71]);
  state.landAidPledges = [{ donor: 1, beneficiary: 2, enemy: 3, cityId: city.id, expiresRound: 4 }];
  refreshRealmSight(state);
  expect(canEnterLand(state.diplomacy, 1, 2)).toBe(false);

  const staged = advanceRealmBot(state);
  expect(staged.botLandOperations?.[1]).toMatchObject({ kind: 'allied-defence', cityId: city.id, supporter: donor.id });
  const reserve = staged.armies.find(({ id }) => id === donor.id)!;
  expect(reserve.cityId).toBeNull();
  expect(reserve.faction).toBe(1);
  expect(authorizedRealmRoute(staged, 1, reserve.position, province(city.id).gate, 2)!.cost).toBeLessThan(MAX_RELIEF_COST);
  expect(canEnterLand(staged.diplomacy, 1, 2)).toBe(false);

  staged.turn = 3;
  const action = { type: 'assault', armyId: enemy.id, cityId: city.id } as const;
  const battle = actRealm(staged, action);
  expect(battle.error).toBeUndefined();
  if (battle.state.pending?.kind !== 'land') throw new Error('Expected an attack on the pledged city.');
  expect(battle.state.pending.battle.reinforcements).toContainEqual(expect.objectContaining({ armyId: donor.id, side: 'defender', allied: true }));
  const expired = actRealm({ ...staged, landAidPledges: [{ ...staged.landAidPledges![0], expiresRound: staged.round - 1 }] }, action);
  expect(expired.error).toBeUndefined();
  if (expired.state.pending?.kind !== 'land') throw new Error('Expected the same attack without assistance.');
  expect(expired.state.pending.battle.reinforcements?.some(({ armyId }) => armyId === donor.id)).not.toBe(true);
});
