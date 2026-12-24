import { commodityNames, forecastRealmIncome, provinceCommodities, provinceStock } from "@crownmere/simulation";
import type { RealmState } from "@crownmere/simulation";
import { Icon } from "../icons";
import { Button, Dialog, provinceName } from "./ui";

type LedgerView = "forecast" | "previous";

export function CampaignTreasury({ realm, player, incomeView, onIncomeView, onTaxes, onClose }: {
  realm: RealmState;
  player: RealmState["factions"][number];
  incomeView: LedgerView;
  onIncomeView: (view: LedgerView) => void;
  onTaxes: () => void;
  onClose: () => void;
}) {
  const treasury = incomeView === "previous" ? player.ledger : forecastRealmIncome(realm, realm.player);
  if (!treasury) return null;
  return <Dialog title={"Treasury"} onClose={onClose}>
    {!realm.tutorial && <Button onClick={onTaxes}><Icon name="coin" /> Taxes</Button>}
    <div className="realm-segments">
      <Button aria-pressed={incomeView === "forecast"} onClick={() => onIncomeView("forecast")}>Next turn</Button>
      <Button disabled={!player.ledger} aria-pressed={incomeView === "previous"} onClick={() => onIncomeView("previous")}>Last ledger</Button>
    </div>
    <p>{incomeView === "forecast" ? "Next payment under current conditions." : `Payment for round ${treasury.round ?? realm.round}.`}</p>
    <dl className="realm-data">
      <div><dt>City income</dt><dd>+{treasury.gold - (treasury.levelIncome ?? 0)}</dd></div>
      {!!treasury.levelIncome && <div><dt>City growth</dt><dd>+{treasury.levelIncome}</dd></div>}
      {!!treasury.supportGold && <div><dt>Support for small realms</dt><dd>{`+${treasury.supportGold} gold · +${treasury.supportReserves ?? 0} res.`}</dd></div>}
      <div><dt>Voyages</dt><dd>+{treasury.portIncome}</dd></div>
      <div><dt>Trade agreement</dt><dd>+{treasury.treatyIncome}</dd></div><div><dt>Army upkeep</dt><dd>−{treasury.landUpkeep}</dd></div>
      {!!treasury.tributePaid && <div><dt>Treaty payments</dt><dd>−{treasury.tributePaid}</dd></div>}
      <div><dt>Fleet upkeep</dt><dd>−{treasury.fleetUpkeep}</dd></div><div><dt>Gold</dt><dd>{treasury.net >= 0 ? "+" : ""}{treasury.net}</dd></div>
      <div><dt>Reserves</dt><dd>+{treasury.reserves}</dd></div>
    </dl>
    {!realm.tutorial && <dl className="realm-data" aria-label={"Stockpiles and production"}>
      {provinceCommodities.map((commodity) => <div key={commodity}>
        <dt>{commodityNames[commodity]}</dt>
        <dd>{provinceStock(player)[commodity]}{treasury.production ? `  · +${treasury.production[commodity]} per turn` : ""}</dd>
      </div>)}
      {!!treasury.foodUse && <div><dt>City food consumption</dt><dd>−{treasury.foodUse}</dd></div>}
      {!!treasury.foodTributePaid && <div><dt>Contract deliveries</dt><dd>−{treasury.foodTributePaid} units</dd></div>}
      {provinceCommodities.map((kind) => !!treasury.materialTributePaid?.[kind] && <div key={kind}>
        <dt>Contract deliveries · {commodityNames[kind]}</dt><dd>−{treasury.materialTributePaid[kind]} units</dd>
      </div>)}
      {!!treasury.foodShortage && <div><dt>Food shortage</dt><dd>{treasury.foodShortage}</dd></div>}
    </dl>}
    {incomeView === "previous" && treasury.voyages?.map((voyage) => <p key={voyage.portId}>
      {provinceName(voyage.portId)} · {voyage.income ? `+${voyage.income} gold` : "Voyage unpaid"}
    </p>)}
  </Dialog>;
}
