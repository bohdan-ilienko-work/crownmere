import { useState } from "react";
import {
  cityPortCondition, diplomaticStatus, heroForGroup, portBlockadeFoodPayment, portBlockadeGoldShare, portBlockadeRationCost,
  realmArmyOnLand, realmCityIntel, realmLandPortBlockadeAvailability, realmPortBlockadeProblem, realmPortBlockaders, realmPortReliefProblem,
} from "@crownmere/simulation";
import type { RealmState } from "@crownmere/simulation";
import { Icon } from "../icons";
import { Button, Crest, Dialog, factionName, provinceName } from "./ui";
import type { RealmSession } from "./useRealm";
import "./port-security.css";

type Blockader = ReturnType<typeof realmPortBlockaders>[number];
type Policy = Blockader["policy"];

const policies: Record<Policy, { title: string; detail: string }> = {
  closed: { title: "Close port", detail: `Voyages stop. City food consumption rises by ${portBlockadeRationCost} per turn.` },
  tribute: { title: "Collect toll", detail: `Voyages continue. Blockaders receive ${portBlockadeGoldShare * 100}% of port gold income.` },
  food: { title: "Demand supplies", detail: `Voyages continue. Blockaders take up to ${portBlockadeFoodPayment} food per turn.` },
};
const modes = Object.keys(policies) as Policy[];

function PolicyPicker({ value, onChange, disabled }: { value: Policy; onChange: (value: Policy) => void; disabled?: boolean }) {
  return <div className="port-policy">
    <div role="group" aria-label={"Blockade mode"} className="realm-segments">
      {modes.map((mode) => <Button key={mode} disabled={disabled} aria-pressed={mode === value} onClick={() => onChange(mode)}>
        {policies[mode].title}
      </Button>)}
    </div>
    <small>{policies[value].detail}</small>
  </div>;
}

function currentPolicyLabel(policy: Policy) {
  return policy === "closed" ? "Port closed" : policy === "tribute" ? "Collecting toll" : "Taking supplies";
}

export function portBlockadeLabel(blockaders: readonly Blockader[]) {
  if (!blockaders.length) return "Port and voyages";
  const land = blockaders.some(({ kind }) => kind === "land");
  const sea = blockaders.some(({ kind }) => kind === "sea");
  return land && sea ? "Land and sea blockade" : land ? "Land blockade" : "Naval blockade";
}

function orderLabel(realm: RealmState, id: string, fleet: boolean, garrison = false) {
  const commander = heroForGroup(realm.heroes, id)?.name;
  if (garrison) return commander ? `Sortie · ${commander}` : "Garrison sortie";
  return commander ?? `${fleet ? "Fleet" : "Army"} ${id.split("-").at(-1)}`;
}

function StartBlockade({ realm, portId, kind, preferred, canAct, session }: {
  realm: RealmState; portId: string; kind: Blockader["kind"]; preferred?: string; canAct: boolean; session: RealmSession;
}) {
  const [picked, setPicked] = useState(preferred);
  const [policy, setPolicy] = useState<Policy>("closed");
  const sea = kind === "sea";
  const groups = sea ? realm.fleets.filter(({ held }) => !held) : realm.armies.filter(realmArmyOnLand);
  const choices = groups.filter(({ faction }) => faction === realm.player).map(({ id }) => ({
    id, problem: sea ? realmPortBlockadeProblem(realm, portId, id) : realmLandPortBlockadeAvailability(realm, id, portId),
  }))
    .sort((a, b) => Number(Boolean(a.problem)) - Number(Boolean(b.problem)));
  const option = choices.find(({ id }) => id === picked) ?? choices[0];
  if (!option) return null;
  const title = sea ? "Start naval blockade" : "Start land blockade";
  return <section className="port-security-block" aria-label={title}>
    <h3>{title}</h3>
    {choices.length > 1 ? <label>{sea ? "Fleet" : "Army"}<select aria-label={sea ? "Blockade fleet" : "Blockade army"}
      value={option.id} onChange={(event) => setPicked(event.target.value)}>
      {choices.map(({ id }) => <option value={id} key={id}>{orderLabel(realm, id, sea)}</option>)}
    </select></label> : <strong>{orderLabel(realm, option.id, sea)}</strong>}
    <PolicyPicker value={policy} onChange={setPolicy} disabled={!canAct} />
    {option.problem && <p className="port-security-reason">{option.problem}</p>}
    <Button primary disabled={!canAct || Boolean(option.problem)} onClick={() => session.send(sea
      ? { type: "blockade", portId, fleetId: option.id, policy } : { type: "blockade-land", portId, armyId: option.id, policy })}>
      Begin blockade <Icon name="flag" />
    </Button>
  </section>;
}

function ReliefOrder({ realm, blockader, portId, preferred, canAct, session, close }: {
  realm: RealmState; blockader: Blockader; portId: string; preferred?: string; canAct: boolean; session: RealmSession; close: () => void;
}) {
  const [picked, setPicked] = useState(preferred);
  const garrison = realm.cities.find(({ id }) => id === portId)?.armyId;
  const groups = blockader.kind === "sea" ? realm.fleets.filter(({ held }) => !held) : realm.armies.filter(realmArmyOnLand);
  const choices = groups.filter(({ faction }) => faction === realm.player).map((group) => ({
    group, problem: realmPortReliefProblem(realm, portId, group.id, blockader.groupId),
  })).sort((a, b) => Number(Boolean(a.problem)) - Number(Boolean(b.problem)) || Number(b.group.id === garrison) - Number(a.group.id === garrison));
  const option = choices.find(({ group }) => group.id === picked) ?? choices[0];
  if (!option) return <p className="port-security-reason">{blockader.kind === "sea" ? "A combat-ready fleet is required to lift the blockade." : "A combat-ready land unit is required to lift the blockade."}</p>;
  const sortie = blockader.kind === "land" && option.group.id === garrison;
  const groupName = orderLabel(realm, option.group.id, blockader.kind === "sea", sortie);
  return <div className="port-relief-order">
    {choices.length > 1 ? <label>Send to assist<select aria-label={"Send to assist"} value={option.group.id} onChange={(event) => setPicked(event.target.value)}>
      {choices.map(({ group }) => <option value={group.id} key={group.id}>
        {orderLabel(realm, group.id, blockader.kind === "sea", blockader.kind === "land" && group.id === garrison)}
      </option>)}
    </select></label> : <strong>{groupName}</strong>}
    {option.problem && <p className="port-security-reason">{option.problem}</p>}
    <Button primary disabled={!canAct || Boolean(option.problem)} onClick={() => session.send({
      type: "relieve-port", portId, groupId: option.group.id, blockaderId: blockader.groupId,
    }, close)}>{sortie ? "Start sortie" : "Break blockade"} <Icon name="sword" /></Button>
  </div>;
}

export function PortSecurity({ realm, session, portId, preferred, close }: {
  realm: RealmState; session: RealmSession; portId: string; preferred?: string; close: () => void;
}) {
  const viewer = realm.player;
  const blockaders = realmPortBlockaders(realm, portId, viewer);
  const intel = realmCityIntel(realm, viewer, portId);
  const owner = intel.status === "live" ? intel.owner : undefined;
  const localCity = owner === viewer ? realm.cities.find(({ id }) => id === portId) : undefined;
  const canAct = realm.turn === viewer && realm.phase === "orders";
  const targetable = owner === null || (owner !== undefined && owner !== viewer && diplomaticStatus(realm.diplomacy, viewer, owner) === "war");
  const army = realm.armies.find(({ id, faction }) => id === preferred && faction === viewer);
  const startKind = army ? "land" : "sea";
  const canBlockade = targetable && !army?.siegeCityId
    && !blockaders.some(({ faction, kind, siege }) => kind === startKind && faction === viewer && !siege);
  return <Dialog title={`Port · ${provinceName(portId)}`} onClose={close} compact>
    <div className="port-security">
      {localCity && <p>Pier condition <strong>{cityPortCondition(localCity)}%</strong></p>}
      {!blockaders.length && <p>No active blockades in your intelligence.</p>}
      {blockaders.map((blockader) => <section key={blockader.groupId} className="port-security-block">
        <h3><Icon name={blockader.kind === "sea" ? "flag" : "sword"} />
          {blockader.kind === "sea" ? "Naval blockade" : "Land blockade"} <Crest id={blockader.faction} /> {factionName(blockader.faction)}
        </h3>
        {blockader.faction === viewer ? <>
          <PolicyPicker value={blockader.policy} disabled={!canAct} onChange={(policy) => {
            if (policy !== blockader.policy) session.send({ type: "port-blockade-policy", portId, groupId: blockader.groupId, policy });
          }} />
          <Button disabled={!canAct} onClick={() => session.send(blockader.kind === "sea"
            ? { type: "lift-blockade", fleetId: blockader.groupId }
            : blockader.siege ? { type: "lift-siege", armyId: blockader.groupId } : { type: "lift-land-blockade", armyId: blockader.groupId })}>
            {blockader.siege ? "Lift siege" : "Break blockade"}
          </Button>
        </> : <>
          <p><strong>{currentPolicyLabel(blockader.policy)}.</strong> {policies[blockader.policy].detail}</p>
          {owner === viewer && <ReliefOrder realm={realm} blockader={blockader} portId={portId} preferred={preferred} canAct={canAct} session={session} close={close} />}
        </>}
      </section>)}
      {canBlockade && <StartBlockade kind={startKind} realm={realm} portId={portId} preferred={preferred} canAct={canAct} session={session} />}
      {session.notice && <p className="port-security-reason" role="status">{session.notice}</p>}
    </div>
  </Dialog>;
}
