import { useEffect } from "react";
import { cityCount } from "@crownmere/simulation";
import { clearBoardViews } from "../view/Board";
import { unlockAudio, updateAudio } from "./audio";
import { Button, Dialog } from "./ui";
import { RealmView } from "./RealmView";
import { StartScreen } from "./StartScreen";
import { useRealm } from "./useRealm";
import { useSettings } from "./settings";
import "./realm.css";
import "./campaign-theme.css";

export function Root() {
  const preferences = useSettings();
  const { settings } = preferences;
  const session = useRealm(settings.reducedMotion);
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

  const existing = realm && {
    player: realm.player,
    round: realm.round,
    cities: cityCount(realm, realm.player),
    time: session.save.time,
  };
  return <div className={`realm-root ${settings.largeText ? "realm-large" : ""} ${settings.reducedMotion ? "realm-reduced" : ""}`}>
    {session.open && realm
      ? <RealmView key={`${realm.player}-${Number(realm.tutorial)}`} realm={realm} session={session} {...preferences} />
      : <StartScreen save={existing ?? null} ready={session.ready} loadIssue={session.loadIssue} onContinue={session.continueGame} onStart={(config) => {
        clearBoardViews("realm/");
        session.startGame(config);
      }} {...preferences} />}
    {session.trainingDecision && <Dialog title="Прервать переобучение?" onClose={session.trainingDecision.cancel}>
      <p>Отряды сохранят свой класс, опыт и численность. Вернётся {session.trainingDecision.gold} золота и {session.trainingDecision.reserves} рез.</p>
      <div className="action-stack">
        <Button primary onClick={session.trainingDecision.accept}>Отменить обучение и продолжить</Button>
        <Button onClick={session.trainingDecision.cancel}>Остаться в городе</Button>
      </div>
    </Dialog>}
  </div>;
}
