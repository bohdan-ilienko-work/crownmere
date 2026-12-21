import type { RealmLogEntry } from "@crownmere/simulation";
import "./campaign-artwork.css";

const images = import.meta.glob<string>("../assets/chronicle/*.webp", { query: "?url", import: "default", eager: true });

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

export function provinceArtwork(kind?: string): string {
  const key = kind?.replace(/^weather-/, "");
  return key && Object.hasOwn(eventScenes, key) ? eventScenes[key as keyof typeof eventScenes] : "kingdom";
}

export function chronicleArtwork(entry: RealmLogEntry): string {
  if (entry.type === "event") {
    if (entry.eventKind) return provinceArtwork(entry.eventKind);
    const oldWeather = { "Засуха": "drought", "Благодатные дожди": "rain", "Болезнь": "illness", "Шторм": "storm" };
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

export function CampaignArtwork({ scene, variant = "banner" }: {
  scene: string;
  variant?: "banner" | "panel" | "thumb";
}) {
  const src = images[`../assets/chronicle/${scene}.webp`] ?? images["../assets/chronicle/kingdom.webp"];
  return <img className={`campaign-artwork campaign-artwork-${variant}`} src={src} alt=""
    loading={variant === "thumb" ? "lazy" : undefined} decoding="async" />;
}
