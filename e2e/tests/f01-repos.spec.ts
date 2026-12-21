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

test.describe("F01 repositories, multi-tab, mobile, and auth", () => {
  let daemon: DaemonHandle;

  test.beforeEach(async ({ page }) => {
    attachPageGuards(page, true);
    daemon = await startDaemon();
  });

  test.afterEach(async ({ page }) => {
    await page.close();
    daemon.stop();
  });

  test("F01-H1 & F01-E1 & F01-E2 register, invalid path, groups/favorites, two tabs", async ({ page }) => {
    const repo1 = createSeedRepo(daemon.tmpDir, "alpha-repo");
    const repo2 = createSeedRepo(daemon.tmpDir, "beta-repo");
    const badDir = path.join(daemon.tmpDir, "not-a-git-repo");
    fs.mkdirSync(badDir);

    await page.goto(daemon.url);
    await expect(page.getByRole("heading", { name: /repositories/i })).toBeVisible();
    // Hash token stripped by history.replaceState
    await expect(page).toHaveURL(`${daemon.baseUrl}/`);

    // F01-E1: invalid non-git folder shows inline alert without crashing
    await page.getByRole("button", { name: /add local repo/i }).first().click();
    await page.getByLabel(/local repository path/i).fill(badDir);
    await page.getByRole("button", { name: /open repository/i }).click();
    await expect(page.getByRole("alert")).toContainText(/not a valid git repository/i);
    await page.getByRole("button", { name: /cancel/i }).click();

    // F01-E2: create group, add two repos, favorite, switch tabs
    await page.getByRole("button", { name: /new group/i }).click();
    await page.getByLabel(/group name/i).fill("Core");
    await page.getByRole("button", { name: /create group/i }).click();

    await registerRepoThroughUI(page, repo1);
    await expect(page.getByText(/working tree clean/i)).toBeVisible();

    const tabNav = page.getByRole("navigation", { name: /open repositories/i });
    await tabNav.getByRole("button", { name: /repositories/i }).click();
    await page.getByRole("button", { name: /favorite alpha-repo/i }).click();
    await saveScreen(page, "S02.png");
    await expectAccessible(page, "S02");

    await registerRepoThroughUI(page, repo2);
    await expect(tabNav.getByRole("button", { name: "alpha-repo", exact: true })).toBeVisible();
    await expect(tabNav.getByRole("button", { name: "beta-repo", exact: true })).toBeVisible();

    await tabNav.getByRole("button", { name: /close beta-repo/i }).click();
    await expect(tabNav.getByRole("button", { name: "beta-repo", exact: true })).toHaveCount(0);
  });

  test("F01-E3 narrow mobile viewport 390px renders S02 and S04 accessibly", async ({ page }) => {
    const repo1 = createSeedRepo(daemon.tmpDir, "mobile-repo");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(daemon.url);
    await expectAccessible(page, "S02-mobile");
    await registerRepoThroughUI(page, repo1);
    await expect(page.getByText(/working tree clean/i)).toBeVisible();
    await saveScreen(page, "S04-mobile.png");
    await expectAccessible(page, "S04-mobile");
  });

  test("F01-N1 missing token shows token gate and rejects unauthenticated API calls", async ({ page, request }) => {
    const unauthRes = await request.get(`${daemon.baseUrl}/api/local/repos`);
    expect(unauthRes.status()).toBe(401);

    await page.goto(daemon.baseUrl);
    await expect(page.getByRole("heading", { name: /session token required/i })).toBeVisible();
  });
});
