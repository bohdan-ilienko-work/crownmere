import { useState } from "react";
import { cityCommodityQuotes, commodityNames, realmPortContractUsage, realmPortSpotUsage, realmTradeContractQuotes, realmTradeContractTerms } from "@crownmere/simulation";
import type { RealmCity, RealmState, RealmTradeContract, RealmTradeContractTerm, TradeDirection } from "@crownmere/simulation";
import { Icon } from "../icons";
import { Button, factionName, provinceName } from "./ui";
import type { RealmSession } from "./useRealm";
import "./market.css";

const contractStatuses = { active: "Действует", paused: "Приостановлен", completed: "Выполнен", terminated: "Расторгнут" };
const ongoing = ({ status }: RealmTradeContract) => status === "active" || status === "paused";

function ContractCard({ contract, realm, session }: {
  contract: RealmTradeContract; realm: RealmState; session: RealmSession;
}) {
  const active = ongoing(contract);
  const paid = contract.faction === realm.player ? contract.direction === "buy" : contract.direction === "sell";
  const other = contract.faction === realm.player ? contract.partnerId : contract.faction;
  const cost = paid ? contract.payment + contract.shipping : contract.payment;
  return <article className="market-contract" data-status={contract.status}>
    <header><strong>{commodityNames[contract.commodity]} · {paid ? "Покупка" : "Продажа"}</strong>
      <span>{contractStatuses[contract.status]}</span></header>
    <p>{factionName(other)} · {provinceName(contract.cityId)} — {provinceName(contract.partnerPortId)}</p>
    <p>{contract.delivered} из {contract.deliveries} поставок · {contract.amount} ед. · {cost} золота за поставку</p>
    {contract.reason && <small>{contract.reason}</small>}
    {active && (contract.faction === realm.player || contract.partnerId === realm.player)
      && <Button disabled={realm.turn !== realm.player || realm.phase !== "orders"}
      onClick={() => session.send({ type: "cancel-trade-contract", contractId: contract.id })}>Расторгнуть контракт</Button>}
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
    <nav className="market-capacity" aria-label="Разделы рынка">
      <Button aria-pressed={view === "order"} onClick={() => setView("order")}><Icon name="coin" /> Новая сделка</Button>
      <Button aria-pressed={view === "contracts"} onClick={() => setView("contracts")}>
        <Icon name="book" /> Контракты порта <b>{slots.active} / {slots.capacity}</b>
      </Button>
    </nav>
    {view === "order" ? <>
    {!!partners.length && <div className="market-order-options">
      <label>Торговый партнёр<select value={selected} onChange={(event) => setPartner(Number(event.target.value))}>
        {partners.map(({ id }) => <option key={id} value={id}>{factionName(id)}</option>)}
      </select></label>
      <label>Сделка<select value={direction} onChange={(event) => setDirection(event.target.value as TradeDirection)}>
        <option value="buy">Купить</option><option value="sell">Продать</option>
      </select></label>
      <label>Поставки<select value={term} onChange={(event) => setTerm(Number(event.target.value) as typeof term)}>
        <option value={0}>Разовая</option>
        {realmTradeContractTerms.map((deliveries) => <option key={deliveries} value={deliveries}>{deliveries} {deliveries === 3 ? "поставки" : "поставок"}</option>)}
      </select></label>
    </div>}
    {quote ? <p>{quote.voyage.market === "local" ? "Прибрежная торговля" : "Заморская торговля"} · {provinceName(quote.voyage.portId)} — {provinceName(quote.voyage.partnerPortId)}.
      {spotSlots && <> Разовые места {spotSlots.active} / {spotSlots.capacity}.</>}
      {destinationSlots && <> Контракты партнёра {destinationSlots.active} / {destinationSlots.capacity}.</>}</p>
      : <p>Для обмена нужны открытые рейсы из обоих портов и мир с партнёром.</p>}
    {term > 0 && <p className="market-shipping-note">Первая поставка сразу. Остальные в свой ход по той же цене.</p>}
    <div className="realm-buy-list">
      {quotes.map(({ order, amount, payment, shipping, blockadeToll, reason, voyage }) => {
        const price = direction === "buy" ? payment + shipping : payment - blockadeToll;
        return <Button key={order.commodity} disabled={!!reason}
          onClick={() => session.send(term === 0 ? { type: "trade-commodity", ...order }
            : { type: "sign-trade-contract", ...order, partnerPortId: voyage.partnerPortId, deliveries: term })}>
          <Icon name="coin" /><span><b>{commodityNames[order.commodity]} · {amount} ед.</b>
            <small>{reason ?? (term === 0 ? direction === "buy" ? `${price} золота, включая перевозку` : `Доход ${price} золота`
              : `${price} золота за поставку · ${price * term} за ${term}`)}</small>
            {!reason && blockadeToll > 0 && <small>{direction === "buy" ? `Из выручки продавца удержат ${blockadeToll} зол. портовой дани`
              : `Цена ${payment} зол. · портовая дань −${blockadeToll} зол.`}</small>}
          </span>
        </Button>;
      })}
    </div>
    </> : <>
      {current.length ? <section className="market-contracts" aria-label="Действующие контракты">
        {current.map((contract) => <ContractCard key={contract.id} contract={contract} realm={realm} session={session} />)}
      </section> : <p>В этом порту нет действующих контрактов.</p>}
      {past.length > 0 && <details className="market-contract-history"><summary>Завершённые контракты</summary>
        <div className="market-contracts">{past.map((contract) => <ContractCard key={contract.id} contract={contract} realm={realm} session={session} />)}</div>
      </details>}
    </>}
  </div>;
}
