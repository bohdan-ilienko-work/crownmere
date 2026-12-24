import { LAND_UNITS } from './battle';
import type { LandUnitKind } from './battle';
import { factionTraditionBonus } from './faction-traditions';
import { NAVAL_SHIPS, fleetDockedAt } from './naval';
import type { ShipKind } from './naval';
import {
  cityDevelopment, cityFieldCapacity, cityPortCapacity, cityPortLevel, cityProjectQuote, cityRecruitQuote,
  cityRecruitmentDistrict, cityRecruitmentLock, districtNames, emptyProvinceStock, provinceCommodities, provinceStock, trainingDistrictTypes,
} from './realm-development';
import type { CityProjectRequest, DistrictType } from './realm-development';
import { dispatchTrainedUnit } from './realm-dispatch';
import { distance, province, realmFaction } from './realm-land';
import { realmArmyMarchBudget, realmFleetMarchBudget } from './realm-movement';
import { realmArmyOnLand, realmRecruitKinds } from './realm-model';
import type { CityTrainingRequest, RealmCity, RealmFaction, RealmState, RealmTrainingOrder, RealmTrainingPayment } from './realm-model';
import { buildRealmArmy, buildRealmFleet, fleetAtPort, nextRealmId, noteRealm } from './realm-turn';

export const militiaRetraining = { L: 1, P: 1, B: 2 } as const;
export type MilitiaRetrainingKind = keyof typeof militiaRetraining;
export const realmRetrainKinds = Object.keys(militiaRetraining) as readonly MilitiaRetrainingKind[];

export const realmShipyardRules = {
  boat: { level: 1, turns: 1 }, swift: { level: 2, turns: 2 }, barge: { level: 3, turns: 3 },
} as const satisfies Record<ShipKind, { level: number; turns: number }>;

export const trainingTurns: Record<LandUnitKind, number> = {
  M: 1, L: 1, P: 1, B: 2, H: 2, R: 2, RS: 2, RW: 2, RB: 2, ENG: 2, S: 2, RAM: 2, BAL: 3, CAT: 2, TREB: 3,
};

export type CityTrainingSlotKind = 'general' | 'shipyard' | DistrictType;
export interface CityTrainingSlot {
  id: string;
  kind: CityTrainingSlotKind;
  orderId?: string;
}
export type CityTrainingRequirement = { kind: 'district'; district: DistrictType; level: number; current: number }
  | { kind: 'port'; level: number; current: number };
export interface CityTrainingSource {
  armyId: string;
  unitId: string;
  kind: LandUnitKind;
  strength: number;
  battles: number;
}
export interface CityTrainingQuote extends RealmTrainingPayment {
  upkeep: number;
  turns: number;
  status: 'start' | 'waiting' | 'unavailable';
  reason?: string;
  requirement?: CityTrainingRequirement;
  source?: CityTrainingSource;
  slot?: CityTrainingSlot;
  startTurn?: number;
  readyTurn?: number;
}
export interface CityTrainingOrderView extends RealmTrainingOrder {
  status: 'waiting' | 'active' | 'paused' | 'ready';
  reason?: string;
  slot?: CityTrainingSlot;
  readyTurn?: number;
  refund: RealmTrainingPayment;
}

function trainingRequirement(city: RealmCity, request: CityTrainingRequest, tutorial = false): CityTrainingRequirement | undefined {
  if (request.type === 'ship') {
    const level = realmShipyardRules[request.kind].level;
    const current = cityPortLevel(city);
    return current < level ? { kind: 'port', level, current } : undefined;
  }
  if (tutorial) return undefined;
  const missing = cityRecruitmentLock(city, request.kind);
  return missing ? { kind: 'district', ...missing } : undefined;
}

function requirementText(requirement: CityTrainingRequirement): string {
  const name = requirement.kind === 'port' ? 'Port' : districtNames[requirement.district];
  const rank = ['0', 'I', 'II', 'III'];
  return `Requires “${name}” ${rank[requirement.level]}. Current level ${rank[requirement.current]}.`;
}

function armyInCity(state: RealmState, city: RealmCity) {
  return state.armies.find((army) => army.id === city.armyId && army.cityId === city.id && army.faction === city.owner && realmArmyOnLand(army));
}

function trainingSource(state: RealmState, city: RealmCity, unitId: string): CityTrainingSource | undefined {
  const army = armyInCity(state, city);
  const unit = army?.units.find((unit) => unit.id === unitId && unit.strength > 0);
  return army && unit ? { armyId: army.id, unitId, kind: unit.kind, strength: unit.strength, battles: unit.battles ?? 0 } : undefined;
}

export function realmUnitTraining(state: RealmState, unitId: string): { cityId: string; order: RealmTrainingOrder } | undefined {
  for (const city of state.cities) {
    const order = city.training?.find(({ request }) => request.type === 'retrain' && request.unitId === unitId);
    if (order) return { cityId: city.id, order };
  }
}

function makeSlots(city: RealmCity, tutorial: boolean): CityTrainingSlot[] {
  const { level, districts } = cityDevelopment(city);
  const group = (kind: CityTrainingSlotKind, count: number) => Array.from({ length: count }, (_, index) => ({ id: `${kind}-${index + 1}`, kind }));
  return [...group('general', tutorial ? 1 : level), ...trainingDistrictTypes.flatMap((kind) => group(kind, tutorial ? 0 : districts[kind] ?? 0)),
    ...group('shipyard', cityPortLevel(city))];
}

function specialty(request: CityTrainingRequest): CityTrainingSlotKind | undefined {
  return request.type === 'ship' ? 'shipyard' : cityRecruitmentDistrict(request.kind);
}

function suitableSlot(slots: CityTrainingSlot[], request: CityTrainingRequest): CityTrainingSlot | undefined {
  const kind = specialty(request);
  return slots.find((slot) => !slot.orderId && slot.kind === kind)
    ?? (request.type !== 'ship' ? slots.find((slot) => !slot.orderId && slot.kind === 'general') : undefined);
}

function allocateSlots(city: RealmCity, tutorial: boolean): CityTrainingSlot[] {
  const slots = makeSlots(city, tutorial);
  const paid = (city.training ?? []).filter((order) => order.faction === city.owner && order.paid && !trainingRequirement(city, order.request, tutorial));
  const reserved = new Set<string>();
  // Give existing projects their own schools before allocating shared places.
  for (const order of paid) {
    const slot = slots.find(({ kind, orderId }) => kind === specialty(order.request) && !orderId);
    if (!slot) continue;
    slot.orderId = order.id;
    reserved.add(order.id);
  }
  for (const order of paid) {
    if (reserved.has(order.id)) continue;
    const slot = suitableSlot(slots, order.request);
    if (slot) slot.orderId = order.id;
  }
  return slots;
}

function unstaffedReason(request: CityTrainingRequest): string {
  if (request.type === 'ship') return 'All shipyard slots are in use.';
  const kind = cityRecruitmentDistrict(request.kind);
  return kind ? `${districtNames[kind]} and general slots are full.` : 'All general fortress slots are in use.';
}

function serviceProblem(state: RealmState, city: RealmCity, request: CityTrainingRequest): string | undefined {
  if (city.siegeArmyId) return 'Paused by a land siege.';
  if (request.type === 'ship') {
    if (state.blockades.some(({ portId }) => portId === city.id)) return 'Paused by a naval blockade.';
    if (!cityPortCapacity(city)) return 'Dock closed until repaired.';
  }
  if (city.owner === state.turn && (city.servicesBlocked || city.servicesTurn !== state.turnSerial)) return 'City services resume next turn.';
}

function priceOf(city: RealmCity | undefined, request: CityTrainingRequest, tutorial: boolean): RealmTrainingPayment & { upkeep: number; turns: number } {
  if (request.type === 'ship') {
    const { gold, reserves, upkeep } = NAVAL_SHIPS[request.kind];
    const discount = factionTraditionBonus(city?.owner, 'ship-discount');
    return { gold: Math.round(gold * (100 - discount) / 100), reserves, upkeep, turns: realmShipyardRules[request.kind].turns };
  }
  const price = cityRecruitQuote(city ?? { id: '' }, request.kind, !city || tutorial);
  if (request.type === 'recruit') {
    const discount = request.kind === 'P' ? factionTraditionBonus(city?.owner, 'spear-discount') : 0;
    const gold = Math.round(price.gold * (100 - discount) / 100);
    const turns = trainingTurns[request.kind];
    return tutorial ? { gold, reserves: price.reserves, upkeep: price.upkeep, turns } : { ...price, gold, turns };
  }
  const source = cityRecruitQuote(city ?? { id: '' }, 'M', !city || tutorial);
  const turns = Object.hasOwn(militiaRetraining, request.kind) ? militiaRetraining[request.kind as MilitiaRetrainingKind] : 0;
  return { gold: Math.max(0, price.gold - source.gold), reserves: Math.max(0, price.reserves - source.reserves), upkeep: price.upkeep, turns };
}

function canPayTraining(faction: RealmFaction, price: RealmTrainingPayment): boolean {
  const stock = provinceStock(faction);
  return faction.gold >= price.gold && faction.reserves >= price.reserves
    && provinceCommodities.every((item) => stock[item] >= (price.materials?.[item] ?? 0));
}

function settlePayment(faction: RealmFaction, payment: RealmTrainingPayment, direction: -1 | 1): void {
  faction.gold += direction * payment.gold;
  faction.reserves += direction * payment.reserves;
  if (!payment.materials) return;
  const stock = faction.stock ??= emptyProvinceStock();
  for (const item of provinceCommodities) stock[item] += direction * (payment.materials[item] ?? 0);
}

export function realmTrainingQuote(state: RealmState, cityId: string, request: CityTrainingRequest): CityTrainingQuote {
  const city = state.cities.find(({ id, owner }) => id === cityId && owner === state.turn);
  const faction = realmFaction(state, state.turn);
  const price = priceOf(city, request, state.tutorial);
  if (!city || !faction || state.phase !== 'orders' || state.pending || state.report) {
    return { ...price, status: 'unavailable', reason: 'Training is currently unavailable.' };
  }
  if (request.type !== 'ship' && !realmRecruitKinds(state.tutorial).includes(request.kind)) {
    return { ...price, status: 'unavailable', reason: 'This unit is unavailable for training.' };
  }
  const source = request.type === 'retrain' ? trainingSource(state, city, request.unitId) : undefined;
  if (request.type === 'retrain' && (!price.turns || source?.kind !== 'M' || realmUnitTraining(state, request.unitId))) {
    return { ...price, source, status: 'unavailable', reason: 'Select an available militia unit in a city you control.' };
  }
  const requirement = trainingRequirement(city, request, state.tutorial);
  if (requirement) return { ...price, source, status: 'unavailable', requirement, reason: requirementText(requirement) };
  const slot = suitableSlot(allocateSlots(city, state.tutorial), request);
  const reason = serviceProblem(state, city, request) ?? (!slot ? unstaffedReason(request)
    : !canPayTraining(faction, price) ? 'Insufficient gold, reserves, or materials.' : undefined);
  if (reason) return { ...price, source, status: 'waiting', reason };
  return { ...price, source, slot, status: 'start', startTurn: faction.turns, readyTurn: faction.turns + price.turns };
}

function issueProblem(state: RealmState, city: RealmCity, request: CityTrainingRequest): string | undefined {
  if (request.type === 'retrain') return undefined;
  if (request.type === 'ship') {
    const dock = province(city.id).dock;
    if (!dock) return 'The city has no seaport.';
    const own = fleetAtPort(state, city.id, city.owner!);
    if (own) return own.ships.length >= 4 ? 'Ready. The fleet is full.' : undefined;
    if (state.fleets.some((fleet) => !fleet.held && fleetDockedAt(fleet, dock))) return 'Ready. Another fleet occupies the dock.';
    return undefined;
  }
  const army = armyInCity(state, city);
  if (!cityFieldCapacity(city) || army && army.units.length >= cityFieldCapacity(city)) return 'Ready. The army is full.';
  const gate = province(city.id).gate;
  if (!army && state.armies.some((group) => realmArmyOnLand(group) && distance(group.position, gate) < 0.1)) return 'Ready. The space by the gates is occupied.';
}

function deliverOrder(state: RealmState, city: RealmCity, order: RealmTrainingOrder): boolean {
  const { request } = order;
  if (request.type === 'recruit' && request.destinationArmyId && dispatchTrainedUnit(state, city, request.kind, request.destinationArmyId)) return true;
  if (issueProblem(state, city, request)) return false;
  if (request.type === 'ship') {
    const dock = province(city.id).dock!;
    const own = fleetAtPort(state, city.id, order.faction);
    const fleet = own ?? buildRealmFleet(state, order.faction, dock, []);
    fleet.ships.push({ id: nextRealmId(state, 'ship'), kind: request.kind, condition: 100 });
    if (!own) fleet.movement = realmFleetMarchBudget(order.faction);
  } else if (request.type === 'retrain') {
    const army = armyInCity(state, city);
    const unit = army?.units.find(({ id }) => id === request.unitId);
    if (!unit) return true;
    unit.kind = request.kind;
  } else {
    const own = armyInCity(state, city);
    const army = own ?? buildRealmArmy(state, order.faction, province(city.id).gate, [], city.id);
    army.units.push({ id: nextRealmId(state, 'unit'), kind: request.kind, strength: 100 });
    city.armyId = army.id;
    if (!own) army.movement = realmArmyMarchBudget(order.faction);
  }
  const name = request.type === 'ship' ? NAVAL_SHIPS[request.kind].name : LAND_UNITS[request.kind].name;
  noteRealm(state, request.type === 'ship' ? 'naval' : 'recruit', `${province(city.id).name} · ${name} · training complete.`, order.faction, [order.faction]);
  return true;
}

function retainValidOrders(state: RealmState, city: RealmCity): void {
  if (!city.training) return;
  city.training = city.training.filter(({ faction, request }) => faction === city.owner
    && (request.type !== 'retrain' || trainingSource(state, city, request.unitId)?.kind === 'M'));
  if (!city.training.length) delete city.training;
}

function processCityTraining(state: RealmState, city: RealmCity, faction: RealmFaction, advance: boolean): void {
  if (!city.training?.length) return;
  const progression = allocateSlots(city, state.tutorial);
  if (advance) for (const order of city.training) {
    if (order.paid && order.remainingTurns > 0 && order.lastProgressTurn !== faction.turns
      && !serviceProblem(state, city, order.request) && progression.some(({ orderId }) => orderId === order.id)) {
      order.remainingTurns--;
      order.lastProgressTurn = faction.turns;
    }
  }

  for (const order of [...city.training]) {
    if (!order.paid || order.remainingTurns > 0 || serviceProblem(state, city, order.request)
      || !allocateSlots(city, state.tutorial).some(({ orderId }) => orderId === order.id)) continue;
    if (deliverOrder(state, city, order)) city.training = city.training.filter(({ id }) => id !== order.id);
  }

  const slots = allocateSlots(city, state.tutorial);
  for (const order of city.training) {
    if (order.paid || serviceProblem(state, city, order.request) || trainingRequirement(city, order.request, state.tutorial)) continue;
    const slot = suitableSlot(slots, order.request);
    if (!slot) continue;
    const { gold, reserves, materials } = priceOf(city, order.request, state.tutorial);
    const price = { gold, reserves, ...(materials ? { materials } : {}) };
    if (!canPayTraining(faction, price)) continue;
    settlePayment(faction, price, -1);
    order.paid = price;
    order.lastProgressTurn = faction.turns;
    slot.orderId = order.id;
  }
  if (!city.training.length) delete city.training;
}

export function refreshRealmTraining(state: RealmState, advance = false): void {
  const faction = realmFaction(state, state.turn);
  for (const city of state.cities) {
    if (!city.training?.length) continue;
    retainValidOrders(state, city);
    if (city.owner === state.turn && faction && state.phase === 'orders' && !state.pending && !state.report) {
      processCityTraining(state, city, faction, advance);
    }
  }
}

export function beginRealmTraining(state: RealmState, cityId: string, request: CityTrainingRequest, queue = false): string | undefined {
  const quote = realmTrainingQuote(state, cityId, request);
  if (quote.status === 'unavailable' || (quote.status === 'waiting' && !queue)) return quote.reason;
  const city = state.cities.find(({ id }) => id === cityId)!;
  (city.training ??= []).push({ id: nextRealmId(state, 'training'), faction: state.turn, request, turns: quote.turns, remainingTurns: quote.turns });
  processCityTraining(state, city, realmFaction(state, state.turn)!, false);
}

function trainingRefund(order: RealmTrainingOrder): RealmTrainingPayment {
  if (!order.paid || !order.remainingTurns) return { gold: 0, reserves: 0 };
  const remaining = (amount: number) => Math.floor(amount * order.remainingTurns / order.turns);
  const materials = order.paid.materials;
  return { gold: remaining(order.paid.gold), reserves: remaining(order.paid.reserves),
    ...(materials ? { materials: Object.fromEntries(provinceCommodities.filter((item) => materials[item])
      .map((item) => [item, remaining(materials[item]!)])) } : {}) };
}

export function cancelRealmTraining(state: RealmState, cityId: string, orderId: string): string | undefined {
  const city = state.cities.find(({ id, owner }) => id === cityId && owner === state.turn);
  const order = city?.training?.find(({ id, faction }) => id === orderId && faction === state.turn);
  const faction = realmFaction(state, state.turn);
  if (!city || !order || !faction) return 'The training request is unavailable.';
  settlePayment(faction, trainingRefund(order), 1);
  city.training = city.training!.filter(({ id }) => id !== orderId);
  if (!city.training.length) delete city.training;
}

export function realmCityTraining(state: RealmState, cityId: string) {
  const city = state.cities.find(({ id }) => id === cityId);
  const slots = city ? allocateSlots(city, state.tutorial) : [];
  const faction = realmFaction(state, city?.owner ?? null);
  const summary = (slots: CityTrainingSlot[]) => ({ used: slots.filter(({ orderId }) => orderId).length, capacity: slots.length, slots });
  const orders = (city?.training ?? []).map((order): CityTrainingOrderView => {
    const slot = slots.find(({ orderId }) => orderId === order.id);
    const requirement = trainingRequirement(city!, order.request, state.tutorial);
    const problem = serviceProblem(state, city!, order.request) ?? (requirement ? requirementText(requirement) : undefined);
    const view = { ...order, slot, refund: trainingRefund(order) };
    if (!order.paid) {
      const available = suitableSlot(slots, order.request);
      const stock = faction && canPayTraining(faction, priceOf(city, order.request, state.tutorial));
      return { ...view, status: 'waiting', reason: problem ?? (!available ? unstaffedReason(order.request)
        : !stock ? 'Insufficient gold, reserves, or materials.' : 'Awaiting start.') };
    }
    if (problem || !slot) return { ...view, status: 'paused', reason: problem ?? unstaffedReason(order.request) };
    if (!order.remainingTurns) return { ...view, status: 'ready', reason: issueProblem(state, city!, order.request) };
    return { ...view, status: 'active', readyTurn: (faction?.turns ?? 0) + order.remainingTurns };
  });
  return { land: summary(slots.filter(({ kind }) => kind !== 'shipyard')), shipyard: summary(slots.filter(({ kind }) => kind === 'shipyard')), orders };
}

export function cityTrainingProjectEffect(city: RealmCity, request: CityProjectRequest) {
  const quote = cityProjectQuote(city, request);
  const effect = { generalSlots: 0, specialtySlots: 0, shipyardSlots: 0, landUnlocks: [] as LandUnitKind[], shipUnlocks: [] as ShipKind[] };
  if (!quote) return effect;
  if (request.kind === 'level') return { ...effect, generalSlots: 1 };
  if (request.kind === 'port') return { ...effect, shipyardSlots: 1,
    shipUnlocks: (Object.keys(realmShipyardRules) as ShipKind[]).filter((kind) => realmShipyardRules[kind].level === quote.target) };
  if (request.kind !== 'district' || !(trainingDistrictTypes as readonly DistrictType[]).includes(request.district)) return effect;
  const development = cityDevelopment(city);
  const result = { ...city, development: { ...development, districts: { ...development.districts, [request.district]: quote.target } } };
  return { ...effect, specialtySlots: 1,
    landUnlocks: realmRecruitKinds().filter((kind) => cityRecruitmentLock(city, kind) && !cityRecruitmentLock(result, kind)) };
}
