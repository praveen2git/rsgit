import { useEffect, useState } from "preact/hooks";
import { Archive, Play, Trash2 } from "lucide-preact";
import { api } from "../api/client";
import {
  activeRepoId,
  activeScreen,
  applyStashModalIndex,
  diffLayout,
  diffWordWrap,
  pushToast,
  repoStashes,
  repoStatus,
  selectedStashIndex,
  type DiffResponse,
  askConfirm,
} from "../state/store";
import { humanCommitFileStatus } from "../utils/format";
import { DiffViewer } from "../components/DiffViewer";
import { Button, Input, StatusPill } from "../components/Primitives";

export function StashesView() {
  const repoId = activeRepoId.value;
  const stashes = repoStashes.value;
  const [message, setMessage] = useState("");
  const [keepIndex, setKeepIndex] = useState(false);
  const [includeUntracked, setIncludeUntracked] = useState(true);
  const [busy, setBusy] = useState(false);

  const [inspectedIdx, setInspectedIdx] = useState<number | null>(selectedStashIndex.value);
  const [stashFiles, setStashFiles] = useState<Array<{ status: string; path: string }>>([]);
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [stashDiff, setStashDiff] = useState<DiffResponse | null>(null);
  const [diffLoading, setDiffLoading] = useState(false);

  const inspectStashFile = async (idx: number, filePath: string) => {
    if (!repoId) return;
    setSelectedFile(filePath);
    setDiffLoading(true);
    try {
      const res = await api.getStashFileDiff(repoId, idx, filePath, 0, 100);
      setStashDiff(res);
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : "Failed to load stash file diff");
    } finally {
      setDiffLoading(false);
    }
  };

  const inspectStash = async (idx: number) => {
    if (!repoId) return;
    setInspectedIdx(idx);
    selectedStashIndex.value = idx;
    setSelectedFile(null);
    setStashDiff(null);
    try {
      const res = await api.getStashDetails(repoId, idx);
      setStashFiles(res.files);
      if (res.files.length > 0) {
        inspectStashFile(idx, res.files[0].path);
      }
    } catch (err) {
      setStashFiles([]);
      pushToast("error", err instanceof Error ? err.message : "Failed to inspect stash files");
    }
  };

  const load = () => {
    if (!repoId) return;
    api
      .listStashes(repoId)
      .then((res) => {
        repoStashes.value = res.stashes;
        const target =
          selectedStashIndex.value !== null &&
          res.stashes.some((s) => s.index === selectedStashIndex.value)
            ? selectedStashIndex.value
            : res.stashes[0]?.index ?? null;
        if (target !== null) {
          inspectStash(target);
        } else {
          setInspectedIdx(null);
          setStashFiles([]);
          setSelectedFile(null);
          setStashDiff(null);
        }
      })
      .catch((err) =>
        pushToast("error", err instanceof Error ? err.message : "Failed to load stashes")
      );
  };

  useEffect(() => {
    load();
  }, [repoId]);

  if (!repoId) {
    return (
      <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center" }}>
        <Button variant="primary" onClick={() => { activeScreen.value = "S02"; }}>
          Open a repository first
        </Button>
      </div>
    );
  }

  const handleCreate = async (e: Event) => {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await api.createStash(repoId, {
        message: message || undefined,
        keepIndex,
        includeUntracked,
      });
      repoStashes.value = res.stashes;
      repoStatus.value = res.status;
      setMessage("");
      pushToast("success", res.summary || "Stash created");
      if (res.stashes.length > 0) inspectStash(res.stashes[0].index);
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : "Failed to create stash");
    } finally {
      setBusy(false);
    }
  };

  const handleAction = async (index: number, action: "apply" | "pop" | "drop") => {
    setBusy(true);
    try {
      const res = await api.applyStash(repoId, index, action);
      repoStashes.value = res.stashes;
      repoStatus.value = res.status;
      pushToast("info", res.summary || `Stash ${action} completed`);
      if (res.stashes.length > 0) {
        inspectStash(res.stashes[0].index);
      } else {
        setInspectedIdx(null);
        setStashFiles([]);
        setSelectedFile(null);
        setStashDiff(null);
      }
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : `Stash ${action} failed`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ flex: 1, padding: "var(--space-5)", overflowY: "auto" }}>
      <div style={{ maxWidth: "1080px", margin: "0 auto", display: "flex", flexDirection: "column", gap: "var(--space-4)" }}>
        <div style={{ display: "flex", alignItems: "center", gap: "var(--space-2)" }}>
          <Archive size={18} />
          <h1 style={{ margin: 0, fontSize: "var(--text-xl)" }}>Stashes (S12)</h1>
        </div>

        <form
          onSubmit={handleCreate}
          style={{
            background: "var(--color-surface)",
            border: "1px solid var(--color-border)",
            borderRadius: "var(--radius-md)",
            padding: "var(--space-4)",
            display: "flex",
            flexDirection: "column",
            gap: "var(--space-3)",
          }}
        >
          <Input
            label="Save current working tree changes to stash"
            placeholder="Optional stash message..."
            value={message}
            onInput={(e) => setMessage((e.target as HTMLInputElement).value)}
          />
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "var(--space-3)" }}>
            <div style={{ display: "flex", gap: "var(--space-4)", fontSize: "var(--text-sm)" }}>
              <label style={{ display: "flex", alignItems: "center", gap: "var(--space-1)" }}>
                <input type="checkbox" checked={keepIndex} onChange={(e) => setKeepIndex((e.target as HTMLInputElement).checked)} />
                <span>Keep Index</span>
              </label>
              <label style={{ display: "flex", alignItems: "center", gap: "var(--space-1)" }}>
                <input type="checkbox" checked={includeUntracked} onChange={(e) => setIncludeUntracked((e.target as HTMLInputElement).checked)} />
                <span>Include Untracked</span>
              </label>
            </div>
            <Button type="submit" variant="primary" loading={busy}>
              Stash All Changes
            </Button>
          </div>
        </form>

        {stashes.length === 0 ? (
          <div style={{ padding: "var(--space-6)", textAlign: "center", color: "var(--color-text-muted)", border: "1px solid var(--color-border)", borderRadius: "var(--radius-md)" }}>
            No stashes saved in this repository.
          </div>
        ) : (
          <>
            <div style={{ border: "1px solid var(--color-border)", borderRadius: "var(--radius-md)", overflow: "hidden" }}>
              {stashes.map((s, idx) => {
                const isInspected = inspectedIdx === s.index;
                return (
                  <div
                    key={s.reference}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      padding: "var(--space-3) var(--space-4)",
                      borderTop: idx > 0 ? "1px solid var(--color-border)" : "none",
                      background: isInspected ? "var(--wb-row-selected)" : "var(--color-surface-elevated)",
                      gap: "var(--space-3)",
                      cursor: "pointer",
                    }}
                    onClick={() => inspectStash(s.index)}
                  >
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: "var(--space-2)" }}>
                        <StatusPill tone="accent">{s.reference}</StatusPill>
                        <span style={{ fontWeight: 500, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {s.message}
                        </span>
                      </div>
                      <div style={{ fontSize: "var(--text-xs)", color: "var(--color-text-muted)" }}>
                        {new Date(s.createdAt * 1000).toLocaleString()}
                      </div>
                    </div>
                    <div style={{ display: "flex", gap: "var(--space-2)" }} onClick={(e) => e.stopPropagation()}>
                      <Button size="sm" variant="secondary" disabled={busy} onClick={() => { applyStashModalIndex.value = s.index; }}>
                        <Play size={12} />
                        <span>Apply</span>
                      </Button>
                      <Button size="sm" variant="primary" disabled={busy} onClick={() => handleAction(s.index, "pop")}>
                        Pop
                      </Button>
                      <Button size="sm" variant="ghost" disabled={busy} aria-label={`Drop ${s.reference}`} onClick={() => askConfirm("Drop Stash", `"${s.message}" will be deleted, including the changes saved in it.`, "Drop Stash", () => handleAction(s.index, "drop"))}>
                        <Trash2 size={13} />
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>

            {inspectedIdx !== null ? (
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "280px 1fr",
                  border: "1px solid var(--color-border)",
                  borderRadius: "var(--radius-md)",
                  minHeight: "280px",
                  maxHeight: "460px",
                  overflow: "hidden",
                  background: "var(--color-bg)",
                }}
              >
                <div style={{ borderRight: "1px solid var(--color-border)", overflowY: "auto", background: "var(--color-surface)" }}>
                  <div className="wb-pane-header">
                    <span>STASH@{`{${inspectedIdx}}`} FILES ({stashFiles.length})</span>
                  </div>
                  {stashFiles.length === 0 ? (
                    <div style={{ padding: "var(--space-3)", fontSize: "var(--text-xs)", color: "var(--color-text-muted)" }}>
                      No files changed in this stash.
                    </div>
                  ) : (
                    stashFiles.map((f) => {
                      const info = humanCommitFileStatus(f.status);
                      const isCur = selectedFile === f.path;
                      return (
                        <button
                          key={f.path}
                          type="button"
                          className="wb-btn wb-btn-ghost wb-file-row"
                          style={{
                            width: "100%",
                            justifyContent: "space-between",
                            padding: "4px 8px",
                            fontSize: "12px",
                            borderRadius: 0,
                            background: isCur ? "var(--wb-row-selected)" : "transparent",
                          }}
                          onClick={() => inspectStashFile(inspectedIdx, f.path)}
                        >
                          <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                            {f.path}
                          </span>
                          <span style={{ fontSize: "11px", color: info.color, flexShrink: 0 }}>
                            {info.label}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>

                <div style={{ overflow: "auto", display: "flex", flexDirection: "column" }}>
                  <div className="wb-pane-header">
                    <span className="wb-mono">{selectedFile ?? "Select a file to inspect stash diff"}</span>
                  </div>
                  <div style={{ flex: 1, overflowY: "auto" }}>
                    {selectedFile ? (
                      <DiffViewer
                        diff={stashDiff}
                        loading={diffLoading}
                        layout={diffLayout.value}
                        wordWrap={diffWordWrap.value}
                      />
                    ) : (
                      <div style={{ padding: "var(--space-4)", fontSize: "var(--text-sm)", color: "var(--color-text-muted)" }}>
                        Click a file on the left to inspect its stashed changes.
                      </div>
                    )}
                  </div>
                </div>
              </div>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}
