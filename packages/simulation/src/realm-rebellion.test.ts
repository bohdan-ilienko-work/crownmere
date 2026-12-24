import { describe, expect, it } from 'vitest';
import { findLandRoute, landCost, provinceAt } from './atlas';
import { autoResolveBattle } from './battle';
import { diplomaticStatus, relationship, vassalageBetween } from './diplomacy';
import { heroForGroup } from './heroes';
import { actRealm, advanceRealmBot, createRealm, realmBattleTerrain } from './realm';
import { realmDynastyView } from './realm-dynasty';
import { realmCommunityId, realmFactionIdentity } from './realm-faction-identity';
import { distance, province } from './realm-land';
import type { RealmAction, RealmState } from './realm-model';
import { advanceRealmUprisings, realmCityJustRevolted, realmUprisingOrder, revoltThreshold } from './realm-rebellion';
import { advanceRealmTurn, nextRealmOpener } from './realm-turn';
import { ringContains, ringDistance } from './settlement-fortifications';
import { planSettlement } from './settlement-plan';

const city = (state: RealmState, id = 'P04') => state.cities.find((entry) => entry.id === id)!;
const house = (state: RealmState, id: number) => state.factions.find((faction) => faction.id === id)!;

function send(state: RealmState, action: RealmAction) {
  const result = actRealm(state, action);
  expect(result.error).toBeUndefined();
  return result.state;
}

function advanceTo(state: RealmState, faction: number) {
  for (let attempt = 0; attempt < 8; attempt++) {
    advanceRealmTurn(state);
    if (state.turn === faction) return;
  }
  throw new Error(`Turn did not reach faction ${faction}`);
}

function discontentFixture() {
  const state = send(createRealm({ player: 1, opponents: [2] }), { type: 'set-tax-policy', rate: 'high' });
  const town = city(state);
  expect(town.owner).toBe(1);
  town.historicalOwners = [2];
  town.unrest = 96;
  house(state, 1).stock!.food = 200;
  for (const guard of town.garrison) guard.strength = 100;
  return state;
}

describe('province uprisings', () => {
  it('starts on the player turn, rallies outside the actual walls, and favors the previous owner', () => {
    const state = discontentFixture();
    const town = city(state);
    const outer = planSettlement(town);
    const walls = outer.fortifications?.perimeter ?? outer.court;
    const communityId = realmCommunityId(town.id, 2);
    advanceRealmTurn(state);
    expect(state.turn).toBe(2);
    expect(house(state, communityId)).toBeUndefined();

    advanceTo(state, 1);
    const community = house(state, communityId);
    const revolt = community.uprising!;
    expect(revolt).toMatchObject({ cityId: town.id, against: 1, startedRound: state.round });
    expect(realmFactionIdentity(communityId)?.capital).toBe(town.id);
    expect(realmDynastyView(state, communityId, communityId)).toBeUndefined();
    const army = state.armies.find(({ id }) => id === revolt.armyId)!;
    expect(army).toMatchObject({ cityId: null, siegeCityId: null, faction: communityId });
    expect(army.units.length).toBeGreaterThanOrEqual(3);
    expect(landCost(army.position)).toBeLessThan(Infinity);
    expect(provinceAt(army.position)?.id).toBe(town.id);
    expect(distance(army.position, province(town.id).gate)).toBeGreaterThanOrEqual(5);
    expect(ringContains(army.position, walls)).toBe(false);
    expect(ringDistance(army.position, walls)).toBeGreaterThanOrEqual(1);
    expect(findLandRoute(army.position, province(town.id).gate)).not.toBeNull();
    expect(town.owner).toBe(1);
    expect(town.unrest).toBe(38);
    expect(town.garrison.every(({ strength }) => strength === 76)).toBe(true);
    expect(realmCityJustRevolted(state, town.id)).toBe(true);
    expect(diplomaticStatus(state.diplomacy, communityId, 1)).toBe('war');
    expect(diplomaticStatus(state.diplomacy, communityId, 2)).toBe('peace');
    expect(relationship(state.diplomacy, communityId, 2)).toBeGreaterThan(0);
    expect(relationship(state.diplomacy, 2, communityId)).toBeGreaterThan(0);
    expect(relationship(state.diplomacy, communityId, 1)).toBeLessThan(0);
    expect(state.log.filter((event) => event.text.includes('rebels have left'))).toHaveLength(1);
  });

  it('uses the same own-turn lifecycle for an AI owner, including a garrison hit', () => {
    const state = createRealm({ player: 1, opponents: [2] });
    const town = city(state, 'P07');
    expect(town.owner).toBe(2);
    town.unrest = 98;
    town.taxOverride = { owner: 2, rate: 'high' };
    house(state, 2).stock!.food = 200;
    for (const guard of town.garrison) guard.strength = 100;
    const id = realmCommunityId(town.id, 2);
    expect(house(state, id)).toBeUndefined();
    const next = send(state, { type: 'end-turn' });
    expect(next.turn).toBe(2);
    expect(house(next, id).uprising).toMatchObject({ cityId: town.id, against: 2 });
    expect(city(next, town.id).garrison.every(({ strength }) => strength === 76)).toBe(true);
  });

  it('honors the threshold, persists cooldown, and renews a suppressed uprising after the cooldown', () => {
    let state = discontentFixture();
    const town = city(state);
    const communityId = realmCommunityId(town.id, 2);
    town.unrest = revoltThreshold - 1;
    advanceRealmUprisings(state, 1);
    expect(house(state, communityId)).toBeUndefined();
    town.unrest = revoltThreshold;
    advanceRealmUprisings(state, 2);
    expect(house(state, communityId)).toBeUndefined();
    advanceRealmUprisings(state, 1);
    const firstArmy = house(state, communityId).uprising!.armyId;
    const cooldown = town.uprisingCooldownThrough!;

    state = JSON.parse(JSON.stringify(state)) as RealmState;
    city(state).unrest = revoltThreshold;
    advanceRealmUprisings(state, 1);
    expect(state.armies.filter(({ faction }) => faction === communityId)).toHaveLength(1);
    expect(state.log.filter((event) => event.text.includes('rebels have left'))).toHaveLength(1);

    state.armies = state.armies.filter(({ id }) => id !== firstArmy);
    state = send(state, { type: 'set-tax-policy', rate: 'normal' });
    expect(house(state, communityId).eliminated).toBe(true);
    expect(state.diplomacy.factionIds).not.toContain(communityId);
    state.round = cooldown;
    advanceRealmUprisings(state, 1);
    expect(house(state, communityId).eliminated).toBe(true);
    state.round++;
    advanceRealmUprisings(state, 1);
    expect(house(state, communityId).eliminated).toBe(false);
    expect(house(state, communityId).uprising!.armyId).not.toBe(firstArmy);
    expect(state.factions.filter(({ id }) => id === communityId)).toHaveLength(1);
  });

  it('waits outside an existing siege and rotates multiple communities by faction id', () => {
    const state = discontentFixture();
    const town = city(state);
    town.unrest = revoltThreshold;
    advanceRealmUprisings(state, 1);
    const communityId = realmCommunityId(town.id, 2);
    const earlier = realmCommunityId('P01', 1);
    state.factions.push({ ...house(state, communityId), id: earlier, uprising: undefined });
    state.opener = 2;
    expect(nextRealmOpener(state)).toBe(earlier);

    const army = state.armies.find(({ id }) => id === house(state, communityId).uprising?.armyId)!;
    army.position = province(town.id).gate;
    army.movement = 100;
    state.turn = communityId;
    town.gate = 0;
    town.siegeArmyId = 'another-siege';
    expect(realmUprisingOrder(state)).toEqual({ type: 'end-turn' });
  });

  it('becomes independent and appoints a ruler after winning a real tactical assault', () => {
    let state = discontentFixture();
    advanceTo(state, 1);
    const town = city(state);
    const communityId = realmCommunityId(town.id, 2);
    const militia = house(state, communityId).uprising!.armyId;
    town.gate = 0;
    town.garrison = [{ id: `${town.id}-last-sentry`, strength: 8, kind: 'M' }];

    advanceTo(state, communityId);
    state = advanceRealmBot(state);
    if (!state.pending && state.turn === communityId) state = advanceRealmBot(state);
    const encounter = state.pending!;
    expect(encounter).toMatchObject({ kind: 'land', mode: 'assault', cityId: town.id,
      attackerFaction: communityId, defenderFaction: 1 });
    if (encounter.kind !== 'land') throw new Error('Expected the uprising assault to interrupt the player');
    expect(encounter.battle.units.some(({ side, id }) => side === 'defender' && id === `${town.id}-last-sentry`)).toBe(true);
    const battle = autoResolveBattle(encounter.battle, realmBattleTerrain(encounter));
    expect(battle.result?.winner).toBe('attacker');
    state = send(state, { type: 'answer-battle', choice: 'auto' });
    state = send(state, { type: 'apply-land-battle', battle });

    expect(city(state)).toMatchObject({ owner: communityId, loyalty: 64, unrest: 0 });
    expect(house(state, communityId).uprising?.foundedRound).toBe(state.round);
    expect(house(state, communityId).eliminated).toBe(false);
    expect(vassalageBetween(state.diplomacy, 1, communityId)).toBeUndefined();
    const ruler = realmDynastyView(state, communityId, communityId)!.ruler;
    expect(ruler?.name).toBeTruthy();
    expect(heroForGroup(state.heroes, militia)?.name).toBe(ruler?.name);
    expect(state.diplomacy.history.filter(({ kind }) => kind === 'rebel-independence')).toHaveLength(1);
    state = send(state, { type: 'apply-land-battle', battle });
    expect(state.diplomacy.history.filter(({ kind }) => kind === 'rebel-independence')).toHaveLength(1);
  });
});
