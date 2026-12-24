import { expect, test, type Page } from "@playwright/test";
import languageLabels from "./fixtures/languages.json" with { type: "json" };

async function openTaxes(page: Page) {
  await page.getByRole("button", { name: /^Treasury \d/ }).click();
  await page.getByRole("dialog", { name: "Treasury" }).getByRole("button", { name: "Taxes" }).click();
  return page.getByRole("dialog", { name: "Taxes" });
}

async function startCampaign(page: Page, name?: string) {
  await page.goto("/");
  await page.getByRole("button", { name: "New Campaign", exact: true }).click();
  if (name) await page.getByRole("textbox", { name: "Name", exact: true }).fill(name);
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await page.getByRole("dialog", { name: "First turn" }).getByRole("button", { name: "To map" }).click();
}

test("loads a manual campaign save with the tax policy the player set", async ({ page }) => {
  const campaignName = "Reed Court tax test";
  await startCampaign(page, campaignName);
  const taxes = await openTaxes(page);
  await expect(taxes.getByRole("button", { name: /^Normal / })).toHaveAttribute("aria-pressed", "true");
  await taxes.getByRole("button", { name: /^Low / }).click();
  await expect(taxes.getByRole("button", { name: /^Low / })).toHaveAttribute("aria-pressed", "true");
  await taxes.getByRole("button", { name: "Done" }).click();

  await page.getByRole("button", { name: "Menu", exact: true }).click();
  const pauseMenu = page.getByRole("dialog", { name: "Campaign paused" });
  await pauseMenu.getByRole("button", { name: "Save", exact: true }).click();
  await expect(pauseMenu.getByRole("status")).toHaveText("Game saved manually.");

  // Give the autosave a different state so loading it cannot satisfy the manual-save assertion.
  await pauseMenu.getByRole("button", { name: "Continue", exact: true }).click();
  await openTaxes(page);
  await taxes.getByRole("button", { name: /^High / }).click();
  await expect(taxes.getByRole("button", { name: /^High / })).toHaveAttribute("aria-pressed", "true");
  await taxes.getByRole("button", { name: "Done" }).click();
  await page.getByRole("button", { name: "Menu", exact: true }).click();
  await pauseMenu.getByRole("button", { name: "Main menu", exact: true }).click();
  await expect(page.getByRole("heading", { name: languageLabels.en.heading })).toBeVisible();

  await page.reload();
  await page.getByRole("button", { name: "Saved Games", exact: true }).click();
  const saves = page.getByRole("dialog", { name: "Saved Games" });
  await expect(saves.getByText(campaignName, { exact: true })).toBeVisible();
  await saves.getByRole("button", { name: /^Manual save/ }).click();
  await expect(page.getByRole("region", { name: "Campaign map" })).toBeVisible();
  const resumedTaxes = await openTaxes(page);
  await expect(resumedTaxes.getByRole("button", { name: /^Low / })).toHaveAttribute("aria-pressed", "true");
});

test("pans the campaign map with both the keyboard and pointer drag", async ({ page }) => {
  await startCampaign(page);
  const map = page.getByRole("region", { name: "Campaign map" });
  const canvas = map.getByLabel(/^Realm map\. Arrow keys/);
  const capital = map.locator('[data-marker-id="P01"]');
  await expect(capital).toBeVisible();
  const leftEdge = () => capital.evaluate((label) => label.getBoundingClientRect().left);
  const initialLeft = await leftEdge();

  await canvas.press("ArrowRight");
  await expect.poll(leftEdge).toBeLessThan(initialLeft - 20);
  const pannedLeft = await leftEdge();

  const bounds = await canvas.boundingBox();
  if (!bounds) throw new Error("Campaign canvas is unavailable");
  const x = bounds.x + bounds.width / 2;
  const y = bounds.y + bounds.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 70, y, { steps: 4 });
  await page.mouse.up();
  await expect.poll(leftEdge).toBeGreaterThan(pannedLeft + 35);
});

test("accepts a movement order on the battlefield for a selected unit", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Tactical Battles", exact: true }).click();
  const library = page.getByRole("dialog", { name: "Tactical Battles" });
  await library.getByRole("button", { name: "Field", exact: true }).click();
  await library.getByRole("button", { name: "Battle for Osokin Road", exact: true }).click();
  await library.getByRole("button", { name: "To deployment" }).click();

  const battlefield = page.getByRole("region", { name: "Battlefield", exact: true });
  await expect(battlefield.getByText("Field battle · Deployment", { exact: true })).toBeVisible();
  const unit = battlefield.getByLabel("Your units", { exact: true }).getByRole("button", { name: /^Swordsmen ·/ }).first();
  await unit.click();
  await expect(unit).toHaveAttribute("aria-pressed", "true");
  await battlefield.getByRole("button", { name: "Run", exact: true }).click();
  await expect(battlefield.getByRole("button", { name: "Walk", exact: true })).toBeVisible();
  await battlefield.getByRole("button", { name: "Start battle", exact: true }).click();
  await battlefield.getByRole("button", { name: "Pause", exact: true }).click();
  await expect(battlefield.getByText("Field battle · Pause", { exact: true })).toBeVisible();

  // Open ground near the center at the default camera position.
  await battlefield.getByLabel(/^Battlefield\. Arrow keys/).click({ position: { x: 586, y: 345 } });
  await expect(battlefield.getByRole("status").filter({ hasText: "Order accepted." })).toBeVisible();
  await battlefield.getByRole("button", { name: "Continue", exact: true }).click();
  await expect(unit).toHaveAccessibleName(/fatigue [1-9]\d*%/);
});

test("switches the interface language and remembers it after reload", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: languageLabels.en.heading })).toBeVisible();
  await page.getByRole("button", { name: languageLabels.en.settings, exact: true }).click();

  for (const locale of ["uk", "ru", "uk"] as const) {
    const labels = languageLabels[locale];
    await page.getByRole("dialog").getByRole("button", { name: labels.name, exact: true }).click();
    await expect(page.locator("html")).toHaveAttribute("lang", locale);
    const settings = page.getByRole("dialog", { name: labels.settings });
    await expect(settings.getByRole("heading", { name: labels.settings })).toBeVisible();
    await expect(settings.getByRole("button", { name: labels.name, exact: true })).toHaveAttribute("aria-pressed", "true");
  }

  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("lang", "uk");
  await expect(page.getByRole("heading", { name: languageLabels.uk.heading })).toBeVisible();
  await expect(page.getByRole("button", { name: languageLabels.uk.newCampaign, exact: true })).toBeVisible();
});
