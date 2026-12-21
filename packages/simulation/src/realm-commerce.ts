import { atlas } from './atlas';
import { diplomaticStatus, hasTreaty } from './diplomacy';
import { cityDevelopment, cityMarketLevel, cityPortLevel, commodityNames, emptyProvinceStock, provinceSpecialty, provinceStock } from './realm-development';
import type { RealmCity, RealmState } from './realm-model';
import type { ProvinceCommodity } from './realm-development';
import { realmTradeHarborPair } from './realm-transport';
import { levyRealmTradeGold, settleRealmContractRoute } from './realm-trade-routes';
import { payRealmPortTradeToll, portTradeBlockade, realmPortTradeTollQuote } from './realm-port-blockades';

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

export const realmTradeContractTerms = [3, 5, 10] as const;
export type RealmTradeContractTerm = typeof realmTradeContractTerms[number];
export interface RealmTradeContract extends CommodityOrder {
  id: string;
  faction: number;
  partnerPortId: string;
  amount: number;
  payment: number;
  shipping: number;
  deliveries: RealmTradeContractTerm;
  delivered: number;
  signedRound: number;
  attemptedTurn: number;
  status: 'active' | 'paused' | 'completed' | 'terminated';
  reason?: string;
}

interface DeliveryPrice { amount: number; payment: number; shipping: number }
interface PortContractUsage { active: number; capacity: number }

function commodityTollCollectors(state: RealmState, from: string, to: string, observer?: number): number[] {
  return [from, to].flatMap((id) => portTradeBlockade(state, id, observer)?.collectors ?? []);
}

function quoteWithPair(state: RealmState, order: CommodityOrder, voyage: NonNullable<ReturnType<typeof realmTradeHarborPair>>, contract = false) {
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
  const requiresTreaty = voyage.market === 'overseas' && !hasTreaty(state.diplomacy, faction.id, partner.id, 'trade', state.round);
  const tradeBlockade = portTradeBlockade(state, city.id, faction.id);
  const siegeAllowsTrade = city.siegeArmyId && tradeBlockade?.closed === false;
  const ready = state.turn === faction.id && state.phase === 'orders' && city.servicesTurn === state.turnSerial &&
    !tradeBlockade?.closed && ((!city.servicesBlocked && !city.siegeArmyId) || siegeAllowsTrade);
  const reason = requiresTreaty ? 'Для заморской сделки нужен торговый договор.' : !ready ? 'Торговля доступна в свой ход при работающем порте.'
    : !contract && hasSpotTradeWith(state, city, partner.id) ? 'Порт уже провёл обмен с этой державой в этом ходу.'
    : !contract && !hasCapacity(realmPortSpotUsage(state, city.id)) ? 'Все места для разовых обменов в вашем порту заняты.'
    : !contract && !hasCapacity(realmPortSpotUsage(state, voyage.partnerPortId)) ? 'Все места для разовых обменов в порту партнёра заняты.'
    : provinceStock(seller)[order.commodity] < amount ? 'У поставщика мало товара.'
    : buyer.gold < payment + shipping ? 'Покупателю не хватает золота.' : undefined;
  const blockadeToll = realmPortTradeTollQuote(state, seller.id, payment, commodityTollCollectors(state, city.id, voyage.partnerPortId, faction.id));
  return { voyage, amount, payment, shipping, blockadeToll, reason };
}

function spotVoyage(state: RealmState, cityId: string, partnerId: number, visibleOnly: boolean) {
  const faction = state.cities.find(({ id }) => id === cityId)?.owner;
  if (!faction) return null;
  const first = realmTradeHarborPair(state, faction, partnerId, visibleOnly, cityId);
  if (!first || hasCapacity(realmPortSpotUsage(state, first.partnerPortId))) return first;
  return realmTradeHarborPair(state, faction, partnerId, visibleOnly, cityId,
    (id) => hasCapacity(realmPortSpotUsage(state, id))) ?? first;
}

export function commodityTradeQuote(state: RealmState, order: CommodityOrder, visibleOnly = true) {
  const pair = spotVoyage(state, order.cityId, order.partnerId, visibleOnly);
  return pair ? quoteWithPair(state, order, pair) : undefined;
}

export function cityCommodityQuotes(state: RealmState, cityId: string, partnerId: number, direction: TradeDirection) {
  const pair = spotVoyage(state, cityId, partnerId, true);
  if (!pair) return [];
  return (Object.keys(prices) as ProvinceCommodity[]).flatMap((commodity) => {
    const order = { cityId, partnerId, commodity, direction };
    const quote = quoteWithPair(state, order, pair);
    return quote ? [{ order, ...quote }] : [];
  });
}

export function tradeProvinceCommodity(state: RealmState, order: CommodityOrder): string | undefined {
  if (!Object.hasOwn(prices, order.commodity) || !['buy', 'sell'].includes(order.direction)) return 'Неизвестный вид поставки.';
  const quote = commodityTradeQuote(state, order, false);
  if (!quote || quote.reason) return quote?.reason ?? 'Между портами нет открытого торгового рейса.';
  const city = state.cities.find(({ id }) => id === order.cityId)!;
  const partnerPortId = quote.voyage.partnerPortId;
  const foreign = state.cities.find(({ id }) => id === partnerPortId)!;
  applyCommodityDelivery(state, order, city.owner!, quote, partnerPortId);
  rememberSpotTrade(state, city, order.partnerId);
  rememberSpotTrade(state, foreign, city.owner!);
}

function applyCommodityDelivery(state: RealmState, order: CommodityOrder, factionId: number, price: DeliveryPrice,
  partnerPortId: string, contract?: RealmTradeContract) {
  const faction = state.factions.find(({ id }) => id === factionId)!;
  const partner = state.factions.find(({ id }) => id === order.partnerId)!;
  const [seller, buyer] = order.direction === 'buy' ? [partner, faction] : [faction, partner];
  const source = seller.stock ??= emptyProvinceStock();
  const target = buyer.stock ??= emptyProvinceStock();
  const taken = contract ? settleRealmContractRoute(state, contract) : { gold: 0, amount: 0 };
  const remainder = price.payment - taken.gold;
  const collectors = commodityTollCollectors(state, order.cityId, partnerPortId);
  const gross = remainder - payRealmPortTradeToll(state, seller.id, remainder, collectors);
  const net = gross - levyRealmTradeGold(state, seller.id, gross);
  source[order.commodity] -= price.amount;
  target[order.commodity] += price.amount - taken.amount;
  buyer.gold -= price.payment + price.shipping;
  seller.gold += net;
  return order.direction === 'buy' ? -(price.payment + price.shipping) : net;
}

const isOngoing = ({ status }: RealmTradeContract) => status === 'active' || status === 'paused';
const hasCapacity = ({ active, capacity }: PortContractUsage) => active < capacity;

function hasSpotTradeWith(state: RealmState, city: RealmCity, partner: number): boolean {
  const development = cityDevelopment(city);
  return development.tradedTurn === state.turnSerial && (development.spotTradePartners?.includes(partner) ?? true);
}

function rememberSpotTrade(state: RealmState, city: RealmCity, partner: number): void {
  const development = city.development ??= cityDevelopment(city);
  const previous = development.tradedTurn === state.turnSerial ? development.spotTradePartners ?? [] : [];
  development.tradedTurn = state.turnSerial;
  development.spotTradePartners = [...previous, partner];
}

export function realmPortSpotUsage(state: RealmState, cityId: string): PortContractUsage {
  const city = state.cities.find(({ id }) => id === cityId);
  const development = city && cityDevelopment(city);
  return {
    capacity: city && !state.tutorial ? 2 * cityPortLevel(city) : 0,
    active: development?.tradedTurn === state.turnSerial ? development.spotTradePartners?.length ?? 1 : 0,
  };
}

export function realmPortContractUsage(state: RealmState, cityId: string): PortContractUsage {
  const city = state.cities.find(({ id }) => id === cityId);
  return {
    capacity: city && !state.tutorial ? 2 * cityPortLevel(city) : 0,
    active: (state.tradeContracts ?? []).filter((contract) => isOngoing(contract)
      && (contract.cityId === cityId || contract.partnerPortId === cityId)).length,
  };
}

function contractOffer(state: RealmState, cityId: string, partnerId: number, visibleOnly: boolean, partnerPortId?: string) {
  const faction = state.cities.find(({ id }) => id === cityId)?.owner;
  if (!faction) return;
  const original = realmTradeHarborPair(state, faction, partnerId, visibleOnly, cityId,
    partnerPortId === undefined ? undefined : (id) => id === partnerPortId);
  if (!original) return;
  const fullOrigin = !hasCapacity(realmPortContractUsage(state, cityId));
  // Use any open partner port with a berth. Preserve the regular route in the quote when all berths are taken.
  const voyage = partnerPortId !== undefined || fullOrigin || hasCapacity(realmPortContractUsage(state, original.partnerPortId)) ? original
    : realmTradeHarborPair(state, faction, partnerId, visibleOnly, cityId,
      (id) => hasCapacity(realmPortContractUsage(state, id))) ?? original;
  const fullDestination = !hasCapacity(realmPortContractUsage(state, voyage.partnerPortId));
  return { voyage, capacityReason: fullOrigin ? 'Все места для контрактов в вашем порту заняты.'
    : fullDestination ? 'Все места для контрактов в открытых портах партнёра заняты.' : undefined };
}

export function realmTradeContractQuotes(state: RealmState, cityId: string, partnerId: number, direction: TradeDirection) {
  const offer = contractOffer(state, cityId, partnerId, true);
  if (!offer) return [];
  return (Object.keys(prices) as ProvinceCommodity[]).flatMap((commodity) => {
    const order = { cityId, partnerId, commodity, direction };
    const quote = quoteWithPair(state, order, offer.voyage, true);
    return quote ? [{ order, ...quote, reason: offer.capacityReason ?? quote.reason }] : [];
  });
}

export function signRealmTradeContract(state: RealmState, order: CommodityOrder & { partnerPortId?: string },
  deliveries: RealmTradeContractTerm): string | RealmTradeContract {
  if (!realmTradeContractTerms.includes(deliveries)) return 'Выберите 3, 5 или 10 поставок.';
  if (!Object.hasOwn(prices, order.commodity) || !['buy', 'sell'].includes(order.direction)) return 'Неизвестный вид поставки.';
  const offer = contractOffer(state, order.cityId, order.partnerId, false, order.partnerPortId);
  if (!offer) return 'Между портами нет открытого торгового рейса.';
  const quote = quoteWithPair(state, order, offer.voyage, true);
  if (!quote || quote.reason || offer.capacityReason) return offer.capacityReason ?? quote?.reason ?? 'Контракт недоступен.';
  const faction = state.factions.find(({ id }) => id === state.turn)!;
  const { amount, payment, shipping } = quote;
  const contract: RealmTradeContract = {
    id: `commodity-contract-${state.serial++}`, faction: faction.id, cityId: order.cityId, partnerId: order.partnerId,
    partnerPortId: offer.voyage.partnerPortId, commodity: order.commodity, direction: order.direction,
    amount, payment, shipping, deliveries, delivered: 1, signedRound: state.round, attemptedTurn: faction.turns, status: 'active',
  };
  applyCommodityDelivery(state, contract, faction.id, contract, contract.partnerPortId);
  (state.tradeContracts ??= []).push(contract);
  return contract;
}

export function cancelRealmTradeContract(state: RealmState, id: string): RealmTradeContract | undefined {
  const contract = state.tradeContracts?.find((item) => item.id === id && isOngoing(item)
    && (item.faction === state.turn || item.partnerId === state.turn));
  if (!contract) return;
  contract.status = 'terminated';
  contract.reason = 'Одна из сторон расторгла контракт.';
  return contract;
}

export function closeInvalidRealmTradeContracts(state: RealmState): RealmTradeContract[] {
  const ended: RealmTradeContract[] = [];
  for (const contract of state.tradeContracts ?? []) {
    if (!isOngoing(contract)) continue;
    const local = state.cities.find(({ id }) => id === contract.cityId);
    const foreign = state.cities.find(({ id }) => id === contract.partnerPortId);
    const reason = local?.owner !== contract.faction || foreign?.owner !== contract.partnerId
      ? 'Один из портов утрачен.'
      : diplomaticStatus(state.diplomacy, contract.faction, contract.partnerId) === 'war' ? 'Партнёры вступили в войну.' : undefined;
    if (!reason) continue;
    contract.status = 'terminated';
    contract.reason = reason;
    ended.push(contract);
  }
  return ended;
}

function deliveryProblem(state: RealmState, contract: RealmTradeContract, gold: number) {
  const { faction, partnerId, cityId, partnerPortId, amount, payment, shipping, commodity, direction } = contract;
  const local = state.cities.find(({ id }) => id === cityId)!;
  const foreign = state.cities.find(({ id }) => id === partnerPortId)!;
  for (const port of [local, foreign]) {
    const blockade = portTradeBlockade(state, port.id);
    if (blockade?.closed || (!blockade && state.blockades.some(({ portId }) => portId === port.id))) return 'Один из портов блокирован.';
    if (port.siegeArmyId && !blockade) return 'Один из портовых городов осаждён.';
  }
  if (diplomaticStatus(state.diplomacy, faction, partnerId) !== 'peace') return 'Поставка ожидает заключения мира.';
  const voyage = realmTradeHarborPair(state, faction, partnerId, false, cityId, (id) => id === partnerPortId);
  if (!voyage) return 'Торговый рейс между портами закрыт.';
  if (voyage.market === 'overseas' && !hasTreaty(state.diplomacy, faction, partnerId, 'trade', state.round)) return 'Требуется торговый договор.';
  const partner = state.factions.find(({ id }) => id === partnerId)!;
  const home = state.factions.find(({ id }) => id === faction)!;
  const seller = direction === 'buy' ? partner : home;
  if (provinceStock(seller)[commodity] < amount) return 'У поставщика мало товара.';
  if ((direction === 'buy' ? gold : partner.gold) < payment + shipping) return 'Покупателю не хватает золота.';
}

export function advanceRealmTradeContracts(state: RealmState, faction: number) {
  const house = state.factions.find(({ id }) => id === faction)!;
  const events = closeInvalidRealmTradeContracts(state).map((contract) => ({ contract, gold: 0 }));
  for (const contract of state.tradeContracts ?? []) {
    if (contract.faction !== faction || !isOngoing(contract) || contract.attemptedTurn >= house.turns) continue;
    contract.attemptedTurn = house.turns;
    const reason = deliveryProblem(state, contract, house.gold);
    if (reason) {
      if (contract.status !== 'paused' || contract.reason !== reason) events.push({ contract, gold: 0 });
      contract.status = 'paused';
      contract.reason = reason;
      continue;
    }
    const gold = applyCommodityDelivery(state, contract, faction, contract, contract.partnerPortId, contract);
    delete contract.reason;
    contract.delivered++;
    contract.status = contract.delivered === contract.deliveries ? 'completed' : 'active';
    events.push({ contract, gold });
  }
  return events;
}

export function realmTradeContractText(contract: RealmTradeContract) {
  const goods = `${commodityNames[contract.commodity]} · ${contract.amount} ед. · поставка ${contract.delivered} из ${contract.deliveries}`;
  return contract.reason ? `${goods}. ${contract.reason}` : goods;
}

export function commodityOrderText(order: CommodityOrder, city?: Pick<RealmCity, 'id' | 'development'>) {
  const amount = city ? cityCommodityPackage(city) : commodityPackage;
  return `${commodityNames[order.commodity]} · ${order.direction === 'buy' ? 'покупка' : 'продажа'} ${amount} ед.`;
}
