import { provinceArtwork } from "./CampaignArtwork";
import type { CampaignScene } from "./CampaignArtwork";
import type { CodexArticle } from "./campaign-codex-types";

const illustrations = import.meta.glob<string>("../assets/codex/*.webp", {
  query: "?url", import: "default", eager: true,
});

const articleScenes: Readonly<Record<string, CampaignScene>> = {
  taxes: "treasury", uprisings: "battle", supplies: "caravan",
  recruitment: "infantry", retraining: "cavalry", "city-projects": "builders",
  ports: "harbor", "trade-contracts": "fair", "land-movement": "night-convoy", fleets: "pilot",
  dynasties: "commander", vassalage: "council", occupation: "siege",
  agents: "fog", "agent-skills": "healer", archers: "archery", "battle-replay": "battle",
  "building-barracks": "infantry", "building-sword-school": "battle", "building-spear-school": "infantry",
  "building-forge": "forge", "building-stables": "cavalry", "building-works": "builders",
  "building-workshop": "carpenter", "building-walls": "siege", "building-citadel": "kingdom",
  "building-port": "harbor", "building-market": "fair", "building-shipyard": "shipwright",
  "building-saltworks": "fishing", "building-granary": "hearth", "building-foundry": "forge",
  "building-stoneworks": "vein", "building-forestry": "timber",
  "event-commission": "commander", "event-rebellion": "battle",
};

const eventScenes: Readonly<Record<string, CampaignScene>> = {
  "recruitment-feast": "infantry", "bad-water": "healer", "timber-blight": "carpenter",
  "master-mason": "vein", "master-quarry": "cave-in", "master-routes": "pilot",
  "master-steward": "treasure", "master-provisioner": "hearth",
};

export function codexIllustration(article: CodexArticle): { src: string } | { scene: CampaignScene } {
  const generated = illustrations[`../assets/codex/${article.id}.webp`];
  if (generated) return { src: generated };
  const { art } = article;
  if (art && "event" in art) return { scene: eventScenes[art.event] ?? provinceArtwork(art.event) };
  return { scene: articleScenes[article.id] ?? "kingdom" };
}
