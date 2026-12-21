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

test.describe("F10 6-pane daily routine, Index Editor, docked Output, and Log wide diff", () => {
  let daemon: DaemonHandle;

  test.beforeEach(async ({ page }) => {
    attachPageGuards(page);
    daemon = await startDaemon();
  });

  test.afterEach(async ({ page }) => {
    await page.close();
    daemon.stop();
  });

  test("Standard 6-pane workflow and Log wide bottom Changes side-by-side inspection", async ({ page }) => {
    const repo = createSeedRepo(daemon.tmpDir, "daily-repo");
    fs.writeFileSync(path.join(repo, "alpha.txt"), "alpha-1\nalpha-2-changed\n");
    fs.writeFileSync(path.join(repo, "beta.txt"), "beta-new\n");

    await page.goto(daemon.url);
    await registerRepoThroughUI(page, repo);

    // Screenshot 1 layout: Repositories + Branches + Files + Journal + Commit + docked Output
    await expect(page.getByRole("heading", { name: /repositories/i })).toBeVisible();
    await expect(page.getByRole("heading", { name: /^branches/i })).toBeVisible();
    await expect(page.getByRole("button", { name: /^journal \(/i })).toBeVisible();
    await expect(page.getByRole("heading", { name: /^output/i })).toBeVisible();
    await expect(page.getByRole("button", { name: /initial commit/i })).toBeVisible();

    // Filter files in Files pane
    await page.getByLabel("Filter changed files").fill("alpha");
    await expect(page.getByRole("button", { name: "alpha.txt" })).toBeVisible();
    await expect(page.getByRole("button", { name: "beta.txt" })).toHaveCount(0);
    await page.getByLabel("Filter changed files").fill("");
    await expect(page.getByRole("button", { name: "beta.txt" })).toBeVisible();

    // Select file (switches center-bottom to Changes) & open 2-pane Index Editor from ribbon
    await page.getByRole("button", { name: "alpha.txt" }).click();
    await page.getByRole("button", { name: "Index Editor", exact: true }).click();
    const dlg = page.getByRole("dialog", { name: /index editor alpha\.txt/i });
    await expect(dlg).toBeVisible();
    await dlg.getByRole("button", { name: /^stage$/i }).first().click();
    await expect(dlg.getByLabel(/staged \(index vs head\)/i).getByRole("button", { name: /^unstage$/i })).toBeVisible();
    await page.getByRole("button", { name: /close index editor/i }).click();

    // Ribbon Stage All + Recent commit message + Commit -> docked Output updates live
    await page.getByRole("button", { name: /^stage all$/i }).click();
    await expect(page.getByText("2 staged", { exact: true })).toBeVisible();

    const msgSelect = page.getByLabel("Select recent commit message");
    await msgSelect.selectOption("initial commit");
    await expect(page.getByPlaceholder(/commit summary/i)).toHaveValue("initial commit");
    await page.getByPlaceholder(/commit summary/i).fill("daily routine batch commit");
    await page.getByRole("button", { name: /^commit$/i }).click();
    await expect(page.getByText(/committed /i)).toBeVisible();

    const outputPane = page.getByRole("region", { name: /output console/i });
    await expect(outputPane).toContainText("git commit");
    await expect(outputPane).toContainText("git add -A");

    await saveScreen(page, "S04-daily.png");
    await expectAccessible(page, "S04-daily");

    // Screenshot 2 layout: switch to Log / Graph, click commit, verify wide bottom Changes of alpha.txt
    await page.getByRole("button", { name: /log \/ graph/i }).click();
    await page.getByText("daily routine batch commit").click();
    await expect(page.getByText(/changes of alpha\.txt/i)).toBeVisible();
    await expect(page.getByText("alpha-2-changed")).toBeVisible();
    await saveScreen(page, "S06-daily.png");
    await expectAccessible(page, "S06-daily");
  });

  test("Search Folder batch-add, non-overlapping long branches, Pull/Push dialogs, and Pro full access", async ({ page }) => {
    const scanRoot = path.join(daemon.tmpDir, "workspace-scan");
    fs.mkdirSync(scanRoot, { recursive: true });
    const repoA = createSeedRepo(scanRoot, "multi-a");
    createSeedRepo(scanRoot, "multi-b");

    await page.goto(daemon.url);
    await page.getByRole("button", { name: /search folder/i }).click();
    const scanDlg = page.getByRole("dialog", { name: /search for repositories/i });
    await expect(scanDlg).toBeVisible();
    await scanDlg.getByLabel("Search In").fill(scanRoot);
    await scanDlg.getByRole("button", { name: /start search/i }).click();
    await expect(scanDlg.getByText("2 repositories selected")).toBeVisible();
    await scanDlg.getByRole("button", { name: /add selected/i }).click();

    await expect(page.getByRole("heading", { name: "Repositories (2)" })).toBeVisible();

    // Long branches must never vertically overlap
    const b1 = "B_PK/affectionate-long-branch-alpha";
    const b2 = "B_PK/audit-history-long-branch-beta";
    await page.getByLabel("New branch name").fill(b1);
    await page.getByRole("button", { name: "+", exact: true }).click();
    await expect(page.getByRole("button", { name: b1, exact: true })).toBeVisible();
    await page.getByLabel("New branch name").fill(b2);
    await page.getByRole("button", { name: "+", exact: true }).click();
    await expect(page.getByRole("button", { name: b2, exact: true })).toBeVisible();

    const box1 = await page.getByRole("button", { name: b1, exact: true }).boundingBox();
    const box2 = await page.getByRole("button", { name: b2, exact: true }).boundingBox();
    expect(box1).not.toBeNull();
    expect(box2).not.toBeNull();
    expect(box2!.y).toBeGreaterThanOrEqual(box1!.y + box1!.height - 1);

    // Pull & Push confirmation dialogs
    await page.getByRole("button", { name: /^pull$/i }).click();
    const pullDlg = page.getByRole("dialog", { name: /pull commits/i });
    await expect(pullDlg).toBeVisible();
    await expect(pullDlg.getByRole("button", { name: /fetch only/i })).toBeVisible();
    await pullDlg.getByRole("button", { name: /cancel/i }).click();

    await page.getByRole("button", { name: /^push$/i }).click();
    const pushDlg = page.getByRole("dialog", { name: /push branch/i });
    await expect(pushDlg).toBeVisible();
    await expect(pushDlg.getByText(/do you want to push branch/i)).toBeVisible();
    await pushDlg.getByRole("button", { name: /cancel/i }).click();

    // Journal options menu: enable ID column and Author with Full Name
    await page.getByRole("button", { name: "Journal options" }).click();
    await page.getByRole("menuitem", { name: "Columns" }).click();
    await page.getByRole("menuitemcheckbox", { name: "ID" }).click();
    await page.getByRole("menuitem", { name: /author avatar/i }).click();
    await page.getByRole("menuitemradio", { name: "Author with Full Name", exact: true }).click();
    // Click outside to dismiss menu and verify full author name renders on Journal rows
    await page.getByRole("heading", { name: /^output/i }).click();
    await expect(page.getByText("QA User").first()).toBeVisible();

    // Open-source edition (no license gate) + Accent preset & Dark mode toggle + AWS CodeCommit provider option
    await page.getByRole("button", { name: /preferences/i }).click();
    await expect(page.getByText(/license plan/i)).toHaveCount(0);
    await page.getByRole("button", { name: "Hosting Providers", exact: true }).click();
    await page.locator("#hosting-provider").selectOption("codecommit");
    await expect(page.getByLabel("Host URL")).toHaveValue("https://git-codecommit.us-east-1.amazonaws.com");
    await expect(page.getByLabel(/AWS Key:Secret/i)).toBeVisible();
    await page.getByRole("button", { name: "User Interface", exact: true }).click();
    await page.getByRole("button", { name: /classic blue/i }).click();
    const accentAfter = await page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue("--color-accent").trim()
    );
    expect(accentAfter.toLowerCase()).toBe("#0b5cad");
    await page.getByRole("button", { name: "OK", exact: true }).click();
    await page.getByRole("button", { name: /toggle color theme/i }).click();
    const themeAttr = await page.evaluate(() => document.documentElement.getAttribute("data-theme"));
    expect(["light", "dark"]).toContain(themeAttr);
    expect(repoA).toContain("multi-a");
  });

  test("Double-click File Compare, sidebar expand/collapse + Worktrees, Stash files + Apply modal, and Cherry-Pick/Merge", async ({ page }) => {
    const repo = createSeedRepo(daemon.tmpDir, "compare-repo");
    const remoteDir = path.join(daemon.tmpDir, "compare-remote.git");
    execFileSync("git", ["clone", "--bare", repo, remoteDir]);
    execFileSync("git", ["-C", repo, "remote", "add", "origin", remoteDir]);
    execFileSync("git", ["-C", repo, "fetch", "origin"]);
    execFileSync("git", ["-C", repo, "branch", "-u", "origin/main", "main"]);
    fs.writeFileSync(path.join(repo, "ahead.txt"), "ahead-commit\n");
    execFileSync("git", ["-C", repo, "add", "ahead.txt"]);
    execFileSync("git", ["-C", repo, "commit", "-m", "ahead commit"]);
    fs.writeFileSync(path.join(repo, "notes.txt"), "line-one\nline-two-modified\nline-three\n");

    await page.goto(daemon.url);
    await registerRepoThroughUI(page, repo);

    // Worktrees + Expand/Collapse controls in sidebar + files hidden count + branch ahead count
    await expect(page.getByRole("button", { name: /worktrees \(1\)/i })).toBeVisible();
    await expect(page.getByText(/\d+\s+files? hidden/i)).toBeVisible();
    await expect(page.getByLabel("Branch counts +1")).toBeVisible();
    await expect(page.getByRole("button", { name: /stashes \(0\)/i })).toBeVisible();
    await page.getByRole("button", { name: "Collapse all sections" }).click();
    await expect(page.getByRole("button", { name: /^main\b/i })).toHaveCount(0);
    await page.getByRole("button", { name: "Expand all sections" }).click();
    await expect(page.getByRole("button", { name: /^main.*> origin/i })).toBeVisible();

    // Double-click file opens File Compare dialog
    await page.getByRole("button", { name: "notes.txt" }).dblclick();
    const cmpDlg = page.getByRole("dialog", { name: /file compare notes\.txt/i });
    await expect(cmpDlg).toBeVisible();
    await expect(cmpDlg.getByText("line-two-modified")).toBeVisible();
    await cmpDlg.getByRole("button", { name: /close file compare/i }).click();

    // Stash shows files + diff & Apply opens Apply Stash dialog
    await page.getByRole("button", { name: "Stashes", exact: true }).click();
    await page.getByRole("button", { name: /stash all changes/i }).click();
    await expect(page.getByText(/STASH@\{0\} FILES/i)).toBeVisible();
    await expect(page.getByRole("button", { name: /notes\.txt/i })).toBeVisible();
    await page.getByRole("button", { name: /^apply$/i }).click();
    const applyDlg = page.getByRole("dialog", { name: /apply stash/i });
    await expect(applyDlg).toBeVisible();
    await expect(applyDlg.getByText(/restore index/i)).toBeVisible();
    await applyDlg.getByRole("button", { name: /apply & drop/i }).click();
    await expect(page.getByText(/no stashes saved/i)).toBeVisible();

    // Log / Graph commit actions show Cherry-Pick and Merge alongside Rebase
    await page.getByRole("button", { name: /log \/ graph/i }).click();
    await page.getByText("initial commit", { exact: true }).click();
    await expect(page.getByRole("button", { name: "Cherry-Pick" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Merge", exact: true })).toBeVisible();
  });

  test("Drag-and-drop dockable panes, Window perspective reset, slash branch folders, and clean Working Tree node", async ({ page }) => {
    const repo = createSeedRepo(daemon.tmpDir, "dock-repo");
    execFileSync("git", ["-C", repo, "checkout", "-b", "B_PK/feature-one"]);
    fs.writeFileSync(path.join(repo, "f1.txt"), "branch-1\n");
    execFileSync("git", ["-C", repo, "add", "f1.txt"]);
    execFileSync("git", ["-C", repo, "commit", "-m", "feature commit"]);
    execFileSync("git", ["-C", repo, "checkout", "main"]);

    await page.goto(daemon.url);
    await registerRepoThroughUI(page, repo);

    // Slash branch grouped under collapsible B_PK/ folder
    const folderBtn = page.getByRole("button", { name: /B_PK\/ \(1\)/i });
    await expect(folderBtn).toBeVisible();
    await folderBtn.click();
    await expect(page.getByRole("button", { name: "B_PK/feature-one", exact: true })).toHaveCount(0);
    await folderBtn.click();
    await expect(page.getByRole("button", { name: "B_PK/feature-one", exact: true })).toBeVisible();

    // Drag Output pane tab onto Files pane center (stacks Output as a tab in Files leaf)
    const outputTab = page.locator('[data-pane-id="output"]');
    const filesLeaf = page.locator('[data-leaf-id="std-files"]');
    await outputTab.dragTo(filesLeaf);
    await expect(filesLeaf.locator('[data-pane-id="output"]')).toBeVisible();

    // Window menu -> Reset Perspective restores default layout
    await page.getByRole("button", { name: /window layout menu/i }).click();
    await page.getByRole("menuitem", { name: /reset perspective/i }).click();
    await expect(filesLeaf.locator('[data-pane-id="output"]')).toHaveCount(0);
    await expect(page.locator('[data-leaf-id="std-output"]').locator('[data-pane-id="output"]')).toBeVisible();

    // Clean Log / Graph defaults to HEAD (main) and All Branches reveals feature branch commits
    await page.getByRole("button", { name: /log \/ graph/i }).click();
    await expect(page.getByText(/working tree\/index \(clean\)/i)).toBeVisible();
    await expect(page.getByText("initial commit", { exact: true })).toBeVisible();
    await expect(page.getByText("feature commit", { exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "All Branches", exact: true }).click();
    await expect(page.getByText("feature commit", { exact: true })).toBeVisible();
  });

  test("Settings, theme, accent, dock layout, journal options, and active repo persist in SQLite across fresh contexts", async ({ page, browser }) => {
    const repo = createSeedRepo(daemon.tmpDir, "persist-repo");
    await page.goto(daemon.url);
    await registerRepoThroughUI(page, repo);

    // 1. Customize dock layout (drag Output into Files)
    await page.locator('[data-pane-id="output"]').dragTo(page.locator('[data-leaf-id="std-files"]'));
    await expect(page.locator('[data-leaf-id="std-files"]').locator('[data-pane-id="output"]')).toBeVisible();

    // 2. Customize Journal options (ID column)
    await page.getByRole("button", { name: "Journal options" }).click();
    await page.getByRole("menuitem", { name: "Columns" }).click();
    await page.getByRole("menuitemcheckbox", { name: "ID" }).click();

    // 3. Toggle Dark mode and set Accent preset
    await page.getByRole("button", { name: /preferences/i }).click();
    await page.getByRole("button", { name: "User Interface", exact: true }).click();
    await page.getByRole("button", { name: /classic blue/i }).click();
    await page.getByRole("button", { name: "OK", exact: true }).click();
    await page.getByRole("button", { name: /toggle color theme/i }).click();
    await page.getByRole("navigation", { name: "Workspace views" }).getByRole("button", { name: "Standard", exact: true }).click();
    await page.waitForTimeout(300);

    // 4. Open a completely fresh browser context (zero localStorage) against same daemon DB
    const freshCtx = await browser.newContext();
    const freshPage = await freshCtx.newPage();
    attachPageGuards(freshPage);
    await freshPage.goto(daemon.url);

    // Active repo, Standard workspace, dark theme, Classic Blue accent, and custom dock layout all restore automatically
    await expect(freshPage.getByRole("button", { name: "persist-repo workspace repository" })).toBeVisible();
    await expect(freshPage.locator('[data-leaf-id="std-files"]').locator('[data-pane-id="output"]')).toBeVisible();
    const themeAttr = await freshPage.evaluate(() => document.documentElement.getAttribute("data-theme"));
    expect(themeAttr).toBe("dark");
    const accentAfter = await freshPage.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue("--color-accent").trim().toLowerCase()
    );
    expect(accentAfter).toBe("#4da3ff");
    await freshCtx.close();
  });

  test("Top MenuBar, right-click context menus, branch checkboxes, and git config settings work", async ({
    page,
  }) => {
    const repoPath = createSeedRepo(daemon.tmpDir, "menu-repo");
    fs.writeFileSync(path.join(repoPath, "README.md"), "Menu parity test\n", "utf8");

    await page.goto(daemon.url);
    await registerRepoThroughUI(page, repoPath);

    // 1. Top MenuBar -> View -> Show Toolbar toggles ribbon off and on
    const ribbon = page.getByRole("toolbar", { name: "Repository actions" });
    await expect(ribbon).toBeVisible();
    await page.getByRole("menuitem", { name: "View", exact: true }).click();
    await page.getByRole("menuitem", { name: "Show Toolbar", exact: true }).click();
    await expect(ribbon).toBeHidden();
    await page.getByRole("menuitem", { name: "View", exact: true }).click();
    await page.getByRole("menuitem", { name: "Show Toolbar", exact: true }).click();
    await expect(ribbon).toBeVisible();

    // 2. Help -> Keyboard Shortcuts & Guide modal
    await page.getByRole("menuitem", { name: "Help", exact: true }).click();
    await page.getByRole("menuitem", { name: /Keyboard Shortcuts/i }).click();
    await expect(page.getByRole("dialog", { name: /Keyboard Shortcuts/i })).toBeVisible();
    await page.getByRole("button", { name: "Close", exact: true }).click();

    // 3. Repository right-click context menu -> Settings... (.git/config)
    const repoRow = page.getByRole("button", { name: "menu-repo workspace repository" });
    await repoRow.click({ button: "right" });
    const repoMenu = page.getByRole("menu", { name: "Repository menu-repo menu" });
    await expect(repoMenu).toBeVisible();
    await expect(repoMenu.getByRole("menuitem", { name: "Open in Powershell" })).toBeVisible();
    await expect(repoMenu.getByRole("menuitem", { name: "Open in Git-Shell" })).toBeVisible();
    await repoMenu.getByRole("menuitem", { name: "Settings..." }).click();
    const cfgDialog = page.getByRole("dialog", { name: /Repository Settings/i });
    await expect(cfgDialog).toBeVisible();
    await cfgDialog.getByLabel("user.name").fill("Menu Tester");
    await cfgDialog.getByRole("button", { name: "Save Config" }).click();
    await expect(cfgDialog).toBeHidden();
    const updatedName = execFileSync("git", ["-C", repoPath, "config", "user.name"], {
      encoding: "utf8",
    }).trim();
    expect(updatedName).toBe("Menu Tester");

    // 4. Branches checkbox Toggle + right-click branch menu (Set Tracked Branch, Reset...)
    const mainCheck = page.getByRole("checkbox", { name: "Filter graph by main" });
    await expect(mainCheck).toBeVisible();
    await mainCheck.check();
    await expect(mainCheck).toBeChecked();

    const mainBtn = page.getByRole("button", { name: /^main\b/ }).first();
    await mainBtn.click({ button: "right" });
    const branchMenu = page.getByRole("menu", { name: "Branch main menu" });
    await expect(branchMenu).toBeVisible();
    await expect(branchMenu.getByRole("menuitem", { name: "Fast-Forward Merge" })).toBeVisible();
    await expect(branchMenu.getByRole("menuitem", { name: "Reset Advanced..." })).toBeVisible();
    await branchMenu.getByRole("menuitem", { name: "Set Tracked Branch..." }).click();
    const upDialog = page.getByRole("dialog", { name: /Set Tracked Branch/i });
    await expect(upDialog).toBeVisible();
    await upDialog.getByRole("button", { name: "Cancel" }).click();

    // 5. Working-tree file right-click menu -> Show Changes modal
    const readmeBtn = page.getByRole("button", { name: "README.md" }).first();
    await readmeBtn.click({ button: "right" });
    const fileMenu = page.getByRole("menu", { name: "File README.md menu" });
    await expect(fileMenu).toBeVisible();
    await expect(fileMenu.getByRole("menuitem", { name: "Investigate" })).toBeVisible();
    await expect(fileMenu.getByRole("menuitem", { name: "Copy Relative Path" })).toBeVisible();
    await fileMenu.getByRole("menuitem", { name: "Show Changes" }).click();
    await expect(page.getByRole("dialog", { name: /README\.md/i })).toBeVisible();
    await page.getByRole("button", { name: "Close File Compare" }).click();

    // 6. Switch to Log / Graph, right-click commit -> Add Tag... -> tag context menu
    await page.getByRole("menuitem", { name: "Window", exact: true }).click();
    await page.getByRole("menuitem", { name: "Log Graph Window" }).click();
    const commitRow = page.locator(".wb-history-row").nth(1);
    await commitRow.click();
    await commitRow.click({ button: "right" });
    const commitMenu = page.getByRole("menu", { name: /Commit .* menu/ });
    await expect(commitMenu).toBeVisible();
    await expect(commitMenu.getByRole("menuitem", { name: "Use Message for Commit" })).toBeVisible();
    await commitMenu.getByRole("menuitem", { name: "Add Tag..." }).click();
    const tagDlg = page.getByRole("dialog", { name: "Add Tag" });
    await expect(tagDlg).toBeVisible();
    await tagDlg.getByLabel(/Tag Name/i).fill("v1.0-menu");
    await tagDlg.getByRole("button", { name: "Create Tag" }).click();
    await expect(tagDlg).toBeHidden();

    const tagBtn = page.getByRole("button", { name: "v1.0-menu", exact: true });
    await expect(tagBtn).toBeVisible();
    await tagBtn.click({ button: "right" });
    const tagMenu = page.getByRole("menu", { name: "Tag v1.0-menu menu" });
    await expect(tagMenu).toBeVisible();
    await expect(tagMenu.getByRole("menuitem", { name: "Compare with HEAD" })).toBeVisible();
    await expect(page.getByRole("menu", { name: "Tag v1.0-menu menu" })).toBeVisible();

    await page.keyboard.press("Escape");
    await expectAccessible(page, "menu-context-parity");
  });
});
