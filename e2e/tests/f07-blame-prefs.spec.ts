import { test, expect } from "@playwright/test";
import {
  attachPageGuards,
  createSeedRepo,
  expectAccessible,
  registerRepoThroughUI,
  saveScreen,
  startDaemon,
  type DaemonHandle,
} from "./harness";

test.describe("F07 blame window, preferences, and setup wizard", () => {
  let daemon: DaemonHandle;

  test.beforeEach(async ({ page }) => {
    attachPageGuards(page);
    daemon = await startDaemon();
  });

  test.afterEach(async ({ page }) => {
    await page.close();
    daemon.stop();
  });

  test("F07-H1 blame lines, metadata, preferences, and setup wizard", async ({ page }) => {
    const repo = createSeedRepo(daemon.tmpDir, "blame-repo");
    await page.goto(daemon.url);
    await registerRepoThroughUI(page, repo);

    // Open Blame (S11)
    await page.getByRole("button", { name: /^blame$/i }).click();
    await page.getByPlaceholder(/enter repository-relative file path/i).fill("app.txt");
    await page.locator("form").getByRole("button", { name: /^blame$/i }).click();

    await expect(page.getByText("line1")).toBeVisible();
    await page.getByText("line1").click();
    await expect(page.getByText("initial commit")).toBeVisible();
    await saveScreen(page, "S11.png");
    await expectAccessible(page, "S11");

    // Open Preferences (S14) and Setup Wizard (S01)
    await page.getByRole("button", { name: /preferences/i }).click();
    await expect(page.getByRole("heading", { name: /preferences & settings/i })).toBeVisible();
    await saveScreen(page, "S14.png");
    await expectAccessible(page, "S14");

    await page.getByRole("button", { name: /run setup wizard/i }).click();
    await expect(page.getByRole("heading", { name: /first-run setup wizard/i })).toBeVisible();
    await saveScreen(page, "S01.png");
    await expectAccessible(page, "S01");
  });
});
