import { useState } from "react";
import {
  atlas, heroForGroup, REALM_AGENT_MISSIONS, REALM_AGENT_RULES, REALM_AGENT_SKILLS, realmAgentAttachmentError,
  realmAgentCounterMission, realmAgentDiplomaticMission, realmAgentList, realmAgentMissionQuote, realmAgentProgress,
  realmAgentRank, realmAgentRecruitQuote, realmAgentSkillQuote, realmAgentVoyageQuote, realmArmyOnLand, realmCitiesIntel,
  realmDiplomaticLeads, realmDiplomaticOperationResults, realmVisibleLog,
} from "@crownmere/simulation";
import type { Point, RealmAgent, RealmAgentKind, RealmAgentMission, RealmAgentSkill, RealmState } from "@crownmere/simulation";
import { Icon } from "../icons";
import { intelOwnerName } from "./Intel";
import { Button, Crest, Dialog, factionName, provinceName } from "./ui";
import type { RealmSession } from "./useRealm";
import "./agent-intel.css";

const kinds: RealmAgentKind[] = ["ninja", "monk", "lawyer"];
const descriptions: Record<RealmAgentKind, string> = {
  ninja: "Builds networks, sabotages and interrogates diplomats using intelligence.",
  monk: "Strengthens city loyalty, converts agents and persuades diplomats to talk.",
  lawyer: "Arrests agents and bribes cities, armies and diplomats.",
};
const missions = Object.keys(REALM_AGENT_MISSIONS) as RealmAgentMission[];
const skills = Object.keys(REALM_AGENT_SKILLS) as RealmAgentSkill[];
const counterMissions: readonly RealmAgentMission[] = kinds.map(realmAgentCounterMission);
export const agentSigns: Record<RealmAgentKind, string> = { ninja: "◇", monk: "✧", lawyer: "§" };
export const agentSupport: Record<RealmAgentKind, string> = {
  ninja: "+10 army movement at turn start",
  monk: "+6 unit morale",
  lawyer: "Reduces enemy sabotage risk",
};

type Target = { id: string; label: string; point: Point; group: "city" | "army" | "agent" | "diplomat" };
type DiplomaticLead = ReturnType<typeof realmDiplomaticLeads>[number];
type DiplomaticResult = ReturnType<typeof realmDiplomaticOperationResults>[number];
type MissionQuote = ReturnType<typeof realmAgentMissionQuote>;
const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const roundMovement = (movement: number) => Math.floor(movement * 10) / 10;
const operationOutcomes: Record<DiplomaticResult["outcome"], string> = {
  full: "Full intelligence acquired",
  partial: "Partial intelligence acquired",
  escape: "Agent escaped",
  death: "Agent died",
  failed: "No intelligence acquired",
};
const leadParties = ({ parties }: Pick<DiplomaticLead, "parties">) => parties.map(factionName).join(" · ");

function LeadParties({ parties }: Pick<DiplomaticLead, "parties">) {
  return <div className="agent-intel-parties">
    {parties.map((id) => <span key={id}><Crest id={id} />{factionName(id)}</span>)}
  </div>;
}

function OperationReport({ result }: { result: DiplomaticResult }) {
  const found = result.outcome === "full" || result.outcome === "partial";
  return <article className="agent-intel-report" data-outcome={result.outcome}>
    <div><strong>{operationOutcomes[result.outcome]}</strong><small>Round {result.round} · {provinceName(result.cityId)}</small></div>
    <p>{leadParties(result)} · {REALM_AGENT_MISSIONS[result.mission].name}</p>
    {found && <small>Open Relations to review the intelligence.</small>}
  </article>;
}

function DiplomaticIntelligence({ realm, leads, results, onChoose }: {
  realm: RealmState;
  leads: readonly DiplomaticLead[];
  results: readonly DiplomaticResult[];
  onChoose: (id: string) => void;
}) {
  const networks = (realm.agentNetworks ?? []).filter(({ faction, kind, throughRound }) =>
    faction === realm.player && kind === "network" && throughRound >= realm.round);
  return <section className="agent-intelligence" aria-label={"Diplomatic intelligence"}>
    <header>
      <h3>Negotiation leads</h3>
      <p>Your network detects meetings in the city. Send an agent to a diplomat to learn the terms.</p>
    </header>
    {leads.length ? <ul className="agent-intel-list">
      {leads.map((lead) => <li className="agent-intel-lead" key={lead.id}>
        <div className="agent-intel-site"><strong>{provinceName(lead.cityId)}</strong><small>{`Lead valid through round ${lead.throughRound}`}</small></div>
        <LeadParties parties={lead.parties} />
        <div className="agent-intel-choose">
          <small>{`Observed in round ${lead.observedRound}`}</small>
          <Button aria-label={`Select agent · ${leadParties(lead)} · ${provinceName(lead.cityId)}`} onClick={() => onChoose(lead.id)}>
            Select agent <Icon name="arrow" />
          </Button>
        </div>
      </li>)}
    </ul> : <p className="agent-intel-empty">{networks.length ? "Networks have found no negotiations yet." : "No leads yet. Establish a ninja network in a foreign city."}</p>}
    {results.length > 0 && <section className="agent-intel-reports" aria-label={"Agent reports"}>
      <h3>Agent reports</h3>
      {results.map((result) => <OperationReport key={result.id} result={result} />)}
    </section>}
    {networks.length > 0 && <details className="agent-intel-networks">
      <summary>Active networks · {networks.length}</summary>
      <ul className="agent-intel-list">
        {networks.map(({ agentId, cityId, throughRound }) => <li key={`${agentId}/${cityId}`}>
          <strong>{provinceName(cityId)}</strong><span>Until round end {throughRound}</span>
        </li>)}
      </ul>
    </details>}
  </section>;
}

function DiplomaticForecast({ quote }: { quote: MissionQuote }) {
  if (quote.chance === undefined) return null;
  const outcomes = [
    ["Full intelligence", quote.fullChance],
    ["Partial intelligence", quote.fullChance === undefined ? undefined : quote.chance - quote.fullChance],
    ["Ninja exposed but escapes", quote.escapeChance],
    ["Ninja dies", quote.deathChance],
    ["No intelligence acquired", 100 - quote.chance - (quote.escapeChance ?? 0) - (quote.deathChance ?? 0)],
  ] as const;
  return <section className="agent-intel-forecast" aria-label={"Operation forecast"}>
    <div><h3>Chance to obtain intelligence</h3><strong>{quote.chance}%</strong></div>
    <dl>{outcomes.map(([label, chance]) => typeof chance === "number" && chance > 0 && <div key={label}>
      <dt>{label}</dt><dd>{chance}%</dd>
    </div>)}</dl>
    {quote.factors && quote.factors.length > 0 && <details className="agent-intel-factors">
      <summary>Chance modifiers</summary>
      <dl>{quote.factors.map(({ label, value }) => <div key={label}>
        <dt>{label}</dt><dd data-effect={Math.sign(value)}>{`${value > 0 ? `+${value}` : value} pp`}</dd>
      </div>)}</dl>
    </details>}
  </section>;
}

function armyName(realm: RealmState, armyId: string) {
  return heroForGroup(realm.heroes, armyId)?.name ?? "Army";
}

export function agentStatus(agent: RealmAgent, realm: RealmState) {
  if (agent.transit) return `At sea · ${provinceName(agent.transit.toPortId)} · ${agent.transit.remainingTurns} turns`;
  if (agent.detainedBy !== undefined) return `Under arrest · ${factionName(agent.detainedBy)}`;
  if (agent.armyId) return `With army · ${armyName(realm, agent.armyId)} · level ${realmAgentRank(agent)}`;
  return `Level ${realmAgentRank(agent)} · ${roundMovement(agent.movement)} MP`;
}

function independent(agent: RealmAgent) {
  return !agent.armyId && !agent.transit && agent.detainedBy === undefined;
}

function agentTargets(realm: RealmState, viewer: number): Target[] {
  const intel = realmCitiesIntel(realm, viewer);
  const observed = new Set((realm.seen[viewer] ?? []).filter(({ visible }) => visible).map(({ id }) => id));
  return [
    ...atlas.provinces.map((entry): Target => ({ id: entry.id, point: entry.gate, group: "city",
      label: `${entry.name} · ${intelOwnerName(intel[entry.id])}` })),
    ...realm.armies.filter((group) => realmArmyOnLand(group) && (group.faction === viewer || observed.has(group.id)))
      .map((group): Target => ({ id: group.id, point: group.position, group: "army",
        label: `${heroForGroup(realm.heroes, group.id)?.name ?? "Army"} · ${factionName(group.faction)}` })),
    ...realmAgentList(realm, viewer).filter((other) => other.faction !== viewer && !other.transit && other.detainedBy === undefined)
      .map((other): Target => ({ id: other.id, point: other.position, group: "agent",
        label: `${REALM_AGENT_RULES[other.kind].name} · ${factionName(other.faction)}${other.armyId ? " · attached to army" : ""}` })),
  ];
}

function AgentMissions({ realm, agent, session, startTarget, startLeadId, leads, result, againstAgent, canRoute, onRoute }: {
  realm: RealmState;
  agent: RealmAgent;
  session: RealmSession;
  startTarget?: string;
  startLeadId?: string;
  leads: readonly DiplomaticLead[];
  result?: DiplomaticResult;
  againstAgent: boolean;
  canRoute: boolean;
  onRoute: (agent: RealmAgent, target?: Target) => void;
}) {
  const diplomaticMission = realmAgentDiplomaticMission(agent.kind);
  const [pickedMission, setMission] = useState<RealmAgentMission | undefined>(
    startLeadId ? diplomaticMission : againstAgent ? realmAgentCounterMission(agent.kind) : undefined);
  const [targetId, setTargetId] = useState(startLeadId ?? startTarget);
  const choices = missions.filter((kind) => REALM_AGENT_MISSIONS[kind].kind === agent.kind
    && (kind !== diplomaticMission || leads.length > 0 || pickedMission === diplomaticMission));
  const mission = pickedMission && choices.includes(pickedMission) ? pickedMission : choices[0];
  if (!mission) return null;
  const diplomatic = mission === diplomaticMission;
  const targetsArmy = mission === "bribe-army" || mission === "sabotage-army";
  const groups = counterMissions.includes(mission) ? ["agent"] : targetsArmy ? ["army"] : mission === "influence"
    ? ["city", "army"] : ["city"];
  const own = new Set(realm.cities.filter(({ owner }) => owner === realm.player).map(({ id }) => id));
  const ownArmies = new Set(realm.armies.filter(({ faction }) => faction === realm.player).map(({ id }) => id));
  const candidates = (diplomatic ? leads.flatMap((lead): Target[] => {
    const city = atlas.provinces.find(({ id }) => id === lead.cityId);
    return city ? [{ id: lead.id, point: city.gate, group: "diplomat", label: `${city.name} · ${leadParties(lead)}` }] : [];
  }) : agentTargets(realm, realm.player).filter(({ id, group }) => groups.includes(group)
    && (!targetsArmy || !ownArmies.has(id))
    && (mission === "protect" ? own.has(id) : mission === "scout" || mission === "network" || mission === "bribe-city" ? !own.has(id) : true)))
    .sort((a, b) => distance(a.point, agent.position) - distance(b.point, agent.position) || a.label.localeCompare(b.label, "ru"));
  const target = candidates.find(({ id }) => id === targetId) ?? (diplomatic && targetId ? undefined : candidates[0]);
  const quote = target ? realmAgentMissionQuote(realm, agent.id, mission, target.id) : undefined;
  const networks = (realm.agentNetworks ?? []).filter((entry) => entry.agentId === agent.id && entry.faction === realm.player
    && entry.kind === "network" && entry.throughRound >= realm.round);
  return <section className="agent-pane">
    <div className="agent-fields">
      <label>Mission<select aria-label={"Mission"} value={mission} onChange={(event) => {
        const next = event.target.value as RealmAgentMission;
        setMission(next);
        setTargetId(next === diplomaticMission ? startLeadId : startTarget);
      }}>
        {choices.map((kind) => <option key={kind} value={kind}>{REALM_AGENT_MISSIONS[kind].name}</option>)}
      </select></label>
      {candidates.length > 0 && <label>Target<select aria-label={"Target"} value={target?.id ?? ""} onChange={(event) => setTargetId(event.target.value)}>
        {!target && <option value="" disabled>Select target</option>}
        {candidates.map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.label}</option>)}
      </select></label>}
    </div>
    {!target ? <p className="city-intel-note">{diplomatic ? (candidates.length ? "Select another lead." : "No active leads.")
      : "No known targets nearby."}</p> : quote && <>
      <p>{`${quote.gold} gold`} · {`${quote.movement} MP`}{quote.loyalty !== undefined && ` · Loyalty ${quote.loyalty}`}
        {quote.threshold !== undefined && `, bribery threshold ${quote.threshold}`}</p>
      {diplomatic ? <DiplomaticForecast quote={quote} /> : quote.chance !== undefined &&
        <p className="agent-mission-chance">Success chance <strong>{quote.chance}%</strong></p>}
      {quote.error && <p className="city-intel-note">{quote.error}</p>}
      <div className="realm-segments">
        <Button disabled={!canRoute} onClick={() => onRoute(agent, target)}>To target</Button>
        <Button primary disabled={Boolean(quote.error)} onClick={() => {
          session.send({ type: "agent-mission", agentId: agent.id, mission, targetId: target.id }, (next) => {
            if (diplomatic) {
              const report = realmDiplomaticOperationResults(next, agent.faction).find(({ agentId, leadId }) => agentId === agent.id && leadId === target.id);
              session.message(report ? `${operationOutcomes[report.outcome]}.` : "Operation result logged.");
              return;
            }
            const lastSequence = realm.log.at(-1)?.sequence ?? 0;
            const outcome = realmVisibleLog(next, agent.faction).reverse().find(({ sequence, faction }) => sequence > lastSequence && faction === agent.faction);
            if (quote.chance !== undefined || counterMissions.includes(mission) || mission === "sabotage-army") {
              session.message(outcome?.text ?? "Operation result logged.");
              return;
            }
            session.message(mission === "network" ? "Network established."
              : mission === "scout" ? "City intelligence acquired." : "Mission completed.");
          });
        }}>Execute</Button>
      </div>
    </>}
    {diplomatic && result && <OperationReport result={result} />}
    {networks.map(({ cityId, throughRound }) => <p key={cityId} className="city-intel-note">
      {provinceName(cityId)}{` · network lasts through round ${throughRound}`}
    </p>)}
  </section>;
}

function AgentSkills({ realm, agent, session }: { realm: RealmState; agent: RealmAgent; session: RealmSession }) {
  const progress = realmAgentProgress(agent);
  return <section className="agent-pane" aria-label={"Agent skills"}>
    <div className="agent-progress">
      <p>Level {progress.rank} · Experience {progress.experience}{progress.nextExperience !== null && `  of ${progress.nextExperience}`}</p>
      <strong>Skill points {progress.available}</strong>
    </div>
    <div className="force-picker agent-skill-list">
      {skills.map((skill) => {
        const { name, description, maxLevel } = REALM_AGENT_SKILLS[skill];
        const level = progress.skills[skill];
        return <Button key={skill} disabled={Boolean(realmAgentSkillQuote(realm, agent.id, skill).error)}
          aria-label={`Improve ${name} · level ${level} of ${maxLevel}`}
          onClick={() => session.send({ type: "learn-agent-skill", agentId: agent.id, skill }, () => session.message(`${name} skill improved.`))}>
          <span><b>{name}</b><small>{description}</small></span><strong>{level}/{maxLevel}</strong>
        </Button>;
      })}
    </div>
  </section>;
}

function AgentAttachment({ realm, agent, session, startArmy }: {
  realm: RealmState; agent: RealmAgent; session: RealmSession; startArmy?: string;
}) {
  const [pickedArmy, setPickedArmy] = useState(startArmy);
  if (agent.armyId) {
    const error = realmAgentAttachmentError(realm, agent.id);
    return <section className="agent-pane agent-support">
      <p>{agentSupport[agent.kind]}</p>
      <Button disabled={Boolean(error)} onClick={() => {
        if (session.send({ type: "detach-agent", agentId: agent.id })) session.message("Agent detached. Route available next turn.");
      }}>Detach from army</Button>
      {error && <p className="city-intel-note">{error}</p>}
    </section>;
  }
  const armies = realm.armies.filter((army) => army.faction === realm.player && realmArmyOnLand(army))
    .map((army) => ({ army, error: realmAgentAttachmentError(realm, agent.id, army.id) }))
    .sort((a, b) => Number(Boolean(a.error)) - Number(Boolean(b.error))
      || distance(agent.position, a.army.position) - distance(agent.position, b.army.position));
  const choice = armies.find(({ army }) => army.id === pickedArmy) ?? armies[0];
  return <section className="agent-pane agent-support">
    <p>{agentSupport[agent.kind]}</p>
    {choice ? <>
      <label>Army<select value={choice.army.id} onChange={(event) => setPickedArmy(event.target.value)}>
        {armies.map(({ army }) => <option key={army.id} value={army.id}>{armyName(realm, army.id)}</option>)}
      </select></label>
      {choice.error && <p className="city-intel-note">{choice.error}</p>}
      <Button primary disabled={Boolean(choice.error)} onClick={() => {
        if (session.send({ type: "attach-agent", agentId: agent.id, armyId: choice.army.id })) session.message("Agent attached to army.");
      }}>Attach to army</Button>
    </> : <p className="city-intel-note">No friendly land armies.</p>}
  </section>;
}

function AgentVoyages({ realm, agent, session }: { realm: RealmState; agent: RealmAgent; session: RealmSession }) {
  const ports = atlas.provinces.filter(({ dock }) => dock);
  const [fromId, setFrom] = useState("");
  const [toId, setTo] = useState("");
  const source = ports.find(({ id }) => id === fromId)
    ?? [...ports].sort((a, b) => distance(agent.position, a.gate) - distance(agent.position, b.gate))[0];
  const destinations = ports.filter(({ id }) => id !== source?.id);
  const target = destinations.find(({ id }) => id === toId) ?? destinations[0];
  if (!source || !target) return <p>A voyage requires two ports.</p>;
  const quote = realmAgentVoyageQuote(realm, agent.id, source.id, target.id);
  return <section className="agent-pane">
    <div className="agent-fields">
      <label>Departure<select value={source.id} onChange={(event) => setFrom(event.target.value)}>
        {ports.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
      </select></label>
      <label>Destination<select value={target.id} onChange={(event) => setTo(event.target.value)}>
        {destinations.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
      </select></label>
    </div>
    {quote.error ? <p className="city-intel-note">{quote.error}</p>
      : <p>{quote.gold} gold{quote.turns !== undefined && `  · Travel time ${quote.turns} turns`}</p>}
    <Button primary disabled={Boolean(quote.error)} onClick={() => session.send({
      type: "agent-voyage", agentId: agent.id, fromPortId: source.id, toPortId: target.id,
    })}>Book voyage</Button>
  </section>;
}

function AgentRecruitment({ realm, session }: { realm: RealmState; session: RealmSession }) {
  const cities = realm.cities.filter(({ owner }) => owner === realm.player);
  const capital = atlas.factions.find(({ id }) => id === realm.player)?.capital;
  const [cityId, setCityId] = useState(capital ?? "");
  const city = cities.find(({ id }) => id === cityId) ?? cities[0];
  if (!city) return <p>Recruitment requires a territory.</p>;
  return <section className="agent-pane">
    <label>Recruitment city<select value={city.id} onChange={(event) => setCityId(event.target.value)}>
      {cities.map(({ id }) => <option key={id} value={id}>{provinceName(id)}</option>)}
    </select></label>
    <div className="force-picker">
      {kinds.map((kind) => {
        const quote = realmAgentRecruitQuote(realm, city.id, kind);
        return <Button key={kind} disabled={Boolean(quote.error)} onClick={() => session.send({ type: "recruit-agent", cityId: city.id, kind })}>
          <span className="agent-sign" aria-hidden="true">{agentSigns[kind]}</span>
          <span><b>{REALM_AGENT_RULES[kind].name} · {quote.gold} gold</b><small>{descriptions[kind]}</small>
            {quote.error && <small>{quote.error}</small>}</span>
        </Button>;
      })}
    </div>
  </section>;
}

export function AgentsPanel({ realm, session, close, startAgent, startTarget, startArmy, onRoute }: {
  realm: RealmState;
  session: RealmSession;
  close: () => void;
  startAgent?: string;
  startTarget?: string;
  startArmy?: string;
  onRoute: (agent: RealmAgent, target?: Target) => void;
}) {
  const visibleAgents = realmAgentList(realm, realm.player);
  const agents = visibleAgents.filter(({ faction }) => faction === realm.player);
  const targetAgent = visibleAgents.find(({ id, faction }) => id === startTarget && faction !== realm.player);
  const leads = realmDiplomaticLeads(realm);
  const results = realmDiplomaticOperationResults(realm);
  const [leadId, setLeadId] = useState<string>();
  const lead = leads.find(({ id }) => id === leadId);
  const [agentId, select] = useState(() => {
    if (startAgent || !startTarget) return startAgent;
    if (!targetAgent) return agents.find(({ kind }) => kind === "ninja")?.id;
    return agents.filter(independent).map((agent) => ({ agent,
      quote: realmAgentMissionQuote(realm, agent.id, realmAgentCounterMission(agent.kind), targetAgent.id) }))
      .sort((a, b) => Number(Boolean(a.quote.error)) - Number(Boolean(b.quote.error))
        || (b.quote.chance ?? 0) - (a.quote.chance ?? 0)
        || distance(a.agent.position, targetAgent.position) - distance(b.agent.position, targetAgent.position))[0]?.agent.id;
  });
  const [tab, setTab] = useState<"agents" | "intel" | "hire" | "voyage" | "support" | "skills">(startArmy ? "support" : "agents");
  const selected = agents.find(({ id }) => id === agentId);
  const operationReport = results.find((result) => result.agentId === agentId && (!leadId || result.leadId === leadId));
  const heading = tab === "hire" ? "Recruit agents" : tab === "intel" ? "Diplomatic intelligence"
    : selected ? REALM_AGENT_RULES[selected.kind].name : lead ? "Operation agent" : "Intelligence";
  const available = selected && !selected.transit && selected.detainedBy === undefined;
  const points = selected ? realmAgentProgress(selected).available : 0;
  const orders = realm.turn === realm.player && realm.phase === "orders";
  const canAct = Boolean(available && !selected.armyId && selected.movement > 0 && orders);
  const candidates = lead ? agents.filter(independent).map((agent) => {
    const mission = realmAgentDiplomaticMission(agent.kind);
    return { agent, mission, quote: realmAgentMissionQuote(realm, agent.id, mission, lead.id) };
  }).sort((a, b) => Number(Boolean(a.quote.error)) - Number(Boolean(b.quote.error))
    || (b.quote.chance ?? 0) - (a.quote.chance ?? 0)) : [];
  return <Dialog title={heading} onClose={close} compact>
    <nav className="realm-segments agent-main-tabs" aria-label={"Intelligence sections"}>
      <Button aria-pressed={tab !== "hire" && tab !== "intel"} onClick={() => {
        select(undefined);
        setLeadId(undefined);
        setTab(startArmy ? "support" : "agents");
      }}>Agents</Button>
      <Button aria-pressed={tab === "intel"} onClick={() => setTab("intel")}>
        Intelligence{leads.length > 0 && <span className="agent-intel-badge">{leads.length}</span>}
      </Button>
      <Button aria-pressed={tab === "hire"} onClick={() => setTab("hire")}>Recruitment</Button>
    </nav>
    {tab === "intel" ? <DiplomaticIntelligence realm={realm} leads={leads} results={results} onChoose={(id) => {
      setLeadId(id);
      select(undefined);
      setTab("agents");
    }} /> : tab === "hire" ? <AgentRecruitment realm={realm} session={session} /> : selected ? <>
      {tab !== "skills" && <p>{agentStatus(selected, realm)}</p>}
      <div className="realm-segments agent-actions">
        {available && !selected.armyId && <>
          <Button disabled={!canAct} onClick={() => onRoute(selected)}><Icon name="map" /> Route</Button>
          <Button disabled={!canAct} aria-pressed={tab === "voyage"} onClick={() => setTab(tab === "voyage" ? "agents" : "voyage")}>
            <Icon name="flag" /> Sea voyage
          </Button>
          <Button aria-pressed={tab === "support"} onClick={() => setTab(tab === "support" ? "agents" : "support")}>
            <Icon name="guard" /> Army service
          </Button>
        </>}
        <Button aria-pressed={tab === "skills"} onClick={() => setTab(tab === "skills" ? "agents" : "skills")}>
          Skills{points > 0 && ` · ${points}`}
        </Button>
      </div>
      {tab === "skills" && <AgentSkills realm={realm} agent={selected} session={session} />}
      {tab !== "skills" && available && (selected.armyId || tab === "support") && <AgentAttachment key={selected.id}
        realm={realm} session={session} agent={selected} startArmy={startArmy} />}
      {canAct && tab === "voyage" && <AgentVoyages realm={realm} agent={selected} session={session} />}
      {tab === "agents" && (available && !selected.armyId ? <AgentMissions key={`${selected.id}/${leadId ?? ""}`} realm={realm} agent={selected}
        startTarget={startTarget} startLeadId={leadId} leads={leads} result={operationReport}
        againstAgent={Boolean(targetAgent)} canRoute={canAct} session={session} onRoute={onRoute} />
        : operationReport && <OperationReport result={operationReport} />)}
    </> : lead ? <section className="agent-intelligence" aria-label={"Select diplomatic agent"}>
      <div className="agent-intel-site"><strong>{provinceName(lead.cityId)}</strong><small>{`Lead valid through round ${lead.throughRound}`}</small></div>
      <LeadParties parties={lead.parties} />
      {candidates.length ? <div className="force-picker agent-intel-agents">
        {candidates.map(({ agent, mission, quote }) => <Button key={agent.id} onClick={() => select(agent.id)}>
          <span className="agent-sign" aria-hidden="true">{agentSigns[agent.kind]}</span>
          <span><b>{REALM_AGENT_RULES[agent.kind].name} · {REALM_AGENT_MISSIONS[mission].name}</b>
            <small>{agentStatus(agent, realm)}{quote.error ? ` · ${quote.error}` : quote.chance === undefined ? "" : `  · Chance ${quote.chance}%`}</small></span>
          <Icon name="arrow" />
        </Button>)}
      </div> : <p className="agent-intel-empty">Operation requires an agent not attached, sailing or detained.</p>}
    </section> : <div className="force-picker">
      {operationReport && <OperationReport result={operationReport} />}
      {targetAgent && <p className="city-intel-note">Target · {REALM_AGENT_RULES[targetAgent.kind].name} · {factionName(targetAgent.faction)}</p>}
      {!agents.length && <p>Recruit an agent to scout foreign lands.</p>}
      {agents.map((agent) => <Button key={agent.id} onClick={() => select(agent.id)}>
        <span className="agent-sign" aria-hidden="true">{agentSigns[agent.kind]}</span>
        <span><b>{REALM_AGENT_RULES[agent.kind].name}</b><small>{agentStatus(agent, realm)}</small></span><Icon name="arrow" />
      </Button>)}
    </div>}
    {session.notice && <p role="status">{session.notice}</p>}
  </Dialog>;
}
