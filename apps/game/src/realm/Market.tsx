import { useState } from "react";
import { cityCommodityQuotes, commodityNames, realmPortContractUsage, realmPortSpotUsage, realmTradeContractQuotes, realmTradeContractTerms } from "@crownmere/simulation";
import type { RealmCity, RealmState, RealmTradeContract, RealmTradeContractTerm, TradeDirection } from "@crownmere/simulation";
import { Icon } from "../icons";
import { Button, factionName, provinceName } from "./ui";
import type { RealmSession } from "./useRealm";
import "./market.css";

const contractStatuses = { active: "Active", paused: "Suspended", completed: "Fulfilled", terminated: "Terminated" };
const ongoing = ({ status }: RealmTradeContract) => status === "active" || status === "paused";

function ContractCard({ contract, realm, session }: {
  contract: RealmTradeContract; realm: RealmState; session: RealmSession;
}) {
  const active = ongoing(contract);
  const paid = contract.faction === realm.player ? contract.direction === "buy" : contract.direction === "sell";
  const other = contract.faction === realm.player ? contract.partnerId : contract.faction;
  const cost = paid ? contract.payment + contract.shipping : contract.payment;
  return <article className="market-contract" data-status={contract.status}>
    <header><strong>{commodityNames[contract.commodity]} · {paid ? "Purchase" : "Sale"}</strong>
      <span>{contractStatuses[contract.status]}</span></header>
    <p>{factionName(other)} · {provinceName(contract.cityId)} — {provinceName(contract.partnerPortId)}</p>
    <p>{`${contract.delivered} of ${contract.deliveries} deliveries · ${contract.amount} units · ${cost} gold per delivery`}</p>
    {contract.reason && <small>{contract.reason}</small>}
    {active && (contract.faction === realm.player || contract.partnerId === realm.player)
      && <Button disabled={realm.turn !== realm.player || realm.phase !== "orders"}
      onClick={() => session.send({ type: "cancel-trade-contract", contractId: contract.id })}>Terminate contract</Button>}
  </article>;
}

export function MarketServices({ city, realm, session }: { city: RealmCity; realm: RealmState; session: RealmSession }) {
  const partners = realm.factions.filter(({ id, eliminated }) => !eliminated && id !== city.owner);
  const [partnerId, setPartner] = useState<number>();
  const [direction, setDirection] = useState<TradeDirection>("buy");
  const [term, setTerm] = useState<RealmTradeContractTerm | 0>(0);
  const [view, setView] = useState<"order" | "contracts">("order");
  const selected = partners.find(({ id }) => id === partnerId)?.id ?? partners[0]?.id;
  const quotes = view !== "order" || selected === undefined ? [] : term === 0 ? cityCommodityQuotes(realm, city.id, selected, direction)
    : realmTradeContractQuotes(realm, city.id, selected, direction);
  const quote = quotes[0];
  const slots = realmPortContractUsage(realm, city.id);
  const spotSlots = term === 0 ? realmPortSpotUsage(realm, city.id) : undefined;
  const destinationSlots = term > 0 && quote && realmPortContractUsage(realm, quote.voyage.partnerPortId);
  const contracts = (realm.tradeContracts ?? []).filter((item) => item.cityId === city.id || item.partnerPortId === city.id);
  const current = contracts.filter(ongoing);
  const past = (realm.tradeContracts ?? []).filter((item) => !ongoing(item) && (contracts.includes(item)
    || item.faction === realm.player || item.partnerId === realm.player)).reverse();
  return <div className="market-services">
    <nav className="market-capacity" aria-label={"Market sections"}>
      <Button aria-pressed={view === "order"} onClick={() => setView("order")}><Icon name="coin" /> New deal</Button>
      <Button aria-pressed={view === "contracts"} onClick={() => setView("contracts")}>
        <Icon name="book" /> Port contracts <b>{slots.active} / {slots.capacity}</b>
      </Button>
    </nav>
    {view === "order" ? <>
    {!!partners.length && <div className="market-order-options">
      <label>Trade partner<select value={selected} onChange={(event) => setPartner(Number(event.target.value))}>
        {partners.map(({ id }) => <option key={id} value={id}>{factionName(id)}</option>)}
      </select></label>
      <label>Deal<select value={direction} onChange={(event) => setDirection(event.target.value as TradeDirection)}>
        <option value="buy">Buy</option><option value="sell">Sell</option>
      </select></label>
      <label>Deliveries<select value={term} onChange={(event) => setTerm(Number(event.target.value) as typeof term)}>
        <option value={0}>One-off</option>
        {realmTradeContractTerms.map((deliveries) => <option key={deliveries} value={deliveries}>{deliveries} {deliveries === 3 ? "deliveries" : "deliveries"}</option>)}
      </select></label>
    </div>}
    {quote ? <p>{quote.voyage.market === "local" ? "Coastal trade" : "Overseas trade"} · {provinceName(quote.voyage.portId)} — {provinceName(quote.voyage.partnerPortId)}.
      {spotSlots && <> Spot slots {spotSlots.active} / {spotSlots.capacity}.</>}
      {destinationSlots && <> Partner contracts {destinationSlots.active} / {destinationSlots.capacity}.</>}</p>
      : <p>Trade requires open voyages from both ports and peace with the partner.</p>}
    {term > 0 && <p className="market-shipping-note">First delivery immediately. Remaining deliveries on your turns at the same price.</p>}
    <div className="realm-buy-list">
      {quotes.map(({ order, amount, payment, shipping, blockadeToll, reason, voyage }) => {
        const price = direction === "buy" ? payment + shipping : payment - blockadeToll;
        return <Button key={order.commodity} disabled={!!reason}
          onClick={() => session.send(term === 0 ? { type: "trade-commodity", ...order }
            : { type: "sign-trade-contract", ...order, partnerPortId: voyage.partnerPortId, deliveries: term })}>
          <Icon name="coin" /><span><b>{commodityNames[order.commodity]} · {amount} units</b>
            <small>{reason ?? (term === 0 ? direction === "buy" ? `${price} gold including transport` : `Income ${price} gold`
              : `${price} gold per delivery · ${price * term} over ${term}`)}</small>
            {!reason && blockadeToll > 0 && <small>{direction === "buy" ? `${blockadeToll} gold port tribute deducted from seller revenue`
              : `Price ${payment} gold · port tribute −${blockadeToll} gold`}</small>}
          </span>
        </Button>;
      })}
    </div>
    </> : <>
      {current.length ? <section className="market-contracts" aria-label={"Active contracts"}>
        {current.map((contract) => <ContractCard key={contract.id} contract={contract} realm={realm} session={session} />)}
      </section> : <p>No active contracts in this port.</p>}
      {past.length > 0 && <details className="market-contract-history"><summary>Completed contracts</summary>
        <div className="market-contracts">{past.map((contract) => <ContractCard key={contract.id} contract={contract} realm={realm} session={session} />)}</div>
      </details>}
    </>}
  </div>;
}
