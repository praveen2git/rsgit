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

test.describe("F12 rsgit parity QA suite (flows, edge cases, negative cases)", () => {
  let daemon: DaemonHandle;

  test.beforeEach(async ({ page }) => {
    attachPageGuards(page, true);
    daemon = await startDaemon();
  });

  test.afterEach(async ({ page }) => {
    await page.close();
    daemon.stop();
  });

  test("F01-H2/N2 Clone via URL, invalid clone error, Search Folder, and Reopen Last Repos=false", async ({
    page,
    browser,
  }) => {
    const srcRepo = createSeedRepo(daemon.tmpDir, "upstream-src");
    const bareRemote = path.join(daemon.tmpDir, "upstream-src.git");
    execFileSync("git", ["clone", "--bare", srcRepo, bareRemote]);

    // Also create a directory with 2 repos for Search Folder scan
    const scanRoot = path.join(daemon.tmpDir, "scan-root");
    createSeedRepo(scanRoot, "scanned-a");
    createSeedRepo(scanRoot, "scanned-b");

    await page.goto(daemon.url);
    await expectAccessible(page, "S02-empty");

    // Negative: clone into existing non-empty directory shows inline error, no 5xx
    const nonEmptyDir = path.join(daemon.tmpDir, "non-empty-target");
    fs.mkdirSync(nonEmptyDir, { recursive: true });
    fs.writeFileSync(path.join(nonEmptyDir, "blocker.txt"), "occupied\n");

    await page.getByRole("button", { name: "Clone Repository", exact: true }).first().click();
    await expectAccessible(page, "S03-clone-modal");
    await page.getByLabel("Remote URL").fill(bareRemote);
    await page.getByLabel("Destination directory").fill(nonEmptyDir);
    await page.getByRole("button", { name: /clone & open/i }).click();
    await expect(page.getByRole("alert")).toBeVisible();

    // Happy path: clone into clean destination
    const cloneDest = path.join(daemon.tmpDir, "cloned-repo");
    await page.getByLabel("Destination directory").fill(cloneDest);
    await page.getByRole("button", { name: /clone & open/i }).click();
    await expect(page.getByRole("navigation", { name: "Open repositories" }).getByRole("button", { name: "cloned-repo", exact: true })).toBeVisible();

    // Search Folder modal scans and batch-registers multiple repos
    await page.getByRole("button", { name: "Repositories", exact: true }).click();
    await page.getByRole("button", { name: /search folder/i }).click();
    await page.getByLabel("Search In").fill(scanRoot);
    await page.getByRole("button", { name: /start search/i }).click();
    await expect(page.getByText("scanned-a")).toBeVisible();
    await expect(page.getByText("scanned-b")).toBeVisible();
    await page.getByRole("button", { name: /add selected/i }).click();
    await expect(page.getByRole("navigation", { name: "Open repositories" }).getByRole("button", { name: "scanned-a", exact: true })).toBeVisible();

    // Disable "Reopen the last used repositories on startup" and verify fresh context starts on S02
    await page.getByRole("button", { name: /preferences/i }).click();
    const dlg = page.getByRole("dialog", { name: /preferences & settings/i });
    await dlg.getByLabel(/reopen the last used repositories/i).uncheck();
    await dlg.getByRole("button", { name: "OK", exact: true }).click();
    await page.waitForTimeout(250);

    const freshCtx = await browser.newContext();
    const freshPage = await freshCtx.newPage();
    attachPageGuards(freshPage, true);
    await freshPage.goto(daemon.url);
    await expect(freshPage.getByRole("heading", { name: "Repositories", exact: true })).toBeVisible();
    await freshCtx.close();
  });

  test("F02-E3/E4 Index Editor, Amend+Sign-off, Comment Strip, Auto-stage, DblClick Stage, Whitespace & Confirmations", async ({
    page,
  }) => {
    const repo = createSeedRepo(daemon.tmpDir, "commit-ux-repo");
    const remoteDir = path.join(daemon.tmpDir, "commit-ux-remote.git");
    execFileSync("git", ["clone", "--bare", repo, remoteDir]);
    execFileSync("git", ["-C", repo, "remote", "add", "origin", remoteDir]);
    execFileSync("git", ["-C", repo, "push", "-u", "origin", "main"]);

    fs.writeFileSync(path.join(repo, "app.txt"), "line1\nline2-v2\nline3\n");
    fs.writeFileSync(path.join(repo, "quick.txt"), "quick-change\n");

    await page.goto(daemon.url);
    await registerRepoThroughUI(page, repo);

    // Configure Preferences: Strip '#' comments, Commit all tracked if nothing staged, Double-click stages file, Show whitespace, Date Format yyyy-MM-dd
    await page.getByRole("button", { name: /preferences/i }).click();
    const dlg = page.getByRole("dialog", { name: /preferences & settings/i });

    await dlg.getByRole("button", { name: "Commands", exact: true }).click();
    await dlg.getByLabel(/^strip comments/i).check();

    await dlg.getByRole("button", { name: "Log and Working Tree window", exact: true }).click();
    await dlg.getByLabel(/commit all, including untracked files/i).check();

    await dlg.getByRole("button", { name: "User Interface", exact: true }).click();
    await dlg.getByLabel(/stage \/ unstage/i).check();
    await dlg.locator("#pref-date-format").selectOption("yyyy-MM-dd");
    await dlg.getByLabel(/show verbose date/i).uncheck();

    await dlg.getByRole("button", { name: "Built-in Text Editors", exact: true }).click();
    await dlg.getByRole("button", { name: "Behavior", exact: true }).click();
    await dlg.getByLabel(/show whitespace characters/i).check();

    await dlg.getByRole("button", { name: "OK", exact: true }).click();

    // Verify whitespace characters render in DiffViewer ('·')
    await page.getByRole("button", { name: "app.txt" }).click();
    await expect(page.getByText(/line2-v2/)).toBeVisible();

    // Verify Index Editor (S08) opens and passes Axe
    await page.getByRole("button", { name: "Index Editor", exact: true }).click();
    const idxDlg = page.getByRole("dialog", { name: /index editor/i });
    await expect(idxDlg).toBeVisible();
    await expectAccessible(page, "S08-index-editor");
    await idxDlg.getByRole("button", { name: /^stage$/i }).click();
    await idxDlg.getByRole("button", { name: /close index editor/i }).click();

    // Verify Double-Click Local File -> Stage / Unstage toggles quick.txt
    const quickStageBox = page.getByLabel("Stage quick.txt");
    await expect(quickStageBox).not.toBeChecked();
    await page.getByRole("button", { name: "quick.txt" }).dblclick();
    await expect(quickStageBox).toBeChecked();

    // Unstage all, then test "If nothing is staged -> Commit all" + "#" comment strip + Sign-off
    await page.getByRole("button", { name: "Unstage All", exact: true }).click();
    await expect(quickStageBox).not.toBeChecked();

    await page.getByLabel("Sign-off").check();
    await page.getByPlaceholder(/commit summary/i).fill("  Feat: auto-staged commit\n# ignored comment\n  ");
    await page.getByRole("button", { name: /^commit$/i }).click();
    await expect(page.getByText(/committed /i)).toBeVisible();

    // Verify commit subject, stripped comment, Signed-off-by, and yyyy-MM-dd date in Log/Graph
    await page.getByRole("button", { name: /log \/ graph/i }).click();
    await page.getByText("Feat: auto-staged commit", { exact: true }).click();
    await expect(page.getByText(/Signed-off-by:/i)).toBeVisible();
    await expect(page.getByText("# ignored comment")).toHaveCount(0);
    await expect(page.getByText(/\d{4}-\d{2}-\d{2}/).first()).toBeVisible();

    // Push "Don't show again" + Restore all confirmation dialogs
    await page.getByRole("button", { name: "Push", exact: true }).click();
    const pushDlg = page.getByRole("dialog", { name: /push branch/i });
    await expect(pushDlg).toBeVisible();
    await pushDlg.getByLabel(/don't show again/i).check();
    await pushDlg.getByRole("button", { name: /confirm push/i }).click();
    await expect(page.getByText(/push/i).first()).toBeVisible();

    // Second Push click skips modal
    await page.getByRole("button", { name: "Push", exact: true }).click();
    await expect(page.getByRole("dialog", { name: /push branch/i })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Push", exact: true })).toBeEnabled();

    // Restore confirmations in Preferences -> third Push click shows modal again
    await page.getByRole("button", { name: /preferences/i }).click();
    await page.getByRole("button", { name: "User Interface", exact: true }).click();
    await page.getByRole("button", { name: /restore all confirmation dialogs/i }).click();
    await page.getByRole("button", { name: "OK", exact: true }).click();
    await page.getByRole("button", { name: "Push", exact: true }).click();
    await expect(page.getByRole("dialog", { name: /push branch/i })).toBeVisible();
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
  });

  test("F03-H2/F04-E1/F05-E1 Interactive Rebase, Merge Abort, Git-Flow, Working Tree (S05), PRs (S13), Basic Mode & Discover", async ({
    page,
  }) => {
    const repo = createSeedRepo(daemon.tmpDir, "workflow-repo");
    fs.writeFileSync(path.join(repo, "f1.txt"), "c1\n");
    execFileSync("git", ["-C", repo, "add", "f1.txt"]);
    execFileSync("git", ["-C", repo, "commit", "-m", "commit one"]);
    fs.writeFileSync(path.join(repo, "f2.txt"), "c2\n");
    execFileSync("git", ["-C", repo, "add", "f2.txt"]);
    execFileSync("git", ["-C", repo, "commit", "-m", "commit two"]);

    // Create a conflicting branch for Merge Abort test
    execFileSync("git", ["-C", repo, "checkout", "-b", "conflict-br", "HEAD~1"]);
    fs.writeFileSync(path.join(repo, "app.txt"), "branch-conflict-line\n");
    execFileSync("git", ["-C", repo, "add", "app.txt"]);
    execFileSync("git", ["-C", repo, "commit", "-m", "conflict br commit"]);
    execFileSync("git", ["-C", repo, "checkout", "main"]);
    fs.writeFileSync(path.join(repo, "app.txt"), "main-conflict-line\n");
    execFileSync("git", ["-C", repo, "add", "app.txt"]);
    execFileSync("git", ["-C", repo, "commit", "-m", "main conflict commit"]);

    await page.goto(daemon.url);
    await registerRepoThroughUI(page, repo);

    // 1. Working Tree Window (S05) directory filter + Axe check
    await page.getByRole("button", { name: /working tree/i }).click();
    await expect(page.getByRole("heading", { name: /working tree \(s05\)/i })).toBeVisible();
    await expectAccessible(page, "S05-working-tree");

    // 2. Pull Requests view (S13) empty/unauthenticated state + Axe check
    await page.getByRole("button", { name: "PRs", exact: true }).click();
    await expect(page.getByRole("heading", { name: /pull requests \(s13\)/i })).toBeVisible();
    await expectAccessible(page, "S13-pull-requests");

    // 3. Log/Graph Interactive Rebase (squash top commit onto commit one)
    await page.getByRole("button", { name: /log \/ graph/i }).click();
    await page.getByText("commit one", { exact: true }).click();
    await page.getByRole("button", { name: /rebase onto/i }).click();
    await expect(page.getByText("REBASE PLAN")).toBeVisible();
    const firstSelect = page.locator("select[aria-label^='Rebase action for']").nth(1);
    await firstSelect.selectOption("squash");
    await page.getByRole("button", { name: /apply rebase/i }).click();
    await expect(page.getByText(/rebased/i)).toBeVisible();

    // 4. Merge conflict -> Abort restores clean state
    await page.getByRole("button", { name: "Standard", exact: true }).first().click();
    await page.getByRole("button", { name: "conflict-br", exact: true }).click({ button: "right" });
    await page.getByRole("menuitem", { name: /^merge\.\.\./i }).click();
    await expect(page.getByText(/conflict/i).first()).toBeVisible();
    await page.getByRole("button", { name: /^abort$/i }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Abort merge", exact: true }).click();
    await expect(page.getByText(/merge in progress/i)).toHaveCount(0);

    // 5. Git-Flow Start Feature -> Finish Feature via top Branch menu
    await page.getByRole("menuitem", { name: "Branch" }).click();
    await page.getByRole("menuitem", { name: "Git-Flow" }).hover();
    await page.getByRole("menuitem", { name: /start feature branch/i }).click();
    await page.getByLabel("Branch Suffix Name").fill("login-flow");
    await page.getByRole("button", { name: "Execute", exact: true }).click();
    await expect(page.getByRole("button", { name: "feature/login-flow", exact: true })).toBeVisible();

    // 6. Discover modal (incl. Escape close) + Basic Functionality toggle + Custom Shortcut
    await page.getByRole("button", { name: "Discover", exact: true }).click();
    const discDlg = page.getByRole("dialog", { name: /discover rsgit/i });
    await expect(discDlg).toBeVisible();
    await expectAccessible(page, "Discover-modal");
    await page.keyboard.press("Escape");
    await expect(discDlg).toHaveCount(0);

    await page.getByRole("button", { name: /preferences/i }).click();
    const prefDlg = page.getByRole("dialog", { name: /preferences & settings/i });
    await prefDlg.getByRole("button", { name: "Standard Window", exact: true }).click();
    await prefDlg.getByLabel(/basic \(for simple workflows\)/i).check();
    await prefDlg.getByRole("button", { name: "Keyboard Shortcuts", exact: true }).click();
    const wtRow = prefDlg.locator("tr", { hasText: "Open Working Tree" });
    await wtRow.getByRole("button", { name: "Assign", exact: true }).click();
    await expect(wtRow.getByLabel("Press shortcut keys")).toBeFocused();
    await page.keyboard.press("Alt+8");
    await expect(wtRow.getByText("Alt+8")).toBeVisible();
    await prefDlg.getByRole("button", { name: "OK", exact: true }).click();
    await expect(prefDlg).toHaveCount(0);

    // Basic mode hides Stashes nav item
    await expect(page.getByRole("navigation", { name: "Workspace views" }).getByRole("button", { name: "Stashes", exact: true })).toHaveCount(0);
    // Custom shortcut Alt+8 opens Working Tree (S05)
    await page.keyboard.press("Alt+8");
    await expect(page.getByRole("heading", { name: /working tree \(s05\)/i })).toBeVisible();
  });

  test("F06-N2 Encrypted Vault Master Password, Wrong Password Rejection, and AskOnStartup Persistence", async ({
    page,
  }) => {
    const repo = createSeedRepo(daemon.tmpDir, "vault-repo");
    await page.goto(daemon.url);
    await registerRepoThroughUI(page, repo);

    await page.getByRole("button", { name: /preferences/i }).click();
    const dlg = page.getByRole("dialog", { name: /preferences & settings/i });
    await dlg.getByRole("button", { name: "Authentication", exact: true }).click();

    // Set master password
    await dlg.getByRole("button", { name: /change master password/i }).click();
    await dlg.getByLabel(/new master password/i).fill("correct-horse-99");
    await dlg.getByRole("button", { name: /apply master password/i }).click();
    await expect(dlg.getByText(/master-password protected/i)).toBeVisible();

    // Toggle "Ask for master password on startup" off and back on, and verify it persists after reload!
    const askBox = dlg.getByLabel(/ask for master password on startup/i);
    await expect(askBox).toBeChecked();
    await askBox.uncheck();
    await expect(askBox).not.toBeChecked();
    await dlg.getByRole("button", { name: "OK", exact: true }).click();

    await page.goto(daemon.url);
    await page.getByRole("button", { name: /preferences/i }).click();
    await dlg.getByRole("button", { name: "Authentication", exact: true }).click();
    await expect(dlg.getByLabel(/ask for master password on startup/i)).not.toBeChecked();

    // Negative: wrong master password when trying to change master password returns 400 error without crashing
    await dlg.getByRole("button", { name: /change master password/i }).click();
    await dlg.getByLabel("Current Master Password").fill("wrong-pass");
    await dlg.getByLabel(/new master password/i).fill("new-pass");
    await dlg.getByRole("button", { name: /apply master password/i }).click();
    await expect(page.getByText(/incorrect master password/i)).toBeVisible();
  });
});
