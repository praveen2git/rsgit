import { useEffect, useRef, useState } from "preact/hooks";
import {
  ChevronDown,
  ChevronUp,
  Columns2,
  GitBranch,
  Rows3,
  Search,
  Tag,
} from "lucide-preact";
import { api, repoRead } from "../api/client";
import {
  activeRepoId,
  activeScreen,
  appendCommandOutput,
  conflictFilePath,
  contextMenuState,
  fileCompareTarget,
  graphBranchFilter,
  graphOffset,
  graphRows,
  graphSearchQuery,
  graphTotalRows,
  journalOptions,
  nextGraphReqSeq,
  pushToast,
  refsSummary,
  repositories,
  repoStatus,
  selectedCommitFile as globalSelectedCommitFile,
  selectedCommitRow,
  selectedFilePath,
  triggerDockAction,
  uiTriggerEvent,
  updateGraphRingBuffer,
  type CommitDetails,
  type DiffResponse,
} from "../state/store";
import {
  authorBadgeColor,
  authorInitials,
  formatHumanTime,
  humanCommitFileStatus,
  humanFileState,
  splitPath,
} from "../utils/format";
import { refreshRepoSnapshot } from "../utils/dailyActions";
import { CommitGraphSvg, WorkingTreeRailSvg } from "../components/CommitGraphSvg";
import { CommitRowColumns } from "../components/CommitRowColumns";
import { DiffViewer } from "../components/DiffViewer";
import { DockWorkspace, type DockNode, type DockPaneDef } from "../components/DockWorkspace";
import { JournalOptionsMenu } from "../components/JournalOptionsMenu";
import { buildCommitContextMenu, buildFileContextMenu } from "../components/MenuSystem";
import { useBranchesPane, useRepositoriesPane } from "../components/RepoBranchSidebar";
import { Button, DiffStatPill, Input, StatusPill } from "../components/Primitives";

export const DEFAULT_LOG_LAYOUT: DockNode = {
  id: "log-root",
  kind: "split",
  dir: "row",
  ratio: 0.18,
  a: {
    id: "log-left",
    kind: "split",
    dir: "col",
    ratio: 0.36,
    a: { id: "log-repos", kind: "tabs", tabs: ["repositories"], activeTab: "repositories" },
    b: { id: "log-branches", kind: "tabs", tabs: ["branches"], activeTab: "branches" },
  },
  b: {
    id: "log-right-area",
    kind: "split",
    dir: "col",
    ratio: 0.53,
    a: {
      id: "log-top-diff",
      kind: "split",
      dir: "col",
      ratio: 0.41,
      a: {
        id: "log-files-tabs",
        kind: "tabs",
        tabs: ["files", "commitFiles"],
        activeTab: "commitFiles",
      },
      b: { id: "log-changes", kind: "tabs", tabs: ["changes"], activeTab: "changes" },
    },
    b: {
      id: "log-bottom",
      kind: "split",
      dir: "row",
      ratio: 0.72,
      a: { id: "log-graph", kind: "tabs", tabs: ["graph"], activeTab: "graph" },
      b: { id: "log-commit", kind: "tabs", tabs: ["commit"], activeTab: "commit" },
    },
  },
};

export function LogGraphWindow() {
  const repoId = activeRepoId.value;
  const query = graphSearchQuery.value;
  const branchFilter = graphBranchFilter.value;
  const [selectedCommit, setSelectedCommit] = useState<CommitDetails | null>(null);
  const [selectedCommitFile, setSelectedCommitFile] = useState<string | null>(null);
  const [commitDiff, setCommitDiff] = useState<DiffResponse | null>(null);
  const [diffBusy, setDiffBusy] = useState(false);
  const [diffLayoutMode, setDiffLayoutMode] = useState<"side_by_side" | "unified">("side_by_side");
  const [wordWrap, setWordWrap] = useState(true);
  const [hunkCursor, setHunkCursor] = useState(0);

  const [tagName, setTagName] = useState("");
  const [rebaseOnto, setRebaseOnto] = useState<string | null>(null);
  const [rebaseTodo, setRebaseTodo] = useState<
    Array<{ action: "pick" | "squash" | "fixup" | "drop"; sha: string; shortOid: string; subject: string }>
  >([]);
  const [busy, setBusy] = useState(false);
  const diffScrollRef = useRef<HTMLDivElement>(null);

  const loadCommitFileDiff = async (sha: string, path: string, offset = 0) => {
    if (!repoId) return;
    setSelectedCommitFile(path);
    globalSelectedCommitFile.value = path;
    setHunkCursor(0);
    setDiffBusy(true);
    try {
      const res = await api.getCommitFileDiff(repoId, sha, path, offset, 50);
      setCommitDiff(res);
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : "Failed to load commit file diff");
    } finally {
      setDiffBusy(false);
    }
  };

  const inspectCommit = async (oid: string) => {
    if (!repoId) return;
    const matchRow = graphRows.value.find((r) => r.oid === oid);
    if (matchRow) selectedCommitRow.value = matchRow;
    try {
      const details = await api.getCommitDetails(repoId, oid);
      setSelectedCommit(details);
      const firstFile = details.files[0]?.path ?? null;
      if (firstFile) {
        loadCommitFileDiff(details.oid, firstFile, 0);
      } else {
        setSelectedCommitFile(null);
        globalSelectedCommitFile.value = null;
        setCommitDiff(null);
      }
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : "Failed to load commit details");
    }
  };

  const loadSlice = (
    offset: number,
    q = graphSearchQuery.value,
    br = graphBranchFilter.value,
    limit = journalOptions.value.commitLimit,
    incoming = journalOptions.value.showIncomingCommits,
    compact = journalOptions.value.compactHistory
  ) => {
    if (!repoId) return;
    const seq = nextGraphReqSeq();
    api
      .getGraph(repoId, offset, limit, q, br, incoming, compact)
      .then((res) => updateGraphRingBuffer(offset, res.totalRows, res.rows, seq))
      .catch((err) =>
        pushToast("error", err instanceof Error ? err.message : "Failed to load graph")
      );
  };

  useEffect(() => {
    loadSlice(0);
    setSelectedCommit(null);
    setSelectedCommitFile(null);
    globalSelectedCommitFile.value = null;
    setCommitDiff(null);
    if (repoId) {
      repoRead(repoId, () => api.getRefs(repoId)).then((r) => { refsSummary.value = r; }).catch(() => {});
    }
  }, [repoId]);

  useEffect(() => {
    const ev = uiTriggerEvent.value;
    if (!ev || !repoId) return;
    if (ev.kind === "reload_graph") {
      loadSlice(0, graphSearchQuery.value, graphBranchFilter.value);
    } else if (ev.kind === "filter_commits") {
      if (typeof ev.payload === "string") {
        graphSearchQuery.value = ev.payload;
        loadSlice(0, ev.payload, graphBranchFilter.value);
      }
    } else if (ev.kind === "reveal_commit" && typeof ev.payload === "string") {
      void inspectCommit(ev.payload);
    } else if (ev.kind === "select_parent_commit" && selectedCommit?.parents?.[0]) {
      void inspectCommit(selectedCommit.parents[0]);
    } else if (ev.kind === "select_child_commit" && selectedCommit?.children?.[0]) {
      void inspectCommit(selectedCommit.children[0]);
    } else if (ev.kind === "open_rebase" && typeof ev.payload === "string") {
      const baseIdx = graphRows.value.findIndex((r) => r.oid === ev.payload);
      if (baseIdx > 0) {
        const commitsAbove = graphRows.value.slice(0, baseIdx).reverse();
        setRebaseOnto(ev.payload);
        setRebaseTodo(
          commitsAbove.map((r) => ({
            action: "pick",
            sha: r.oid,
            shortOid: r.shortOid,
            subject: r.subject,
          }))
        );
      }
    } else if (ev.kind === "prev_change" && commitDiff?.hunks.length) {
      const nextIdx = Math.max(0, hunkCursor - 1);
      setHunkCursor(nextIdx);
      const el = diffScrollRef.current?.querySelector(`[data-hunk-idx="${commitDiff.hunks[nextIdx].index}"]`);
      if (el instanceof HTMLElement) el.scrollIntoView({ behavior: "smooth", block: "start" });
    } else if (ev.kind === "next_change" && commitDiff?.hunks.length) {
      const nextIdx = Math.min(commitDiff.hunks.length - 1, hunkCursor + 1);
      setHunkCursor(nextIdx);
      const el = diffScrollRef.current?.querySelector(`[data-hunk-idx="${commitDiff.hunks[nextIdx].index}"]`);
      if (el instanceof HTMLElement) el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [uiTriggerEvent.value]);

  const selectedOid = selectedCommit?.oid;
  const selectedRow = graphRows.value.find((r) => r.oid === selectedOid);
  useEffect(() => {
    if (!selectedRow) return;
    selectedCommitRow.value = selectedRow;
    document.querySelector(`[data-commit-row="${selectedRow.oid}"]`)?.scrollIntoView({ block: "nearest" });
  }, [selectedRow?.oid]);

  const reposPane = useRepositoriesPane();
  const branchesPane = useBranchesPane({
    mode: "log",
    busy,
    activeBranchFilter: branchFilter,
    onSelectBranchFilter: (br) => {
      graphBranchFilter.value = br;
      loadSlice(0, graphSearchQuery.value, br);
    },
    onBranchOp: async (action, name, newName) => {
      if (!repoId) return;
      setBusy(true);
      try {
        const res = await api.branchOp(repoId, { action, name, newName });
        refsSummary.value = res.refs;
        await refreshRepoSnapshot(repoId);
        if ((action === "merge" || action === "rebase") && (res.status.files.some((f) => f.conflicted) || res.refs.mergeState !== "none")) {
          conflictFilePath.value = res.status.files.find((f) => f.conflicted)?.path ?? null;
          activeScreen.value = "S10";
        }
      } finally {
        setBusy(false);
      }
    },
  });

  if (!repoId) {
    return (
      <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center" }}>
        <Button variant="primary" onClick={() => { activeScreen.value = "S02"; }}>
          Open a repository first
        </Button>
      </div>
    );
  }

  const repo = repositories.value.find((r) => r.id === repoId);
  const wtFiles = repoStatus.value?.files ?? [];
  const dirtyCount = wtFiles.length;
  const headLane = graphRows.value.find((r) => r.isHead)?.lane ?? graphRows.value[0]?.lane ?? 0;

  const handleTagSelected = async (e: Event) => {
    e.preventDefault();
    if (!selectedCommit || !tagName.trim()) return;
    setBusy(true);
    try {
      await api.branchOp(repoId, {
        action: "create_tag",
        name: tagName,
        startPoint: selectedCommit.oid,
      });
      setTagName("");
      appendCommandOutput("git tag", `${tagName} @ ${selectedCommit.shortOid}`, true);
      loadSlice(graphOffset.value);
      pushToast("success", `Tagged ${selectedCommit.shortOid}`);
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : "Failed to create tag");
    } finally {
      setBusy(false);
    }
  };

  const jumpHunk = (delta: number) => {
    const hunks = commitDiff?.hunks ?? [];
    if (!hunks.length) return;
    const nextIdx = Math.max(0, Math.min(hunks.length - 1, hunkCursor + delta));
    setHunkCursor(nextIdx);
    const el = diffScrollRef.current?.querySelector(`[data-hunk-idx="${hunks[nextIdx].index}"]`);
    if (el instanceof HTMLElement) {
      el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  };

  const selectedFileEntry = selectedCommit?.files.find((f) => f.path === selectedCommitFile);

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
    graph: {
      id: "graph",
      title: "Log / Graph",
      headingLevel: 1,
      ariaLabel: "Commit graph",
      actions: (
        <div style={{ display: "flex", alignItems: "center", gap: "6px", flexWrap: "wrap" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "4px" }}>
            <Search size={12} />
            <Input
              size="sm"
              placeholder="Search commits by message, author, ref, or SHA (filtered in Rust)..."
              value={query}
              style={{ width: "210px", height: "20px", fontSize: "11px", padding: "0 6px" }}
              onInput={(e) => {
                const val = (e.target as HTMLInputElement).value;
                graphSearchQuery.value = val;
                loadSlice(0, val, graphBranchFilter.value);
              }}
            />
            <select
              aria-label="Filter commits by branch"
              className="wb-input wb-input-sm"
              style={{ width: "auto", maxWidth: "220px", fieldSizing: "content", height: "20px", fontSize: "11px", padding: "0 4px" }}
              value={branchFilter}
              onChange={(e) => {
                const br = (e.target as HTMLSelectElement).value;
                graphBranchFilter.value = br;
                loadSlice(0, graphSearchQuery.value, br);
              }}
            >
              <option value="">Current Branch (HEAD)</option>
              <option value="__ALL__">All Branches</option>
              {refsSummary.value?.localBranches.map((b) => (
                <option key={b.name} value={b.name}>{b.name}</option>
              ))}
              {refsSummary.value?.remoteBranches.map((r) => (
                <option key={r} value={r}>{r}</option>
              ))}
            </select>
          </div>
          <span style={{ fontSize: "11px", fontWeight: 400 }}>
            {graphRows.value.length} / {graphTotalRows.value} commits
          </span>
          <Button
            size="sm"
            variant="ghost"
            style={{ height: "20px", fontSize: "11px", padding: "0 5px" }}
            disabled={graphOffset.value === 0}
            onClick={() => loadSlice(Math.max(0, graphOffset.value - 200))}
          >
            Prev 200
          </Button>
          <Button
            size="sm"
            variant="ghost"
            style={{ height: "20px", fontSize: "11px", padding: "0 5px" }}
            disabled={graphOffset.value + graphRows.value.length >= graphTotalRows.value}
            onClick={() => loadSlice(graphOffset.value + 200)}
          >
            Next 200
          </Button>
          <JournalOptionsMenu
            onReloadGraph={(limit, incoming, compact) =>
              loadSlice(0, query, branchFilter, limit, incoming, compact)
            }
          />
        </div>
      ),
      content: (
        <div tabIndex={0} aria-label="Commit graph list" style={{ flex: 1, overflowY: "auto", background: "var(--color-bg)" }}>
          {/* Working Tree/Index top virtual node */}
          <div
            className="wb-history-row"
            style={{
              display: "flex",
              alignItems: "center",
              height: "22px",
              padding: "0 var(--space-3)",
              borderBottom: "1px dashed var(--wb-gutter)",
              gap: "8px",
              fontSize: "12px",
              cursor: "pointer",
            }}
            onClick={() => { activeScreen.value = "S04"; }}
          >
            <WorkingTreeRailSvg dirtyCount={dirtyCount} headLane={headLane} />
            {dirtyCount > 0 ? (
              <>
                <StatusPill>{dirtyCount} uncommitted change{dirtyCount === 1 ? "" : "s"}</StatusPill>
                <span style={{ color: "var(--color-text-muted)", fontStyle: "italic" }}>
                  Working Tree/Index (click to edit in Standard)
                </span>
              </>
            ) : (
              <span style={{ color: "var(--color-success)", fontStyle: "italic" }}>
                Working Tree/Index (clean)
              </span>
            )}
          </div>

          {graphRows.value.map((row, idx, arr) => {
            const isSel = selectedCommit?.oid === row.oid;
            const isIncoming = row.syncKind === "incoming";
            const isOutgoing = row.syncKind === "outgoing";
            const rowBg = isSel
              ? "var(--wb-row-selected)"
              : isIncoming
                ? "var(--color-diff-add-bg)"
                : isOutgoing
                  ? "var(--color-surface-selected)"
                  : "transparent";
            return (
              <div
                key={row.oid}
                data-commit-row={row.oid}
                className="wb-history-row"
                style={{
                  display: "flex",
                  alignItems: "center",
                  height: "22px",
                  padding: "0 var(--space-3)",
                  gap: "8px",
                  fontSize: "12px",
                  cursor: "pointer",
                  background: rowBg,
                }}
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
                onClick={() => inspectCommit(row.oid)}
              >
                <CommitGraphSvg
                  row={row}
                  connectTopToWorkingTree={idx === 0 && row.isHead}
                />
                <CommitRowColumns row={row} prevRow={idx > 0 ? arr[idx - 1] : null} maxRefs={4} />
              </div>
            );
          })}
        </div>
      ),
    },
    commit: {
      id: "commit",
      title: `Commit ${selectedCommit?.shortOid ?? ""}`.trim(),
      headingLevel: 2,
      ariaLabel: "Commit details",
      actions: selectedCommit ? (
        <Button
          size="sm"
          variant="ghost"
          style={{ height: "18px", padding: "0 6px", fontSize: "11px" }}
          onClick={() => {
            setSelectedCommit(null);
            setSelectedCommitFile(null);
            setCommitDiff(null);
          }}
        >
          Close
        </Button>
      ) : null,
      content: (
        <div style={{ flex: 1, overflowY: "auto", padding: "var(--space-2) var(--space-3)", background: "var(--color-bg)", display: "flex", flexDirection: "column", gap: "8px" }}>
          {!selectedCommit ? (
            <div style={{ color: "var(--color-text-muted)", fontSize: "12px", paddingTop: "var(--space-3)" }}>
              Click a commit in Graph to inspect details and changed files.
            </div>
          ) : (
            <>
              <div style={{ display: "flex", gap: "10px", alignItems: "flex-start" }}>
                <div
                  className="wb-author-avatar"
                  style={{ background: authorBadgeColor(selectedCommit.authorName) }}
                  aria-hidden="true"
                >
                  {authorInitials(selectedCommit.authorName)}
                </div>
                <div style={{ fontSize: "11.5px", lineHeight: 1.45, minWidth: 0 }}>
                  <div>
                    Commit <strong className="wb-mono">{selectedCommit.shortOid}</strong>
                  </div>
                  <div style={{ color: "var(--color-text-muted)" }}>
                    by <strong>{selectedCommit.authorName}</strong>, {formatHumanTime(selectedCommit.authoredAt)}
                  </div>
                  {selectedCommit.parents.length > 0 ? (
                    <div style={{ color: "var(--color-text-muted)", display: "flex", flexWrap: "wrap", gap: "4px", alignItems: "center" }}>
                      <span>parent</span>
                      {selectedCommit.parents.map((p) => (
                        <button
                          key={p}
                          type="button"
                          className="wb-btn wb-btn-ghost wb-mono"
                          style={{ padding: "0 2px", height: "16px", fontSize: "11px", color: "var(--color-accent)" }}
                          onClick={() => inspectCommit(p)}
                        >
                          {p.slice(0, 7)}
                        </button>
                      ))}
                    </div>
                  ) : null}
                  {selectedCommit.children && selectedCommit.children.length > 0 ? (
                    <div style={{ color: "var(--color-text-muted)", display: "flex", flexWrap: "wrap", gap: "4px", alignItems: "center" }}>
                      <span>child</span>
                      {selectedCommit.children.map((c) => (
                        <button
                          key={c}
                          type="button"
                          className="wb-btn wb-btn-ghost wb-mono"
                          style={{ padding: "0 2px", height: "16px", fontSize: "11px", color: "var(--color-accent)" }}
                          onClick={() => inspectCommit(c)}
                        >
                          {c.slice(0, 7)}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              </div>

              <div style={{ whiteSpace: "pre-wrap", fontSize: "12px", lineHeight: 1.45 }}>
                <strong>{selectedCommit.message.split("\n")[0]}</strong>
                {selectedCommit.message.includes("\n") ? (
                  <div style={{ color: "var(--color-text-muted)", marginTop: "4px" }}>
                    {selectedCommit.message.split("\n").slice(1).join("\n").trim()}
                  </div>
                ) : null}
              </div>

              {selectedCommit.branches && selectedCommit.branches.length > 0 ? (
                <div style={{ fontSize: "11px", color: "var(--color-text-muted)" }}>
                  branches <strong>{selectedCommit.branches.join(", ")}</strong>
                </div>
              ) : null}

              <div style={{ display: "flex", gap: "4px", flexWrap: "wrap", alignItems: "center", paddingTop: "2px" }}>
                <form onSubmit={handleTagSelected} style={{ display: "inline-flex", gap: "3px" }}>
                  <input
                    aria-label="Tag name"
                    className="wb-input wb-input-sm"
                    placeholder="Tag..."
                    value={tagName}
                    style={{ width: "86px", height: "21px", fontSize: "11px", padding: "0 5px" }}
                    onInput={(e) => setTagName((e.target as HTMLInputElement).value)}
                  />
                  <Button size="sm" type="submit" variant="secondary" style={{ height: "21px", padding: "0 6px", fontSize: "11px" }} disabled={!tagName.trim() || busy}>
                    <Tag size={10} />
                    <span>Tag</span>
                  </Button>
                </form>
                <Button
                  size="sm"
                  variant="secondary"
                  style={{ height: "21px", padding: "0 6px", fontSize: "11px" }}
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      const res = await api.branchOp(repoId, {
                        action: "create",
                        name: `branch-${selectedCommit.shortOid}`,
                        startPoint: selectedCommit.oid,
                      });
                      refsSummary.value = res.refs;
                      loadSlice(graphOffset.value);
                      pushToast("success", `Checked out branch-${selectedCommit.shortOid}`);
                    } catch (err) {
                      pushToast("error", err instanceof Error ? err.message : "Branch failed");
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  <GitBranch size={10} />
                  <span>Branch from {selectedCommit.shortOid}</span>
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  style={{ height: "21px", padding: "0 6px", fontSize: "11px" }}
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      const res = await api.branchOp(repoId, {
                        action: "cherry_pick",
                        name: selectedCommit.oid,
                      });
                      refsSummary.value = res.refs;
                      repoStatus.value = res.status;
                      appendCommandOutput("git cherry-pick", selectedCommit.shortOid, true);
                      await refreshRepoSnapshot(repoId);
                      if (res.status.files.some((f) => f.conflicted) || res.refs.mergeState !== "none") {
                        conflictFilePath.value = res.status.files.find((f) => f.conflicted)?.path ?? null;
                        activeScreen.value = "S10";
                        pushToast("info", "Cherry-pick caused conflicts. Resolve in Conflict Solver");
                      } else {
                        pushToast("success", `Cherry-picked ${selectedCommit.shortOid}`);
                      }
                    } catch (err) {
                      pushToast("error", err instanceof Error ? err.message : "Cherry-pick failed");
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  Cherry-Pick
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  style={{ height: "21px", padding: "0 6px", fontSize: "11px" }}
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      const res = await api.branchOp(repoId, {
                        action: "merge",
                        name: selectedCommit.oid,
                      });
                      refsSummary.value = res.refs;
                      repoStatus.value = res.status;
                      appendCommandOutput("git merge", selectedCommit.shortOid, true);
                      await refreshRepoSnapshot(repoId);
                      if (res.status.files.some((f) => f.conflicted) || res.refs.mergeState !== "none") {
                        conflictFilePath.value = res.status.files.find((f) => f.conflicted)?.path ?? null;
                        activeScreen.value = "S10";
                        pushToast("info", "Merge caused conflicts. Resolve in Conflict Solver");
                      } else {
                        pushToast("success", `Merged ${selectedCommit.shortOid}`);
                      }
                    } catch (err) {
                      pushToast("error", err instanceof Error ? err.message : "Merge failed");
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  Merge
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  style={{ height: "21px", padding: "0 6px", fontSize: "11px" }}
                  disabled={busy || graphRows.value.findIndex((r) => r.oid === selectedCommit.oid) <= 0}
                  onClick={() => {
                    const baseIdx = graphRows.value.findIndex((r) => r.oid === selectedCommit.oid);
                    if (baseIdx <= 0) return;
                    const commitsAbove = graphRows.value.slice(0, baseIdx).reverse();
                    setRebaseOnto(selectedCommit.oid);
                    setRebaseTodo(
                      commitsAbove.map((r) => ({
                        action: "pick",
                        sha: r.oid,
                        shortOid: r.shortOid,
                        subject: r.subject,
                      }))
                    );
                  }}
                >
                  Rebase onto {selectedCommit.shortOid}
                </Button>
              </div>

              {rebaseOnto && rebaseTodo.length > 0 ? (
                <div style={{ border: "1px solid var(--wb-gutter)", borderRadius: "var(--radius-sm)", padding: "var(--space-2)", background: "var(--wb-pane-header)", display: "flex", flexDirection: "column", gap: "4px" }}>
                  <strong style={{ fontSize: "11px" }}>REBASE PLAN</strong>
                  {rebaseTodo.map((item, idx) => (
                    <div key={item.sha} style={{ display: "flex", alignItems: "center", gap: "4px", fontSize: "11px" }}>
                      <select
                        aria-label={`Rebase action for ${item.shortOid}`}
                        className="wb-input wb-input-sm"
                        style={{ width: "76px", height: "20px", fontSize: "11px" }}
                        value={item.action}
                        onChange={(e) => {
                          const val = (e.target as HTMLSelectElement).value as "pick" | "squash" | "fixup" | "drop";
                          setRebaseTodo((prev) => prev.map((x, i) => (i === idx ? { ...x, action: val } : x)));
                        }}
                      >
                        <option value="pick">pick</option>
                        <option value="squash">squash</option>
                        <option value="fixup">fixup</option>
                        <option value="drop">drop</option>
                      </select>
                      <span style={{ flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {item.shortOid} {item.subject}
                      </span>
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={idx === 0}
                        onClick={() => {
                          setRebaseTodo((prev) => {
                            const copy = [...prev];
                            [copy[idx - 1], copy[idx]] = [copy[idx], copy[idx - 1]];
                            return copy;
                          });
                        }}
                      >
                        &uarr;
                      </Button>
                    </div>
                  ))}
                  <div style={{ display: "flex", gap: "4px", justifyContent: "flex-end" }}>
                    <Button size="sm" variant="ghost" onClick={() => { setRebaseOnto(null); setRebaseTodo([]); }}>
                      Cancel
                    </Button>
                    <Button
                      size="sm"
                      variant="primary"
                      loading={busy}
                      onClick={async () => {
                        setBusy(true);
                        try {
                          const res = await api.interactiveRebase(repoId, {
                            ontoSha: rebaseOnto,
                            todo: rebaseTodo.map((t) => ({ action: t.action, sha: t.sha })),
                          });
                          repoStatus.value = res.status;
                          setRebaseOnto(null);
                          setRebaseTodo([]);
                          loadSlice(0);
                          if (res.result.status === "conflict") {
                            activeScreen.value = "S10";
                          } else {
                            pushToast("success", res.result.summary);
                          }
                        } catch (err) {
                          pushToast("error", err instanceof Error ? err.message : "Rebase failed");
                        } finally {
                          setBusy(false);
                        }
                      }}
                    >
                      Apply Rebase
                    </Button>
                  </div>
                </div>
              ) : null}
            </>
          )}
        </div>
      ),
    },
    commitFiles: {
      id: "commitFiles",
      title: `CHANGED FILES (${selectedCommit?.files.length ?? 0})`,
      headingLevel: 2,
      ariaLabel: "Commit changed files",
      content: (
        <div tabIndex={0} aria-label="Changed files list" style={{ flex: 1, overflowY: "auto", background: "var(--color-bg)" }}>
          {!selectedCommit ? (
            <div style={{ padding: "var(--space-3)", color: "var(--color-text-muted)", fontSize: "12px" }}>
              No commit selected.
            </div>
          ) : (
            <div>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "minmax(90px, 1fr) 68px minmax(70px, 1fr)",
                  padding: "3px var(--space-3)",
                  fontSize: "11px",
                  color: "var(--color-text-muted)",
                  borderBottom: "1px solid var(--wb-gutter)",
                }}
              >
                <span>Name</span>
                <span>State</span>
                <span>Relative Directory</span>
              </div>
              {selectedCommit.files.map((f) => {
                const { name, dir } = splitPath(f.path);
                const st = humanCommitFileStatus(f.status);
                const isFileSel = selectedCommitFile === f.path;
                return (
                  <button
                    key={f.path}
                    type="button"
                    className="wb-file-row"
                    onContextMenu={(e) => {
                      e.preventDefault();
                      if (!repo) return;
                      globalSelectedCommitFile.value = f.path;
                      contextMenuState.value = {
                        x: e.clientX,
                        y: e.clientY,
                        ariaLabel: `Commit file ${f.path} menu`,
                        items: buildFileContextMenu(repo, f.path, { sha: selectedCommit.oid }),
                      };
                    }}
                    onClick={() => {
                      triggerDockAction("log", "focus", "changes");
                      loadCommitFileDiff(selectedCommit.oid, f.path, 0);
                    }}
                    onDblClick={() => {
                      fileCompareTarget.value = { path: f.path, sha: selectedCommit.oid };
                    }}
                    style={{
                      width: "100%",
                      display: "grid",
                      gridTemplateColumns: "minmax(90px, 1fr) 64px auto minmax(60px, 1fr)",
                      gap: "6px",
                      alignItems: "center",
                      padding: "2px var(--space-3)",
                      height: "22px",
                      border: "none",
                      background: isFileSel ? "var(--wb-row-selected)" : "transparent",
                      color: "var(--color-text)",
                      textAlign: "left",
                      fontSize: "12px",
                      cursor: "pointer",
                    }}
                  >
                    <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {name}
                    </span>
                    <span style={{ fontSize: "11px", color: st.color }}>{st.label}</span>
                    <DiffStatPill additions={f.additions} deletions={f.deletions} />
                    <span style={{ fontSize: "11px", color: "var(--color-text-muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {dir}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      ),
    },
    changes: {
      id: "changes",
      title: selectedCommitFile
        ? `Changes of ${splitPath(selectedCommitFile).name} (${humanCommitFileStatus(selectedFileEntry?.status ?? "M").label})`
        : "Changes",
      headingLevel: null,
      ariaLabel: "Commit file changes",
      actions: (
        <div style={{ display: "flex", alignItems: "center", gap: "4px" }}>
          <Button
            size="sm"
            variant={diffLayoutMode === "unified" ? "primary" : "ghost"}
            style={{ height: "20px", padding: "0 6px", fontSize: "11px" }}
            onClick={() => setDiffLayoutMode("unified")}
          >
            <Rows3 size={11} />
            <span>Unified</span>
          </Button>
          <Button
            size="sm"
            variant={diffLayoutMode === "side_by_side" ? "primary" : "ghost"}
            style={{ height: "20px", padding: "0 6px", fontSize: "11px" }}
            onClick={() => setDiffLayoutMode("side_by_side")}
          >
            <Columns2 size={11} />
            <span>Side by Side</span>
          </Button>
          <Button
            size="sm"
            variant={wordWrap ? "primary" : "ghost"}
            style={{ height: "20px", padding: "0 6px", fontSize: "11px" }}
            onClick={() => setWordWrap((w) => !w)}
          >
            Word-Wrap
          </Button>
          <Button
            size="sm"
            variant="ghost"
            aria-label="Previous commit diff hunk"
            title="Go to previous change (Shift+F6)"
            style={{ height: "20px", padding: "0 4px" }}
            disabled={!commitDiff?.hunks.length}
            onClick={() => jumpHunk(-1)}
          >
            <ChevronUp size={12} />
          </Button>
          <Button
            size="sm"
            variant="ghost"
            aria-label="Next commit diff hunk"
            title="Go to next change (F6)"
            style={{ height: "20px", padding: "0 4px" }}
            disabled={!commitDiff?.hunks.length}
            onClick={() => jumpHunk(1)}
          >
            <ChevronDown size={12} />
          </Button>
        </div>
      ),
      content: (
        <div ref={diffScrollRef} tabIndex={0} aria-label="Commit diff viewer" style={{ flex: 1, overflowY: "auto", background: "var(--color-bg)" }}>
          <DiffViewer
            diff={commitDiff}
            loading={diffBusy}
            layout={diffLayoutMode}
            wordWrap={wordWrap}
            imageTarget={
              repoId && selectedCommit && selectedCommitFile
                ? { repoId, path: selectedCommitFile, sha: selectedCommit.oid }
                : undefined
            }
            onPageHunks={(nextOffset) => {
              if (selectedCommit && selectedCommitFile) {
                loadCommitFileDiff(selectedCommit.oid, selectedCommitFile, nextOffset);
              }
            }}
            emptyMessage="Select a commit and a changed file to inspect side-by-side changes."
          />
        </div>
      ),
    },
    files: {
      id: "files",
      title: `Files (${wtFiles.length})`,
      headingLevel: null,
      ariaLabel: "Working tree files",
      actions: (repoStatus.value?.hiddenCount ?? 0) > 0 ? (
        <span style={{ fontSize: "11px", color: "var(--color-text-muted)" }}>
          {repoStatus.value!.hiddenCount!.toLocaleString()} files hidden
        </span>
      ) : null,
      content: (
        <div style={{ flex: 1, overflowY: "auto", background: "var(--color-bg)" }}>
          {wtFiles.length === 0 ? (
            <div style={{ padding: "var(--space-3)", color: "var(--color-text-muted)", fontSize: "12px" }}>
              Working tree clean.
            </div>
          ) : (
            wtFiles.map((f) => {
              const { name, dir } = splitPath(f.path);
              const st = humanFileState(f);
              return (
                <button
                  key={f.path}
                  type="button"
                  className="wb-file-row"
                  onContextMenu={(e) => {
                    e.preventDefault();
                    if (!repo) return;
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
                    fileCompareTarget.value = { path: f.path, scope: f.unstaged ? "wt" : "index" };
                  }}
                  style={{
                    width: "100%",
                    display: "grid",
                    gridTemplateColumns: "minmax(120px, 1fr) 88px minmax(100px, 1fr)",
                    alignItems: "center",
                    padding: "2px var(--space-3)",
                    height: "22px",
                    border: "none",
                    background: "transparent",
                    color: "var(--color-text)",
                    textAlign: "left",
                    fontSize: "12px",
                    cursor: "pointer",
                  }}
                >
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{name}</span>
                  <span style={{ fontSize: "11px", color: st.color }}>{st.label}</span>
                  <span style={{ fontSize: "11px", color: "var(--color-text-muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{dir}</span>
                </button>
              );
            })
          )}
        </div>
      ),
    },
  };

  return (
    <div style={{ flex: 1, display: "flex", minWidth: 0, minHeight: 0, overflow: "hidden", width: "100%" }}>
      <DockWorkspace
        workspaceKey="log"
        defaultLayout={DEFAULT_LOG_LAYOUT}
        panes={panes}
      />
    </div>
  );
}
