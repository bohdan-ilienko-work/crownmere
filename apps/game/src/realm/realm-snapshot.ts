import {
  battleDeploymentZone, cityCount, createBattle, createNavalBattle, deploymentZoneFits, navalDeploymentZone,
  realmFactionIdentity, resetBattleDeployment, resetNavalDeployment,
} from "@crownmere/simulation";
import type { RealmState } from "@crownmere/simulation";
import { createCheckpointStore } from "./checkpoints";
import type { CampaignIdentity } from "./checkpoints";
import type { Combat } from "./combat-view-model";
import { migrateCampaignRealm } from "./migrate";

export const recentSaveKey = "crownmere.recent-campaign-save";

export interface RealmSnapshot {
  campaignId?: string;
  campaign?: CampaignIdentity;
  practice?: boolean;
  tactical?: { id: string; title: string };
  realm: RealmState;
  combat: Combat | null;
  opening: Combat | null;
  lastBattle: { opening: Combat; ending: Combat; encounter: NonNullable<RealmState["pending"]> } | null;
  hints: boolean;
  tutorialMarks: string[];
}

export function defaultCampaignName({ realm }: RealmSnapshot): string {
  if (realm.tutorial) return "Training";
  const name = realmFactionIdentity(realm.player)?.name ?? "Campaign";
  return `${name} · ${realm.campaignStart?.mode === "random" ? "Random Start" : "Scenario Campaign"}`;
}

function isSnapshot(raw: unknown): raw is RealmSnapshot {
  if (!raw || typeof raw !== "object" || !("realm" in raw)) return false;
  const snapshot = raw as RealmSnapshot;
  return snapshot.realm?.format === 1 && Array.isArray(snapshot.realm.factions) && Array.isArray(snapshot.realm.cities)
    && (!snapshot.combat || snapshot.realm.pending?.id === snapshot.combat.state.id);
}
export const realmCheckpointStore = createCheckpointStore<RealmSnapshot>({
  validate: isSnapshot,
  encounter: (state) => state.realm.pending?.id,
  campaignId: (state) => state.campaignId,
  identify: (state) => state.campaign,
  adopt: (state, campaign) => ({ ...state, campaign, campaignId: campaign.id }),
  describe: ({ realm }) => ({ player: realm.player, round: realm.round, cities: cityCount(realm, realm.player) }),
  defaultName: defaultCampaignName,
  migrate(state, previous) {
    const realm = migrateCampaignRealm(state.realm, previous.map, previous.rules);
    return realm ? { ...state, realm, lastBattle: null } : null;
  },
});
export const newCampaignId = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
export function storedRecentSave() {
  try { return localStorage.getItem(recentSaveKey); }
  catch { return null; }
}
export const copyCombat = (combat: Combat) => JSON.parse(JSON.stringify(combat)) as Combat;
export function setupCombat(realm: RealmState): Combat | null {
  const match = realm.pending;
  if (!match || match.phase === "choice") return null;
  const stage = match.phase === "auto" ? "active" : "deployment";
  return match.kind === "land"
    ? { kind: "land", stage, auto: match.phase === "auto", state: createBattle(match.battle) }
    : { kind: "naval", stage, auto: match.phase === "auto", state: createNavalBattle(match.spec) };
}

export function restoreSavedDeployment(combat: Combat | null): boolean {
  if (!combat || combat.stage !== "deployment") return false;
  const land = combat.kind === "land" ? combat.state : null;
  const naval = combat.kind === "naval" ? combat.state : null;
  const units = land?.units ?? naval?.ships ?? [];
  const initial = land?.spec.units ?? naval?.spec.ships ?? [];
  const zones = (["attacker", "defender"] as const).map((side) =>
    land ? battleDeploymentZone(land.spec, side) : navalDeploymentZone(naval!.spec, side));
  const invalid = units.some((unit) => {
    if ("wallStationId" in unit && unit.wallStationId) return false;
    const original = initial.find(({ id }) => id === unit.id)?.position;
    const moved = original && (original[0] !== unit.position[0] || original[1] !== unit.position[1]);
    return moved && !deploymentZoneFits(zones[unit.side === "attacker" ? 0 : 1], unit.position);
  });
  if (!invalid) return false;
  if (combat.kind === "land") resetBattleDeployment(combat.state);
  else resetNavalDeployment(combat.state);
  return true;
}

export function cloneView(snapshot: RealmSnapshot): RealmSnapshot {
  return { ...snapshot, combat: snapshot.combat ? { ...snapshot.combat } : null };
}
