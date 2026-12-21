import { signal } from "@preact/signals";
import { hostPlatform, persistUiSetting, preferencesModalOpen } from "./store";

export interface ToolEntry {
  id: string;
  name: string;
  appliesTo: "all_files" | "all_dirs" | "all_entries";
  command: string;
  arguments: string;
}

export interface PatternToolEntry {
  id: string;
  pattern: string;
  command: string;
  arguments: string;
  builtIn?: boolean;
}

export interface SpellDictionaryEntry {
  id: string;
  name: string;
  file: string;
}

export interface LowLevelPropDef {
  key: string;
  type: "boolean" | "integer" | "string";
  defaultValue: string;
  description: string;
  requiresRestart?: boolean;
  min?: number;
  max?: number;
}

export interface ShortcutBinding {
  id: string;
  command: string;
  defaultShortcut: string;
  shortcut: string;
}

export interface ExtendedPreferences {
  mainWindow: {
    reopenLastRepos: boolean;
    showDiscoverButton: boolean;
  };
  commands: {
    showLineLengthGuides: boolean;
    trimCommitWhitespace: boolean;
    commentsInMessage: "use_as_is" | "ask" | "strip";
    allowModifyPushedCommits: boolean;
    modifyPushedScope: "feature_only" | "all";
    pushAllTags: boolean;
    detectRenames: boolean;
    detectUntrackedMissingRenames: boolean;
    warnSlowRenameDetection: boolean;
    refreshInBackground: boolean;
    warnSubmoduleConfigChanges: boolean;
  };
  standardWindow: {
    functionality: "basic" | "advanced";
    deleteMergedLocalBranches: boolean;
    finishFeatureDeleteBranch: boolean;
  };
  logAndWorkingTree: {
    unstageCommitMode: "ask" | "commit_all_except_untracked" | "commit_all_including_untracked";
    suggestAddUntracked: boolean;
    suggestRemoveMissing: boolean;
    preselectStaged: boolean;
    autoSetupTracking: boolean;
    autoStashOnFailedCommand: boolean;
    autoStashIncludeUntracked: boolean;
    distinguishEolChanges: boolean;
  };
  log: {
    allowAllOnStashAndPr: boolean;
    enableHostingIntegration: boolean;
    allowMultipleLogWindows: boolean;
  };
  backgroundCommands: {
    detectLocalFavoriteChanges: boolean;
    detectRemoteChanges: boolean;
    fetchClosedFavorites: boolean;
    fetchOpenWhenIdle: boolean;
    periodicGcWhenIdle: boolean;
  };
  gitExecutable: {
    mode: "bundled" | "system" | "custom";
    useInternalAuth: boolean;
    configureNewClonesCredentialHelper: boolean;
    useSystemGitFlow: boolean;
  };
  ui: {
    language: "en" | "ja" | "ru" | "zh";
    showWelcomeDialog: boolean;
    doubleClickFile: "show_changes_or_open" | "stage_toggle";
    fileNameMatch: "exact" | "ignore_case" | "smart_upper";
    dateFormat: "dd.MM.yyyy" | "yyyy-MM-dd" | "MM/dd/yyyy" | "dd/MM/yyyy";
    timeFormat: "hh:mm a" | "HH:mm" | "HH:mm:ss";
    showVerboseDate: boolean;
  };
  textEditors: {
    fontFamily: string;
    fontSize: number;
    fixedWidthOnly: boolean;
    highlightCurrentLine: boolean;
    previewLanguage: "c++" | "rust" | "typescript" | "json";
    tabSize: number;
    insertSpaces: boolean;
    showLineNumbers: boolean;
    showWhitespace: boolean;
    wordWrapLineLimit: number;
    scrollHorizontally: "none" | "line_start" | "change_offset";
    languageMappings: Array<{ pattern: string; language: string }>;
    colors: {
      textFg: string;
      gutterFg: string;
      currentLineBg: string;
      addedBg: string;
      removedBg: string;
      modifiedBg: string;
      conflictBg: string;
    };
  };
  spellChecker: {
    dictionaries: SpellDictionaryEntry[];
  };
  shortcuts: Record<string, string>;
  tools: ToolEntry[];
  diffTools: {
    entries: PatternToolEntry[];
    compareWithWorkingTreeEvenIfStaged: boolean;
    showChooserIfMultiple: boolean;
  };
  conflictSolvers: {
    entries: PatternToolEntry[];
    showResolveDialogForExternal: boolean;
  };
  ai: {
    enabled: boolean;
    activeProvider: "claude" | "codex";
    codex: {
      enabled: boolean;
      path: string;
      arguments: string;
      dedicatedWorktree: boolean;
      sandboxing: "none" | "workspace_write" | "workspace_offline";
      containerWorkDir: string;
      cleanupArgs: string;
    };
    claude: {
      enabled: boolean;
      path: string;
      newArguments: string;
      resumeArguments: string;
      dedicatedWorktree: boolean;
      sandboxing: "none" | "workspace_write" | "workspace_offline";
      cleanupArgs: string;
    };
  };
  proxy: {
    mode: "none" | "system" | "manual";
    host: string;
    port: number;
    useAuth: boolean;
    username: string;
  };
  updates: {
    mode: "auto" | "check_only" | "disabled";
    installMode: "in_place" | "user_dir";
    notifyAnnouncements: boolean;
    lastCheckedIso: string;
  };
  privacy: {
    sendUsageStats: boolean;
    redactPathsInLogs: boolean;
  };
  lowLevel: Record<string, string>;
}

export const LINUX_DEFAULT_TOOLS: ToolEntry[] = [
  {
    id: "open-file",
    name: "*Open File",
    appliesTo: "all_files",
    command: "xdg-open",
    arguments: "${filePath}",
  },
  {
    id: "open-explorer",
    name: "*Open in File Manager",
    appliesTo: "all_dirs",
    command: "xdg-open",
    arguments: "${filePath}",
  },
  {
    id: "open-terminal",
    name: "*Open in Terminal",
    appliesTo: "all_dirs",
    command: "x-terminal-emulator",
    arguments: "--working-directory=${repoDir}",
  },
  {
    id: "open-vscode",
    name: "*Open in VSCode",
    appliesTo: "all_entries",
    command: "code",
    arguments: "${filePath}",
  },
];

export const WINDOWS_DEFAULT_TOOLS: ToolEntry[] = [
  {
    id: "open-file",
    name: "*Open File",
    appliesTo: "all_files",
    command: "builtin:editor",
    arguments: "${filePath}",
  },
  {
    id: "open-explorer",
    name: "*Open in Explorer",
    appliesTo: "all_dirs",
    command: "builtin:explorer",
    arguments: "${repoDir}",
  },
  {
    id: "open-terminal",
    name: "*Open in Terminal",
    appliesTo: "all_dirs",
    command: "builtin:terminal",
    arguments: "${repoDir}",
  },
  {
    id: "open-powershell",
    name: "*Open in Powershell",
    appliesTo: "all_dirs",
    command: "builtin:powershell",
    arguments: "${repoDir}",
  },
  {
    id: "open-gitshell",
    name: "*Open in Git-Shell",
    appliesTo: "all_dirs",
    command: "builtin:git_shell",
    arguments: "--cd=${repoDir}",
  },
  {
    id: "reveal-explorer",
    name: "*Reveal in Explorer",
    appliesTo: "all_entries",
    command: "builtin:reveal_explorer",
    arguments: "${filePath}",
  },
  {
    id: "edit-file",
    name: "*Edit",
    appliesTo: "all_files",
    command: "builtin:editor",
    arguments: "${filePath}",
  },
  {
    id: "open-vscode",
    name: "*Open in VSCode",
    appliesTo: "all_entries",
    command: "builtin:vscode",
    arguments: "${filePath}",
  },
];

export function getDefaultToolsForPlatform(platform: string = hostPlatform.value): ToolEntry[] {
  if (platform === "windows") {
    return WINDOWS_DEFAULT_TOOLS.map((t) => ({ ...t }));
  }
  if (platform === "macos") {
    return LINUX_DEFAULT_TOOLS.map((t) =>
      t.command === "xdg-open"
        ? { ...t, command: "open" }
        : t.command === "x-terminal-emulator"
          ? { ...t, command: "open", arguments: "-a Terminal ${repoDir}" }
          : { ...t }
    );
  }
  return LINUX_DEFAULT_TOOLS.map((t) => ({ ...t }));
}

function isLegacyLinuxDefaultTools(tools: ToolEntry[]): boolean {
  if (tools.length === 0) return true;
  const openFile = tools.find((t) => t.id === "open-file");
  const openExp = tools.find((t) => t.id === "open-explorer");
  const openTerm = tools.find((t) => t.id === "open-terminal");
  const hasLegacyOpen =
    openFile?.command === "${rsgitDir}/bin/open" || openFile?.command === "xdg-open";
  const hasLinuxDefaults =
    openExp?.command === "xdg-open" || openTerm?.command === "x-terminal-emulator";
  return Boolean(hasLegacyOpen && hasLinuxDefaults);
}

export const DEFAULT_TOOLS: ToolEntry[] = getDefaultToolsForPlatform();

export const DEFAULT_SHORTCUT_DEFS: ShortcutBinding[] = [
  { id: "repo.addOrCreate", command: "Repository Add or Create...", defaultShortcut: "Ctrl+O", shortcut: "Ctrl+O" },
  { id: "repo.clone", command: "Clone...", defaultShortcut: "Ctrl+Shift+O", shortcut: "Ctrl+Shift+O" },
  { id: "repo.search", command: "Search for Repositories...", defaultShortcut: "Ctrl+Shift+F", shortcut: "Ctrl+Shift+F" },
  { id: "view.standard", command: "Open Standard Window", defaultShortcut: "Alt+1", shortcut: "Alt+1" },
  { id: "view.workingTree", command: "Open Working Tree", defaultShortcut: "Alt+2", shortcut: "Alt+2" },
  { id: "view.log", command: "Open Log / Graph", defaultShortcut: "Alt+3", shortcut: "Alt+3" },
  { id: "view.preferences", command: "Preferences...", defaultShortcut: "Alt+Enter", shortcut: "Alt+Enter" },
  { id: "repo.refresh", command: "Refresh", defaultShortcut: "F5", shortcut: "F5" },
  { id: "repo.commit", command: "Commit...", defaultShortcut: "Ctrl+K", shortcut: "Ctrl+K" },
  { id: "repo.pull", command: "Pull...", defaultShortcut: "Ctrl+T", shortcut: "Ctrl+T" },
  { id: "repo.push", command: "Push...", defaultShortcut: "Ctrl+P", shortcut: "Ctrl+P" },
  { id: "repo.stageAll", command: "Stage All", defaultShortcut: "Ctrl+Shift+A", shortcut: "Ctrl+Shift+A" },
  { id: "repo.unstageAll", command: "Unstage All", defaultShortcut: "Ctrl+Shift+U", shortcut: "Ctrl+Shift+U" },
  { id: "view.toggleTheme", command: "Toggle Light / Dark Theme", defaultShortcut: "Ctrl+Shift+D", shortcut: "Ctrl+Shift+D" },
];

export const LOW_LEVEL_PROPERTIES: LowLevelPropDef[] = [
  {
    key: "commit.lineLengthGuide.limit1",
    type: "integer",
    defaultValue: "50",
    min: 25,
    max: 200,
    description: "Recommended maximum length for the commit subject (line 1).",
  },
  {
    key: "commit.lineLengthGuide.limit3",
    type: "integer",
    defaultValue: "72",
    min: 25,
    max: 200,
    description: "Recommended maximum length for commit body lines (line 3+).",
  },
  {
    key: "commit.allowToCreateEmpty",
    type: "boolean",
    defaultValue: "false",
    description: "Allow creating empty commits in Log and Working Tree views.",
  },
  {
    key: "branch.delete.allowToDeleteCurrentBranch",
    type: "boolean",
    defaultValue: "false",
    description: "Allow deleting the currently checked-out branch without switching first.",
  },
  {
    key: "changes.wordWrap.lineCountLimit",
    type: "integer",
    defaultValue: "1000",
    min: 100,
    max: 50000,
    description: "Temporarily disable diff word-wrap for files exceeding this line count.",
  },
  {
    key: "cleanup.maxAllowedLooseObjects",
    type: "integer",
    defaultValue: "2000",
    min: 100,
    max: 100000,
    description: "Loose object threshold before background Git GC suggestion runs.",
  },
  {
    key: "log.file.followCopies",
    type: "boolean",
    defaultValue: "false",
    description: "Follow file copies as well as renames when inspecting file history.",
  },
  {
    key: "log.graph.refresh.commitLimit",
    type: "integer",
    defaultValue: "100000",
    min: 200,
    max: 100000,
    description: "Maximum number of commits cached in the Log graph arena.",
    requiresRestart: true,
  },
  {
    key: "ui.verboseDate.showDayForLastWeek",
    type: "boolean",
    defaultValue: "true",
    description: "Display weekday names for commits within the last 7 days.",
  },
  {
    key: "ui.verboseDate.showOnlyTimeForToday",
    type: "boolean",
    defaultValue: "true",
    description: "Display only time without date prefix for commits from today.",
  },
];

export const DEFAULT_EXTENDED_PREFERENCES: ExtendedPreferences = {
  mainWindow: {
    reopenLastRepos: true,
    showDiscoverButton: true,
  },
  commands: {
    showLineLengthGuides: false,
    trimCommitWhitespace: true,
    commentsInMessage: "ask",
    allowModifyPushedCommits: false,
    modifyPushedScope: "feature_only",
    pushAllTags: false,
    detectRenames: true,
    detectUntrackedMissingRenames: true,
    warnSlowRenameDetection: true,
    refreshInBackground: true,
    warnSubmoduleConfigChanges: true,
  },
  standardWindow: {
    functionality: "advanced",
    deleteMergedLocalBranches: false,
    finishFeatureDeleteBranch: true,
  },
  logAndWorkingTree: {
    unstageCommitMode: "ask",
    suggestAddUntracked: false,
    suggestRemoveMissing: true,
    preselectStaged: false,
    autoSetupTracking: true,
    autoStashOnFailedCommand: false,
    autoStashIncludeUntracked: false,
    distinguishEolChanges: false,
  },
  log: {
    allowAllOnStashAndPr: false,
    enableHostingIntegration: true,
    allowMultipleLogWindows: false,
  },
  backgroundCommands: {
    detectLocalFavoriteChanges: true,
    detectRemoteChanges: true,
    fetchClosedFavorites: false,
    fetchOpenWhenIdle: false,
    periodicGcWhenIdle: false,
  },
  gitExecutable: {
    mode: "system",
    useInternalAuth: false,
    configureNewClonesCredentialHelper: false,
    useSystemGitFlow: false,
  },
  ui: {
    language: "en",
    showWelcomeDialog: true,
    doubleClickFile: "show_changes_or_open",
    fileNameMatch: "ignore_case",
    dateFormat: "dd.MM.yyyy",
    timeFormat: "hh:mm a",
    showVerboseDate: true,
  },
  textEditors: {
    fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
    fontSize: 12,
    fixedWidthOnly: false,
    highlightCurrentLine: false,
    previewLanguage: "c++",
    tabSize: 4,
    insertSpaces: true,
    showLineNumbers: true,
    showWhitespace: false,
    wordWrapLineLimit: 1000,
    scrollHorizontally: "change_offset",
    languageMappings: [
      { pattern: "*.rs", language: "Rust" },
      { pattern: "*.ts,*.tsx", language: "TypeScript" },
      { pattern: "*.js,*.jsx", language: "JavaScript" },
      { pattern: "*.c,*.cpp,*.h,*.hpp", language: "C/C++" },
      { pattern: "*.json", language: "JSON" },
      { pattern: "*.md", language: "Markdown" },
    ],
    colors: {
      textFg: "",
      gutterFg: "",
      currentLineBg: "",
      addedBg: "",
      removedBg: "",
      modifiedBg: "",
      conflictBg: "",
    },
  },
  spellChecker: {
    dictionaries: [
      {
        id: "en_US",
        name: "en_US",
        file: "${rsgitDir}/dictionaries/en_US.dic",
      },
    ],
  },
  shortcuts: Object.fromEntries(DEFAULT_SHORTCUT_DEFS.map((s) => [s.id, s.shortcut])),
  tools: DEFAULT_TOOLS,
  diffTools: {
    entries: [{ id: "builtin-diff", pattern: "*", command: "Built-in file compare", arguments: "", builtIn: true }],
    compareWithWorkingTreeEvenIfStaged: false,
    showChooserIfMultiple: false,
  },
  conflictSolvers: {
    entries: [{ id: "builtin-conflict", pattern: "*", command: "Built-in Conflict Solver", arguments: "", builtIn: true }],
    showResolveDialogForExternal: true,
  },
  ai: {
    enabled: false,
    activeProvider: "claude",
    codex: {
      enabled: false,
      path: "",
      arguments: "",
      dedicatedWorktree: true,
      sandboxing: "workspace_offline",
      containerWorkDir: "",
      cleanupArgs: "",
    },
    claude: {
      enabled: false,
      path: "",
      newArguments: "--output-format stream-json --verbose",
      resumeArguments: "--output-format stream-json --verbose",
      dedicatedWorktree: true,
      sandboxing: "none",
      cleanupArgs: "",
    },
  },
  proxy: {
    mode: "system",
    host: "",
    port: 8080,
    useAuth: false,
    username: "",
  },
  updates: {
    mode: "check_only",
    installMode: "user_dir",
    notifyAnnouncements: false,
    lastCheckedIso: new Date().toISOString().slice(0, 10),
  },
  privacy: {
    sendUsageStats: false,
    redactPathsInLogs: false,
  },
  lowLevel: {},
};

const LEGACY_WIN_6_IDS = new Set([
  "open-file",
  "open-explorer",
  "open-terminal",
  "open-powershell",
  "open-gitshell",
  "open-vscode",
]);

export function applyPlatformToolDefaults(
  ext: ExtendedPreferences,
  platform: string = hostPlatform.value
): ExtendedPreferences {
  if (!Array.isArray(ext.tools) || ext.tools.length === 0) {
    return { ...ext, tools: getDefaultToolsForPlatform(platform) };
  }
  if (isLegacyLinuxDefaultTools(ext.tools) && (platform === "windows" || ext.tools.some((t) => t.command === "${rsgitDir}/bin/open"))) {
    return { ...ext, tools: getDefaultToolsForPlatform(platform) };
  }
  if (
    platform === "windows" &&
    ext.tools.length === 6 &&
    ext.tools.every((t) => LEGACY_WIN_6_IDS.has(t.id) && t.command.startsWith("builtin:"))
  ) {
    return { ...ext, tools: getDefaultToolsForPlatform("windows") };
  }
  return ext;
}

export function mergeExtendedPreferences(
  raw: unknown,
  platform: string = hostPlatform.value
): ExtendedPreferences {
  const src = (raw && typeof raw === "object" ? raw : {}) as Partial<ExtendedPreferences>;
  const mergedTools = Array.isArray(src.tools) ? src.tools : getDefaultToolsForPlatform(platform);
  return applyPlatformToolDefaults({
    mainWindow: { ...DEFAULT_EXTENDED_PREFERENCES.mainWindow, ...src.mainWindow },
    commands: { ...DEFAULT_EXTENDED_PREFERENCES.commands, ...src.commands },
    standardWindow: { ...DEFAULT_EXTENDED_PREFERENCES.standardWindow, ...src.standardWindow },
    logAndWorkingTree: { ...DEFAULT_EXTENDED_PREFERENCES.logAndWorkingTree, ...src.logAndWorkingTree },
    log: { ...DEFAULT_EXTENDED_PREFERENCES.log, ...src.log },
    backgroundCommands: { ...DEFAULT_EXTENDED_PREFERENCES.backgroundCommands, ...src.backgroundCommands },
    gitExecutable: { ...DEFAULT_EXTENDED_PREFERENCES.gitExecutable, ...src.gitExecutable },
    ui: { ...DEFAULT_EXTENDED_PREFERENCES.ui, ...src.ui },
    textEditors: {
      ...DEFAULT_EXTENDED_PREFERENCES.textEditors,
      ...src.textEditors,
      colors: {
        ...DEFAULT_EXTENDED_PREFERENCES.textEditors.colors,
        ...(src.textEditors?.colors ?? {}),
      },
      languageMappings: Array.isArray(src.textEditors?.languageMappings)
        ? src.textEditors.languageMappings
        : DEFAULT_EXTENDED_PREFERENCES.textEditors.languageMappings,
    },
    spellChecker: {
      dictionaries: Array.isArray(src.spellChecker?.dictionaries)
        ? src.spellChecker.dictionaries
        : DEFAULT_EXTENDED_PREFERENCES.spellChecker.dictionaries,
    },
    shortcuts: {
      ...DEFAULT_EXTENDED_PREFERENCES.shortcuts,
      ...(src.shortcuts ?? {}),
    },
    tools: mergedTools,
    diffTools: {
      ...DEFAULT_EXTENDED_PREFERENCES.diffTools,
      ...src.diffTools,
      entries: Array.isArray(src.diffTools?.entries)
        ? src.diffTools.entries
        : DEFAULT_EXTENDED_PREFERENCES.diffTools.entries,
    },
    conflictSolvers: {
      ...DEFAULT_EXTENDED_PREFERENCES.conflictSolvers,
      ...src.conflictSolvers,
      entries: Array.isArray(src.conflictSolvers?.entries)
        ? src.conflictSolvers.entries
        : DEFAULT_EXTENDED_PREFERENCES.conflictSolvers.entries,
    },
    ai: {
      ...DEFAULT_EXTENDED_PREFERENCES.ai,
      ...src.ai,
      codex: { ...DEFAULT_EXTENDED_PREFERENCES.ai.codex, ...(src.ai?.codex ?? {}) },
      claude: { ...DEFAULT_EXTENDED_PREFERENCES.ai.claude, ...(src.ai?.claude ?? {}) },
    },
    proxy: { ...DEFAULT_EXTENDED_PREFERENCES.proxy, ...src.proxy },
    updates: { ...DEFAULT_EXTENDED_PREFERENCES.updates, ...src.updates },
    privacy: { ...DEFAULT_EXTENDED_PREFERENCES.privacy, ...src.privacy },
    lowLevel: { ...(src.lowLevel ?? {}) },
  }, platform);
}

export const extendedPrefs = signal<ExtendedPreferences>(
  (() => {
    try {
      const saved = window.localStorage.getItem("hl.prefs.extended");
      if (saved) return mergeExtendedPreferences(JSON.parse(saved));
    } catch {
      // ignore invalid JSON
    }
    return DEFAULT_EXTENDED_PREFERENCES;
  })()
);

export function applyEditorPreferencesCss(ext: ExtendedPreferences): void {
  const root = document.documentElement;
  const ed = ext.textEditors;
  root.style.setProperty("--editor-font-family", ed.fontFamily || DEFAULT_EXTENDED_PREFERENCES.textEditors.fontFamily);
  root.style.setProperty("--editor-font-size", `${Math.max(9, Math.min(24, Number(ed.fontSize) || 12))}px`);
  root.style.setProperty("--editor-tab-size", String(Math.max(1, Math.min(16, Number(ed.tabSize) || 4))));

  const customVars: Array<[string, string]> = [
    ["--editor-text-fg", ed.colors.textFg],
    ["--editor-gutter-fg", ed.colors.gutterFg],
    ["--editor-current-line-bg", ed.colors.currentLineBg],
    ["--color-diff-add-bg", ed.colors.addedBg],
    ["--color-diff-del-bg", ed.colors.removedBg],
    ["--color-diff-mod-bg", ed.colors.modifiedBg],
    ["--color-diff-conflict-bg", ed.colors.conflictBg],
  ];
  for (const [cssVar, val] of customVars) {
    if (val && val.trim()) {
      root.style.setProperty(cssVar, val.trim());
    } else {
      root.style.removeProperty(cssVar);
    }
  }
}

export function saveExtendedPreferences(next: ExtendedPreferences): void {
  extendedPrefs.value = next;
  persistUiSetting("hl.prefs.extended", next);
  applyEditorPreferencesCss(next);
}

export const preferencesInitialCategory = signal<string>("main_window");

export function openPreferencesModal(category = "main_window"): void {
  preferencesInitialCategory.value = category;
  preferencesModalOpen.value = true;
}

export function getLowLevelProp(key: string): string {
  const ext = extendedPrefs.value;
  if (Object.prototype.hasOwnProperty.call(ext.lowLevel, key)) {
    return ext.lowLevel[key];
  }
  return LOW_LEVEL_PROPERTIES.find((d) => d.key === key)?.defaultValue ?? "";
}

export function getLowLevelBool(key: string): boolean {
  return getLowLevelProp(key).toLowerCase() === "true";
}

export function getLowLevelInt(key: string, fallback: number): number {
  const parsed = Number.parseInt(getLowLevelProp(key), 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}
