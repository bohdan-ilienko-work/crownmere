import { realmDynastyView, realmHostages, rulerTemperamentNames } from "@crownmere/simulation";
import type { RealmDynastyMemberView, RealmDynastyRole, RealmState, RealmSuccession } from "@crownmere/simulation";
import { Crest, Dialog, factionName } from "./ui";

const roles: Record<RealmDynastyRole, string> = {
  founder: "House founder", spouse: "Spouse", son: "Son", kin: "Relative", general: "Commander", admiral: "Admiral",
};

const successionNames: Record<RealmSuccession["reason"], string> = {
  son: "Succession", "spouse-regent": "Regency begins", majority: "Heir comes of age", general: "Power transferred to commander",
  admiral: "Power transferred to admiral", kin: "Power transferred to relative",
};

export function Dynasty({ realm, close }: { realm: RealmState; close: () => void }) {
  const view = realmDynastyView(realm, realm.player, realm.player);
  if (!view) return null;
  const { ruler, heir, members, succession } = view;
  const memberById = new Map(members?.map((member) => [member.id, member]));
  const currentRuler = memberById.get(ruler.id);
  const command = realm.heroes.heroes.find(({ id, groupId }) => id === currentRuler?.commanderId && groupId);
  const appointment = command?.profession === "general" ? "Commands an army" : command?.profession === "admiral" ? "Commands a fleet" : undefined;
  const parent = currentRuler?.parentId ? memberById.get(currentRuler.parentId) : undefined;
  const hostages = realmHostages(realm, realm.player).filter(({ factionId }) => factionId !== realm.player);

  function familyRole(member: RealmDynastyMemberView) {
    if (member.id === currentRuler?.partnerId || member.partnerId === ruler.id) return "Ruler's spouse";
    if (member.id === parent?.partnerId) return "Ruler's mother";
    if (member.role === "spouse") return "Ruling house member";
    if (member.role === "son" && member.parentId !== ruler.id) return "Relative";
    return roles[member.role];
  }
  return <Dialog title={"Ruling house"} onClose={close} compact>
    <div className="council-identity">
      <Crest id={realm.player} size="large" />
      <div className="dynasty-header">
        <h3>{ruler.name}</h3>
        <span>{ruler.regent ? "Regent" : "Shogun"} · Age {ruler.age} · {rulerTemperamentNames[ruler.temperament]}</span>
        <span>Honour {ruler.honor}/100{heir ? `  · Heir ${heir.name}, ${heir.age}` : ""}</span>
        {appointment && <span>{appointment}</span>}
      </div>
    </div>
    <dl className="realm-data dynasty-members" aria-label={"Family"}>
      {members?.filter(({ id, death }) => id !== ruler.id && !death).map((member) => <div key={member.id}>
        <dt>{member.name}<small>{familyRole(member)} · {member.age}</small></dt>
        <dd>{member.hostage ? `Held by ${factionName(member.hostage.holder)} until round ${member.hostage.releaseRound}`
          : member.id === heir?.id ? "Heir" : rulerTemperamentNames[member.temperament]}</dd>
      </div>)}
    </dl>
    {!!hostages.length && <details className="council-memory" open><summary>Hostages at court</summary>
      <ul className="journal-list">{hostages.map(({ id, name, factionId, releaseRound }) => <li key={id}>
        {name} · {factionName(factionId)}{` · until round ${releaseRound}`}
      </li>)}</ul>
    </details>}
    {!!succession?.length && <details className="council-memory"><summary>Throne history</summary>
      <ul className="journal-list">{[...succession].reverse().map(({ from, to, round, reason }, index) =>
        <li key={index}>{successionNames[reason]} · {memberById.get(from)?.name} → {memberById.get(to)?.name}{` · round ${round}`}</li>)}</ul>
    </details>}
  </Dialog>;
}
