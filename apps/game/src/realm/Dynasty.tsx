import { realmDynastyView, realmHostages, rulerTemperamentNames } from "@crownmere/simulation";
import type { RealmDynastyMemberView, RealmDynastyRole, RealmState, RealmSuccession } from "@crownmere/simulation";
import { Crest, Dialog, factionName } from "./ui";

const roles: Record<RealmDynastyRole, string> = {
  founder: "Основатель дома", spouse: "Супруга", son: "Сын", kin: "Родственник", general: "Полководец", admiral: "Адмирал",
};

const successionNames: Record<RealmSuccession["reason"], string> = {
  son: "Наследование", "spouse-regent": "Начало регентства", majority: "Совершеннолетие наследника", general: "Передача власти полководцу",
  admiral: "Передача власти адмиралу", kin: "Передача власти родственнику",
};

export function Dynasty({ realm, close }: { realm: RealmState; close: () => void }) {
  const view = realmDynastyView(realm, realm.player, realm.player);
  if (!view) return null;
  const { ruler, heir, members, succession } = view;
  const memberById = new Map(members?.map((member) => [member.id, member]));
  const currentRuler = memberById.get(ruler.id);
  const command = realm.heroes.heroes.find(({ id, groupId }) => id === currentRuler?.commanderId && groupId);
  const appointment = command?.profession === "general" ? "Командует армией" : command?.profession === "admiral" ? "Командует флотом" : undefined;
  const parent = currentRuler?.parentId ? memberById.get(currentRuler.parentId) : undefined;
  const hostages = realmHostages(realm, realm.player).filter(({ factionId }) => factionId !== realm.player);

  function familyRole(member: RealmDynastyMemberView) {
    if (member.id === currentRuler?.partnerId || member.partnerId === ruler.id) return "Супруга правителя";
    if (member.id === parent?.partnerId) return "Мать правителя";
    if (member.role === "spouse") return "Член правящего дома";
    if (member.role === "son" && member.parentId !== ruler.id) return "Родственник";
    return roles[member.role];
  }
  return <Dialog title="Правящий дом" onClose={close} compact>
    <div className="council-identity">
      <Crest id={realm.player} size="large" />
      <div className="dynasty-header">
        <h3>{ruler.name}</h3>
        <span>{ruler.regent ? "Регент" : "Сёгун"} · Возраст {ruler.age} · {rulerTemperamentNames[ruler.temperament]}</span>
        <span>Честь {ruler.honor}/100{heir ? ` · Наследник ${heir.name}, ${heir.age}` : ""}</span>
        {appointment && <span>{appointment}</span>}
      </div>
    </div>
    <dl className="realm-data dynasty-members" aria-label="Семья">
      {members?.filter(({ id, death }) => id !== ruler.id && !death).map((member) => <div key={member.id}>
        <dt>{member.name}<small>{familyRole(member)} · {member.age}</small></dt>
        <dd>{member.hostage ? `У державы «${factionName(member.hostage.holder)}» до раунда ${member.hostage.releaseRound}`
          : member.id === heir?.id ? "Наследник" : rulerTemperamentNames[member.temperament]}</dd>
      </div>)}
    </dl>
    {!!hostages.length && <details className="council-memory" open><summary>Заложники при дворе</summary>
      <ul className="journal-list">{hostages.map(({ id, name, factionId, releaseRound }) => <li key={id}>
        {name} · {factionName(factionId)} · до раунда {releaseRound}
      </li>)}</ul>
    </details>}
    {!!succession?.length && <details className="council-memory"><summary>История престола</summary>
      <ul className="journal-list">{[...succession].reverse().map(({ from, to, round, reason }, index) =>
        <li key={index}>{successionNames[reason]} · {memberById.get(from)?.name} → {memberById.get(to)?.name} · раунд {round}</li>)}</ul>
    </details>}
  </Dialog>;
}
