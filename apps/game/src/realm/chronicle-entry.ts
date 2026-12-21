import { atlas, cityWeatherDescriptions, cityWeatherNames, realmCaptureHeadline, realmFactionIdentity, realmProvinceEventCatalog } from "@crownmere/simulation";
import type { CityWeather, RealmLogEntry } from "@crownmere/simulation";

export interface ChronicleStory {
  type: "weather" | "province" | "capture";
  title: string;
  city: string;
  headline: string;
  lead: string;
  details: string[];
  artKind?: string;
}

const places = new Map(atlas.provinces.map(({ id, name }) => [id, name]));
const names = new Set(places.values());
const events = new Map(realmProvinceEventCatalog.map((event) => [event.kind, event]));
const weatherOpenings: Record<CityWeather, string> = {
  drought: "установилась засуха. Дождей не было, и почва на полях пересохла.",
  rain: "прошли долгожданные дожди. Земля напиталась влагой, а посевы пошли в рост.",
  illness: "распространилась болезнь. Во многих дворах понадобилась помощь, и часть местной охраны выбыла из строя.",
  storm: "разразился шторм. Волны ударили по причалу, а дождь напоил поля.",
  fog: "сгустился туман. С городских стен и с дороги стало труднее видеть, что происходит вокруг.",
  frost: "ударили заморозки. Землю прихватило холодом, и жители стали быстрее расходовать припасы.",
  flood: "поднялась вода. Она затопила дороги, которыми пользовались обозы.",
  tailwind: "подул попутный ветер. Торговые суда вышли в море под полными парусами.",
};

function where(city: string, owner: number | null, viewer: number): string {
  if (owner === viewer) return `В наших землях, в провинции «${city}»,`;
  const identity = realmFactionIdentity(owner);
  return identity ? `В провинции «${city}» державы «${identity.name}»` : `В провинции «${city}»`;
}

function weatherFor(entry: RealmLogEntry, message: string): CityWeather | undefined {
  const kind = entry.eventKind?.replace(/^weather-/, "");
  if (kind) return Object.hasOwn(cityWeatherNames, kind) ? kind as CityWeather : undefined;
  return (Object.entries(cityWeatherNames) as [CityWeather, string][]).find(([, title]) =>
    message === title || [" ", " ·", ".", ",", ":"].some((separator) => message.startsWith(title + separator)))?.[0];
}

function captureStory(entry: RealmLogEntry, viewer: number): ChronicleStory | undefined {
  const legacyCity = /^(.+) меняет владельца\.$/.exec(entry.text)?.[1];
  const city = (entry.provinceId && places.get(entry.provinceId)) || (legacyCity && names.has(legacyCity) ? legacyCity : undefined);
  const capture = entry.capture;
  const to = capture?.to ?? (legacyCity ? entry.faction : null);
  if (!city || to == null) return;
  const from = capture?.from;
  const cause = capture?.cause;
  const former = realmFactionIdentity(from);
  const patron = realmFactionIdentity(capture?.actor);
  const headline = realmCaptureHeadline(city, { to, cause });
  const previous = from === null ? "До смены власти провинция была нейтральной."
    : from === viewer && former ? `До этого провинция принадлежала нашей державе «${former.name}».`
    : former ? `До этого провинция принадлежала державе «${former.name}».` : undefined;
  const restoration = cause === "restoration" && patron ? `Восстановленная держава стала вассалом державы «${patron.name}».` : undefined;
  const consequence = capture ? "Местные городские услуги приостановлены до следующего хода нового владельца." : undefined;
  const title = cause === "restoration" ? "Восстановление державы" : cause === "bribery" ? "Подкуп города" : cause === "assault" ? "Взятие города" : "Смена владельца";
  return { type: "capture", title, city, headline, lead: headline,
    details: [previous, restoration, consequence, entry.details].filter((item): item is string => Boolean(item)) };
}

export function chronicleStory(entry: RealmLogEntry, viewer: number): ChronicleStory | undefined {
  if (entry.type === "capture") return captureStory(entry, viewer);
  if (entry.type !== "event" && entry.type !== "turn" && entry.type !== "income") return;
  const divider = entry.text.indexOf(" · ");
  const prefix = divider < 0 ? "" : entry.text.slice(0, divider);
  const knownPrefix = names.has(prefix);
  const city = (entry.provinceId && places.get(entry.provinceId)) || (knownPrefix ? prefix : undefined);
  if (!city) return;
  const message = knownPrefix ? entry.text.slice(divider + 3) : entry.text;
  const locality = where(city, entry.faction, viewer);
  const catalogueEntry = entry.eventKind ? events.get(entry.eventKind) : realmProvinceEventCatalog.find(({ title }) => message.startsWith(`${title}.`));
  const weather = catalogueEntry ? undefined : weatherFor(entry, message);
  if (weather) {
    const title = cityWeatherNames[weather];
    const header = `${title} · `;
    const report = message.startsWith(header) ? message.slice(header.length) : message === title ? "" : message;
    const effect = report || cityWeatherDescriptions[weather];
    return { type: "weather", title, city, headline: `${city} · ${title}`, lead: `${locality} ${weatherOpenings[weather]}`,
      details: entry.details && entry.details !== effect ? [effect, entry.details] : [effect], artKind: `weather-${weather}` };
  }
  const famine = message.startsWith("Голод · ");
  const recovering = message.startsWith("Запасы еды пополнены.");
  const growth = message.startsWith("Город вырос до уровня ");
  const unrest = entry.eventKind === "civil-unrest";
  const title = catalogueEntry?.title ?? (famine ? "Голод" : recovering ? "Запасы пополнены" : growth ? "Рост города" : unrest ? "Недовольство в городе" : "Вести из провинции");
  const lead = famine ? `${locality} оскудели запасы. Жители не получили полный паёк.`
    : recovering ? `${locality} снова есть чем накормить жителей.`
    : growth ? `${locality} появились новые дворы, и город разросся.`
    : unrest ? `${locality} всё чаще слышны жалобы на местную власть.`
    : `${locality} произошло событие «${title}».`;
  if (!catalogueEntry && !famine && !recovering && !growth && !unrest) return;
  return { type: "province", title, city, headline: entry.text, lead,
    details: [entry.details, message].filter((item): item is string => Boolean(item)),
    artKind: entry.eventKind ?? catalogueEntry?.kind ?? (famine ? "drought" : recovering ? "food-preservation" : undefined) };
}
