import { expect, it } from 'vitest';
import { advanceDiplomacy } from './diplomacy';
import type { NegotiationTerm } from './diplomacy';
import { provinceSpecialty } from './realm-development';
import { province } from './realm-land';
import type { RealmState } from './realm-model';
import { payRealmTributes, proposeRealmNegotiation, realmNegotiationQuote, respondRealmNegotiation, scoreRealmNegotiation } from './realm-negotiation';
import { actRealm, advanceRealmBot, createRealm } from './realm';

const side = (state: RealmState, id: number) => state.factions.find((faction) => faction.id === id)!;
const fixture = () => createRealm({ player: 1, opponents: [4] });
const foodTerm = (from: number, to: number, gold: number, turns = 2): NegotiationTerm => ({ kind: 'tribute', from, to, gold, turns, resource: 'food' });
const moneyTerm = (from: number, to: number, gold: number, turns = 2): NegotiationTerm => ({ kind: 'tribute', from, to, gold, turns });

function offer(state: RealmState, from: number, to: number, terms: NegotiationTerm[]) {
  expect(proposeRealmNegotiation(state, from, to, terms).ok).toBe(true);
  return state.diplomacy.negotiation!.id;
}

it('ratifies a gold-for-food exchange immediately and settles its saved future obligations exactly once', () => {
  const state = fixture();
  const buyer = side(state, 1);
  const supplier = side(state, 4);
  supplier.stock!.food = 90;
  const before = { buyerGold: buyer.gold, buyerFood: buyer.stock!.food, sellerGold: supplier.gold, sellerFood: supplier.stock!.food };
  const terms = [moneyTerm(1, 4, 25), foodTerm(4, 1, 11)];
  const id = offer(state, 1, 4, terms);
  expect(respondRealmNegotiation(state, 4, id, { kind: 'accept' }).ok).toBe(true);
  expect([buyer.gold, buyer.stock!.food, supplier.gold, supplier.stock!.food])
    .toEqual([before.buyerGold - 25, before.buyerFood + 11, before.sellerGold + 25, before.sellerFood - 11]);
  const restored = JSON.parse(JSON.stringify(state)) as RealmState;
  side(restored, 4).turns++;
  expect(payRealmTributes(restored, 4)).toMatchObject([{ from: 4, to: 1, gold: 11, resource: 'food', paid: true }]);
  expect(payRealmTributes(restored, 4)).toEqual([]);
  expect(side(restored, 1).gold).toBe(before.buyerGold - 25);
  expect(side(restored, 1).stock!.food).toBe(before.buyerFood + 22);
  side(restored, 1).turns++;
  expect(payRealmTributes(restored, 1)).toMatchObject([{ from: 1, to: 4, gold: 25, paid: true }]);
  expect(restored.diplomacy.compacts?.[0].status).toBe('fulfilled');
});

it('keeps acceptance and same-payer mixed installments atomic when food is unavailable', () => {
  const state = fixture();
  const buyer = side(state, 1);
  const supplier = side(state, 4);
  supplier.stock!.food = 3;
  const terms = [moneyTerm(4, 1, 14), foodTerm(4, 1, 12)];
  expect(realmNegotiationQuote(state, 4, 1, terms).error).toMatch(/продовольствия/);
  const id = offer(state, 1, 4, terms);
  expect(respondRealmNegotiation(state, 4, id, { kind: 'accept' }).ok).toBe(false);
  expect(state.diplomacy.compacts).toBeUndefined();
  supplier.stock!.food = 12;
  expect(respondRealmNegotiation(state, 4, id, { kind: 'accept' }).ok).toBe(true);
  const before = [buyer.gold, supplier.gold];
  supplier.turns++;
  expect(payRealmTributes(state, 4)).toMatchObject([{ from: 4, to: 1, resource: 'food', paid: false }]);
  expect([buyer.gold, supplier.gold]).toEqual(before);
  expect(state.diplomacy.compacts?.[0].status).toBe('breached');
  expect(payRealmTributes(state, 4)).toEqual([]);
});

it('pays food drawn from harvest before paying for the cities’ rations, without mixing it into gold income', () => {
  const state = fixture();
  state.cities.find((city) => city.owner === null && provinceSpecialty(city.id).commodity === 'food')!.owner = 4;
  state.eventSeed = 42;
  side(state, 4).stock!.food = 0;
  const baseline = actRealm(state, { type: 'end-turn' });
  expect(baseline.error).toBeUndefined();
  const baselineLedger = side(baseline.state, 4).ledger!;
  const quantity = baselineLedger.production!.food;
  expect(quantity).toBeGreaterThan(0);
  const payer = side(state, 4);
  payer.stock!.food = quantity;
  const id = offer(state, 4, 1, [foodTerm(4, 1, quantity)]);
  expect(respondRealmNegotiation(state, 1, id, { kind: 'accept' }).ok).toBe(true);
  expect(payer.stock!.food).toBe(0);
  const incomingBefore = side(state, 1).stock!.food;
  const next = actRealm(state, { type: 'end-turn' });
  expect(next.error).toBeUndefined();
  expect(side(next.state, 4).ledger).toMatchObject({ foodTributePaid: quantity, tributePaid: 0, net: baselineLedger.net });
  expect(side(next.state, 1).stock!.food).toBe(incomingBefore + quantity);
  expect(side(next.state, 4).stock!.food).toBe(0);
  expect(next.state.log).toContainEqual(expect.objectContaining({ text: expect.stringMatching(/продовольствия/), visibleTo: [4, 1] }));
});

it('has a hungry bot demand supplies when it sees superior strength and values incoming food more than a full storehouse would', () => {
  const state = fixture();
  state.turn = 4;
  state.round = 4;
  advanceDiplomacy(state.diplomacy, 4);
  const ownCity = state.cities.find(({ owner }) => owner === 4)!;
  const gate = province(ownCity.id).gate;
  const army = state.armies.find(({ faction }) => faction === 4)!;
  army.position = gate;
  army.units = Array.from({ length: 8 }, (_, index) => ({ id: `muster-${index}`, kind: 'H', strength: 100 }));
  state.seen[4] = [{ id: 'foreign-probe', kind: 'army', owner: 1, position: gate, strength: 100, round: 4, visible: true }];
  const requested = [foodTerm(1, 4, 9)];
  side(state, 4).stock!.food = 100;
  const satiated = scoreRealmNegotiation(state, 4, 1, requested);
  side(state, 4).stock!.food = 0;
  expect(scoreRealmNegotiation(state, 4, 1, requested)).toBeGreaterThan(satiated);
  const next = advanceRealmBot(state);
  expect(next.diplomacy.negotiation).toMatchObject({ from: 4, to: 1, intent: 'demand', terms: [{ kind: 'tribute', resource: 'food', from: 1, to: 4 }] });
});
