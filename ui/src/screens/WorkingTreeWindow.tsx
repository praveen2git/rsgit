import { useEffect, useState } from "preact/hooks";
import {
  ChevronDown,
  ChevronRight,
  Columns2,
  Folder,
  FolderTree,
  GitBranch,
  Package,
  RefreshCw,
  Rows3,
  Trash2,
} from "lucide-preact";
import { api } from "../api/client";
import {
  activeRepoId,
  activeScreen,
  commandOutputs,
  conflictFilePath,
  contextMenuState,
  diffData,
  diffLayout,
  diffLoading,
  diffScope,
  diffWordWrap,
  fileCompareTarget,
  pushToast,
  repoStatus,
  repoWorktrees,
  repositories,
  selectedDiffLineKeys,
  selectedFilePath,
  type WorkingTreeResponse,
  type WorktreeEntry,
} from "../state/store";
import { extendedPrefs } from "../state/extendedPreferences";
import { buildHunkPatch } from "../utils/patch";
import { matchesFileQuery, splitPath } from "../utils/format";
import { CommitComposer } from "../components/CommitComposer";
import { DiffViewer } from "../components/DiffViewer";
import { CommandOutputLog } from "../components/CommandOutputLog";
import { DockWorkspace, type DockNode, type DockPaneDef } from "../components/DockWorkspace";
import { buildFileContextMenu } from "../components/MenuSystem";
import { useRepositoriesPane } from "../components/RepoBranchSidebar";
import { Button, DiffStatPill, Input, StatusPill } from "../components/Primitives";

export const DEFAULT_WT_LAYOUT: DockNode = {
  id: "wt-root",
  kind: "split",
  dir: "row",
  ratio: 0.19,
  a: {
    id: "wt-left",
    kind: "split",
    dir: "col",
    ratio: 0.44,
    a: { id: "wt-repos", kind: "tabs", tabs: ["repositories"], activeTab: "repositories" },
    b: { id: "wt-dirs", kind: "tabs", tabs: ["directories"], activeTab: "directories" },
  },
  b: {
    id: "wt-main",
    kind: "split",
    dir: "row",
    ratio: 0.71,
    a: {
      id: "wt-center",
      kind: "split",
      dir: "col",
      ratio: 0.48,
      a: { id: "wt-files", kind: "tabs", tabs: ["files"], activeTab: "files" },
      b: { id: "wt-changes", kind: "tabs", tabs: ["changes"], activeTab: "changes" },
    },
    b: {
      id: "wt-right",
      kind: "split",
      dir: "col",
      ratio: 0.44,
      a: { id: "wt-commit", kind: "tabs", tabs: ["commit"], activeTab: "commit" },
      b: { id: "wt-bottom-tabs", kind: "tabs", tabs: ["worktrees", "output"], activeTab: "worktrees" },
    },
  },
};

export function WorkingTreeWindow() {
  const repoId = activeRepoId.value;
  const repo = repositories.value.find((r) => r.id === repoId);
  const [tree, setTree] = useState<WorkingTreeResponse | null>(null);
  const [worktrees, setWorktrees] = useState<WorktreeEntry[]>([]);
  const [selectedDir, setSelectedDir] = useState<string>("");
  const [collapsedDirs, setCollapsedDirs] = useState<Set<string>>(new Set());
  const [onlyChanged, setOnlyChanged] = useState(false);
  const [filter, setFilter] = useState("");
  const [wtDest, setWtDest] = useState("");
  const [wtBranch, setWtBranch] = useState("");
  const [commitMsg, setCommitMsg] = useState("");
  const [amend, setAmend] = useState(false);
  const [signOff, setSignOff] = useState(false);
  const [busy, setBusy] = useState(false);

  const loadAll = () => {
    if (!repoId) return;
    api
      .getWorkingTree(repoId)
      .then(setTree)
      .catch((err) =>
        pushToast("error", err instanceof Error ? err.message : "Failed to load tree")
      );
    api
      .listWorktrees(repoId)
      .then((r) => {
        setWorktrees(r.worktrees);
        repoWorktrees.value = r.worktrees;
      })
      .catch(() => {});
  };

  useEffect(() => {
    setSelectedDir("");
    loadAll();
  }, [repoId]);

  if (!repoId || !repo) {
    return (
      <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center" }}>
        <Button variant="primary" onClick={() => { activeScreen.value = "S02"; }}>
          Open a repository first
        </Button>
      </div>
    );
  }

  const selectFileDiff = async (relPath: string, scope: "wt" | "index" = "wt", offset = 0) => {
    selectedFilePath.value = relPath;
    diffScope.value = scope;
    selectedDiffLineKeys.value = new Set();
    diffLoading.value = true;
    try {
      diffData.value = await api.getDiff(repoId, relPath, scope, offset, 50);
    } catch {
      diffData.value = null;
    } finally {
      diffLoading.value = false;
    }
  };

  const runStage = async (path: string, action: "stage" | "unstage", patch?: string) => {
    setBusy(true);
    try {
      const res = await api.stageAction(repoId, { path, action, patch });
      repoStatus.value = res.status;
      selectedDiffLineKeys.value = new Set();
      await selectFileDiff(path, diffScope.value, 0);
      loadAll();
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : "Stage failed");
    } finally {
      setBusy(false);
    }
  };

  const handleAddWorktree = async (e: Event) => {
    e.preventDefault();
    if (!wtDest.trim() || !wtBranch.trim()) return;
    setBusy(true);
    try {
      const res = await api.addWorktree(repoId, {
        destPath: wtDest,
        branchName: wtBranch,
      });
      setWorktrees(res.worktrees);
      repoWorktrees.value = res.worktrees;
      setWtDest("");
      setWtBranch("");
      pushToast("success", "Worktree created");
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : "Worktree add failed");
    } finally {
      setBusy(false);
    }
  };

  const dirSet = new Set<string>();
  for (const f of tree?.files ?? []) {
    const parts = f.path.split("/");
    for (let i = 1; i < parts.length; i++) {
      dirSet.add(parts.slice(0, i).join("/"));
    }
  }
  const sortedDirs = Array.from(dirSet).sort((a, b) => a.localeCompare(b));

  const statusByPath = new Map((repoStatus.value?.files ?? []).map((f) => [f.path, f]));
  const visibleFiles = (tree?.files ?? []).filter((f) => {
    if (selectedDir && !(f.path === selectedDir || f.path.startsWith(`${selectedDir}/`))) {
      return false;
    }
    if (onlyChanged && f.status === "clean") return false;
    if (!matchesFileQuery(f.path, filter)) return false;
    return true;
  });

  const reposPane = useRepositoriesPane();
  const stagedCount = (repoStatus.value?.files ?? []).filter((f) => f.staged).length;

  const panes: Record<string, DockPaneDef> = {
    repositories: {
      id: "repositories",
      title: reposPane.title,
      headingLevel: 2,
      ariaLabel: "Repositories",
      actions: reposPane.actions,
      content: reposPane.content,
    },
    directories: {
      id: "directories",
      title: `Directories (${sortedDirs.length + 1})`,
      headingLevel: 2,
      ariaLabel: "Directories",
      content: (
        <div style={{ flex: 1, overflowY: "auto", padding: "4px", background: "var(--color-bg)" }}>
          <button
            type="button"
            className="wb-btn wb-btn-ghost wb-file-row"
            style={{
              width: "100%",
              justifyContent: "flex-start",
              gap: "4px",
              height: "22px",
              padding: "0 6px",
              fontSize: "12px",
              fontWeight: selectedDir === "" ? 600 : 400,
              background: selectedDir === "" ? "var(--wb-row-selected)" : "transparent",
            }}
            onClick={() => setSelectedDir("")}
          >
            <FolderTree size={12} />
            <span>{repo.name} (all files)</span>
          </button>
          {sortedDirs.map((dirPath) => {
            const depth = dirPath.split("/").length - 1;
            const parent = depth > 0 ? dirPath.slice(0, dirPath.lastIndexOf("/")) : "";
            if (parent && collapsedDirs.has(parent)) return null;
            const hasSubdir = sortedDirs.some((d) => d.startsWith(`${dirPath}/`));
            const isCollapsed = collapsedDirs.has(dirPath);
            const dirName = dirPath.split("/").pop() || dirPath;
            return (
              <div
                key={dirPath}
                style={{
                  display: "flex",
                  alignItems: "center",
                  paddingLeft: `${10 + depth * 12}px`,
                }}
              >
                {hasSubdir ? (
                  <button
                    type="button"
                    aria-label={`Toggle directory ${dirPath}`}
                    className="wb-btn wb-btn-ghost"
                    style={{ width: "16px", height: "20px", padding: 0 }}
                    onClick={() => {
                      const next = new Set(collapsedDirs);
                      if (next.has(dirPath)) next.delete(dirPath);
                      else next.add(dirPath);
                      setCollapsedDirs(next);
                    }}
                  >
                    {isCollapsed ? <ChevronRight size={10} /> : <ChevronDown size={10} />}
                  </button>
                ) : (
                  <span style={{ width: "16px" }} />
                )}
                <button
                  type="button"
                  className="wb-btn wb-btn-ghost wb-file-row"
                  style={{
                    flex: 1,
                    minWidth: 0,
                    justifyContent: "flex-start",
                    gap: "4px",
                    height: "20px",
                    padding: "0 4px",
                    fontSize: "12px",
                    fontWeight: selectedDir === dirPath ? 600 : 400,
                    background: selectedDir === dirPath ? "var(--wb-row-selected)" : "transparent",
                  }}
                  onClick={() => setSelectedDir(dirPath)}
                >
                  <Folder size={11} />
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {dirName}
                  </span>
                </button>
              </div>
            );
          })}
        </div>
      ),
    },
    files: {
      id: "files",
      title: "Working Tree (S05)",
      headingLevel: 1,
      ariaLabel: "Working tree files",
      actions: (
        <div style={{ display: "flex", alignItems: "center", gap: "4px", flexWrap: "wrap" }}>
          <span style={{ fontSize: "11px" }}>
            ({visibleFiles.length}/{tree?.files.length ?? 0})
          </span>
          <Input
            size="sm"
            placeholder="Filter tracked and untracked files..."
            value={filter}
            style={{ width: "170px", height: "20px", fontSize: "11px", padding: "0 6px" }}
            onInput={(e) => setFilter((e.target as HTMLInputElement).value)}
          />
          <Button
            size="sm"
            variant={!onlyChanged ? "primary" : "ghost"}
            style={{ height: "20px", padding: "0 6px", fontSize: "11px" }}
            onClick={() => setOnlyChanged(false)}
          >
            All Files
          </Button>
          <Button
            size="sm"
            variant={onlyChanged ? "primary" : "ghost"}
            style={{ height: "20px", padding: "0 6px", fontSize: "11px" }}
            onClick={() => setOnlyChanged(true)}
          >
            Changed
          </Button>
        </div>
      ),
      content: (
        <div style={{ flex: 1, overflowY: "auto", background: "var(--color-bg)" }}>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "24px minmax(140px, 1.3fr) 88px minmax(100px, 1fr)",
              padding: "3px var(--space-3)",
              fontSize: "11px",
              color: "var(--color-text-muted)",
              borderBottom: "1px solid var(--wb-gutter)",
              background: "var(--wb-pane-header)",
            }}
          >
            <span />
            <span>Path</span>
            <span>State</span>
            <span>Directory</span>
          </div>
          {visibleFiles.map((f) => {
            const stItem = statusByPath.get(f.path);
            const isSel = selectedFilePath.value === f.path;
            const { dir } = splitPath(f.path);
            return (
              <div
                key={f.path}
                className="wb-file-row"
                style={{
                  display: "grid",
                  gridTemplateColumns: "24px minmax(120px, 1.3fr) 76px auto minmax(70px, 1fr)",
                  gap: "6px",
                  alignItems: "center",
                  padding: "1px var(--space-3)",
                  height: "22px",
                  fontSize: "12px",
                  background: isSel ? "var(--wb-row-selected)" : "transparent",
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  selectedFilePath.value = f.path;
                  contextMenuState.value = {
                    x: e.clientX,
                    y: e.clientY,
                    ariaLabel: `File ${f.path} menu`,
                    items: buildFileContextMenu(repo, f.path, {
                      scope: stItem?.staged && !stItem.unstaged ? "index" : "wt",
                    }),
                  };
                }}
                onDblClick={() => {
                  if (stItem?.conflicted) {
                    conflictFilePath.value = f.path;
                    activeScreen.value = "S10";
                  } else if (stItem && extendedPrefs.value.ui.doubleClickFile === "stage_toggle") {
                    void runStage(f.path, stItem.staged ? "unstage" : "stage");
                  } else {
                    fileCompareTarget.value = {
                      path: f.path,
                      scope:
                        extendedPrefs.value.diffTools.compareWithWorkingTreeEvenIfStaged
                          ? "wt"
                          : stItem?.unstaged
                          ? "wt"
                          : "index",
                    };
                  }
                }}
              >
                {stItem ? (
                  <input
                    type="checkbox"
                    checked={stItem.staged}
                    disabled={busy}
                    aria-label={`Stage ${f.path}`}
                    onChange={() => void runStage(f.path, stItem.staged ? "unstage" : "stage")}
                  />
                ) : (
                  <span />
                )}
                <button
                  type="button"
                  className="wb-btn wb-btn-ghost wb-mono"
                  style={{
                    justifyContent: "flex-start",
                    padding: "0 4px 0 0",
                    height: "20px",
                    fontSize: "var(--text-xs)",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                  onClick={() => void selectFileDiff(f.path, stItem?.staged && !stItem.unstaged ? "index" : "wt", 0)}
                >
                  {f.path}
                </button>
                <StatusPill tone={f.status === "clean" ? "neutral" : "accent"}>
                  {f.status}
                </StatusPill>
                <DiffStatPill additions={stItem?.additions} deletions={stItem?.deletions} />
                <span style={{ fontSize: "11px", color: "var(--color-text-muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {dir}
                </span>
              </div>
            );
          })}
        </div>
      ),
    },
    changes: {
      id: "changes",
      title: `Changes${selectedFilePath.value ? ` (${splitPath(selectedFilePath.value).name})` : ""}`,
      headingLevel: null,
      ariaLabel: "Working tree file changes",
      actions: (
        <div style={{ display: "flex", gap: "3px", alignItems: "center" }}>
          <Button
            size="sm"
            variant={diffLayout.value === "unified" ? "primary" : "ghost"}
            style={{ height: "20px", padding: "0 6px", fontSize: "11px" }}
            onClick={() => { diffLayout.value = "unified"; }}
          >
            <Rows3 size={11} />
            <span>Unified</span>
          </Button>
          <Button
            size="sm"
            variant={diffLayout.value === "side_by_side" ? "primary" : "ghost"}
            style={{ height: "20px", padding: "0 6px", fontSize: "11px" }}
            onClick={() => { diffLayout.value = "side_by_side"; }}
          >
            <Columns2 size={11} />
            <span>Side by Side</span>
          </Button>
          <Button
            size="sm"
            variant={diffWordWrap.value ? "primary" : "ghost"}
            style={{ height: "20px", padding: "0 6px", fontSize: "11px" }}
            onClick={() => { diffWordWrap.value = !diffWordWrap.value; }}
          >
            Word-Wrap
          </Button>
        </div>
      ),
      content: (
        <div style={{ flex: 1, overflowY: "auto", background: "var(--color-bg)" }}>
          <DiffViewer
            diff={diffData.value}
            loading={diffLoading.value}
            layout={diffLayout.value}
            wordWrap={diffWordWrap.value}
            imageTarget={
              repoId && selectedFilePath.value
                ? { repoId, path: selectedFilePath.value, scope: diffScope.value }
                : undefined
            }
            interactive
            isIndexScope={diffScope.value === "index"}
            busy={busy}
            selectedLineKeys={selectedDiffLineKeys.value}
            onToggleLine={(hunkIdx, lineIdx) => {
              const key = `${hunkIdx}:${lineIdx}`;
              const next = new Set(selectedDiffLineKeys.value);
              if (next.has(key)) next.delete(key);
              else next.add(key);
              selectedDiffLineKeys.value = next;
            }}
            onStageHunk={(hunk, onlySelected) => {
              if (!selectedFilePath.value) return;
              const patch = buildHunkPatch(
                selectedFilePath.value,
                hunk,
                onlySelected ? selectedDiffLineKeys.value : undefined,
                diffScope.value === "index"
              );
              if (patch) {
                void runStage(
                  selectedFilePath.value,
                  diffScope.value === "index" ? "unstage" : "stage",
                  patch
                );
              }
            }}
            onPageHunks={(nextOffset) => {
              if (selectedFilePath.value) {
                void selectFileDiff(selectedFilePath.value, diffScope.value, nextOffset);
              }
            }}
            emptyMessage="Select a modified file above to view changes and stage hunks."
          />
        </div>
      ),
    },
    commit: {
      id: "commit",
      title: `Commit (${stagedCount} staged)`,
      headingLevel: 2,
      ariaLabel: "Commit composer",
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
          onCommitted={loadAll}
        />
      ),
    },
    worktrees: {
      id: "worktrees",
      title: `Worktrees & Submodules (${worktrees.length})`,
      headingLevel: 2,
      ariaLabel: "Worktrees and Submodules",
      actions: (
        <Button
          size="sm"
          variant="ghost"
          loading={busy}
          style={{ height: "20px", padding: "0 6px", fontSize: "11px" }}
          onClick={async () => {
            setBusy(true);
            try {
              const res = await api.updateSubmodules(repoId);
              setTree(res.tree);
              pushToast("success", res.summary);
            } catch (err) {
              pushToast("error", err instanceof Error ? err.message : "Submodule update failed");
            } finally {
              setBusy(false);
            }
          }}
        >
          <RefreshCw size={11} />
          <span>Update Submodules</span>
        </Button>
      ),
      content: (
        <div style={{ flex: 1, overflowY: "auto", padding: "var(--space-2) var(--space-3)", background: "var(--color-bg)", display: "flex", flexDirection: "column", gap: "var(--space-3)" }}>
          <form onSubmit={(e) => void handleAddWorktree(e)} style={{ display: "grid", gridTemplateColumns: "1fr 110px auto", gap: "var(--space-2)" }}>
            <Input size="sm" placeholder="New worktree path..." value={wtDest} onInput={(e) => setWtDest((e.target as HTMLInputElement).value)} />
            <Input size="sm" placeholder="Branch..." value={wtBranch} onInput={(e) => setWtBranch((e.target as HTMLInputElement).value)} />
            <Button size="sm" type="submit" variant="primary" loading={busy} disabled={!wtDest.trim() || !wtBranch.trim()}>
              Add
            </Button>
          </form>
          {worktrees.map((w) => (
            <div key={w.path} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: "var(--text-xs)", gap: "var(--space-2)" }}>
              <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ display: "flex", alignItems: "center", gap: "var(--space-1)" }}>
                  <GitBranch size={11} />
                  <strong>{w.branch}</strong>
                  {w.isMain ? <StatusPill tone="accent">main</StatusPill> : null}
                </div>
                <div className="wb-mono" style={{ color: "var(--color-text-muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {w.path}
                </div>
              </div>
              {!w.isMain ? (
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`Remove worktree ${w.branch}`}
                  onClick={async () => {
                    const res = await api.removeWorktree(repoId, w.path);
                    setWorktrees(res.worktrees);
                    repoWorktrees.value = res.worktrees;
                    pushToast("info", `Removed worktree ${w.branch}`);
                  }}
                >
                  <Trash2 size={12} />
                </Button>
              ) : null}
            </div>
          ))}
          <div style={{ fontSize: "var(--text-xs)", fontWeight: 600, color: "var(--color-text-muted)", borderTop: "1px solid var(--color-border)", paddingTop: "6px" }}>
            SUBMODULES ({tree?.submodules.length ?? 0})
          </div>
          {!tree?.submodules.length ? (
            <div style={{ fontSize: "var(--text-xs)", color: "var(--color-text-muted)" }}>No submodules configured.</div>
          ) : (
            tree.submodules.map((s) => (
              <div key={s.path} style={{ display: "flex", alignItems: "center", gap: "var(--space-2)", fontSize: "var(--text-xs)" }}>
                <Package size={12} />
                <span className="wb-mono">{s.path}</span>
                <StatusPill>{s.status}</StatusPill>
              </div>
            ))
          )}
        </div>
      ),
    },
    output: {
      id: "output",
      title: `Output (${commandOutputs.value.length})`,
      headingLevel: 2,
      ariaLabel: "Command output",
      content: (
        <CommandOutputLog
          entries={commandOutputs.value}
          fontSize="11px"
        />
      ),
    },
  };

  return (
    <div style={{ flex: 1, display: "flex", minWidth: 0, minHeight: 0, overflow: "hidden", width: "100%" }}>
      <DockWorkspace
        workspaceKey="working_tree"
        defaultLayout={DEFAULT_WT_LAYOUT}
        panes={panes}
      />
    </div>
  );
}
