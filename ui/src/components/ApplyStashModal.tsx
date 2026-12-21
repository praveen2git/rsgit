import { useState } from "preact/hooks";
import { activeRepoId, applyStashModalIndex, repoStashes } from "../state/store";
import { runStashEntryOp } from "../utils/dailyActions";
import { Button, Modal } from "./Primitives";

export function ApplyStashModal() {
  const index = applyStashModalIndex.value;
  const repoId = activeRepoId.value;
  const [restoreIndex, setRestoreIndex] = useState(true);
  const [busy, setBusy] = useState(false);

  if (index === null || !repoId) return null;

  const entry = repoStashes.value.find((s) => s.index === index);

  const run = async (action: "apply" | "pop") => {
    setBusy(true);
    try {
      await runStashEntryOp(repoId, index, action, restoreIndex);
      applyStashModalIndex.value = null;
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Apply Stash"
      onClose={() => {
        if (!busy) applyStashModalIndex.value = null;
      }}
    >
      <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)" }}>
        <div>
          <div style={{ fontWeight: 600, fontSize: "var(--text-base)" }}>
            Apply a previously saved stash
          </div>
          <p style={{ margin: "4px 0 0", fontSize: "var(--text-sm)", color: "var(--color-text-muted)" }}>
            Decide how to apply <strong className="wb-mono">stash@{`{${index}}`}</strong>
            {entry ? ` (${entry.message})` : ""} to the Index or working tree.
          </p>
        </div>

        <label style={{ display: "flex", alignItems: "center", gap: "var(--space-2)", fontSize: "var(--text-sm)" }}>
          <input
            type="checkbox"
            checked={restoreIndex}
            onChange={(e) => setRestoreIndex((e.target as HTMLInputElement).checked)}
          />
          <span>Restore Index (--index)</span>
        </label>

        <div style={{ display: "flex", justifyContent: "flex-end", gap: "var(--space-2)", marginTop: "var(--space-2)" }}>
          <Button variant="secondary" loading={busy} onClick={() => run("apply")}>
            Apply
          </Button>
          <Button variant="primary" loading={busy} onClick={() => run("pop")}>
            Apply &amp; Drop
          </Button>
          <Button
            variant="ghost"
            disabled={busy}
            onClick={() => {
              applyStashModalIndex.value = null;
            }}
          >
            Cancel
          </Button>
        </div>
      </div>
    </Modal>
  );
}
