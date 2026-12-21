export type PrefCategoryId =
  | "main_window"
  | "commands"
  | "standard_window"
  | "log_wt_window"
  | "log"
  | "background_commands"
  | "git_executable"
  | "git_config"
  | "authentication"
  | "user_interface"
  | "text_editors"
  | "spell_checker"
  | "keyboard_shortcuts"
  | "hosting_providers"
  | "tools"
  | "diff_tools"
  | "conflict_solvers"
  | "ai_integration"
  | "codex"
  | "claude"
  | "proxy"
  | "updates"
  | "privacy"
  | "low_level";

export interface PrefTreeNode {
  id: PrefCategoryId;
  label: string;
  parentId?: PrefCategoryId;
  depth: 0 | 1 | 2;
  keywords: string;
}

export const PREF_TREE: PrefTreeNode[] = [
  {
    id: "main_window",
    label: "Main Window",
    depth: 0,
    keywords: "perspective standard log graph working tree reopen startup discover wizard",
  },
  {
    id: "commands",
    label: "Commands",
    depth: 0,
    keywords: "commit whitespace commentchar push force tag refresh rename background checkout submodule",
  },
  {
    id: "standard_window",
    label: "Standard Window",
    parentId: "commands",
    depth: 1,
    keywords: "functionality basic advanced pull delete merged branch finish feature",
  },
  {
    id: "log_wt_window",
    label: "Log and Working Tree window",
    parentId: "commands",
    depth: 1,
    keywords: "commit view nothing staged untracked missing preselect tracking auto stash eol",
  },
  {
    id: "log",
    label: "Log",
    parentId: "log_wt_window",
    depth: 2,
    keywords: "stash pull request hosting integration multiple log windows",
  },
  {
    id: "background_commands",
    label: "Background Commands",
    parentId: "log_wt_window",
    depth: 2,
    keywords: "favorite local remote fetch idle garbage collector gc",
  },
  {
    id: "git_executable",
    label: "Git Executable",
    parentId: "commands",
    depth: 1,
    keywords: "bundled git path version lfs credential helper git-flow system",
  },
  {
    id: "git_config",
    label: "Git Config",
    parentId: "commands",
    depth: 1,
    keywords: "user name email fetch prune pull rebase push default credential helper signing gpg encoding tag grouping gitconfig",
  },
  {
    id: "authentication",
    label: "Authentication",
    parentId: "commands",
    depth: 1,
    keywords: "ssh client system openssh putty known credentials password vault master password",
  },
  {
    id: "user_interface",
    label: "User Interface",
    depth: 0,
    keywords: "language theme light dark accent color classic blue welcome dialog double click filename match smart upper date time format verbose restore confirmation",
  },
  {
    id: "text_editors",
    label: "Built-in Text Editors",
    parentId: "user_interface",
    depth: 1,
    keywords: "font family size fixed width highlight current line colors diff unified side by side word wrap move detection behavior tabs whitespace languages preview",
  },
  {
    id: "spell_checker",
    label: "Spell Checker",
    parentId: "user_interface",
    depth: 1,
    keywords: "dictionary en_us dic spell checker",
  },
  {
    id: "keyboard_shortcuts",
    label: "Keyboard Shortcuts",
    depth: 0,
    keywords: "shortcut keybinding hotkey accelerator assign reset",
  },
  {
    id: "hosting_providers",
    label: "Hosting Providers",
    depth: 0,
    keywords: "github gitlab bitbucket aws codecommit token pat host account pull request",
  },
  {
    id: "tools",
    label: "Tools",
    depth: 0,
    keywords: "external tools open file explorer terminal powershell vscode import export",
  },
  {
    id: "diff_tools",
    label: "Diff Tools",
    parentId: "tools",
    depth: 1,
    keywords: "external diff file pattern staged chooser compare",
  },
  {
    id: "conflict_solvers",
    label: "Conflict Solvers",
    parentId: "tools",
    depth: 1,
    keywords: "external conflict solver merge resolve pattern",
  },
  {
    id: "ai_integration",
    label: "AI Integration",
    depth: 0,
    keywords: "ai commit message codex claude enable",
  },
  {
    id: "codex",
    label: "Codex",
    parentId: "ai_integration",
    depth: 1,
    keywords: "codex auto configure sandbox worktree container",
  },
  {
    id: "claude",
    label: "Claude",
    parentId: "ai_integration",
    depth: 1,
    keywords: "claude auto configure sandbox worktree arguments container",
  },
  {
    id: "proxy",
    label: "Proxy",
    depth: 0,
    keywords: "proxy network http https system host port authentication",
  },
  {
    id: "updates",
    label: "rsgit Updates",
    depth: 0,
    keywords: "updates version check download release",
  },
  {
    id: "privacy",
    label: "Privacy",
    depth: 0,
    keywords: "privacy usage statistics redact logs",
  },
  {
    id: "low_level",
    label: "Low-level Properties",
    depth: 0,
    keywords: "low level system properties advanced override reset",
  },
];

export const SECTION_HEADER_STYLE = {
  fontSize: "13px",
  fontWeight: 600,
  margin: "0 0 8px 0",
  paddingBottom: "4px",
  borderBottom: "1px solid var(--color-border)",
  color: "var(--color-text)",
} as const;

export const CHECK_ROW_STYLE = {
  display: "flex",
  alignItems: "center",
  gap: "8px",
  fontSize: "12px",
  cursor: "pointer",
  color: "var(--color-text)",
} as const;
