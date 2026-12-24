import type { Hero, Point, RealmAgentMarchPlan, RealmState } from "@crownmere/simulation";
import { Icon } from "../icons";
import { Board } from "../view/Board";
import type { BoardProps } from "../view/Board";
import { fmt, tutorialHints } from "./campaign-view-state";
import type { AgentRoute, CampaignHint } from "./campaign-view-state";
import type { CampaignOverlay } from "./CampaignOverlays";
import type { Group } from "./Services";
import { Button, Crest, factionName } from "./ui";
import type { RealmSession } from "./useRealm";

interface CampaignMapProps {
  board: BoardProps;
  realm: RealmState;
  session: Pick<RealmSession, "send" | "canSkipBotMarches" | "skipBotMarches">;
  activeOverlay: CampaignOverlay | null;
  overview: boolean;
  selectedId?: string;
  armies: readonly Group[];
  fleets: readonly Group[];
  ownArmy?: Group;
  ownFleet?: Group;
  readyHero?: Hero;
  agentRoute: AgentRoute | null;
  agentPlan?: RealmAgentMarchPlan;
  focusedAgentMovement?: number;
  activeHint: CampaignHint | null;
  setOverlay(overlay: CampaignOverlay): void;
  toggleOverview(): void;
  toggleForces(type: Group["type"], trigger: HTMLButtonElement): void;
  shortcut(group: Group): void;
  focusCapital(): void;
  clearAgentRoute(): void;
  recenter(point: Point): void;
  closeHint(): void;
  disableHints(): void;
}

export function CampaignMap({
  board, realm, session, activeOverlay, overview, selectedId, armies, fleets, ownArmy, ownFleet, readyHero,
  agentRoute, agentPlan, focusedAgentMovement, activeHint, setOverlay, toggleOverview, toggleForces, shortcut,
  focusCapital, clearAgentRoute, recenter, closeHint, disableHints,
}: CampaignMapProps) {
  return <section className="realm-campaign-map" aria-label={"Campaign map"}>
        <Board {...board} />
        <nav className="realm-map-tools" aria-label={"Campaign sections"}>
          <Button onClick={() => setOverlay({ kind: "council" })}><Icon name="flag" /> <span>Relations</span></Button>
          <Button aria-label={overview ? "Return to coast" : "Full atlas"} aria-pressed={overview} onClick={toggleOverview}><Icon name="map" /><span>{overview ? "Coast" : "Atlas"}</span></Button>
          <Button aria-label={"Cities"} onClick={() => setOverlay({ kind: "cities" })}><Icon name="city" /><span>Cities</span></Button>
          {!realm.tutorial && <Button onClick={() => { clearAgentRoute(); setOverlay({ kind: "agents" }); }}><Icon name="crosshair" /><span>Agents</span></Button>}
          {!realm.tutorial && <Button onClick={() => setOverlay({ kind: "trade-routes", groupId: selectedId })}><Icon name="coin" /><span>Routes</span></Button>}
        </nav>
        <nav className={`realm-map-bottom ${agentRoute ? "under-route" : ""}`} aria-label={"Map commands"}>
          <Button title={"Select army"} onClick={(event) => armies.length !== 1 || !ownArmy ? toggleForces("army", event.currentTarget) : shortcut(ownArmy)}
            aria-controls={activeOverlay?.kind === "forces" && activeOverlay.type === "army" ? "realm-forces" : undefined}
            aria-expanded={armies.length !== 1 || !ownArmy ? activeOverlay?.kind === "forces" && activeOverlay.type === "army" : undefined}
            disabled={!armies.length}><Icon name="sword" /> <span>{armies.length > 1 ? `Armies · ${armies.length}` : "Army"}</span></Button>
          <Button title={"Select fleet"} onClick={(event) => fleets.length !== 1 || !ownFleet ? toggleForces("fleet", event.currentTarget) : shortcut(ownFleet)}
            aria-controls={activeOverlay?.kind === "forces" && activeOverlay.type === "fleet" ? "realm-forces" : undefined}
            aria-expanded={fleets.length !== 1 || !ownFleet ? activeOverlay?.kind === "forces" && activeOverlay.type === "fleet" : undefined}
            disabled={!fleets.length}><Icon name="flag" /> <span>{fleets.length > 1 ? `Fleets · ${fleets.length}` : "Fleet"}</span></Button>
          <Button title={"Return to capital"} onClick={focusCapital}><Icon name="city" /><span>Capital</span></Button>
          {readyHero && <Button aria-label={`New rank: ${readyHero.name}`} onClick={() => setOverlay({ kind: "hero", id: readyHero.id })}><Icon name="guard" /><span>New rank</span></Button>}
        </nav>
        {agentRoute && <section className="realm-route-preview">
          <b>{agentRoute.target?.label ?? "Agent route"}</b>
          <p>{agentPlan?.error ?? (agentPlan?.route
            ? `${fmt(agentPlan.movement)} MP · ${fmt(Math.max(0, (focusedAgentMovement ?? 0) - agentPlan.movement))} left`
            : "Tap a target on the map.")}</p>
          <div className="realm-segments">
            <Button onClick={clearAgentRoute}>Cancel</Button>
            <Button primary disabled={!agentRoute.target || !agentPlan?.route || Boolean(agentPlan.error)} onClick={() => {
              if (!agentRoute.target || !session.send({ type: "agent-march", agentId: agentRoute.id, target: agentRoute.target.point })) return;
              if (agentPlan?.stop) recenter(agentPlan.stop);
              clearAgentRoute();
            }}>Send</Button>
          </div>
        </section>}
        {activeHint && <aside className="realm-hint"><b>Training</b><p>{tutorialHints[activeHint]}</p>
          <Button onClick={closeHint}>Got It</Button><Button onClick={disableHints}>Hide Tips</Button></aside>}
        {realm.turn !== realm.player && !realm.pending && !realm.diplomacy.pending && !realm.diplomacy.negotiation && realm.phase !== "finished" && <div className="realm-map-wait">
          <span role="status"><Crest id={realm.turn} /> {`${factionName(realm.turn)}'s turn`}</span>
          {session.canSkipBotMarches && <Button onClick={session.skipBotMarches}>Skip tour</Button>}
        </div>}
      </section>;
}
