import { useEffect, useState } from "preact/hooks";
import { Check, Undo2 } from "lucide-preact";
import { api } from "../api/client";
import { extendedPrefs, getLowLevelInt } from "../state/extendedPreferences";
import type { DiffHunk, DiffLine, DiffResponse, ImageCompareResponse } from "../state/store";
import { ImageCompareView, isImageFilePath } from "./ImageCompareView";
import { Button } from "./Primitives";

function buildSideBySideRows(
  lines: DiffLine[]
): Array<{ left: DiffLine | null; right: DiffLine | null }> {
  const rows: Array<{ left: DiffLine | null; right: DiffLine | null }> = [];
  let i = 0;
  while (i < lines.length) {
    const cur = lines[i];
    if (cur.kind === "context") {
      rows.push({ left: cur, right: cur });
      i++;
      continue;
    }
    const dels: DiffLine[] = [];
    const adds: DiffLine[] = [];
    while (i < lines.length && lines[i].kind === "del") {
      dels.push(lines[i]);
      i++;
    }
    while (i < lines.length && lines[i].kind === "add") {
      adds.push(lines[i]);
      i++;
    }
    const maxLen = Math.max(dels.length, adds.length);
    for (let k = 0; k < maxLen; k++) {
      rows.push({ left: dels[k] ?? null, right: adds[k] ?? null });
    }
  }
  return rows;
}

// The pane we scrolled ourselves; its scroll event must not bounce back.
let syncedPane: Element | null = null;

function syncSideScroll(e: { currentTarget: HTMLElement }) {
  const src = e.currentTarget;
  if (syncedPane === src) {
    syncedPane = null;
    return;
  }
  const other = src.nextElementSibling ?? src.previousElementSibling;
  if (!other) return;
  const before = other.scrollLeft;
  other.scrollLeft = src.scrollLeft;
  syncedPane = other.scrollLeft !== before ? other : null;
}

export function DiffViewer({
  diff,
  loading,
  layout,
  wordWrap,
  interactive = false,
  isIndexScope = false,
  busy = false,
  selectedLineKeys,
  onToggleLine,
  onStageHunk,
  onPageHunks,
  emptyMessage = "No line changes to display.",
  imageTarget,
}: {
  diff: DiffResponse | null;
  loading: boolean;
  layout: "unified" | "side_by_side";
  wordWrap: boolean;
  interactive?: boolean;
  isIndexScope?: boolean;
  busy?: boolean;
  selectedLineKeys?: Set<string>;
  onToggleLine?: (hunkIdx: number, lineIdx: number) => void;
  onStageHunk?: (hunk: DiffHunk, onlySelected: boolean) => void;
  onPageHunks?: (nextOffset: number) => void;
  emptyMessage?: string;
  imageTarget?: {
    repoId: string;
    path: string;
    sha?: string;
    scope?: "wt" | "index";
  };
}) {
  const [imageCompare, setImageCompare] = useState<ImageCompareResponse | null>(null);
  const [imageLoading, setImageLoading] = useState(false);

  const canLoadImage = Boolean(
    diff?.stubReason === "binary_file" &&
      imageTarget &&
      isImageFilePath(imageTarget.path)
  );

  useEffect(() => {
    if (!canLoadImage || !imageTarget) {
      setImageCompare(null);
      setImageLoading(false);
      return;
    }
    let active = true;
    setImageLoading(true);
    api
      .getImageCompare(
        imageTarget.repoId,
        imageTarget.path,
        imageTarget.sha,
        imageTarget.scope ?? "wt"
      )
      .then((res) => {
        if (active) setImageCompare(res);
      })
      .catch(() => {
        if (active) setImageCompare(null);
      })
      .finally(() => {
        if (active) setImageLoading(false);
      });
    return () => {
      active = false;
    };
  }, [canLoadImage, imageTarget?.repoId, imageTarget?.path, imageTarget?.sha, imageTarget?.scope]);

  if (loading && !diff) {
    return (
      <div style={{ padding: "var(--space-4)", color: "var(--color-text-muted)", fontSize: "var(--text-sm)" }}>
        Computing diff...
      </div>
    );
  }
  if (!diff) {
    return (
      <div style={{ padding: "var(--space-5)", color: "var(--color-text-muted)", textAlign: "center", fontSize: "var(--text-sm)" }}>
        {emptyMessage}
      </div>
    );
  }
  if (diff.stubReason) {
    if (canLoadImage && imageTarget) {
      if (imageLoading) {
        return (
          <div style={{ padding: "var(--space-4)", color: "var(--color-text-muted)", fontSize: "var(--text-sm)" }}>
            Loading image compare...
          </div>
        );
      }
      if (imageCompare?.isImage) {
        return (
          <ImageCompareView
            imageCompare={imageCompare}
            targetPath={imageTarget.path}
            maxHeight="320px"
            showLabels
          />
        );
      }
    }
    return (
      <div style={{ padding: "var(--space-4)", color: "var(--color-warning)", fontSize: "var(--text-sm)" }}>
        Diff preview skipped ({diff.stubReason}) to preserve low memory usage.
      </div>
    );
  }
  if (diff.hunks.length === 0) {
    return (
      <div style={{ padding: "var(--space-4)", color: "var(--color-text-muted)", fontSize: "var(--text-sm)" }}>
        {emptyMessage}
      </div>
    );
  }

  const ed = extendedPrefs.value.textEditors;
  const lineLimit = Math.min(ed.wordWrapLineLimit || 1000, getLowLevelInt("changes.wordWrap.lineCountLimit", 1000));
  const totalRenderedLines = diff.hunks.reduce((acc, h) => acc + h.lines.length, 0);
  const effectiveWrap = wordWrap && totalRenderedLines <= lineLimit;
  const showLineNumbers = ed.showLineNumbers;
  const renderLineText = (txt: string) =>
    ed.showWhitespace ? txt.replace(/\t/g, "→   ").replace(/ /g, "·") : txt;

  const wrapStyle = effectiveWrap
    ? { whiteSpace: "pre-wrap" as const, overflowWrap: "anywhere" as const }
    : { whiteSpace: "pre" as const };

  const renderSideCell = (line: DiffLine | null, side: "left" | "right") => (
    <div className={`wb-diff-line ${line && line.kind !== "context" ? line.kind : ""}`} style={{ minWidth: 0 }}>
      {showLineNumbers ? (
        <span
          style={{
            width: "42px",
            textAlign: "right",
            paddingRight: "8px",
            color: "var(--editor-gutter-fg, var(--color-text-muted))",
            flexShrink: 0,
            fontVariantNumeric: "tabular-nums",
            userSelect: "none",
          }}
        >
          {(side === "left" ? line?.oldLine : line?.newLine) ?? ""}
        </span>
      ) : null}
      <span style={{ flex: 1, minWidth: 0, ...wrapStyle }}>{renderLineText(line?.text ?? "")}</span>
    </div>
  );

  return (
    <div style={{ opacity: loading ? 0.65 : 1, transition: "opacity 100ms ease" }}>
      {diff.hunks.map((hunk, idx) => {
        const prevHunk = idx > 0 ? diff.hunks[idx - 1] : null;
        const hiddenGap = prevHunk
          ? hunk.newStart - (prevHunk.newStart + prevHunk.newLines)
          : hunk.newStart > 1
          ? hunk.newStart - 1
          : 0;
        const hasLineSel =
          interactive &&
          selectedLineKeys &&
          hunk.lines.some((_, li) => selectedLineKeys.has(`${hunk.index}:${li}`));

        const renderHunkActions = () =>
          interactive && onStageHunk ? (
            <div style={{ display: "flex", gap: "var(--space-1)" }}>
              {hasLineSel && layout === "unified" ? (
                <Button
                  size="sm"
                  variant="primary"
                  disabled={busy}
                  style={{ height: "20px", fontSize: "11px" }}
                  onClick={() => onStageHunk(hunk, true)}
                >
                  {isIndexScope ? "Unstage Selected Lines" : "Stage Selected Lines"}
                </Button>
              ) : null}
              <Button
                size="sm"
                variant={isIndexScope ? "secondary" : "primary"}
                disabled={busy}
                style={{ height: "20px", fontSize: "11px" }}
                onClick={() => onStageHunk(hunk, false)}
              >
                {isIndexScope ? <Undo2 size={11} /> : <Check size={11} />}
                <span>{isIndexScope ? "Unstage Hunk" : "Stage Hunk"}</span>
              </Button>
            </div>
          ) : null;

        return (
          <div key={hunk.index} data-hunk-idx={hunk.index}>
            {hiddenGap > 0 ? (
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  height: "19px",
                  background: "var(--wb-pane-header)",
                  borderTop: "1px dashed var(--wb-gutter)",
                  borderBottom: "1px dashed var(--wb-gutter)",
                  fontSize: "11px",
                  color: "var(--color-text-muted)",
                }}
              >
                {hiddenGap} unchanged line{hiddenGap === 1 ? "" : "s"} hidden ({hunk.header})
              </div>
            ) : (
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  padding: "2px var(--space-3)",
                  background: "var(--wb-pane-header)",
                  borderTop: idx > 0 ? "1px solid var(--wb-gutter)" : "none",
                  borderBottom: "1px solid var(--wb-gutter)",
                  fontSize: "11px",
                }}
              >
                <span className="wb-mono" style={{ color: "var(--color-text-muted)" }}>
                  {hunk.header}
                </span>
                {renderHunkActions()}
              </div>
            )}

            {interactive && onStageHunk && hiddenGap > 0 ? (
              <div
                style={{
                  display: "flex",
                  justifyContent: "flex-end",
                  gap: "var(--space-1)",
                  padding: "2px var(--space-3)",
                  background: "var(--color-bg)",
                  borderBottom: "1px solid var(--wb-gutter)",
                }}
              >
                {renderHunkActions()}
              </div>
            ) : null}

            {layout === "side_by_side" ? (
              effectiveWrap ? (
                <div style={{ overflowX: "hidden" }}>
                  {buildSideBySideRows(hunk.lines).map((row, ri) => (
                    <div
                      key={`${hunk.index}-sbs-${ri}`}
                      style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)" }}
                    >
                      <div style={{ borderRight: "1px solid var(--wb-gutter)", minWidth: 0, display: "grid" }}>
                        {renderSideCell(row.left, "left")}
                      </div>
                      <div style={{ minWidth: 0, display: "grid" }}>{renderSideCell(row.right, "right")}</div>
                    </div>
                  ))}
                </div>
              ) : (
                <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr)" }}>
                  {(["left", "right"] as const).map((side) => (
                    <div
                      key={side}
                      data-diff-side={side}
                      onScroll={syncSideScroll}
                      style={{
                        overflowX: "auto",
                        borderRight: side === "left" ? "1px solid var(--wb-gutter)" : undefined,
                      }}
                    >
                      <div style={{ width: "max-content", minWidth: "100%" }}>
                        {buildSideBySideRows(hunk.lines).map((row) => renderSideCell(row[side], side))}
                      </div>
                    </div>
                  ))}
                </div>
              )
            ) : (
              hunk.lines.map((line, li) => {
                const key = `${hunk.index}:${li}`;
                const isSel = Boolean(interactive && selectedLineKeys?.has(key));
                const lineInteractive = interactive && line.kind !== "context";
                return (
                  <div
                    key={key}
                    className={`wb-diff-line ${line.moved ? "moved" : line.kind} ${isSel ? "selected" : ""}`}
                    style={{ cursor: lineInteractive ? "pointer" : "default" }}
                    onClick={() => {
                      if (lineInteractive && onToggleLine) {
                        onToggleLine(hunk.index, li);
                      }
                    }}
                  >
                    {showLineNumbers ? (
                      <>
                        <span
                          style={{
                            width: "42px",
                            textAlign: "right",
                            paddingRight: "6px",
                            color: "var(--editor-gutter-fg, var(--color-text-muted))",
                            userSelect: "none",
                            flexShrink: 0,
                            fontVariantNumeric: "tabular-nums",
                          }}
                        >
                          {line.oldLine ?? ""}
                        </span>
                        <span
                          style={{
                            width: "42px",
                            textAlign: "right",
                            paddingRight: "6px",
                            color: "var(--editor-gutter-fg, var(--color-text-muted))",
                            userSelect: "none",
                            flexShrink: 0,
                            fontVariantNumeric: "tabular-nums",
                          }}
                        >
                          {line.newLine ?? ""}
                        </span>
                      </>
                    ) : null}
                    <span
                      style={{ width: "16px", userSelect: "none", flexShrink: 0 }}
                      title={line.movedFrom ? `Moved from ${line.movedFrom}` : undefined}
                    >
                      {line.moved ? "~" : line.kind === "add" ? "+" : line.kind === "del" ? "-" : " "}
                    </span>
                    <span style={{ flex: 1, minWidth: 0, ...wrapStyle }}>
                      {renderLineText(line.text)}
                      {line.moved && line.movedFrom ? (
                        <span
                          style={{
                            marginLeft: "8px",
                            fontSize: "10px",
                            color: "var(--color-text-muted)",
                            fontStyle: "italic",
                          }}
                        >
                          &larr; {line.movedFrom}
                        </span>
                      ) : null}
                    </span>
                  </div>
                );
              })
            )}
          </div>
        );
      })}

      {onPageHunks && diff.totalHunks > diff.hunks.length ? (
        <div style={{ padding: "var(--space-2)", display: "flex", justifyContent: "center", gap: "var(--space-3)", alignItems: "center" }}>
          <Button
            size="sm"
            variant="secondary"
            disabled={diff.hunkOffset === 0}
            onClick={() => onPageHunks(Math.max(0, diff.hunkOffset - 50))}
          >
            Previous 50 Hunks
          </Button>
          <span style={{ fontSize: "var(--text-xs)", color: "var(--color-text-muted)" }}>
            Hunks {diff.hunkOffset + 1}–{diff.hunkOffset + diff.hunks.length} of {diff.totalHunks}
          </span>
          <Button
            size="sm"
            variant="secondary"
            disabled={diff.hunkOffset + diff.hunks.length >= diff.totalHunks}
            onClick={() => onPageHunks(diff.hunkOffset + 50)}
          >
            Next 50 Hunks
          </Button>
        </div>
      ) : null}
    </div>
  );
}
