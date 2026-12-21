import { atlas, cityWeatherDescriptions, cityWeatherNames, realmCaptureHeadline, realmChronicleWarEntry, realmDiplomaticIntel,
  realmFactionIdentity, realmProvinceEventCatalog, realmVisibleLog, realmWarHeadline } from "@crownmere/simulation";
import type { Agreement, CityWeather, RealmLogEntry, RealmState } from "@crownmere/simulation";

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
const factionName = (id: number) => realmFactionIdentity(id)?.name ?? String(id);
const agreements: Record<Agreement, string> = {
  alliance: "оборонительный союз", trade: "торговый договор", passage: "право прохода",
  nonaggression: "пакт о ненападении", peace: "мир", truce: "перемирие",
};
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
  const patron = capture?.actor === viewer || capture?.to === viewer ? realmFactionIdentity(capture.actor) : undefined;
  const headline = realmCaptureHeadline(city, { to, cause });
  const previous = from === null ? "До смены власти провинция была нейтральной."
    : from === viewer && former ? `До этого провинция принадлежала нашей державе «${former.name}».`
    : former ? `До этого провинция принадлежала державе «${former.name}».` : undefined;
  const restoration = cause === "restoration" && patron ? `Восстановленная держава стала вассалом державы «${patron.name}».` : undefined;
  const consequence = capture ? "Местные городские услуги приостановлены до следующего хода нового владельца." : undefined;
  const title = cause === "restoration" ? "Восстановление державы" : cause === "bribery" ? "Подкуп города"
    : cause === "surrender" ? "Сдача гарнизона" : cause === "assault" || cause === "unopposed" ? "Взятие города" : "Смена владельца";
  return { type: "capture", title, city, headline, lead: headline,
    details: [previous, restoration, consequence, entry.details].filter((item): item is string => Boolean(item)) };
}

const privateDiplomaticNotice = /^(?:Совет |Капитуляция · |Восстановление · |Дань с торговли |Установлена дань |Перехват торгового пути |Проход через земли |Выход к границе закрыт\.|Армия выведена |Армия ждёт |.+ → .+ · выплата |.+ пропускает выплату |Держава «.+» (?:согласилась вывести войска|отклонила ультиматум|требует вывода войск|не стала обострять конфликт))/;

function directDiplomaticNotice(realm: RealmState, entry: RealmLogEntry): boolean {
  const { player } = realm;
  const { faction, text, visibleTo } = entry;
  if (faction === player) return true;
  if (visibleTo?.includes(player) && (visibleTo.length === 1 || privateDiplomaticNotice.test(text))) return true;

  const own = factionName(player);
  if (faction !== null) {
    const other = factionName(faction);
    if (text === realmWarHeadline(faction, player) || text === `Держава «${own}» освобождена от вассальной зависимости.`
      || text === `Держава «${other}» признала сюзеренитет державы «${own}».`) return true;
    if ([`${other} и ${own}`, `${own} и ${other}`].some((pair) => text.startsWith(pair)
      && /^(?: заключили (?:союз|мир|перемирие)| · (?:союз|договор) (?:расторгнут|расторгается с раунда \d+))\.$/.test(text.slice(pair.length)))) return true;
    if (text === `Держава «${other}» добилась независимости.` || text === `${other} провозглашает независимость.`) {
      return realm.diplomacy.history.some(({ kind, round, from, to }) => round === entry.round && from === faction && to === player
        && (kind === "independence-recognized" || kind === "rebel-independence"));
    }
  }

  const pair = /^(.+) · (?:обязательства нарушены, )?объявлена война\.$/.exec(text)?.[1];
  return pair !== undefined && realm.factions.some(({ id }) => id !== player && (faction === null || faction === id)
    && (pair === `${own} и ${factionName(id)}` || pair === `${factionName(id)} и ${own}`));
}

type DiplomaticIntel = NonNullable<ReturnType<typeof realmDiplomaticIntel>>;
type DiplomaticEvent = DiplomaticIntel["history"][number];
const fullReportEvent = (intel: DiplomaticIntel, event: DiplomaticEvent) => (intel.historyQuality?.[event.id] ?? intel.quality) === "full";

function reportText(intel: DiplomaticIntel, event: DiplomaticEvent): string | undefined {
  const { kind, treaty, from, to } = event;
  const pair = `Державы «${factionName(from)}» и «${factionName(to)}»`;
  if (kind === "war") return fullReportEvent(intel, event) ? realmWarHeadline(from, to) : `${pair} вступили в войну.`;
  if (kind === "founding-war") return `${pair} воюют с начала кампании.`;
  if (kind === "uprising" || kind === "independence-war") return `${pair} вступили в войну за независимость.`;
  if (kind === "founding-truce") return `${pair} заключили перемирие.`;
  if (kind === "accepted" || kind === "founding-treaty") {
    return treaty === "passage" ? `${pair} договорились о праве прохода.` : `${pair} заключили ${treaty ? agreements[treaty] : "соглашение"}.`;
  }
  if (kind === "package-accepted") return `${pair} заключили соглашение.`;
  if (kind === "vassalage" || kind === "surrender" || kind === "restoration") {
    return fullReportEvent(intel, event) ? `Держава «${factionName(to)}» признала сюзеренитет державы «${factionName(from)}».`
      : `${pair} связаны вассалитетом.`;
  }
  if (kind === "vassalage-released" || kind === "independence-recognized") {
    return `${pair} больше не связаны вассальной зависимостью.`;
  }
  if (kind === "termination" || kind === "alliance-refusal" || kind === "compact-breached" || kind === "compact-dissolved") {
    return `${pair} прекращают действие ${treaty === "alliance" || kind === "alliance-refusal" ? "союза" : "договора"}.`;
  }
}

function reportDetails(intel: DiplomaticIntel, event: DiplomaticEvent): string | undefined {
  if (!fullReportEvent(intel, event) || event.kind !== "package-accepted") return;
  const compact = intel.compacts.find(({ id }) => id === event.id);
  return compact?.terms.map((term) => {
    if (term.kind === "treaty") return `${agreements[term.treaty]} на ${roundSpan(term.duration)}`;
    const transfer = `«${factionName(term.from)}» → «${factionName(term.to)}»`;
    if (term.kind === "hostage") return `${transfer} · заложник на ${roundSpan(term.turns)}`;
    const resource = term.resource === "food" ? "ед. продовольствия" : "золота";
    return `${transfer} · ${term.gold} ${resource} за ход · ${turnSpan(term.turns)}`;
  }).join("\n");
}

const pluralRules = new Intl.PluralRules("ru");

function roundSpan(value: number): string {
  const form = pluralRules.select(value);
  return `${value} ${form === "one" ? "раунд" : form === "few" ? "раунда" : "раундов"}`;
}

function turnSpan(value: number): string {
  const form = pluralRules.select(value);
  return `${value} ${form === "one" ? "ход" : form === "few" ? "хода" : "ходов"}`;
}

function partialRelationSummary(intel: DiplomaticIntel): string {
  const { parties: [a, b], status, treaties } = intel.pair;
  const pair = `державами «${factionName(a)}» и «${factionName(b)}»`;
  if (status === "war") return `Между ${pair} идёт война.`;
  if (status === "truce") return `Между ${pair} действует перемирие.`;
  if (intel.vassalage) return `Установлена вассальная связь между ${pair}.`;
  if (treaties[0]) return `Соглашение между ${pair} · ${agreements[treaties[0].kind]}.`;
  return `Между ${pair} сохраняется мир.`;
}

export function chronicleEntries(realm: RealmState): { id: string; entry: RealmLogEntry }[] {
  const visible = realmVisibleLog(realm, realm.player);
  const ownLegacyNotices = realm.log.filter(({ type, visibleTo, faction }) => type === "diplomacy" && !visibleTo && faction !== realm.player);
  const entries = [...visible, ...ownLegacyNotices].flatMap((archived) => {
    const entry = realmChronicleWarEntry(realm, archived);
    return entry.type !== "diplomacy" || directDiplomaticNotice(realm, entry) ? [{ id: `log/${entry.sequence}`, entry }] : [];
  });
  const others = realm.factions.flatMap(({ id }) => id === realm.player ? [] : [id]);
  for (const [index, a] of others.entries()) {
    for (const b of others.slice(index + 1)) {
      const intel = realmDiplomaticIntel(realm, realm.player, a, b);
      if (intel?.source !== "report") continue;
      const events = intel.history.flatMap((event) => {
        if (!((event.from === a && event.to === b) || (event.from === b && event.to === a))) return [];
        const text = reportText(intel, event);
        if (!text) return [];
        return [{ id: `report/${event.id}`, entry: { sequence: 0, round: event.round, type: "diplomacy" as const,
          faction: null, text, details: reportDetails(intel, event) } }];
      });
      if (intel.quality === "partial" && !events.some(({ entry }) => entry.round === intel.learnedRound)) {
        events.push({ id: `report/${a}/${b}/${intel.learnedRound}`, entry: { sequence: 0, round: intel.learnedRound, type: "diplomacy",
          faction: null, text: partialRelationSummary(intel), details: undefined } });
      }
      entries.push(...events);
    }
  }
  return entries.sort((a, b) => b.entry.round - a.entry.round || b.entry.sequence - a.entry.sequence);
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
