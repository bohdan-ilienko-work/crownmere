import { useState } from "react";
import { availableSkills, HERO_TRAITS, heroAvailability, heroBattleEffects, heroRank, heroSight, LAND_UNITS, NAVAL_SHIPS } from "@crownmere/simulation";
import type { Hero, HeroBranch, RealmState } from "@crownmere/simulation";
import { Button, Crest, Dialog, GulkaPortrait } from "./ui";
import type { RealmSession } from "./useRealm";

const skillEffects = {
  general: ["+3 starting morale", "An extra +2 morale for units below 75 strength", "An extra +3 starting morale"],
  admiral: ["2 shield for each ship", "2 extra shield for ships below 75 condition", "3 extra shield for each ship"],
  logistics: ["+3 steps of vision", "3 shield when defending a city or dock", "3 shield in all encounters"],
};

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
