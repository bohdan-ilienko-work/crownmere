import { expect, it } from 'vitest';
import { actRealm, createRealm, forecastRealmTrade, realmIncome } from './realm';
import type { RealmAction, RealmState } from './realm';
import { getDiplomaticPair, offerAgreement, relationship, respondToAgreement, treatyPartners } from './diplomacy';
import { advanceRealmTradeContracts, commodityTradeQuote, realmPortContractUsage, realmPortSpotUsage } from './realm-commerce';
import { realmCityIntel } from './realm-intel';
import { province } from './realm-land';
import { proposeRealmNegotiation, respondRealmNegotiation } from './realm-negotiation';

const buy = { type: 'sign-trade-contract', cityId: 'P01', partnerId: 5, partnerPortId: 'P17', commodity: 'timber', direction: 'buy', deliveries: 3 } as const;

function fixture(opponents = [5]) {
  const state = createRealm({ player: 1, opponents });
  for (const faction of state.factions) {
    faction.gold = 2000;
    faction.stock = { food: 200, timber: 200, stone: 200, iron: 200 };
  }
  return state;
}

function act(realm: RealmState, action: RealmAction) {
  const result = actRealm(realm, action);
  expect(result.error).toBeUndefined();
  return result.state;
}

it('takes the quoted price on signature and delivers once per buyer turn, including after reload', () => {
  const state = fixture();
  let signed = act(state, buy);
  const [contract] = signed.tradeContracts!;
  const cost = contract.payment + contract.shipping;
  const amount = contract.amount;
  expect(contract).toMatchObject({ attemptedTurn: 1, delivered: 1, status: 'active', partnerPortId: 'P17' });
  expect(signed.factions[0]).toMatchObject({ gold: state.factions[0].gold - cost, stock: { timber: 200 + amount } });
  expect(signed.factions[1]).toMatchObject({ gold: state.factions[1].gold + contract.payment, stock: { timber: 200 - amount } });
  expect(advanceRealmTradeContracts(signed, 1)).toHaveLength(0);
  signed = JSON.parse(JSON.stringify(signed)) as RealmState;
  signed.cities.find(({ id }) => id === 'P01')!.development!.marketLevel = 3;
  for (let i = 0; i < 10 && signed.tradeContracts![0].status !== 'completed'; i++) signed = act(signed, { type: 'end-turn' });
  expect(signed.tradeContracts![0]).toMatchObject({ amount, payment: contract.payment, shipping: contract.shipping, delivered: 3, status: 'completed' });
  expect(signed.log.filter(({ text }) => text.includes('поставка')).map(({ text }) => text)).toEqual([
    expect.stringContaining('поставка 1 из 3'), expect.stringContaining('поставка 2 из 3'), expect.stringContaining('поставка 3 из 3'),
  ]);
  expect(realmPortContractUsage(signed, 'P17')).toEqual({ active: 0, capacity: 2 });
});

it('reserves independent contract berths in both ports and keeps the separate spot trade', () => {
  let state = fixture();
  const home = () => state.cities.find(({ id }) => id === 'P01')!;
  const partner = () => state.cities.find(({ id }) => id === 'P17')!;
  home().development!.portLevel = 3;
  state = act(act(state, buy), { ...buy, commodity: 'iron', deliveries: 5 });
  expect(realmPortContractUsage(state, 'P01')).toEqual({ active: 2, capacity: 6 });
  expect(realmPortContractUsage(state, 'P17')).toEqual({ active: 2, capacity: 2 });
  expect(actRealm(state, buy).error).toContain('портах партнёра заняты');
  state = act(state, { type: 'trade-commodity', cityId: 'P01', partnerId: 5, commodity: 'food', direction: 'buy' });
  partner().development!.portLevel = 2;
  home().development!.portLevel = 1;
  expect(actRealm(state, buy).error).toContain('в вашем порту заняты');
  home().development!.portLevel = 3;
  state = act(state, { ...buy, commodity: 'stone', deliveries: 10 });
  expect(realmPortContractUsage(state, 'P17')).toEqual({ active: 3, capacity: 4 });
  state = act(state, { type: 'cancel-trade-contract', contractId: state.tradeContracts![0].id });
  expect(state.tradeContracts![0]).toMatchObject({ status: 'terminated', delivered: 1 });
  expect(realmPortContractUsage(state, 'P17')).toEqual({ active: 2, capacity: 4 });
});

it('pauses for blockade, lack of goods or money and resumes without catch-up charges', () => {
  const state = act(fixture(), buy);
  const contract = state.tradeContracts![0];
  const buyer = state.factions[0];
  const supplier = state.factions[1];
  const wallet = buyer.gold;
  const attempt = () => { buyer.turns++; return advanceRealmTradeContracts(state, buyer.id); };
  state.blockades.push({ portId: 'P17', fleetId: state.fleets[0].id });
  expect(attempt()[0].contract).toMatchObject({ status: 'paused', delivered: 1, reason: 'Один из портов блокирован.' });
  expect(buyer.gold).toBe(wallet);
  state.blockades = [];
  supplier.stock!.timber = 0;
  expect(attempt()[0].contract.reason).toBe('У поставщика мало товара.');
  supplier.stock!.timber = 100;
  buyer.gold = 0;
  expect(attempt()[0].contract.reason).toBe('Покупателю не хватает золота.');
  buyer.gold = wallet;
  expect(attempt()[0].contract).toMatchObject({ status: 'active', delivered: 2 });
  expect(buyer.gold).toBe(wallet - contract.payment - contract.shipping);
  expect(contract.reason).toBeUndefined();
});

it('breaks contracts when war starts or a signed port is lost', () => {
  const state = act(fixture(), buy);
  const war = act(state, { type: 'war', target: 5 });
  expect(war.tradeContracts![0]).toMatchObject({ delivered: 1, status: 'terminated', reason: 'Партнёры вступили в войну.' });
  expect(realmPortContractUsage(war, 'P01').active).toBe(0);
  state.cities.find(({ id }) => id === 'P17')!.owner = null;
  expect(advanceRealmTradeContracts(state, 1)[0].contract).toMatchObject({ status: 'terminated', reason: 'Один из портов утрачен.' });
  expect(realmPortContractUsage(state, 'P01').active).toBe(0);
});

it('allows simultaneous packaged and direct trade treaties, sharing port knowledge with each partner', () => {
  const state = fixture([2, 4, 5]);
  expect(offerAgreement(state.diplomacy, 1, 2, 'trade').ok).toBe(true);
  expect(respondToAgreement(state.diplomacy, 2, state.diplomacy.pending!.id, true).ok).toBe(true);
  expect(proposeRealmNegotiation(state, 1, 5, [{ kind: 'treaty', treaty: 'trade', duration: 5 }]).ok).toBe(true);
  expect(respondRealmNegotiation(state, 5, state.diplomacy.negotiation!.id, { kind: 'accept' }).ok).toBe(true);
  expect(treatyPartners(state.diplomacy, 1, 'trade')).toEqual([2, 5]);
  expect(realmCityIntel(state, 1, 'P05')).toMatchObject({ status: 'live', owner: 2, source: 'trade' });
  expect(realmCityIntel(state, 1, 'P17')).toMatchObject({ status: 'live', owner: 5 });
  expect(forecastRealmTrade(state, 1)).toMatchObject({ treatyIncome: 16, treatyPartners: [2, 5] });
  expect(forecastRealmTrade(state, 1, 4)).toMatchObject({ treatyIncome: 0, treatyPartners: [] });
  const before = [2, 5].map((id) => relationship(state.diplomacy, 1, id));
  expect(realmIncome(state, 1, true).treatyIncome).toBe(16);
  expect([2, 5].map((id) => relationship(state.diplomacy, 1, id))).toEqual(before.map((value) => value + 4));
  expect(realmIncome(state, 1, true).treatyIncome).toBe(16);
  expect([2, 5].map((id) => relationship(state.diplomacy, 1, id))).toEqual(before.map((value) => value + 4));
});

it('accepts distinct spot partners up to port capacity and keeps that usage across reload', () => {
  let state = fixture([2, 4, 5]);
  for (const id of [2, 4, 5]) getDiplomaticPair(state.diplomacy, 1, id)!.treaties.push({ kind: 'trade', signedRound: state.round });
  const order = { type: 'trade-commodity', cityId: 'P01', direction: 'buy', commodity: 'food' } as const;
  state = act(state, { ...order, partnerId: 5 });
  expect(actRealm(state, { ...order, partnerId: 5 }).error).toContain('уже провёл обмен');
  state = act(state, { ...order, partnerId: 2 });
  state = JSON.parse(JSON.stringify(state)) as RealmState;
  expect(realmPortSpotUsage(state, 'P01')).toEqual({ active: 2, capacity: 2 });
  expect(actRealm(state, { ...order, partnerId: 4 }).error).toContain('места для разовых обменов');
  state.cities.find(({ id }) => id === 'P01')!.development!.portLevel = 2;
  state = act(state, { ...order, partnerId: 4 });
  expect(realmPortSpotUsage(state, 'P01')).toEqual({ active: 3, capacity: 4 });
  expect(realmPortContractUsage(state, 'P01')).toEqual({ active: 0, capacity: 4 });
});

it('keeps an authorized besieged market open and pays distinct endpoint blockaders only on delivery', () => {
  let state = fixture([2, 3, 5]);
  const home = state.cities.find(({ id }) => id === 'P01')!;
  const sieger = state.armies.find(({ faction }) => faction === 2)!;
  const fleet = state.fleets.find(({ faction }) => faction === 3)!;
  getDiplomaticPair(state.diplomacy, 1, 2)!.status = 'war';
  getDiplomaticPair(state.diplomacy, 3, 5)!.status = 'war';
  home.siegeArmyId = sieger.id;
  home.servicesBlocked = true;
  sieger.siegeCityId = home.id;
  sieger.portBlockadePolicy = 'tribute';
  fleet.position = province('P17').dock!;
  state.blockades.push({ portId: 'P17', fleetId: fleet.id, policy: 'tribute' });
  state.seen[1].push({ id: fleet.id, kind: 'fleet', owner: fleet.faction, position: fleet.position, strength: 100, round: state.round, visible: true });
  const before = new Map(state.factions.map(({ id, gold }) => [id, gold]));
  const quote = commodityTradeQuote(state, buy, false)!;
  expect(quote.reason).toBeUndefined();
  expect(quote.blockadeToll).toBe(2 * Math.floor(quote.payment / 4));
  expect(state.factions.map(({ gold }) => gold)).toEqual([...before.values()]);
  state = act(state, buy);
  const contract = state.tradeContracts![0];
  const toll = Math.floor(contract.payment / 4);
  const gold = (id: number) => state.factions.find((faction) => faction.id === id)!.gold;
  expect(gold(2)).toBe(before.get(2)! + toll);
  expect(gold(3)).toBe(before.get(3)! + toll);
  expect(gold(5)).toBe(before.get(5)! + contract.payment - 2 * toll);
  const unchanged = [1, 2, 3, 5].map(gold);
  state.blockades[0].policy = 'closed';
  state.factions.find(({ id }) => id === 1)!.turns++;
  expect(advanceRealmTradeContracts(state, 1)[0].contract).toMatchObject({ status: 'paused', delivered: 1 });
  expect([1, 2, 3, 5].map(gold)).toEqual(unchanged);
});
