import { useEffect, useState } from "react";
import { atlas, createTacticalScenario, tacticalScenarios } from "@crownmere/simulation";
import { useLanguage } from "../locales/language";
import { unlockAudio, updateAudio } from "./audio";
import { Button, Dialog } from "./ui";
import { BattleLibrary } from "./BattleLibrary";
import { CampaignCodex } from "./CampaignCodex";
import { CampaignTraining, type TrainingLocation } from "./CampaignTraining";
import { useTrainingProgress } from "./campaign-training-progress";
import type { TrainingPractice } from "./campaign-training-types";
import { RealmView } from "./RealmView";
import { StartScreen } from "./StartScreen";
import { useRealm } from "./useRealm";
import { useSettings } from "./settings";
import "./realm.css";
import "./campaign-theme.css";

export function Root() {
  const language = useLanguage();
  const preferences = useSettings();
  const { settings } = preferences;
  const session = useRealm(settings.reducedMotion);
  const [chooseBattle, setChooseBattle] = useState(false);
  const [training, setTraining] = useState(false);
  const [trainingPractice, setTrainingPractice] = useState(false);
  const [trainingLocation, setTrainingLocation] = useState<TrainingLocation>({ group: "campaign" });
  const [reference, setReference] = useState<string>();
  const progress = useTrainingProgress();
  const realm = session.realm;
  const battle = session.open ? session.snapshot?.combat : null;
  const tune = battle?.kind === "naval" ? "water" : battle ? "land" : "map";

  useEffect(() => {
    const synchronize = () => updateAudio(settings, tune, document.visibilityState === "visible");
    synchronize();
    document.addEventListener("visibilitychange", synchronize);
    window.addEventListener("pointerdown", unlockAudio, { passive: true });
    window.addEventListener("pointerup", unlockAudio, { passive: true });
    window.addEventListener("keydown", unlockAudio);
    return () => {
      document.removeEventListener("visibilitychange", synchronize);
      window.removeEventListener("pointerdown", unlockAudio);
      window.removeEventListener("pointerup", unlockAudio);
      window.removeEventListener("keydown", unlockAudio);
    };
  }, [settings, tune]);

  function trainingStarted(launched: boolean) {
    if (launched) {
      setTraining(false);
      setTrainingPractice(true);
    }
    return launched;
  }

  function launchPractice({ scenario: id, side }: TrainingPractice) {
    const scenario = tacticalScenarios.find(item => item.id === id);
    if (!scenario) return false;
    const battle = createTacticalScenario(id, side);
    return trainingStarted(Boolean(battle && session.startTactical(battle, id, scenario.title)));
  }

  function closeTraining() {
    setTraining(false);
    if (!session.open) setTrainingPractice(false);
  }

  return <div lang={language} className={`realm-root ${settings.largeText ? "realm-large" : ""} ${settings.reducedMotion ? "realm-reduced" : ""}`}>
    {session.open && realm
      ? <RealmView key={session.snapshot?.campaignId ?? session.snapshot?.tactical?.id} realm={realm} session={session}
        onTraining={() => setTraining(true)} trainingPractice={trainingPractice} {...preferences} />
      : <StartScreen saves={session.saves} latest={session.latest} ready={session.ready} loadIssue={session.loadIssue}
        onBattles={() => setChooseBattle(true)} onTraining={() => setTraining(true)}
        onContinue={session.continueGame} onStart={session.startGame} {...preferences} />}
    {reference ? <CampaignCodex atlas={atlas} realm={session.open ? realm ?? undefined : undefined} initialArticle={reference}
      close={() => setReference(undefined)} />
      : (training || trainingPractice && !session.open) && <CampaignTraining close={closeTraining}
        location={trainingLocation} navigate={setTrainingLocation} progress={progress} openReference={setReference}
        inGame={session.open} practiceBattle={session.open ? undefined : launchPractice}
        practiceCampaign={!session.open && session.ready ? starter => trainingStarted(session.startPracticeCampaign(starter)) : undefined} />}
    {chooseBattle && !session.open && <BattleLibrary close={() => setChooseBattle(false)} start={(scenario, side, weather) => {
      const battle = createTacticalScenario(scenario.id, side, weather);
      if (!battle || !session.startTactical(battle, scenario.id, scenario.title)) return false;
      setChooseBattle(false);
      return true;
    }} />}
    {session.trainingDecision && <Dialog title={"Interrupt retraining?"} onClose={session.trainingDecision.cancel}>
      <p>{`Units keep their class, experience, and strength. You recover ${session.trainingDecision.gold} gold and ${session.trainingDecision.reserves} reserves.`}</p>
      <div className="action-stack">
        <Button primary onClick={session.trainingDecision.accept}>Cancel Retraining and Continue</Button>
        <Button onClick={session.trainingDecision.cancel}>Stay in the City</Button>
      </div>
    </Dialog>}
  </div>;
}
