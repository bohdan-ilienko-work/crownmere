import { useEffect, useRef, useState } from "react";
import { BATTLE_WEATHERS, type BattleWeather } from "@crownmere/simulation";
import "./battle-weather.css";

import { weatherEffects, weatherNames as names } from "./weather-effects";

export type WeatherChoice = BattleWeather | "random";

const randomName = "Random weather";
const cloud = "M6 14a4 4 0 0 1-.2-8 6.4 6.4 0 0 1 12 .8A3.6 3.6 0 1 1 18 14";
const sun = "M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5";
const glyphs = {
  clear: sun + " M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0",
  rain: cloud + "H6M8 17l-2 4m7-4-2 4m7-4-2 4",
  storm: cloud + "H13l2-5-7 7h4l-2 6 6-7M6 14h2",
  mist: "M3 6h13a2 2 0 1 0-2-2M6 10h15M2 14h14m-9 4h11a2 2 0 1 1-2 2",
  frost: "M12 2v20M9 4l3 3 3-3M9 20l3-3 3 3M3 7l18 10M3 17 21 7M3 11l4-2-1-4m15 6-4-2 1-4M3 13l4 2-1 4m15-6-4 2 1 4",
  drought: "M2 15h20M6 15a6 6 0 0 1 12 0M12 3v2M4 6l2 2m14-2-2 2M2 19h8l2-2m-2 2 2 3m4-3h5",
  snow: cloud + "H6 M6 18v3m-1.5-1.5h3M12 16v3m-1.5-1.5h3M18 18v3m-1.5-1.5h3",
  random: "M5 4h14l1 1v14l-1 1H5l-1-1V5Zm3 4h.01m8 0h.01m-4 4h.01m-4 4h.01m8 0h.01",
};

function WeatherIcon({ weather }: { weather: WeatherChoice }) {
  return <svg className="weather-icon" width="23" height="23" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={glyphs[weather]} /></svg>;
}

type Forecast = { weather?: BattleWeather; naval: boolean };

export function Forecast({ weather = "clear", naval }: Forecast) {
  return <section className="weather-report">
    <strong><WeatherIcon weather={weather} />{names[weather]}</strong>
    {weather === "clear" && <span>Weather has no effect on combat.</span>}
    {weather === "mist" && !naval && <span>Shorter sight range makes it easier to hide in woods.</span>}
    {weather !== "clear" && <dl>{weatherEffects(weather, naval).map(({ label, change }) =>
      <div key={label}><dt>{label}</dt><dd>{change}</dd></div>)}</dl>}
  </section>;
}

export function WeatherPicker({ weather, naval, onChange, disabled }: {
  weather: WeatherChoice; naval: boolean; onChange: (weather: WeatherChoice) => void; disabled: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  return <div className="weather-picker">
    <div role="group" aria-label={"Weather"}>
      {([...BATTLE_WEATHERS, "random"] as const).map((key) => {
        const label = key === "random" ? randomName : names[key];
        return <button key={key} type="button" disabled={disabled}
          aria-label={label} title={label} aria-pressed={key === weather} onClick={() => { onChange(key); setExpanded(true); }}>
          <WeatherIcon weather={key} />
        </button>;
      })}
    </div>
    <details open={expanded} onToggle={(event) => setExpanded(event.currentTarget.open)}>
      {weather === "random" ? <>
        <summary><b>{randomName}</b></summary>
        <div className="weather-report"><span>Weather is rolled when you start the battle.</span></div>
      </> : <>
        <summary><b>{names[weather]}</b><span>Battle effects</span></summary>
        <Forecast weather={weather} naval={naval} />
      </>}
    </details>
  </div>;
}

export function CombatWeather({ weather = "clear", naval }: Forecast) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => { if (!ref.current?.contains(event.target as Node)) setOpen(false); };
    const close = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("keydown", close);
    };
  }, [open]);
  return <div className="combat-weather" ref={ref}>
    <button type="button" aria-expanded={open} aria-label={names[weather]} title={names[weather]} onClick={() => setOpen(!open)}>
      <WeatherIcon weather={weather} />
    </button>
    {open && <Forecast weather={weather} naval={naval} />}
  </div>;
}
