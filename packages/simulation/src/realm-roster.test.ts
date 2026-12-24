import { expect, it } from 'vitest';
import { atlas, waterCost } from './atlas';
import { heroForGroup, realmFoundingCommanders } from './heroes';
import { actRealm, advanceRealmBot, createRealm } from './realm';
import { realmDynastyView, realmFoundingRuler } from './realm-dynasty';
import { realmProvinceEventChoices } from './realm-events';
import { realmCityKind, realmCityYield } from './realm-model';
import type { RealmAction, RealmState } from './realm-model';

const chartered = [
  [7, 'P28', 'Rustle', 'Sedge'],
  [8, 'P48', 'Longbill', 'Shoal'],
  [9, 'P25', 'Riverchaser', 'Wavecutter'],
] as const;
const olderRoster = [1, 2, 3, 4, 5, 6];

function act(state: RealmState, action: RealmAction) {
  const result = actRealm(state, action);
  expect(result.error).toBeUndefined();
  return result.state;
}

function endTurn(state: RealmState) {
  if (state.turn === state.player) for (const { id } of realmProvinceEventChoices(state)) {
    state = act(state, { type: 'answer-province-event', eventId: id, choice: 'decline' });
  }
  return act(state, { type: 'end-turn' });
}

it('gives all 24 factions an opening, and the new seats the same rules as existing capitals', () => {
  let state = createRealm({ player: 9, campaignStart: { mode: 'scenario', seed: 0 } });
  const ids = Array.from({ length: 24 }, (_, i) => i + 1);
  expect(state.factions.map(({ id }) => id)).toEqual(ids);
  expect(state.queue).toEqual([...ids.filter((id) => id >= 9), ...ids.filter((id) => id < 9)]);
  expect(Object.keys(state.diplomacy.pairs)).toHaveLength(276);
  expect(state.dynasties).toHaveLength(24);
  for (const { id, capital } of atlas.factions) {
    const minor = id >= 7;
    const place = atlas.provinces.find(({ id }) => id === capital)!;
    const homes = state.cities.filter(({ owner }) => owner === id);
    const army = state.armies.find(({ faction }) => faction === id)!;
    const fleet = state.fleets.find(({ faction }) => faction === id);
    const commanders = realmFoundingCommanders(id)!;
    expect(homes).toHaveLength(minor ? 1 : 6);
    expect(homes.some(({ id }) => id === capital)).toBe(true);
    expect(army.units).toHaveLength(minor ? place.dock ? 1 : 2 : 4);
    expect(fleet?.position).toEqual(place.dock ?? undefined);
    expect(fleet?.ships.length).toBe(place.dock ? minor ? 1 : 2 : undefined);
    expect(heroForGroup(state.heroes, army.id)?.name).toBe(commanders.general);
    expect(realmDynastyView(state, id, id)?.ruler).toEqual(realmFoundingRuler(id));
    expect(realmFoundingRuler(id)?.name).not.toBe(commanders.general);
    if (fleet) expect(heroForGroup(state.heroes, fleet.id)?.name).toBe(commanders.admiral);
  }
  for (const [id, capital, general, admiral] of chartered) {
    const side = state.factions.find((faction) => faction.id === id)!;
    const site = atlas.provinces.find(({ id }) => id === capital)!;
    const city = state.cities.find(({ id }) => id === capital)!;
    const army = state.armies.find(({ faction }) => faction === id)!;
    const fleet = state.fleets.find(({ faction }) => faction === id)!;
    expect(state.campaignStart?.roles[id]).toBe('minor');
    expect(city).toMatchObject({ owner: id, capitalSeat: true, armyId: army.id, development: { level: 3, districts: { works: 1, walls: 1, barracks: 2 } } });
    expect(realmCityYield[realmCityKind(city, site.type)]).toEqual(realmCityYield.capital);
    expect(city.garrison.map(({ kind }) => kind)).toEqual(['P', 'B', 'H']);
    expect(army.units.map(({ kind }) => kind)).toEqual(['L']);
    expect(army.position).toEqual(site.gate);
    expect(heroForGroup(state.heroes, army.id)?.name).toBe(general);
    expect(fleet.position).toEqual(site.dock);
    expect(Number.isFinite(waterCost(fleet.position))).toBe(true);
    expect(fleet.ships).toHaveLength(1);
    expect(heroForGroup(state.heroes, fleet.id)?.name).toBe(admiral);
    expect(side.stock?.food).toBeGreaterThan(0);
  }

  state = act(state, { type: 'acknowledge-campaign-start' });
  const restored = JSON.parse(JSON.stringify(state)) as RealmState;
  expect(restored).toEqual(state);
  state = restored;
  for (const id of restored.queue) {
    expect(state.turn).toBe(id);
    if (id === 7 || id === 8) {
      const general = state.heroes.heroes.find(({ factionId, profession }) => factionId === id && profession === 'general')!;
      general.experience = 3;
      state.botActions = 1;
      const next = advanceRealmBot(state);
      const trained = next.heroes.heroes.find(({ id }) => id === general.id)!;
      expect(trained.skills.logistics + trained.skills.profession).toBe(1);
      state = next;
    }
    state = endTurn(state);
  }
  expect(state.round).toBe(2);
  expect(state.factions.every(({ turns }) => turns >= 1)).toBe(true);
}, 25_000);

it('preserves a legacy default roster and never inserts new factions into an older save', () => {
  const state = createRealm({ player: 1 });
  const restored = JSON.parse(JSON.stringify(state)) as RealmState;
  const advanced = endTurn(restored);
  expect(advanced.factions.map(({ id }) => id)).toEqual(olderRoster);
  expect(advanced.diplomacy.factionIds).toEqual(olderRoster);
  expect(advanced.heroes.heroes.every(({ factionId }) => olderRoster.includes(factionId))).toBe(true);
  expect(advanced.cities.some(({ capitalSeat }) => capitalSeat)).toBe(false);
});
