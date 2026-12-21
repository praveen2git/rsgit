import { signal } from "@preact/signals";
import type { ComponentChildren } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import { Maximize2, Minimize2, X } from "lucide-preact";
import { dockAction, persistUiSetting, settingsHydratedTick } from "../state/store";
import { Button } from "./Primitives";

export type DropZone = "left" | "right" | "top" | "bottom" | "center";

export type DockNode =
  | {
      id: string;
      kind: "tabs";
      tabs: string[];
      activeTab: string;
    }
  | {
      id: string;
      kind: "split";
      dir: "row" | "col";
      ratio: number;
      a: DockNode;
      b: DockNode;
    };

export interface DockPaneDef {
  id: string;
  title: string;
  headingLevel?: 1 | 2 | null;
  ariaLabel?: string;
  actions?: ComponentChildren;
  content: ComponentChildren;
}

const activeDragPane = signal<string | null>(null);

let idCounter = 1;
function nextNodeId(prefix = "dn"): string {
  idCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${idCounter}`;
}

export function collectPaneIds(node: DockNode): string[] {
  if (node.kind === "tabs") return [...node.tabs];
  return [...collectPaneIds(node.a), ...collectPaneIds(node.b)];
}

export function removePane(node: DockNode, paneId: string): DockNode | null {
  if (node.kind === "tabs") {
    const nextTabs = node.tabs.filter((t) => t !== paneId);
    if (nextTabs.length === 0) return null;
    const nextActive = nextTabs.includes(node.activeTab) ? node.activeTab : nextTabs[0];
    return { ...node, tabs: nextTabs, activeTab: nextActive };
  }
  const nextA = removePane(node.a, paneId);
  const nextB = removePane(node.b, paneId);
  if (!nextA) return nextB;
  if (!nextB) return nextA;
  return { ...node, a: nextA, b: nextB };
}

export function insertPane(
  node: DockNode,
  targetLeafId: string,
  paneId: string,
  zone: DropZone
): DockNode {
  if (node.kind === "tabs") {
    if (node.id !== targetLeafId) return node;
    if (zone === "center") {
      const nextTabs = node.tabs.includes(paneId) ? node.tabs : [...node.tabs, paneId];
      return { ...node, tabs: nextTabs, activeTab: paneId };
    }
    const newLeaf: DockNode = {
      id: nextNodeId("leaf"),
      kind: "tabs",
      tabs: [paneId],
      activeTab: paneId,
    };
    const dir: "row" | "col" = zone === "left" || zone === "right" ? "row" : "col";
    if (zone === "left" || zone === "top") {
      return { id: nextNodeId("split"), kind: "split", dir, ratio: 0.36, a: newLeaf, b: node };
    }
    return { id: nextNodeId("split"), kind: "split", dir, ratio: 0.64, a: node, b: newLeaf };
  }
  return {
    ...node,
    a: insertPane(node.a, targetLeafId, paneId, zone),
    b: insertPane(node.b, targetLeafId, paneId, zone),
  };
}

export function moveDockPane(
  root: DockNode,
  paneId: string,
  targetLeafId: string,
  zone: DropZone
): DockNode {
  const leaf = findLeafById(root, targetLeafId);
  if (!leaf) return root;
  // Dropping onto its own solo leaf is a no-op
  if (leaf.kind === "tabs" && leaf.tabs.length === 1 && leaf.tabs[0] === paneId) {
    return root;
  }
  // If dropping inside same multi-tab leaf center, just focus tab
  if (zone === "center" && leaf.kind === "tabs" && leaf.tabs.includes(paneId)) {
    return setLeafActive(root, targetLeafId, paneId);
  }
  const stripped = removePane(root, paneId);
  if (!stripped) return root;
  // If stripping removed targetLeafId (e.g. target had only paneId), guard
  if (!findLeafById(stripped, targetLeafId)) return root;
  return insertPane(stripped, targetLeafId, paneId, zone);
}

function findLeafById(node: DockNode, leafId: string): DockNode | null {
  if (node.kind === "tabs") return node.id === leafId ? node : null;
  return findLeafById(node.a, leafId) ?? findLeafById(node.b, leafId);
}

function findFirstLeafId(node: DockNode): string {
  if (node.kind === "tabs") return node.id;
  return findFirstLeafId(node.a);
}

function findLeafWithPane(node: DockNode, paneId: string): DockNode | null {
  if (node.kind === "tabs") return node.tabs.includes(paneId) ? node : null;
  return findLeafWithPane(node.a, paneId) ?? findLeafWithPane(node.b, paneId);
}

function setLeafActive(node: DockNode, leafId: string, paneId: string): DockNode {
  if (node.kind === "tabs") {
    if (node.id !== leafId || !node.tabs.includes(paneId)) return node;
    return { ...node, activeTab: paneId };
  }
  return {
    ...node,
    a: setLeafActive(node.a, leafId, paneId),
    b: setLeafActive(node.b, leafId, paneId),
  };
}

function updateSplitRatio(node: DockNode, splitId: string, ratio: number): DockNode {
  if (node.kind === "tabs") return node;
  if (node.id === splitId) {
    return { ...node, ratio: Math.max(0.15, Math.min(0.85, ratio)) };
  }
  return {
    ...node,
    a: updateSplitRatio(node.a, splitId, ratio),
    b: updateSplitRatio(node.b, splitId, ratio),
  };
}

function sanitizeLayout(node: DockNode | null, validIds: Set<string>): DockNode | null {
  if (!node) return null;
  if (node.kind === "tabs") {
    const tabs = node.tabs.filter((t) => validIds.has(t));
    if (tabs.length === 0) return null;
    const activeTab = tabs.includes(node.activeTab) ? node.activeTab : tabs[0];
    return { id: node.id || nextNodeId("leaf"), kind: "tabs", tabs, activeTab };
  }
  const a = sanitizeLayout(node.a, validIds);
  const b = sanitizeLayout(node.b, validIds);
  if (!a) return b;
  if (!b) return a;
  return {
    id: node.id || nextNodeId("split"),
    kind: "split",
    dir: node.dir === "row" ? "row" : "col",
    ratio: typeof node.ratio === "number" ? Math.max(0.15, Math.min(0.85, node.ratio)) : 0.5,
    a,
    b,
  };
}

function loadLayout(storageKey: string, defaultLayout: DockNode, validIds: Set<string>): DockNode {
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return defaultLayout;
    const parsed = JSON.parse(raw) as DockNode;
    return sanitizeLayout(parsed, validIds) ?? defaultLayout;
  } catch {
    return defaultLayout;
  }
}

function saveLayout(storageKey: string, layout: DockNode, clear = false): void {
  persistUiSetting(storageKey, clear ? null : layout);
}

function computeZone(rect: DOMRect, clientX: number, clientY: number): DropZone {
  const rx = rect.width > 0 ? (clientX - rect.left) / rect.width : 0.5;
  const ry = rect.height > 0 ? (clientY - rect.top) / rect.height : 0.5;
  if (rx < 0.23) return "left";
  if (rx > 0.77) return "right";
  if (ry < 0.23) return "top";
  if (ry > 0.77) return "bottom";
  return "center";
}

function dropHintStyle(zone: DropZone): Record<string, string> {
  switch (zone) {
    case "left":
      return { left: "2px", top: "2px", bottom: "2px", width: "32%" };
    case "right":
      return { right: "2px", top: "2px", bottom: "2px", width: "32%" };
    case "top":
      return { left: "2px", right: "2px", top: "2px", height: "32%" };
    case "bottom":
      return { left: "2px", right: "2px", bottom: "2px", height: "32%" };
    default:
      return { inset: "4px" };
  }
}

export function DockWorkspace({
  workspaceKey,
  defaultLayout,
  panes,
}: {
  workspaceKey: "standard" | "log" | "working_tree";
  defaultLayout: DockNode;
  panes: Record<string, DockPaneDef>;
}) {
  const storageKey = `hl.dock.v2.${workspaceKey}`;
  const validIds = new Set(Object.keys(panes));
  const [layout, setLayout] = useState<DockNode>(() =>
    loadLayout(storageKey, defaultLayout, validIds)
  );
  const [maximizedPane, setMaximizedPane] = useState<string | null>(null);
  const [hoverDrop, setHoverDrop] = useState<{ leafId: string; zone: DropZone } | null>(null);
  const lastHandledNonce = useRef<number>(0);

  const commitLayout = (next: DockNode, isReset = false) => {
    setLayout(next);
    saveLayout(storageKey, next, isReset);
  };

  useEffect(() => {
    if (settingsHydratedTick.value > 0) {
      setLayout(loadLayout(storageKey, defaultLayout, validIds));
    }
  }, [settingsHydratedTick.value]);

  useEffect(() => {
    const ev = dockAction.value;
    if (!ev || ev.nonce === lastHandledNonce.current) return;
    if (ev.workspace !== workspaceKey && ev.workspace !== "all") return;
    lastHandledNonce.current = ev.nonce;

    if (ev.type === "reset") {
      setMaximizedPane(null);
      commitLayout(defaultLayout, true);
      return;
    }
    if (ev.paneId && panes[ev.paneId]) {
      const existing = findLeafWithPane(layout, ev.paneId);
      if (ev.type === "focus") {
        if (existing) {
          commitLayout(setLeafActive(layout, existing.id, ev.paneId));
        } else {
          const targetId = findFirstLeafId(layout);
          commitLayout(insertPane(layout, targetId, ev.paneId, "center"));
        }
      } else if (ev.type === "toggle") {
        const visibleCount = collectPaneIds(layout).length;
        if (existing && visibleCount > 1) {
          const stripped = removePane(layout, ev.paneId);
          if (stripped) commitLayout(stripped);
          if (maximizedPane === ev.paneId) setMaximizedPane(null);
        } else if (!existing) {
          const targetId = findFirstLeafId(layout);
          commitLayout(insertPane(layout, targetId, ev.paneId, "right"));
        }
      }
    }
  }, [dockAction.value]);

  const visiblePaneIds = collectPaneIds(layout);

  const renderTabHeading = (pane: DockPaneDef, leafId: string, isActive: boolean, singleTab: boolean) => {
    const dragProps = {
      draggable: true,
      "data-pane-id": pane.id,
      className: `wb-pane-tab wb-dock-tab ${isActive ? "active" : ""} ${activeDragPane.value === pane.id ? "dragging" : ""}`,
      title: "Drag tab to dock or reorder pane",
      style: {
        fontSize: "11.5px",
        fontWeight: isActive ? 600 : 500,
        margin: 0,
      },
      onDragStart: (e: DragEvent) => {
        activeDragPane.value = pane.id;
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("text/x-rsgit-pane", pane.id);
          e.dataTransfer.setData("text/plain", pane.id);
        }
      },
      onDragEnd: () => {
        activeDragPane.value = null;
        setHoverDrop(null);
      },
    };

    if (singleTab && pane.headingLevel === 1) {
      return (
        <h1 key={pane.id} {...dragProps}>
          {pane.title}
        </h1>
      );
    }
    if (singleTab && pane.headingLevel === 2) {
      return (
        <h2 key={pane.id} {...dragProps}>
          {pane.title}
        </h2>
      );
    }

    const btn = (
      <button
        type="button"
        {...dragProps}
        onClick={() => {
          if (!isActive) {
            commitLayout(setLeafActive(layout, leafId, pane.id));
          }
        }}
      >
        {pane.title}
      </button>
    );

    if (isActive && pane.headingLevel === 1) {
      return (
        <h1 key={pane.id} style={{ margin: 0, display: "inline-flex", alignItems: "stretch", fontSize: "inherit" }}>
          {btn}
        </h1>
      );
    }
    if (isActive && pane.headingLevel === 2) {
      return (
        <h2 key={pane.id} style={{ margin: 0, display: "inline-flex", alignItems: "stretch", fontSize: "inherit" }}>
          {btn}
        </h2>
      );
    }
    return <span key={pane.id} style={{ display: "inline-flex", alignItems: "stretch" }}>{btn}</span>;
  };

  const renderLeaf = (leaf: Extract<DockNode, { kind: "tabs" }>, flexStyle?: Record<string, string>) => {
    const activePane = panes[leaf.activeTab] ?? panes[leaf.tabs[0]];
    if (!activePane) return null;
    const singleTab = leaf.tabs.length === 1;
    const isMax = maximizedPane === activePane.id;

    return (
      <section
        key={leaf.id}
        className="wb-pane wb-dock-leaf"
        data-leaf-id={leaf.id}
        aria-label={activePane.ariaLabel ?? activePane.title}
        style={flexStyle}
        onDragOver={(e) => {
          const dragging = activeDragPane.value;
          if (!dragging) return;
          e.preventDefault();
          if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
          const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
          const zone = computeZone(rect, e.clientX, e.clientY);
          if (!hoverDrop || hoverDrop.leafId !== leaf.id || hoverDrop.zone !== zone) {
            setHoverDrop({ leafId: leaf.id, zone });
          }
        }}
        onDragLeave={(e) => {
          const next = e.relatedTarget as Node | null;
          if (next && (e.currentTarget as HTMLElement).contains(next)) return;
          if (hoverDrop?.leafId === leaf.id) setHoverDrop(null);
        }}
        onDrop={(e) => {
          e.preventDefault();
          const fromData = e.dataTransfer?.getData("text/x-rsgit-pane") || e.dataTransfer?.getData("text/plain");
          const sourcePane = activeDragPane.value || fromData;
          activeDragPane.value = null;
          const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
          const zone = computeZone(rect, e.clientX, e.clientY);
          setHoverDrop(null);
          if (sourcePane && panes[sourcePane]) {
            commitLayout(moveDockPane(layout, sourcePane, leaf.id, zone));
          }
        }}
      >
        <div className="wb-pane-header">
          <div style={{ display: "flex", alignItems: "stretch", minWidth: 0, flex: "1 1 auto", overflowX: "auto", scrollbarWidth: "none" }}>
            {leaf.tabs.map((tid) => {
              const p = panes[tid];
              if (!p) return null;
              return renderTabHeading(p, leaf.id, tid === activePane.id, singleTab);
            })}
          </div>

          <div style={{ display: "inline-flex", alignItems: "center", flexWrap: "wrap", gap: "3px", flexShrink: 1, minWidth: 0, maxWidth: "100%", paddingLeft: "4px" }}>
            {activePane.actions}
            <Button
              size="sm"
              variant="ghost"
              aria-label={isMax ? `Restore ${activePane.title}` : `Maximize ${activePane.title}`}
              title={isMax ? "Restore view" : "Maximize view"}
              style={{ height: "20px", padding: "0 3px" }}
              onClick={() => setMaximizedPane(isMax ? null : activePane.id)}
            >
              {isMax ? <Minimize2 size={11} /> : <Maximize2 size={11} />}
            </Button>
            {visiblePaneIds.length > 1 && !isMax ? (
              <Button
                size="sm"
                variant="ghost"
                aria-label={`Hide ${activePane.title}`}
                title="Hide view (restore via Window menu)"
                style={{ height: "20px", padding: "0 3px" }}
                onClick={() => {
                  const next = removePane(layout, activePane.id);
                  if (next) commitLayout(next);
                }}
              >
                <X size={11} />
              </Button>
            ) : null}
          </div>
        </div>

        <div style={{ flex: 1, minHeight: 0, minWidth: 0, display: "flex", flexDirection: "column", overflow: "hidden" }}>
          {activePane.content}
        </div>

        {hoverDrop?.leafId === leaf.id ? (
          <div className="wb-dock-drop-overlay" aria-hidden="true">
            <div className="wb-dock-drop-hint" style={dropHintStyle(hoverDrop.zone)} />
          </div>
        ) : null}
      </section>
    );
  };

  const renderNode = (node: DockNode, style?: Record<string, string>): ComponentChildren => {
    if (node.kind === "tabs") {
      return renderLeaf(node, style);
    }
    return <SplitContainer key={node.id} node={node} style={style} onResize={(r) => commitLayout(updateSplitRatio(layout, node.id, r))} renderChild={renderNode} />;
  };

  if (maximizedPane && panes[maximizedPane]) {
    const soloLeaf: Extract<DockNode, { kind: "tabs" }> = {
      id: "maximized-leaf",
      kind: "tabs",
      tabs: [maximizedPane],
      activeTab: maximizedPane,
    };
    return <div className="wb-dock-root">{renderLeaf(soloLeaf, { flex: "1 1 0%" })}</div>;
  }

  return <div className="wb-dock-root">{renderNode(layout, { flex: "1 1 0%" })}</div>;
}

function SplitContainer({
  node,
  style,
  onResize,
  renderChild,
}: {
  node: Extract<DockNode, { kind: "split" }>;
  style?: Record<string, string>;
  onResize: (ratio: number) => void;
  renderChild: (child: DockNode, style?: Record<string, string>) => ComponentChildren;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);

  const startResize = (e: PointerEvent) => {
    e.preventDefault();
    setDragging(true);
    const onMove = (ev: PointerEvent) => {
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const ratio =
        node.dir === "row"
          ? rect.width > 0 ? (ev.clientX - rect.left) / rect.width : node.ratio
          : rect.height > 0 ? (ev.clientY - rect.top) / rect.height : node.ratio;
      onResize(ratio);
    };
    const onUp = () => {
      setDragging(false);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const aFlex = `0 0 calc(${(node.ratio * 100).toFixed(2)}% - 2px)`;
  const bFlex = "1 1 0%";

  return (
    <div
      ref={containerRef}
      className="wb-dock-split"
      style={{
        flexDirection: node.dir === "row" ? "row" : "column",
        ...style,
      }}
    >
      {renderChild(node.a, { flex: aFlex })}
      <div
        className={`${node.dir === "row" ? "wb-resizer-v" : "wb-resizer-h"} ${dragging ? "active" : ""}`}
        onPointerDown={startResize}
        onDblClick={() => onResize(0.5)}
      />
      {renderChild(node.b, { flex: bFlex })}
    </div>
  );
}
