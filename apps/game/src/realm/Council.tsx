import { useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import {
  AGREEMENTS, agreementAvailability, availableSkills, diplomaticStatus, realmCitiesIntel,
  getDiplomaticPair, HERO_TRAITS, heroAvailability, heroBattleEffects, heroRank, heroSight, LAND_UNITS,
  MAX_NEGOTIATION_COUNTERS, NAVAL_SHIPS, realmMilitaryAidOptions, realmNegotiationQuote, realmRulerProfile, relationship, rulerTemperamentNames,
  realmIndependenceForecast, realmStartDisputes, realmVassalTradeLevy, realmVassalTradeRates, treatyTerminationAvailability,
  vassalageAvailability, vassalageBetween, warAvailability,
} from "@crownmere/simulation";
import type { Agreement, DiplomaticStatus, Hero, HeroBranch, NegotiationIntent, NegotiationOffer, NegotiationTerm,
  PeaceTreaty, RealmState, RealmVassalTradeRate } from "@crownmere/simulation";
import { Icon } from "../icons";
import { EnvoyPortrait } from "./EnvoyPortrait";
import { Button, Crest, Dialog, factionColor, factionName, GulkaPortrait, provinceName } from "./ui";
import type { RealmSession } from "./useRealm";
import { agreementIcons, agreementNames, pressureNames, TermsEditor, TermsList } from "./DiplomacyTerms";
import "./diplomacy-council.css";

const statusNames = { peace: "Peace", war: "War", truce: "Truce" };
const statusIcons = { peace: "flag", war: "sword", truce: "guard" } as const;
const decisionText = {
  "invalid-party": "Realm eliminated or unavailable.",
  pending: "Council awaits a response to another offer.",
  "already-offered": "You have already discussed a treaty this round.",
  "wrong-status": "Treaty unavailable at current relations.",
  "already-active": "Treaty already active.",
  "partner-taken": "One realm already has an ally.",
  "too-few-factions": "At least three realms are needed for an alliance.",
  "stale-request": "Offer already considered.",
  "war-protected": "A truce prevents a declaration of war.",
  vassalage: "Current vassalage prevents this action.",
  "vassal-cycle": "Treaty would create mutual subordination.",
  "confirm-breach": "War will break active obligations.",
  "no-treaty": "These realms have no such treaty.",
  "already-ending": "Treaty is expiring or notice was sent.",
};

const memoryNames: Record<string, string> = {
  history: "Realm history",
  "trade-interception": "Trade interception",
  trade: "Trade payment", peace: "Peace signed", declaration: "Declaration of war",
  "broken-agreement": "Broken obligation", reputation: "Reputation", capture: "City lost",
  blockade: "Blockade", help: "Aid from an ally", refusal: "Offer rejected",
  negotiation: "Agreement", threat: "Threat", default: "Overdue payment", hostage: "Dynastic hostage",
};

const skillEffects = {
  general: ["+3 starting morale", "An extra +2 morale for units below 75 strength", "An extra +3 starting morale"],
  admiral: ["2 shield for each ship", "2 extra shield for ships below 75 condition", "3 extra shield for each ship"],
  logistics: ["+3 steps of vision", "3 shield when defending a city or dock", "3 shield in all encounters"],
};

function attitudeName(value: number) {
  if (value <= -60) return "Hostility";
  if (value <= -20) return "Dislike";
  if (value < 20) return "Neutrality";
  if (value < 60) return "Favour";
  return "Friendship";
}

const signed = (value: number) => value > 0 ? `+${value}` : String(value);
const heraldry = (faction: number) => ({ "--diplomacy-faction": factionColor(faction) }) as CSSProperties;

function DiplomaticStatusSeal({ status, through }: { status: DiplomaticStatus; through?: number }) {
  return <span className="diplomacy-status" data-status={status}>
    <Icon name={statusIcons[status]} /> {statusNames[status]}{status === "truce" && through !== undefined && `  until round ${through}`}
  </span>;
}

function Envoy({ realm, faction, through, knownCities, compact = false }: {
  realm: RealmState; faction: number; through?: number; knownCities?: number; compact?: boolean;
}) {
  const ruler = realmRulerProfile(realm, faction);
  return <div className="diplomacy-envoy" data-compact={compact || undefined} style={heraldry(faction)}>
    <div className="diplomacy-portrait-frame">
      <EnvoyPortrait id={faction} />
      <Crest id={faction} />
    </div>
    <div className="diplomacy-envoy-details">
      <h3>{factionName(faction)}</h3>
      <DiplomaticStatusSeal status={diplomaticStatus(realm.diplomacy, realm.player, faction)} through={through} />
      {ruler && <div className="diplomacy-ruler">
        <p><strong>{ruler.name}</strong> · {ruler.regent ? "Regent" : "Shogun"}</p>
        <small>{rulerTemperamentNames[ruler.temperament]} · honour {ruler.honor}</small>
      </div>}
      {knownCities !== undefined && <small className="diplomacy-intel"><Icon name="city" /> Known provinces {knownCities}</small>}
    </div>
  </div>;
}

function Attitude({ title, value }: { title: string; value: number }) {
  return <div className="diplomacy-attitude" data-attitude={value <= -20 ? "negative" : value >= 20 ? "positive" : "neutral"}>
    <div><dt>{title}</dt><dd>{attitudeName(value)} <b>{signed(value)}</b></dd></div>
    <span className="diplomacy-attitude-track" aria-hidden="true" style={{ "--score": `${(value + 100) / 2}%` } as CSSProperties} />
  </div>;
}

function DiplomaticNotice({ children, warning }: { children?: ReactNode; warning?: boolean }) {
  if (!children) return null;
  return <p className="diplomacy-notice" data-warning={warning || undefined} role="status">{children}</p>;
}

interface CouncilDraft {
  intent: NegotiationIntent;
  terms: NegotiationTerm[];
}

interface CouncilTermination {
  treaty: PeaceTreaty;
  compactId?: string;
}

export interface CouncilRelationsContext {
  target: number;
  openNegotiations: (factionId: number) => void;
}

export function Council({ realm, send, close, target, notice, renderRelations, onDispute }: {
  realm: RealmState; send: RealmSession["send"]; close: () => void; target?: number; notice: string;
  renderRelations?: (context: CouncilRelationsContext) => ReactNode;
  onDispute?: (provinceId: string) => void;
}) {
  const others = realm.factions.filter(({ id, eliminated, uprising }) => id !== realm.player && !eliminated
    && (!uprising || uprising.foundedRound !== undefined));
  const [pickedFaction, setPicked] = useState(target);
  const [section, setSection] = useState<"negotiations" | "relations">("negotiations");
  const [draft, setDraft] = useState<CouncilDraft | null>(null);
  const [war, setWar] = useState(false);
  const [termination, setTermination] = useState<CouncilTermination | null>(null);
  const picked = others.find(({ id }) => id === pickedFaction)?.id ?? others[0]?.id ?? 0;
  const player = realm.player;
  const pair = getDiplomaticPair(realm.diplomacy, player, picked);
  const canAct = realm.turn === player && realm.phase === "orders";
  const quote = draft ? realmNegotiationQuote(realm, player, picked, draft.terms, draft.intent) : null;
  const memories = realm.diplomacy.memories.filter(({ from, to }) => from === picked && to === player);
  const vassalage = vassalageBetween(realm.diplomacy, player, picked);
  const ourSuzerain = vassalage?.suzerain === picked;
  const ourVassal = vassalage?.vassal === picked;
  const independence = ourSuzerain && vassalage.independenceSince === undefined && !realm.tutorial;
  const warOption = independence ? realmIndependenceForecast(realm, player, picked) : warAvailability(realm.diplomacy, player, picked);
  const targetStatus = diplomaticStatus(realm.diplomacy, player, picked);
  const knownCities = Object.values(realmCitiesIntel(realm, player)).filter((intel) => intel.status === "live" && intel.owner === picked).length;
  const compacts = (realm.diplomacy.compacts ?? []).filter(({ parties, status }) => status === "active" && parties.includes(player) && parties.includes(picked));
  const treaties = pair?.treaties.filter((treaty) => !treaty.compactId) ?? [];
  const offers = AGREEMENTS.filter((agreement) => targetStatus === "war"
    ? agreement === "peace" || agreement === "truce" : agreement !== "peace" && agreement !== "truce");
  const warClosed = !canAct || (!warOption.ok && warOption.reason !== "confirm-breach");
  const warRisk = warOption.reason === "confirm-breach" || compacts.length > 0;
  const terminationQuote = (treaty: PeaceTreaty) => treatyTerminationAvailability(realm.diplomacy, player, picked, treaty);
  const pendingCompact = compacts.find(({ id }) => id === termination?.compactId);
  const effectiveRound = realm.diplomacy.round + 2;
  const disputes = realmStartDisputes(realm.campaignStart, player, picked);
  const asSuzerain = vassalageAvailability(realm.diplomacy, player, picked);
  const asVassal = vassalageAvailability(realm.diplomacy, picked, player);
  const tradeLevy = realmVassalTradeLevy(realm, picked, player);

  function openNegotiations(factionId: number) {
    setPicked(factionId);
    setSection("negotiations");
  }

  function startDraft(intent: NegotiationIntent, treaty?: Agreement) {
    if (realm.tutorial && treaty) { if (send({ type: "offer", target: picked, treaty })) close(); return; }
    const selected = treaty ?? (targetStatus === "war" ? "truce" : undefined);
    const terms: NegotiationTerm[] = selected ? [{ kind: "treaty", treaty: selected, duration: selected === "peace" ? 1 : 3 }] : [];
    if (intent === "demand") terms.push({ kind: "tribute", from: picked, to: player, gold: 30, turns: 3 });
    setDraft({ intent, terms });
  }

  function seekIndependence(intent: NegotiationIntent) {
    setDraft({ intent, terms: [{ kind: "independence", vassal: player, suzerain: picked }] });
  }

  function requestAid() {
    const terms: NegotiationTerm[] = targetStatus === "war" ? [{ kind: "treaty", treaty: "truce", duration: 3 }] : [];
    const military = realmMilitaryAidOptions(realm, player, picked, picked, terms)[0];
    terms.push(military ? { kind: "military-aid", from: picked, to: player, ...military }
      : { kind: "tribute", from: picked, to: player, gold: 30, turns: 1 });
    setDraft({ intent: "offer", terms });
  }

  return <Dialog title={termination ? "Terminate treaty" : war ? (independence ? "War of independence" : "Declaration of war")
    : draft ? (draft.intent === "demand" ? "Ultimatum" : "Treaty terms") : "Realm council"}
    headerActions={!war && !draft && !termination && renderRelations
      ? <nav className="diplomacy-tabs" aria-label={"Council sections"}>
        <Button aria-pressed={section === "negotiations"} onClick={() => setSection("negotiations")}><Icon name="book" /> Negotiations</Button>
        <Button aria-pressed={section === "relations"} onClick={() => setSection("relations")}><Icon name="map" /> Relations</Button>
      </nav> : undefined}
    onClose={close} wide footer={war ? <>
      <Button onClick={() => setWar(false)}><Icon name="back" /> Back</Button>
      <Button className="diplomacy-danger" primary onClick={() => {
        if (send({ type: independence ? "independence" : "war", target: picked, confirmBreach: true })) close();
      }}>
        <Icon name="sword" /> {independence ? "Declare war" : "Confirm war"}
      </Button>
    </> : termination ? <>
      <Button onClick={() => setTermination(null)}><Icon name="back" /> Back</Button>
      <Button primary disabled={!canAct || !terminationQuote(termination.treaty).ok}
        onClick={() => { if (send({ type: "terminate-treaty", target: picked, treaty: termination.treaty })) setTermination(null); }}>
        <Icon name="flag" /> Send notice
      </Button>
    </> : draft ? <>
      <Button onClick={() => setDraft(null)}><Icon name="back" /> Back</Button>
      <Button primary disabled={!canAct || !quote?.ok}
        onClick={() => { if (send({ type: "negotiate", target: picked, terms: draft.terms, intent: draft.intent })) close(); }}>
        <Icon name={draft.intent === "demand" ? "flag" : "arrow"} />
        {draft.intent === "demand" ? "Issue ultimatum" : "Send offer"}
      </Button>
    </> : undefined}>
    <div className="diplomacy-room">
      {!war && !draft && !termination && section === "relations" && renderRelations ? renderRelations({ target: picked, openNegotiations })
        : !picked ? <p className="diplomacy-empty">Other realms have been eliminated.</p>
          : termination ? <div className="diplomacy-workspace">
            <Envoy realm={realm} faction={picked} through={pair?.truceThrough} compact />
            <div className="diplomacy-war-report">
              <h3><Icon name="flag" /> {pendingCompact ? "Early package termination" : agreementNames[termination.treaty]}</h3>
              <ul>
                <li>Obligations last until round end {effectiveRound - 1}.</li>
                <li>{pendingCompact ? `All terms in the package will end in round ${effectiveRound}.` : `The treaty will end in round ${effectiveRound}.`}</li>
                {!!pendingCompact?.tribute.some(({ remaining }) => remaining > 0) && <li>Remaining payments will be cancelled.</li>}
                {!!pendingCompact?.hostages?.length && <li>Hostages will return home.</li>}
                <li>The other realm's opinion will worsen upon notice.</li>
              </ul>
              <DiplomaticNotice warning>{notice}</DiplomaticNotice>
            </div>
          </div>
          : war ? <div className="diplomacy-workspace">
            <Envoy realm={realm} faction={picked} through={pair?.truceThrough} compact />
            <div className="diplomacy-war-report">
              <h3><Icon name="sword" /> Consequences of war</h3>
              <ul>
                {independence && <li>You gain independence immediately. Your former suzerain becomes your enemy and stops collecting trade tribute.</li>}
                <li>Guest armies will leave foreign territory.</li>
                <li>The defender can call an ally. If they join the war, nearby armies can help.</li>
                {warRisk && <li>Treaties and payments will end. Breaking obligations harms relations and honour.</li>}
              </ul>
              <DiplomaticNotice warning>{notice}</DiplomaticNotice>
            </div>
          </div> : draft ? <div className="diplomacy-workspace">
            <aside className="diplomacy-brief">
              <Envoy realm={realm} faction={picked} through={pair?.truceThrough} compact />
              {draft.intent === "demand" && <div className="diplomacy-pressure">
                <strong><Icon name="flag" /> At border</strong>
                <p>{pressureNames[quote?.pressure ?? "unknown"]}.</p>
                <p>Threats harm relations. If they refuse, you decide whether to go to war.</p>
              </div>}
              <DiplomaticNotice warning={!!quote?.error}>{notice || (draft.terms.length > 0 && (quote?.error || quote?.warning))}</DiplomaticNotice>
            </aside>
            <TermsEditor realm={realm} other={picked} intent={draft.intent} terms={draft.terms} change={(terms) => setDraft({ ...draft, terms })} />
          </div> : <>
            {others.length > 1 && <nav className="diplomacy-factions" aria-label={"Realms"}>
              {others.map((other) => {
                const relation = vassalageBetween(realm.diplomacy, player, other.id);
                const label = relation?.suzerain === other.id ? "Your suzerain" : relation?.vassal === other.id ? "Your vassal"
                  : statusNames[diplomaticStatus(realm.diplomacy, player, other.id)];
                return <Button key={other.id} aria-pressed={picked === other.id} onClick={() => setPicked(other.id)} style={heraldry(other.id)}>
                  <Crest id={other.id} /><span><b>{factionName(other.id)}</b><small>{label}</small></span>
                </Button>;
              })}
            </nav>}
            <div className="diplomacy-overview">
              <section className="diplomacy-dossier" aria-label={"Diplomatic relations"}>
                <Envoy realm={realm} faction={picked} through={pair?.truceThrough} knownCities={knownCities} />
                {vassalage && <p className="diplomacy-vassal-seal"><Icon name="flag" /> {ourSuzerain ? "Your suzerain" : "Your vassal"}
                  {vassalage.independenceSince !== undefined && " · War of independence"}</p>}
                {ourSuzerain && !!vassalage?.tradeLevy && vassalage.independenceSince === undefined
                  && <p>Trade tribute · {vassalage.tradeLevy}%</p>}
                <dl className="diplomacy-attitudes">
                  <Attitude title={"Their opinion of us"} value={relationship(realm.diplomacy, picked, player)} />
                  <Attitude title={"Our opinion of them"} value={relationship(realm.diplomacy, player, picked)} />
                </dl>
                {memories.length > 0 && <details className="diplomacy-fold">
                  <summary><Icon name="book" /> Relation modifiers</summary>
                  <ul className="diplomacy-memory-list">{memories.map((entry) => <li key={entry.id}>
                    <span>{memoryNames[entry.kind]}<small>Until round {entry.through}</small></span>
                    <b data-negative={entry.amount < 0 || undefined}>{signed(entry.amount)}</b>
                  </li>)}</ul>
                </details>}
                {disputes.length > 0 && <details className="diplomacy-fold">
                  <summary><Icon name="map" /> Unresolved disputes</summary>
                  <ul className="opening-dispute-list">{disputes.map(({ id, from, against, text, provinceId }) => <li key={id}>
                    <small>{factionName(from)} → {factionName(against)}</small><p>{text}</p>
                    {provinceId && onDispute && <Button onClick={() => onDispute(provinceId)}><Icon name="map" />{provinceName(provinceId)}</Button>}
                  </li>)}</ul>
                </details>}
              </section>
              <section className="diplomacy-actions" aria-label={"Council decisions"}>
                <div className="diplomacy-actions-heading">
                  <h3><Icon name={independence ? "flag" : "book"} /> {independence ? "Independence" : "Treaties"}</h3>
                  <div className="diplomacy-war-entry">
                    <Button className="diplomacy-danger" disabled={warClosed} title={warOption.reason && decisionText[warOption.reason]}
                      onClick={() => setWar(true)}><Icon name="sword" /> Declare war</Button>
                    {(warClosed || warRisk) && <small>{targetStatus === "war" ? "Already at war" : !canAct ? "Available on your turn"
                      : warRisk ? "Breaks obligations" : warOption.reason && decisionText[warOption.reason]}</small>}
                  </div>
                </div>
                {independence && <>
                  <div className="diplomacy-primary-actions" role="group" aria-label={"Independence"}>
                    <Button disabled={!canAct} onClick={() => seekIndependence("offer")}><Icon name="book" /> Negotiate</Button>
                    <Button className="diplomacy-demand" disabled={!canAct} onClick={() => seekIndependence("demand")}><Icon name="flag" /> Ultimatum</Button>
                  </div>
                  <h3 className="diplomacy-other-treaties"><Icon name="book" /> Treaties</h3>
                </>}
                <div className="diplomacy-treaties" aria-label={"Available treaties"}>
                  {offers.map((agreement) => {
                    const available = agreementAvailability(realm.diplomacy, player, picked, agreement);
                    return <Button key={agreement} title={available.reason && decisionText[available.reason]} disabled={!canAct || !available.ok}
                      onClick={() => startDraft("offer", agreement)}><Icon name={agreementIcons[agreement]} />{agreementNames[agreement]}</Button>;
                  })}
                </div>
                {!realm.tutorial && <div className="diplomacy-primary-actions">
                  <Button primary disabled={!canAct} onClick={() => startDraft("offer")}><Icon name="book" /> Draft treaty</Button>
                  <Button className="diplomacy-demand" disabled={!canAct} onClick={() => startDraft("demand")}><Icon name="flag" /> Make demands</Button>
                  <Button className="diplomacy-aid-shortcut" disabled={!canAct} onClick={requestAid}><Icon name="guard" /> Request aid</Button>
                </div>}
                {!realm.tutorial && (ourVassal && vassalage.independenceSince === undefined || !vassalage && targetStatus === "peace")
                  && <details className="diplomacy-fold diplomacy-vassal-actions">
                    <summary><Icon name="flag" /> Vassalage</summary>
                    {ourVassal ? <>
                      <label className="diplomacy-levy-select">Trade tribute
                        <select disabled={!canAct || !!tradeLevy.reason} value={tradeLevy.percent} onChange={(event) => {
                          send({ type: "set-vassal-trade-levy", target: picked, percent: Number(event.target.value) as RealmVassalTradeRate });
                        }}>
                          {realmVassalTradeRates.map((percent) => <option key={percent} value={percent}>{percent ? `${percent}% of revenue` : "No tribute"}</option>)}
                        </select>
                      </label>
                      <small>A share of income from sea and land trade and contract sales.</small>
                      <div className="diplomacy-primary-actions">
                        <Button disabled={!canAct} onClick={() => send({ type: "release-vassal", target: picked })}>Free vassal</Button>
                        <Button disabled={!canAct} onClick={() => setDraft({ intent: "offer", terms: [
                          { kind: "independence", vassal: picked, suzerain: player },
                          { kind: "tribute", from: picked, to: player, gold: 60, turns: 1 },
                        ] })}><Icon name="coin" /> Freedom for aid</Button>
                      </div>
                    </> : <>
                      <Button disabled={!canAct || realm.firstOrder || !asSuzerain.ok}
                        title={asSuzerain.reason && decisionText[asSuzerain.reason]} onClick={() => send({ type: "propose-vassalage", target: picked, as: "suzerain" })}>
                        Offer vassalage
                      </Button>
                      <Button disabled={!canAct || realm.firstOrder || !asVassal.ok}
                        title={asVassal.reason && decisionText[asVassal.reason]} onClick={() => send({ type: "propose-vassalage", target: picked, as: "vassal" })}>
                        Recognize their suzerainty
                      </Button>
                    </>}
                  </details>}
                {(compacts.length > 0 || treaties.length > 0) && <section className="diplomacy-obligations" aria-label={"Active obligations"}>
                  {compacts.map((compact) => {
                    const terminable = pair?.treaties.find(({ compactId, kind }) => compactId === compact.id && terminationQuote(kind).ok);
                    return <details className="diplomacy-fold" key={compact.id}>
                      <summary><Icon name="guard" /> Agreement from round {compact.signedRound}
                        {compact.termination && <small>Ends in round {compact.termination.effectiveRound}</small>}
                      </summary>
                      <TermsList realm={realm} terms={compact.terms} />
                      {compact.tribute.map((payment) => <p key={payment.index}>Payments remaining {payment.remaining}</p>)}
                      {(realm.landAidPledges ?? []).filter(({ compactId, expiresRound }) => compactId === compact.id && expiresRound >= realm.round)
                        .map(({ cityId, expiresRound }) => <p key={cityId}>{`Military aid through round ${expiresRound}.`}</p>)}
                      {compact.termination && <p>{`Notice from ${factionName(compact.termination.by)}.`}</p>}
                      {terminable && <Button disabled={!canAct} onClick={() => setTermination({ treaty: terminable.kind, compactId: compact.id })}>
                        Terminate package
                      </Button>}
                    </details>;
                  })}
                  {treaties.map((treaty) => {
                    const available = terminationQuote(treaty.kind);
                    return <div className="diplomacy-treaty-active" key={treaty.kind}>
                      <div><strong>{agreementNames[treaty.kind]}</strong><small>{treaty.terminatesAfter !== undefined
                        ? `Active until the end of round ${treaty.terminatesAfter}` : `Ratified in round ${treaty.signedRound}`}</small></div>
                      <Button disabled={!canAct || !available.ok} title={available.reason && decisionText[available.reason]}
                        onClick={() => setTermination({ treaty: treaty.kind })}>Terminate</Button>
                    </div>;
                  })}
                </section>}
                <DiplomaticNotice>{notice}</DiplomaticNotice>
              </section>
            </div>
          </>}
    </div>
  </Dialog>;
}

function IncomingNegotiation({ request, realm, send, notice }: {
  request: NegotiationOffer; realm: RealmState; send: RealmSession["send"]; notice: string;
}) {
  const [terms, setTerms] = useState<NegotiationTerm[] | null>(null);
  const quote = terms ? realmNegotiationQuote(realm, realm.player, request.from, terms) : null;
  const changed = terms && (JSON.stringify(terms) !== JSON.stringify(request.terms) || request.intent === "demand");
  const title = terms ? "Counteroffer" : request.counterOf ? "Counteroffer terms"
    : request.intent === "demand" ? "Ultimatum" : "Council proposal";
  return <Dialog title={title} blocked wide footer={terms ? <>
    <Button onClick={() => setTerms(null)}><Icon name="back" /> Back</Button>
    <Button primary disabled={!quote?.ok || !changed} onClick={() => send({
      type: "answer-negotiation", id: request.id, response: { kind: "counter", terms },
    })}><Icon name="arrow" /> Send counteroffer</Button>
  </> : <>
    <Button className="diplomacy-demand" onClick={() => send({ type: "answer-negotiation", id: request.id, response: { kind: "reject" } })}>
      <Icon name="close" /> Reject
    </Button>
    <Button disabled={request.exchange >= MAX_NEGOTIATION_COUNTERS} onClick={() => setTerms(request.terms)}><Icon name="book" /> Counteroffer</Button>
    <Button primary onClick={() => send({ type: "answer-negotiation", id: request.id, response: { kind: "accept" } })}>
      <Icon name="check" /> Accept
    </Button>
  </>}>
    <div className="diplomacy-room diplomacy-workspace">
      <aside className="diplomacy-brief">
        <Envoy realm={realm} faction={request.from} compact />
        {request.exchange > 0 && <small className="diplomacy-exchange">Counteroffers {request.exchange} of {MAX_NEGOTIATION_COUNTERS}</small>}
        <DiplomaticNotice warning={!!quote?.error}>{notice || quote?.error || quote?.warning}</DiplomaticNotice>
      </aside>
      {terms ? <TermsEditor realm={realm} other={request.from} intent="offer" terms={terms} change={setTerms} />
        : <TermsList terms={request.terms} realm={realm} />}
    </div>
  </Dialog>;
}

export function IncomingCouncil({ realm, send, notice }: { realm: RealmState; send: RealmSession["send"]; notice: string }) {
  const packageOffer = realm.diplomacy.negotiation;
  if (packageOffer?.to === realm.player) return <IncomingNegotiation key={packageOffer.id} request={packageOffer} realm={realm} send={send} notice={notice} />;
  const request = realm.diplomacy.pending;
  if (!request) return null;
  if (request.kind === "vassalage" && request.to === realm.player) {
    return <Dialog title={"Vassalage offer"} blocked wide footer={<>
      <Button onClick={() => send({ type: "answer-vassalage", id: request.id, accept: false })}><Icon name="close" /> Reject</Button>
      <Button primary onClick={() => send({ type: "answer-vassalage", id: request.id, accept: true })}><Icon name="check" /> Accept</Button>
    </>}>
      <div className="diplomacy-room diplomacy-workspace">
        <Envoy realm={realm} faction={request.from} compact />
        <div className="diplomacy-message"><h3><Icon name="flag" />Vassalage</h3>
          <p>{`${factionName(request.vassal)} will recognize ${factionName(request.suzerain)} as its suzerain. The vassal will keep control of its cities and troops.`}</p>
          <DiplomaticNotice>{notice}</DiplomaticNotice>
        </div>
      </div>
    </Dialog>;
  }
  if (request.kind === "offer" && request.to === realm.player) {
    return <Dialog title={"Council proposal"} blocked wide footer={<>
      <Button onClick={() => send({ type: "answer-offer", id: request.id, accept: false })}><Icon name="close" /> Reject</Button>
      <Button primary onClick={() => send({ type: "answer-offer", id: request.id, accept: true })}><Icon name="check" /> Accept</Button>
    </>}>
      <div className="diplomacy-room diplomacy-workspace">
        <Envoy realm={realm} faction={request.from} compact />
        <div className="diplomacy-message"><h3><Icon name={agreementIcons[request.treaty]} />{agreementNames[request.treaty]}</h3>
          {request.treaty === "trade" && <p>Both sides receive 8 gold while trade routes are open.</p>}
          <DiplomaticNotice>{notice}</DiplomaticNotice>
        </div>
      </div>
    </Dialog>;
  }
  if (request.kind === "call" && (request.stage === "invite" ? request.defender : request.ally) === realm.player) {
    const invite = request.stage === "invite";
    return <Dialog title={invite ? "Call ally?" : "Defensive call"} blocked wide footer={<>
      <Button onClick={() => send({ type: "answer-call", id: request.id, accept: false })}>Decline</Button>
      <Button primary onClick={() => send({ type: "answer-call", id: request.id, accept: true, confirmBreach: true })}>
        <Icon name="guard" />{invite ? "Call in" : "Join"}
      </Button>
    </>}>
      <div className="diplomacy-room diplomacy-workspace">
        <Envoy realm={realm} faction={invite ? request.ally : request.defender} compact />
        <div className="diplomacy-message"><h3><Icon name="sword" /> War declared</h3>
          <p>{`${factionName(request.aggressor)} declared war on ${factionName(request.defender)}.`} {invite
            ? `You can request aid from ${factionName(request.ally)}.` : "Participation means entering the war."}</p>
          <DiplomaticNotice>{notice}</DiplomaticNotice>
        </div>
      </div>
    </Dialog>;
  }
  return null;
}

export function Commander({ hero, realm, send, close }: {
  hero: Hero; realm: RealmState; send: RealmSession["send"]; close: () => void;
}) {
  const [planned, setPlanned] = useState<HeroBranch | null>(null);
  const canLearn = hero.factionId === realm.player && realm.turn === realm.player && realm.phase === "orders"
    && hero.groupId !== null && availableSkills(hero) > 0;
  const ownTurn = realm.factions.find(({ id }) => id === hero.factionId)?.turns ?? 0;
  const availability = heroAvailability(hero, ownTurn);
  const branchName = (branch: HeroBranch) => branch === "logistics" ? "Logistics" : hero.profession === "admiral" ? "Sea" : "Command";
  const army = realm.armies.find(({ id }) => id === hero.groupId);
  const fleet = realm.fleets.find(({ id }) => id === hero.groupId);
  const fieldUnit = army?.units[0];
  const ship = fleet?.ships[0];
  const name = fieldUnit ? LAND_UNITS[fieldUnit.kind].name : ship ? NAVAL_SHIPS[ship.kind].name : null;
  const previewHero = planned ? { ...hero, skills: { ...hero.skills, [planned]: hero.skills[planned] + 1 } } : null;
  const sample = { strength: fieldUnit?.strength ?? ship?.condition ?? 100, morale: fieldUnit && LAND_UNITS[fieldUnit.kind].morale, defendingHome: true };
  const currentEffects = heroBattleEffects(hero, sample);
  const nextEffects = heroBattleEffects(previewHero, sample);
  const baseSight = hero.profession === "admiral" ? 60 : hero.factionId === 4 ? 54 : 48;
  const isGulka = hero.factionId === 1 && hero.name === "Gulka";

  return <Dialog title={hero.name} onClose={close} compact>
    <div className="commander-sheet">
      <aside className="commander-identity">
        {isGulka ? <GulkaPortrait className="commander-portrait" /> : <Crest id={hero.factionId} size="large" />}
        <div>
          <strong>{hero.profession === "general" ? "Commander" : "Admiral"} · Rank {heroRank(hero)}</strong>
          <small>{availability === "assigned" ? "Active" : availability === "ready" ? "In reserve" : `Returns on turn ${hero.woundedUntil ?? hero.availableTurn}`}</small>
        </div>
        <dl className="realm-data">
          <div><dt>Experience</dt><dd>{hero.experience} / 12</dd></div>
          <div><dt>{HERO_TRAITS[hero.trait]}</dt><dd>{hero.traitCompleted ? "Completed" : "Unlocked"}</dd></div>
        </dl>
        <progress value={hero.experience} max={12} aria-label={"Commander experience"} />
      </aside>
      <section className="commander-development">
        <header><h3>Development</h3><span>Available ranks <b>{availableSkills(hero)}</b></span></header>
        {(["profession", "logistics"] as const).map((branch) => <div className="skill-row" key={branch}>
          <strong>{branchName(branch)}</strong>
          <div className="skill-track">{[0, 1, 2].map((step) => <Button key={step}
            disabled={!canLearn || step !== hero.skills[branch]}
            aria-pressed={planned === branch && step === hero.skills[branch]}
            title={skillEffects[branch === "logistics" ? "logistics" : hero.profession][step]}
            onClick={() => setPlanned(branch)}>
            {step < hero.skills[branch] ? "✓ " : ""}{["I", "II", "III"][step]}</Button>)}</div>
        </div>)}
        {planned && <div className="council-preview"><p>{skillEffects[planned === "logistics" ? "logistics" : hero.profession][hero.skills[planned]]}</p>
          {previewHero && <dl className="realm-data">
            {name && currentEffects.morale !== nextEffects.morale && <div><dt>{name} · morale</dt><dd>{currentEffects.morale} → {nextEffects.morale}</dd></div>}
            {name && currentEffects.shield !== nextEffects.shield && <div><dt>{name} · defensive shield</dt><dd>{currentEffects.shield} → {nextEffects.shield}</dd></div>}
            {heroSight(hero, baseSight) !== heroSight(previewHero, baseSight) && <div><dt>Vision radius</dt><dd>{heroSight(hero, baseSight)} → {heroSight(previewHero, baseSight)}</dd></div>}
          </dl>}
          <Button primary disabled={!canLearn} onClick={() => { if (send({ type: "learn-skill", heroId: hero.id, branch: planned })) setPlanned(null); }}>Learn rank</Button></div>}
      </section>
    </div>
  </Dialog>;
}
