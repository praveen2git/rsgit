import { test, expect } from "@playwright/test";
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

test.describe("F11 2-pane Preferences modal, Vault, Editor tokens, and Smart Filter", () => {
  let daemon: DaemonHandle;

  test.beforeEach(async ({ page }) => {
    attachPageGuards(page);
    daemon = await startDaemon();
  });

  test.afterEach(async ({ page }) => {
    await page.close();
    daemon.stop();
  });

  test("Searchable Preferences modal, Cancel revert, Line guides, Smart Upper Case, Vault, and Dark A11y", async ({
    page,
  }) => {
    const repo = createSeedRepo(daemon.tmpDir, "prefs-suite-repo");
    fs.writeFileSync(path.join(repo, "FooBar.txt"), "hello\n");
    fs.writeFileSync(path.join(repo, "other.txt"), "world\n");

    await page.goto(daemon.url);
    await registerRepoThroughUI(page, repo);

    // 1. Open Preferences centered modal and test Search + Cancel revert
    await page.getByRole("button", { name: /preferences/i }).click();
    const dlg = page.getByRole("dialog", { name: /preferences & settings/i });
    await expect(dlg).toBeVisible();
    await expectAccessible(page, "S14-modal-light");

    await dlg.getByLabel("Search preferences").fill("low-level");
    await expect(dlg.getByRole("heading", { name: "Low-level Properties" })).toBeVisible();
    await dlg.getByPlaceholder(/type to search low-level properties/i).fill("wordWrap");
    await expect(dlg.getByText(/changes\.wordWrap\.lineCountLimit/i)).toBeVisible();

    // Preview dark theme + forest accent then Cancel -> must revert back to light + classic
    await dlg.getByLabel("Search preferences").fill("");
    await dlg.getByRole("button", { name: "User Interface", exact: true }).click();
    await dlg.locator("#pref-theme").selectOption("dark");
    await dlg.getByRole("button", { name: /forest/i }).click();
    await expectAccessible(page, "S14-modal-dark");
    await dlg.getByRole("button", { name: "Cancel", exact: true }).click();

    await expect(dlg).toHaveCount(0);
    const revertedTheme = await page.evaluate(() => document.documentElement.getAttribute("data-theme"));
    expect(revertedTheme).toBe("light");

    // 2. Re-open, configure Commands (line guides) + User Interface (Smart upper case) + Built-in Text Editors + Vault
    await page.getByRole("button", { name: /preferences/i }).click();
    await dlg.getByRole("button", { name: "Commands", exact: true }).click();
    await dlg.getByLabel(/show line length guides/i).check();

    await dlg.getByRole("button", { name: "User Interface", exact: true }).click();
    await dlg.getByLabel(/smart upper case/i).check();

    await dlg.getByRole("button", { name: "Built-in Text Editors", exact: true }).click();
    await dlg.getByLabel("Size").fill("14");

    await dlg.getByRole("button", { name: "Authentication", exact: true }).click();
    await dlg.getByRole("button", { name: /add\.\.\./i }).click();
    await dlg.getByLabel("Host / Target").fill("https://git.internal.test");
    await dlg.getByLabel("Username").fill("alice");
    await dlg.getByLabel("Secret").fill("s3cr3t-tok");
    await dlg.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dlg.getByText("https://git.internal.test")).toBeVisible();
    await dlg.getByText("https://git.internal.test").click();
    await dlg.getByRole("button", { name: /show password/i }).click();
    await expect(dlg.getByText("s3cr3t-tok")).toBeVisible();
    await dlg.getByRole("button", { name: "Remove", exact: true }).click();
    await expect(dlg.getByText("https://git.internal.test")).toHaveCount(0);

    await dlg.getByRole("button", { name: "OK", exact: true }).click();
    await expect(dlg).toHaveCount(0);

    // 3. Verify live Workspace UI behaviors: 50/72 line guide counter, editor CSS size, and Smart Upper Case filter
    await expect(page.getByText(/Subject: 0\/50/i)).toBeVisible();
    const edSize = await page.evaluate(() =>
      getComputedStyle(document.documentElement).getPropertyValue("--editor-font-size").trim()
    );
    expect(edSize).toBe("14px");

    await page.getByLabel("Filter changed files").fill("FoB");
    await expect(page.getByRole("button", { name: "FooBar.txt" })).toBeVisible();
    await expect(page.getByRole("button", { name: "other.txt" })).toHaveCount(0);
  });
});
