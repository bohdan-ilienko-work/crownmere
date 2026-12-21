import { expect, it } from 'vitest';
import { worldForestAt } from './atlas';
import type { Point } from './atlas';
import { getDiplomaticPair } from './diplomacy';
import { createRealm, forecastRealmTrade, planRealmMarch, realmAgreementForecast } from './realm';
import { transferRealmCity } from './realm-combat';
import { realmCityIntel, realmSightAreas, realmVisibleLog, realmVisibleTo, refreshRealmSight } from './realm-intel';
import { province } from './realm-land';
import type { RealmState } from './realm-model';

const city = (state: RealmState, id: string) => state.cities.find((entry) => entry.id === id)!;
const army = (state: RealmState, faction: number) => state.armies.find((entry) => entry.faction === faction)!;

it('remembers the last witnessed owner and round without exposing an unseen transfer, force or log entry', () => {
  const state = createRealm({ player: 1, opponents: [2, 3] });
  const port = city(state, 'P05');
  const gate = province(port.id).gate;
  const observer = army(state, 1);
  const home = observer.position;
  expect(realmCityIntel(state, 1, 'P01')).toMatchObject({ status: 'live', owner: 1, source: 'own' });
  expect(realmCityIntel(state, 1, port.id)).toEqual({ status: 'unknown', owner: undefined });
  observer.position = province('P03').gate;
  expect(realmCityIntel(state, 1, 'P03')).toMatchObject({ status: 'live', owner: null, source: 'vision' });

  observer.position = gate;
  refreshRealmSight(state);
  expect(realmCityIntel(state, 1, port.id)).toMatchObject({ status: 'live', owner: 2, source: 'vision', details: { gate: 100 } });
  observer.position = home;
  state.round = 3;
  transferRealmCity(state, port, 3, 'unobserved-transfer');
  refreshRealmSight(state);
  const restored = JSON.parse(JSON.stringify(state)) as RealmState;
  expect(realmCityIntel(restored, 1, port.id)).toEqual({ status: 'remembered', owner: 2, source: 'vision', round: 1, age: 2 });
  expect(realmVisibleLog(restored, 1).some(({ type }) => type === 'capture')).toBe(false);
  expect(realmVisibleLog(restored, 2).some(({ type }) => type === 'capture')).toBe(true);
  expect(forecastRealmTrade(restored, 3, 1).voyages).toEqual([]);

  army(restored, 1).position = gate;
  refreshRealmSight(restored);
  expect(realmCityIntel(restored, 1, port.id)).toMatchObject({ status: 'live', owner: 3, round: 3 });
});

it('tells a former owner who captured a distant city while keeping a later unseen transfer hidden', () => {
  const state = createRealm({ player: 1, opponents: [2, 3] });
  const port = city(state, 'P05');
  const gate = province(port.id).gate;
  port.owner = 1;
  refreshRealmSight(state);
  expect(realmCityIntel(state, 1, port.id)).toMatchObject({ status: 'live', owner: 1, source: 'own' });
  const stale = state.cityIntel![1][port.id];

  state.round = 2;
  transferRealmCity(state, port, 2, 'lost-at-a-distance');
  expect(realmVisibleTo(state, 1, gate)).toBe(false);
  expect(realmCityIntel(state, 1, port.id)).toEqual({ status: 'remembered', owner: 2, source: 'capture', round: 2, age: 0 });
  expect(state.seen[1].some(({ id, kind }) => id === port.id && kind === 'garrison')).toBe(false);
  refreshRealmSight(state);

  state.round = 4;
  transferRealmCity(state, port, 3, 'unseen-recapture');
  refreshRealmSight(state);
  expect(realmCityIntel(state, 1, port.id)).toEqual({ status: 'remembered', owner: 2, source: 'capture', round: 2, age: 2 });
  expect(realmVisibleLog(state, 1).filter(({ provinceId, capture }) => provinceId === port.id && capture).map(({ capture }) => capture?.to)).toEqual([2]);

  const legacy = JSON.parse(JSON.stringify(state)) as RealmState;
  legacy.cityIntel![1][port.id] = stale;
  expect(realmCityIntel(legacy, 1, port.id)).toEqual({ status: 'remembered', owner: 2, source: 'capture', round: 2, age: 2 });
  refreshRealmSight(legacy);
  expect(legacy.cityIntel![1][port.id]).toEqual({ owner: 2, source: 'capture', round: 2 });

  // A legacy save without the relevant dispatch must not infer the hidden owner.
  legacy.cityIntel![1][port.id] = stale;
  legacy.log = legacy.log.filter(({ capture }) => capture?.from !== 1);
  expect(realmCityIntel(legacy, 1, port.id)).toEqual({ status: 'unknown', owner: undefined });
  refreshRealmSight(legacy);
  expect(legacy.cityIntel![1][port.id]).toBeUndefined();
});

it('shares current ownership with trade partners and real sight with allies', () => {
  const state = createRealm({ player: 1, opponents: [2, 3] });
  const remote = city(state, 'P05');
  const gate = province(remote.id).gate;
  const visitor = army(state, 3);
  visitor.position = [gate[0] + 8, gate[1]];
  visitor.cityId = null;
  const pair = getDiplomaticPair(state.diplomacy, 1, 2)!;
  pair.treaties.push({ kind: 'trade', signedRound: state.round });
  refreshRealmSight(state);
  expect(realmCityIntel(state, 1, remote.id)).toMatchObject({ status: 'live', owner: 2, source: 'trade', details: undefined });
  expect(realmSightAreas(state, 1).every(({ faction }) => faction === 1)).toBe(true);
  expect(state.seen[1].some(({ id }) => id === visitor.id)).toBe(false);
  expect(forecastRealmTrade(state, 2, 1).voyages.map(({ portId }) => portId)).toContain(remote.id);

  pair.treaties.push({ kind: 'alliance', signedRound: state.round });
  refreshRealmSight(state);
  expect(realmCityIntel(state, 1, remote.id)).toMatchObject({ status: 'live', owner: 2, source: 'alliance', details: { garrison: 300 } });
  expect(realmSightAreas(state, 1).some(({ faction }) => faction === 2)).toBe(true);
  expect(state.seen[1].find(({ id }) => id === visitor.id)).toMatchObject({ position: visitor.position, visible: true, owner: 3 });

  pair.treaties = pair.treaties.filter(({ kind }) => kind !== 'alliance');
  visitor.position = province('P09').gate;
  refreshRealmSight(state);
  expect(realmCityIntel(state, 1, remote.id)).toMatchObject({ status: 'live', owner: 2, source: 'trade' });
  expect(state.seen[1].find(({ id }) => id === visitor.id)).toMatchObject({ position: [gate[0] + 8, gate[1]], visible: false });
});

it('uses finite army vision with woodland concealment and no sight from held or embarked groups', () => {
  const state = createRealm({ player: 1, opponents: [2, 5] });
  const hideout: Point = [380, 86];
  expect(worldForestAt(hideout)).toBe(true);
  state.agents = [];
  for (const owned of state.cities) if (owned.owner === 1) owned.owner = null;
  state.fleets.find(({ faction }) => faction === 1)!.held = true;
  const observer = army(state, 1);
  observer.position = [hideout[0] - 48, hideout[1]];
  const ordinary = army(state, 2);
  const triton = army(state, 5);
  for (const target of [ordinary, triton]) { target.position = hideout; target.cityId = null; }
  expect(realmVisibleTo(state, 1, hideout)).toBe(true);
  expect(realmVisibleTo(state, 1, [hideout[0] + 1, hideout[1]])).toBe(false);
  refreshRealmSight(state);
  expect(state.seen[1].some(({ id }) => [ordinary.id, triton.id].includes(id))).toBe(false);
  observer.position = [hideout[0] - 45, hideout[1]];
  refreshRealmSight(state);
  expect(state.seen[1].some(({ id, visible }) => id === ordinary.id && visible)).toBe(true);
  expect(state.seen[1].some(({ id, visible }) => id === triton.id && visible)).toBe(false);
  observer.position = [hideout[0] - 42, hideout[1]];
  refreshRealmSight(state);
  expect(state.seen[1].some(({ id, visible }) => id === triton.id && visible)).toBe(true);
  observer.embarkedOn = 'carrier';
  expect(realmSightAreas(state, 1)).toEqual([]);
});

it('limits ninja network intel to its target city and distinguishes it from local agent eyesight', () => {
  const state = createRealm({ player: 1, opponents: [2, 3] });
  const target = city(state, 'P05');
  const gate = province(target.id).gate;
  const ninja = { id: 'hidden-network', faction: 1, kind: 'ninja' as const, position: [gate[0] - 25, gate[1]] as Point, movement: 0, experience: 0 };
  state.agents = [ninja];
  state.agentNetworks = [{ agentId: ninja.id, faction: 1, cityId: target.id, kind: 'network', throughRound: 3 }];
  refreshRealmSight(state);
  expect(realmSightAreas(state, 1)).toContainEqual({ point: ninja.position, range: 10, faction: 1 });
  expect(realmVisibleTo(state, 1, gate)).toBe(false);
  expect(realmCityIntel(state, 1, target.id)).toMatchObject({ status: 'live', owner: 2, source: 'spy', details: { gate: 100 } });
  expect(realmCityIntel(state, 1, 'P06').status).toBe('unknown');
  expect(state.seen[1].some(({ id, visible }) => id === army(state, 2).id && visible)).toBe(false);
  state.round = 4;
  refreshRealmSight(state);
  expect(realmCityIntel(state, 1, target.id)).toEqual({ status: 'remembered', owner: 2, source: 'spy', round: 1, age: 3 });
});

it('does not use a hidden transfer when previewing land routes, foreign ports or council forecasts', () => {
  const state = createRealm({ player: 1, opponents: [2, 5] });
  const hidden = city(state, 'P17');
  const gate = province(hidden.id).gate;
  expect(realmCityIntel(state, 1, hidden.id).status).toBe('unknown');
  const traveler = army(state, 1);
  traveler.movement = 600;
  const march = planRealmMarch(state, traveler.id, gate);
  expect(march).not.toBeNull();
  const forecast = realmAgreementForecast(state, 5, 1, undefined, 1);
  const trade = forecastRealmTrade(state, 5, 1);
  hidden.owner = 2;
  refreshRealmSight(state);
  expect(realmCityIntel(state, 1, hidden.id).status).toBe('unknown');
  expect(planRealmMarch(state, traveler.id, gate)).toEqual(march);
  expect(realmAgreementForecast(state, 5, 1, undefined, 1)).toEqual(forecast);
  expect(forecastRealmTrade(state, 5, 1)).toEqual(trade);
});
