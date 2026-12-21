import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import {
  attachPageGuards,
  createSeedRepo,
  expectAccessible,
  registerRepoThroughUI,
  saveScreen,
  startDaemon,
  type DaemonHandle,
} from "./harness";

test.describe("F05 stashes", () => {
  let daemon: DaemonHandle;

  test.beforeEach(async ({ page }) => {
    attachPageGuards(page);
    daemon = await startDaemon();
  });

  test.afterEach(async ({ page }) => {
    await page.close();
    daemon.stop();
  });

  test("F05-H1 create stash and pop back into working tree", async ({ page }) => {
    const repo = createSeedRepo(daemon.tmpDir, "stash-repo");
    fs.writeFileSync(path.join(repo, "app.txt"), "stashed-work\n");

    await page.goto(daemon.url);
    await registerRepoThroughUI(page, repo);

    await page.getByRole("button", { name: "Stashes", exact: true }).click();
    await page.getByPlaceholder(/optional stash message/i).fill("wip-refactor");
    await page.getByRole("button", { name: /stash all changes/i }).click();

    await expect(page.getByText("On main: wip-refactor", { exact: true })).toBeVisible();
    await saveScreen(page, "S12.png");
    await expectAccessible(page, "S12");

    await page.getByRole("button", { name: /^pop$/i }).click();
    await expect(page.getByText(/no stashes saved/i)).toBeVisible();

    // Per-file Stash File from S04
    await page.getByRole("button", { name: /standard/i }).click();
    await page.getByRole("button", { name: "app.txt" }).click();
    await page.getByRole("button", { name: /stash file/i }).click();
    await expect(page.getByText(/working tree clean/i)).toBeVisible();
  });
});
