import { api, repoRead } from "../api/client";
import {
  activeRepoId,
  activeScreen,
  appendCommandOutput,
  askConfirm,
  clearRepoViewportState,
  conflictFilePath,
  diffData,
  diffScope,
  graphBranchFilter,
  graphSearchQuery,
  journalOptions,
  nextGraphReqSeq,
  openTabIds,
  pushToast,
  refsSummary,
  repoStashes,
  repoStatus,
  repoWorktrees,
  repositories,
  selectedDiffLineKeys,
  selectedFilePath,
  syncProgress,
  updateGraphRingBuffer,
  type RefsSummary,
  type Repository,
  type WorktreeEntry,
} from "../state/store";

function fetchFilteredGraph(repoId: string) {
  const seq = nextGraphReqSeq();
  return api
    .getGraph(
      repoId,
      0,
      journalOptions.value.commitLimit,
      graphSearchQuery.value || undefined,
      graphBranchFilter.value || undefined,
      journalOptions.value.showIncomingCommits,
      journalOptions.value.compactHistory
    )
    .then((g) => ({ g, seq }));
}

export async function refreshRepoSnapshot(repoId: string): Promise<void> {
  const [st, refs, graphRes, stashesRes, wtRes] = await repoRead(repoId, () =>
    Promise.all([
      api.getStatus(repoId),
      api.getRefs(repoId),
      fetchFilteredGraph(repoId),
      api.listStashes(repoId).catch(() => ({ stashes: [] })),
      api.listWorktrees(repoId).catch(() => ({ worktrees: [] })),
    ])
  );
  repoStatus.value = st;
  refsSummary.value = refs;
  repoStashes.value = stashesRes.stashes;
  repoWorktrees.value = wtRes.worktrees;
  updateGraphRingBuffer(0, graphRes.g.totalRows, graphRes.g.rows, graphRes.seq);
}

/** Upstream of a branch when its remote name differs from the local name, else null. */
export function differentUpstream(
  refs: RefsSummary | null,
  branch?: string,
  remote?: string
): string | null {
  const local = refs?.localBranches.find((b) => (branch ? b.name === branch : b.isHead));
  const up = local?.upstream;
  const owner = refs?.remotes.find((r) => up?.startsWith(`${r}/`));
  if (!local || !up || !owner || (remote && remote !== owner)) return null;
  return up === `${owner}/${local.name}` ? null : up;
}

export function confirmDiscardFile(repoId: string, path: string): void {
  const untracked =
    repoStatus.value?.files.find((f) => f.path === path)?.worktreeStatus === "?";
  askConfirm(
    "Discard Changes",
    untracked
      ? `${path} is not in Git. It will be deleted from disk and cannot be recovered.`
      : `Your unstaged changes to ${path} will be lost and cannot be recovered.`,
    untracked ? "Delete File" : "Discard",
    async () => {
      try {
        const res = await api.stageAction(repoId, { path, action: "discard" });
        repoStatus.value = res.status;
        selectedFilePath.value = null;
        appendCommandOutput("git checkout --", path, true);
        pushToast("success", `Discarded ${path}`);
        await refreshRepoSnapshot(repoId).catch(() => {});
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Discard failed";
        appendCommandOutput("git checkout --", msg, false);
        pushToast("error", msg);
      }
    }
  );
}

export function confirmAbort(onConfirm: () => unknown): void {
  const state = refsSummary.value?.mergeState ?? "merge";
  askConfirm(
    `Abort ${state}`,
    `The repository goes back to how it was before the ${state}. Conflict fixes made since then will be lost.`,
    `Abort ${state}`,
    onConfirm
  );
}

export function confirmDeleteTag(tagName: string, onConfirm: () => unknown): void {
  askConfirm(
    "Delete Tag",
    `Tag ${tagName} will be deleted from this repository. A copy already pushed to a remote is not deleted.`,
    "Delete Tag",
    onConfirm
  );
}

export function confirmRemoveWorktree(
  repoId: string,
  wt: WorktreeEntry,
  onRemoved?: (worktrees: WorktreeEntry[]) => void
): void {
  askConfirm(
    "Remove Worktree",
    `The folder ${wt.path} (${wt.branch || "detached"}) will be deleted, including any uncommitted changes in it.`,
    "Remove Worktree",
    async () => {
      try {
        const res = await api.removeWorktree(repoId, wt.path);
        repoWorktrees.value = res.worktrees;
        onRemoved?.(res.worktrees);
        pushToast("info", `Removed worktree ${wt.branch}`);
      } catch (err) {
        pushToast("error", err instanceof Error ? err.message : "Failed to remove worktree");
      }
    }
  );
}

export async function runSyncOp(
  repoId: string,
  op: "fetch" | "pull" | "push",
  opts: {
    remote?: string;
    branch?: string;
    rebasePull?: boolean;
    forceWithLease?: boolean;
    /** The user already saw which remote branch this push updates. */
    targetConfirmed?: boolean;
  } = {}
): Promise<boolean> {
  const remoteLabel = opts.remote || "remote";
  const label =
    op === "pull"
      ? `Pulling from ${remoteLabel}${opts.rebasePull ? " (rebase)" : ""}...`
      : op === "push"
        ? `Pushing ${opts.branch || "current branch"} to ${remoteLabel}...`
        : `Fetching ${remoteLabel}...`;
  syncProgress.value = { op, label };
  try {
    const res = await api.syncRepo(repoId, {
      op,
      remote: opts.remote,
      branch: opts.branch,
      rebasePull: opts.rebasePull,
      forceWithLease: opts.forceWithLease,
      targetConfirmed: opts.targetConfirmed,
    });
    if (res.confirmUpstream !== undefined) {
      const upstream = res.confirmUpstream;
      askConfirm(
        "Push to a Different Branch",
        `${opts.branch || "The current branch"} tracks ${upstream}, so this push updates ${upstream}. To push to another branch, cancel and use Push To...`,
        `Push to ${upstream}`,
        () => runSyncOp(repoId, op, { ...opts, targetConfirmed: true })
      );
      return false;
    }
    refsSummary.value = res.refs;
    repoStatus.value = res.status;
    appendCommandOutput(`git ${op}`, res.summary || `${op} succeeded`, true);
    const conflicted = res.status.files.find((f) => f.conflicted);
    if (conflicted || res.refs.mergeState !== "none") {
      conflictFilePath.value = conflicted?.path ?? null;
      activeScreen.value = "S10";
      pushToast("info", `${res.refs.mergeState.toUpperCase()} conflict. Resolve files and click Continue`);
    } else {
      pushToast("success", res.summary || `${op} succeeded`);
    }
    if (op !== "push") {
      const res = await fetchFilteredGraph(repoId).catch(() => null);
      if (res) updateGraphRingBuffer(0, res.g.totalRows, res.g.rows, res.seq);
    }
    return true;
  } catch (err) {
    const msg = err instanceof Error ? err.message : `${op} failed`;
    appendCommandOutput(`git ${op}`, msg, false);
    pushToast("error", msg);
    return false;
  } finally {
    syncProgress.value = null;
  }
}

export async function runBatchStageOp(
  repoId: string,
  action: "stage_all" | "unstage_all"
): Promise<void> {
  const label = action === "stage_all" ? "git add -A" : "git reset HEAD";
  try {
    const res = await api.stageAction(repoId, { path: "", action });
    repoStatus.value = res.status;
    selectedDiffLineKeys.value = new Set();
    appendCommandOutput(label, `${res.status.files.length} changed files`, true);
    if (selectedFilePath.value) {
      const d = await api
        .getDiff(repoId, selectedFilePath.value, diffScope.value, 0, 50)
        .catch(() => null);
      if (d) diffData.value = d;
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : `${label} failed`;
    appendCommandOutput(label, msg, false);
    pushToast("error", msg);
  }
}

export async function runQuickStashAll(repoId: string, message?: string): Promise<void> {
  try {
    const res = await api.createStash(repoId, {
      message,
      includeUntracked: true,
    });
    repoStatus.value = res.status;
    const list = await api.listStashes(repoId).catch(() => ({ stashes: [] }));
    repoStashes.value = list.stashes;
    diffData.value = null;
    selectedFilePath.value = null;
    appendCommandOutput("git stash push", "Saved working tree changes to stash", true);
    pushToast("success", "Saved changes to stash");
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Stash failed";
    appendCommandOutput("git stash push", msg, false);
    pushToast("error", msg);
  }
}

export async function runStashEntryOp(
  repoId: string,
  index: number,
  action: "apply" | "pop" | "drop",
  restoreIndex = false
): Promise<boolean> {
  try {
    const res = await api.applyStash(repoId, index, action, restoreIndex);
    repoStatus.value = res.status;
    repoStashes.value = res.stashes;
    appendCommandOutput(`git stash ${action}`, `stash@{${index}}`, true);
    if (res.status.files.some((f) => f.conflicted)) {
      conflictFilePath.value = res.status.files.find((f) => f.conflicted)?.path ?? null;
      activeScreen.value = "S10";
      pushToast("error", "Stash caused conflicts. Opened Conflict Solver");
    } else {
      pushToast("success", `Stash ${action}ed`);
    }
    return true;
  } catch (err) {
    const msg = err instanceof Error ? err.message : `Stash ${action} failed`;
    appendCommandOutput(`git stash ${action}`, msg, false);
    pushToast("error", msg);
    return false;
  }
}

export async function runMergeStateOp(
  repoId: string,
  action: "continue" | "skip" | "abort"
): Promise<boolean> {
  try {
    const res = await api.mergeStateOp(repoId, action);
    repoStatus.value = res.status;
    refsSummary.value = res.refs;
    appendCommandOutput(`git ${res.refs.mergeState === "none" ? "state" : res.refs.mergeState} ${action}`, res.summary, true);
    const nextConflicted = res.status.files.find((f) => f.conflicted);
    if (nextConflicted) {
      conflictFilePath.value = nextConflicted.path;
      pushToast("info", "Next conflicted commit ready in Conflict Solver");
    } else if (action === "abort" || res.refs.mergeState === "none") {
      if (activeScreen.value === "S10") activeScreen.value = "S04";
      pushToast("success", res.summary);
    } else {
      pushToast("success", res.summary);
    }
    const graphRes = await fetchFilteredGraph(repoId).catch(() => null);
    if (graphRes) updateGraphRingBuffer(0, graphRes.g.totalRows, graphRes.g.rows, graphRes.seq);
    return true;
  } catch (err) {
    const msg = err instanceof Error ? err.message : `Failed to ${action}`;
    appendCommandOutput(`merge-state ${action}`, msg, false);
    pushToast("error", msg);
    return false;
  }
}

/**
 * Open or focus a linked worktree as a repository tab.
 */
export async function openWorktreeTab(ownerRepo: Repository, wt: WorktreeEntry): Promise<void> {
  const existing = repositories.value.find(
    (r) => r.localPath.toLowerCase() === wt.path.toLowerCase()
  );
  if (existing) {
    clearRepoViewportState();
    if (!openTabIds.value.includes(existing.id)) {
      openTabIds.value = [...openTabIds.value, existing.id];
    }
    activeRepoId.value = existing.id;
    return;
  }
  try {
    const reg = await api.registerRepo({
      localPath: wt.path,
      name: `${ownerRepo.name} [${wt.branch || "worktree"}]`,
      groupId: ownerRepo.groupId ?? undefined,
    });
    const list = await api.listRepos();
    repositories.value = list.repositories;
    clearRepoViewportState();
    if (!openTabIds.value.includes(reg.repository.id)) {
      openTabIds.value = [...openTabIds.value, reg.repository.id];
    }
    activeRepoId.value = reg.repository.id;
  } catch (err) {
    pushToast("error", err instanceof Error ? err.message : "Failed to open worktree");
  }
}
