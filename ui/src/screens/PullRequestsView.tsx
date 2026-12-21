import { useEffect, useState } from "preact/hooks";
import { Check, ExternalLink, GitMerge, GitPullRequest, MessageSquare, RefreshCw } from "lucide-preact";
import { api } from "../api/client";
import {
  activeRepoId,
  activeScreen,
  diffLayout,
  diffWordWrap,
  pushToast,
  refsSummary,
  repositories,
  type PrVirtualDiffResponse,
  type PullRequestItem,
} from "../state/store";
import { DiffViewer } from "../components/DiffViewer";
import { Button, DiffStatPill, Input, Modal, StatusPill } from "../components/Primitives";

export function PullRequestsView() {
  const repoId = activeRepoId.value;
  const repo = repositories.value.find((r) => r.id === repoId);
  const [prs, setPrs] = useState<PullRequestItem[]>([]);
  const [selectedPr, setSelectedPr] = useState<PullRequestItem | null>(null);
  const [virtualDiff, setVirtualDiff] = useState<PrVirtualDiffResponse | null>(null);
  const [vDiffLoading, setVDiffLoading] = useState(false);
  const [commentText, setCommentText] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [head, setHead] = useState("");
  const [base, setBase] = useState(repo?.defaultBranch ?? "main");
  const [busy, setBusy] = useState(false);

  const load = (sync = false) => {
    if (!repoId) return;
    setBusy(true);
    api
      .listPrs(repoId, sync)
      .then((res) => {
        setPrs(res.pullRequests);
        if (sync) pushToast("success", `Synced ${res.pullRequests.length} pull requests`);
      })
      .catch((err) =>
        pushToast("error", err instanceof Error ? err.message : "Failed to load PRs")
      )
      .finally(() => setBusy(false));
  };

  useEffect(() => {
    load(false);
    setSelectedPr(null);
    setVirtualDiff(null);
  }, [repoId]);

  const loadVirtualDiff = (prNum: number, filePath?: string) => {
    if (!repoId) return;
    setVDiffLoading(true);
    api
      .getPrVirtualDiff(repoId, prNum, filePath)
      .then((res) => setVirtualDiff(res))
      .catch(() => setVirtualDiff(null))
      .finally(() => setVDiffLoading(false));
  };

  useEffect(() => {
    if (selectedPr) {
      loadVirtualDiff(selectedPr.providerPrNumber);
    } else {
      setVirtualDiff(null);
    }
  }, [selectedPr?.id]);

  if (!repoId || !repo) {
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
      const res = await api.createPr(repoId, { title, body, head, base });
      setPrs((prev) => [res.pullRequest, ...prev]);
      setSelectedPr(res.pullRequest);
      setCreateOpen(false);
      setTitle("");
      setBody("");
      pushToast("success", `Created PR #${res.pullRequest.providerPrNumber}`);
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : "Failed to create PR");
    } finally {
      setBusy(false);
    }
  };

  const handleReview = async (action: "comment" | "approve" | "merge") => {
    if (!selectedPr) return;
    setBusy(true);
    try {
      const res = await api.reviewPr(repoId, selectedPr.providerPrNumber, {
        action,
        body: commentText || undefined,
      });
      setCommentText("");
      pushToast("success", res.result);
      load(true);
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : "PR review action failed");
    } finally {
      setBusy(false);
    }
  };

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
          gap: "var(--space-2)",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "var(--space-2)" }}>
          <GitPullRequest size={15} />
          <h1 style={{ margin: 0, fontSize: "var(--text-md)" }}>Pull Requests (S13)</h1>
        </div>
        <div style={{ display: "flex", gap: "var(--space-2)" }}>
          <Button size="sm" variant="secondary" loading={busy} onClick={() => load(true)}>
            <RefreshCw size={12} />
            <span>Sync from Host</span>
          </Button>
          <Button
            size="sm"
            variant="primary"
            onClick={() => {
              const current = refsSummary.value?.localBranches.find((b) => b.isHead)?.name ?? "";
              setHead(current);
              setCreateOpen(true);
            }}
          >
            New Pull Request
          </Button>
        </div>
      </div>

      <div style={{ flex: 1, display: "flex", minHeight: 0, overflow: "hidden" }}>
        <div style={{ flex: 1, overflowY: "auto" }}>
          {prs.length === 0 ? (
            <div style={{ padding: "var(--space-6)", textAlign: "center", color: "var(--color-text-muted)" }}>
              No cached pull requests yet. Connect a GitHub/GitLab account in Preferences (S14) and click Sync from Host.
            </div>
          ) : (
            prs.map((pr) => (
              <div
                key={pr.id}
                onClick={() => setSelectedPr(pr)}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  padding: "var(--space-3) var(--space-4)",
                  borderBottom: "1px solid var(--color-border)",
                  cursor: "pointer",
                  background: selectedPr?.id === pr.id ? "var(--color-surface-selected)" : "transparent",
                }}
              >
                <div>
                  <div style={{ display: "flex", alignItems: "center", gap: "var(--space-2)" }}>
                    <StatusPill tone={pr.status === "open" ? "success" : pr.status === "merged" ? "accent" : "neutral"}>
                      {pr.status}
                    </StatusPill>
                    <strong>#{pr.providerPrNumber} {pr.title}</strong>
                  </div>
                  <div className="wb-mono" style={{ fontSize: "var(--text-xs)", color: "var(--color-text-muted)", marginTop: "2px" }}>
                    {pr.authorHandle} &middot; {pr.sourceBranch} &rarr; {pr.targetBranch}
                  </div>
                </div>
                <a
                  href={pr.htmlUrl}
                  target="_blank"
                  rel="noreferrer"
                  onClick={(e) => e.stopPropagation()}
                  style={{ color: "var(--color-accent)", display: "inline-flex", alignItems: "center", gap: "4px", fontSize: "var(--text-xs)" }}
                >
                  <span>Open</span>
                  <ExternalLink size={12} />
                </a>
              </div>
            ))
          )}
        </div>

        {selectedPr ? (
          <aside
            style={{
              width: "min(560px, 52vw)",
              borderLeft: "1px solid var(--color-border)",
              background: "var(--color-surface)",
              padding: "var(--space-4)",
              display: "flex",
              flexDirection: "column",
              gap: "var(--space-3)",
              overflowY: "auto",
            }}
          >
            <StatusPill tone="accent">PR #{selectedPr.providerPrNumber}</StatusPill>
            <h2 style={{ margin: 0, fontSize: "var(--text-md)" }}>{selectedPr.title}</h2>
            <div className="wb-mono" style={{ fontSize: "var(--text-xs)", color: "var(--color-text-muted)" }}>
              {selectedPr.sourceBranch} &rarr; {selectedPr.targetBranch}
            </div>

            {/* Virtual Merge Commit Diff Preview */}
            <div
              style={{
                border: "1px solid var(--color-border)",
                borderRadius: "var(--radius-sm)",
                background: "var(--color-bg)",
                display: "flex",
                flexDirection: "column",
                overflow: "hidden",
              }}
            >
              <div className="wb-pane-header">
                <span>Virtual Merge Commit Diff</span>
                {virtualDiff?.mergeBase ? (
                  <span className="wb-mono" style={{ fontSize: "10.5px", color: "var(--color-text-muted)" }}>
                    base {virtualDiff.mergeBase.slice(0, 7)}
                  </span>
                ) : null}
              </div>
              {vDiffLoading && !virtualDiff ? (
                <div style={{ padding: "8px", fontSize: "12px", color: "var(--color-text-muted)" }}>
                  Computing local merge-base diff...
                </div>
              ) : virtualDiff?.note ? (
                <div style={{ padding: "8px", fontSize: "12px", color: "var(--color-text-muted)" }}>
                  {virtualDiff.note}
                </div>
              ) : virtualDiff && virtualDiff.files.length > 0 ? (
                <>
                  <div style={{ maxHeight: "110px", overflowY: "auto", borderBottom: "1px solid var(--color-border)" }}>
                    {virtualDiff.files.map((f) => {
                      const active = virtualDiff.selectedPath === f.path;
                      return (
                        <button
                          key={f.path}
                          type="button"
                          className="wb-file-row"
                          onClick={() => loadVirtualDiff(selectedPr.providerPrNumber, f.path)}
                          style={{
                            width: "100%",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "space-between",
                            gap: "8px",
                            padding: "3px 8px",
                            border: "none",
                            background: active ? "var(--wb-row-selected)" : "transparent",
                            color: "var(--color-text)",
                            fontSize: "11.5px",
                            cursor: "pointer",
                            textAlign: "left",
                          }}
                        >
                          <span className="wb-mono" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                            [{f.status}] {f.path}
                          </span>
                          <DiffStatPill additions={f.additions} deletions={f.deletions} />
                        </button>
                      );
                    })}
                  </div>
                  <div style={{ maxHeight: "240px", overflowY: "auto" }}>
                    <DiffViewer
                      diff={virtualDiff.diff}
                      loading={vDiffLoading}
                      layout={diffLayout.value}
                      wordWrap={diffWordWrap.value}
                      emptyMessage="Select a changed file to inspect Virtual Merge Commit diff."
                    />
                  </div>
                </>
              ) : (
                <div style={{ padding: "8px", fontSize: "12px", color: "var(--color-text-muted)" }}>
                  No diff changes between {selectedPr.targetBranch} and {selectedPr.sourceBranch}.
                </div>
              )}
            </div>

            <textarea
              className="wb-input"
              rows={3}
              placeholder="Write a review comment..."
              value={commentText}
              onInput={(e) => setCommentText((e.target as HTMLTextAreaElement).value)}
            />
            <div style={{ display: "flex", gap: "var(--space-2)", flexWrap: "wrap" }}>
              <Button size="sm" variant="secondary" disabled={busy || !commentText.trim()} onClick={() => handleReview("comment")}>
                <MessageSquare size={12} />
                <span>Comment</span>
              </Button>
              <Button size="sm" variant="secondary" disabled={busy} onClick={() => handleReview("approve")}>
                <Check size={12} />
                <span>Approve</span>
              </Button>
              <Button size="sm" variant="primary" disabled={busy || selectedPr.status !== "open"} onClick={() => handleReview("merge")}>
                <GitMerge size={12} />
                <span>Merge</span>
              </Button>
            </div>
          </aside>
        ) : null}
      </div>

      {createOpen ? (
        <Modal title="Create Pull Request" onClose={() => setCreateOpen(false)}>
          <form onSubmit={handleCreate} style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)" }}>
            <Input label="Title" value={title} required onInput={(e) => setTitle((e.target as HTMLInputElement).value)} />
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "var(--space-3)" }}>
              <Input label="Head branch" value={head} required onInput={(e) => setHead((e.target as HTMLInputElement).value)} />
              <Input label="Base branch" value={base} required onInput={(e) => setBase((e.target as HTMLInputElement).value)} />
            </div>
            <textarea
              className="wb-input"
              rows={4}
              placeholder="Description..."
              value={body}
              onInput={(e) => setBody((e.target as HTMLTextAreaElement).value)}
            />
            <div style={{ display: "flex", justifyContent: "flex-end", gap: "var(--space-2)" }}>
              <Button variant="secondary" onClick={() => setCreateOpen(false)}>Cancel</Button>
              <Button type="submit" variant="primary" loading={busy}>Create PR</Button>
            </div>
          </form>
        </Modal>
      ) : null}
    </div>
  );
}
