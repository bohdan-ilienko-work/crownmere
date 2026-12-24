import type { RealmCityIntel } from "@crownmere/simulation";
import { Crest, factionName } from "./ui";

const sourceNames = {
  own: "Your territory",
  vision: "In sight",
  alliance: "Ally intelligence",
  trade: "Trade agreement intelligence",
  spy: "Intelligence network",
  capture: "Capture intelligence",
};

export function intelOwnerName(intel?: RealmCityIntel) {
  return intel && intel.status !== "unknown" ? factionName(intel.owner) : "Owner unknown";
}

export function intelSourceName(intel?: RealmCityIntel) {
  if (!intel || intel.status === "unknown") return "No intelligence";
  if (intel.status === "remembered") return `Last intelligence · round ${intel.round}`;
  return sourceNames[intel.source];
}

export function IntelCrest({ intel }: { intel?: RealmCityIntel }) {
  return intel && intel.status !== "unknown"
    ? <span className={intel.status === "remembered" ? "remembered-crest" : undefined}><Crest id={intel.owner} /></span>
    : <span className="crest crest-unknown" aria-hidden="true">?</span>;
}
