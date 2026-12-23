import { test, expect, type Page } from "@playwright/test";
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

const git = (dir: string, ...args: string[]) =>
  execFileSync("git", ["-C", dir, ...args], { encoding: "utf8" }).trim();

async function openMenu(page: Page, menu: string, item: string | RegExp) {
  await page.getByRole("menuitem", { name: menu, exact: true }).click();
  await page.getByRole("menuitem", { name: item, exact: typeof item === "string" }).click();
}

async function answer(page: Page, title: string, button: string) {
  const dlg = page.getByRole("dialog", { name: title });
  await expect(dlg).toBeVisible({ timeout: 15_000 });
  await dlg.getByRole("button", { name: button, exact: true }).click();
  await expect(dlg).toBeHidden();
}

test.describe("F15 destructive actions ask first, sync follows the upstream", () => {
  let daemon: DaemonHandle;

  test.beforeEach(async ({ page }) => {
    attachPageGuards(page);
    daemon = await startDaemon();
  });

  test.afterEach(async ({ page }) => {
    await page.close();
    daemon.stop();
  });

  test("Discard, Delete, Clean and Drop Stash keep the data until confirmed", async ({ page }) => {
    test.setTimeout(60_000);
    const repo = createSeedRepo(daemon.tmpDir, "safety-repo");
    const app = path.join(repo, "app.txt");
    const note = path.join(repo, "note.txt");
    fs.writeFileSync(app, "stashed\n");
    git(repo, "stash", "push", "-m", "keep me");
    fs.writeFileSync(app, "edited\n");
    fs.writeFileSync(note, "untracked\n");

    await page.goto(daemon.url);
    await registerRepoThroughUI(page, repo);
    const discard = page
      .getByRole("toolbar", { name: "Repository actions" })
      .getByRole("button", { name: "Discard", exact: true });

    await page.getByRole("button", { name: "note.txt" }).first().click();
    await discard.click();
    await expect(page.getByText(/note\.txt is not in Git/)).toBeVisible();
    await expectAccessible(page, "confirm-dialog");
    await answer(page, "Discard Changes", "Cancel");
    expect(fs.existsSync(note)).toBe(true);

    await page.getByRole("button", { name: "app.txt" }).first().click();
    await openMenu(page, "Local", "Discard...");
    await answer(page, "Discard Changes", "Cancel");
    expect(fs.readFileSync(app, "utf8")).toBe("edited\n");
    await openMenu(page, "Local", "Delete...");
    await answer(page, "Delete File", "Cancel");
    expect(fs.existsSync(app)).toBe(true);
    await discard.click();
    await answer(page, "Discard Changes", "Discard");
    // git removes the file before it writes the old version back.
    await expect.poll(() => fs.existsSync(app) && fs.readFileSync(app, "utf8")).toContain("line1");

    await openMenu(page, "Local", "Clean Working Tree...");
    await answer(page, "Clean Working Tree", "Cancel");
    expect(fs.existsSync(note)).toBe(true);
    await openMenu(page, "Local", "Clean Working Tree...");
    await answer(page, "Clean Working Tree", "Delete Files");
    await expect.poll(() => fs.existsSync(note)).toBe(false);

    await page.getByRole("button", { name: /^stashes$/i }).first().click();
    await expect(page.getByText("stashed", { exact: true }).first()).toBeVisible();
    await page.getByRole("button", { name: /^drop stash/i }).click();
    await answer(page, "Drop Stash", "Cancel");
    expect(git(repo, "stash", "list")).toContain("keep me");
    await page.getByRole("button", { name: /^drop stash/i }).click();
    await answer(page, "Drop Stash", "Drop Stash");
    // Look at the ref file: running git while the app drops the stash can fail.
    await expect.poll(() => fs.existsSync(path.join(repo, ".git", "refs", "stash"))).toBe(false);
  });

  test("Abort, tag Delete and remote Delete change nothing until confirmed", async ({ page }) => {
    test.setTimeout(60_000);
    const repo = createSeedRepo(daemon.tmpDir, "abort-repo");
    const app = path.join(repo, "app.txt");
    git(repo, "tag", "v1");
    git(repo, "tag", "v2");
    git(repo, "remote", "add", "origin", repo);
    git(repo, "fetch", "origin");
    git(repo, "checkout", "-b", "theirs");
    fs.writeFileSync(app, "theirs\n");
    git(repo, "commit", "-am", "theirs");
    git(repo, "checkout", "main");
    fs.writeFileSync(app, "ours\n");
    git(repo, "commit", "-am", "ours");
    expect(() => git(repo, "merge", "theirs")).toThrow();
    fs.writeFileSync(app, "my conflict fix\n");

    await page.goto(daemon.url);
    await registerRepoThroughUI(page, repo);
    await openMenu(page, "Branch", "Abort");
    await answer(page, "Abort merge", "Cancel");
    await page.getByRole("button", { name: "Resolve Conflicts" }).click();
    await page.getByRole("button", { name: "Abort merge", exact: true }).click();
    await answer(page, "Abort merge", "Cancel");
    await page.getByRole("button", { name: "Abort", exact: true }).click();
    await answer(page, "Abort merge", "Cancel");
    expect(fs.readFileSync(app, "utf8")).toBe("my conflict fix\n");
    await page.getByRole("button", { name: "Abort merge", exact: true }).click();
    await answer(page, "Abort merge", "Abort merge");
    await expect.poll(() => fs.readFileSync(app, "utf8").trim()).toBe("ours");

    await page.getByRole("button", { name: "Standard", exact: true }).first().click();
    const deleteV1 = page.getByRole("button", { name: "Delete tag v1", exact: true });
    await deleteV1.click();
    await answer(page, "Delete Tag", "Cancel");
    expect(git(repo, "tag")).toContain("v1");
    await deleteV1.click();
    await answer(page, "Delete Tag", "Delete Tag");
    await expect.poll(() => git(repo, "tag")).toBe("v2");
    const menuDelete = async (target: string) => {
      await page.getByRole("button", { name: target, exact: true }).click({ button: "right" });
      await page.getByRole("menuitem", { name: "Delete...", exact: true }).click();
    };
    await menuDelete("v2");
    await answer(page, "Delete Tag", "Cancel");
    expect(git(repo, "tag")).toBe("v2");
    await menuDelete("v2");
    await answer(page, "Delete Tag", "Delete Tag");
    await expect.poll(() => git(repo, "tag")).toBe("");

    const menuDeleteRemote = async () => {
      await page.getByRole("button", { name: /^origin \(\d+\)/ }).click({ button: "right" });
      await page.getByRole("menuitem", { name: "Delete...", exact: true }).click();
    };
    await menuDeleteRemote();
    await answer(page, "Delete Remote", "Cancel");
    expect(git(repo, "remote")).toBe("origin");
    await menuDeleteRemote();
    await answer(page, "Delete Remote", "Delete Remote");
    await expect.poll(() => git(repo, "remote")).toBe("");
  });

  test("Commit-all mode commits only what is staged when the shown status is out of date", async ({ page }) => {
    test.setTimeout(60_000);
    const repo = createSeedRepo(daemon.tmpDir, "stale-repo");
    fs.writeFileSync(path.join(repo, "app.txt"), "staged on purpose\n");
    fs.writeFileSync(path.join(repo, "private.txt"), "not for this commit\n");

    await page.goto(daemon.url);
    await registerRepoThroughUI(page, repo);
    await page.getByRole("button", { name: /preferences/i }).click();
    const prefs = page.getByRole("dialog", { name: /preferences & settings/i });
    await prefs.getByRole("button", { name: "Log and Working Tree window", exact: true }).click();
    await prefs.getByLabel(/commit all, including untracked files/i).check();
    await prefs.getByRole("button", { name: "OK", exact: true }).click();
    await expect(page.getByLabel("Stage app.txt")).not.toBeChecked();
    await page.getByPlaceholder(/commit summary/i).fill("only app");

    // Hold every status answer, so the app still shows 0 staged after git add.
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route("**/api/local/repos/*/status", async (route) => {
      await held;
      await route.continue();
    });
    git(repo, "add", "app.txt");
    await page.getByRole("button", { name: /^commit$/i }).click();
    release();
    await expect.poll(() => git(repo, "log", "-1", "--format=%s"), { timeout: 15_000 }).toBe("only app");
    expect(git(repo, "show", "--name-only", "--format=", "HEAD")).toBe("app.txt");
  });

  test("Commit right after Unstage All waits for it, and an old status never undoes a newer one", async ({ page }) => {
    test.setTimeout(60_000);
    const repo = createSeedRepo(daemon.tmpDir, "race-repo");
    fs.writeFileSync(path.join(repo, "app.txt"), "changed\n");
    git(repo, "add", "app.txt");

    await page.goto(daemon.url);
    await registerRepoThroughUI(page, repo);
    await page.getByRole("button", { name: /preferences/i }).click();
    const prefs = page.getByRole("dialog", { name: /preferences & settings/i });
    await prefs.getByRole("button", { name: "Log and Working Tree window", exact: true }).click();
    await prefs.getByLabel(/commit all, including untracked files/i).check();
    await prefs.getByRole("button", { name: "OK", exact: true }).click();
    const box = page.getByLabel("Stage app.txt");
    await expect(box).toBeChecked();
    await page.getByPlaceholder(/commit summary/i).fill("after unstage");

    // A slow Unstage All: the commit must still see its result.
    const writes: string[] = [];
    await page.route("**/api/local/repos/*/{stage,commit}", async (route) => {
      writes.push(route.request().postDataJSON().action ?? "commit");
      if (writes.length === 1) await new Promise((r) => setTimeout(r, 1500));
      await route.continue();
    });
    await page.getByRole("button", { name: "Unstage All", exact: true }).click();
    await page.getByRole("button", { name: /^commit$/i }).click();
    await expect.poll(() => git(repo, "log", "-1", "--format=%s"), { timeout: 15_000 }).toBe("after unstage");
    expect(writes).toEqual(["unstage_all", "stage_all", "commit"]);

    // A status read before staging arrives after it: the box must stay checked.
    fs.writeFileSync(path.join(repo, "app.txt"), "changed again\n");
    await expect(box).not.toBeChecked({ timeout: 15_000 });
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    let oldRead = () => {};
    const read = new Promise<void>((resolve) => (oldRead = resolve));
    await page.route("**/api/local/repos/*/status", async (route) => {
      const response = await route.fetch();
      oldRead();
      await held;
      await route.fulfill({ response });
    }, { times: 1 });
    await page.getByRole("button", { name: "Refresh", exact: true }).click();
    await read;
    // The box ticks on click, before git has staged the file. Wait for the real answer.
    const staged = page.waitForResponse("**/api/local/repos/*/stage");
    await box.click();
    await staged;
    await expect(box).toBeChecked();
    await box.evaluate((el: HTMLInputElement) => {
      const w = window as unknown as { flipped: boolean };
      w.flipped = false;
      const watch = () => {
        const now = document.querySelector<HTMLInputElement>('[aria-label="Stage app.txt"]');
        if (now && !now.checked) w.flipped = true;
        requestAnimationFrame(watch);
      };
      watch();
    });
    release();
    await page.waitForTimeout(1500);
    expect(await page.evaluate(() => (window as unknown as { flipped: boolean }).flipped)).toBe(false);
  });

  test("A late answer about an old rebase does not change what Abort offers", async ({ page }) => {
    const repo = createSeedRepo(daemon.tmpDir, "abort-label-repo");
    git(repo, "checkout", "-q", "-b", "other");
    fs.writeFileSync(path.join(repo, "app.txt"), "other side\n");
    git(repo, "commit", "-qam", "other side");
    git(repo, "checkout", "-q", "main");
    fs.writeFileSync(path.join(repo, "app.txt"), "main side\n");
    git(repo, "commit", "-qam", "main side");
    await page.goto(daemon.url);
    await registerRepoThroughUI(page, repo);
    await expect(page.getByRole("button", { name: "other", exact: true })).toBeVisible();

    // An answer from the middle of a rebase, held back until after the merge.
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    let wasRead = () => {};
    const read = new Promise<void>((resolve) => (wasRead = resolve));
    await page.route("**/api/local/repos/*/refs", async (route) => {
      const response = await route.fetch();
      const json = { ...(await response.json()), mergeState: "rebase" };
      wasRead();
      await held;
      await route.fulfill({ response, json });
    }, { times: 1 });
    await page.getByRole("button", { name: "Refresh", exact: true }).click();
    await read;
    await page.getByRole("button", { name: "other", exact: true }).click({ button: "right" });
    await page.getByRole("menuitem", { name: /^merge\.\.\./i }).click();
    const banner = page.getByText(/(merge|rebase) in progress/i);
    await expect(banner).toHaveText(/merge/i, { timeout: 15_000 });
    await page.getByRole("button", { name: "Abort", exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Cancel", exact: true }).click();
    await page.evaluate(() => {
      const w = window as unknown as { sawRebase: boolean };
      w.sawRebase = false;
      new MutationObserver(() => {
        if (/rebase in progress/i.test(document.body.innerText)) w.sawRebase = true;
      }).observe(document.body, { subtree: true, childList: true, characterData: true });
    });
    release();
    await page.waitForTimeout(1500);
    expect(await page.evaluate(() => (window as unknown as { sawRebase: boolean }).sawRebase)).toBe(false);
    await page.getByRole("button", { name: "Abort", exact: true }).click();
    await answer(page, "Abort merge", "Abort merge");
    await expect(banner).toHaveCount(0);
  });

  test("Old answers during pull and push never replace newer ones", async ({ page }) => {
    test.setTimeout(60_000);
    const repo = createSeedRepo(daemon.tmpDir, "sync-race-repo");
    const remote = path.join(daemon.tmpDir, "sync-race-remote.git");
    git(daemon.tmpDir, "clone", "-q", "--bare", repo, remote);
    git(repo, "remote", "add", "origin", remote);
    git(repo, "push", "-q", "-u", "origin", "main");
    git(repo, "config", "pull.rebase", "false");
    fs.writeFileSync(path.join(repo, "note.txt"), "note\n");
    await page.goto(daemon.url);
    await registerRepoThroughUI(page, repo);
    const box = page.getByLabel("Stage note.txt");
    await expect(box).not.toBeChecked();

    // Lets git answer now, but delivers that answer only on release.
    const holdNext = async (endpoint: string, patch: object = {}) => {
      let release = () => {};
      const held = new Promise<void>((resolve) => (release = resolve));
      let done = () => {};
      const answered = new Promise<void>((resolve) => (done = resolve));
      await page.route(`**/api/local/repos/*/${endpoint}`, async (route) => {
        const response = await route.fetch();
        const json = { ...(await response.json()), ...patch };
        done();
        await held;
        await route.fulfill({ response, json });
      }, { times: 1 });
      return { release: () => release(), answered };
    };
    const refresh = () => page.getByRole("button", { name: "Refresh", exact: true }).click();
    /** Records every text that shows up, so a short flash is caught too. */
    const watchFor = (pattern: string) =>
      page.evaluate((source) => {
        const w = window as unknown as { seen: boolean; watching: string };
        w.seen = false;
        w.watching = source;
        const check = () => {
          if (w.watching !== source) return;
          const unchecked = document.querySelector<HTMLInputElement>('[aria-label="Stage note.txt"]')?.checked === false;
          if (source === "unchecked" ? unchecked : new RegExp(source, "i").test(document.body.innerText)) w.seen = true;
          requestAnimationFrame(check);
        };
        check();
      }, pattern);
    const seen = () => page.evaluate(() => (window as unknown as { seen: boolean }).seen);

    const clickBox = async () => {
      // The box ticks on click, before git has staged the file. Wait for the real answer.
      const staged = page.waitForResponse("**/api/local/repos/*/stage");
      await box.click();
      await staged;
    };

    // A refresh waits for its slowest part: a status it already has must not be used once a file is staged.
    const slowPart = await holdNext("refs");
    const statusRead = page.waitForResponse("**/api/local/repos/*/status");
    await refresh();
    await Promise.all([slowPart.answered, statusRead]);
    await clickBox();
    await expect(box).toBeChecked();
    await watchFor("unchecked");
    slowPart.release();
    await page.waitForTimeout(1200);
    expect(await seen()).toBe(false);
    await clickBox();
    await expect(box).not.toBeChecked();
    await page.waitForTimeout(800);

    // Push: a file staged before the push answer arrives stays staged.
    const push = await holdNext("sync");
    await page.getByRole("button", { name: "Push", exact: true }).click();
    await page.getByRole("dialog", { name: /push branch/i }).getByRole("button", { name: /confirm push/i }).click();
    await push.answered;
    await clickBox();
    await expect(box).toBeChecked();
    await watchFor("unchecked");
    push.release();
    await page.waitForTimeout(1200);
    expect(await seen()).toBe(false);

    // Pull into a conflict: its own rebase state is not shown, and an older read does not hide the merge.
    git(repo, "commit", "-qm", "note");
    const other = path.join(daemon.tmpDir, "other-clone");
    git(daemon.tmpDir, "clone", "-q", remote, other);
    fs.writeFileSync(path.join(other, "app.txt"), "theirs\n");
    git(other, "-c", "user.name=QA", "-c", "user.email=qa@example.test", "commit", "-qam", "theirs");
    git(other, "push", "-q");
    fs.writeFileSync(path.join(repo, "app.txt"), "ours\n");
    git(repo, "commit", "-qam", "ours");
    await expect(page.getByText("ours", { exact: true }).first()).toBeVisible({ timeout: 15_000 });
    await page.waitForTimeout(800);

    const older = await holdNext("refs", { mergeState: "none" });
    await refresh();
    await older.answered;
    const pull = await holdNext("sync");
    await page.getByRole("button", { name: "Pull", exact: true }).click();
    await page.getByRole("dialog", { name: /pull commits/i }).getByRole("button", { name: /confirm pull/i }).click();
    await pull.answered;
    const during = await holdNext("refs", { mergeState: "rebase" });
    await refresh();
    await during.answered;
    await watchFor("rebase in progress");
    during.release();
    await page.waitForTimeout(800);
    expect(await seen()).toBe(false);
    pull.release();
    await expect(page.getByText(/merge in progress/i)).toBeVisible({ timeout: 15_000 });
    await watchFor("(rebase|conflict) in progress");
    older.release();
    await page.waitForTimeout(1200);
    expect(await seen()).toBe(false);
    await expect(page.getByText(/merge in progress/i)).toBeVisible();
  });

  test("Synchronize pushes, and a push to a differently named upstream asks first", async ({ page }) => {
    test.setTimeout(60_000);
    const repo = createSeedRepo(daemon.tmpDir, "sync-repo");
    const remote = path.join(daemon.tmpDir, "sync-remote.git");
    execFileSync("git", ["clone", "--bare", repo, remote]);
    git(repo, "remote", "add", "origin", remote);
    git(repo, "fetch", "origin");
    git(repo, "branch", "-u", "origin/main");
    git(repo, "commit", "--allow-empty", "-m", "local work");

    await page.goto(daemon.url);
    await registerRepoThroughUI(page, repo);
    const sync = async () => {
      await page.getByRole("button", { name: "sync-repo workspace repository" }).click({ button: "right" });
      await page.getByRole("menuitem", { name: /^Synchronize/ }).click();
    };
    await sync();
    await expect.poll(() => git(remote, "rev-parse", "main"), { timeout: 15_000 }).toBe(git(repo, "rev-parse", "main"));

    git(repo, "checkout", "-b", "release", "--track", "origin/main");
    git(repo, "commit", "--allow-empty", "-m", "release work");
    const before = git(remote, "rev-parse", "main");
    await sync();
    await answer(page, "Push to a Different Branch", "Cancel");
    expect(git(remote, "rev-parse", "main")).toBe(before);
    await sync();
    await answer(page, "Push to a Different Branch", "Push to origin/main");
    await expect.poll(() => git(remote, "rev-parse", "main"), { timeout: 15_000 }).toBe(git(repo, "rev-parse", "release"));
    expect(git(remote, "branch", "--format=%(refname:short)")).toBe("main");
  });
});
