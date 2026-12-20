import { atlas } from './atlas';
import { diplomaticStatus, treatyPartner } from './diplomacy';
import { cityDevelopment, cityMarketLevel, commodityNames, emptyProvinceStock, provinceSpecialty, provinceStock } from './realm-development';
import type { RealmCity, RealmState } from './realm-model';
import type { ProvinceCommodity } from './realm-development';
import { realmTradeHarborPair } from './realm-transport';

export const commodityPackage = 5;
export type TradeDirection = 'buy' | 'sell';

export function cityCommodityPackage(city: Pick<RealmCity, 'id' | 'development'>): number {
  return commodityPackage + 2 * (cityMarketLevel(city) - 1);
}

const prices: Record<ProvinceCommodity, number> = { food: 3, timber: 4, stone: 5, iron: 7 };
const ports = new Set(atlas.provinces.filter(({ dock }) => dock).map(({ id }) => id));

export interface CommodityOrder {
  cityId: string;
  partnerId: number;
  commodity: ProvinceCommodity;
  direction: TradeDirection;
}

function quoteWithPair(state: RealmState, order: CommodityOrder, voyage: NonNullable<ReturnType<typeof realmTradeHarborPair>>) {
  const city = state.cities.find(({ id }) => id === order.cityId);
  const faction = state.factions.find(({ id }) => id === city?.owner);
  const partner = state.factions.find(({ id, eliminated }) => id === order.partnerId && !eliminated);
  if (state.tutorial || !city || !ports.has(city.id) || !faction || !partner || faction.id === partner.id) return undefined;
  if (diplomaticStatus(state.diplomacy, faction.id, partner.id) !== 'peace') return undefined;
  const [seller, buyer] = order.direction === 'buy' ? [partner, faction] : [faction, partner];
  const source = order.direction === 'buy' ? voyage.partnerPortId : voyage.portId;
  const localSupply = provinceSpecialty(source).commodity === order.commodity;
  const amount = cityCommodityPackage(city);
  const payment = amount * (prices[order.commodity] - Number(localSupply));
  const shipping = voyage.market === 'overseas' ? 5 : 2;
  const requiresTreaty = voyage.market === 'overseas' && treatyPartner(state.diplomacy, faction.id, 'trade') !== partner.id;
  const ready = state.turn === faction.id && state.phase === 'orders' && city.servicesTurn === state.turnSerial &&
    !city.servicesBlocked && !city.siegeArmyId && !city.marineBlocked;
  const reason = requiresTreaty ? 'Для заморской сделки нужен торговый договор.' : !ready ? 'Торговля доступна в свой ход при работающем порте.'
    : cityDevelopment(city).tradedTurn === state.turnSerial ? 'Порт уже провёл обмен в этом ходу.'
    : provinceStock(seller)[order.commodity] < amount ? 'У поставщика мало товара.'
    : buyer.gold < payment + shipping ? 'Покупателю не хватает золота.' : undefined;
  return { voyage, amount, payment, shipping, reason };
}

export function commodityTradeQuote(state: RealmState, order: CommodityOrder, visibleOnly = true) {
  const faction = state.cities.find(({ id }) => id === order.cityId)?.owner;
  const pair = faction && realmTradeHarborPair(state, faction, order.partnerId, visibleOnly, order.cityId);
  return pair ? quoteWithPair(state, order, pair) : undefined;
}

export function cityCommodityQuotes(state: RealmState, cityId: string, partnerId: number, direction: TradeDirection) {
  const faction = state.cities.find(({ id }) => id === cityId)?.owner;
  const pair = faction && realmTradeHarborPair(state, faction, partnerId, true, cityId);
  if (!pair) return [];
  return (Object.keys(prices) as ProvinceCommodity[]).flatMap((commodity) => {
    const order = { cityId, partnerId, commodity, direction };
    const quote = quoteWithPair(state, order, pair);
    return quote ? [{ order, ...quote }] : [];
  });
}

export function tradeProvinceCommodity(state: RealmState, order: CommodityOrder): string | undefined {
  const quote = commodityTradeQuote(state, order, false);
  if (!quote || quote.reason) return quote?.reason ?? 'Между портами нет открытого торгового рейса.';
  const city = state.cities.find(({ id }) => id === order.cityId)!;
  const faction = state.factions.find(({ id }) => id === city.owner)!;
  const partner = state.factions.find(({ id }) => id === order.partnerId)!;
  const [seller, buyer] = order.direction === 'buy' ? [partner, faction] : [faction, partner];
  const source = seller.stock ??= emptyProvinceStock();
  const target = buyer.stock ??= emptyProvinceStock();
  source[order.commodity] -= quote.amount;
  target[order.commodity] += quote.amount;
  buyer.gold -= quote.payment + quote.shipping;
  seller.gold += quote.payment;
  (city.development ??= cityDevelopment(city)).tradedTurn = state.turnSerial;
}

export function commodityOrderText(order: CommodityOrder, city?: Pick<RealmCity, 'id' | 'development'>) {
  const amount = city ? cityCommodityPackage(city) : commodityPackage;
  return `${commodityNames[order.commodity]} · ${order.direction === 'buy' ? 'покупка' : 'продажа'} ${amount} ед.`;
}
