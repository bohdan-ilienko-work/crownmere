import { atlas, cityWeatherDescriptions, cityWeatherNames, realmCaptureHeadline, realmChronicleWarEntry, realmDiplomaticIntel,
  realmFactionIdentity, realmProvinceEventCatalog, realmVisibleLog, realmWarHeadline, tributeAmount } from "@crownmere/simulation";
import type { Agreement, CityWeather, RealmLogEntry, RealmState } from "@crownmere/simulation";
import { translate } from "../locales/messages";
import { foreignActionNames } from "./DiplomacyTerms";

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
  alliance: "a defensive alliance", trade: "a trade agreement", passage: "right of passage",
  nonaggression: "a non-aggression pact", peace: "a peace treaty", truce: "a truce",
};
const weatherOpenings: Record<CityWeather, string> = {
  drought: "drought set in. Without rain, the soil in the fields dried out.",
  rain: "the long-awaited rains arrived. The soil soaked up the water, and crops began to grow.",
  illness: "illness spread. Many households needed help, and some local guards were unable to serve.",
  storm: "a storm broke. Waves battered the dock, and rain soaked the fields.",
  fog: "fog thickened. It became harder to see from the city walls and the road.",
  frost: "frost set in. The ground hardened, and residents began using supplies faster.",
  flood: "the water rose and flooded the roads used by supply trains.",
  tailwind: "a fair wind picked up. Merchant ships put to sea under full sail.",
};

function where(city: string, owner: number | null, viewer: number): string {
  if (owner === viewer) return `In our province of ${city},`;
  const identity = realmFactionIdentity(owner);
  return identity ? `In ${city}, a province of ${identity.name},` : `In the province of ${city},`;
}

function weatherFor(entry: RealmLogEntry, message: string): CityWeather | undefined {
  const kind = entry.eventKind?.replace(/^weather-/, "");
  if (kind) return Object.hasOwn(cityWeatherNames, kind) ? kind as CityWeather : undefined;
  return (Object.entries(cityWeatherNames) as [CityWeather, string][]).find(([, title]) =>
    message === title || [" ", " ·", ".", ",", ":"].some((separator) => message.startsWith(title + separator)))?.[0];
}

function captureStory(entry: RealmLogEntry, viewer: number): ChronicleStory | undefined {
  const legacyCity = /^(.+?) (?:changes hands|changes owner|changed hands|changes ownership)\.$/.exec(translate(entry.text, "en"))?.[1];
  const city = (entry.provinceId && places.get(entry.provinceId)) || (legacyCity && names.has(legacyCity) ? legacyCity : undefined);
  const capture = entry.capture;
  const to = capture?.to ?? (legacyCity ? entry.faction : null);
  if (!city || to == null) return;
  const from = capture?.from;
  const cause = capture?.cause;
  const former = realmFactionIdentity(from);
  const patron = capture?.actor === viewer || capture?.to === viewer ? realmFactionIdentity(capture.actor) : undefined;
  const headline = realmCaptureHeadline(city, { to, cause });
  const previous = from === null ? "The province was neutral before power changed hands."
    : from === viewer && former ? `The province previously belonged to our realm, ${former.name}.`
    : former ? `The province previously belonged to ${former.name}.` : undefined;
  const restoration = cause === "restoration" && patron ? `The restored realm became a vassal of ${patron.name}.` : undefined;
  const consequence = capture ? "City services are suspended until the new owner's next turn." : undefined;
  const title = cause === "restoration" ? "Realm restoration" : cause === "bribery" ? "City bribery"
    : cause === "surrender" ? "Garrison surrender" : cause === "assault" || cause === "unopposed" ? "City captured" : "Change of control";
  return { type: "capture", title, city, headline, lead: headline,
    details: [previous, restoration, consequence, entry.details].filter((item): item is string => Boolean(item)) };
}

const privateDiplomaticNotice = /^(?:The Council |Council |Surrender · |Restoration · |Trade tribute |Vassal trade tribute |Trade route interception |Passage through the lands |The route to the border is closed\.|The army withdrew |The army is waiting |.+ → .+ · [Pp]ayment |.+ missed a payment |.+ (?:agreed to withdraw its troops|rejected the ultimatum|demands the withdrawal of|chose not to escalate))/;

function directDiplomaticNotice(realm: RealmState, entry: RealmLogEntry): boolean {
  const { player } = realm;
  const { faction, visibleTo } = entry;
  const text = translate(entry.text, "en");
  if (faction === player) return true;
  if (visibleTo?.includes(player) && (visibleTo.length === 1 || privateDiplomaticNotice.test(text))) return true;

  const own = factionName(player);
  if (faction !== null) {
    const other = factionName(faction);
    if (text === realmWarHeadline(faction, player) || text === `The ${own} were released from vassalage.`
      || text === `The ${other} recognized the ${own} as their suzerain.`) return true;
    if ([`${other} and ${own}`, `${own} and ${other}`].some((pair) => text.startsWith(pair)
      && /^(?: formed an alliance| agreed to a (?:peace treaty|truce)| · (?:alliance|treaty) (?:ended|ends in round \d+))\.$/.test(text.slice(pair.length)))) return true;
    if (text === `The ${other} gained independence.` || text === `${other} declares independence.`) {
      return realm.diplomacy.history.some(({ kind, round, from, to }) => round === entry.round && from === faction && to === player
        && (kind === "independence-recognized" || kind === "rebel-independence"));
    }
  }

  const pair = /^(.+) · (?:commitments breached, )?war declared\.$/i.exec(text)?.[1];
  return pair !== undefined && realm.factions.some(({ id }) => id !== player && (faction === null || faction === id)
    && (pair === `${own} and ${factionName(id)}` || pair === `${factionName(id)} and ${own}`));
}

type DiplomaticIntel = NonNullable<ReturnType<typeof realmDiplomaticIntel>>;
type DiplomaticEvent = DiplomaticIntel["history"][number];
const fullReportEvent = (intel: DiplomaticIntel, event: DiplomaticEvent) => (intel.historyQuality?.[event.id] ?? intel.quality) === "full";

function reportText(intel: DiplomaticIntel, event: DiplomaticEvent): string | undefined {
  const { kind, treaty, from, to } = event;
  const pair = translate(`${factionName(from)} and ${factionName(to)}`);
  if (kind === "war") return fullReportEvent(intel, event) ? realmWarHeadline(from, to) : `${pair} went to war.`;
  if (kind === "founding-war") return `${pair} have been at war since the start of the campaign.`;
  if (kind === "uprising" || kind === "independence-war") return `${pair} entered a war of independence.`;
  if (kind === "founding-truce") return `${pair} agreed to a truce.`;
  if (kind === "accepted" || kind === "founding-treaty") {
    return treaty === "passage" ? `${pair} agreed on right of passage.` : `${pair} signed ${translate(treaty ? agreements[treaty] : "an agreement")}.`;
  }
  if (kind === "package-accepted") return `${pair} reached an agreement.`;
  if (kind === "vassalage" || kind === "surrender" || kind === "restoration") {
    return fullReportEvent(intel, event) ? `The ${factionName(to)} recognized the ${factionName(from)} as their suzerain.`
      : `${pair} now have a suzerain–vassal relationship.`;
  }
  if (kind === "vassalage-released" || kind === "independence-recognized") {
    return `${pair} have ended their suzerain–vassal relationship.`;
  }
  if (kind === "termination" || kind === "alliance-refusal" || kind === "compact-breached" || kind === "compact-dissolved") {
    return `${pair} are ending ${treaty === "alliance" || kind === "alliance-refusal" ? "their alliance" : "their treaty"}.`;
  }
}

function reportDetails(intel: DiplomaticIntel, event: DiplomaticEvent): string | undefined {
  if (!fullReportEvent(intel, event) || event.kind !== "package-accepted") return;
  const compact = intel.compacts.find(({ id }) => id === event.id);
  return compact?.terms.map((term) => {
    if (term.kind === "independence") return `The ${factionName(term.suzerain)} recognize the independence of the ${factionName(term.vassal)}.`;
    if (term.kind === "treaty") return `${translate(agreements[term.treaty])} ${translate(`for ${translate(roundSpan(term.duration))}`)}`;
    if (term.kind === "foreign-action") return `${translate(factionName(term.actor))} → ${translate(factionName(term.target))} · ${translate(foreignActionNames[term.action])}`;
    const transfer = `«${translate(factionName(term.from))}» → «${translate(factionName(term.to))}»`;
    if (term.kind === "hostage") return `${transfer} · Hostage for ${translate(roundSpan(term.turns))}`;
    if (term.kind === "military-aid") return [transfer, translate("Military aid"), translate(places.get(term.cityId) ?? "Province"),
      translate(`Against ${factionName(term.enemy)}`)].join(" · ");
    return `${transfer} · ${translate(tributeAmount(term.gold, term.resource))} per turn · ${translate(turnSpan(term.turns))}`;
  }).join("\n");
}

const roundSpan = (value: number) => `${value} ${value === 1 ? "round" : "rounds"}`;
const turnSpan = (value: number) => `${value} ${value === 1 ? "turn" : "turns"}`;

function partialRelationSummary(intel: DiplomaticIntel): string {
  const { parties: [a, b], status, treaties } = intel.pair;
  const pair = translate(`${factionName(a)} and ${factionName(b)}`);
  if (status === "war") return `${pair} are at war.`;
  if (status === "truce") return `${pair} have a truce.`;
  if (intel.vassalage) return `A suzerain–vassal relationship exists between ${pair}.`;
  if (treaties[0]) return `Agreement between ${pair} · ${translate(agreements[treaties[0].kind])}.`;
  return `${pair} remain at peace.`;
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
  const prefix = divider < 0 ? "" : translate(entry.text.slice(0, divider), "en");
  const knownPrefix = names.has(prefix);
  const city = (entry.provinceId && places.get(entry.provinceId)) || (knownPrefix ? prefix : undefined);
  if (!city) return;
  const message = translate(knownPrefix ? entry.text.slice(divider + 3) : entry.text, "en");
  const locality = translate(where(city, entry.faction, viewer));
  const catalogueEntry = entry.eventKind ? events.get(entry.eventKind) : realmProvinceEventCatalog.find(({ title }) => message.startsWith(`${title}.`));
  const weather = catalogueEntry ? undefined : weatherFor(entry, message);
  if (weather) {
    const title = cityWeatherNames[weather];
    const header = `${title} · `;
    const report = message.startsWith(header) ? message.slice(header.length) : message === title ? "" : message;
    const effect = report || cityWeatherDescriptions[weather];
    return { type: "weather", title, city, headline: `${city} · ${title}`, lead: `${locality} ${translate(weatherOpenings[weather])}`,
      details: entry.details && entry.details !== effect ? [effect, entry.details] : [effect], artKind: `weather-${weather}` };
  }
  const famine = message.startsWith("Famine · ");
  const recovering = message.startsWith("Food stores replenished.") || message.startsWith("Food supplies replenished.");
  const growth = message.startsWith("The city grew to level ") || message.startsWith("The city reached level ");
  const unrest = entry.eventKind === "civil-unrest";
  const title = catalogueEntry?.title ?? (famine ? "Famine" : recovering ? "Supplies replenished" : growth ? "City growth" : unrest ? "Unrest in the city" : "News from the province");
  const lead = famine ? `${locality} food stores ran low. Residents received reduced rations.`
    : recovering ? `${locality} there is enough food for residents again.`
    : growth ? `${locality} new households sprang up, and the city expanded.`
    : unrest ? `${locality} complaints about the local authorities are becoming more frequent.`
    : `${locality} the event “${title}” occurred.`;
  if (!catalogueEntry && !famine && !recovering && !growth && !unrest) return;
  return { type: "province", title, city, headline: entry.text, lead,
    details: [entry.details, message].filter((item): item is string => Boolean(item)),
    artKind: entry.eventKind ?? catalogueEntry?.kind ?? (famine ? "drought" : recovering ? "food-preservation" : undefined) };
}
