import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { ChevronDown, ChevronUp, RefreshCw, SlidersHorizontal, X } from "lucide-preact";
import { api } from "../api/client";
import {
  activeRepoId,
  fileCompareTarget,
  indexEditorOpen,
  pushToast,
  selectedFilePath,
  type DiffHunk,
  type DiffResponse,
  type FileCompareResponse,
  type ImageCompareResponse,
} from "../state/store";
import { hunkWordSegments, type WordSegment } from "../utils/wordDiff";
import { Button, StatusPill } from "./Primitives";
import { WordDiffText } from "./WordDiffText";
import { ImageCompareView, isImageFilePath } from "./ImageCompareView";

interface CompareRow {
  rowIdx: number;
  leftNum: number | null;
  leftText: string;
  leftKind: "eq" | "del" | "pad";
  rightNum: number | null;
  rightText: string;
  rightKind: "eq" | "add" | "pad";
  hunkIndex: number | null;
  leftWords?: WordSegment[];
  rightWords?: WordSegment[];
}

function buildAlignedRows(
  leftLines: string[],
  rightLines: string[],
  hunks: DiffHunk[]
): { rows: CompareRow[]; hunkRowStarts: number[] } {
  const rows: CompareRow[] = [];
  const hunkRowStarts: number[] = [];
  let lCursor = 1;
  let rCursor = 1;

  for (const h of hunks) {
    // Emit equal lines preceding this hunk
    const preEnd = h.oldStart > 0 ? Math.min(h.oldStart - 1, leftLines.length) : lCursor - 1;
    while (lCursor <= preEnd && rCursor <= rightLines.length) {
      rows.push({
        rowIdx: rows.length,
        leftNum: lCursor,
        leftText: leftLines[lCursor - 1] ?? "",
        leftKind: "eq",
        rightNum: rCursor,
        rightText: rightLines[rCursor - 1] ?? "",
        rightKind: "eq",
        hunkIndex: null,
      });
      lCursor++;
      rCursor++;
    }

    hunkRowStarts.push(rows.length);

    let i = 0;
    while (i < h.lines.length) {
      const line = h.lines[i];
      if (line.kind === "context") {
        rows.push({
          rowIdx: rows.length,
          leftNum: line.oldLine,
          leftText: line.text,
          leftKind: "eq",
          rightNum: line.newLine,
          rightText: line.text,
          rightKind: "eq",
          hunkIndex: null,
        });
        if (line.oldLine) lCursor = line.oldLine + 1;
        if (line.newLine) rCursor = line.newLine + 1;
        i++;
      } else {
        const dels: typeof h.lines = [];
        const adds: typeof h.lines = [];
        while (i < h.lines.length && h.lines[i].kind === "del") {
          dels.push(h.lines[i]);
          if (h.lines[i].oldLine) lCursor = h.lines[i].oldLine! + 1;
          i++;
        }
        while (i < h.lines.length && h.lines[i].kind === "add") {
          adds.push(h.lines[i]);
          if (h.lines[i].newLine) rCursor = h.lines[i].newLine! + 1;
          i++;
        }
        const pairCount = Math.max(dels.length, adds.length);
        for (let k = 0; k < pairCount; k++) {
          const d = dels[k];
          const a = adds[k];
          rows.push({
            rowIdx: rows.length,
            leftNum: d ? d.oldLine : null,
            leftText: d ? d.text : "",
            leftKind: d ? "del" : "pad",
            rightNum: a ? a.newLine : null,
            rightText: a ? a.text : "",
            rightKind: a ? "add" : "pad",
            hunkIndex: h.index,
            leftWords: d && hunkWordSegments(h.lines).get(d),
            rightWords: a && hunkWordSegments(h.lines).get(a),
          });
        }
      }
    }
  }

  // Emit remaining tail lines
  while (lCursor <= leftLines.length || rCursor <= rightLines.length) {
    const hasL = lCursor <= leftLines.length;
    const hasR = rCursor <= rightLines.length;
    rows.push({
      rowIdx: rows.length,
      leftNum: hasL ? lCursor : null,
      leftText: hasL ? leftLines[lCursor - 1] ?? "" : "",
      leftKind: hasL ? "eq" : "pad",
      rightNum: hasR ? rCursor : null,
      rightText: hasR ? rightLines[rCursor - 1] ?? "" : "",
      rightKind: hasR ? "eq" : "pad",
      hunkIndex: null,
    });
    if (hasL) lCursor++;
    if (hasR) rCursor++;
  }

  return { rows, hunkRowStarts };
}

export function FileCompareModal() {
  const target = fileCompareTarget.value;
  const repoId = activeRepoId.value;
  const [compare, setCompare] = useState<FileCompareResponse | null>(null);
  const [imageCompare, setImageCompare] = useState<ImageCompareResponse | null>(null);
  const [diff, setDiff] = useState<DiffResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [wordWrap, setWordWrap] = useState(false);
  const [hunkCursor, setHunkCursor] = useState(0);
  const [selectedRowIdx, setSelectedRowIdx] = useState<number | null>(null);
  const bodyRef = useRef<HTMLDivElement>(null);

  const loadData = () => {
    if (!repoId || !target) return;
    setLoading(true);
    const scope = target.scope ?? "wt";
    if (isImageFilePath(target.path)) {
      api
        .getImageCompare(repoId, target.path, target.sha, scope)
        .then((imgRes) => {
          setImageCompare(imgRes);
          setCompare(null);
          setDiff(null);
        })
        .catch((err) =>
          pushToast("error", err instanceof Error ? err.message : "Failed to load Image Compare")
        )
        .finally(() => setLoading(false));
      return;
    }

    setImageCompare(null);
    const diffPromise = target.sha
      ? api.getCommitFileDiff(repoId, target.sha, target.path, 0, 200)
      : api.getDiff(repoId, target.path, scope, 0, 200);
    Promise.all([
      api.getFileCompare(repoId, target.path, target.sha, scope),
      diffPromise.catch(() => null),
    ])
      .then(([cmpRes, diffRes]) => {
        setCompare(cmpRes);
        setDiff(diffRes);
        setHunkCursor(0);
      })
      .catch((err) =>
        pushToast("error", err instanceof Error ? err.message : "Failed to load File Compare")
      )
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    if (!target) {
      setCompare(null);
      setImageCompare(null);
      setDiff(null);
      setSelectedRowIdx(null);
      return;
    }
    loadData();
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") fileCompareTarget.value = null;
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [repoId, target?.path, target?.sha, target?.scope]);

  const aligned = useMemo(() => {
    if (!compare) return { rows: [], hunkRowStarts: [] };
    const leftLines = compare.leftText ? compare.leftText.split("\n") : [];
    const rightLines = compare.rightText ? compare.rightText.split("\n") : [];
    return buildAlignedRows(leftLines, rightLines, diff?.hunks ?? []);
  }, [compare, diff]);

  if (!target || !repoId) return null;

  const jumpChange = (delta: number) => {
    if (aligned.hunkRowStarts.length === 0) return;
    const next = Math.max(0, Math.min(aligned.hunkRowStarts.length - 1, hunkCursor + delta));
    setHunkCursor(next);
    const targetRow = aligned.hunkRowStarts[next];
    setSelectedRowIdx(targetRow);
    const el = bodyRef.current?.querySelector(`[data-cmp-row="${targetRow}"]`);
    if (el instanceof HTMLElement) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  };

  const activeRow =
    selectedRowIdx !== null
      ? aligned.rows[selectedRowIdx] ?? null
      : aligned.hunkRowStarts.length > 0
        ? aligned.rows[aligned.hunkRowStarts[0]] ?? null
        : null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`File Compare ${target.path}`}
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(18, 17, 16, 0.56)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "14px",
        zIndex: 95,
      }}
    >
      <div
        style={{
          width: "100%",
          height: "100%",
          background: "var(--color-bg)",
          border: "1px solid var(--color-border)",
          borderRadius: "var(--radius-md)",
          boxShadow: "var(--shadow-pop)",
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
        }}
      >
        {/* Title bar */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "8px var(--space-4)",
            background: "var(--wb-chrome)",
            borderBottom: "1px solid var(--wb-gutter)",
            gap: "var(--space-2)",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "8px", minWidth: 0 }}>
            <strong className="wb-mono" style={{ fontSize: "12.5px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {target.path}
            </strong>
            <StatusPill tone="accent">File Compare</StatusPill>
            <span style={{ fontSize: "11px", color: "var(--color-text-muted)" }}>
              {aligned.hunkRowStarts.length} change block{aligned.hunkRowStarts.length === 1 ? "" : "s"}
            </span>
          </div>
          <Button
            size="sm"
            variant="ghost"
            aria-label="Close File Compare"
            onClick={() => {
              fileCompareTarget.value = null;
            }}
          >
            <X size={14} />
          </Button>
        </div>

        {/* Action toolbar */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "5px var(--space-3)",
            background: "var(--wb-pane-header)",
            borderBottom: "1px solid var(--wb-gutter)",
            flexWrap: "wrap",
            gap: "6px",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
            <Button size="sm" variant="secondary" loading={loading} onClick={loadData}>
              <RefreshCw size={12} />
              <span>Reload</span>
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={aligned.hunkRowStarts.length === 0}
              onClick={() => jumpChange(-1)}
            >
              <ChevronUp size={12} />
              <span>Prev. Change</span>
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={aligned.hunkRowStarts.length === 0}
              onClick={() => jumpChange(1)}
            >
              <ChevronDown size={12} />
              <span>Next Change</span>
            </Button>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
            <Button
              size="sm"
              variant={wordWrap ? "primary" : "secondary"}
              onClick={() => setWordWrap((w) => !w)}
            >
              Word-Wrap
            </Button>
            {!target.sha ? (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  selectedFilePath.value = target.path;
                  fileCompareTarget.value = null;
                  indexEditorOpen.value = true;
                }}
              >
                <SlidersHorizontal size={12} />
                <span>Open Index Editor</span>
              </Button>
            ) : null}
          </div>
        </div>

        {/* Column Subheaders */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "1fr 1fr",
            background: "var(--color-surface)",
            borderBottom: "1px solid var(--wb-gutter)",
            fontSize: "11px",
            fontWeight: 600,
            color: "var(--color-text-muted)",
          }}
        >
          <div style={{ padding: "4px 10px", borderRight: "1px solid var(--wb-gutter)" }}>
            {target.path} ({imageCompare?.leftLabel ?? compare?.leftLabel ?? "Base"})
          </div>
          <div style={{ padding: "4px 10px" }}>
            {target.path} ({imageCompare?.rightLabel ?? compare?.rightLabel ?? "Working Tree"})
          </div>
        </div>

        {/* Body: Image Compare (side-by-side / wipe / alpha) OR Synchronized Side-by-Side Text Compare */}
        {imageCompare?.isImage ? (
          <ImageCompareView imageCompare={imageCompare} targetPath={target.path} maxHeight="60vh" />
        ) : (
        <div
          ref={bodyRef}
          className="wb-mono"
          style={{
            flex: 1,
            overflow: "auto",
            background: "var(--color-bg)",
            fontSize: "12px",
            lineHeight: "19px",
          }}
        >
          {loading ? (
            <div style={{ padding: "var(--space-5)", color: "var(--color-text-muted)" }}>
              Loading full file comparison...
            </div>
          ) : compare?.stubReason ? (
            <div style={{ padding: "var(--space-5)", color: "var(--color-text-muted)" }}>
              Full file compare skipped: {compare.stubReason}.
            </div>
          ) : (
            aligned.rows.map((r) => {
              const isSelected = selectedRowIdx === r.rowIdx;
              const leftBg =
                r.leftKind === "del"
                  ? "var(--color-diff-del-bg)"
                  : r.leftKind === "pad"
                    ? "var(--color-surface)"
                    : "transparent";
              const rightBg =
                r.rightKind === "add"
                  ? "var(--color-diff-add-bg)"
                  : r.rightKind === "pad"
                    ? "var(--color-surface)"
                    : "transparent";
              return (
                <div
                  key={r.rowIdx}
                  data-cmp-row={r.rowIdx}
                  onClick={() => setSelectedRowIdx(r.rowIdx)}
                  style={{
                    display: "grid",
                    gridTemplateColumns: "1fr 1fr",
                    borderBottom: isSelected ? "1px solid var(--color-accent)" : "1px solid transparent",
                    cursor: "pointer",
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      background: leftBg,
                      color: r.leftKind === "del" ? "var(--color-diff-del-text)" : "var(--color-text)",
                      borderRight: "1px solid var(--wb-gutter)",
                      minWidth: 0,
                    }}
                  >
                    <span
                      style={{
                        width: "46px",
                        padding: "0 6px",
                        textAlign: "right",
                        color: "var(--color-text-muted)",
                        borderRight: "1px solid var(--wb-gutter)",
                        userSelect: "none",
                        flexShrink: 0,
                      }}
                    >
                      {r.leftNum ?? ""}
                    </span>
                    <span
                      style={{
                        padding: "0 8px",
                        whiteSpace: wordWrap ? "pre-wrap" : "pre",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        flex: 1,
                      }}
                    >
                      <WordDiffText text={r.leftText} segments={r.leftWords} kind="del" />
                    </span>
                  </div>
                  <div
                    style={{
                      display: "flex",
                      background: rightBg,
                      color: r.rightKind === "add" ? "var(--color-diff-add-text)" : "var(--color-text)",
                      minWidth: 0,
                    }}
                  >
                    <span
                      style={{
                        width: "46px",
                        padding: "0 6px",
                        textAlign: "right",
                        color: "var(--color-text-muted)",
                        borderRight: "1px solid var(--wb-gutter)",
                        userSelect: "none",
                        flexShrink: 0,
                      }}
                    >
                      {r.rightNum ?? ""}
                    </span>
                    <span
                      style={{
                        padding: "0 8px",
                        whiteSpace: wordWrap ? "pre-wrap" : "pre",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        flex: 1,
                      }}
                    >
                      <WordDiffText text={r.rightText} segments={r.rightWords} kind="add" />
                    </span>
                  </div>
                </div>
              );
            })
          )}
        </div>
        )}

        {/* Active line comparison footer */}
        {activeRow ? (
          <div
            className="wb-mono"
            style={{
              borderTop: "1px solid var(--wb-gutter)",
              background: "var(--wb-pane-header)",
              padding: "4px 10px",
              fontSize: "11.5px",
              display: "flex",
              flexDirection: "column",
              gap: "2px",
              flexShrink: 0,
            }}
          >
            <div style={{ background: "var(--color-diff-del-bg)", color: "var(--color-diff-del-text)", padding: "1px 6px", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
              <WordDiffText text={activeRow.leftText || " "} segments={activeRow.leftWords} kind="del" />
            </div>
            <div style={{ background: "var(--color-diff-add-bg)", color: "var(--color-diff-add-text)", padding: "1px 6px", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
              <WordDiffText text={activeRow.rightText || " "} segments={activeRow.rightWords} kind="add" />
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
