import { atlas } from './atlas';
import { cityDevelopment, cityFoodUpkeep, cityHarvest, emptyProvinceStock, ensureCityProvision } from './realm-development';
import type { CityWeather } from './realm-development';
import type { RealmCity, RealmState } from './realm-model';

export interface RealmProvinceNotice {
  cityId: string;
  text: string;
}

const provinces = new Map(atlas.provinces.map((province) => [province.id, province]));

export const cityWeatherNames: Record<CityWeather, string> = {
  drought: 'Засуха', rain: 'Благодатные дожди', illness: 'Болезнь', storm: 'Шторм',
};

function provinceNumber(cityId: string): number {
  return Number(cityId.slice(1)) || 0;
}

export function provinceWeather(cityId: string, round: number): CityWeather | undefined {
  if (round < 3) return undefined;
  const place = provinces.get(cityId);
  if (!place) return undefined;
  const number = provinceNumber(cityId);
  const season = (round + number * 7 + Math.floor(number / 10) * 3) % 12;
  if (season === 0 || season === 1) return 'drought';
  if (season === 3) return 'rain';
  if (season === 7) return 'illness';
  if (season === 9 && place.dock) return 'storm';
}

function notice(cityId: string, event: string): RealmProvinceNotice {
  return { cityId, text: `${provinces.get(cityId)?.name ?? cityId} · ${event}` };
}

function weakenGuards(city: RealmCity, loss: number): void {
  for (const guard of city.garrison) {
    if (guard.strength > 0) guard.strength = Math.max(1, guard.strength - loss);
  }
}

export function advanceRealmProvinceEvents(state: RealmState, factionId: number): RealmProvinceNotice[] {
  if (state.tutorial) return [];
  const events: RealmProvinceNotice[] = [];
  for (const city of state.cities) {
    if (city.owner !== factionId) continue;
    const weather = provinceWeather(city.id, state.round);
    if (!weather && !city.development?.provision?.weather) continue;
    const provision = ensureCityProvision(city);
    if (provision.weatherRound === state.round) continue;
    const previous = provision.weather;
    provision.weatherRound = state.round;
    provision.weather = weather;
    if (weather === 'drought' && previous !== 'drought') {
      events.push(notice(city.id, 'Засуха снизила урожай. Орошение помогает пережить сухой сезон.'));
    } else if (weather === 'rain') {
      events.push(notice(city.id, 'Благодатные дожди подняли урожай и ускорили рост города.'));
    } else if (weather === 'illness') {
      weakenGuards(city, 5);
      events.push(notice(city.id, 'Болезнь замедлила рост и ослабила гарнизон.'));
    } else if (weather === 'storm') {
      const severe = (Math.floor(state.round / 12) + provinceNumber(city.id)) % 2 === 0;
      provision.dockCondition = Math.max(0, (provision.dockCondition ?? 100) - (severe ? 62 : 36));
      const status = provision.dockCondition < 45 ? 'порт закрыт до ремонта' : 'торговый доход порта снизился';
      events.push(notice(city.id, `Шторм повредил причал · ${provision.dockCondition}% · ${status}. Дожди принесли дополнительный урожай.`));
    }
  }
  return events;
}

export function applyRealmFoodAndGrowth(state: RealmState, factionId: number): RealmProvinceNotice[] {
  if (state.tutorial) return [];
  const faction = state.factions.find(({ id }) => id === factionId);
  if (!faction) return [];
  const settlements = state.cities.filter((city) => city.owner === factionId && city.development?.provision?.provisionRound !== state.round)
    .map((city) => ({ city, upkeep: cityFoodUpkeep(city), harvest: cityHarvest(city), provision: ensureCityProvision(city) }));
  if (!settlements.length) return [];
  const stock = faction.stock ??= emptyProvinceStock();
  const needed = settlements.reduce((total, { upkeep }) => total + upkeep, 0);
  const available = stock.food;
  let shortfall = Math.max(0, needed - available);
  stock.food = Math.max(0, available - needed);
  const abundant = settlements.reduce((total, { harvest }) => total + harvest, 0) >= needed + 3;
  const events: RealmProvinceNotice[] = [];
  settlements.sort((a, b) => Number(!!b.city.siegeArmyId) - Number(!!a.city.siegeArmyId)
    || Number(b.provision.weather === 'drought') - Number(a.provision.weather === 'drought')
    || (b.upkeep - b.harvest) - (a.upkeep - a.harvest) || a.city.id.localeCompare(b.city.id));
  for (const { city, upkeep, provision } of settlements) {
    provision.provisionRound = state.round;
    const missing = Math.min(shortfall, upkeep);
    shortfall -= missing;
    if (missing > 0) {
      provision.hunger += 1;
      provision.growth = Math.max(0, provision.growth - 12);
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
    if (provision.weather === 'illness') provision.growth = Math.max(0, provision.growth - 7);
    else {
      const weather = provision.weather === 'rain' ? 8 : provision.weather === 'drought' ? -3 : 0;
      const growth = 6 + provision.irrigation * 2 + (abundant ? 4 : 0) + weather;
      if (development.level < 6) provision.growth = Math.min(100, provision.growth + growth);
      if (provision.growth === 100 && !development.project && development.level < 6) {
        development.level += 1;
        provision.growth = 0;
        events.push(notice(city.id, `Город вырос до уровня ${development.level}.`));
      }
    }
  }
  return events;
}
