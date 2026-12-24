import type { Point } from "@crownmere/simulation";
import { currentLanguage } from "../locales/language";

export type Focus = { kind: "none" | "city" | "friendly" | "enemy" | "bridge" | "ford" | "agent"; id: string };
export type AgentRoute = { id: string; target?: { point: Point; label: string } };
const numberStyle = { maximumFractionDigits: 1 };
const numbers = {
  ru: new Intl.NumberFormat("ru", numberStyle), en: new Intl.NumberFormat("en", numberStyle), uk: new Intl.NumberFormat("uk", numberStyle),
};
export const fmt = (value: number) => numbers[currentLanguage()].format(value);
export const pointDistance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);

export const tutorialHints = {
  port: "Silt Court provides 55 gold and 8 reserves. An open trade voyage adds 25 gold. The treasury lists income separately.",
  army: "Select Gulka's banner, then the bridge or gates of Willow Ford. One tap orders a march.",
  crossing: "The bridge and ford share coordinates on the map and in battle. Assault the neutral town after approaching its gates.",
  battle: "Select a unit and a location in your deployment zone. Once battle starts, tap the gates to attack.",
  trade: "A closed voyage removes 25 gold from the next ledger. Inspect the dock for the reason.",
};


export const cityLabel = { capital: "Capital port", settlement: "Free settlement", marketTown: "Trading town", hamlet: "Hamlet" };

export type CampaignHint = keyof typeof tutorialHints;
export type UnitOrder = { armyId: string; unitId: string };
