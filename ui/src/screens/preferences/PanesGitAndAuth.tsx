import { useEffect, useState } from "preact/hooks";
import { CheckCircle2, Eye, KeyRound, Lock, Plus, Trash2, Unlock, XCircle } from "lucide-preact";
import { api } from "../../api/client";
import type { ExtendedPreferences } from "../../state/extendedPreferences";
import { pushToast, type UserPreferences } from "../../state/store";
import { Button, Input, StatusPill } from "../../components/Primitives";
import { CHECK_ROW_STYLE, SECTION_HEADER_STYLE } from "./PreferencesCatalog";

export function GitExecutablePane({
  core,
  setCore,
  ext,
  setExt,
}: {
  core: UserPreferences;
  setCore: (next: UserPreferences) => void;
  ext: ExtendedPreferences;
  setExt: (next: ExtendedPreferences) => void;
}) {
  const g = ext.gitExecutable;
  const [probe, setProbe] = useState<{
    gitVersion: string | null;
    lfsVersion: string | null;
    bundledAvailable: boolean;
  } | null>(null);
  const [probing, setProbing] = useState(false);

  const runProbe = async (gitPath?: string) => {
    setProbing(true);
    try {
      const res = await api.probeGit(gitPath);
      setProbe(res.probe);
    } catch {
      // ignore probe errors
    } finally {
      setProbing(false);
    }
  };

  useEffect(() => {
    runProbe(core.gitPath);
  }, []);

  const patch = (next: Partial<ExtendedPreferences["gitExecutable"]>) =>
    setExt({ ...ext, gitExecutable: { ...g, ...next } });

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
      <h2 style={{ margin: 0, fontSize: "16px", fontWeight: 600 }}>Git Executable</h2>
      <p style={{ margin: 0, fontSize: "12px", color: "var(--color-text-muted)" }}>
        Provide the Git command line executable used by RSGit for mutations, LFS, and signing.
      </p>

      <label style={CHECK_ROW_STYLE}>
        <input
          type="radio"
          name="pref-git-mode"
          checked={g.mode === "bundled"}
          onChange={() => {
            patch({ mode: "bundled" });
            setCore({ ...core, gitPath: "bundled" });
            runProbe("bundled");
          }}
        />
        <span>Bundled Git {probe?.bundledAvailable ? "(detected)" : "(falls back to system git if absent)"}</span>
      </label>

      <label style={CHECK_ROW_STYLE}>
        <input
          type="radio"
          name="pref-git-mode"
          checked={g.mode !== "bundled"}
          onChange={() => {
            patch({ mode: "custom" });
            if (core.gitPath === "bundled") {
              setCore({ ...core, gitPath: "git" });
            }
          }}
        />
        <span>Other / System Git Executable:</span>
      </label>

      <div style={{ display: "flex", alignItems: "flex-end", gap: "8px", paddingLeft: "22px" }}>
        <div style={{ flex: 1 }}>
          <Input
            label="Git Executable Path"
            value={core.gitPath}
            onInput={(e) => {
              const val = (e.target as HTMLInputElement).value;
              setCore({ ...core, gitPath: val });
              patch({ mode: val === "bundled" ? "bundled" : "custom" });
            }}
          />
        </div>
        <Button type="button" size="sm" variant="secondary" disabled={probing} onClick={() => runProbe(core.gitPath)}>
          {probing ? "Checking..." : "Detect"}
        </Button>
      </div>

      {probe ? (
        <div style={{ display: "flex", flexDirection: "column", gap: "4px", paddingLeft: "22px", fontSize: "12px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
            {probe.gitVersion ? (
              <CheckCircle2 size={14} style={{ color: "var(--color-success)" }} />
            ) : (
              <XCircle size={14} style={{ color: "var(--color-danger)" }} />
            )}
            <span>Git Version: {probe.gitVersion ?? "Not found"}</span>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
            {probe.lfsVersion ? (
              <CheckCircle2 size={14} style={{ color: "var(--color-success)" }} />
            ) : (
              <StatusPill>Optional</StatusPill>
            )}
            <span>LFS Version: {probe.lfsVersion ?? "Not installed"}</span>
          </div>
        </div>
      ) : null}

      <div style={{ display: "flex", flexDirection: "column", gap: "6px", paddingTop: "6px" }}>
        <label style={CHECK_ROW_STYLE}>
          <input
            type="checkbox"
            checked={g.useInternalAuth}
            onChange={(e) => patch({ useInternalAuth: (e.target as HTMLInputElement).checked })}
          />
          <span>Use RSGit for authentication (override external credential.helper)</span>
        </label>
        <label style={{ ...CHECK_ROW_STYLE, paddingLeft: "22px", opacity: g.useInternalAuth ? 1 : 0.6 }}>
          <input
            type="checkbox"
            disabled={!g.useInternalAuth}
            checked={g.configureNewClonesCredentialHelper}
            onChange={(e) => patch({ configureNewClonesCredentialHelper: (e.target as HTMLInputElement).checked })}
          />
          <span>Configure newly cloned repository to use RSGit credential helper on CLI</span>
        </label>
        <label style={CHECK_ROW_STYLE}>
          <input
            type="checkbox"
            checked={g.useSystemGitFlow}
            onChange={(e) => patch({ useSystemGitFlow: (e.target as HTMLInputElement).checked })}
          />
          <span>Use pre-installed (&quot;system&quot;) Git-Flow*</span>
        </label>
      </div>
    </div>
  );
}

export type GlobalGitConfigState = Awaited<ReturnType<typeof api.getGlobalGitConfig>>["config"];

export function GitConfigPane({
  gitCfg,
  setGitCfg,
  loading,
}: {
  gitCfg: GlobalGitConfigState | null;
  setGitCfg: (next: GlobalGitConfigState) => void;
  loading: boolean;
}) {
  const [subTab, setSubTab] = useState<
    "user" | "fetch_pull" | "push" | "cred" | "signing" | "encoding" | "tag_grouping"
  >("user");

  const tabs: Array<{ id: typeof subTab; label: string }> = [
    { id: "user", label: "User" },
    { id: "fetch_pull", label: "Fetch and Pull" },
    { id: "push", label: "Push" },
    { id: "cred", label: "Credential Helper" },
    { id: "signing", label: "Signing" },
    { id: "encoding", label: "Encoding" },
    { id: "tag_grouping", label: "Tag-Grouping" },
  ];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
      <h2 style={{ margin: 0, fontSize: "16px", fontWeight: 600 }}>Git Config</h2>
      <p style={{ margin: 0, fontSize: "12px", color: "var(--color-text-muted)" }}>
        Edit your user-level <code>~/.gitconfig</code> defaults applied across repositories.
      </p>

      <div style={{ display: "flex", flexWrap: "wrap", gap: "4px", borderBottom: "1px solid var(--color-border)", paddingBottom: "6px" }}>
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            className={`wb-btn wb-btn-sm ${subTab === t.id ? "wb-btn-primary" : "wb-btn-secondary"}`}
            onClick={() => setSubTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {loading || !gitCfg ? (
        <div style={{ fontSize: "12px", color: "var(--color-text-muted)", padding: "12px 0" }}>
          Loading global Git config...
        </div>
      ) : (
        <div style={{ minHeight: "170px", display: "flex", flexDirection: "column", gap: "10px" }}>
          {subTab === "user" ? (
            <>
              <Input
                label="Full Name"
                value={gitCfg.userName}
                onInput={(e) => setGitCfg({ ...gitCfg, userName: (e.target as HTMLInputElement).value })}
              />
              <Input
                label="Git Email"
                value={gitCfg.userEmail}
                onInput={(e) => setGitCfg({ ...gitCfg, userEmail: (e.target as HTMLInputElement).value })}
              />
            </>
          ) : null}

          {subTab === "fetch_pull" ? (
            <>
              <label style={CHECK_ROW_STYLE}>
                <input
                  type="checkbox"
                  checked={gitCfg.fetchPrune}
                  onChange={(e) => setGitCfg({ ...gitCfg, fetchPrune: (e.target as HTMLInputElement).checked })}
                />
                <span>Prune remote-tracking references on fetch (`fetch.prune`)</span>
              </label>
              <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
                <label style={{ fontSize: "12px", fontWeight: 500 }}>Default Pull Strategy (`pull.rebase`)</label>
                <select
                  className="wb-input wb-input-sm"
                  value={gitCfg.pullRebase}
                  onChange={(e) => setGitCfg({ ...gitCfg, pullRebase: (e.target as HTMLSelectElement).value })}
                >
                  <option value="false">Merge (false)</option>
                  <option value="true">Rebase (true)</option>
                  <option value="merges">Preserve / Rebase merges</option>
                </select>
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
                <label style={{ fontSize: "12px", fontWeight: 500 }}>Fast-Forward Mode (`pull.ff`)</label>
                <select
                  className="wb-input wb-input-sm"
                  value={gitCfg.pullFf}
                  onChange={(e) => setGitCfg({ ...gitCfg, pullFf: (e.target as HTMLSelectElement).value })}
                >
                  <option value="">Git Default</option>
                  <option value="true">Fast-forward when possible</option>
                  <option value="only">Fast-forward only</option>
                  <option value="false">Always create merge commit</option>
                </select>
              </div>
            </>
          ) : null}

          {subTab === "push" ? (
            <>
              <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
                <label style={{ fontSize: "12px", fontWeight: 500 }}>Default Push Mode (`push.default`)</label>
                <select
                  className="wb-input wb-input-sm"
                  value={gitCfg.pushDefault}
                  onChange={(e) => setGitCfg({ ...gitCfg, pushDefault: (e.target as HTMLSelectElement).value })}
                >
                  <option value="">Git Default (simple)</option>
                  <option value="simple">simple</option>
                  <option value="current">current</option>
                  <option value="upstream">upstream</option>
                  <option value="matching">matching</option>
                </select>
              </div>
              <label style={CHECK_ROW_STYLE}>
                <input
                  type="checkbox"
                  checked={gitCfg.pushAutoSetupRemote}
                  onChange={(e) => setGitCfg({ ...gitCfg, pushAutoSetupRemote: (e.target as HTMLInputElement).checked })}
                />
                <span>Automatically set upstream on push (`push.autoSetupRemote`)</span>
              </label>
              <label style={CHECK_ROW_STYLE}>
                <input
                  type="checkbox"
                  checked={gitCfg.pushFollowTags}
                  onChange={(e) => setGitCfg({ ...gitCfg, pushFollowTags: (e.target as HTMLInputElement).checked })}
                />
                <span>Push annotated tags pointing to pushed commits (`push.followTags`)</span>
              </label>
            </>
          ) : null}

          {subTab === "cred" ? (
            <Input
              label="Credential Helper (`credential.helper`)"
              value={gitCfg.credentialHelper}
              placeholder="e.g. manager, store, osxkeychain, cache"
              onInput={(e) => setGitCfg({ ...gitCfg, credentialHelper: (e.target as HTMLInputElement).value })}
            />
          ) : null}

          {subTab === "signing" ? (
            <>
              <Input
                label="Signing Key (`user.signingkey`)"
                value={gitCfg.signingKey}
                placeholder="GPG key ID or SSH public key path"
                onInput={(e) => setGitCfg({ ...gitCfg, signingKey: (e.target as HTMLInputElement).value })}
              />
              <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
                <label style={{ fontSize: "12px", fontWeight: 500 }}>Signing Format (`gpg.format`)</label>
                <select
                  className="wb-input wb-input-sm"
                  value={gitCfg.gpgFormat}
                  onChange={(e) => setGitCfg({ ...gitCfg, gpgFormat: (e.target as HTMLSelectElement).value })}
                >
                  <option value="openpgp">OpenPGP (GPG)</option>
                  <option value="ssh">SSH Key</option>
                  <option value="x509">X.509 / S/MIME</option>
                </select>
              </div>
              <label style={CHECK_ROW_STYLE}>
                <input
                  type="checkbox"
                  checked={gitCfg.commitGpgSign}
                  onChange={(e) => setGitCfg({ ...gitCfg, commitGpgSign: (e.target as HTMLInputElement).checked })}
                />
                <span>Sign all commits by default (`commit.gpgsign`)</span>
              </label>
              <label style={CHECK_ROW_STYLE}>
                <input
                  type="checkbox"
                  checked={gitCfg.tagGpgSign}
                  onChange={(e) => setGitCfg({ ...gitCfg, tagGpgSign: (e.target as HTMLInputElement).checked })}
                />
                <span>Sign annotated tags by default (`tag.gpgsign`)</span>
              </label>
            </>
          ) : null}

          {subTab === "encoding" ? (
            <>
              <Input
                label="Text File Encoding"
                value={gitCfg.textFileEncoding}
                onInput={(e) => setGitCfg({ ...gitCfg, textFileEncoding: (e.target as HTMLInputElement).value })}
              />
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px" }}>
                <Input
                  label="Commit Message Encoding (`i18n.commitencoding`)"
                  value={gitCfg.i18nCommitEncoding}
                  placeholder="UTF-8"
                  onInput={(e) => setGitCfg({ ...gitCfg, i18nCommitEncoding: (e.target as HTMLInputElement).value })}
                />
                <Input
                  label="Log Output Encoding (`i18n.logoutputencoding`)"
                  value={gitCfg.i18nLogOutputEncoding}
                  placeholder="UTF-8"
                  onInput={(e) => setGitCfg({ ...gitCfg, i18nLogOutputEncoding: (e.target as HTMLInputElement).value })}
                />
              </div>
              <label style={CHECK_ROW_STYLE}>
                <input
                  type="checkbox"
                  checked={gitCfg.coreQuotePath}
                  onChange={(e) => setGitCfg({ ...gitCfg, coreQuotePath: (e.target as HTMLInputElement).checked })}
                />
                <span>Quote non-ASCII file paths (`core.quotepath`)</span>
              </label>
            </>
          ) : null}

          {subTab === "tag_grouping" ? (
            <>
              <label style={CHECK_ROW_STYLE}>
                <input
                  type="checkbox"
                  checked={gitCfg.tagGroupingEnabled}
                  onChange={(e) => setGitCfg({ ...gitCfg, tagGroupingEnabled: (e.target as HTMLInputElement).checked })}
                />
                <span>Group tags hierarchically in Branches / Graph tree</span>
              </label>
              <Input
                label="Tag Group Separator"
                value={gitCfg.tagGroupingSeparator}
                placeholder="/"
                onInput={(e) => setGitCfg({ ...gitCfg, tagGroupingSeparator: (e.target as HTMLInputElement).value })}
              />
            </>
          ) : null}
        </div>
      )}

      {gitCfg ? (
        <div
          style={{
            marginTop: "6px",
            paddingTop: "8px",
            borderTop: "1px solid var(--color-border)",
            display: "flex",
            flexDirection: "column",
            gap: "4px",
            fontSize: "11px",
            color: "var(--color-text-muted)",
          }}
        >
          <div>User Config File: <code>{gitCfg.userConfigFile}</code></div>
          <div>System Config File: <code>{gitCfg.systemConfigFile}</code></div>
          <div>Super Config File: <code>{gitCfg.superConfigFile}</code></div>
        </div>
      ) : null}
    </div>
  );
}

export function AuthenticationPane({
  core,
  setCore,
}: {
  core: UserPreferences;
  setCore: (next: UserPreferences) => void;
}) {
  const [vault, setVault] = useState<{
    locked: boolean;
    hasMasterPassword: boolean;
    askOnStartup: boolean;
    credentials: Array<{ id: string; target: string; username: string; kind: string; createdAt: string }>;
  } | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [revealedSecret, setRevealedSecret] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [newTarget, setNewTarget] = useState("");
  const [newUser, setNewUser] = useState("");
  const [newSecret, setNewSecret] = useState("");
  const [masterOpen, setMasterOpen] = useState(false);
  const [curPw, setCurPw] = useState("");
  const [nextPw, setNextPw] = useState("");
  const [unlockPw, setUnlockPw] = useState("");

  const refreshVault = () => {
    api.listCredentials().then((res) => setVault(res.vault)).catch(() => {});
  };

  useEffect(() => {
    refreshVault();
  }, []);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
      <h2 style={{ margin: 0, fontSize: "16px", fontWeight: 600 }}>Authentication</h2>
      <p style={{ margin: 0, fontSize: "12px", color: "var(--color-text-muted)" }}>
        Choose which SSH client to use and manage encrypted local Git credentials (HMAC-SHA256 / PBKDF2 vault).
      </p>

      <div style={{ display: "flex", flexDirection: "column", gap: "4px", maxWidth: "320px" }}>
        <label htmlFor="pref-ssh-client" style={{ fontSize: "12px", fontWeight: 500 }}>
          SSH Client
        </label>
        <select
          id="pref-ssh-client"
          className="wb-input wb-input-sm"
          value={core.sshClient}
          onChange={(e) =>
            setCore({
              ...core,
              sshClient: (e.target as HTMLSelectElement).value as UserPreferences["sshClient"],
            })
          }
        >
          <option value="system">System SSH</option>
          <option value="openssh">OpenSSH (RSGit managed)</option>
          <option value="putty">PuTTY / Pageant</option>
        </select>
      </div>

      <section style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <h3 style={{ ...SECTION_HEADER_STYLE, margin: 0, borderBottom: "none", paddingBottom: 0 }}>
            Known credentials:
          </h3>
          {vault?.hasMasterPassword ? (
            <StatusPill tone={vault.locked ? "danger" : "success"}>
              {vault.locked ? <Lock size={11} /> : <Unlock size={11} />}
              {vault.locked ? " Locked" : " Master-password protected"}
            </StatusPill>
          ) : (
            <StatusPill tone="accent">Local Vault Encrypted</StatusPill>
          )}
        </div>

        {vault?.locked ? (
          <div style={{ display: "flex", alignItems: "flex-end", gap: "8px", padding: "10px", border: "1px solid var(--color-border)", borderRadius: "var(--radius-sm)" }}>
            <div style={{ flex: 1 }}>
              <Input
                type="password"
                label="Master Password"
                value={unlockPw}
                onInput={(e) => setUnlockPw((e.target as HTMLInputElement).value)}
              />
            </div>
            <Button
              type="button"
              size="sm"
              variant="primary"
              onClick={async () => {
                try {
                  const res = await api.unlockCredentials(unlockPw);
                  setVault(res.vault);
                  setUnlockPw("");
                  pushToast("success", "Vault unlocked");
                } catch (err) {
                  pushToast("error", err instanceof Error ? err.message : "Unlock failed");
                }
              }}
            >
              Unlock
            </Button>
          </div>
        ) : (
          <>
            <div
              style={{
                border: "1px solid var(--color-border)",
                borderRadius: "var(--radius-sm)",
                background: "var(--color-surface)",
                minHeight: "120px",
                maxHeight: "170px",
                overflowY: "auto",
              }}
            >
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "12px" }}>
                <thead>
                  <tr style={{ borderBottom: "1px solid var(--color-border)", textAlign: "left", color: "var(--color-text-muted)" }}>
                    <th style={{ padding: "6px 8px" }}>Credential</th>
                    <th style={{ padding: "6px 8px" }}>Details</th>
                  </tr>
                </thead>
                <tbody>
                  {!vault || vault.credentials.length === 0 ? (
                    <tr>
                      <td colSpan={2} style={{ padding: "14px 8px", color: "var(--color-text-muted)", textAlign: "center" }}>
                        No stored credentials.
                      </td>
                    </tr>
                  ) : (
                    vault.credentials.map((cred) => {
                      const active = selectedId === cred.id;
                      return (
                        <tr
                          key={cred.id}
                          onClick={() => {
                            setSelectedId(cred.id);
                            setRevealedSecret(null);
                          }}
                          style={{
                            cursor: "pointer",
                            background: active ? "var(--wb-row-selected)" : "transparent",
                          }}
                        >
                          <td style={{ padding: "5px 8px", fontWeight: 500 }}>{cred.target}</td>
                          <td style={{ padding: "5px 8px", color: "var(--color-text-muted)" }}>
                            {cred.username || "(token)"} · {cred.kind}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {revealedSecret !== null ? (
              <div style={{ fontSize: "12px", padding: "6px 8px", borderRadius: "var(--radius-sm)", background: "var(--color-surface-elevated)", border: "1px solid var(--color-border)" }}>
                Secret: <code style={{ userSelect: "all" }}>{revealedSecret}</code>
              </div>
            ) : null}

            <div style={{ display: "flex", flexWrap: "wrap", gap: "6px", alignItems: "center" }}>
              <Button type="button" size="sm" variant="secondary" onClick={() => setAdding((v) => !v)}>
                <Plus size={12} /> Add...
              </Button>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={!selectedId}
                onClick={async () => {
                  if (!selectedId) return;
                  const res = await api.deleteCredential(selectedId);
                  setVault(res.vault);
                  setSelectedId(null);
                  setRevealedSecret(null);
                }}
              >
                <Trash2 size={12} /> Remove
              </Button>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={!vault || vault.credentials.length === 0}
                onClick={async () => {
                  const res = await api.clearCredentials();
                  setVault(res.vault);
                  setSelectedId(null);
                  setRevealedSecret(null);
                }}
              >
                Remove All...
              </Button>
              <div style={{ flex: 1 }} />
              <Button
                type="button"
                size="sm"
                variant="secondary"
                disabled={!selectedId}
                onClick={async () => {
                  if (!selectedId) return;
                  const res = await api.revealCredential(selectedId);
                  setRevealedSecret(res.secret);
                }}
              >
                <Eye size={12} /> Show Password...
              </Button>
              <Button type="button" size="sm" variant="secondary" onClick={() => setMasterOpen((v) => !v)}>
                <KeyRound size={12} /> Change Master Password...
              </Button>
            </div>
          </>
        )}

        {adding ? (
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr auto", gap: "6px", alignItems: "end", padding: "8px", border: "1px solid var(--color-border)", borderRadius: "var(--radius-sm)" }}>
            <Input label="Host / Target" value={newTarget} placeholder="https://git.example.com" onInput={(e) => setNewTarget((e.target as HTMLInputElement).value)} />
            <Input label="Username" value={newUser} onInput={(e) => setNewUser((e.target as HTMLInputElement).value)} />
            <Input type="password" label="Secret" value={newSecret} onInput={(e) => setNewSecret((e.target as HTMLInputElement).value)} />
            <Button
              type="button"
              size="sm"
              variant="primary"
              onClick={async () => {
                try {
                  const res = await api.addCredential({ target: newTarget, username: newUser, secret: newSecret });
                  setVault(res.vault);
                  setNewTarget("");
                  setNewUser("");
                  setNewSecret("");
                  setAdding(false);
                } catch (err) {
                  pushToast("error", err instanceof Error ? err.message : "Failed to save credential");
                }
              }}
            >
              Save
            </Button>
          </div>
        ) : null}

        {masterOpen && vault ? (
          <div style={{ display: "flex", flexDirection: "column", gap: "8px", padding: "10px", border: "1px solid var(--color-border)", borderRadius: "var(--radius-sm)", background: "var(--color-surface-elevated)" }}>
            {vault.hasMasterPassword ? (
              <Input type="password" label="Current Master Password" value={curPw} onInput={(e) => setCurPw((e.target as HTMLInputElement).value)} />
            ) : null}
            <Input
              type="password"
              label="New Master Password (leave blank to use local device key)"
              value={nextPw}
              onInput={(e) => setNextPw((e.target as HTMLInputElement).value)}
            />
            <div style={{ display: "flex", gap: "8px" }}>
              <Button
                type="button"
                size="sm"
                variant="primary"
                onClick={async () => {
                  try {
                    const res = await api.configureMasterPassword({
                      currentPassword: curPw || undefined,
                      newPassword: nextPw,
                      askOnStartup: Boolean(nextPw.trim()),
                    });
                    setVault(res.vault);
                    setCurPw("");
                    setNextPw("");
                    setMasterOpen(false);
                    pushToast("success", "Master password configuration updated");
                  } catch (err) {
                    pushToast("error", err instanceof Error ? err.message : "Failed to update master password");
                  }
                }}
              >
                Apply Master Password
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => setMasterOpen(false)}>
                Cancel
              </Button>
            </div>
          </div>
        ) : null}

        {vault ? (
          <label style={CHECK_ROW_STYLE}>
            <input
              type="checkbox"
              checked={vault.askOnStartup}
              disabled={!vault.hasMasterPassword}
              onChange={async (e) => {
                const checked = (e.target as HTMLInputElement).checked;
                try {
                  const res = await api.configureMasterPassword({ askOnStartup: checked });
                  setVault(res.vault);
                } catch (err) {
                  pushToast("error", err instanceof Error ? err.message : "Failed to update setting");
                }
              }}
            />
            <span>Ask for master password on startup</span>
          </label>
        ) : null}
      </section>
    </div>
  );
}
