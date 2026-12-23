import type { DiffLine } from "../state/store";

export interface WordSegment {
  text: string;
  changed: boolean;
}

/** Rows as the side-by-side view shows them: the nth deleted line sits beside the nth added line. */
export function buildSideBySideRows(
  lines: DiffLine[]
): Array<{ left: DiffLine | null; right: DiffLine | null }> {
  const rows: Array<{ left: DiffLine | null; right: DiffLine | null }> = [];
  let i = 0;
  while (i < lines.length) {
    const cur = lines[i];
    if (cur.kind === "context") {
      rows.push({ left: cur, right: cur });
      i++;
      continue;
    }
    const dels: DiffLine[] = [];
    const adds: DiffLine[] = [];
    while (i < lines.length && lines[i].kind === "del") {
      dels.push(lines[i]);
      i++;
    }
    while (i < lines.length && lines[i].kind === "add") {
      adds.push(lines[i]);
      i++;
    }
    const maxLen = Math.max(dels.length, adds.length);
    for (let k = 0; k < maxLen; k++) {
      rows.push({ left: dels[k] ?? null, right: adds[k] ?? null });
    }
  }
  return rows;
}

const TOKEN = /[\p{L}\p{N}_]+|\s+|[^\p{L}\p{N}_\s]/gu;
// shortcut: above this many token pairs the whole middle counts as changed; use Myers diff if long lines need more detail.
const MAX_CELLS = 40_000;
const MIN_SIMILARITY = 0.3;

function toSegments(tokens: string[], changed: boolean[]): WordSegment[] {
  const out: WordSegment[] = [];
  tokens.forEach((text, i) => {
    // A space between two changed words joins them, so a phrase reads as one highlight.
    const isChanged = changed[i] || (!text.trim() && Boolean(changed[i - 1] && changed[i + 1]));
    const last = out[out.length - 1];
    if (last?.changed === isChanged) last.text += text;
    else out.push({ text, changed: isChanged });
  });
  return out;
}

/** Changed words of a line pair, or null when the lines are too different for it to help. */
export function wordDiff(oldText: string, newText: string): { old: WordSegment[]; new: WordSegment[] } | null {
  const a = oldText.match(TOKEN) ?? [];
  const b = newText.match(TOKEN) ?? [];
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }
  const changedA = a.map((_, i) => i >= start && i < endA);
  const changedB = b.map((_, i) => i >= start && i < endB);

  const n = endA - start;
  const m = endB - start;
  if (n * m <= MAX_CELLS) {
    // lcs[i * w + j] = longest common token run of a[start + i..endA] and b[start + j..endB]
    const w = m + 1;
    const lcs = new Uint16Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        lcs[i * w + j] =
          a[start + i] === b[start + j]
            ? lcs[(i + 1) * w + j + 1] + 1
            : Math.max(lcs[(i + 1) * w + j], lcs[i * w + j + 1]);
      }
    }
    for (let i = 0, j = 0; i < n && j < m; ) {
      if (a[start + i] === b[start + j]) {
        changedA[start + i++] = false;
        changedB[start + j++] = false;
      } else if (lcs[(i + 1) * w + j] >= lcs[i * w + j + 1]) i++;
      else j++;
    }
  }

  const size = (tokens: string[], keep: (i: number) => boolean) =>
    tokens.reduce((sum, t, i) => sum + (keep(i) ? t.trim().length : 0), 0);
  const total = size(a, () => true) + size(b, () => true);
  const common = 2 * size(a, (i) => !changedA[i]);
  if (total > 0 && common / total < MIN_SIMILARITY) return null;
  return { old: toSegments(a, changedA), new: toSegments(b, changedB) };
}

const cache = new WeakMap<DiffLine[], Map<DiffLine, WordSegment[]>>();

/** Word segments for each changed line of a hunk that has a similar line beside it. */
export function hunkWordSegments(lines: DiffLine[]): Map<DiffLine, WordSegment[]> {
  let result = cache.get(lines);
  if (!result) {
    result = new Map();
    for (const { left, right } of buildSideBySideRows(lines)) {
      if (left?.kind !== "del" || right?.kind !== "add" || left.moved || right.moved) continue;
      const words = wordDiff(left.text, right.text);
      if (!words) continue;
      result.set(left, words.old);
      result.set(right, words.new);
    }
    cache.set(lines, result);
  }
  return result;
}
