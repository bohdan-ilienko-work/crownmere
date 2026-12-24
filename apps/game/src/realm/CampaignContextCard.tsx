import { useMemo } from "react";
import {
  atlas, BATTLE_COMMANDER_GUARD, cityDevelopment, cityGateCapacity, cityIrrigationCondition, cityProduction, cityProvision, commodityNames,
  diplomaticStatus, forecastRealmTrade, heroForGroup, imperialCapitalId, LAND_UNITS, NAVAL_SHIPS, provinceSpecialty, REALM_AGENT_RULES,
  realmArmyLoyalty, realmAssaultProblem, realmCityCanEnterWithoutBattle, realmCityDamage, realmCityKind, realmCityTaxes, realmCityYield,
  realmFleetCargo, realmFleetTransportCapacity, realmFleetTransportLoad, realmIrrigationRaidProblem, realmPassageLocked, realmPortBlockaders,
  realmRestorationCandidates, realmSortieProblem, realmTaxRateNames, tradeInterceptRange, willowBridge, willowFord,
} from "@crownmere/simulation";
import type { Point, RealmAction, RealmAgent, RealmState, RealmTradeRoute, RealmTravelLeg } from "@crownmere/simulation";
import { Icon } from "../icons";
import type { CampaignOverlay } from "./CampaignOverlays";
import { cityLabel, fmt, pointDistance } from "./campaign-view-state";
import type { CampaignHint, Focus, UnitOrder } from "./campaign-view-state";
import { routeDistance } from "./CampaignRoutes";
import { agentSigns, agentStatus, agentSupport } from "./Agents";
import { CityDamage } from "./CityDamage";
import { IntelCrest, intelOwnerName, intelSourceName } from "./Intel";
import { portBlockadeLabel } from "./PortSecurity";
import type { Group } from "./Services";
import { Button, Crest, factionName, GulkaPortrait } from "./ui";
import { UnitPortrait } from "./UnitPortrait";

interface CampaignContextProps {
  realm: RealmState;
  focus: Focus;
  contextOpen: boolean;
  canAct: boolean;
  selected?: Group;
  focusedGroup?: Group;
  focusedAgent?: RealmAgent;
  ownArmy?: Group;
  ownedFleetCount: number;
  agents: readonly RealmAgent[];
  cityIntel: ReturnType<typeof import("@crownmere/simulation").realmCitiesIntel>;
  routes: readonly RealmTradeRoute[];
  marchLegs: readonly RealmTravelLeg[];
  unitOrder: UnitOrder | null;
  tutorialActive?: boolean;
  notice: string;
  clear(): void;
  expand(): void;
  selectUnit(armyId: string, unitId: string): void;
  returnToArmy(): void;
  clearAgentRoute(): void;
  setFocus(focus: Focus): void;
  setOverlay(overlay: CampaignOverlay): void;
  send(action: RealmAction): void;
  plan(group: Group, point: Point, destinationId?: string): void;
  closeHint(): void;
  setTutorial(hint: CampaignHint): void;
}


export function CampaignContextCard({
  realm, focus, contextOpen, canAct, selected, focusedGroup, focusedAgent, ownArmy, ownedFleetCount, agents, cityIntel,
  routes, marchLegs, unitOrder, tutorialActive, notice, clear, expand, selectUnit, returnToArmy, clearAgentRoute, setFocus,
  setOverlay, send, plan, closeHint, setTutorial,
}: CampaignContextProps) {
  const armyAgents = focusedGroup?.type === "army" && focusedGroup.faction === realm.player
    ? agents.filter(({ armyId }) => armyId === focusedGroup.id) : [];
  const guard = focusedGroup?.type === "army" && focusedGroup.faction === realm.player && !realm.tutorial
    ? heroForGroup(realm.heroes, focusedGroup.id) : undefined;
  const city = realm.cities.find(({ id }) => id === focus.id && focus.kind === "city");
  const cityTax = useMemo(() => city?.owner === realm.player && !realm.tutorial ? realmCityTaxes(realm, city) : null,
    [city, realm]);
  const province = city && atlas.provinces.find(({ id }) => id === city.id);
  const portBlockaders = province?.dock ? realmPortBlockaders(realm, province.id, realm.player) : [];
  const managedPort = focusedGroup?.faction === realm.player ? focusedGroup.type === "fleet"
    ? realm.blockades.find(({ fleetId }) => fleetId === focusedGroup.id)?.portId
    : focusedGroup.portBlockadeId ?? atlas.provinces.find(({ id, dock }) => id === focusedGroup.siegeCityId && dock)?.id : undefined;
  const cityKind = city && province ? realmCityKind(city, province.type) : undefined;
  const cityYield = cityKind ? realmCityYield[cityKind] : undefined;
  const intel = city ? cityIntel[city.id] : undefined;
  const cityDetails = intel?.status === "live" ? intel.details : undefined;
  const irrigationKnown = Boolean(city && cityDetails && cityProvision(city).irrigation > 0);
  const irrigationCondition = irrigationKnown && city ? cityIrrigationCondition(city) : 0;
  const irrigationRaidProblem = city && irrigationCondition > 0 && selected?.type === "army" && selected.siegeCityId === city.id
    ? realmIrrigationRaidProblem(realm, selected.id, city.id) : undefined;
  const diplomaticOwner = intel?.status === "live" ? intel.owner : undefined;
  const development = city && cityDetails ? cityDevelopment(city) : undefined;
  const production = city && cityDetails ? cityProduction(city) : undefined;
  const specialty = city && provinceSpecialty(city.id);
  const hostile = diplomaticOwner !== undefined && diplomaticOwner !== realm.player
    && (diplomaticOwner === null || diplomaticStatus(realm.diplomacy, realm.player, diplomaticOwner) === "war");
  const assaultProblem = hostile && selected?.type === "army" && city && canAct ? realmAssaultProblem(realm, selected.id, city.id) : undefined;
  const sortieProblem = city?.owner === realm.player && city.siegeArmyId ? realmSortieProblem(realm, city.id) : undefined;
  const showingPort = !!city && !!province?.dock;
  const displayTrade = useMemo(() => {
    if (!city || !province?.dock || city.owner !== realm.player) return null;
    return forecastRealmTrade(realm, city.owner, realm.player).voyages.find(({ portId }) => portId === city.id) ?? null;
  }, [city, province, realm]);

  const nearTrade = focusedGroup?.faction === realm.player && canAct
    ? routes.find(r => r.interception?.groupId === focusedGroup.id)
      ?? routes.find(r => r.active && r.owner !== realm.player && r.partnerId !== realm.player
        && routeDistance(r, focusedGroup) <= tradeInterceptRange[r.mode] + 0.00001)
    : undefined;
  const detailsTitle = province?.name ?? (focusedAgent ? REALM_AGENT_RULES[focusedAgent.kind].name : undefined)
    ?? (focusedGroup ? heroForGroup(realm.heroes, focusedGroup.id)?.name ?? (focusedGroup.type === "army" ? "Unit " + focusedGroup.id.split("-").at(-1) : "Fleet") : undefined)
    ?? (focus.kind === "bridge" ? "Willow Bridge" : focus.kind === "ford" ? "Ford" : "Crownmere");
  const selectedCargo = selected?.type === "fleet" ? realmFleetCargo(realm, selected.id) : [];

  return focus.kind === "none" ? null : !contextOpen ? <Button className="realm-show-context" aria-label={"Expand card"} onClick={expand}>{detailsTitle}</Button>
        : <aside key={`${focus.kind}-${focus.id}`} className="realm-context campaign-context" aria-label={detailsTitle}>
        <header className="realm-context-header context-heading">
          <button type="button" className="icon-button realm-hide-context" aria-label={"Clear selection"} onClick={clear}><Icon name="close" /></button>
          <div className="context-type"><Icon name={province ? "city" : focusedAgent ? "crosshair"
            : focusedGroup?.type === "fleet" ? "flag" : focusedGroup ? "sword" : "bridge"} />
            <span>{province?.id === imperialCapitalId ? "Imperial capital"
            : cityKind ? cityLabel[cityKind] : focusedAgent ? "Agent" : focusedGroup?.type === "fleet" ? "Fleet" : focusedGroup ? "Army" : "On map"}</span>
          </div>
          <h1 className="context-title">{detailsTitle}</h1>
          {city && <div className="context-ownership"><IntelCrest intel={intel} /> <span>{intelOwnerName(intel)}</span>
            {intel?.status === "remembered" && <small>Last known owner</small>}
            {cityDetails?.sieged && <strong className="context-siege">Siege</strong>}</div>}
          {focusedGroup && <div className="context-ownership"><Crest id={focusedGroup.faction} /> <span>{factionName(focusedGroup.faction)}</span>
            <strong>{focusedGroup.faction === realm.player ? `${fmt(focusedGroup.movement)} MP` : "In sight"}</strong></div>}
          {focusedAgent && <div className="context-ownership"><Crest id={focusedAgent.faction} /> <span>{factionName(focusedAgent.faction)}</span></div>}
        </header>

        {selected?.marchOrder && <div className="context-march">
          <span>En route · remaining {marchLegs.at(-1)?.turn || 1} turns</span>
          <Button disabled={!canAct} onClick={() => send({ type: "cancel-march", groupId: selected.id })}>Cancel march</Button>
        </div>}
        {focusedGroup?.faction === realm.player && realmPassageLocked(realm, focusedGroup.id) && <p>
          {realm.passages?.find(p => p.armyId === focusedGroup.id)?.stage === "withdrawing"
            ? "Troops are withdrawing to the border." : "Holding position. Passage dispute resumes next turn."}
        </p>}
        {nearTrade && focusedGroup && !unitOrder && <Button onClick={() => setOverlay({ kind: "trade-routes", routeId: nearTrade.id, groupId: focusedGroup.id })}>
          <Icon name="coin" /> {nearTrade.interception?.groupId === focusedGroup.id ? "Route control" : "Trade route nearby"}
        </Button>}
        {unitOrder && selected?.type === "army" && <div className="realm-unit-order context-paper context-detachment">
          <b>{LAND_UNITS[selected.units.find(({ id }) => id === unitOrder.unitId)?.kind ?? "L"].name}</b>
          <span>Tap a map target to send this unit.</span>
          <Button onClick={returnToArmy}>Return to army</Button>
        </div>}

        {city && province && specialty && <div className="realm-context-body">
          <div className="realm-context-actions">
            {selected?.type === "army" && canAct && pointDistance(selected.position, province.gate) > (hostile ? 8.00001 : 0.1)
              && <Button primary disabled={!selected.movement} onClick={() => plan(selected, province.gate, city.id)}>
                {city.owner === realm.player ? city.armyId ? "Reinforce garrison" : "Enter garrison" : "Approach city"} <Icon name="arrow" /></Button>}
            {city.owner === realm.player && city.siegeArmyId && (realm.tutorial || !portBlockaders.some(({ siege }) => siege)) && <>
              <Button primary disabled={!canAct || !!sortieProblem} onClick={() => send({ type: "sortie", cityId: city.id })}>Sortie · 10 MP <Icon name="sword" /></Button>
              {sortieProblem && <small>{sortieProblem}</small>}
            </>}
            {hostile && selected?.type === "army" && pointDistance(selected.position, province.gate) <= 8.00001 && <>
              <div className="realm-segments">
                <Button primary disabled={!canAct || !!assaultProblem}
                  onClick={() => send({ type: "assault", cityId: city.id, armyId: selected.id })}>
                  {cityDetails && realmCityCanEnterWithoutBattle(realm, city) ? "Occupy city" : "Assault"}
                </Button>
                {selected.siegeCityId === city.id
                  ? <Button disabled={!canAct} onClick={() => send({ type: "lift-siege", armyId: selected.id })}>Lift siege</Button>
                  : <Button disabled={!canAct || !!assaultProblem} onClick={() => send({ type: "siege", cityId: city.id, armyId: selected.id })}>Siege</Button>}
              </div>
              {assaultProblem && <small>{assaultProblem}</small>}
              {!realm.tutorial && selected.siegeCityId === city.id && irrigationCondition > 0 && <>
                <Button disabled={!canAct || Boolean(irrigationRaidProblem)} onClick={() => send({
                  type: "raid-irrigation", armyId: selected.id, cityId: city.id,
                })}>Raid irrigation · 10 MP</Button>
                {irrigationRaidProblem && <small>{irrigationRaidProblem}</small>}
              </>}
            </>}
            {selected?.type === "fleet" && province.dock && canAct && pointDistance(selected.position, province.dock) >= 0.1 && <Button primary
              onClick={() => plan(selected, province.dock!, city.id)}>To dock <Icon name="arrow" /></Button>}
            {selected?.type === "army" && province.dock && city.owner === realm.player && canAct && !unitOrder && <Button onClick={() => {
              setOverlay({ kind: "embark", portId: city.id, armyId: selected.id });
            }}>Embark</Button>}
            {selected?.type === "fleet" && province.dock && canAct && selectedCargo.length > 0 && <Button onClick={() => {
              setOverlay({ kind: "disembark", portId: city.id, fleetId: selected.id });
            }}>Disembark army</Button>}
            {city.owner === realm.player && <Button className="context-management" onClick={() => { setOverlay({ kind: "service", id: city.id }); closeHint(); }}>
              City and districts <Icon name="city" />
            </Button>}
            {city.owner === realm.player && !realm.tutorial && <Button onClick={() => setOverlay({ kind: "taxes", cityId: city.id })}>
              Province taxes <Icon name="coin" />
            </Button>}
            {city.owner === realm.player && canAct && realmRestorationCandidates(realm, realm.player, city.id).length > 0
              && <Button onClick={() => setOverlay({ kind: "restoration", id: city.id })}><Icon name="flag" /> Restore realm</Button>}
            {!realm.tutorial && province.dock && (portBlockaders.length > 0 || city.owner === realm.player || hostile && selected) &&
              <Button onClick={() => setOverlay({ kind: "port-security", portId: city.id, groupId: selected?.id })}>
                <Icon name="flag" /> {portBlockaders.length ? portBlockadeLabel(portBlockaders) : hostile ? "Blockade port" : "Port status"}
              </Button>}
            {realm.tutorial && hostile && selected?.type === "fleet" && province.dock && <Button
              disabled={!canAct || (selected.movement < 10 && !(realm.freeBlockade?.fleetId === selected.id && realm.freeBlockade.portId === city.id)) || pointDistance(selected.position, province.dock) > 8.00001}
              onClick={() => send({ type: "blockade", fleetId: selected.id, portId: city.id })}>Blockade port</Button>}
            {diplomaticOwner != null && diplomaticOwner !== realm.player &&
              <Button onClick={() => setOverlay({ kind: "council", id: diplomaticOwner })}>Negotiations</Button>}
            {!realm.tutorial && diplomaticOwner !== realm.player && <Button onClick={() => setOverlay({
              kind: "agents", targetId: city.id,
            })}>Scout city</Button>}
            {showingPort && displayTrade?.income === 0 && <Button onClick={() => setTutorial("trade")}>Voyage details</Button>}
          </div>
          <div className="context-paper">
            {cityDetails && <CityDamage cityId={city.id} damage={realmCityDamage(city)} />}
            {((!realm.tutorial && development) || cityDetails) && <dl className="context-fortification">
              {!realm.tutorial && development && <div><dt><Icon name="guard" /> Fortress</dt>
                <dd><b>{development.level}</b> <small>lv.</small></dd></div>}
              {cityDetails && <div><dt><Icon name="gate" /> Gate</dt>
                <dd><b>{cityDetails.gate}</b> <small>/ {cityGateCapacity(city)}</small></dd>
                <meter className="context-meter" min={0} max={cityGateCapacity(city)} value={cityDetails.gate} aria-hidden="true" />
              </div>}
            </dl>}
            <dl className="context-facts">
              <div><dt>Garrison</dt><dd>{cityDetails?.garrison ?? "Out of sight"}</dd></div>
              {!realm.tutorial && <div className="context-specialty"><dt>{specialty.landmark}</dt><dd>{commodityNames[specialty.commodity]}{production && ` +${production.amount}`}</dd></div>}
              {!realm.tutorial && irrigationKnown && <div><dt>Irrigation</dt><dd>{irrigationCondition}% condition</dd></div>}
              {city.owner === realm.player && cityYield && <><div><dt>Income</dt><dd>{`${cityYield[0]} gold · ${cityYield[1]} res.`}</dd></div>
                {cityTax && <><div><dt>Loyalty</dt><dd>{cityTax.loyalty}/100</dd></div>
                  <div><dt>Taxes</dt><dd>{realmTaxRateNames[cityTax.rate]}</dd></div>
                  <div><dt>Population</dt><dd>{fmt(cityTax.population)}</dd></div>
                  {!!cityTax.unrest && <div><dt>Unrest</dt><dd>{cityTax.unrest}/100</dd></div>}</>}
                {dockStatus(displayTrade, showingPort)}</>}
            </dl>
            {!(intel?.status === "live" && intel.source === "own") && <small className="context-intel">{intelSourceName(intel)}</small>}
          </div>
        </div>}

        {focusedGroup && !unitOrder && <div className="realm-context-body">
          {focusedGroup.faction === realm.player ? <>
            <div className="context-paper">
              <div className="context-roster" role="group" aria-label={"Strength"}>
                {guard && <button className="guard-card" type="button" aria-label={"Mounted guard · " + guard.name}
                  onClick={() => setOverlay({ kind: "hero", id: guard.id })}>
                  <UnitPortrait kind="R" faction={guard.factionId} commander={guard.name} />×{BATTLE_COMMANDER_GUARD.figures}
                </button>}
                {focusedGroup.type === "army" ? focusedGroup.units.map((unit) => <button key={unit.id} type="button" disabled={!canAct}
                  aria-label={`Select unit · ${LAND_UNITS[unit.kind].name} · ${unit.strength}`}
                  onClick={() => selectUnit(focusedGroup.id, unit.id)}>
                  <UnitPortrait kind={unit.kind} faction={focusedGroup.faction} />{unit.strength}</button>)
                  : focusedGroup.ships.map((ship) => <span key={ship.id} title={NAVAL_SHIPS[ship.kind].name}>
                    <UnitPortrait kind={ship.kind} faction={focusedGroup.faction} />{ship.condition}
                  </span>)}
              </div>
              {!realm.tutorial && focusedGroup.type === "army" && <dl className="context-facts">
                <div><dt>Loyalty</dt><dd>{realmArmyLoyalty(focusedGroup)}/100</dd></div>
              </dl>}
              {focusedGroup.type === "fleet" && <dl className="context-facts">
                <div><dt>On board</dt><dd>{realmFleetTransportLoad(realm, focusedGroup.id)}/{realmFleetTransportCapacity(focusedGroup)} units</dd></div>
              </dl>}
            </div>
            <div className="realm-context-actions">
              <div className="realm-segments context-recruit">
              {focusedGroup.type === "army" && !realm.tutorial && !focusedGroup.dispatch && <Button primary
                onClick={() => setOverlay({ kind: "recruit-army", id: focusedGroup.id })}>Recruit</Button>}
              {focusedGroup.type === "army" && focusedGroup.dispatch && <Button onClick={() => send({ type: "stop-dispatch", armyId: focusedGroup.id })}>Cancel reinforcement march</Button>}
              <Button className="context-management" onClick={() => setOverlay({ kind: "roster", id: focusedGroup.id })}>
                Composition and transfers
              </Button>
              </div>
              {focusedGroup.type === "fleet" && <>
                <Button onClick={() => setOverlay({ kind: "fleet-ports", fleetId: focusedGroup.id })}>Ports and landings</Button>
                {canAct && realmFleetCargo(realm, focusedGroup.id).length > 0 && ownedFleetCount > 1 &&
                  <Button onClick={() => setOverlay({ kind: "fleet-cargo", fleetId: focusedGroup.id })}>Transfer to another fleet</Button>}
              </>}
              {focusedGroup.commanderId ? <Button className="context-commander" onClick={() => setOverlay({ kind: "hero", id: focusedGroup.commanderId })}>
                {focusedGroup.type === "army" && focusedGroup.faction === 1 && detailsTitle === "Gulka"
                  && <GulkaPortrait className="context-commander-portrait" decorative />}
                Commander <Icon name="arrow" />
              </Button> : <small>No commander</small>}
              {!realm.tutorial && focusedGroup.type === "army" && <div className="context-army-agents">
                {armyAgents.map((agent) => <Button key={agent.id} onClick={() => setOverlay({ kind: "agents", agentId: agent.id, armyId: focusedGroup.id })}>
                  <span className="agent-sign" aria-hidden="true">{agentSigns[agent.kind]}</span>
                  <span><b>{REALM_AGENT_RULES[agent.kind].name}</b><small>{agentSupport[agent.kind]}</small></span>
                </Button>)}
                <Button onClick={() => setOverlay({ kind: "agents", armyId: focusedGroup.id })}>Army agents <Icon name="arrow" /></Button>
              </div>}
              {tutorialActive && focusedGroup.type === "army" && realm.cities.find(({ id }) => id === "P03")?.owner === null &&
                <Button primary disabled={!canAct || focusedGroup.movement <= 0} onClick={() => {
                  const destination = atlas.provinces.find(({ id }) => id === "P03")!;
                  setFocus({ kind: "city", id: destination.id });
                  plan(focusedGroup, destination.gate, destination.id);
                }}>To Willow Ford <Icon name="arrow" /></Button>}
              {focusedGroup.type === "army" && focusedGroup.siegeCityId && <Button onClick={() => send({ type: "lift-siege", armyId: focusedGroup.id })}>Lift your siege</Button>}
              {!realm.tutorial && managedPort && <Button onClick={() => setOverlay({ kind: "port-security", portId: managedPort, groupId: focusedGroup.id })}>
                <Icon name="flag" /> Blockade mode
              </Button>}
              {focusedGroup.type === "fleet" && realm.blockades.some(({ fleetId }) => fleetId === focusedGroup.id)
                && <Button onClick={() => send({ type: "lift-blockade", fleetId: focusedGroup.id })}>Break blockade</Button>}
            </div>
          </> : <div className="realm-context-actions">
            <Button onClick={() => setOverlay({ kind: "council", id: focusedGroup.faction })}>Relations</Button>
            {selected && selected.type === focusedGroup.type && diplomaticStatus(realm.diplomacy, realm.player, focusedGroup.faction) === "war" && <>
              <Button disabled={!canAct || pointDistance(selected.position, focusedGroup.position) <= 8.00001}
                onClick={() => plan(selected, focusedGroup.position)}>Approach</Button>
              <Button primary disabled={!canAct || selected.movement < 10 || pointDistance(selected.position, focusedGroup.position) > 8.00001}
                onClick={() => send(selected.type === "army" ? { type: "engage", armyId: selected.id, targetId: focusedGroup.id }
                  : { type: "engage-fleet", fleetId: selected.id, targetId: focusedGroup.id })}>Start battle</Button>
            </>}
          </div>}
        </div>}

        {focusedAgent && <div className="realm-context-body">
          <p className="context-paper context-agent-status">{focusedAgent.faction === realm.player ? agentStatus(focusedAgent, realm) : "Detected"}</p>
          {focusedAgent.faction === realm.player && <Button onClick={() => {
            clearAgentRoute();
            setOverlay({ kind: "agents", agentId: focusedAgent.id });
          }}>{focusedAgent.armyId ? "Army service" : "Agent actions"}</Button>}
          {focusedAgent.faction !== realm.player && canAct && agents.some((agent) => agent.faction === realm.player
            && !agent.armyId && !agent.transit && agent.detainedBy === undefined) && <Button onClick={() => {
            clearAgentRoute();
            setOverlay({ kind: "agents", targetId: focusedAgent.id });
          }}><Icon name="crosshair" /> Counter-agent actions</Button>}
        </div>}
        {!focusedGroup && !province && (focus.kind === "bridge" || focus.kind === "ford") && <div className="realm-context-body"><p>The crossing keeps its position on the tactical map.</p>
          {ownArmy?.type === "army" && <Button disabled={!canAct} onClick={() => plan(ownArmy, focus.kind === "ford" ? willowFord : willowBridge)}>Plot route</Button>}</div>}
        {!focusedGroup && focus.kind === "enemy" && <p className="context-intel">Unit left your sight.</p>}

        {notice && <p className="notice realm-notice" role="status">{notice}</p>}
      </aside>;
}

function dockStatus(voyage: { income: number; reason: string } | null, port: boolean) {
  if (!port) return null;
  return <div><dt>Voyage</dt><dd>{voyage?.income ? `+${voyage.income} gold` : voyage?.reason === "blockade" ? "Blockade"
    : voyage?.reason === "damaged" ? "Dock damaged" : "Route closed"}</dd></div>;
}
