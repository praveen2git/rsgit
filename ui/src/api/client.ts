import { sessionToken } from "../state/auth";
import type {
  BlameResponse,
  CommitDetails,
  ConflictFileResponse,
  DiffResponse,
  FileCompareResponse,
  GraphRow,
  HostingAccount,
  ImageCompareResponse,
  PrVirtualDiffResponse,
  PullRequestItem,
  ReflogEntry,
  RefsSummary,
  RemoteRepoItem,
  RepoGroup,
  RepoStatus,
  Repository,
  ScannedRepo,
  StashEntry,
  SubscriptionRecord,
  UpdateCheckResult,
  UserPreferences,
  WorkingTreeResponse,
  WorktreeEntry,
} from "../state/store";

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  const tok = sessionToken.value;
  if (tok) {
    headers.set("Authorization", `Bearer ${tok}`);
  }
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const res = await fetch(path, { ...init, headers });
  if (!res.ok) {
    let msg = `${res.status} ${res.statusText}`;
    try {
      const body = await res.json();
      if (body?.error) msg = body.error;
    } catch {
      // ignore non-json errors
    }
    throw new ApiError(res.status, msg);
  }
  return (await res.json()) as T;
}

/** Last Git change per repository. Pull, push and fetch are added only when they end, so reads never wait for the network. */
const lastRepoWrite = new Map<string, Promise<unknown>>();

/** Runs local Git changes one after another, in the order the user asked for them. */
function repoWrite<T>(repoId: string, run: () => Promise<T>): Promise<T> {
  const result = (lastRepoWrite.get(repoId) ?? Promise.resolve()).then(run);
  lastRepoWrite.set(repoId, result.catch(() => {}));
  return result;
}

/**
 * Reads again if a Git change ran or a sync ended meanwhile: the first answer could be out of date.
 * Put reads that are applied together in one call, or one can go stale while it waits for the others.
 * Do not nest it: every level would read everything again.
 */
export async function repoRead<T>(repoId: string, run: () => Promise<T>): Promise<T> {
  for (;;) {
    const write = lastRepoWrite.get(repoId);
    await write;
    const result = await run();
    if (lastRepoWrite.get(repoId) === write) return result;
  }
}

export const api = {
  getCapabilities() {
    return request<{ folderPicker: boolean; platform?: string }>("/api/local/capabilities");
  },

  pickFolder() {
    return request<{ path: string | null }>("/api/local/fs/pick-folder", {
      method: "POST",
    });
  },

  openExternal(
    path: string,
    tool: "explorer" | "terminal" | "powershell" | "git_shell" | "vscode" | "editor"
  ) {
    return request<{ summary: string }>("/api/local/fs/open-external", {
      method: "POST",
      body: JSON.stringify({ path, tool }),
    });
  },

  runCustomTool(input: {
    targetPath: string;
    repoId?: string;
    command: string;
    arguments?: string;
  }) {
    return request<{ summary: string }>("/api/local/fs/run-tool", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  probeGit(gitPath?: string) {
    return request<{
      probe: {
        gitPath: string;
        gitVersion: string | null;
        lfsVersion: string | null;
        bundledAvailable: boolean;
        userConfigFile: string;
        systemConfigFile: string;
        superConfigFile: string;
      };
    }>("/api/local/probe-git", {
      method: "POST",
      body: JSON.stringify({ gitPath }),
    });
  },

  probeAi() {
    return request<{
      probe: {
        codexPath: string | null;
        claudePath: string | null;
      };
    }>("/api/local/probe-ai", {
      method: "POST",
      body: JSON.stringify({}),
    });
  },

  getGlobalGitConfig() {
    return request<{
      config: {
        userName: string;
        userEmail: string;
        fetchPrune: boolean;
        pullRebase: string;
        pullFf: string;
        pushDefault: string;
        pushAutoSetupRemote: boolean;
        pushFollowTags: boolean;
        credentialHelper: string;
        signingKey: string;
        commitGpgSign: boolean;
        tagGpgSign: boolean;
        gpgFormat: string;
        coreQuotePath: boolean;
        i18nCommitEncoding: string;
        i18nLogOutputEncoding: string;
        textFileEncoding: string;
        tagGroupingEnabled: boolean;
        tagGroupingSeparator: string;
        userConfigFile: string;
        systemConfigFile: string;
        superConfigFile: string;
      };
    }>("/api/local/git-config/global");
  },

  updateGlobalGitConfig(config: {
    userName: string;
    userEmail: string;
    fetchPrune: boolean;
    pullRebase: string;
    pullFf: string;
    pushDefault: string;
    pushAutoSetupRemote: boolean;
    pushFollowTags: boolean;
    credentialHelper: string;
    signingKey: string;
    commitGpgSign: boolean;
    tagGpgSign: boolean;
    gpgFormat: string;
    coreQuotePath: boolean;
    i18nCommitEncoding: string;
    i18nLogOutputEncoding: string;
    textFileEncoding: string;
    tagGroupingEnabled: boolean;
    tagGroupingSeparator: string;
    userConfigFile: string;
    systemConfigFile: string;
    superConfigFile: string;
  }) {
    return request<{ config: typeof config }>("/api/local/git-config/global", {
      method: "PUT",
      body: JSON.stringify(config),
    });
  },

  generateAiCommitMessage(
    repoId: string,
    input: { provider?: "claude" | "codex"; cliPath?: string }
  ) {
    return request<{ message: string }>(
      `/api/local/repos/${encodeURIComponent(repoId)}/ai/commit-message`,
      {
        method: "POST",
        body: JSON.stringify(input),
      }
    );
  },

  listCredentials() {
    return request<{
      vault: {
        locked: boolean;
        hasMasterPassword: boolean;
        askOnStartup: boolean;
        credentials: Array<{
          id: string;
          target: string;
          username: string;
          kind: string;
          createdAt: string;
        }>;
      };
    }>("/api/local/credentials");
  },

  addCredential(input: { target: string; username: string; kind?: string; secret: string }) {
    return request<{
      vault: {
        locked: boolean;
        hasMasterPassword: boolean;
        askOnStartup: boolean;
        credentials: Array<{
          id: string;
          target: string;
          username: string;
          kind: string;
          createdAt: string;
        }>;
      };
    }>("/api/local/credentials", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  deleteCredential(credId: string) {
    return request<{ vault: ReturnType<typeof api.listCredentials> extends Promise<infer T> ? T extends { vault: infer V } ? V : never : never }>(
      `/api/local/credentials/${encodeURIComponent(credId)}`,
      { method: "DELETE" }
    );
  },

  clearCredentials() {
    return request<{ vault: { locked: boolean; hasMasterPassword: boolean; askOnStartup: boolean; credentials: [] } }>(
      "/api/local/credentials",
      { method: "DELETE" }
    );
  },

  revealCredential(credId: string) {
    return request<{ secret: string }>(
      `/api/local/credentials/${encodeURIComponent(credId)}/reveal`,
      { method: "POST", body: JSON.stringify({}) }
    );
  },

  unlockCredentials(password: string) {
    return request<{
      vault: {
        locked: boolean;
        hasMasterPassword: boolean;
        askOnStartup: boolean;
        credentials: Array<{
          id: string;
          target: string;
          username: string;
          kind: string;
          createdAt: string;
        }>;
      };
    }>("/api/local/credentials/unlock", {
      method: "POST",
      body: JSON.stringify({ password }),
    });
  },

  configureMasterPassword(input: {
    currentPassword?: string;
    newPassword?: string;
    askOnStartup?: boolean;
  }) {
    return request<{
      vault: {
        locked: boolean;
        hasMasterPassword: boolean;
        askOnStartup: boolean;
        credentials: Array<{
          id: string;
          target: string;
          username: string;
          kind: string;
          createdAt: string;
        }>;
      };
    }>("/api/local/credentials/master-password", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  fileOp(
    repoId: string,
    input: {
      action:
        | "ignore"
        | "assume_unchanged"
        | "no_assume_unchanged"
        | "skip_worktree"
        | "no_skip_worktree"
        | "fix_eol"
        | "rename"
        | "delete"
        | "rollback";
      path: string;
      target?: string;
      sha?: string;
    }
  ) {
    return request<{ summary: string; status: RepoStatus }>(
      `/api/local/repos/${encodeURIComponent(repoId)}/file-op`,
      {
        method: "POST",
        body: JSON.stringify(input),
      }
    );
  },

  getRawFile(repoId: string, path: string, sha?: string) {
    const params = new URLSearchParams({ path });
    if (sha) params.set("sha", sha);
    return request<{ content: string }>(
      `/api/local/repos/${encodeURIComponent(repoId)}/raw-file?${params.toString()}`
    );
  },

  getRepoGitConfig(repoId: string) {
    return request<{
      config: {
        userName: string;
        userEmail: string;
        remoteUrl: string;
        coreAutocrlf: string;
        fetchPrune: boolean;
      };
    }>(`/api/local/repos/${encodeURIComponent(repoId)}/git-config`);
  },

  updateRepoGitConfig(
    repoId: string,
    config: {
      userName: string;
      userEmail: string;
      remoteUrl: string;
      coreAutocrlf: string;
      fetchPrune: boolean;
    }
  ) {
    return request<{
      config: {
        userName: string;
        userEmail: string;
        remoteUrl: string;
        coreAutocrlf: string;
        fetchPrune: boolean;
      };
    }>(`/api/local/repos/${encodeURIComponent(repoId)}/git-config`, {
      method: "PUT",
      body: JSON.stringify(config),
    });
  },

  getPreferences() {
    return request<{ preferences: UserPreferences }>("/api/local/preferences");
  },

  updatePreferences(prefs: UserPreferences) {
    return request<{ preferences: UserPreferences }>("/api/local/preferences", {
      method: "PUT",
      body: JSON.stringify(prefs),
    });
  },

  getSettings() {
    return request<{ settings: Record<string, unknown> }>("/api/local/settings");
  },

  updateSettings(entries: Record<string, unknown>) {
    return request<{ settings: Record<string, unknown> }>("/api/local/settings", {
      method: "PUT",
      body: JSON.stringify({ entries }),
    });
  },

  createGroup(name: string) {
    return request<{ group: RepoGroup }>("/api/local/groups", {
      method: "POST",
      body: JSON.stringify({ name }),
    });
  },

  listRepos(q?: string) {
    const qs = q ? `?q=${encodeURIComponent(q)}` : "";
    return request<{ groups: RepoGroup[]; repositories: Repository[] }>(
      `/api/local/repos${qs}`
    );
  },

  registerRepo(input: { localPath: string; name?: string; groupId?: string }) {
    return request<{ repository: Repository }>("/api/local/repos", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  scanRepos(rootPath: string, maxDepth = 4) {
    return request<{ repositories: ScannedRepo[] }>("/api/local/repos/scan", {
      method: "POST",
      body: JSON.stringify({ rootPath, maxDepth }),
    });
  },

  batchRegisterRepos(paths: string[], groupId?: string) {
    return request<{ repositories: Repository[]; errors: string[] }>("/api/local/repos/batch", {
      method: "POST",
      body: JSON.stringify({ paths, groupId }),
    });
  },

  updateRepo(id: string, input: { isFavorite?: boolean; groupId?: string | null }) {
    return request<{ repository: Repository }>(
      `/api/local/repos/${encodeURIComponent(id)}`,
      {
        method: "PATCH",
        body: JSON.stringify(input),
      }
    );
  },

  cloneRepo(input: {
    remoteUrl: string;
    destPath: string;
    recursive?: boolean;
  }) {
    return request<{ repository: Repository }>("/api/local/repos/clone", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  removeRepo(id: string) {
    return request<{ ok: boolean }>(`/api/local/repos/${encodeURIComponent(id)}`, {
      method: "DELETE",
    });
  },

  /** Call through repoRead. */
  getStatus(repoId: string) {
    return request<RepoStatus>(`/api/local/repos/${encodeURIComponent(repoId)}/status`);
  },

  getDiff(
    repoId: string,
    path: string,
    scope: "wt" | "index",
    hunkOffset = 0,
    hunkLimit = 50
  ) {
    const params = new URLSearchParams({
      path,
      scope,
      hunkOffset: String(hunkOffset),
      hunkLimit: String(hunkLimit),
    });
    return request<DiffResponse>(
      `/api/local/repos/${encodeURIComponent(repoId)}/diff?${params.toString()}`
    );
  },

  stageAction(
    repoId: string,
    input: {
      path?: string;
      action: "stage" | "unstage" | "discard" | "stage_all" | "unstage_all";
      patch?: string;
    }
  ) {
    return repoWrite(repoId, () =>
      request<{ status: RepoStatus }>(
        `/api/local/repos/${encodeURIComponent(repoId)}/stage`,
        {
          method: "POST",
          body: JSON.stringify(input),
        }
      )
    );
  },

  commit(
    repoId: string,
    input: {
      message: string;
      amend?: boolean;
      signOff?: boolean;
      filePaths?: string[];
    }
  ) {
    return repoWrite(repoId, () =>
      request<{ commitSha: string; status: RepoStatus }>(
        `/api/local/repos/${encodeURIComponent(repoId)}/commit`,
        {
          method: "POST",
          body: JSON.stringify(input),
        }
      )
    );
  },

  getGraph(
    repoId: string,
    offset = 0,
    limit = 200,
    query?: string,
    branch?: string,
    includeIncoming = true,
    compact = false
  ) {
    const params = new URLSearchParams({
      offset: String(offset),
      limit: String(limit),
      includeIncoming: String(includeIncoming),
      compact: String(compact),
    });
    if (query?.trim()) params.set("query", query.trim());
    if (branch?.trim()) params.set("branch", branch.trim());
    return request<{ totalRows: number; rows: GraphRow[] }>(
      `/api/local/repos/${encodeURIComponent(repoId)}/graph?${params.toString()}`
    );
  },

  getReflog(repoId: string) {
    return request<{ entries: ReflogEntry[] }>(
      `/api/local/repos/${encodeURIComponent(repoId)}/reflog`
    );
  },

  getImageCompare(repoId: string, path: string, sha?: string, scope: "wt" | "index" = "wt") {
    const params = new URLSearchParams({ path, scope });
    if (sha?.trim()) params.set("sha", sha.trim());
    return request<ImageCompareResponse>(
      `/api/local/repos/${encodeURIComponent(repoId)}/image-compare?${params.toString()}`
    );
  },

  getCommitDetails(repoId: string, sha: string) {
    return request<CommitDetails>(
      `/api/local/repos/${encodeURIComponent(repoId)}/commits/${encodeURIComponent(sha)}`
    );
  },

  getCommitFileDiff(
    repoId: string,
    sha: string,
    path: string,
    hunkOffset = 0,
    hunkLimit = 50
  ) {
    const params = new URLSearchParams({
      path,
      hunkOffset: String(hunkOffset),
      hunkLimit: String(hunkLimit),
    });
    return request<DiffResponse>(
      `/api/local/repos/${encodeURIComponent(repoId)}/commits/${encodeURIComponent(sha)}/diff?${params.toString()}`
    );
  },

  getFileCompare(repoId: string, path: string, sha?: string, scope: "wt" | "index" = "wt") {
    const params = new URLSearchParams({ path, scope });
    if (sha?.trim()) params.set("sha", sha.trim());
    return request<FileCompareResponse>(
      `/api/local/repos/${encodeURIComponent(repoId)}/compare?${params.toString()}`
    );
  },

  /** Call through repoRead. */
  getRefs(repoId: string) {
    return request<RefsSummary>(`/api/local/repos/${encodeURIComponent(repoId)}/refs`);
  },

  branchOp(
    repoId: string,
    input: {
      action:
        | "create"
        | "checkout"
        | "rename"
        | "delete"
        | "merge"
        | "fast_forward"
        | "cherry_pick"
        | "revert"
        | "rebase"
        | "reset"
        | "undo_last_commit"
        | "edit_message"
        | "split_head"
        | "set_upstream"
        | "unset_upstream"
        | "rename_remote"
        | "remove_remote"
        | "bisect_start"
        | "bisect_good"
        | "bisect_bad"
        | "bisect_reset"
        | "flow_feature_start"
        | "flow_feature_finish"
        | "flow_release_start"
        | "flow_hotfix_start"
        | "prune_worktrees"
        | "gc"
        | "clean_wt"
        | "create_tag"
        | "delete_tag";
      name: string;
      newName?: string;
      startPoint?: string;
      force?: boolean;
    }
  ) {
    return repoWrite(repoId, () =>
      request<{ summary: string; refs: RefsSummary; status: RepoStatus }>(
        `/api/local/repos/${encodeURIComponent(repoId)}/branches`,
        {
          method: "POST",
          body: JSON.stringify(input),
        }
      )
    );
  },

  async syncRepo(
    repoId: string,
    input: {
      op: "fetch" | "pull" | "push";
      remote?: string;
      branch?: string;
      rebasePull?: boolean;
      forceWithLease?: boolean;
      targetConfirmed?: boolean;
    }
  ) {
    const write = lastRepoWrite.get(repoId);
    try {
      const res = await request<
        | { confirmUpstream: string }
        | { confirmUpstream?: undefined; summary: string; refs: RefsSummary; status: RepoStatus }
      >(
        `/api/local/repos/${encodeURIComponent(repoId)}/sync`,
        {
          method: "POST",
          body: JSON.stringify(input),
        }
      );
      // Something was staged or committed during the sync, so its answer can be the older one.
      if (res.confirmUpstream === undefined && lastRepoWrite.get(repoId) !== write) {
        [res.refs, res.status] = await repoRead(repoId, () =>
          Promise.all([api.getRefs(repoId), api.getStatus(repoId)])
        );
      }
      return res;
    } finally {
      void repoWrite(repoId, async () => {});
    }
  },

  loadConflict(repoId: string, path: string) {
    return request<ConflictFileResponse>(
      `/api/local/repos/${encodeURIComponent(repoId)}/conflicts?path=${encodeURIComponent(path)}`
    );
  },

  resolveConflict(
    repoId: string,
    input: { path: string; content: string; markResolved?: boolean }
  ) {
    return repoWrite(repoId, () =>
      request<{ ok: boolean; status: RepoStatus }>(
        `/api/local/repos/${encodeURIComponent(repoId)}/conflicts/resolve`,
        {
          method: "POST",
          body: JSON.stringify(input),
        }
      )
    );
  },

  mergeStateOp(repoId: string, action: "continue" | "skip" | "abort") {
    return repoWrite(repoId, () =>
      request<{ summary: string; refs: RefsSummary; status: RepoStatus }>(
        `/api/local/repos/${encodeURIComponent(repoId)}/merge-state`,
        {
          method: "POST",
          body: JSON.stringify({ action }),
        }
      )
    );
  },

  listStashes(repoId: string) {
    return request<{ stashes: StashEntry[] }>(
      `/api/local/repos/${encodeURIComponent(repoId)}/stashes`
    );
  },

  getStashDetails(repoId: string, index: number) {
    return request<{ files: Array<{ status: string; path: string }> }>(
      `/api/local/repos/${encodeURIComponent(repoId)}/stashes/${index}`
    );
  },

  getStashFileDiff(
    repoId: string,
    index: number,
    path: string,
    hunkOffset = 0,
    hunkLimit = 50
  ) {
    const params = new URLSearchParams({
      path,
      hunkOffset: String(hunkOffset),
      hunkLimit: String(hunkLimit),
    });
    return request<DiffResponse>(
      `/api/local/repos/${encodeURIComponent(repoId)}/stashes/${index}/diff?${params.toString()}`
    );
  },

  createStash(
    repoId: string,
    input: {
      message?: string;
      paths?: string[];
      keepIndex?: boolean;
      includeUntracked?: boolean;
    }
  ) {
    return request<{ summary: string; stashes: StashEntry[]; status: RepoStatus }>(
      `/api/local/repos/${encodeURIComponent(repoId)}/stashes`,
      {
        method: "POST",
        body: JSON.stringify(input),
      }
    );
  },

  applyStash(
    repoId: string,
    index: number,
    action: "apply" | "pop" | "drop" | "rename",
    restoreIndex = false,
    message?: string
  ) {
    return request<{ summary: string; stashes: StashEntry[]; status: RepoStatus }>(
      `/api/local/repos/${encodeURIComponent(repoId)}/stashes/${index}`,
      {
        method: "POST",
        body: JSON.stringify({ action, restoreIndex, message }),
      }
    );
  },

  getBlame(
    repoId: string,
    path: string,
    lineOffset = 0,
    lineLimit = 200,
    sha?: string
  ) {
    const params = new URLSearchParams({
      path,
      lineOffset: String(lineOffset),
      lineLimit: String(lineLimit),
    });
    if (sha) params.set("sha", sha);
    return request<BlameResponse>(
      `/api/local/repos/${encodeURIComponent(repoId)}/blame?${params.toString()}`
    );
  },

  listHosting() {
    return request<{ accounts: HostingAccount[] }>("/api/local/hosting");
  },

  connectHosting(input: { provider: string; hostUrl?: string; token: string }) {
    return request<{ account: HostingAccount }>("/api/local/hosting", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  disconnectHosting(accountId: string) {
    return request<{ ok: boolean }>(`/api/local/hosting/${encodeURIComponent(accountId)}`, {
      method: "DELETE",
    });
  },

  listHostingRepos(accountId: string, q?: string) {
    const qs = q ? `?q=${encodeURIComponent(q)}` : "";
    return request<{ remoteRepos: RemoteRepoItem[] }>(
      `/api/local/hosting/${encodeURIComponent(accountId)}/repos${qs}`
    );
  },

  listPrs(repoId: string, sync = false) {
    return request<{ pullRequests: PullRequestItem[] }>(
      `/api/local/repos/${encodeURIComponent(repoId)}/prs?sync=${sync ? "true" : "false"}`
    );
  },

  getPrVirtualDiff(repoId: string, prNumber: number, path?: string) {
    const qs = path ? `?path=${encodeURIComponent(path)}` : "";
    return request<PrVirtualDiffResponse>(
      `/api/local/repos/${encodeURIComponent(repoId)}/prs/${prNumber}/diff${qs}`
    );
  },

  buildOAuthUrl(input: {
    provider: string;
    hostUrl: string;
    clientId: string;
    redirectUri?: string;
  }) {
    return request<{ authorizeUrl: string; state: string }>("/api/local/hosting/oauth/url", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  createPr(
    repoId: string,
    input: { title: string; body?: string; head: string; base: string }
  ) {
    return request<{ pullRequest: PullRequestItem }>(
      `/api/local/repos/${encodeURIComponent(repoId)}/prs`,
      {
        method: "POST",
        body: JSON.stringify(input),
      }
    );
  },

  reviewPr(
    repoId: string,
    prNumber: number,
    input: { action: "comment" | "approve" | "merge"; body?: string }
  ) {
    return request<{ result: string }>(
      `/api/local/repos/${encodeURIComponent(repoId)}/prs/${prNumber}/review`,
      {
        method: "POST",
        body: JSON.stringify(input),
      }
    );
  },

  getSubscription() {
    return request<{ subscription: SubscriptionRecord }>("/api/cloud/billing/subscription");
  },

  createCheckout(priceId: string, planTier = "pro") {
    return request<{ redirectUrl: string | null; unlocked?: boolean; planTier?: string }>(
      "/api/cloud/billing/checkout",
      {
        method: "POST",
        body: JSON.stringify({ priceId, planTier }),
      }
    );
  },

  deleteAccount() {
    return request<{ deleted: boolean }>("/api/local/account", {
      method: "DELETE",
    });
  },

  interactiveRebase(
    repoId: string,
    input: {
      ontoSha: string;
      todo: Array<{ action: "pick" | "squash" | "fixup" | "drop"; sha: string }>;
    }
  ) {
    return repoWrite(repoId, () =>
      request<{ result: { status: string; summary: string }; status: RepoStatus }>(
        `/api/local/repos/${encodeURIComponent(repoId)}/rebase`,
        {
          method: "POST",
          body: JSON.stringify(input),
        }
      )
    );
  },

  getWorkingTree(repoId: string) {
    return request<WorkingTreeResponse>(
      `/api/local/repos/${encodeURIComponent(repoId)}/tree`
    );
  },

  updateSubmodules(repoId: string) {
    return request<{ summary: string; tree: WorkingTreeResponse }>(
      `/api/local/repos/${encodeURIComponent(repoId)}/submodules/update`,
      { method: "POST" }
    );
  },

  listWorktrees(repoId: string) {
    return request<{ worktrees: WorktreeEntry[] }>(
      `/api/local/repos/${encodeURIComponent(repoId)}/worktrees`
    );
  },

  addWorktree(repoId: string, input: { destPath: string; branchName: string }) {
    return request<{ worktrees: WorktreeEntry[] }>(
      `/api/local/repos/${encodeURIComponent(repoId)}/worktrees`,
      {
        method: "POST",
        body: JSON.stringify(input),
      }
    );
  },

  removeWorktree(repoId: string, path: string) {
    return request<{ worktrees: WorktreeEntry[] }>(
      `/api/local/repos/${encodeURIComponent(repoId)}/worktrees`,
      {
        method: "DELETE",
        body: JSON.stringify({ path }),
      }
    );
  },

  checkUpdates(silent = false) {
    const qs = silent ? "?silent=1" : "";
    return request<{ update: UpdateCheckResult }>(`/api/local/updates/check${qs}`);
  },
};

export function connectRepoEvents(
  repoId: string,
  onDirty: () => void
): WebSocket | null {
  const tok = sessionToken.value;
  if (!tok) return null;

  const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
  const url = `${proto}//${window.location.host}/api/local/repos/${encodeURIComponent(repoId)}/events`;
  const ws = new WebSocket(url, ["bearer", tok]);
  ws.onmessage = (ev) => {
    try {
      const msg = JSON.parse(ev.data);
      if (msg?.type === "repo_dirty") {
        onDirty();
      }
    } catch {
      // ignore malformed frames
    }
  };
  return ws;
}
