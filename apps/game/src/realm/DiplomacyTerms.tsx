import {
  AGREEMENTS, MAX_NEGOTIATION_GOLD, MAX_NEGOTIATION_TERMS, MAX_NEGOTIATION_TURNS, diplomaticStatus,
  realmHostageCandidates, realmHostages,
} from "@crownmere/simulation";
import type { Agreement, NegotiationIntent, NegotiationPressure, NegotiationTerm, RealmState } from "@crownmere/simulation";
import { Icon } from "../icons";
import { Button, factionName } from "./ui";
import "./diplomacy-terms.css";

export const agreementNames: Record<Agreement, string> = {
  trade: "Торговый договор", nonaggression: "Ненападение", passage: "Право прохода",
  alliance: "Оборонительный союз", peace: "Мир", truce: "Перемирие",
};

export const agreementIcons = {
  trade: "coin", nonaggression: "guard", passage: "gate", alliance: "spear", peace: "flag", truce: "flag",
} as const;

const termIcons = { treaty: "book", tribute: "coin", hostage: "guard" } as const;

export const pressureNames: Record<NegotiationPressure, string> = {
  unknown: "О силах у границы мало сведений",
  balanced: "Силы у границы сопоставимы",
  ours: "У наших сил перевес у границы",
  theirs: "У противника перевес у границы",
};

function termDetails(terms: readonly NegotiationTerm[], realm: RealmState) {
  const custody = realmHostages(realm, realm.player);
  return terms.map((term) => {
    if (term.kind === "treaty") {
      const direction = term.grantor === undefined ? "" : `Пропускает держава «${factionName(term.grantor)}»`;
      return { title: agreementNames[term.treaty], icon: agreementIcons[term.treaty], direction,
        detail: term.treaty === "peace" ? "" : `Раундов ${term.duration}`, kind: term.kind };
    }
    const direction = `${factionName(term.from)} → ${factionName(term.to)}`;
    if (term.kind === "tribute") return { title: `${term.gold} ${term.resource === "food" ? "ед. продовольствия" : "золота"} × ${term.turns}`,
      icon: termIcons.tribute, direction, detail: term.resource === "food" ? "Поставки" : "Выплаты", kind: term.kind };
    const name = custody.find(({ id }) => id === term.characterId)?.name
      ?? realmHostageCandidates(realm, term.from).find(({ id }) => id === term.characterId)?.name ?? "Член династии";
    return { title: name, icon: termIcons.hostage, direction, detail: `Заложник · раундов ${term.turns}`, kind: term.kind };
  });
}

export function TermsList({ terms, realm }: { terms: readonly NegotiationTerm[]; realm: RealmState }) {
  return <ul className="negotiation-term-list">{termDetails(terms, realm).map(({ title, direction, detail, icon, kind }, index) =>
    <li key={index} data-term={kind}>
      <Icon name={icon} />
      <span><strong>{title}</strong>{direction && <small>{direction}</small>}</span>
      {detail && <span className="negotiation-term-detail">{detail}</span>}
    </li>)}</ul>;
}

const durations = Array.from({ length: MAX_NEGOTIATION_TURNS }, (_, index) => index + 1);

function Duration({ label, value, onChange }: { label: string; value: number; onChange: (value: number) => void }) {
  return <label><span>{label}</span><select value={value} onChange={(event) => onChange(Number(event.target.value))}>
    {durations.map((duration) => <option key={duration} value={duration}>{duration}</option>)}
  </select></label>;
}

export function TermsEditor({ realm, other, intent, terms, change }: {
  realm: RealmState; other: number; intent: NegotiationIntent; terms: readonly NegotiationTerm[];
  change: (terms: NegotiationTerm[]) => void;
}) {
  const player = realm.player;
  const warring = diplomaticStatus(realm.diplomacy, player, other) === "war";
  const treaties = AGREEMENTS.filter((agreement) => warring || (agreement !== "peace" && agreement !== "truce"));
  const tributeFrom = intent === "demand" ? other : player;
  const opposite = (faction: number) => faction === player ? other : player;
  const withRoom = terms.length < MAX_NEGOTIATION_TERMS;
  const availableTreaty = treaties.find((treaty) => !terms.some((term) => term.kind === "treaty" && term.treaty === treaty));
  const tributeUsed = (resource: "gold" | "food", except = -1) => terms.some((term, at) => at !== except && term.kind === "tribute"
    && (term.resource ?? "gold") === resource);
  const firstFreeTribute = !tributeUsed("gold") ? "gold" : !tributeUsed("food") ? "food" : undefined;
  const candidates = (faction: number) => realmHostageCandidates(realm, faction);
  const hostageFrom = [tributeFrom, opposite(tributeFrom)].find((id) =>
    candidates(id).length > 0 && !terms.some((term) => term.kind === "hostage" && term.from === id));
  const replace = (index: number, term: NegotiationTerm) => change(terms.map((previous, at) => at === index ? term : previous));

  return <div className="negotiation-editor">
    <div className="negotiation-add">
      <Button disabled={!withRoom || !availableTreaty} onClick={() => {
        if (availableTreaty) change([...terms, { kind: "treaty", treaty: availableTreaty, duration: availableTreaty === "peace" ? 1 : 3 }]);
      }}><Icon name="book" /> + Договор</Button>
      <Button disabled={!withRoom || !firstFreeTribute} onClick={() => {
        if (firstFreeTribute) change([...terms, { kind: "tribute", from: tributeFrom, to: opposite(tributeFrom),
          gold: firstFreeTribute === "food" ? 10 : 30, turns: 3, ...(firstFreeTribute === "food" ? { resource: "food" } : {}) }]);
      }}>
        <Icon name="coin" /> + Выплаты
      </Button>
      <Button disabled={!withRoom || hostageFrom === undefined} onClick={() => {
        if (hostageFrom === undefined) return;
        const characterId = candidates(hostageFrom)[0]?.id;
        if (characterId) change([...terms, { kind: "hostage", from: hostageFrom, to: opposite(hostageFrom), characterId, turns: 3 }]);
      }}><Icon name="guard" /> + Заложник</Button>
    </div>
    {!terms.length && <p className="negotiation-empty">Добавьте условие, чтобы отправить предложение.</p>}
    {terms.map((term, index) => <fieldset className="negotiation-term" data-term={term.kind} key={index}>
      <legend><Icon name={termIcons[term.kind]} /> {term.kind === "treaty" ? "Договор" : term.kind === "tribute" ? "Выплаты" : "Заложник"}</legend>
      {term.kind === "treaty" ? <>
        <label><span>Вид договора</span><select value={term.treaty} onChange={(event) => {
          const treaty = event.target.value as Agreement;
          replace(index, { kind: "treaty", treaty, duration: treaty === "peace" ? 1 : term.duration });
        }}>{treaties.map((treaty) => <option key={treaty} value={treaty}>{agreementNames[treaty]}</option>)}</select></label>
        {term.treaty !== "peace" && <Duration label="Раундов" value={term.duration} onChange={(duration) => replace(index, { ...term, duration })} />}
        {term.treaty === "passage" && <label><span>Кто даёт проход</span><select value={term.grantor ?? ""}
          onChange={(event) => replace(index, { ...term, grantor: event.target.value ? Number(event.target.value) : undefined })}>
          <option value="">Обе стороны</option><option value={player}>{factionName(player)}</option><option value={other}>{factionName(other)}</option>
        </select></label>}
      </> : <>
        <label><span>{term.kind === "tribute" ? "Кто платит" : "Кто передаёт"}</span><select value={term.from} onChange={(event) => {
          const from = Number(event.target.value);
          const to = opposite(from);
          replace(index, term.kind === "tribute" ? { ...term, from, to } : { ...term, from, to, characterId: candidates(from)[0]?.id ?? "" });
        }}>
          <option value={player} disabled={term.kind === "hostage" && !candidates(player).length}>{factionName(player)}</option>
          <option value={other} disabled={term.kind === "hostage" && !candidates(other).length}>{factionName(other)}</option>
        </select></label>
        {term.kind === "tribute" ? <>
          <label><span>Ресурс</span><select value={term.resource ?? "gold"} onChange={(event) =>
            replace(index, { ...term, resource: event.target.value === "food" ? "food" : undefined })}>
            <option value="gold" disabled={tributeUsed("gold", index)}>Золото</option>
            <option value="food" disabled={tributeUsed("food", index)}>Продовольствие</option>
          </select></label>
          <label><span>За платёж</span><input type="number" inputMode="numeric" min={1} max={MAX_NEGOTIATION_GOLD}
            value={term.gold || ""} onChange={(event) => replace(index, { ...term, gold: Number(event.target.value) })} /></label>
        </>
          : <label><span>Член династии</span><select value={term.characterId} onChange={(event) => replace(index, { ...term, characterId: event.target.value })}>
            {!candidates(term.from).some(({ id }) => id === term.characterId) && <option value={term.characterId}>Недоступен</option>}
            {candidates(term.from).map(({ id, name, age }) => <option key={id} value={id}>{name}, {age}</option>)}
          </select></label>}
        <Duration label={term.kind === "tribute" ? "Платежей" : "Раундов"} value={term.turns} onChange={(turns) => replace(index, { ...term, turns })} />
      </>}
      <Button className="remove-negotiation-term" aria-label={`Убрать условие ${index + 1}`}
        onClick={() => change(terms.filter((_, at) => at !== index))}><Icon name="close" /></Button>
    </fieldset>)}
    {terms.some(({ kind }) => kind === "tribute") && <small className="negotiation-payment-note">
      Первый платёж при подписании. Остальные в начале ходов плательщика.
    </small>}
  </div>;
}
