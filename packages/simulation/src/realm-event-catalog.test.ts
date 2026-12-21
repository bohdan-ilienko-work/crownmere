import { atlas } from './atlas';
import { expect, it } from 'vitest';
import { actRealm, advanceRealmBot, createRealm, realmIncome } from './realm';
import type { RealmAction, RealmState } from './realm';
import { immediateProvinceEffects, realmProvinceEventCatalog } from './realm-event-catalog';
import { advanceRealmProvinceEvents, applyRealmFoodAndGrowth, provinceWeather, realmProvinceEffectValue, realmProvinceEventChoices,
  realmProvinceEventEffects } from './realm-events';
import type { RealmProvinceEventOffer } from './realm-events';

const player = (state: RealmState) => state.factions.find(({ id }) => id === state.player)!;
function act(state: RealmState, action: RealmAction) {
  const result = actRealm(state, action);
  expect(result.error).toBeUndefined();
  return result.state;
}
function offer(kind: string, faction = 1, cityId = 'P01'): RealmProvinceEventOffer {
  const entry = realmProvinceEventCatalog.find((item) => item.kind === kind)!;
  return { ...entry, id: 'province-fixture', faction, cityId, cost: entry.cost ?? 0 };
}

it('provides dozens of distinct events with timed effects and paid masters sampled deterministically', () => {
  expect(realmProvinceEventCatalog.length).toBeGreaterThanOrEqual(36);
  expect(new Set(realmProvinceEventCatalog.map(({ kind }) => kind)).size).toBe(realmProvinceEventCatalog.length);
  const specialists = realmProvinceEventCatalog.filter((item) => (item.cost ?? 0) > 0);
  expect(specialists.length).toBeGreaterThanOrEqual(12);
  expect(specialists.every(({ turns, effects }) => turns > 1 && effects.some(({ kind }) => !immediateProvinceEffects.includes(kind)))).toBe(true);
  const state = createRealm({ player: 1, campaignStart: { mode: 'random', seed: 479 } });
  const other = JSON.parse(JSON.stringify(state)) as RealmState;
  const seen = new Set<string>();
  for (let round = 2; round < 32; round++) {
    for (const sample of [state, other]) {
      sample.round = round;
      for (const faction of sample.factions) faction.turns = round;
      sample.eventsPending = [];
    }
    for (const { id } of state.factions) {
      const notices = advanceRealmProvinceEvents(state, id);
      expect(advanceRealmProvinceEvents(other, id)).toEqual(notices);
      expect(advanceRealmProvinceEvents(state, id)).toHaveLength(0);
      for (const entry of notices) if (entry.kind) seen.add(entry.kind);
    }
  }
  expect(seen.size).toBeGreaterThan(20);
  const forecast = (seed: number) => Array.from({ length: 12 }, (_, round) => provinceWeather('P01', round + 3, seed));
  expect(forecast(193)).toEqual(forecast(193));
  expect(forecast(193)).not.toEqual(forecast(650));
  const tutorial = createRealm({ player: 1, tutorial: true });
  tutorial.round = 30;
  player(tutorial).turns = 30;
  expect(advanceRealmProvinceEvents(tutorial, 1)).toHaveLength(0);
});

it('blocks ending a human turn until a master is decided, preserves the offer in a save, and never charges twice', () => {
  let state = createRealm({ player: 1, opponents: [5] });
  state.eventsPending = [offer('master-builder')];
  state = JSON.parse(JSON.stringify(state)) as RealmState;
  const [{ id, cost, turns, canAccept }] = realmProvinceEventChoices(state);
  const gold = player(state).gold;
  expect(canAccept).toBe(true);
  expect(realmProvinceEventChoices(state, 5)).toHaveLength(0);
  expect(actRealm(state, { type: 'end-turn' }).error).toContain('городском предложении');
  state = act(state, { type: 'answer-province-event', eventId: id, choice: 'accept' });
  expect(player(state).gold).toBe(gold - cost);
  expect(state.firstOrder).toBe(false);
  expect(state.log.at(-1)).toMatchObject({ type: 'event', provinceId: 'P01', eventKind: 'master-builder' });
  expect(realmProvinceEventChoices(state)).toHaveLength(0);
  expect(actRealm(state, { type: 'answer-province-event', eventId: id, choice: 'accept' }).state).toBe(state);
  const [effect] = realmProvinceEventEffects(state, 1, 'P01');
  expect(effect.startsTurn).toBe(player(state).turns + 1);
  expect(effect.throughTurn).toBe(effect.startsTurn + turns - 1);
  expect(realmProvinceEffectValue(state, 1, 'P01', 'construction-speed')).toBe(0);
  player(state).turns = effect.startsTurn;
  expect(realmProvinceEffectValue(state, 1, 'P01', 'construction-speed')).toBe(1);
  expect(realmProvinceEffectValue(state, 1, 'P01', 'construction-discount')).toBe(15);
  state = JSON.parse(JSON.stringify(state)) as RealmState;
  player(state).turns = effect.throughTurn + 1;
  expect(realmProvinceEffectValue(state, 1, 'P01', 'construction-speed')).toBe(0);
  expect(realmProvinceEventEffects(state, 1, 'P01')).toHaveLength(0);
});

it('applies timed food, growth and gold effects to actual ledgers and keeps them tied to the owner', () => {
  let state = createRealm({ player: 1, opponents: [5] });
  state.eventsPending = [offer('master-steward')];
  state = act(state, { type: 'answer-province-event', eventId: state.eventsPending![0].id, choice: 'accept' });
  const baseline = realmIncome(state, 1);
  player(state).turns++;
  const adjusted = realmIncome(state, 1);
  expect(adjusted.gold - baseline.gold).toBe(13);
  expect(adjusted.foodUse! - baseline.foodUse!).toBe(-1);
  state.round++;
  const stock = player(state).stock!.food;
  applyRealmFoodAndGrowth(state, 1);
  expect(player(state).stock!.food).toBe(stock - adjusted.foodUse!);
  state.cities.find(({ id }) => id === 'P01')!.owner = 5;
  expect(realmProvinceEventEffects(state, 1, 'P01')).toHaveLength(0);
  expect(realmProvinceEventEffects(state, 5, 'P01')).toHaveLength(0);
});

it('lets a broke player decline and has bots evaluate affordable offers before issuing orders', () => {
  let state = createRealm({ player: 1, opponents: [5] });
  state.eventsPending = [offer('master-builder'), { ...offer('master-steward', 5, 'P17'), id: 'bot-master' }];
  player(state).gold = 0;
  expect(realmProvinceEventChoices(state)[0]).toMatchObject({ canAccept: false });
  expect(actRealm(state, { type: 'answer-province-event', eventId: 'province-fixture', choice: 'accept' }).state).toBe(state);
  state = act(state, { type: 'answer-province-event', eventId: 'province-fixture', choice: 'decline' });
  expect(player(state).gold).toBe(0);
  state = act(state, { type: 'end-turn' });
  expect(state.turn).toBe(5);
  expect(state.eventsPending).toHaveLength(0);
  expect(realmProvinceEventEffects(state, 5)[0]).toMatchObject({ kind: 'master-steward', startsTurn: 2 });
  expect(advanceRealmBot(state)).not.toBe(state);
});

it('varies weather across seeded years, preserves the two-turn drought and skips coastal storms inland', () => {
  const year = (id: string, offset: number) => Array.from({ length: 12 }, (_, i) => provinceWeather(id, offset + 3 + i, 633));
  const inland = atlas.provinces.find(p => !p.dock)!.id;
  expect(year('P01', 0)).not.toEqual(year('P01', 12));
  for (let i = 0; i < 10; i++) {
    const season = year('P01', i * 12);
    expect(season.filter(e => e === 'drought')).toHaveLength(2);
    expect(season[season.indexOf('drought') + 1]).toBe('drought');
    expect(season.filter(e => e === 'storm')).toHaveLength(1);
    expect(year(inland, i * 12)).not.toContain('storm');
  }
});
