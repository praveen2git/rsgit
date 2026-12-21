import { useEffect, useState } from "preact/hooks";
import { FolderGit2, FolderPlus, FolderSearch, GitBranch, Search, Star, Trash2 } from "lucide-preact";
import { api } from "../api/client";
import {
  activeRepoId,
  activeScreen,
  clearRepoViewportState,
  hasFolderPicker,
  isWindowsHost,
  openTabIds,
  pushToast,
  repoGroups,
  repositories,
  searchReposModalOpen,
  type HostingAccount,
  type RemoteRepoItem,
  type Repository,
} from "../state/store";
import { Button, Input, Modal, StatusPill } from "../components/Primitives";

export function RepositoriesView({
  cloneModalOpen,
  onOpenCloneModal,
  onCloseCloneModal,
  onReloadRepos,
}: {
  cloneModalOpen: boolean;
  onOpenCloneModal: () => void;
  onCloseCloneModal: () => void;
  onReloadRepos: (q?: string) => void;
}) {
  const [filter, setFilter] = useState("");
  const [selectedGroupId, setSelectedGroupId] = useState<string>("all");
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [groupModalOpen, setGroupModalOpen] = useState(false);
  const [newGroupName, setNewGroupName] = useState("");
  const [localPath, setLocalPath] = useState("");
  const [repoName, setRepoName] = useState("");
  const [addGroupId, setAddGroupId] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Clone dialog state (S03)
  const [remoteUrl, setRemoteUrl] = useState("");
  const [destPath, setDestPath] = useState("");
  const [recursive, setRecursive] = useState(false);
  const [cloneError, setCloneError] = useState<string | null>(null);
  const [hostingAccounts, setHostingAccounts] = useState<HostingAccount[]>([]);
  const [selectedAccountId, setSelectedAccountId] = useState("");
  const [remoteRepos, setRemoteRepos] = useState<RemoteRepoItem[]>([]);

  useEffect(() => {
    if (!cloneModalOpen) return;
    api.listHosting().then((r) => setHostingAccounts(r.accounts)).catch(() => {});
  }, [cloneModalOpen]);

  useEffect(() => {
    if (!selectedAccountId) {
      setRemoteRepos([]);
      return;
    }
    api
      .listHostingRepos(selectedAccountId)
      .then((r) => setRemoteRepos(r.remoteRepos))
      .catch((err) =>
        pushToast("error", err instanceof Error ? err.message : "Failed to load remote repos")
      );
  }, [selectedAccountId]);

  const openRepo = (repo: Repository) => {
    if (!openTabIds.value.includes(repo.id)) {
      openTabIds.value = [...openTabIds.value, repo.id];
    }
    if (activeRepoId.value !== repo.id) {
      clearRepoViewportState();
      activeRepoId.value = repo.id;
    }
    activeScreen.value = "S04";
  };

  const handleRegister = async (e: Event) => {
    e.preventDefault();
    setFormError(null);
    setSubmitting(true);
    try {
      const res = await api.registerRepo({
        localPath,
        name: repoName || undefined,
        groupId: addGroupId || undefined,
      });
      setAddModalOpen(false);
      setLocalPath("");
      setRepoName("");
      onReloadRepos();
      openRepo(res.repository);
      pushToast("success", `Opened ${res.repository.name}`);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Failed to register repository");
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateGroup = async (e: Event) => {
    e.preventDefault();
    if (!newGroupName.trim()) return;
    setSubmitting(true);
    try {
      await api.createGroup(newGroupName);
      setNewGroupName("");
      setGroupModalOpen(false);
      onReloadRepos(filter);
      pushToast("success", "Group created");
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : "Failed to create group");
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleFavorite = async (repo: Repository) => {
    try {
      await api.updateRepo(repo.id, { isFavorite: !repo.isFavorite });
      onReloadRepos(filter);
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : "Failed to update favorite");
    }
  };

  const handleClone = async (e: Event) => {
    e.preventDefault();
    setCloneError(null);
    setSubmitting(true);
    try {
      const res = await api.cloneRepo({ remoteUrl, destPath, recursive });
      onCloseCloneModal();
      setRemoteUrl("");
      setDestPath("");
      onReloadRepos();
      openRepo(res.repository);
      pushToast("success", `Cloned ${res.repository.name}`);
    } catch (err) {
      setCloneError(err instanceof Error ? err.message : "Clone failed");
    } finally {
      setSubmitting(false);
    }
  };

  const handleRemove = async (repo: Repository) => {
    try {
      await api.removeRepo(repo.id);
      openTabIds.value = openTabIds.value.filter((id) => id !== repo.id);
      if (activeRepoId.value === repo.id) {
        clearRepoViewportState();
        activeRepoId.value = null;
      }
      onReloadRepos(filter);
      pushToast("info", `Removed ${repo.name} from workspace list`);
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : "Failed to remove");
    }
  };

  const visibleRepos = repositories.value.filter((r) => {
    if (selectedGroupId === "favorites") return r.isFavorite;
    if (selectedGroupId === "all") return true;
    return r.groupId === selectedGroupId;
  });

  return (
    <div style={{ flex: 1, padding: "var(--space-6)", overflowY: "auto" }}>
      <div style={{ maxWidth: "960px", margin: "0 auto", display: "flex", flexDirection: "column", gap: "var(--space-5)" }}>
        <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: "var(--space-3)" }}>
          <div>
            <h1 style={{ margin: 0, fontSize: "var(--text-xl)" }}>Repositories</h1>
            <p style={{ margin: "var(--space-1) 0 0", color: "var(--color-text-muted)", fontSize: "var(--text-sm)" }}>
              Organize local Git directories into groups, pin favorites, or clone remote repositories.
            </p>
          </div>
          <div style={{ display: "flex", gap: "var(--space-2)", flexWrap: "wrap" }}>
            <Button variant="ghost" onClick={() => setGroupModalOpen(true)}>
              New Group
            </Button>
            <Button variant="secondary" onClick={() => { searchReposModalOpen.value = true; }}>
              <FolderSearch size={14} />
              <span>Search Folder</span>
            </Button>
            <Button variant="secondary" onClick={() => setAddModalOpen(true)}>
              <FolderPlus size={14} />
              <span>Add Local Repo</span>
            </Button>
            <Button variant="primary" onClick={onOpenCloneModal}>
              <GitBranch size={14} />
              <span>Clone Repository</span>
            </Button>
          </div>
        </div>

        {/* Group filter pills */}
        <div style={{ display: "flex", gap: "var(--space-2)", flexWrap: "wrap", alignItems: "center" }}>
          <Button
            size="sm"
            variant={selectedGroupId === "all" ? "primary" : "secondary"}
            onClick={() => setSelectedGroupId("all")}
          >
            All ({repositories.value.length})
          </Button>
          <Button
            size="sm"
            variant={selectedGroupId === "favorites" ? "primary" : "secondary"}
            onClick={() => setSelectedGroupId("favorites")}
          >
            <Star size={12} />
            <span>Favorites</span>
          </Button>
          {repoGroups.value.map((g) => (
            <Button
              key={g.id}
              size="sm"
              variant={selectedGroupId === g.id ? "primary" : "secondary"}
              onClick={() => setSelectedGroupId(g.id)}
            >
              {g.name}
            </Button>
          ))}
        </div>

        <div style={{ display: "flex", gap: "var(--space-2)", alignItems: "center" }}>
          <Search size={15} style={{ color: "var(--color-text-muted)" }} />
          <Input
            size="sm"
            placeholder="Filter repositories by name or path..."
            value={filter}
            onInput={(e) => {
              const val = (e.target as HTMLInputElement).value;
              setFilter(val);
              onReloadRepos(val);
            }}
          />
        </div>

        {visibleRepos.length === 0 ? (
          <div
            style={{
              background: "var(--color-surface)",
              border: "1px solid var(--color-border)",
              borderRadius: "var(--radius-md)",
              padding: "var(--space-7)",
              textAlign: "center",
            }}
          >
            <FolderGit2 size={28} style={{ color: "var(--color-text-muted)" }} />
            <p style={{ margin: "var(--space-3) 0 var(--space-4)", color: "var(--color-text-muted)" }}>
              No matching repositories in this view. Add one from disk or clone a URL to begin.
            </p>
            <div style={{ display: "inline-flex", gap: "var(--space-2)" }}>
              <Button variant="secondary" onClick={() => setAddModalOpen(true)}>
                Add Local Repo
              </Button>
              <Button variant="primary" onClick={onOpenCloneModal}>
                Clone Repository
              </Button>
            </div>
          </div>
        ) : (
          <div style={{ border: "1px solid var(--color-border)", borderRadius: "var(--radius-md)", overflow: "hidden" }}>
            {visibleRepos.map((repo, idx) => (
              <div
                key={repo.id}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  padding: "var(--space-3) var(--space-4)",
                  borderTop: idx > 0 ? "1px solid var(--color-border)" : "none",
                  background: "var(--color-surface-elevated)",
                  gap: "var(--space-3)",
                }}
              >
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={repo.isFavorite ? `Unfavorite ${repo.name}` : `Favorite ${repo.name}`}
                  onClick={() => handleToggleFavorite(repo)}
                >
                  <Star
                    size={14}
                    fill={repo.isFavorite ? "var(--color-warning)" : "none"}
                    style={{ color: repo.isFavorite ? "var(--color-warning)" : "var(--color-text-muted)" }}
                  />
                </Button>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: "var(--space-2)" }}>
                    <button
                      type="button"
                      className="wb-btn wb-btn-ghost"
                      style={{ padding: 0, fontWeight: 600, fontSize: "var(--text-md)" }}
                      onClick={() => openRepo(repo)}
                    >
                      {repo.name}
                    </button>
                    <StatusPill>{repo.defaultBranch}</StatusPill>
                  </div>
                  <div
                    className="wb-mono"
                    style={{
                      fontSize: "var(--text-xs)",
                      color: "var(--color-text-muted)",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {repo.localPath}
                  </div>
                </div>
                <div style={{ display: "flex", gap: "var(--space-2)", flexShrink: 0 }}>
                  <Button size="sm" variant="primary" onClick={() => openRepo(repo)}>
                    Open
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Remove ${repo.name}`}
                    onClick={() => handleRemove(repo)}
                  >
                    <Trash2 size={14} />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {groupModalOpen ? (
        <Modal title="Create Repository Group" onClose={() => setGroupModalOpen(false)}>
          <form onSubmit={handleCreateGroup} style={{ display: "flex", flexDirection: "column", gap: "var(--space-4)" }}>
            <Input
              label="Group name"
              placeholder="Work / Open Source"
              value={newGroupName}
              required
              onInput={(e) => setNewGroupName((e.target as HTMLInputElement).value)}
            />
            <div style={{ display: "flex", justifyContent: "flex-end", gap: "var(--space-2)" }}>
              <Button variant="secondary" onClick={() => setGroupModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" loading={submitting}>
                Create Group
              </Button>
            </div>
          </form>
        </Modal>
      ) : null}

      {addModalOpen ? (
        <Modal title="Add Local Repository" onClose={() => setAddModalOpen(false)}>
          <form onSubmit={handleRegister} style={{ display: "flex", flexDirection: "column", gap: "var(--space-4)" }}>
            <div style={{ display: "flex", gap: "var(--space-2)", alignItems: "flex-end" }}>
              <div style={{ flex: 1 }}>
                <Input
                  label="Local repository path"
                  placeholder={isWindowsHost() ? "C:\\Users\\you\\projects\\my-repo" : "/home/you/projects/my-repo"}
                  value={localPath}
                  required
                  error={formError}
                  onInput={(e) => setLocalPath((e.target as HTMLInputElement).value)}
                />
              </div>
              {hasFolderPicker.value ? (
                <Button
                  size="md"
                  variant="secondary"
                  onClick={async () => {
                    try {
                      const res = await api.pickFolder();
                      if (res.path) setLocalPath(res.path);
                    } catch (err) {
                      pushToast("error", err instanceof Error ? err.message : "Failed to open folder picker");
                    }
                  }}
                >
                  Browse...
                </Button>
              ) : null}
            </div>
            <Input
              label="Display name (optional)"
              placeholder="Defaults to folder name"
              value={repoName}
              onInput={(e) => setRepoName((e.target as HTMLInputElement).value)}
            />
            {repoGroups.value.length > 0 ? (
              <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-1)" }}>
                <label htmlFor="add-repo-group" style={{ fontSize: "var(--text-sm)", fontWeight: 500 }}>Group (optional)</label>
                <select
                  id="add-repo-group"
                  className="wb-input wb-input-md"
                  value={addGroupId}
                  onChange={(e) => setAddGroupId((e.target as HTMLSelectElement).value)}
                >
                  <option value="">None</option>
                  {repoGroups.value.map((g) => (
                    <option key={g.id} value={g.id}>{g.name}</option>
                  ))}
                </select>
              </div>
            ) : null}
            <div style={{ display: "flex", justifyContent: "flex-end", gap: "var(--space-2)" }}>
              <Button variant="secondary" onClick={() => setAddModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" loading={submitting}>
                Open Repository
              </Button>
            </div>
          </form>
        </Modal>
      ) : null}

      {cloneModalOpen ? (
        <Modal title="Clone Repository (S03)" onClose={onCloseCloneModal}>
          <form onSubmit={handleClone} style={{ display: "flex", flexDirection: "column", gap: "var(--space-4)" }}>
            {hostingAccounts.length > 0 ? (
              <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)" }}>
                <label style={{ fontSize: "var(--text-sm)", fontWeight: 500 }}>Browse connected account (optional)</label>
                <select
                  className="wb-input wb-input-sm"
                  value={selectedAccountId}
                  onChange={(e) => setSelectedAccountId((e.target as HTMLSelectElement).value)}
                >
                  <option value="">Manual URL</option>
                  {hostingAccounts.map((a) => (
                    <option key={a.id} value={a.id}>{a.provider}: {a.username}</option>
                  ))}
                </select>
                {remoteRepos.length > 0 ? (
                  <select
                    className="wb-input wb-input-sm"
                    onChange={(e) => {
                      const url = (e.target as HTMLSelectElement).value;
                      if (url) setRemoteUrl(url);
                    }}
                  >
                    <option value="">Pick a repository...</option>
                    {remoteRepos.map((rr) => (
                      <option key={rr.cloneUrl} value={rr.cloneUrl}>{rr.fullName}</option>
                    ))}
                  </select>
                ) : null}
              </div>
            ) : null}
            <Input
              label="Remote URL"
              placeholder="https://github.com/org/repo.git"
              value={remoteUrl}
              required
              onInput={(e) => setRemoteUrl((e.target as HTMLInputElement).value)}
            />
            <div style={{ display: "flex", gap: "var(--space-2)", alignItems: "flex-end" }}>
              <div style={{ flex: 1 }}>
                <Input
                  label="Destination directory"
                  placeholder={isWindowsHost() ? "C:\\Users\\you\\projects\\repo" : "/home/you/projects/repo"}
                  value={destPath}
                  required
                  error={cloneError}
                  onInput={(e) => setDestPath((e.target as HTMLInputElement).value)}
                />
              </div>
              {hasFolderPicker.value ? (
                <Button
                  size="md"
                  variant="secondary"
                  onClick={async () => {
                    try {
                      const res = await api.pickFolder();
                      if (res.path) setDestPath(res.path);
                    } catch (err) {
                      pushToast("error", err instanceof Error ? err.message : "Failed to open folder picker");
                    }
                  }}
                >
                  Browse...
                </Button>
              ) : null}
            </div>
            <label style={{ display: "flex", alignItems: "center", gap: "var(--space-2)", fontSize: "var(--text-sm)" }}>
              <input
                type="checkbox"
                checked={recursive}
                onChange={(e) => setRecursive((e.target as HTMLInputElement).checked)}
              />
              <span>Initialize submodules recursively</span>
            </label>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: "var(--space-2)" }}>
              <Button variant="secondary" onClick={onCloseCloneModal}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" loading={submitting}>
                Clone &amp; Open
              </Button>
            </div>
          </form>
        </Modal>
      ) : null}
    </div>
  );
}
