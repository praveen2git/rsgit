import { useEffect, useRef, useState } from "preact/hooks";
import { Check, ChevronRight, Menu } from "lucide-preact";
import { journalOptions, updateJournalOptions, type JournalViewOptions } from "../state/store";

const AUTHOR_FORMAT_LABELS: Record<JournalViewOptions["authorFormat"], string> = {
  avatar: "Author Avatar",
  abbreviated: "Author Abbreviated",
  full: "Author with Full Name",
  full_email: "Author with Full Name and Email",
};

export function JournalOptionsMenu({
  onReloadGraph,
}: {
  onReloadGraph: (nextLimit?: number, nextIncoming?: boolean, nextCompact?: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const [subMenu, setSubMenu] = useState<"columns" | "author" | null>(null);
  const [anchor, setAnchor] = useState<{ right: number; top?: number; bottom?: number }>({
    right: 12,
    top: 40,
  });
  const wrapRef = useRef<HTMLDivElement>(null);
  const opts = journalOptions.value;

  useEffect(() => {
    if (!open) return;
    const onDown = (ev: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(ev.target as Node)) {
        setOpen(false);
        setSubMenu(null);
      }
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [open]);

  const toggleMenu = () => {
    if (!open && wrapRef.current) {
      const rect = wrapRef.current.getBoundingClientRect();
      const right = Math.max(8, window.innerWidth - rect.right);
      const spaceBelow = window.innerHeight - rect.bottom;
      if (spaceBelow < 220 && rect.top > 220) {
        setAnchor({ right, bottom: window.innerHeight - rect.top + 4 });
      } else {
        setAnchor({ right, top: rect.bottom + 4 });
      }
    }
    setOpen((v) => !v);
    setSubMenu(null);
  };

  const itemStyle = {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "10px",
    width: "100%",
    padding: "4px 10px",
    border: "none",
    background: "transparent",
    color: "var(--color-text)",
    fontSize: "12px",
    textAlign: "left" as const,
    cursor: "pointer",
    whiteSpace: "nowrap" as const,
  };

  return (
    <div ref={wrapRef} style={{ position: "relative", display: "inline-flex" }}>
      <button
        type="button"
        aria-label="Journal options"
        aria-expanded={open}
        title="View & column options"
        className={`wb-btn wb-btn-ghost ${open ? "active" : ""}`}
        style={{ height: "20px", width: "22px", padding: 0 }}
        onClick={toggleMenu}
      >
        <Menu size={12} />
      </button>

      {open ? (
        <div
          role="menu"
          aria-label="Journal view options"
          style={{
            position: "fixed",
            right: `${anchor.right}px`,
            top: anchor.top !== undefined ? `${anchor.top}px` : undefined,
            bottom: anchor.bottom !== undefined ? `${anchor.bottom}px` : undefined,
            minWidth: "235px",
            background: "var(--color-surface-elevated)",
            border: "1px solid var(--color-border)",
            borderRadius: "var(--radius-sm)",
            boxShadow: "var(--shadow-pop)",
            padding: "4px 0",
            zIndex: 80,
          }}
        >
          <button
            type="button"
            role="menuitem"
            className="wb-file-row"
            style={itemStyle}
            onClick={() => {
              const nextLimit = opts.commitLimit >= 500 ? 200 : 500;
              updateJournalOptions({ commitLimit: nextLimit });
              onReloadGraph(nextLimit, opts.showIncomingCommits);
              setOpen(false);
            }}
          >
            <span style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
              <span style={{ width: "12px", display: "inline-flex" }}>
                {opts.commitLimit >= 500 ? <Check size={12} /> : null}
              </span>
              <span>Show More Commits (Temporarily)</span>
            </span>
          </button>

          <div style={{ height: "1px", background: "var(--color-border)", margin: "4px 0" }} />

          <button
            type="button"
            role="menuitemcheckbox"
            aria-checked={opts.showIncomingCommits}
            className="wb-file-row"
            style={itemStyle}
            onClick={() => {
              const next = !opts.showIncomingCommits;
              updateJournalOptions({ showIncomingCommits: next });
              onReloadGraph(opts.commitLimit, next);
            }}
          >
            <span style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
              <span style={{ width: "12px", display: "inline-flex" }}>
                {opts.showIncomingCommits ? <Check size={12} /> : null}
              </span>
              <span>Show Incoming Commits</span>
            </span>
          </button>

          <button
            type="button"
            role="menuitemcheckbox"
            aria-checked={opts.showBranchLabels}
            className="wb-file-row"
            style={itemStyle}
            onClick={() => updateJournalOptions({ showBranchLabels: !opts.showBranchLabels })}
          >
            <span style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
              <span style={{ width: "12px", display: "inline-flex" }}>
                {opts.showBranchLabels ? <Check size={12} /> : null}
              </span>
              <span>Show Branch Labels</span>
            </span>
          </button>

          <button
            type="button"
            role="menuitemcheckbox"
            aria-checked={opts.compactHistory}
            className="wb-file-row"
            style={itemStyle}
            onClick={() => {
              const nextCompact = !opts.compactHistory;
              updateJournalOptions({ compactHistory: nextCompact });
              onReloadGraph(opts.commitLimit, opts.showIncomingCommits, nextCompact);
            }}
          >
            <span style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
              <span style={{ width: "12px", display: "inline-flex" }}>
                {opts.compactHistory ? <Check size={12} /> : null}
              </span>
              <span>Compact Linear History</span>
            </span>
          </button>

          <div style={{ height: "1px", background: "var(--color-border)", margin: "4px 0" }} />

          {/* Columns Submenu */}
          <div
            style={{ position: "relative" }}
            onMouseEnter={() => setSubMenu("columns")}
          >
            <button
              type="button"
              role="menuitem"
              className="wb-file-row"
              style={{
                ...itemStyle,
                background: subMenu === "columns" ? "var(--color-surface-hover)" : "transparent",
              }}
              onClick={() => setSubMenu("columns")}
            >
              <span style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
                <span style={{ width: "12px" }} />
                <span>Columns</span>
              </span>
              <ChevronRight size={12} />
            </button>

            {subMenu === "columns" ? (
              <div
                role="menu"
                aria-label="Columns"
                style={{
                  position: "absolute",
                  right: "100%",
                  top: 0,
                  minWidth: "150px",
                  background: "var(--color-surface-elevated)",
                  border: "1px solid var(--color-border)",
                  borderRadius: "var(--radius-sm)",
                  boxShadow: "var(--shadow-pop)",
                  padding: "4px 0",
                  zIndex: 61,
                }}
              >
                <button
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={opts.showIdColumn}
                  className="wb-file-row"
                  style={itemStyle}
                  onClick={() => updateJournalOptions({ showIdColumn: !opts.showIdColumn })}
                >
                  <span style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
                    <span style={{ width: "12px", display: "inline-flex" }}>
                      {opts.showIdColumn ? <Check size={12} /> : null}
                    </span>
                    <span>ID</span>
                  </span>
                </button>
                <button
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={opts.showDateColumn}
                  className="wb-file-row"
                  style={itemStyle}
                  onClick={() => updateJournalOptions({ showDateColumn: !opts.showDateColumn })}
                >
                  <span style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
                    <span style={{ width: "12px", display: "inline-flex" }}>
                      {opts.showDateColumn ? <Check size={12} /> : null}
                    </span>
                    <span>Date</span>
                  </span>
                </button>
                <div style={{ height: "1px", background: "var(--color-border)", margin: "4px 0" }} />
                {(
                  [
                    ["author", "Author"],
                    ["committer", "Committer"],
                    ["neither", "Neither"],
                  ] as const
                ).map(([val, label]) => (
                  <button
                    key={val}
                    type="button"
                    role="menuitemradio"
                    aria-checked={opts.personColumn === val}
                    className="wb-file-row"
                    style={itemStyle}
                    onClick={() => updateJournalOptions({ personColumn: val })}
                  >
                    <span style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
                      <span style={{ width: "12px", textAlign: "center", fontWeight: 700 }}>
                        {opts.personColumn === val ? "\u2022" : ""}
                      </span>
                      <span>{label}</span>
                    </span>
                  </button>
                ))}
              </div>
            ) : null}
          </div>

          {/* Author Display Submenu */}
          <div
            style={{ position: "relative" }}
            onMouseEnter={() => setSubMenu("author")}
          >
            <button
              type="button"
              role="menuitem"
              className="wb-file-row"
              style={{
                ...itemStyle,
                background: subMenu === "author" ? "var(--color-surface-hover)" : "transparent",
              }}
              onClick={() => setSubMenu("author")}
            >
              <span style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
                <span style={{ width: "12px" }} />
                <span>{AUTHOR_FORMAT_LABELS[opts.authorFormat]}</span>
              </span>
              <ChevronRight size={12} />
            </button>

            {subMenu === "author" ? (
              <div
                role="menu"
                aria-label="Author display format"
                style={{
                  position: "absolute",
                  right: "100%",
                  top: 0,
                  minWidth: "220px",
                  background: "var(--color-surface-elevated)",
                  border: "1px solid var(--color-border)",
                  borderRadius: "var(--radius-sm)",
                  boxShadow: "var(--shadow-pop)",
                  padding: "4px 0",
                  zIndex: 61,
                }}
              >
                {(
                  [
                    ["avatar", "Author Avatar"],
                    ["abbreviated", "Author Abbreviated"],
                    ["full", "Author with Full Name"],
                    ["full_email", "Author with Full Name and Email"],
                  ] as const
                ).map(([fmt, label]) => (
                  <button
                    key={fmt}
                    type="button"
                    role="menuitemradio"
                    aria-checked={opts.authorFormat === fmt}
                    className="wb-file-row"
                    style={itemStyle}
                    onClick={() => updateJournalOptions({ authorFormat: fmt })}
                  >
                    <span style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
                      <span style={{ width: "12px", textAlign: "center", fontWeight: 700 }}>
                        {opts.authorFormat === fmt ? "\u2022" : ""}
                      </span>
                      <span>{label}</span>
                    </span>
                  </button>
                ))}
                <div style={{ height: "1px", background: "var(--color-border)", margin: "4px 0" }} />
                <button
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={opts.onlyIfChanged}
                  className="wb-file-row"
                  style={itemStyle}
                  onClick={() => updateJournalOptions({ onlyIfChanged: !opts.onlyIfChanged })}
                >
                  <span style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
                    <span style={{ width: "12px", display: "inline-flex" }}>
                      {opts.onlyIfChanged ? <Check size={12} /> : null}
                    </span>
                    <span>Only If Changed</span>
                  </span>
                </button>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
