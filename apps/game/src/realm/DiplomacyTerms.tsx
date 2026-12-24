import { useLayoutEffect, useRef } from "react";
import {
  AGREEMENTS, FOREIGN_ACTIONS, MAX_NEGOTIATION_GOLD, MAX_NEGOTIATION_TERMS, MAX_NEGOTIATION_TURNS, commodityNames, diplomaticStatus,
  provinceCommodities, provinceStock, realmForeignActionOptions, realmHostageCandidates, realmHostages, realmMilitaryAidOptions,
  realmNegotiationQuote, tributeAmount,
} from "@crownmere/simulation";
import type { Agreement, ForeignAction, NegotiationIntent, NegotiationPressure, NegotiationTerm, RealmState } from "@crownmere/simulation";
import { Icon } from "../icons";
import { Button, factionName, provinceName } from "./ui";
import "./diplomacy-terms.css";

export const agreementNames: Record<Agreement, string> = {
  trade: "Trade agreement", nonaggression: "Non-aggression", passage: "Military access",
  alliance: "Defensive alliance", peace: "Peace", truce: "Truce",
};

export const agreementIcons = {
  trade: "coin", nonaggression: "guard", passage: "gate", alliance: "spear", peace: "flag", truce: "flag",
} as const;

const termIcons = { treaty: "book", tribute: "coin", hostage: "guard", independence: "flag", "foreign-action": "sword", "military-aid": "flag" } as const;
const termNames = { treaty: "Treaty", tribute: "Payments", hostage: "Hostage", independence: "Independence",
  "foreign-action": "Action against another realm", "military-aid": "Military aid" };
export const foreignActionNames: Record<ForeignAction, string> = {
  "declare-war": "Declare war", "end-trade": "End trade", "revoke-passage": "Revoke military access", "break-alliance": "Break alliance",
};
type ForeignTerm = Extract<NegotiationTerm, { kind: "foreign-action" }>;
type AidTerm = Extract<NegotiationTerm, { kind: "military-aid" }>;
const paymentKinds = ["gold", ...provinceCommodities] as const;
type PaymentKind = typeof paymentKinds[number];
const paymentDefaults: Record<PaymentKind, number> = { gold: 30, food: 10, timber: 5, stone: 4, iron: 3 };

function independenceText({ vassal, suzerain }: Extract<NegotiationTerm, { kind: "independence" }>) {
  return `The ${factionName(suzerain)} recognize the independence of the ${factionName(vassal)}.`;
}

export const pressureNames: Record<NegotiationPressure, string> = {
  unknown: "Little intelligence on border forces",
  balanced: "Border forces are comparable",
  ours: "Our forces have the border advantage",
  theirs: "Enemy has the border advantage",
};

function termDetails(terms: readonly NegotiationTerm[], realm: RealmState) {
  const custody = realmHostages(realm, realm.player);
  return terms.map((term) => {
    if (term.kind === "independence") return { title: termNames.independence, icon: termIcons.independence,
      direction: independenceText(term), detail: "", kind: term.kind };
    if (term.kind === "treaty") {
      const direction = term.grantor === undefined ? "" : `Passage granted by ${factionName(term.grantor)}`;
      return { title: agreementNames[term.treaty], icon: agreementIcons[term.treaty], direction,
        detail: term.treaty === "peace" ? "" : `Rounds ${term.duration}`, kind: term.kind };
    }
    if (term.kind === "foreign-action") return { title: foreignActionNames[term.action], icon: termIcons[term.kind],
      direction: <>{factionName(term.actor)} → {factionName(term.target)}</>, detail: "", kind: term.kind };
    const direction = <>{factionName(term.from)} → {factionName(term.to)}</>;
    if (term.kind === "military-aid") return { title: termNames[term.kind], icon: termIcons[term.kind], direction,
      detail: <>{provinceName(term.cityId)} · {`Against ${factionName(term.enemy)}`}</>, kind: term.kind };
    if (term.kind === "tribute") return { title: <>{tributeAmount(term.gold, term.resource)} × {term.turns}</>,
      icon: term.resource ? "reserves" as const : termIcons.tribute, direction, detail: term.resource ? "Deliveries" : "Payments", kind: term.kind };
    const name = custody.find(({ id }) => id === term.characterId)?.name
      ?? realmHostageCandidates(realm, term.from).find(({ id }) => id === term.characterId)?.name ?? "Dynasty member";
    return { title: name, icon: termIcons.hostage, direction, detail: `Hostage · ${term.turns} rounds`, kind: term.kind };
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

type TermsContext = { realm: RealmState; other: number; terms: readonly NegotiationTerm[]; index?: number };

function foreignTerms({ realm, other, terms, index }: TermsContext, actor: number): ForeignTerm[] {
  const existing = terms.filter((_, at) => at !== index);
  return FOREIGN_ACTIONS.flatMap((action) => {
    if (action === "declare-war" && existing.some(term => term.kind === "foreign-action" && term.action === action)) return [];
    return realmForeignActionOptions(realm, realm.player, other, actor, action)
      .filter(target => !existing.some(term => term.kind === "foreign-action" && term.actor === actor && term.target === target))
      .map(target => ({ kind: "foreign-action", actor, target, action }));
  });
}

function aidTerms({ realm, other, terms, index }: TermsContext, from: number): AidTerm[] {
  const existing = terms.filter((_, at) => at !== index);
  if (existing.some(term => term.kind === "military-aid" && term.from === from)) return [];
  return realmMilitaryAidOptions(realm, realm.player, other, from, existing)
    .map(({ cityId, enemy }) => ({ kind: "military-aid", from, to: from === realm.player ? other : realm.player, cityId, enemy }));
}

function ForeignFields({ context, term, replace }: { context: TermsContext; term: ForeignTerm; replace: (term: ForeignTerm) => void }) {
  const actors = [context.other, context.realm.player];
  const choices = foreignTerms(context, term.actor);
  const targets = choices.filter(({ action }) => action === term.action);
  return <>
    <label><span>Acting realm</span><select value={term.actor} onChange={(event) => {
      const options = foreignTerms(context, Number(event.target.value));
      const next = options.find(({ action }) => action === term.action) ?? options[0];
      if (next) replace(next);
    }}>{actors.map(actor => <option key={actor} value={actor} disabled={actor !== term.actor && !foreignTerms(context, actor).length}>{factionName(actor)}</option>)}</select></label>
    <label><span>Action</span><select value={term.action} onChange={(event) => {
      const next = choices.find(({ action, target }) => action === event.target.value && target === term.target)
        ?? choices.find(({ action }) => action === event.target.value);
      if (next) replace(next);
    }}>{FOREIGN_ACTIONS.map(action => <option key={action} value={action} disabled={action !== term.action && !choices.some(option => option.action === action)}>
      {foreignActionNames[action]}</option>)}</select></label>
    <label><span>Third realm</span><select value={term.target} onChange={(event) => replace({ ...term, target: Number(event.target.value) })}>
      {!targets.some(({ target }) => target === term.target) && <option value={term.target} disabled>{factionName(term.target)} · Unavailable</option>}
      {targets.map(({ target }) => <option key={target} value={target}>{factionName(target)}</option>)}
    </select></label>
  </>;
}

function MilitaryAidFields({ context, term, replace }: { context: TermsContext; term: AidTerm; replace: (term: AidTerm) => void }) {
  const choices = aidTerms(context, term.from);
  const cities = Array.from(new Set(choices.map(({ cityId }) => cityId)));
  const enemies = choices.filter(({ cityId }) => cityId === term.cityId);
  return <>
    <label><span>Who will send troops</span><select value={term.from} onChange={(event) => {
      const next = aidTerms(context, Number(event.target.value))[0];
      if (next) replace(next);
    }}>{[context.other, context.realm.player].map(id => <option key={id} value={id} disabled={id !== term.from && !aidTerms(context, id).length}>
      {factionName(id)}</option>)}</select></label>
    <label><span>Province to defend</span><select value={term.cityId} onChange={(event) => {
      const next = choices.find(({ cityId, enemy }) => cityId === event.target.value && enemy === term.enemy)
        ?? choices.find(({ cityId }) => cityId === event.target.value);
      if (next) replace(next);
    }}>
      {!cities.includes(term.cityId) && <option value={term.cityId} disabled>{provinceName(term.cityId)} · Unavailable</option>}
      {cities.map(cityId => <option key={cityId} value={cityId}>{provinceName(cityId)}</option>)}
    </select></label>
    <label><span>Against whom</span><select value={term.enemy} onChange={(event) => replace({ ...term, enemy: Number(event.target.value) })}>
      {!enemies.some(({ enemy }) => enemy === term.enemy) && <option value={term.enemy} disabled>{factionName(term.enemy)} · Unavailable</option>}
      {enemies.map(({ enemy }) => <option key={enemy} value={enemy}>{factionName(enemy)}</option>)}
    </select></label>
  </>;
}

export function TermsEditor({ realm, other, intent, terms, change }: {
  realm: RealmState; other: number; intent: NegotiationIntent; terms: readonly NegotiationTerm[];
  change: (terms: NegotiationTerm[]) => void;
}) {
  const editor = useRef<HTMLDivElement>(null);
  const previousCount = useRef(terms.length);
  useLayoutEffect(() => {
    editor.current?.closest(".realm-dialog-body")?.scrollTo(0, 0);
  }, []);
  useLayoutEffect(() => {
    if (terms.length > previousCount.current) {
      editor.current?.querySelector("fieldset:last-of-type")?.scrollIntoView({ block: "nearest" });
    }
    previousCount.current = terms.length;
  }, [terms.length]);
  const player = realm.player;
  const independence = terms.find((term) => term.kind === "independence");
  const warring = diplomaticStatus(realm.diplomacy, player, other) === "war";
  const treaties = AGREEMENTS.filter((agreement) => warring || (agreement !== "peace" && agreement !== "truce"));
  const tributeFrom = intent === "demand" ? other : (independence?.vassal ?? player);
  const opposite = (faction: number) => faction === player ? other : player;
  const withRoom = terms.length < MAX_NEGOTIATION_TERMS;
  const context = { realm, other, terms };
  const foreignOption = foreignTerms(context, other)[0] ?? (intent === "offer" ? foreignTerms(context, player)[0] : undefined);
  const aidOption = aidTerms(context, other)[0] ?? (intent === "offer" ? aidTerms(context, player)[0] : undefined);
  const availableTreaty = treaties.find((treaty) => !terms.some((term) => term.kind === "treaty" && term.treaty === treaty));
  const treasury = realm.factions.find(({ id }) => id === player)!;
  const stock = provinceStock(treasury);
  const tributeUsed = (resource: PaymentKind, except = -1) => terms.some((term, at) => at !== except && term.kind === "tribute"
    && (term.resource ?? "gold") === resource);
  const firstFreeTribute = paymentKinds.find((resource) => !tributeUsed(resource));
  const candidates = (faction: number) => realmHostageCandidates(realm, faction);
  const hostageFrom = [tributeFrom, opposite(tributeFrom)].find((id) =>
    candidates(id).length > 0 && !terms.some((term) => term.kind === "hostage" && term.from === id));
  const replace = (index: number, term: NegotiationTerm) => change(terms.map((previous, at) => at === index ? term : previous));
  function independenceOptions() {
    if (!independence || intent !== "offer") return null;
    const { vassal, suzerain } = independence;
    const gold = vassal === player ? Math.max(0, treasury.gold) : 80;
    const supplies = provinceCommodities.filter((item) => !tributeUsed(item) && (vassal !== player || stock[item] > 0));
    if (vassal === player) supplies.sort((a, b) => stock[b] - stock[a]);
    const resource = supplies[0];
    const treatyOption = (treaty: "alliance" | "nonaggression", duration: number) => {
      if (terms.some((term) => term.kind === "treaty" && term.treaty === treaty)) return null;
      const option: NegotiationTerm = { kind: "treaty", treaty, duration };
      const quote = realmNegotiationQuote(realm, player, other, [independence, option]);
      if (!quote.ok || quote.warning) return null;
      return <Button disabled={!withRoom} onClick={() => change([...terms, option])}>
        <Icon name={agreementIcons[treaty]} />{treaty === "alliance" ? "Alliance of equals" : "Pact"}
      </Button>;
    };
    return <div className="negotiation-settlement">
      {!tributeUsed("gold") && <Button disabled={!withRoom || gold < 1} onClick={() => change([...terms,
        { kind: "tribute", from: vassal, to: suzerain, gold: Math.min(80, gold), turns: 1 }])}>
        <Icon name="coin" /> Pay gold
      </Button>}
      {resource && <Button disabled={!withRoom} onClick={() => change([...terms,
        { kind: "tribute", from: vassal, to: suzerain, resource, turns: 1,
          gold: vassal === player ? Math.min(stock[resource], paymentDefaults[resource]) : paymentDefaults[resource] }])}>
        <Icon name="reserves" /> Supplies
      </Button>}
      {treatyOption("alliance", 6)}
      {treatyOption("nonaggression", 4)}
    </div>;
  }

  return <div ref={editor} className="negotiation-editor" data-independence={!!independence || undefined}>
    {independence && <div className="negotiation-freedom">
      <strong><Icon name="flag" /> {independenceText(independence)}</strong>
      <small>Signing ends vassalage immediately. If the terms are rejected, vassalage continues.</small>
      {independenceOptions()}
    </div>}
    <div className="negotiation-add">
      <Button disabled={!withRoom || !availableTreaty} onClick={() => {
        if (availableTreaty) change([...terms, { kind: "treaty", treaty: availableTreaty, duration: availableTreaty === "peace" ? 1 : 3 }]);
      }}><Icon name="book" /> + Treaty</Button>
      <Button disabled={!withRoom || !firstFreeTribute} onClick={() => {
        if (firstFreeTribute) change([...terms, { kind: "tribute", from: tributeFrom, to: opposite(tributeFrom),
          gold: paymentDefaults[firstFreeTribute], turns: 3, ...(firstFreeTribute === "gold" ? {} : { resource: firstFreeTribute }) }]);
      }}>
        <Icon name="coin" /> + Payments
      </Button>
      <Button disabled={!withRoom || hostageFrom === undefined} onClick={() => {
        if (hostageFrom === undefined) return;
        const characterId = candidates(hostageFrom)[0]?.id;
        if (characterId) change([...terms, { kind: "hostage", from: hostageFrom, to: opposite(hostageFrom), characterId, turns: 3 }]);
      }}><Icon name="guard" /> + Hostage</Button>
      <Button disabled={!withRoom || !foreignOption} onClick={() => { if (foreignOption) change([...terms, foreignOption]); }}>
        <Icon name="sword" /> + Third realm
      </Button>
      <Button disabled={!withRoom || !aidOption} title={!aidOption ? "Military aid requires a province to defend and a common enemy." : undefined}
        onClick={() => { if (aidOption) change([...terms, aidOption]); }}><Icon name="flag" /> + Military aid</Button>
      {intent === "offer" && <Button disabled={!withRoom || !firstFreeTribute} onClick={() => {
        if (firstFreeTribute) change([...terms, { kind: "tribute", from: other, to: player, gold: paymentDefaults[firstFreeTribute], turns: 1,
          ...(firstFreeTribute === "gold" ? {} : { resource: firstFreeTribute }) }]);
      }}><Icon name="coin" /> Request funds</Button>}
    </div>
    {!terms.length && <p className="negotiation-empty">Add a term to send the offer.</p>}
    {terms.map((term, index) => term.kind !== "independence" && <fieldset className="negotiation-term" data-term={term.kind} key={index}>
      <legend><Icon name={termIcons[term.kind]} /> {termNames[term.kind]}</legend>
      {term.kind === "treaty" ? <>
        <label><span>Treaty type</span><select value={term.treaty} onChange={(event) => {
          const treaty = event.target.value as Agreement;
          replace(index, { kind: "treaty", treaty, duration: treaty === "peace" ? 1 : term.duration });
        }}>{treaties.map((treaty) => <option key={treaty} value={treaty}>{agreementNames[treaty]}</option>)}</select></label>
        {term.treaty !== "peace" && <Duration label={"Rounds"} value={term.duration} onChange={(duration) => replace(index, { ...term, duration })} />}
        {term.treaty === "passage" && <label><span>Passage granted by</span><select value={term.grantor ?? ""}
          onChange={(event) => replace(index, { ...term, grantor: event.target.value ? Number(event.target.value) : undefined })}>
          <option value="">Both sides</option><option value={player}>{factionName(player)}</option><option value={other}>{factionName(other)}</option>
        </select></label>}
      </> : term.kind === "foreign-action" ? <ForeignFields context={{ ...context, index }} term={term} replace={(next) => replace(index, next)} />
        : term.kind === "military-aid" ? <MilitaryAidFields context={{ ...context, index }} term={term} replace={(next) => replace(index, next)} /> : <>
        <label><span>{term.kind === "tribute" ? "Payer" : "Transferred by"}</span><select value={term.from} onChange={(event) => {
          const from = Number(event.target.value);
          const to = opposite(from);
          replace(index, term.kind === "tribute" ? { ...term, from, to } : { ...term, from, to, characterId: candidates(from)[0]?.id ?? "" });
        }}>
          <option value={player} disabled={term.kind === "hostage" && !candidates(player).length}>{factionName(player)}</option>
          <option value={other} disabled={term.kind === "hostage" && !candidates(other).length}>{factionName(other)}</option>
        </select></label>
        {term.kind === "tribute" ? <>
          <label><span>Resource</span><select value={term.resource ?? "gold"} onChange={(event) => {
            const kind = event.target.value as PaymentKind;
            replace(index, { ...term, resource: kind === "gold" ? undefined : kind, gold: paymentDefaults[kind] });
          }}>
            {paymentKinds.map((resource) => <option key={resource} value={resource} disabled={tributeUsed(resource, index)}>
              {resource === "gold" ? "Gold" : commodityNames[resource]}
            </option>)}
          </select></label>
          <label><span>Per payment</span><input type="number" inputMode="numeric" min={1} max={MAX_NEGOTIATION_GOLD}
            value={term.gold || ""} onChange={(event) => replace(index, { ...term, gold: Number(event.target.value) })} /></label>
        </>
          : <label><span>Dynasty member</span><select value={term.characterId} onChange={(event) => replace(index, { ...term, characterId: event.target.value })}>
            {!candidates(term.from).some(({ id }) => id === term.characterId) && <option value={term.characterId}>Unavailable</option>}
            {candidates(term.from).map(({ id, name, age }) => <option key={id} value={id}>{name}, {age}</option>)}
          </select></label>}
        <Duration label={term.kind === "tribute" ? "Payments" : "Rounds"} value={term.turns} onChange={(turns) => replace(index, { ...term, turns })} />
      </>}
      <Button className="remove-negotiation-term" aria-label={`Remove term ${index + 1}`}
        onClick={() => change(terms.filter((_, at) => at !== index))}><Icon name="close" /></Button>
      {term.kind === "tribute" && term.from === player && <small className="negotiation-stock">
        Available · {tributeAmount(term.resource ? stock[term.resource] : treasury.gold, term.resource)}
      </small>}
    </fieldset>)}
    {terms.some(({ kind }) => kind === "tribute") && <small className="negotiation-payment-note">
      First payment on signing. Others at the start of the payer's turns.
    </small>}
  </div>;
}
