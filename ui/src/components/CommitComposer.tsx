import { useState } from "preact/hooks";
import type { RefObject } from "preact";
import { GitCommitHorizontal, Sparkles } from "lucide-preact";
import { api, repoRead } from "../api/client";
import { extendedPrefs, getLowLevelBool, getLowLevelInt } from "../state/extendedPreferences";
import {
  appendCommandOutput,
  diffData,
  pushToast,
  recordCommitMessage,
  repoStatus,
  selectedFilePath,
} from "../state/store";
import { refreshRepoSnapshot, runSyncOp } from "../utils/dailyActions";
import { Button } from "./Primitives";

export function CommitComposer({
  repoId,
  stagedCount,
  commitMsg,
  setCommitMsg,
  amend,
  setAmend,
  signOff,
  setSignOff,
  textareaRef,
  onCommitted,
}: {
  repoId: string;
  stagedCount: number;
  commitMsg: string;
  setCommitMsg: (msg: string) => void;
  amend: boolean;
  setAmend: (v: boolean) => void;
  signOff: boolean;
  setSignOff: (v: boolean) => void;
  textareaRef?: RefObject<HTMLTextAreaElement>;
  onCommitted?: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);

  const ext = extendedPrefs.value;
  const showGuides = ext.commands.showLineLengthGuides;
  const limit1 = getLowLevelInt("commit.lineLengthGuide.limit1", 50);
  const limit3 = getLowLevelInt("commit.lineLengthGuide.limit3", 72);
  const allowEmpty = getLowLevelBool("commit.allowToCreateEmpty");
  const files = repoStatus.value?.files ?? [];
  const hasDirtyFiles = files.length > 0;
  const canAutoStageNothingStaged =
    stagedCount === 0 &&
    !amend &&
    hasDirtyFiles &&
    ext.logAndWorkingTree.unstageCommitMode !== "ask";

  const lines = commitMsg.split("\n");
  const subjectLen = lines[0]?.length ?? 0;
  const maxBodyLen = lines.slice(2).reduce((m, l) => Math.max(m, l.length), 0);

  const processMessage = (raw: string): string | null => {
    let msg = ext.commands.trimCommitWhitespace ? raw.trim() : raw;
    const hasComments = msg.split("\n").some((l) => l.trimStart().startsWith("#"));
    if (hasComments) {
      if (ext.commands.commentsInMessage === "strip") {
        msg = msg
          .split("\n")
          .filter((l) => !l.trimStart().startsWith("#"))
          .join("\n")
          .trim();
      } else if (ext.commands.commentsInMessage === "ask") {
        if (window.confirm("Strip comment lines starting with '#' from commit message?")) {
          msg = msg
            .split("\n")
            .filter((l) => !l.trimStart().startsWith("#"))
            .join("\n")
            .trim();
        }
      }
    }
    return msg || null;
  };

  const handleCommit = async (e?: Event, alsoPush = false) => {
    e?.preventDefault();
    const processed = processMessage(commitMsg);
    if (!processed) return;
    setBusy(true);
    try {
      let effectiveStaged = stagedCount;
      const mode = ext.logAndWorkingTree.unstageCommitMode;
      if (!amend && mode !== "ask") {
        // The shown status can be out of date, so ask git before staging everything.
        const current = (await repoRead(repoId, () => api.getStatus(repoId))).files;
        effectiveStaged = current.filter((f) => f.staged).length;
        if (effectiveStaged > 0 || current.length === 0) {
          // Commit exactly what is staged.
        } else if (mode === "commit_all_including_untracked") {
          const stRes = await api.stageAction(repoId, { path: "", action: "stage_all" });
          repoStatus.value = stRes.status;
          effectiveStaged = stRes.status.files.filter((f) => f.staged).length;
        } else if (mode === "commit_all_except_untracked") {
          const tracked = current.filter((f) => f.worktreeStatus !== "?");
          for (const f of tracked) {
            await api.stageAction(repoId, { path: f.path, action: "stage" });
          }
          const refreshed = await repoRead(repoId, () => api.getStatus(repoId));
          repoStatus.value = refreshed;
          effectiveStaged = refreshed.files.filter((f) => f.staged).length;
        }
      }

      const res = await api.commit(repoId, { message: processed, amend, signOff });
      recordCommitMessage(processed);
      repoStatus.value = res.status;
      setCommitMsg("");
      setAmend(false);
      diffData.value = null;
      selectedFilePath.value = null;
      appendCommandOutput(
        alsoPush ? "git commit && push" : "git commit",
        `SHA ${res.commitSha.slice(0, 7)} (${effectiveStaged} staged)`,
        true
      );
      pushToast("success", `Committed ${res.commitSha.slice(0, 7)}`);
      await refreshRepoSnapshot(repoId);
      onCommitted?.();
      if (alsoPush) {
        await runSyncOp(repoId, "push");
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Commit failed";
      appendCommandOutput("git commit", msg, false);
      pushToast("error", msg);
    } finally {
      setBusy(false);
    }
  };

  const handleGenerateAi = async () => {
    setAiBusy(true);
    try {
      const provider = ext.ai.activeProvider;
      const cliPath = provider === "codex" ? ext.ai.codex.path : ext.ai.claude.path;
      const res = await api.generateAiCommitMessage(repoId, {
        provider,
        cliPath: cliPath || undefined,
      });
      if (res.message?.trim()) {
        setCommitMsg(res.message.trim());
        pushToast("success", `Generated commit message via ${provider}`);
      }
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : "AI commit message failed");
    } finally {
      setAiBusy(false);
    }
  };

  const commitDisabled =
    !commitMsg.trim() || (!amend && stagedCount === 0 && !allowEmpty && !canAutoStageNothingStaged);

  return (
    <form
      onSubmit={(e) => handleCommit(e, false)}
      style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column", background: "var(--color-bg)" }}
    >
      <div style={{ flex: 1, minHeight: 0, position: "relative", display: "flex", flexDirection: "column" }}>
        {showGuides ? (
          <div
            aria-hidden="true"
            style={{
              position: "absolute",
              top: 0,
              bottom: 0,
              left: `calc(var(--space-3) + ${limit1}ch)`,
              borderLeft: "1px dashed color-mix(in srgb, var(--color-border) 80%, transparent)",
              pointerEvents: "none",
              zIndex: 1,
            }}
          />
        ) : null}
        {showGuides ? (
          <div
            aria-hidden="true"
            style={{
              position: "absolute",
              top: 0,
              bottom: 0,
              left: `calc(var(--space-3) + ${limit3}ch)`,
              borderLeft: "1px dashed color-mix(in srgb, var(--color-warning) 55%, transparent)",
              pointerEvents: "none",
              zIndex: 1,
            }}
          />
        ) : null}
        <textarea
          ref={textareaRef}
          aria-label="Commit summary"
          spellcheck={ext.spellChecker.dictionaries.length > 0}
          placeholder="Commit summary (Ctrl+Enter to commit staged changes)..."
          value={commitMsg}
          onInput={(e) => setCommitMsg((e.target as HTMLTextAreaElement).value)}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
              e.preventDefault();
              void handleCommit();
            }
          }}
          style={{
            flex: 1,
            width: "100%",
            border: "none",
            outline: "none",
            resize: "none",
            padding: "var(--space-3)",
            background: "transparent",
            color: "var(--color-text)",
            fontFamily: showGuides ? "var(--editor-font-family, var(--font-mono))" : "inherit",
            fontSize: showGuides ? "12px" : "12.5px",
            lineHeight: 1.5,
            position: "relative",
            zIndex: 2,
          }}
        />
      </div>

      {showGuides ? (
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            padding: "2px var(--space-3)",
            fontSize: "10.5px",
            color: subjectLen > limit1 || maxBodyLen > limit3 ? "var(--color-warning)" : "var(--color-text-muted)",
            borderTop: "1px solid var(--wb-gutter)",
            background: "var(--color-surface)",
          }}
        >
          <span>
            Subject: {subjectLen}/{limit1}
          </span>
          <span>
            Body max: {maxBodyLen}/{limit3}
          </span>
        </div>
      ) : null}

      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "6px",
          padding: "6px var(--space-3)",
          borderTop: "1px solid var(--wb-gutter)",
          background: "var(--wb-pane-header)",
          flexWrap: "wrap",
        }}
      >
        <div style={{ display: "flex", gap: "10px", fontSize: "11.5px", alignItems: "center" }}>
          <label style={{ display: "flex", alignItems: "center", gap: "4px" }}>
            <input type="checkbox" checked={amend} onChange={(e) => setAmend((e.target as HTMLInputElement).checked)} />
            <span>Amend</span>
          </label>
          <label style={{ display: "flex", alignItems: "center", gap: "4px" }}>
            <input type="checkbox" checked={signOff} onChange={(e) => setSignOff((e.target as HTMLInputElement).checked)} />
            <span>Sign-off</span>
          </label>
          {ext.ai.enabled ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={aiBusy}
              style={{ height: "20px", padding: "0 6px", fontSize: "11px" }}
              onClick={handleGenerateAi}
              title={`Generate commit message with ${ext.ai.activeProvider}`}
            >
              <Sparkles size={11} />
              <span>{aiBusy ? "AI..." : "AI Message"}</span>
            </Button>
          ) : null}
        </div>

        <div style={{ display: "flex", gap: "4px" }}>
          <Button
            type="submit"
            size="sm"
            variant="primary"
            loading={busy}
            disabled={commitDisabled}
          >
            <GitCommitHorizontal size={12} />
            <span>{amend ? "Amend Commit" : "Commit"}</span>
          </Button>
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={busy || commitDisabled}
            onClick={() => handleCommit(undefined, true)}
          >
            Commit &amp; Push
          </Button>
        </div>
      </div>
    </form>
  );
}
