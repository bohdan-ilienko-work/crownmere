import {
  atlas, canEnterLand, clearInvalidBlockades, createRealm, diplomaticStatus, landCost, migrateRealmDevelopment,
  nearestWorldPosition, previousDockForProvince, previousEasternLandAt, provinceAt, realmPorts, REALM_AGENT_RULES,
  refreshRealmSight, relocateEasternPoint, seedRealmAgents, waterCost, worldTerrainVersion,
} from "@crownmere/simulation";
import type { Point, RealmState } from "@crownmere/simulation";

const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);

export function migrateCampaignRealm(snapshot: RealmState, previousMap: string, previousRules: number): RealmState | null {
  const landChanged = previousMap !== worldTerrainVersion && previousMap !== `${atlas.version}-archipelago-7`;
  const hasArchipelagoCoasts = [4, 5, 6, 7].some((edition) => previousMap === `${atlas.version}-archipelago-${edition}`);
  const shiftedCoasts = landChanged && !hasArchipelagoCoasts;
  const sameAtlas = previousMap === worldTerrainVersion || previousMap === `${atlas.version}-open-sea-3`
    || hasArchipelagoCoasts
    || previousMap === "crownmere-atlas-v1" || previousMap === String(atlas.version)
    || previousMap.startsWith(`${atlas.version}-relief-`) || previousMap.startsWith(`${atlas.version}-continents-`);
  if (!sameAtlas || previousRules > 4 || (snapshot.pending && landChanged)) return null;

  const realm: RealmState = JSON.parse(JSON.stringify(snapshot));
  const cityIds = new Set(realm.cities.map(({ id }) => id));
  if (cityIds.size < atlas.provinces.length) {
    const authoredFactions = new Set(atlas.factions.map(({ id }) => id));
    const defaults = createRealm({
      player: realm.player, difficulty: realm.difficulty, tutorial: realm.tutorial,
      opponents: realm.factions.filter(({ id }) => id !== realm.player && authoredFactions.has(id)).map(({ id }) => id),
    });
    realm.cities.push(...defaults.cities.filter(({ id }) => !cityIds.has(id))
      .map((city) => ({ ...city, owner: null, armyId: null, siegeArmyId: null, servicesTurn: 0 })));
  }
  if (previousRules < 2 && realm.phase !== "finished") {
    for (const faction of realm.factions) {
      faction.streak = 0;
      faction.streakSince = null;
    }
  }

  if (landChanged) {
    const remap = (position: Point) => shiftedCoasts && previousEasternLandAt(position) ? relocateEasternPoint(position) : position;
    const docks = shiftedCoasts ? atlas.provinces.flatMap((site) => {
      const previous = previousDockForProvince(site.id);
      return previous && site.dock ? [{ previous, current: site.dock, eastern: site.landmassId === "east" }] : [];
    }) : [];
    for (const fleet of realm.fleets) {
      delete fleet.marchPath;
      if (fleet.held) continue;
      const dock = docks.find(({ previous }) => distance(previous, fleet.position) < 0.1);
      const approach = dock ?? docks.find(({ previous, eastern }) => eastern && distance(previous, fleet.position) <= 23);
      if (dock) fleet.position = dock.current;
      else if (approach?.eastern) fleet.position = relocateEasternPoint(fleet.position);
      if (Number.isFinite(waterCost(fleet.position))) continue;
      const freeWater = (point: Point) => Number.isFinite(waterCost(point))
        && !realm.fleets.some((other) => !other.held && other.id !== fleet.id && distance(point, other.position) < 0.1);
      const home = atlas.provinces.find(({ dock, id }) => dock && realm.cities.some((city) => city.id === id && city.owner === fleet.faction))?.dock;
      const location = nearestWorldPosition(fleet.position, freeWater) ?? (home && nearestWorldPosition(home, freeWater, 20));
      if (location) fleet.position = location;
      else fleet.held = true;
      fleet.movement = 0;
    }
    for (const army of realm.armies) {
      delete army.marchPath;
      delete army.lastApproach;
      if (army.embarkedOn) {
        const fleet = realm.fleets.find(({ id }) => id === army.embarkedOn);
        if (fleet) { army.position = fleet.position; continue; }
        delete army.embarkedOn;
        army.held = true;
        army.movement = 0;
      }
      const station = atlas.provinces.find(({ id }) => id === army.cityId);
      army.position = station?.gate ?? remap(army.position);
      if (army.held || Number.isFinite(landCost(army.position))) continue;
      const freeLand = (point: Point) => {
        const owner = realm.cities.find(({ id }) => id === provinceAt(point)?.id)?.owner ?? null;
        return Number.isFinite(landCost(point)) && canEnterLand(realm.diplomacy, army.faction, owner)
          && !realm.armies.some((other) => !other.held && !other.embarkedOn && other.id !== army.id && distance(point, other.position) < 0.1);
      };
      const home = atlas.provinces.filter(({ id }) => realm.cities.some((city) => city.id === id && city.owner === army.faction))
        .sort((a, b) => distance(a.gate, army.position) - distance(b.gate, army.position))[0];
      const location = nearestWorldPosition(army.position, freeLand) ?? (home && nearestWorldPosition(home.gate, freeLand, 20));
      for (const city of realm.cities) {
        if (city.armyId === army.id) city.armyId = null;
        if (city.siegeArmyId === army.id) city.siegeArmyId = null;
      }
      if (location) army.position = location;
      else army.held = true;
      army.cityId = null;
      army.siegeCityId = null;
      army.movement = 0;
    }
    realm.blockades = clearInvalidBlockades(realm.blockades, realmPorts(realm), realm.fleets,
      (a, b) => diplomaticStatus(realm.diplomacy, a, b) === "war");
    for (const agent of realm.agents ?? []) {
      if (agent.transit || agent.detainedBy !== undefined) continue;
      agent.position = remap(agent.position);
      if (Number.isFinite(landCost(agent.position))) continue;
      const location = nearestWorldPosition(agent.position, (point) => Number.isFinite(landCost(point))
        && canEnterLand(realm.diplomacy, agent.faction, realm.cities.find(({ id }) => id === provinceAt(point)?.id)?.owner ?? null));
      if (location) agent.position = location;
    }
    delete realm.freeBlockade;
    for (const [faction, records] of Object.entries(realm.seen)) {
      realm.seen[Number(faction)] = records.filter(({ kind }) => kind === "garrison");
    }
  }

  const upgraded = migrateRealmDevelopment(realm);
  if (previousRules < 4 && !upgraded.tutorial) {
    for (const city of upgraded.cities) {
      const districts = city.development?.districts;
      if (!districts || !cityIds.has(city.id)) continue;
      if (districts.forge || districts.barracks) districts["sword-school"] ??= districts.forge ? 2 : 1;
      if (districts.barracks) districts["spear-school"] ??= 1;
    }
  }
  const needsAgents = !upgraded.agents;
  seedRealmAgents(upgraded);
  if (needsAgents && upgraded.phase === "orders") {
    for (const agent of upgraded.agents ?? []) if (agent.faction === upgraded.turn) {
      agent.movement = REALM_AGENT_RULES[agent.kind].movement;
    }
  }
  upgraded.mapVersion = worldTerrainVersion;
  refreshRealmSight(upgraded);
  return upgraded;
}
