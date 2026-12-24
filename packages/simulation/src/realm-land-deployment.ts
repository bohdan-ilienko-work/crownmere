import { crossings, tacticalToWorld, worldForestAt, worldToTactical } from './atlas';
import type { Point } from './atlas';
import { BATTLE_COMMANDER_GUARD, COURTYARD_RADIUS, createBattle, deployBattleUnit, deployBattleWallUnit,
  landUnitCanFight, LAND_UNITS } from './battle';
import type { BattleSpec, BattleTerrain, BattleUnitSpec, LandUnitKind } from './battle';
import { battleDeploymentZone, deploymentZoneFits } from './battle-deployment';
import { dot, insideBattleCourt, subtract } from './battle-navigation';
import { footprintFits, nearbyBattlePoints } from './battle-placement';
import { landUnitIsHeavyEngine } from './battle-siege-weapons';
import { factionTraditionBonus } from './faction-traditions';
import { heroBattleEffects, heroForGroup } from './heroes';
import { realmArmySupport } from './realm-agents';
import { cityFortification } from './realm-development';
import { battlefieldDrill } from './realm-drill';
import { campBattleRanks, openingZone, siegeDeploymentTerrain, siegeOpeningClearance,
  type CampBattleRanks, type OpeningRoom } from './realm-land-deployment-zones';
import { add, directLegal, distance, EPSILON, pointAlong } from './realm-land-routes';
import { openingRole, placeOpeningSpecialists } from './realm-land-specialists';
import type { RealmArmy, RealmCity, RealmLandEncounter, RealmState, RealmUnit } from './realm-model';
import { wallSegmentDistance } from './settlement-fortifications';
import { planTacticalCamp, tacticalCampContains, whiteBraidCampCity } from './tactical-camp';

function fallbackDeploymentPoint(encounter: RealmLandEncounter, deployed: BattleUnitSpec[], attacker: boolean, legal: (point: Point) => boolean,
  connected?: (point: Point) => boolean, deployClear?: (point: Point) => boolean, anchor?: Point): Point | undefined {
  const { battle, field } = encounter;
  const { gate, approach } = battle;
  const meeting = battle.meeting!;
  const inside = Boolean(gate && !attacker);
  const from = inside ? gate!.courtyard : worldToTactical(attacker ? encounter.attackerPosition : encounter.defenderPosition, field);
  const polygon = !!battle.siege?.walls?.length;
  const sign = attacker ? -1 : 1;
  const radiusLimit = inside ? (polygon ? Math.max(gate!.wallWidth ?? 44, gate!.depth ?? 36) : 20)
    : anchor && polygon ? 180 : 100;
  for (let radius = 0; radius <= radiusLimit; radius += 4) {
    for (let bearing = 0; bearing < (radius ? 360 : 1); bearing += 15) {
      const angle = bearing * Math.PI / 180;
      const point = add(anchor ?? from, [Math.cos(angle), Math.sin(angle)], radius);
      const relative: Point = [point[0] - meeting[0], point[1] - meeting[1]];
      const depth = relative[0] * approach[0] + relative[1] * approach[1];
      const lateral = relative[0] * -approach[1] + relative[1] * approach[0];
      if (depth * sign < 5 || (inside && !polygon && (depth > (gate?.depth ?? 36) - 3 || Math.abs(lateral) > (gate?.wallWidth ?? 44) / 2 - 3))) continue;
      if (deployClear?.(point) === false || deployed.some(({ position }) => distance(position, point) < 7) || !footprintFits(point, 2, legal)) continue;
      if (!polygon && !directLegal(from, point, (sample) => distance(sample, from) < 0.01 || legal(sample), 1.25)) continue;
      if (connected && !connected(point)) continue;
      return point;
    }
  }
}

// Use the same legal stairs and intact posts as manual deployment. Cover the
// approach to the main gate first, then spread the watch along the curtain.
function deployGarrisonWatch(battle: BattleSpec, terrain: BattleTerrain): void {
  const { gate, siege } = battle;
  if (!gate || !siege?.walls?.length) return;
  const guard = battle.units.filter(u => u.side === 'defender' && !u.commander && landUnitCanFight(u.kind));
  const bows = guard.filter(u => u.kind === 'B');
  if (guard.length < 2) return;
  const scene = createBattle(battle);
  const posts = siege.wallPositions.filter(post => insideBattleCourt(scene, post.access));
  const watch: Point[] = [];
  // A prolonged siege can destroy the main entrance before assault.
  // Leave the archers mobile to support the street defence in that case.
  for (const archer of bows.slice(0, gate.strength > 0 ? guard.length - 1 : 0)) {
    const score = (post: typeof posts[number]) => {
      const crowd = Math.max(0, 38 - Math.min(...watch.map(p => distance(p, post.position))));
      const inner = siege.walls!.find(w => w.id === post.wallId)?.layer === 'inner';
      return distance(gate.position, post.position) + crowd * 1.7 + (inner ? 16 : 0) - post.elevation * 3;
    };
    posts.sort((a, b) => score(a) - score(b));
    const post = posts.find(p => deployBattleWallUnit(scene, archer.id, p.id, terrain));
    if (!post) continue;
    archer.initialWallStationId = post.id;
    watch.push(post.position);
    posts.splice(posts.indexOf(post), 1);
  }
  // Parade grounds can all lie outside a small inner court. Secure a
  // legal foothold for the reserve before a fast enemy reaches the keep.
  const layer = insideBattleCourt(scene, gate.courtyard, 'inner') ? 'inner' : 'outer';
  const lines = guard.filter(u => ['P', 'H', 'L', 'M'].includes(u.kind))
    .sort((a, b) => distance(a.position, gate.courtyard) - distance(b.position, gate.courtyard));
  const protects = (point: Point) => distance(point, gate.courtyard) <= COURTYARD_RADIUS
    && insideBattleCourt(scene, point, layer);
  if (!lines.length || lines.some(u => protects(u.position))) return;
  for (const point of nearbyBattlePoints(gate.courtyard, 7)) {
    if (!protects(point) || !deployBattleUnit(scene, lines[0].id, point, terrain)) continue;
    lines[0].position = point;
    break;
  }
}

function garrisonDeployment({ battle, field }: RealmLandEncounter, count: number, legal: (point: Point) => boolean,
  connected?: (point: Point) => boolean): Point[] {
  const gate = battle.gate!;
  const halfWidth = (gate.wallWidth ?? 44) / 2;
  const depth = gate.depth ?? 36;
  const inward = battle.approach;
  const across: Point = [-inward[1], inward[0]];
  const slots: Point[] = [];
  if (!count) return slots;

  // Formations face the approach. They need more room beside one another
  // than between files, especially in wards where streets cut across the line.
  const hasRoom = (point: Point, width: number, length: number) => slots.every((prior) => {
    const gap = subtract(point, prior);
    return Math.hypot(dot(gap, across) / width, dot(gap, inward) / length) >= 1;
  });
  for (const outline of battle.settlement?.musterGrounds ?? []) {
    const center = outline.reduce<Point>((point, vertex) => add(point, vertex, 1 / outline.length), [0, 0]);
    const point = worldToTactical(center, field);
    if (hasRoom(point, 32, 24) && footprintFits(point, 10, legal) && connected?.(point) !== false) {
      slots.push(point);
      if (slots.length === count) return slots;
    }
  }
  // Use the full ward before tightening ranks around narrow streets or stairs.
  for (const { clearance, width, length, stride } of [
    { clearance: 10, width: 32, length: 24, stride: 11 },
    { clearance: 7, width: 26, length: 20, stride: 9 },
    { clearance: 4, width: 20, length: 15, stride: 7 },
  ]) {
    for (let row = clearance + 4; row < depth - clearance; row += stride) {
      const line = add(gate.position, inward, row);
      for (let offset = clearance - halfWidth; offset <= halfWidth - clearance; offset += stride) {
        const point = add(line, across, offset);
        if (!hasRoom(point, width, length)
          || !footprintFits(point, clearance, legal) || connected?.(point) === false) continue;
        slots.push(point);
        if (slots.length === count) return slots;
      }
    }
  }
  return slots;
}

function deployRealmUnits(state: RealmState, encounter: RealmLandEncounter, own: RealmArmy | undefined,
  units: RealmUnit[], attacker: boolean, deployment: ReturnType<typeof siegeDeploymentTerrain>,
  room: OpeningRoom, city?: RealmCity, broadRanks = false, ranks?: CampBattleRanks): BattleUnitSpec[] | null {
  const { battle } = encounter;
  const { approach } = battle;
  const side = attacker ? 'attacker' : 'defender';
  const across: Point = [-approach[1], approach[0]];
  const { terrain } = deployment;
  const camp = battle.fieldCamp ? planTacticalCamp(encounter.field, whiteBraidCampCity,
    battle.fieldCamp === true ? 'original' : 'populated') : undefined;
  const approachClear = openingZone(battle, attacker, room, ranks);
  const deployClear = (point: Point, kind: LandUnitKind) => approachClear(point, kind)
    && (!room.gateBuffer || !attacker || !landUnitIsHeavyEngine(kind)
      || footprintFits(point, 5, (sample) => !terrain.forestAt?.(sample) && legal(sample)))
    && (!camp || !tacticalCampContains(camp, tacticalToWorld(point, encounter.field), 4.1));
  const sign = attacker ? -1 : 1;
  const deployed: BattleUnitSpec[] = [];
  const gate = battle.gate;
  const inside = Boolean(gate && !attacker);
  const walls = battle.siege?.walls;
  const approachState = attacker || walls?.length ? deployment.state : undefined;
  const connected = approachState ? deployment.connected : undefined;
  const legal = (point: Point) => Number.isFinite(terrain.costAt(point)) && (!walls?.length || !approachState ||
    (insideBattleCourt(approachState, point) === inside && walls.every((wall) => wallSegmentDistance(point, wall.from, wall.to) >= 0.6)));
  const hero = own && heroForGroup(state.heroes, own.id);
  const general = battle.moraleRules && own?.units.length && hero?.profession === 'general' ? hero : undefined;
  const garrisonSlots = inside && walls?.length
    ? garrisonDeployment(encounter, units.length + Number(!!general), legal, connected) : [];
  const morale = battle.moraleRules && own ? realmArmySupport(state, own.id).morale : 0;
  const defendingHome = !attacker && encounter.mode === 'assault' && city?.owner === encounter.defenderFaction;
  const shieldId = city?.owner === 3 && !attacker ? city.garrison.find(({ strength }) => strength > 0)?.id : undefined;
  // Leave room for complete ranks. Narrow courts form additional files in depth.
  const columns = ranks?.columns ?? (inside && walls?.length
    ? Math.min(broadRanks ? 6 : 4, Math.max(2, Math.floor((gate!.wallWidth ?? 44) / (broadRanks ? 13 : 18))))
    : broadRanks ? 7 : 4);
  const interval = ranks?.interval ?? (!walls?.length ? (inside ? 8 : 13) : inside ? Math.min(21, (gate!.wallWidth ?? 44) / columns) : 27);
  const spacing = !walls?.length ? (inside ? 11 : 12) : inside ? (broadRanks ? 13 : 17) : 23;
  const rowCenter = (file: number, depth: number) => ranks
    ? add(add(battle.meeting!, approach, ranks.firstLine + file * ranks.rowStep), across, ranks.lateral)
    : add(battle.meeting!, approach, sign * depth);
  const rankSpacing = ranks ? 12 : walls?.length ? spacing - 2 : 5;
  const constrained = room.fieldGap > 0 || attacker && room.gateBuffer > 0;
  const fits = (point: Point, kind: LandUnitKind) => deployClear(point, kind)
    && (battle.settlement || ranks ? footprintFits(point, 2, legal) : legal(point));
  const startDepth = gate ? attacker ? Math.max(42, room.gateBuffer + 4) : 14 : Math.max(64, room.fieldGap / 2 + 4);
  let approachGround: Point[] | undefined;
  const findExteriorRank = (base: Point, kind: LandUnitKind) => {
    if (!gate || !attacker || !room.gateBuffer) return;
    if (!approachGround) {
      approachGround = [];
      // Narrow coastal roads can turn along the wall. Search that reachable flank before bringing the formation into bow range.
      for (let x = 6; x <= battle.size[0] - 6; x += 8) for (let y = 6; y <= battle.size[1] - 6; y += 8) {
        const point: Point = [x, y];
        if (footprintFits(point, 2, legal) && connected?.(point) !== false) approachGround.push(point);
      }
    }
    let best: Point | undefined;
    let score = Infinity;
    const flankSpacing = Math.min(rankSpacing, 14);
    for (const point of approachGround) {
      const gap = distance(point, base);
      if (gap >= score || !deployClear(point, kind) || deployed.some(({ position }) => distance(position, point) < flankSpacing)) continue;
      best = point;
      score = gap;
    }
    return best;
  };
  for (const [index, unit] of units.entries()) {
    const column = index % columns;
    const file = Math.floor(index / columns);
    const row = startDepth + file * (gate ? spacing : 17);
    const depth = gate && attacker && room.gateBuffer ? Math.max(row, siegeOpeningClearance(battle, room, unit.kind) + 4) : row;
    const center = rowCenter(file, depth);
    const offset = (column - (columns - 1) / 2) * interval;
    const base = add(center, across, offset);
    let point: Point | undefined = garrisonSlots[index];
    for (let ring = 0; ring <= (inside ? 2 : 18) && !point; ring++) {
      const shifted = add(base, approach, sign * (ranks ? ring % 4 : ring) * 3);
      for (const shift of ring ? [0, ring * 3, -ring * 3] : [0]) {
        const candidate = add(shifted, across, shift);
        if (deployed.every(({ position }) => distance(position, candidate) >= rankSpacing)
          && fits(candidate, unit.kind)
          && (!connected || connected(candidate))) {
          point = candidate;
          break;
        }
      }
    }
    if (!ranks) point ??= fallbackDeploymentPoint(encounter, deployed, attacker, legal, connected,
      (candidate) => deployClear(candidate, unit.kind), constrained ? base : undefined);
    point ??= findExteriorRank(base, unit.kind);
    if (!point) return null;
    const faction = attacker ? encounter.attackerFaction : encounter.defenderFaction;
    const fortShield = !attacker && city?.garrison.some(({ id }) => id === unit.id) ? cityFortification(city).garrisonShield : 0;
    const drill = battlefieldDrill(state, faction, unit.kind);
    const archeryMorale = unit.kind === 'B' ? factionTraditionBonus(faction, 'bow-morale') : 0;
    const effects = heroBattleEffects(hero, {
      strength: unit.strength, morale: LAND_UNITS[unit.kind].morale + drill.morale + archeryMorale + (own?.units.includes(unit) ? morale : 0),
      defendingHome,
      factionShield: fortShield + drill.shield + (unit.id === shieldId ? 8 : 0),
    });
    deployed.push({ ...unit, side, position: point, facing: add([0, 0], approach, -sign), ...effects,
      rally: faction === 1 && (unit.kind === 'L' || unit.kind === 'P') });
  }
  if (general && own) {
    const secondLine = Math.ceil(own.units.length / columns) - 1;
    const depth = inside ? (gate!.depth ?? 36) - 6 : startDepth + 20 + secondLine * (gate ? spacing : 17);
    const base = rowCenter(ranks ? Math.floor(units.length / columns) : secondLine, depth);
    const offsets = ranks ? Array.from({ length: columns * 2 - 1 }, (_, slot) => Math.ceil(slot / 2) * (slot % 2 ? -1 : 1) * interval / 2)
      : [0, -10, 10, -16, 16];
    const positions = offsets.filter((offset) => !inside || Math.abs(offset) <= (gate!.wallWidth ?? 44) / 2 - 3);
    let position: Point | undefined = garrisonSlots[units.length] ?? positions.map((offset) => add(base, across, offset)).find((point) => deployClear(point, 'R') && footprintFits(point, 2, legal)
      && deployed.every((unit) => distance(unit.position, point) >= (ranks ? rankSpacing : walls?.length ? 15 : 8)) && (!connected || connected(point)));
    if (!ranks) position ??= fallbackDeploymentPoint(encounter, deployed, attacker, legal, connected,
      (candidate) => deployClear(candidate, 'R'), constrained ? base : undefined);
    position ??= findExteriorRank(base, 'R');
    if (!position) return null;
    const strength = 100;
    deployed.push({ id: `commander-${general.id}`, kind: 'R', side, position, strength, commander: { id: general.id, name: general.name },
      facing: add([0, 0], approach, -sign), ...heroBattleEffects(general, {
        strength, morale: BATTLE_COMMANDER_GUARD.morale + morale, defendingHome,
      }) });
  }
  return deployed;
}

function spreadFieldDeployment(encounter: RealmLandEncounter, terrain: BattleTerrain, room: OpeningRoom): BattleUnitSpec[] {
  const { battle, field } = encounter;
  const approach = battle.approach;
  const across: Point = [-approach[1], approach[0]];
  const meeting = battle.meeting!;
  const camp = battle.fieldCamp && planTacticalCamp(field, whiteBraidCampCity,
    battle.fieldCamp === true ? 'original' : 'populated');
  const legal = ([x, y]: Point) => x > 0 && y > 0 && x < battle.size[0] && y < battle.size[1]
    && Number.isFinite(terrain.costAt([x, y]));
  return (['attacker', 'defender'] as const).flatMap((side) => {
    const units = battle.units.filter((unit) => unit.side === side);
    if (units.length < 2) return units;
    const zone = battleDeploymentZone(battle, side);
    const approachClear = openingZone(battle, side === 'attacker', room);
    const sign = side === 'attacker' ? -1 : 1;
    const lateral = (point: Point) => dot(subtract(point, meeting), across);
    const depth = (point: Point) => dot(subtract(point, meeting), approach) * sign;
    const offsets = units.map(({ position }) => lateral(position));
    const center = (Math.min(...offsets) + Math.max(...offsets)) / 2;
    const front = Math.min(...units.map(({ position }) => depth(position)));
    const ground = units.map((unit) => ({ unit, forest: !!terrain.forestAt?.(unit.position) }));
    const forestUnits = ground.filter(({ forest }) => forest).length;
    const countByCover = (forest: boolean) => forest ? forestUnits : units.length - forestUnits;
    // Secure the smaller clearings or woodland pockets before fitting the larger ranks.
    ground.sort((a, b) => countByCover(a.forest) - countByCover(b.forest));

    const fitRanks = (minimum: number, wider: number, deeper: number) => {
      const positions = new Map<string, Point>();
      for (const { unit, forest } of ground) {
        const start = unit.position;
        const target = add(add(start, across, (lateral(start) - center) * wider), approach, (depth(start) - front) * sign * deeper);
        let position: Point | undefined;
        for (const point of nearbyBattlePoints(target, 6)) {
          if (!approachClear(point, unit.kind) || !deploymentZoneFits(zone, point, 5) || [...positions.values()].some((other) => distance(other, point) < minimum - EPSILON)
            || !!terrain.forestAt?.(point) !== forest || !footprintFits(point, 5, legal)
            || camp && tacticalCampContains(camp, tacticalToWorld(point, field), 4.1)
            || !directLegal(start, point, (sample) => footprintFits(sample, 2, legal), 2)) continue;
          position = point;
          break;
        }
        if (!position) return;
        positions.set(unit.id, position);
      }
      return units.map((unit) => ({ ...unit, position: positions.get(unit.id)! }));
    };
    return (units.length >= 12 ? fitRanks(23, 1, 0.6) : undefined) ?? fitRanks(18, 0.55, 0.35) ?? units;
  });
}

// Preserve a woodland interception when the ordinary rank slots would put
// the whole picket in open ground, 16 strategic steps behind the encounter.
// Both armies must still use connected, legal positions in their own zone.
function deployForestPickets(encounter: RealmLandEncounter, terrain: BattleTerrain, room: OpeningRoom): void {
  const { battle, field } = encounter;
  const forestAt = terrain.forestAt;
  if (!forestAt || crossings.some(({ center }) => distance(center, encounter.point) <= 5)) return;
  const camp = battle.fieldCamp && planTacticalCamp(field, whiteBraidCampCity, 'populated');
  const legal = (point: Point) => Number.isFinite(terrain.costAt(point));
  for (const side of ['attacker', 'defender'] as const) {
    const source = side === 'attacker' ? encounter.attackerPosition : encounter.defenderPosition;
    if (!worldForestAt(source)) continue;
    const zone = battleDeploymentZone(battle, side);
    const approachClear = openingZone(battle, side === 'attacker', room);
    const troops = battle.units.filter((unit) => unit.side === side);
    const anchor = worldToTactical(source, field);
    for (const unit of troops) {
      if (unit.commander || openingRole(unit) || forestAt(unit.position)) continue;
      const start = unit.position;
      const target = pointAlong(start, anchor, 0.55);
      const pocket = [...nearbyBattlePoints(target, 7)]
        .filter((point) => forestAt(point) && approachClear(point, unit.kind) && deploymentZoneFits(zone, point, 5)
          && troops.every((other) => other === unit || distance(other.position, point) >= 18)
          && (!camp || !tacticalCampContains(camp, tacticalToWorld(point, field), 4.1))
          && footprintFits(point, 5, legal))
        .sort((a, b) => distance(a, start) - distance(b, start))
        .find((point) => directLegal(start, point, (sample) => footprintFits(sample, 2, legal), 2));
      if (pocket) unit.position = pocket;
    }
  }
}

export function deployRealmBattleOpening(state: RealmState, encounter: RealmLandEncounter, attacker: RealmArmy,
  defender: RealmArmy | undefined, defending: RealmUnit[], city: RealmCity | undefined, broadRanks: boolean,
  clearance: OpeningRoom, finalWindow: boolean): boolean {
  const { battle, mode } = encounter;
  const { fieldGap, gateBuffer, artilleryBuffer } = clearance;
  const deployment = siegeDeploymentTerrain(encounter);
  // Keep the intended battlefield location. Enlarge the window before relaxing how much approaches must fit on constrained shores or at the map edge.
  const attempts = finalWindow && (fieldGap || gateBuffer) ? [1, 0.94, 0.8, 0.6, 0] : [1];
  for (const fraction of attempts) {
    const room = { fieldGap: fieldGap * fraction, gateBuffer: gateBuffer * fraction, artilleryBuffer: artilleryBuffer * fraction };
    let ranks = campBattleRanks(encounter, attacker.units.length, defending.length, broadRanks, room.fieldGap);
    let attackers = deployRealmUnits(state, encounter, attacker, attacker.units, true, deployment, room, city, broadRanks, ranks?.[0]);
    let defenders = deployRealmUnits(state, encounter, defender, defending, false, deployment, room, city, broadRanks, ranks?.[1]);
    if (ranks && (!attackers || !defenders)) {
      if (room.fieldGap) continue;
      ranks = undefined;
      attackers = deployRealmUnits(state, encounter, attacker, attacker.units, true, deployment, room, city, broadRanks);
      defenders = deployRealmUnits(state, encounter, defender, defending, false, deployment, room, city, broadRanks);
    }
    if (!attackers || !defenders) continue;
    battle.units = [...attackers, ...defenders];
    if (!state.tutorial && mode === 'field' && !ranks) {
      battle.units = spreadFieldDeployment(encounter, deployment.terrain, room);
      deployForestPickets(encounter, deployment.terrain, room);
    }
    if (!state.tutorial) {
      battle.units = placeOpeningSpecialists(encounter, deployment, room, ranks);
      if (mode === 'assault') deployGarrisonWatch(battle, deployment.terrain);
    }
    return true;
  }
  return false;
}
