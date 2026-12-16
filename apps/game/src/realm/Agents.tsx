import { useState } from "react";
import {
  atlas, heroForGroup, REALM_AGENT_MISSIONS, REALM_AGENT_RULES, realmAgentList, realmAgentMissionQuote,
  realmAgentRank, realmAgentRecruitQuote, realmAgentVoyageQuote, realmArmyOnLand, realmCitiesIntel,
} from "@crownmere/simulation";
import type { Point, RealmAgent, RealmAgentKind, RealmAgentMission, RealmState } from "@crownmere/simulation";
import { Icon } from "../icons";
import { intelOwnerName } from "./Intel";
import { Button, Dialog, factionName, provinceName } from "./ui";
import type { RealmSession } from "./useRealm";

const kinds: RealmAgentKind[] = ["ninja", "monk", "lawyer"];
const descriptions: Record<RealmAgentKind, string> = {
  ninja: "Разведывает город и оставляет агентурную сеть.",
  monk: "Ведёт проповедь и укрепляет лояльность своих городов.",
  lawyer: "Арестовывает чужих агентов и подкупает города или отряды.",
};
const missions = Object.keys(REALM_AGENT_MISSIONS) as RealmAgentMission[];
export const agentSigns: Record<RealmAgentKind, string> = { ninja: "◇", monk: "✧", lawyer: "§" };

type Target = { id: string; label: string; point: Point; group: "city" | "army" | "agent" };
const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const roundMovement = (movement: number) => Math.floor(movement * 10) / 10;

export function agentStatus(agent: RealmAgent) {
  if (agent.transit) return `В море · ${provinceName(agent.transit.toPortId)} · ходов ${agent.transit.remainingTurns}`;
  if (agent.detainedBy !== undefined) return `Под арестом · ${factionName(agent.detainedBy)}`;
  return `Уровень ${realmAgentRank(agent)} · ${roundMovement(agent.movement)} ОП`;
}

function agentTargets(realm: RealmState, viewer: number): Target[] {
  const intel = realmCitiesIntel(realm, viewer);
  const observed = new Set((realm.seen[viewer] ?? []).filter(({ visible }) => visible).map(({ id }) => id));
  return [
    ...atlas.provinces.map((entry): Target => ({ id: entry.id, point: entry.gate, group: "city",
      label: `${entry.name} · ${intelOwnerName(intel[entry.id])}` })),
    ...realm.armies.filter((group) => realmArmyOnLand(group) && (group.faction === viewer || observed.has(group.id)))
      .map((group): Target => ({ id: group.id, point: group.position, group: "army",
        label: `${heroForGroup(realm.heroes, group.id)?.name ?? "Армия"} · ${factionName(group.faction)}` })),
    ...realmAgentList(realm, viewer).filter((other) => other.faction !== viewer && !other.transit && other.detainedBy === undefined)
      .map((other): Target => ({ id: other.id, point: other.position, group: "agent",
        label: `${REALM_AGENT_RULES[other.kind].name} · ${factionName(other.faction)}` })),
  ];
}

function AgentMissions({ realm, agent, session, startTarget, onRoute }: {
  realm: RealmState;
  agent: RealmAgent;
  session: RealmSession;
  startTarget?: string;
  onRoute: (agent: RealmAgent, target?: Target) => void;
}) {
  const choices = missions.filter((mission) => REALM_AGENT_MISSIONS[mission].kind === agent.kind);
  const [pickedMission, setMission] = useState(choices[0]);
  const [targetId, setTargetId] = useState(startTarget);
  const mission = choices.includes(pickedMission) ? pickedMission : choices[0];
  if (!mission) return null;
  const groups = mission === "arrest" ? ["agent"] : mission === "bribe-army" ? ["army"] : mission === "influence"
    ? ["city", "army"] : ["city"];
  const own = new Set(realm.cities.filter(({ owner }) => owner === realm.player).map(({ id }) => id));
  const candidates = agentTargets(realm, realm.player).filter(({ id, group }) => groups.includes(group)
    && (mission === "protect" ? own.has(id) : mission === "scout" || mission === "network" || mission === "bribe-city" ? !own.has(id) : true))
    .sort((a, b) => distance(a.point, agent.position) - distance(b.point, agent.position) || a.label.localeCompare(b.label, "ru"));
  const target = candidates.find(({ id }) => id === targetId) ?? candidates[0];
  const quote = target ? realmAgentMissionQuote(realm, agent.id, mission, target.id) : undefined;
  const networks = (realm.agentNetworks ?? []).filter((entry) => entry.agentId === agent.id && entry.faction === realm.player
    && entry.kind === "network" && entry.throughRound >= realm.round);
  return <section className="agent-pane">
    <div className="agent-fields">
      <label>Миссия<select value={mission} onChange={(event) => setMission(event.target.value as RealmAgentMission)}>
        {choices.map((kind) => <option key={kind} value={kind}>{REALM_AGENT_MISSIONS[kind].name}</option>)}
      </select></label>
      {target && <label>Цель<select value={target.id} onChange={(event) => setTargetId(event.target.value)}>
        {candidates.map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.label}</option>)}
      </select></label>}
    </div>
    {!target ? <p>Поблизости нет известных целей.</p> : quote && <>
      <p>{quote.gold} золота · {quote.movement} ОП{quote.loyalty !== undefined && ` · Лояльность ${quote.loyalty}`}
        {quote.threshold !== undefined && `, предел для подкупа ${quote.threshold}`}</p>
      {quote.error && <p className="city-intel-note">{quote.error}</p>}
      <div className="realm-segments">
        <Button onClick={() => onRoute(agent, target)}>К цели</Button>
        <Button primary disabled={Boolean(quote.error)} onClick={() => {
          if (session.send({ type: "agent-mission", agentId: agent.id, mission, targetId: target.id })) {
            session.message(mission === "network" ? "Агентурная сеть создана."
              : mission === "scout" ? "Сведения о городе получены." : "Миссия выполнена.");
          }
        }}>Выполнить</Button>
      </div>
    </>}
    {networks.map(({ cityId, throughRound }) => <p key={cityId} className="city-intel-note">
      {provinceName(cityId)} · сеть действует до конца раунда {throughRound}
    </p>)}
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
  if (!source || !target) return <p>Для рейса нужны два порта.</p>;
  const quote = realmAgentVoyageQuote(realm, agent.id, source.id, target.id);
  return <section className="agent-pane">
    <div className="agent-fields">
      <label>Отправление<select value={source.id} onChange={(event) => setFrom(event.target.value)}>
        {ports.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
      </select></label>
      <label>Назначение<select value={target.id} onChange={(event) => setTo(event.target.value)}>
        {destinations.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
      </select></label>
    </div>
    {quote.error ? <p className="city-intel-note">{quote.error}</p>
      : <p>{quote.gold} золота{quote.turns !== undefined && ` · Ходов в пути ${quote.turns}`}</p>}
    <Button primary disabled={Boolean(quote.error)} onClick={() => session.send({
      type: "agent-voyage", agentId: agent.id, fromPortId: source.id, toPortId: target.id,
    })}>Заказать рейс</Button>
  </section>;
}

function AgentRecruitment({ realm, session }: { realm: RealmState; session: RealmSession }) {
  const cities = realm.cities.filter(({ owner }) => owner === realm.player);
  const capital = atlas.factions.find(({ id }) => id === realm.player)?.capital;
  const [cityId, setCityId] = useState(capital ?? "");
  const city = cities.find(({ id }) => id === cityId) ?? cities[0];
  if (!city) return <p>Для найма нужно владение.</p>;
  return <section className="agent-pane">
    <label>Город найма<select value={city.id} onChange={(event) => setCityId(event.target.value)}>
      {cities.map(({ id }) => <option key={id} value={id}>{provinceName(id)}</option>)}
    </select></label>
    <div className="force-picker">
      {kinds.map((kind) => {
        const quote = realmAgentRecruitQuote(realm, city.id, kind);
        return <Button key={kind} disabled={Boolean(quote.error)} onClick={() => session.send({ type: "recruit-agent", cityId: city.id, kind })}>
          <span className="agent-sign" aria-hidden="true">{agentSigns[kind]}</span>
          <span><b>{REALM_AGENT_RULES[kind].name} · {quote.gold} золота</b><small>{descriptions[kind]}</small>
            {quote.error && <small>{quote.error}</small>}</span>
        </Button>;
      })}
    </div>
  </section>;
}

export function AgentsPanel({ realm, session, close, startAgent, startTarget, onRoute }: {
  realm: RealmState;
  session: RealmSession;
  close: () => void;
  startAgent?: string;
  startTarget?: string;
  onRoute: (agent: RealmAgent, target?: Target) => void;
}) {
  const agents = realmAgentList(realm, realm.player).filter(({ faction }) => faction === realm.player);
  const [agentId, select] = useState(startAgent ?? (startTarget ? agents.find(({ kind }) => kind === "ninja")?.id : undefined));
  const [tab, setTab] = useState<"agents" | "hire" | "voyage">("agents");
  const selected = agents.find(({ id }) => id === agentId);
  const heading = selected ? REALM_AGENT_RULES[selected.kind].name : "Агентура";
  const canAct = selected && !selected.transit && selected.detainedBy === undefined
    && selected.movement > 0 && realm.turn === realm.player && realm.phase === "orders";
  return <Dialog title={tab === "hire" ? "Найм агентов" : heading} onClose={close} compact>
    <nav className="realm-segments" aria-label="Разделы агентуры">
      <Button aria-pressed={tab === "agents"} onClick={() => { select(undefined); setTab("agents"); }}>Агенты</Button>
      <Button aria-pressed={tab === "hire"} onClick={() => setTab("hire")}>Найм</Button>
    </nav>
    {tab === "hire" ? <AgentRecruitment realm={realm} session={session} /> : selected ? <>
      <p>{agentStatus(selected)}</p>
      {canAct && <>
        <div className="realm-segments">
          <Button onClick={() => onRoute(selected)}><Icon name="map" /> Маршрут</Button>
          <Button aria-pressed={tab === "voyage"} onClick={() => setTab(tab === "voyage" ? "agents" : "voyage")}>
            <Icon name="flag" /> Морской рейс
          </Button>
        </div>
        {tab === "voyage" ? <AgentVoyages realm={realm} agent={selected} session={session} />
          : <AgentMissions key={selected.id} realm={realm} agent={selected} startTarget={startTarget} session={session} onRoute={onRoute} />}
      </>}
    </> : <div className="force-picker">
      {!agents.length && <p>Наймите агента, чтобы разведать чужие владения.</p>}
      {agents.map((agent) => <Button key={agent.id} onClick={() => select(agent.id)}>
        <span className="agent-sign" aria-hidden="true">{agentSigns[agent.kind]}</span>
        <span><b>{REALM_AGENT_RULES[agent.kind].name}</b><small>{agentStatus(agent)}</small></span><Icon name="arrow" />
      </Button>)}
    </div>}
    {session.notice && <p role="status">{session.notice}</p>}
  </Dialog>;
}
