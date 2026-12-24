import {
  atlas, bridgePoint, BATTLE_TICK_MS, deployBattleUnit, endTurn, homeCity, issueBattleOrder, LAND_UNITS,
  march, planMarch, recruit, recruitOptions, recruitProblem, terrainFor, tacticalToWorld, turnIncome,
  willowFord, willowTown, worldToTactical, WILLOW_TOWN,
} from "@crownmere/simulation";
import type { BattleOrder, BattleUnit, EncounterReport, Point, Province } from "@crownmere/simulation";
import { useState } from "react";
import type { MouseEvent, ReactNode } from "react";
import { Icon, unitIcon } from "./icons";
import { useGame } from "./useGame";
import { Board } from "./view/Board";

const factionColor = "#BEE477";
const opponentColor = "#F2A46B";
const neutralColor = "#DFC895";
const mapCenter: Point = [398, 110];
const cityKinds = { capital: "Capital port", settlement: "Free settlement", marketTown: "Neutral market town", hamlet: "Hamlet" };
const cause: Record<EncounterReport["reason"], string> = {
  "attacker-routed": "Attackers are no longer combat-ready",
  "defender-routed": "Defenders are no longer combat-ready",
  courtyard: "The courtyard was held for 10 consecutive seconds",
  timeout: "Battle time expired",
  withdrawal: "Gulka ordered a retreat.",
};

const number = new Intl.NumberFormat("en", { maximumFractionDigits: 1 });
const fmt = (value: number) => number.format(value);
function clock(ticks: number) {
  const seconds = Math.max(0, Math.ceil(ticks * BATTLE_TICK_MS / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
function unitName(kind: keyof typeof LAND_UNITS, index: number, kinds: readonly string[]) {
  if (kind === "L") return kinds.filter((other) => other === "L").length > 1
    ? `Swordsmen ${kinds.slice(0, index + 1).filter((other) => other === "L").length}` : "Swordsmen";
  return LAND_UNITS[kind].name;
}

function Action({ children, onClick, emphasis = false, disabled = false, title }: {
  children: ReactNode; onClick: () => void; emphasis?: boolean; disabled?: boolean; title?: string;
}) {
  return <button type="button" className={emphasis ? "action primary" : "action"} onClick={onClick} disabled={disabled} title={title}>{children}</button>;
}

function SummaryModal({ title, children, onClose }: { title: string; children: ReactNode; onClose?: () => void }) {
  return <section className="dialog-card" role="dialog" aria-modal="true" aria-label={title} aria-labelledby="dialog-title">
    {onClose && <button className="icon-button dialog-close" title={"Close"} aria-label={"Close"} onClick={onClose}><Icon name="close" /></button>}
    <h2 id="dialog-title">{title}</h2>
    {children}
  </section>;
}

type Command = "move" | "attack" | "deploy";
type Overlay = "journal" | "treasury" | "menu" | "restart" | "turn" | "withdraw" | null;

export function App() {
  const game = useGame();
  const { campaign, battle } = game;
  const encounter = campaign.encounter;
  const report = campaign.report;
  const [pickedCity, setPickedCity] = useState<Province | null>(null);
  const [target, setTarget] = useState<{ point: Point; label: string } | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [grouping, setGrouping] = useState(false);
  const [command, setCommand] = useState<Command | null>(null);
  const [notice, setNotice] = useState("");
  const [overlay, setOverlay] = useState<Overlay>(null);
  const [overview, setOverview] = useState(false);
  const [cameraKey, setCameraKey] = useState(0);
  const plan = target && !encounter && !report ? planMarch(campaign, target.point) : null;
  const townCaptured = campaign.cities.includes(WILLOW_TOWN);
  const missionComplete = townCaptured && campaign.bridgeHeld;
  const kindLabel = encounter?.type === "assault" ? "Assault" : "Field battle";
  const battleTitle = encounter?.type === "assault" ? "Willow Ford" : "Willow Bridge";
  const attackerUnits = battle?.units.filter(({ side }) => side === "attacker") ?? [];
  const activeSelection = selected.length ? selected : attackerUnits.filter(({ strength, morale }) => strength > 0 && morale > 0).slice(0, 1).map(({ id }) => id);
  const chosenUnit = attackerUnits.find(({ id }) => activeSelection.includes(id));
  const mapMode = Boolean(encounter) ? "battle" : "campaign";
  const field = encounter?.field;
  const bounds = field ? {
    minX: field.origin[0], minY: field.origin[1],
    maxX: field.origin[0] + field.size[0], maxY: field.origin[1] + field.size[1],
  } : undefined;
  const canInteract = game.ready && !overlay && !report;

  function selectMarch(point: Point, label: string) {
    if (!game.ready || encounter || report) return;
    if (!campaign.units.length) {
      setNotice("Raise a new army in your town.");
      return;
    }
    if (campaign.movement <= 0) {
      setNotice("Gulka regains movement points next round.");
      return;
    }
    if (!planMarch(campaign, point)) {
      setNotice("No route to this destination.");
      return;
    }
    setPickedCity(null);
    setTarget({ point, label });
    setNotice("");
  }

  function confirmMarch() {
    if (!plan || !target || plan.route.cost <= 0) return;
    game.campaignChange(march(campaign, target.point));
    setTarget(null);
    setNotice("");
  }

  function selectUnit(id: string) {
    setSelected((previous) => {
      if (!grouping) return [id];
      const current = previous.length ? previous : activeSelection;
      return current.includes(id) ? current.filter((value) => value !== id) : [...current, id];
    });
    setNotice("");
  }

  function order(value: BattleOrder) {
    if (!encounter || !battle || !activeSelection.length) return;
    const terrain = terrainFor(encounter);
    const accepted = game.battleChange((state) => {
      let count = 0;
      for (const id of activeSelection) count += Number(issueBattleOrder(state, id, value, terrain));
      return count > 0;
    });
    if (accepted) setCommand(null);
    setNotice(accepted ? "Order accepted." : "Cannot issue this order. Check the unit's status and route.");
  }

  function selectBoard({ point, markerId }: { point: Point; markerId?: string }) {
    if (!canInteract || game.automated) return;
    if (encounter) {
      if (!battle) return;
      const unit = battle.units.find(({ id }) => id === markerId);
      const destination = worldToTactical(point, encounter.field);
      if (game.phase === "deployment" && command === "deploy" && chosenUnit) {
        const success = game.battleChange((state) => deployBattleUnit(state, chosenUnit.id, destination, terrainFor(encounter)));
        setNotice(success ? "Unit deployed." : "Choose an open spot in your deployment zone.");
        if (success) setCommand(null);
      } else if (command === "attack" && markerId === "assault-gate") {
        order({ type: "gate" });
      } else if (command === "attack" && unit?.side === "defender") {
        order({ type: "attack", targetId: unit.id });
      } else if (command === "move") {
        order({ type: "move", to: destination });
      } else if (unit?.side === "attacker") {
        selectUnit(unit.id);
      } else if (command === "attack") {
        setNotice("Tap an enemy unit or the gate marker.");
      }
      return;
    }
    if (markerId === "army") {
      setPickedCity(null);
      setTarget(null);
      setNotice("");
      return;
    }
    if (markerId === "bridge") {
      selectMarch(bridgePoint, "Willow Bridge");
      return;
    }
    if (markerId === "ford") {
      selectMarch(willowFord, "Ford");
      return;
    }
    const city = atlas.provinces.find(({ id }) => id === markerId);
    if (city) {
      setPickedCity(city);
      setTarget(null);
      setNotice("");
      return;
    }
    selectMarch(point, "Map location");
  }

  function afterTurn() {
    game.campaignChange(endTurn(campaign));
    setOverlay(null);
    setTarget(null);
    setNotice("");
  }

  function toggleAtlas() {
    setOverview(!overview);
    setCameraKey(cameraKey + 1);
  }

  function closeReport() {
    game.campaignChange({ ...campaign, report: null });
    setCommand(null);
    setSelected([]);
    setGrouping(false);
    setNotice("");
    setOverview(false);
    setCameraKey(cameraKey + 1);
  }

  function showTreasury(event: MouseEvent<HTMLButtonElement>) {
    if (!encounter && !report) setOverlay("treasury");
    else event.currentTarget.blur();
  }

  const townMarkers = atlas.provinces.map((city) => ({
    id: city.id, point: city.gate, label: city.name,
    color: campaign.cities.includes(city.id) ? factionColor : neutralColor, kind: "city" as const,
    selected: city.id === pickedCity?.id,
  }));
  const campaignMarkers = [
    ...townMarkers,
    { id: "bridge", point: bridgePoint, label: "Willow Bridge", color: "#FFE39B", kind: "landmark" as const, selected: target?.label === "Willow Bridge" },
    { id: "ford", point: willowFord, label: "Ford", color: "#ADCFC3", kind: "landmark" as const },
    ...(campaign.units.length ? [{
      id: "army", point: campaign.position, label: "Gulka", color: factionColor, kind: "army" as const, selected: !pickedCity,
    }] : []),
  ];
  const battleMarkers = encounter ? [
    ...townMarkers.filter(({ id }) => id !== (encounter.type === "assault" ? WILLOW_TOWN : "")),
    { id: "bridge", point: bridgePoint, label: "Willow Bridge", color: "#FFE39B", kind: "landmark" as const },
    ...(encounter.type === "assault" ? [{
      id: "assault-gate", point: encounter.place, label: "Gate",
      color: neutralColor, kind: "gate" as const, strength: battle?.gateStrength ?? campaign.willowGate,
    }] : []),
    ...(battle?.units ?? encounter.spec.units).filter(({ strength }) => strength > 0).map((unit) => ({
      id: unit.id, point: tacticalToWorld(unit.position, encounter.field),
      color: unit.side === "attacker" ? factionColor : opponentColor, kind: "unit" as const,
      side: unit.side === "attacker" ? "friendly" as const : "enemy" as const,
      heading: unit.facing ? Math.atan2(unit.facing[0], -unit.facing[1]) : undefined,
      selected: activeSelection.includes(unit.id), strength: unit.strength, unitType: unit.kind,
      moving: "destination" in unit && Boolean(unit.destination),
    })),
  ] : [];
  const pending = chosenUnit && battle?.pending.find(({ unitId }) => unitId === chosenUnit.id);
  const orderedPath = pending?.path ?? chosenUnit?.path;
  const battleRoute = encounter && chosenUnit && orderedPath?.length
    ? [chosenUnit.position, ...orderedPath].map((point) => tacticalToWorld(point, encounter.field))
    : undefined;

  return <div className="shell">
    <header className="topbar">
      <div className="brand"><div className="brand-icon"><Icon name="brand" /></div><div><strong>Crownmere</strong><small>FIRST MARCH</small></div></div>
      <dl className="hud">
        <div className="round-hud"><dt>Faction</dt><dd><Icon name="flag" /> Toads <span className="hud-divider" /> Round {campaign.round}</dd></div>
        <div><dt>Treasury</dt><dd><button className="stat gold" onClick={showTreasury} aria-label={`Treasury: ${campaign.gold} gold`}><Icon name="coin" /> {campaign.gold}</button></dd></div>
        <div><dt>Reserves</dt><dd className="reserves stat"><Icon name="reserves" /> {campaign.reserves}</dd></div>
        <div className="domain-hud"><dt>Territories</dt><dd><Icon name="city" /> {campaign.cities.length} <span>cities</span></dd></div>
      </dl>
      <button className="icon-button top-menu" aria-label={"Menu"} title={"Menu"} onClick={() => { if (game.playing) game.togglePlaying(); setOverlay("menu"); }}><Icon name="menu" /></button>
    </header>

    <main className={`theater ${encounter ? "theater-battle" : ""}`}>
      <aside className="sidebar">
        <div className="side-heading">
          <div className="eyebrow"><span />{encounter ? kindLabel : "North Shore"}</div>
          <h1>{encounter ? battleTitle : pickedCity?.name ?? "Willow Bridge"}</h1>
          <p>{encounter
            ? encounter.type === "assault" ? "Breach the gate and take the courtyard." : "Drive the Carp patrol from the crossing."
            : pickedCity ? (pickedCity.id === WILLOW_TOWN && townCaptured ? "Toad market town" : cityKinds[pickedCity.type])
              : "Lead Gulka's army across the river and capture Willow Ford."}</p>
        </div>

        {!encounter && !pickedCity && <div className="side-body">
          <div className="mission-steps">
            <div className={campaign.bridgeHeld ? "done" : "current"}><Icon name={campaign.bridgeHeld ? "check" : "bridge"} /><span><b>Cross Willow Bridge</b><small>Road from Silt Court</small></span></div>
            <div className={townCaptured ? "done" : campaign.bridgeHeld ? "current" : ""}><Icon name={townCaptured ? "check" : "city"} /><span><b>Capture Willow Ford</b><small>Market town on the far bank</small></span></div>
          </div>
          {!!campaign.units.length && <div className="army-card">
            <div className="commander-mark"><Icon name="flag" /></div>
            <div><strong>Gulka</strong><small>Commander · {campaign.units.length} units</small></div>
            <div className="army-movement"><b>{fmt(campaign.movement)}</b><small>MP</small></div>
          </div>}
          {!!campaign.units.length && <div className="army-strip" aria-label={"Gulka's army"}>
            {campaign.units.map(({ id, kind, strength }) => <span key={id} title={`${LAND_UNITS[kind].name} · ${strength}/100`}><Icon name={unitIcon(kind)} /><i style={{ width: `${strength}%` }} /></span>)}
          </div>}
        </div>}

        {!encounter && pickedCity && <div className="side-body city-details">
          <div className="army-card"><div className="commander-mark"><Icon name="city" /></div><div><strong>{campaign.cities.includes(pickedCity.id) ? "Toads" : "Neutral city"}</strong><small>{pickedCity.id === WILLOW_TOWN ? `Gate · ${campaign.willowGate}/100` : cityKinds[pickedCity.type]}</small></div></div>
          {campaign.cities.includes(pickedCity.id) && <div className="recruits">
            <span className="eyebrow">Recruitment</span>
            {(["L", "P"] as const).map((kind) => {
              const price = recruitOptions[kind];
              const problem = recruitProblem(campaign, pickedCity.id, kind);
              return <div key={kind} className="recruit-line">
                <Action title={problem ?? `Recruit ${price.name}`} disabled={Boolean(problem)} onClick={() => game.campaignChange(recruit(campaign, pickedCity.id, kind))}><Icon name={unitIcon(kind)} /><span>{price.name}<small>{price.gold} gold · {price.reserves} res.</small></span></Action>
                {problem && <small className="recruit-problem">{problem}</small>}
              </div>;
            })}
          </div>}
        </div>}

        {encounter && <div className="side-body battle-details">
          <div className="versus">
            <div><span className="side-dot friendly" /><span><b>Gulka's army</b><small>{encounter.spec.units.filter(({ side }) => side === "attacker").length} units</small></span></div>
            <div><span className="side-dot enemy" /><span><b>{encounter.type === "bridge" ? "Carp patrol" : "Market town garrison"}</b><small>{encounter.spec.units.filter(({ side }) => side === "defender").length} units</small></span></div>
          </div>
          {battle && <div className="battle-clock"><span>{game.automated ? "Auto-resolve" : game.phase === "deployment" ? "Deployment" : game.playing ? "In battle" : "Pause"}</span><strong>{clock((encounter.type === "assault" ? 4800 : 3600) - battle.tick)}</strong></div>}
          {encounter.type === "assault" && <div className="gate-meter">
            <div><Icon name="gate" />{(battle?.gateStrength ?? campaign.willowGate) > 0 ? "Gate strength" : "Courtyard control"}<b>{(battle?.gateStrength ?? campaign.willowGate) > 0 ? `${battle?.gateStrength ?? campaign.willowGate}/100` : `${fmt((battle?.courtyardTicks ?? 0) / 20)}/10 s`}</b></div>
            <progress max={100} value={(battle?.gateStrength ?? campaign.willowGate) || (battle?.courtyardTicks ?? 0) / 2} />
          </div>}
          {game.phase === "deployment" && <p className="side-tip">Select a unit and tap an open spot on your side.</p>}
        </div>}

        <div className="side-actions">
          {plan && <div className="route-card">
            <span>{target?.label}</span>
            <strong>{fmt(plan.route.cost)} MP{plan.encounter ? " +10 for the encounter" : ""}</strong>
            <small>{plan.explanation ?? `${fmt(plan.movement)} MP remaining after the march`}</small>
          </div>}
          {notice && <p className="notice" role="status">{notice}</p>}
          <div className="action-stack">
            {!encounter && (plan ? <>
              <Action emphasis disabled={plan.route.cost <= 0} onClick={confirmMarch}>Confirm route <Icon name="arrow" /></Action>
              <Action onClick={() => { setTarget(null); setNotice(""); }}>Cancel route</Action>
            </> : pickedCity ? <>
              {!!campaign.units.length && <Action emphasis onClick={() => selectMarch(pickedCity.gate, pickedCity.name)}>Plot route <Icon name="arrow" /></Action>}
              <Action onClick={() => { setPickedCity(null); setNotice(""); }}>Back to Gulka's army</Action>
            </> : <>
              {!missionComplete && <Action emphasis disabled={!game.ready} onClick={() => {
                if (!campaign.units.length) { setPickedCity(homeCity); setNotice(""); return; }
                if (campaign.bridgeHeld && !townCaptured) selectMarch(willowTown.gate, willowTown.name);
                else selectMarch(bridgePoint, "Willow Bridge");
              }}>{!campaign.units.length ? "Raise an army" : campaign.bridgeHeld ? "Route to Willow Ford" : "Route to the bridge"} <Icon name="arrow" /></Action>}
              <Action disabled={!game.ready} onClick={() => campaign.units.length && campaign.movement > 0 ? setOverlay("turn") : afterTurn()}>End turn</Action>
            </>)}
            {encounter && !battle && <>
              <Action emphasis onClick={() => { game.openBattle(); setNotice(""); }}>Manual battle <Icon name="sword" /></Action>
              <Action onClick={() => { game.openBattle(true); setNotice(""); }}>Auto-resolve <Icon name="arrow" /></Action>
            </>}
            {battle && game.phase === "deployment" && <Action emphasis onClick={() => { setCommand(null); setNotice(""); game.beginBattle(); }}>Start battle <Icon name="play" /></Action>}
            {battle && game.phase === "active" && <Action emphasis onClick={game.togglePlaying}><Icon name={game.playing ? "pause" : "play"} /> {game.playing ? "Pause" : "Continue"}</Action>}
          </div>
        </div>
      </aside>

      <section className={`stage ${battle && !game.automated ? "with-tactical-panel" : ""}`} aria-label={encounter ? "Battlefield" : "Crownmere map"}>
        <div className="map-surface">
          <Board mode={mapMode} center={encounter?.place ?? (overview ? [360, 270] : mapCenter)} bounds={bounds}
            markers={encounter ? battleMarkers : campaignMarkers} route={encounter ? battleRoute : plan?.route.points}
            cameraKey={cameraKey} overview={!encounter && overview} showZoomControls paused={!game.playing} onSelect={selectBoard} />
        </div>
        <div className="map-toolbar">
          <div className="map-tag"><Icon name={encounter ? "sword" : "map"} /> {encounter ? kindLabel : overview ? "Crownmere Atlas" : "Willow Bridge Valley"}</div>
          {!encounter && <button className="map-button" onClick={toggleAtlas}><Icon name={overview ? "crosshair" : "map"} /> {overview ? "Back to the crossing" : "Full atlas"}</button>}
          {battle && !game.automated && game.phase === "active" && <button className="map-button speed" aria-label={"Battle speed"} onClick={() => game.setSpeed(game.speed === 1 ? 2 : 1)}>{game.speed}×</button>}
        </div>
        {!encounter && <div className="map-legend"><span><i className="legend-owned" />Toads</span><span><i className="legend-neutral" />Neutral cities</span></div>}
        {battle && !game.automated && <div className="tactical-panel">
          <div className="orders" aria-label={"Orders"}>
            {game.phase === "deployment" ? <button className={command === "deploy" ? "active" : ""} onClick={() => { setCommand("deploy"); setNotice("Tap a spot in your deployment zone."); }}><Icon name="crosshair" /> Deploy</button> : <>
              <button className={command === "move" ? "active" : ""} onClick={() => { setCommand("move"); setNotice("Tap where you want the unit to move."); }}><Icon name="boot" /> Move</button>
              <button className={command === "attack" ? "active" : ""} onClick={() => { setCommand("attack"); setNotice("Choose an enemy unit or the gate."); }}><Icon name="sword" /> Attack</button>
              <button onClick={() => order({ type: "hold" })}><Icon name="guard" /> Hold position</button>
              <button onClick={() => order({ type: "back" })}><Icon name="back" /> Back</button>
            </>}
            <button aria-pressed={grouping} className={grouping ? "active" : ""} onClick={() => setGrouping(!grouping)}>Group</button>
          </div>
          <div className="unit-cards">{attackerUnits.map((unit, index) => <UnitCard key={unit.id} unit={unit}
            label={unitName(unit.kind, index, attackerUnits.map(({ kind }) => kind))}
            active={activeSelection.includes(unit.id)} onClick={() => selectUnit(unit.id)} />)}</div>
        </div>}
        {game.automated && battle && <div className="map-banner" role="status"><Icon name="sword" /> Auto-resolving · {clock(battle.tick)}</div>}
        {!game.ready && <div className="scrim"><span className="map-banner">Opening the map…</span></div>}
      </section>
    </main>

    <footer className="statusbar">
      <button onClick={() => setOverlay("journal")}><Icon name="book" /> Journal</button>
      <span className="last-event">{campaign.journal[0]}</span>
      <span className={`save-status ${game.saving.error ? "save-error" : ""}`}><i />{game.saving.error ? "Unable to save" : game.saving.time ? "Saved on the device" : "Preparing to save"}</span>
    </footer>

    {(report || overlay) && <div className="modal-backdrop" onClick={(event) => {
      if (event.currentTarget === event.target && !report) setOverlay(null);
    }} onKeyDown={(event) => {
      if (event.key === "Escape" && !report) setOverlay(null);
    }}>
      {report ? <SummaryModal title={report.won ? report.type === "assault" ? "Willow Ford captured" : "The crossing is open" : "Gulka retreats"}>
        <p>{cause[report.reason]} · {clock(report.ticks)}</p>
        <div className="report-units">
          <div><strong>Gulka's army</strong><span>Strength before and after the battle</span></div>
          {report.units.map((unit, index) => <div key={unit.id}><span>{unitName(unit.kind, index, report.units.map(({ kind }) => kind))}</span><b>{unit.before} → {unit.remaining}</b></div>)}
          <div><strong>Defenders</strong><b>{report.defendersBefore} → {report.defendersRemaining}</b></div>
        </div>
        <Action emphasis onClick={closeReport}>Return to map <Icon name="arrow" /></Action>
      </SummaryModal> : overlay === "journal" ? <SummaryModal title={"Campaign journal"} onClose={() => setOverlay(null)}>
        <ul className="journal-list">{campaign.journal.map((event, index) => <li key={`${index}-${event}`}>{event}</li>)}</ul>
      </SummaryModal> : overlay === "treasury" ? <SummaryModal title={"Treasury report"} onClose={() => setOverlay(null)}>
        <p>Projected income and expenses for the next round.</p>
        <div className="report-units">
          <div><span>City income</span><b>+{turnIncome(campaign).gold}</b></div>
          <div><span>Trade route income</span><b>+{turnIncome(campaign).trade}</b></div>
          <div><span>Upkeep</span><b>−{turnIncome(campaign).maintenance}</b></div>
          <div><strong>Gold</strong><b>{turnIncome(campaign).net >= 0 ? "+" : ""}{turnIncome(campaign).net}</b></div>
          <div><strong>Reserves</strong><b>+{turnIncome(campaign).reserves}</b></div>
        </div>
      </SummaryModal> : overlay === "menu" ? <SummaryModal title={"Campaign menu"} onClose={() => setOverlay(null)}>
        <div className="action-stack">
          <Action emphasis onClick={() => setOverlay(null)}>Continue</Action>
          {battle && <Action onClick={() => setOverlay("withdraw")}>Leave battle</Action>}
          <Action onClick={() => setOverlay("restart")}>Restart campaign</Action>
        </div>
      </SummaryModal> : overlay === "restart" ? <SummaryModal title={"Restart campaign?"} onClose={() => setOverlay(null)}>
        <p>Your current Toad campaign save will be overwritten. Round {campaign.round}, cities under your flag {campaign.cities.length}.</p>
        <div className="action-stack">
          <Action emphasis onClick={() => setOverlay(null)}>Continue campaign</Action>
          <Action onClick={() => {
            game.restart(); setOverlay(null); setPickedCity(null); setTarget(null); setCommand(null);
            setSelected([]); setGrouping(false); setNotice(""); setOverview(false); setCameraKey(cameraKey + 1);
          }}>Overwrite save</Action>
        </div>
      </SummaryModal> : overlay === "withdraw" ? <SummaryModal title={"Order a retreat?"} onClose={() => setOverlay(null)}>
        <p>Gulka will leave the battlefield. Surviving units return to the campaign map with their losses and no movement points.</p>
        <div className="action-stack"><Action emphasis onClick={() => setOverlay(null)}>Stay on the battlefield</Action><Action onClick={() => { game.withdraw(); setOverlay(null); }}>Retreat</Action></div>
      </SummaryModal> : overlay === "turn" ? <SummaryModal title={"End turn?"} onClose={() => setOverlay(null)}>
        <p>Gulka has {fmt(campaign.movement)} MP left. The army regains movement points next round.</p>
        <div className="action-stack"><Action emphasis onClick={afterTurn}>End turn</Action><Action onClick={() => setOverlay(null)}>Return to map</Action></div>
      </SummaryModal> : null}
    </div>}
  </div>;
}

function UnitCard({ unit, label, active, onClick }: { unit: BattleUnit; label: string; active: boolean; onClick: () => void }) {
  return <button className={`unit-card ${active ? "active" : ""}`} aria-pressed={active} disabled={!unit.strength || !unit.morale}
    onClick={onClick} title={`${label}: strength ${unit.strength}, morale ${unit.morale}`}>
    <Icon name={unitIcon(unit.kind)} /><span><b>{label}</b><progress aria-label={"Strength"} max={100} value={unit.strength} /><progress aria-label={"Morale"} className="morale" max={100} value={unit.morale} /></span>
  </button>;
}
