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
  return <Dialog title={selection.kind === "embark" ? "Embarkation" : "Army landing"} onClose={close} compact>
    <p>{provinceName(portId)}</p>
    <div className="force-picker">
      {selection.kind === "embark" && nearby?.map((fleet) => {
        const problem = realmEmbarkProblem(realm, selection.armyId, fleet.id, portId);
        const name = heroForGroup(realm.heroes, fleet.id)?.name ?? "Fleet";
        const load = realmFleetTransportLoad(realm, fleet.id);
        const capacity = realmFleetTransportCapacity(fleet);
        return <Button key={fleet.id} disabled={Boolean(problem)} onClick={() => issue({
          type: "embark", armyId: selection.armyId, fleetId: fleet.id, portId,
        })}>
          <Icon name="flag" /><span><b>{name} · {`${load}/${capacity} slots`}</b><small>{problem ?? "Embark army"}</small></span>
        </Button>;
      })}
      {selection.kind === "embark" && !nearby?.length && <p>Move your fleet to the dock.</p>}
      {selection.kind === "disembark" && cargo.map((army) => {
        const problem = realmDisembarkProblem(realm, army.id, selection.fleetId, portId);
        const name = heroForGroup(realm.heroes, army.id)?.name ?? "Army";
        return <Button key={army.id} disabled={Boolean(problem)} onClick={() => issue({
          type: "disembark", armyId: army.id, fleetId: selection.fleetId, portId,
        })}>
          <Icon name="sword" /><span><b>{name} · {army.units.length} units</b><small>{problem ?? "Disembark units"}</small></span>
        </Button>;
      })}
      {selection.kind === "disembark" && !cargo.length && <p>No army on board.</p>}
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
  return <Dialog title={"Ports and landings"} onClose={close} compact>
    <p>{`${realmFleetTransportLoad(realm, fleet.id)} of ${realmFleetTransportCapacity(fleet)} unit slots occupied.`}</p>
    <div className="force-picker">
      {ports.sort((a, b) => distance(a) - distance(b)).map((port) => {
        const ready = canAct && cargo.some(({ id }) => !realmDisembarkProblem(realm, id, fleet.id, port.id));
        return <Button key={port.id} onClick={() => choose(port)}>
          <IntelCrest intel={intel[port.id]} /><span><b>{provinceName(port.id)}</b>
            <small>{ready ? "Army can disembark" : intelOwnerName(intel[port.id])}</small></span>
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
  return <Dialog title={"Transfer army to another fleet"} onClose={close} compact>
    {!nearby.length && <p>Bring another fleet within eight steps.</p>}
    {nearby.length > 0 && realmFleetCargo(realm, fleet.id).map((army) => <section key={army.id} className="force-picker">
      <h3>{heroForGroup(realm.heroes, army.id)?.name ?? "Army"} · {army.units.length} units</h3>
      {nearby.map((target) => {
        const problem = realmCargoTransferProblem(realm, army.id, fleet.id, target.id);
        const name = heroForGroup(realm.heroes, target.id)?.name ?? "Fleet";
        return <Button key={target.id} disabled={Boolean(problem)} onClick={() => issue({
          type: "transfer-cargo", armyId: army.id, fromFleetId: fleet.id, toFleetId: target.id,
        })}><Icon name="flag" /><span><b>{name}</b><small>{problem ?? "Embark army"}</small></span></Button>;
      })}
    </section>)}
    {notice && <p role="status">{notice}</p>}
  </Dialog>;
}
