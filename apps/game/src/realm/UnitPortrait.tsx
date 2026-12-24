import type { ShipKind } from "@crownmere/simulation";
import { factionSpecies } from "../faction-visuals";
import { Icon, unitIcon } from "../icons";
import toads from "../assets/tactical-unit-portraits.webp";
import carp from "../assets/units-carp.webp";
import beavers from "../assets/units-beaver.webp";
import herons from "../assets/units-heron.webp";
import newts from "../assets/units-newt.webp";
import otters from "../assets/units-otter.webp";
import boat from "../assets/ships/boat.webp";
import swift from "../assets/ships/swift.webp";
import barge from "../assets/ships/barge.webp";
import catapult from "../assets/siege/catapult.webp";
import trebuchet from "../assets/siege/trebuchet.webp";
import { GulkaPortrait } from "./ui";

// Each faction uses the same four-column layout. Only the visible army loads its sheet.
const sheets: Record<number, string> = { 1: toads, 2: carp, 3: beavers, 4: herons, 5: newts, 6: otters };
const clanSheets = import.meta.glob<string>("../assets/faction-art/*-units.webp", {
  query: "?url", import: "default", eager: true,
});
const ships: Readonly<Record<string, string>> = { boat, swift, barge } satisfies Record<ShipKind, string>;
const slots = ["L", "P", "H", "B", "R", "S", "RS", "RB", "RW", "ENG", "RAM", "BAL", "commander"];

export function UnitPortrait({ kind, faction, commander }: { kind: string; faction: number | null; commander?: string }) {
  if (Object.hasOwn(ships, kind)) return <img className="tactical-unit-avatar naval-unit-avatar" src={ships[kind]}
    data-ship-kind={kind} alt="" draggable={false} />;
  if (kind === "CAT" || kind === "TREB") return <img className="tactical-unit-avatar" src={kind === "CAT" ? catapult : trebuchet}
    alt="" draggable={false} />;
  if (faction === 1 && commander === "Gulka") return <GulkaPortrait className="tactical-unit-avatar" decorative />;
  const militia = !commander && kind === "M";
  const clanSheet = faction === null ? undefined : clanSheets[`../assets/faction-art/${faction}-units.webp`];
  const index = militia && clanSheet ? 13 : slots.indexOf(commander ? "commander" : militia ? "L" : kind);
  const sheet = clanSheet ?? (faction === null ? undefined : sheets[factionSpecies(faction)]);
  if (!sheet || index < 0) return <Icon name={unitIcon(kind)} />;
  return <i aria-hidden="true" className={`tactical-unit-avatar tactical-unit-sprite${militia ? " militia-portrait" : ""}`} style={{
    backgroundImage: `url(${sheet})`,
    backgroundPosition: `${index % 4 * 100 / 3}% ${Math.floor(index / 4) * 100 / 3}%`,
  }}>{militia && <Icon name="militia" />}</i>;
}
