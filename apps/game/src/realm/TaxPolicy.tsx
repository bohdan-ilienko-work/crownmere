import { useState } from "react";
import { realmFactionTaxes, realmTaxRateFactors, realmTaxRateNames, realmTaxRates } from "@crownmere/simulation";
import type { RealmState, RealmTaxRate } from "@crownmere/simulation";
import { Icon } from "../icons";
import { Button, Dialog, provinceName } from "./ui";
import type { RealmSession } from "./useRealm";
import "./tax-policy.css";

type TaxCity = ReturnType<typeof realmFactionTaxes>["cities"][number];
const change = (amount: number) => amount > 0 ? `+${amount}` : amount < 0 ? `−${Math.abs(amount)}` : "0";
const risk = (unrest: number) => unrest >= 80 ? "critical" : unrest >= 50 ? "high" : "calm";

function TaxRates({ rate, disabled, choose }: { rate: RealmTaxRate | null; disabled: boolean; choose: (rate: RealmTaxRate) => void }) {
  return <div className="tax-rates" role="group" aria-label="Налоговая ставка">
    {realmTaxRates.map((key) => <Button key={key} aria-pressed={rate === key} disabled={disabled}
      onClick={() => choose(key)}><strong>{realmTaxRateNames[key]}</strong>
      <small>{Math.round(realmTaxRateFactors[key] * 100)}% дохода города</small></Button>)}
  </div>;
}

function CityProjection({ city }: { city: TaxCity }) {
  const atLimit = city.factors.reduce((total, factor) => total + factor.loyalty, 0) !== city.loyaltyDelta
    || city.factors.reduce((total, factor) => total + factor.unrest, 0) !== city.unrestDelta;
  return <>
    <dl className="tax-projection">
      <div><dt>Налоговый доход</dt><dd>{city.gold} <small>зол.</small>{city.goldDelta !== 0 &&
        <small className="tax-projection-delta"> ({change(city.goldDelta)} к базовому)</small>}</dd></div>
      <div><dt>Население</dt><dd>{city.population}<small className="tax-projection-delta">{change(city.populationDelta)} за ход</small></dd></div>
      <div><dt>Лояльность</dt><dd>{city.loyalty}<small className="tax-projection-delta">{change(city.loyaltyDelta)} за ход</small></dd></div>
      <div data-tax-risk={risk(city.unrest)}><dt>Беспорядки</dt><dd>{city.unrest}<small className="tax-projection-delta">{change(city.unrestDelta)} за ход</small></dd></div>
    </dl>
    {city.factors.length > 0 && <details className="tax-factors" onToggle={(event) => {
      const details = event.currentTarget;
      const scroll = details.closest<HTMLElement>(".realm-dialog-body");
      if (!details.open || !scroll) return;
      const visible = scroll.getBoundingClientRect();
      const bounds = details.getBoundingClientRect();
      if (bounds.bottom > visible.bottom) scroll.scrollTop += bounds.top - visible.top - 6;
    }}>
      <summary>Что влияет на довольствие</summary>
      <table>
        <thead><tr><th scope="col">Причина</th><th scope="col">Лояльность</th><th scope="col">Беспорядки</th></tr></thead>
        <tbody>{city.factors.map(({ id, label, loyalty, unrest }) => <tr key={id}>
          <th scope="row">{label}</th>
          <td data-tax-effect={loyalty > 0 ? "benefit" : loyalty < 0 ? "harm" : undefined}>{loyalty ? change(loyalty) : "—"}</td>
          <td data-tax-effect={unrest < 0 ? "benefit" : unrest > 0 ? "harm" : undefined}>{unrest ? change(unrest) : "—"}</td>
        </tr>)}</tbody>
      </table>
      {atLimit && <p>Итог ограничен пределами шкалы от 0 до 100.</p>}
    </details>}
  </>;
}

export function TaxPolicy({ realm, session, initialCityId, close }: {
  realm: RealmState; session: RealmSession; initialCityId?: string; close: () => void;
}) {
  const [picked, setPicked] = useState(initialCityId);
  const estimate = realmFactionTaxes(realm);
  const cities = [...estimate.cities].sort((a, b) => provinceName(a.cityId).localeCompare(provinceName(b.cityId), "ru"));
  const city = cities.find(({ cityId }) => cityId === picked);
  const cityName = city ? provinceName(city.cityId) : undefined;
  const canEdit = !realm.tutorial && realm.phase === "orders" && realm.turn === realm.player;
  return <Dialog title="Налоги" onClose={close} wide footer={<div className="tax-footer">
    {session.notice && <small role="status">{session.notice}</small>}
    <Button primary onClick={close}>Готово <Icon name="check" /></Button>
  </div>}>
    <section className="tax-policy">
      <nav className="tax-navigation" aria-label="Владения для налогообложения">
        <button type="button" className="tax-empire-nav" aria-pressed={!city} onClick={() => setPicked(undefined)}>
          <Icon name="flag" /><strong>Вся держава</strong><small>{cities.length}</small>
        </button>
        <div className="tax-cities">
          {cities.map((item) => <button key={item.cityId} type="button" aria-pressed={item.cityId === city?.cityId}
            data-tax-risk={risk(item.unrest)} onClick={() => setPicked(item.cityId)}>
            <Icon name="city" />
            <span className="tax-city-label">
              <strong>{provinceName(item.cityId)}</strong>
              <small>{realmTaxRateNames[item.rate]}{item.override && " · местная ставка"}</small>
            </span>
            <b className="tax-city-income">{item.gold} <small>зол.</small></b>
          </button>)}
        </div>
      </nav>
      <div className="tax-policy-main">
        <header><h3>{cityName ?? "Ставка державы"}</h3>
          <p>Прогноз на следующий собственный ход</p></header>
        {city ? <>
          <CityProjection key={city.cityId} city={city} />
          <div className="tax-city-default">
            <Button aria-pressed={city.override === undefined} disabled={!canEdit}
              onClick={() => session.send({ type: "set-city-tax", cityId: city.cityId, rate: null })}>
              По ставке державы · {realmTaxRateNames[estimate.rate]}
            </Button>
          </div>
          <TaxRates rate={city.override ?? null} disabled={!canEdit} choose={(rate) => {
            session.send({ type: "set-city-tax", cityId: city.cityId, rate });
          }} />
          {city.unrest >= 50 && <p className="tax-risk-note" data-tax-risk={risk(city.unrest)}>
            {city.unrest >= 80 ? "Критические беспорядки. При 100 начнётся восстание." : "В городе растёт напряжённость."}
          </p>}
        </> : <>
          <dl className="tax-projection">
            <div><dt>Налоговый доход</dt><dd>{estimate.gold} <small>зол.</small>{estimate.goldDelta !== 0 &&
              <small className="tax-projection-delta"> ({change(estimate.goldDelta)} к базовому)</small>}</dd></div>
            <div><dt>Население державы</dt><dd>{estimate.population}</dd></div>
            <div data-tax-risk={estimate.discontent ? "high" : "calm"}><dt>Владения с беспорядками</dt><dd>{estimate.discontent}</dd></div>
            <div><dt>Местные ставки</dt><dd>{estimate.overrides}</dd></div>
          </dl>
          <TaxRates rate={estimate.rate} disabled={!canEdit} choose={(rate) => session.send({ type: "set-tax-policy", rate })} />
          {estimate.overrides > 0 && <Button className="tax-reset" disabled={!canEdit} onClick={() => {
            session.send({ type: "set-tax-policy", rate: estimate.rate, resetCityOverrides: true });
          }}>Применить общую ставку ко всем городам</Button>}
        </>}
        {!canEdit && <p>{realm.tutorial ? "Ставки можно менять в основной кампании." : "Изменить налог можно в свой ход."}</p>}
      </div>
    </section>
  </Dialog>;
}
