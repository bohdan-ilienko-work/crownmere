import { immediateProvinceEffects, provinceFloodSeverities, provinceWeatherRules, realmProvinceEventCatalog } from "@crownmere/simulation";
import type { CityWeather } from "@crownmere/simulation";
import type { CodexArticle } from "./campaign-codex-types";

type WeatherDetails = Pick<CodexArticle, "facts" | "paragraphs" | "keywords">;

const fact = (label: string, value: string) => ({ label, value });
const weatherDetails: Record<CityWeather, WeatherDetails> = {
  drought: {
    keywords: ["dry season", "crop failure", "irrigation", "famine"],
    facts: [fact("Duration", "Up to 2 rounds"), fact("Normal harvest", "50% without canals · 72% at level I · 94% at level II"),
      fact("City development", "−3 growth points per round when food is sufficient")],
    paragraphs: [
      "Drought affects the harvest in its province. Working canals first add food to the base harvest, then the drought multiplier applies and the result rounds down. Extra output from a unique food district is added afterward.",
      "Irrigation works when canal integrity is at least 50%. Restore ruined canals first. If the harvest still falls short, check shared stores and buy food if needed. Food shortages impose a separate hunger penalty and halt city development.",
    ],
  },
  rain: {
    keywords: ["rain", "harvest", "irrigation", "growth"],
    facts: [fact("Duration", "1 round"), fact("Harvest", "+3 food and +1 per working irrigation level in food-producing provinces · +2 food elsewhere"),
      fact("City development", "+8 growth points when food is sufficient")],
    paragraphs: ["Extra harvest enters the realm’s stores alongside ordinary output. Cities with food and no siege gain development. When the meter fills and no project is active, a city can advance to the next level."],
  },
  illness: {
    keywords: ["illness", "garrison", "healer", "population"],
    facts: [fact("Duration", "1 round"), fact("Garrison", "−5 strength points for each active unit at the onset of illness"),
      fact("City development", "−7 growth points before other modifiers"), fact("Public satisfaction", "−2 loyalty · +6 unrest")],
    paragraphs: [
      "Illness reduces population change by one percentage point. If food is scarce, the hunger penalty applies first. An ill garrison misses ordinary recovery. A physician helps it recover when the city has food and is free of siege.",
    ],
  },
  storm: {
    keywords: ["tempest", "dock", "port repair", "maritime trade"],
    facts: [fact("Where and when", "Coastal province · 1 round"), fact("Pier condition", "−36 or −62 percentage points at the onset of a storm"),
      fact("Harvest", "+2 food")],
    paragraphs: [
      "At 45–79% pier integrity, port capacity is halved. Below 45%, sea routes close. Damage persists after the storm, so order repairs through city projects.",
      "A storm can reduce an intact pier to 64% or 38% integrity. Repairs are interrupted by a land siege or naval blockade.",
    ],
  },
  fog: {
    keywords: ["fog of war", "sight range", "scouting", "coast"],
    facts: [fact("Where and when", "Provinces near rivers or ports · 1–2 rounds"), fact("Sight range", `${Math.round(provinceWeatherRules.fogSightFactor * 100)}% of normal range`)],
    paragraphs: [
      "Fog reduces the sight of cities, armies and agents in the province. At sea it affects ships close to the pier.",
      "Fog boundaries are tied to the terrain. Consider unexplored approaches when planning a march and keep scouts close to the objective.",
    ],
  },
  frost: {
    keywords: ["cold", "winter", "rations", "famine"],
    facts: [fact("Where and when", "North inland provinces · 2–3 rounds"), fact("Food consumption", `+${provinceWeatherRules.frostFood} food per round`),
      fact("City development", `−${Math.abs(provinceWeatherRules.frostGrowth)} growth points per round when food is sufficient`)],
    paragraphs: ["Extra consumption comes from shared stores, so cold in several provinces adds up. If food runs out, hunger replaces growth. Check stocks before ending the turn and replenish them while trade is open."],
  },
  flood: {
    keywords: ["river overflow", "flood", "taxes", "land trade"],
    facts: [fact("Where and when", "Provinces along rivers · 1–2 rounds"),
      ...provinceFloodSeverities.map(({ title, percent }) => fact(`${title} flood`, `−${percent}% tax income`)),
      fact("Land trade", "Caravans avoid flooded roads")],
    paragraphs: [
      "Each flood has its own severity, which persists until it ends. The income loss is calculated after tax rates, including taxable city building contributions. With taxes disabled, the deduction is zero.",
      "Flooding removes roads through the affected province from the trade network. Caravans take an alternative route if one remains. A port city can still ship cargo through an open pier.",
    ],
  },
  tailwind: {
    keywords: ["wind", "sail", "voyage", "port"],
    facts: [fact("Where and when", "Coastal province · 1 round"),
      fact("Voyage revenue", `+${Math.round((provinceWeatherRules.tailwindTradeFactor - 1) * 100)}% on an active sea voyage`)],
    paragraphs: ["Favourable wind increases revenue on an open sea route, accounting for pier integrity. If the harbour is damaged shut, blockaded or the voyage cancelled, restore trade first."],
  },
};

export function codexWeatherDetails(kind: CityWeather): WeatherDetails {
  const details = weatherDetails[kind];
  return { ...details, keywords: ["climate", "weather", ...(details.keywords ?? [])] };
}

const eventDetails: Record<string, string> = {
  fair: "Merchants’ coins go straight to the treasury. Revenue from trading stalls appears as a separate local bonus in the owner’s accounts.",
  "granary-fire": "The fire draws food from the realm’s shared stores. If stocks were low, check the cities’ upcoming food costs.",
  "broken-dike": "Accumulated development progress falls first. While fields recover, harvests from other provinces and shared stores can cover the food shortfall.",
  "good-catch": "The first catch enters storage. Future catches can help supply rations and deliveries.",
  migrants: "Recruits join the realm’s common reserve. The development bonus helps the receiving city if it has enough food and is free of siege.",
  "new-seam": "The first ore shipment can immediately fund recruitment and construction. Later shipments appear in the owner’s accounts for the event’s duration.",
  "mine-collapse": "The collapse reduces ore production in this province. Check shared stocks and active deliveries before ordering troops or construction.",
  "old-quarry": "Stone from the old quarry enters shared storage and is immediately available for city projects.",
  landslide: "Movement is reduced for friendly land armies starting their turn in this province. Allow movement points for detours.",
  "fallen-forest": "Recovered timber is available immediately, and temporarily higher output appears in later accounts. Spend it on buildings or ships.",
  "timber-blight": "The temporary timber shortfall affects this province. Other holdings and trade deliveries continue to replenish shared stocks.",
  "spawning-ban": "Barracks and civilian districts still need rations. Lower catches and higher consumption may require food from shared stores during the ban.",
  "broken-pier": "Below 80% integrity, port capacity falls. Below 45%, routes close. Order repairs in city projects.",
  "harbor-hands": "Quick repairs can reopen routes if pier integrity reaches 45%. Friendly fleets starting their turn at the pier receive a movement bonus.",
  "recruitment-feast": "Volunteers replenish the realm’s reserve and strengthen existing garrison units.",
  "lost-supply-wagon": "The loss is deducted from shared stores. Check materials for future orders and food for rations.",
  "wall-subsidence": "Lost integrity affects the gates in the next assault. Gates recover gradually on the owner’s turn after the siege ends.",
  "guild-repairs": "The crew speeds up ordinary repairs while the city is free of siege. Gate health recovers up to its maximum.",
  "bad-water": "Supply is checked against the realm’s shared stock. Replenish it to prevent extra consumption from turning into hunger and weakening the guard.",
  "food-preservation": "The city returns saved rations to the realm’s available stock. Savings cannot exceed the city’s normal consumption.",
  "tax-strike": "The dispute reduces income and city growth. Changing the tax rate separately affects residents and does not end the event.",
  "night-resupply": "The defenders’ realm receives supplies and its local garrison receives reinforcements. The siege continues.",
  "stray-shot": "Damage occurs immediately and remains until repaired. Ordinary gate recovery is suspended during a siege.",
  "master-builder": "The discount applies when work begins. The speed bonus also applies to ongoing construction. During a land siege, work waits until it ends.",
  "master-hydrology": "The harvest bonus helps weather poor conditions. The master’s work lasts only for the contract; permanent canals can be built and repaired through city projects.",
  "master-medicine": "The physician helps a garrison weakened by illness if the city has food and is not besieged. The temporary development bonus applies to the same city.",
  "master-routes": "Movement points go to friendly armies starting a turn in the master’s province. End the previous march there for a faster transfer.",
  "master-pilot": "Friendly fleets starting their turn at the pier benefit. Fleets at sea receive ordinary movement points.",
  "master-steward": "Extra gold enters the owner’s accounts, while saved food benefits the realm’s shared stock.",
  "master-mason": "Gate repairs accelerate in a city free of siege. The construction discount is applied when a project starts.",
  "master-forge": "Extra ore enters the realm’s stock even if the province has another specialty. Garrison recovery is faster in the city that hired the master.",
  "master-carpentry": "Timber enters shared storage. The discount applies when work begins in the city hosting the master.",
  "master-quarry": "Quarried stone is available to the whole realm, while faster gate repairs apply locally. Repairs stop during a siege.",
  "master-shipwright": "Pier integrity improves upon payment. The master then speeds up local projects and helps fleets starting their turn at this port.",
  "master-provisioner": "The first convoy arrives upon payment. On later turns the local harvest grows and the city consumes less food from shared stores.",
  "master-infantry": "Militia, swordsmen, spearmen and heavy infantry receive the combat bonus throughout the realm. It stops applying to new battles when the contract expires.",
  "master-archery": "The bonus affects starting morale and defence of foot and mounted archers across the realm. Unit size remains unchanged.",
  "master-cavalry": "The bonus applies to melee cavalry, including lance riders and mounted swordsmen. Horse archers need an archery master.",
};

const events = new Map(realmProvinceEventCatalog.map(event => [event.kind, event]));

export function codexEventNotes(kind: string): string[] {
  const event = events.get(kind);
  if (!event) return [];
  const notes = Object.hasOwn(eventDetails, kind) ? [eventDetails[kind]] : [];
  const mixed = event.effects.some(effect => immediateProvinceEffects.includes(effect.kind));
  if ("cost" in event) {
    notes.push(mixed ? "Temporary bonuses take effect on your next turn. Effects listed under “Immediate” apply when you pay."
      : "Temporary bonuses take effect on your next turn.");
  } else if (event.turns > 0) {
    notes.push(mixed ? "Effects listed under “Immediate” apply once. The duration of temporary changes is counted from the owner’s current turn."
      : "The duration is counted from the owner’s current turn.");
  }
  return notes;
}
