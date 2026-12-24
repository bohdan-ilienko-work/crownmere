import { useEffect, useRef } from "react";
import { heroForGroup } from "@crownmere/simulation";
import type { RealmState } from "@crownmere/simulation";
import { Icon } from "../icons";
import type { Group } from "./Services";
import { provinceName } from "./ui";
import "./forces.css";

export function Forces({ groups, realm, selected, type, changeType, close, choose }: {
  groups: Group[];
  realm: RealmState;
  selected: string | null;
  type: Group["type"];
  changeType: (type: Group["type"]) => void;
  close: (restoreFocus: boolean) => void;
  choose: (group: Group) => void;
}) {
  const drawer = useRef<HTMLElement>(null);
  const activeTab = useRef<HTMLButtonElement>(null);
  const own = groups.filter((group) => group.faction === realm.player && group.type === type);

  useEffect(() => {
    activeTab.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    function dismiss(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      close(!!drawer.current?.contains(document.activeElement));
    }

    document.addEventListener("keydown", dismiss);
    return () => document.removeEventListener("keydown", dismiss);
  }, [close]);

  return <section ref={drawer} id="realm-forces" className="forces-drawer" aria-labelledby="realm-forces-title">
    <header className="forces-drawer-heading">
      <h2 id="realm-forces-title">Your forces</h2>
      <div className="forces-drawer-tabs" role="group" aria-label={"Force type"}>
        <button ref={type === "army" ? activeTab : undefined} type="button" aria-pressed={type === "army"}
          onClick={() => changeType("army")}>Armies</button>
        <button ref={type === "fleet" ? activeTab : undefined} type="button" aria-pressed={type === "fleet"}
          onClick={() => changeType("fleet")}>Fleets</button>
      </div>
      <button type="button" className="forces-drawer-close" title={"Close forces list"} aria-label={"Close forces list"}
        onClick={() => close(true)}><Icon name="close" /></button>
    </header>
    <div key={type} className="forces-drawer-scroll">
      {own.length ? <ul>
        {own.map((group) => {
          const commander = heroForGroup(realm.heroes, group.id);
          const count = group.type === "army" ? group.units.length : group.ships.length;
          const carrier = group.type === "army" && group.embarkedOn ? heroForGroup(realm.heroes, group.embarkedOn) : undefined;
          const embarked = group.type === "army" && Boolean(group.embarkedOn);
          const location = embarked ? (carrier ? `Aboard · ${carrier.name}` : "On board")
            : group.held ? "Awaiting return" : group.type === "army" && group.cityId ? provinceName(group.cityId)
              : group.type === "army" && group.siegeCityId ? `Siege · ${provinceName(group.siegeCityId)}`
                : group.type === "army" ? "In the field" : "At sea";
          return <li key={group.id}>
            <button type="button" className="forces-drawer-row" disabled={group.held || embarked}
              aria-pressed={selected === group.id} onClick={() => choose(group)}>
              <span className="forces-drawer-glyph"><Icon name={group.type === "army" ? "sword" : "flag"} /></span>
              <span className="forces-drawer-unit">
                <b>{commander?.name ?? (group.type === "army" ? "Unit " + group.id.split("-").at(-1) : "Fleet")}</b>
                <small>{location} · {count} {group.type === "army" ? "units" : "ships"}</small>
              </span>
              <strong>{`${Math.floor(group.movement)} MP`}</strong>
            </button>
          </li>;
        })}
      </ul> : <p>{type === "army" ? "No field armies yet." : "No fleets yet."}</p>}
    </div>
  </section>;
}
