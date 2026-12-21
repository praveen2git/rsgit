import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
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

test.describe("F04 3-way conflict solver", () => {
  let daemon: DaemonHandle;

  test.beforeEach(async ({ page }) => {
    attachPageGuards(page);
    daemon = await startDaemon();
  });

  test.afterEach(async ({ page }) => {
    await page.close();
    daemon.stop();
  });

  test("F04-H1 & F04-N1 resolve conflict with Take Both, save, and continue merge", async ({ page }) => {
    const repo = createSeedRepo(daemon.tmpDir, "conflict-repo");
    execFileSync("git", ["-C", repo, "checkout", "-b", "incoming"]);
    fs.writeFileSync(path.join(repo, "app.txt"), "incoming-line\nline2\nline3\n");
    execFileSync("git", ["-C", repo, "add", "app.txt"]);
    execFileSync("git", ["-C", repo, "commit", "-m", "incoming edit"]);

    execFileSync("git", ["-C", repo, "checkout", "main"]);
    fs.writeFileSync(path.join(repo, "app.txt"), "main-line\nline2\nline3\n");
    execFileSync("git", ["-C", repo, "add", "app.txt"]);
    execFileSync("git", ["-C", repo, "commit", "-m", "main edit"]);

    try {
      execFileSync("git", ["-C", repo, "merge", "incoming"]);
    } catch {
      // expected merge conflict exit code 1
    }

    await page.goto(daemon.url);
    await registerRepoThroughUI(page, repo);
    await page.getByRole("button", { name: "app.txt" }).click();

    await expect(page.getByText(/3-way conflict solver/i)).toBeVisible();
    // F04-N1: Save disabled while conflict markers remain
    await expect(page.getByRole("button", { name: /resolve markers first/i })).toBeDisabled();

    await saveScreen(page, "S10.png");
    await expectAccessible(page, "S10");

    await page.getByRole("button", { name: /take both/i }).click();
    await page.getByRole("button", { name: /save & mark resolved/i }).click();
    await page.getByRole("button", { name: /continue merge/i }).click();
    await expect(page.getByText(/working tree clean/i)).toBeVisible();
  });
});
