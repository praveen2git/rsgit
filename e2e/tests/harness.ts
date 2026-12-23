import { expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CLONE_DIR = path.resolve(HERE, "..", "..");
const DAEMON_BIN = path.join(
  CLONE_DIR,
  "daemon",
  "target",
  "debug",
  process.platform === "win32" ? "rsgit-daemon.exe" : "rsgit-daemon"
);
const UI_DIST = path.join(CLONE_DIR, "ui", "dist");
const SCREENS_DIR = path.join(CLONE_DIR, "e2e", "test-results", "screens");

export interface DaemonHandle {
  url: string;
  baseUrl: string;
  token: string;
  tmpDir: string;
  proc: ChildProcess;
  stop: () => void;
}

export async function startDaemon(): Promise<DaemonHandle> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sg-e2e-"));
  const dbPath = path.join(tmpDir, "e2e.db");

  const proc = spawn(DAEMON_BIN, ["--db", dbPath, "--ui-dir", UI_DIST], {
    stdio: ["ignore", "pipe", "pipe"],
  });

  const url = await new Promise<string>((resolve, reject) => {
    let out = "";
    const timer = setTimeout(() => reject(new Error(`Daemon timeout: ${out}`)), 10_000);
    proc.stdout?.on("data", (chunk) => {
      out += chunk.toString();
      const match = out.match(/http:\/\/127\.0\.0\.1:\d+\/#token=[a-f0-9]+/);
      if (match) {
        clearTimeout(timer);
        resolve(match[0]);
      }
    });
    proc.stderr?.on("data", (chunk) => {
      out += chunk.toString();
    });
    proc.on("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`Daemon exited early (${code}): ${out}`));
    });
  });

  const [baseUrl, hashPart] = url.split("/#token=");
  return {
    url,
    baseUrl,
    token: hashPart,
    tmpDir,
    proc,
    stop: () => {
      try {
        proc.kill();
      } catch {
        // ignore if already exited
      }
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 80 });
      } catch {
        // Windows SQLite handle may linger briefly after kill
      }
    },
  };
}

export function createSeedRepo(parentDir: string, name = "demo-repo"): string {
  const repoDir = path.join(parentDir, name);
  fs.mkdirSync(repoDir, { recursive: true });
  execFileSync("git", ["-C", repoDir, "init", "-b", "main"]);
  execFileSync("git", ["-C", repoDir, "config", "user.email", "qa@example.test"]);
  execFileSync("git", ["-C", repoDir, "config", "user.name", "QA User"]);
  fs.writeFileSync(path.join(repoDir, "app.txt"), "line1\nline2\nline3\n");
  execFileSync("git", ["-C", repoDir, "add", "app.txt"]);
  execFileSync("git", ["-C", repoDir, "commit", "-m", "initial commit"]);
  return repoDir;
}

export function attachPageGuards(page: Page, allowExpected400 = false): void {
  // The app checks for updates on startup. Tests must not depend on GitHub.
  void page.route("**/api/local/updates/check*", (route) =>
    route.fulfill({ json: { update: { updateAvailable: false } } })
  );
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      const txt = msg.text();
      if (allowExpected400 && txt.includes("400 (Bad Request)")) return;
      throw new Error(`Console error: ${txt}`);
    }
  });
  page.on("response", (res) => {
    if (res.status() >= 500 || res.status() === 404) {
      throw new Error(`Server ${res.status()} on ${res.url()}`);
    }
  });
}

export async function expectAccessible(page: Page, screenName: string): Promise<void> {
  const results = await new AxeBuilder({ page }).analyze();
  expect(
    results.violations,
    `Axe accessibility violations on ${screenName}: ${JSON.stringify(results.violations, null, 2)}`
  ).toEqual([]);
}

export async function saveScreen(page: Page, fileName: string): Promise<void> {
  fs.mkdirSync(SCREENS_DIR, { recursive: true });
  await page.screenshot({ path: path.join(SCREENS_DIR, fileName), fullPage: false });
}

export async function registerRepoThroughUI(page: Page, repoPath: string): Promise<void> {
  await page.getByRole("button", { name: /add local repo/i }).first().click();
  await page.getByLabel(/local repository path/i).fill(repoPath);
  await page.getByRole("button", { name: /open repository/i }).click();
}
