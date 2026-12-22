import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {
  attachPageGuards,
  createSeedRepo,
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
});
