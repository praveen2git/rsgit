import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { hunkWordSegments, wordDiff } from "../../ui/src/utils/wordDiff";
import { attachPageGuards, createSeedRepo, expectAccessible, registerRepoThroughUI, startDaemon } from "./harness";

const marked = (oldText: string, newText: string) => {
  const d = wordDiff(oldText, newText);
  return d && [d.old, d.new].map((segs) => segs.filter((s) => s.changed).map((s) => s.text));
};

test("word diff marks only the changed words and keeps the text intact", () => {
  expect(marked("where($a, $b);", "where($a, $c);")).toEqual([["b"], ["c"]]);
  expect(marked("total = 1", "total = 1 + tax")).toEqual([[], [" + tax"]]);
  expect(marked("keep the old words here now", "keep new text here now")).toEqual([["the old words"], ["new text"]]);
  expect(marked("  indent stays", "    indent stays")).toEqual([["  "], ["    "]]);
  expect(marked("நிலை பழைய மதிப்பு", "நிலை புதிய மதிப்பு")?.[1].join("")).not.toContain("மதிப்பு");
  expect(marked("same", "same")).toEqual([[], []]);
  // Unrelated lines get no word marks.
  expect(wordDiff("return cachedValue;", "for (const x of list) {")).toBeNull();
  expect(wordDiff("", "added")).toBeNull();

  const long = Array.from({ length: 3000 }, (_, i) => `w${i}`).join(" ");
  const d = wordDiff(`a ${long} z`, `b ${long.replace("w9 ", "q9 ")} z`);
  for (const [segs, text] of [[d?.old, `a ${long} z`], [d?.new, `b ${long.replace("w9 ", "q9 ")} z`]] as const) {
    if (segs) expect(segs.map((s) => s.text).join("")).toBe(text);
  }

  const line = (kind: "add" | "del", text: string) => ({ kind, text, oldLine: 1, newLine: 1 });
  const lines = [line("del", "let a = 1;"), line("add", "let a = 2;"), line("add", "brand new line")];
  const segs = hunkWordSegments(lines);
  expect(segs.has(lines[0]) && segs.has(lines[1])).toBe(true);
  expect(segs.has(lines[2])).toBe(false);
});

test("changed words are highlighted in side by side, unified, File Compare and Index Editor", async ({ page }) => {
  attachPageGuards(page);
  const daemon = await startDaemon();
  try {
    const repo = createSeedRepo(daemon.tmpDir, "word-diff");
    const file = path.join(repo, "app.txt");
    fs.writeFileSync(file, "start\n$this->db->where('Date', $post['From']);\nend\n");
    execFileSync("git", ["-C", repo, "commit", "-am", "base"]);
    fs.writeFileSync(file, "start\n$this->db->where('Date', escape($post['From']), FALSE);\nend\n");
    execFileSync("git", ["-C", repo, "commit", "-am", "escape date"]);

    await page.goto(daemon.url);
    await registerRepoThroughUI(page, repo);
    await page.getByRole("button", { name: /log \/ graph/i }).click();
    await page.getByText("escape date", { exact: true }).first().click();

    const diff = page.getByLabel("Commit diff viewer");
    await expect(diff.locator(".wb-word-add")).toHaveText(["escape(", "), FALSE"]);
    await expect(diff.locator(".wb-word-del")).toHaveCount(0);
    await expectAccessible(page, "word diff light");
    await page.getByRole("button", { name: "Unified", exact: true }).click();
    await expect(diff.locator(".wb-diff-line.add .wb-word-add")).toHaveCount(2);

    await page.getByLabel("Changed files list").getByRole("button", { name: /app\.txt/ }).dblclick();
    const compare = page.getByRole("dialog", { name: /File Compare/ });
    await expect(compare.locator("[data-cmp-row] .wb-word-add")).toHaveCount(2);
    await compare.getByRole("button", { name: "Close File Compare" }).click();

    await page.getByRole("button", { name: /toggle color theme/i }).click();
    await page.waitForTimeout(300);
    const dark = await new AxeBuilder({ page }).include('[aria-label="Commit diff viewer"]').analyze();
    expect(dark.violations).toEqual([]);

    fs.writeFileSync(file, "start\n$this->db->where('Day', escape($post['From']), FALSE);\nend\n");
    await page.getByRole("button", { name: "Standard", exact: true }).click();
    await page.getByRole("button", { name: "app.txt", exact: true }).first().click();
    await page.getByRole("button", { name: "Index Editor", exact: true }).click();
    const editor = page.getByRole("dialog", { name: /index editor/i });
    await expect(editor.locator(".wb-word-del")).toHaveText(["Date"]);
    await expect(editor.locator(".wb-word-add")).toHaveText(["Day"]);
  } finally {
    await page.close();
    daemon.stop();
  }
});
