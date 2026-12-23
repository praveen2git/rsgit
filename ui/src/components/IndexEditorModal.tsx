import { useEffect, useState } from "preact/hooks";
import { ArrowLeft, ArrowRight, Check, Undo2, X } from "lucide-preact";
import { api } from "../api/client";
import {
  activeRepoId,
  appendCommandOutput,
  indexEditorOpen,
  pushToast,
  repoStatus,
  selectedFilePath,
  type DiffHunk,
  type DiffResponse,
} from "../state/store";
import { buildHunkPatch } from "../utils/patch";
import { hunkWordSegments } from "../utils/wordDiff";
import { Button, StatusPill } from "./Primitives";
import { WordDiffText } from "./WordDiffText";

export function IndexEditorModal({
  onSynced,
}: {
  onSynced: (path: string) => void;
}) {
  const repoId = activeRepoId.value;
  const path = selectedFilePath.value;
  const isOpen = indexEditorOpen.value;

  const [indexDiff, setIndexDiff] = useState<DiffResponse | null>(null);
  const [wtDiff, setWtDiff] = useState<DiffResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [selIndexLines, setSelIndexLines] = useState<Set<string>>(new Set());
  const [selWtLines, setSelWtLines] = useState<Set<string>>(new Set());

  const loadBoth = async () => {
    if (!repoId || !path) return;
    setLoading(true);
    try {
      const [idxRes, wtRes] = await Promise.all([
        api.getDiff(repoId, path, "index", 0, 50),
        api.getDiff(repoId, path, "wt", 0, 50),
      ]);
      setIndexDiff(idxRes);
      setWtDiff(wtRes);
      setSelIndexLines(new Set());
      setSelWtLines(new Set());
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : "Failed to load Index Editor");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen && repoId && path) {
      loadBoth();
    }
  }, [isOpen, repoId, path]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        indexEditorOpen.value = false;
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen]);

  if (!isOpen || !repoId || !path) return null;

  const applyPatch = async (action: "stage" | "unstage", hunk: DiffHunk, selSet?: Set<string>) => {
    const patch = buildHunkPatch(path, hunk, selSet && selSet.size > 0 ? selSet : undefined, action === "unstage");
    if (!patch) return;
    setBusy(true);
    try {
      const res = await api.stageAction(repoId, { path, action, patch });
      repoStatus.value = res.status;
      appendCommandOutput(`git ${action} (Index Editor)`, `${path} ${hunk.header}`, true);
      await loadBoth();
      onSynced(path);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Index Editor update failed";
      appendCommandOutput(`git ${action} (Index Editor)`, msg, false);
      pushToast("error", msg);
    } finally {
      setBusy(false);
    }
  };

  const toggleLine = (side: "index" | "wt", hunkIdx: number, lineIdx: number) => {
    const key = `${hunkIdx}:${lineIdx}`;
    const setter = side === "index" ? setSelIndexLines : setSelWtLines;
    setter((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const renderSide = (
    title: string,
    side: "index" | "wt",
    data: DiffResponse | null,
    selSet: Set<string>
  ) => {
    const isUnstage = side === "index";
    return (
      <section
        aria-label={title}
        style={{
          flex: 1,
          minWidth: 0,
          display: "flex",
          flexDirection: "column",
          border: "1px solid var(--color-border)",
          borderRadius: "var(--radius-sm)",
          overflow: "hidden",
          background: "var(--color-bg)",
        }}
      >
        <div className="wb-pane-header">
          <span>{title}</span>
          <StatusPill tone={isUnstage ? "success" : "accent"}>
            {data ? `${data.hunks.length} hunk${data.hunks.length === 1 ? "" : "s"}` : "-"}
          </StatusPill>
        </div>
        <div style={{ flex: 1, overflowY: "auto" }}>
          {!data || loading ? (
            <div style={{ padding: "var(--space-4)", color: "var(--color-text-muted)", fontSize: "var(--text-sm)" }}>
              Loading hunks...
            </div>
          ) : data.stubReason ? (
            <div style={{ padding: "var(--space-4)", color: "var(--color-warning)", fontSize: "var(--text-sm)" }}>
              Preview skipped ({data.stubReason}).
            </div>
          ) : data.hunks.length === 0 ? (
            <div style={{ padding: "var(--space-4)", color: "var(--color-text-muted)", fontSize: "var(--text-sm)" }}>
              {isUnstage ? "No staged changes in Index." : "No unstaged working-tree changes."}
            </div>
          ) : (
            data.hunks.map((hunk) => {
              const hasSel = hunk.lines.some((_, i) => selSet.has(`${hunk.index}:${i}`));
              return (
                <div key={`${side}-${hunk.index}`} style={{ borderBottom: "1px solid var(--color-border)" }}>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      padding: "var(--space-1) var(--space-3)",
                      background: "var(--color-surface)",
                      borderBottom: "1px solid var(--color-border)",
                      fontSize: "var(--text-xs)",
                      gap: "var(--space-2)",
                    }}
                  >
                    <span className="wb-mono" style={{ color: "var(--color-text-muted)" }}>
                      {hunk.header}
                    </span>
                    <div style={{ display: "flex", gap: "var(--space-1)" }}>
                      {hasSel ? (
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={busy}
                          onClick={() => applyPatch(isUnstage ? "unstage" : "stage", hunk, selSet)}
                        >
                          {isUnstage ? "Unstage Lines" : "Stage Lines"}
                        </Button>
                      ) : null}
                      <Button
                        size="sm"
                        variant={isUnstage ? "secondary" : "primary"}
                        disabled={busy}
                        onClick={() => applyPatch(isUnstage ? "unstage" : "stage", hunk)}
                      >
                        {isUnstage ? <ArrowRight size={12} /> : <ArrowLeft size={12} />}
                        <span>{isUnstage ? "Unstage" : "Stage"}</span>
                      </Button>
                    </div>
                  </div>
                  {hunk.lines.map((line, li) => {
                    const key = `${hunk.index}:${li}`;
                    const interactive = line.kind !== "context";
                    const selected = selSet.has(key);
                    return (
                      <div
                        key={key}
                        className={`wb-diff-line ${line.moved ? "moved" : line.kind} ${selected ? "selected" : ""}`}
                        style={{ cursor: interactive ? "pointer" : "default" }}
                        onClick={() => {
                          if (interactive) toggleLine(side, hunk.index, li);
                        }}
                      >
                        <span style={{ width: "36px", textAlign: "right", paddingRight: "6px", color: "var(--color-text-muted)", flexShrink: 0 }}>
                          {line.oldLine ?? ""}
                        </span>
                        <span style={{ width: "36px", textAlign: "right", paddingRight: "6px", color: "var(--color-text-muted)", flexShrink: 0 }}>
                          {line.newLine ?? ""}
                        </span>
                        <span style={{ width: "14px", flexShrink: 0 }}>
                          {line.kind === "add" ? "+" : line.kind === "del" ? "-" : " "}
                        </span>
                        <span style={{ flex: 1, whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
                          <WordDiffText
                            text={line.text}
                            segments={hunkWordSegments(hunk.lines).get(line)}
                            kind={line.kind === "context" ? undefined : line.kind}
                          />
                        </span>
                      </div>
                    );
                  })}
                </div>
              );
            })
          )}
        </div>
      </section>
    );
  };

  return (
    <div
      className="wb-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={`Index Editor ${path}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) indexEditorOpen.value = false;
      }}
    >
      <div
        className="wb-modal"
        style={{
          maxWidth: "none",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          gap: "var(--space-3)",
          padding: "var(--space-4)",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "var(--space-3)" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "var(--space-2)", minWidth: 0 }}>
            <h2 style={{ margin: 0, fontSize: "var(--text-md)" }}>Index Editor</h2>
            <span className="wb-mono" style={{ fontSize: "var(--text-sm)", color: "var(--color-text-muted)", overflow: "hidden", textOverflow: "ellipsis" }}>
              {path}
            </span>
          </div>
          <div style={{ display: "flex", gap: "var(--space-2)" }}>
            <Button
              size="sm"
              variant="secondary"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  const res = await api.stageAction(repoId, { path, action: "stage" });
                  repoStatus.value = res.status;
                  appendCommandOutput("git add", path, true);
                  await loadBoth();
                  onSynced(path);
                } finally {
                  setBusy(false);
                }
              }}
            >
              <Check size={12} />
              <span>Stage Whole File</span>
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  const res = await api.stageAction(repoId, { path, action: "unstage" });
                  repoStatus.value = res.status;
                  appendCommandOutput("git reset HEAD", path, true);
                  await loadBoth();
                  onSynced(path);
                } finally {
                  setBusy(false);
                }
              }}
            >
              <Undo2 size={12} />
              <span>Unstage Whole File</span>
            </Button>
            <Button size="sm" variant="ghost" onClick={() => { indexEditorOpen.value = false; }} aria-label="Close Index Editor">
              <X size={14} />
            </Button>
          </div>
        </div>

        <div style={{ flex: 1, minHeight: 0, display: "grid", gridTemplateColumns: "1fr 1fr", gap: "var(--space-3)" }}>
          {renderSide("Staged (Index vs HEAD)", "index", indexDiff, selIndexLines)}
          {renderSide("Unstaged (Working Tree vs Index)", "wt", wtDiff, selWtLines)}
        </div>
      </div>
    </div>
  );
}
