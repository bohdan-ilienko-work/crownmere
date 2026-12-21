import type { RealmCityIntel } from "@crownmere/simulation";
import { Crest, factionName } from "./ui";

const sourceNames = {
  own: "Ваше владение",
  vision: "В поле зрения",
  alliance: "Сведения союзника",
  trade: "Сведения из торгового договора",
  spy: "Агентурная сеть",
  capture: "Сведения о захвате",
};

export function intelOwnerName(intel?: RealmCityIntel) {
  return intel && intel.status !== "unknown" ? factionName(intel.owner) : "Владелец неизвестен";
}

export function intelSourceName(intel?: RealmCityIntel) {
  if (!intel || intel.status === "unknown") return "Нет сведений";
  if (intel.status === "remembered") return `Последние сведения · раунд ${intel.round}`;
  return sourceNames[intel.source];
}

export function IntelCrest({ intel }: { intel?: RealmCityIntel }) {
  return intel && intel.status !== "unknown"
    ? <span className={intel.status === "remembered" ? "remembered-crest" : undefined}><Crest id={intel.owner} /></span>
    : <span className="crest crest-unknown" aria-hidden="true">?</span>;
}
