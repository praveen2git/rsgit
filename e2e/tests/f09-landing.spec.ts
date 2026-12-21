import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const LANDING_DIR = path.resolve(HERE, "..", "..", "landing");

test("landing, privacy, and terms pages render with 0 axe violations and working images", async ({ page }) => {
  const server = http.createServer((req, res) => {
    const reqPath = (req.url || "/").split("?")[0];
    const rel = reqPath === "/" ? "index.html" : reqPath.replace(/^\/+/, "");
    const full = path.join(LANDING_DIR, rel);
    if (!fs.existsSync(full) || !fs.statSync(full).isFile()) {
      res.writeHead(404);
      res.end("not found");
      return;
    }
    const ext = path.extname(full);
    const mime =
      ext === ".html" ? "text/html" : ext === ".css" ? "text/css" : ext === ".png" ? "image/png" : "application/octet-stream";
    res.writeHead(200, { "Content-Type": mime });
    fs.createReadStream(full).pipe(res);
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address() as { port: number };
  const base = `http://127.0.0.1:${addr.port}`;

  page.on("console", (msg) => {
    if (msg.type() === "error") throw new Error(`Console error: ${msg.text()}`);
  });
  page.on("response", (res) => {
    if (res.status() >= 400) throw new Error(`HTTP ${res.status()} on ${res.url()}`);
  });

  try {
    for (const p of ["/index.html", "/privacy.html", "/terms.html"]) {
      await page.goto(`${base}${p}`);
      const axe = await new AxeBuilder({ page }).analyze();
      expect(axe.violations, `Axe violations on ${p}`).toEqual([]);
    }
    await page.goto(`${base}/index.html`);
    await expect(page.getByRole("heading", { name: /~14 MB of RAM/i })).toBeVisible();
  } finally {
    await page.close();
    server.close();
  }
});
