import { useEffect, useMemo, useRef, useState } from "react";
import { atlas } from "@crownmere/simulation";
import { Icon } from "../icons";
import { useLanguage } from "../locales/language";
import { battleLessons } from "./campaign-training-battles";
import { economyLessons } from "./campaign-training-economy";
import { strategyLessons } from "./campaign-training-strategy";
import type { TrainingProgress } from "./campaign-training-progress";
import { trainingText, trainingGroups } from "./campaign-training-types";
import type { TrainingGroup, TrainingLesson, TrainingPractice } from "./campaign-training-types";
import { CampaignArtwork } from "./CampaignArtwork";
import { codexIllustration } from "./campaign-codex-art";
import { campaignCodexArticles } from "./campaign-codex-data";
import { UnitPortrait } from "./UnitPortrait";
import { TrainingBriefing } from "./TrainingBriefing";
import { Button, Dialog } from "./ui";
import "./campaign-training.css";

const groups = Object.keys(trainingGroups) as TrainingGroup[];
const lessons: readonly TrainingLesson[] = [...strategyLessons, ...economyLessons, ...battleLessons];
const art = import.meta.glob<string>("../assets/codex/*.webp", { query: "?url", import: "default", eager: true });
const copy = {
  title: trainingText("guide.title"),
  topics: trainingText("guide.topics"),
  search: trainingText("guide.search"),
  results: trainingText("guide.results"),
  empty: trainingText("guide.empty"),
  action: trainingText("guide.action"),
  result: trainingText("guide.result"),
  previous: trainingText("guide.previous"),
  next: trainingText("guide.next"),
  finish: trainingText("guide.finish"),
  completed: trainingText("guide.completed"),
  nextLesson: trainingText("guide.nextLesson"),
  reference: trainingText("guide.reference"),
  test: trainingText("guide.test"),
  first: trainingText("guide.first"),
  sandbox: trainingText("guide.sandbox"),
  returnToGame: trainingText("guide.returnToGame"),
  practiceIntro: trainingText("guide.practiceIntro"),
  failed: trainingText("guide.failed"),
};

export type TrainingLocation = { group: TrainingGroup; lessonId?: string; step?: number };
export const trainingLabel = copy.title;

export function CampaignTraining({ close, location, navigate, progress, openReference, practiceBattle, practiceCampaign, inGame }: {
  close: () => void;
  location: TrainingLocation;
  navigate: (next: TrainingLocation) => void;
  progress: TrainingProgress;
  openReference: (id: string) => void;
  practiceBattle?: (practice: TrainingPractice) => boolean;
  practiceCampaign?: (starter: boolean) => boolean;
  inGame: boolean;
}) {
  const language = useLanguage();
  const [query, setQuery] = useState("");
  const [launchFailed, setLaunchFailed] = useState(false);
  const content = useRef<HTMLElement>(null);
  const stepHeading = useRef<HTMLHeadingElement>(null);
  const focusedKey = useRef("");
  const articles = useMemo(() => new Map(campaignCodexArticles(atlas).map(article => [article.id, article])), []);
  const group = trainingGroups[location.group];
  const groupLessons = lessons.filter(lesson => lesson.group === location.group);
  const lesson = groupLessons.find(({ id }) => id === location.lessonId);
  const lessonProgress = lesson ? progress.progress[lesson.id] : undefined;
  const last = lesson ? lesson.steps.length - 1 : 0;
  const index = Math.min(location.step ?? 0, last);
  const step = lesson?.steps[index];
  const nextLesson = lesson && groupLessons[groupLessons.indexOf(lesson) + 1];
  const done = Boolean(lessonProgress?.complete);
  const terms = query.toLocaleLowerCase(language).trim().split(/\s+/).filter(Boolean);
  const results = terms.length ? lessons.filter((item) => {
    const text = [trainingGroups[item.group].title[language], item.title[language], item.summary[language],
      ...item.steps.flatMap(({ title, action, result }) => [title[language], action[language], result[language]])].join(" ").toLocaleLowerCase(language);
    return terms.every(term => text.includes(term));
  }) : groupLessons;
  const currentKey = `${location.group}/${lesson?.id ?? ""}/${index}`;
  const article = lesson?.codex ? articles.get(lesson.codex) : undefined;
  const picture = article ? codexIllustration(article) : undefined;
  const unitArt = article?.art && "unit" in article.art ? article.art : undefined;

  useEffect(() => {
    const changed = focusedKey.current !== "" && focusedKey.current !== currentKey;
    focusedKey.current = currentKey;
    if (content.current) content.current.scrollTop = 0;
    if (changed) stepHeading.current?.focus({ preventScroll: true });
  }, [currentKey]);

  function open(item: TrainingLesson) {
    setQuery("");
    setLaunchFailed(false);
    const record = progress.progress[item.id];
    navigate({ group: item.group, lessonId: item.id, step: record?.complete ? 0 : record?.reached ?? 0 });
  }

  function goStep(next: number) {
    if (!lesson) return;
    progress.mark(lesson.id, next);
    navigate({ ...location, step: next });
  }

  function launch(run: () => boolean) {
    setLaunchFailed(!run());
  }

  const footer = step && lesson ? <div className="training-guide-footer">
    <Button onClick={() => index ? goStep(index - 1) : navigate({ group: lesson.group })}><Icon name="back" /> {copy.previous[language]}</Button>
    <div>
      {lesson.practice && practiceBattle && <Button onClick={() => launch(() => practiceBattle(lesson.practice!))}>
        <Icon name="play" /> {copy.test[language]}
      </Button>}
      {lesson.codex && <Button onClick={() => openReference(lesson.codex!)}><Icon name="book" /> {copy.reference[language]}</Button>}
      {inGame && <Button onClick={close}>{copy.returnToGame[language]}</Button>}
      {index < last ? <Button primary onClick={() => goStep(index + 1)}>{copy.next[language]} <Icon name="arrow" /></Button>
        : done ? nextLesson && <Button primary onClick={() => open(nextLesson)}>{copy.nextLesson[language]} <Icon name="arrow" /></Button>
        : <Button primary onClick={() => progress.mark(lesson.id, index, true)}><Icon name="check" /> {copy.finish[language]}</Button>}
    </div>
  </div> : undefined;

  return <Dialog wide title={copy.title[language]} className="training-guide-dialog" onClose={close} footer={footer}>
    <div className="training-guide" data-lesson={Boolean(lesson) || undefined}>
      <aside className="training-guide-index">
        <label className="training-guide-search"><Icon name="inspect" />
          <input type="search" value={query} placeholder={copy.search[language]} aria-label={copy.search[language]} autoComplete="off"
            onChange={(event) => {
              setQuery(event.target.value);
              if (lesson) navigate({ group: lesson.group });
            }} />
        </label>
        <nav aria-label={copy.topics[language]}>
          {groups.map(key => <Button key={key} aria-pressed={key === location.group && !terms.length}
            onClick={() => { setQuery(""); setLaunchFailed(false); navigate({ group: key }); }}>
            <Icon name={trainingGroups[key].icon} /><span>{trainingGroups[key].title[language]}</span>
          </Button>)}
        </nav>
      </aside>

      <section ref={content} className="training-guide-content">
        {lesson && step ? <>
          <div className="training-guide-lesson-title">
            <div>
              <Button className="training-guide-topic" onClick={() => navigate({ group: lesson.group })}>
                <Icon name="back" /> {group.title[language]}
              </Button>
              <h3>{lesson.title[language]}</h3>
              <p>{lesson.summary[language]}</p>
            </div>
            <div className="training-guide-art" aria-hidden="true">
              {unitArt ? <UnitPortrait kind={unitArt.unit} faction={unitArt.faction ?? 1} />
                : picture && "scene" in picture ? <CampaignArtwork scene={picture.scene} faction={1} variant="full" />
                : <img alt="" decoding="async" draggable={false}
                  src={picture && "src" in picture ? picture.src : art[`../assets/codex/${group.art}.webp`]} />}
            </div>
          </div>
          <div className="training-guide-step" key={currentKey}>
            <progress aria-label={lesson.title[language]} max={lesson.steps.length} value={index + 1} />
            <h4 tabIndex={-1} ref={stepHeading}><span>{index + 1} / {lesson.steps.length}</span>{step.title[language]}</h4>
            <dl>
              <dt>{copy.action[language]}</dt><dd>{step.action[language]}</dd>
              <dt>{copy.result[language]}</dt><dd>{step.result[language]}</dd>
            </dl>
          </div>
          <div className="training-guide-practice">
            {done && <strong role="status"><Icon name="check" /> {copy.completed[language]}</strong>}
            {practiceCampaign && lesson.id !== "campaign-start" && !["tactics", "siege", "naval"].includes(lesson.group) &&
              <Button onClick={() => launch(() => practiceCampaign(false))}><Icon name="play" /> {copy.sandbox[language]}</Button>}
          </div>
        </> : <>
          <header className="training-guide-group">
            {!terms.length && <img src={art[`../assets/codex/${group.art}.webp`]} alt="" aria-hidden="true" />}
            <h3>{terms.length ? copy.results[language] : group.title[language]}</h3>
          </header>
          {!terms.length && <TrainingBriefing key={location.group} group={location.group} />}
          {practiceCampaign && location.group === "campaign" && !terms.length && <div className="training-guide-intro">
            <p>{copy.practiceIntro[language]}</p>
            <div>
              <Button primary onClick={() => launch(() => practiceCampaign(true))}><Icon name="play" /> {copy.first[language]}</Button>
              <Button onClick={() => launch(() => practiceCampaign(false))}><Icon name="map" /> {copy.sandbox[language]}</Button>
            </div>
          </div>}
          {results.length ? <ul className="training-guide-lessons">
            {results.map(item => <li key={item.id}>
              <button type="button" className="action realm-button" onClick={() => open(item)}>
                <Icon name={progress.progress[item.id]?.complete ? "check" : trainingGroups[item.group].icon} />
                <span><b>{item.title[language]}</b><small>{item.summary[language]}</small></span><Icon name="arrow" />
              </button>
            </li>)}
          </ul> : <p role="status">{copy.empty[language]}</p>}
        </>}
        {launchFailed && <p role="alert">{copy.failed[language]}</p>}
      </section>
    </div>
  </Dialog>;
}
