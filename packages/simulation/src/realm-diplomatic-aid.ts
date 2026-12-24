import { diplomaticStatus } from './diplomacy';
import type { NegotiationTerm } from './diplomacy';
import { commodityPrices } from './realm-commerce';
import { cityFoodUpkeep, cityProvision, emptyProvinceStock, startingProvinceStock } from './realm-development';
import type { ProvinceCommodity } from './realm-development';
import { realmFaction } from './realm-land';
import type { RealmState } from './realm-model';

type Payment = Extract<NegotiationTerm, { kind: 'tribute' }>;

export function realmNegotiationFood(state: RealmState, faction: number) {
  const house = realmFaction(state, faction);
  const cities = state.cities.filter(({ owner }) => owner === faction);
  const need = cities.reduce((total, city) => total + cityFoodUpkeep(city), 0);
  const food = house?.stock?.food ?? 0;
  const production = house?.ledger?.production?.food ?? 0;
  const shortage = cities.some((city) => cityProvision(city).hunger > 0) || food + production < need + 4;
  const surplus = shortage ? 0 : Math.max(0, Math.floor(Math.min(food - need, (food + production - need * 2) / 2)));
  return { food, need, shortage, surplus };
}

// The receiver values immediate relief against its own budget. No access to the other side's stock.
export function realmAidNeeds(state: RealmState, actor: number) {
  const house = realmFaction(state, actor)!;
  const stock = house.stock ?? emptyProvinceStock();
  const ledger = house.ledger;
  const atWar = state.diplomacy.factionIds.some((other) => diplomaticStatus(state.diplomacy, actor, other) === 'war');
  const siege = state.cities.some((city) => city.owner === actor && city.siegeArmyId);
  let goldReserve = 50 + (ledger?.landUpkeep ?? 0) + (ledger?.fleetUpkeep ?? 0)
    + Math.max(0, -(ledger?.net ?? 0)) + (atWar ? 40 : 0) + (siege ? 30 : 0);
  const food = realmNegotiationFood(state, actor);
  const surplus = emptyProvinceStock();
  const deficit = emptyProvinceStock();
  const baseline = startingProvinceStock();
  surplus.food = food.surplus;
  deficit.food = food.shortage ? Math.max(6, food.need + 4 - food.food) : 0;
  for (const kind of ['iron', 'timber', 'stone'] as const) {
    const floor = baseline[kind] * (atWar || siege ? 1 : 0.5);
    surplus[kind] = Math.max(0, stock[kind] - floor);
    deficit[kind] = Math.max(0, floor - stock[kind] - (ledger?.production?.[kind] ?? 0));
  }
  for (const compact of state.diplomacy.compacts ?? []) {
    if (compact.status !== 'active') continue;
    for (const { index, remaining, nextTurn } of compact.tribute) {
      const term = compact.terms[index];
      if (!remaining || nextTurn > house.turns + 1 || term?.kind !== 'tribute' || term.from !== actor) continue;
      if (!term.resource) goldReserve += term.gold;
      else {
        deficit[term.resource] += Math.max(0, term.gold - surplus[term.resource]);
        surplus[term.resource] = Math.max(0, surplus[term.resource] - term.gold);
      }
    }
  }
  const goldGap = Math.max(0, goldReserve - house.gold);
  const mostNeeded: ProvinceCommodity[] = ['iron', 'timber', 'stone'];
  const priority = (kind: ProvinceCommodity) => deficit[kind] * commodityPrices[kind] * (siege && kind === 'stone' ? 1.5 : 1);
  mostNeeded.sort((a, b) => priority(b) - priority(a));
  const urgent = deficit.food ? 'food' : goldGap >= priority(mostNeeded[0]) ? undefined : mostNeeded[0];
  return { surplus, deficit, goldGap, goldReserve, urgent, atWar };
}

export function aidPaymentScore(needs: ReturnType<typeof realmAidNeeds>, term: Payment, receiving: boolean, release: boolean) {
  const { resource, gold, turns } = term;
  const price = resource ? commodityPrices[resource] : 1;
  const value = resource === 'food' ? (receiving ? (needs.deficit.food ? 3.2 : 1.4) : (gold <= needs.surplus.food ? 1.2 : 3.6))
    : resource ? price * (receiving ? 0.65 : gold > needs.surplus[resource] ? 1.3 : 0.85) : 1;
  const regular = gold * value * (1 + (turns - 1) * 0.39);
  // Only the first delivery can save a garrison this turn. An excess or a future promise gets no scarcity premium.
  const gap = resource ? needs.deficit[resource] : needs.goldGap;
  const premium = receiving && release ? Math.min(gold, gap) * price * (needs.atWar ? 1.2 : 0.85) : 0;
  return Math.min(42, (regular + premium) / 4);
}

export function priceRelease(needs: ReturnType<typeof realmAidNeeds>, from: number, to: number, missing: number): Payment[] {
  const price: Payment[] = [];
  const resource = needs.urgent;
  const payment: Payment = { kind: 'tribute', from, to, gold: 1, turns: 1 };
  if (resource) {
    const delivery = { ...payment, resource };
    const limit = Math.min(needs.deficit[resource], 30);
    while (delivery.gold < limit && aidPaymentScore(needs, delivery, true, true) < missing) delivery.gold++;
    price.push(delivery);
    missing -= aidPaymentScore(needs, delivery, true, true);
  }
  if (missing > 0) {
    // A single sum matches the immediate need. A promise over many turns is worth less.
    payment.gold = 5;
    while (payment.gold < 170 && aidPaymentScore(needs, payment, true, true) < missing) payment.gold += 5;
    price.push(payment);
  }
  return price;
}
