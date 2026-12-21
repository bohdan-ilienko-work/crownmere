import { useState } from "react";
import type { ReactNode } from "react";
import { commodityNames, provinceCommodities, realmOccupationDecision, realmOccupationLoot, realmRestorationCandidates } from "@crownmere/simulation";
import type { RealmState } from "@crownmere/simulation";
import { Icon } from "../icons";
import { CampaignArtwork } from "./CampaignArtwork";
import { Button, Crest, Dialog, factionName, provinceName } from "./ui";
import type { RealmSession } from "./useRealm";
import "./conquest-decision.css";

type Occupation = NonNullable<ReturnType<typeof realmOccupationDecision>>;
type Outcome =
  | { choice: "annex" }
  | { choice: "plunder" }
  | { choice: "vassalize" }
  | { choice: "restore"; subject: number };

function OutcomeOption({ selected, icon, faction, label, description, onSelect }: {
  selected: boolean; icon: "city" | "flag" | "guard" | "sword"; faction: number;
  label: string; description: ReactNode; onSelect: () => void;
}) {
  return <button type="button" className="conquest-option" aria-pressed={selected} onClick={onSelect}>
    <span className="conquest-option-mark"><Crest id={faction} /><Icon name={icon} /></span>
    <span><strong>{label}</strong><small>{description}</small></span>
  </button>;
}

function ConquestChoices({ decision, realm, session }: { decision: Occupation; realm: RealmState; session: RealmSession }) {
  const [picked, setPicked] = useState<Outcome>();
  const { cityId, defender, faction } = decision;
  const restore = picked?.choice === "restore" ? picked.subject : undefined;
  const subject = restore ?? (picked?.choice === "vassalize" ? defender : faction);
  const loot = decision.canPlunder ? realmOccupationLoot(realm, cityId) : undefined;
  const spoils = loot && [
    `+${loot.gold} зол.`,
    ...provinceCommodities.flatMap((id) => loot.materials[id] ? [`${commodityNames[id]} +${loot.materials[id]}`] : []),
  ].join(" · ");
  const damage = loot && [
    `лояльность станет ${loot.loyalty}`,
    loot.developmentLevels ? `уровень города −${loot.developmentLevels}` : "",
    loot.gateDamage ? `прочность ворот −${loot.gateDamage}` : "",
    loot.dockDamage ? `состояние порта −${loot.dockDamage}` : "",
    loot.populationLoss ? `население −${loot.populationLoss}` : "",
  ].filter(Boolean).join(" · ");
  return <Dialog title="Судьба завоёванной провинции" wide blocked footer={<div className="conquest-footer">
    {session.notice && <small role="status">{session.notice}</small>}
    <Button primary disabled={!picked} onClick={() => {
      if (picked) session.send({ type: "resolve-occupation", id: decision.id, ...picked });
    }}><Icon name="check" /> Утвердить решение</Button>
  </div>}>
    <article className="conquest-decision campaign-artwork-layout">
      <CampaignArtwork scene={!picked || picked.choice === "annex" || picked.choice === "plunder" ? "siege" : "council"}
        faction={subject} variant="panel" />
      <div>
        <h3>{provinceName(cityId)}</h3>
        <div className="conquest-options" role="group" aria-label="Решение о провинции">
          <OutcomeOption selected={picked?.choice === "annex"} icon="city" faction={faction} label="Присоединить провинцию"
            description="Провинция перейдёт под ваше прямое управление." onSelect={() => setPicked({ choice: "annex" })} />
          {loot && <OutcomeOption selected={picked?.choice === "plunder"} icon="sword" faction={faction} label="Разграбить провинцию"
            description={<>Присоединить и забрать добычу. {spoils}
              {picked?.choice === "plunder" && damage && <span className="conquest-plunder-preview">{damage}</span>}</>}
            onSelect={() => setPicked({ choice: "plunder" })} />}
          {decision.canVassalize && defender !== null && <OutcomeOption selected={picked?.choice === "vassalize"} icon="guard" faction={defender}
            label={`Принять капитуляцию державы «${factionName(defender)}»`}
            description="Соперник сохранит провинцию, прекратит войну с вами и станет вашим вассалом."
            onSelect={() => setPicked({ choice: "vassalize" })} />}
          {decision.restoreFactions.map((id) => <OutcomeOption key={id} selected={restore === id} icon="flag"
            faction={id} label={`Восстановить державу «${factionName(id)}»`}
            description="Возрождённая держава получит провинцию и признает вас сюзереном."
            onSelect={() => setPicked({ choice: "restore", subject: id })} />)}
        </div>
      </div>
    </article>
  </Dialog>;
}

export function ConquestDecision({ realm, session }: { realm: RealmState; session: RealmSession }) {
  const decision = realmOccupationDecision(realm);
  if (!decision || realm.report || realm.player !== realm.turn || realm.phase === "finished") return null;
  return <ConquestChoices key={decision.id} decision={decision} realm={realm} session={session} />;
}

export function RestorationDecision({ realm, session, cityId, close }: {
  realm: RealmState; session: RealmSession; cityId: string; close: () => void;
}) {
  const candidates = realmRestorationCandidates(realm, realm.player, cityId);
  const [selected, setSelected] = useState<number>();
  const picked = selected !== undefined && candidates.includes(selected) ? selected : undefined;
  return <Dialog title="Восстановление державы" onClose={close} footer={<div className="conquest-footer">
    {session.notice && <small role="status">{session.notice}</small>}
    <Button primary disabled={picked === undefined || realm.turn !== realm.player} onClick={() => {
      if (picked !== undefined) session.send({ type: "restore-vassal", cityId, subject: picked }, close);
    }}><Icon name="flag" /> Восстановить державу</Button>
  </div>}>
    <article className="conquest-decision campaign-artwork-layout">
      <CampaignArtwork scene="council" faction={picked ?? candidates[0] ?? realm.player} variant="panel" />
      <div>
        <h3>{provinceName(cityId)}</h3>
        {candidates.length > 0 ? <div className="conquest-options" role="group" aria-label="Возрождаемая держава">
          {candidates.map((id) => <OutcomeOption key={id} selected={picked === id} icon="flag"
            faction={id} label={factionName(id)} description="Получит провинцию и станет вашим вассалом."
            onSelect={() => setSelected(id)} />)}
        </div> : <p>В этой провинции сейчас нельзя восстановить державу.</p>}
      </div>
    </article>
  </Dialog>;
}
