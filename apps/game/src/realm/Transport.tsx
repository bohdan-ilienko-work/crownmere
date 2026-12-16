import {
  atlas, heroForGroup, realmCargoTransferProblem, realmCitiesIntel, realmDisembarkProblem, realmEmbarkProblem, realmFleetCargo,
  realmFleetTransportCapacity, realmFleetTransportLoad, realmPorts,
} from "@crownmere/simulation";
import type { Fleet, NavalPort, RealmAction, RealmState } from "@crownmere/simulation";
import { Icon } from "../icons";
import { Button, Dialog, provinceName } from "./ui";
import { IntelCrest, intelOwnerName } from "./Intel";

type TransportOrder = Extract<RealmAction, { type: "embark" | "disembark" | "transfer-cargo" }>;

type TransportSelection =
  | { kind: "embark"; portId: string; armyId: string }
  | { kind: "disembark"; portId: string; fleetId: string };

export function TransportOrders({ realm, selection, notice, close, issue }: {
  realm: RealmState;
  selection: TransportSelection;
  notice: string;
  close: () => void;
  issue: (order: TransportOrder) => void;
}) {
  const { portId } = selection;
  const dock = atlas.provinces.find(({ id }) => id === portId)?.dock;
  const nearby = dock && realm.fleets.filter(({ faction, held, position }) =>
    faction === realm.player && !held && Math.hypot(position[0] - dock[0], position[1] - dock[1]) <= 8.001);
  const cargo = selection.kind === "disembark" ? realmFleetCargo(realm, selection.fleetId) : [];
  return <Dialog title={selection.kind === "embark" ? "Посадка на корабли" : "Высадка армии"} onClose={close} compact>
    <p>{provinceName(portId)}</p>
    <div className="force-picker">
      {selection.kind === "embark" && nearby?.map((fleet) => {
        const problem = realmEmbarkProblem(realm, selection.armyId, fleet.id, portId);
        const name = heroForGroup(realm.heroes, fleet.id)?.name ?? "Флот";
        const load = realmFleetTransportLoad(realm, fleet.id);
        const capacity = realmFleetTransportCapacity(fleet);
        return <Button key={fleet.id} disabled={Boolean(problem)} onClick={() => issue({
          type: "embark", armyId: selection.armyId, fleetId: fleet.id, portId,
        })}>
          <Icon name="flag" /><span><b>{name} · {load}/{capacity} мест</b><small>{problem ?? "Принять армию на борт"}</small></span>
        </Button>;
      })}
      {selection.kind === "embark" && !nearby?.length && <p>Подведите свой флот к причалу.</p>}
      {selection.kind === "disembark" && cargo.map((army) => {
        const problem = realmDisembarkProblem(realm, army.id, selection.fleetId, portId);
        const name = heroForGroup(realm.heroes, army.id)?.name ?? "Армия";
        return <Button key={army.id} disabled={Boolean(problem)} onClick={() => issue({
          type: "disembark", armyId: army.id, fleetId: selection.fleetId, portId,
        })}>
          <Icon name="sword" /><span><b>{name} · {army.units.length} отр.</b><small>{problem ?? "Высадить отряды"}</small></span>
        </Button>;
      })}
      {selection.kind === "disembark" && !cargo.length && <p>На борту пока нет армии.</p>}
    </div>
    {notice && <p role="status">{notice}</p>}
  </Dialog>;
}

export function FleetPorts({ realm, fleet, close, choose }: {
  realm: RealmState;
  fleet: Fleet;
  close: () => void;
  choose: (port: NavalPort) => void;
}) {
  const ports = realmPorts(realm);
  const intel = realmCitiesIntel(realm, realm.player);
  const cargo = realmFleetCargo(realm, fleet.id);
  const canAct = realm.turn === realm.player && realm.phase === "orders";
  const distance = (port: NavalPort) => Math.hypot(fleet.position[0] - port.dock[0], fleet.position[1] - port.dock[1]);
  return <Dialog title="Порты и десант" onClose={close} compact>
    <p>На борту {realmFleetTransportLoad(realm, fleet.id)} из {realmFleetTransportCapacity(fleet)} отрядов.</p>
    <div className="force-picker">
      {ports.sort((a, b) => distance(a) - distance(b)).map((port) => {
        const ready = canAct && cargo.some(({ id }) => !realmDisembarkProblem(realm, id, fleet.id, port.id));
        return <Button key={port.id} onClick={() => choose(port)}>
          <IntelCrest intel={intel[port.id]} /><span><b>{provinceName(port.id)}</b>
            <small>{ready ? "Можно высадить армию" : intelOwnerName(intel[port.id])}</small></span>
          <Icon name="arrow" />
        </Button>;
      })}
    </div>
  </Dialog>;
}

export function CargoTransfers({ realm, fleet, notice, close, issue }: {
  realm: RealmState;
  fleet: Fleet;
  notice: string;
  close: () => void;
  issue: (order: TransportOrder) => void;
}) {
  const nearby = realm.fleets.filter(({ id, faction, held, position }) =>
    id !== fleet.id && faction === realm.player && !held
    && Math.hypot(position[0] - fleet.position[0], position[1] - fleet.position[1]) <= 8.001);
  return <Dialog title="Перевести армию на другой флот" onClose={close} compact>
    {!nearby.length && <p>Подведите другой свой флот на расстояние до восьми шагов.</p>}
    {nearby.length > 0 && realmFleetCargo(realm, fleet.id).map((army) => <section key={army.id} className="force-picker">
      <h3>{heroForGroup(realm.heroes, army.id)?.name ?? "Армия"} · {army.units.length} отр.</h3>
      {nearby.map((target) => {
        const problem = realmCargoTransferProblem(realm, army.id, fleet.id, target.id);
        const name = heroForGroup(realm.heroes, target.id)?.name ?? "Флот";
        return <Button key={target.id} disabled={Boolean(problem)} onClick={() => issue({
          type: "transfer-cargo", armyId: army.id, fromFleetId: fleet.id, toFleetId: target.id,
        })}><Icon name="flag" /><span><b>{name}</b><small>{problem ?? "Принять армию на борт"}</small></span></Button>;
      })}
    </section>)}
    {notice && <p role="status">{notice}</p>}
  </Dialog>;
}
