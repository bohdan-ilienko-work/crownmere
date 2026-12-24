import { expect, test } from "@playwright/test";
import expected from "./fixtures/translation-catalogs.json" with { type: "json" };

test("keeps diplomacy translations and separates labels by their meaning", async ({ page }) => {
  await page.goto("/");

  // Load the same catalog module the client uses so this also exercises its conflict check.
  const labels = await page.evaluate(async ({ source, legacyVassalage }) => {
    const { translate, translateContext }: typeof import("../src/locales/messages") = await import(source);
    const languages = ["en", "ru", "uk"] as const;
    return {
      vassalage: languages.map((language) => translate("Vassalage", language)),
      vassalageFromOldSave: translate(legacyVassalage, "uk"),
      runningPace: translate("Run", "uk"),
      startBenchmark: translateContext("performance.run", "uk"),
      chooseFaction: translate("Select", "ru"),
      selectUnits: translateContext("battle.box-select", "ru"),
    };
  }, { source: "/src/locales/messages.ts", legacyVassalage: expected.vassalage[1] });

  expect(labels).toEqual(expected);
});
