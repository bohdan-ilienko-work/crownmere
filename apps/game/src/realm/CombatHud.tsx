import type { RefObject } from "react";
import { battleDurationTicks, BATTLE_CONSTRUCTIONS, BATTLE_ENGINEER_SUPPLIES, BATTLE_TICK_MS, navalBattleDurationTicks } from "@crownmere/simulation";
import type { BattleConfigurationOrder, BattleConstruction, BattleOrder, BattleUnit, NavalOrder, Point, SettlementPlan } from "@crownmere/simulation";
import { Icon } from "../icons";
import { translateContext } from "../locales/messages";
import type { BoardShootingRange } from "../view/shooting-ranges";
import { BattleReinforcements } from "./BattleReinforcements";
import { CombatWeather } from "./BattleWeather";
import { siegeDamageNotice, wallRepulseNotice, type SiegeSite } from "./battleSiege";
import type { CombatControls } from "./CombatView";
import { recentMoraleNotice, remainingTime, type Combat, type CombatLocation, type combatUnits } from "./combat-view-model";
import { landUnitRole } from "./landUnitRoles";
import { ManualSaveAction } from "./ManualSaveAction";
import { Button, Crest, Dialog, factionName } from "./ui";
import { unitExperienceLabel } from "./unitExperienceLabel";
import { UnitPortrait } from "./UnitPortrait";

const constructionTools = ["stakes", "earthwork"] as const;
const formationNames = { line: "Line", column: "Column", wedge: "Wedge" } as const;
const wedgeDescription = "A wedge deals 20% more damage on the first hit after charging across open ground. It turns more slowly and takes 15% more damage from arrows. A head-on charge against prepared spearmen gains no bonus.";

type UnitView = ReturnType<typeof combatUnits>[number];
type Construction = Extract<BattleOrder, { type: "build" }>["structure"];

interface CombatHudProps {
  combat: Combat;
  location: CombatLocation;
  controls: CombatControls;
  tutorialHint?: { text: string; dismiss(): void; disable(): void };
  trainingPractice?: boolean;
  onTraining?: () => void;
  saveManual?: () => Promise<boolean>;
  notice: string;
  reducedMotion: boolean;
  settlement?: SettlementPlan;
  selectedLandUnits: readonly BattleUnit[];
  selectedViews: readonly UnitView[];
  friendly: UnitView[];
  selected?: UnitView;
  selection: string[];
  shootingUnits: readonly (BoardShootingRange & { structures?: number })[];
  gateSites: Extract<SiegeSite, { kind: "gate" }>[];
  gateStrength: number | null;
  hasWallTargets: boolean;
  seekingWall: boolean;
  wallAssignment?: { unitId: string; text: string };
  engineer?: BattleUnit;
  buildTool?: Construction;
  buildOrder?: Extract<BattleOrder, { type: "build" }>;
  construction?: BattleConstruction;
  waitingToBuild: boolean;
  boxSelection: boolean;
  confirm: boolean;
  cardRail: RefObject<HTMLDivElement | null>;
  setBoxSelection(value: boolean): void;
  setBuildTool(value: Construction | undefined): void;
  setConfirm(value: boolean): void;
  focusRelief(point: Point, arrivedUnits?: readonly BattleUnit[]): void;
  choose(id: string): void;
  order(value: BattleOrder | NavalOrder, unitIds?: string[]): number;
  configure(value: BattleConfigurationOrder, ids?: string[]): void;
}

export function CombatHud({
  combat, location, controls, tutorialHint, trainingPractice, onTraining, saveManual, notice,
  reducedMotion, settlement, selectedLandUnits, selectedViews, friendly, selected, selection, shootingUnits,
  gateSites, gateStrength, hasWallTargets, seekingWall, wallAssignment, engineer, buildTool, buildOrder,
  construction, waitingToBuild, boxSelection, confirm, cardRail, setBoxSelection, setBuildTool, setConfirm,
  focusRelief, choose, order, configure,
}: CombatHudProps) {
  const landBattle = combat.kind === "land" ? combat.state : undefined;
  const water = combat.kind === "naval";
  const deploying = combat.stage === "deployment";
  const ownDefender = location.playerSide === "defender";
  const largeRoster = friendly.length > 10;
  const singleRange = shootingUnits.length === 1 ? shootingUnits[0] : undefined;
  const blindZone = shootingUnits.some(({ minimum }) => minimum > 0);
  const gatesBreached = gateSites.filter(({ strength }) => !strength).length;
  const objectiveName = settlement ? "Citadel" : "Courtyard";
  const supplies = engineer?.supplies ?? BATTLE_ENGINEER_SUPPLIES;
  const wedgeUnits = selectedViews.filter((unit) => unit.canUseWedge);
  const formations = wedgeUnits.length ? ["line", "column", "wedge"] as const : ["line", "column"] as const;
  const formationsToCompare = wedgeUnits.length ? wedgeUnits : selectedViews;
  const currentFormationIndex = formations.findIndex((formation) => formationsToCompare.every((unit) => unit.formation === formation));
  const nextFormation = formations[currentFormationIndex < 0 ? 1 : (currentFormationIndex + 1) % formations.length];
  const wedgeSelected = wedgeUnits.some((unit) => unit.formation === "wedge");
  const nextPace = selectedViews.every((unit) => unit.pace === "run") ? "walk" : "run";
  const infantry = selectedViews.filter(({ canChangeSpacing }) => canChangeSpacing);
  const nextSpacing = infantry.every((unit) => unit.spacing === "loose") ? "close" : "loose";
  const horsemen = selectedViews.filter(({ hasMount }) => hasMount);
  const mountOrder = horsemen.some(({ cavalry }) => cavalry) ? "dismount" : "remount";
  const mountIds = horsemen.filter((unit) => mountOrder === "remount" ? unit.canRemount : unit.cavalry && !unit.wall?.climbing && !unit.wall?.wallStationId)
    .map(({ id }) => id);
  const fatigue = selectedLandUnits.length
    ? Math.round(selectedLandUnits.reduce((total, unit) => total + (unit.fatigue ?? 0), 0) / selectedLandUnits.length) : 0;
  function pageRoster(direction: -1 | 1) {
    const rail = cardRail.current;
    if (rail) rail.scrollBy({ left: direction * rail.clientWidth * .85, behavior: reducedMotion ? "instant" : "smooth" });
  }
  const constructionPhase = construction ? "building" : !buildOrder ? undefined : waitingToBuild ? "queued" : "traveling";
  const duration = combat.kind === "naval" ? navalBattleDurationTicks(combat.state.spec) : battleDurationTicks(combat.state.spec);
  const stage = combat.auto ? "Auto-resolve" : deploying ? "Deployment" : controls.playing ? "Battle" : "Pause";
  const moraleNotice = recentMoraleNotice(combat, friendly);
  const ladder = landBattle?.ladders?.find((work) => work.progress < work.required && selection.includes(work.builderId));
  const ascent = selectedLandUnits.find((unit) => unit.wallTraversal?.direction === "assault")?.wallTraversal;
  const resisting = ownDefender && landBattle?.units.some(({ wallTraversal }) => wallTraversal?.contestedBy && selection.includes(wallTraversal.contestedBy));
  const repulsed = landBattle && wallRepulseNotice(landBattle, location.playerSide);
  const wallNotice = ascent?.repelled ? "We were pushed off the wall."
    : ascent?.contestedBy || resisting ? "Fighting on the wall." : repulsed;
  const ladderNotice = ladder ? `Ladder deployment · ${Math.floor(100 * ladder.progress / ladder.required)}%`
    : ascent && !wallNotice ? "Climb the wall" : undefined;
  const assignmentNotice = wallAssignment && selection.includes(wallAssignment.unitId) ? wallAssignment.text : undefined;
  const breachNotice = landBattle && siegeDamageNotice(landBattle);
  const tacticalNotice = wallNotice ?? breachNotice ?? ladderNotice ?? (notice || assignmentNotice);
  const modeName = water ? "Naval battle" : gateStrength !== null ? "Assault" : "Field battle";
  const courtTicks = combat.kind === "land" ? combat.state.courtyardTicks : 0;

  return <>
    {tutorialHint && <aside className="realm-hint realm-battle-hint">
      <b>Training</b><p>{tutorialHint.text}</p>
      <Button onClick={tutorialHint.dismiss}>Got It</Button><Button onClick={tutorialHint.disable}>Hide Tips</Button>
    </aside>}
    <div className="combat-top">
      <div className="combat-objective">
        <b>{location.label}</b><span>{modeName} · {stage}</span>
      </div>
      <CombatWeather weather={combat.state.spec.weather} naval={water} />
      {water ? <div className="combat-objective"><b>Circle {(Math.max(combat.state.holdTicks.attacker, combat.state.holdTicks.defender) / 20).toFixed(1)} / 20 s</b>
        <span>Weight {combat.state.weight.attacker} : {combat.state.weight.defender}</span>
        {!controls.playing && !deploying && <span>Exchange in {((20 - combat.state.tick % 20) / 20).toFixed(1)} s</span>}</div>
        : gateSites.length ? <div className="combat-objective siege-overview" role="group" aria-label={"Fortification status"}>
          <b>Gates breached {gatesBreached}/{gateSites.length}</b>
          <span className="siege-overview-track" aria-hidden="true">{gateSites.map((gate) => <progress key={gate.id}
            data-breached={!gate.strength || undefined} value={gate.strength} max={gate.capacity} />)}</span>
          {courtTicks > 0 && <span>{objectiveName} {Math.floor(courtTicks / 20)}/10 s</span>}
        </div>
        : gateStrength !== null && <div className="combat-objective"><b>{gateStrength > 0 ? `Gate ${gateStrength}/100` : `${objectiveName} ${Math.floor(courtTicks / 20)}/10 s`}</b>
          <progress aria-label={gateStrength > 0 ? "Gate strength" : settlement ? "Citadel control" : "Courtyard control"}
            value={gateStrength || courtTicks / 2} max={100} /></div>}
      {landBattle && <BattleReinforcements state={landBattle} location={location} onFocus={focusRelief} />}
      <div className="combat-tools">
        {trainingPractice && onTraining && !combat.auto && <Button aria-label={"Training"} title={"Training"} onClick={() => {
          if (controls.playing) controls.pause();
          onTraining();
        }}><Icon name="book" /></Button>}
        <span className="battle-clock-digits">{remainingTime(duration - combat.state.tick)}</span>
        {deploying ? <Button primary aria-label={"Start battle"} onClick={() => {
          setBoxSelection(false);
          controls.start();
        }}><Icon name="play" /><span>Start</span></Button> : <>
          {!combat.auto && <Button aria-label={"Battle speed"} onClick={controls.tempo}>{controls.speed}×</Button>}
          <Button primary onClick={controls.pause} aria-label={controls.playing ? "Pause" : "Continue"}>
            <Icon name={controls.playing ? "pause" : "play"} /><span>{controls.playing ? "Pause" : "Next"}</span>
          </Button>
        </>}
        {!combat.auto && <Button aria-label={"Battle menu"} onClick={() => {
          if (controls.playing) controls.pause();
          setConfirm(true);
        }}><Icon name="menu" /></Button>}
      </div>
    </div>
    {!combat.auto && <div className="combat-touch">
      {boxSelection ? <span className="combat-message" role="status">Draw a box around troops on the map.</span>
        : tacticalNotice && <span className="combat-message" role={ladderNotice && !wallNotice ? undefined : "status"}>
        {tacticalNotice}
      </span>}
      {moraleNotice && <span className="combat-message combat-morale-message" role="status">{moraleNotice}</span>}
      {!boxSelection && !tacticalNotice && !moraleNotice && seekingWall && !buildTool
        && <span className="combat-message">Tap a wall or marker to man the position.</span>}
      {!boxSelection && !tacticalNotice && !moraleNotice && !seekingWall && selected?.cover && <span className="combat-message">{selected.cavalry ? "Cavalry is slower and weaker in forests."
        : selected.cover === "ambush" ? "Ambush ready" : "Hold a unit in the forest to prepare an ambush."}</span>}
      {deploying && selected && !boxSelection && !tacticalNotice && !moraleNotice && !seekingWall && !selected.cover
        && <span className="combat-message">Tap your deployment zone to place troops.</span>}
      <div className="combat-order-rail">
        <div className="orders combat-orders" role="group" aria-label={"Orders"}>
          {!deploying && <button type="button" disabled={!selected} onClick={() => {
            setBoxSelection(false);
            setBuildTool(undefined);
            order({ type: "hold" });
          }}><span className="combat-stop-mark" aria-hidden="true" />Stop</button>}
          <button type="button" aria-pressed={boxSelection} className={boxSelection ? "active" : ""}
            aria-label={water ? "Box-select ships" : "Box-select units"} onClick={() => {
              setBoxSelection(!boxSelection);
              setBuildTool(undefined);
              controls.message("");
            }}><span className="combat-box-mark" aria-hidden="true" />{translateContext("battle.box-select")}</button>
          {!water && selected && <>
            <button type="button" className="combat-formation-command" title={nextFormation === "wedge" ? wedgeDescription : undefined}
              onClick={() => configure({ type: "formation", formation: nextFormation }, nextFormation === "wedge" ? wedgeUnits.map(({ id }) => id) : selection)}>
              <span className="combat-formation-mark" data-formation={nextFormation} aria-hidden="true" />
              {formationNames[nextFormation]}
            </button>
            <button type="button" className="combat-pace-command" onClick={() => configure({ type: "pace", pace: nextPace })}>
              <Icon name="boot" />{nextPace === "walk" ? "Walk" : "Run"}
            </button>
            {!!infantry.length && <button type="button" className="combat-spacing-command"
              onClick={() => configure({ type: "spacing", spacing: nextSpacing }, infantry.map(({ id }) => id))}>
              <span className="combat-spacing-mark" data-spacing={nextSpacing} aria-hidden="true" />
              {nextSpacing === "loose" ? "Open order" : "Close ranks"}
            </button>}
            {!!horsemen.length && <button type="button" className="combat-mount-command" disabled={!mountIds.length}
              title={mountOrder === "remount" ? horsemen.some(({ availableMounts }) => availableMounts)
                ? "Remount near the unit's mounts when clear of melee" : "The unit has no riderless mounts." : undefined}
              onClick={() => configure({ type: mountOrder }, mountIds)}>
              <Icon name="cavalry" />{mountOrder === "dismount" ? "Dismount" : "Mount up"}
            </button>}
          </>}
          {engineer && <div className="combat-engineering" role="group" aria-label={"Fortifications"}>
            <div className="combat-construction-state" data-construction-stage={constructionPhase}>
              <strong>Materials {supplies}</strong>
              {construction && <span>{`Building · ${BATTLE_CONSTRUCTIONS[construction.kind].name} · ${Math.max(0, Math.ceil((construction.completeTick - combat.state.tick) * BATTLE_TICK_MS / 1000))} s`}</span>}
              {constructionPhase === "traveling" && buildOrder && <span>{`Engineers en route · ${BATTLE_CONSTRUCTIONS[buildOrder.structure].name}`}</span>}
              {constructionPhase === "queued" && <span>Build order</span>}
            </div>
            {constructionTools.map((kind) => <button type="button" key={kind} aria-pressed={buildTool === kind}
              className={buildTool === kind ? "active" : ""}
              disabled={!!constructionPhase || supplies < BATTLE_CONSTRUCTIONS[kind].cost}
              onClick={() => {
                const next = buildTool === kind ? undefined : kind;
                setBuildTool(next);
                setBoxSelection(false);
                controls.message(next ? "Tap a spot on the battlefield. The engineers will go there and build the fortification." : "");
              }}><Icon name={kind} />{BATTLE_CONSTRUCTIONS[kind].name}</button>)}
          </div>}
        </div>
      </div>
      <div className="combat-roster-rail" data-large={largeRoster || undefined}>
        {largeRoster && <Button className="combat-roster-page" aria-label={"Previous units"} onClick={() => pageRoster(-1)}><Icon name="arrow" /></Button>}
        <div ref={cardRail} className="unit-cards combat-cards" aria-label={water ? "Your ships" : "Your units"}>
        {friendly.map((unit) => {
          const figures = unit.figures && unit.figures >= 20 ? Math.ceil(unit.figures * unit.strength / 100) : undefined;
          const selectedCard = selection.includes(unit.id);
          const daggers = selectedCard && unit.closeCombat;
          const experience = unit.battles === undefined ? undefined : unitExperienceLabel(unit.battles);
          const mountStatus = unit.onFoot ? `Mounted ${unit.riders} · On foot ${unit.onFoot}` : undefined;
          return <button key={unit.id} data-unit-id={unit.id} className={`unit-card combat-card-portrait${selectedCard ? " active" : ""}${unit.routed ? " unit-rout" : ""}${unit.commander ? " unit-commander" : ""}`}
            aria-pressed={selectedCard} disabled={!unit.canAct} onClick={() => choose(unit.id)}
            aria-label={`${unit.label}${unit.commander ? ` · ${unit.commander}` : ""} · ${unit.strength}${figures === undefined ? "" : ` · ${figures} of ${unit.figures} fighters`}${unit.morale === undefined ? ` · weight ${unit.shipWeight} · ${unit.shipTask}` : ` · morale ${unit.morale}`}${unit.fatigue ? ` · fatigue ${Math.round(unit.fatigue)}%` : ""}${mountStatus ? ` · ${mountStatus}` : ""}${unit.routed ? " · Running" : ""}${daggers ? " · Daggers" : ""}${experience ? ` · ${experience.detail}` : ""}`}
            title={mountStatus ?? (daggers ? "Daggers in melee" : experience?.detail ?? (unit.shipTask ? `${unit.shipTask} · weight ${unit.shipWeight}` : unit.commander ?? landUnitRole(unit.type)?.detail))}>
            <UnitPortrait kind={unit.type} faction={unit.faction} commander={unit.commander} />
            {daggers && <span className="combat-card-daggers" aria-hidden="true"><Icon name="sword" /></span>}
            {figures !== undefined && <span className="combat-card-figures" aria-hidden="true">{figures}</span>}
            <span className="combat-card-readout"><b>{unit.routed ? "Routing" : unit.commander ? "Guard" : landUnitRole(unit.type)?.short ?? unit.label}</b>
              <progress aria-label={"Strength"} max={100} value={unit.strength} />
              {unit.morale !== undefined && <progress aria-label={"Morale"} className="morale" max={100} value={unit.morale} />}
            </span>
          </button>;
        })}
        </div>
        {largeRoster && <Button className="combat-roster-page" aria-label={"Next units"} onClick={() => pageRoster(1)}><Icon name="arrow" /></Button>}
      </div>
      {(selection.length > 1 || fatigue > 0 || shootingUnits.length > 0 || !!selected?.onFoot || wedgeSelected) && <div className="combat-selection-readout">
        {selection.length > 1 && <span className="combat-selection" role="status">Selected: {selection.length}</span>}
        {fatigue > 0 && <span className="combat-selection combat-fatigue">Fatigue {fatigue}%</span>}
        {!!selected?.onFoot && <span className="combat-selection">{`Mounted ${selected.riders} · On foot ${selected.onFoot}`}</span>}
        {wedgeSelected && <span className="combat-selection" title={wedgeDescription}>Wedge formation</span>}
        {shootingUnits.length > 0 && <span className="combat-selection combat-range" data-range-line="solid"
          title={"The boundary accounts for elevation and weather. Obstacles can block shots."}>
          {singleRange ? `Range on level ground ${Math.round(singleRange.maximum * 10) / 10}` : "Firing range"}
        </span>}
        {singleRange?.structures && (gateSites.length > 0 || hasWallTargets || gateStrength !== null)
          && <span className="combat-selection combat-range">{`Against fortifications ${Math.round(singleRange.structures * 10) / 10}`}</span>}
        {blindZone && <span className="combat-selection combat-range" data-range-line="dashed">
          {singleRange ? `Blind zone under ${singleRange.minimum}` : "Blind zone"}
        </span>}
      </div>}
    </div>}
    {confirm && <Dialog title={"Pause"} onClose={() => setConfirm(false)}>
      <p><Crest id={location.attacker} /> {factionName(location.attacker)} <span> — </span> <Crest id={location.defender} /> {factionName(location.defender)}</p>
      {saveManual && notice && <p role="status">{notice}</p>}
      <div className="action-stack">
        <Button primary onClick={() => setConfirm(false)}>Stay on the battlefield</Button>
        {saveManual && <ManualSaveAction save={saveManual} />}
        {onTraining && <Button onClick={() => { setConfirm(false); onTraining(); }}>Training</Button>}
        <Button onClick={controls.leave}>{saveManual ? "Save battle and exit to menu" : trainingPractice ? "Back to lessons" : "Main menu"}</Button>
        <Button onClick={() => { setConfirm(false); controls.withdraw(); }}>Yield the field and retreat</Button>
      </div>
    </Dialog>}
  </>;
}
