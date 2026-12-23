import { render } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import "./index.css";
import { api, connectRepoEvents, repoRead } from "./api/client";
import { initSessionTokenFromHash, logWindowTarget, sessionToken, setManualToken } from "./state/auth";
import {
  activeRepoId,
  activeScreen,
  applyAccentColors,
  applyTheme,
  diffData,
  diffLayout,
  diffLoading,
  diffScope,
  diffWordWrap,
  emitUiTrigger,
  graphBranchFilter,
  graphSearchQuery,
  hasFolderPicker,
  hostPlatform,
  hydrateUiSettings,
  journalOptions,
  nextGraphReqSeq,
  openTabIds,
  persistUiSetting,
  preferences,
  preferencesModalOpen,
  pushToast,
  refsSummary,
  registerSettingsPersistence,
  repoGroups,
  repoStashes,
  repoStatus,
  repoWorktrees,
  repositories,
  selectedDiffLineKeys,
  selectedFilePath,
  statusError,
  statusLoading,
  updateGraphRingBuffer,
  type ScreenId,
} from "./state/store";
import { installAutoTooltips } from "./utils/tooltip";
import { Button, Input } from "./components/Primitives";
import { Shell } from "./components/Shell";
import { BlameWindow } from "./screens/BlameWindow";
import { ConflictSolver } from "./screens/ConflictSolver";
import { LogGraphWindow } from "./screens/LogGraphWindow";
import { PullRequestsView } from "./screens/PullRequestsView";
import { RepositoriesView } from "./screens/RepositoriesView";
import { SetupAndPreferences } from "./screens/SetupAndPreferences";
import { StandardWindow } from "./screens/StandardWindow";
import { StashesView } from "./screens/StashesView";
import { StubScreen } from "./screens/StubScreens";
import { WorkingTreeWindow } from "./screens/WorkingTreeWindow";
import {
  applyEditorPreferencesCss,
  applyPlatformToolDefaults,
  extendedPrefs,
  mergeExtendedPreferences,
} from "./state/extendedPreferences";

initSessionTokenFromHash();
installAutoTooltips();
applyAccentColors();
applyEditorPreferencesCss(extendedPrefs.value);

function App() {
  const [cloneModalOpen, setCloneModalOpen] = useState(false);
  const [manualTokInput, setManualTokInput] = useState("");
  const settingsHydratedRef = useRef(false);

  const loadRepos = (q?: string) => {
    if (!sessionToken.value) return;
    api
      .listRepos(q)
      .then((res) => {
        repoGroups.value = res.groups;
        repositories.value = res.repositories;
      })
      .catch((err) => {
        pushToast("error", err instanceof Error ? err.message : "Failed to load repositories");
      });
  };

  const loadStatusAndRefs = (repoId: string) => {
    if (!repoStatus.value) statusLoading.value = true;
    statusError.value = null;
    const seq = nextGraphReqSeq();
    return repoRead(repoId, () =>
      Promise.all([
        api.getStatus(repoId),
        api.getRefs(repoId),
        api.getGraph(
          repoId,
          0,
          journalOptions.value.commitLimit,
          graphSearchQuery.value || undefined,
          graphBranchFilter.value || undefined,
          journalOptions.value.showIncomingCommits,
          journalOptions.value.compactHistory
        ),
        api.listStashes(repoId).catch(() => ({ stashes: [] })),
        api.listWorktrees(repoId).catch(() => ({ worktrees: [] })),
      ])
    )
      .then(([st, refs, graph, stashesRes, wtRes]) => {
        repoStatus.value = st;
        refsSummary.value = refs;
        repoStashes.value = stashesRes.stashes;
        repoWorktrees.value = wtRes.worktrees;
        updateGraphRingBuffer(0, graph.totalRows, graph.rows, seq);
      })
      .catch((err) => {
        statusError.value = err instanceof Error ? err.message : "Failed to read repository status";
      })
      .finally(() => {
        statusLoading.value = false;
      });
  };

  const loadDiff = (path: string, scope: "wt" | "index", hunkOffset = 0) => {
    const repoId = activeRepoId.value;
    if (!repoId) return;
    const switchingFile = selectedFilePath.value !== path || diffScope.value !== scope;
    selectedFilePath.value = path;
    diffScope.value = scope;
    selectedDiffLineKeys.value = new Set();
    if (switchingFile) {
      diffLoading.value = true;
    }
    api
      .getDiff(repoId, path, scope, hunkOffset, 50)
      .then((res) => {
        if (selectedFilePath.value === path && diffScope.value === scope) {
          diffData.value = res;
        }
      })
      .catch((err) => {
        pushToast("error", err instanceof Error ? err.message : "Failed to compute diff");
      })
      .finally(() => {
        diffLoading.value = false;
      });
  };

  useEffect(() => {
    if (!sessionToken.value) return;
    registerSettingsPersistence(
      (entries) => api.updateSettings(entries),
      (prefs) => api.updatePreferences(prefs)
    );
    applyAccentColors();
    api
      .getCapabilities()
      .then((res) => {
        hasFolderPicker.value = res.folderPicker;
        if (res.platform) {
          hostPlatform.value = res.platform;
          extendedPrefs.value = applyPlatformToolDefaults(extendedPrefs.value, res.platform);
        }
      })
      .catch(() => {});

    Promise.all([
      api.listRepos(),
      api.getPreferences().catch(() => null),
      api.getSettings().catch(() => ({ settings: {} as Record<string, unknown> })),
    ])
      .then(([reposRes, prefsRes, settingsRes]) => {
        repoGroups.value = reposRes.groups;
        repositories.value = reposRes.repositories;

        if (prefsRes?.preferences) {
          preferences.value = prefsRes.preferences;
          diffLayout.value = prefsRes.preferences.diffLayout;
          diffWordWrap.value = prefsRes.preferences.diffWordWrap;
          applyTheme(prefsRes.preferences.theme);
        }

        const settings = settingsRes.settings ?? {};
        hydrateUiSettings(settings);
        const extLoaded = settings["hl.prefs.extended"]
          ? mergeExtendedPreferences(settings["hl.prefs.extended"], hostPlatform.value)
          : applyPlatformToolDefaults(extendedPrefs.value, hostPlatform.value);
        extendedPrefs.value = extLoaded;
        applyEditorPreferencesCss(extLoaded);

        const validIds = new Set(reposRes.repositories.map((r) => r.id));
        const rawTabs = Array.isArray(settings["hl.openTabs"])
          ? (settings["hl.openTabs"] as unknown[]).filter(
              (id): id is string => typeof id === "string" && validIds.has(id)
            )
          : [];
        const savedActive =
          typeof settings["hl.activeRepoId"] === "string" && validIds.has(settings["hl.activeRepoId"])
            ? (settings["hl.activeRepoId"] as string)
            : rawTabs[0] ?? null;

        if (logWindowTarget && validIds.has(logWindowTarget.repoId)) {
          openTabIds.value = [logWindowTarget.repoId];
          activeRepoId.value = logWindowTarget.repoId;
          activeScreen.value = "S06";
          emitUiTrigger("reveal_commit", logWindowTarget.commit);
        } else if (extLoaded.mainWindow.reopenLastRepos) {
          if (rawTabs.length > 0 && openTabIds.value.length === 0) {
            openTabIds.value = rawTabs;
          }
          if (savedActive && !activeRepoId.value) {
            if (!openTabIds.value.includes(savedActive)) {
              openTabIds.value = [...openTabIds.value, savedActive];
            }
            activeRepoId.value = savedActive;
            const savedScreen = settings["hl.activeScreen"];
            if (savedScreen === "S04" || savedScreen === "S05" || savedScreen === "S06" || savedScreen === "S12") {
              activeScreen.value = savedScreen as ScreenId;
            } else {
              const startup = prefsRes?.preferences?.startupWindow;
              activeScreen.value = startup === "log" ? "S06" : startup === "working_tree" ? "S05" : "S04";
            }
          }
        }
        settingsHydratedRef.current = true;
        if (extLoaded.updates.mode === "auto") {
          api
            .checkUpdates(true)
            .then((res) => {
              if (res.update.updateAvailable) {
                pushToast(
                  "info",
                  `RSGit v${res.update.latestVersion} is available. Open Preferences → RSGit Updates to download.`
                );
              }
            })
            .catch(() => {});
        }
      })
      .catch((err) => {
        settingsHydratedRef.current = true;
        pushToast("error", err instanceof Error ? err.message : "Failed to load repositories");
      });
  }, [sessionToken.value]);

  useEffect(() => {
    // A separate Log window must not replace the main window's saved tabs and screen.
    if (logWindowTarget || !sessionToken.value || !settingsHydratedRef.current) return;
    persistUiSetting("hl.openTabs", openTabIds.value);
    persistUiSetting("hl.activeRepoId", activeRepoId.value);
    if (
      activeScreen.value === "S02" ||
      activeScreen.value === "S04" ||
      activeScreen.value === "S05" ||
      activeScreen.value === "S06" ||
      activeScreen.value === "S12"
    ) {
      persistUiSetting("hl.activeScreen", activeScreen.value);
    }
  }, [openTabIds.value, activeRepoId.value, activeScreen.value, sessionToken.value]);

  useEffect(() => {
    const repoId = activeRepoId.value;
    if (!repoId || !sessionToken.value) return;
    loadStatusAndRefs(repoId);

    let running = false;
    let again = false;
    let closed = false;
    // One refresh at a time. Signals that arrive meanwhile become a single follow-up.
    const refresh = async () => {
      if (running) {
        again = true;
        return;
      }
      running = true;
      do {
        again = false;
        await loadStatusAndRefs(repoId);
      } while (again && !closed);
      running = false;
    };
    const ws = connectRepoEvents(repoId, () => {
      void refresh();
      if (selectedFilePath.value) {
        loadDiff(selectedFilePath.value, diffScope.value, diffData.value?.hunkOffset ?? 0);
      }
    });
    return () => {
      closed = true;
      ws?.close();
    };
  }, [activeRepoId.value, sessionToken.value]);

  if (!sessionToken.value) {
    return (
      <div style={{ height: "100%", display: "flex", alignItems: "center", justifyContent: "center", padding: "var(--space-5)" }}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setManualToken(manualTokInput);
          }}
          style={{
            maxWidth: "420px",
            width: "100%",
            background: "var(--color-surface)",
            border: "1px solid var(--color-border)",
            borderRadius: "var(--radius-md)",
            padding: "var(--space-5)",
            display: "flex",
            flexDirection: "column",
            gap: "var(--space-4)",
          }}
        >
          <h1 style={{ margin: 0, fontSize: "var(--text-lg)" }}>Session Token Required</h1>
          <p style={{ margin: 0, fontSize: "var(--text-sm)", color: "var(--color-text-muted)" }}>
            Open the URL printed by the Rust daemon (with <code>#token=...</code>) or paste the session token below.
          </p>
          <Input
            label="Session Bearer Token"
            value={manualTokInput}
            placeholder="Paste token from daemon stdout"
            onInput={(e) => setManualTokInput((e.target as HTMLInputElement).value)}
          />
          <Button type="submit" variant="primary" disabled={!manualTokInput.trim()}>
            Connect
          </Button>
        </form>
      </div>
    );
  }

  const renderScreen = () => {
    switch (activeScreen.value) {
      case "S01":
        return <SetupAndPreferences isWizard />;
      case "S02":
        return (
          <RepositoriesView
            cloneModalOpen={cloneModalOpen}
            onOpenCloneModal={() => setCloneModalOpen(true)}
            onCloseCloneModal={() => setCloneModalOpen(false)}
            onReloadRepos={loadRepos}
          />
        );
      case "S04":
        return (
          <StandardWindow
            onSelectFile={loadDiff}
            onRefreshStatus={() => {
              if (activeRepoId.value) loadStatusAndRefs(activeRepoId.value);
            }}
          />
        );
      case "S05":
        return <WorkingTreeWindow />;
      case "S06":
        return <LogGraphWindow />;
      case "S10":
        return <ConflictSolver />;
      case "S11":
        return <BlameWindow />;
      case "S12":
        return <StashesView />;
      case "S13":
        return <PullRequestsView />;
      case "S14":
        return activeRepoId.value ? (
          <StandardWindow
            onSelectFile={loadDiff}
            onRefreshStatus={() => {
              if (activeRepoId.value) loadStatusAndRefs(activeRepoId.value);
            }}
          />
        ) : (
          <RepositoriesView
            cloneModalOpen={cloneModalOpen}
            onOpenCloneModal={() => setCloneModalOpen(true)}
            onCloseCloneModal={() => setCloneModalOpen(false)}
            onReloadRepos={loadRepos}
          />
        );
      default:
        return <StubScreen screenId={activeScreen.value} />;
    }
  };

  return (
    <Shell
      onRefresh={() => {
        if (activeRepoId.value) {
          loadStatusAndRefs(activeRepoId.value);
          if (selectedFilePath.value) {
            loadDiff(selectedFilePath.value, diffScope.value, diffData.value?.hunkOffset ?? 0);
          }
        } else {
          loadRepos();
        }
      }}
      onOpenClone={() => {
        activeScreen.value = "S02";
        setCloneModalOpen(true);
      }}
    >
      {renderScreen()}
      {preferencesModalOpen.value || activeScreen.value === "S14" ? <SetupAndPreferences /> : null}
    </Shell>
  );
}

render(<App />, document.getElementById("app")!);
