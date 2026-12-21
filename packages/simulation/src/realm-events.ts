import { atlas } from './atlas';
import type { LandUnitKind } from './battle';
import { diplomaticStatus } from './diplomacy';
import { factionTraditionBonus } from './faction-traditions';
import { cityDevelopment, cityFoodUpkeep, cityGateCapacity, cityHarvest, cityIrrigationActiveLevel, cityProduction, cityProvision, developmentIncome, emptyProvinceStock,
  ensureCityProvision, provinceCommodities } from './realm-development';
import type { ProvinceCommodity } from './realm-development';
import { immediateProvinceEffects, realmProvinceEventCatalog } from './realm-event-catalog';
import type { RealmProvinceEffect, RealmProvinceEffectKind, RealmProvinceEventDefinition } from './realm-event-catalog';
import type { RealmCity, RealmState } from './realm-model';
import { applyRealmCityTaxTurn } from './realm-tax';
import { provinceNumber, provinceWeatherRules, realmProvinceWeatherKind, realmProvinceWeatherStatus } from './realm-weather';
import { portBlockadeFoodPayment, portBlockadeRationCost, realmPortBlockaders } from './realm-port-blockades';

export { cityWeatherNames, provinceWeather } from './realm-weather';

export interface RealmProvinceNotice {
  cityId: string;
  text: string;
  kind?: string;
}

export interface RealmProvinceEventOffer {
  id: string;
  cityId: string;
  faction: number;
  kind: string;
  title: string;
  description: string;
  cost: number;
  turns: number;
  effects: readonly RealmProvinceEffect[];
}

export interface RealmProvinceEventChoice extends RealmProvinceEventOffer {
  canAccept: boolean;
  reason?: string;
}

export interface RealmProvinceEventEffect {
  id: string;
  cityId: string;
  faction: number;
  kind: string;
  title: string;
  effects: readonly RealmProvinceEffect[];
  startsTurn: number;
  throughTurn: number;
}

export interface RealmProvinceEventMemory { checkedTurn: number; lastEventTurn?: number; recent: string[] }

const provinces = new Map(atlas.provinces.map((province) => [province.id, province]));

function notice(cityId: string, event: string): RealmProvinceNotice {
  return { cityId, text: `${provinces.get(cityId)?.name ?? cityId} · ${event}` };
}

function weakenGuards(city: RealmCity, loss: number): void {
  for (const guard of city.garrison) {
    if (guard.strength > 0) guard.strength = Math.max(1, guard.strength - loss);
  }
}

const houseFor = (state: RealmState, id: number) => state.factions.find((faction) => faction.id === id && !faction.eliminated);
const ownerOf = (state: RealmState, cityId: string) => state.cities.find(({ id }) => id === cityId)?.owner;
const bounded = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

export function realmProvinceEventEffects(state: RealmState, viewer: number, cityId?: string): RealmProvinceEventEffect[] {
  const faction = houseFor(state, viewer);
  if (!faction) return [];
  return (state.provinceEffects ?? []).filter((item) => item.faction === viewer && item.throughTurn >= faction.turns
    && ownerOf(state, item.cityId) === viewer && (cityId === undefined || item.cityId === cityId));
}

export function realmProvinceEffectValue(
  state: RealmState, faction: number, cityId: string, kind: RealmProvinceEffectKind, commodity?: ProvinceCommodity,
): number {
  if (!state.provinceEffects?.length) return 0;
  const turn = houseFor(state, faction)?.turns ?? 0;
  const amount = realmProvinceEventEffects(state, faction, cityId).flatMap((event) => event.startsTurn <= turn ? event.effects : [])
    .filter((effect) => effect.kind === kind && (commodity === undefined || effect.commodity === commodity))
    .reduce((sum, effect) => sum + effect.amount, 0);
  if (kind === 'construction-speed') return bounded(amount, 0, 1);
  if (kind === 'construction-discount') return bounded(amount, 0, 25);
  return amount;
}

function eventAllowed(city: RealmCity, definition: RealmProvinceEventDefinition) {
  const place = provinces.get(city.id);
  if (!place) return false;
  if (city.siegeArmyId) return definition.site === 'siege';
  switch (definition.site) {
    case 'any': return true;
    case 'siege': return false;
    case 'coast': return Boolean(place.dock);
    case 'inland': return !place.dock;
    case 'city': return cityDevelopment(city).level >= 2;
    default: return cityProduction(city).commodity === definition.site;
  }
}

function applyImmediateEffect(state: RealmState, offer: RealmProvinceEventOffer, effects: readonly RealmProvinceEffect[]) {
  const house = houseFor(state, offer.faction)!;
  const city = state.cities.find(({ id }) => id === offer.cityId)!;
  for (const { kind, amount, commodity } of effects) {
    switch (kind) {
      case 'gold': house.gold = Math.max(0, house.gold + amount); break;
      case 'reserves': house.reserves = Math.max(0, house.reserves + amount); break;
      case 'supplies': {
        if (!commodity) break;
        const stock = house.stock ??= emptyProvinceStock();
        stock[commodity] = Math.max(0, stock[commodity] + amount);
        break;
      }
      case 'growth': {
        const provision = ensureCityProvision(city);
        provision.growth = bounded(provision.growth + amount, 0, 100);
        break;
      }
      case 'garrison': {
        for (const guard of city.garrison) if (guard.strength > 0) guard.strength = bounded(guard.strength + amount, 1, 100);
        break;
      }
      case 'gate': city.gate = bounded(city.gate + amount, 0, cityGateCapacity(city)); break;
      case 'dock': {
        const provision = ensureCityProvision(city);
        provision.dockCondition = bounded((provision.dockCondition ?? 100) + amount, 0, 100);
        break;
      }
    }
  }
}

function applyProvinceEvent(state: RealmState, offer: RealmProvinceEventOffer, paid: boolean) {
  const { id, cityId, faction, kind, title, turns, effects } = offer;
  const turn = houseFor(state, faction)!.turns;
  applyImmediateEffect(state, offer, effects.filter(({ kind }) => immediateProvinceEffects.includes(kind)));
  const timed = effects.filter(({ kind }) => !immediateProvinceEffects.includes(kind));
  if (!turns || !timed.length) return;
  const startsTurn = turn + Number(paid);
  (state.provinceEffects ??= []).push({ id, cityId, faction, kind, title, effects: timed, startsTurn, throughTurn: startsTurn + turns - 1 });
}

export function realmProvinceEventChoices(state: RealmState, viewer = state.player): RealmProvinceEventChoice[] {
  if (viewer !== state.turn || state.phase !== 'orders' || state.pending || state.report) return [];
  const house = houseFor(state, viewer);
  if (!house) return [];
  return (state.eventsPending ?? []).filter(({ faction, cityId }) => faction === viewer && ownerOf(state, cityId) === viewer).map((offer) => ({
    ...offer, canAccept: house.gold >= offer.cost,
    reason: house.gold < offer.cost ? 'В казне не хватает золота.' : undefined,
  }));
}

export function answerRealmProvinceEvent(state: RealmState, eventId: string, choice: 'accept' | 'decline') {
  const offer = realmProvinceEventChoices(state, state.turn).find(({ id }) => id === eventId);
  if (!offer || (choice !== 'accept' && choice !== 'decline')) return { error: 'Городское предложение уже закрыто или недоступно.' };
  if (choice === 'accept' && !offer.canAccept) return { error: offer.reason ?? 'Предложение недоступно.' };
  state.eventsPending = state.eventsPending!.filter(({ id }) => id !== eventId);
  if (choice === 'accept') {
    houseFor(state, offer.faction)!.gold -= offer.cost;
    applyProvinceEvent(state, offer, true);
  }
  const details = choice === 'accept'
    ? `${offer.title}. Уплачено ${offer.cost} золота. Бонусы действуют следующие ${offer.turns} собственных хода.`
    : `${offer.title}. Совет отказался от услуг.`;
  return { notice: { ...notice(offer.cityId, details), kind: offer.kind } };
}

export const drillKinds = {
  'infantry-drill': ['M', 'L', 'P', 'H'],
  'archery-drill': ['B', 'RB'],
  'cavalry-drill': ['R', 'RW', 'RS'],
} satisfies Record<string, readonly LandUnitKind[]>;

function masterWorthHiring(state: RealmState, offer: RealmProvinceEventChoice): boolean {
  const house = houseFor(state, offer.faction)!;
  const city = state.cities.find(({ id }) => id === offer.cityId)!;
  if (house.gold < offer.cost + 55) return false;
  const site = provinces.get(city.id)!;
  const score = offer.effects.reduce((total, { kind, amount }) => {
    const drill = (drillKinds as Partial<Record<string, readonly LandUnitKind[]>>)[kind];
    if (drill) {
      const field = state.armies.filter(({ faction, held }) => faction === house.id && !held).flatMap(({ units }) => units);
      const strength = field.reduce((sum, unit) => sum + (drill.includes(unit.kind) ? unit.strength : 0), 0);
      const war = state.diplomacy.factionIds.some((id) => diplomaticStatus(state.diplomacy, house.id, id) === 'war');
      return total + Math.min(56, strength * 0.075) + (war ? 14 : 0);
    }
    switch (kind) {
      case 'income': return total + Math.max(0, amount) * offer.turns;
      case 'harvest': case 'food-upkeep': return total + Math.abs(amount) * offer.turns * ((house.stock?.food ?? 0) < 20 ? 4 : 2);
      case 'construction-speed': case 'construction-discount': return total + (cityDevelopment(city).project ? 23 : 8);
      case 'dock': return total + ((city.development?.provision?.dockCondition ?? 100) < 80 ? amount : 0);
      case 'supplies': return total + Math.max(0, amount) * 2;
      case 'production': return total + Math.max(0, amount) * offer.turns * 4;
      case 'army-movement': return total + (state.armies.some((army) => army.faction === house.id && army.cityId === city.id) ? amount * 3 : 8);
      case 'fleet-movement': return total + (site.dock && state.fleets.some((fleet) => fleet.faction === house.id && !fleet.held
        && fleet.position[0] === site.dock![0] && fleet.position[1] === site.dock![1]) ? amount * 3 : 8);
      case 'garrison-recovery': return total + (city.garrison.some(({ strength }) => strength < 90) ? amount * 2 : 6);
      case 'gate-repair': return total + (city.gate < cityGateCapacity(city) - 12 ? amount * 2 : 6);
      case 'growth-rate': return total + (cityDevelopment(city).level < 6 ? amount * offer.turns * 2 : 0);
      default: return total;
    }
  }, 0);
  return score >= offer.cost * 0.85;
}

export function resolveBotProvinceEventChoices(state: RealmState): RealmProvinceNotice[] {
  if (state.turn === state.player) return [];
  return realmProvinceEventChoices(state, state.turn).flatMap((offer) => {
    const result = answerRealmProvinceEvent(state, offer.id, masterWorthHiring(state, offer) ? 'accept' : 'decline');
    return result.notice ? [result.notice] : [];
  });
}

function randomFor(seed: number) {
  let x = seed >>> 0;
  return () => {
    x = (x + 0x6D2B79F5) >>> 0;
    let value = Math.imul(x ^ x >>> 15, x | 1);
    value ^= value + Math.imul(value ^ value >>> 7, value | 61);
    return ((value ^ value >>> 14) >>> 0) / 4294967296;
  };
}

function rollProvinceEvent(state: RealmState, faction: number): RealmProvinceNotice | undefined {
  const current = houseFor(state, faction);
  const begins = state.campaignStart ? 2 : 4;
  if (!current || current.turns < begins) return;
  const { turns } = current;
  const tracking = state.provinceEventMemory ??= {};
  const memory = tracking[faction] ?? { checkedTurn: 0, recent: [] };
  if (memory.checkedTurn === turns) return;
  memory.checkedTurn = turns;
  tracking[faction] = memory;
  const rand = randomFor((state.eventSeed ?? state.campaignStart?.seed ?? 9031) ^ Math.imul(faction, 386701) ^ Math.imul(turns, 779641));
  const gap = turns - (memory.lastEventTurn ?? begins - 2);
  if (gap < 2 || (gap < 3 && rand() < 0.32)) return;
  const cities = state.cities.filter(({ owner }) => owner === faction);
  const active = realmProvinceEventEffects(state, faction);
  const paid = rand() < 0.32;
  const choices = realmProvinceEventCatalog.filter(({ kind, cost, effects }) => !memory.recent.includes(kind) && Boolean(cost) === paid
    && (!effects.some((effect) => Object.hasOwn(drillKinds, effect.kind)) || !active.some((effect) => effect.kind === kind)))
    .flatMap((definition) => {
      const candidates = cities.filter((city) => eventAllowed(city, definition)
        && !active.some(({ cityId, kind }) => cityId === city.id && kind === definition.kind));
      return candidates.length ? [{ definition, candidates }] : [];
    });
  if (!choices.length) return;
  const { definition, candidates } = choices[Math.floor(rand() * choices.length)];
  const city = candidates[Math.floor(rand() * candidates.length)];
  const offer: RealmProvinceEventOffer = {
    ...definition, id: `province-event/${faction}/${turns}`, cityId: city.id, faction, cost: definition.cost ?? 0,
  };
  memory.lastEventTurn = turns;
  memory.recent = [...memory.recent.slice(-4), offer.kind];
  if (offer.cost) {
    (state.eventsPending ??= []).push(offer);
    return { ...notice(city.id, offer.title + '.'), kind: offer.kind };
  }
  applyProvinceEvent(state, offer, false);
  return { ...notice(city.id, `${offer.title}. ${offer.effects.map(({ label }) => label).join(' · ')}${offer.turns ? ` · срок ${offer.turns} хода` : ''}.`), kind: offer.kind };
}

export function reconcileRealmProvinceEvents(state: RealmState) {
  if (state.eventsPending?.length) state.eventsPending = state.eventsPending.filter(({ cityId, faction }) => ownerOf(state, cityId) === faction);
  if (state.provinceEffects?.length) state.provinceEffects = state.provinceEffects.filter(({ cityId, faction, throughTurn }) => {
    const house = houseFor(state, faction);
    return house && house.turns <= throughTurn && ownerOf(state, cityId) === faction;
  });
}

export function adjustRealmProvinceEconomy(state: RealmState, faction: number, economy: ReturnType<typeof developmentIncome>) {
  if (!state.provinceEffects?.length) return economy;
  for (const city of state.cities.filter(({ owner }) => owner === faction)) {
    const value = (kind: RealmProvinceEffectKind, commodity?: ProvinceCommodity) => realmProvinceEffectValue(state, faction, city.id, kind, commodity);
    economy.production.food += Math.max(-cityHarvest(city), value('harvest'));
    economy.foodUse += Math.max(-cityFoodUpkeep(city), value('food-upkeep'));
    if (realmPortBlockaders(state, city.id).some(({ policy }) => policy === 'closed')) economy.foodUse += portBlockadeRationCost;
    economy.levelIncome += value('income');
    for (const item of provinceCommodities) {
      const base = cityProduction(city);
      economy.production[item] += Math.max(base.commodity === item ? -base.amount : 0, value('production', item));
    }
  }
  economy.foodShortage = Math.max(0, economy.foodUse - (houseFor(state, faction)?.stock?.food ?? 0) - economy.production.food);
  return economy;
}

export function advanceRealmProvinceEvents(state: RealmState, factionId: number): RealmProvinceNotice[] {
  if (state.tutorial) return [];
  const events: RealmProvinceNotice[] = [];
  for (const city of state.cities) {
    if (city.owner !== factionId) continue;
    const weather = realmProvinceWeatherKind(state, city);
    if (!weather && !city.development?.provision?.weather) continue;
    const provision = ensureCityProvision(city);
    if (provision.weatherRound === state.round) continue;
    const previous = provision.weather;
    provision.weatherRound = state.round;
    provision.weather = weather;
    const active = weather && realmProvinceWeatherStatus(state, city.id);
    if (!active || (previous === weather && active.startsRound !== state.round)) continue;
    let details = active.description;
    if (weather === 'illness') {
      weakenGuards(city, 5);
    } else if (weather === 'storm') {
      const severe = (Math.floor(state.round / 12) + provinceNumber(city.id)) % 2 === 0;
      provision.dockCondition = Math.max(0, (provision.dockCondition ?? 100) - (severe ? 62 : 36));
      const status = provision.dockCondition < 45 ? 'порт закрыт до ремонта' : 'торговый доход порта снизился';
      details = `Причал повреждён · ${provision.dockCondition}% · ${status}. Дождь принёс дополнительный урожай.`;
    }
    const rounds = active.remaining === 1 ? '1 раунд' : `${active.remaining} раунда`;
    events.push({ ...notice(city.id, `${active.title} · ${rounds}. ${details}`), kind: `weather-${weather}` });
  }
  const region = rollProvinceEvent(state, factionId);
  if (region) events.push(region);
  return events;
}

function rationSettlements(state: RealmState, factionId: number, serving = false) {
  return state.cities.filter((city) => city.owner === factionId && (!serving || cityProvision(city).provisionRound !== state.round))
    .map((city) => {
      const blockade = realmPortBlockaders(state, city.id);
      const closed = blockade.some(({ policy }) => policy === 'closed');
      const foodCollectors = closed ? [] : [...new Set(blockade.filter(({ policy }) => policy === 'food').map(({ faction }) => faction))];
      return { city, foodCollectors,
        upkeep: Math.max(0, cityFoodUpkeep(city) + realmProvinceEffectValue(state, factionId, city.id, 'food-upkeep'))
          + (closed ? portBlockadeRationCost : 0),
        harvest: Math.max(0, cityHarvest(city) + realmProvinceEffectValue(state, factionId, city.id, 'harvest')),
        weather: cityProvision(city).weather };
    });
}

function allocateCityFood(settlements: ReturnType<typeof rationSettlements>, available: number) {
  const needed = settlements.reduce((total, { upkeep }) => total + upkeep, 0);
  let shortfall = Math.max(0, needed - available);
  const abundant = settlements.reduce((total, { harvest }) => total + harvest, 0) >= needed + 3;
  settlements.sort((a, b) => Number(!!b.city.siegeArmyId) - Number(!!a.city.siegeArmyId)
    || Number(b.weather === 'drought') - Number(a.weather === 'drought')
    || (b.upkeep - b.harvest) - (a.upkeep - a.harvest) || a.city.id.localeCompare(b.city.id));
  const distribution = settlements.map(({ city, upkeep }) => {
    const missing = Math.min(shortfall, upkeep);
    shortfall -= missing;
    return { city, missing };
  });
  return { distribution, abundant, remaining: Math.max(0, available - needed) };
}

export function forecastRealmRations(state: RealmState, factionId: number) {
  const round = state.queue.slice(1).includes(factionId) ? state.round : state.round + 1;
  const forecast = { ...state, round, factions: state.factions.map((faction) => faction.id === factionId
    ? { ...faction, turns: faction.turns + 1 } : faction) };
  if (state.tutorial) return { state: forecast, missingByCity: new Map<string, number>() };
  forecast.cities = state.cities.map((city) => city.owner === factionId ? { ...city, development: {
    ...cityDevelopment(city), provision: { ...cityProvision(city), weather: realmProvinceWeatherKind(forecast, city) },
  } } : city);
  const economy = adjustRealmProvinceEconomy(forecast, factionId, developmentIncome(forecast, factionId));
  const settlements = rationSettlements(forecast, factionId);
  let available = (houseFor(state, factionId)?.stock?.food ?? 0) + economy.production.food;
  for (const settlement of settlements) {
    const due = settlement.foodCollectors.length * portBlockadeFoodPayment;
    const paid = Math.min(available, due);
    available -= paid;
    settlement.upkeep += due - paid;
  }
  const allocation = allocateCityFood(settlements, available);
  return { state: forecast, missingByCity: new Map(allocation.distribution.map(({ city, missing }) => [city.id, missing])) };
}

export function applyRealmFoodAndGrowth(state: RealmState, factionId: number): RealmProvinceNotice[] {
  if (state.tutorial) return [];
  const faction = houseFor(state, factionId);
  const settlements = rationSettlements(state, factionId, true);
  if (!faction || !settlements.length) return [];
  const stock = faction.stock ??= emptyProvinceStock();
  const events: RealmProvinceNotice[] = [];
  for (const settlement of settlements) {
    const { city, foodCollectors } = settlement;
    let paid = 0;
    let due = 0;
    for (const id of foodCollectors) {
      const recipient = houseFor(state, id);
      if (!recipient || recipient.eliminated) continue;
      due += portBlockadeFoodPayment;
      const transfer = Math.min(stock.food, portBlockadeFoodPayment);
      stock.food -= transfer;
      (recipient.stock ??= emptyProvinceStock()).food += transfer;
      paid += transfer;
    }
    settlement.upkeep += due - paid;
    if (due) events.push(notice(city.id, paid === due ? `Портовая дань · передано ${paid} ед. продовольствия.`
      : `Портовая дань · передано ${paid} из ${due} ед. продовольствия. Город испытывает нехватку.`));
  }
  const { distribution, abundant, remaining } = allocateCityFood(settlements, stock.food);
  stock.food = remaining;
  for (const { city, missing } of distribution) {
    const provision = ensureCityProvision(city);
    provision.provisionRound = state.round;
    const { cityGrowth, alert } = applyRealmCityTaxTurn(state, city, missing);
    if (alert) events.push({ ...notice(city.id, alert), kind: 'civil-unrest' });
    if (missing > 0) {
      provision.hunger += 1;
      provision.growth = Math.max(0, provision.growth - 12 + Math.min(0, cityGrowth));
      if (provision.hunger >= 2) weakenGuards(city, Math.min(12, 4 + missing));
      events.push(notice(city.id, `Голод · не хватило ${missing} ед. продовольствия, рост города остановился.`));
      continue;
    }
    if (provision.hunger > 0) {
      provision.hunger = 0;
      events.push(notice(city.id, 'Запасы еды пополнены. Голод отступил.'));
    }
    if (city.siegeArmyId) continue;
    const development = cityDevelopment(city);
    const modifier = realmProvinceEffectValue(state, factionId, city.id, 'growth-rate') + cityGrowth;
    if (provision.weather === 'illness') provision.growth = bounded(provision.growth - 7 + modifier, 0, 100);
    else {
      const weather = provision.weather === 'rain' ? 8 : provision.weather === 'drought' ? -3
        : provision.weather === 'frost' ? provinceWeatherRules.frostGrowth : 0;
      const growth = 6 + cityIrrigationActiveLevel(city) * 2 + (abundant ? 4 : 0) + weather + modifier
        + factionTraditionBonus(factionId, 'growth');
      if (development.level < 6) provision.growth = bounded(provision.growth + growth, 0, 100);
      if (provision.growth === 100 && !development.project && development.level < 6) {
        development.level += 1;
        provision.growth = 0;
        events.push(notice(city.id, `Город вырос до уровня ${development.level}.`));
      }
    }
  }
  return events;
}
