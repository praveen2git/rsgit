import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {
  attachPageGuards,
  createSeedRepo,
  expectAccessible,
  registerRepoThroughUI,
  startDaemon,
  type DaemonHandle,
} from "./harness";

const TINY_PNG_BASE64_A =
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR42mP8z8BQz0AEwDiqAAwAAf0B/fN8mX8AAAAASUVORK5CYII=";
const TINY_PNG_BASE64_B =
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR42mNk+M9Qz0AEwDiqAAwAAf0B/fN8mX8AAAAASUVORK5CYII=";

test.describe("F13 rsgit 1.0.8 branding, diff stats, reflog, image compare, compact graph, and OAuth", () => {
  let daemon: DaemonHandle;

  test.beforeEach(async ({ page }) => {
    attachPageGuards(page);
    daemon = await startDaemon();
  });

  test.afterEach(async ({ page }) => {
    await page.close();
    daemon.stop();
  });

  test("Startup update check is on by default and stops when turned off", async ({ page }) => {
    let checks = 0;
    await page.route("**/api/local/updates/check*", (route) => {
      checks += 1;
      return route.fulfill({ json: { update: { updateAvailable: true, latestVersion: "9.9.9" } } });
    });
    await page.goto(daemon.url);
    await expect(page.getByText(/RSGit v9\.9\.9 is available/)).toBeVisible();
    expect(checks).toBe(1);

    await page.getByRole("button", { name: /preferences/i }).click();
    const prefs = page.getByRole("dialog", { name: /preferences & settings/i });
    await prefs.getByRole("button", { name: "RSGit Updates", exact: true }).click();
    await expect(prefs.getByLabel("Check automatically on startup")).toBeChecked();
    await prefs.getByLabel("Check for updates manually only").check();
    await prefs.getByRole("button", { name: "OK", exact: true }).click();
    await expect(prefs).toBeHidden();

    await page.goto("about:blank");
    await page.goto(daemon.url);
    await expect(page.getByRole("button", { name: /add local repo/i }).first()).toBeVisible();
    await page.waitForTimeout(1500);
    expect(checks).toBe(1);
  });

  test("rsgit - 1.0.8 branding, +/- numstats, Reflog modal, Image Wipe/Alpha compare, Compact graph, and OAuth URL", async ({
    page,
  }) => {
    const repo = createSeedRepo(daemon.tmpDir, "v1-repo");
    // Create a PNG + 2 linear commits for compact graph & cross-file move detection
    fs.writeFileSync(path.join(repo, "icon.png"), Buffer.from(TINY_PNG_BASE64_A, "base64"));
    fs.writeFileSync(path.join(repo, "srcA.txt"), "function sharedHelperBlock() {\n  return 42;\n}\n");
    execFileSync("git", ["-C", repo, "add", "icon.png", "srcA.txt"]);
    execFileSync("git", ["-C", repo, "commit", "-m", "linear commit 1"]);

    fs.writeFileSync(path.join(repo, "srcA.txt"), "// moved out\n");
    fs.writeFileSync(path.join(repo, "srcB.txt"), "function sharedHelperBlock() {\n  return 42;\n}\n");
    execFileSync("git", ["-C", repo, "add", "srcA.txt", "srcB.txt"]);
    execFileSync("git", ["-C", repo, "commit", "-m", "cross-file move commit"]);

    // Working tree changes: edit app.txt and icon.png
    fs.writeFileSync(path.join(repo, "app.txt"), "line1\nline2-edited\nline3\nline4-added\n");
    fs.writeFileSync(path.join(repo, "icon.png"), Buffer.from(TINY_PNG_BASE64_B, "base64"));

    await page.goto(daemon.url);
    await expect(page).toHaveTitle(/RSGit - 1\.0\.8/);
    await expect(page.getByText(/RSGit - 1\.0\.8/i)).toBeVisible();

    await registerRepoThroughUI(page, repo);
    await expect(page).toHaveTitle(/v1-repo - RSGit - 1\.0\.8/);

    // 1. Per-file +/- counts in Standard Window
    await expect(page.getByLabel(/\+2 additions, -1 deletions/i)).toBeVisible();

    // 2. Image Diff Compare (Side-by-Side, Wipe, Alpha Blend) + Axe
    await page.getByRole("button", { name: "icon.png" }).dblclick();
    const imgDlg = page.getByRole("dialog", { name: /file compare icon\.png/i });
    await expect(imgDlg).toBeVisible();
    await expect(imgDlg.getByRole("button", { name: "Wipe", exact: true })).toBeVisible();
    await imgDlg.getByRole("button", { name: "Wipe", exact: true }).click();
    await expect(imgDlg.getByLabel("Image wipe position")).toBeVisible();
    await imgDlg.getByRole("button", { name: "Alpha Blend", exact: true }).click();
    await expect(imgDlg.getByLabel("Image blend opacity")).toBeVisible();
    await expectAccessible(page, "Image-Compare-Modal");
    await imgDlg.getByRole("button", { name: /close file compare/i }).click();

    // 3. Reflog Recovery modal via Query -> Reflog...
    await page.getByRole("menuitem", { name: "Query" }).click();
    await page.getByRole("menuitem", { name: /reflog/i }).click();
    const refDlg = page.getByRole("dialog", { name: /reflog recovery/i });
    await expect(refDlg).toBeVisible();
    await expect(refDlg.getByText("HEAD@{0}")).toBeVisible();
    await expectAccessible(page, "Reflog-Recovery-Modal");
    await refDlg.getByRole("button", { name: "Close", exact: true }).click();

    // 4. Compact Linear History + Cross-file Move Detection + Commit +/- stats in Log/Graph
    await page.getByRole("button", { name: /log \/ graph/i }).click();
    await page.getByText("cross-file move commit", { exact: true }).click();
    await expect(page.getByText(/← srcA\.txt|srcA\.txt/i).first()).toBeVisible();
    await page.getByRole("button", { name: "Journal options" }).click();
    await page.getByRole("menuitemcheckbox", { name: /compact linear history/i }).click();

    // 5. OAuth App authorization URL builder in Preferences -> Hosting Providers
    await page.getByRole("button", { name: /preferences/i }).click();
    const prefDlg = page.getByRole("dialog", { name: /preferences & settings/i });
    await prefDlg.getByRole("button", { name: "Hosting Providers", exact: true }).click();
    await prefDlg.getByRole("button", { name: "OAuth App", exact: true }).click();
    await prefDlg.getByLabel("OAuth Client ID").fill("demo-client-123");
    await prefDlg.getByRole("button", { name: /generate oauth url/i }).click();
    await expect(prefDlg.getByText(/github\.com\/login\/oauth\/authorize/i)).toBeVisible();
    await prefDlg.getByRole("button", { name: "Cancel", exact: true }).click();
  });
});
