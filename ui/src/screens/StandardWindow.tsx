import { useEffect, useRef, useState } from "preact/hooks";
import {
  Archive,
  ChevronDown,
  ChevronUp,
  Columns2,
  GitMerge,
  Rows3,
  SlidersHorizontal,
} from "lucide-preact";
import { api } from "../api/client";
import { openLogWindow } from "../state/auth";
import {
  activeRepoId,
  activeScreen,
  appendCommandOutput,
  blameFilePath,
  clearCommandOutput,
  commandOutputs,
  conflictFilePath,
  contextMenuState,
  diffData,
  diffLayout,
  diffLoading,
  diffScope,
  diffWordWrap,
  draftCommitSummary,
  fileCompareTarget,
  graphBranchFilter,
  graphRows,
  graphSearchQuery,
  indexEditorOpen,
  journalOptions,
  nextGraphReqSeq,
  pushToast,
  recentCommitMessages,
  refsSummary,
  repoStatus,
  repositories,
  selectedCommitRow,
  selectedDiffLineKeys,
  selectedFilePath,
  statusError,
  statusLoading,
  triggerDockAction,
  uiTriggerEvent,
  updateGraphRingBuffer,
  type CommitDetails,
  type DiffResponse,
  type GraphRow,
} from "../state/store";
import { extendedPrefs } from "../state/extendedPreferences";
import { buildHunkPatch } from "../utils/patch";
import { humanFileState, matchesFileQuery, splitPath } from "../utils/format";
import { refreshRepoSnapshot, runQuickStashAll } from "../utils/dailyActions";
import { CommitComposer } from "../components/CommitComposer";
import { CommitGraphSvg, WorkingTreeRailSvg } from "../components/CommitGraphSvg";
import { CommitRowColumns } from "../components/CommitRowColumns";
import { DiffViewer } from "../components/DiffViewer";
import { CommandOutputLog } from "../components/CommandOutputLog";
import { DockWorkspace, type DockNode, type DockPaneDef } from "../components/DockWorkspace";
import { IndexEditorModal } from "../components/IndexEditorModal";
import { JournalOptionsMenu } from "../components/JournalOptionsMenu";
import { buildCommitContextMenu, buildFileContextMenu } from "../components/MenuSystem";
import { useBranchesPane, useRepositoriesPane } from "../components/RepoBranchSidebar";
import { Button, DiffStatPill } from "../components/Primitives";

type FileFilterKind = "all" | "modified" | "staged" | "untracked" | "conflicted";

export const DEFAULT_STANDARD_LAYOUT: DockNode = {
  id: "std-root",
  kind: "split",
  dir: "row",
  ratio: 0.18,
  a: {
    id: "std-left",
    kind: "split",
    dir: "col",
    ratio: 0.56,
    a: { id: "std-repos", kind: "tabs", tabs: ["repositories"], activeTab: "repositories" },
    b: { id: "std-branches", kind: "tabs", tabs: ["branches"], activeTab: "branches" },
  },
  b: {
    id: "std-main",
    kind: "split",
    dir: "row",
    ratio: 0.73,
    a: {
      id: "std-center",
      kind: "split",
      dir: "col",
      ratio: 0.46,
      a: { id: "std-files", kind: "tabs", tabs: ["files"], activeTab: "files" },
      b: { id: "std-bottom", kind: "tabs", tabs: ["journal", "changes"], activeTab: "journal" },
    },
    b: {
      id: "std-right",
      kind: "split",
      dir: "col",
      ratio: 0.44,
      a: { id: "std-commit", kind: "tabs", tabs: ["commit"], activeTab: "commit" },
      b: { id: "std-output", kind: "tabs", tabs: ["output"], activeTab: "output" },
    },
  },
};

export function StandardWindow({
  onSelectFile,
  onRefreshStatus,
}: {
  onSelectFile: (path: string, scope: "wt" | "index", hunkOffset?: number) => void;
  onRefreshStatus: () => void;
}) {
  const [commitMsg, setCommitMsg] = useState("");
  const [amend, setAmend] = useState(false);
  const [signOff, setSignOff] = useState(false);
  const [busyAction, setBusyAction] = useState(false);
  const [fileQuery, setFileQuery] = useState("");
  const [fileStateFilter, setFileStateFilter] = useState<FileFilterKind>("all");
  const [activeHunkCursor, setActiveHunkCursor] = useState(0);
  const [selectedJournalCommit, setSelectedJournalCommit] = useState<CommitDetails | null>(null);
  const [journalCommitFile, setJournalCommitFile] = useState<string | null>(null);
  const [journalCommitDiff, setJournalCommitDiff] = useState<DiffResponse | null>(null);
  const [journalDiffBusy, setJournalDiffBusy] = useState(false);
  const diffContainerRef = useRef<HTMLDivElement>(null);
  const fileFilterRef = useRef<HTMLInputElement>(null);
  const commitTextareaRef = useRef<HTMLTextAreaElement>(null);
  const repoId = activeRepoId.value;
  const repo = repositories.value.find((r) => r.id === repoId);

  useEffect(() => {
    setSelectedJournalCommit(null);
    setJournalCommitFile(null);
    setJournalCommitDiff(null);
  }, [repoId]);

  const loadJournalCommitFileDiff = async (oid: string, path: string, hunkOffset = 0) => {
    if (!repoId) return;
    setJournalDiffBusy(true);
    try {
      const res = await api.getCommitFileDiff(repoId, oid, path, hunkOffset);
      setJournalCommitDiff(res);
    } catch {
      setJournalCommitDiff(null);
    } finally {
      setJournalDiffBusy(false);
    }
  };

  const inspectJournalCommit = async (row: GraphRow) => {
    if (!repoId) return;
    selectedCommitRow.value = row;
    setActiveHunkCursor(0);
    setJournalDiffBusy(true);
    try {
      const details = await api.getCommitDetails(repoId, row.oid);
      setSelectedJournalCommit(details);
      const firstPath = details.files[0]?.path ?? null;
      setJournalCommitFile(firstPath);
      if (firstPath) {
        const res = await api.getCommitFileDiff(repoId, details.oid, firstPath, 0);
        setJournalCommitDiff(res);
      } else {
        setJournalCommitDiff(null);
      }
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : "Failed to load commit details");
    } finally {
      setJournalDiffBusy(false);
    }
  };

  useEffect(() => {
    if (draftCommitSummary.value) {
      setCommitMsg(draftCommitSummary.value);
      draftCommitSummary.value = "";
    }
  }, [draftCommitSummary.value]);

  useEffect(() => {
    const ev = uiTriggerEvent.value;
    if (!ev) return;
    if (ev.kind === "focus_commit") {
      triggerDockAction("standard", "focus", "commit");
      setTimeout(() => commitTextareaRef.current?.focus(), 0);
    } else if (ev.kind === "filter_files") {
      triggerDockAction("standard", "focus", "files");
      setTimeout(() => fileFilterRef.current?.focus(), 0);
    } else if (ev.kind === "prev_change" && diffData.value?.hunks.length) {
      const prev = Math.max(0, activeHunkCursor - 1);
      setActiveHunkCursor(prev);
      const h = diffData.value.hunks[prev];
      const el = diffContainerRef.current?.querySelector(`[data-hunk-idx="${h.index}"]`);
      if (el instanceof HTMLElement) el.scrollIntoView({ behavior: "smooth", block: "start" });
    } else if (ev.kind === "next_change" && diffData.value?.hunks.length) {
      const next = Math.min(diffData.value.hunks.length - 1, activeHunkCursor + 1);
      setActiveHunkCursor(next);
      const h = diffData.value.hunks[next];
      const el = diffContainerRef.current?.querySelector(`[data-hunk-idx="${h.index}"]`);
      if (el instanceof HTMLElement) el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [uiTriggerEvent.value]);

  const activeDiff = selectedJournalCommit ? journalCommitDiff : diffData.value;
  const activeDiffLoading = selectedJournalCommit ? journalDiffBusy : diffLoading.value;
  const activeChangesPath = selectedJournalCommit ? journalCommitFile : selectedFilePath.value;

  const jumpHunk = (delta: number) => {
    const hunks = activeDiff?.hunks ?? [];
    if (!hunks.length) return;
    const nextIdx = Math.max(0, Math.min(hunks.length - 1, activeHunkCursor + delta));
    setActiveHunkCursor(nextIdx);
    const el = diffContainerRef.current?.querySelector(`[data-hunk-idx="${hunks[nextIdx].index}"]`);
    if (el instanceof HTMLElement) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  const handleBranchOp = async (
    action: "create" | "checkout" | "rename" | "delete" | "merge" | "rebase" | "delete_tag",
    name: string,
    newName?: string
  ) => {
    if (!repoId || !name.trim()) return;
    setBusyAction(true);
    try {
      const res = await api.branchOp(repoId, { action, name, newName });
      refsSummary.value = res.refs;
      repoStatus.value = res.status;
      appendCommandOutput(`git ${action}`, res.summary || name, true);
      await refreshRepoSnapshot(repoId);
      if ((action === "merge" || action === "rebase") && (res.status.files.some((f) => f.conflicted) || res.refs.mergeState !== "none")) {
        conflictFilePath.value = res.status.files.find((f) => f.conflicted)?.path ?? null;
        activeScreen.value = "S10";
        pushToast("info", `${action} conflicts detected. Resolve files and click Continue`);
      } else {
        pushToast("success", res.summary || `${action}: ${name}`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Branch action failed";
      appendCommandOutput(`git ${action}`, msg, false);
      pushToast("error", msg);
    } finally {
      setBusyAction(false);
    }
  };

  const st = repoStatus.value;
  const files = st?.files ?? [];
  const stagedCount = files.filter((f) => f.staged).length;
  const hiddenCount = st?.hiddenCount ?? 0;

  const reposPane = useRepositoriesPane();
  const branchesPane = useBranchesPane({
    busy: busyAction,
    mode: "standard",
    onBranchOp: handleBranchOp,
    canQuickStash: files.length > 0,
    onQuickStash: () => repoId && runQuickStashAll(repoId),
  });

  if (!repoId || !repo) {
    return (
      <div
        style={{
          flex: 1,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          flexDirection: "column",
          gap: "var(--space-3)",
        }}
      >
        <p style={{ color: "var(--color-text-muted)" }}>
          Select or register a repository first.
        </p>
        <Button
          variant="primary"
          onClick={() => {
            activeScreen.value = "S02";
          }}
        >
          Go to Repositories
        </Button>
      </div>
    );
  }

  const fileCounts: Record<FileFilterKind, number> = {
    all: files.length,
    modified: files.filter((f) => f.unstaged && f.worktreeStatus !== "?").length,
    staged: stagedCount,
    untracked: files.filter((f) => f.worktreeStatus === "?").length,
    conflicted: files.filter((f) => f.conflicted).length,
  };

  const filteredFiles = files.filter((f) => {
    if (!matchesFileQuery(f.path, fileQuery)) return false;
    switch (fileStateFilter) {
      case "modified":
        return f.unstaged && f.worktreeStatus !== "?";
      case "staged":
        return f.staged;
      case "untracked":
        return f.worktreeStatus === "?";
      case "conflicted":
        return f.conflicted;
      default:
        return true;
    }
  });

  const messageHistoryOptions = Array.from(
    new Set([
      ...recentCommitMessages.value,
      ...graphRows.value.slice(0, 6).map((r) => r.subject),
    ])
  ).filter(Boolean);

  const runStage = async (
    path: string,
    action: "stage" | "unstage" | "discard",
    patch?: string
  ) => {
    setBusyAction(true);
    try {
      const res = await api.stageAction(repoId, { path, action, patch });
      repoStatus.value = res.status;
      selectedDiffLineKeys.value = new Set();
      appendCommandOutput(`git ${action}`, path, true);
      if (selectedFilePath.value === path) {
        onSelectFile(path, diffScope.value, diffData.value?.hunkOffset ?? 0);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Staging action failed";
      appendCommandOutput(`git ${action}`, msg, false);
      pushToast("error", msg);
    } finally {
      setBusyAction(false);
    }
  };

  const filteredCommitFiles = (selectedJournalCommit?.files ?? []).filter((f) =>
    matchesFileQuery(f.path, fileQuery)
  );

  const toggleLineSelection = (hunkIdx: number, lineIdx: number) => {
    const key = `${hunkIdx}:${lineIdx}`;
    const next = new Set(selectedDiffLineKeys.value);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    selectedDiffLineKeys.value = next;
  };

  const panes: Record<string, DockPaneDef> = {
    repositories: {
      id: "repositories",
      title: reposPane.title,
      headingLevel: 2,
      ariaLabel: "Repositories",
      actions: reposPane.actions,
      content: reposPane.content,
    },
    branches: {
      id: "branches",
      title: branchesPane.title,
      headingLevel: 2,
      ariaLabel: "Branches",
      actions: branchesPane.actions,
      content: branchesPane.content,
    },
    files: {
      id: "files",
      title: "Standard",
      headingLevel: 1,
      ariaLabel: "Changed files",
      actions: (
        <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
          {selectedJournalCommit ? (
            <>
              <span style={{ fontSize: "11px", fontWeight: 500 }}>
                Commit <span className="wb-mono">{selectedJournalCommit.shortOid}</span> ({filteredCommitFiles.length}/{selectedJournalCommit.files.length})
              </span>
              <Button
                size="sm"
                variant="secondary"
                style={{ height: "20px", padding: "0 6px", fontSize: "11px" }}
                onClick={() => {
                  setSelectedJournalCommit(null);
                  setJournalCommitFile(null);
                  setJournalCommitDiff(null);
                  selectedCommitRow.value = null;
                }}
              >
                Working Tree
              </Button>
            </>
          ) : (
            <>
              <span style={{ fontSize: "11px", fontWeight: 400 }}>
                Files ({filteredFiles.length}/{files.length})
              </span>
              {hiddenCount > 0 ? (
                <span
                  style={{ fontSize: "11px", color: "var(--color-text-muted)", whiteSpace: "nowrap" }}
                  title={`${(st?.trackedCount ?? hiddenCount).toLocaleString()} tracked files total`}
                >
                  {hiddenCount.toLocaleString()} {hiddenCount === 1 ? "file" : "files"} hidden
                </span>
              ) : null}
            </>
          )}
          <input
            ref={fileFilterRef}
            aria-label="Filter changed files"
            className="wb-input wb-input-sm"
            placeholder="Filter files..."
            value={fileQuery}
            onInput={(e) => setFileQuery((e.target as HTMLInputElement).value)}
            style={{ width: "120px", height: "20px", fontSize: "11px", padding: "0 6px" }}
          />
          {!selectedJournalCommit
            ? (["all", "modified", "staged", "untracked", "conflicted"] as const).map((kind) => (
                <Button
                  key={kind}
                  size="sm"
                  variant={fileStateFilter === kind ? "primary" : "ghost"}
                  style={{ height: "20px", padding: "0 5px", fontSize: "11px", textTransform: "capitalize" }}
                  onClick={() => setFileStateFilter(kind)}
                >
                  {kind}{fileCounts[kind] > 0 || kind === "all" ? ` (${fileCounts[kind]})` : ""}
                </Button>
              ))
            : null}
        </div>
      ),
      content: selectedJournalCommit ? (
        <div
          tabIndex={0}
          aria-label="Commit changed files list"
          style={{ flex: 1, overflowY: "auto", background: "var(--color-bg)" }}
        >
          {filteredCommitFiles.length === 0 ? (
            <div style={{ padding: "var(--space-4)", color: "var(--color-text-muted)", fontSize: "var(--text-sm)" }}>
              No changed files in commit {selectedJournalCommit.shortOid}.
            </div>
          ) : (
            <div>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "minmax(140px, 1.3fr) 76px auto minmax(90px, 1fr)",
                  gap: "6px",
                  padding: "3px var(--space-3)",
                  fontSize: "11px",
                  fontWeight: 500,
                  color: "var(--color-text-muted)",
                  borderBottom: "1px solid var(--wb-gutter)",
                  background: "var(--color-bg)",
                }}
              >
                <span>Name</span>
                <span>State</span>
                <span></span>
                <span>Relative Directory</span>
              </div>
              {filteredCommitFiles.map((f) => {
                const selected = journalCommitFile === f.path;
                const { name, dir } = splitPath(f.path);
                return (
                  <div
                    key={f.path}
                    className="wb-file-row"
                    style={{
                      display: "grid",
                      gridTemplateColumns: "minmax(140px, 1.3fr) 76px auto minmax(90px, 1fr)",
                      gap: "6px",
                      alignItems: "center",
                      padding: "1px var(--space-3)",
                      height: "22px",
                      background: selected ? "var(--wb-row-selected)" : "transparent",
                      fontSize: "12px",
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      contextMenuState.value = {
                        x: e.clientX,
                        y: e.clientY,
                        ariaLabel: `File ${f.path} menu`,
                        items: buildFileContextMenu(repo, f.path, {
                          sha: selectedJournalCommit.oid,
                        }),
                      };
                    }}
                    onDblClick={() => {
                      fileCompareTarget.value = {
                        path: f.path,
                        sha: selectedJournalCommit.oid,
                      };
                    }}
                  >
                    <button
                      type="button"
                      className="wb-btn wb-btn-ghost"
                      style={{
                        justifyContent: "flex-start",
                        padding: "0 4px 0 0",
                        height: "20px",
                        fontSize: "12px",
                        fontWeight: 400,
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                      title={f.path}
                      onClick={() => {
                        setActiveHunkCursor(0);
                        setJournalCommitFile(f.path);
                        triggerDockAction("standard", "focus", "changes");
                        void loadJournalCommitFileDiff(selectedJournalCommit.oid, f.path, 0);
                      }}
                    >
                      {name}
                    </button>
                    <span style={{ fontSize: "11px", color: "var(--color-accent)" }}>
                      {f.status === "M" ? "Modified" : f.status === "A" ? "Added" : f.status === "D" ? "Deleted" : f.status}
                    </span>
                    <DiffStatPill additions={f.additions} deletions={f.deletions} />
                    <span
                      style={{
                        fontSize: "11px",
                        color: "var(--color-text-muted)",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {dir}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <div
          tabIndex={0}
          aria-label="Changed files list"
          style={{ flex: 1, overflowY: "auto", background: "var(--color-bg)" }}
          onKeyDown={(e) => {
            if (!filteredFiles.length) return;
            const target = e.target as HTMLElement;
            if (target.tagName === "INPUT") return;
            const curIdx = filteredFiles.findIndex((f) => f.path === selectedFilePath.value);
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              const nextIdx =
                e.key === "ArrowDown"
                  ? curIdx < filteredFiles.length - 1 ? curIdx + 1 : 0
                  : curIdx > 0 ? curIdx - 1 : filteredFiles.length - 1;
              const nextFile = filteredFiles[nextIdx];
              if (nextFile && !nextFile.conflicted) {
                triggerDockAction("standard", "focus", "changes");
                onSelectFile(nextFile.path, nextFile.unstaged ? "wt" : "index", 0);
              }
            } else if (e.key === " " && curIdx >= 0 && target.tagName !== "BUTTON") {
              e.preventDefault();
              const curFile = filteredFiles[curIdx];
              runStage(curFile.path, curFile.staged ? "unstage" : "stage");
            }
          }}
        >
          {statusLoading.value ? (
            <div style={{ padding: "var(--space-3)", color: "var(--color-text-muted)", fontSize: "var(--text-sm)" }}>
              Scanning repository status...
            </div>
          ) : statusError.value ? (
            <div style={{ padding: "var(--space-3)", color: "var(--color-danger)", fontSize: "var(--text-sm)" }}>
              {statusError.value}
              <Button size="sm" variant="secondary" onClick={onRefreshStatus} style={{ marginLeft: "var(--space-2)" }}>
                Retry
              </Button>
            </div>
          ) : files.length === 0 ? (
            <div style={{ padding: "var(--space-4)", color: "var(--color-text-muted)", fontSize: "var(--text-sm)" }}>
              Working tree clean.
            </div>
          ) : filteredFiles.length === 0 ? (
            <div style={{ padding: "var(--space-4)", color: "var(--color-text-muted)", fontSize: "var(--text-sm)" }}>
              No files match current filter.
            </div>
          ) : (
            <div>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "24px minmax(140px, 1.3fr) 88px minmax(100px, 1fr) 44px",
                  padding: "3px var(--space-3)",
                  fontSize: "11px",
                  fontWeight: 500,
                  color: "var(--color-text-muted)",
                  borderBottom: "1px solid var(--wb-gutter)",
                  background: "var(--color-bg)",
                }}
              >
                <span>Stg</span>
                <span>Name</span>
                <span>State</span>
                <span>Relative Directory</span>
                <span>Edit</span>
              </div>
              {filteredFiles.map((f) => {
                const selected = selectedFilePath.value === f.path;
                const { name, dir } = splitPath(f.path);
                const stateInfo = humanFileState(f);
                return (
                  <div
                    key={f.path}
                    className="wb-file-row"
                    style={{
                      display: "grid",
                      gridTemplateColumns: "24px minmax(120px, 1.3fr) 82px auto minmax(70px, 1fr) 44px",
                      gap: "6px",
                      alignItems: "center",
                      padding: "1px var(--space-3)",
                      height: "22px",
                      background: selected ? "var(--wb-row-selected)" : "transparent",
                      fontSize: "12px",
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      selectedFilePath.value = f.path;
                      contextMenuState.value = {
                        x: e.clientX,
                        y: e.clientY,
                        ariaLabel: `File ${f.path} menu`,
                        items: buildFileContextMenu(repo, f.path, {
                          scope: f.unstaged ? "wt" : "index",
                        }),
                      };
                    }}
                    onDblClick={() => {
                      if (f.conflicted) {
                        conflictFilePath.value = f.path;
                        activeScreen.value = "S10";
                      } else if (extendedPrefs.value.ui.doubleClickFile === "stage_toggle") {
                        void runStage(f.path, f.staged ? "unstage" : "stage");
                      } else {
                        selectedFilePath.value = f.path;
                        fileCompareTarget.value = {
                          path: f.path,
                          scope:
                            extendedPrefs.value.diffTools.compareWithWorkingTreeEvenIfStaged
                              ? "wt"
                              : f.unstaged
                              ? "wt"
                              : "index",
                        };
                      }
                    }}
                  >
                    <input
                      type="checkbox"
                      checked={f.staged}
                      disabled={busyAction}
                      aria-label={`Stage ${f.path}`}
                      onChange={() => runStage(f.path, f.staged ? "unstage" : "stage")}
                    />
                    <button
                      type="button"
                      className="wb-btn wb-btn-ghost"
                      style={{
                        justifyContent: "flex-start",
                        padding: "0 4px 0 0",
                        height: "20px",
                        fontSize: "12px",
                        fontWeight: 400,
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                      title={f.path}
                      onClick={() => {
                        setActiveHunkCursor(0);
                        if (f.conflicted) {
                          conflictFilePath.value = f.path;
                          activeScreen.value = "S10";
                        } else {
                          triggerDockAction("standard", "focus", "changes");
                          onSelectFile(f.path, f.unstaged ? "wt" : "index", 0);
                        }
                      }}
                    >
                      {name}
                    </button>
                    <span style={{ fontSize: "11px", color: stateInfo.color }}>
                      {stateInfo.label}
                    </span>
                    <DiffStatPill additions={f.additions} deletions={f.deletions} />
                    <span
                      style={{
                        fontSize: "11px",
                        color: "var(--color-text-muted)",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {dir}
                    </span>
                    <div>
                      {!f.conflicted ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label="Open Index Editor"
                          title="Open Index Editor"
                          style={{ height: "18px", padding: "0 4px" }}
                          onClick={() => {
                            selectedFilePath.value = f.path;
                            indexEditorOpen.value = true;
                          }}
                        >
                          <SlidersHorizontal size={11} />
                        </Button>
                      ) : (
                        <Button
                          size="sm"
                          variant="danger"
                          aria-label="Solve conflict"
                          style={{ height: "18px", padding: "0 4px", fontSize: "10px" }}
                          onClick={() => {
                            conflictFilePath.value = f.path;
                            activeScreen.value = "S10";
                          }}
                        >
                          Solve
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ),
    },
    journal: {
      id: "journal",
      title: `Journal (${graphRows.value.length})`,
      headingLevel: null,
      ariaLabel: "Commit journal",
      actions: (
        <div style={{ display: "flex", alignItems: "center", gap: "4px" }}>
          <Button
            size="sm"
            variant="ghost"
            style={{ height: "20px", fontSize: "11px", padding: "0 6px" }}
            onClick={() => {
              activeScreen.value = "S06";
            }}
          >
            Open Full Log
          </Button>
          <JournalOptionsMenu
            onReloadGraph={(limit, incoming, compact) => {
              const seq = nextGraphReqSeq();
              api
                .getGraph(
                  repoId,
                  0,
                  limit ?? journalOptions.value.commitLimit,
                  graphSearchQuery.value || undefined,
                  graphBranchFilter.value || undefined,
                  incoming ?? journalOptions.value.showIncomingCommits,
                  compact ?? journalOptions.value.compactHistory
                )
                .then((res) => updateGraphRingBuffer(0, res.totalRows, res.rows, seq))
                .catch(() => {});
            }}
          />
        </div>
      ),
      content: (
        <div tabIndex={0} aria-label="Journal commits" style={{ flex: 1, overflowY: "auto", background: "var(--color-bg)" }}>
          <button
            type="button"
            onClick={() => {
              setSelectedJournalCommit(null);
              setJournalCommitFile(null);
              setJournalCommitDiff(null);
              selectedCommitRow.value = null;
            }}
            style={{
              width: "100%",
              display: "flex",
              alignItems: "center",
              gap: "8px",
              height: "22px",
              padding: "0 var(--space-3)",
              border: "none",
              borderBottom: "1px dashed var(--wb-gutter)",
              background: selectedJournalCommit === null ? "var(--wb-row-selected)" : "transparent",
              fontSize: "12px",
              color: "var(--color-text-muted)",
              fontStyle: "italic",
              textAlign: "left",
              cursor: "pointer",
            }}
          >
            <WorkingTreeRailSvg
              compact
              dirtyCount={files.length}
              headLane={graphRows.value[0]?.lane ?? 0}
            />
            <span>
              {files.length > 0
                ? `Working Tree (${files.length} uncommitted change${files.length === 1 ? "" : "s"})`
                : "Working Tree/Index (clean)"}
            </span>
          </button>

          {graphRows.value.slice(0, journalOptions.value.commitLimit).map((row, idx, arr) => {
            const isIncoming = row.syncKind === "incoming";
            const isOutgoing = row.syncKind === "outgoing";
            const isJournalSel = selectedJournalCommit?.oid === row.oid;
            const rowBg = isJournalSel
              ? "var(--wb-row-selected)"
              : isIncoming
                ? "var(--color-diff-add-bg)"
                : isOutgoing
                  ? "var(--color-surface-selected)"
                  : "transparent";
            return (
              <button
                key={row.oid}
                type="button"
                className="wb-history-row"
                onContextMenu={(e) => {
                  e.preventDefault();
                  selectedCommitRow.value = row;
                  contextMenuState.value = {
                    x: e.clientX,
                    y: e.clientY,
                    ariaLabel: `Commit ${row.shortOid} menu`,
                    items: buildCommitContextMenu(repoId, row),
                  };
                }}
                onClick={() => {
                  void inspectJournalCommit(row);
                }}
                onDblClick={() => {
                  if (repoId) openLogWindow(repoId, row.oid);
                }}
                style={{
                  width: "100%",
                  height: "22px",
                  display: "flex",
                  alignItems: "center",
                  gap: "8px",
                  padding: "0 var(--space-3)",
                  border: "none",
                  background: rowBg,
                  color: "var(--color-text)",
                  textAlign: "left",
                  cursor: "pointer",
                  fontSize: "12px",
                }}
              >
                <CommitGraphSvg
                  compact
                  row={row}
                  connectTopToWorkingTree={idx === 0 && row.isHead}
                />
                <CommitRowColumns row={row} prevRow={idx > 0 ? arr[idx - 1] : null} maxRefs={2} />
              </button>
            );
          })}
        </div>
      ),
    },
    changes: {
      id: "changes",
      title: `Changes${activeChangesPath ? ` (${splitPath(activeChangesPath).name})` : ""}`,
      headingLevel: null,
      ariaLabel: "Changes diff viewer",
      actions: activeChangesPath ? (
        <div style={{ display: "flex", gap: "3px", alignItems: "center" }}>
          <Button
            size="sm"
            variant="ghost"
            aria-label="Previous diff hunk"
            title="Go to previous change (Shift+F6)"
            style={{ height: "20px", padding: "0 4px" }}
            disabled={!activeDiff?.hunks.length}
            onClick={() => jumpHunk(-1)}
          >
            <ChevronUp size={12} />
          </Button>
          <Button
            size="sm"
            variant="ghost"
            aria-label="Next diff hunk"
            title="Go to next change (F6)"
            style={{ height: "20px", padding: "0 4px" }}
            disabled={!activeDiff?.hunks.length}
            onClick={() => jumpHunk(1)}
          >
            <ChevronDown size={12} />
          </Button>
          <Button
            size="sm"
            variant={diffLayout.value === "unified" ? "primary" : "ghost"}
            style={{ height: "20px", padding: "0 5px" }}
            onClick={() => { diffLayout.value = "unified"; }}
            title="Unified diff"
          >
            <Rows3 size={11} />
          </Button>
          <Button
            size="sm"
            variant={diffLayout.value === "side_by_side" ? "primary" : "ghost"}
            style={{ height: "20px", padding: "0 5px" }}
            onClick={() => { diffLayout.value = "side_by_side"; }}
            title="Side-by-side diff"
          >
            <Columns2 size={11} />
          </Button>
          <Button
            size="sm"
            variant={diffWordWrap.value ? "primary" : "ghost"}
            style={{ height: "20px", padding: "0 6px", fontSize: "11px" }}
            onClick={() => { diffWordWrap.value = !diffWordWrap.value; }}
          >
            Wrap
          </Button>
          {!selectedJournalCommit && selectedFilePath.value ? (
            <>
              <Button
                size="sm"
                variant={diffScope.value === "wt" ? "primary" : "ghost"}
                style={{ height: "20px", padding: "0 6px", fontSize: "11px" }}
                onClick={() => onSelectFile(selectedFilePath.value!, "wt", 0)}
              >
                WT vs Index
              </Button>
              <Button
                size="sm"
                variant={diffScope.value === "index" ? "primary" : "ghost"}
                style={{ height: "20px", padding: "0 6px", fontSize: "11px" }}
                onClick={() => onSelectFile(selectedFilePath.value!, "index", 0)}
              >
                Index vs HEAD
              </Button>
            </>
          ) : null}
          <Button
            size="sm"
            variant="ghost"
            style={{ height: "20px", padding: "0 6px", fontSize: "11px" }}
            onClick={() => {
              blameFilePath.value = activeChangesPath;
              activeScreen.value = "S11";
            }}
          >
            Blame
          </Button>
          {!selectedJournalCommit && selectedFilePath.value ? (
            <>
              <Button
                size="sm"
                variant="ghost"
                disabled={busyAction}
                style={{ height: "20px", padding: "0 6px", fontSize: "11px" }}
                onClick={async () => {
                  const targetPath = selectedFilePath.value!;
                  setBusyAction(true);
                  try {
                    const res = await api.createStash(repoId, {
                      paths: [targetPath],
                      includeUntracked: true,
                    });
                    repoStatus.value = res.status;
                    diffData.value = null;
                    selectedFilePath.value = null;
                    appendCommandOutput("git stash push --", targetPath, true);
                    pushToast("success", `Stashed ${targetPath}`);
                    await refreshRepoSnapshot(repoId);
                  } catch (err) {
                    pushToast("error", err instanceof Error ? err.message : "Stash file failed");
                  } finally {
                    setBusyAction(false);
                  }
                }}
              >
                <Archive size={11} />
                <span>Stash File</span>
              </Button>
              {files.find((f) => f.path === selectedFilePath.value)?.conflicted ? (
                <Button
                  size="sm"
                  variant="danger"
                  style={{ height: "20px", padding: "0 6px", fontSize: "11px" }}
                  onClick={() => {
                    conflictFilePath.value = selectedFilePath.value;
                    activeScreen.value = "S10";
                  }}
                >
                  <GitMerge size={11} />
                  <span>Resolve Conflict</span>
                </Button>
              ) : null}
            </>
          ) : null}
        </div>
      ) : null,
      content: (
        <div ref={diffContainerRef} tabIndex={0} aria-label="Changes diff content" style={{ flex: 1, overflowY: "auto", background: "var(--color-bg)" }}>
          <DiffViewer
            diff={activeDiff}
            loading={activeDiffLoading}
            layout={diffLayout.value}
            wordWrap={diffWordWrap.value}
            imageTarget={
              repoId && activeChangesPath
                ? selectedJournalCommit
                  ? { repoId, path: activeChangesPath, sha: selectedJournalCommit.oid }
                  : { repoId, path: activeChangesPath, scope: diffScope.value }
                : undefined
            }
            interactive={!selectedJournalCommit}
            isIndexScope={!selectedJournalCommit && diffScope.value === "index"}
            busy={busyAction}
            selectedLineKeys={selectedDiffLineKeys.value}
            onToggleLine={toggleLineSelection}
            onStageHunk={(hunk, onlySelected) => {
              if (!selectedFilePath.value || selectedJournalCommit) return;
              const patch = buildHunkPatch(
                selectedFilePath.value,
                hunk,
                onlySelected ? selectedDiffLineKeys.value : undefined,
                diffScope.value === "index"
              );
              if (patch) {
                runStage(
                  selectedFilePath.value,
                  diffScope.value === "index" ? "unstage" : "stage",
                  patch
                );
              }
            }}
            onPageHunks={(nextOffset) => {
              if (selectedJournalCommit && journalCommitFile) {
                void loadJournalCommitFileDiff(selectedJournalCommit.oid, journalCommitFile, nextOffset);
              } else if (selectedFilePath.value) {
                onSelectFile(selectedFilePath.value, diffScope.value, nextOffset);
              }
            }}
            emptyMessage="Click a file in Files to inspect changes or stage hunks."
          />
        </div>
      ),
    },
    commit: {
      id: "commit",
      title: "Commit",
      headingLevel: 2,
      ariaLabel: "Commit composer",
      actions: (
        <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
          <span style={{ fontSize: "11px" }}>{stagedCount} staged</span>
          {messageHistoryOptions.length > 0 ? (
            <select
              aria-label="Select recent commit message"
              className="wb-input wb-input-sm"
              value=""
              onChange={(e) => {
                const val = (e.target as HTMLSelectElement).value;
                if (val) setCommitMsg(val);
              }}
              style={{ width: "120px", height: "20px", fontSize: "11px", padding: "0 4px" }}
            >
              <option value="">Recent messages...</option>
              {messageHistoryOptions.map((m) => {
                const firstLine = m.replace(/\r\n/g, "\n").split("\n")[0].trim();
                const label = firstLine.length > 54 ? `${firstLine.slice(0, 53)}…` : firstLine;
                return (
                  <option key={m} value={m} title={m}>
                    {label}
                  </option>
                );
              })}
            </select>
          ) : null}
        </div>
      ),
      content: (
        <CommitComposer
          repoId={repoId}
          stagedCount={stagedCount}
          commitMsg={commitMsg}
          setCommitMsg={setCommitMsg}
          amend={amend}
          setAmend={setAmend}
          signOff={signOff}
          setSignOff={setSignOff}
          textareaRef={commitTextareaRef}
        />
      ),
    },
    output: {
      id: "output",
      title: `Output (${commandOutputs.value.length})`,
      headingLevel: 2,
      ariaLabel: "Output console",
      actions: (
        <Button size="sm" variant="ghost" style={{ height: "18px", padding: "0 6px", fontSize: "11px" }} onClick={clearCommandOutput}>
          Clear
        </Button>
      ),
      content: (
        <CommandOutputLog
          entries={commandOutputs.value}
          ariaLabel="Command output log"
        />
      ),
    },
  };

  return (
    <div style={{ flex: 1, display: "flex", minWidth: 0, minHeight: 0, overflow: "hidden", width: "100%" }}>
      <DockWorkspace
        workspaceKey="standard"
        defaultLayout={DEFAULT_STANDARD_LAYOUT}
        panes={panes}
      />

      <IndexEditorModal
        onSynced={(p) => {
          triggerDockAction("standard", "focus", "changes");
          onSelectFile(p, diffScope.value, 0);
        }}
      />
    </div>
  );
}
