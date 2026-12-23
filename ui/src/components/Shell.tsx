import type { ComponentChildren } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import {
  Archive,
  ArrowDown,
  ArrowUp,
  CheckSquare,
  Compass,
  FolderGit2,
  GitBranch,
  GitCommitHorizontal,
  GitMerge,
  GitPullRequest,
  History,
  LayoutGrid,
  Moon,
  Plus,
  RefreshCw,
  RotateCcw,
  Settings,
  SlidersHorizontal,
  Square,
  Sun,
  Terminal,
  TreePine,
  X,
} from "lucide-preact";
import {
  actionDialogState,
  activeRepoId,
  activeScreen,
  APP_NAME_WITH_VERSION,
  blameFilePath,
  clearCommandOutput,
  clearRepoViewportState,
  commandOutputs,
  discoverModalOpen,
  emitUiTrigger,
  fileCompareTarget,
  indexEditorOpen,
  isConfirmationSuppressed,
  openTabIds,
  outputDrawerOpen,
  preferencesModalOpen,
  refsSummary,
  repoStatus,
  repositories,
  selectedCommitRow,
  selectedFilePath,
  suppressConfirmation,
  syncProgress,
  themeMode,
  toggleTheme,
  toolbarVisible,
  triggerDockAction,
  type ScreenId,
} from "../state/store";
import { extendedPrefs, openPreferencesModal } from "../state/extendedPreferences";
import {
  confirmAbort,
  confirmDiscardFile,
  differentUpstream,
  refreshRepoSnapshot,
  runBatchStageOp,
  runMergeStateOp,
  runQuickStashAll,
  runSyncOp,
} from "../utils/dailyActions";
import { ContextMenuOverlay, TopMenuBar } from "./MenuSystem";
import { MenuActionDialogs } from "./MenuDialogs";
import { api } from "../api/client";
import { ApplyStashModal } from "./ApplyStashModal";
import { FileCompareModal } from "./FileCompareModal";
import { Button, Modal, StatusPill, ToastStack } from "./Primitives";
import { SearchReposModal } from "./SearchReposModal";
import { CommandOutputLog } from "./CommandOutputLog";
import { pushToast } from "../state/store";

const NAV_ITEMS: Array<{ id: ScreenId; label: string; icon: ComponentChildren }> = [
  { id: "S04", label: "Standard", icon: <GitCommitHorizontal size={13} /> },
  { id: "S05", label: "Working Tree", icon: <TreePine size={13} /> },
  { id: "S06", label: "Log / Graph", icon: <GitBranch size={13} /> },
  { id: "S10", label: "Conflicts", icon: <GitMerge size={13} /> },
  { id: "S11", label: "Blame", icon: <History size={13} /> },
  { id: "S12", label: "Stashes", icon: <Archive size={13} /> },
  { id: "S13", label: "PRs", icon: <GitPullRequest size={13} /> },
  { id: "S14", label: "Preferences", icon: <Settings size={13} /> },
];

export function Shell({
  onRefresh,
  onOpenClone,
  children,
}: {
  onRefresh: () => void;
  onOpenClone: () => void;
  children: ComponentChildren;
}) {
  const [busyRibbon, setBusyRibbon] = useState(false);
  const [pullModalOpen, setPullModalOpen] = useState(false);
  const [pushModalOpen, setPushModalOpen] = useState(false);
  const [syncRemote, setSyncRemote] = useState("origin");
  const [rebasePull, setRebasePull] = useState(false);
  const [forceWithLease, setForceWithLease] = useState(false);
  const [dontAskPushAgain, setDontAskPushAgain] = useState(false);
  const [windowMenuOpen, setWindowMenuOpen] = useState(false);

  const openRepos = openTabIds.value
    .map((id) => repositories.value.find((r) => r.id === id))
    .filter((r): r is NonNullable<typeof r> => Boolean(r));

  const activeRepo = repositories.value.find((r) => r.id === activeRepoId.value);
  const files = repoStatus.value?.files ?? [];
  const dirtyCount = files.length;
  const stagedCount = files.filter((f) => f.staged).length;
  const selectedFile = selectedFilePath.value;
  const selectedIsConflicted = Boolean(
    selectedFile && files.find((f) => f.path === selectedFile)?.conflicted
  );
  const remotes = refsSummary.value?.remotes?.length ? refsSummary.value.remotes : ["origin"];
  const currentBranch = repoStatus.value?.branch || activeRepo?.defaultBranch || "HEAD";
  const headUpstream = refsSummary.value?.localBranches.find((b) => b.isHead)?.upstream;
  const defaultRemote = remotes.find((r) => headUpstream?.startsWith(`${r}/`)) ?? remotes[0] ?? "origin";
  const pushUpstream = differentUpstream(refsSummary.value, currentBranch, syncRemote);

  const execSync = async (
    op: "fetch" | "pull" | "push",
    opts?: Parameters<typeof runSyncOp>[2]
  ) => {
    if (!activeRepo || busyRibbon) return;
    setBusyRibbon(true);
    try {
      await runSyncOp(activeRepo.id, op, opts);
    } finally {
      setBusyRibbon(false);
    }
  };

  const handlePullClick = () => {
    setSyncRemote(defaultRemote);
    setPullModalOpen(true);
  };

  const handlePushClick = () => {
    const skipConfirm =
      isConfirmationSuppressed("push") ||
      (() => {
        try {
          const val = localStorage.getItem("hl.push.skipConfirm");
          return val === "1" || val === "true";
        } catch {
          return false;
        }
      })();
    if (skipConfirm) {
      execSync("push", { remote: defaultRemote, branch: currentBranch });
      return;
    }
    setSyncRemote(defaultRemote);
    setForceWithLease(false);
    setDontAskPushAgain(false);
    setPushModalOpen(true);
  };

  const topbarRef = useRef<HTMLDivElement>(null);
  // Runs on every render: tabs, sync counts and the screen all change the widths.
  useLayoutEffect(() => {
    const fit = () => {
      const row = topbarRef.current;
      const tabs = row?.querySelector(".wb-tabbar");
      if (!row || !tabs) return;
      const scrolled = tabs.scrollLeft;
      row.classList.remove("compact");
      row.classList.toggle("compact", tabs.scrollWidth > tabs.clientWidth);
      tabs.scrollLeft = scrolled;
    };
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  });
  useLayoutEffect(() => {
    topbarRef.current
      ?.querySelector(".wb-tab.active")
      ?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [activeRepoId.value, activeScreen.value, openTabIds.value]);

  const closeRepoTab = (repoIdToClose: string) => {
    openTabIds.value = openTabIds.value.filter((id) => id !== repoIdToClose);
    if (activeRepoId.value === repoIdToClose) {
      clearRepoViewportState();
      const nextId = openTabIds.value[0] ?? null;
      activeRepoId.value = nextId;
      if (!nextId) activeScreen.value = "S02";
    }
  };

  useEffect(() => {
    const matchCombo = (e: KeyboardEvent, combo?: string): boolean => {
      if (!combo) return false;
      const parts = combo.split("+").map((p) => p.trim().toLowerCase());
      const needCtrl = parts.includes("ctrl");
      const needAlt = parts.includes("alt");
      const needShift = parts.includes("shift");
      const keyPart = parts.find((p) => !["ctrl", "alt", "shift", "meta"].includes(p));
      if (!keyPart) return false;
      return (
        (e.ctrlKey || e.metaKey) === needCtrl &&
        e.altKey === needAlt &&
        e.shiftKey === needShift &&
        e.key.toLowerCase() === keyPart
      );
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput = Boolean(
        target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT")
      );
      if (preferencesModalOpen.value) return;
      const sc = extendedPrefs.value.shortcuts;
      if (!inInput && matchCombo(e, sc["repo.refresh"] || "F5")) {
        e.preventDefault();
        if (activeRepoId.value) void refreshRepoSnapshot(activeRepoId.value);
        else onRefresh();
      } else if (matchCombo(e, sc["view.preferences"])) {
        e.preventDefault();
        openPreferencesModal("main_window");
      } else if (!inInput && matchCombo(e, sc["view.standard"])) {
        e.preventDefault();
        activeScreen.value = "S04";
      } else if (!inInput && matchCombo(e, sc["view.workingTree"])) {
        e.preventDefault();
        activeScreen.value = "S05";
      } else if (!inInput && matchCombo(e, sc["view.log"])) {
        e.preventDefault();
        activeScreen.value = "S06";
      } else if (!inInput && matchCombo(e, sc["view.toggleTheme"])) {
        e.preventDefault();
        toggleTheme();
      } else if (!inInput && matchCombo(e, sc["repo.stageAll"]) && activeRepoId.value) {
        e.preventDefault();
        void runBatchStageOp(activeRepoId.value, "stage_all");
      } else if (!inInput && matchCombo(e, sc["repo.unstageAll"]) && activeRepoId.value) {
        e.preventDefault();
        void runBatchStageOp(activeRepoId.value, "unstage_all");
      } else if (!inInput && matchCombo(e, sc["repo.pull"]) && activeRepoId.value) {
        e.preventDefault();
        handlePullClick();
      } else if (!inInput && matchCombo(e, sc["repo.push"]) && activeRepoId.value) {
        e.preventDefault();
        handlePushClick();
      } else if (e.key === "F6") {
        e.preventDefault();
        emitUiTrigger(e.shiftKey ? "prev_change" : "next_change");
      } else if (e.key === "F4" && selectedFilePath.value) {
        e.preventDefault();
        fileCompareTarget.value = {
          path: selectedFilePath.value,
          sha: e.shiftKey ? "HEAD" : undefined,
          scope: "wt",
        };
      } else if (e.altKey && e.key === "Enter" && activeRepoId.value) {
        e.preventDefault();
        actionDialogState.value = { kind: "repo_settings", repoId: activeRepoId.value };
      } else if (e.altKey && e.key === "ArrowUp") {
        e.preventDefault();
        emitUiTrigger("select_child_commit");
      } else if (e.altKey && e.key === "ArrowDown") {
        e.preventDefault();
        emitUiTrigger("select_parent_commit");
      } else if ((e.ctrlKey || e.metaKey) && !inInput) {
        const lower = e.key.toLowerCase();
        if (lower === "k" && !e.shiftKey && activeRepoId.value) {
          e.preventDefault();
          activeScreen.value = "S04";
          emitUiTrigger("focus_commit");
        } else if (lower === "k" && e.shiftKey && selectedCommitRow.value) {
          e.preventDefault();
          activeScreen.value = "S04";
          emitUiTrigger("focus_commit");
        } else if (lower === "o" && e.shiftKey) {
          e.preventDefault();
          onOpenClone();
        } else if (lower === "o" && !e.shiftKey) {
          e.preventDefault();
          activeScreen.value = "S02";
        } else if (lower === "f") {
          e.preventDefault();
          emitUiTrigger(activeScreen.value === "S06" ? "filter_commits" : "filter_files");
        } else if (lower === "l" && e.shiftKey && selectedFilePath.value) {
          e.preventDefault();
          blameFilePath.value = selectedFilePath.value;
          activeScreen.value = "S11";
        } else if (lower === "l" && !e.shiftKey && selectedFilePath.value) {
          e.preventDefault();
          activeScreen.value = "S06";
          emitUiTrigger("filter_commits", selectedFilePath.value);
        } else if (e.key === ",") {
          e.preventDefault();
          openPreferencesModal("main_window");
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onRefresh, onOpenClone]);

  useEffect(() => {
    document.title = activeRepo ? `${activeRepo.name} - ${APP_NAME_WITH_VERSION}` : APP_NAME_WITH_VERSION;
  }, [activeRepo?.name]);

  useEffect(() => {
    const id = activeRepoId.value;
    if (!id) return;
    const timer = window.setInterval(() => {
      if (document.hidden && !extendedPrefs.value.commands.refreshInBackground) return;
      if (extendedPrefs.value.backgroundCommands.fetchOpenWhenIdle) {
        void api.syncRepo(id, { op: "fetch" }).catch(() => {});
      }
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [activeRepoId.value]);

  const showRibbon = Boolean(
    activeRepo && activeScreen.value !== "S01" && activeScreen.value !== "S02"
  );

  return (
    <div className="wb-root">
      <header>
        {/* Row 1: Unified Application Menu + Workspace Switcher */}
        <TopMenuBar
          onCloseTab={closeRepoTab}
          onOpenClone={onOpenClone}
          rightSlot={
            <nav
              aria-label="Workspace views"
              style={{
                display: "flex",
                alignItems: "center",
                flexWrap: "nowrap",
                gap: "2px",
                flexShrink: 0,
              }}
            >
              {NAV_ITEMS.filter(
                (item) =>
                  extendedPrefs.value.standardWindow.functionality === "advanced" ||
                  item.id !== "S12"
              ).map((item) => {
                const active =
                  item.id === "S14"
                    ? preferencesModalOpen.value
                    : activeScreen.value === item.id;
                return (
                  <Button
                    key={item.id}
                    size="sm"
                    className="wb-toolbtn"
                    variant={active ? "primary" : "ghost"}
                    aria-label={item.label}
                    title={item.label}
                    onClick={() => {
                      if (item.id === "S14") {
                        openPreferencesModal("main_window");
                      } else {
                        activeScreen.value = item.id;
                      }
                    }}
                  >
                    {item.icon}
                    <span className="wb-view-label">{item.label}</span>
                  </Button>
                );
              })}
              <span className="wb-divider-v" aria-hidden="true" />
              <div style={{ position: "relative" }}>
                <Button
                  size="sm"
                  className="wb-toolbtn"
                  variant={windowMenuOpen ? "primary" : "ghost"}
                  aria-expanded={windowMenuOpen}
                  aria-haspopup="menu"
                  aria-label="Window layout menu"
                  title="Layout & Perspective"
                  onClick={() => setWindowMenuOpen((v) => !v)}
                >
                  <LayoutGrid size={13} />
                </Button>
                {windowMenuOpen ? (
                  <div
                    role="menu"
                    aria-label="Window perspectives and views"
                    style={{
                      position: "fixed",
                      right: "28px",
                      top: "30px",
                      minWidth: "210px",
                      background: "var(--color-surface-elevated)",
                      border: "1px solid var(--color-border)",
                      borderRadius: "var(--radius-sm)",
                      boxShadow: "0 8px 24px rgba(0,0,0,0.22)",
                      padding: "4px",
                      zIndex: 2000,
                      display: "flex",
                      flexDirection: "column",
                      gap: "2px",
                    }}
                  >
                    <button
                      type="button"
                      role="menuitem"
                      className="wb-btn wb-btn-ghost wb-file-row"
                      style={{ justifyContent: "flex-start", height: "24px", fontSize: "12px", padding: "0 8px" }}
                      onClick={() => {
                        activeScreen.value = "S04";
                        setWindowMenuOpen(false);
                      }}
                    >
                      Show Standard Window
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="wb-btn wb-btn-ghost wb-file-row"
                      style={{ justifyContent: "flex-start", height: "24px", fontSize: "12px", padding: "0 8px" }}
                      onClick={() => {
                        activeScreen.value = "S06";
                        setWindowMenuOpen(false);
                      }}
                    >
                      Show Log Graph Window
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      className="wb-btn wb-btn-ghost wb-file-row"
                      style={{ justifyContent: "flex-start", height: "24px", fontSize: "12px", padding: "0 8px" }}
                      onClick={() => {
                        activeScreen.value = "S05";
                        setWindowMenuOpen(false);
                      }}
                    >
                      Show Working Tree Window
                    </button>
                    <div style={{ borderTop: "1px solid var(--color-border)", margin: "2px 0" }} />
                    {(activeScreen.value === "S06"
                      ? [
                          { id: "repositories", label: "Toggle Repositories" },
                          { id: "branches", label: "Toggle Branches" },
                          { id: "graph", label: "Toggle Graph" },
                          { id: "commit", label: "Toggle Commit" },
                          { id: "commitFiles", label: "Toggle Changed Files" },
                          { id: "changes", label: "Toggle Changes" },
                          { id: "files", label: "Toggle Working Tree Files" },
                        ]
                      : [
                          { id: "repositories", label: "Toggle Repositories" },
                          { id: "branches", label: "Toggle Branches" },
                          { id: "files", label: "Toggle Files" },
                          { id: "journal", label: "Toggle Journal" },
                          { id: "changes", label: "Toggle Changes" },
                          { id: "commit", label: "Toggle Commit" },
                          { id: "output", label: "Toggle Output" },
                        ]
                    ).map((view) => (
                      <button
                        key={view.id}
                        type="button"
                        role="menuitem"
                        className="wb-btn wb-btn-ghost wb-file-row"
                        style={{ justifyContent: "flex-start", height: "22px", fontSize: "11.5px", padding: "0 8px" }}
                        onClick={() => {
                          const ws = activeScreen.value === "S06" ? "log" : "standard";
                          if (activeScreen.value !== "S04" && activeScreen.value !== "S06") {
                            activeScreen.value = "S04";
                          }
                          triggerDockAction(ws, "toggle", view.id);
                          setWindowMenuOpen(false);
                        }}
                      >
                        {view.label}
                      </button>
                    ))}
                    <div style={{ borderTop: "1px solid var(--color-border)", margin: "2px 0" }} />
                    <button
                      type="button"
                      role="menuitem"
                      className="wb-btn wb-btn-ghost wb-file-row"
                      style={{ justifyContent: "flex-start", height: "24px", fontSize: "12px", padding: "0 8px", fontWeight: 600 }}
                      onClick={() => {
                        triggerDockAction("all", "reset");
                        setWindowMenuOpen(false);
                        pushToast("success", "Perspective layout reset to default");
                      }}
                    >
                      Reset Perspective
                    </button>
                  </div>
                ) : null}
              </div>
              <Button
                size="sm"
                className="wb-toolbtn"
                variant="ghost"
                onClick={toggleTheme}
                aria-label="Toggle color theme"
              >
                {themeMode.value === "light" ? <Moon size={13} /> : <Sun size={13} />}
              </Button>
            </nav>
          }
        />

        {/* Row 2: Repo Tabs + Compact Inline Action Bar */}
        <div className="wb-topbar-row" ref={topbarRef}>
          <nav
            className="wb-tabbar"
            aria-label="Open repositories"
            onWheel={(e) => {
              if (!e.deltaX) e.currentTarget.scrollLeft += e.deltaY;
            }}
            style={{ background: "transparent", borderBottom: "none", height: "32px", minWidth: 0, flex: "1 1 auto" }}
          >
            <button
              type="button"
              aria-current={activeScreen.value === "S02" ? "page" : undefined}
              className={`wb-tab ${activeScreen.value === "S02" ? "active" : ""}`}
              onClick={() => {
                activeScreen.value = "S02";
              }}
            >
              <FolderGit2 size={13} />
              <span>Repositories</span>
            </button>

            {openRepos.map((repo) => {
              const isActive =
                activeRepoId.value === repo.id && activeScreen.value !== "S02";
              return (
                <div
                  key={repo.id}
                  style={{
                    display: "inline-flex",
                    alignItems: "stretch",
                    borderRight: "1px solid var(--wb-gutter)",
                  }}
                >
                  <button
                    type="button"
                    aria-current={isActive ? "page" : undefined}
                    className={`wb-tab ${isActive ? "active" : ""}`}
                    style={{ borderRight: "none", padding: "0 10px" }}
                    onClick={() => {
                      if (activeRepoId.value !== repo.id) {
                        clearRepoViewportState();
                        activeRepoId.value = repo.id;
                      }
                      if (activeScreen.value === "S02") {
                        activeScreen.value = "S04";
                      }
                    }}
                  >
                    <span
                      style={{
                        maxWidth: "150px",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                      }}
                    >
                      {repo.name}
                    </span>
                  </button>
                  <button
                    type="button"
                    aria-label={`Close ${repo.name}`}
                    className="wb-btn wb-btn-ghost"
                    style={{
                      padding: "0 4px",
                      height: "100%",
                      borderRadius: 0,
                      background: isActive ? "var(--color-bg)" : "transparent",
                    }}
                    onClick={() => closeRepoTab(repo.id)}
                  >
                    <X size={11} />
                  </button>
                </div>
              );
            })}

            <Button
              variant="ghost"
              size="sm"
              onClick={onOpenClone}
              aria-label="Add or clone repository"
              style={{ marginLeft: "2px", alignSelf: "center", height: "24px", padding: "0 6px" }}
            >
              <Plus size={13} />
            </Button>
          </nav>

          {showRibbon && activeRepo && toolbarVisible.value ? (
            <div className="wb-ribbon" role="toolbar" aria-label="Repository actions">
              <div className="wb-ribbon-group">
                <button
                  type="button"
                  className="wb-ribbon-btn"
                  aria-label="Pull"
                  title="Pull"
                  disabled={busyRibbon}
                  onClick={handlePullClick}
                >
                  <ArrowDown size={13} color={(repoStatus.value?.behind ?? 0) > 0 ? "var(--color-success)" : undefined} />
                  <span className="wb-ribbon-label">
                    Pull{(repoStatus.value?.behind ?? 0) > 0 ? ` (${repoStatus.value!.behind})` : ""}
                  </span>
                </button>
                <button
                  type="button"
                  className="wb-ribbon-btn"
                  aria-label="Fetch"
                  title="Fetch"
                  disabled={busyRibbon}
                  onClick={() => execSync("fetch", { remote: defaultRemote })}
                >
                  <RefreshCw size={13} />
                  <span className="wb-ribbon-label">Fetch</span>
                </button>
                <button
                  type="button"
                  className="wb-ribbon-btn"
                  aria-label="Push"
                  title="Push"
                  disabled={busyRibbon}
                  onClick={handlePushClick}
                >
                  <ArrowUp size={13} color={(repoStatus.value?.ahead ?? 0) > 0 ? "var(--color-accent)" : undefined} />
                  <span className="wb-ribbon-label">
                    Push{(repoStatus.value?.ahead ?? 0) > 0 ? ` (${repoStatus.value!.ahead})` : ""}
                  </span>
                </button>
              </div>

              <span className="wb-divider-v" aria-hidden="true" />

              <div className="wb-ribbon-group">
                <button
                  type="button"
                  className="wb-ribbon-btn"
                  aria-label="Stage All"
                  title="Stage All"
                  disabled={busyRibbon || dirtyCount === 0}
                  onClick={async () => {
                    setBusyRibbon(true);
                    try {
                      await runBatchStageOp(activeRepo.id, "stage_all");
                    } finally {
                      setBusyRibbon(false);
                    }
                  }}
                >
                  <CheckSquare size={13} />
                  <span className="wb-ribbon-label">Stage All</span>
                </button>
                <button
                  type="button"
                  className="wb-ribbon-btn"
                  aria-label="Index Editor"
                  title="Index Editor"
                  disabled={busyRibbon || !selectedFile || selectedIsConflicted}
                  onClick={() => {
                    if (selectedFile && !selectedIsConflicted) {
                      activeScreen.value = "S04";
                      indexEditorOpen.value = true;
                    }
                  }}
                >
                  <SlidersHorizontal size={13} />
                  <span className="wb-ribbon-label">Index Editor</span>
                </button>
                <button
                  type="button"
                  className="wb-ribbon-btn"
                  aria-label="Unstage All"
                  title="Unstage All"
                  disabled={busyRibbon || stagedCount === 0}
                  onClick={async () => {
                    setBusyRibbon(true);
                    try {
                      await runBatchStageOp(activeRepo.id, "unstage_all");
                    } finally {
                      setBusyRibbon(false);
                    }
                  }}
                >
                  <Square size={13} />
                  <span className="wb-ribbon-label">Unstage All</span>
                </button>
                <button
                  type="button"
                  className="wb-ribbon-btn"
                  aria-label="Discard"
                  title="Discard"
                  disabled={busyRibbon || !selectedFile || selectedIsConflicted}
                  onClick={() => {
                    if (selectedFile) confirmDiscardFile(activeRepo.id, selectedFile);
                  }}
                >
                  <RotateCcw size={13} />
                  <span className="wb-ribbon-label">Discard</span>
                </button>
                <button
                  type="button"
                  className="wb-ribbon-btn"
                  aria-label="Stash All"
                  title="Stash All"
                  disabled={busyRibbon || dirtyCount === 0}
                  onClick={() => runQuickStashAll(activeRepo.id)}
                >
                  <Archive size={13} />
                  <span className="wb-ribbon-label">Stash All</span>
                </button>
              </div>

              <span className="wb-divider-v" aria-hidden="true" />

              <div className="wb-ribbon-group">
                <button
                  type="button"
                  className="wb-ribbon-btn"
                  aria-label="Refresh"
                  title="Refresh"
                  onClick={onRefresh}
                >
                  <RefreshCw size={13} />
                  <span className="wb-ribbon-label">Refresh</span>
                </button>
                <button
                  type="button"
                  className={`wb-ribbon-btn ${outputDrawerOpen.value ? "active" : ""}`}
                  aria-label="Output"
                  title="Output"
                  onClick={() => {
                    outputDrawerOpen.value = !outputDrawerOpen.value;
                  }}
                >
                  <Terminal size={13} />
                  <span className="wb-ribbon-label">Output</span>
                </button>
                {extendedPrefs.value.mainWindow.showDiscoverButton ? (
                  <button
                    type="button"
                    className="wb-ribbon-btn"
                    aria-label="Discover"
                    title="Discover RSGit shortcuts and perspectives"
                    onClick={() => {
                      discoverModalOpen.value = true;
                    }}
                  >
                    <Compass size={13} />
                    <span className="wb-ribbon-label">Discover</span>
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>

        {syncProgress.value ? (
          <div className="wb-progress-strip" role="status" aria-live="polite">
            <div className="wb-progress-track" aria-hidden="true">
              <div className="wb-progress-bar" />
            </div>
            <span>{syncProgress.value.label}</span>
          </div>
        ) : null}

        {/* A pull can rebase or merge by itself; offer Abort only once it has stopped. */}
        {activeRepo && syncProgress.value?.op !== "pull" && ((refsSummary.value?.mergeState && refsSummary.value.mergeState !== "none") || files.some((f) => f.conflicted)) ? (
          <div
            role="status"
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "var(--space-2)",
              padding: "4px var(--space-3)",
              background: "var(--color-surface-selected)",
              borderBottom: "1px solid var(--wb-gutter)",
              fontSize: "12px",
              flexWrap: "wrap",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
              <StatusPill tone="danger">
                {(refsSummary.value?.mergeState && refsSummary.value.mergeState !== "none"
                  ? refsSummary.value.mergeState
                  : "conflict"
                ).toUpperCase()}{" "}
                IN PROGRESS
              </StatusPill>
              <span>
                {files.filter((f) => f.conflicted).length > 0
                  ? `${files.filter((f) => f.conflicted).length} conflicted file(s) remaining`
                  : "All conflicts resolved. Click Continue to finish"}
              </span>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
              {files.some((f) => f.conflicted) ? (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    activeScreen.value = "S10";
                  }}
                >
                  Resolve Conflicts
                </Button>
              ) : null}
              {refsSummary.value?.mergeState && refsSummary.value.mergeState !== "none" ? (
                <>
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={files.some((f) => f.conflicted)}
                    onClick={() => runMergeStateOp(activeRepo.id, "continue")}
                  >
                    Continue
                  </Button>
                  {refsSummary.value.mergeState === "rebase" ? (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => runMergeStateOp(activeRepo.id, "skip")}
                    >
                      Skip Commit
                    </Button>
                  ) : null}
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={() => confirmAbort(() => runMergeStateOp(activeRepo.id, "abort"))}
                  >
                    Abort
                  </Button>
                </>
              ) : null}
            </div>
          </div>
        ) : null}
      </header>

      {/* Main Content */}
      <main className="wb-main">{children}</main>

      {/* Collapsible Output Drawer when on non-Standard views or manually toggled */}
      {outputDrawerOpen.value ? (
        <section className="wb-output-drawer" aria-label="Command output">
          <div className="wb-pane-header">
            <span>Command Output ({commandOutputs.value.length})</span>
            <div style={{ display: "flex", gap: "var(--space-2)" }}>
              <Button size="sm" variant="ghost" style={{ height: "20px", fontSize: "11px" }} onClick={clearCommandOutput}>
                Clear
              </Button>
              <Button
                size="sm"
                variant="ghost"
                style={{ height: "20px", fontSize: "11px" }}
                onClick={() => {
                  outputDrawerOpen.value = false;
                }}
              >
                Close Output
              </Button>
            </div>
          </div>
          <CommandOutputLog
            entries={commandOutputs.value}
            emptyText="No Git commands executed yet."
            fontSize="var(--text-xs)"
          />
        </section>
      ) : null}

      {/* Status Bar */}
      <footer className="wb-statusbar" style={{ background: "var(--wb-chrome)" }}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: "var(--space-2)",
            minWidth: 0,
            flex: 1,
            overflow: "hidden",
            whiteSpace: "nowrap",
          }}
        >
          <span
            title={activeRepo ? `${activeRepo.name} (${activeRepo.localPath})` : "Ready"}
            style={{
              minWidth: 0,
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            {activeRepo
              ? `${activeRepo.name} (${activeRepo.localPath})`
              : "Ready"}
          </span>
          {repoStatus.value ? (
            <StatusPill tone="accent">{repoStatus.value.branch}</StatusPill>
          ) : null}
          {(repoStatus.value?.ahead ?? 0) > 0 ? (
            <StatusPill tone="accent">&uarr; {repoStatus.value!.ahead}</StatusPill>
          ) : null}
          {(repoStatus.value?.behind ?? 0) > 0 ? (
            <StatusPill tone="success">&darr; {repoStatus.value!.behind}</StatusPill>
          ) : null}
          {repoStatus.value && dirtyCount > 0 ? (
            <StatusPill>{dirtyCount} changed ({stagedCount} staged)</StatusPill>
          ) : null}
          {(repoStatus.value?.trackedCount ?? 0) > 0 ? (
            <span style={{ color: "var(--color-text-muted)", flexShrink: 0, whiteSpace: "nowrap" }}>
              {repoStatus.value!.trackedCount!.toLocaleString()} tracked
            </span>
          ) : null}
          {syncProgress.value ? (
            <StatusPill tone="accent">{syncProgress.value.label}</StatusPill>
          ) : null}
        </div>
        <span style={{ flexShrink: 0, whiteSpace: "nowrap" }}>
          {APP_NAME_WITH_VERSION} &middot; Rust Git Engine
        </span>
      </footer>

      {pullModalOpen && activeRepo ? (
        <Modal title="Pull Commits" onClose={() => { if (!busyRibbon) setPullModalOpen(false); }}>
          <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)" }}>
            <p style={{ margin: 0, fontSize: "var(--text-sm)", color: "var(--color-text-muted)" }}>
              Pull updates from remote into <strong>{currentBranch}</strong>, or fetch remote refs only.
            </p>
            <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-1)" }}>
              <label htmlFor="pull-remote" style={{ fontSize: "var(--text-sm)", fontWeight: 500 }}>Fetch From</label>
              <select
                id="pull-remote"
                className="wb-input wb-input-md"
                value={syncRemote}
                onChange={(e) => setSyncRemote((e.target as HTMLSelectElement).value)}
              >
                {remotes.map((r) => (
                  <option key={r} value={r}>{r}</option>
                ))}
              </select>
            </div>
            <label style={{ display: "flex", alignItems: "center", gap: "var(--space-2)", fontSize: "var(--text-sm)" }}>
              <input
                type="checkbox"
                checked={rebasePull}
                onChange={(e) => setRebasePull((e.target as HTMLInputElement).checked)}
              />
              <span>Rebase local commits instead of merge</span>
            </label>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: "var(--space-2)", marginTop: "var(--space-2)" }}>
              <Button variant="secondary" disabled={busyRibbon} onClick={() => setPullModalOpen(false)}>
                Cancel
              </Button>
              <Button
                variant="secondary"
                loading={busyRibbon}
                onClick={async () => {
                  setPullModalOpen(false);
                  await execSync("fetch", { remote: syncRemote });
                }}
              >
                Fetch Only
              </Button>
              <Button
                variant="primary"
                loading={busyRibbon}
                onClick={async () => {
                  setPullModalOpen(false);
                  await execSync("pull", { remote: syncRemote, branch: currentBranch, rebasePull });
                }}
              >
                Confirm Pull
              </Button>
            </div>
          </div>
        </Modal>
      ) : null}

      {pushModalOpen && activeRepo ? (
        <Modal title="Push Branch" onClose={() => { if (!busyRibbon) setPushModalOpen(false); }}>
          <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)" }}>
            <p style={{ margin: 0, fontSize: "var(--text-sm)" }}>
              Do you want to push branch <strong>{currentBranch}</strong> to <strong>{pushUpstream ?? syncRemote}</strong>?
            </p>
            <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-1)" }}>
              <label htmlFor="push-remote" style={{ fontSize: "var(--text-sm)", fontWeight: 500 }}>Remote</label>
              <select
                id="push-remote"
                className="wb-input wb-input-md"
                value={syncRemote}
                onChange={(e) => setSyncRemote((e.target as HTMLSelectElement).value)}
              >
                {remotes.map((r) => (
                  <option key={r} value={r}>{r}</option>
                ))}
              </select>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)", fontSize: "var(--text-sm)" }}>
              <label style={{ display: "flex", alignItems: "center", gap: "var(--space-2)" }}>
                <input
                  type="checkbox"
                  checked={forceWithLease}
                  onChange={(e) => setForceWithLease((e.target as HTMLInputElement).checked)}
                />
                <span>Force with lease (safe force push)</span>
              </label>
              <label style={{ display: "flex", alignItems: "center", gap: "var(--space-2)" }}>
                <input
                  type="checkbox"
                  checked={dontAskPushAgain}
                  onChange={(e) => setDontAskPushAgain((e.target as HTMLInputElement).checked)}
                />
                <span>Don&apos;t show again</span>
              </label>
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: "var(--space-2)", marginTop: "var(--space-2)" }}>
              <Button variant="secondary" disabled={busyRibbon} onClick={() => setPushModalOpen(false)}>
                Cancel
              </Button>
              <Button
                variant="primary"
                loading={busyRibbon}
                onClick={async () => {
                  if (dontAskPushAgain) {
                    suppressConfirmation("push");
                  }
                  setPushModalOpen(false);
                  await execSync("push", {
                    remote: syncRemote,
                    branch: currentBranch,
                    forceWithLease,
                    targetConfirmed: Boolean(pushUpstream),
                  });
                }}
              >
                Confirm Push
              </Button>
            </div>
          </div>
        </Modal>
      ) : null}

      {discoverModalOpen.value ? (
        <Modal
          title="Discover RSGit"
          onClose={() => {
            discoverModalOpen.value = false;
          }}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: "10px", fontSize: "12.5px" }}>
            <p style={{ margin: 0, color: "var(--color-text-muted)" }}>
              Quick tips for getting the most out of RSGit:
            </p>
            <ul style={{ margin: 0, paddingLeft: "18px", display: "flex", flexDirection: "column", gap: "4px" }}>
              <li><strong>Perspectives:</strong> Switch between <em>Standard</em>, <em>Working Tree</em>, and <em>Log / Graph</em> in the top-right toolbar.</li>
              <li><strong>Drag &amp; Drop Panes:</strong> Drag any pane tab onto another pane&apos;s edge or center to rearrange your layout.</li>
              <li><strong>Smart Filters:</strong> Enable <em>Smart upper case</em> in <em>Preferences &rarr; User Interface</em> to filter files like <code>FoB</code> &rarr; <code>FooBar</code>.</li>
              <li><strong>AI &amp; Tools:</strong> Configure Codex/Claude commit assistance and custom external tools inside <em>Preferences</em>.</li>
            </ul>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px", marginTop: "6px" }}>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  discoverModalOpen.value = false;
                  openPreferencesModal("main_window");
                }}
              >
                Open Preferences
              </Button>
              <Button
                size="sm"
                variant="primary"
                onClick={() => {
                  discoverModalOpen.value = false;
                }}
              >
                Close
              </Button>
            </div>
          </div>
        </Modal>
      ) : null}

      <FileCompareModal />
      <ApplyStashModal />
      <SearchReposModal />
      <ContextMenuOverlay />
      <MenuActionDialogs />
      <ToastStack />
    </div>
  );
}
