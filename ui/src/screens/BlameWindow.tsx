import { useEffect, useState } from "preact/hooks";
import { History } from "lucide-preact";
import { api } from "../api/client";
import {
  activeRepoId,
  activeScreen,
  blameFilePath,
  pushToast,
  selectedFilePath,
  type BlameResponse,
} from "../state/store";
import { Button, Input, StatusPill } from "../components/Primitives";

export function BlameWindow() {
  const repoId = activeRepoId.value;
  const [pathInput, setPathInput] = useState(
    blameFilePath.value ?? selectedFilePath.value ?? ""
  );
  const [activePath, setActivePath] = useState(pathInput);
  const [blame, setBlame] = useState<BlameResponse | null>(null);
  const [offset, setOffset] = useState(0);
  const [selectedSha, setSelectedSha] = useState<string | null>(null);
  const [highlightMode, setHighlightMode] = useState<"age" | "author">("age");

  const loadSlice = (p: string, nextOffset: number) => {
    if (!repoId || !p.trim()) return;
    api
      .getBlame(repoId, p.trim(), nextOffset, 200)
      .then((res) => {
        setBlame(res);
        setOffset(nextOffset);
      })
      .catch((err) =>
        pushToast("error", err instanceof Error ? err.message : "Failed to run blame")
      );
  };

  useEffect(() => {
    if (activePath) loadSlice(activePath, 0);
  }, [repoId, activePath]);

  if (!repoId) {
    return (
      <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center" }}>
        <Button variant="primary" onClick={() => { activeScreen.value = "S02"; }}>
          Open a repository first
        </Button>
      </div>
    );
  }

  const selectedMeta = selectedSha ? blame?.commitsBySha[selectedSha] : null;

  return (
    <div style={{ flex: 1, display: "flex", flexDirection: "column", overflow: "hidden", width: "100%" }}>
      <div
        style={{
          padding: "var(--space-2) var(--space-4)",
          borderBottom: "1px solid var(--color-border)",
          background: "var(--color-surface)",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "var(--space-3)",
          flexWrap: "wrap",
        }}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setActivePath(pathInput);
          }}
          style={{ display: "flex", alignItems: "center", gap: "var(--space-2)", flex: 1, minWidth: "240px" }}
        >
          <History size={15} />
          <h1 style={{ margin: 0, fontSize: "var(--text-md)" }}>Blame</h1>
          <Input
            size="sm"
            placeholder="Enter repository-relative file path (e.g. src/main.rs)..."
            value={pathInput}
            onInput={(e) => setPathInput((e.target as HTMLInputElement).value)}
          />
          <Button size="sm" type="submit" variant="primary">
            Blame
          </Button>
        </form>

        <div style={{ display: "flex", alignItems: "center", gap: "var(--space-2)" }}>
          <Button
            size="sm"
            variant={highlightMode === "age" ? "primary" : "secondary"}
            onClick={() => setHighlightMode("age")}
          >
            By Age
          </Button>
          <Button
            size="sm"
            variant={highlightMode === "author" ? "primary" : "secondary"}
            onClick={() => setHighlightMode("author")}
          >
            By Author
          </Button>
          {blame && blame.totalLines > blame.lines.length ? (
            <>
              <Button size="sm" variant="secondary" disabled={offset === 0} onClick={() => loadSlice(activePath, Math.max(0, offset - 200))}>
                Prev 200
              </Button>
              <Button size="sm" variant="secondary" disabled={offset + blame.lines.length >= blame.totalLines} onClick={() => loadSlice(activePath, offset + 200)}>
                Next 200
              </Button>
            </>
          ) : null}
        </div>
      </div>

      <div style={{ flex: 1, display: "flex", minHeight: 0, overflow: "hidden" }}>
        <div style={{ flex: 1, overflow: "auto", background: "var(--color-bg)" }}>
          {!activePath ? (
            <div style={{ padding: "var(--space-6)", color: "var(--color-text-muted)", textAlign: "center" }}>
              Enter a file path above or click Blame from the Standard Window.
            </div>
          ) : blame?.stubReason ? (
            <div style={{ padding: "var(--space-5)", color: "var(--color-warning)" }}>
              Blame preview skipped ({blame.stubReason}) to preserve memory budget.
            </div>
          ) : (
            blame?.lines.map((line) => {
              const meta = blame.commitsBySha[line.sha];
              const isSelected = selectedSha === line.sha;
              const colorIdx =
                highlightMode === "author"
                  ? ((meta?.author.charCodeAt(0) ?? 0) % 6) + 1
                  : ((meta?.authorTime ?? 0) % 6) + 1;
              return (
                <div
                  key={line.lineNumber}
                  onClick={() => setSelectedSha(line.sha)}
                  className="wb-mono"
                  style={{
                    display: "flex",
                    alignItems: "center",
                    fontSize: "var(--text-xs)",
                    lineHeight: "var(--layout-diff-line-height)",
                    borderBottom: "1px solid var(--color-border)",
                    cursor: "pointer",
                    background: isSelected ? "var(--color-surface-selected)" : "transparent",
                  }}
                >
                  <span
                    style={{
                      width: "4px",
                      alignSelf: "stretch",
                      background: `var(--color-lane-${colorIdx})`,
                      flexShrink: 0,
                    }}
                  />
                  <span style={{ width: "62px", padding: "0 var(--space-2)", color: "var(--color-text-muted)", flexShrink: 0 }}>
                    {meta?.shortSha ?? line.sha.slice(0, 7)}
                  </span>
                  <span style={{ width: "120px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: "var(--color-text-muted)", flexShrink: 0 }}>
                    {meta?.author ?? ""}
                  </span>
                  <span style={{ width: "44px", textAlign: "right", paddingRight: "var(--space-2)", color: "var(--color-text-muted)", flexShrink: 0 }}>
                    {line.lineNumber}
                  </span>
                  <span style={{ whiteSpace: "pre", paddingLeft: "var(--space-2)" }}>{line.text}</span>
                </div>
              );
            })
          )}
        </div>

        {selectedMeta ? (
          <aside style={{ width: "300px", borderLeft: "1px solid var(--color-border)", background: "var(--color-surface)", padding: "var(--space-4)", flexShrink: 0 }}>
            <StatusPill tone="accent">{selectedMeta.shortSha}</StatusPill>
            <h2 style={{ margin: "var(--space-3) 0 var(--space-1)", fontSize: "var(--text-md)" }}>
              {selectedMeta.summary}
            </h2>
            <div style={{ fontSize: "var(--text-xs)", color: "var(--color-text-muted)" }}>
              {selectedMeta.author} &middot; {new Date(selectedMeta.authorTime * 1000).toLocaleString()}
            </div>
          </aside>
        ) : null}
      </div>
    </div>
  );
}
