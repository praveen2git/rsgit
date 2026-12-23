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

test.describe("F14 UI layout bounds, header clipping, dropdown sizing, and Standard workflow", () => {
  let daemon: DaemonHandle;

  test.beforeEach(async ({ page }) => {
    attachPageGuards(page);
    daemon = await startDaemon();
  });

  test.afterEach(async ({ page }) => {
    await page.close();
    daemon.stop();
  });

  test("Header, ribbon, and statusbar fit without clipping Discover or buttons across desktop widths", async ({ page }) => {
    const repo1 = createSeedRepo(daemon.tmpDir, "revamp-workspace");
    const repo2 = createSeedRepo(daemon.tmpDir, "cib-qa-portal");
    const repo3 = createSeedRepo(daemon.tmpDir, "notice-management");
    await page.goto(daemon.url);
    await registerRepoThroughUI(page, repo1);
    await page.getByRole("button", { name: "Repositories", exact: true }).click();
    await registerRepoThroughUI(page, repo2);
    await page.getByRole("button", { name: "Repositories", exact: true }).click();
    await registerRepoThroughUI(page, repo3);
    await expect(page.getByRole("button", { name: "Discover", exact: true })).toBeVisible();

    for (const vp of [
      { width: 1380, height: 860 },
      { width: 1280, height: 720 },
      { width: 1140, height: 720 },
      { width: 1024, height: 700 },
    ]) {
      await page.setViewportSize(vp);
      await page.waitForTimeout(100);

      const layoutReport = await page.evaluate((vw) => {
        const checkVisibleButtons = (selector: string) => {
          const container = document.querySelector(selector);
          if (!container) return { missing: true, clipped: [] as string[], overflow: 0 };
          const btns = Array.from(container.querySelectorAll("button"));
          const clipped: string[] = [];
          for (const b of btns) {
            const r = b.getBoundingClientRect();
            if (r.width === 0 || r.height === 0) continue;
            if (r.right > vw + 1 || r.left < -1) {
              clipped.push(`${b.getAttribute("aria-label") || b.textContent?.trim()} (right=${Math.round(r.right)}, vw=${vw})`);
            }
          }
          return {
            missing: false,
            clipped,
            overflow: Math.max(0, Math.round(container.scrollWidth - container.clientWidth)),
          };
        };

        return {
          docOverflow: Math.max(0, Math.round(document.documentElement.scrollWidth - document.documentElement.clientWidth)),
          menubar: checkVisibleButtons(".wb-menubar"),
          topbarRow: checkVisibleButtons(".wb-topbar-row"),
          ribbon: checkVisibleButtons(".wb-ribbon"),
          statusbarOverflow: (() => {
            const sb = document.querySelector(".wb-statusbar");
            return sb ? Math.max(0, Math.round(sb.scrollWidth - sb.clientWidth)) : -1;
          })(),
        };
      }, vp.width);

      expect(layoutReport.docOverflow, `Document overflow at ${vp.width}x${vp.height}`).toBeLessThanOrEqual(1);
      expect(layoutReport.menubar.clipped, `Menubar clipped at ${vp.width}x${vp.height}`).toEqual([]);
      expect(layoutReport.menubar.overflow, `Menubar overflow at ${vp.width}x${vp.height}`).toBeLessThanOrEqual(1);
      expect(layoutReport.topbarRow.clipped, `Topbar clipped at ${vp.width}x${vp.height}`).toEqual([]);
      expect(layoutReport.ribbon.clipped, `Ribbon clipped at ${vp.width}x${vp.height}`).toEqual([]);
      expect(layoutReport.ribbon.overflow, `Ribbon overflow at ${vp.width}x${vp.height}`).toBeLessThanOrEqual(1);
      expect(layoutReport.statusbarOverflow, `Statusbar overflow at ${vp.width}x${vp.height}`).toBeLessThanOrEqual(1);
    }
  });

  test("Seven open repositories never hide toolbar buttons or the active tab", async ({ page }) => {
    test.setTimeout(60_000);
    await page.goto(daemon.url);
    const names = ["CIB-EVAS", "CIB-QA", "ai-agent", "revamp", "revamp-ai", "cinboxv2live", "cinboxv2stage"];
    for (const name of names) {
      const repo = createSeedRepo(daemon.tmpDir, name);
      await page.getByRole("button", { name: "Repositories", exact: true }).click();
      await registerRepoThroughUI(page, repo);
    }
    const tabs = page.getByRole("navigation", { name: "Open repositories" });
    for (const width of [1920, 1536, 1366, 1254, 1024, 390]) {
      await page.setViewportSize({ width, height: 700 });
      for (const active of [names[0], names[6]]) {
        await tabs.getByRole("button", { name: active, exact: true }).click();
        const bad = await page.evaluate(() => {
          const outside = (el: Element, box: DOMRect) => {
            const r = el.getBoundingClientRect();
            return r.left < box.left - 1 || r.right > box.right + 1;
          };
          const bar = document.querySelector(".wb-tabbar")!;
          const ribbon = document.querySelector(".wb-ribbon")!;
          const view = document.documentElement.getBoundingClientRect();
          const hidden = [...ribbon.querySelectorAll("button")]
            .filter((b) => outside(b, ribbon.getBoundingClientRect()) || outside(b, view))
            .map((b) => b.getAttribute("aria-label"));
          if (outside(bar.querySelector(".wb-tab.active")!, bar.getBoundingClientRect())) hidden.push("active tab");
          if (bar.scrollHeight > bar.clientHeight) hidden.push("vertical scroll");
          return hidden;
        });
        expect(bad, `${active} at ${width}px`).toEqual([]);
      }
    }
  });

  test("Recent messages dropdown truncates long commit messages so popup stays compact", async ({ page }) => {
    const repo = createSeedRepo(daemon.tmpDir, "recent-msg-repo");
    const longMsg =
      "FEAT: Compact density setting in Profile > Appearance, and Ask AI agents sit under the chats Compact gives smaller text and tighter rows, menus, fields and cards so more fits on screen; the agents stay in view while the chat list scrolls.";
    fs.writeFileSync(path.join(repo, "app.txt"), "changed\n");
    execFileSync("git", ["-C", repo, "add", "app.txt"]);
    execFileSync("git", ["-C", repo, "commit", "-m", longMsg]);

    await page.goto(daemon.url);
    await registerRepoThroughUI(page, repo);

    const select = page.getByLabel("Select recent commit message");
    await expect(select).toBeVisible();
    const options = await select.locator("option").evaluateAll((els) =>
      els.map((el) => ({
        text: el.textContent ?? "",
        value: (el as HTMLOptionElement).value,
      }))
    );

    const longOption = options.find((o) => o.value.startsWith("FEAT: Compact density"));
    expect(longOption).toBeTruthy();
    expect(longOption!.text.length).toBeLessThanOrEqual(60);
    expect(longOption!.text).not.toContain("\n");

    await select.selectOption(longOption!.value);
    await expect(page.getByLabel("Commit summary")).toHaveValue(longOption!.value);
  });

  test("Branches hide inline action icons, expose right-click menu, and Journal commit click stays in Standard", async ({ page }) => {
    const repo = createSeedRepo(daemon.tmpDir, "std-ux-repo");
    const wtDir = path.join(daemon.tmpDir, "wt-banach");
    fs.writeFileSync(path.join(repo, "app.txt"), "line1\nline2\nline3\nsecond commit line\n");
    execFileSync("git", ["-C", repo, "add", "app.txt"]);
    execFileSync("git", ["-C", repo, "commit", "-m", "Second commit for Standard inspect"]);
    execFileSync("git", ["-C", repo, "branch", "B_PK/audit-history-id-migration"]);
    execFileSync("git", ["-C", repo, "worktree", "add", "-b", "B_PK/affectionate-banach-81c7c0", wtDir]);

    await page.goto(daemon.url);
    await registerRepoThroughUI(page, repo);

    // No inline Rename/Delete/Merge/Rebase buttons cluttering branch rows
    await expect(page.locator('button[aria-label^="Rename branch "]')).toHaveCount(0);
    await expect(page.locator('button[aria-label^="Delete branch "]')).toHaveCount(0);

    // Clicking worktree branch shows bounded info toast with visible dismiss button (no fatal git error)
    const wtBranchBtn = page.locator('button[aria-label*="affectionate-banach-81c7c0"]').first();
    await wtBranchBtn.click();
    const dismissBtn = page.locator('.wb-toast button[aria-label="Dismiss notification"]').first();
    await expect(dismissBtn).toBeVisible();
    const dismissBox = await dismissBtn.boundingBox();
    expect(dismissBox).toBeTruthy();
    expect(dismissBox!.x + dismissBox!.width).toBeLessThanOrEqual(1440);
    await dismissBtn.click();

    // Right-click exposes Open Worktree / Rename / Merge / Rebase / Delete
    await wtBranchBtn.click({ button: "right" });
    const menu = page.getByRole("menu");
    await expect(menu.getByRole("menuitem", { name: "Open Worktree" })).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: /^Rename\.\.\./ })).toBeVisible();
    await expect(menu.getByRole("menuitem", { name: /^Delete\.\.\./ })).toBeVisible();
    await page.keyboard.press("Escape");

    // Clicking a commit in Standard Journal stays in Standard and displays commit files & diff
    await page.locator('[aria-label="Journal commits"] button.wb-history-row').first().click();
    await expect(page.getByRole("button", { name: "Standard", exact: true })).toHaveClass(/wb-btn-primary/);
    const commitFiles = page.getByLabel("Commit changed files list");
    await expect(commitFiles).toContainText("app.txt");
    await commitFiles.getByRole("button", { name: "app.txt" }).click();
    await expect(page.getByLabel("Changes diff content")).toContainText("second commit line");
  });

  test("Double-clicking a Journal commit opens a Log window on it and leaves the main window alone", async ({ page }) => {
    const repo = createSeedRepo(daemon.tmpDir, "log-window");
    for (let i = 1; i <= 60; i++) {
      execFileSync("git", ["-C", repo, "commit", "--allow-empty", "-m", `filler ${i}`]);
    }
    await page.goto(daemon.url);
    await registerRepoThroughUI(page, repo);
    const row = page.locator('[aria-label="Journal commits"] button.wb-history-row', { hasText: "initial commit" });
    const popupPromise = page.waitForEvent("popup");
    await row.dblclick();
    const log = await popupPromise;
    attachPageGuards(log);

    const selected = log.locator("[data-commit-row]", { hasText: "initial commit" });
    await expect(selected).toBeInViewport();
    await expect(log.getByText(/changed files \(1\)/i)).toBeVisible();
    expect(log.url()).not.toContain("token=");
    await expect(page.getByRole("button", { name: "Standard", exact: true })).toHaveClass(/wb-btn-primary/);

    // The Log window must not overwrite the saved screen of the main window.
    await page.waitForTimeout(400);
    const saved = await page.request.get(`${daemon.baseUrl}/api/local/settings`, {
      headers: { Authorization: `Bearer ${daemon.token}` },
    });
    expect((await saved.json()).settings["hl.activeScreen"]).toBe("S04");
    await log.close();
  });

  test("Text on selected rows is readable in the dark theme with every accent", async ({ page }) => {
    test.setTimeout(120_000);
    const repo = createSeedRepo(daemon.tmpDir, "dark-rows");
    fs.writeFileSync(path.join(repo, "app.txt"), "line1\nline2 changed\nline3\n");
    execFileSync("git", ["-C", repo, "commit", "-am", "second commit"]);
    fs.writeFileSync(path.join(repo, "app.txt"), "dirty\n");
    await page.goto(daemon.url);
    await registerRepoThroughUI(page, repo);
    await page.getByRole("button", { name: /toggle color theme/i }).click();
    await page.waitForTimeout(400);

    for (const [preset, custom] of [["rust"], ["classic"], ["forest"], ["violet"], ["slate"], ["custom", "#ffffff"], ["custom", "#ff5500"]]) {
      const label = custom ?? preset;
      const saved = await page.request.put(`${daemon.baseUrl}/api/local/settings`, {
        headers: { Authorization: `Bearer ${daemon.token}` },
        data: { entries: { "hl.accentPreset": preset, "hl.accentCustom": custom ?? "#0b5cad" } },
      });
      expect(saved.ok()).toBe(true);
      await page.goto("about:blank");
      await page.goto(daemon.url);
      await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
      await page.getByRole("button", { name: "Standard", exact: true }).click();
      await page.getByRole("button", { name: "app.txt", exact: true }).first().click();
      await expect(page.getByLabel("Changes diff content")).toContainText("dirty");
      await expectAccessible(page, `Standard dark ${label}`);
      await page.getByRole("button", { name: "Log / Graph", exact: true }).click();
      await page.getByText("second commit", { exact: true }).first().click();
      await expect(page.getByText(/changed files \(1\)/i)).toBeVisible();
      await expect(page.getByLabel("Commit diff viewer")).toContainText("line2 changed");
      await expectAccessible(page, `Log dark ${label}`);
    }
  });

  test("Log side-by-side diff keeps long lines in their own pane, and File Compare fills the window", async ({ page }) => {
    const repo = createSeedRepo(daemon.tmpDir, "long-lines");
    const long = (tag: string) => `${tag} ${"x".repeat(400)} end`;
    fs.writeFileSync(path.join(repo, "app.txt"), `${long("context")}\nold\n`);
    execFileSync("git", ["-C", repo, "commit", "-am", `subject ${"z".repeat(400)}`]);
    fs.writeFileSync(path.join(repo, "app.txt"), `${long("context")}\n${long("new")}${"y".repeat(100)}\nextra\n`);
    execFileSync("git", ["-C", repo, "commit", "-am", "long lines"]);

    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.goto(daemon.url);
    await registerRepoThroughUI(page, repo);
    await page.getByRole("button", { name: /log \/ graph/i }).click();
    await page.getByText("long lines", { exact: true }).first().click();
    // The whole "Current Branch (HEAD)" label fits beside the 16px arrow.
    const spare = await page.getByLabel("Filter commits by branch").evaluate((el: HTMLSelectElement) => {
      const cs = getComputedStyle(el);
      const ctx = document.createElement("canvas").getContext("2d")!;
      ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
      const text = ctx.measureText(el.selectedOptions[0].text).width;
      return el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 16 - text;
    });
    expect(spare).toBeGreaterThanOrEqual(-1);
    const fileRow = page.getByLabel("Changed files list").getByRole("button", { name: /app\.txt/ });
    if (!(await fileRow.isVisible())) await page.getByText(/changed files \(1\)/i).click();
    await fileRow.click();
    // Tooltips: explicit with shortcut, cut-off text, and icon-only controls.
    await expect(page.getByRole("button", { name: "Previous commit diff hunk" })).toHaveAttribute("title", /Shift\+F6/);
    const cut = page.locator("[data-commit-row] span", { hasText: /^subject z+$/ }).last();
    await cut.hover();
    await expect(page.locator('[data-commit-row] [title^="subject zzz"]').first()).toBeAttached();
    // Log starts with Word-Wrap on.
    await page.getByRole("button", { name: "Word-Wrap" }).click();

    const left = page.locator('[data-diff-side="left"]');
    const right = page.locator('[data-diff-side="right"]');
    await expect(left).toBeVisible();
    const lb = (await left.boundingBox())!;
    const rb = (await right.boundingBox())!;
    expect(lb.x + lb.width).toBeLessThanOrEqual(rb.x + 1);
    const pane = (el: Element) => ({
      overflowX: getComputedStyle(el).overflowX,
      max: el.scrollWidth - el.clientWidth,
      at: el.scrollLeft,
      tops: Array.from(el.querySelectorAll(".wb-diff-line")).map((r) => Math.round(r.getBoundingClientRect().top)),
      rowsFull: Array.from(el.querySelectorAll(".wb-diff-line")).every((r) => r.scrollWidth <= r.clientWidth + 1),
    });
    const l = await left.evaluate(pane);
    const r = await right.evaluate(pane);
    expect(l.overflowX).toBe("auto");
    expect(l.max).toBeGreaterThan(0);
    expect(l.tops).toEqual(r.tops);
    expect(l.rowsFull && r.rowsFull).toBe(true);

    // Right is longer: left follows to its own end and must not pull right back.
    await right.evaluate((el) => { el.scrollLeft = el.scrollWidth; });
    await expect.poll(async () => (await left.evaluate(pane)).at).toBeGreaterThanOrEqual(l.max - 1);
    await page.waitForTimeout(100);
    expect((await right.evaluate(pane)).at).toBeGreaterThanOrEqual(r.max - 1);
    await left.evaluate((el) => { el.scrollLeft = 50; });
    await expect.poll(async () => (await right.evaluate(pane)).at).toBe(50);

    if (!(await fileRow.isVisible())) await page.getByText(/changed files \(1\)/i).click();
    await fileRow.dblclick();
    const dialog = page.getByRole("dialog", { name: /File Compare/ });
    await expect(dialog).toBeVisible();
    const close = dialog.getByRole("button", { name: "Close File Compare" });
    await close.hover();
    await expect(close).toHaveAttribute("title", "Close File Compare");
    const box = (await dialog.locator("> div").boundingBox())!;
    expect(box.width).toBeGreaterThan(1880);
    expect(box.height).toBeGreaterThan(1040);
    await close.click();

    // Index Editor fills the window too.
    fs.appendFileSync(path.join(repo, "app.txt"), "dirty\n");
    await page.getByRole("button", { name: "Standard", exact: true }).click();
    await page.getByRole("button", { name: "app.txt", exact: true }).first().click();
    await page.getByRole("button", { name: "Index Editor", exact: true }).click();
    const editor = page.getByRole("dialog", { name: /index editor/i });
    await expect(editor).toBeVisible();
    const editorBox = (await editor.locator("> div").boundingBox())!;
    expect(editorBox.width).toBeGreaterThan(1860);
    expect(editorBox.height).toBeGreaterThan(1020);
  });
});
