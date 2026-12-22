import { useEffect, useRef, useState } from "preact/hooks";
import {
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Folder,
  FolderGit2,
  FolderSearch,
  GitBranch,
  GitCommitHorizontal,
  Layers,
  Tag,
} from "lucide-preact";
import {
  activeRepoId,
  activeScreen,
  applyStashModalIndex,
  checkedGraphRefs,
  clearRepoViewportState,
  contextMenuState,
  graphRows,
  openTabIds,
  pushToast,
  refsSummary,
  repoStashes,
  repoStatus,
  repoWorktrees,
  repositories,
  searchReposModalOpen,
  selectedStashIndex,
  sidebarTree,
  uiTriggerEvent,
  updateSidebarTree,
  type BranchInfo,
  type Repository,
  type WorktreeEntry,
} from "../state/store";
import { api } from "../api/client";
import { confirmDeleteTag, openWorktreeTab } from "../utils/dailyActions";
import { groupReposByParent, readClampedPref, saveNumPref } from "../utils/format";
import {
  buildBranchContextMenu,
  buildHeadContextMenu,
  buildOtherRefContextMenu,
  buildRemoteContextMenu,
  buildRepoContextMenu,
  buildStashContextMenu,
  buildTagContextMenu,
  buildTagsHeaderContextMenu,
  toggleRefInGraphFilter,
} from "./MenuSystem";
import { Button } from "./Primitives";

export type BranchActionHandler = (
  action: "create" | "checkout" | "rename" | "delete" | "merge" | "rebase" | "delete_tag",
  name: string,
  newName?: string
) => void;

interface BranchTreeGroup {
  folders: Array<{ prefix: string; items: Array<{ branch: BranchInfo; leaf: string }> }>;
  roots: BranchInfo[];
}

function groupLocalBranches(branches: BranchInfo[]): BranchTreeGroup {
  const folderMap = new Map<string, Array<{ branch: BranchInfo; leaf: string }>>();
  const roots: BranchInfo[] = [];
  for (const b of branches) {
    const slash = b.name.indexOf("/");
    if (slash > 0 && slash < b.name.length - 1) {
      const prefix = b.name.slice(0, slash);
      const leaf = b.name.slice(slash + 1);
      const list = folderMap.get(prefix) ?? [];
      list.push({ branch: b, leaf });
      folderMap.set(prefix, list);
    } else {
      roots.push(b);
    }
  }
  const folders = Array.from(folderMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([prefix, items]) => ({ prefix, items }));
  return { folders, roots };
}

export function useRepositoriesPane() {
  const collapsedFolders = new Set(sidebarTree.value.collapsedRepoFolders);
  const worktreesExpanded = sidebarTree.value.worktreesExpanded;
  const [commonWorktrees, setCommonWorktrees] = useState<
    Array<{ repo: Repository; wt: WorktreeEntry }>
  >([]);
  const repoId = activeRepoId.value;
  const repoList = repositories.value;
  const groupedRepos = groupReposByParent(repoList);

  useEffect(() => {
    let cancelled = false;
    if (repoList.length === 0) {
      setCommonWorktrees([]);
      return;
    }
    Promise.all(
      repoList.map(async (r) => {
        if (r.id === repoId && repoWorktrees.value.length > 0) {
          return repoWorktrees.value
            .filter((w) => !w.isMain)
            .map((wt) => ({ repo: r, wt }));
        }
        try {
          const res = await api.listWorktrees(r.id);
          return res.worktrees
            .filter((w) => !w.isMain)
            .map((wt) => ({ repo: r, wt }));
        } catch {
          return [];
        }
      })
    ).then((nested) => {
      if (!cancelled) {
        setCommonWorktrees(nested.flat());
      }
    });
    return () => {
      cancelled = true;
    };
  }, [repoList.map((r) => r.id).join(","), repoId, repoWorktrees.value]);

  const toggleFolder = (folder: string) => {
    const next = new Set(collapsedFolders);
    if (next.has(folder)) next.delete(folder);
    else next.add(folder);
    updateSidebarTree({ collapsedRepoFolders: Array.from(next) });
  };

  return {
    title: `Repositories (${repositories.value.length})`,
    actions: (
      <div style={{ display: "inline-flex", alignItems: "center", gap: "2px" }}>
        <Button
          size="sm"
          variant="ghost"
          aria-label="Expand all repository folders"
          title="Expand all"
          style={{ height: "20px", padding: "0 3px" }}
          onClick={() => updateSidebarTree({ collapsedRepoFolders: [] })}
        >
          <ChevronsUpDown size={11} />
        </Button>
        <Button
          size="sm"
          variant="ghost"
          aria-label="Collapse all repository folders"
          title="Collapse all"
          style={{ height: "20px", padding: "0 3px" }}
          onClick={() => updateSidebarTree({ collapsedRepoFolders: groupedRepos.map((g) => g.folder) })}
        >
          <ChevronsDownUp size={11} />
        </Button>
        <Button
          size="sm"
          variant="ghost"
          aria-label="Scan folder for repositories"
          title="Search & add repositories from folder"
          style={{ height: "20px", padding: "0 4px" }}
          onClick={() => {
            searchReposModalOpen.value = true;
          }}
        >
          <FolderSearch size={12} />
        </Button>
      </div>
    ),
    content: (
      <div style={{ flex: 1, overflowY: "auto", padding: "var(--space-1)", background: "var(--color-bg)" }}>
        {groupedRepos.map((grp) => {
          const isCollapsed = collapsedFolders.has(grp.folder);
          return (
            <div key={grp.folder} style={{ marginBottom: "4px" }}>
              <button
                type="button"
                aria-expanded={!isCollapsed}
                className="wb-btn wb-btn-ghost wb-file-row"
                style={{
                  width: "100%",
                  justifyContent: "flex-start",
                  gap: "4px",
                  height: "20px",
                  padding: "2px 4px",
                  fontSize: "11px",
                  color: "var(--color-text-muted)",
                  overflow: "hidden",
                  textOverflow: "ellipsis",
                  whiteSpace: "nowrap",
                  borderRadius: "2px",
                }}
                title={grp.folder}
                onClick={() => toggleFolder(grp.folder)}
              >
                {isCollapsed ? <ChevronRight size={11} style={{ flexShrink: 0 }} /> : <ChevronDown size={11} style={{ flexShrink: 0 }} />}
                <Folder size={11} style={{ flexShrink: 0 }} />
                <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{grp.folder}</span>
                <span style={{ fontSize: "10px", flexShrink: 0 }}>({grp.items.length})</span>
              </button>
              {!isCollapsed
                ? grp.items.map((r) => {
                    const isCur = r.id === repoId;
                    const liveBranch = isCur ? (repoStatus.value?.branch ?? r.defaultBranch) : r.defaultBranch;
                    const activeAhead = isCur ? (repoStatus.value?.ahead ?? 0) : 0;
                    const activeBehind = isCur ? (repoStatus.value?.behind ?? 0) : 0;
                    return (
                      <button
                        key={r.id}
                        type="button"
                        aria-label={`${r.name} workspace repository`}
                        className="wb-btn wb-btn-ghost wb-file-row"
                        style={{
                          width: "100%",
                          justifyContent: "flex-start",
                          padding: "2px 6px 2px 20px",
                          height: "22px",
                          fontSize: "12px",
                          fontWeight: isCur ? 600 : 400,
                          borderRadius: "2px",
                          background: isCur ? "var(--wb-row-selected)" : "transparent",
                        }}
                        onContextMenu={(e) => {
                          e.preventDefault();
                          contextMenuState.value = {
                            x: e.clientX,
                            y: e.clientY,
                            ariaLabel: `Repository ${r.name} menu`,
                            items: buildRepoContextMenu(
                              r,
                              (id) => {
                                clearRepoViewportState();
                                activeRepoId.value = id;
                              },
                              (id) => {
                                if (!openTabIds.value.includes(id)) {
                                  openTabIds.value = [...openTabIds.value, id];
                                }
                                clearRepoViewportState();
                                activeRepoId.value = id;
                              },
                              (id) => {
                                openTabIds.value = openTabIds.value.filter((t) => t !== id);
                                if (activeRepoId.value === id) {
                                  clearRepoViewportState();
                                  activeRepoId.value = openTabIds.value[0] ?? null;
                                  if (!activeRepoId.value) activeScreen.value = "S02";
                                }
                              }
                            ),
                          };
                        }}
                        onClick={() => {
                          if (r.id === repoId) return;
                          clearRepoViewportState();
                          if (!openTabIds.value.includes(r.id)) {
                            openTabIds.value = [...openTabIds.value, r.id];
                          }
                          activeRepoId.value = r.id;
                        }}
                      >
                        <FolderGit2 size={12} style={{ flexShrink: 0, color: isCur ? "var(--color-accent)" : "var(--color-text-muted)" }} />
                        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {r.name}
                        </span>
                        <span style={{ fontSize: "11px", color: "var(--color-text-muted)", flexShrink: 0 }}>
                          ({liveBranch})
                        </span>
                        {activeAhead > 0 || activeBehind > 0 ? (
                          <span
                            className="wb-mono"
                            style={{
                              marginLeft: "auto",
                              fontSize: "10px",
                              fontWeight: 700,
                              display: "inline-flex",
                              gap: "3px",
                              flexShrink: 0,
                            }}
                            title={`${activeAhead} outgoing, ${activeBehind} incoming`}
                          >
                            {activeAhead > 0 ? (
                              <span style={{ color: "var(--color-accent)" }}>+{activeAhead}</span>
                            ) : null}
                            {activeBehind > 0 ? (
                              <span style={{ color: "var(--color-success)" }}>-{activeBehind}</span>
                            ) : null}
                          </span>
                        ) : null}
                      </button>
                    );
                  })
                : null}
            </div>
          );
        })}
        {commonWorktrees.length > 0 ? (
          <div style={{ borderTop: "1px solid var(--color-border)", marginTop: "4px", paddingTop: "4px" }}>
            <button
              type="button"
              aria-expanded={worktreesExpanded}
              className="wb-btn wb-btn-ghost"
              style={{
                width: "100%",
                justifyContent: "flex-start",
                gap: "4px",
                height: "20px",
                padding: "2px 4px",
                fontSize: "11px",
                color: "var(--color-text-muted)",
              }}
              onClick={() => updateSidebarTree({ worktreesExpanded: !worktreesExpanded })}
            >
              {worktreesExpanded ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
              <Layers size={11} />
              <span>Shared Worktrees [{commonWorktrees.length}]</span>
            </button>
            {worktreesExpanded ? (
              <div style={{ display: "flex", flexDirection: "column", gap: "1px", paddingLeft: "14px" }}>
                {commonWorktrees.map(({ repo: ownerRepo, wt }) => {
                  const existing = repositories.value.find(
                    (r) => r.localPath.replace(/\\/g, "/").toLowerCase() === wt.path.replace(/\\/g, "/").toLowerCase()
                  );
                  const isActiveWt = existing?.id === repoId;
                  return (
                    <button
                      key={`${ownerRepo.id}:${wt.path}`}
                      type="button"
                      title={`${ownerRepo.name} worktree -> ${wt.path}`}
                      className="wb-btn wb-btn-ghost wb-file-row"
                      style={{
                        width: "100%",
                        justifyContent: "flex-start",
                        gap: "4px",
                        height: "20px",
                        padding: "0 4px",
                        fontSize: "11px",
                        background: isActiveWt ? "var(--wb-row-selected)" : "transparent",
                      }}
                      onClick={() => void openWorktreeTab(ownerRepo, wt)}
                    >
                      <Layers size={10} style={{ flexShrink: 0, color: "var(--color-success)" }} />
                      <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {ownerRepo.name} / {wt.branch || "detached"}
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    ),
  };
}

export function useBranchesPane({
  busy = false,
  mode = "standard",
  activeBranchFilter = "",
  onSelectBranchFilter,
  onBranchOp,
  onQuickStash,
  canQuickStash = false,
}: {
  busy?: boolean;
  mode?: "standard" | "log";
  activeBranchFilter?: string;
  onSelectBranchFilter?: (branch: string) => void;
  onBranchOp: BranchActionHandler;
  onQuickStash?: () => void;
  canQuickStash?: boolean;
}) {
  const [newBranchName, setNewBranchName] = useState("");
  const [renamingBranch, setRenamingBranch] = useState<string | null>(null);
  const [renameText, setRenameText] = useState("");
  const treeState = sidebarTree.value;
  const collapsedBranchFolders = new Set(treeState.collapsedBranchFolders);
  const collapsedTagFolders = new Set(treeState.collapsedTagFolders);
  const collapsedRemotes = new Set(treeState.collapsedRemotes);
  const showLocalBranches = treeState.showLocalBranches;
  const showRemotes = treeState.showRemotes;
  const showTags = treeState.showTags;
  const showWorktrees = treeState.showWorktrees;
  const showStashes = treeState.showStashes;
  const showOtherRefs = treeState.showOtherRefs;

  useEffect(() => {
    const ev = uiTriggerEvent.value;
    if (!ev) return;
    if (ev.kind === "rename_branch" && typeof ev.payload === "string") {
      setRenamingBranch(ev.payload);
      setRenameText(ev.payload);
    }
  }, [uiTriggerEvent.value]);

  const repoId = activeRepoId.value;
  const refs = refsSummary.value;
  const headCommit = graphRows.value.find((r) => r.isHead);
  const worktreeBranchSet = new Set(
    repoWorktrees.value.filter((w) => !w.isMain).map((w) => w.branch)
  );
  const branchTree = groupLocalBranches(refs?.localBranches ?? []);

  const remoteGroups = (() => {
    const map = new Map<string, string[]>();
    for (const rb of refs?.remoteBranches ?? []) {
      const slash = rb.indexOf("/");
      const remoteName = slash > 0 ? rb.slice(0, slash) : "origin";
      const arr = map.get(remoteName) ?? [];
      arr.push(rb);
      map.set(remoteName, arr);
    }
    for (const rName of refs?.remotes ?? []) {
      if (!map.has(rName)) map.set(rName, []);
    }
    return Array.from(map.entries()).map(([remote, branches]) => ({
      remote,
      branches,
      url: refs?.remoteUrls?.[remote] ?? "",
    }));
  })();

  const toggleRemoteGroup = (remote: string) => {
    const next = new Set(collapsedRemotes);
    if (next.has(remote)) next.delete(remote);
    else next.add(remote);
    updateSidebarTree({ collapsedRemotes: Array.from(next) });
  };

  const toggleBranchFolder = (prefix: string) => {
    const next = new Set(collapsedBranchFolders);
    if (next.has(prefix)) next.delete(prefix);
    else next.add(prefix);
    updateSidebarTree({ collapsedBranchFolders: Array.from(next) });
  };

  const renderBranchRow = (b: BranchInfo, folderPrefix?: string, leafName?: string) => {
    const isSelected = mode === "log" ? activeBranchFilter === b.name : b.isHead;
    const inWorktree = worktreeBranchSet.has(b.name);
    const relArrow =
      b.ahead > 0 && b.behind > 0
        ? "><"
        : b.ahead > 0
          ? ">"
          : b.behind > 0
            ? "<"
            : "=";
    const upstreamLabel = (() => {
      if (!b.upstream) return "";
      const slash = b.upstream.indexOf("/");
      const remoteOnly = slash > 0 ? b.upstream.slice(0, slash) : b.upstream;
      const upBranch = slash > 0 ? b.upstream.slice(slash + 1) : b.upstream;
      return upBranch === b.name ? remoteOnly : b.upstream;
    })();
    const trackTitle = b.upstream
      ? `${b.name} ${relArrow} ${b.upstream} (${b.ahead} ahead, ${b.behind} behind)`
      : b.name;

    return (
      <div
        key={b.name}
        style={{
          display: "flex",
          alignItems: "center",
          gap: "2px",
          paddingLeft: folderPrefix ? "14px" : "0",
        }}
      >
        {renamingBranch === b.name ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              onBranchOp("rename", b.name, renameText);
              setRenamingBranch(null);
              setRenameText("");
            }}
            style={{ display: "flex", gap: "2px", flex: 1 }}
          >
            <input
              aria-label={`Rename ${b.name}`}
              className="wb-input wb-input-sm"
              style={{ flex: 1, minWidth: 0, width: "auto" }}
              value={renameText}
              onInput={(e) => setRenameText((e.target as HTMLInputElement).value)}
            />
            <Button size="sm" type="submit" variant="primary" style={{ flexShrink: 0 }} disabled={!renameText.trim() || busy}>
              Save
            </Button>
          </form>
        ) : (
          <>
            <input
              type="checkbox"
              className="wb-branch-check"
              aria-label={`Filter graph by ${b.name}`}
              checked={checkedGraphRefs.value.has(b.name)}
              onChange={() => toggleRefInGraphFilter(b.name)}
            />
            <button
              type="button"
              title={trackTitle}
              aria-label={[
                b.name,
                upstreamLabel ? `${relArrow} ${upstreamLabel}` : "",
                inWorktree ? "(worktree)" : "",
                b.ahead > 0 || b.behind > 0
                  ? `${b.ahead > 0 ? `+${b.ahead}` : ""}${b.behind > 0 ? `-${b.behind}` : ""}`
                  : "",
              ]
                .filter(Boolean)
                .join(" ")}
              className="wb-btn wb-btn-ghost wb-file-row"
              style={{
                flex: 1,
                justifyContent: "space-between",
                padding: "0 6px",
                height: "22px",
                fontSize: "12px",
                fontWeight: b.isHead || isSelected ? 600 : 400,
                background: isSelected ? "var(--wb-row-selected)" : "transparent",
                borderRadius: "2px",
                minWidth: 0,
                overflow: "hidden",
                whiteSpace: "nowrap",
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                if (!repoId) return;
                contextMenuState.value = {
                  x: e.clientX,
                  y: e.clientY,
                  ariaLabel: `Branch ${b.name} menu`,
                  items: buildBranchContextMenu(repoId, b),
                };
              }}
              onKeyDown={(e) => {
                if (e.key === " ") {
                  e.preventDefault();
                  toggleRefInGraphFilter(b.name);
                } else if (e.key === "F2") {
                  e.preventDefault();
                  setRenamingBranch(b.name);
                  setRenameText(b.name);
                }
              }}
              onClick={() => {
                if (mode === "log" && onSelectBranchFilter) {
                  onSelectBranchFilter(b.name);
                } else if (!b.isHead) {
                  if (inWorktree) {
                    const wt = repoWorktrees.value.find((w) => !w.isMain && w.branch === b.name);
                    pushToast(
                      "info",
                      wt
                        ? `${b.name} is active in worktree: ${wt.path} (right-click → Open Worktree)`
                        : `${b.name} is already checked out in another worktree`
                    );
                    return;
                  }
                  onBranchOp("checkout", b.name);
                }
              }}
            >
              <span
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "4px",
                  flex: 1,
                  minWidth: 0,
                  overflow: "hidden",
                }}
              >
                <GitBranch size={11} style={{ flexShrink: 0 }} />
                <span
                  style={{
                    flex: "0 1 auto",
                    minWidth: 0,
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                >
                  {folderPrefix && leafName ? leafName : b.name}
                </span>
                {upstreamLabel ? (
                  <span
                    style={{
                      fontSize: "10px",
                      color: "var(--color-text-muted)",
                      fontWeight: 400,
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      flex: "0 99 auto",
                      maxWidth: "35%",
                      minWidth: 0,
                    }}
                  >
                    {relArrow} {upstreamLabel}
                  </span>
                ) : null}
                {inWorktree ? (
                  <span
                    title="Checked out in another worktree"
                    style={{
                      fontSize: "9.5px",
                      lineHeight: "14px",
                      padding: "0 4px",
                      borderRadius: "4px",
                      border: "1px solid var(--color-border)",
                      background: "var(--color-surface)",
                      color: "var(--color-success)",
                      flexShrink: 0,
                    }}
                  >
                    wt
                  </span>
                ) : null}
              </span>
              <span style={{ display: "inline-flex", alignItems: "center", gap: "3px", flexShrink: 0 }}>
                {b.ahead > 0 || b.behind > 0 ? (
                  <span
                    className="wb-mono"
                    aria-label={`Branch counts ${b.ahead > 0 ? `+${b.ahead}` : ""}${b.behind > 0 ? `-${b.behind}` : ""}`}
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "1px",
                      padding: "0 5px",
                      height: "15px",
                      borderRadius: "8px",
                      fontSize: "10px",
                      fontWeight: 700,
                      background: "var(--color-surface)",
                      border: "1px solid var(--color-border)",
                    }}
                  >
                    {b.ahead > 0 ? <span style={{ color: "var(--color-accent)" }}>+{b.ahead}</span> : null}
                    {b.behind > 0 ? <span style={{ color: "var(--color-success)" }}>-{b.behind}</span> : null}
                  </span>
                ) : null}
                {b.isHead ? <Check size={11} style={{ flexShrink: 0 }} /> : null}
              </span>
            </button>
          </>
        )}
      </div>
    );
  };

  return {
    title: `Branches (${refs?.localBranches.length ?? 0})`,
    actions: (
      <div style={{ display: "inline-flex", alignItems: "center", gap: "2px" }}>
        <Button
          size="sm"
          variant="ghost"
          aria-label="Expand all sections"
          title="Expand all"
          style={{ height: "20px", padding: "0 3px" }}
          onClick={() => {
            updateSidebarTree({
              showLocalBranches: true,
              collapsedBranchFolders: [],
              showRemotes: true,
              collapsedRemotes: [],
              showTags: true,
              showWorktrees: true,
              showStashes: true,
              showOtherRefs: true,
            });
          }}
        >
          <ChevronsUpDown size={11} />
        </Button>
        <Button
          size="sm"
          variant="ghost"
          aria-label="Collapse all sections"
          title="Collapse all"
          style={{ height: "20px", padding: "0 3px" }}
          onClick={() => {
            updateSidebarTree({
              showLocalBranches: false,
              collapsedBranchFolders: branchTree.folders.map((f) => f.prefix),
              showRemotes: false,
              collapsedRemotes: remoteGroups.map((g) => g.remote),
              showTags: false,
              showWorktrees: false,
              showStashes: false,
              showOtherRefs: false,
            });
          }}
        >
          <ChevronsDownUp size={11} />
        </Button>
      </div>
    ),
    content: (
      <div
        style={{
          flex: 1,
          overflowY: "auto",
          padding: "var(--space-1) var(--space-2)",
          background: "var(--color-bg)",
          display: "flex",
          flexDirection: "column",
          gap: "var(--space-2)",
        }}
      >
        {headCommit ? (
          <div className="wb-branch-row-wrap">
            <input
              type="checkbox"
              className="wb-branch-check"
              aria-label="Filter graph by HEAD"
              checked={checkedGraphRefs.value.has("HEAD")}
              onChange={() => toggleRefInGraphFilter("HEAD")}
            />
            <button
              type="button"
              className="wb-btn wb-btn-ghost wb-file-row"
              style={{
                flex: 1,
                justifyContent: "flex-start",
                gap: "5px",
                padding: "1px 4px",
                height: "22px",
                fontSize: "11px",
                color: "var(--color-text-muted)",
              }}
              title={`HEAD -> ${headCommit.oid}`}
              onContextMenu={(e) => {
                e.preventDefault();
                contextMenuState.value = {
                  x: e.clientX,
                  y: e.clientY,
                  ariaLabel: "HEAD menu",
                  items: buildHeadContextMenu(),
                };
              }}
              onKeyDown={(e) => {
                if (e.key === " ") {
                  e.preventDefault();
                  toggleRefInGraphFilter("HEAD");
                }
              }}
              onClick={() => {
                if (mode === "log" && onSelectBranchFilter) onSelectBranchFilter("");
              }}
            >
              <GitCommitHorizontal size={11} />
              <span style={{ fontWeight: 600, color: "var(--color-text)" }}>HEAD</span>
              <span className="wb-mono">({headCommit.shortOid})</span>
            </button>
          </div>
        ) : null}

        {mode === "log" && onSelectBranchFilter ? (
          <div style={{ display: "flex", flexDirection: "column", gap: "1px" }}>
            <button
              type="button"
              className="wb-btn wb-btn-ghost wb-file-row"
              style={{
                justifyContent: "flex-start",
                height: "22px",
                padding: "0 6px",
                fontSize: "11px",
                fontWeight: activeBranchFilter === "" ? 600 : 400,
                background: activeBranchFilter === "" ? "var(--wb-row-selected)" : "transparent",
              }}
              onClick={() => onSelectBranchFilter("")}
            >
              Current Branch (HEAD)
            </button>
            <button
              type="button"
              className="wb-btn wb-btn-ghost wb-file-row"
              style={{
                justifyContent: "flex-start",
                height: "22px",
                padding: "0 6px",
                fontSize: "11px",
                fontWeight: activeBranchFilter === "__ALL__" ? 600 : 400,
                background: activeBranchFilter === "__ALL__" ? "var(--wb-row-selected)" : "transparent",
              }}
              onClick={() => onSelectBranchFilter("__ALL__")}
            >
              All Branches
            </button>
          </div>
        ) : null}

        <div>
          <button
            type="button"
            aria-expanded={showLocalBranches}
            className="wb-btn wb-btn-ghost"
            style={{ height: "20px", padding: "0 2px", fontSize: "11px", color: "var(--color-text-muted)", width: "100%", justifyContent: "flex-start" }}
            onClick={() => updateSidebarTree({ showLocalBranches: !showLocalBranches })}
          >
            {showLocalBranches ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
            <span>Local Branches ({refs?.localBranches.length ?? 0})</span>
          </button>
          {showLocalBranches ? (
            <div style={{ display: "flex", flexDirection: "column", gap: "1px" }}>
              {branchTree.folders.map((grp) => {
                const isCollapsed = collapsedBranchFolders.has(grp.prefix);
                return (
                  <div key={grp.prefix}>
                    <button
                      type="button"
                      aria-expanded={!isCollapsed}
                      className="wb-btn wb-btn-ghost wb-file-row"
                      style={{
                        width: "100%",
                        justifyContent: "flex-start",
                        gap: "4px",
                        height: "20px",
                        padding: "0 6px",
                        fontSize: "11px",
                        color: "var(--color-text-muted)",
                      }}
                      onClick={() => toggleBranchFolder(grp.prefix)}
                    >
                      {isCollapsed ? <ChevronRight size={10} /> : <ChevronDown size={10} />}
                      <Folder size={11} />
                      <span>{grp.prefix}/</span>
                      <span style={{ fontSize: "10px" }}>({grp.items.length})</span>
                    </button>
                    {!isCollapsed
                      ? grp.items.map((item) => renderBranchRow(item.branch, grp.prefix, item.leaf))
                      : null}
                  </div>
                );
              })}
              {branchTree.roots.map((b) => renderBranchRow(b))}
            </div>
          ) : null}
        </div>

        {mode === "standard" ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!newBranchName.trim()) return;
              onBranchOp("create", newBranchName);
              setNewBranchName("");
            }}
            style={{ display: "flex", gap: "3px", minWidth: 0 }}
          >
            <input
              aria-label="New branch name"
              className="wb-input wb-input-sm"
              placeholder="New branch..."
              value={newBranchName}
              onInput={(e) => setNewBranchName((e.target as HTMLInputElement).value)}
              style={{ flex: 1, minWidth: 0, width: "auto", height: "22px", fontSize: "11px" }}
            />
            <Button size="sm" type="submit" variant="secondary" style={{ height: "22px", padding: "0 6px", flexShrink: 0 }} disabled={!newBranchName.trim() || busy}>
              +
            </Button>
          </form>
        ) : null}

        {remoteGroups.length > 0 ? (
          <div style={{ borderTop: "1px solid var(--color-border)", paddingTop: "4px", display: "flex", flexDirection: "column", gap: "2px" }}>
            {remoteGroups.map((rg) => {
              const isOpen = showRemotes && !collapsedRemotes.has(rg.remote);
              return (
                <div key={rg.remote}>
                  <div className="wb-branch-row-wrap">
                    <input
                      type="checkbox"
                      className="wb-branch-check"
                      aria-label={`Filter graph by ${rg.remote}`}
                      checked={checkedGraphRefs.value.has(`remotes/${rg.remote}`)}
                      onChange={() => toggleRefInGraphFilter(`remotes/${rg.remote}`)}
                    />
                    <button
                      type="button"
                      className="wb-btn wb-btn-ghost"
                      title={rg.url || rg.remote}
                      style={{ height: "20px", padding: "0 2px", fontSize: "11px", color: "var(--color-text-muted)", flex: 1, justifyContent: "flex-start", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        if (!repoId) return;
                        contextMenuState.value = {
                          x: e.clientX,
                          y: e.clientY,
                          ariaLabel: `Remote ${rg.remote} menu`,
                          items: buildRemoteContextMenu(repoId, rg.remote, rg.url),
                        };
                      }}
                      onClick={() => {
                        if (!showRemotes) {
                          const next = new Set(collapsedRemotes);
                          next.delete(rg.remote);
                          updateSidebarTree({ showRemotes: true, collapsedRemotes: Array.from(next) });
                        } else {
                          toggleRemoteGroup(rg.remote);
                        }
                      }}
                    >
                      {isOpen ? <ChevronDown size={11} style={{ flexShrink: 0 }} /> : <ChevronRight size={11} style={{ flexShrink: 0 }} />}
                      <span style={{ flexShrink: 0 }}>
                        {rg.remote} ({rg.branches.length})
                      </span>
                      {rg.url ? (
                        <span style={{ fontSize: "10px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          - {rg.url}
                        </span>
                      ) : null}
                    </button>
                  </div>
                  {isOpen ? (
                    <div style={{ display: "flex", flexDirection: "column", gap: "1px", paddingLeft: "12px" }}>
                      {rg.branches.map((rb) => (
                        <div
                          key={rb}
                          title={rb}
                          style={{
                            fontSize: "11px",
                            lineHeight: "19px",
                            color: "var(--color-text-muted)",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          }}
                        >
                          {rb}
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        ) : null}

        <div style={{ borderTop: "1px solid var(--color-border)", paddingTop: "4px" }}>
          <button
            type="button"
            aria-expanded={showTags}
            className="wb-btn wb-btn-ghost"
            style={{ height: "20px", padding: "0 2px", fontSize: "11px", color: "var(--color-text-muted)", width: "100%", justifyContent: "flex-start" }}
            onContextMenu={(e) => {
              e.preventDefault();
              contextMenuState.value = {
                x: e.clientX,
                y: e.clientY,
                ariaLabel: "Tags menu",
                items: buildTagsHeaderContextMenu(),
              };
            }}
            onClick={() => updateSidebarTree({ showTags: !showTags })}
          >
            {showTags ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
            <span>Tags ({refs?.tags.length ?? 0})</span>
          </button>
          {showTags && refs && refs.tags.length > 0 ? (() => {
            const folderMap = new Map<string, Array<{ full: string; leaf: string }>>();
            const rootTags: string[] = [];
            for (const t of refs.tags) {
              const idx = t.indexOf("/");
              if (idx > 0 && idx < t.length - 1) {
                const pref = t.slice(0, idx);
                const list = folderMap.get(pref) ?? [];
                list.push({ full: t, leaf: t.slice(idx + 1) });
                folderMap.set(pref, list);
              } else {
                rootTags.push(t);
              }
            }
            const renderTagRow = (fullTag: string, labelText: string, indented = false) => (
              <div key={fullTag} className="wb-branch-row-wrap" style={{ paddingLeft: indented ? "14px" : "0" }}>
                <input
                  type="checkbox"
                  className="wb-branch-check"
                  aria-label={`Filter graph by tag ${fullTag}`}
                  checked={checkedGraphRefs.value.has(fullTag)}
                  onChange={() => toggleRefInGraphFilter(fullTag)}
                />
                <button
                  type="button"
                  className="wb-btn wb-btn-ghost wb-file-row"
                  style={{ flex: 1, minWidth: 0, justifyContent: "flex-start", gap: "4px", height: "20px", padding: "0 4px", fontSize: "11px" }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    if (!repoId) return;
                    contextMenuState.value = {
                      x: e.clientX,
                      y: e.clientY,
                      ariaLabel: `Tag ${fullTag} menu`,
                      items: buildTagContextMenu(repoId, fullTag),
                    };
                  }}
                  onClick={() => toggleRefInGraphFilter(fullTag)}
                >
                  <Tag size={10} style={{ flexShrink: 0 }} />
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {labelText}
                  </span>
                </button>
                <button
                  type="button"
                  aria-label={`Delete tag ${fullTag}`}
                  className="wb-btn wb-btn-ghost"
                  style={{ padding: "0 3px", height: "16px", flexShrink: 0 }}
                  onClick={() => confirmDeleteTag(fullTag, () => onBranchOp("delete_tag", fullTag))}
                >
                  &times;
                </button>
              </div>
            );
            return (
              <div style={{ display: "flex", flexDirection: "column", gap: "1px", marginTop: "3px" }}>
                {Array.from(folderMap.entries()).map(([prefix, list]) => {
                  const collapsed = collapsedTagFolders.has(prefix);
                  return (
                    <div key={prefix}>
                      <button
                        type="button"
                        aria-expanded={!collapsed}
                        className="wb-btn wb-btn-ghost wb-file-row"
                        style={{ width: "100%", justifyContent: "flex-start", gap: "4px", height: "20px", padding: "0 6px", fontSize: "11px", color: "var(--color-text-muted)" }}
                        onClick={() => {
                          const next = new Set(collapsedTagFolders);
                          if (next.has(prefix)) next.delete(prefix);
                          else next.add(prefix);
                          updateSidebarTree({ collapsedTagFolders: Array.from(next) });
                        }}
                      >
                        {collapsed ? <ChevronRight size={10} /> : <ChevronDown size={10} />}
                        <Folder size={11} />
                        <span>{prefix}/</span>
                        <span style={{ fontSize: "10px" }}>({list.length})</span>
                      </button>
                      {!collapsed ? list.map((x) => renderTagRow(x.full, x.leaf, true)) : null}
                    </div>
                  );
                })}
                {rootTags.map((t) => renderTagRow(t, t, false))}
              </div>
            );
          })() : null}
        </div>

        <div style={{ borderTop: "1px solid var(--color-border)", paddingTop: "4px" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <button
              type="button"
              aria-expanded={showWorktrees}
              className="wb-btn wb-btn-ghost"
              style={{ height: "20px", padding: "0 2px", fontSize: "11px", color: "var(--color-text-muted)" }}
              onClick={() => updateSidebarTree({ showWorktrees: !showWorktrees })}
            >
              {showWorktrees ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
              <Layers size={10} />
              <span>Worktrees ({repoWorktrees.value.length})</span>
            </button>
            <Button
              size="sm"
              variant="ghost"
              style={{ height: "18px", padding: "0 4px", fontSize: "10px" }}
              onClick={() => {
                activeScreen.value = "S05";
              }}
            >
              Manage
            </Button>
          </div>
          {showWorktrees && repoWorktrees.value.length > 0 ? (
            <div style={{ display: "flex", flexDirection: "column", gap: "2px", marginTop: "3px", paddingLeft: "10px" }}>
              {repoWorktrees.value.map((w) => (
                <div
                  key={w.path}
                  title={w.path}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: "4px",
                    fontSize: "11px",
                  }}
                >
                  <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: 1 }}>
                    {w.branch || "detached"}
                  </span>
                  <span style={{ fontSize: "10px", color: w.isMain ? "var(--color-text-muted)" : "var(--color-success)", flexShrink: 0 }}>
                    {w.isMain ? "main" : "linked"}
                  </span>
                </div>
              ))}
            </div>
          ) : null}
        </div>

        {mode === "standard" ? (
          <div style={{ borderTop: "1px solid var(--color-border)", paddingTop: "4px" }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <button
                type="button"
                className="wb-btn wb-btn-ghost"
                style={{ height: "20px", padding: "0 2px", fontSize: "11px", color: "var(--color-text-muted)" }}
                onClick={() => updateSidebarTree({ showStashes: !showStashes })}
              >
                {showStashes ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                <span>Stashes ({repoStashes.value.length})</span>
              </button>
              {onQuickStash ? (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy || !canQuickStash}
                  style={{ height: "18px", padding: "0 4px", fontSize: "10px" }}
                  onClick={onQuickStash}
                >
                  Save Stash
                </Button>
              ) : null}
            </div>
            {showStashes && repoStashes.value.length > 0 && repoId ? (
              <div style={{ display: "flex", flexDirection: "column", gap: "2px", marginTop: "3px" }}>
                {repoStashes.value.map((s) => (
                  <div key={s.oid} className="wb-branch-row-wrap" style={{ paddingLeft: "4px" }}>
                    <input
                      type="checkbox"
                      className="wb-branch-check"
                      aria-label={`Filter graph by stash@{${s.index}}`}
                      checked={checkedGraphRefs.value.has(`stash@{${s.index}}`)}
                      onChange={() => toggleRefInGraphFilter(`stash@{${s.index}}`)}
                    />
                    <button
                      type="button"
                      title={`Inspect or apply ${s.reference}: ${s.message}`}
                      className="wb-btn wb-btn-ghost wb-file-row"
                      style={{
                        flex: 1,
                        minWidth: 0,
                        justifyContent: "flex-start",
                        height: "19px",
                        padding: "0 3px",
                        fontSize: "11px",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        contextMenuState.value = {
                          x: e.clientX,
                          y: e.clientY,
                          ariaLabel: `Stash ${s.index} menu`,
                          items: buildStashContextMenu(repoId, s),
                        };
                      }}
                      onClick={() => {
                        selectedStashIndex.value = s.index;
                        activeScreen.value = "S12";
                      }}
                    >
                      <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {s.message}
                      </span>
                    </button>
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={`Pop #${s.index} stash`}
                      style={{ height: "18px", padding: "0 4px", fontSize: "10px", flexShrink: 0 }}
                      onClick={() => {
                        applyStashModalIndex.value = s.index;
                      }}
                    >
                      Pop #{s.index}
                    </Button>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}

        {(refs?.otherRefs?.length ?? 0) > 0 && repoId ? (
          <div style={{ borderTop: "1px solid var(--color-border)", paddingTop: "4px" }}>
            <button
              type="button"
              aria-expanded={showOtherRefs}
              className="wb-btn wb-btn-ghost"
              style={{ height: "20px", padding: "0 2px", fontSize: "11px", color: "var(--color-text-muted)", width: "100%", justifyContent: "flex-start" }}
              onClick={() => updateSidebarTree({ showOtherRefs: !showOtherRefs })}
            >
              {showOtherRefs ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
              <span>Other Refs ({refs?.otherRefs?.length ?? 0})</span>
            </button>
            {showOtherRefs ? (
              <div style={{ display: "flex", flexDirection: "column", gap: "1px", marginTop: "2px" }}>
                {(refs?.otherRefs ?? []).map((orRef) => (
                  <div key={orRef} className="wb-branch-row-wrap">
                    <input
                      type="checkbox"
                      className="wb-branch-check"
                      aria-label={`Filter graph by ${orRef}`}
                      checked={checkedGraphRefs.value.has(orRef)}
                      onChange={() => toggleRefInGraphFilter(orRef)}
                    />
                    <button
                      type="button"
                      className="wb-btn wb-btn-ghost wb-file-row"
                      style={{ flex: 1, minWidth: 0, justifyContent: "flex-start", height: "19px", padding: "0 4px", fontSize: "11px" }}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        contextMenuState.value = {
                          x: e.clientX,
                          y: e.clientY,
                          ariaLabel: `Other ref ${orRef} menu`,
                          items: buildOtherRefContextMenu(repoId, orRef),
                        };
                      }}
                      onClick={() => toggleRefInGraphFilter(orRef)}
                    >
                      <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {orRef}
                      </span>
                    </button>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    ),
  };
}

export function RepoBranchSidebar({
  width,
  defaultRepoPct = 76,
  storageKey = "hl.std.repoPct",
  busy = false,
  mode = "standard",
  activeBranchFilter = "",
  onSelectBranchFilter,
  onBranchOp,
  onQuickStash,
  canQuickStash = false,
}: {
  width: number;
  defaultRepoPct?: number;
  storageKey?: string;
  busy?: boolean;
  mode?: "standard" | "log";
  activeBranchFilter?: string;
  onSelectBranchFilter?: (branch: string) => void;
  onBranchOp: BranchActionHandler;
  onQuickStash?: () => void;
  canQuickStash?: boolean;
}) {
  const [repoPct, setRepoPct] = useState(() =>
    readClampedPref(storageKey, defaultRepoPct, 20, 88)
  );
  const colRef = useRef<HTMLElement>(null);
  const reposPane = useRepositoriesPane();
  const branchesPane = useBranchesPane({
    busy,
    mode,
    activeBranchFilter,
    onSelectBranchFilter,
    onBranchOp,
    onQuickStash,
    canQuickStash,
  });

  const startSplit = (e: PointerEvent) => {
    e.preventDefault();
    const onMove = (ev: PointerEvent) => {
      const rect = colRef.current?.getBoundingClientRect();
      if (!rect || rect.height <= 0) return;
      const pct = Math.max(22, Math.min(86, ((ev.clientY - rect.top) / rect.height) * 100));
      setRepoPct(pct);
      saveNumPref(storageKey, pct);
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  return (
    <aside
      ref={colRef}
      className="wb-std-left"
      style={{ width: `${width}px` }}
      aria-label="Repositories and branches"
    >
      <section className="wb-pane" style={{ height: `${repoPct}%`, minHeight: "110px" }}>
        <div className="wb-pane-header">
          <h2 style={{ margin: 0, fontSize: "var(--text-xs)", fontWeight: 600 }}>
            {reposPane.title}
          </h2>
          {reposPane.actions}
        </div>
        {reposPane.content}
      </section>

      <div
        className="wb-resizer-h"
        onPointerDown={startSplit}
        onDblClick={() => {
          setRepoPct(defaultRepoPct);
          saveNumPref(storageKey, defaultRepoPct);
        }}
      />

      <section className="wb-pane" style={{ flex: 1 }}>
        <div className="wb-pane-header">
          <h2 style={{ margin: 0, fontSize: "var(--text-xs)", fontWeight: 600 }}>
            {branchesPane.title}
          </h2>
          {branchesPane.actions}
        </div>
        {branchesPane.content}
      </section>
    </aside>
  );
}
