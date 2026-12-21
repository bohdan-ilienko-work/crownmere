import { Icon, unitIcon } from "../icons";
import toads from "../assets/tactical-unit-portraits.webp";
import carp from "../assets/units-carp.webp";
import beavers from "../assets/units-beaver.webp";
import herons from "../assets/units-heron.webp";
import newts from "../assets/units-newt.webp";
import otters from "../assets/units-otter.webp";
import { GulkaPortrait } from "./ui";

// Each faction uses the same four-column layout. Only the visible army loads its sheet.
const sheets: Record<number, string> = { 1: toads, 2: carp, 3: beavers, 4: herons, 5: newts, 6: otters };
const slots = ["L", "P", "H", "B", "R", "S", "RS", "RB", "RW", "ENG", "RAM", "BAL", "commander"];

export function UnitPortrait({ kind, faction, commander }: { kind: string; faction: number | null; commander?: string }) {
  if (faction === 1 && commander === "Гулка") return <GulkaPortrait className="tactical-unit-avatar" decorative />;
  const militia = !commander && kind === "M";
  const index = slots.indexOf(commander ? "commander" : militia ? "L" : kind);
  const sheet = faction && sheets[faction];
  if (!sheet || index < 0) return <Icon name={unitIcon(kind)} />;
  return <i aria-hidden="true" className={`tactical-unit-avatar tactical-unit-sprite${militia ? " militia-portrait" : ""}`} style={{
    backgroundImage: `url(${sheet})`,
    backgroundPosition: `${index % 4 * 100 / 3}% ${Math.floor(index / 4) * 100 / 3}%`,
  }}>{militia && <Icon name="militia" />}</i>;
}
