import { useEffect, useState } from "preact/hooks";
import { api } from "../api/client";
import {
  actionDialogState,
  activeRepoId,
  appendCommandOutput,
  APP_NAME_WITH_VERSION,
  CommitDetails,
  fileCompareTarget,
  pushToast,
  ReflogEntry,
  refsSummary,
  repoGroups,
  repositories,
  repoStashes,
  repoStatus,
} from "../state/store";
import { formatHumanTime } from "../utils/format";
import { refreshRepoSnapshot, runSyncOp } from "../utils/dailyActions";
import { runBranchAction, runFileAction } from "./MenuSystem";
import { Button, Input, Modal } from "./Primitives";

export function MenuActionDialogs() {
  const dlg = actionDialogState.value;
  const repoId = (dlg && dlg.kind === "repo_settings" ? dlg.repoId : activeRepoId.value) || "";
  const [busy, setBusy] = useState(false);
  const [cfgLoading, setCfgLoading] = useState(false);

  // Shared modal fields reset whenever dlg changes
  const [textA, setTextA] = useState("");
  const [textB, setTextB] = useState("");
  const [flagA, setFlagA] = useState(false);
  const [resetMode, setResetMode] = useState<"soft" | "mixed" | "hard">("mixed");
  const [gitCfg, setGitCfg] = useState({
    userName: "",
    userEmail: "",
    remoteUrl: "",
    coreAutocrlf: "false",
    fetchPrune: true,
  });
  const [cmpDetails, setCmpDetails] = useState<CommitDetails | null>(null);
  const [reflogEntries, setReflogEntries] = useState<ReflogEntry[]>([]);
  const [reflogLoading, setReflogLoading] = useState(false);

  useEffect(() => {
    if (!dlg) return;
    setBusy(false);
    if (dlg.kind === "reset") {
      setResetMode(dlg.advanced ? "hard" : "mixed");
    } else if (dlg.kind === "set_upstream") {
      const defRemote = refsSummary.value?.remotes?.[0] || "origin";
      setTextA(`${defRemote}/${dlg.branchName}`);
    } else if (dlg.kind === "rename_remote") {
      setTextA(dlg.remoteName);
    } else if (dlg.kind === "rename_stash") {
      setTextA(dlg.currentMessage);
    } else if (dlg.kind === "ignore_file") {
      setTextA(dlg.relPath);
    } else if (dlg.kind === "rename_file") {
      setTextA(dlg.relPath);
    } else if (dlg.kind === "add_group") {
      setTextA("");
    } else if (dlg.kind === "add_branch" || dlg.kind === "add_tag") {
      setTextA("");
    } else if (dlg.kind === "git_flow") {
      setTextA("");
      setFlagA(false);
    } else if (dlg.kind === "edit_message") {
      setTextA(dlg.currentMessage);
    } else if (dlg.kind === "push_to") {
      setTextA(refsSummary.value?.remotes?.[0] || "origin");
      setTextB(dlg.branchName || repoStatus.value?.branch || "");
      setFlagA(false);
    } else if (dlg.kind === "repo_settings" && dlg.repoId) {
      setCfgLoading(true);
      api
        .getRepoGitConfig(dlg.repoId)
        .then((res) => setGitCfg(res.config))
        .catch(() => {})
        .finally(() => setCfgLoading(false));
    } else if (dlg.kind === "commit_compare" && repoId) {
      setCmpDetails(null);
      api
        .getCommitDetails(repoId, dlg.rightRef)
        .then((d) => setCmpDetails(d))
        .catch(() => {});
    } else if (dlg.kind === "reflog" && repoId) {
      setReflogLoading(true);
      api
        .getReflog(repoId)
        .then((r) => setReflogEntries(r.entries))
        .catch(() => setReflogEntries([]))
        .finally(() => setReflogLoading(false));
    }
  }, [dlg, repoId]);

  if (!dlg) return null;
  const close = () => {
    actionDialogState.value = null;
  };

  if (dlg.kind === "confirm") {
    return (
      <Modal title={dlg.title} onClose={close}>
        <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
          <p style={{ margin: 0, fontSize: "13px", overflowWrap: "anywhere" }}>{dlg.message}</p>
          <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px" }}>
            <Button variant="secondary" onClick={close}>
              Cancel
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                close();
                void dlg.onConfirm();
              }}
            >
              {dlg.confirmLabel}
            </Button>
          </div>
        </div>
      </Modal>
    );
  }

  if (dlg.kind === "reset") {
    return (
      <Modal title={dlg.advanced ? "Reset Advanced..." : "Reset Branch"} onClose={close}>
        <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
          <p style={{ margin: 0, fontSize: "13px" }}>
            Reset current branch HEAD to <strong>{dlg.label}</strong>:
          </p>
          <label style={{ display: "flex", gap: "8px", alignItems: "center", fontSize: "13px" }}>
            <input
              type="radio"
              name="resetMode"
              checked={resetMode === "soft"}
              onChange={() => setResetMode("soft")}
            />
            Soft (keep changes staged in Index)
          </label>
          <label style={{ display: "flex", gap: "8px", alignItems: "center", fontSize: "13px" }}>
            <input
              type="radio"
              name="resetMode"
              checked={resetMode === "mixed"}
              onChange={() => setResetMode("mixed")}
            />
            Mixed (keep changes in Working Tree)
          </label>
          <label style={{ display: "flex", gap: "8px", alignItems: "center", fontSize: "13px" }}>
            <input
              type="radio"
              name="resetMode"
              checked={resetMode === "hard"}
              onChange={() => setResetMode("hard")}
            />
            Hard (discard all uncommitted changes)
          </label>
          <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px", marginTop: "8px" }}>
            <Button variant="secondary" onClick={close}>
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={busy}
              onClick={async () => {
                if (!repoId) return;
                setBusy(true);
                const ok = await runBranchAction(repoId, {
                  action: "reset",
                  name: dlg.targetSha,
                  newName: resetMode,
                });
                setBusy(false);
                if (ok) close();
              }}
            >
              Reset ({resetMode})
            </Button>
          </div>
        </div>
      </Modal>
    );
  }

  if (dlg.kind === "set_upstream") {
    const remoteBranches = refsSummary.value?.remoteBranches ?? [];
    return (
      <Modal title={`Set Tracked Branch for ${dlg.branchName}`} onClose={close}>
        <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
          <Input
            label="Upstream Remote Branch (e.g. origin/main)"
            value={textA}
            onInput={(e) => setTextA((e.target as HTMLInputElement).value)}
          />
          {remoteBranches.length > 0 ? (
            <label style={{ display: "flex", flexDirection: "column", gap: "4px", fontSize: "12px" }}>
              Or pick existing remote ref:
              <select
                className="wb-input"
                value={textA}
                onChange={(e) => setTextA((e.target as HTMLSelectElement).value)}
              >
                {remoteBranches.map((rb) => (
                  <option key={rb} value={rb}>
                    {rb}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px" }}>
            <Button variant="secondary" onClick={close}>
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={busy}
              onClick={async () => {
                if (!repoId || !textA.trim()) return;
                setBusy(true);
                const ok = await runBranchAction(repoId, {
                  action: "set_upstream",
                  name: dlg.branchName,
                  newName: textA.trim(),
                });
                setBusy(false);
                if (ok) close();
              }}
            >
              Set Tracked Branch
            </Button>
          </div>
        </div>
      </Modal>
    );
  }

  if (dlg.kind === "rename_remote") {
    return (
      <Modal title={`Rename Remote "${dlg.remoteName}"`} onClose={close}>
        <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
          <Input
            label="New Remote Name"
            value={textA}
            onInput={(e) => setTextA((e.target as HTMLInputElement).value)}
          />
          <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px" }}>
            <Button variant="secondary" onClick={close}>
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={busy}
              onClick={async () => {
                if (!repoId || !textA.trim()) return;
                setBusy(true);
                const ok = await runBranchAction(repoId, {
                  action: "rename_remote",
                  name: dlg.remoteName,
                  newName: textA.trim(),
                });
                setBusy(false);
                if (ok) close();
              }}
            >
              Rename Remote
            </Button>
          </div>
        </div>
      </Modal>
    );
  }

  if (dlg.kind === "rename_stash") {
    return (
      <Modal title={`Rename stash@{${dlg.stashIndex}}`} onClose={close}>
        <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
          <Input
            label="New Stash Description"
            value={textA}
            onInput={(e) => setTextA((e.target as HTMLInputElement).value)}
          />
          <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px" }}>
            <Button variant="secondary" onClick={close}>
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={busy}
              onClick={async () => {
                if (!repoId || !textA.trim()) return;
                setBusy(true);
                try {
                  const res = await api.applyStash(
                    repoId,
                    dlg.stashIndex,
                    "rename",
                    false,
                    textA.trim()
                  );
                  repoStatus.value = res.status;
                  repoStashes.value = res.stashes;
                  appendCommandOutput("git stash rename", textA.trim(), true);
                  pushToast("success", "Renamed stash entry");
                  close();
                } catch (err) {
                  pushToast("error", err instanceof Error ? err.message : "Rename stash failed");
                } finally {
                  setBusy(false);
                }
              }}
            >
              Rename Stash
            </Button>
          </div>
        </div>
      </Modal>
    );
  }

  if (dlg.kind === "ignore_file") {
    const ext = dlg.relPath.includes(".") ? `*.${dlg.relPath.split(".").pop()}` : "";
    const folder = dlg.relPath.includes("/") ? `${dlg.relPath.split("/").slice(0, -1).join("/")}/` : "";
    return (
      <Modal title="Add to .gitignore" onClose={close}>
        <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
          <Input
            label="Ignore Pattern"
            value={textA}
            onInput={(e) => setTextA((e.target as HTMLInputElement).value)}
          />
          <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
            <Button size="sm" variant="secondary" onClick={() => setTextA(dlg.relPath)}>
              Exact file
            </Button>
            {ext ? (
              <Button size="sm" variant="secondary" onClick={() => setTextA(ext)}>
                All {ext}
              </Button>
            ) : null}
            {folder ? (
              <Button size="sm" variant="secondary" onClick={() => setTextA(folder)}>
                Folder {folder}
              </Button>
            ) : null}
          </div>
          <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px" }}>
            <Button variant="secondary" onClick={close}>
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={busy}
              onClick={async () => {
                if (!repoId || !textA.trim()) return;
                setBusy(true);
                const ok = await runFileAction(repoId, {
                  action: "ignore",
                  path: dlg.relPath,
                  target: textA.trim(),
                });
                setBusy(false);
                if (ok) close();
              }}
            >
              Add Ignore Rule
            </Button>
          </div>
        </div>
      </Modal>
    );
  }

  if (dlg.kind === "rename_file") {
    return (
      <Modal title="Move or Rename File" onClose={close}>
        <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
          <Input
            label="New Relative Path"
            value={textA}
            onInput={(e) => setTextA((e.target as HTMLInputElement).value)}
          />
          <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px" }}>
            <Button variant="secondary" onClick={close}>
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={busy}
              onClick={async () => {
                if (!repoId || !textA.trim() || textA.trim() === dlg.relPath) return;
                setBusy(true);
                const ok = await runFileAction(repoId, {
                  action: "rename",
                  path: dlg.relPath,
                  target: textA.trim(),
                });
                setBusy(false);
                if (ok) close();
              }}
            >
              Move / Rename
            </Button>
          </div>
        </div>
      </Modal>
    );
  }

  if (dlg.kind === "add_group") {
    return (
      <Modal title="Add Repository Group" onClose={close}>
        <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
          <Input
            label="Group Name"
            placeholder="Workspaces"
            value={textA}
            onInput={(e) => setTextA((e.target as HTMLInputElement).value)}
          />
          <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px" }}>
            <Button variant="secondary" onClick={close}>
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={busy}
              onClick={async () => {
                if (!textA.trim()) return;
                setBusy(true);
                try {
                  await api.createGroup(textA.trim());
                  const list = await api.listRepos();
                  repoGroups.value = list.groups;
                  repositories.value = list.repositories;
                  pushToast("success", `Created group "${textA.trim()}"`);
                  close();
                } catch (err) {
                  pushToast("error", err instanceof Error ? err.message : "Failed to create group");
                } finally {
                  setBusy(false);
                }
              }}
            >
              Create Group
            </Button>
          </div>
        </div>
      </Modal>
    );
  }

  if (dlg.kind === "add_branch") {
    return (
      <Modal title="Add Branch" onClose={close}>
        <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
          <Input
            label={`Branch Name${dlg.startPoint ? ` (from ${dlg.startPoint.slice(0, 7)})` : ""}`}
            placeholder="feature/my-branch"
            value={textA}
            onInput={(e) => setTextA((e.target as HTMLInputElement).value)}
          />
          <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px" }}>
            <Button variant="secondary" onClick={close}>
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={busy}
              onClick={async () => {
                if (!repoId || !textA.trim()) return;
                setBusy(true);
                const ok = await runBranchAction(repoId, {
                  action: "create",
                  name: textA.trim(),
                  startPoint: dlg.startPoint,
                });
                setBusy(false);
                if (ok) close();
              }}
            >
              Create & Check Out
            </Button>
          </div>
        </div>
      </Modal>
    );
  }

  if (dlg.kind === "add_tag") {
    return (
      <Modal title="Add Tag" onClose={close}>
        <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
          <Input
            label={`Tag Name${dlg.startPoint ? ` (at ${dlg.startPoint.slice(0, 7)})` : " (at HEAD)"}`}
            placeholder="v1.0.0"
            value={textA}
            onInput={(e) => setTextA((e.target as HTMLInputElement).value)}
          />
          <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px" }}>
            <Button variant="secondary" onClick={close}>
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={busy}
              onClick={async () => {
                if (!repoId || !textA.trim()) return;
                setBusy(true);
                const ok = await runBranchAction(repoId, {
                  action: "create_tag",
                  name: textA.trim(),
                  startPoint: dlg.startPoint,
                });
                setBusy(false);
                if (ok) close();
              }}
            >
              Create Tag
            </Button>
          </div>
        </div>
      </Modal>
    );
  }

  if (dlg.kind === "git_flow") {
    const title =
      dlg.mode === "feature"
        ? "Git-Flow Feature"
        : dlg.mode === "release"
          ? "Git-Flow Start Release"
          : "Git-Flow Start Hotfix";
    return (
      <Modal title={title} onClose={close}>
        <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
          <Input
            label="Branch Suffix Name"
            placeholder={dlg.mode === "feature" ? "login-flow" : "1.2.0"}
            value={textA}
            onInput={(e) => setTextA((e.target as HTMLInputElement).value)}
          />
          {dlg.mode === "feature" ? (
            <label style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "13px" }}>
              <input
                type="checkbox"
                checked={flagA}
                onChange={(e) => setFlagA((e.target as HTMLInputElement).checked)}
              />
              Finish existing feature branch instead of starting
            </label>
          ) : null}
          <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px" }}>
            <Button variant="secondary" onClick={close}>
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={busy}
              onClick={async () => {
                if (!repoId || !textA.trim()) return;
                setBusy(true);
                const action =
                  dlg.mode === "feature"
                    ? flagA
                      ? "flow_feature_finish"
                      : "flow_feature_start"
                    : dlg.mode === "release"
                      ? "flow_release_start"
                      : "flow_hotfix_start";
                const ok = await runBranchAction(repoId, { action, name: textA.trim() });
                setBusy(false);
                if (ok) close();
              }}
            >
              Execute
            </Button>
          </div>
        </div>
      </Modal>
    );
  }

  if (dlg.kind === "edit_message") {
    return (
      <Modal title="Edit HEAD Commit Message" onClose={close}>
        <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
          <label style={{ fontSize: "12px", fontWeight: 500 }}>Commit Message</label>
          <textarea
            className="wb-textarea"
            rows={4}
            value={textA}
            onInput={(e) => setTextA((e.target as HTMLTextAreaElement).value)}
          />
          <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px" }}>
            <Button variant="secondary" onClick={close}>
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={busy}
              onClick={async () => {
                if (!repoId || !textA.trim()) return;
                setBusy(true);
                const ok = await runBranchAction(repoId, {
                  action: "edit_message",
                  name: "HEAD",
                  newName: textA.trim(),
                });
                setBusy(false);
                if (ok) close();
              }}
            >
              Amend Message
            </Button>
          </div>
        </div>
      </Modal>
    );
  }

  if (dlg.kind === "push_to") {
    const remotes = refsSummary.value?.remotes ?? ["origin"];
    return (
      <Modal title="Push To..." onClose={close}>
        <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
          <label style={{ display: "flex", flexDirection: "column", gap: "4px", fontSize: "12px" }}>
            Remote
            <select
              className="wb-input"
              value={textA}
              onChange={(e) => setTextA((e.target as HTMLSelectElement).value)}
            >
              {(remotes.length ? remotes : ["origin"]).map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </label>
          <Input
            label="Branch Name"
            value={textB}
            onInput={(e) => setTextB((e.target as HTMLInputElement).value)}
          />
          <label style={{ display: "flex", gap: "8px", alignItems: "center", fontSize: "13px" }}>
            <input
              type="checkbox"
              checked={flagA}
              onChange={(e) => setFlagA((e.target as HTMLInputElement).checked)}
            />
            Force with lease (--force-with-lease)
          </label>
          <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px" }}>
            <Button variant="secondary" onClick={close}>
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={busy}
              onClick={async () => {
                if (!repoId) return;
                setBusy(true);
                const source = dlg.branchName || repoStatus.value?.branch;
                const target = textB.trim();
                const ok = await runSyncOp(repoId, "push", {
                  remote: textA.trim() || "origin",
                  branch: source && target ? `${source}:${target}` : undefined,
                  forceWithLease: flagA,
                });
                setBusy(false);
                if (ok) close();
              }}
            >
              Push
            </Button>
          </div>
        </div>
      </Modal>
    );
  }

  if (dlg.kind === "repo_settings") {
    return (
      <Modal title="Repository Settings (.git/config)" onClose={close}>
        <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
          {cfgLoading ? (
            <div style={{ color: "var(--color-text-muted)", fontSize: "13px" }}>
              Loading configuration...
            </div>
          ) : (
            <>
              <Input
                label="user.name"
                value={gitCfg.userName}
                onInput={(e) => setGitCfg({ ...gitCfg, userName: (e.target as HTMLInputElement).value })}
              />
              <Input
                label="user.email"
                value={gitCfg.userEmail}
                onInput={(e) => setGitCfg({ ...gitCfg, userEmail: (e.target as HTMLInputElement).value })}
              />
              <Input
                label="remote.origin.url"
                value={gitCfg.remoteUrl}
                onInput={(e) => setGitCfg({ ...gitCfg, remoteUrl: (e.target as HTMLInputElement).value })}
              />
              <label style={{ display: "flex", flexDirection: "column", gap: "4px", fontSize: "12px" }}>
                core.autocrlf
                <select
                  className="wb-input"
                  value={gitCfg.coreAutocrlf}
                  onChange={(e) =>
                    setGitCfg({ ...gitCfg, coreAutocrlf: (e.target as HTMLSelectElement).value })
                  }
                >
                  <option value="false">false</option>
                  <option value="true">true</option>
                  <option value="input">input</option>
                </select>
              </label>
              <label style={{ display: "flex", gap: "8px", alignItems: "center", fontSize: "13px" }}>
                <input
                  type="checkbox"
                  checked={gitCfg.fetchPrune}
                  onChange={(e) =>
                    setGitCfg({ ...gitCfg, fetchPrune: (e.target as HTMLInputElement).checked })
                  }
                />
                fetch.prune (prune stale remote tracking refs on fetch)
              </label>
            </>
          )}
          <div style={{ display: "flex", justifyContent: "flex-end", gap: "8px" }}>
            <Button variant="secondary" onClick={close}>
              Cancel
            </Button>
            <Button
              variant="primary"
              loading={busy}
              disabled={cfgLoading}
              onClick={async () => {
                setBusy(true);
                try {
                  await api.updateRepoGitConfig(dlg.repoId, gitCfg);
                  if (dlg.repoId === activeRepoId.value) void refreshRepoSnapshot(dlg.repoId).catch(() => {});
                  pushToast("success", "Saved repository git settings");
                  close();
                } catch (err) {
                  pushToast("error", err instanceof Error ? err.message : "Failed to save settings");
                } finally {
                  setBusy(false);
                }
              }}
            >
              Save Config
            </Button>
          </div>
        </div>
      </Modal>
    );
  }

  if (dlg.kind === "commit_compare") {
    return (
      <Modal title={`Compare ${dlg.leftRef.slice(0, 12)} ↔ ${dlg.rightRef.slice(0, 12)}`} onClose={close}>
        <div style={{ display: "flex", flexDirection: "column", gap: "8px", maxHeight: "360px", overflowY: "auto" }}>
          {!cmpDetails ? (
            <div style={{ color: "var(--color-text-muted)", fontSize: "13px" }}>Loading files...</div>
          ) : cmpDetails.files.length === 0 ? (
            <div style={{ color: "var(--color-text-muted)", fontSize: "13px" }}>No changed files found.</div>
          ) : (
            cmpDetails.files.map((f) => (
              <button
                key={f.path}
                type="button"
                className="wb-tree-row"
                style={{ width: "100%", justifyContent: "space-between" }}
                onClick={() => {
                  close();
                  fileCompareTarget.value = { path: f.path, sha: dlg.rightRef, scope: "wt" };
                }}
              >
                <span style={{ fontFamily: "var(--font-mono)", fontSize: "12px" }}>{f.path}</span>
                <span style={{ color: "var(--color-text-muted)", fontSize: "11px" }}>
                  {f.status} · Compare
                </span>
              </button>
            ))
          )}
          <div style={{ display: "flex", justifyContent: "flex-end", marginTop: "8px" }}>
            <Button variant="secondary" onClick={close}>
              Close
            </Button>
          </div>
        </div>
      </Modal>
    );
  }

  if (dlg.kind === "reflog") {
    return (
      <Modal title="Reflog Recovery" onClose={close}>
        <div style={{ display: "flex", flexDirection: "column", gap: "8px", maxHeight: "380px", overflowY: "auto" }}>
          <p style={{ margin: 0, fontSize: "12px", color: "var(--color-text-muted)" }}>
            Inspect recent HEAD movements to recover amended, reset, or rebased commits.
          </p>
          {reflogLoading ? (
            <div style={{ fontSize: "12px", color: "var(--color-text-muted)" }}>Loading reflog...</div>
          ) : reflogEntries.length === 0 ? (
            <div style={{ fontSize: "12px", color: "var(--color-text-muted)" }}>No reflog entries found.</div>
          ) : (
            reflogEntries.map((entry) => (
              <div
                key={`${entry.selector}-${entry.sha}`}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: "8px",
                  padding: "6px 8px",
                  border: "1px solid var(--color-border)",
                  borderRadius: "var(--radius-sm)",
                  fontSize: "12px",
                }}
              >
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ display: "flex", gap: "6px", alignItems: "center" }}>
                    <code style={{ fontWeight: 600 }}>{entry.selector}</code>
                    <code style={{ color: "var(--color-accent)" }}>{entry.shortSha}</code>
                    <span style={{ color: "var(--color-text-muted)", fontSize: "11px" }}>
                      {formatHumanTime(entry.authoredAt)}
                    </span>
                  </div>
                  <div style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {entry.action}
                  </div>
                </div>
                <div style={{ display: "flex", gap: "4px", flexShrink: 0 }}>
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={busy}
                    onClick={async () => {
                      if (!repoId) return;
                      setBusy(true);
                      await runBranchAction(repoId, {
                        action: "reset",
                        name: entry.sha,
                        newName: "soft",
                      });
                      setBusy(false);
                      close();
                    }}
                  >
                    Reset Soft
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      actionDialogState.value = { kind: "add_branch", startPoint: entry.sha };
                    }}
                  >
                    Branch...
                  </Button>
                </div>
              </div>
            ))
          )}
          <div style={{ display: "flex", justifyContent: "flex-end", marginTop: "6px" }}>
            <Button variant="primary" onClick={close}>
              Close
            </Button>
          </div>
        </div>
      </Modal>
    );
  }

  return (
    <Modal title={`${APP_NAME_WITH_VERSION} - Keyboard Shortcuts & Reference`} onClose={close}>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px 16px", fontSize: "12px" }}>
        <div><strong>Ctrl+K</strong>: Focus Commit Summary</div>
        <div><strong>Ctrl+O</strong>: Open Repository</div>
        <div><strong>Ctrl+Shift+O</strong>: Clone Repository</div>
        <div><strong>F5</strong>: Refresh Repository</div>
        <div><strong>F4</strong>: Show Changes (Compare)</div>
        <div><strong>Shift+F4</strong>: Compare with Working Tree</div>
        <div><strong>Ctrl+L</strong>: File Log Filter</div>
        <div><strong>Ctrl+Shift+L</strong>: Blame / Investigate</div>
        <div><strong>Alt+Up / Alt+Down</strong>: Child / Parent Commit</div>
        <div><strong>Ctrl+,</strong>: Preferences</div>
        <div><strong>Alt+Enter</strong>: Repository Settings</div>
        <div><strong>Space (in Branches)</strong>: Toggle Graph Filter</div>
      </div>
      <div style={{ display: "flex", justifyContent: "flex-end", marginTop: "12px" }}>
        <Button variant="primary" onClick={close}>
          Close
        </Button>
      </div>
    </Modal>
  );
}
