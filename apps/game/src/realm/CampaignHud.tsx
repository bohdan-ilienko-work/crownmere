import type { RefObject } from "react";
import { heroForGroup, nextRealmOpener, realmVictoryProvinces, realmVictoryRounds } from "@crownmere/simulation";
import type { RealmAction, RealmState } from "@crownmere/simulation";
import toadWarlord from "../assets/toad-warlord.webp";
import { Icon } from "../icons";
import type { CampaignOverlay } from "./CampaignOverlays";
import { EnvoyPortrait } from "./EnvoyPortrait";
import type { Group } from "./Services";
import { Button, Crest, factionName } from "./ui";
import type { RealmSession } from "./useRealm";

interface CampaignHeaderProps {
  realm: RealmState;
  ownArmy?: Group;
  showOwnership: boolean;
  inspecting: boolean;
  trainingPractice: boolean;
  menuButton: RefObject<HTMLButtonElement | null>;
  onTraining(): void;
  openTreasury(): void;
  toggleOwnership(): void;
  inspectMap(): void;
  showControls(): void;
  setOverlay(overlay: CampaignOverlay): void;
}

export function CampaignHeader({ realm, ownArmy, showOwnership, inspecting, trainingPractice, menuButton, onTraining,
  openTreasury, toggleOwnership, inspectMap, showControls, setOverlay }: CampaignHeaderProps) {
  const player = realm.factions.find(({ id }) => id === realm.player)!;
  const cities = realm.cities.filter(({ owner }) => owner === realm.player);
  const fieldCommander = ownArmy ? heroForGroup(realm.heroes, ownArmy.id) : undefined;
  const gulka = fieldCommander?.factionId === 1 && fieldCommander.name === "Gulka" ? fieldCommander : undefined;
  const insignia = realm.player === 1
    ? <img src={toadWarlord} alt="" width={54} height={54} draggable={false} />
    : <EnvoyPortrait id={realm.player} />;

  return <>
    <header className="realm-hud">
      <div className="realm-hud-faction">
        {gulka ? <button type="button" className="campaign-insignia" aria-label={"Commander Gulka"} title={"Gulka's details"}
          onClick={() => setOverlay({ kind: "hero", id: gulka.id })}>{insignia}</button>
          : <span className="campaign-insignia" aria-hidden="true">{insignia}</span>}
        {realm.tutorial ? <span className="campaign-faction-name"><b>{factionName(realm.player)}</b><small>Round {realm.round}</small></span>
          : <button type="button" className="campaign-faction-name campaign-dynasty-button" aria-label={"Ruling house"}
            onClick={() => setOverlay({ kind: "dynasty" })}><b>{factionName(realm.player)}</b><small>Round {realm.round}</small></button>}
      </div>
      <div className="campaign-ledger" role="group" aria-label={"Realm status"}>
        <button type="button" className="realm-stat realm-gold" onClick={openTreasury} aria-label={`Treasury ${player.gold}`}>
          <Icon name="coin" /><span className="campaign-ledger-entry"><small>Treasury</small><b>{player.gold}</b></span>
        </button>
        <div className="realm-stat" aria-label={"Reserves"}>
          <Icon name="reserves" /><span className="campaign-ledger-entry"><small>Reserves</small><b>{player.reserves}</b></span>
        </div>
        <button type="button" className="realm-stat ownership-stat" aria-label={"Territories on map"} title={"Show territories"} aria-pressed={showOwnership} onClick={toggleOwnership}>
          <Icon name="city" /><span className="campaign-ledger-entry"><small>Territories</small><b>{cities.length}/{realmVictoryProvinces}</b></span>
        </button>
        <button type="button" className="realm-stat palace-meter" aria-label={"Campaign objective"} onClick={() => setOverlay({ kind: "victory" })}>
          <Icon name="guard" /><span className="campaign-ledger-entry"><small>Palace</small><b>{player.streak}/{realmVictoryRounds}</b></span>
        </button>
      </div>
      <div className="realm-hud-actions">
        {trainingPractice && <button type="button" className="icon-button" aria-label={"Training"} title={"Training"}
          onClick={onTraining}><Icon name="book" /></button>}
        <button type="button" className="icon-button" aria-label={"Inspect map"} title={"Inspect map"}
          onClick={inspectMap}><Icon name="inspect" /></button>
        <button ref={menuButton} type="button" className="icon-button" aria-label={"Menu"} title={"Menu"}
          onClick={() => setOverlay({ kind: "menu" })}><Icon name="menu" /></button>
      </div>
    </header>
    {inspecting && <Button className="realm-show-controls" aria-label={"Show controls"}
      onClick={showControls}><Icon name="inspect" /> Controls</Button>}
  </>;
}

interface CampaignFooterProps {
  realm: RealmState;
  session: Pick<RealmSession, "save">;
  decisions: number;
  canAct: boolean;
  activeGroups: readonly Group[];
  setOverlay(overlay: CampaignOverlay): void;
  send(action: RealmAction): void;
}

export function CampaignFooter({ realm, session, decisions, canAct, activeGroups, setOverlay, send }: CampaignFooterProps) {
  const lastSaved = session.save.time ? new Date(session.save.time).toLocaleTimeString("ru", { hour: "2-digit", minute: "2-digit" }) : "";
  const saveLabel = session.save.error ? (lastSaved ? `Saved to ${lastSaved}` : "Save error") : session.save.time ? "Saved" : "Saving…";

  const queued = realm.queue.slice(realm.queue.indexOf(realm.turn));
  return <footer className="realm-footer">
      <div className="campaign-footer-report">
        <Button onClick={() => setOverlay({ kind: "journal" })}><Icon name="book" /><span>Journal{decisions > 0 && <b className="pending-count"> {decisions}</b>}</span></Button>
        <div className="round-order" aria-label={`Turn order. ${queued.map(id => factionName(id)).join(", ")}`}
          title={queued.map(id => factionName(id)).join(" · ")}>
          {queued.slice(0, 6).map(id => <Crest key={id} id={id} />)}
          {queued.length > 6 && <b className="round-order-more">+{queued.length - 6}</b>}
          <span>Next {factionName(nextRealmOpener(realm))}</span>
        </div>
        <span className={`save-status ${session.save.error ? "save-error" : ""}`} role={session.save.error ? "status" : undefined}
          aria-label={session.save.error ? `Save error. ${saveLabel}` : saveLabel}><i />{saveLabel}</span>
      </div>
      <Button primary className="campaign-end-turn" disabled={!canAct} onClick={() => {
        if (decisions) setOverlay({ kind: "journal" });
        else if (activeGroups.some(({ faction, movement }) => faction === realm.player && movement > 0)) setOverlay({ kind: "turn" });
        else send({ type: "end-turn" });
      }}><span>End turn</span><Icon name="arrow" /></Button>
    </footer>;
}
