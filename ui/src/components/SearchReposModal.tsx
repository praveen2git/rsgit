import { useState } from "preact/hooks";
import { FolderSearch } from "lucide-preact";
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
  type ScannedRepo,
} from "../state/store";
import { Button, Input, Modal, StatusPill } from "./Primitives";

export function SearchReposModal() {
  const [rootPath, setRootPath] = useState("");
  const [scanning, setScanning] = useState(false);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [found, setFound] = useState<ScannedRepo[] | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());

  if (!searchReposModalOpen.value) return null;

  const existingPaths = new Set(repositories.value.map((r) => r.localPath.toLowerCase()));

  const runScan = async (e?: Event) => {
    e?.preventDefault();
    if (!rootPath.trim()) return;
    setError(null);
    setScanning(true);
    try {
      const res = await api.scanRepos(rootPath.trim(), 4);
      setFound(res.repositories);
      const nextSel = new Set<string>();
      for (const r of res.repositories) {
        if (!existingPaths.has(r.path.toLowerCase())) {
          nextSel.add(r.path);
        }
      }
      setSelected(nextSel);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to scan directory");
      setFound([]);
    } finally {
      setScanning(false);
    }
  };

  const handleBrowse = async () => {
    try {
      const res = await api.pickFolder();
      if (res.path) {
        setRootPath(res.path);
      }
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : "Failed to pick folder");
    }
  };

  const handleAddSelected = async () => {
    const paths = Array.from(selected);
    if (paths.length === 0) return;
    setAdding(true);
    setError(null);
    try {
      const res = await api.batchRegisterRepos(paths);
      const list = await api.listRepos();
      repoGroups.value = list.groups;
      repositories.value = list.repositories;

      const added = res.repositories;
      if (added.length > 0) {
        const nextTabs = [...openTabIds.value];
        for (const r of added) {
          if (!nextTabs.includes(r.id)) nextTabs.push(r.id);
        }
        openTabIds.value = nextTabs;
        if (!activeRepoId.value) {
          clearRepoViewportState();
          activeRepoId.value = added[0].id;
          activeScreen.value = "S04";
        }
      }

      searchReposModalOpen.value = false;
      pushToast(
        "success",
        `Added ${added.length} repositor${added.length === 1 ? "y" : "ies"}`
      );
      if (res.errors.length > 0) {
        pushToast("info", `${res.errors.length} path(s) skipped`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add selected repositories");
    } finally {
      setAdding(false);
    }
  };

  const togglePath = (p: string) => {
    const next = new Set(selected);
    if (next.has(p)) next.delete(p);
    else next.add(p);
    setSelected(next);
  };

  return (
    <Modal
      title="Search for Repositories"
      onClose={() => {
        if (!adding) searchReposModalOpen.value = false;
      }}
    >
      <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)" }}>
        <p style={{ margin: 0, fontSize: "var(--text-sm)", color: "var(--color-text-muted)" }}>
          Select a root directory to discover existing local Git repositories and add multiple at once.
        </p>

        <form onSubmit={runScan} style={{ display: "flex", gap: "var(--space-2)", alignItems: "flex-end" }}>
          <div style={{ flex: 1 }}>
            <Input
              label="Search In"
              placeholder={isWindowsHost() ? "C:\\Users\\you\\projects" : "/home/you/projects"}
              value={rootPath}
              required
              error={error}
              onInput={(e) => setRootPath((e.target as HTMLInputElement).value)}
            />
          </div>
          {hasFolderPicker.value ? (
            <Button size="md" variant="secondary" onClick={handleBrowse}>
              Browse...
            </Button>
          ) : null}
          <Button type="submit" size="md" variant="primary" loading={scanning} disabled={!rootPath.trim()}>
            <FolderSearch size={14} />
            <span>Start Search</span>
          </Button>
        </form>

        {found !== null ? (
          <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-2)" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: "var(--text-xs)" }}>
              <span style={{ color: "var(--color-text-muted)" }}>
                Found {found.length} repositor{found.length === 1 ? "y" : "ies"}
              </span>
              {found.length > 0 ? (
                <div style={{ display: "flex", gap: "var(--space-2)" }}>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setSelected(new Set(found.map((r) => r.path)))}
                  >
                    Select All
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>
                    Clear
                  </Button>
                </div>
              ) : null}
            </div>

            <div
              style={{
                maxHeight: "220px",
                overflowY: "auto",
                border: "1px solid var(--color-border)",
                borderRadius: "var(--radius-sm)",
                background: "var(--color-bg)",
              }}
            >
              {found.length === 0 ? (
                <div style={{ padding: "var(--space-4)", textAlign: "center", fontSize: "var(--text-sm)", color: "var(--color-text-muted)" }}>
                  No Git repositories found inside this directory.
                </div>
              ) : (
                found.map((r, idx) => {
                  const alreadyAdded = existingPaths.has(r.path.toLowerCase());
                  const checked = selected.has(r.path);
                  return (
                    <label
                      key={r.path}
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: "var(--space-2)",
                        padding: "5px 8px",
                        fontSize: "var(--text-xs)",
                        borderTop: idx > 0 ? "1px solid var(--wb-gutter)" : "none",
                        cursor: "pointer",
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => togglePath(r.path)}
                      />
                      <span
                        title={r.path}
                        className="wb-mono"
                        style={{
                          flex: 1,
                          minWidth: 0,
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          whiteSpace: "nowrap",
                        }}
                      >
                        {r.path}
                      </span>
                      <StatusPill>{r.defaultBranch}</StatusPill>
                      {alreadyAdded ? <StatusPill tone="accent">Added</StatusPill> : null}
                    </label>
                  );
                })
              )}
            </div>
          </div>
        ) : null}

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: "var(--space-1)" }}>
          <span style={{ fontSize: "var(--text-xs)", color: "var(--color-text-muted)" }}>
            {selected.size} repositor{selected.size === 1 ? "y" : "ies"} selected
          </span>
          <div style={{ display: "flex", gap: "var(--space-2)" }}>
            <Button
              variant="secondary"
              disabled={adding}
              onClick={() => {
                searchReposModalOpen.value = false;
              }}
            >
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={adding}
              disabled={selected.size === 0}
              onClick={handleAddSelected}
            >
              Add Selected
            </Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
