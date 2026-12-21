import { useState } from "preact/hooks";
import { ChevronDown, ChevronRight } from "lucide-preact";
import type { CommandOutputEntry } from "../state/store";

function splitHeadlineAndDetail(summary: string): { headline: string; hasDetail: boolean } {
  const normalized = summary.replace(/\r\n/g, "\n").trim();
  const firstNl = normalized.indexOf("\n");
  if (firstNl >= 0) {
    return {
      headline: normalized.slice(0, firstNl).trim(),
      hasDetail: true,
    };
  }
  if (normalized.length > 90) {
    return {
      headline: `${normalized.slice(0, 87)}...`,
      hasDetail: true,
    };
  }
  return { headline: normalized, hasDetail: false };
}

/**
 * Collapsible command log shared by Standard, Working Tree, and the Output drawer.
 */
export function CommandOutputLog({
  entries,
  emptyText = "Ready.",
  ariaLabel,
  fontSize = "11.5px",
}: {
  entries: CommandOutputEntry[];
  emptyText?: string;
  ariaLabel?: string;
  fontSize?: string;
}) {
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());

  const toggle = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <div
      tabIndex={0}
      aria-label={ariaLabel}
      className="wb-mono"
      style={{
        flex: 1,
        overflowY: "auto",
        padding: "4px var(--space-3)",
        background: "var(--color-bg)",
        fontSize,
      }}
    >
      {entries.length === 0 ? (
        <div style={{ color: "var(--color-text-muted)", padding: "2px 0" }}>{emptyText}</div>
      ) : (
        entries.map((entry) => {
          const { headline, hasDetail } = splitHeadlineAndDetail(entry.summary);
          const isOpen = hasDetail && expandedIds.has(entry.id);
          return (
            <div
              key={entry.id}
              style={{
                borderBottom: "1px solid var(--wb-chrome)",
                padding: "2px 0",
              }}
            >
              <div
                onClick={() => {
                  if (hasDetail) toggle(entry.id);
                }}
                title={hasDetail ? "Click to expand or collapse full command output" : entry.summary}
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: "5px",
                  minWidth: 0,
                  cursor: hasDetail ? "pointer" : "default",
                  color: entry.ok ? "var(--color-text)" : "var(--color-danger)",
                }}
              >
                <span style={{ width: "12px", display: "inline-flex", justifyContent: "center", flexShrink: 0, color: "var(--color-text-muted)" }}>
                  {hasDetail ? (isOpen ? <ChevronDown size={11} /> : <ChevronRight size={11} />) : null}
                </span>
                <span style={{ color: entry.ok ? "var(--color-success)" : "var(--color-danger)", flexShrink: 0 }}>
                  {entry.ok ? "✓" : "✕"}
                </span>
                <span style={{ color: "var(--color-text-muted)", flexShrink: 0 }}>[{entry.time}]</span>
                <strong style={{ flexShrink: 0 }}>{entry.command}</strong>
                {headline ? (
                  <span
                    style={{
                      color: entry.ok ? "var(--color-text-muted)" : "var(--color-danger)",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap",
                      minWidth: 0,
                      flex: 1,
                    }}
                  >
                    &mdash; {headline}
                  </span>
                ) : null}
              </div>
              {isOpen ? (
                <div
                  style={{
                    marginTop: "2px",
                    marginLeft: "28px",
                    padding: "4px 6px",
                    background: "var(--color-surface)",
                    borderRadius: "2px",
                    color: entry.ok ? "var(--color-text-muted)" : "var(--color-danger)",
                    whiteSpace: "pre-wrap",
                    overflowWrap: "anywhere",
                    fontSize: "11px",
                    lineHeight: "1.45",
                  }}
                >
                  {entry.summary}
                </div>
              ) : null}
            </div>
          );
        })
      )}
    </div>
  );
}
