import { expect, it } from 'vitest';
import { actRealm, createRealm } from './realm';
import type { RealmAction, RealmState } from './realm';
import { advanceRealmTradeContracts, realmPortContractUsage } from './realm-commerce';

const buy = { type: 'sign-trade-contract', cityId: 'P01', partnerId: 5, partnerPortId: 'P17', commodity: 'timber', direction: 'buy', deliveries: 3 } as const;

function fixture() {
  const state = createRealm({ player: 1, opponents: [5] });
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
