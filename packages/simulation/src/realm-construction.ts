import { factionTraditionBonus } from './faction-traditions';
import {
  advanceCityProject, applyCityProjectResult, beginCityProject, canAffordCityProject, cityDevelopment,
  cityProjectName, cityProjectQuote, cityProjectRank, cityProjectResultLabel, emptyProvinceStock, provinceCommodities,
} from './realm-development';
import type { CityProjectPayment, CityProjectRequest, QueuedCityProject } from './realm-development';
import { realmProvinceEffectValue, realmProvinceEventEffects } from './realm-events';
import { province, realmFaction } from './realm-land';
import type { RealmCity, RealmState } from './realm-model';
import { cityTrainingProjectEffect } from './realm-training';
import { nextRealmId, noteRealm } from './realm-turn';

type BaseQuote = NonNullable<ReturnType<typeof cityProjectQuote>>;
export interface RealmConstructionQuote extends CityProjectPayment {
  current?: number;
  target?: number;
  turns: number;
  status: 'start' | 'waiting' | 'unavailable';
  reason?: string;
  readyTurn?: number;
  speedBonus: number;
  discount: number;
  effect?: ReturnType<typeof cityTrainingProjectEffect>;
}

export interface RealmConstructionOrderView {
  id: string;
  request: CityProjectRequest;
  target: number;
  status: 'active' | 'waiting' | 'paused';
  remainingTurns?: number;
  readyTurn?: number;
  reason?: string;
  refund: CityProjectPayment;
}

function portBlockaded(state: RealmState, cityId: string): boolean {
  return state.blockades.some(({ portId }) => portId === cityId);
}

function interruption(state: RealmState, city: RealmCity, request: CityProjectRequest): string | undefined {
  if (city.siegeArmyId) return 'Work is suspended by the land siege.';
  if (request.kind === 'repair-port' && portBlockaded(state, city.id)) return 'Repairs are suspended by the naval blockade.';
  if (city.owner === state.turn && (city.servicesBlocked || city.servicesTurn !== state.turnSerial)) return 'City services resume next turn.';
}

function builderDiscount(state: RealmState, city: RealmCity): number {
  return city.owner === null ? 0 : realmProvinceEffectValue(state, city.owner, city.id, 'construction-discount')
    + factionTraditionBonus(city.owner, 'construction-discount');
}

function builderSpeedAt(state: RealmState, city: RealmCity, request: CityProjectRequest, turn: number): number {
  if (city.owner === null || request.kind === 'demolish') return 0;
  const bonuses = realmProvinceEventEffects(state, city.owner, city.id)
    .filter(({ startsTurn, throughTurn }) => startsTurn <= turn && throughTurn >= turn)
    .flatMap(({ effects }) => effects.filter(({ kind }) => kind === 'construction-speed'));
  return Math.max(0, Math.min(1, bonuses.reduce((total, { amount }) => total + amount, 0)));
}

function constructionDuration(state: RealmState, city: RealmCity, request: CityProjectRequest, stages: number, startTurn: number): number {
  let turns = 0;
  while (stages > 0) stages -= 1 + builderSpeedAt(state, city, request, startTurn + ++turns);
  return turns;
}

function adjustedProjectPrice(base: BaseQuote, discount: number): BaseQuote {
  return { ...base, gold: Math.max(0, Math.round(base.gold * (1 - discount / 100))) };
}

function estimate(state: RealmState, city: RealmCity, currentTurn: number) {
  const development = cityDevelopment(city);
  const projected = { ...city, development: { ...development, districts: { ...development.districts },
    ...(development.provision ? { provision: { ...development.provision } } : {}) } };
  let startTurn = currentTurn;
  if (development.project) {
    startTurn += constructionDuration(state, city, development.project.request, development.project.remainingTurns, startTurn);
    applyCityProjectResult(projected, development.project);
  }
  for (const order of development.projectQueue ?? []) {
    const quote = cityProjectQuote(projected, order.request);
    if (!quote || quote.reason || quote.target !== order.target) continue;
    applyCityProjectResult(projected, { request: order.request, target: order.target });
    startTurn += constructionDuration(state, city, order.request, quote.turns, startTurn);
  }
  return { projected, startTurn };
}

function unavailableProject(request: CityProjectRequest): string {
  return request.kind === 'demolish' ? 'This district cannot be demolished.' : 'The upgrade is unavailable or has already been fully scheduled.';
}

export function realmConstructionQuote(state: RealmState, cityId: string, request: CityProjectRequest): RealmConstructionQuote {
  const city = state.cities.find(({ id, owner }) => id === cityId && owner === state.turn);
  const owner = realmFaction(state, state.turn);
  const empty = { gold: 0, supplies: {}, turns: 0, speedBonus: 0, discount: 0 };
  if (!city || !owner || state.tutorial || state.phase !== 'orders' || state.pending || state.report) {
    return { ...empty, status: 'unavailable', reason: 'City projects are available on your turn.' };
  }
  const { projected, startTurn } = estimate(state, city, owner.turns);
  const base = cityProjectQuote(projected, request);
  const effects = { discount: builderDiscount(state, city), speedBonus: builderSpeedAt(state, city, request, startTurn + 1),
    effect: cityTrainingProjectEffect(projected, request) };
  if (!base) return { ...empty, ...effects, status: 'unavailable', reason: unavailableProject(request) };
  const price = adjustedProjectPrice(base, effects.discount);
  const turns = constructionDuration(state, city, request, price.turns, startTurn);
  const current = cityProjectRank(projected, request);
  if (price.reason) return { ...price, ...effects, turns, current, status: 'unavailable' };
  const development = cityDevelopment(city);
  const reason = interruption(state, city, request) ?? (development.project || development.projectQueue?.length ? 'Work is underway. The requested project will start after it finishes.'
    : !canAffordCityProject(owner, price) ? 'Insufficient gold or materials.' : undefined);
  if (reason) return { ...price, ...effects, turns, current, status: 'waiting', reason };
  return { ...price, ...effects, turns, current, status: 'start', readyTurn: owner.turns + turns };
}

function startQueuedConstruction(state: RealmState, city: RealmCity): void {
  const development = city.development;
  const faction = realmFaction(state, state.turn);
  if (!development?.projectQueue?.length || development.project || !faction) return;
  const discount = builderDiscount(state, city);
  for (const order of [...development.projectQueue]) {
    const base = cityProjectQuote(city, order.request);
    if (order.faction !== city.owner || (order.request.kind !== 'demolish' && cityProjectRank(city, order.request) >= order.target)) {
      development.projectQueue = development.projectQueue.filter(({ id }) => id !== order.id);
      continue;
    }
    if (!base || base.target !== order.target || base.reason || interruption(state, city, order.request)) continue;
    const price = adjustedProjectPrice(base, discount);
    if (beginCityProject(state, city.id, order.request, price)) continue;
    const project = city.development!.project!;
    Object.assign(project, { id: order.id, turns: price.turns, payment: { gold: price.gold, supplies: price.supplies } });
    development.projectQueue = development.projectQueue.filter(({ id }) => id !== order.id);
    noteRealm(state, 'construction', `${province(city.id).name} · work started on ${cityProjectName(city.id, order.request)}.`, faction.id, [faction.id]);
    break;
  }
  if (!development.projectQueue.length) delete development.projectQueue;
}

export function refreshRealmConstruction(state: RealmState): void {
  if (state.tutorial || state.phase !== 'orders' || state.pending || state.report) return;
  for (const city of state.cities) if (city.owner === state.turn && city.development?.projectQueue?.length) startQueuedConstruction(state, city);
}

export function advanceRealmConstruction(state: RealmState, city: RealmCity): void {
  const project = city.development?.project;
  if (!project) return;
  const speed = 1 + builderSpeedAt(state, city, project.request, realmFaction(state, city.owner)?.turns ?? 0);
  const completed = advanceCityProject(city, portBlockaded(state, city.id), speed);
  if (completed) noteRealm(state, 'construction', `${province(city.id).name} · ${cityProjectName(city.id, completed.request)} ${cityProjectResultLabel(completed.request, completed.target)}.`,
    city.owner, city.owner !== null ? [city.owner] : undefined);
}

export function submitRealmConstruction(state: RealmState, cityId: string, request: CityProjectRequest, queue = false): string | undefined {
  const quote = realmConstructionQuote(state, cityId, request);
  if (quote.target === undefined || quote.status === 'unavailable' || (quote.status === 'waiting' && !queue)) return quote.reason;
  const city = state.cities.find(({ id }) => id === cityId)!;
  const development = city.development ??= cityDevelopment(city);
  (development.projectQueue ??= []).push({ id: nextRealmId(state, 'construction'), faction: state.turn, request, target: quote.target });
  startQueuedConstruction(state, city);
}

function refundProject(project: NonNullable<ReturnType<typeof cityDevelopment>['project']>): CityProjectPayment {
  if (!project.payment || !project.turns) return { gold: 0, supplies: {} };
  const { payment, remainingTurns, turns } = project;
  const refund = (amount: number) => Math.floor(amount * remainingTurns / turns);
  const supplies = Object.fromEntries(provinceCommodities.filter((item) => payment.supplies[item])
    .map((item) => [item, refund(payment.supplies[item]!)]));
  return { gold: refund(payment.gold), supplies };
}

export function cancelRealmConstruction(state: RealmState, cityId: string, orderId: string): string | undefined {
  const city = state.cities.find(({ id, owner }) => id === cityId && owner === state.turn);
  const development = city?.development;
  const faction = realmFaction(state, state.turn);
  if (!city || !development || !faction) return 'The work is unavailable.';
  const project = development.project;
  if (project && (project.id ?? `existing-${cityId}`) === orderId) {
    const { gold, supplies } = refundProject(project);
    faction.gold += gold;
    const stock = faction.stock ??= emptyProvinceStock();
    for (const item of provinceCommodities) stock[item] += supplies[item] ?? 0;
    development.project = null;
    return;
  }
  const index = development.projectQueue?.findIndex(({ id, faction }) => id === orderId && faction === state.turn) ?? -1;
  if (index < 0) return 'The work is unavailable.';
  development.projectQueue!.splice(index, 1);
  if (!development.projectQueue!.length) delete development.projectQueue;
}

export function realmCityConstruction(state: RealmState, cityId: string): RealmConstructionOrderView[] {
  const city = state.cities.find(({ id }) => id === cityId);
  if (!city || !city.development) return [];
  const { project, projectQueue } = city.development;
  const orders: RealmConstructionOrderView[] = [];
  if (project) {
    const reason = interruption(state, city, project.request);
    const turn = realmFaction(state, city.owner)?.turns ?? 0;
    orders.push({ id: project.id ?? `existing-${cityId}`, request: project.request, target: project.target,
      status: reason ? 'paused' : 'active', remainingTurns: project.remainingTurns, reason,
      readyTurn: reason ? undefined : turn + constructionDuration(state, city, project.request, project.remainingTurns, turn), refund: refundProject(project) });
  }
  for (const { id, request, target } of projectQueue ?? []) {
    const owner = realmFaction(state, city.owner);
    const base = cityProjectQuote(city, request);
    const reason = interruption(state, city, request) ?? (base?.target !== target ? 'The previous level or district is required.' : base.reason
      ?? (owner && !canAffordCityProject(owner, adjustedProjectPrice(base, builderDiscount(state, city))) ? 'Insufficient gold or materials.'
        : 'Waiting for a construction crew.'));
    orders.push({ id, request, target, status: 'waiting', reason, refund: { gold: 0, supplies: {} } });
  }
  return orders;
}
