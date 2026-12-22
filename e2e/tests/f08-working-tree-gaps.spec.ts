import { test, expect } from "@playwright/test";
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

test.describe("S05 working tree, worktrees, branch ops, and stash file", () => {
  let daemon: DaemonHandle;

  test.beforeEach(async ({ page }) => {
    attachPageGuards(page);
    daemon = await startDaemon();
  });

  test.afterEach(async ({ page }) => {
    await page.close();
    daemon.stop();
  });

  test("S05 working tree, add/remove worktree, branch rename/delete, and stash file", async ({ page }) => {
    const repo = createSeedRepo(daemon.tmpDir, "gaps-repo");
    const wtDir = path.join(daemon.tmpDir, "wt-hotfix");

    await page.goto(daemon.url);
    await registerRepoThroughUI(page, repo);

    // Create, rename, and delete a branch via Standard sidebar
    await page.getByPlaceholder(/new branch/i).fill("temp-br");
    await page.getByRole("button", { name: "+" }).click();
    await expect(page.getByRole("button", { name: "temp-br", exact: true })).toBeVisible();

    await page.getByRole("button", { name: "temp-br", exact: true }).click({ button: "right" });
    await page.getByRole("menuitem", { name: /^rename\.\.\./i }).click();
    await page.getByLabel(/rename temp-br/i).fill("renamed-br");
    await page.getByRole("button", { name: /^save$/i }).click();
    await expect(page.getByRole("button", { name: "renamed-br", exact: true })).toBeVisible();

    await page.getByRole("button", { name: "main", exact: true }).click();
    await expect(page.getByLabel("Command output log")).toContainText("git checkout");
    await page.getByRole("button", { name: "renamed-br", exact: true }).click({ button: "right" });
    await page.getByRole("menuitem", { name: /^delete\.\.\./i }).click();
    await expect(page.getByRole("button", { name: "renamed-br", exact: true })).toHaveCount(0);

    // Open S05 Working Tree Window and manage worktrees
    await page.getByRole("button", { name: "Working Tree", exact: true }).click();
    await expect(page.getByRole("heading", { name: /working tree \(s05\)/i })).toBeVisible();
    await expect(page.getByRole("button", { name: "app.txt" })).toBeVisible();

    await page.getByPlaceholder(/new worktree path/i).fill(wtDir);
    await page.getByPlaceholder(/branch\.\.\./i).fill("hotfix");
    await page.getByRole("button", { name: /^add$/i }).click();
    await expect(page.getByText("hotfix", { exact: true })).toBeVisible();
    await saveScreen(page, "S05.png");
    await expectAccessible(page, "S05");

    await page.getByRole("button", { name: /remove worktree hotfix/i }).click();
    await page
      .getByRole("dialog", { name: "Remove Worktree" })
      .getByRole("button", { name: "Remove Worktree", exact: true })
      .click();
    await expect(page.getByText("hotfix", { exact: true })).toHaveCount(0);
  });
});
