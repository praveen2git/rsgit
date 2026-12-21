import {
  extendedPrefs,
  getLowLevelBool,
  type ExtendedPreferences,
} from "../state/extendedPreferences";
import { persistUiSetting, type FileStatusItem, type Repository } from "../state/store";

export function splitPath(relPath: string): { name: string; dir: string } {
  const idx = relPath.lastIndexOf("/");
  if (idx === -1) return { name: relPath, dir: "" };
  return {
    name: relPath.slice(idx + 1),
    dir: relPath.slice(0, idx),
  };
}

export function authorInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function formatPersonDisplay(
  name: string,
  email: string,
  mode: "avatar" | "abbreviated" | "full" | "full_email"
): string {
  const cleanName = name.trim() || "Unknown";
  if (mode === "avatar") return authorInitials(cleanName);
  if (mode === "abbreviated") {
    const parts = cleanName.split(/\s+/).filter(Boolean);
    if (parts.length <= 1) return cleanName;
    return `${parts[0]} ${parts[parts.length - 1][0]}.`;
  }
  if (mode === "full_email" && email.trim()) {
    return `${cleanName} <${email.trim()}>`;
  }
  return cleanName;
}

const AVATAR_PALETTE = [
  "#3b6998",
  "#2f7d5b",
  "#5a6b7c",
  "#715299",
  "#9e5c1e",
  "#277787",
];

export function authorBadgeColor(name: string): string {
  let h = 0;
  for (let i = 0; i < name.length; i++) {
    h = (h * 31 + name.charCodeAt(i)) >>> 0;
  }
  return AVATAR_PALETTE[h % AVATAR_PALETTE.length];
}

function formatTimeOfDay(
  d: Date,
  timeFormat: ExtendedPreferences["ui"]["timeFormat"]
): string {
  const hh24 = d.getHours();
  const mm = String(d.getMinutes()).padStart(2, "0");
  const ss = String(d.getSeconds()).padStart(2, "0");
  if (timeFormat === "HH:mm") return `${String(hh24).padStart(2, "0")}:${mm}`;
  if (timeFormat === "HH:mm:ss") return `${String(hh24).padStart(2, "0")}:${mm}:${ss}`;
  const ampm = hh24 >= 12 ? "PM" : "AM";
  const hh12 = hh24 % 12 || 12;
  return `${String(hh12).padStart(2, "0")}:${mm} ${ampm}`;
}

export function formatDateWithPattern(
  unixSec: number,
  dateFormat: ExtendedPreferences["ui"]["dateFormat"],
  timeFormat: ExtendedPreferences["ui"]["timeFormat"],
  showVerboseDate: boolean
): string {
  if (!unixSec) return "";
  const d = new Date(unixSec * 1000);
  const now = new Date();
  const timeStr = formatTimeOfDay(d, timeFormat);
  const dayMs = 86_400_000;
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startD = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((startToday - startD) / dayMs);

  if (showVerboseDate) {
    if (diffDays === 0) {
      return getLowLevelBool("ui.verboseDate.showOnlyTimeForToday") ? timeStr : `Today ${timeStr}`;
    }
    if (diffDays === 1) return `Yesterday ${timeStr}`;
    if (diffDays > 1 && diffDays < 7 && getLowLevelBool("ui.verboseDate.showDayForLastWeek")) {
      const weekday = d.toLocaleDateString(undefined, { weekday: "short" });
      return `${weekday} ${timeStr}`;
    }
  }

  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const yyyy = String(d.getFullYear());
  let dateStr = `${dd}.${mm}.${yyyy}`;
  if (dateFormat === "yyyy-MM-dd") dateStr = `${yyyy}-${mm}-${dd}`;
  else if (dateFormat === "MM/dd/yyyy") dateStr = `${mm}/${dd}/${yyyy}`;
  else if (dateFormat === "dd/MM/yyyy") dateStr = `${dd}/${mm}/${yyyy}`;
  return `${dateStr} ${timeStr}`;
}

export function formatHumanTime(unixSec: number): string {
  const ui = extendedPrefs.value.ui;
  return formatDateWithPattern(unixSec, ui.dateFormat, ui.timeFormat, ui.showVerboseDate);
}

export function matchesFileQuery(
  filePath: string,
  query: string,
  mode: ExtendedPreferences["ui"]["fileNameMatch"] = extendedPrefs.value.ui.fileNameMatch
): boolean {
  const q = query.trim();
  if (!q) return true;
  if (mode === "exact") return filePath.includes(q);
  if (mode === "ignore_case") return filePath.toLowerCase().includes(q.toLowerCase());

  // smart_upper: if query has uppercase chars, require subsequence/case-aware match; otherwise ignore case
  const hasUpper = /[A-Z]/.test(q);
  if (!hasUpper) return filePath.toLowerCase().includes(q.toLowerCase());
  if (filePath.includes(q)) return true;

  const base = splitPath(filePath).name;
  let qi = 0;
  for (let i = 0; i < base.length && qi < q.length; i++) {
    if (base[i] === q[qi]) {
      qi++;
    } else if (q[qi] === q[qi].toLowerCase() && base[i].toLowerCase() === q[qi]) {
      qi++;
    }
  }
  return qi === q.length;
}

export function matchesGlobPattern(filePath: string, patternList: string): boolean {
  const patterns = patternList
    .split(/[,\s;]+/)
    .map((p) => p.trim())
    .filter(Boolean);
  const target = filePath.toLowerCase();
  const base = splitPath(filePath).name.toLowerCase();
  for (const pat of patterns) {
    if (pat === "*" || pat === "*.*") return true;
    const escaped = pat
      .toLowerCase()
      .replace(/[.+^${}()|[\]\\]/g, "\\$&")
      .replace(/\*/g, ".*")
      .replace(/\?/g, ".");
    const re = new RegExp(`^${escaped}$`);
    if (re.test(base) || re.test(target)) return true;
  }
  return false;
}

export function humanFileState(f: FileStatusItem): { label: string; color: string } {
  if (f.conflicted) return { label: "Conflicted", color: "var(--color-danger)" };
  if (f.staged && f.unstaged) return { label: "Mixed", color: "var(--color-warning)" };
  if (f.staged) {
    const map: Record<string, string> = { A: "Staged (Add)", D: "Staged (Del)", R: "Staged (Ren)" };
    return { label: map[f.indexStatus.trim()] ?? "Staged", color: "var(--color-success)" };
  }
  if (f.worktreeStatus === "?") return { label: "Untracked", color: "var(--color-warning)" };
  if (f.worktreeStatus === "D") return { label: "Deleted", color: "var(--color-danger)" };
  return { label: "Modified", color: "var(--color-accent)" };
}

export function humanCommitFileStatus(status: string): { label: string; color: string } {
  const s = status.trim().toUpperCase();
  if (s.startsWith("A")) return { label: "Added", color: "var(--color-success)" };
  if (s.startsWith("D")) return { label: "Deleted", color: "var(--color-danger)" };
  if (s.startsWith("R")) return { label: "Renamed", color: "var(--color-warning)" };
  return { label: "Modified", color: "var(--color-accent)" };
}

export function groupReposByParent(
  repos: Repository[]
): Array<{ folder: string; items: Repository[] }> {
  const groups = new Map<string, Repository[]>();
  for (const r of repos) {
    const norm = r.localPath.replace(/\\/g, "/");
    const idx = norm.lastIndexOf("/");
    const folder = idx > 0 ? norm.slice(0, idx) : "/";
    const list = groups.get(folder) ?? [];
    list.push(r);
    groups.set(folder, list);
  }
  return Array.from(groups.entries()).map(([folder, items]) => ({ folder, items }));
}

export function readClampedPref(
  key: string,
  fallback: number,
  min: number,
  max: number
): number {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw === null || raw.trim() === "") return fallback;
    const n = Number(raw);
    return Number.isFinite(n) && n >= min && n <= max ? n : fallback;
  } catch {
    return fallback;
  }
}

export function saveNumPref(key: string, val: number): void {
  const rounded = Math.round(val);
  persistUiSetting(key, rounded);
}
