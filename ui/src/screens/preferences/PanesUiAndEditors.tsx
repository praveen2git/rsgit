import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { Plus, RotateCcw, Trash2 } from "lucide-preact";
import type { ExtendedPreferences, SpellDictionaryEntry } from "../../state/extendedPreferences";
import { DEFAULT_EXTENDED_PREFERENCES, DEFAULT_SHORTCUT_DEFS } from "../../state/extendedPreferences";
import {
  ACCENT_PRESETS,
  pushToast,
  restoreAllConfirmations,
  type AccentPresetId,
  type UserPreferences,
} from "../../state/store";
import { formatDateWithPattern } from "../../utils/format";
import { Button, Input } from "../../components/Primitives";
import { CHECK_ROW_STYLE, SECTION_HEADER_STYLE } from "./PreferencesCatalog";

const PREVIEW_SNIPPETS: Record<
  ExtendedPreferences["textEditors"]["previewLanguage"],
  string[]
> = {
  "c++": [
    "// Line comment",
    "/* Block comment */",
    "void function(int parameter) {",
    "    char* string = \"string\";",
    "    int x = 10 + 1; // changed",
    "}",
  ],
  rust: [
    "// Line comment",
    "pub fn compute(limit: usize) -> usize {",
    "    let msg = \"rsgit preview\";",
    "    limit.saturating_add(1)",
    "}",
  ],
  typescript: [
    "// Line comment",
    "export function greet(name: string): string {",
    "  const prefix = \"Hello\";",
    "  return `${prefix}, ${name}`;",
    "}",
  ],
  json: [
    "{",
    "  \"name\": \"rsgit\",",
    "  \"theme\": \"classic\",",
    "  \"tabSize\": 4",
    "}",
  ],
};

export function UserInterfacePane({
  core,
  setCore,
  ext,
  setExt,
  draftAccent,
  draftCustomHex,
  onSelectAccent,
  onSelectTheme,
}: {
  core: UserPreferences;
  setCore: (next: UserPreferences) => void;
  ext: ExtendedPreferences;
  setExt: (next: ExtendedPreferences) => void;
  draftAccent: AccentPresetId;
  draftCustomHex: string;
  onSelectAccent: (id: AccentPresetId, hex?: string) => void;
  onSelectTheme: (theme: UserPreferences["theme"]) => void;
}) {
  const ui = ext.ui;
  const patch = (next: Partial<ExtendedPreferences["ui"]>) =>
    setExt({ ...ext, ui: { ...ui, ...next } });

  const previewText = useMemo(
    () =>
      formatDateWithPattern(
        Math.floor(Date.now() / 1000) - 86_400 * 3,
        ui.dateFormat,
        ui.timeFormat,
        ui.showVerboseDate
      ),
    [ui.dateFormat, ui.timeFormat, ui.showVerboseDate]
  );

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
      <h2 style={{ margin: 0, fontSize: "16px", fontWeight: 600 }}>User Interface</h2>

      <section style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
          <label htmlFor="pref-ui-language" style={{ fontSize: "12px", fontWeight: 500 }}>
            Language*
          </label>
          <select
            id="pref-ui-language"
            className="wb-input wb-input-sm"
            value={ui.language}
            onChange={(e) =>
              patch({ language: (e.target as HTMLSelectElement).value as ExtendedPreferences["ui"]["language"] })
            }
          >
            <option value="en">English</option>
            <option value="ja">Japanese (ja_JP)</option>
            <option value="ru">Russian (ru_RU)</option>
            <option value="zh">Chinese (zh_CN)</option>
          </select>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
          <label htmlFor="pref-theme" style={{ fontSize: "12px", fontWeight: 500 }}>
            Color Theme
          </label>
          <select
            id="pref-theme"
            className="wb-input wb-input-sm"
            value={core.theme}
            onChange={(e) => {
              const nextTheme = (e.target as HTMLSelectElement).value as UserPreferences["theme"];
              setCore({ ...core, theme: nextTheme });
              onSelectTheme(nextTheme);
            }}
          >
            <option value="system">Follow System</option>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
          </select>
        </div>
      </section>

      <section style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
        <span style={{ fontSize: "12px", fontWeight: 500 }}>Accent Color</span>
        <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: "6px" }}>
          {ACCENT_PRESETS.map((p) => {
            const active = draftAccent === p.id;
            return (
              <button
                key={p.id}
                type="button"
                aria-pressed={active}
                className={`wb-btn wb-btn-sm ${active ? "wb-btn-primary" : "wb-btn-secondary"}`}
                onClick={() => onSelectAccent(p.id)}
              >
                <span
                  style={{
                    width: "10px",
                    height: "10px",
                    borderRadius: "999px",
                    background: p.light,
                    border: "1px solid rgba(255,255,255,0.65)",
                    flexShrink: 0,
                  }}
                />
                <span>{p.label}</span>
              </button>
            );
          })}
          <label
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: "6px",
              padding: "0 8px",
              height: "24px",
              borderRadius: "var(--radius-sm)",
              border: `1px solid ${draftAccent === "custom" ? "var(--color-accent)" : "var(--color-border-input)"}`,
              background: "var(--color-surface-elevated)",
              fontSize: "11.5px",
              cursor: "pointer",
            }}
          >
            <input
              type="color"
              aria-label="Custom accent color"
              value={draftCustomHex}
              onInput={(e) => onSelectAccent("custom", (e.target as HTMLInputElement).value)}
              style={{ width: "16px", height: "16px", padding: 0, border: "none", background: "transparent", cursor: "pointer" }}
            />
            <span>Custom ({draftCustomHex})</span>
          </label>
        </div>
      </section>

      <label style={CHECK_ROW_STYLE}>
        <input
          type="checkbox"
          checked={ui.showWelcomeDialog}
          onChange={(e) => patch({ showWelcomeDialog: (e.target as HTMLInputElement).checked })}
        />
        <span>Show welcome dialog if no repository will be opened</span>
      </label>

      <section style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
        <div style={{ display: "flex", flexDirection: "column", gap: "5px" }}>
          <h3 style={SECTION_HEADER_STYLE}>Double-Clicking Local File</h3>
          {(
            [
              ["show_changes_or_open", "Show Changes / Open"],
              ["stage_toggle", "Stage / Unstage"],
            ] as const
          ).map(([val, label]) => (
            <label key={val} style={CHECK_ROW_STYLE}>
              <input
                type="radio"
                name="pref-dblclick-file"
                checked={ui.doubleClickFile === val}
                onChange={() => patch({ doubleClickFile: val })}
              />
              <span>{label}</span>
            </label>
          ))}
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: "5px" }}>
          <h3 style={SECTION_HEADER_STYLE}>File Name Match</h3>
          {(
            [
              ["exact", "Exact case"],
              ["ignore_case", "Ignore case"],
              ["smart_upper", "Smart upper case (e.g. FoB -> FooBar)"],
            ] as const
          ).map(([val, label]) => (
            <label key={val} style={CHECK_ROW_STYLE}>
              <input
                type="radio"
                name="pref-filename-match"
                checked={ui.fileNameMatch === val}
                onChange={() => patch({ fileNameMatch: val })}
              />
              <span>{label}</span>
            </label>
          ))}
        </div>
      </section>

      <section style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
        <h3 style={SECTION_HEADER_STYLE}>Date and Time</h3>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px" }}>
          <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
            <label htmlFor="pref-date-format" style={{ fontSize: "12px", fontWeight: 500 }}>
              Date Format
            </label>
            <select
              id="pref-date-format"
              className="wb-input wb-input-sm"
              value={ui.dateFormat}
              onChange={(e) =>
                patch({ dateFormat: (e.target as HTMLSelectElement).value as ExtendedPreferences["ui"]["dateFormat"] })
              }
            >
              <option value="dd.MM.yyyy">dd.MM.yyyy</option>
              <option value="yyyy-MM-dd">yyyy-MM-dd</option>
              <option value="MM/dd/yyyy">MM/dd/yyyy</option>
              <option value="dd/MM/yyyy">dd/MM/yyyy</option>
            </select>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
            <label htmlFor="pref-time-format" style={{ fontSize: "12px", fontWeight: 500 }}>
              Time Format
            </label>
            <select
              id="pref-time-format"
              className="wb-input wb-input-sm"
              value={ui.timeFormat}
              onChange={(e) =>
                patch({ timeFormat: (e.target as HTMLSelectElement).value as ExtendedPreferences["ui"]["timeFormat"] })
              }
            >
              <option value="hh:mm a">hh:mm a (12-hour)</option>
              <option value="HH:mm">HH:mm (24-hour)</option>
              <option value="HH:mm:ss">HH:mm:ss (with seconds)</option>
            </select>
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: "12px" }}>
          <label style={CHECK_ROW_STYLE}>
            <input
              type="checkbox"
              checked={ui.showVerboseDate}
              onChange={(e) => patch({ showVerboseDate: (e.target as HTMLInputElement).checked })}
            />
            <span>Show verbose date (Today / Yesterday / weekday)</span>
          </label>
          <span style={{ color: "var(--color-text-muted)" }}>
            Preview: <code>{previewText}</code>
          </span>
        </div>
      </section>

      <section style={{ display: "flex", alignItems: "center", justifyContent: "space-between", paddingTop: "4px" }}>
        <span style={{ fontSize: "12px", fontWeight: 500 }}>Confirmations</span>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          onClick={() => {
            restoreAllConfirmations();
            pushToast("success", "All confirmation dialogs restored");
          }}
        >
          Restore all confirmation dialogs
        </Button>
      </section>
    </div>
  );
}

export function BuiltInTextEditorsPane({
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
  const ed = ext.textEditors;
  const [subTab, setSubTab] = useState<"font_colors" | "behavior" | "languages">("font_colors");
  const [newPattern, setNewPattern] = useState("");
  const [newLanguage, setNewLanguage] = useState("");

  const patch = (next: Partial<ExtendedPreferences["textEditors"]>) =>
    setExt({ ...ext, textEditors: { ...ed, ...next } });
  const patchColor = (key: keyof ExtendedPreferences["textEditors"]["colors"], val: string) =>
    patch({ colors: { ...ed.colors, [key]: val } });

  const fontChoices = ed.fixedWidthOnly
    ? [
        "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
        "Consolas, 'Courier New', monospace",
        "'JetBrains Mono', monospace",
        "'Fira Code', monospace",
      ]
    : [
        "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
        "Consolas, 'Courier New', monospace",
        "'JetBrains Mono', monospace",
        "system-ui, -apple-system, sans-serif",
      ];

  const colorRows: Array<{
    key: keyof ExtendedPreferences["textEditors"]["colors"];
    label: string;
    fallback: string;
  }> = [
    { key: "textFg", label: "Text Foreground", fallback: "#1e293b" },
    { key: "gutterFg", label: "Gutter Foreground", fallback: "#64748b" },
    { key: "currentLineBg", label: "Current Line", fallback: "#f1f5f9" },
    { key: "addedBg", label: "Added Line", fallback: "#dcfce7" },
    { key: "removedBg", label: "Removed Line", fallback: "#fee2e2" },
    { key: "modifiedBg", label: "Modified Line", fallback: "#fef9c3" },
    { key: "conflictBg", label: "Conflict Line", fallback: "#fde68a" },
  ];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
      <h2 style={{ margin: 0, fontSize: "16px", fontWeight: 600 }}>Built-in Text Editors</h2>

      <div style={{ display: "flex", gap: "4px", borderBottom: "1px solid var(--color-border)", paddingBottom: "6px" }}>
        {(
          [
            ["font_colors", "Font and Colors"],
            ["behavior", "Behavior"],
            ["languages", "Languages"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            className={`wb-btn wb-btn-sm ${subTab === id ? "wb-btn-primary" : "wb-btn-secondary"}`}
            onClick={() => setSubTab(id)}
          >
            {label}
          </button>
        ))}
      </div>

      {subTab === "font_colors" ? (
        <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
          <div style={{ display: "grid", gridTemplateColumns: "2fr 90px auto", gap: "8px", alignItems: "end" }}>
            <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
              <label htmlFor="pref-ed-font" style={{ fontSize: "12px", fontWeight: 500 }}>
                Font Family
              </label>
              <select
                id="pref-ed-font"
                className="wb-input wb-input-sm"
                value={ed.fontFamily}
                onChange={(e) => patch({ fontFamily: (e.target as HTMLSelectElement).value })}
              >
                {fontChoices.map((f) => (
                  <option key={f} value={f}>
                    {f.split(",")[0].replace(/['"]/g, "")}
                  </option>
                ))}
              </select>
            </div>
            <Input
              type="number"
              label="Size"
              value={String(ed.fontSize)}
              min={9}
              max={24}
              onInput={(e) => {
                const n = Number((e.target as HTMLInputElement).value);
                if (Number.isFinite(n)) patch({ fontSize: Math.max(9, Math.min(24, n)) });
              }}
            />
            <label style={{ ...CHECK_ROW_STYLE, paddingBottom: "4px" }}>
              <input
                type="checkbox"
                checked={ed.fixedWidthOnly}
                onChange={(e) => patch({ fixedWidthOnly: (e.target as HTMLInputElement).checked })}
              />
              <span>Fixed-width only</span>
            </label>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px" }}>
            <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
              <label htmlFor="pref-diff-layout" style={{ fontSize: "12px", fontWeight: 500 }}>
                Default Diff Layout
              </label>
              <select
                id="pref-diff-layout"
                className="wb-input wb-input-sm"
                value={core.diffLayout}
                onChange={(e) =>
                  setCore({
                    ...core,
                    diffLayout: (e.target as HTMLSelectElement).value as UserPreferences["diffLayout"],
                  })
                }
              >
                <option value="side_by_side">Side-by-Side</option>
                <option value="unified">Unified</option>
              </select>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: "4px", justifyContent: "flex-end" }}>
              <label style={CHECK_ROW_STYLE}>
                <input
                  type="checkbox"
                  checked={core.diffWordWrap}
                  onChange={(e) => setCore({ ...core, diffWordWrap: (e.target as HTMLInputElement).checked })}
                />
                <span>Word-wrap long diff lines</span>
              </label>
              <label style={CHECK_ROW_STYLE}>
                <input
                  type="checkbox"
                  checked={core.moveDetection}
                  onChange={(e) => setCore({ ...core, moveDetection: (e.target as HTMLInputElement).checked })}
                />
                <span>Detect moved/copied lines</span>
              </label>
            </div>
          </div>

          <label style={CHECK_ROW_STYLE}>
            <input
              type="checkbox"
              checked={ed.highlightCurrentLine}
              onChange={(e) => patch({ highlightCurrentLine: (e.target as HTMLInputElement).checked })}
            />
            <span>Highlight current line</span>
          </label>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: "6px" }}>
            {colorRows.map((row) => {
              const current = ed.colors[row.key];
              return (
                <div
                  key={row.key}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: "6px",
                    padding: "4px 8px",
                    border: "1px solid var(--color-border)",
                    borderRadius: "var(--radius-sm)",
                    fontSize: "12px",
                  }}
                >
                  <span>{row.label}</span>
                  <div style={{ display: "flex", alignItems: "center", gap: "4px" }}>
                    <input
                      type="color"
                      aria-label={row.label}
                      value={current || row.fallback}
                      onInput={(e) => patchColor(row.key, (e.target as HTMLInputElement).value)}
                      style={{ width: "24px", height: "18px", padding: 0, border: "none", background: "transparent", cursor: "pointer" }}
                    />
                    {current ? (
                      <button
                        type="button"
                        className="wb-btn wb-btn-ghost wb-btn-sm"
                        style={{ padding: "0 4px", fontSize: "10px" }}
                        onClick={() => patchColor(row.key, "")}
                      >
                        Reset
                      </button>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <span style={{ fontSize: "12px", fontWeight: 500 }}>Preview:</span>
              <select
                aria-label="Preview language"
                className="wb-input wb-input-sm"
                style={{ width: "130px" }}
                value={ed.previewLanguage}
                onChange={(e) =>
                  patch({
                    previewLanguage: (e.target as HTMLSelectElement).value as ExtendedPreferences["textEditors"]["previewLanguage"],
                  })
                }
              >
                <option value="c++">C++</option>
                <option value="rust">Rust</option>
                <option value="typescript">TypeScript</option>
                <option value="json">JSON</option>
              </select>
            </div>
            <div
              style={{
                border: "1px solid var(--color-border)",
                borderRadius: "var(--radius-sm)",
                background: "var(--color-surface)",
                fontFamily: ed.fontFamily,
                fontSize: `${ed.fontSize}px`,
                padding: "6px 0",
                overflowX: "auto",
              }}
            >
              {PREVIEW_SNIPPETS[ed.previewLanguage].map((line, idx) => {
                const bg =
                  idx === 2 && ed.highlightCurrentLine
                    ? ed.colors.currentLineBg || "var(--wb-row-selected)"
                    : idx === 4
                    ? ed.colors.addedBg || "var(--color-diff-add-bg)"
                    : "transparent";
                return (
                  <div
                    key={idx}
                    style={{
                      display: "flex",
                      gap: "10px",
                      padding: "1px 8px",
                      background: bg,
                      whiteSpace: "pre",
                    }}
                  >
                    {ed.showLineNumbers ? (
                      <span style={{ color: ed.colors.gutterFg || "var(--color-text-muted)", minWidth: "20px", textAlign: "right" }}>
                        {idx + 1}
                      </span>
                    ) : null}
                    <span style={{ color: ed.colors.textFg || "var(--color-text)" }}>
                      {ed.showWhitespace ? line.replace(/ /g, "·") : line}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      ) : null}

      {subTab === "behavior" ? (
        <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px" }}>
            <Input
              type="number"
              label="Tab Size"
              value={String(ed.tabSize)}
              min={1}
              max={16}
              onInput={(e) => {
                const n = Number((e.target as HTMLInputElement).value);
                if (Number.isFinite(n)) patch({ tabSize: Math.max(1, Math.min(16, n)) });
              }}
            />
            <Input
              type="number"
              label="Word-wrap line count limit"
              value={String(ed.wordWrapLineLimit)}
              min={100}
              max={50000}
              onInput={(e) => {
                const n = Number((e.target as HTMLInputElement).value);
                if (Number.isFinite(n)) patch({ wordWrapLineLimit: Math.max(100, Math.min(50000, n)) });
              }}
            />
          </div>
          <label style={CHECK_ROW_STYLE}>
            <input
              type="checkbox"
              checked={ed.insertSpaces}
              onChange={(e) => patch({ insertSpaces: (e.target as HTMLInputElement).checked })}
            />
            <span>Insert spaces instead of tabs</span>
          </label>
          <label style={CHECK_ROW_STYLE}>
            <input
              type="checkbox"
              checked={ed.showLineNumbers}
              onChange={(e) => patch({ showLineNumbers: (e.target as HTMLInputElement).checked })}
            />
            <span>Show line numbers in diff gutter</span>
          </label>
          <label style={CHECK_ROW_STYLE}>
            <input
              type="checkbox"
              checked={ed.showWhitespace}
              onChange={(e) => patch({ showWhitespace: (e.target as HTMLInputElement).checked })}
            />
            <span>Show whitespace characters</span>
          </label>
          <div style={{ display: "flex", flexDirection: "column", gap: "4px", maxWidth: "320px" }}>
            <label htmlFor="pref-ed-hscroll" style={{ fontSize: "12px", fontWeight: 500 }}>
              Scroll horizontally on next/previous change
            </label>
            <select
              id="pref-ed-hscroll"
              className="wb-input wb-input-sm"
              value={ed.scrollHorizontally}
              onChange={(e) =>
                patch({
                  scrollHorizontally: (e.target as HTMLSelectElement).value as ExtendedPreferences["textEditors"]["scrollHorizontally"],
                })
              }
            >
              <option value="none">Don&apos;t scroll horizontally</option>
              <option value="line_start">Line start</option>
              <option value="change_offset">Change offset</option>
            </select>
          </div>
        </div>
      ) : null}

      {subTab === "languages" ? (
        <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
          <div style={{ border: "1px solid var(--color-border)", borderRadius: "var(--radius-sm)", maxHeight: "190px", overflowY: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "12px" }}>
              <thead>
                <tr style={{ borderBottom: "1px solid var(--color-border)", textAlign: "left", color: "var(--color-text-muted)" }}>
                  <th style={{ padding: "5px 8px" }}>File Pattern</th>
                  <th style={{ padding: "5px 8px" }}>Language</th>
                  <th style={{ padding: "5px 8px", width: "44px" }} />
                </tr>
              </thead>
              <tbody>
                {ed.languageMappings.map((m, idx) => (
                  <tr key={`${m.pattern}-${idx}`} style={{ borderBottom: "1px solid var(--color-border)" }}>
                    <td style={{ padding: "4px 8px" }}><code>{m.pattern}</code></td>
                    <td style={{ padding: "4px 8px" }}>{m.language}</td>
                    <td style={{ padding: "4px 8px", textAlign: "right" }}>
                      <button
                        type="button"
                        className="wb-btn wb-btn-ghost wb-btn-sm"
                        aria-label={`Remove ${m.pattern}`}
                        onClick={() => patch({ languageMappings: ed.languageMappings.filter((_, i) => i !== idx) })}
                      >
                        <Trash2 size={12} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr auto", gap: "6px", alignItems: "end" }}>
            <Input label="Pattern" value={newPattern} placeholder="*.py" onInput={(e) => setNewPattern((e.target as HTMLInputElement).value)} />
            <Input label="Language" value={newLanguage} placeholder="Python" onInput={(e) => setNewLanguage((e.target as HTMLInputElement).value)} />
            <Button
              type="button"
              size="sm"
              variant="secondary"
              disabled={!newPattern.trim() || !newLanguage.trim()}
              onClick={() => {
                patch({
                  languageMappings: [...ed.languageMappings, { pattern: newPattern.trim(), language: newLanguage.trim() }],
                });
                setNewPattern("");
                setNewLanguage("");
              }}
            >
              <Plus size={12} /> Add
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function SpellCheckerPane({
  ext,
  setExt,
}: {
  ext: ExtendedPreferences;
  setExt: (next: ExtendedPreferences) => void;
}) {
  const dicts = ext.spellChecker.dictionaries;
  const [selectedId, setSelectedId] = useState<string | null>(dicts[0]?.id ?? null);
  const [editing, setEditing] = useState<SpellDictionaryEntry | null>(null);

  const saveList = (next: SpellDictionaryEntry[]) =>
    setExt({ ...ext, spellChecker: { dictionaries: next } });

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
      <h2 style={{ margin: 0, fontSize: "16px", fontWeight: 600 }}>Spell Checker</h2>
      <p style={{ margin: 0, fontSize: "12px", color: "var(--color-text-muted)" }}>
        Configure dictionaries used for commit message spell checking.
      </p>

      <div style={{ border: "1px solid var(--color-border)", borderRadius: "var(--radius-sm)", minHeight: "150px", maxHeight: "220px", overflowY: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "12px" }}>
          <thead>
            <tr style={{ borderBottom: "1px solid var(--color-border)", textAlign: "left", color: "var(--color-text-muted)" }}>
              <th style={{ padding: "6px 8px" }}>Name</th>
              <th style={{ padding: "6px 8px" }}>File</th>
            </tr>
          </thead>
          <tbody>
            {dicts.map((d) => (
              <tr
                key={d.id}
                onClick={() => setSelectedId(d.id)}
                style={{
                  cursor: "pointer",
                  background: selectedId === d.id ? "var(--wb-row-selected)" : "transparent",
                }}
              >
                <td style={{ padding: "5px 8px", fontWeight: 500 }}>{d.name}</td>
                <td style={{ padding: "5px 8px", color: "var(--color-text-muted)" }}><code>{d.file}</code></td>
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
          onClick={() => setEditing({ id: `dict-${Date.now()}`, name: "", file: "" })}
        >
          <Plus size={12} /> Add...
        </Button>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={!selectedId}
          onClick={() => {
            const found = dicts.find((d) => d.id === selectedId);
            if (found) setEditing({ ...found });
          }}
        >
          Edit...
        </Button>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={!selectedId}
          onClick={() => {
            saveList(dicts.filter((d) => d.id !== selectedId));
            setSelectedId(null);
          }}
        >
          <Trash2 size={12} /> Remove
        </Button>
      </div>

      {editing ? (
        <div style={{ display: "grid", gridTemplateColumns: "1fr 2fr auto auto", gap: "6px", alignItems: "end", padding: "8px", border: "1px solid var(--color-border)", borderRadius: "var(--radius-sm)" }}>
          <Input label="Name" value={editing.name} placeholder="en_GB" onInput={(e) => setEditing({ ...editing, name: (e.target as HTMLInputElement).value })} />
          <Input label="Dictionary File" value={editing.file} placeholder="${rsgitDir}/dictionaries/en_GB.dic" onInput={(e) => setEditing({ ...editing, file: (e.target as HTMLInputElement).value })} />
          <Button
            type="button"
            size="sm"
            variant="primary"
            disabled={!editing.name.trim() || !editing.file.trim()}
            onClick={() => {
              const exists = dicts.some((d) => d.id === editing.id);
              saveList(exists ? dicts.map((d) => (d.id === editing.id ? editing : d)) : [...dicts, editing]);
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

export function formatShortcutEvent(e: KeyboardEvent): string | null {
  if (["Control", "Shift", "Alt", "Meta"].includes(e.key)) return null;
  const parts: string[] = [];
  if (e.ctrlKey) parts.push("Ctrl");
  if (e.altKey) parts.push("Alt");
  if (e.shiftKey) parts.push("Shift");
  if (e.metaKey) parts.push("Meta");
  const key = e.key.length === 1 ? e.key.toUpperCase() : e.key;
  parts.push(key);
  return parts.join("+");
}

function ShortcutCaptureInput({
  onCapture,
  onCancel,
}: {
  onCapture: (combo: string) => void;
  onCancel: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    inputRef.current?.focus();
  }, []);
  return (
    <input
      ref={(el) => {
        inputRef.current = el;
        if (el && document.activeElement !== el) el.focus();
      }}
      readOnly
      aria-label="Press shortcut keys"
      className="wb-input wb-input-sm"
      value="Press key combo..."
      onKeyDown={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (e.key === "Escape") {
          onCancel();
          return;
        }
        const combo = formatShortcutEvent(e);
        if (combo) {
          onCapture(combo);
        }
      }}
      onBlur={onCancel}
    />
  );
}

export function KeyboardShortcutsPane({
  ext,
  setExt,
}: {
  ext: ExtendedPreferences;
  setExt: (next: ExtendedPreferences) => void;
}) {
  const [filter, setFilter] = useState("");
  const [capturingId, setCapturingId] = useState<string | null>(null);

  const visible = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return DEFAULT_SHORTCUT_DEFS.filter(
      (d) =>
        !q ||
        d.command.toLowerCase().includes(q) ||
        (ext.shortcuts[d.id] ?? d.defaultShortcut).toLowerCase().includes(q)
    );
  }, [filter, ext.shortcuts]);

  const setShortcut = (id: string, value: string) =>
    setExt({ ...ext, shortcuts: { ...ext.shortcuts, [id]: value } });

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
      <h2 style={{ margin: 0, fontSize: "16px", fontWeight: 600 }}>Keyboard Shortcuts</h2>

      <div style={{ display: "flex", gap: "8px", alignItems: "center" }}>
        <div style={{ flex: 1 }}>
          <Input
            label="Filter commands"
            value={filter}
            placeholder="Filter by command or key..."
            onInput={(e) => setFilter((e.target as HTMLInputElement).value)}
          />
        </div>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          style={{ marginTop: "16px" }}
          onClick={() => setExt({ ...ext, shortcuts: { ...DEFAULT_EXTENDED_PREFERENCES.shortcuts } })}
        >
          <RotateCcw size={12} /> Reset All
        </Button>
      </div>

      <div style={{ border: "1px solid var(--color-border)", borderRadius: "var(--radius-sm)", maxHeight: "260px", overflowY: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "12px" }}>
          <thead>
            <tr style={{ borderBottom: "1px solid var(--color-border)", textAlign: "left", color: "var(--color-text-muted)" }}>
              <th style={{ padding: "6px 8px" }}>Command</th>
              <th style={{ padding: "6px 8px", width: "130px" }}>Shortcut</th>
              <th style={{ padding: "6px 8px", width: "160px" }}>Actions</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((def) => {
              const current = ext.shortcuts[def.id] ?? def.defaultShortcut;
              const isCapturing = capturingId === def.id;
              return (
                <tr key={def.id} style={{ borderBottom: "1px solid var(--color-border)" }}>
                  <td style={{ padding: "5px 8px" }}>{def.command}</td>
                  <td style={{ padding: "5px 8px" }}>
                    {isCapturing ? (
                      <ShortcutCaptureInput
                        onCapture={(combo) => {
                          setShortcut(def.id, combo);
                          setCapturingId(null);
                        }}
                        onCancel={() => setCapturingId(null)}
                      />
                    ) : (
                      <code>{current || "(none)"}</code>
                    )}
                  </td>
                  <td style={{ padding: "4px 8px", display: "flex", gap: "4px" }}>
                    <Button type="button" size="sm" variant="secondary" onClick={() => setCapturingId(def.id)}>
                      Assign
                    </Button>
                    <Button type="button" size="sm" variant="ghost" onClick={() => setShortcut(def.id, "")}>
                      Clear
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      disabled={current === def.defaultShortcut}
                      onClick={() => setShortcut(def.id, def.defaultShortcut)}
                    >
                      Reset
                    </Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
