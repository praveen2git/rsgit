import { useMemo, useState } from "preact/hooks";
import { ArrowDown, ArrowUp, Copy, Download, KeyRound, Plus, RotateCcw, Sparkles, Trash2, Upload } from "lucide-preact";
import { api } from "../../api/client";
import type { ExtendedPreferences, PatternToolEntry, ToolEntry } from "../../state/extendedPreferences";
import { getDefaultToolsForPlatform, LOW_LEVEL_PROPERTIES } from "../../state/extendedPreferences";
import { APP_NAME_WITH_VERSION, hostPlatform, persistUiSetting, pushToast, type HostingAccount, type UpdateCheckResult } from "../../state/store";
import { Button, Input, StatusPill } from "../../components/Primitives";
import { CHECK_ROW_STYLE, SECTION_HEADER_STYLE } from "./PreferencesCatalog";

const PROVIDER_DEFAULTS: Record<string, string> = {
  github: "https://github.com",
  gitlab: "https://gitlab.com",
  bitbucket: "https://bitbucket.org",
  codecommit: "https://git-codecommit.us-east-1.amazonaws.com",
};

export function HostingProvidersPane({
  accounts,
  onReload,
}: {
  accounts: HostingAccount[];
  onReload: () => void;
}) {
  const [provider, setProvider] = useState("github");
  const [hostUrl, setHostUrl] = useState("https://github.com");
  const [patToken, setPatToken] = useState("");
  const [authMethod, setAuthMethod] = useState<"pat" | "oauth">("pat");
  const [oauthClientId, setOauthClientId] = useState("");
  const [oauthUrl, setOauthUrl] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);

  const handleConnect = async (e: Event) => {
    e.preventDefault();
    if (!patToken.trim()) return;
    setConnecting(true);
    try {
      const res = await api.connectHosting({ provider, hostUrl, token: patToken });
      setPatToken("");
      onReload();
      pushToast("success", `Connected ${res.account.provider} (${res.account.username})`);
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : "Failed to verify token");
    } finally {
      setConnecting(false);
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
      <h2 style={{ margin: 0, fontSize: "16px", fontWeight: 600 }}>Hosting Providers</h2>
      <p style={{ margin: 0, fontSize: "12px", color: "var(--color-text-muted)" }}>
        Connect GitHub, GitLab, Bitbucket, or AWS CodeCommit accounts to clone and manage pull requests.
      </p>

      <div style={{ border: "1px solid var(--color-border)", borderRadius: "var(--radius-sm)", minHeight: "100px", maxHeight: "160px", overflowY: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "12px" }}>
          <thead>
            <tr style={{ borderBottom: "1px solid var(--color-border)", textAlign: "left", color: "var(--color-text-muted)" }}>
              <th style={{ padding: "5px 8px" }}>Provider</th>
              <th style={{ padding: "5px 8px" }}>Account</th>
              <th style={{ padding: "5px 8px" }}>Host URL</th>
              <th style={{ padding: "5px 8px", width: "44px" }} />
            </tr>
          </thead>
          <tbody>
            {accounts.length === 0 ? (
              <tr>
                <td colSpan={4} style={{ padding: "12px 8px", textAlign: "center", color: "var(--color-text-muted)" }}>
                  No hosting providers configured.
                </td>
              </tr>
            ) : (
              accounts.map((acc) => (
                <tr key={acc.id} style={{ borderBottom: "1px solid var(--color-border)" }}>
                  <td style={{ padding: "5px 8px", fontWeight: 600 }}>{acc.provider}</td>
                  <td style={{ padding: "5px 8px" }}>{acc.username}</td>
                  <td style={{ padding: "5px 8px", color: "var(--color-text-muted)" }}>{acc.hostUrl}</td>
                  <td style={{ padding: "4px 8px", textAlign: "right" }}>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      aria-label={`Remove ${acc.username}`}
                      onClick={async () => {
                        await api.disconnectHosting(acc.id);
                        onReload();
                      }}
                    >
                      <Trash2 size={12} />
                    </Button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <form onSubmit={handleConnect} style={{ display: "flex", flexDirection: "column", gap: "8px", padding: "10px", border: "1px solid var(--color-border)", borderRadius: "var(--radius-sm)", background: "var(--color-surface-elevated)" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
          <span style={{ fontSize: "12px", fontWeight: 600 }}>Add Hosting Account</span>
          {provider !== "codecommit" ? (
            <div style={{ display: "flex", gap: "4px" }}>
              <Button type="button" size="sm" variant={authMethod === "pat" ? "primary" : "ghost"} onClick={() => setAuthMethod("pat")}>
                PAT / Key
              </Button>
              <Button type="button" size="sm" variant={authMethod === "oauth" ? "primary" : "ghost"} onClick={() => setAuthMethod("oauth")}>
                OAuth App
              </Button>
            </div>
          ) : null}
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "150px 1fr", gap: "8px" }}>
          <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
            <label htmlFor="hosting-provider" style={{ fontSize: "12px", fontWeight: 500 }}>
              Provider
            </label>
            <select
              id="hosting-provider"
              className="wb-input wb-input-sm"
              value={provider}
              onChange={(e) => {
                const next = (e.target as HTMLSelectElement).value;
                setProvider(next);
                setHostUrl(PROVIDER_DEFAULTS[next] ?? "https://github.com");
                if (next === "codecommit") setAuthMethod("pat");
                setOauthUrl(null);
              }}
            >
              <option value="github">GitHub</option>
              <option value="gitlab">GitLab</option>
              <option value="bitbucket">Bitbucket</option>
              <option value="codecommit">AWS CodeCommit</option>
            </select>
          </div>
          <Input label="Host URL" value={hostUrl} onInput={(e) => setHostUrl((e.target as HTMLInputElement).value)} />
        </div>
        {authMethod === "oauth" && provider !== "codecommit" ? (
          <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
            <div style={{ display: "flex", gap: "8px", alignItems: "flex-end" }}>
              <div style={{ flex: 1 }}>
                <Input
                  label="OAuth Client ID"
                  placeholder="Enter your GitHub/GitLab/Bitbucket OAuth Client ID"
                  value={oauthClientId}
                  onInput={(e) => setOauthClientId((e.target as HTMLInputElement).value)}
                />
              </div>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={!oauthClientId.trim()}
                onClick={async () => {
                  try {
                    const res = await api.buildOAuthUrl({
                      provider,
                      hostUrl,
                      clientId: oauthClientId,
                    });
                    setOauthUrl(res.authorizeUrl);
                    pushToast("info", "OAuth authorization URL ready");
                  } catch (err) {
                    pushToast("error", err instanceof Error ? err.message : "OAuth URL failed");
                  }
                }}
              >
                Generate OAuth URL
              </Button>
            </div>
            {oauthUrl ? (
              <div style={{ fontSize: "11px", wordBreak: "break-all", color: "var(--color-text-muted)" }}>
                Authorize URL: <a href={oauthUrl} target="_blank" rel="noreferrer" style={{ color: "var(--color-accent)" }}>{oauthUrl}</a>
              </div>
            ) : null}
          </div>
        ) : (
          <div style={{ display: "flex", gap: "8px", alignItems: "flex-end" }}>
            <div style={{ flex: 1 }}>
              <Input
                type="password"
                label={provider === "codecommit" ? "AWS Key:Secret (or aws)" : "Personal Access Token"}
                placeholder={provider === "codecommit" ? "AKIA...:secret or aws or profile:dev" : "Paste token (stored in local vault)"}
                value={patToken}
                onInput={(e) => setPatToken((e.target as HTMLInputElement).value)}
              />
            </div>
            <Button type="submit" variant="primary" size="sm" disabled={connecting || !patToken.trim()}>
              <KeyRound size={12} /> {connecting ? "Verifying..." : "Add"}
            </Button>
          </div>
        )}
      </form>
    </div>
  );
}

function moveItem<T>(arr: T[], idx: number, delta: -1 | 1): T[] {
  const nextIdx = idx + delta;
  if (nextIdx < 0 || nextIdx >= arr.length) return arr;
  const copy = [...arr];
  const [item] = copy.splice(idx, 1);
  copy.splice(nextIdx, 0, item);
  return copy;
}

export function ToolsPane({
  ext,
  setExt,
}: {
  ext: ExtendedPreferences;
  setExt: (next: ExtendedPreferences) => void;
}) {
  const tools = ext.tools;
  const [selectedId, setSelectedId] = useState<string | null>(tools[0]?.id ?? null);
  const [editing, setEditing] = useState<ToolEntry | null>(null);
  const selectedIdx = tools.findIndex((t) => t.id === selectedId);

  const setTools = (next: ToolEntry[]) => setExt({ ...ext, tools: next });

  const handleExport = () => {
    const blob = new Blob([JSON.stringify(tools, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "rsgit-tools.json";
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImport = () => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".json,application/json";
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      try {
        const parsed = JSON.parse(await file.text());
        if (Array.isArray(parsed)) {
          setTools(parsed as ToolEntry[]);
          pushToast("success", `Imported ${parsed.length} tool(s)`);
        }
      } catch {
        pushToast("error", "Invalid tools JSON file");
      }
    };
    input.click();
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
      <h2 style={{ margin: 0, fontSize: "16px", fontWeight: 600 }}>Tools</h2>
      <p style={{ margin: 0, fontSize: "12px", color: "var(--color-text-muted)" }}>
        Configure external commands in the Tools and file context menus. Supports{" "}
        <code>{"${filePath}"}</code>, <code>{"${repoDir}"}</code>, and <code>{"${gitDir}"}</code>.
      </p>

      <div style={{ border: "1px solid var(--color-border)", borderRadius: "var(--radius-sm)", minHeight: "150px", maxHeight: "200px", overflowY: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "12px" }}>
          <thead>
            <tr style={{ borderBottom: "1px solid var(--color-border)", textAlign: "left", color: "var(--color-text-muted)" }}>
              <th style={{ padding: "5px 8px" }}>Name</th>
              <th style={{ padding: "5px 8px" }}>Applies To</th>
              <th style={{ padding: "5px 8px" }}>Command</th>
            </tr>
          </thead>
          <tbody>
            {tools.map((t) => (
              <tr
                key={t.id}
                onClick={() => setSelectedId(t.id)}
                style={{ cursor: "pointer", background: selectedId === t.id ? "var(--wb-row-selected)" : "transparent" }}
              >
                <td style={{ padding: "5px 8px", fontWeight: 500 }}>{t.name}</td>
                <td style={{ padding: "5px 8px", color: "var(--color-text-muted)" }}>
                  {t.appliesTo === "all_files" ? "All files" : t.appliesTo === "all_dirs" ? "All directories" : "All files & directories"}
                </td>
                <td style={{ padding: "5px 8px" }}><code>{t.command} {t.arguments}</code></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div style={{ display: "flex", flexWrap: "wrap", gap: "5px" }}>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          onClick={() => setEditing({ id: `tool-${Date.now()}`, name: "", appliesTo: "all_files", command: "", arguments: "${filePath}" })}
        >
          <Plus size={12} /> Add...
        </Button>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={selectedIdx < 0}
          onClick={() => {
            if (selectedIdx < 0) return;
            const orig = tools[selectedIdx];
            const copy = { ...orig, id: `tool-${Date.now()}`, name: `${orig.name} Copy` };
            setTools([...tools, copy]);
            setSelectedId(copy.id);
          }}
        >
          <Copy size={12} /> Copy
        </Button>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={selectedIdx < 0}
          onClick={() => selectedIdx >= 0 && setEditing({ ...tools[selectedIdx] })}
        >
          Edit...
        </Button>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={selectedIdx < 0}
          onClick={() => {
            setTools(tools.filter((t) => t.id !== selectedId));
            setSelectedId(null);
          }}
        >
          <Trash2 size={12} /> Remove
        </Button>
        <Button type="button" size="sm" variant="ghost" disabled={selectedIdx <= 0} onClick={() => setTools(moveItem(tools, selectedIdx, -1))}>
          <ArrowUp size={12} />
        </Button>
        <Button type="button" size="sm" variant="ghost" disabled={selectedIdx < 0 || selectedIdx >= tools.length - 1} onClick={() => setTools(moveItem(tools, selectedIdx, 1))}>
          <ArrowDown size={12} />
        </Button>
        <Button type="button" size="sm" variant="secondary" onClick={() => setTools(getDefaultToolsForPlatform(hostPlatform.value))}>
          Re-Add Defaults
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={handleImport}>
          <Upload size={12} /> Import...
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={handleExport}>
          <Download size={12} /> Export
        </Button>
      </div>

      {editing ? (
        <div style={{ display: "grid", gridTemplateColumns: "1fr 130px 1fr 1fr auto auto", gap: "6px", alignItems: "end", padding: "8px", border: "1px solid var(--color-border)", borderRadius: "var(--radius-sm)" }}>
          <Input label="Name" value={editing.name} onInput={(e) => setEditing({ ...editing, name: (e.target as HTMLInputElement).value })} />
          <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
            <label style={{ fontSize: "12px", fontWeight: 500 }}>Applies To</label>
            <select
              className="wb-input wb-input-sm"
              value={editing.appliesTo}
              onChange={(e) => setEditing({ ...editing, appliesTo: (e.target as HTMLSelectElement).value as ToolEntry["appliesTo"] })}
            >
              <option value="all_files">All files</option>
              <option value="all_dirs">All directories</option>
              <option value="all_entries">All entries</option>
            </select>
          </div>
          <Input label="Command" value={editing.command} onInput={(e) => setEditing({ ...editing, command: (e.target as HTMLInputElement).value })} />
          <Input label="Arguments" value={editing.arguments} onInput={(e) => setEditing({ ...editing, arguments: (e.target as HTMLInputElement).value })} />
          <Button
            type="button"
            size="sm"
            variant="primary"
            disabled={!editing.name.trim() || !editing.command.trim()}
            onClick={() => {
              const exists = tools.some((t) => t.id === editing.id);
              setTools(exists ? tools.map((t) => (t.id === editing.id ? editing : t)) : [...tools, editing]);
              setSelectedId(editing.id);
              setEditing(null);
            }}
          >
            Save
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(null)}>
            Cancel
          </Button>
        </div>
      ) : null}
    </div>
  );
}

function PatternToolsPane({
  title,
  description,
  entries,
  onChange,
  footer,
}: {
  title: string;
  description: string;
  entries: PatternToolEntry[];
  onChange: (next: PatternToolEntry[]) => void;
  footer?: preact.ComponentChildren;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(entries[0]?.id ?? null);
  const [editing, setEditing] = useState<PatternToolEntry | null>(null);
  const idx = entries.findIndex((e) => e.id === selectedId);
  const selected = idx >= 0 ? entries[idx] : null;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
      <h2 style={{ margin: 0, fontSize: "16px", fontWeight: 600 }}>{title}</h2>
      <p style={{ margin: 0, fontSize: "12px", color: "var(--color-text-muted)" }}>{description}</p>

      <div style={{ border: "1px solid var(--color-border)", borderRadius: "var(--radius-sm)", minHeight: "140px", maxHeight: "200px", overflowY: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "12px" }}>
          <thead>
            <tr style={{ borderBottom: "1px solid var(--color-border)", textAlign: "left", color: "var(--color-text-muted)" }}>
              <th style={{ padding: "5px 8px", width: "130px" }}>File Pattern</th>
              <th style={{ padding: "5px 8px" }}>Command</th>
            </tr>
          </thead>
          <tbody>
            {entries.map((entry) => (
              <tr
                key={entry.id}
                onClick={() => setSelectedId(entry.id)}
                style={{ cursor: "pointer", background: selectedId === entry.id ? "var(--wb-row-selected)" : "transparent" }}
              >
                <td style={{ padding: "5px 8px" }}><code>{entry.pattern}</code></td>
                <td style={{ padding: "5px 8px" }}>
                  {entry.builtIn ? (
                    <span style={{ color: "var(--color-text-muted)" }}>{entry.command}</span>
                  ) : (
                    <code>{entry.command} {entry.arguments}</code>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div style={{ display: "flex", gap: "6px" }}>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          onClick={() => setEditing({ id: `pat-${Date.now()}`, pattern: "*.*", command: "", arguments: "${leftFile} ${rightFile}" })}
        >
          <Plus size={12} /> Add...
        </Button>
        <Button type="button" size="sm" variant="secondary" disabled={!selected || selected.builtIn} onClick={() => selected && setEditing({ ...selected })}>
          Edit...
        </Button>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={!selected || selected.builtIn}
          onClick={() => {
            onChange(entries.filter((e) => e.id !== selectedId));
            setSelectedId(entries[0]?.id ?? null);
          }}
        >
          <Trash2 size={12} /> Remove
        </Button>
        <Button type="button" size="sm" variant="ghost" disabled={idx <= 0} onClick={() => onChange(moveItem(entries, idx, -1))}>
          <ArrowUp size={12} />
        </Button>
        <Button type="button" size="sm" variant="ghost" disabled={idx < 0 || idx >= entries.length - 1} onClick={() => onChange(moveItem(entries, idx, 1))}>
          <ArrowDown size={12} />
        </Button>
      </div>

      {editing ? (
        <div style={{ display: "grid", gridTemplateColumns: "110px 1fr 1fr auto auto", gap: "6px", alignItems: "end", padding: "8px", border: "1px solid var(--color-border)", borderRadius: "var(--radius-sm)" }}>
          <Input label="File Pattern" value={editing.pattern} onInput={(e) => setEditing({ ...editing, pattern: (e.target as HTMLInputElement).value })} />
          <Input label="Command" value={editing.command} onInput={(e) => setEditing({ ...editing, command: (e.target as HTMLInputElement).value })} />
          <Input label="Arguments" value={editing.arguments} onInput={(e) => setEditing({ ...editing, arguments: (e.target as HTMLInputElement).value })} />
          <Button
            type="button"
            size="sm"
            variant="primary"
            disabled={!editing.pattern.trim() || !editing.command.trim()}
            onClick={() => {
              const exists = entries.some((e) => e.id === editing.id);
              onChange(exists ? entries.map((e) => (e.id === editing.id ? editing : e)) : [editing, ...entries]);
              setSelectedId(editing.id);
              setEditing(null);
            }}
          >
            Save
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(null)}>
            Cancel
          </Button>
        </div>
      ) : null}

      {footer}
    </div>
  );
}

export function DiffToolsPane({ ext, setExt }: { ext: ExtendedPreferences; setExt: (next: ExtendedPreferences) => void }) {
  const dt = ext.diffTools;
  const patch = (next: Partial<ExtendedPreferences["diffTools"]>) => setExt({ ...ext, diffTools: { ...dt, ...next } });
  return (
    <PatternToolsPane
      title="Diff Tools"
      description="Match file patterns against external diff tools before falling back to the built-in compare dialog."
      entries={dt.entries}
      onChange={(entries) => patch({ entries })}
      footer={
        <div style={{ display: "flex", flexDirection: "column", gap: "6px", paddingTop: "4px" }}>
          <label style={CHECK_ROW_STYLE}>
            <input
              type="checkbox"
              checked={dt.compareWithWorkingTreeEvenIfStaged}
              onChange={(e) => patch({ compareWithWorkingTreeEvenIfStaged: (e.target as HTMLInputElement).checked })}
            />
            <span>Compare with working tree file even if file is staged</span>
          </label>
          <label style={CHECK_ROW_STYLE}>
            <input
              type="checkbox"
              checked={dt.showChooserIfMultiple}
              onChange={(e) => patch({ showChooserIfMultiple: (e.target as HTMLInputElement).checked })}
            />
            <span>Show chooser if multiple diff tools match</span>
          </label>
        </div>
      }
    />
  );
}

export function ConflictSolversPane({ ext, setExt }: { ext: ExtendedPreferences; setExt: (next: ExtendedPreferences) => void }) {
  const cs = ext.conflictSolvers;
  const patch = (next: Partial<ExtendedPreferences["conflictSolvers"]>) => setExt({ ...ext, conflictSolvers: { ...cs, ...next } });
  return (
    <PatternToolsPane
      title="Conflict Solvers"
      description="Configure external 3-way merge tools by file pattern or use the built-in Conflict Solver."
      entries={cs.entries}
      onChange={(entries) => patch({ entries })}
      footer={
        <label style={{ ...CHECK_ROW_STYLE, paddingTop: "4px" }}>
          <input
            type="checkbox"
            checked={cs.showResolveDialogForExternal}
            onChange={(e) => patch({ showResolveDialogForExternal: (e.target as HTMLInputElement).checked })}
          />
          <span>Show confirmation dialog after external conflict solver exits</span>
        </label>
      }
    />
  );
}

export function AiIntegrationPane({ ext, setExt }: { ext: ExtendedPreferences; setExt: (next: ExtendedPreferences) => void }) {
  const ai = ext.ai;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
      <h2 style={{ margin: 0, fontSize: "16px", fontWeight: 600 }}>AI Integration</h2>
      <p style={{ margin: 0, fontSize: "12px", color: "var(--color-text-muted)" }}>
        Connect local Codex or Claude CLI agents to assist with commit message generation.
      </p>
      <label style={CHECK_ROW_STYLE}>
        <input
          type="checkbox"
          checked={ai.enabled}
          onChange={(e) => setExt({ ...ext, ai: { ...ai, enabled: (e.target as HTMLInputElement).checked } })}
        />
        <span>Enable AI integration</span>
      </label>
      <div style={{ display: "flex", flexDirection: "column", gap: "4px", maxWidth: "280px", opacity: ai.enabled ? 1 : 0.6 }}>
        <label htmlFor="pref-ai-provider" style={{ fontSize: "12px", fontWeight: 500 }}>
          Preferred AI Provider
        </label>
        <select
          id="pref-ai-provider"
          className="wb-input wb-input-sm"
          disabled={!ai.enabled}
          value={ai.activeProvider}
          onChange={(e) =>
            setExt({
              ...ext,
              ai: { ...ai, activeProvider: (e.target as HTMLSelectElement).value as "claude" | "codex" },
            })
          }
        >
          <option value="claude">Claude CLI</option>
          <option value="codex">Codex CLI</option>
        </select>
      </div>
    </div>
  );
}

export function CodexPane({ ext, setExt }: { ext: ExtendedPreferences; setExt: (next: ExtendedPreferences) => void }) {
  const codex = ext.ai.codex;
  const [probing, setProbing] = useState(false);
  const patch = (next: Partial<ExtendedPreferences["ai"]["codex"]>) =>
    setExt({ ...ext, ai: { ...ext.ai, codex: { ...codex, ...next } } });

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
      <h2 style={{ margin: 0, fontSize: "16px", fontWeight: 600 }}>Codex</h2>
      <div style={{ display: "flex", gap: "8px", alignItems: "flex-end" }}>
        <div style={{ flex: 1 }}>
          <Input label="Codex Executable" value={codex.path} placeholder="codex" onInput={(e) => patch({ path: (e.target as HTMLInputElement).value })} />
        </div>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={probing}
          onClick={async () => {
            setProbing(true);
            try {
              const res = await api.probeAi();
              if (res.probe.codexPath) {
                patch({ path: res.probe.codexPath, enabled: true });
                pushToast("success", `Detected Codex: ${res.probe.codexPath}`);
              } else {
                pushToast("info", "Codex CLI not found on PATH");
              }
            } finally {
              setProbing(false);
            }
          }}
        >
          <Sparkles size={12} /> Auto-Configure
        </Button>
      </div>
      <Input label="Arguments" value={codex.arguments} onInput={(e) => patch({ arguments: (e.target as HTMLInputElement).value })} />
      <label style={CHECK_ROW_STYLE}>
        <input type="checkbox" checked={codex.dedicatedWorktree} onChange={(e) => patch({ dedicatedWorktree: (e.target as HTMLInputElement).checked })} />
        <span>Use dedicated worktree</span>
      </label>
      <div style={{ display: "flex", flexDirection: "column", gap: "4px", maxWidth: "280px" }}>
        <label style={{ fontSize: "12px", fontWeight: 500 }}>Sandboxing</label>
        <select
          className="wb-input wb-input-sm"
          value={codex.sandboxing}
          onChange={(e) => patch({ sandboxing: (e.target as HTMLSelectElement).value as typeof codex.sandboxing })}
        >
          <option value="none">None</option>
          <option value="workspace_write">Workspace Write</option>
          <option value="workspace_offline">Workspace Write (Offline)</option>
        </select>
      </div>
      <Input label="Container Working Directory" value={codex.containerWorkDir} onInput={(e) => patch({ containerWorkDir: (e.target as HTMLInputElement).value })} />
      <Input label="Cleanup Arguments" value={codex.cleanupArgs} onInput={(e) => patch({ cleanupArgs: (e.target as HTMLInputElement).value })} />
    </div>
  );
}

export function ClaudePane({ ext, setExt }: { ext: ExtendedPreferences; setExt: (next: ExtendedPreferences) => void }) {
  const claude = ext.ai.claude;
  const [probing, setProbing] = useState(false);
  const patch = (next: Partial<ExtendedPreferences["ai"]["claude"]>) =>
    setExt({ ...ext, ai: { ...ext.ai, claude: { ...claude, ...next } } });

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
      <h2 style={{ margin: 0, fontSize: "16px", fontWeight: 600 }}>Claude</h2>
      <div style={{ display: "flex", gap: "8px", alignItems: "flex-end" }}>
        <div style={{ flex: 1 }}>
          <Input label="Claude Executable" value={claude.path} placeholder="claude" onInput={(e) => patch({ path: (e.target as HTMLInputElement).value })} />
        </div>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={probing}
          onClick={async () => {
            setProbing(true);
            try {
              const res = await api.probeAi();
              if (res.probe.claudePath) {
                patch({ path: res.probe.claudePath, enabled: true });
                pushToast("success", `Detected Claude: ${res.probe.claudePath}`);
              } else {
                pushToast("info", "Claude CLI not found on PATH");
              }
            } finally {
              setProbing(false);
            }
          }}
        >
          <Sparkles size={12} /> Auto-Configure
        </Button>
      </div>
      <Input label="New Session Arguments" value={claude.newArguments} onInput={(e) => patch({ newArguments: (e.target as HTMLInputElement).value })} />
      <Input label="Resume Session Arguments" value={claude.resumeArguments} onInput={(e) => patch({ resumeArguments: (e.target as HTMLInputElement).value })} />
      <label style={CHECK_ROW_STYLE}>
        <input type="checkbox" checked={claude.dedicatedWorktree} onChange={(e) => patch({ dedicatedWorktree: (e.target as HTMLInputElement).checked })} />
        <span>Use dedicated worktree</span>
      </label>
      <div style={{ display: "flex", flexDirection: "column", gap: "4px", maxWidth: "280px" }}>
        <label style={{ fontSize: "12px", fontWeight: 500 }}>Sandboxing</label>
        <select
          className="wb-input wb-input-sm"
          value={claude.sandboxing}
          onChange={(e) => patch({ sandboxing: (e.target as HTMLSelectElement).value as typeof claude.sandboxing })}
        >
          <option value="none">None</option>
          <option value="workspace_write">Workspace Write</option>
          <option value="workspace_offline">Workspace Write (Offline)</option>
        </select>
      </div>
      <Input label="Cleanup Arguments" value={claude.cleanupArgs} onInput={(e) => patch({ cleanupArgs: (e.target as HTMLInputElement).value })} />
    </div>
  );
}

export function ProxyPane({ ext, setExt }: { ext: ExtendedPreferences; setExt: (next: ExtendedPreferences) => void }) {
  const p = ext.proxy;
  const patch = (next: Partial<ExtendedPreferences["proxy"]>) => setExt({ ...ext, proxy: { ...p, ...next } });

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
      <h2 style={{ margin: 0, fontSize: "16px", fontWeight: 600 }}>Proxy</h2>
      <p style={{ margin: 0, fontSize: "12px", color: "var(--color-text-muted)" }}>
        Configure HTTP(S) proxy settings for hosting APIs and Git remote operations.
      </p>
      {(
        [
          ["none", "No proxy"],
          ["system", "Use system proxy settings"],
          ["manual", "Use following proxy:"],
        ] as const
      ).map(([val, label]) => (
        <label key={val} style={CHECK_ROW_STYLE}>
          <input type="radio" name="pref-proxy-mode" checked={p.mode === val} onChange={() => patch({ mode: val })} />
          <span>{label}</span>
        </label>
      ))}
      <div style={{ display: "flex", flexDirection: "column", gap: "8px", paddingLeft: "22px", opacity: p.mode === "manual" ? 1 : 0.55 }}>
        <div style={{ display: "grid", gridTemplateColumns: "2fr 100px", gap: "8px" }}>
          <Input label="Host" disabled={p.mode !== "manual"} value={p.host} placeholder="proxy.company.local" onInput={(e) => patch({ host: (e.target as HTMLInputElement).value })} />
          <Input
            type="number"
            label="Port"
            disabled={p.mode !== "manual"}
            value={String(p.port)}
            onInput={(e) => patch({ port: Number((e.target as HTMLInputElement).value) || 8080 })}
          />
        </div>
        <label style={CHECK_ROW_STYLE}>
          <input type="checkbox" disabled={p.mode !== "manual"} checked={p.useAuth} onChange={(e) => patch({ useAuth: (e.target as HTMLInputElement).checked })} />
          <span>Proxy requires authentication</span>
        </label>
        <Input label="Username" disabled={p.mode !== "manual" || !p.useAuth} value={p.username} onInput={(e) => patch({ username: (e.target as HTMLInputElement).value })} />
      </div>
    </div>
  );
}

export function UpdatesPane({ ext, setExt }: { ext: ExtendedPreferences; setExt: (next: ExtendedPreferences) => void }) {
  const u = ext.updates;
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<UpdateCheckResult | null>(null);
  const [checkError, setCheckError] = useState<string | null>(null);
  const patch = (next: Partial<ExtendedPreferences["updates"]>) => setExt({ ...ext, updates: { ...u, ...next } });

  const handleCheck = async () => {
    setChecking(true);
    setCheckError(null);
    try {
      const res = await api.checkUpdates(false);
      setResult(res.update);
      patch({ lastCheckedIso: new Date().toISOString().slice(0, 10) });
      if (res.update.updateAvailable) {
        pushToast("info", `rsgit ${res.update.latestVersion} is available (current: ${res.update.currentVersion})`);
      } else {
        pushToast("success", `${APP_NAME_WITH_VERSION} is up to date`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to check for updates";
      setCheckError(msg);
      pushToast("error", msg);
    } finally {
      setChecking(false);
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
      <h2 style={{ margin: 0, fontSize: "16px", fontWeight: 600 }}>rsgit Updates</h2>
      <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
        {(
          [
            ["auto", "Check automatically on startup"],
            ["check_only", "Check for updates manually only"],
            ["disabled", "Do not check for updates"],
          ] as const
        ).map(([val, label]) => (
          <label key={val} style={CHECK_ROW_STYLE}>
            <input type="radio" name="pref-updates-mode" checked={u.mode === val} onChange={() => patch({ mode: val })} />
            <span>{label}</span>
          </label>
        ))}
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: "4px", maxWidth: "280px" }}>
        <label style={{ fontSize: "12px", fontWeight: 500 }}>Install Location</label>
        <select
          className="wb-input wb-input-sm"
          value={u.installMode}
          onChange={(e) => patch({ installMode: (e.target as HTMLSelectElement).value as typeof u.installMode })}
        >
          <option value="user_dir">User portable / app directory</option>
          <option value="in_place">In-place binary directory</option>
        </select>
      </div>
      <label style={CHECK_ROW_STYLE}>
        <input type="checkbox" checked={u.notifyAnnouncements} onChange={(e) => patch({ notifyAnnouncements: (e.target as HTMLInputElement).checked })} />
        <span>Notify about release notes and announcements</span>
      </label>
      <div style={{ display: "flex", alignItems: "center", gap: "10px", fontSize: "12px" }}>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={checking}
          onClick={() => void handleCheck()}
        >
          {checking ? "Checking..." : "Check Now"}
        </Button>
        <span style={{ color: "var(--color-text-muted)" }}>Last checked: {u.lastCheckedIso}</span>
      </div>
      {checkError ? (
        <div style={{ padding: "8px 10px", border: "1px solid var(--color-danger)", borderRadius: "var(--radius-sm)", fontSize: "12px", color: "var(--color-danger)" }}>
          {checkError}
        </div>
      ) : null}
      {result ? (
        <div style={{ padding: "10px 12px", border: "1px solid var(--color-border)", borderRadius: "var(--radius-sm)", background: "var(--color-surface)", fontSize: "12px", display: "flex", flexDirection: "column", gap: "6px" }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" }}>
            <strong>
              {result.updateAvailable
                ? `Update available: rsgit v${result.latestVersion}`
                : `Up to date (v${result.currentVersion})`}
            </strong>
            <StatusPill tone={result.updateAvailable ? "accent" : "success"}>
              {result.updateAvailable ? `v${result.latestVersion}` : "Latest"}
            </StatusPill>
          </div>
          {result.releaseNotes ? (
            <div style={{ color: "var(--color-text-muted)", whiteSpace: "pre-wrap", maxHeight: "96px", overflowY: "auto" }}>
              {result.releaseNotes}
            </div>
          ) : null}
          {result.sha256 ? (
            <div className="wb-mono" style={{ fontSize: "10.5px", color: "var(--color-text-muted)", overflowWrap: "anywhere" }}>
              SHA-256: {result.sha256}
            </div>
          ) : null}
          <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
            {result.updateAvailable && result.downloadUrl ? (
              <a
                href={result.downloadUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="wb-btn wb-btn-sm wb-btn-primary"
                style={{ textDecoration: "none" }}
              >
                Download {result.assetName || "Release"}
              </a>
            ) : null}
            <a
              href={result.releaseUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="wb-btn wb-btn-sm wb-btn-secondary"
              style={{ textDecoration: "none" }}
            >
              View Release Notes
            </a>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function PrivacyPane({ ext, setExt }: { ext: ExtendedPreferences; setExt: (next: ExtendedPreferences) => void }) {
  const pr = ext.privacy;
  const patch = (next: Partial<ExtendedPreferences["privacy"]>) => setExt({ ...ext, privacy: { ...pr, ...next } });

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
      <h2 style={{ margin: 0, fontSize: "16px", fontWeight: 600 }}>Privacy</h2>
      <p style={{ margin: 0, fontSize: "12px", color: "var(--color-text-muted)" }}>
        rsgit runs completely locally on your workstation and sends no background telemetry by default.
      </p>
      <label style={CHECK_ROW_STYLE}>
        <input type="checkbox" checked={pr.sendUsageStats} onChange={(e) => patch({ sendUsageStats: (e.target as HTMLInputElement).checked })} />
        <span>Record local usage statistics (never uploaded unless explicitly exported)</span>
      </label>
      <label style={CHECK_ROW_STYLE}>
        <input type="checkbox" checked={pr.redactPathsInLogs} onChange={(e) => patch({ redactPathsInLogs: (e.target as HTMLInputElement).checked })} />
        <span>Redact absolute local filesystem paths in command output logs</span>
      </label>
      <div>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          onClick={() => {
            persistUiSetting("hl.recentQueries", []);
            pushToast("success", "Cleared local search history");
          }}
        >
          Clear Local Search History
        </Button>
      </div>
    </div>
  );
}

export function LowLevelPropertiesPane({
  ext,
  setExt,
}: {
  ext: ExtendedPreferences;
  setExt: (next: ExtendedPreferences) => void;
}) {
  const [filter, setFilter] = useState("");
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [editVal, setEditVal] = useState("");

  const q = filter.trim().toLowerCase();
  const visible = useMemo(() => {
    return LOW_LEVEL_PROPERTIES.filter((prop) => {
      const isModified = Object.prototype.hasOwnProperty.call(ext.lowLevel, prop.key);
      if (!q) return isModified;
      return prop.key.toLowerCase().includes(q) || prop.description.toLowerCase().includes(q);
    });
  }, [q, ext.lowLevel]);

  const setProp = (key: string, value: string | null) => {
    const next = { ...ext.lowLevel };
    if (value === null) {
      delete next[key];
    } else {
      next[key] = value;
    }
    setExt({ ...ext, lowLevel: next });
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
      <h2 style={{ margin: 0, fontSize: "16px", fontWeight: 600 }}>Low-level Properties</h2>
      <div
        style={{
          padding: "8px 10px",
          borderRadius: "var(--radius-sm)",
          border: "1px solid var(--color-warning)",
          background: "var(--color-surface-elevated)",
          fontSize: "11.5px",
          color: "var(--color-text)",
        }}
      >
        Changing these low-level properties can affect performance or safety. Changed properties marked with <code>*</code> require a restart.
      </div>

      <Input
        label="Filter"
        value={filter}
        placeholder="Type to search low-level properties (e.g. commit, wordWrap, loose)..."
        onInput={(e) => setFilter((e.target as HTMLInputElement).value)}
      />

      <div style={{ border: "1px solid var(--color-border)", borderRadius: "var(--radius-sm)", minHeight: "170px", maxHeight: "230px", overflowY: "auto" }}>
        {visible.length === 0 ? (
          <div style={{ padding: "24px 12px", textAlign: "center", fontSize: "12px", color: "var(--color-text-muted)" }}>
            {!q ? "No modified low-level properties. Start searching by typing." : "No matching properties."}
          </div>
        ) : (
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "12px" }}>
            <thead>
              <tr style={{ borderBottom: "1px solid var(--color-border)", textAlign: "left", color: "var(--color-text-muted)" }}>
                <th style={{ padding: "5px 8px" }}>Property</th>
                <th style={{ padding: "5px 8px", width: "90px" }}>Value</th>
                <th style={{ padding: "5px 8px", width: "110px" }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((prop) => {
                const modified = Object.prototype.hasOwnProperty.call(ext.lowLevel, prop.key);
                const val = modified ? ext.lowLevel[prop.key] : prop.defaultValue;
                return (
                  <tr key={prop.key} style={{ borderBottom: "1px solid var(--color-border)" }}>
                    <td style={{ padding: "5px 8px" }}>
                      <div style={{ fontWeight: modified ? 600 : 500 }}>
                        <code>{prop.key}{prop.requiresRestart ? "*" : ""}</code>{" "}
                        {modified ? <StatusPill tone="accent">Modified</StatusPill> : null}
                      </div>
                      <div style={{ fontSize: "11px", color: "var(--color-text-muted)" }}>{prop.description}</div>
                    </td>
                    <td style={{ padding: "5px 8px" }}>
                      {editingKey === prop.key ? (
                        <input
                          ref={(el) => {
                            if (el && document.activeElement !== el) el.focus();
                          }}
                          className="wb-input wb-input-sm"
                          value={editVal}
                          onInput={(e) => setEditVal((e.target as HTMLInputElement).value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              setProp(prop.key, editVal.trim());
                              setEditingKey(null);
                            } else if (e.key === "Escape") {
                              setEditingKey(null);
                            }
                          }}
                        />
                      ) : (
                        <code>{val}</code>
                      )}
                    </td>
                    <td style={{ padding: "4px 8px", display: "flex", gap: "4px" }}>
                      {editingKey === prop.key ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="primary"
                          onClick={() => {
                            setProp(prop.key, editVal.trim());
                            setEditingKey(null);
                          }}
                        >
                          Save
                        </Button>
                      ) : (
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          onClick={() => {
                            setEditingKey(prop.key);
                            setEditVal(val);
                          }}
                        >
                          Edit
                        </Button>
                      )}
                      {modified ? (
                        <Button type="button" size="sm" variant="ghost" onClick={() => setProp(prop.key, null)}>
                          <RotateCcw size={12} />
                        </Button>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
