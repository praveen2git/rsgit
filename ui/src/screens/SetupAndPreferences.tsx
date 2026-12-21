import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { ChevronDown, ChevronRight, Search, Settings, X } from "lucide-preact";
import { api } from "../api/client";
import {
  accentPreset,
  activeScreen,
  applyAccentColors,
  applyTheme,
  customAccentHex,
  diffLayout,
  diffWordWrap,
  preferences,
  preferencesModalOpen,
  pushToast,
  setAccentPreset,
  type AccentPresetId,
  type HostingAccount,
  type UserPreferences,
} from "../state/store";
import {
  extendedPrefs,
  preferencesInitialCategory,
  saveExtendedPreferences,
  type ExtendedPreferences,
} from "../state/extendedPreferences";
import { Button, Input, StatusPill } from "../components/Primitives";
import { PREF_TREE, type PrefCategoryId } from "./preferences/PreferencesCatalog";
import {
  BackgroundCommandsPane,
  CommandsPane,
  LogAndWorkingTreePane,
  LogPane,
  MainWindowPane,
  StandardWindowPane,
} from "./preferences/PanesCommandsAndWindow";
import {
  AuthenticationPane,
  GitConfigPane,
  GitExecutablePane,
  type GlobalGitConfigState,
} from "./preferences/PanesGitAndAuth";
import {
  BuiltInTextEditorsPane,
  KeyboardShortcutsPane,
  SpellCheckerPane,
  UserInterfacePane,
} from "./preferences/PanesUiAndEditors";
import {
  AiIntegrationPane,
  ClaudePane,
  CodexPane,
  ConflictSolversPane,
  DiffToolsPane,
  HostingProvidersPane,
  LowLevelPropertiesPane,
  PrivacyPane,
  ProxyPane,
  ToolsPane,
  UpdatesPane,
} from "./preferences/PanesToolsAiAndSystem";

const DEFAULT_CORE_PREFS: UserPreferences = {
  startupWindow: "standard",
  gitPath: "git",
  sshClient: "system",
  diffLayout: "side_by_side",
  diffWordWrap: true,
  moveDetection: true,
  theme: "system",
};

function FirstRunWizard() {
  const [form, setForm] = useState<UserPreferences>(preferences.value ?? DEFAULT_CORE_PREFS);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api
      .getPreferences()
      .then((res) => {
        preferences.value = res.preferences;
        setForm(res.preferences);
      })
      .catch(() => {});
  }, []);

  const handleFinish = async (e: Event) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await api.updatePreferences(form);
      preferences.value = res.preferences;
      diffLayout.value = res.preferences.diffLayout;
      diffWordWrap.value = res.preferences.diffWordWrap;
      applyTheme(res.preferences.theme);
      pushToast("success", "Setup completed");
      activeScreen.value =
        res.preferences.startupWindow === "log"
          ? "S06"
          : res.preferences.startupWindow === "working_tree"
          ? "S05"
          : "S04";
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : "Failed to save setup");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div style={{ flex: 1, padding: "var(--space-6)", overflowY: "auto" }}>
      <div style={{ maxWidth: "620px", margin: "0 auto" }}>
        <form
          onSubmit={handleFinish}
          style={{
            background: "var(--color-surface)",
            border: "1px solid var(--color-border)",
            borderRadius: "var(--radius-md)",
            padding: "var(--space-5)",
            display: "flex",
            flexDirection: "column",
            gap: "var(--space-4)",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <div style={{ display: "flex", alignItems: "center", gap: "var(--space-2)" }}>
              <Settings size={18} />
              <h1 style={{ margin: 0, fontSize: "var(--text-xl)" }}>First-Run Setup Wizard (S01)</h1>
            </div>
            <StatusPill>Step 1 of 1</StatusPill>
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-1)" }}>
            <label htmlFor="wizard-startup-window" style={{ fontSize: "var(--text-sm)", fontWeight: 500 }}>
              Default Startup Window
            </label>
            <select
              id="wizard-startup-window"
              className="wb-input wb-input-md"
              value={form.startupWindow}
              onChange={(e) =>
                setForm({
                  ...form,
                  startupWindow: (e.target as HTMLSelectElement).value as UserPreferences["startupWindow"],
                })
              }
            >
              <option value="standard">Standard Window (tabs + files + diff + commit)</option>
              <option value="log">Log / Graph Window</option>
              <option value="working_tree">Working Tree Window</option>
            </select>
          </div>

          <Input
            label="Git Executable Path"
            value={form.gitPath}
            onInput={(e) => setForm({ ...form, gitPath: (e.target as HTMLInputElement).value })}
          />

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "var(--space-3)" }}>
            <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-1)" }}>
              <label htmlFor="wizard-ssh-client" style={{ fontSize: "var(--text-sm)", fontWeight: 500 }}>
                SSH Client
              </label>
              <select
                id="wizard-ssh-client"
                className="wb-input wb-input-md"
                value={form.sshClient}
                onChange={(e) =>
                  setForm({
                    ...form,
                    sshClient: (e.target as HTMLSelectElement).value as UserPreferences["sshClient"],
                  })
                }
              >
                <option value="system">System SSH</option>
                <option value="openssh">OpenSSH</option>
                <option value="putty">PuTTY / Pageant</option>
              </select>
            </div>

            <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-1)" }}>
              <label htmlFor="wizard-theme" style={{ fontSize: "var(--text-sm)", fontWeight: 500 }}>
                Color Theme
              </label>
              <select
                id="wizard-theme"
                className="wb-input wb-input-md"
                value={form.theme}
                onChange={(e) => {
                  const nextTheme = (e.target as HTMLSelectElement).value as UserPreferences["theme"];
                  setForm({ ...form, theme: nextTheme });
                  applyTheme(nextTheme);
                }}
              >
                <option value="system">Follow System</option>
                <option value="light">Light</option>
                <option value="dark">Dark</option>
              </select>
            </div>
          </div>

          <div style={{ display: "flex", gap: "var(--space-4)", fontSize: "var(--text-sm)" }}>
            <label style={{ display: "flex", alignItems: "center", gap: "var(--space-2)" }}>
              <input
                type="checkbox"
                checked={form.diffWordWrap}
                onChange={(e) => setForm({ ...form, diffWordWrap: (e.target as HTMLInputElement).checked })}
              />
              <span>Word-wrap long diff lines</span>
            </label>
            <label style={{ display: "flex", alignItems: "center", gap: "var(--space-2)" }}>
              <input
                type="checkbox"
                checked={form.moveDetection}
                onChange={(e) => setForm({ ...form, moveDetection: (e.target as HTMLInputElement).checked })}
              />
              <span>Detect moved/copied lines</span>
            </label>
          </div>

          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <Button type="button" variant="ghost" onClick={() => (activeScreen.value = "S02")}>
              Skip to Repositories
            </Button>
            <Button type="submit" variant="primary" disabled={saving}>
              {saving ? "Saving..." : "Finish Setup & Open Workspace"}
            </Button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function PreferencesModal({ onClose }: { onClose: () => void }) {
  const initialCat = (PREF_TREE.some((n) => n.id === preferencesInitialCategory.value)
    ? preferencesInitialCategory.value
    : "main_window") as PrefCategoryId;

  const [activeCat, setActiveCat] = useState<PrefCategoryId>(initialCat);
  const [search, setSearch] = useState("");
  const [expanded, setExpanded] = useState<Record<string, boolean>>({
    commands: true,
    log_wt_window: true,
    user_interface: true,
    tools: true,
    ai_integration: true,
  });

  const [core, setCore] = useState<UserPreferences>(() => ({
    ...(preferences.value ?? DEFAULT_CORE_PREFS),
  }));
  const [ext, setExt] = useState<ExtendedPreferences>(() =>
    JSON.parse(JSON.stringify(extendedPrefs.value)) as ExtendedPreferences
  );
  const [draftAccent, setDraftAccent] = useState<AccentPresetId>(accentPreset.value);
  const [draftCustomHex, setDraftCustomHex] = useState<string>(customAccentHex.value);
  const [gitCfg, setGitCfg] = useState<GlobalGitConfigState | null>(null);
  const [gitCfgDirty, setGitCfgDirty] = useState(false);
  const [gitCfgLoading, setGitCfgLoading] = useState(true);
  const [accounts, setAccounts] = useState<HostingAccount[]>([]);
  const [saving, setSaving] = useState(false);

  const initialSnapshotRef = useRef({
    theme: preferences.value?.theme ?? "system",
    accent: accentPreset.value,
    customHex: customAccentHex.value,
  });

  const loadHosting = () => {
    api.listHosting().then((r) => setAccounts(r.accounts)).catch(() => {});
  };

  useEffect(() => {
    api
      .getPreferences()
      .then((res) => {
        preferences.value = res.preferences;
        setCore(res.preferences);
        initialSnapshotRef.current.theme = res.preferences.theme;
      })
      .catch(() => {});
    api
      .getGlobalGitConfig()
      .then((res) => setGitCfg(res.config))
      .catch(() => {})
      .finally(() => setGitCfgLoading(false));
    loadHosting();
  }, []);

  useEffect(() => {
    const cat = preferencesInitialCategory.value as PrefCategoryId;
    if (PREF_TREE.some((n) => n.id === cat)) {
      setActiveCat(cat);
    }
  }, [preferencesInitialCategory.value]);

  const handleCancel = () => {
    applyTheme(initialSnapshotRef.current.theme);
    setAccentPreset(initialSnapshotRef.current.accent, initialSnapshotRef.current.customHex);
    onClose();
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        handleCancel();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const handleOk = async () => {
    setSaving(true);
    try {
      const res = await api.updatePreferences(core);
      preferences.value = res.preferences;
      diffLayout.value = res.preferences.diffLayout;
      diffWordWrap.value = res.preferences.diffWordWrap;
      applyTheme(res.preferences.theme);
      setAccentPreset(draftAccent, draftCustomHex);
      saveExtendedPreferences(ext);
      if (gitCfg && gitCfgDirty) {
        await api.updateGlobalGitConfig(gitCfg);
      }
      pushToast("success", "Preferences saved");
      onClose();
    } catch (err) {
      pushToast("error", err instanceof Error ? err.message : "Failed to save preferences");
    } finally {
      setSaving(false);
    }
  };

  const handleSelectAccent = (id: AccentPresetId, hex?: string) => {
    setDraftAccent(id);
    if (hex) setDraftCustomHex(hex);
    const root = document.documentElement;
    // Live preview without persisting until OK
    accentPreset.value = id;
    if (hex) customAccentHex.value = hex;
    applyAccentColors();
    void root;
  };

  const handleSelectTheme = (theme: UserPreferences["theme"]) => {
    applyTheme(theme);
  };

  const childMap = useMemo(() => {
    const map = new Map<string, PrefCategoryId[]>();
    for (const node of PREF_TREE) {
      if (node.parentId) {
        const list = map.get(node.parentId) ?? [];
        list.push(node.id);
        map.set(node.parentId, list);
      }
    }
    return map;
  }, []);

  const matchingIds = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return null;
    const direct = new Set(
      PREF_TREE.filter(
        (n) => n.label.toLowerCase().includes(q) || n.keywords.toLowerCase().includes(q)
      ).map((n) => n.id)
    );
    const withAncestors = new Set<PrefCategoryId>(direct);
    for (const id of direct) {
      let cur = PREF_TREE.find((n) => n.id === id);
      while (cur?.parentId) {
        withAncestors.add(cur.parentId);
        cur = PREF_TREE.find((n) => n.id === cur!.parentId);
      }
    }
    return withAncestors;
  }, [search]);

  const visibleNodes = useMemo(() => {
    return PREF_TREE.filter((node) => {
      if (matchingIds) return matchingIds.has(node.id);
      if (!node.parentId) return true;
      let curParent: PrefCategoryId | undefined = node.parentId;
      while (curParent) {
        if (!expanded[curParent]) return false;
        curParent = PREF_TREE.find((n) => n.id === curParent)?.parentId;
      }
      return true;
    });
  }, [expanded, matchingIds]);

  const renderActivePane = () => {
    switch (activeCat) {
      case "main_window":
        return (
          <MainWindowPane
            core={core}
            setCore={setCore}
            ext={ext}
            setExt={setExt}
            onLaunchWizard={() => {
              onClose();
              activeScreen.value = "S01";
            }}
          />
        );
      case "commands":
        return <CommandsPane ext={ext} setExt={setExt} />;
      case "standard_window":
        return <StandardWindowPane ext={ext} setExt={setExt} />;
      case "log_wt_window":
        return <LogAndWorkingTreePane ext={ext} setExt={setExt} />;
      case "log":
        return <LogPane ext={ext} setExt={setExt} />;
      case "background_commands":
        return <BackgroundCommandsPane ext={ext} setExt={setExt} />;
      case "git_executable":
        return <GitExecutablePane core={core} setCore={setCore} ext={ext} setExt={setExt} />;
      case "git_config":
        return (
          <GitConfigPane
            gitCfg={gitCfg}
            setGitCfg={(next) => {
              setGitCfg(next);
              setGitCfgDirty(true);
            }}
            loading={gitCfgLoading}
          />
        );
      case "authentication":
        return <AuthenticationPane core={core} setCore={setCore} />;
      case "user_interface":
        return (
          <UserInterfacePane
            core={core}
            setCore={setCore}
            ext={ext}
            setExt={setExt}
            draftAccent={draftAccent}
            draftCustomHex={draftCustomHex}
            onSelectAccent={handleSelectAccent}
            onSelectTheme={handleSelectTheme}
          />
        );
      case "text_editors":
        return <BuiltInTextEditorsPane core={core} setCore={setCore} ext={ext} setExt={setExt} />;
      case "spell_checker":
        return <SpellCheckerPane ext={ext} setExt={setExt} />;
      case "keyboard_shortcuts":
        return <KeyboardShortcutsPane ext={ext} setExt={setExt} />;
      case "hosting_providers":
        return <HostingProvidersPane accounts={accounts} onReload={loadHosting} />;
      case "tools":
        return <ToolsPane ext={ext} setExt={setExt} />;
      case "diff_tools":
        return <DiffToolsPane ext={ext} setExt={setExt} />;
      case "conflict_solvers":
        return <ConflictSolversPane ext={ext} setExt={setExt} />;
      case "ai_integration":
        return <AiIntegrationPane ext={ext} setExt={setExt} />;
      case "codex":
        return <CodexPane ext={ext} setExt={setExt} />;
      case "claude":
        return <ClaudePane ext={ext} setExt={setExt} />;
      case "proxy":
        return <ProxyPane ext={ext} setExt={setExt} />;
      case "updates":
        return <UpdatesPane ext={ext} setExt={setExt} />;
      case "privacy":
        return <PrivacyPane ext={ext} setExt={setExt} />;
      case "low_level":
        return <LowLevelPropertiesPane ext={ext} setExt={setExt} />;
    }
  };

  return (
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 1200,
        background: "rgba(15, 23, 42, 0.52)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "20px",
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) handleCancel();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="pref-modal-title"
        style={{
          width: "min(920px, 96vw)",
          height: "min(640px, 90vh)",
          background: "var(--color-surface)",
          border: "1px solid var(--color-border)",
          borderRadius: "var(--radius-md)",
          boxShadow: "0 18px 50px rgba(0,0,0,0.35)",
          display: "flex",
          flexDirection: "column",
          overflow: "hidden",
        }}
      >
        {/* Top Dialog Header + Global Search */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: "12px",
            padding: "8px 14px",
            borderBottom: "1px solid var(--color-border)",
            background: "var(--color-surface-elevated)",
          }}
        >
          <Settings size={15} style={{ color: "var(--color-accent)", flexShrink: 0 }} />
          <h1 id="pref-modal-title" style={{ margin: 0, fontSize: "14px", fontWeight: 600 }}>
            Preferences & Settings (S14)
          </h1>
          <div style={{ flex: 1 }} />
          <div style={{ position: "relative", width: "240px" }}>
            <Search
              size={13}
              style={{
                position: "absolute",
                left: "8px",
                top: "50%",
                transform: "translateY(-50%)",
                color: "var(--color-text-muted)",
                pointerEvents: "none",
              }}
            />
            <input
              type="search"
              aria-label="Search preferences"
              className="wb-input wb-input-sm"
              style={{ width: "100%", paddingLeft: "26px" }}
              placeholder="Search"
              value={search}
              onInput={(e) => {
                const nextQ = (e.target as HTMLInputElement).value;
                setSearch(nextQ);
                const q = nextQ.trim().toLowerCase();
                if (q) {
                  const firstMatch = PREF_TREE.find(
                    (n) => n.label.toLowerCase().includes(q) || n.keywords.toLowerCase().includes(q)
                  );
                  if (firstMatch) setActiveCat(firstMatch.id);
                }
              }}
            />
          </div>
          <button
            type="button"
            className="wb-btn wb-btn-ghost wb-btn-sm"
            aria-label="Close preferences"
            onClick={handleCancel}
          >
            <X size={14} />
          </button>
        </div>

        {/* 2-Pane Body */}
        <div style={{ flex: 1, minHeight: 0, display: "flex" }}>
          <nav
            aria-label="Preference categories"
            style={{
              width: "242px",
              flexShrink: 0,
              borderRight: "1px solid var(--color-border)",
              background: "var(--color-surface-elevated)",
              overflowY: "auto",
              padding: "6px",
              display: "flex",
              flexDirection: "column",
              gap: "1px",
            }}
          >
            {visibleNodes.map((node) => {
              const hasChildren = (childMap.get(node.id)?.length ?? 0) > 0;
              const isExpanded = Boolean(matchingIds || expanded[node.id]);
              const isSelected = activeCat === node.id;
              return (
                <div
                  key={node.id}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    paddingLeft: `${node.depth * 14 + 4}px`,
                    borderRadius: "var(--radius-sm)",
                    background: isSelected ? "var(--color-accent)" : "transparent",
                    color: isSelected ? "var(--color-on-accent)" : "var(--color-text)",
                  }}
                >
                  {hasChildren ? (
                    <button
                      type="button"
                      aria-label={`Toggle ${node.label}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        setExpanded({ ...expanded, [node.id]: !expanded[node.id] });
                      }}
                      style={{
                        border: "none",
                        background: "transparent",
                        color: "inherit",
                        padding: "3px 2px",
                        display: "inline-flex",
                        alignItems: "center",
                        cursor: "pointer",
                      }}
                    >
                      {isExpanded ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                    </button>
                  ) : (
                    <span style={{ width: "16px", flexShrink: 0 }} />
                  )}
                  <button
                    type="button"
                    onClick={() => setActiveCat(node.id)}
                    style={{
                      flex: 1,
                      textAlign: "left",
                      border: "none",
                      background: "transparent",
                      color: "inherit",
                      padding: "4px 6px",
                      fontSize: "12px",
                      fontWeight: isSelected ? 600 : 400,
                      cursor: "pointer",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {node.label}
                  </button>
                </div>
              );
            })}
          </nav>

          <div style={{ flex: 1, minWidth: 0, overflowY: "auto", padding: "14px 18px" }}>
            {renderActivePane()}
          </div>
        </div>

        {/* Footer */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            padding: "8px 14px",
            borderTop: "1px solid var(--color-border)",
            background: "var(--color-surface-elevated)",
            fontSize: "11.5px",
          }}
        >
          <span style={{ color: "var(--color-text-muted)" }}>*) requires restart</span>
          <div style={{ display: "flex", gap: "8px" }}>
            <Button type="button" size="sm" variant="primary" disabled={saving} onClick={handleOk}>
              {saving ? "Saving..." : "OK"}
            </Button>
            <Button type="button" size="sm" variant="secondary" onClick={handleCancel}>
              Cancel
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function SetupAndPreferences({ isWizard = false }: { isWizard?: boolean }) {
  if (isWizard) {
    return <FirstRunWizard />;
  }
  return (
    <PreferencesModal
      onClose={() => {
        preferencesModalOpen.value = false;
        if (activeScreen.value === "S14") {
          activeScreen.value = "S04";
        }
      }}
    />
  );
}
