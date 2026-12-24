import { BATTLE_TICK_MS, LAND_UNITS, tacticalToWorld } from "@crownmere/simulation";
import type { BattleReinforcement, Point, RealmAction, RealmState } from "@crownmere/simulation";
import { Icon } from "../icons";
import { translate } from "../locales/messages";
import { friendlyBattleWaves } from "./BattleReinforcements";
import { Forecast } from "./BattleWeather";
import { battleReportLabel } from "./battle-report";
import { battleFaction } from "./combat-view-model";
import type { CombatLocation } from "./combat-view-model";
import { Button, Crest, Dialog, factionName } from "./ui";

const compass = ["North", "Northeast", "East", "Southeast", "South", "Southwest", "West", "Northwest"];

function retreatHeading(from: Point, to: Point) {
  const angle = (Math.round(Math.atan2(to[0] - from[0], from[1] - to[1]) * 180 / Math.PI) + 360) % 360;
  return `${compass[Math.round(angle / 45) % compass.length]} · ${angle}°`;
}

export function campaignCombatLocation(encounter: NonNullable<RealmState["pending"]>, player: number): CombatLocation {
  const reliefSide = encounter.kind === "land" ? encounter.playerReliefSide : undefined;
  const playerSide: CombatLocation["playerSide"] = reliefSide ?? (encounter.attackerFaction === player ? "attacker" : "defender");
  const view = {
    attacker: encounter.attackerFaction,
    defender: encounter.defenderFaction,
    playerSide,
    playerFaction: player,
    reliefOnly: Boolean(reliefSide),
  };
  if (encounter.kind === "naval") return {
    ...view, field: encounter.spec.field,
    label: battleReportLabel({ ...encounter, cityId: encounter.portId }),
  };
  return {
    ...view, field: encounter.field, label: battleReportLabel(encounter),
    gate: encounter.battle.gate ? { point: tacticalToWorld(encounter.battle.gate.position, encounter.field) } : undefined,
  };
}

function ReliefBriefingRow({ wave, location, from }: { wave: BattleReinforcement; location: CombatLocation; from: Point }) {
  const faction = wave.faction ?? battleFaction(wave.side, location);
  const names = new Map<string, number>();
  for (const unit of wave.units) {
    const name = unit.commander ? "Bodyguard" : LAND_UNITS[unit.kind].name;
    names.set(name, (names.get(name) ?? 0) + 1);
  }
  return <div className="combat-relief-row" data-allied={wave.allied || undefined}>
    {wave.allied ? <Crest id={faction} /> : <Icon name="flag" />}
    <span><b>{wave.name}{wave.allied ? `  · ${factionName(faction)} · AI` : ""}</b>
      <small>{[...names].map(([name, count]) => `${translate(name)} ×${count}`).join(" · ")}</small>
      <small>{retreatHeading(from, tacticalToWorld(wave.units[0].position, location.field))}</small>
    </span><b>in {Math.ceil(wave.arrivalTick * BATTLE_TICK_MS / 1000)} s</b>
  </div>;
}

function encounterBriefing(match: NonNullable<RealmState["pending"]>, side: CombatLocation["playerSide"]): string {
  if (match.kind === "naval") return "Hold the advantage in the circle for 20 seconds or disable the enemy fleet.";
  if (match.mode === "sortie") return "Sortie. A garrison victory lifts the siege. Surviving defenders return to the city.";
  if (match.mode !== "assault") return "The side with combat-ready units holds the field.";
  const { siege, settlement } = match.battle;
  const attacking = side === "attacker";

  if (siege?.walls?.length) {
    if (attacking) return "Tap gates to strike, or select infantry and tap a wall to deploy a ladder. Nearby engineers double the speed. Hold the square for 10 seconds.";
    return siege.wallPositions.length
      ? "Select infantry and tap the wall. Infantry delay climbers, while archers gain range from elevation. Defend the citadel square."
      : "Defend the gates and hold the citadel square.";
  }
  if (siege?.entries.some(({ kind }) => kind === "ladder")) {
    return attacking ? "Choose gates or ladders. After the breach, hold the citadel square for 10 seconds."
      : "Infantry can man wall posts. Tap a post marker and defend the citadel square.";
  }
  if (settlement) {
    return attacking ? "Break the gates and hold the citadel area for 10 seconds." : "Defend the gates and citadel area.";
  }
  return "Gates separate the courtyard from the field. Once inside, hold the courtyard for 10 seconds.";
}

export function CampaignBattleDecision({ match, location, realm, notice, openBattle, send, retreatIndex, onRetreatIndex }: {
  match: NonNullable<RealmState["pending"]>;
  location: CombatLocation;
  realm: RealmState;
  notice: string;
  openBattle: (choice: "manual" | "auto") => void;
  send: (action: RealmAction) => boolean;
  retreatIndex: number;
  onRetreatIndex: (index: number) => void;
}) {
  if (match.kind === "land" && match.playerReliefSide) {
    return <Dialog title={"Help ally?"} blocked>
      <p><Crest id={battleFaction(location.playerSide, location)} /> {factionName(battleFaction(location.playerSide, location))} · {location.label}</p>
      <Forecast weather={match.battle.weather} naval={false} />
      <p>AI will command. Participating armies spend their remaining movement and may suffer losses.</p>
      {friendlyBattleWaves(match.battle, location).filter(({ faction }) => faction === realm.player).map((wave) =>
        <ReliefBriefingRow key={wave.armyId} wave={wave} location={location} from={match.point} />)}
      {notice && <p role="status">{notice}</p>}
      <div className="action-stack">
        <Button primary onClick={() => openBattle("auto")}>Send help <Icon name="flag" /></Button>
        <Button onClick={() => send({ type: "answer-battle", choice: "decline-relief" })}>Stay put</Button>
      </div>
    </Dialog>;
  }

  return <Dialog title={location.label} blocked>
    <p><Crest id={location.attacker} /> {factionName(location.attacker)} · <Crest id={location.defender} /> {factionName(location.defender)}</p>
    <Forecast weather={match.kind === "naval" ? match.spec.weather : match.battle.weather} naval={match.kind === "naval"} />
    <p>{encounterBriefing(match, location.playerSide)}</p>
    {match.kind === "land" && friendlyBattleWaves(match.battle, location).map((wave) =>
      <ReliefBriefingRow key={wave.armyId} wave={wave} location={location} from={match.point} />)}
    {notice && <p role="status">{notice}</p>}
    <div className="action-stack">
      <div className="realm-segments">
        <Button primary onClick={() => openBattle("manual")}>Manual battle <Icon name="sword" /></Button>
        <Button onClick={() => openBattle("auto")}>Auto-resolve</Button>
      </div>
      {match.kind === "land" && match.mode === "assault" && match.attackerFaction === realm.player && <div className="realm-segments">
        <Button onClick={() => send({ type: "reconsider-assault", choice: "siege" })}>
          {realm.armies.find(({ id }) => id === match.attackerId)?.siegeCityId ? "Continue siege" : "Begin siege"}
        </Button>
        <Button onClick={() => send({ type: "reconsider-assault", choice: "withdraw" })}>Retreat</Button>
      </div>}
      {match.reliefPortId && match.attackerFaction === realm.player && <Button
        onClick={() => send({ type: "answer-battle", choice: "retreat" })}>Retreat from port</Button>}
      {match.defenderFaction === realm.player && match.canRetreat.length > 1 && <label className="retreat-picker">
        Withdrawal direction
        <select value={retreatIndex} onChange={(event) => onRetreatIndex(Number(event.target.value))}>
          {match.canRetreat.map((point, index) => <option key={index} value={index}>{retreatHeading(match.defenderPosition, point)}{index === 0 ? " · default" : ""}</option>)}
        </select>
      </label>}
      {match.defenderFaction === realm.player && <Button disabled={!match.canRetreat.length}
        title={match.canRetreat.length ? "Withdraw 24 steps" : "Route closed or right already used"}
        onClick={() => send({ type: "answer-battle", choice: "retreat", target: match.canRetreat[retreatIndex] ?? match.canRetreat[0] })}>Withdraw</Button>}
      {match.defenderFaction === realm.player && !match.canRetreat.length && <small>Route closed or withdrawal right already used.</small>}
    </div>
  </Dialog>;
}
