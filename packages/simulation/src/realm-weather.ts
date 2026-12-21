import { atlas } from './atlas';
import type { Point } from './atlas';
import type { RealmCity, RealmState } from './realm-model';

export type CityWeather = 'drought' | 'rain' | 'illness' | 'storm' | 'fog' | 'frost' | 'flood' | 'tailwind';

export const cityWeatherNames: Record<CityWeather, string> = {
  drought: 'Засуха', rain: 'Благодатные дожди', illness: 'Болезнь', storm: 'Шторм',
  fog: 'Густой туман', frost: 'Заморозки', flood: 'Паводок', tailwind: 'Попутный ветер',
};

export const cityWeatherDescriptions: Record<CityWeather, string> = {
  drought: 'Снижает урожай. Орошение смягчает потери.',
  rain: 'Поднимает урожай и ускоряет рост города.',
  illness: 'Замедляет рост, ослабляет охрану и мешает её восстановлению.',
  storm: 'Повреждает причал. Дождь приносит дополнительный урожай.',
  fog: 'Города и отряды в зоне тумана видят примерно на треть меньше.',
  frost: 'Город расходует на 2 еды больше за ход и получает на 4 пункта роста меньше.',
  flood: 'Дороги через провинцию закрыты для обозов. Город получает на 8%, 14% или 22% меньше налогового дохода в зависимости от силы паводка.',
  tailwind: 'Действующие морские рейсы дают на 20% больше золота.',
};

export const provinceWeatherRules = { fogSightFactor: 0.67, fogHarborRadius: 38, frostFood: 2, frostGrowth: -4,
  tailwindTradeFactor: 1.2 } as const;

export const provinceFloodSeverities = [
  { title: 'Умеренный', percent: 8 },
  { title: 'Сильный', percent: 14 },
  { title: 'Тяжёлый', percent: 22 },
] as const;
type FloodSeverity = typeof provinceFloodSeverities[number];

interface WeatherTerm { kind: CityWeather; startsRound: number; throughRound: number; flood?: FloodSeverity }
export interface RealmProvinceWeatherStatus extends WeatherTerm {
  cityId: string;
  title: string;
  description: string;
  duration: number;
  remaining: number;
}

const places = new Map(atlas.provinces.map((site) => [site.id, site]));
const calendarCache = new Map<string, readonly (WeatherTerm | undefined)[]>();
const riverProvinces = new Map<string, boolean>();
const climateSize = 12;
const climateBegins = 3;

export function provinceNumber(cityId: string): number {
  return Number(cityId.slice(1)) || 0;
}

function localRandom(seed: number) {
  let x = seed >>> 0;
  return () => {
    x = (x + 0x6D2B79F5) >>> 0;
    let value = Math.imul(x ^ x >>> 15, x | 1);
    value ^= value + Math.imul(value ^ value >>> 7, value | 61);
    return ((value ^ value >>> 14) >>> 0) / 4294967296;
  };
}

function floodSeverity(cityId: string, start: number, eventSeed: number): FloodSeverity {
  const rand = localRandom(eventSeed ^ Math.imul(provinceNumber(cityId), 0x7f4a7c15) ^ Math.imul(start, 0x846ca68b));
  return provinceFloodSeverities[Math.floor(rand() * provinceFloodSeverities.length)];
}

function segmentDistance([x, y]: Point, [ax, ay]: Point, [bx, by]: Point) {
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSquared = dx * dx + dy * dy;
  const along = lengthSquared ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / lengthSquared)) : 0;
  return Math.hypot(x - ax - along * dx, y - ay - along * dy);
}

function nearRiver(cityId: string) {
  const cached = riverProvinces.get(cityId);
  if (cached !== undefined) return cached;
  const gate = places.get(cityId)?.gate;
  const near = !!gate && atlas.water.tributaries.some(({ centerline }) => centerline.slice(1)
    .some((end, index) => segmentDistance(gate, centerline[index], end) <= 56));
  riverProvinces.set(cityId, near);
  return near;
}

function oldWeatherTerm(cityId: string, coastal: boolean, round: number): WeatherTerm | undefined {
  const number = provinceNumber(cityId);
  const slot = (round + number * 7 + Math.floor(number / 10) * 3) % climateSize;
  if (slot === 0 || slot === 1) return { kind: 'drought', startsRound: Math.max(climateBegins, round - slot), throughRound: round - slot + 1 };
  const kind = slot === 3 ? 'rain' : slot === 7 ? 'illness' : slot === 9 && coastal ? 'storm' : undefined;
  if (kind) return { kind, startsRound: round, throughRound: round };
}

function localCalendar(cityId: string, period: number, eventSeed: number, classic = false) {
  const key = `${Number(classic)}/${eventSeed}/${period}/${cityId}`;
  const cached = calendarCache.get(key);
  if (cached) return cached;
  const place = places.get(cityId)!;
  const number = provinceNumber(cityId);
  const start = climateBegins + period * climateSize;
  const rand = localRandom(eventSeed ^ Math.imul(number, 691) ^ Math.imul(period, 0x9e3779b9));
  const calendar: (WeatherTerm | undefined)[] = Array.from({ length: climateSize }, (_, index) =>
    classic ? oldWeatherTerm(cityId, Boolean(place.dock), start + index) : undefined);
  function add(kind: CityWeather, slot: number, duration: number) {
    const startsRound = start + slot;
    const term: WeatherTerm = { kind, startsRound, throughRound: startsRound + duration - 1 };
    if (kind === 'flood') term.flood = floodSeverity(cityId, startsRound, eventSeed);
    calendar.fill(term, slot, slot + duration);
  }
  // Keep the original seeded calendar and its RNG calls. New fronts only use its free slots.
  if (!classic) {
    const dry = Math.floor(rand() * 10);
    add('drought', dry, 2);
    const slots = Array.from({ length: climateSize }, (_, index) => index).filter((index) => !calendar[index]);
    for (const kind of ['rain', 'illness', 'storm'] as const) {
      const [slot] = slots.splice(Math.floor(rand() * slots.length), 1);
      if (kind !== 'storm' || place.dock) add(kind, slot, 1);
    }
  }
  const river = nearRiver(cityId);
  const extras: { kind: CityWeather; min: number; max: number }[] = [];
  if (place.dock || river) extras.push({ kind: 'fog', min: 1, max: 2 });
  if (river) extras.push({ kind: 'flood', min: 1, max: 2 });
  if (!place.dock && place.gate[1] <= atlas.coordinates.dimensions[1] * 0.53) extras.push({ kind: 'frost', min: 2, max: 3 });
  if (place.dock) extras.push({ kind: 'tailwind', min: 1, max: 1 });
  // Rotate the leading front so a port can expect both fog and sailing weather over successive seasons.
  const primary = Math.abs(Math.imul(eventSeed, 17) + number + period) % Math.max(1, extras.length);
  const fronts = rand() < 0.34 ? 2 : 1;
  let first = true;
  for (let placed = 0; placed < fronts && extras.length;) {
    const [{ kind, min, max }] = extras.splice(first ? primary : Math.floor(rand() * extras.length), 1);
    first = false;
    for (let length = min + Math.floor(rand() * (max - min + 1)); length >= min; length--) {
      const available = Array.from({ length: climateSize - length + 1 }, (_, index) => index)
        .filter((slot) => calendar.slice(slot, slot + length).every((term) => !term));
      if (!available.length) continue;
      add(kind, available[Math.floor(rand() * available.length)], length);
      placed++;
      break;
    }
  }
  if (calendarCache.size >= 640) calendarCache.clear();
  calendarCache.set(key, calendar);
  return calendar;
}

function weatherTerm(cityId: string, round: number, eventSeed?: number, classic = false): WeatherTerm | undefined {
  if (round < climateBegins) return;
  const place = places.get(cityId);
  if (!place) return;
  if (eventSeed !== undefined) {
    const offset = round - climateBegins;
    return localCalendar(cityId, Math.floor(offset / climateSize), eventSeed, classic)[offset % climateSize];
  }
  return oldWeatherTerm(cityId, Boolean(place.dock), round);
}

export function provinceWeather(cityId: string, round: number, eventSeed?: number): CityWeather | undefined {
  return weatherTerm(cityId, round, eventSeed)?.kind;
}

function currentWeather(state: RealmState, city: Pick<RealmCity, 'id' | 'development'>) {
  if (state.tutorial) return;
  const classicExtras = state.eventSeed === undefined && (state.weatherExtrasFromRound ?? Infinity) <= state.round;
  const seed = classicExtras ? state.campaignStart?.seed ?? 9031 : state.eventSeed;
  let planned = weatherTerm(city.id, state.round, seed, classicExtras);
  if (classicExtras && planned && ['fog', 'frost', 'flood', 'tailwind'].includes(planned.kind)) {
    planned = { ...planned, startsRound: Math.max(planned.startsRound, state.weatherExtrasFromRound!) };
  }
  const applied = city.development?.provision;
  if (applied?.weatherRound === state.round && applied.weather !== planned?.kind) {
    // Restored games keep the phenomenon already applied in this round.
    if (!applied.weather) return;
    const fallback: WeatherTerm = { kind: applied.weather, startsRound: state.round, throughRound: state.round };
    if (applied.weather === 'flood') fallback.flood = floodSeverity(city.id, state.round, seed ?? state.campaignStart?.seed ?? 9031);
    return fallback;
  }
  return planned;
}

export function realmProvinceWeatherKind(state: RealmState, city: Pick<RealmCity, 'id' | 'development'>) {
  return currentWeather(state, city)?.kind;
}

export function realmProvinceFloodTaxLoss(state: RealmState, city: Pick<RealmCity, 'id' | 'development'>, taxIncome: number): number {
  const flood = currentWeather(state, city)?.flood;
  return flood ? Math.round(taxIncome * flood.percent / 100) : 0;
}

export function realmProvinceWeatherStatus(state: RealmState, cityId: string): RealmProvinceWeatherStatus | undefined {
  const city = state.cities.find(({ id }) => id === cityId);
  const term = city && currentWeather(state, city);
  if (!term) return;
  const description = term.flood
    ? `${term.flood.title} паводок. Налоговый доход города снижается на ${term.flood.percent}% за раунд. Дороги через провинцию закрыты для обозов.`
    : cityWeatherDescriptions[term.kind];
  return { ...term, cityId, title: cityWeatherNames[term.kind], description,
    duration: term.throughRound - term.startsRound + 1, remaining: term.throughRound - state.round + 1 };
}

export function realmProvinceWeatherList(state: RealmState, viewer = state.player): RealmProvinceWeatherStatus[] {
  return state.cities.filter(({ owner }) => owner === viewer).flatMap(({ id }) => realmProvinceWeatherStatus(state, id) ?? []);
}
