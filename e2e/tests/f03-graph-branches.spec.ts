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

test.describe("F03 log/graph rails, search, virtual WT, and branches", () => {
  let daemon: DaemonHandle;

  test.beforeEach(async ({ page }) => {
    attachPageGuards(page);
    daemon = await startDaemon();
  });

  test.afterEach(async ({ page }) => {
    await page.close();
    daemon.stop();
  });

  test("F03-H1 & F03-E1 graph rails, virtual WT node, commit details, search filter", async ({ page }) => {
    const repo = createSeedRepo(daemon.tmpDir, "graph-repo");
    fs.writeFileSync(path.join(repo, "app.txt"), "dirty change\n");

    await page.goto(daemon.url);
    await registerRepoThroughUI(page, repo);

    // Create a new branch from Standard sidebar
    await page.getByPlaceholder(/new branch/i).fill("feat-ui");
    await page.getByRole("button", { name: "+" }).click();
    await expect(page.getByRole("button", { name: "feat-ui", exact: true })).toBeVisible();

    // Switch to Log / Graph Window (S06)
    await page.getByRole("button", { name: /log \/ graph/i }).click();
    await expect(page.getByText(/1 uncommitted change/i)).toBeVisible();
    await page.getByText("initial commit").click();
    await expect(page.getByText(/changed files \(1\)/i)).toBeVisible();

    await saveScreen(page, "S06.png");
    await expectAccessible(page, "S06");

    // Server-side search filter
    await page.getByPlaceholder(/search commits/i).fill("nonexistent-xyz");
    await expect(page.getByText(/0 \/ 0 commits/i)).toBeVisible();
  });
});
