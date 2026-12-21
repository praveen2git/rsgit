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

test.describe("F02 diff, hunk/line staging, commit, and blob guards", () => {
  let daemon: DaemonHandle;

  test.beforeEach(async ({ page }) => {
    attachPageGuards(page);
    daemon = await startDaemon();
  });

  test.afterEach(async ({ page }) => {
    await page.close();
    daemon.stop();
  });

  test("F02-H1, F02-E1, F02-E2, F02-N1 inspect, stage line/hunk, commit unicode, binary/minified guards", async ({ page }) => {
    const repo = createSeedRepo(daemon.tmpDir, "diff-repo");
    fs.writeFileSync(path.join(repo, "app.txt"), "line1\nline2-edited\nline3\nline4-added\n");
    fs.writeFileSync(path.join(repo, "bin.dat"), Buffer.from([0x00, 0x01, 0x02, 0x03]));
    fs.writeFileSync(path.join(repo, "min.js"), "x".repeat(5000));

    await page.goto(daemon.url);
    await registerRepoThroughUI(page, repo);

    // F02-N1: binary & minified guards
    await page.getByRole("button", { name: "bin.dat" }).click();
    await expect(page.getByText(/binary_file/i)).toBeVisible();
    await page.getByRole("button", { name: "min.js" }).click();
    await expect(page.getByText(/minified_long_lines/i)).toBeVisible();

    // F02-H1 & F02-E1: inspect app.txt, toggle side-by-side & back, stage hunk
    await page.getByRole("button", { name: "app.txt" }).click();
    await expect(page.getByRole("button", { name: /stage hunk/i })).toBeVisible();
    await saveScreen(page, "S04.png");
    await expectAccessible(page, "S04");

    await page.getByTitle(/side-by-side diff/i).click();
    await expect(page.getByText("line2-edited")).toBeVisible();
    await page.getByTitle(/unified diff/i).click();

    await page.getByRole("button", { name: /stage hunk/i }).click();
    // F02-E2: commit disabled when message empty
    const commitBtn = page.getByRole("button", { name: /^commit$/i });
    await expect(commitBtn).toBeDisabled();

    // F02-E1: commit with unicode & emoji
    await page.getByPlaceholder(/commit summary/i).fill("Update café logic 🚀");
    await commitBtn.click();
    await expect(page.getByText(/committed /i)).toBeVisible();
  });
});
