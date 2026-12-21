import type { DiffHunk } from "../state/store";

/**
 * Builds a minimal unified diff patch for staging or unstaging either a whole
 * hunk or a subset of selected +/- lines within a hunk.
 */
export function buildHunkPatch(
  filePath: string,
  hunk: DiffHunk,
  selectedLineKeys?: Set<string>,
  reverse = false
): string | null {
  const lines: string[] = [];
  let oldCount = 0;
  let newCount = 0;
  let changed = 0;

  for (let i = 0; i < hunk.lines.length; i++) {
    const line = hunk.lines[i];
    const key = `${hunk.index}:${i}`;
    const isSelected = !selectedLineKeys || selectedLineKeys.has(key);

    if (line.kind === "context") {
      lines.push(` ${line.text}`);
      oldCount++;
      newCount++;
      continue;
    }

    if (line.kind === "add") {
      if (isSelected) {
        lines.push(`+${line.text}`);
        newCount++;
        changed++;
      } else if (reverse) {
        // Unstaging subset: unselected '+' lines remain in index as context
        lines.push(` ${line.text}`);
        oldCount++;
        newCount++;
      }
      continue;
    }

    if (line.kind === "del") {
      if (isSelected) {
        lines.push(`-${line.text}`);
        oldCount++;
        changed++;
      } else if (!reverse) {
        // Staging subset: unselected '-' lines stay in index as context
        lines.push(` ${line.text}`);
        oldCount++;
        newCount++;
      }
    }
  }

  if (changed === 0) return null;

  const oldStart = hunk.oldStart === 0 && oldCount > 0 ? 1 : hunk.oldStart;
  const newStart = hunk.newStart === 0 && newCount > 0 ? 1 : hunk.newStart;

  return [
    `--- a/${filePath}`,
    `+++ b/${filePath}`,
    `@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`,
    ...lines,
    "",
  ].join("\n");
}
