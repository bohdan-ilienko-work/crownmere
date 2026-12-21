import { realmUprisingIdentity } from "@crownmere/simulation";
import type { RealmLogEntry } from "@crownmere/simulation";
import { factionColor } from "./ui";
import "./campaign-artwork.css";

const artworkDirectory = "../assets/chronicle/factions";
const images = import.meta.glob<string>("../assets/chronicle/factions/*/*.webp", {
  query: "?url", import: "default", eager: true,
});

const eventScenes = {
  drought: "drought", rain: "rain", illness: "illness", storm: "storm",
  fog: "fog", frost: "frost", flood: "flood", tailwind: "tailwind",
  fair: "fair", "recruitment-feast": "fair", migrants: "migrants", "food-preservation": "hearth",
  "found-coins": "treasure", "tax-strike": "treasury", "spawning-ban": "harbor",
  "granary-fire": "fire", "broken-dike": "waterworks", "broken-pier": "storm", "bad-water": "illness",
  "good-catch": "fishing", "harbor-hands": "harbor", "fallen-forest": "timber", "timber-blight": "timber",
  "mine-collapse": "cave-in", "new-seam": "vein", "old-quarry": "builders",
  landslide: "builders", "guild-repairs": "builders", "wall-subsidence": "siege",
  "lost-supply-wagon": "caravan", "night-resupply": "night-convoy", "stray-shot": "siege",
  "master-infantry": "infantry", "master-archery": "archery", "master-cavalry": "cavalry",
  "master-builder": "builders", "master-mason": "builders", "master-quarry": "builders",
  "master-hydrology": "waterworks", "master-pilot": "pilot", "master-shipwright": "shipwright",
  "master-carpentry": "carpenter", "master-forge": "forge", "master-medicine": "healer",
  "master-routes": "fog", "master-steward": "treasury", "master-provisioner": "caravan",
} as const;

const clanDirectory = "../assets/faction-art";
const clanPictures = import.meta.glob<string>("../assets/faction-art/*.webp", {
  query: "?url", import: "default", eager: true,
});

type CampaignScene = (typeof eventScenes)[keyof typeof eventScenes] | "kingdom" | "battle" | "council" | "commander";

const neutralScenes: Partial<Record<CampaignScene, string>> = {
  drought: "drought", rain: "rain", illness: "illness", storm: "storm",
  fog: "fog", frost: "frost", flood: "flood", tailwind: "tailwind",
  waterworks: "flood", siege: "siege", battle: "battle", harbor: "harbor",
  pilot: "harbor", fishing: "harbor", shipwright: "harbor", treasury: "treasury", treasure: "treasury",
  healer: "illness", fire: "storm", carpenter: "treasury", hearth: "frost",
  caravan: "harbor", "night-convoy": "fog", builders: "siege", forge: "treasury",
  "cave-in": "siege", vein: "treasury", timber: "kingdom", migrants: "kingdom", fair: "harbor",
};

const cast: Partial<Record<CampaignScene, string>> = {
  council: "envoy", commander: "soldier", infantry: "soldier", archery: "soldier", cavalry: "soldier",
  battle: "soldier", siege: "soldier", "night-convoy": "soldier", caravan: "merchant",
  treasury: "merchant", treasure: "merchant", harbor: "merchant", pilot: "merchant",
  shipwright: "merchant", tailwind: "merchant", fishing: "merchant", fair: "merchant",
};

export function provinceArtwork(kind?: string): CampaignScene {
  const key = kind?.replace(/^weather-/, "");
  return key && Object.hasOwn(eventScenes, key) ? eventScenes[key as keyof typeof eventScenes] : "kingdom";
}

export function chronicleArtwork(entry: RealmLogEntry): CampaignScene {
  if (entry.type === "event") {
    if (entry.eventKind) return provinceArtwork(entry.eventKind);
    const oldWeather = { "Засуха": "drought", "Благодатные дожди": "rain", "Болезнь": "illness", "Шторм": "storm" } as const;
    const past = Object.entries(oldWeather).find(([name]) => entry.text.includes(" · " + name));
    if (past) return past[1];
    return entry.text.includes("Голод") ? "drought" : "kingdom";
  }
  switch (entry.type) {
    case "battle": return entry.text.includes("Морской") ? "harbor" : entry.text.startsWith("Штурм") ? "siege" : "battle";
    case "siege": case "capture": return "siege";
    case "diplomacy": return "council";
    case "naval": return "harbor";
    case "income": return "treasury";
    case "construction": return "builders";
    case "recruit": case "refill": case "disband": return "infantry";
    case "march": return "cavalry";
    case "promotion": return "commander";
    default: return "kingdom";
  }
}

export function CampaignArtwork({ scene, faction, variant = "banner" }: {
  scene: CampaignScene;
  faction: number | null;
  variant?: "banner" | "panel" | "thumb";
}) {
  const origin = faction === null ? null : realmUprisingIdentity(faction)?.ancestry ?? faction;
  const themed = origin === null ? undefined : images[`${artworkDirectory}/${origin}/${scene}.webp`];
  // Old entries can be neutral. A missing asset must never borrow another faction's figures.
  const neutral = images[`${artworkDirectory}/neutral/${neutralScenes[scene] ?? "kingdom"}.webp`];
  const clanPortrait = origin === null ? undefined : clanPictures[`${clanDirectory}/${origin}-${cast[scene] ?? "resident"}.webp`];
  const className = `campaign-artwork campaign-artwork-${variant}`;
  const loading = variant === "thumb" ? "lazy" : undefined;
  if (!themed && clanPortrait) return <span className={`${className} campaign-artwork-composed`}
    data-art-faction={faction} data-art-scene={scene} style={{ borderColor: factionColor(faction) }}>
    <img className="campaign-artwork-scenery" src={neutral} alt="" loading={loading} decoding="async" />
    <img className="campaign-artwork-figure" src={clanPortrait} alt="" loading={loading} decoding="async" />
  </span>;
  return <img className={className} src={themed ?? neutral} alt="" data-art-faction={themed ? faction : "neutral"} data-art-scene={scene}
    loading={loading} decoding="async" />;
}
