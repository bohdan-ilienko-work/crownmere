import { landWeatherModifiers, navalWeatherModifiers, type BattleWeather } from "@crownmere/simulation";

export const weatherNames = {
  clear: "Clear", rain: "Rain", mist: "Mist", frost: "Frost", drought: "Drought", snow: "Snow", storm: "Thunderstorm",
} satisfies Record<BattleWeather, string>;

// The briefing, live panel and reference all read the same simulation values.
export function weatherEffects(weather: BattleWeather, naval: boolean) {
  const horse = landWeatherModifiers(weather, "R");
  const bow = landWeatherModifiers(weather, "B");
  const foot = landWeatherModifiers(weather, "L");
  const engine = landWeatherModifiers(weather, "BAL");
  const boat = navalWeatherModifiers(weather, "boat");
  const rows: [string, number][] = naval ? [
    ["Boat speed", boat.speed], ["Swift speed", navalWeatherModifiers(weather, "swift").speed],
    ["Barge speed", navalWeatherModifiers(weather, "barge").speed], ["Naval attack range", boat.range],
  ] : [
    ["Infantry speed", foot.speed], ["Cavalry speed", horse.speed], ["Siege engine speed", engine.speed],
    ["Cavalry melee damage", horse.melee], ["Bow range", bow.range], ["Arrow damage", bow.ranged],
    ["Ballista range", engine.range], ["Catapult and trebuchet range", landWeatherModifiers(weather, "CAT").range],
    ["Heavy infantry and cavalry fatigue at a run", horse.fatigue],
    ["Other units’ fatigue at a run", foot.fatigue],
  ];
  return rows.filter(([, value]) => value !== 1).map(([label, value]) => {
    const percent = Math.round((value - 1) * 100);
    return { label, change: (percent > 0 ? "+" : "−") + Math.abs(percent) + "%" };
  });
}
