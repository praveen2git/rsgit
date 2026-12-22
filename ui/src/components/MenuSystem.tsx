import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { api } from "../api/client";
import {
  actionDialogState,
  activeRepoId,
  activeScreen,
  anchorCommitSha,
  appendCommandOutput,
  applyStashModalIndex,
  askConfirm,
  blameFilePath,
  BranchInfo,
  checkedGraphRefs,
  clearCommandOutput,
  conflictFilePath,
  contextMenuState,
  diffScope,
  draftCommitSummary,
  emitUiTrigger,
  fileCompareTarget,
  GraphRow,
  graphBranchFilter,
  graphRows,
  indexEditorOpen,
  joinHostPath,
  MenuItemDef,
  outputDrawerOpen,
  persistUiSetting,
  pushToast,
  refsSummary,
  repoGroups,
  repositories,
  Repository,
  repoStatus,
  repoWorktrees,
  searchReposModalOpen,
  selectedCommitFile,
  selectedCommitRow,
  selectedFilePath,
  selectedStashIndex,
  StashEntry,
  toolbarVisible,
  triggerDockAction,
} from "../state/store";
import { extendedPrefs, openPreferencesModal } from "../state/extendedPreferences";
import {
  confirmAbort,
  confirmDeleteTag,
  confirmDiscardFile,
  confirmRemoveWorktree,
  openWorktreeTab,
  refreshRepoSnapshot,
  runBatchStageOp,
  runMergeStateOp,
  runQuickStashAll,
  runStashEntryOp,
  runSyncOp,
} from "../utils/dailyActions";

export function copyToClipboard(text: string, label: string): void {
  if (!text) {
    pushToast("info", `Nothing to copy for ${label}`);
    return;
  }
  navigator.clipboard?.writeText(text).catch(() => {});
  pushToast("success", `Copied ${label}`);
}

export async function runBranchAction(
  repoId: string,
  input: Parameters<typeof api.branchOp>[1],
  toastLabel?: string
): Promise<boolean> {
  try {
    const res = await api.branchOp(repoId, input);
    refsSummary.value = res.refs;
    repoStatus.value = res.status;
    appendCommandOutput(`git ${input.action}`, res.summary, true);
    pushToast("success", toastLabel || res.summary);
    await refreshRepoSnapshot(repoId).catch(() => {});
    return true;
  } catch (err) {
    const msg = err instanceof Error ? err.message : `${input.action} failed`;
    appendCommandOutput(`git ${input.action}`, msg, false);
    pushToast("error", msg);
    return false;
  }
}

export async function runFileAction(
  repoId: string,
  input: Parameters<typeof api.fileOp>[1],
  toastLabel?: string
): Promise<boolean> {
  try {
    const res = await api.fileOp(repoId, input);
    repoStatus.value = res.status;
    appendCommandOutput(`file ${input.action}`, res.summary, true);
    pushToast("success", toastLabel || res.summary);
    await refreshRepoSnapshot(repoId).catch(() => {});
    return true;
  } catch (err) {
    const msg = err instanceof Error ? err.message : `${input.action} failed`;
    appendCommandOutput(`file ${input.action}`, msg, false);
    pushToast("error", msg);
    return false;
  }
}

function confirmDeleteFile(repoId: string, path: string): void {
  askConfirm(
    "Delete File",
    `${path} will be deleted from disk. Changes that are not committed cannot be recovered.`,
    "Delete File",
    () => runFileAction(repoId, { action: "delete", path })
  );
}

function confirmRollbackFile(repoId: string, path: string, sha?: string): void {
  askConfirm(
    "Replace File",
    `${path} will be replaced with the version from ${sha ? sha.slice(0, 7) : "HEAD"}. Changes to it that are not committed will be lost.`,
    "Replace File",
    () => runFileAction(repoId, { action: "rollback", path, sha: sha || "HEAD" })
  );
}

export async function runExternalTool(
  path: string,
  tool: "explorer" | "terminal" | "powershell" | "git_shell" | "vscode" | "editor"
): Promise<void> {
  if (!path) {
    pushToast("error", "No file or repository path available");
    return;
  }
  try {
    const res = await api.openExternal(path, tool);
    appendCommandOutput(`open ${tool}`, res.summary, true);
    pushToast("success", res.summary);
  } catch (err) {
    const msg = err instanceof Error ? err.message : `Failed to open ${tool}`;
    appendCommandOutput(`open ${tool}`, msg, false);
    pushToast("error", msg);
  }
}

export async function saveFileAsCopy(repoId: string, relPath: string, sha?: string): Promise<void> {
  try {
    const { content } = await api.getRawFile(repoId, relPath, sha);
    const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = relPath.split("/").pop() || "file.txt";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    pushToast("success", `Saved ${a.download}`);
  } catch (err) {
    pushToast("error", err instanceof Error ? err.message : "Save As failed");
  }
}

export function toggleRefInGraphFilter(refToken: string): void {
  const next = new Set(checkedGraphRefs.value);
  if (next.has(refToken)) {
    next.delete(refToken);
  } else {
    next.add(refToken);
  }
  checkedGraphRefs.value = next;
  graphBranchFilter.value = Array.from(next).join(",");
  emitUiTrigger("reload_graph");
}

function getActiveRepo(): Repository | null {
  return repositories.value.find((r) => r.id === activeRepoId.value) ?? null;
}

function getActiveFileContext(): { path: string; fullPath: string; sha?: string } | null {
  const repo = getActiveRepo();
  if (!repo) return null;
  if (selectedCommitFile.value && selectedCommitRow.value) {
    return {
      path: selectedCommitFile.value,
      fullPath: joinHostPath(repo.localPath, selectedCommitFile.value),
      sha: selectedCommitRow.value.oid,
    };
  }
  if (selectedFilePath.value) {
    return {
      path: selectedFilePath.value,
      fullPath: joinHostPath(repo.localPath, selectedFilePath.value),
    };
  }
  return null;
}

export function buildRepoContextMenu(
  repo: Repository,
  onSelectRepo: (id: string) => void,
  onOpenRepoTab: (id: string) => void,
  onCloseTab: (id: string) => void
): MenuItemDef[] {
  const groups = repoGroups.value;
  return [
    {
      id: "repo-open",
      label: "Open Repository",
      onSelect: () => {
        onOpenRepoTab(repo.id);
        activeScreen.value = "S04";
      },
    },
    {
      id: "repo-open-new-tab",
      label: "Open Repository in New Tab",
      onSelect: () => onOpenRepoTab(repo.id),
    },
    {
      id: "repo-open-wt",
      label: "Open Working Tree",
      onSelect: () => {
        onOpenRepoTab(repo.id);
        activeScreen.value = "S05";
      },
    },
    { id: "sep-repo-1", label: "", separator: true },
    {
      id: "repo-explorer",
      label: "Open in Explorer",
      onSelect: () => void runExternalTool(repo.localPath, "explorer"),
    },
    {
      id: "repo-terminal",
      label: "Open in Terminal",
      onSelect: () => void runExternalTool(repo.localPath, "terminal"),
    },
    {
      id: "repo-powershell",
      label: "Open in Powershell",
      onSelect: () => void runExternalTool(repo.localPath, "powershell"),
    },
    {
      id: "repo-gitshell",
      label: "Open in Git-Shell",
      onSelect: () => void runExternalTool(repo.localPath, "git_shell"),
    },
    {
      id: "repo-reveal",
      label: "Reveal in Explorer",
      onSelect: () => void runExternalTool(repo.localPath, "explorer"),
    },
    {
      id: "repo-vscode",
      label: "Open in VSCode",
      onSelect: () => void runExternalTool(repo.localPath, "vscode"),
    },
    { id: "sep-repo-2", label: "", separator: true },
    {
      id: "repo-close",
      label: "Close Repository",
      shortcut: "Ctrl+F4",
      onSelect: () => onCloseTab(repo.id),
    },
    { id: "sep-repo-3", label: "", separator: true },
    {
      id: "repo-commit",
      label: "Commit...",
      shortcut: "Ctrl+K",
      onSelect: () => {
        onSelectRepo(repo.id);
        activeScreen.value = "S04";
        emitUiTrigger("focus_commit");
      },
    },
    {
      id: "repo-pull",
      label: "Pull...",
      shortcut: "Alt+PageDown",
      onSelect: () => void runSyncOp(repo.id, "pull"),
    },
    {
      id: "repo-push",
      label: "Push",
      shortcut: "Alt+PageUp",
      onSelect: () => void runSyncOp(repo.id, "push"),
    },
    {
      id: "repo-sync",
      label: "Synchronize...",
      shortcut: "Ctrl+Y",
      onSelect: async () => {
        const pulled = await runSyncOp(repo.id, "pull");
        // runSyncOp also returns true when the pull stopped on a conflict.
        if (pulled && refsSummary.value?.mergeState === "none") await runSyncOp(repo.id, "push");
        await refreshRepoSnapshot(repo.id).catch(() => {});
      },
    },
    {
      id: "repo-refresh",
      label: "Refresh",
      shortcut: "F5",
      onSelect: () => void refreshRepoSnapshot(repo.id),
    },
    { id: "sep-repo-4", label: "", separator: true },
    {
      id: "repo-move-to",
      label: "Move To",
      children: [
        {
          id: "repo-move-ungrouped",
          label: "Ungrouped",
          checked: !repo.groupId,
          onSelect: async () => {
            await api.updateRepo(repo.id, { groupId: null });
            const list = await api.listRepos();
            repositories.value = list.repositories;
            repoGroups.value = list.groups;
          },
        },
        ...groups.map((g) => ({
          id: `repo-move-${g.id}`,
          label: g.name,
          checked: repo.groupId === g.id,
          onSelect: async () => {
            await api.updateRepo(repo.id, { groupId: g.id });
            const list = await api.listRepos();
            repositories.value = list.repositories;
            repoGroups.value = list.groups;
          },
        })),
        { id: "sep-move-new", label: "", separator: true },
        {
          id: "repo-move-new-group",
          label: "New Group...",
          onSelect: () => {
            actionDialogState.value = { kind: "add_group" };
          },
        },
      ],
    },
    {
      id: "repo-favorite",
      label: repo.isFavorite ? "Unmark Favorite" : "Mark as Favorite",
      checked: repo.isFavorite,
      onSelect: async () => {
        await api.updateRepo(repo.id, { isFavorite: !repo.isFavorite });
        const list = await api.listRepos();
        repositories.value = list.repositories;
      },
    },
    {
      id: "repo-remove",
      label: "Remove...",
      shortcut: "Delete",
      danger: true,
      onSelect: async () => {
        await api.removeRepo(repo.id);
        repositories.value = repositories.value.filter((r) => r.id !== repo.id);
        onCloseTab(repo.id);
        pushToast("info", `Removed ${repo.name}`);
      },
    },
    { id: "sep-repo-5", label: "", separator: true },
    {
      id: "repo-copy-path",
      label: "Copy Path",
      onSelect: () => copyToClipboard(repo.localPath, "repository path"),
    },
    {
      id: "repo-settings",
      label: "Settings...",
      shortcut: "Alt+Enter",
      onSelect: () => {
        actionDialogState.value = { kind: "repo_settings", repoId: repo.id };
      },
    },
  ];
}

export function buildHeadContextMenu(): MenuItemDef[] {
  const headOid = graphRows.value.find((r) => r.isHead)?.oid || "HEAD";
  const selectedSha = selectedCommitRow.value?.oid;
  return [
    {
      id: "head-reveal",
      label: "Reveal Commit",
      onSelect: () => {
        activeScreen.value = "S06";
        emitUiTrigger("reveal_commit", headOid);
      },
    },
    {
      id: "head-compare-head",
      label: "Compare with HEAD",
      disabled: true,
    },
    {
      id: "head-compare-selected",
      label: "Compare with Selected Commit",
      disabled: !selectedSha,
      onSelect: () => {
        if (selectedSha) {
          actionDialogState.value = {
            kind: "commit_compare",
            leftRef: "HEAD",
            rightRef: selectedSha,
          };
        }
      },
    },
    { id: "sep-head-1", label: "", separator: true },
    { id: "head-tag-details", label: "Show Tag Details", disabled: true },
    { id: "sep-head-2", label: "", separator: true },
    {
      id: "head-toggle",
      label: "Toggle",
      shortcut: "Space",
      onSelect: () => toggleRefInGraphFilter("HEAD"),
    },
  ];
}

export function buildBranchContextMenu(repoId: string, b: BranchInfo): MenuItemDef[] {
  const selectedSha = selectedCommitRow.value?.oid;
  const linkedWt = repoWorktrees.value.find((w) => !w.isMain && w.branch === b.name);
  const ownerRepo = repositories.value.find((r) => r.id === repoId);
  return [
    {
      id: "br-checkout",
      label: "Check Out...",
      shortcut: "Ctrl+G",
      disabled: b.isHead || Boolean(linkedWt),
      onSelect: () => void runBranchAction(repoId, { action: "checkout", name: b.name }),
    },
    ...(linkedWt && ownerRepo
      ? [
          {
            id: "br-open-wt",
            label: "Open Worktree",
            onSelect: () => void openWorktreeTab(ownerRepo, linkedWt),
          },
        ]
      : []),
    {
      id: "br-reveal",
      label: "Reveal Commit",
      onSelect: () => {
        activeScreen.value = "S06";
        toggleRefInGraphFilter(b.name);
      },
    },
    {
      id: "br-cmp-head",
      label: "Compare with HEAD",
      disabled: b.isHead,
      onSelect: () => {
        actionDialogState.value = {
          kind: "commit_compare",
          leftRef: "HEAD",
          rightRef: b.name,
        };
      },
    },
    {
      id: "br-cmp-sel",
      label: "Compare with Selected Commit",
      disabled: !selectedSha,
      onSelect: () => {
        if (selectedSha) {
          actionDialogState.value = {
            kind: "commit_compare",
            leftRef: b.name,
            rightRef: selectedSha,
          };
        }
      },
    },
    { id: "sep-br-1", label: "", separator: true },
    {
      id: "br-merge",
      label: "Merge...",
      shortcut: "Ctrl+M",
      disabled: b.isHead,
      onSelect: () => void runBranchAction(repoId, { action: "merge", name: b.name }),
    },
    {
      id: "br-rebase",
      label: "Rebase...",
      shortcut: "Ctrl+D",
      disabled: b.isHead,
      onSelect: () => void runBranchAction(repoId, { action: "rebase", name: b.name }),
    },
    {
      id: "br-ff-merge",
      label: "Fast-Forward Merge",
      disabled: b.isHead,
      onSelect: () => void runBranchAction(repoId, { action: "fast_forward", name: b.name }),
    },
    { id: "sep-br-2", label: "", separator: true },
    {
      id: "br-push",
      label: "Push",
      shortcut: "Alt+PageUp",
      onSelect: () => void runSyncOp(repoId, "push", { branch: b.name }),
    },
    {
      id: "br-push-to",
      label: "Push To...",
      shortcut: "Alt+Shift+PageUp",
      onSelect: () => {
        actionDialogState.value = { kind: "push_to", branchName: b.name };
      },
    },
    { id: "sep-br-3", label: "", separator: true },
    {
      id: "br-reset",
      label: "Reset...",
      shortcut: "Ctrl+R",
      onSelect: () => {
        actionDialogState.value = { kind: "reset", targetSha: b.name, label: b.name };
      },
    },
    {
      id: "br-reset-adv",
      label: "Reset Advanced...",
      shortcut: "Ctrl+Shift+R",
      onSelect: () => {
        actionDialogState.value = {
          kind: "reset",
          targetSha: b.name,
          label: b.name,
          advanced: true,
        };
      },
    },
    { id: "sep-br-4", label: "", separator: true },
    {
      id: "br-rename",
      label: "Rename...",
      shortcut: "F2",
      onSelect: () => emitUiTrigger("rename_branch", b.name),
    },
    {
      id: "br-delete",
      label: "Delete...",
      danger: true,
      disabled: b.isHead,
      onSelect: () => void runBranchAction(repoId, { action: "delete", name: b.name }),
    },
    { id: "sep-br-5", label: "", separator: true },
    {
      id: "br-set-upstream",
      label: "Set Tracked Branch...",
      onSelect: () => {
        actionDialogState.value = { kind: "set_upstream", branchName: b.name };
      },
    },
    {
      id: "br-stop-tracking",
      label: "Stop Tracking...",
      disabled: !b.upstream,
      onSelect: () => void runBranchAction(repoId, { action: "unset_upstream", name: b.name }),
    },
    { id: "sep-br-6", label: "", separator: true },
    {
      id: "br-copy-link",
      label: "Copy Link",
      onSelect: () => copyToClipboard(`git:${b.name}`, "branch link"),
    },
    {
      id: "br-copy",
      label: "Copy",
      shortcut: "Ctrl+C",
      onSelect: () => copyToClipboard(b.name, "branch name"),
    },
    { id: "sep-br-7", label: "", separator: true },
    { id: "br-tag-details", label: "Show Tag Details", disabled: true },
    { id: "sep-br-8", label: "", separator: true },
    {
      id: "br-toggle",
      label: "Toggle",
      shortcut: "Space",
      onSelect: () => toggleRefInGraphFilter(b.name),
    },
  ];
}

export function buildRemoteContextMenu(repoId: string, remote: string, url?: string): MenuItemDef[] {
  return [
    {
      id: "rem-push-to",
      label: "Push To...",
      shortcut: "Alt+Shift+PageUp",
      onSelect: () => {
        actionDialogState.value = { kind: "push_to", branchName: repoStatus.value?.branch };
      },
    },
    { id: "sep-rem-1", label: "", separator: true },
    {
      id: "rem-pull",
      label: "Pull...",
      shortcut: "Alt+PageDown",
      onSelect: () => void runSyncOp(repoId, "pull", { remote }),
    },
    {
      id: "rem-fetch",
      label: "Fetch",
      shortcut: "Alt+Shift+PageDown",
      onSelect: () => void runSyncOp(repoId, "fetch", { remote }),
    },
    {
      id: "rem-fetch-more",
      label: "Fetch More...",
      onSelect: () => void runSyncOp(repoId, "fetch", { remote }),
    },
    { id: "sep-rem-2", label: "", separator: true },
    {
      id: "rem-rename",
      label: "Rename...",
      shortcut: "F2",
      onSelect: () => {
        actionDialogState.value = { kind: "rename_remote", remoteName: remote };
      },
    },
    { id: "sep-rem-3", label: "", separator: true },
    {
      id: "rem-delete",
      label: "Delete...",
      danger: true,
      onSelect: () =>
        askConfirm(
          "Delete Remote",
          `Remote ${remote} and its remote branches will be removed from this repository, and local branches will stop tracking them. Nothing is deleted on the server.`,
          "Delete Remote",
          () => runBranchAction(repoId, { action: "remove_remote", name: remote })
        ),
    },
    { id: "sep-rem-4", label: "", separator: true },
    {
      id: "rem-copy-url",
      label: "Copy URL",
      disabled: !url,
      onSelect: () => copyToClipboard(url || "", "remote URL"),
    },
    { id: "sep-rem-5", label: "", separator: true },
    {
      id: "rem-set-depth",
      label: "Set Depth...",
      onSelect: () => {
        actionDialogState.value = { kind: "repo_settings", repoId };
      },
    },
    { id: "sep-rem-6", label: "", separator: true },
    {
      id: "rem-providers",
      label: "Providers",
      children: [
        {
          id: "rem-prov-prs",
          label: "View Pull Requests",
          onSelect: () => {
            activeScreen.value = "S13";
          },
        },
        {
          id: "rem-prov-accounts",
          label: "Hosting Accounts...",
          onSelect: () => {
            openPreferencesModal("hosting_providers");
          },
        },
      ],
    },
    { id: "sep-rem-7", label: "", separator: true },
    {
      id: "rem-props",
      label: "Properties...",
      onSelect: () => {
        actionDialogState.value = { kind: "repo_settings", repoId };
      },
    },
    { id: "rem-tag-details", label: "Show Tag Details", disabled: true },
    { id: "sep-rem-8", label: "", separator: true },
    {
      id: "rem-toggle",
      label: "Toggle",
      shortcut: "Space",
      onSelect: () => toggleRefInGraphFilter(`remotes/${remote}`),
    },
  ];
}

export function buildTagsHeaderContextMenu(): MenuItemDef[] {
  return [
    {
      id: "tags-add",
      label: "Add Tag...",
      shortcut: "Shift+F7",
      onSelect: () => {
        actionDialogState.value = { kind: "add_tag" };
      },
    },
    { id: "sep-tags-1", label: "", separator: true },
    { id: "tags-details", label: "Show Tag Details", disabled: true },
    { id: "sep-tags-2", label: "", separator: true },
    {
      id: "tags-toggle",
      label: "Toggle",
      shortcut: "Space",
      onSelect: () => toggleRefInGraphFilter("tags/*"),
    },
  ];
}

export function buildTagContextMenu(repoId: string, tagName: string): MenuItemDef[] {
  const selectedSha = selectedCommitRow.value?.oid;
  return [
    {
      id: "tag-checkout",
      label: "Check Out...",
      shortcut: "Ctrl+G",
      onSelect: () => void runBranchAction(repoId, { action: "checkout", name: tagName }),
    },
    {
      id: "tag-reveal",
      label: "Reveal Commit",
      onSelect: () => {
        activeScreen.value = "S06";
        toggleRefInGraphFilter(tagName);
      },
    },
    {
      id: "tag-cmp-head",
      label: "Compare with HEAD",
      onSelect: () => {
        actionDialogState.value = { kind: "commit_compare", leftRef: "HEAD", rightRef: tagName };
      },
    },
    {
      id: "tag-cmp-sel",
      label: "Compare with Selected Commit",
      disabled: !selectedSha,
      onSelect: () => {
        if (selectedSha) {
          actionDialogState.value = { kind: "commit_compare", leftRef: tagName, rightRef: selectedSha };
        }
      },
    },
    { id: "sep-tag-1", label: "", separator: true },
    {
      id: "tag-merge",
      label: "Merge...",
      shortcut: "Ctrl+M",
      onSelect: () => void runBranchAction(repoId, { action: "merge", name: tagName }),
    },
    { id: "sep-tag-2", label: "", separator: true },
    {
      id: "tag-push",
      label: "Push",
      shortcut: "Alt+PageUp",
      onSelect: () => void runSyncOp(repoId, "push", { branch: tagName }),
    },
    {
      id: "tag-push-to",
      label: "Push To...",
      shortcut: "Alt+Shift+PageUp",
      onSelect: () => {
        actionDialogState.value = { kind: "push_to", branchName: tagName };
      },
    },
    { id: "sep-tag-3", label: "", separator: true },
    {
      id: "tag-reset",
      label: "Reset...",
      shortcut: "Ctrl+R",
      onSelect: () => {
        actionDialogState.value = { kind: "reset", targetSha: tagName, label: tagName };
      },
    },
    {
      id: "tag-reset-adv",
      label: "Reset Advanced...",
      shortcut: "Ctrl+Shift+R",
      onSelect: () => {
        actionDialogState.value = {
          kind: "reset",
          targetSha: tagName,
          label: tagName,
          advanced: true,
        };
      },
    },
    { id: "sep-tag-4", label: "", separator: true },
    {
      id: "tag-delete",
      label: "Delete...",
      danger: true,
      onSelect: () =>
        confirmDeleteTag(tagName, () => runBranchAction(repoId, { action: "delete_tag", name: tagName })),
    },
    { id: "sep-tag-5", label: "", separator: true },
    {
      id: "tag-copy-link",
      label: "Copy Link",
      onSelect: () => copyToClipboard(`tag:${tagName}`, "tag link"),
    },
    {
      id: "tag-copy",
      label: "Copy",
      shortcut: "Ctrl+C",
      onSelect: () => copyToClipboard(tagName, "tag name"),
    },
    {
      id: "tag-copy-msg",
      label: "Copy Message",
      onSelect: () => copyToClipboard(tagName, "tag label"),
    },
    { id: "sep-tag-6", label: "", separator: true },
    { id: "tag-details", label: "Show Tag Details", onSelect: () => toggleRefInGraphFilter(tagName) },
    { id: "sep-tag-7", label: "", separator: true },
    {
      id: "tag-toggle",
      label: "Toggle",
      shortcut: "Space",
      onSelect: () => toggleRefInGraphFilter(tagName),
    },
  ];
}

export function buildOtherRefContextMenu(repoId: string, refName: string): MenuItemDef[] {
  const selectedSha = selectedCommitRow.value?.oid;
  return [
    {
      id: "oth-checkout",
      label: "Check Out...",
      shortcut: "Ctrl+G",
      onSelect: () => void runBranchAction(repoId, { action: "checkout", name: refName }),
    },
    {
      id: "oth-reveal",
      label: "Reveal Commit",
      onSelect: () => {
        activeScreen.value = "S06";
        toggleRefInGraphFilter(refName);
      },
    },
    {
      id: "oth-cmp-head",
      label: "Compare with HEAD",
      onSelect: () => {
        actionDialogState.value = { kind: "commit_compare", leftRef: "HEAD", rightRef: refName };
      },
    },
    {
      id: "oth-cmp-sel",
      label: "Compare with Selected Commit",
      disabled: !selectedSha,
      onSelect: () => {
        if (selectedSha) {
          actionDialogState.value = { kind: "commit_compare", leftRef: refName, rightRef: selectedSha };
        }
      },
    },
    { id: "sep-oth-1", label: "", separator: true },
    {
      id: "oth-copy",
      label: "Copy",
      shortcut: "Ctrl+C",
      onSelect: () => copyToClipboard(refName, "ref name"),
    },
    {
      id: "oth-toggle",
      label: "Toggle",
      shortcut: "Space",
      onSelect: () => toggleRefInGraphFilter(refName),
    },
  ];
}

export function buildStashContextMenu(repoId: string, stash: StashEntry): MenuItemDef[] {
  const selectedSha = selectedCommitRow.value?.oid;
  return [
    {
      id: "stash-apply",
      label: "Apply Stash...",
      shortcut: "Ctrl+Shift+S",
      onSelect: () => {
        applyStashModalIndex.value = stash.index;
      },
    },
    { id: "sep-st-1", label: "", separator: true },
    {
      id: "stash-reveal",
      label: "Reveal Commit",
      onSelect: () => {
        activeScreen.value = "S06";
        toggleRefInGraphFilter(`stash@{${stash.index}}`);
      },
    },
    {
      id: "stash-cmp-head",
      label: "Compare with HEAD",
      onSelect: () => {
        actionDialogState.value = { kind: "commit_compare", leftRef: "HEAD", rightRef: stash.oid };
      },
    },
    {
      id: "stash-cmp-sel",
      label: "Compare with Selected Commit",
      disabled: !selectedSha,
      onSelect: () => {
        if (selectedSha) {
          actionDialogState.value = { kind: "commit_compare", leftRef: stash.oid, rightRef: selectedSha };
        }
      },
    },
    { id: "sep-st-2", label: "", separator: true },
    {
      id: "stash-rename",
      label: "Rename Stash...",
      shortcut: "F2",
      onSelect: () => {
        actionDialogState.value = {
          kind: "rename_stash",
          stashIndex: stash.index,
          currentMessage: stash.message,
        };
      },
    },
    { id: "sep-st-3", label: "", separator: true },
    {
      id: "stash-drop",
      label: "Drop Stash...",
      danger: true,
      onSelect: () =>
        askConfirm(
          "Drop Stash",
          `"${stash.message}" will be deleted, including the changes saved in it.`,
          "Drop Stash",
          () => runStashEntryOp(repoId, stash.index, "drop")
        ),
    },
    { id: "sep-st-4", label: "", separator: true },
    {
      id: "stash-copy-msg",
      label: "Copy Message",
      onSelect: () => copyToClipboard(stash.message, "stash message"),
    },
    { id: "sep-st-5", label: "", separator: true },
    { id: "stash-tag-details", label: "Show Tag Details", disabled: true },
    { id: "sep-st-6", label: "", separator: true },
    {
      id: "stash-toggle",
      label: "Toggle",
      shortcut: "Space",
      onSelect: () => toggleRefInGraphFilter(`stash@{${stash.index}}`),
    },
  ];
}

export function buildCommitContextMenu(repoId: string, row: GraphRow): MenuItemDef[] {
  const shortSha = row.shortOid || row.oid.slice(0, 7);
  return [
    {
      id: "cm-checkout",
      label: "Check Out...",
      shortcut: "Ctrl+G",
      onSelect: () => void runBranchAction(repoId, { action: "checkout", name: row.oid }),
    },
    { id: "sep-cm-1", label: "", separator: true },
    {
      id: "cm-merge",
      label: "Merge...",
      shortcut: "Ctrl+M",
      onSelect: () => void runBranchAction(repoId, { action: "merge", name: row.oid }),
    },
    {
      id: "cm-cherry-pick",
      label: "Cherry-Pick...",
      shortcut: "Ctrl+Shift+M",
      onSelect: () => void runBranchAction(repoId, { action: "cherry_pick", name: row.oid }),
    },
    {
      id: "cm-revert",
      label: "Revert...",
      shortcut: "Ctrl+Alt+M",
      onSelect: () => void runBranchAction(repoId, { action: "revert", name: row.oid }),
    },
    {
      id: "cm-rebase",
      label: "Rebase...",
      shortcut: "Ctrl+D",
      onSelect: () => void runBranchAction(repoId, { action: "rebase", name: row.oid }),
    },
    { id: "sep-cm-2", label: "", separator: true },
    {
      id: "cm-modify",
      label: "Modify...",
      onSelect: () => {
        actionDialogState.value = { kind: "edit_message", currentMessage: row.subject };
      },
    },
    {
      id: "cm-split",
      label: "Split...",
      disabled: !row.isHead,
      onSelect: () => void runBranchAction(repoId, { action: "split_head", name: "HEAD" }),
    },
    {
      id: "cm-squash",
      label: "Squash...",
      shortcut: "Ctrl+J",
      onSelect: () => emitUiTrigger("open_rebase", row.oid),
    },
    {
      id: "cm-edit-msg",
      label: "Edit Message...",
      shortcut: "F2",
      onSelect: () => {
        actionDialogState.value = { kind: "edit_message", currentMessage: row.subject };
      },
    },
    {
      id: "cm-edit-author",
      label: "Edit Author...",
      onSelect: () => {
        actionDialogState.value = { kind: "repo_settings", repoId };
      },
    },
    {
      id: "cm-rebase-interactive",
      label: "Rebase Interactive From...",
      onSelect: () => emitUiTrigger("open_rebase", row.oid),
    },
    { id: "sep-cm-3", label: "", separator: true },
    {
      id: "cm-add-branch",
      label: "Add Branch...",
      shortcut: "F7",
      onSelect: () => {
        actionDialogState.value = { kind: "add_branch", startPoint: row.oid };
      },
    },
    {
      id: "cm-add-tag",
      label: "Add Tag...",
      shortcut: "Shift+F7",
      onSelect: () => {
        actionDialogState.value = { kind: "add_tag", startPoint: row.oid };
      },
    },
    {
      id: "cm-support-branch",
      label: "Start Support Branch...",
      onSelect: () => {
        actionDialogState.value = { kind: "add_branch", startPoint: row.oid };
      },
    },
    { id: "sep-cm-4", label: "", separator: true },
    {
      id: "cm-reset",
      label: "Reset...",
      shortcut: "Ctrl+R",
      onSelect: () => {
        actionDialogState.value = { kind: "reset", targetSha: row.oid, label: shortSha };
      },
    },
    {
      id: "cm-reset-adv",
      label: "Reset Advanced...",
      shortcut: "Ctrl+Shift+R",
      onSelect: () => {
        actionDialogState.value = {
          kind: "reset",
          targetSha: row.oid,
          label: shortSha,
          advanced: true,
        };
      },
    },
    {
      id: "cm-rollback",
      label: "Rollback To...",
      onSelect: () => {
        actionDialogState.value = { kind: "reset", targetSha: row.oid, label: shortSha };
      },
    },
    { id: "sep-cm-5", label: "", separator: true },
    {
      id: "cm-use-msg",
      label: "Use Message for Commit",
      shortcut: "Ctrl+Shift+K",
      onSelect: () => {
        draftCommitSummary.value = row.subject;
        activeScreen.value = "S04";
        emitUiTrigger("focus_commit");
      },
    },
    {
      id: "cm-copy-msg",
      label: "Copy Message",
      onSelect: () => copyToClipboard(row.subject, "commit message"),
    },
    {
      id: "cm-copy-link",
      label: "Copy Link",
      onSelect: () => copyToClipboard(`commit:${row.oid}`, "commit link"),
    },
    {
      id: "cm-copy-id",
      label: "Copy ID",
      onSelect: () => copyToClipboard(row.oid, "commit ID"),
    },
  ];
}

export function buildFileContextMenu(
  repo: Repository,
  relPath: string,
  options: { sha?: string; scope?: "wt" | "index" } = {}
): MenuItemDef[] {
  const fullPath = joinHostPath(repo.localPath, relPath);
  const fileName = relPath.split("/").pop() || relPath;
  const sha = options.sha;
  const scope = options.scope || "wt";
  return [
    {
      id: "file-show-changes",
      label: "Show Changes",
      shortcut: "F4",
      onSelect: () => {
        fileCompareTarget.value = { path: relPath, sha, scope };
      },
    },
    {
      id: "file-compare-wt",
      label: "Compare with Working Tree...",
      shortcut: "Shift+F4",
      onSelect: () => {
        fileCompareTarget.value = { path: relPath, sha: sha || "HEAD", scope: "wt" };
      },
    },
    {
      id: "file-open-wt",
      label: "Open from Working Tree",
      onSelect: () => {
        selectedFilePath.value = relPath;
        activeScreen.value = "S04";
      },
    },
    {
      id: "file-open-ext",
      label: "Open File",
      onSelect: () => void runExternalTool(fullPath, "editor"),
    },
    {
      id: "file-reveal",
      label: "Reveal in Explorer",
      onSelect: () => void runExternalTool(fullPath, "explorer"),
    },
    {
      id: "file-edit",
      label: "Edit",
      onSelect: () => void runExternalTool(fullPath, "editor"),
    },
    {
      id: "file-vscode",
      label: "Open in VSCode",
      onSelect: () => void runExternalTool(fullPath, "vscode"),
    },
    {
      id: "file-save-as",
      label: "Save As...",
      shortcut: "Ctrl+S",
      onSelect: () => void saveFileAsCopy(repo.id, relPath, sha),
    },
    { id: "sep-file-1", label: "", separator: true },
    {
      id: "file-log",
      label: "Log",
      shortcut: "Ctrl+L",
      onSelect: () => {
        activeScreen.value = "S06";
        emitUiTrigger("filter_commits", relPath);
      },
    },
    {
      id: "file-blame",
      label: "Blame",
      shortcut: "Ctrl+Shift+L",
      onSelect: () => {
        blameFilePath.value = relPath;
        activeScreen.value = "S11";
      },
    },
    {
      id: "file-investigate",
      label: "Investigate",
      shortcut: "Ctrl+Alt+Shift+L",
      onSelect: () => {
        blameFilePath.value = relPath;
        activeScreen.value = "S11";
      },
    },
    { id: "sep-file-2", label: "", separator: true },
    {
      id: "file-cherry-pick",
      label: "Cherry-Pick...",
      disabled: !sha,
      onSelect: () => {
        if (sha) void runBranchAction(repo.id, { action: "cherry_pick", name: sha });
      },
    },
    {
      id: "file-revert",
      label: "Revert...",
      onSelect: () => confirmRollbackFile(repo.id, relPath, sha),
    },
    {
      id: "file-rollback",
      label: "Rollback To...",
      onSelect: () => confirmRollbackFile(repo.id, relPath, sha),
    },
    { id: "sep-file-3", label: "", separator: true },
    {
      id: "file-stage",
      label: "Stage",
      shortcut: "Ctrl+T",
      onSelect: async () => {
        await api.stageAction(repo.id, { path: relPath, action: "stage" });
        await refreshRepoSnapshot(repo.id);
      },
    },
    {
      id: "file-unstage",
      label: "Unstage",
      shortcut: "Ctrl+Shift+T",
      onSelect: async () => {
        await api.stageAction(repo.id, { path: relPath, action: "unstage" });
        await refreshRepoSnapshot(repo.id);
      },
    },
    {
      id: "file-ignore",
      label: "Ignore...",
      onSelect: () => {
        actionDialogState.value = { kind: "ignore_file", relPath };
      },
    },
    {
      id: "file-rename",
      label: "Move or Rename...",
      onSelect: () => {
        actionDialogState.value = { kind: "rename_file", relPath };
      },
    },
    {
      id: "file-delete",
      label: "Delete...",
      danger: true,
      onSelect: () => confirmDeleteFile(repo.id, relPath),
    },
    { id: "sep-file-4", label: "", separator: true },
    {
      id: "file-copy-path",
      label: "Copy Path",
      shortcut: "Alt+Insert",
      onSelect: () => copyToClipboard(fullPath, "file path"),
    },
    {
      id: "file-copy-rel",
      label: "Copy Relative Path",
      shortcut: "Alt+Shift+Insert",
      onSelect: () => copyToClipboard(relPath, "relative path"),
    },
    {
      id: "file-copy-name",
      label: "Copy Name",
      onSelect: () => copyToClipboard(fileName, "file name"),
    },
  ];
}

function MenuItemsList({
  items,
  onCloseAll,
}: {
  items: MenuItemDef[];
  onCloseAll: () => void;
}) {
  const [subOpenId, setSubOpenId] = useState<string | null>(null);
  return (
    <div style={{ position: "relative" }}>
      {items.map((item) => {
        if (item.separator) {
          return <div key={item.id} className="wb-menu-sep" role="separator" />;
        }
        const hasChildren = Boolean(item.children?.length);
        return (
          <div
            key={item.id}
            style={{ position: "relative" }}
            onMouseEnter={() => setSubOpenId(hasChildren ? item.id : null)}
          >
            <button
              type="button"
              role="menuitem"
              className={`wb-menu-item${item.danger ? " wb-menu-item-danger" : ""}`}
              disabled={item.disabled}
              aria-disabled={item.disabled ? "true" : undefined}
              onClick={() => {
                if (item.disabled) return;
                if (hasChildren) {
                  setSubOpenId(subOpenId === item.id ? null : item.id);
                  return;
                }
                onCloseAll();
                item.onSelect?.();
              }}
            >
              <span className="wb-menu-item-left">
                <span className="wb-menu-check" aria-hidden="true">
                  {item.checked ? "✓" : ""}
                </span>
                <span>{item.label}</span>
              </span>
              {item.shortcut ? (
                <span className="wb-menu-shortcut">{item.shortcut}</span>
              ) : hasChildren ? (
                <span className="wb-menu-shortcut" aria-hidden="true">
                  ›
                </span>
              ) : null}
            </button>
            {hasChildren && subOpenId === item.id ? (
              <div
                className="wb-menu-popup"
                role="menu"
                style={{
                  position: "absolute",
                  left: "calc(100% - 4px)",
                  top: "-4px",
                  zIndex: 2010,
                }}
              >
                <MenuItemsList items={item.children!} onCloseAll={onCloseAll} />
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

export function ContextMenuOverlay() {
  const cm = contextMenuState.value;
  const popupRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState<{ left: number; top: number }>({ left: 0, top: 0 });

  useEffect(() => {
    if (!cm) return;
    const width = 260;
    const estHeight = Math.min(window.innerHeight - 16, cm.items.length * 26 + 16);
    setCoords({
      left: Math.max(8, Math.min(cm.x, window.innerWidth - width - 8)),
      top: Math.max(8, Math.min(cm.y, window.innerHeight - estHeight - 8)),
    });
    const handleDown = (e: MouseEvent) => {
      if (popupRef.current && !popupRef.current.contains(e.target as Node)) {
        contextMenuState.value = null;
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") contextMenuState.value = null;
    };
    window.addEventListener("mousedown", handleDown);
    window.addEventListener("keydown", handleKey);
    return () => {
      window.removeEventListener("mousedown", handleDown);
      window.removeEventListener("keydown", handleKey);
    };
  }, [cm]);

  if (!cm) return null;
  return (
    <div role="region" aria-label={`${cm.ariaLabel} container`}>
      <div
        ref={popupRef}
        className="wb-menu-popup"
        role="menu"
        aria-label={cm.ariaLabel}
        style={{ left: `${coords.left}px`, top: `${coords.top}px` }}
      >
        <MenuItemsList
          items={cm.items}
          onCloseAll={() => {
            contextMenuState.value = null;
          }}
        />
      </div>
    </div>
  );
}

export function TopMenuBar({
  onCloseTab,
  onOpenClone,
  rightSlot,
}: {
  onCloseTab: (id: string) => void;
  onOpenClone?: () => void;
  rightSlot?: ComponentChildren;
}) {
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [anchorPos, setAnchorPos] = useState<{ left: number; top: number }>({ left: 8, top: 28 });
  const barRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!openMenuId) return;
    const handleDown = (e: MouseEvent) => {
      if (barRef.current && !barRef.current.contains(e.target as Node)) {
        setOpenMenuId(null);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpenMenuId(null);
    };
    window.addEventListener("mousedown", handleDown);
    window.addEventListener("keydown", handleKey);
    return () => {
      window.removeEventListener("mousedown", handleDown);
      window.removeEventListener("keydown", handleKey);
    };
  }, [openMenuId]);

  const repo = getActiveRepo();
  const repoId = repo?.id || "";
  const status = repoStatus.value;
  const refs = refsSummary.value;
  const fileCtx = getActiveFileContext();
  const selCommit = selectedCommitRow.value;
  const mergeInProgress = Boolean(refs && refs.mergeState !== "none");
  const bisectActive = Boolean(refs?.bisectActive);
  const hasRepo = Boolean(repo);
  const hasFile = Boolean(repo && fileCtx);

  const buildTopMenus = (): Array<{ id: string; label: string; items: MenuItemDef[] }> => [
    {
      id: "Repository",
      label: "Repository",
      items: [
        {
          id: "m-repo-add",
          label: "Add or Create...",
          shortcut: "Ctrl+O",
          onSelect: () => {
            activeScreen.value = "S02";
          },
        },
        {
          id: "m-repo-group",
          label: "Add Group...",
          onSelect: () => {
            actionDialogState.value = { kind: "add_group" };
          },
        },
        {
          id: "m-repo-clone",
          label: "Clone...",
          shortcut: "Ctrl+Shift+O",
          onSelect: () => {
            if (onOpenClone) onOpenClone();
            else activeScreen.value = "S02";
          },
        },
        {
          id: "m-repo-search",
          label: "Search for Repositories...",
          onSelect: () => {
            searchReposModalOpen.value = true;
          },
        },
        {
          id: "m-repo-close",
          label: "Close Repository",
          shortcut: "Ctrl+F4",
          disabled: !hasRepo,
          onSelect: () => {
            if (repo) onCloseTab(repo.id);
          },
        },
        { id: "sep-mr-1", label: "", separator: true },
        {
          id: "m-repo-wt-add",
          label: "Add Worktree...",
          disabled: !hasRepo,
          onSelect: () => {
            actionDialogState.value = { kind: "add_branch", startPoint: "HEAD" };
          },
        },
        {
          id: "m-repo-wt-rm",
          label: "Remove Worktree",
          disabled: !hasRepo || repoWorktrees.value.length <= 1,
          children: repoWorktrees.value
            .filter((w) => !w.isMain)
            .map((w) => ({
              id: `m-repo-wt-rm-${w.path}`,
              label: `${w.branch || w.path}...`,
              onSelect: () => {
                if (repo) confirmRemoveWorktree(repo.id, w);
              },
            })),
        },
        {
          id: "m-repo-wt-prune",
          label: "Prune Obsolete Worktrees...",
          disabled: !hasRepo,
          onSelect: () => {
            if (repo) void runBranchAction(repo.id, { action: "prune_worktrees", name: "" });
          },
        },
        { id: "sep-mr-2", label: "", separator: true },
        {
          id: "m-repo-settings",
          label: "Settings...",
          shortcut: "Alt+Enter",
          disabled: !hasRepo,
          onSelect: () => {
            if (repo) actionDialogState.value = { kind: "repo_settings", repoId: repo.id };
          },
        },
        {
          id: "m-repo-gitconfig",
          label: "Edit Git Config",
          disabled: !hasRepo,
          children: [
            {
              id: "m-repo-gc-edit",
              label: "Repository Config...",
              onSelect: () => {
                if (repo) actionDialogState.value = { kind: "repo_settings", repoId: repo.id };
              },
            },
            {
              id: "m-repo-gc-ext",
              label: "Open .git/config in Editor",
              onSelect: () => {
                if (repo) void runExternalTool(joinHostPath(repo.localPath, ".git/config"), "editor");
              },
            },
          ],
        },
        { id: "sep-mr-3", label: "", separator: true },
        {
          id: "m-repo-close-win",
          label: "Close Window",
          onSelect: () => {
            if (repo) onCloseTab(repo.id);
          },
        },
      ],
    },
    {
      id: "Edit",
      label: "Edit",
      items: [
        {
          id: "m-edit-reveal",
          label: "Reveal Commit",
          disabled: !hasRepo,
          onSelect: () => {
            activeScreen.value = "S06";
            if (selCommit) emitUiTrigger("reveal_commit", selCommit.oid);
          },
        },
        {
          id: "m-edit-filter-commits",
          label: "Filter Commits",
          shortcut: "Ctrl+F",
          disabled: !hasRepo,
          onSelect: () => emitUiTrigger("filter_commits"),
        },
        {
          id: "m-edit-filter-files",
          label: "Filter Files",
          shortcut: "Ctrl+F",
          disabled: !hasRepo,
          onSelect: () => emitUiTrigger("filter_files"),
        },
        { id: "sep-me-1", label: "", separator: true },
        {
          id: "m-edit-copy-msg",
          label: "Copy Message",
          disabled: !selCommit,
          onSelect: () => copyToClipboard(selCommit?.subject || "", "commit message"),
        },
        {
          id: "m-edit-copy-link",
          label: "Copy Link",
          disabled: !selCommit && !status?.branch,
          onSelect: () =>
            copyToClipboard(
              selCommit ? `commit:${selCommit.oid}` : `branch:${status?.branch || ""}`,
              "link"
            ),
        },
        {
          id: "m-edit-copy-id",
          label: "Copy ID",
          disabled: !selCommit,
          onSelect: () => copyToClipboard(selCommit?.oid || "", "commit ID"),
        },
        {
          id: "m-edit-copy-path",
          label: "Copy Path",
          disabled: !hasFile,
          onSelect: () => copyToClipboard(fileCtx?.fullPath || "", "path"),
        },
        {
          id: "m-edit-copy-rel",
          label: "Copy Relative Path",
          disabled: !hasFile,
          onSelect: () => copyToClipboard(fileCtx?.path || "", "relative path"),
        },
        {
          id: "m-edit-copy-name",
          label: "Copy Name",
          disabled: !hasFile,
          onSelect: () => copyToClipboard(fileCtx?.path.split("/").pop() || "", "file name"),
        },
        { id: "sep-me-2", label: "", separator: true },
        {
          id: "m-edit-use-msg",
          label: "Use Message for Commit",
          shortcut: "Ctrl+Shift+K",
          disabled: !selCommit,
          onSelect: () => {
            if (selCommit) {
              draftCommitSummary.value = selCommit.subject;
              activeScreen.value = "S04";
              emitUiTrigger("focus_commit");
            }
          },
        },
        {
          id: "m-edit-clear-out",
          label: "Clear Output",
          shortcut: "Ctrl+Backspace",
          onSelect: () => {
            clearCommandOutput();
            pushToast("info", "Cleared command output");
          },
        },
        { id: "sep-me-3", label: "", separator: true },
        {
          id: "m-edit-child-commit",
          label: "Select Child Commit",
          shortcut: "Alt+Up",
          disabled: !hasRepo,
          onSelect: () => emitUiTrigger("select_child_commit"),
        },
        {
          id: "m-edit-parent-commit",
          label: "Select Parent Commit",
          shortcut: "Alt+Down",
          disabled: !hasRepo,
          onSelect: () => emitUiTrigger("select_parent_commit"),
        },
        { id: "sep-me-4", label: "", separator: true },
        {
          id: "m-edit-prefs",
          label: "Preferences",
          shortcut: extendedPrefs.value.shortcuts["view.preferences"] || "Ctrl+,",
          onSelect: () => {
            openPreferencesModal("main_window");
          },
        },
      ],
    },
    {
      id: "View",
      label: "View",
      items: [
        {
          id: "m-view-prev",
          label: "Previous Change",
          shortcut: "Shift+F6",
          disabled: !hasRepo,
          onSelect: () => emitUiTrigger("prev_change"),
        },
        {
          id: "m-view-next",
          label: "Next Change",
          shortcut: "F6",
          disabled: !hasRepo,
          onSelect: () => emitUiTrigger("next_change"),
        },
        { id: "sep-mv-1", label: "", separator: true },
        {
          id: "m-view-refresh",
          label: "Refresh",
          shortcut: "F5",
          disabled: !hasRepo,
          onSelect: () => {
            if (repo) void refreshRepoSnapshot(repo.id);
          },
        },
        {
          id: "m-view-toolbar",
          label: "Show Toolbar",
          checked: toolbarVisible.value,
          onSelect: () => {
            const next = !toolbarVisible.value;
            toolbarVisible.value = next;
            persistUiSetting("hl.toolbarVisible", next);
          },
        },
        {
          id: "m-view-output",
          label: "Show Output Console",
          checked: outputDrawerOpen.value,
          onSelect: () => {
            outputDrawerOpen.value = !outputDrawerOpen.value;
          },
        },
        {
          id: "m-view-anchor",
          label: "Set Anchor Commit",
          shortcut: "Ctrl+I",
          disabled: !selCommit,
          onSelect: () => {
            if (selCommit) {
              anchorCommitSha.value = selCommit.oid;
              pushToast("info", `Anchor commit set to ${selCommit.shortOid}`);
            }
          },
        },
        {
          id: "m-view-compare-anchor",
          label: "Compare Anchor with Selected",
          disabled: !anchorCommitSha.value || !selCommit,
          onSelect: () => {
            if (anchorCommitSha.value && selCommit) {
              actionDialogState.value = {
                kind: "commit_compare",
                leftRef: anchorCommitSha.value,
                rightRef: selCommit.oid,
              };
            }
          },
        },
      ],
    },
    {
      id: "Remote",
      label: "Remote",
      items: [
        {
          id: "m-rem-pull",
          label: "Pull...",
          shortcut: "Alt+PageDown",
          disabled: !hasRepo,
          onSelect: () => {
            if (repo) void runSyncOp(repo.id, "pull");
          },
        },
        {
          id: "m-rem-fetch",
          label: "Fetch",
          shortcut: "Alt+Shift+PageDown",
          disabled: !hasRepo,
          onSelect: () => {
            if (repo) void runSyncOp(repo.id, "fetch");
          },
        },
        {
          id: "m-rem-push",
          label: "Push",
          shortcut: "Alt+PageUp",
          disabled: !hasRepo,
          onSelect: () => {
            if (repo) void runSyncOp(repo.id, "push");
          },
        },
        {
          id: "m-rem-push-to",
          label: "Push To...",
          shortcut: "Alt+Shift+PageUp",
          disabled: !hasRepo,
          onSelect: () => {
            actionDialogState.value = { kind: "push_to", branchName: status?.branch };
          },
        },
        { id: "sep-mrem-1", label: "", separator: true },
        {
          id: "m-rem-settings",
          label: "Remote Settings...",
          disabled: !hasRepo,
          onSelect: () => {
            if (repo) actionDialogState.value = { kind: "repo_settings", repoId: repo.id };
          },
        },
      ],
    },
    {
      id: "Local",
      label: "Local",
      items: [
        {
          id: "m-loc-edit",
          label: "Edit File",
          disabled: !hasFile,
          onSelect: () => {
            if (fileCtx) void runExternalTool(fileCtx.fullPath, "editor");
          },
        },
        {
          id: "m-loc-eol",
          label: "Fix Line-Endings...",
          disabled: !hasFile,
          onSelect: () => {
            if (repo && fileCtx) void runFileAction(repo.id, { action: "fix_eol", path: fileCtx.path });
          },
        },
        {
          id: "m-loc-stage",
          label: "Stage",
          shortcut: "Ctrl+T",
          disabled: !hasFile,
          onSelect: async () => {
            if (repo && fileCtx) {
              await api.stageAction(repo.id, { path: fileCtx.path, action: "stage" });
              await refreshRepoSnapshot(repo.id);
            }
          },
        },
        {
          id: "m-loc-unstage",
          label: "Unstage",
          shortcut: "Ctrl+Shift+T",
          disabled: !hasFile,
          onSelect: async () => {
            if (repo && fileCtx) {
              await api.stageAction(repo.id, { path: fileCtx.path, action: "unstage" });
              await refreshRepoSnapshot(repo.id);
            }
          },
        },
        {
          id: "m-loc-index",
          label: "Index Editor",
          disabled: !hasFile,
          onSelect: () => {
            indexEditorOpen.value = true;
          },
        },
        {
          id: "m-loc-ignore",
          label: "Ignore...",
          disabled: !hasFile,
          onSelect: () => {
            if (fileCtx) actionDialogState.value = { kind: "ignore_file", relPath: fileCtx.path };
          },
        },
        {
          id: "m-loc-rename",
          label: "Move or Rename...",
          disabled: !hasFile,
          onSelect: () => {
            if (fileCtx) actionDialogState.value = { kind: "rename_file", relPath: fileCtx.path };
          },
        },
        {
          id: "m-loc-resolve",
          label: "Resolve",
          disabled: !hasRepo,
          children: [
            {
              id: "m-loc-res-solver",
              label: "Open Conflict Solver...",
              onSelect: () => {
                if (fileCtx) conflictFilePath.value = fileCtx.path;
                activeScreen.value = "S10";
              },
            },
          ],
        },
        {
          id: "m-loc-assume",
          label: "Toggle 'Assume Unchanged'",
          disabled: !hasFile,
          onSelect: () => {
            if (repo && fileCtx) {
              void runFileAction(repo.id, { action: "assume_unchanged", path: fileCtx.path });
            }
          },
        },
        {
          id: "m-loc-skipwt",
          label: "Toggle 'Skip Worktree'",
          disabled: !hasFile,
          onSelect: () => {
            if (repo && fileCtx) {
              void runFileAction(repo.id, { action: "skip_worktree", path: fileCtx.path });
            }
          },
        },
        { id: "sep-ml-1", label: "", separator: true },
        {
          id: "m-loc-commit",
          label: "Commit...",
          shortcut: "Ctrl+K",
          disabled: !hasRepo,
          onSelect: () => {
            activeScreen.value = "S04";
            emitUiTrigger("focus_commit");
          },
        },
        {
          id: "m-loc-stage-all",
          label: "Stage All Changes",
          disabled: !hasRepo,
          onSelect: () => {
            if (repo) void runBatchStageOp(repo.id, "stage_all");
          },
        },
        {
          id: "m-loc-unstage-all",
          label: "Unstage All Changes",
          disabled: !hasRepo,
          onSelect: () => {
            if (repo) void runBatchStageOp(repo.id, "unstage_all");
          },
        },
        {
          id: "m-loc-reset",
          label: "Reset...",
          shortcut: "Ctrl+R",
          disabled: !hasRepo,
          onSelect: () => {
            actionDialogState.value = {
              kind: "reset",
              targetSha: selCommit?.oid || "HEAD",
              label: selCommit?.shortOid || "HEAD",
            };
          },
        },
        {
          id: "m-loc-reset-adv",
          label: "Reset Advanced...",
          shortcut: "Ctrl+Shift+R",
          disabled: !hasRepo,
          onSelect: () => {
            actionDialogState.value = {
              kind: "reset",
              targetSha: selCommit?.oid || "HEAD",
              label: selCommit?.shortOid || "HEAD",
              advanced: true,
            };
          },
        },
        {
          id: "m-loc-undo",
          label: "Undo Last Commit...",
          disabled: !hasRepo,
          onSelect: () => {
            if (repo) void runBranchAction(repo.id, { action: "undo_last_commit", name: "HEAD" });
          },
        },
        {
          id: "m-loc-discard",
          label: "Discard...",
          disabled: !hasFile,
          onSelect: () => {
            if (repo && fileCtx) confirmDiscardFile(repo.id, fileCtx.path);
          },
        },
        {
          id: "m-loc-delete",
          label: "Delete...",
          danger: true,
          disabled: !hasFile,
          onSelect: () => {
            if (repo && fileCtx) confirmDeleteFile(repo.id, fileCtx.path);
          },
        },
        {
          id: "m-loc-clean",
          label: "Clean Working Tree...",
          disabled: !hasRepo,
          onSelect: () => {
            if (!repo) return;
            const count = status?.files.filter((f) => f.worktreeStatus === "?").length ?? 0;
            askConfirm(
              "Clean Working Tree",
              `All files that are not in Git (${count} listed now) will be deleted from disk and cannot be recovered. Ignored files are kept.`,
              "Delete Files",
              () => runBranchAction(repo.id, { action: "clean_wt", name: "" }, "Deleted untracked files")
            );
          },
        },
        { id: "sep-ml-2", label: "", separator: true },
        {
          id: "m-loc-stash-all",
          label: "Stash All...",
          disabled: !hasRepo,
          onSelect: () => {
            if (repo) void runQuickStashAll(repo.id);
          },
        },
        {
          id: "m-loc-apply-stash",
          label: "Apply Stash...",
          shortcut: "Ctrl+Shift+S",
          disabled: !hasRepo,
          onSelect: () => {
            applyStashModalIndex.value = selectedStashIndex.value ?? 0;
          },
        },
        {
          id: "m-loc-rename-stash",
          label: "Rename Stash...",
          disabled: !hasRepo || selectedStashIndex.value === null,
          onSelect: () => {
            if (selectedStashIndex.value !== null) {
              actionDialogState.value = {
                kind: "rename_stash",
                stashIndex: selectedStashIndex.value,
                currentMessage: "",
              };
            }
          },
        },
        {
          id: "m-loc-gc",
          label: "Run Garbage Collector...",
          disabled: !hasRepo,
          onSelect: () => {
            if (repo) void runBranchAction(repo.id, { action: "gc", name: "" });
          },
        },
      ],
    },
    {
      id: "Branch",
      label: "Branch",
      items: [
        {
          id: "m-br-gitflow",
          label: "Git-Flow",
          disabled: !hasRepo,
          children: [
            {
              id: "m-br-gf-feat",
              label: "Start Feature Branch...",
              onSelect: () => {
                actionDialogState.value = { kind: "git_flow", mode: "feature" };
              },
            },
            {
              id: "m-br-gf-rel",
              label: "Start Release Branch...",
              onSelect: () => {
                actionDialogState.value = { kind: "git_flow", mode: "release" };
              },
            },
            {
              id: "m-br-gf-hotfix",
              label: "Start Hotfix Branch...",
              onSelect: () => {
                actionDialogState.value = { kind: "git_flow", mode: "hotfix" };
              },
            },
          ],
        },
        { id: "sep-mbr-1", label: "", separator: true },
        {
          id: "m-br-checkout",
          label: "Check Out...",
          shortcut: "Ctrl+G",
          disabled: !selCommit,
          onSelect: () => {
            if (repo && selCommit) void runBranchAction(repo.id, { action: "checkout", name: selCommit.oid });
          },
        },
        {
          id: "m-br-merge",
          label: "Merge...",
          shortcut: "Ctrl+M",
          disabled: !selCommit,
          onSelect: () => {
            if (repo && selCommit) void runBranchAction(repo.id, { action: "merge", name: selCommit.oid });
          },
        },
        {
          id: "m-br-cherry",
          label: "Cherry-Pick...",
          shortcut: "Ctrl+Shift+M",
          disabled: !selCommit,
          onSelect: () => {
            if (repo && selCommit) void runBranchAction(repo.id, { action: "cherry_pick", name: selCommit.oid });
          },
        },
        {
          id: "m-br-revert",
          label: "Revert...",
          shortcut: "Ctrl+Alt+M",
          disabled: !selCommit,
          onSelect: () => {
            if (repo && selCommit) void runBranchAction(repo.id, { action: "revert", name: selCommit.oid });
          },
        },
        {
          id: "m-br-rebase",
          label: "Rebase",
          disabled: !hasRepo,
          children: [
            {
              id: "m-br-rb-onto",
              label: "Rebase onto Selected Commit",
              disabled: !selCommit,
              onSelect: () => {
                if (repo && selCommit) void runBranchAction(repo.id, { action: "rebase", name: selCommit.oid });
              },
            },
            {
              id: "m-br-rb-interactive",
              label: "Rebase Interactive From...",
              onSelect: () => emitUiTrigger("open_rebase", selCommit?.oid),
            },
          ],
        },
        {
          id: "m-br-bisect",
          label: "Bisect",
          disabled: !hasRepo,
          children: [
            {
              id: "m-br-bs-start",
              label: "Start Bisect...",
              disabled: bisectActive,
              onSelect: () => {
                if (repo) void runBranchAction(repo.id, { action: "bisect_start", name: "" });
              },
            },
            {
              id: "m-br-bs-good",
              label: "Mark Good",
              disabled: !bisectActive,
              onSelect: () => {
                if (repo) void runBranchAction(repo.id, { action: "bisect_good", name: "" });
              },
            },
            {
              id: "m-br-bs-bad",
              label: "Mark Bad",
              disabled: !bisectActive,
              onSelect: () => {
                if (repo) void runBranchAction(repo.id, { action: "bisect_bad", name: "" });
              },
            },
            {
              id: "m-br-bs-reset",
              label: "Stop Bisect",
              disabled: !bisectActive,
              onSelect: () => {
                if (repo) void runBranchAction(repo.id, { action: "bisect_reset", name: "" });
              },
            },
          ],
        },
        {
          id: "m-br-continue",
          label: "Continue",
          disabled: !mergeInProgress,
          onSelect: () => {
            if (repo) void runMergeStateOp(repo.id, "continue");
          },
        },
        {
          id: "m-br-abort",
          label: "Abort",
          disabled: !mergeInProgress,
          onSelect: () => {
            if (repo) confirmAbort(() => runMergeStateOp(repo.id, "abort"));
          },
        },
        { id: "sep-mbr-2", label: "", separator: true },
        {
          id: "m-br-add",
          label: "Add Branch...",
          shortcut: "F7",
          disabled: !hasRepo,
          onSelect: () => {
            actionDialogState.value = { kind: "add_branch", startPoint: selCommit?.oid };
          },
        },
        {
          id: "m-br-tag",
          label: "Add Tag...",
          shortcut: "Shift+F7",
          disabled: !hasRepo,
          onSelect: () => {
            actionDialogState.value = { kind: "add_tag", startPoint: selCommit?.oid };
          },
        },
        {
          id: "m-br-edit-msg",
          label: "Edit Message...",
          shortcut: "F2",
          disabled: !hasRepo,
          onSelect: () => {
            actionDialogState.value = {
              kind: "edit_message",
              currentMessage: selCommit?.subject || "",
            };
          },
        },
        {
          id: "m-br-set-up",
          label: "Set Tracked Branch...",
          disabled: !hasRepo || !status?.branch,
          onSelect: () => {
            if (status?.branch) {
              actionDialogState.value = { kind: "set_upstream", branchName: status.branch };
            }
          },
        },
        {
          id: "m-br-stop-up",
          label: "Stop Tracking...",
          disabled: !hasRepo || !status?.branch,
          onSelect: () => {
            if (repo && status?.branch) {
              void runBranchAction(repo.id, { action: "unset_upstream", name: status.branch });
            }
          },
        },
      ],
    },
    {
      id: "Query",
      label: "Query",
      items: [
        {
          id: "m-q-open-wt",
          label: "Open from Working Tree",
          disabled: !hasFile,
          onSelect: () => {
            if (fileCtx) {
              selectedFilePath.value = fileCtx.path;
              activeScreen.value = "S04";
            }
          },
        },
        {
          id: "m-q-show-changes",
          label: "Show Changes",
          shortcut: "F4",
          disabled: !hasFile,
          onSelect: () => {
            if (fileCtx) {
              fileCompareTarget.value = {
                path: fileCtx.path,
                sha: fileCtx.sha,
                scope: diffScope.value,
              };
            }
          },
        },
        {
          id: "m-q-cmp-wt",
          label: "Compare with Working Tree...",
          shortcut: "Shift+F4",
          disabled: !hasFile,
          onSelect: () => {
            if (fileCtx) {
              fileCompareTarget.value = {
                path: fileCtx.path,
                sha: fileCtx.sha || "HEAD",
                scope: "wt",
              };
            }
          },
        },
        {
          id: "m-q-save-as",
          label: "Save As...",
          shortcut: "Ctrl+S",
          disabled: !hasFile,
          onSelect: () => {
            if (repo && fileCtx) void saveFileAsCopy(repo.id, fileCtx.path, fileCtx.sha);
          },
        },
        {
          id: "m-q-solver",
          label: "Conflict Solver",
          disabled: !hasRepo,
          onSelect: () => {
            if (fileCtx) conflictFilePath.value = fileCtx.path;
            activeScreen.value = "S10";
          },
        },
        { id: "sep-mq-1", label: "", separator: true },
        {
          id: "m-q-log",
          label: "Log",
          shortcut: "Ctrl+L",
          disabled: !hasRepo,
          onSelect: () => {
            activeScreen.value = "S06";
            if (fileCtx) emitUiTrigger("filter_commits", fileCtx.path);
          },
        },
        {
          id: "m-q-blame",
          label: "Blame",
          shortcut: "Ctrl+Shift+L",
          disabled: !hasFile,
          onSelect: () => {
            if (fileCtx) {
              blameFilePath.value = fileCtx.path;
              activeScreen.value = "S11";
            }
          },
        },
        {
          id: "m-q-investigate",
          label: "Investigate",
          shortcut: "Ctrl+Alt+Shift+L",
          disabled: !hasFile,
          onSelect: () => {
            if (fileCtx) {
              blameFilePath.value = fileCtx.path;
              activeScreen.value = "S11";
            }
          },
        },
        { id: "sep-mq-2", label: "", separator: true },
        {
          id: "m-q-reflog",
          label: "Reflog...",
          disabled: !hasRepo,
          onSelect: () => {
            actionDialogState.value = { kind: "reflog" };
          },
        },
      ],
    },
    {
      id: "Tools",
      label: "Tools",
      items: [
        {
          id: "m-tools-open-file",
          label: "Open File",
          disabled: !hasFile,
          onSelect: () => {
            if (fileCtx) void runExternalTool(fileCtx.fullPath, "editor");
          },
        },
        {
          id: "m-tools-explorer",
          label: "Open in Explorer",
          disabled: !hasRepo,
          onSelect: () => {
            if (repo) void runExternalTool(repo.localPath, "explorer");
          },
        },
        {
          id: "m-tools-terminal",
          label: "Open in Terminal",
          disabled: !hasRepo,
          onSelect: () => {
            if (repo) void runExternalTool(repo.localPath, "terminal");
          },
        },
        {
          id: "m-tools-powershell",
          label: "Open in Powershell",
          disabled: !hasRepo,
          onSelect: () => {
            if (repo) void runExternalTool(repo.localPath, "powershell");
          },
        },
        {
          id: "m-tools-gitshell",
          label: "Open in Git-Shell",
          disabled: !hasRepo,
          onSelect: () => {
            if (repo) void runExternalTool(repo.localPath, "git_shell");
          },
        },
        {
          id: "m-tools-reveal",
          label: "Reveal in Explorer",
          disabled: !hasRepo,
          onSelect: () => {
            if (fileCtx) void runExternalTool(fileCtx.fullPath, "explorer");
            else if (repo) void runExternalTool(repo.localPath, "explorer");
          },
        },
        {
          id: "m-tools-edit",
          label: "Edit",
          disabled: !hasFile,
          onSelect: () => {
            if (fileCtx) void runExternalTool(fileCtx.fullPath, "editor");
          },
        },
        {
          id: "m-tools-vscode",
          label: "Open in VSCode",
          disabled: !hasRepo,
          onSelect: () => {
            if (fileCtx) void runExternalTool(fileCtx.fullPath, "vscode");
            else if (repo) void runExternalTool(repo.localPath, "vscode");
          },
        },
        ...extendedPrefs.value.tools
          .filter((t) => !t.name.startsWith("*"))
          .map((t) => ({
            id: `m-tools-custom-${t.id}`,
            label: t.name,
            disabled: !hasRepo || (t.appliesTo === "all_files" && !hasFile),
            onSelect: () => {
              if (!repo) return;
              const targetPath = fileCtx?.fullPath ?? repo.localPath;
              api
                .runCustomTool({
                  targetPath,
                  repoId: repo.id,
                  command: t.command,
                  arguments: t.arguments,
                })
                .then((res) => pushToast("success", res.summary))
                .catch((err) =>
                  pushToast("error", err instanceof Error ? err.message : "Tool failed")
                );
            },
          })),
      ],
    },
    {
      id: "Review",
      label: "Review",
      items: [
        {
          id: "m-rev-prs",
          label: "Pull Requests",
          onSelect: () => {
            activeScreen.value = "S13";
          },
        },
        {
          id: "m-rev-hosting",
          label: "Hosting Accounts...",
          onSelect: () => {
            openPreferencesModal("hosting_providers");
          },
        },
      ],
    },
    {
      id: "Window",
      label: "Window",
      items: [
        {
          id: "m-win-std",
          label: "Standard Window",
          checked: activeScreen.value === "S04",
          onSelect: () => {
            activeScreen.value = "S04";
          },
        },
        {
          id: "m-win-log",
          label: "Log Graph Window",
          checked: activeScreen.value === "S06",
          onSelect: () => {
            activeScreen.value = "S06";
          },
        },
        {
          id: "m-win-wt",
          label: "Working Tree",
          checked: activeScreen.value === "S05",
          onSelect: () => {
            activeScreen.value = "S05";
          },
        },
        {
          id: "m-win-repos",
          label: "Repositories",
          checked: activeScreen.value === "S02",
          onSelect: () => {
            activeScreen.value = "S02";
          },
        },
        { id: "sep-mw-1", label: "", separator: true },
        {
          id: "m-win-reset-dock",
          label: "Reset Dock Layout",
          onSelect: () => triggerDockAction("all", "reset"),
        },
      ],
    },
    {
      id: "Help",
      label: "Help",
      items: [
        {
          id: "m-help-shortcuts",
          label: "Keyboard Shortcuts & Guide...",
          onSelect: () => {
            actionDialogState.value = { kind: "help_shortcuts" };
          },
        },
        {
          id: "m-help-prefs",
          label: "Preferences...",
          shortcut: extendedPrefs.value.shortcuts["view.preferences"] || "Ctrl+,",
          onSelect: () => {
            openPreferencesModal("main_window");
          },
        },
      ],
    },
  ];

  const menus = buildTopMenus();
  const activeMenu = menus.find((m) => m.id === openMenuId);

  return (
    <div ref={barRef} className="wb-menubar">
      <div role="menubar" aria-label="Application Menu" style={{ display: "inline-flex", alignItems: "center", gap: "2px", flexWrap: "nowrap", flexShrink: 0 }}>
        {menus.map((m) => {
          const isOpen = openMenuId === m.id;
          return (
            <button
              key={m.id}
              type="button"
              role="menuitem"
              className="wb-menu-trigger"
              aria-expanded={isOpen}
              aria-haspopup="menu"
              onClick={(e) => {
                const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                setAnchorPos({ left: rect.left, top: rect.bottom + 2 });
                setOpenMenuId(isOpen ? null : m.id);
              }}
              onMouseEnter={(e) => {
                if (openMenuId && openMenuId !== m.id) {
                  const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
                  setAnchorPos({ left: rect.left, top: rect.bottom + 2 });
                  setOpenMenuId(m.id);
                }
              }}
            >
              {m.label}
            </button>
          );
        })}
      </div>
      {rightSlot ? (
        <div style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: "2px", flexWrap: "nowrap", flexShrink: 0 }}>
          {rightSlot}
        </div>
      ) : null}
      {activeMenu ? (
        <div
          className="wb-menu-popup"
          role="menu"
          aria-label={`${activeMenu.label} menu`}
          style={{
            left: `${Math.min(anchorPos.left, window.innerWidth - 270)}px`,
            top: `${anchorPos.top}px`,
          }}
        >
          <MenuItemsList
            items={activeMenu.items}
            onCloseAll={() => setOpenMenuId(null)}
          />
        </div>
      ) : null}
    </div>
  );
}
