import { GitBranch, LayoutGrid, TreePine } from "lucide-preact";
import type { ExtendedPreferences } from "../../state/extendedPreferences";
import type { UserPreferences } from "../../state/store";
import { Button } from "../../components/Primitives";
import { CHECK_ROW_STYLE, SECTION_HEADER_STYLE } from "./PreferencesCatalog";

export interface CoreDraftProps {
  core: UserPreferences;
  setCore: (next: UserPreferences) => void;
  ext: ExtendedPreferences;
  setExt: (next: ExtendedPreferences) => void;
  onLaunchWizard: () => void;
}

export function MainWindowPane({ core, setCore, ext, setExt, onLaunchWizard }: CoreDraftProps) {
  const modes: Array<{
    id: UserPreferences["startupWindow"];
    title: string;
    bullets: [string, string];
    icon: preact.ComponentChildren;
  }> = [
    {
      id: "standard",
      title: "Standard (workflow oriented)",
      bullets: ["Working Tree and Graph", "repository tabs"],
      icon: <LayoutGrid size={22} style={{ color: "var(--color-accent)" }} />,
    },
    {
      id: "log",
      title: "Log Graph (commit oriented)",
      bullets: ["Working Tree as graph node", "full feature set"],
      icon: <GitBranch size={22} style={{ color: "var(--color-accent)" }} />,
    },
    {
      id: "working_tree",
      title: "Working Tree (file oriented)",
      bullets: ["needs Log window for full history", "file display from submodules"],
      icon: <TreePine size={22} style={{ color: "var(--color-accent)" }} />,
    },
  ];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
      <h2 style={{ margin: 0, fontSize: "16px", fontWeight: 600 }}>Main Window</h2>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: "10px" }}>
        {modes.map((m) => {
          const checked = core.startupWindow === m.id;
          return (
            <label
              key={m.id}
              style={{
                display: "flex",
                flexDirection: "column",
                gap: "6px",
                padding: "10px",
                borderRadius: "var(--radius-md)",
                border: checked ? "1.5px solid var(--color-accent)" : "1px solid var(--color-border)",
                background: checked ? "var(--wb-row-selected)" : "var(--color-surface-elevated)",
                cursor: "pointer",
              }}
            >
              <div style={{ display: "flex", justifyContent: "center", padding: "4px 0" }}>{m.icon}</div>
              <div style={{ display: "flex", alignItems: "center", gap: "6px", fontSize: "12px", fontWeight: 600 }}>
                <input
                  type="radio"
                  name="pref-startup-window-radio"
                  checked={checked}
                  onChange={() => setCore({ ...core, startupWindow: m.id })}
                />
                <span>{m.title}</span>
              </div>
              <div style={{ fontSize: "11px", color: "var(--color-text-muted)", paddingLeft: "18px" }}>
                <div>- {m.bullets[0]}</div>
                <div>- {m.bullets[1]}</div>
              </div>
            </label>
          );
        })}
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: "4px", maxWidth: "420px" }}>
        <label htmlFor="pref-startup-window" style={{ fontSize: "12px", fontWeight: 500 }}>
          Default Startup Window
        </label>
        <select
          id="pref-startup-window"
          className="wb-input wb-input-sm"
          value={core.startupWindow}
          onChange={(e) =>
            setCore({
              ...core,
              startupWindow: (e.target as HTMLSelectElement).value as UserPreferences["startupWindow"],
            })
          }
        >
          <option value="standard">Standard Window (tabs + files + diff + commit)</option>
          <option value="log">Log / Graph Window</option>
          <option value="working_tree">Working Tree Window</option>
        </select>
      </div>

      <label style={CHECK_ROW_STYLE}>
        <input
          type="checkbox"
          checked={ext.mainWindow.reopenLastRepos}
          onChange={(e) =>
            setExt({
              ...ext,
              mainWindow: { ...ext.mainWindow, reopenLastRepos: (e.target as HTMLInputElement).checked },
            })
          }
        />
        <span>Reopen the last used repositories on startup</span>
      </label>

      <label style={CHECK_ROW_STYLE}>
        <input
          type="checkbox"
          checked={ext.mainWindow.showDiscoverButton}
          onChange={(e) =>
            setExt({
              ...ext,
              mainWindow: { ...ext.mainWindow, showDiscoverButton: (e.target as HTMLInputElement).checked },
            })
          }
        />
        <span>Show Discover toolbar button</span>
      </label>

      <div style={{ paddingTop: "6px" }}>
        <Button type="button" size="sm" variant="secondary" onClick={onLaunchWizard}>
          Run Setup Wizard
        </Button>
      </div>
    </div>
  );
}

export function CommandsPane({
  ext,
  setExt,
}: {
  ext: ExtendedPreferences;
  setExt: (next: ExtendedPreferences) => void;
}) {
  const c = ext.commands;
  const patch = (next: Partial<ExtendedPreferences["commands"]>) =>
    setExt({ ...ext, commands: { ...c, ...next } });

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
      <h2 style={{ margin: 0, fontSize: "16px", fontWeight: 600 }}>Commands</h2>

      <section style={{ display: "flex", flexDirection: "column", gap: "7px" }}>
        <h3 style={SECTION_HEADER_STYLE}>Commit</h3>
        <label style={CHECK_ROW_STYLE}>
          <input
            type="checkbox"
            checked={c.showLineLengthGuides}
            onChange={(e) => patch({ showLineLengthGuides: (e.target as HTMLInputElement).checked })}
          />
          <span>Show line length guides (50 / 72 columns, monospaced font)</span>
        </label>
        <label style={CHECK_ROW_STYLE}>
          <input
            type="checkbox"
            checked={c.trimCommitWhitespace}
            onChange={(e) => patch({ trimCommitWhitespace: (e.target as HTMLInputElement).checked })}
          />
          <span>Remove leading and trailing whitespace from commit message</span>
        </label>
        <div style={{ display: "flex", flexDirection: "column", gap: "4px", marginTop: "4px" }}>
          <span style={{ fontSize: "12px", fontWeight: 500 }}>Comments in Message:</span>
          {(
            [
              ["use_as_is", "Use message as-is (don't strip comments)"],
              ["ask", "Ask if potential comments are detected"],
              ["strip", "Strip comments (lines starting with '#')"],
            ] as const
          ).map(([val, label]) => (
            <label key={val} style={{ ...CHECK_ROW_STYLE, paddingLeft: "18px" }}>
              <input
                type="radio"
                name="pref-commit-comments"
                checked={c.commentsInMessage === val}
                onChange={() => patch({ commentsInMessage: val })}
              />
              <span>{label}</span>
            </label>
          ))}
        </div>
      </section>

      <section style={{ display: "flex", flexDirection: "column", gap: "7px" }}>
        <h3 style={SECTION_HEADER_STYLE}>Push</h3>
        <label style={CHECK_ROW_STYLE}>
          <input
            type="checkbox"
            checked={c.allowModifyPushedCommits}
            onChange={(e) => patch({ allowModifyPushedCommits: (e.target as HTMLInputElement).checked })}
          />
          <span>Allow modifying pushed commits (e.g. force-with-lease push)</span>
        </label>
        <div style={{ display: "flex", gap: "14px", paddingLeft: "22px" }}>
          {(
            [
              ["feature_only", "Only for feature branches"],
              ["all", "For all branches"],
            ] as const
          ).map(([val, label]) => (
            <label key={val} style={{ ...CHECK_ROW_STYLE, opacity: c.allowModifyPushedCommits ? 1 : 0.6 }}>
              <input
                type="radio"
                name="pref-modify-pushed-scope"
                disabled={!c.allowModifyPushedCommits}
                checked={c.modifyPushedScope === val}
                onChange={() => patch({ modifyPushedScope: val })}
              />
              <span>{label}</span>
            </label>
          ))}
        </div>
        <label style={CHECK_ROW_STYLE}>
          <input
            type="checkbox"
            checked={c.pushAllTags}
            onChange={(e) => patch({ pushAllTags: (e.target as HTMLInputElement).checked })}
          />
          <span>Push all tags</span>
        </label>
      </section>

      <section style={{ display: "flex", flexDirection: "column", gap: "7px" }}>
        <h3 style={SECTION_HEADER_STYLE}>Refresh</h3>
        <label style={CHECK_ROW_STYLE}>
          <input
            type="checkbox"
            checked={c.detectRenames}
            onChange={(e) => patch({ detectRenames: (e.target as HTMLInputElement).checked })}
          />
          <span>Detect renames (for added and removed files)</span>
        </label>
        <label style={{ ...CHECK_ROW_STYLE, paddingLeft: "20px", opacity: c.detectRenames ? 1 : 0.6 }}>
          <input
            type="checkbox"
            disabled={!c.detectRenames}
            checked={c.detectUntrackedMissingRenames}
            onChange={(e) => patch({ detectUntrackedMissingRenames: (e.target as HTMLInputElement).checked })}
          />
          <span>Also detect renames for untracked and missing files</span>
        </label>
        <label style={{ ...CHECK_ROW_STYLE, paddingLeft: "20px", opacity: c.detectRenames ? 1 : 0.6 }}>
          <input
            type="checkbox"
            disabled={!c.detectRenames}
            checked={c.warnSlowRenameDetection}
            onChange={(e) => patch({ warnSlowRenameDetection: (e.target as HTMLInputElement).checked })}
          />
          <span>Warn for slow rename detection</span>
        </label>
        <label style={CHECK_ROW_STYLE}>
          <input
            type="checkbox"
            checked={c.refreshInBackground}
            onChange={(e) => patch({ refreshInBackground: (e.target as HTMLInputElement).checked })}
          />
          <span>Refresh file system also while RSGit is in background</span>
        </label>
      </section>

      <section style={{ display: "flex", flexDirection: "column", gap: "7px" }}>
        <h3 style={SECTION_HEADER_STYLE}>Checkout (Switch branch)</h3>
        <label style={CHECK_ROW_STYLE}>
          <input
            type="checkbox"
            checked={c.warnSubmoduleConfigChanges}
            onChange={(e) => patch({ warnSubmoduleConfigChanges: (e.target as HTMLInputElement).checked })}
          />
          <span>Warn about submodule configuration changes (.gitmodules)</span>
        </label>
      </section>
    </div>
  );
}

export function StandardWindowPane({
  ext,
  setExt,
}: {
  ext: ExtendedPreferences;
  setExt: (next: ExtendedPreferences) => void;
}) {
  const s = ext.standardWindow;
  const patch = (next: Partial<ExtendedPreferences["standardWindow"]>) =>
    setExt({ ...ext, standardWindow: { ...s, ...next } });

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
      <h2 style={{ margin: 0, fontSize: "16px", fontWeight: 600 }}>Standard Window</h2>

      <section style={{ display: "flex", flexDirection: "column", gap: "7px" }}>
        <h3 style={SECTION_HEADER_STYLE}>General</h3>
        <div style={{ display: "flex", flexDirection: "column", gap: "5px" }}>
          <span style={{ fontSize: "12px", fontWeight: 500 }}>Functionality*:</span>
          <label style={{ ...CHECK_ROW_STYLE, paddingLeft: "18px" }}>
            <input
              type="radio"
              name="pref-std-func"
              checked={s.functionality === "basic"}
              onChange={() => patch({ functionality: "basic" })}
            />
            <span>Basic (for simple workflows)</span>
          </label>
          <label style={{ ...CHECK_ROW_STYLE, paddingLeft: "18px" }}>
            <input
              type="radio"
              name="pref-std-func"
              checked={s.functionality === "advanced"}
              onChange={() => patch({ functionality: "advanced" })}
            />
            <span>Advanced (merge, rebase, ignore, stashes, tags, history modifications)</span>
          </label>
        </div>
      </section>

      <section style={{ display: "flex", flexDirection: "column", gap: "7px" }}>
        <h3 style={SECTION_HEADER_STYLE}>Pull</h3>
        <label style={CHECK_ROW_STYLE}>
          <input
            type="checkbox"
            checked={s.deleteMergedLocalBranches}
            onChange={(e) => patch({ deleteMergedLocalBranches: (e.target as HTMLInputElement).checked })}
          />
          <span>Delete merged local branches if the remote branch has been deleted</span>
        </label>
      </section>

      <section style={{ display: "flex", flexDirection: "column", gap: "7px" }}>
        <h3 style={SECTION_HEADER_STYLE}>Finish Feature</h3>
        <label style={CHECK_ROW_STYLE}>
          <input
            type="checkbox"
            checked={s.finishFeatureDeleteBranch}
            onChange={(e) => patch({ finishFeatureDeleteBranch: (e.target as HTMLInputElement).checked })}
          />
          <span>Delete branch</span>
        </label>
      </section>
    </div>
  );
}

export function LogAndWorkingTreePane({
  ext,
  setExt,
}: {
  ext: ExtendedPreferences;
  setExt: (next: ExtendedPreferences) => void;
}) {
  const lw = ext.logAndWorkingTree;
  const patch = (next: Partial<ExtendedPreferences["logAndWorkingTree"]>) =>
    setExt({ ...ext, logAndWorkingTree: { ...lw, ...next } });

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
      <h2 style={{ margin: 0, fontSize: "16px", fontWeight: 600 }}>Log and Working Tree window</h2>

      <section style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
        <h3 style={SECTION_HEADER_STYLE}>Commit View</h3>
        <span style={{ fontSize: "12px", fontWeight: 500 }}>If nothing is staged:</span>
        {(
          [
            ["ask", "Ask"],
            ["commit_all_except_untracked", "Commit all, except untracked files"],
            ["commit_all_including_untracked", "Commit all, including untracked files"],
          ] as const
        ).map(([val, label]) => (
          <label key={val} style={{ ...CHECK_ROW_STYLE, paddingLeft: "18px" }}>
            <input
              type="radio"
              name="pref-lw-unstage-mode"
              checked={lw.unstageCommitMode === val}
              onChange={() => patch({ unstageCommitMode: val })}
            />
            <span>{label}</span>
          </label>
        ))}
      </section>

      <section style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
        <h3 style={SECTION_HEADER_STYLE}>Commit Dialog</h3>
        <label style={CHECK_ROW_STYLE}>
          <input
            type="checkbox"
            checked={lw.suggestAddUntracked}
            onChange={(e) => patch({ suggestAddUntracked: (e.target as HTMLInputElement).checked })}
          />
          <span>Suggest to: Add untracked files</span>
        </label>
        <label style={CHECK_ROW_STYLE}>
          <input
            type="checkbox"
            checked={lw.suggestRemoveMissing}
            onChange={(e) => patch({ suggestRemoveMissing: (e.target as HTMLInputElement).checked })}
          />
          <span>Suggest to: Remove missing files</span>
        </label>
        <label style={CHECK_ROW_STYLE}>
          <input
            type="checkbox"
            checked={lw.preselectStaged}
            onChange={(e) => patch({ preselectStaged: (e.target as HTMLInputElement).checked })}
          />
          <span>Preselect &apos;Staged&apos; if files are staged, even if another file is selected</span>
        </label>
      </section>

      <section style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
        <h3 style={SECTION_HEADER_STYLE}>Push</h3>
        <label style={CHECK_ROW_STYLE}>
          <input
            type="checkbox"
            checked={lw.autoSetupTracking}
            onChange={(e) => patch({ autoSetupTracking: (e.target as HTMLInputElement).checked })}
          />
          <span>Automatically set up tracking for new branches (when push.default is unset)</span>
        </label>
      </section>

      <section style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
        <h3 style={SECTION_HEADER_STYLE}>Stash</h3>
        <label style={CHECK_ROW_STYLE}>
          <input
            type="checkbox"
            checked={lw.autoStashOnFailedCommand}
            onChange={(e) => patch({ autoStashOnFailedCommand: (e.target as HTMLInputElement).checked })}
          />
          <span>Automatically save stash on common commands, if they fail due to local changes</span>
        </label>
        <label style={{ ...CHECK_ROW_STYLE, paddingLeft: "20px", opacity: lw.autoStashOnFailedCommand ? 1 : 0.6 }}>
          <input
            type="checkbox"
            disabled={!lw.autoStashOnFailedCommand}
            checked={lw.autoStashIncludeUntracked}
            onChange={(e) => patch({ autoStashIncludeUntracked: (e.target as HTMLInputElement).checked })}
          />
          <span>Include untracked files</span>
        </label>
      </section>

      <section style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
        <h3 style={SECTION_HEADER_STYLE}>Refresh</h3>
        <label style={CHECK_ROW_STYLE}>
          <input
            type="checkbox"
            checked={lw.distinguishEolChanges}
            onChange={(e) => patch({ distinguishEolChanges: (e.target as HTMLInputElement).checked })}
          />
          <span>Distinguish between content and EOL-only changes</span>
        </label>
      </section>
    </div>
  );
}

export function LogPane({
  ext,
  setExt,
}: {
  ext: ExtendedPreferences;
  setExt: (next: ExtendedPreferences) => void;
}) {
  const l = ext.log;
  const patch = (next: Partial<ExtendedPreferences["log"]>) => setExt({ ...ext, log: { ...l, ...next } });

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
      <h2 style={{ margin: 0, fontSize: "16px", fontWeight: 600 }}>Log</h2>
      <label style={CHECK_ROW_STYLE}>
        <input
          type="checkbox"
          checked={l.allowAllOnStashAndPr}
          onChange={(e) => patch({ allowAllOnStashAndPr: (e.target as HTMLInputElement).checked })}
        />
        <span>Allow all commands on stash and pull request commits</span>
      </label>
      <label style={CHECK_ROW_STYLE}>
        <input
          type="checkbox"
          checked={l.enableHostingIntegration}
          onChange={(e) => patch({ enableHostingIntegration: (e.target as HTMLInputElement).checked })}
        />
        <span>Enable integration for configured hosting providers (pull requests, comments)</span>
      </label>
      <label style={CHECK_ROW_STYLE}>
        <input
          type="checkbox"
          checked={l.allowMultipleLogWindows}
          onChange={(e) => patch({ allowMultipleLogWindows: (e.target as HTMLInputElement).checked })}
        />
        <span>Allow to open multiple Log views for the same repository/file</span>
      </label>
    </div>
  );
}

export function BackgroundCommandsPane({
  ext,
  setExt,
}: {
  ext: ExtendedPreferences;
  setExt: (next: ExtendedPreferences) => void;
}) {
  const b = ext.backgroundCommands;
  const patch = (next: Partial<ExtendedPreferences["backgroundCommands"]>) =>
    setExt({ ...ext, backgroundCommands: { ...b, ...next } });

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
      <h2 style={{ margin: 0, fontSize: "16px", fontWeight: 600 }}>Background Commands</h2>

      <section style={{ display: "flex", flexDirection: "column", gap: "7px" }}>
        <h3 style={SECTION_HEADER_STYLE}>Local and Remote Changes</h3>
        <label style={CHECK_ROW_STYLE}>
          <input
            type="checkbox"
            checked={b.detectLocalFavoriteChanges}
            onChange={(e) => patch({ detectLocalFavoriteChanges: (e.target as HTMLInputElement).checked })}
          />
          <span>Detect local changes in closed &apos;favorite&apos; repositories</span>
        </label>
        <label style={CHECK_ROW_STYLE}>
          <input
            type="checkbox"
            checked={b.detectRemoteChanges}
            onChange={(e) => patch({ detectRemoteChanges: (e.target as HTMLInputElement).checked })}
          />
          <span>Detect remote changes</span>
        </label>
        <div style={{ display: "flex", flexDirection: "column", gap: "6px", paddingLeft: "22px", opacity: b.detectRemoteChanges ? 1 : 0.6 }}>
          <label style={CHECK_ROW_STYLE}>
            <input
              type="checkbox"
              disabled={!b.detectRemoteChanges}
              checked={b.fetchClosedFavorites}
              onChange={(e) => patch({ fetchClosedFavorites: (e.target as HTMLInputElement).checked })}
            />
            <span>Fetch: Closed &apos;favorite&apos; repositories</span>
          </label>
          <label style={CHECK_ROW_STYLE}>
            <input
              type="checkbox"
              disabled={!b.detectRemoteChanges}
              checked={b.fetchOpenWhenIdle}
              onChange={(e) => patch({ fetchOpenWhenIdle: (e.target as HTMLInputElement).checked })}
            />
            <span>Fetch: Open repositories when idle</span>
          </label>
        </div>
      </section>

      <section style={{ display: "flex", flexDirection: "column", gap: "7px" }}>
        <h3 style={SECTION_HEADER_STYLE}>Garbage Collector</h3>
        <label style={CHECK_ROW_STYLE}>
          <input
            type="checkbox"
            checked={b.periodicGcWhenIdle}
            onChange={(e) => patch({ periodicGcWhenIdle: (e.target as HTMLInputElement).checked })}
          />
          <span>Periodically invoke Git&apos;s garbage collection when idle</span>
        </label>
      </section>
    </div>
  );
}
