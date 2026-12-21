import { useState } from "react";
import {
  atlas, heroForGroup, REALM_AGENT_MISSIONS, REALM_AGENT_RULES, REALM_AGENT_SKILLS, realmAgentAttachmentError,
  realmAgentCounterMission, realmAgentList, realmAgentMissionQuote, realmAgentProgress, realmAgentRank, realmAgentRecruitQuote, realmAgentSkillQuote, realmAgentVoyageQuote, realmArmyOnLand, realmCitiesIntel,
} from "@crownmere/simulation";
import type { Point, RealmAgent, RealmAgentKind, RealmAgentMission, RealmAgentSkill, RealmState } from "@crownmere/simulation";
import { Icon } from "../icons";
import { intelOwnerName } from "./Intel";
import { Button, Dialog, factionName, provinceName } from "./ui";
import type { RealmSession } from "./useRealm";

const kinds: RealmAgentKind[] = ["ninja", "monk", "lawyer"];
const descriptions: Record<RealmAgentKind, string> = {
  ninja: "Разведывает города, создаёт сети, устраивает диверсии и устраняет обнаруженных агентов.",
  monk: "Укрепляет лояльность городов и может обратить чужого агента на свою сторону.",
  lawyer: "Арестовывает чужих агентов и подкупает города или отряды.",
};
const missions = Object.keys(REALM_AGENT_MISSIONS) as RealmAgentMission[];
const skills = Object.keys(REALM_AGENT_SKILLS) as RealmAgentSkill[];
const counterMissions: readonly RealmAgentMission[] = kinds.map(realmAgentCounterMission);
export const agentSigns: Record<RealmAgentKind, string> = { ninja: "◇", monk: "✧", lawyer: "§" };
export const agentSupport: Record<RealmAgentKind, string> = {
  ninja: "+10 ОП армии в начале хода",
  monk: "+6 к боевому духу отрядов",
  lawyer: "Снижает риск вражеской диверсии",
};

type Target = { id: string; label: string; point: Point; group: "city" | "army" | "agent" };
const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const roundMovement = (movement: number) => Math.floor(movement * 10) / 10;

function armyName(realm: RealmState, armyId: string) {
  return heroForGroup(realm.heroes, armyId)?.name ?? "Армия";
}

export function agentStatus(agent: RealmAgent, realm: RealmState) {
  if (agent.transit) return `В море · ${provinceName(agent.transit.toPortId)} · ходов ${agent.transit.remainingTurns}`;
  if (agent.detainedBy !== undefined) return `Под арестом · ${factionName(agent.detainedBy)}`;
  if (agent.armyId) return `При армии · ${armyName(realm, agent.armyId)} · уровень ${realmAgentRank(agent)}`;
  return `Уровень ${realmAgentRank(agent)} · ${roundMovement(agent.movement)} ОП`;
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
        label: `${heroForGroup(realm.heroes, group.id)?.name ?? "Армия"} · ${factionName(group.faction)}` })),
    ...realmAgentList(realm, viewer).filter((other) => other.faction !== viewer && !other.transit && other.detainedBy === undefined)
      .map((other): Target => ({ id: other.id, point: other.position, group: "agent",
        label: `${REALM_AGENT_RULES[other.kind].name} · ${factionName(other.faction)}${other.armyId ? " · при армии" : ""}` })),
  ];
}

function AgentMissions({ realm, agent, session, startTarget, againstAgent, canRoute, onRoute }: {
  realm: RealmState;
  agent: RealmAgent;
  session: RealmSession;
  startTarget?: string;
  againstAgent: boolean;
  canRoute: boolean;
  onRoute: (agent: RealmAgent, target?: Target) => void;
}) {
  const choices = missions.filter((mission) => REALM_AGENT_MISSIONS[mission].kind === agent.kind);
  const [pickedMission, setMission] = useState(againstAgent ? realmAgentCounterMission(agent.kind) : choices[0]);
  const [targetId, setTargetId] = useState(startTarget);
  const mission = choices.includes(pickedMission) ? pickedMission : choices[0];
  if (!mission) return null;
  const targetsArmy = mission === "bribe-army" || mission === "sabotage-army";
  const groups = counterMissions.includes(mission) ? ["agent"] : targetsArmy ? ["army"] : mission === "influence"
    ? ["city", "army"] : ["city"];
  const own = new Set(realm.cities.filter(({ owner }) => owner === realm.player).map(({ id }) => id));
  const ownArmies = new Set(realm.armies.filter(({ faction }) => faction === realm.player).map(({ id }) => id));
  const candidates = agentTargets(realm, realm.player).filter(({ id, group }) => groups.includes(group)
    && (!targetsArmy || !ownArmies.has(id))
    && (mission === "protect" ? own.has(id) : mission === "scout" || mission === "network" || mission === "bribe-city" ? !own.has(id) : true))
    .sort((a, b) => distance(a.point, agent.position) - distance(b.point, agent.position) || a.label.localeCompare(b.label, "ru"));
  const target = candidates.find(({ id }) => id === targetId) ?? candidates[0];
  const quote = target ? realmAgentMissionQuote(realm, agent.id, mission, target.id) : undefined;
  const networks = (realm.agentNetworks ?? []).filter((entry) => entry.agentId === agent.id && entry.faction === realm.player
    && entry.kind === "network" && entry.throughRound >= realm.round);
  return <section className="agent-pane">
    <div className="agent-fields">
      <label>Миссия<select aria-label="Миссия" value={mission} onChange={(event) => setMission(event.target.value as RealmAgentMission)}>
        {choices.map((kind) => <option key={kind} value={kind}>{REALM_AGENT_MISSIONS[kind].name}</option>)}
      </select></label>
      {target && <label>Цель<select aria-label="Цель" value={target.id} onChange={(event) => setTargetId(event.target.value)}>
        {candidates.map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.label}</option>)}
      </select></label>}
    </div>
    {!target ? <p>Поблизости нет известных целей.</p> : quote && <>
      <p>{quote.gold} золота · {quote.movement} ОП{quote.loyalty !== undefined && ` · Лояльность ${quote.loyalty}`}
        {quote.threshold !== undefined && `, предел для подкупа ${quote.threshold}`}</p>
      {quote.chance !== undefined && <p className="agent-mission-chance">Шанс успеха <strong>{quote.chance}%</strong></p>}
      {quote.error && <p className="city-intel-note">{quote.error}</p>}
      <div className="realm-segments">
        <Button disabled={!canRoute} onClick={() => onRoute(agent, target)}>К цели</Button>
        <Button primary disabled={Boolean(quote.error)} onClick={() => {
          session.send({ type: "agent-mission", agentId: agent.id, mission, targetId: target.id }, (next) => {
            const outcome = next.log.slice(realm.log.length).reverse().find(({ faction }) => faction === agent.faction);
            if (quote.chance !== undefined || counterMissions.includes(mission) || mission === "sabotage-army") {
              session.message(outcome?.text ?? "Итог операции записан в журнал.");
              return;
            }
            session.message(mission === "network" ? "Агентурная сеть создана."
              : mission === "scout" ? "Сведения о городе получены." : "Миссия выполнена.");
          });
        }}>Выполнить</Button>
      </div>
    </>}
    {networks.map(({ cityId, throughRound }) => <p key={cityId} className="city-intel-note">
      {provinceName(cityId)} · сеть действует до конца раунда {throughRound}
    </p>)}
  </section>;
}

function AgentSkills({ realm, agent, session }: { realm: RealmState; agent: RealmAgent; session: RealmSession }) {
  const progress = realmAgentProgress(agent);
  return <section className="agent-pane" aria-label="Навыки агента">
    <div className="agent-progress">
      <p>Уровень {progress.rank} · Опыт {progress.experience}{progress.nextExperience !== null && ` из ${progress.nextExperience}`}</p>
      <strong>Очков навыков {progress.available}</strong>
    </div>
    <div className="force-picker agent-skill-list">
      {skills.map((skill) => {
        const { name, description, maxLevel } = REALM_AGENT_SKILLS[skill];
        const level = progress.skills[skill];
        return <Button key={skill} disabled={Boolean(realmAgentSkillQuote(realm, agent.id, skill).error)}
          aria-label={`Развить навык «${name}» · уровень ${level} из ${maxLevel}`}
          onClick={() => session.send({ type: "learn-agent-skill", agentId: agent.id, skill }, () => session.message(`Навык «${name}» развит.`))}>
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
        if (session.send({ type: "detach-agent", agentId: agent.id })) session.message("Агент отделён. Маршрут доступен со следующего хода.");
      }}>Отделить от армии</Button>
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
      <label>Армия<select value={choice.army.id} onChange={(event) => setPickedArmy(event.target.value)}>
        {armies.map(({ army }) => <option key={army.id} value={army.id}>{armyName(realm, army.id)}</option>)}
      </select></label>
      {choice.error && <p className="city-intel-note">{choice.error}</p>}
      <Button primary disabled={Boolean(choice.error)} onClick={() => {
        if (session.send({ type: "attach-agent", agentId: agent.id, armyId: choice.army.id })) session.message("Агент в составе армии.");
      }}>Прикрепить к армии</Button>
    </> : <p className="city-intel-note">Нет своих армий на суше.</p>}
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
  const [agentId, select] = useState(() => {
    if (startAgent || !startTarget) return startAgent;
    if (!targetAgent) return agents.find(({ kind }) => kind === "ninja")?.id;
    return agents.filter(independent).map((agent) => ({ agent,
      quote: realmAgentMissionQuote(realm, agent.id, realmAgentCounterMission(agent.kind), targetAgent.id) }))
      .sort((a, b) => Number(Boolean(a.quote.error)) - Number(Boolean(b.quote.error))
        || (b.quote.chance ?? 0) - (a.quote.chance ?? 0)
        || distance(a.agent.position, targetAgent.position) - distance(b.agent.position, targetAgent.position))[0]?.agent.id;
  });
  const [tab, setTab] = useState<"agents" | "hire" | "voyage" | "support" | "skills">(startArmy ? "support" : "agents");
  const selected = agents.find(({ id }) => id === agentId);
  const heading = selected ? REALM_AGENT_RULES[selected.kind].name : "Агентура";
  const available = selected && !selected.transit && selected.detainedBy === undefined;
  const points = selected ? realmAgentProgress(selected).available : 0;
  const orders = realm.turn === realm.player && realm.phase === "orders";
  const canAct = Boolean(available && !selected.armyId && selected.movement > 0 && orders);
  return <Dialog title={tab === "hire" ? "Найм агентов" : heading} onClose={close} compact>
    <nav className="realm-segments" aria-label="Разделы агентуры">
      <Button aria-pressed={tab !== "hire"} onClick={() => { select(undefined); setTab(startArmy ? "support" : "agents"); }}>Агенты</Button>
      <Button aria-pressed={tab === "hire"} onClick={() => setTab("hire")}>Найм</Button>
    </nav>
    {tab === "hire" ? <AgentRecruitment realm={realm} session={session} /> : selected ? <>
      {tab !== "skills" && <p>{agentStatus(selected, realm)}</p>}
      <div className="realm-segments agent-actions">
        {available && !selected.armyId && <>
          <Button disabled={!canAct} onClick={() => onRoute(selected)}><Icon name="map" /> Маршрут</Button>
          <Button disabled={!canAct} aria-pressed={tab === "voyage"} onClick={() => setTab(tab === "voyage" ? "agents" : "voyage")}>
            <Icon name="flag" /> Морской рейс
          </Button>
          <Button aria-pressed={tab === "support"} onClick={() => setTab(tab === "support" ? "agents" : "support")}>
            <Icon name="guard" /> Служба в армии
          </Button>
        </>}
        <Button aria-pressed={tab === "skills"} onClick={() => setTab(tab === "skills" ? "agents" : "skills")}>
          Навыки{points > 0 && ` · ${points}`}
        </Button>
      </div>
      {tab === "skills" && <AgentSkills realm={realm} agent={selected} session={session} />}
      {tab !== "skills" && available && (selected.armyId || tab === "support") && <AgentAttachment key={selected.id}
        realm={realm} session={session} agent={selected} startArmy={startArmy} />}
      {canAct && tab === "voyage" && <AgentVoyages realm={realm} agent={selected} session={session} />}
      {available && !selected.armyId && tab === "agents" && <AgentMissions key={selected.id} realm={realm} agent={selected}
        startTarget={startTarget} againstAgent={Boolean(targetAgent)} canRoute={canAct} session={session} onRoute={onRoute} />}
    </> : <div className="force-picker">
      {targetAgent && <p className="city-intel-note">Цель · {REALM_AGENT_RULES[targetAgent.kind].name} · {factionName(targetAgent.faction)}</p>}
      {!agents.length && <p>Наймите агента, чтобы разведать чужие владения.</p>}
      {agents.map((agent) => <Button key={agent.id} onClick={() => select(agent.id)}>
        <span className="agent-sign" aria-hidden="true">{agentSigns[agent.kind]}</span>
        <span><b>{REALM_AGENT_RULES[agent.kind].name}</b><small>{agentStatus(agent, realm)}</small></span><Icon name="arrow" />
      </Button>)}
    </div>}
    {session.notice && <p role="status">{session.notice}</p>}
  </Dialog>;
}
