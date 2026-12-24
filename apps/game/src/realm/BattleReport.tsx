import { useId, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { BattleSide, RealmChronicleBattleReport } from "@crownmere/simulation";
import victory from "../assets/battle-report/victory.webp";
import defeat from "../assets/battle-report/defeat.webp";
import { Icon } from "../icons";
import { useLanguage } from "../locales/language";
import { translate, translateContext } from "../locales/messages";
import { battleReportOutcome, chronicleBattleLocation } from "./battle-report";
import type { BattleOutcome, BattleReportLocation, BattleSideSummary, OutcomeUnit } from "./battle-report";
import { UnitPortrait } from "./UnitPortrait";
import { Button, Crest, Dialog, factionColor, factionName } from "./ui";
import "./battle-report.css";

const opposite = (side: BattleSide): BattleSide => side === "attacker" ? "defender" : "attacker";

const statuses = {
  routed: "Routed",
  destroyed: "Destroyed",
  present: "Active",
  sunk: "Sunk",
  afloat: "Afloat",
};

function factionHeading(faction: number | null, allied: boolean, side: BattleSide, location: BattleReportLocation) {
  if (!allied) return factionName(faction);
  if (location.reliefOnly && location.playerFaction === faction) return `${factionName(faction)} · Your reinforcements · AI`;
  return `${factionName(faction)} · ${location.observing || side === location.playerSide ? "Allies" : "Enemy allies"} · AI`;
}

function SideCard({ side, summary, outcome, location, active, onSelect, panelId, number }: {
  side: BattleSide; summary: BattleSideSummary; outcome: BattleOutcome; location: BattleReportLocation;
  active: boolean; onSelect: () => void; panelId: string; number: Intl.NumberFormat;
}) {
  const faction = location[side];
  const friendly = side === location.playerSide;
  const tag = location.observing ? side === "attacker" ? "Attacking side" : "Defending side"
    : friendly ? "Your side" : "Enemy side";
  const roster = outcome.naval ? summary : summary.personnel;
  const primary = outcome.naval ? "Ships" : translateContext("battle-report.troops");
  const thirdLabel = outcome.naval ? "Hull damage" : "Routed";
  const thirdValue = outcome.naval
    ? summary.conditionBefore ? number.format(Math.round((summary.conditionLost ?? 0) * 100 / summary.conditionBefore)) + "%" : "—"
    : summary.routed === undefined ? "—" : number.format(summary.routed);
  return <button type="button" className="battle-report-side" aria-controls={panelId} aria-pressed={active} onClick={onSelect}
    style={{ "--report-faction": factionColor(faction) } as React.CSSProperties}>
    <span className="battle-report-side-name">
      <Crest id={faction} />
      <span><small>{tag}</small><strong>{factionName(faction)}</strong></span>
      <Icon name="arrow" className="battle-report-side-arrow" />
    </span>
    <span className="battle-report-side-stats">
      <span><small>{primary}</small><strong>{number.format(roster.remaining)}<i> / {number.format(roster.before)}</i></strong></span>
      <span><small>Losses</small><strong className={roster.lost ? "battle-report-loss" : undefined}>{number.format(roster.lost)}</strong></span>
      <span><small>{thirdLabel}</small><strong>{thirdValue}</strong></span>
    </span>
  </button>;
}

function UnitRow({ unit, naval, ordinal, number }: {
  unit: OutcomeUnit; naval: boolean; ordinal?: number; number: Intl.NumberFormat;
}) {
  const status = unit.status ? statuses[unit.status] : "No data";
  const kills = unit.kills == null ? "—" : number.format(unit.kills);
  const engines = unit.enginesDestroyed ?? 0;
  return <tr>
    <th scope="row">
      <span className="battle-report-unit">
        <span className="battle-report-portrait"><UnitPortrait kind={unit.kind} faction={unit.faction} commander={unit.commander} /></span>
        <span className="battle-report-unit-name">
          <strong>{unit.name}{ordinal && <small className="battle-report-unit-index">№{number.format(ordinal)}</small>}</strong>
          {unit.wave && <small>{unit.wave}</small>}
        </span>
      </span>
    </th>
    <td className="battle-report-numeric" title={unit.kills == null ? translate("No data") : undefined}>
      {kills}
      {engines > 0 && <span className="battle-report-engines" title={translate(`Siege engines destroyed · ${engines}`)}>
        <Icon name="ballista" />{number.format(engines)}
      </span>}
    </td>
    <td className={`battle-report-numeric${unit.lost ? " battle-report-loss" : ""}`}>{number.format(unit.lost)}</td>
    <td className="battle-report-numeric">
      {naval
        ? <span title={translate(`Hull condition · ${unit.before}% → ${unit.remaining}%`)}>
          {number.format(unit.remaining)}%{unit.before > unit.remaining && <span className="battle-report-denominator"> · −{number.format(unit.before - unit.remaining)}</span>}
        </span>
        : <>{number.format(unit.survived)}<span className="battle-report-denominator"> / {number.format(unit.initial)}</span></>}
    </td>
    <td className="battle-report-status" data-status={unit.status}>{status}</td>
  </tr>;
}

export function ArchivedBattleReport({ report, round, player, journal, close }: {
  report: RealmChronicleBattleReport; round: number; player: number; journal?: boolean; close: () => void;
}) {
  const location = chronicleBattleLocation(report, player, round);
  return <BattleReport outcome={battleReportOutcome(report, report.kind === "naval", location)} location={location} onClose={close}
    footer={<Button primary onClick={close}>{journal ? "Back to journal" : "To map"}</Button>} />;
}

export function BattleReport({ outcome, location, footer, onClose }: {
  outcome: BattleOutcome; location: BattleReportLocation; footer: ReactNode; onClose?: () => void;
}) {
  const [side, setSide] = useState<BattleSide>(location.playerSide);
  const [routedOnly, setRoutedOnly] = useState(false);
  const roster = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const language = useLanguage();
  const number = new Intl.NumberFormat(language);
  const grade = outcome.grade === "withdrawal" ? translateContext("battle-report.retreat", language) : outcome.title;
  const theme = outcome.grade === "draw" ? "draw" : outcome.won ? "victory" : "defeat";
  const leader = location[side];
  const units = outcome.units.filter((unit) => unit.side === side);
  const factionRows = new Map<number | null, OutcomeUnit[]>([[leader, []]]);
  const occurrences = new Map<string, number>();
  const occurrencesSeen = new Map<string, number>();
  const countKey = (unit: OutcomeUnit) => `${unit.faction}/${unit.name}`;
  for (const unit of units) {
    const key = countKey(unit);
    occurrences.set(key, (occurrences.get(key) ?? 0) + 1);
    const group = factionRows.get(unit.faction);
    if (group) group.push(unit);
    else factionRows.set(unit.faction, [unit]);
  }
  const hasRouts = !outcome.naval && units.some((unit) => unit.status === "routed");
  function showSide(next: BattleSide) {
    setSide(next);
    setRoutedOnly(false);
    if (roster.current) roster.current.scrollTop = 0;
  }
  return <Dialog title={grade} onClose={onClose} blocked={!onClose} wide className="battle-report-dialog" footer={footer}
    heading={<div className="battle-report-hero" data-theme={theme}>
      <img src={theme === "victory" ? victory : defeat} alt="" draggable={false} />
      <div className="battle-report-hero-copy">
        <p className="battle-report-place">{location.label}{location.round !== undefined && <><span>·</span>{`Round ${location.round}`}</>}
          <span>·</span><time>{outcome.elapsed}</time></p>
        <h2>{grade}</h2>
        <p className="battle-report-reason">{outcome.reason}{outcome.summary && <> · {outcome.summary}</>}</p>
      </div>
    </div>}>
    <div className="battle-report-compare" role="group" aria-label={"Sides in the battle"}>
      {[location.playerSide, opposite(location.playerSide)].map((option) =>
        <SideCard key={option} side={option} outcome={outcome} location={location} number={number}
          active={side === option} summary={option === location.playerSide ? outcome.own : outcome.enemy}
          onSelect={() => showSide(option)} panelId={panelId} />)}
    </div>
    <div className="battle-report-roster-heading">
      <h3>{factionName(leader)}<span> · {number.format(units.length)}</span></h3>
      {hasRouts && <Button aria-pressed={routedOnly} onClick={() => {
        setRoutedOnly(!routedOnly);
        if (roster.current) roster.current.scrollTop = 0;
      }}><Icon name="boot" /> Routed only</Button>}
    </div>
    <div id={panelId} ref={roster} className="battle-report-roster" role="region" aria-label={"Post-battle roster"} tabIndex={0}>
      {units.length ? <table>
        <thead><tr>
          <th scope="col">{outcome.naval ? "Ship" : "Unit"}</th>
          <th scope="col">{outcome.naval ? "Sunk" : "Kills"}</th>
          <th scope="col">Losses</th>
          <th scope="col">{outcome.naval ? "Hull" : "Survived"}</th>
          <th scope="col">Status</th>
        </tr></thead>
        {[...factionRows].map(([faction, group]) => {
          const rows = group.map((unit) => {
            const key = countKey(unit);
            const ordinal = (occurrencesSeen.get(key) ?? 0) + 1;
            occurrencesSeen.set(key, ordinal);
            return { unit, ordinal: (occurrences.get(key) ?? 0) > 1 ? ordinal : undefined };
          }).filter(({ unit }) => !routedOnly || unit.status === "routed");
          if (!rows.length) return null;
          return <tbody key={faction ?? "neutral"}>
            {factionRows.size > 1 && <tr className="battle-report-faction"><th scope="rowgroup" colSpan={5}>
              <Crest id={faction} /> {factionHeading(faction, group.some(({ allied }) => allied), side, location)}
            </th></tr>}
            {rows.map(({ unit, ordinal }) => <UnitRow key={unit.id} unit={unit} naval={outcome.naval} ordinal={ordinal} number={number} />)}
          </tbody>;
        })}
      </table> : <p className="battle-report-empty">This side has no units.</p>}
    </div>
  </Dialog>;
}
