import {
  BATTLE_COMMANDER_GUARD, BATTLE_TICK_MS, cityProjectQuote, cityUniqueDistrict, cityWeatherDescriptions, cityWeatherNames, commodityNames, districtCosts, districtNames,
  districtTypes, immediateProvinceEffects, imperialCapitalId, LAND_UNITS, NAVAL_SHIPS, provinceCommodities, provinceSpecialty,
  realmFactionIdentity, realmFactionTradition, realmFoundingRuler, realmProvinceEventCatalog, realmRecruitOptions, realmShipyardRules, realmVictoryProvinces,
  realmVictoryRounds, recruitDistricts, siegeWeaponProfile, trainingTurns, uniqueDistricts,
} from "@crownmere/simulation";
import type { atlas, CityWeather, DistrictType, LandUnitKind, ProvinceStock, RealmState, ShipKind, UniqueDistrictKind } from "@crownmere/simulation";
import { factionSpecies } from "../faction-visuals";
import { campaignEconomyArticles } from "./campaign-codex-economy";
import { campaignRuleArticles } from "./campaign-codex-rules";
import { codexEventNotes, codexWeatherDetails } from "./campaign-codex-event-details";
import { campaignFactionLore } from "./campaign-faction-lore";
import type { CodexArticle } from "./campaign-codex-types";

type Atlas = typeof atlas;
const ru = new Intl.NumberFormat("ru");
const fact = (label: string, value: string | number) => ({ label, value: typeof value === "number" ? ru.format(value) : value });
const materials = (stock?: Partial<ProvinceStock>) => provinceCommodities.flatMap(kind => {
  const amount = stock?.[kind];
  return amount ? [`${commodityNames[kind]} ${amount}`] : [];
}).join(" · ");

const unitLore: Record<LandUnitKind, string> = {
  M: "An inexpensive first levy. Useful for garrisons and replacing losses. With the right district, it can retrain into a specialist unit.",
  L: "Mobile sword infantry. Faster than heavy swordsmen and more dangerous than archers in melee. Useful for flanking and reaching enemy archers.",
  P: "Hold the line and receive cavalry with spear points. Place spearmen across approaches and at narrow passages.",
  H: "Heavy melee infantry. Strong protection and staying power help in dense fighting, especially with support on the flanks.",
  B: "Ranged troops. Walls and high ground extend their reach. In melee they draw daggers and are much weaker than swordsmen.",
  R: "Fast melee cavalry for flanking and pursuit. Open ground makes the most of its mobility.",
  S: "A siege engine for breaking gates. Bring it to the target gate and protect it with infantry on the approach.",
  RS: "Lance cavalry delivers fast strikes in open terrain. Flank widely and avoid stakes and dense spear lines.",
  RB: "The fastest mounted unit. It can shoot and reposition, but uses daggers when enemies close in.",
  RW: "Fast melee cavalry with higher starting morale. Good for pressuring flanks and pursuing routers.",
  RAM: "A sturdy siege engine for attacking gates. It must approach the target closely and needs infantry protection.",
  BAL: "A long-range siege weapon. It can fire on units and fortifications but needs a clear line of fire and distance from the target.",
  CAT: "High-arcing shots can reach defenders behind walls. Stones do more damage to tight formations. Screen the crew with infantry.",
  TREB: "Long-range counterweight engine for breaching walls and toppling towers. Slow to reload and vulnerable up close.",
  ENG: "Can place stakes and build earthworks. During an assault, engineers speed up ladder deployment near the wall section being worked on.",
};

const shipLore: Record<ShipKind, string> = {
  boat: "Available at port level one. An all-purpose ship for a first fleet, route escorts and transporting a small unit.",
  swift: "The fastest vessel. Useful for scouting and reaching naval objectives early. Transports one land unit.",
  barge: "Slow but spacious. Useful for transporting an army and holding a naval control zone.",
};

const unitArticles: CodexArticle[] = [
  ...(Object.entries(LAND_UNITS) as [LandUnitKind, typeof LAND_UNITS[LandUnitKind]][]).map(([kind, unit]): CodexArticle => {
    const cost = realmRecruitOptions[kind];
    const requirements = recruitDistricts[kind] ?? [];
    const weapon = siegeWeaponProfile(kind);
    return {
      id: `unit-${kind}`, section: "units", title: unit.name, summary: unitLore[kind], art: { unit: kind },
      keywords: [kind, requirements.length ? "recruitment" : "militia"],
      facts: [fact(unit.figures === 1 ? "Machines at full strength" : "Fighters at full strength", unit.figures),
        fact("Speed", unit.speed), fact("Attack", unit.attack), ...("dagger" in unit ? [fact("Dagger attack", unit.dagger)] : []),
        ...(weapon ? [fact("Firing range", `${weapon.minimumRange}–${weapon.range}`),
          fact("Range against fortifications", weapon.structureRange),
          fact("Reload", `${ru.format(weapon.reloadTicks * BATTLE_TICK_MS / 1000)} s`)] : []),
        fact("Defence", unit.defense), fact("Starting morale", unit.morale), fact("Base cost", `${cost.gold} gold · ${cost.reserves} res.`),
        ...(cost.materials ? [fact("Materials", materials(cost.materials))] : []), fact("Upkeep per turn", `${cost.upkeep} gold`),
        fact("Training", `${trainingTurns[kind]} turns`),
        fact("Recruitment requirements", requirements.map(([district, level]) => `${districtNames[district]} lvl. ${level}`).join(" · ") || "City with a recruitment queue")],
      related: [...requirements.map(([district]) => `building-${district}`), "recruitment", "morale",
        ...(["B", "RB"].includes(kind) ? ["archers"] : []), ...(["ENG", "RAM", "BAL", "S", "CAT", "TREB"].includes(kind) ? ["engineering", "siege"] : [])],
    };
  }),
  { id: "unit-guard", section: "units", title: "General's bodyguard", summary: "A personal mounted guard accompanies the commander. Friendly units can see the guard on the battlefield, and its defeat can deal a serious blow to their morale.",
    keywords: ["commander", "bodyguards", "horsemen"], art: { unit: "guard" },
    facts: [fact("Fighters at full strength", BATTLE_COMMANDER_GUARD.figures), fact("Attack", BATTLE_COMMANDER_GUARD.attack),
      fact("Defence", BATTLE_COMMANDER_GUARD.defense), fact("Starting morale", BATTLE_COMMANDER_GUARD.morale)], related: ["morale", "dynasties", "event-commission"] },
  ...(Object.entries(NAVAL_SHIPS) as [ShipKind, typeof NAVAL_SHIPS[ShipKind]][]).map(([kind, ship]): CodexArticle => ({
    id: `ship-${kind}`, section: "units", title: ship.name, summary: shipLore[kind], keywords: ["fleet", "ship", "shipyard"], art: { unit: kind },
    facts: [fact("Speed", ship.speed), fact("Control weight", ship.weight), fact("Melee pressure", ship.pressure),
      fact("Land unit capacity", ship.transport), fact("Cost", `${ship.gold} gold · ${ship.reserves} res.`),
      fact("Upkeep per turn", `${ship.upkeep} gold`), fact("Required port level", realmShipyardRules[kind].level),
      fact("Construction", `${realmShipyardRules[kind].turns} turns`)], related: ["building-port", "fleets", "naval-battle"],
  })),
];

const districtLore: Record<DistrictType, string> = {
  works: "Boosts the province’s industry. Depending on terrain, this may be an ore yard, sawmill, stone yard or canals and granaries.",
  barracks: "Unlocks archers and their training. Higher levels also reduce recruitment costs.",
  "sword-school": "Trains light swordsmen and, at level two, heavy swordsmen. This school can be built in a level-one city.",
  "spear-school": "Unlocks spearmen and militia retraining. After training, infantry march to the chosen army.",
  forge: "Trains engineers. Together with stables it unlocks mounted swordsmen, and it also enables a siege workshop.",
  stables: "A full cavalry district with yards and paddocks. Recruit riders and mounted spearmen here. Level two unlocks horse archers; an armoury enables mounted swordsmen.",
  workshop: "Builds siege wagons and rams. Level two unlocks ballistas and catapults. Level three unlocks trebuchets.",
  walls: "Strengthen gates, increase defenders and change the battle layout. Fortresses may have palisades, stone walls or two rings of walls.",
};

const buildArticles: CodexArticle[] = [
  ...districtTypes.map((district): CodexArticle => {
    const cost = districtCosts[district];
    const hires = Object.keys(recruitDistricts).filter(kind => recruitDistricts[kind as LandUnitKind]?.some(([required]) => required === district));
    return { id: `building-${district}`, section: "buildings", title: districtNames[district], summary: districtLore[district],
      facts: [fact("Levels", "1–3"), fact("City level for tier one", cost.cityLevel),
        ...(cost.requires ? [fact("Required district", `${districtNames[cost.requires[0]]} lvl. ${cost.requires[1]}`)] : []),
        fact("Base tier-one cost", `${cost.gold} gold`), fact("Tier-one materials", materials(cost.supplies)),
        fact("Base tier-one duration", `${cost.turns} turns`)],
      related: ["city-projects", ...hires.map(kind => `unit-${kind}`), ...(district === "walls" ? ["walls", "siege"] : [])] };
  }),
  { id: "building-citadel", section: "buildings", title: "Fortress and citadel", summary: "City level determines the size of the fortifications, building capacity, garrison and access to advanced districts.",
    keywords: ["castle", "palisade", "walls", "stockade", "palace", "city development"],
    paragraphs: ["Upgrading a city to level six changes its appearance on the battle map. Terrain and buildings shape the approaches and street plan.",
      "The citadel is part of the city. Securing the inner courtyard can decide the siege. Fortresses may have several gates and stairways."],
    related: ["building-walls", "city-projects", "siege", "palace"] },
  { id: "building-port", section: "buildings", title: "Seaport and pier repairs", summary: "Ports build and repair ships, embark armies and open trade between continents.",
    facts: [fact("Levels", "1–3"), fact("Built", "In coastal cities with a dock"), fact("Pier repairs", "1–2 turns depending on damage")],
    paragraphs: ["Upgrades unlock new ships and increase port capacity. A blockade, bad weather or a damaged dock can reduce or stop revenue from shipping.", "Ports can be upgraded and repaired. They cannot be demolished."],
    related: ["ports", "fleets", "trade-contracts", ...Object.keys(NAVAL_SHIPS).map(kind => `ship-${kind}`)] },
  { id: "building-market", section: "buildings", title: "Market district", summary: "The market district brings in revenue. Higher levels expand it on the battle map and require a more developed city.",
    facts: [fact("Levels", "1–3"), fact("Base duration", "2–4 turns")], related: ["city-projects", "trade-contracts", "taxes"] },
  { id: "building-irrigation", section: "buildings", title: "Irrigation", summary: "Canals boost harvests and soften the effects of drought. Level II irrigation requires a level II city.",
    facts: [fact("Levels", "1–2"), fact("Base cost", "60 / 100 gold"), fact("Base duration", "1 / 2 turns")],
    paragraphs: ["A besieging army can raid the canals. Sacking the city also damages irrigation. Repairs take one or two turns depending on the level of the canals."],
    related: ["population", "supplies", "event-drought", "city-projects", "siege"] },
  ...(Object.entries(uniqueDistricts) as [UniqueDistrictKind, typeof uniqueDistricts[UniqueDistrictKind]][]).map(([kind, detail]): CodexArticle => ({
    id: `building-${kind}`, section: "buildings", title: detail.name, summary: detail.detail,
    keywords: ["unique district", "local industry"], facts: [fact("Levels", "1–3"), fact("Tier-one materials", materials(detail.supplies)), fact("Base duration", "2–4 turns")],
    paragraphs: ["Each city can build one type of special district, determined by its local industry or coastline. Its name can vary by city."],
    related: ["building-works", "city-projects", ...(kind === "shipyard" || kind === "saltworks" ? ["building-port"] : [])],
  })),
];

const lineages = ["", "Toads", "Carps", "Beavers", "Herons", "Newts", "Otters"];
function factionArticles(atlas: Atlas): CodexArticle[] {
  return atlas.factions.map(({ id, name, capital }) => {
    const seat = atlas.provinces.find(province => province.id === capital);
    const ruler = realmFoundingRuler(id);
    const tradition = realmFactionTradition(id);
    const [summary, ...paragraphs] = campaignFactionLore[id] ?? ["A realm with its own ruler, military and diplomacy."];
    return { id: `faction-${id}`, section: "factions", title: name, summary, paragraphs,
      keywords: [lineages[factionSpecies(id)], ...(seat ? [seat.name] : [])], art: { faction: id },
      facts: [fact("Species", lineages[factionSpecies(id)]), fact("Ancestral capital", seat?.name ?? capital),
        fact("Full roster, classic start", id <= 6 ? "6 provinces" : "1 province"),
        ...(ruler ? [fact("Starting shogun", ruler.name)] : []),
        ...(tradition ? [fact("Tradition · " + tradition.name, tradition.description)] : [])],
      related: [`province-${capital}`, "full-campaign", "dynasties", "diplomacy", "uprisings"] };
  });
}

const eventSites = { any: "Any province", coast: "Province with a coastal city", inland: "Inland province",
  city: "City", siege: "City under siege", ...commodityNames } as const;
const eventArticles: CodexArticle[] = [
  ...(Object.entries(cityWeatherNames) as [CityWeather, string][]).map(([kind, title]): CodexArticle => ({
    id: `event-${kind}`, section: "events", title, summary: cityWeatherDescriptions[kind], ...codexWeatherDetails(kind), art: { event: kind },
    related: ["chronicle", "supplies", ...(kind === "illness" ? [] : ["battle-weather"]), ...(kind === "drought" || kind === "rain" ? ["building-irrigation"]
      : kind === "flood" ? ["taxes", "land-movement"] : ["ports"])],
  })),
  ...realmProvinceEventCatalog.map((event): CodexArticle => ({
    id: `event-${event.kind}`, section: "events", title: event.title, summary: event.description,
    art: { event: event.kind }, paragraphs: codexEventNotes(event.kind), keywords: [event.kind, "random event", ...(event.kind.startsWith("master-") ? ["master", "buff"] : [])],
    facts: [fact("Location", eventSites[event.site]), ...(event.turns > 0 ? [fact("Duration", `${event.turns} turns`)] : []),
      ...("cost" in event ? [fact("Acceptance cost", `${event.cost} gold`)] : []),
      ...event.effects.map(effect => fact(immediateProvinceEffects.includes(effect.kind) ? "Immediately" : "While active", effect.label))],
    ...("cost" in event ? { choices: [{ title: "Accept offer", text: "Pay for the work and activate the listed effects." },
      { title: "Decline", text: "Keep the gold. The offered effects will not apply." }] } : {}),
    related: ["chronicle", ...(event.site === "coast" ? ["ports"] : []), ...(event.site === "siege" ? ["siege"] : [])],
  })),
  { id: "event-commission", section: "events", title: "New commander", summary: "On rare occasions, a victory by an army without a commander can give you a chance to promote a soldier who distinguished themselves.",
    paragraphs: ["A decision appears in the Chronicle. The appointment costs gold and gives the army a new character with skills and a mounted guard. The offer appears only after qualifying battles, with a cooldown between offers."],
    related: ["unit-guard", "dynasties", "chronicle"] },
  { id: "event-rebellion", section: "events", title: "Rebels assemble", summary: "At maximum unrest, a rebel force assembles outside the city walls and can besiege the city.", related: ["uprisings", "taxes", "occupation", "chronicle"] },
];

const campaignArticles: CodexArticle[] = [
  { id: "full-campaign", section: "campaign", title: "Campaign setup", summary: "The map has two continents and several islands. Choose your realm and rivals, then pick the classic or shuffled opening.",
    paragraphs: ["With the full roster, the six founding realms start with six provinces each and the other eighteen start with one each. Starting size determines where they begin. Every realm has its own turns, army, economy and diplomacy.",
      "Classic opening assigns lands around ancestral capitals. Shuffling changes holdings within each continent. If fewer realms join, their lands go to the other realms or become neutral."],
    related: ["first-turn", "palace", "land-movement", "diplomacy", "controls-and-saves"] },
  { id: "controls-and-saves", section: "campaign", title: "Camera, controls and saves",
    summary: "Drag to move the campaign camera. To zoom, pinch, double-tap open ground, drag after holding the second tap, or use the + and − buttons.",
    paragraphs: ["Tap a banner to select its army or fleet. Tap the map to issue an order, or tap a friendly city to enter its garrison. Close the card to clear the selection.",
      "Each campaign has its own name, start date and autosave. The autosave updates after turns and major actions. Use Save in the pause menu to create a separate checkpoint.",
      "Continue opens the last save you used. Under Saves in the main menu you can choose a different campaign, its autosave or a manual save. Standalone tactical battles launch from the main menu and end when you leave them."],
    related: ["land-movement", "battle-controls", "first-turn"] },
  { id: "palace", section: "campaign", title: "Crown Court and victory", summary: "Crown Court is the imperial fortress. Win by holding the palace and enough provinces for consecutive rounds.",
    facts: [fact("Provinces required", realmVictoryProvinces), fact("Rounds to hold", realmVictoryRounds)],
    paragraphs: ["The palace army defends the fortress from the start. Prepare siege engines, reinforcements and supplies. Losing the palace or falling below the province requirement resets the count."],
    related: [`province-${imperialCapitalId}`, "siege", "reinforcements", "building-citadel"] },
  { id: "chronicle", section: "events", title: "Chronicle and active effects", summary: "The Chronicle records battles, negotiations, weather, recruitment, construction, income and trade.",
    paragraphs: ["Open an entry to see its details, location, affected realm and any available decisions. A separate section lists active temporary effects and their remaining turns.",
      "A completed battle entry opens the report for its units or ships. Map memorials mark notable battles and open the same report. They commemorate the battle and confer no gameplay bonuses.",
      "Filter news by category or search by text. Some entries are visible only to the parties involved, especially when the fog of war hides the details."],
    related: ["event-drought", "event-commission", "event-rebellion", "fog-of-war"] },
];

function provinceArticles(atlas: Atlas): CodexArticle[] {
  const sites = { capital: "Capital", marketTown: "Trading town", settlement: "Free settlement", hamlet: "Hamlet" };
  return atlas.provinces.map((province) => {
    const specialty = provinceSpecialty(province.id);
    const district = cityUniqueDistrict({ id: province.id });
    const founding = atlas.factions.find(faction => faction.capital === province.id);
    const rank = cityProjectQuote({ id: province.id }, { kind: "level" })?.target;
    return { id: `province-${province.id}`, section: "provinces", title: province.name,
      summary: `${sites[province.type]} · ${specialty.landmark}${province.dock ? " · coastal dock available" : ""}.`,
      art: { province: province.id }, keywords: [province.id, commodityNames[specialty.commodity], district.name],
      facts: [fact("Local industry", commodityNames[specialty.commodity]), fact("Base production", specialty.base), fact("Special district", district.name),
        ...(rank && rank > 1 ? [fact("Typical fortress level", rank - 1)] : []), ...(founding ? [fact("Ancestral realm", founding.name)] : [])],
      related: [`building-${district.kind}`, "city-projects", ...(founding ? [`faction-${founding.id}`] : []),
        ...(province.dock ? ["ports"] : []), ...(province.id === imperialCapitalId ? ["palace"] : [])] };
  });
}

export function campaignCodexArticles(atlas: Atlas, realm?: Pick<RealmState, "factions">): CodexArticle[] {
  const communities = realm?.factions.flatMap((faction): CodexArticle[] => {
    const uprising = faction.uprising;
    if (!uprising || uprising.foundedRound === undefined) return [];
    const identity = realmFactionIdentity(faction.id);
    if (!identity) return [];
    const seat = atlas.provinces.find(province => province.id === uprising.cityId);
    return [{ id: `faction-${faction.id}`, section: "factions", title: identity.name,
      summary: `The community declared independence after its home city was captured in round ${uprising.foundedRound}. It can make agreements and develop its armies like any other realm.`,
      art: { faction: faction.id }, keywords: [seat?.name ?? uprising.cityId, "uprising", "independence"],
      facts: [fact("Founding city", seat?.name ?? uprising.cityId), fact("Status", faction.eliminated ? "Historical realm" : "Active realm")],
      related: [`province-${uprising.cityId}`, "diplomacy", "uprisings", "dynasties"] }];
  }) ?? [];
  return [...campaignArticles, ...campaignEconomyArticles, ...campaignRuleArticles, ...unitArticles, ...buildArticles,
    ...factionArticles(atlas), ...communities, ...provinceArticles(atlas), ...eventArticles];
}
