import { useState } from "react";
import { BATTLE_WEATHERS, LAND_UNITS, NAVAL_SHIPS, tacticalScenarioRoster, tacticalScenarios } from "@crownmere/simulation";
import { WeatherPicker, type WeatherChoice } from "./BattleWeather";
import type { BattleWeather, BattleSide, LandUnitKind, ShipKind, TacticalScenario } from "@crownmere/simulation";
import { Icon } from "../icons";
import { translate } from "../locales/messages";
import siegeArt from "../assets/codex/siege.webp";
import bridgeArt from "../assets/codex/terrain.webp";
import ambushArt from "../assets/codex/reinforcements.webp";
import fieldArt from "../assets/codex/deployment.webp";
import navalArt from "../assets/codex/naval-battle.webp";
import { Button, Dialog, factionName } from "./ui";
import { EnvoyPortrait } from "./EnvoyPortrait";
import { UnitPortrait } from "./UnitPortrait";
import "./battle-library.css";

type Category = TacticalScenario["category"];
const categories = {
  siege: { label: "Fortresses", icon: "gate", art: siegeArt },
  bridge: { label: "Crossings", icon: "bridge", art: bridgeArt },
  ambush: { label: "Ambushes", icon: "bow", art: ambushArt },
  field: { label: "Field", icon: "sword", art: fieldArt },
  naval: { label: "Naval", icon: "flag", art: navalArt },
} as const;
const labels = { attacker: "Attackers", defender: "Defenders" };

function unitName(kind: string) {
  return translate(LAND_UNITS[kind as LandUnitKind]?.name ?? NAVAL_SHIPS[kind as ShipKind]?.name ?? "General's bodyguard");
}

export function BattleLibrary({ start, close }: {
  start: (scenario: TacticalScenario, side: BattleSide, weather: BattleWeather) => boolean;
  close: () => void;
}) {
  const [category, setCategory] = useState<Category | "all">("all");
  const [selection, setSelection] = useState(tacticalScenarios[0]);
  const [side, setSide] = useState<BattleSide>(selection.playerSide ?? "attacker");
  const [weather, setWeather] = useState<WeatherChoice>(selection.weather);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const shown = tacticalScenarios.filter((scenario) => category === "all" || scenario.category === category);

  function choose(scenario: TacticalScenario) {
    setSelection(scenario);
    setWeather((current) => current === "random" ? current : scenario.weather);
    setSide(scenario.playerSide ?? "attacker");
    setError(false);
  }

  function chooseCategory(next: Category | "all") {
    if (next !== "all" && selection.category !== next) {
      const first = tacticalScenarios.find(({ category }) => category === next);
      if (first) choose(first);
    }
    setCategory(next);
  }

  async function launch() {
    setLoading(true);
    setError(false);
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    try {
      const conditions = weather === "random" ? BATTLE_WEATHERS[Math.floor(Math.random() * BATTLE_WEATHERS.length)] : weather;
      if (!start(selection, side, conditions)) setError(true);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }

  return <Dialog title={"Tactical Battles"} wide blocked={loading} onClose={close}
    footer={<div className="battle-library-footer">
      <div className="battle-library-sides" role="group" aria-label={"Play as"}>
        {(["attacker", "defender"] as const).map((team) => {
          const faction = selection[team];
          const count = team === "attacker" ? selection.attackerCount : selection.defenderCount;
          return <Button key={team} aria-pressed={side === team} disabled={loading} onClick={() => setSide(team)}>
            <EnvoyPortrait id={faction} />
            <span><small>{labels[team]} · {count} {selection.category === "naval" ? "ships" : "units"}</small><b>{factionName(faction)}</b></span>
          </Button>;
        })}
      </div>
      {error && <span role="alert">Could not prepare the battlefield.</span>}
      <Button primary disabled={loading} onClick={() => void launch()}><Icon name="sword" />{loading ? "Preparing battlefield…" : "To deployment"}</Button>
    </div>}>
    <div className="battle-library">
      <nav className="battle-library-filters" aria-label={"Battle types"}>
        <Button aria-pressed={category === "all"} onClick={() => chooseCategory("all")}>All {tacticalScenarios.length}</Button>
        {(Object.keys(categories) as Category[]).map((id) =>
          <Button key={id} aria-pressed={category === id} onClick={() => chooseCategory(id)}>{categories[id].label}</Button>)}
      </nav>
      <ul className="battle-library-list" aria-label={"Scenarios"} key={category}>
        {shown.map((scenario) => <li key={scenario.id}>
          <Button aria-pressed={selection.id === scenario.id} onClick={() => choose(scenario)}>
            <Icon name={categories[scenario.category].icon} /><span>{scenario.title}</span><Icon name="arrow" />
          </Button>
        </li>)}
      </ul>
      <section key={selection.id} className="battle-library-brief" aria-label={selection.title}>
        <h3>{selection.title}</h3>
        <WeatherPicker weather={weather} naval={selection.category === "naval"} onChange={setWeather} disabled={loading} />
        <p>{selection.description}</p>
        <img src={categories[selection.category].art} alt="" draggable={false} />
        <ul className="battle-library-roster" aria-label={`Forces · ${factionName(selection[side])}`}>
          {tacticalScenarioRoster(selection, side).map(({ kind, count }) => <li key={kind} title={unitName(kind)}>
            <UnitPortrait kind={kind} faction={selection[side]} commander={kind === "guard" ? "Guard" : undefined} />
            <span aria-label={`${unitName(kind)} × ${count}`}>×{count}</span>
          </li>)}
        </ul>
      </section>
    </div>
  </Dialog>;
}
