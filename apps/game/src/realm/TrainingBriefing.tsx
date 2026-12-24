import { useEffect, useRef, useState } from "react";
import { Icon } from "../icons";
import { useLanguage } from "../locales/language";
import { EnvoyPortrait } from "./EnvoyPortrait";
import transcripts from "./campaign-training-transcripts.json";
import { trainingText } from "./campaign-training-types";
import type { TrainingGroup } from "./campaign-training-types";
import { Button } from "./ui";

const recordings = import.meta.glob<string>("../assets/training-voice/*.mp3", {
  query: "?url", import: "default", eager: true,
});
const speakers = {
  battle: { title: trainingText("briefing.battle.title"), faction: 4 },
  realm: { title: trainingText("briefing.realm.title"), faction: 3 },
};
const play = trainingText("briefing.play");
const pause = trainingText("briefing.pause");
const transcript = trainingText("briefing.transcript");
const audioError = trainingText("briefing.audioError");

export function TrainingBriefing({ group }: { group: TrainingGroup }) {
  const language = useLanguage();
  const audio = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [failed, setFailed] = useState(false);
  const speaker = ["tactics", "siege", "naval"].includes(group) ? speakers.battle : speakers.realm;
  const src = recordings[`../assets/training-voice/${group}.mp3`];
  useEffect(() => {
    const player = audio.current;
    return () => { player?.pause(); };
  }, [src]);
  if (!src) return null;
  return <aside className="training-guide-briefing" aria-label={speaker.title[language]}>
    <EnvoyPortrait id={speaker.faction} className="training-guide-mentor" />
    <div>
      <strong>{speaker.title[language]}</strong>
      <Button aria-pressed={playing} onClick={() => {
        if (!audio.current) return;
        setFailed(false);
        if (!audio.current.paused) audio.current.pause();
        else void audio.current.play().catch(() => setFailed(true));
      }}><Icon name={playing ? "pause" : "play"} /> {playing ? pause[language] : play[language]}</Button>
      <audio ref={audio} src={src} preload="none" onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)} onError={() => { setFailed(true); setPlaying(false); }} />
      {failed && <p role="status">{audioError[language]}</p>}
      <details>
        <summary>{transcript[language]}</summary>
        <p lang="en">{transcripts[group]}</p>
      </details>
    </div>
  </aside>;
}
