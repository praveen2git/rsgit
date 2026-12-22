import { useEffect, useState } from "preact/hooks";
import { Check, GitMerge, X } from "lucide-preact";
import { api } from "../api/client";
import {
  activeRepoId,
  activeScreen,
  conflictFilePath,
  pushToast,
  refsSummary,
  repoStatus,
  type ConflictFileResponse,
} from "../state/store";
import { Button, StatusPill } from "../components/Primitives";
import { confirmAbort, runMergeStateOp } from "../utils/dailyActions";

export function ConflictSolver() {
  const repoId = activeRepoId.value;
  const conflictedFiles = (repoStatus.value?.files ?? []).filter((f) => f.conflicted);
  const currentPath = conflictFilePath.value ?? conflictedFiles[0]?.path ?? null;

  const [data, setData] = useState<ConflictFileResponse | null>(null);
  const [mergedText, setMergedText] = useState("");
  const [showBase, setShowBase] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!repoId || !currentPath) {
      setData(null);
      return;
    }
    api
      .loadConflict(repoId, currentPath)
      .then((res) => {
        setData(res);
        setMergedText(res.working);
      })
      .catch((err) =>
        pushToast("error", err instanceof Error ? err.message : "Failed to load conflict")
      );
  }, [repoId, currentPath]);

  if (!repoId) {
    return (
      <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center" }}>
        <Button variant="primary" onClick={() => { activeScreen.value = "S02"; }}>
          Open a repository first
        </Button>
      </div>
    );
  }

  const resolveChunkInMerged = (chunkIndex: number, choice: "ours" | "theirs" | "both") => {
    if (!data) return;
    const chunk = data.chunks.find((c) => c.index === chunkIndex);
    if (!chunk) return;
    const lines = mergedText.split("\n");
    const replacement =
      choice === "ours"
        ? chunk.oursText
        : choice === "theirs"
        ? chunk.theirsText
        : `${chunk.oursText}\n${chunk.theirsText}`;

    // Replace the first remaining conflict block matching chunk lines or by marker scan
    const nextLines: string[] = [];
    let i = 0;
    let seen = 0;
    while (i < lines.length) {
      if (lines[i].startsWith("<<<<<<<")) {
        let end = i;
        while (end < lines.length && !lines[end].startsWith(">>>>>>>")) {
          end++;
        }
        if (seen === 0) {
          if (replacement.length > 0) {
            nextLines.push(...replacement.split("\n"));
          }
          i = end + 1;
          seen++;
          continue;
        }
        seen++;
      }
      nextLines.push(lines[i]);
      i++;
    }
    setMergedText(nextLines.join("\n"));
  };

  const handleSaveResolved = async () => {
    if (!currentPath) return;
    setBusy(true);
    try {
      const res = await api.resolveConflict(repoId, {
        path: currentPath,
        content: mergedText,
        markResolved: true,
      });
      repoStatus.value = res.status;
      pushToast("success", `Marked ${currentPath} resolved`);
      const nextConflict = res.status.files.find((f) => f.conflicted);
      conflictFilePath.value = nextConflict ? nextConflict.path : null;
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : "Failed to save resolution");
    } finally {
      setBusy(false);
    }
  };

  const handleMergeState = async (action: "continue" | "skip" | "abort") => {
    setBusy(true);
    try {
      await runMergeStateOp(repoId, action);
    } finally {
      setBusy(false);
    }
  };

  const hasUnresolvedMarkers = mergedText.includes("<<<<<<<") && mergedText.includes(">>>>>>>");

  return (
    <div style={{ flex: 1, display: "flex", flexDirection: "column", overflow: "hidden", width: "100%" }}>
      <div
        style={{
          padding: "var(--space-2) var(--space-4)",
          borderBottom: "1px solid var(--color-border)",
          background: "var(--color-surface)",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: "var(--space-2)",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "var(--space-2)" }}>
          <GitMerge size={15} />
          <h1 style={{ margin: 0, fontSize: "var(--text-md)" }}>3-Way Conflict Solver (S10)</h1>
          {conflictedFiles.length > 0 ? (
            <select
              aria-label="Select conflicted file"
              className="wb-input wb-input-sm"
              style={{ width: "260px" }}
              value={currentPath ?? ""}
              onChange={(e) => { conflictFilePath.value = (e.target as HTMLSelectElement).value; }}
            >
              {conflictedFiles.map((f) => (
                <option key={f.path} value={f.path}>{f.path}</option>
              ))}
            </select>
          ) : (
            <StatusPill tone="success">No conflicted files</StatusPill>
          )}
        </div>

        <div style={{ display: "flex", gap: "var(--space-2)", flexWrap: "wrap" }}>
          <Button size="sm" variant={showBase ? "primary" : "secondary"} onClick={() => setShowBase((v) => !v)}>
            {showBase ? "Hide Base (:1)" : "Show Base (:1)"}
          </Button>
          {refsSummary.value && refsSummary.value.mergeState !== "none" ? (
            <>
              <Button size="sm" variant="primary" disabled={busy || conflictedFiles.length > 0} onClick={() => handleMergeState("continue")}>
                <Check size={12} />
                <span>Continue {refsSummary.value.mergeState}</span>
              </Button>
              {refsSummary.value.mergeState === "rebase" ? (
                <Button size="sm" variant="secondary" disabled={busy} onClick={() => handleMergeState("skip")}>
                  <span>Skip Commit</span>
                </Button>
              ) : null}
              <Button size="sm" variant="danger" disabled={busy} onClick={() => confirmAbort(() => handleMergeState("abort"))}>
                <X size={12} />
                <span>Abort {refsSummary.value.mergeState}</span>
              </Button>
            </>
          ) : null}
        </div>
      </div>

      {!currentPath ? (
        <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", flexDirection: "column", gap: "var(--space-3)" }}>
          <p style={{ color: "var(--color-text-muted)" }}>No merge conflicts detected in this repository.</p>
          <Button variant="secondary" onClick={() => { activeScreen.value = "S04"; }}>
            Back to Standard Window
          </Button>
        </div>
      ) : data?.stubReason ? (
        <div style={{ padding: "var(--space-5)", color: "var(--color-warning)" }}>
          Cannot open 3-way editor ({data.stubReason}). Resolve via external tool or checkout ours/theirs.
        </div>
      ) : (
        <div style={{ flex: 1, display: "flex", flexDirection: "column", minHeight: 0 }}>
          {/* Conflict chunk one-click controls */}
          {data && data.chunks.length > 0 ? (
            <div style={{ padding: "var(--space-2) var(--space-4)", background: "var(--color-surface)", borderBottom: "1px solid var(--color-border)", display: "flex", alignItems: "center", gap: "var(--space-2)", flexWrap: "wrap" }}>
              <span style={{ fontSize: "var(--text-xs)", color: "var(--color-text-muted)" }}>
                Next conflict chunk:
              </span>
              <Button size="sm" variant="secondary" onClick={() => resolveChunkInMerged(data.chunks[0].index, "ours")}>
                Take Ours (:2)
              </Button>
              <Button size="sm" variant="secondary" onClick={() => resolveChunkInMerged(data.chunks[0].index, "theirs")}>
                Take Theirs (:3)
              </Button>
              <Button size="sm" variant="secondary" onClick={() => resolveChunkInMerged(data.chunks[0].index, "both")}>
                Take Both
              </Button>
              <div style={{ flex: 1 }} />
              <Button
                size="sm"
                variant="primary"
                loading={busy}
                disabled={hasUnresolvedMarkers}
                onClick={handleSaveResolved}
              >
                <Check size={12} />
                <span>{hasUnresolvedMarkers ? "Resolve Markers First" : "Save & Mark Resolved"}</span>
              </Button>
            </div>
          ) : (
            <div style={{ padding: "var(--space-2) var(--space-4)", background: "var(--color-surface)", borderBottom: "1px solid var(--color-border)", display: "flex", justifyContent: "flex-end" }}>
              <Button size="sm" variant="primary" loading={busy} disabled={hasUnresolvedMarkers} onClick={handleSaveResolved}>
                <Check size={12} />
                <span>Save &amp; Mark Resolved</span>
              </Button>
            </div>
          )}

          {/* 3-pane (or 4-pane with Base) editor grid */}
          <div
            style={{
              flex: 1,
              minHeight: 0,
              display: "grid",
              gridTemplateColumns: showBase ? "1fr 1fr 1.2fr 1fr" : "1fr 1.3fr 1fr",
            }}
          >
            {showBase ? (
              <div style={{ display: "flex", flexDirection: "column", borderRight: "1px solid var(--color-border)", minHeight: 0 }}>
                <div style={{ padding: "var(--space-1) var(--space-3)", background: "var(--color-surface)", borderBottom: "1px solid var(--color-border)", fontSize: "var(--text-xs)", fontWeight: 600 }}>
                  BASE (:1)
                </div>
                <pre className="wb-mono" style={{ flex: 1, margin: 0, padding: "var(--space-3)", overflow: "auto", fontSize: "var(--text-sm)" }}>
                  {data?.base ?? ""}
                </pre>
              </div>
            ) : null}

            <div style={{ display: "flex", flexDirection: "column", borderRight: "1px solid var(--color-border)", minHeight: 0 }}>
              <div style={{ padding: "var(--space-1) var(--space-3)", background: "var(--color-surface)", borderBottom: "1px solid var(--color-border)", fontSize: "var(--text-xs)", fontWeight: 600, color: "var(--color-accent)" }}>
                OURS (:2 Local)
              </div>
              <pre className="wb-mono" style={{ flex: 1, margin: 0, padding: "var(--space-3)", overflow: "auto", fontSize: "var(--text-sm)" }}>
                {data?.ours ?? ""}
              </pre>
            </div>

            <div style={{ display: "flex", flexDirection: "column", borderRight: "1px solid var(--color-border)", minHeight: 0 }}>
              <div style={{ padding: "var(--space-1) var(--space-3)", background: "var(--color-surface)", borderBottom: "1px solid var(--color-border)", fontSize: "var(--text-xs)", fontWeight: 600 }}>
                WORKING TREE (Merged Result)
              </div>
              <textarea
                aria-label="Merged working tree content"
                className="wb-mono"
                value={mergedText}
                onInput={(e) => setMergedText((e.target as HTMLTextAreaElement).value)}
                style={{
                  flex: 1,
                  border: "none",
                  padding: "var(--space-3)",
                  background: "var(--color-bg)",
                  color: "var(--color-text)",
                  fontSize: "var(--text-sm)",
                  resize: "none",
                  outline: "none",
                }}
              />
            </div>

            <div style={{ display: "flex", flexDirection: "column", minHeight: 0 }}>
              <div style={{ padding: "var(--space-1) var(--space-3)", background: "var(--color-surface)", borderBottom: "1px solid var(--color-border)", fontSize: "var(--text-xs)", fontWeight: 600, color: "var(--color-success)" }}>
                THEIRS (:3 Incoming)
              </div>
              <pre className="wb-mono" style={{ flex: 1, margin: 0, padding: "var(--space-3)", overflow: "auto", fontSize: "var(--text-sm)" }}>
                {data?.theirs ?? ""}
              </pre>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
