import { signal } from "@preact/signals";

export const APP_VERSION = "1.0.8";
export const APP_NAME_WITH_VERSION = `RSGit - ${APP_VERSION}`;

export type ScreenId =
  | "S01"
  | "S02"
  | "S03"
  | "S04"
  | "S05"
  | "S06"
  | "S10"
  | "S11"
  | "S12"
  | "S13"
  | "S14"
  | "S15";

export interface UserPreferences {
  startupWindow: "standard" | "log" | "working_tree";
  gitPath: string;
  sshClient: "system" | "openssh" | "putty";
  diffLayout: "unified" | "side_by_side";
  diffWordWrap: boolean;
  moveDetection: boolean;
  theme: "system" | "light" | "dark";
}

export interface RepoGroup {
  id: string;
  name: string;
  sortOrder: number;
}

export interface Repository {
  id: string;
  groupId: string | null;
  name: string;
  localPath: string;
  remoteUrl: string | null;
  defaultBranch: string;
  isFavorite: boolean;
  lastOpenedAt: string | null;
}

export interface FileCompareResponse {
  path: string;
  leftLabel: string;
  rightLabel: string;
  stubReason: string | null;
  leftText: string;
  rightText: string;
}

export interface FileStatusItem {
  path: string;
  oldPath: string | null;
  worktreeStatus: string;
  indexStatus: string;
  staged: boolean;
  unstaged: boolean;
  conflicted: boolean;
  additions?: number;
  deletions?: number;
}

export interface RepoStatus {
  branch: string;
  detached: boolean;
  ahead: number;
  behind: number;
  trackedCount?: number;
  hiddenCount?: number;
  files: FileStatusItem[];
}

export interface DiffLine {
  kind: "context" | "add" | "del";
  oldLine: number | null;
  newLine: number | null;
  text: string;
  moved?: boolean;
  movedFrom?: string;
}

export interface DiffHunk {
  index: number;
  header: string;
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  lines: DiffLine[];
}

export interface DiffResponse {
  path: string;
  scope: "wt" | "index";
  stubReason: string | null;
  totalHunks: number;
  hunkOffset: number;
  hunks: DiffHunk[];
}

export interface GraphRow {
  oid: string;
  shortOid: string;
  lane: number;
  activeRails: number[];
  inRails?: number[];
  outRails?: number[];
  forkEdges?: Array<[number, number]>;
  mergeEdges: Array<[number, number]>;
  refs: string[];
  subject: string;
  author: string;
  authorEmail: string;
  committer: string;
  committerEmail: string;
  authoredAt: number;
  syncKind?: "incoming" | "outgoing" | "shared";
  isHead?: boolean;
  compactedCount?: number;
}

export interface CommitDetails {
  oid: string;
  shortOid: string;
  authorName: string;
  authorEmail: string;
  authoredAt: number;
  message: string;
  parents: string[];
  children?: string[];
  branches?: string[];
  files: Array<{ status: string; path: string; additions?: number; deletions?: number }>;
}

export interface ReflogEntry {
  sha: string;
  shortSha: string;
  selector: string;
  action: string;
  authoredAt: number;
}

export interface ImageCompareResponse {
  path: string;
  isImage: boolean;
  leftLabel: string;
  rightLabel: string;
  leftDataUri: string | null;
  rightDataUri: string | null;
}

export interface PrVirtualDiffResponse {
  baseRef: string;
  headRef: string;
  mergeBase: string;
  files: Array<{ status: string; path: string; additions?: number; deletions?: number }>;
  selectedPath: string | null;
  diff: DiffResponse | null;
  note: string | null;
}

export interface BranchInfo {
  name: string;
  isHead: boolean;
  upstream: string | null;
  ahead: number;
  behind: number;
}

export interface RefsSummary {
  localBranches: BranchInfo[];
  remoteBranches: string[];
  tags: string[];
  otherRefs?: string[];
  remotes: string[];
  remoteUrls?: Record<string, string>;
  mergeState: "none" | "merge" | "rebase" | "cherry-pick";
  bisectActive?: boolean;
}

export interface ConflictChunk {
  index: number;
  startLine: number;
  endLine: number;
  oursText: string;
  baseText: string | null;
  theirsText: string;
}

export interface ConflictFileResponse {
  path: string;
  stubReason: string | null;
  base: string;
  ours: string;
  theirs: string;
  working: string;
  chunks: ConflictChunk[];
}

export interface StashEntry {
  index: number;
  reference: string;
  oid: string;
  message: string;
  createdAt: number;
}

export interface BlameCommitMeta {
  sha: string;
  shortSha: string;
  author: string;
  authorTime: number;
  summary: string;
}

export interface BlameResponse {
  path: string;
  stubReason: string | null;
  totalLines: number;
  lineOffset: number;
  lines: Array<{ lineNumber: number; sha: string; text: string }>;
  commitsBySha: Record<string, BlameCommitMeta>;
}

export interface HostingAccount {
  id: string;
  provider: "github" | "gitlab" | "bitbucket" | "azure" | "codecommit";
  hostUrl: string;
  username: string;
  authType: string;
  status: string;
  createdAt: string;
}

export interface RemoteRepoItem {
  fullName: string;
  cloneUrl: string;
  defaultBranch: string;
  isPrivate: boolean;
  description: string;
}

export interface PullRequestItem {
  id: string;
  repositoryId: string;
  hostingAccountId: string | null;
  providerPrNumber: number;
  title: string;
  authorHandle: string;
  sourceBranch: string;
  targetBranch: string;
  mergeBaseSha: string | null;
  status: "open" | "draft" | "merged" | "closed";
  htmlUrl: string;
  syncedAt: string;
}

export interface SubscriptionRecord {
  planTier: "free_hobby" | "pro" | "team";
  status: "active" | "trialing" | "past_due" | "canceled";
  amountCents: number;
  currency: string;
  currentPeriodEnd: string | null;
}

export interface ScannedRepo {
  path: string;
  name: string;
  defaultBranch: string;
  remoteUrl: string | null;
}

export interface WorkingTreeResponse {
  files: Array<{ path: string; status: string; staged: boolean }>;
  submodules: Array<{ path: string; sha: string; status: string; branch: string }>;
}

export interface WorktreeEntry {
  path: string;
  headSha: string;
  branch: string;
  isMain: boolean;
}

export interface ToastItem {
  id: string;
  kind: "info" | "success" | "error";
  message: string;
}

export interface CommandOutputEntry {
  id: string;
  time: string;
  command: string;
  summary: string;
  ok: boolean;
}

export interface UpdateCheckResult {
  currentVersion: string;
  latestVersion: string;
  updateAvailable: boolean;
  releaseUrl: string;
  releaseNotes: string;
  publishedAt: string | null;
  downloadUrl: string | null;
  assetName: string | null;
  assetSize: number | null;
  sha256: string | null;
  offline: boolean;
  error: string | null;
}

// Navigation, preferences & theme
export const activeScreen = signal<ScreenId>("S02");
export const themeMode = signal<"light" | "dark">("light");
export const preferences = signal<UserPreferences | null>(null);
export const preferencesModalOpen = signal<boolean>(false);
export const preferencesWizardMode = signal<boolean>(false);
export const discoverModalOpen = signal<boolean>(false);
export const welcomeModalOpen = signal<boolean>(false);
export const suppressedConfirmations = signal<Record<string, boolean>>({});
export const hasFolderPicker = signal<boolean>(false);
export const hostPlatform = signal<string>(
  typeof navigator !== "undefined" && /Win/i.test(navigator.platform || navigator.userAgent)
    ? "windows"
    : typeof navigator !== "undefined" && /Mac/i.test(navigator.platform || navigator.userAgent)
      ? "macos"
      : "linux"
);

export function isWindowsHost(): boolean {
  return hostPlatform.value === "windows";
}

export function joinHostPath(base: string, rel: string): string {
  const win = base.includes("\\") || isWindowsHost();
  const sep = win ? "\\" : "/";
  const cleanBase = base.replace(/[\\/]+$/, "");
  const cleanRel = rel.replace(/^[\\/]+/, "").replace(/[\\/]+/g, sep);
  return cleanRel ? `${cleanBase}${sep}${cleanRel}` : cleanBase;
}
export const diffLayout = signal<"unified" | "side_by_side">("unified");
export const diffWordWrap = signal<boolean>(true);

// Repositories & open tabs
export const repoGroups = signal<RepoGroup[]>([]);
export const repositories = signal<Repository[]>([]);
export const openTabIds = signal<string[]>([]);
export const activeRepoId = signal<string | null>(null);

// Active repo working tree & refs state
export const repoStatus = signal<RepoStatus | null>(null);
export const refsSummary = signal<RefsSummary | null>(null);
export const statusLoading = signal<boolean>(false);
export const statusError = signal<string | null>(null);

// Diff / Index Editor / Conflict / Blame selection state
export const selectedFilePath = signal<string | null>(null);
export const diffScope = signal<"wt" | "index">("wt");
export const diffData = signal<DiffResponse | null>(null);
export const diffLoading = signal<boolean>(false);
export const selectedDiffLineKeys = signal<Set<string>>(new Set());
export const indexEditorOpen = signal<boolean>(false);
export const conflictFilePath = signal<string | null>(null);
export const blameFilePath = signal<string | null>(null);
export const repoStashes = signal<StashEntry[]>([]);
export const repoWorktrees = signal<WorktreeEntry[]>([]);
export const fileCompareTarget = signal<{ path: string; sha?: string; scope?: "wt" | "index" } | null>(null);
export const applyStashModalIndex = signal<number | null>(null);
export const selectedStashIndex = signal<number | null>(null);
export const recentCommitMessages = signal<string[]>([]);
export const commandOutputs = signal<CommandOutputEntry[]>([]);
export const outputDrawerOpen = signal<boolean>(false);
export const searchReposModalOpen = signal<boolean>(false);
export const syncProgress = signal<{ op: "pull" | "fetch" | "push"; label: string } | null>(null);

// Bounded viewport ring buffer for Graph (max 3 viewports = 600 rows)
const MAX_RING_ROWS = 600;
export const graphRows = signal<GraphRow[]>([]);
export const graphOffset = signal<number>(0);
export const graphTotalRows = signal<number>(0);
export interface DockActionEvent {
  nonce: number;
  workspace: "standard" | "log" | "working_tree" | "all";
  type: "reset" | "focus" | "toggle";
  paneId?: string;
}
export const dockAction = signal<DockActionEvent | null>(null);

export function triggerDockAction(
  workspace: "standard" | "log" | "working_tree" | "all",
  type: "reset" | "focus" | "toggle",
  paneId?: string
): void {
  dockAction.value = { nonce: Date.now() + Math.random(), workspace, type, paneId };
}

export const graphSearchQuery = signal<string>("");
export const graphBranchFilter = signal<string>("");
export const checkedGraphRefs = signal<Set<string>>(new Set());
export const selectedCommitRow = signal<GraphRow | null>(null);
export const selectedCommitFile = signal<string | null>(null);
export const anchorCommitSha = signal<string | null>(null);
export const toolbarVisible = signal<boolean>(true);
export const draftCommitSummary = signal<string>("");

export interface MenuItemDef {
  id: string;
  label: string;
  shortcut?: string;
  disabled?: boolean;
  checked?: boolean;
  danger?: boolean;
  separator?: boolean;
  children?: MenuItemDef[];
  onSelect?: () => void;
}

export interface ContextMenuState {
  x: number;
  y: number;
  ariaLabel: string;
  items: MenuItemDef[];
}
export const contextMenuState = signal<ContextMenuState | null>(null);

export type ActionDialogKind =
  | { kind: "reset"; targetSha: string; label: string; advanced?: boolean }
  | { kind: "set_upstream"; branchName: string }
  | { kind: "rename_remote"; remoteName: string }
  | { kind: "rename_stash"; stashIndex: number; currentMessage: string }
  | { kind: "ignore_file"; relPath: string }
  | { kind: "rename_file"; relPath: string }
  | { kind: "add_group" }
  | { kind: "add_branch"; startPoint?: string }
  | { kind: "add_tag"; startPoint?: string }
  | { kind: "git_flow"; mode: "feature" | "release" | "hotfix" }
  | { kind: "edit_message"; currentMessage: string }
  | { kind: "push_to"; branchName?: string }
  | { kind: "repo_settings"; repoId: string }
  | { kind: "commit_compare"; leftRef: string; rightRef: string }
  | { kind: "reflog" }
  | { kind: "help_shortcuts" }
  | { kind: "confirm"; title: string; message: string; confirmLabel: string; onConfirm: () => unknown };
export const actionDialogState = signal<ActionDialogKind | null>(null);

export function askConfirm(
  title: string,
  message: string,
  confirmLabel: string,
  onConfirm: () => unknown
): void {
  actionDialogState.value = { kind: "confirm", title, message, confirmLabel, onConfirm };
}

export const uiTriggerEvent = signal<{ nonce: number; kind: string; payload?: unknown } | null>(null);
export function emitUiTrigger(kind: string, payload?: unknown): void {
  uiTriggerEvent.value = { nonce: Date.now() + Math.random(), kind, payload };
}

let graphReqSeq = 0;
export function nextGraphReqSeq(): number {
  graphReqSeq += 1;
  return graphReqSeq;
}

export function updateGraphRingBuffer(
  offset: number,
  totalRows: number,
  incoming: GraphRow[],
  reqSeq?: number
): void {
  if (reqSeq !== undefined && reqSeq !== graphReqSeq) return;
  graphTotalRows.value = totalRows;
  graphOffset.value = offset;
  graphRows.value =
    incoming.length >= MAX_RING_ROWS ? incoming.slice(0, MAX_RING_ROWS) : incoming;
}

export function clearRepoViewportState(): void {
  graphReqSeq += 1;
  repoStatus.value = null;
  refsSummary.value = null;
  statusError.value = null;
  selectedFilePath.value = null;
  conflictFilePath.value = null;
  blameFilePath.value = null;
  diffData.value = null;
  selectedDiffLineKeys.value = new Set();
  indexEditorOpen.value = false;
  repoStashes.value = [];
  repoWorktrees.value = [];
  fileCompareTarget.value = null;
  applyStashModalIndex.value = null;
  selectedStashIndex.value = null;
  graphRows.value = [];
  graphOffset.value = 0;
  graphTotalRows.value = 0;
  graphSearchQuery.value = "";
  graphBranchFilter.value = "";
  checkedGraphRefs.value = new Set();
  selectedCommitRow.value = null;
  selectedCommitFile.value = null;
  anchorCommitSha.value = null;
}

export function appendCommandOutput(command: string, summary: string, ok = true): void {
  const now = new Date();
  const time = now.toTimeString().slice(0, 8);
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  commandOutputs.value = [...commandOutputs.value.slice(-99), { id, time, command, summary, ok }];
}

export function clearCommandOutput(): void {
  commandOutputs.value = [];
}

export function recordCommitMessage(message: string): void {
  const trimmed = message.trim();
  if (!trimmed) return;
  recentCommitMessages.value = [
    trimmed,
    ...recentCommitMessages.value.filter((m) => m !== trimmed),
  ].slice(0, 12);
}

// Toasts
export const toasts = signal<ToastItem[]>([]);

export function pushToast(kind: ToastItem["kind"], message: string): void {
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  toasts.value = [...toasts.value.slice(-3), { id, kind, message }];
  setTimeout(() => dismissToast(id), kind === "error" ? 8000 : 3500);
}

export function dismissToast(id: string): void {
  toasts.value = toasts.value.filter((t) => t.id !== id);
}

export type AccentPresetId = "rust" | "classic" | "forest" | "violet" | "slate" | "custom";

export interface AccentPreset {
  id: Exclude<AccentPresetId, "custom">;
  label: string;
  light: string;
  dark: string;
  rowLight: string;
  rowDark: string;
}

export const ACCENT_PRESETS: AccentPreset[] = [
  { id: "rust", label: "RSGit Rust", light: "#b84414", dark: "#e06c3a", rowLight: "#fcede6", rowDark: "#382219" },
  { id: "classic", label: "Classic Blue", light: "#0b5cad", dark: "#4da3ff", rowLight: "#dcebfa", rowDark: "#1d2f45" },
  { id: "forest", label: "Emerald Forest", light: "#167342", dark: "#34b872", rowLight: "#e3f5ec", rowDark: "#1a3426" },
  { id: "violet", label: "Royal Indigo", light: "#6d28d9", dark: "#a78bfa", rowLight: "#ede9fe", rowDark: "#2c2246" },
  { id: "slate", label: "Monochrome Slate", light: "#334155", dark: "#94a3b8", rowLight: "#e2e8f0", rowDark: "#27303f" },
];

export interface JournalViewOptions {
  showIncomingCommits: boolean;
  showBranchLabels: boolean;
  showIdColumn: boolean;
  showDateColumn: boolean;
  personColumn: "author" | "committer" | "neither";
  authorFormat: "avatar" | "abbreviated" | "full" | "full_email";
  onlyIfChanged: boolean;
  compactHistory: boolean;
  commitLimit: number;
}

const DEFAULT_JOURNAL_OPTIONS: JournalViewOptions = {
  showIncomingCommits: true,
  showBranchLabels: true,
  showIdColumn: false,
  showDateColumn: true,
  personColumn: "author",
  authorFormat: "avatar",
  onlyIfChanged: false,
  compactHistory: false,
  commitLimit: 200,
};

function loadInitialJournalOptions(): JournalViewOptions {
  try {
    const raw = window.localStorage.getItem("hl.journalOpts");
    if (!raw) return DEFAULT_JOURNAL_OPTIONS;
    return { ...DEFAULT_JOURNAL_OPTIONS, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_JOURNAL_OPTIONS;
  }
}

export const journalOptions = signal<JournalViewOptions>(loadInitialJournalOptions());

export function updateJournalOptions(patch: Partial<JournalViewOptions>): void {
  const next = { ...journalOptions.value, ...patch };
  journalOptions.value = next;
  persistUiSetting("hl.journalOpts", next);
}

export interface SidebarTreeState {
  collapsedRepoFolders: string[];
  worktreesExpanded: boolean;
  collapsedBranchFolders: string[];
  collapsedTagFolders: string[];
  collapsedRemotes: string[];
  showLocalBranches: boolean;
  showRemotes: boolean;
  showTags: boolean;
  showWorktrees: boolean;
  showStashes: boolean;
  showOtherRefs: boolean;
}

const DEFAULT_SIDEBAR_TREE: SidebarTreeState = {
  collapsedRepoFolders: [],
  worktreesExpanded: true,
  collapsedBranchFolders: [],
  collapsedTagFolders: [],
  collapsedRemotes: [],
  showLocalBranches: true,
  showRemotes: false,
  showTags: true,
  showWorktrees: true,
  showStashes: true,
  showOtherRefs: false,
};

function loadInitialSidebarTree(): SidebarTreeState {
  try {
    const raw = window.localStorage.getItem("hl.sidebarTree");
    if (!raw) return DEFAULT_SIDEBAR_TREE;
    return { ...DEFAULT_SIDEBAR_TREE, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_SIDEBAR_TREE;
  }
}

export const sidebarTree = signal<SidebarTreeState>(loadInitialSidebarTree());

export function updateSidebarTree(patch: Partial<SidebarTreeState>): void {
  const next = { ...sidebarTree.value, ...patch };
  sidebarTree.value = next;
  persistUiSetting("hl.sidebarTree", next);
}

export const accentPreset = signal<AccentPresetId>(
  (() => {
    try {
      return (window.localStorage.getItem("hl.accentPreset") as AccentPresetId) || "classic";
    } catch {
      return "classic";
    }
  })()
);

export const customAccentHex = signal<string>(
  (() => {
    try {
      return window.localStorage.getItem("hl.accentCustom") || "#0b5cad";
    } catch {
      return "#0b5cad";
    }
  })()
);

function luminance(hex: string): number {
  const clean = hex.replace("#", "");
  if (clean.length !== 6) return 0;
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const toLin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * toLin(r) + 0.7152 * toLin(g) + 0.0722 * toLin(b);
}

/** Black or white, whichever is easier to read. At 0.179 both have a contrast of 4.58. */
export function pickContrastForeground(hex: string): string {
  return luminance(hex) > 0.179 ? "#000000" : "#ffffff";
}

export function applyAccentColors(): void {
  const root = document.documentElement;
  const isDark = themeMode.value === "dark";
  const id = accentPreset.value;
  if (id === "custom") {
    const hex = customAccentHex.value;
    root.style.setProperty("--color-accent", hex);
    root.style.setProperty("--color-on-accent", pickContrastForeground(hex));
    root.style.setProperty("--color-lane-1", hex);
    // Bright accents mix in less, so small text on a dark selected row stays readable.
    const darkMix = luminance(hex) > 0.28 ? 12 : 18;
    root.style.setProperty(
      "--wb-row-selected",
      isDark ? `color-mix(in srgb, ${hex} ${darkMix}%, #141211)` : `color-mix(in srgb, ${hex} 14%, #ffffff)`
    );
    return;
  }
  if (id === "rust") {
    root.style.removeProperty("--color-accent");
    root.style.removeProperty("--color-on-accent");
    root.style.removeProperty("--color-lane-1");
    root.style.removeProperty("--wb-row-selected");
    return;
  }
  const preset = ACCENT_PRESETS.find((p) => p.id === id) ?? ACCENT_PRESETS[0];
  const color = isDark ? preset.dark : preset.light;
  root.style.setProperty("--color-accent", color);
  root.style.setProperty("--color-on-accent", pickContrastForeground(color));
  root.style.setProperty("--color-lane-1", color);
  root.style.setProperty("--wb-row-selected", isDark ? preset.rowDark : preset.rowLight);
}

export function setAccentPreset(id: AccentPresetId, customHex?: string): void {
  accentPreset.value = id;
  if (customHex) {
    customAccentHex.value = customHex;
    persistUiSetting("hl.accentCustom", customHex);
  }
  persistUiSetting("hl.accentPreset", id);
  applyAccentColors();
}

export function applyTheme(theme: "system" | "light" | "dark"): void {
  const resolved =
    theme === "system"
      ? window.matchMedia("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "light"
      : theme;
  themeMode.value = resolved;
  document.documentElement.setAttribute("data-theme", resolved);
  applyAccentColors();
}

export function toggleTheme(): void {
  const next = themeMode.value === "light" ? "dark" : "light";
  themeMode.value = next;
  document.documentElement.setAttribute("data-theme", next);
  persistUiSetting("hl.theme", next);
  if (preferences.value) {
    preferences.value = { ...preferences.value, theme: next };
    themePrefWriter?.(preferences.value);
  }
  applyAccentColors();
}

export const settingsHydratedTick = signal<number>(0);

type SettingsWriter = (entries: Record<string, unknown>) => Promise<unknown>;
type ThemePrefWriter = (prefs: UserPreferences) => Promise<unknown>;

let uiSettingsWriter: SettingsWriter | null = null;
let themePrefWriter: ThemePrefWriter | null = null;
let pendingSettings: Record<string, unknown> = {};
let flushTimer: number | null = null;

export function registerSettingsPersistence(
  writer: SettingsWriter,
  prefWriter: ThemePrefWriter
): void {
  uiSettingsWriter = writer;
  themePrefWriter = prefWriter;
}

export function persistUiSetting(key: string, value: unknown): void {
  try {
    if (value === null || value === undefined) {
      window.localStorage.removeItem(key);
    } else if (typeof value === "string") {
      window.localStorage.setItem(key, value);
    } else {
      window.localStorage.setItem(key, JSON.stringify(value));
    }
  } catch {
    // ignore storage errors
  }

  if (!uiSettingsWriter) return;
  pendingSettings[key] = value === undefined ? null : value;
  if (flushTimer !== null) {
    window.clearTimeout(flushTimer);
  }
  flushTimer = window.setTimeout(() => {
    const batch = pendingSettings;
    pendingSettings = {};
    flushTimer = null;
    uiSettingsWriter?.(batch).catch(() => {});
  }, 120);
}

export function hydrateUiSettings(settings: Record<string, unknown>): void {
  for (const [key, val] of Object.entries(settings)) {
    try {
      if (val === null || val === undefined) {
        window.localStorage.removeItem(key);
      } else if (typeof val === "string") {
        window.localStorage.setItem(key, val);
      } else {
        window.localStorage.setItem(key, JSON.stringify(val));
      }
    } catch {
      // ignore storage errors
    }
  }

  if (typeof settings["hl.accentCustom"] === "string") {
    customAccentHex.value = settings["hl.accentCustom"];
  }
  if (typeof settings["hl.accentPreset"] === "string") {
    accentPreset.value = settings["hl.accentPreset"] as AccentPresetId;
  }
  if (typeof settings["hl.toolbarVisible"] === "boolean") {
    toolbarVisible.value = settings["hl.toolbarVisible"];
  }
  if (settings["hl.sidebarTree"] && typeof settings["hl.sidebarTree"] === "object") {
    sidebarTree.value = {
      ...DEFAULT_SIDEBAR_TREE,
      ...(settings["hl.sidebarTree"] as Partial<SidebarTreeState>),
    };
  }
  if (settings["hl.journalOpts"] && typeof settings["hl.journalOpts"] === "object") {
    journalOptions.value = {
      ...DEFAULT_JOURNAL_OPTIONS,
      ...(settings["hl.journalOpts"] as Partial<JournalViewOptions>),
    };
  }
  if (settings["hl.prefs.extended"] && typeof settings["hl.prefs.extended"] === "object") {
    import("./extendedPreferences").then(({ mergeExtendedPreferences, extendedPrefs, applyEditorPreferencesCss }) => {
      const merged = mergeExtendedPreferences(settings["hl.prefs.extended"]);
      extendedPrefs.value = merged;
      applyEditorPreferencesCss(merged);
    });
  }
  if (settings["hl.confirm"] && typeof settings["hl.confirm"] === "object") {
    suppressedConfirmations.value = settings["hl.confirm"] as Record<string, boolean>;
  }
  if (
    settings["hl.theme"] === "light" ||
    settings["hl.theme"] === "dark"
  ) {
    applyTheme(settings["hl.theme"]);
  } else {
    applyAccentColors();
  }
  settingsHydratedTick.value += 1;
}

export function isConfirmationSuppressed(key: string): boolean {
  return Boolean(suppressedConfirmations.value[key]);
}

export function suppressConfirmation(key: string): void {
  const next = { ...suppressedConfirmations.value, [key]: true };
  suppressedConfirmations.value = next;
  persistUiSetting("hl.confirm", next);
}

export function restoreAllConfirmations(): void {
  suppressedConfirmations.value = {};
  persistUiSetting("hl.confirm", {});
}
