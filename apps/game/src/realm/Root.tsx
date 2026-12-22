import { useEffect, useState } from "react";
import { createTacticalScenario } from "@crownmere/simulation";
import { useLanguage } from "../locales/language";
import { unlockAudio, updateAudio } from "./audio";
import { Button, Dialog } from "./ui";
import { BattleLibrary } from "./BattleLibrary";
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

  return <div lang={language} className={`realm-root ${settings.largeText ? "realm-large" : ""} ${settings.reducedMotion ? "realm-reduced" : ""}`}>
    {session.open && realm
      ? <RealmView key={session.snapshot?.campaignId ?? session.snapshot?.tactical?.id} realm={realm} session={session} {...preferences} />
      : <StartScreen saves={session.saves} latest={session.latest} ready={session.ready} loadIssue={session.loadIssue}
        onBattles={() => setChooseBattle(true)}
        onContinue={session.continueGame} onStart={session.startGame} {...preferences} />}
    {chooseBattle && !session.open && <BattleLibrary close={() => setChooseBattle(false)} start={(scenario, side) => {
      const battle = createTacticalScenario(scenario.id, side);
      if (!battle || !session.startTactical(battle, scenario.id, scenario.title)) return false;
      setChooseBattle(false);
      return true;
    }} />}
    {session.trainingDecision && <Dialog title="Прервать переобучение?" onClose={session.trainingDecision.cancel}>
      <p>Отряды сохранят свой класс, опыт и численность. Вернётся {session.trainingDecision.gold} золота и {session.trainingDecision.reserves} рез.</p>
      <div className="action-stack">
        <Button primary onClick={session.trainingDecision.accept}>Отменить обучение и продолжить</Button>
        <Button onClick={session.trainingDecision.cancel}>Остаться в городе</Button>
      </div>
    </Dialog>}
  </div>;
}
