import { activeScreen, type ScreenId } from "../state/store";
import { Button, StatusPill } from "../components/Primitives";

const STUB_DESCRIPTIONS: Record<string, { title: string; detail: string }> = {
  S05: { title: "Working Tree Window (S05)", detail: "Recursive directory tree with unified submodule status and linear Journal." },
  S13: { title: "Pull Requests (S13)", detail: "GitHub/GitLab/Bitbucket PR review, Virtual Merge Commit diff, and merge." },
  S15: { title: "Agent View (S15)", detail: "Launch coding agent tasks in isolated worktrees and review commits on Graph." },
};

export function StubScreen({ screenId }: { screenId: ScreenId }) {
  const info = STUB_DESCRIPTIONS[screenId] ?? {
    title: screenId,
    detail: "Scheduled for next milestone.",
  };

  return (
    <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", padding: "var(--space-6)" }}>
      <div
        style={{
          maxWidth: "460px",
          background: "var(--color-surface)",
          border: "1px solid var(--color-border)",
          borderRadius: "var(--radius-md)",
          padding: "var(--space-5)",
        }}
      >
        <StatusPill>Should/Could Route {screenId}</StatusPill>
        <h2 style={{ margin: "var(--space-3) 0 var(--space-2)", fontSize: "var(--text-lg)" }}>
          {info.title}
        </h2>
        <p style={{ margin: "0 0 var(--space-4)", color: "var(--color-text-muted)", fontSize: "var(--text-sm)" }}>
          {info.detail}
        </p>
        <Button variant="secondary" onClick={() => { activeScreen.value = "S04"; }}>
          Back to Standard Window
        </Button>
      </div>
    </div>
  );
}
