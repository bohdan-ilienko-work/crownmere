import { atlas, imperialCapitalId, LAND_UNITS, realmCityKind, realmVictoryProvinces, realmVictoryRounds, unitExperienceRanks } from "@crownmere/simulation";
import type { NavalPort, Point, RealmAction, RealmAgent, RealmCityIntel, RealmState, RealmTradeRoute,
  realmOccupationDecision, realmPassageDecision } from "@crownmere/simulation";
import { translate } from "../locales/messages";
import type { BoardSelection } from "../view/Board";
import { ArchivedBattleReport } from "./BattleReport";
import { battleReasons } from "./battle-report";
import type { campaignBattleMonuments } from "./battle-monuments";
import { CampaignArtwork } from "./CampaignArtwork";
import { CampaignBattleDecision, campaignCombatLocation } from "./CampaignBattleDecision";
import { CampaignCodex } from "./CampaignCodex";
import { CampaignOpening } from "./CampaignOpening";
import { PassageDecision, TradeRoutes } from "./CampaignRoutes";
import { CampaignTreasury } from "./CampaignTreasury";
import { Chronicle, EventDecision } from "./Chronicle";
import { remainingTime } from "./CombatView";
import { ConquestDecision, RestorationDecision } from "./ConquestDecision";
import { Commander, Council, IncomingCouncil } from "./Council";
import { Dynasty } from "./Dynasty";
import { ForeignRelations } from "./ForeignRelations";
import { IntelCrest, intelOwnerName } from "./Intel";
import { ManualSaveAction } from "./ManualSaveAction";
import { PortSecurity } from "./PortSecurity";
import { BattleReplay } from "./Replay";
import { AgentsPanel } from "./Agents";
import { CityServices, Deficit, GroupRoster } from "./Services";
import type { Group } from "./Services";
import type { Settings } from "./settings";
import { TaxPolicy } from "./TaxPolicy";
import { ArmyRecruitment } from "./Training";
import { CargoTransfers, FleetPorts, TransportOrders } from "./Transport";
import { Button, Crest, Dialog, factionName, Preferences } from "./ui";
import type { RealmSession } from "./useRealm";

export type CampaignOverlay =
  | { kind: "menu" | "settings" | "ledger" | "journal" | "victory" | "turn" | "help" | "cities" | "dynasty" }
  | { kind: "taxes"; cityId?: string }
  | { kind: "forces"; type: Group["type"] }
  | { kind: "fleet-ports"; fleetId: string }
  | { kind: "fleet-cargo"; fleetId: string }
  | { kind: "embark"; portId: string; armyId: string }
  | { kind: "disembark"; portId: string; fleetId: string }
  | { kind: "agents"; agentId?: string; targetId?: string; armyId?: string }
  | { kind: "port-security"; portId: string; groupId?: string }
  | { kind: "trade-routes"; routeId?: string; groupId?: string }
  | { kind: "council"; id?: number }
  | { kind: "service" | "hero" | "roster" | "recruit-army" | "restoration" | "battle-monument"; id: string };

interface CampaignOverlayActions {
  toggle: (key: keyof Settings) => void;
  setOverlay: (overlay: CampaignOverlay | null) => void;
  setFocus: (focus: { kind: "city"; id: string }) => void;
  setContextOpen: (open: boolean) => void;
  setReplayOpen: (open: boolean) => void;
  setIncomeView: (view: "forecast" | "previous") => void;
  setCitySearch: (search: string) => void;
  openBattle: (choice: "manual" | "auto") => void;
  onRetreatIndex: (battle: string, index: number) => void;
  showDisputedProvince: (id: string) => void;
  recenter: (point: Point) => void;
  toggleTrade: () => void;
  locateTrade: (id: string, point: Point) => void;
  dispatchUnit: (group: Group, unitId: string) => void;
  planAgent: (agent: RealmAgent, target?: { point: Point; label: string }) => void;
  transport: (action: Extract<RealmAction, { type: "embark" | "disembark" | "transfer-cargo" }>) => void;
  chooseFleetPort: (fleet: RealmState["fleets"][number], port: NavalPort) => void;
  pickMap: (selection: BoardSelection) => void;
  openForces: () => void;
  onTraining: () => void;
}

interface CampaignOverlaysProps {
  realm: RealmState;
  session: RealmSession;
  settings: Settings;
  activeOverlay: CampaignOverlay | null;
  occupation: ReturnType<typeof realmOccupationDecision>;
  incident: ReturnType<typeof realmPassageDecision> | undefined;
  canAct: boolean;
  location: ReturnType<typeof campaignCombatLocation> | undefined;
  approachingBattle: boolean;
  retreatIndex: number;
  replayOpen: boolean;
  trainingPractice: boolean;
  incomeView: "forecast" | "previous";
  citySearch: string;
  cityIntel: Record<string, RealmCityIntel>;
  cityLabels: Record<ReturnType<typeof realmCityKind>, string>;
  activeGroups: Group[];
  groups: Group[];
  monuments: ReturnType<typeof campaignBattleMonuments>;
  routes: RealmTradeRoute[];
  showTrade: boolean;
  actions: CampaignOverlayActions;
}

export function CampaignOverlays({
  realm, session, settings, activeOverlay, occupation, incident, canAct, location, approachingBattle,
  retreatIndex, replayOpen, trainingPractice, incomeView, citySearch, cityIntel, cityLabels,
  activeGroups, groups, monuments, routes, showTrade, actions,
}: CampaignOverlaysProps) {
  const {
    toggle, setOverlay, setFocus, setContextOpen, setReplayOpen, setIncomeView, setCitySearch, openBattle,
    onRetreatIndex, showDisputedProvince, recenter, toggleTrade, locateTrade, dispatchUnit, planAgent,
    transport, chooseFleetPort, pickMap, openForces, onTraining,
  } = actions;
  const { pending: match } = realm;
  const combat = session.snapshot?.combat;
  const lastBattle = session.snapshot?.lastBattle;
  const player = realm.factions.find(({ id }) => id === realm.player)!;
  const cities = realm.cities.filter(({ owner }) => owner === realm.player);
  const victor = realm.factions.find(({ id }) => id === realm.winner);
  const palaceIntel = cityIntel[imperialCapitalId];
  const selectedMonument = activeOverlay?.kind === "battle-monument" ? monuments.find(({ id }) => id === activeOverlay.id) : undefined;
  const focusedHero = activeOverlay?.kind === "hero" ? realm.heroes.heroes.find(({ id }) => id === activeOverlay.id) : undefined;
  const serviceCity = activeOverlay?.kind === "service" ? realm.cities.find(({ id }) => id === activeOverlay.id) : undefined;
  const roster = activeOverlay?.kind === "roster" ? groups.find(({ id }) => id === activeOverlay.id) : undefined;
  const portFleet = activeOverlay?.kind === "fleet-ports" || activeOverlay?.kind === "fleet-cargo"
    ? realm.fleets.find(({ id, held }) => id === activeOverlay.fleetId && !held) : undefined;

  function send(action: RealmAction) {
    session.send(action);
  }

  return <>
    {match && location && !combat && !approachingBattle &&
      <CampaignBattleDecision match={match} location={location} realm={realm} notice={session.notice}
        openBattle={openBattle} send={session.send} retreatIndex={retreatIndex}
        onRetreatIndex={(index) => onRetreatIndex(match.id, index)} />}

    {!incident && realm.campaignStart && !realm.campaignStart.briefingRead && realm.round === 1 && canAct && !match && !realm.report
      && <CampaignOpening start={realm.campaignStart} diplomacy={realm.diplomacy} player={realm.player}
        proceed={() => session.send({ type: "acknowledge-campaign-start" })}
        onProvince={(id) => {
          if (session.send({ type: "acknowledge-campaign-start" })) showDisputedProvince(id);
        }} onFaction={(id) => {
          if (session.send({ type: "acknowledge-campaign-start" })) setOverlay({ kind: "council", id });
        }} />}
    <EventDecision realm={realm} session={session} enabled={!occupation && !incident && !match && !realm.report && !replayOpen && !activeOverlay
      && !realm.diplomacy.pending && !realm.diplomacy.negotiation && !session.trainingDecision
      && (!realm.campaignStart || realm.campaignStart.briefingRead || realm.round > 1)} />
    {incident && <PassageDecision realm={realm} session={session} incident={incident} />}
    {occupation && !realm.report && !match && !replayOpen && !incident && <ConquestDecision realm={realm} session={session} />}
    {!occupation && <IncomingCouncil realm={realm} send={session.send} notice={session.notice} />}
    {realm.phase === "deficit" && realm.turn === realm.player && <Deficit realm={realm} session={session} />}

    {realm.report && !match && !replayOpen && <Dialog title={"Encounter results"} blocked>
      <p>{realm.report.winner === null ? "Both sides lost their fleets." : `Winner · ${factionName(realm.report.winner)}`}</p>
      <p>{battleReasons[realm.report.reason] ?? realm.report.reason} · {remainingTime(realm.report.ticks)}</p>
      {!!realm.report.promotions?.length && <section aria-label={"Unit promotions"}>
        <h3>Unit promotions</h3>
        <ul>{realm.report.promotions.map((promotion) => <li key={promotion.unitId}>
          <strong>{LAND_UNITS[promotion.kind].name}</strong> · {factionName(promotion.faction)}{promotion.garrison ? " · Local guard" : ""}<br />
          {unitExperienceRanks.find(({ id }) => id === promotion.previousRank)?.label} →{" "}
          {unitExperienceRanks.find(({ id }) => id === promotion.rank)?.label} · Battles {promotion.battles}
        </li>)}</ul>
      </section>}
      <div className="action-stack">
        <Button primary onClick={() => { send({ type: "dismiss-report" }); if (realm.report?.cityId) {
          const site = atlas.provinces.find(({ id }) => id === realm.report?.cityId);
          if (site) { setFocus({ kind: "city", id: site.id }); recenter(site.gate); }
        } }}>{occupation ? "Decide city fate" : "Return to map"}</Button>
        {lastBattle && <Button onClick={() => setReplayOpen(true)}>Watch replay</Button>}
      </div>
    </Dialog>}

    {replayOpen && lastBattle && <BattleReplay opening={lastBattle.opening} ending={lastBattle.ending}
      location={campaignCombatLocation(lastBattle.encounter, realm.player)} onClose={() => setReplayOpen(false)} reducedMotion={settings.reducedMotion} />}

    {realm.phase === "finished" && !realm.report && <Dialog title={realm.winner === realm.player ? "Imperial capital held" : "Campaign ended"} blocked>
      <p>{victor ? `${factionName(victor.id)} won in round ${realm.round}.` : "Your realm lost its last territory."}</p>
      <div className="action-stack"><Button primary onClick={session.goToMenu}>Main menu</Button>
        <Button onClick={() => setOverlay({ kind: "journal" })}>Campaign Journal</Button></div>
    </Dialog>}

    {activeOverlay?.kind === "restoration" && <RestorationDecision realm={realm} session={session}
      cityId={activeOverlay.id} close={() => setOverlay(null)} />}
    {activeOverlay?.kind === "trade-routes" && <TradeRoutes realm={realm} session={session} routes={routes} groups={activeGroups}
      initial={activeOverlay.routeId} groupId={activeOverlay.groupId} close={() => setOverlay(null)}
      show={showTrade} toggle={toggleTrade}
      locate={(route, point) => locateTrade(route.id, point)} council={id => setOverlay({ kind: "council", id })} />}
    {activeOverlay?.kind === "council" && <Council realm={realm} send={session.send} close={() => setOverlay(null)} target={activeOverlay.id} notice={session.notice}
      onDispute={showDisputedProvince} renderRelations={(props) => <ForeignRelations realm={realm} {...props} />} />}
    {activeOverlay?.kind === "dynasty" && <Dynasty realm={realm} close={() => setOverlay(null)} />}
    {focusedHero && <Commander hero={focusedHero} realm={realm} send={session.send} close={() => setOverlay(null)} />}
    {serviceCity && <CityServices realm={realm} city={serviceCity} session={session} close={() => setOverlay(null)} />}
    {activeOverlay?.kind === "recruit-army" && <ArmyRecruitment realm={realm} armyId={activeOverlay.id} session={session} close={() => setOverlay(null)} />}
    {roster && <GroupRoster group={roster} realm={realm} session={session} close={() => setOverlay(null)}
      onHero={(id) => setOverlay({ kind: "hero", id })}
      onDispatch={(unitId) => dispatchUnit(roster, unitId)} />}
    {activeOverlay?.kind === "agents" && <AgentsPanel realm={realm} session={session} close={() => setOverlay(null)}
      startAgent={activeOverlay.agentId} startTarget={activeOverlay.targetId} startArmy={activeOverlay.armyId} onRoute={planAgent} />}
    {activeOverlay?.kind === "port-security" && <PortSecurity realm={realm} session={session} portId={activeOverlay.portId}
      preferred={activeOverlay.groupId} close={() => setOverlay(null)} />}
    {(activeOverlay?.kind === "embark" || activeOverlay?.kind === "disembark") && <TransportOrders realm={realm}
      selection={activeOverlay} notice={session.notice} close={() => setOverlay(null)} issue={transport} />}
    {portFleet && activeOverlay?.kind === "fleet-cargo" &&
      <CargoTransfers realm={realm} fleet={portFleet} notice={session.notice} close={() => setOverlay(null)} issue={transport} />}
    {portFleet && activeOverlay?.kind === "fleet-ports" && <FleetPorts realm={realm} fleet={portFleet} close={() => setOverlay(null)} choose={(port) => chooseFleetPort(portFleet, port)} />}
    {activeOverlay?.kind === "turn" && <Dialog title={"End turn?"} onClose={() => setOverlay(null)}>
      <p>Unused movement will expire. Other realms then take their turns.</p>
      <div className="setup-row"><Button onClick={() => setOverlay(null)}>To map</Button><Button primary onClick={() => { send({ type: "end-turn" }); setOverlay(null); }}>End turn</Button></div>
    </Dialog>}
    {activeOverlay?.kind === "taxes" && <TaxPolicy realm={realm} session={session} initialCityId={activeOverlay.cityId} close={() => setOverlay(null)} />}
    {activeOverlay?.kind === "ledger" && <CampaignTreasury realm={realm} player={player} incomeView={incomeView}
      onIncomeView={setIncomeView} onTaxes={() => setOverlay({ kind: "taxes" })} onClose={() => setOverlay(null)} />}
    {activeOverlay?.kind === "victory" && <Dialog title={"Imperial capital"} onClose={() => setOverlay(null)} compact>
      <p>{`Hold the palace and at least ${realmVictoryProvinces} provinces, including the capital, for ${realmVictoryRounds} full rounds in a row.`}</p>
      <Button onClick={() => {
        const destination = atlas.provinces.find(({ id }) => id === imperialCapitalId);
        if (!destination) return;
        setFocus({ kind: "city", id: destination.id });
        setContextOpen(true);
        recenter(destination.gate);
        setOverlay(null);
      }}><IntelCrest intel={palaceIntel} /> Show palace</Button>
      <dl className="realm-data">{realm.factions.filter(({ eliminated }) => !eliminated).map((faction) =>
        <div key={faction.id}><dt><Crest id={faction.id} /> {factionName(faction.id)}</dt>
          <dd>{faction.id === realm.player ? `${cities.length}/${realmVictoryProvinces} prov. · ${faction.streak}/${realmVictoryRounds} r.`
            : `${Object.values(cityIntel).filter((report) => report.status === "live" && report.owner === faction.id).length} known provinces`}</dd></div>)}</dl>
    </Dialog>}
    {activeOverlay?.kind === "cities" && <Dialog title={"Cities of Crownmere"} onClose={() => setOverlay(null)} wide>
      <input className="realm-city-search" type="search" value={citySearch} placeholder={"Search cities"}
        aria-label={"Search cities"} onChange={(event) => setCitySearch(event.target.value)} />
      <div className="realm-buy-list">{atlas.provinces
        .filter(({ name }) => [name, translate(name)].some((label) => label.toLocaleLowerCase().includes(citySearch.trim().toLocaleLowerCase()))).map((entry) => {
        const report = cityIntel[entry.id];
        const capitalSeat = report?.status !== "unknown" && realm.cities.find(({ id }) => id === entry.id)?.capitalSeat;
        return <Button key={entry.id} onClick={() => {
          pickMap({ point: entry.gate, markerId: entry.id });
          recenter(entry.gate);
          setOverlay(null);
        }}><IntelCrest intel={report} /><span><b>{entry.name}</b><small>{entry.id === imperialCapitalId ? "Imperial capital" : cityLabels[realmCityKind({ capitalSeat: capitalSeat || undefined }, entry.type)]} · {intelOwnerName(report)}</small></span></Button>;
      })}</div>
    </Dialog>}
    {activeOverlay?.kind === "journal" && <Chronicle realm={realm} session={session} close={() => setOverlay(null)}
      replay={lastBattle ? () => { setOverlay(null); setReplayOpen(true); } : undefined} />}
    {selectedMonument && <ArchivedBattleReport key={selectedMonument.id} report={selectedMonument.report}
      round={selectedMonument.round} player={realm.player} close={() => setOverlay(null)} />}
    {activeOverlay?.kind === "menu" && <Dialog title={"Campaign paused"} onClose={() => setOverlay(null)}>
      <CampaignArtwork scene="kingdom" faction={realm.player} />
      {session.save.error && session.notice && <p role="status">{session.notice}</p>}
      <div className="campaign-menu-actions">
        <Button primary onClick={() => setOverlay(null)}>Continue</Button>
        {session.snapshot?.campaign && <ManualSaveAction save={session.saveManual} />}
        <Button onClick={openForces}>Your forces</Button>
        {!realm.tutorial && <Button onClick={() => setOverlay({ kind: "agents" })}>Intelligence</Button>}
        <Button onClick={() => setOverlay({ kind: "settings" })}>Settings</Button>
        <Button onClick={() => setOverlay({ kind: "help" })}>Codex</Button>
        <Button onClick={() => { setOverlay(null); onTraining(); }}>Training</Button>
        <Button className="campaign-menu-exit" onClick={session.goToMenu}>{trainingPractice ? "Back to lessons" : "Main menu"}</Button>
      </div>
    </Dialog>}
    {activeOverlay?.kind === "settings" && <Dialog title={"Settings"} onClose={() => setOverlay(null)}><Preferences settings={settings} toggle={toggle} /></Dialog>}
    {activeOverlay?.kind === "help" && <CampaignCodex atlas={atlas} realm={realm} close={() => setOverlay(null)} /> }
  </>;
}
