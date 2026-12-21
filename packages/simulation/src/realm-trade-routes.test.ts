import { expect, it } from 'vitest';
import { atlas, landCost } from './atlas';
import { diplomaticStatus, getDiplomaticPair, relationship } from './diplomacy';
import { waterLineCost } from './naval';
import { actRealm, advanceRealmBot, createRealm, realmIncome } from './realm';
import type { RealmAction, RealmState } from './realm';
import { advanceRealmTradeContracts } from './realm-commerce';
import { realmSightAreas } from './realm-intel';
import { collectRealmTradeRoutes, realmTradeRouteOptions, realmTradeRoutes, realmVassalTradeLevy } from './realm-trade-routes';

const scenario = (player = 1) => createRealm({ player, campaignStart: { mode: 'scenario', seed: 0 } });
const faction = (state: RealmState, id: number) => state.factions.find((item) => item.id === id)!;
const site = (id: string) => atlas.provinces.find((item) => item.id === id)!;
function act(realm: RealmState, action: RealmAction) {
  const result = actRealm(realm, action);
  expect(result.error).toBeUndefined();
  return result.state;
}

it('uses legal road and sea paths and clips foreign routes to currently visible sections', () => {
  const state = scenario();
  const routes = realmTradeRoutes(state);
  const land = routes.filter(({ mode }) => mode === 'land');
  expect(land.length).toBeGreaterThan(0);
  for (const { points, fromCityId, toCityId } of land) {
    expect(points[0]).toEqual(site(fromCityId!).gate);
    expect(points.at(-1)).toEqual(site(toCityId!).gate);
    expect(points.every((point) => Number.isFinite(landCost(point)))).toBe(true);
  }
  const voyage = routes.filter(({ mode, owner }) => mode === 'sea' && owner === 3)
    .find(({ points }) => points.some((point) => Math.hypot(point[0] - points[0][0], point[1] - points[0][1]) > 75))!;
  expect(voyage).toBeDefined();
  expect(realmTradeRoutes(state, 1).some(({ id }) => id === voyage.id)).toBe(false);
  const fleet = state.fleets.find(({ faction }) => faction === 1)!;
  fleet.position = voyage.points.find((point) => Math.hypot(point[0] - voyage.points[0][0], point[1] - voyage.points[0][1]) > 75)!;
  const projected = realmTradeRoutes(state, 1).find(({ id }) => id === voyage.id)!;
  expect(projected.fromCityId).toBeUndefined();
  expect(projected.points).toEqual(projected.segments[0]);
  const sight = realmSightAreas(state, 1);
  expect(projected.segments.flat().every((point) => sight.some((a) => Math.hypot(point[0] - a.point[0], point[1] - a.point[1]) <= a.range + 0.0001))).toBe(true);
  expect(realmTradeRouteOptions(state, projected, fleet.id)).toMatchObject({ tribute: undefined, raid: undefined });
});

it('collects land tribute once from the owner and releases an army that leaves its station', () => {
  let state = scenario();
  const army = state.armies.find(({ faction }) => faction === 1)!;
  const route = realmTradeRoutes(state).find(({ mode, owner }) => mode === 'land' && owner === 5)!;
  const point = route.points[1];
  army.cityId = null;
  army.position = point;
  army.marchOrder = { target: route.points.at(-1)!, route: { cost: 1, segmentCosts: [1], points: [point, route.points.at(-1)!] } };
  army.dispatch = { departureTurn: 1, destinationArmyId: 'target' };
  state.cities.find(({ id }) => id === 'P01')!.armyId = null;
  getDiplomaticPair(state.diplomacy, 1, 5)!.treaties.push({ kind: 'passage', signedRound: 1, grantor: 5 });
  const attitude = relationship(state.diplomacy, 5, 1);
  state = act(state, { type: 'intercept-trade-route', routeId: route.id, groupId: army.id, method: 'tribute' });
  const armyAfter = state.armies.find(({ id }) => id === army.id)!;
  expect(armyAfter.movement).toBe(army.movement - 10);
  expect(armyAfter.marchOrder).toBeUndefined();
  expect(armyAfter.dispatch).toBeUndefined();
  expect(relationship(state.diplomacy, 5, 1)).toBe(attitude - 18);
  const expected = Math.max(1, Math.floor(route.flow.gold / 4));
  const from = faction(state, 5).gold;
  const to = faction(state, 1).gold;
  const ledger = realmIncome(state, 5);
  collectRealmTradeRoutes(state, 5, ledger);
  collectRealmTradeRoutes(state, 5, ledger);
  expect(ledger.tradeTributePaid).toBe(expected);
  expect(faction(state, 5).gold).toBe(from - expected);
  expect(faction(state, 1).gold).toBe(to + expected);
  armyAfter.position = route.points.at(-1)!;
  expect(act(state, { type: 'acknowledge-campaign-start' }).tradeInterceptions).toHaveLength(0);
});

it('protects own, allied and vassal routes and divides a signed contract cargo without duplication', () => {
  let state = createRealm({ player: 1, opponents: [5, 6] });
  faction(state, 5).stock!.timber = 100;
  state = act(state, { type: 'sign-trade-contract', cityId: 'P01', partnerId: 5, partnerPortId: 'P17', commodity: 'timber', direction: 'buy', deliveries: 3 });
  const contract = state.tradeContracts![0];
  const route = realmTradeRoutes(state).find(({ kind }) => kind === 'contract')!;
  expect(route.points[0]).toEqual(site('P17').dock);
  expect(route.points.at(-1)).toEqual(site('P01').dock);
  expect(route.points.slice(1).every((point, index) => Number.isFinite(waterLineCost(route.points[index], point)))).toBe(true);
  const command = { type: 'intercept-trade-route', routeId: route.id, method: 'raid' } as const;
  expect(actRealm(state, { ...command, groupId: state.fleets[0].id }).error).toContain('Ваш торговый');
  state.turn = 6;
  const fleet = state.fleets.find(({ faction }) => faction === 6)!;
  fleet.position = route.points[Math.floor(route.points.length / 2)];
  fleet.movement = 35;
  const pair = getDiplomaticPair(state.diplomacy, 1, 6)!;
  pair.treaties.push({ kind: 'alliance', signedRound: 1 });
  expect(actRealm(state, { ...command, groupId: fleet.id }).error).toContain('союзника');
  pair.treaties = [];
  state.diplomacy.vassalages = [{ sinceRound: 1, suzerain: 5, vassal: 6 }];
  expect(actRealm(state, { ...command, groupId: fleet.id }).error).toContain('Вассальная связь');
  state.diplomacy.vassalages = [];
  state = act(state, { ...command, groupId: fleet.id });
  const saved = JSON.parse(JSON.stringify(state)) as RealmState;
  const stocks = [1, 5, 6].map((id) => faction(saved, id).stock!.timber);
  const stolen = Math.floor(contract.amount / 2);
  faction(saved, 1).turns++;
  expect(advanceRealmTradeContracts(saved, 1)).toHaveLength(1);
  expect(advanceRealmTradeContracts(saved, 1)).toHaveLength(0);
  expect([1, 5, 6].map((id, index) => faction(saved, id).stock!.timber - stocks[index])).toEqual([contract.amount - stolen, -contract.amount, stolen]);
  expect(act(saved, { type: 'lift-trade-interception', routeId: route.id }).tradeInterceptions).toHaveLength(0);
});

it('collects and cancels a share of vassal trade and lets a stronger bot retaliate against a peacetime raider', () => {
  let state = scenario(2);
  state = act(state, { type: 'set-vassal-trade-levy', target: 1, percent: 20 });
  expect(realmVassalTradeLevy(state, 1)).toEqual({ percent: 20 });
  expect(state.firstOrder).toBe(false);
  const ledger = realmIncome(state, 1);
  collectRealmTradeRoutes(state, 1, ledger);
  expect(ledger.tradeLevyPaid).toBeGreaterThan(0);
  state = act(state, { type: 'set-vassal-trade-levy', target: 1, percent: 0 });
  expect(realmVassalTradeLevy(state, 1)).toEqual({ percent: 0 });

  state = createRealm({ player: 1, opponents: [5] });
  const route = realmTradeRoutes(state).find(({ mode, owner }) => mode === 'sea' && owner === 5)!;
  const fleet = state.fleets.find(({ faction }) => faction === 1)!;
  const [dock, next] = route.points;
  const step = Math.min(1, 15 / Math.hypot(next[0] - dock[0], next[1] - dock[1]));
  fleet.position = [dock[0] + (next[0] - dock[0]) * step, dock[1] + (next[1] - dock[1]) * step];
  fleet.ships.pop();
  state = act(state, { type: 'intercept-trade-route', routeId: route.id, groupId: fleet.id, method: 'raid' });
  state = act(state, { type: 'end-turn' });
  expect(diplomaticStatus(state.diplomacy, 1, 5)).toBe('peace');
  expect(diplomaticStatus(advanceRealmBot(state).diplomacy, 1, 5)).toBe('war');
});
