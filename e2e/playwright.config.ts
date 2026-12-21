import { defineConfig } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

function resolveChromiumExecutable(): string | undefined {
  if (process.platform === "win32" && process.env.LOCALAPPDATA) {
    const msPw = path.join(process.env.LOCALAPPDATA, "ms-playwright");
    if (fs.existsSync(msPw)) {
      const dirs = fs
        .readdirSync(msPw)
        .filter((d) => d.startsWith("chromium-"))
        .sort()
        .reverse();
      for (const d of dirs) {
        const cand = path.join(msPw, d, "chrome-win64", "chrome.exe");
        if (fs.existsSync(cand)) return cand;
      }
    }
  }
  return undefined;
}

const executablePath = resolveChromiumExecutable();

export default defineConfig({
  testDir: "./tests",
  timeout: 30_000,
  retries: 0,
  workers: 1,
  use: {
    headless: true,
    viewport: { width: 1440, height: 900 },
    ...(executablePath ? { launchOptions: { executablePath } } : {}),
  },
});
