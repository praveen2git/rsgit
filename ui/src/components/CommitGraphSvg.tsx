import type { GraphRow } from "../state/store";

const ROW_H = 22;
const CY = 11;
const LANE_STEP = 11;
const MAX_VISIBLE_LANES = 7;

function laneX(lane: number, baseX: number): number {
  return baseX + Math.min(lane, MAX_VISIBLE_LANES) * LANE_STEP;
}

function laneStroke(lane: number, isIncoming = false): string {
  if (isIncoming) return "var(--color-success)";
  return `var(--color-lane-${(lane % 6) + 1})`;
}

export function WorkingTreeRailSvg({
  dirtyCount,
  headLane = 0,
  compact = false,
  width,
}: {
  dirtyCount: number;
  headLane?: number;
  compact?: boolean;
  width?: number;
}) {
  const baseX = compact ? 8 : 10;
  const w = width ?? (compact ? 18 : 54);
  const cx = laneX(headLane, baseX);
  const stroke = dirtyCount > 0 ? "var(--color-warning)" : "var(--color-success)";
  return (
    <svg width={w} height={ROW_H} style={{ flexShrink: 0 }} aria-hidden="true">
      <line
        x1={cx}
        y1={CY + 4}
        x2={cx}
        y2={ROW_H}
        stroke={stroke}
        strokeWidth="1.5"
        strokeDasharray="2 2"
      />
      <circle
        cx={cx}
        cy={CY}
        r={3.5}
        fill={dirtyCount > 0 ? "var(--color-warning)" : "none"}
        fillOpacity={dirtyCount > 0 ? 0.25 : 0}
        stroke={stroke}
        strokeWidth="1.6"
        strokeDasharray="2 1.5"
      />
    </svg>
  );
}

export function CommitGraphSvg({
  row,
  compact = false,
  connectTopToWorkingTree = false,
  width,
}: {
  row: GraphRow;
  compact?: boolean;
  connectTopToWorkingTree?: boolean;
  width?: number;
}) {
  const baseX = compact ? 8 : 10;
  const inRails = row.inRails ?? row.activeRails ?? [];
  const outRails = row.outRails ?? row.activeRails ?? [];
  const forkEdges = row.forkEdges ?? [];
  const mergeEdges = row.mergeEdges ?? [];

  const maxRail = Math.max(
    row.lane,
    ...inRails,
    ...outRails,
    ...forkEdges.flat(),
    ...mergeEdges.flat(),
    0
  );
  const w =
    width ??
    (compact ? 18 : Math.max(54, Math.min(98, (Math.min(maxRail, MAX_VISIBLE_LANES) + 1) * LANE_STEP + baseX + 4)));

  const isIncoming = row.syncKind === "incoming";
  const isOutgoing = row.syncKind === "outgoing";
  const nodeColor = isIncoming
    ? "var(--color-success)"
    : isOutgoing || row.isHead
      ? "var(--color-accent)"
      : laneStroke(row.lane);

  const cx = laneX(row.lane, baseX);
  const visibleIn = compact ? [row.lane] : inRails;
  const visibleOut = compact ? (outRails.includes(row.lane) ? [row.lane] : []) : outRails;

  return (
    <svg width={w} height={ROW_H} style={{ flexShrink: 0 }} aria-hidden="true">
      {connectTopToWorkingTree ? (
        <line
          x1={cx}
          y1={0}
          x2={cx}
          y2={CY}
          stroke={nodeColor}
          strokeWidth="1.4"
          strokeDasharray="2 2"
        />
      ) : null}

      {/* Top half rails entering from commits above */}
      {visibleIn.map((rail) => {
        if (rail === row.lane && connectTopToWorkingTree) return null;
        const x = laneX(rail, baseX);
        return (
          <line
            key={`in-${rail}`}
            x1={x}
            y1={0}
            x2={x}
            y2={CY}
            stroke={laneStroke(rail, isIncoming && rail === row.lane)}
            strokeWidth="1.6"
          />
        );
      })}

      {/* Bottom half rails exiting toward parent commits below */}
      {visibleOut.map((rail) => {
        const x = laneX(rail, baseX);
        return (
          <line
            key={`out-${rail}`}
            x1={x}
            y1={CY}
            x2={x}
            y2={ROW_H}
            stroke={laneStroke(rail, isIncoming && rail === row.lane)}
            strokeWidth="1.6"
          />
        );
      })}

      {/* Converging branches from upper lanes into this commit */}
      {!compact
        ? forkEdges.map(([from, to], i) => {
            const x1 = laneX(from, baseX);
            const x2 = laneX(to, baseX);
            return (
              <path
                key={`fork-${i}`}
                d={`M ${x1} 0 C ${x1} ${CY * 0.65}, ${x2} ${CY * 0.35}, ${x2} ${CY}`}
                fill="none"
                stroke={laneStroke(from)}
                strokeWidth="1.6"
              />
            );
          })
        : null}

      {/* Diverging / merge edges down to parent lanes */}
      {!compact
        ? mergeEdges.map(([from, to], i) => {
            const x1 = laneX(from, baseX);
            const x2 = laneX(to, baseX);
            return (
              <path
                key={`merge-${i}`}
                d={`M ${x1} ${CY} C ${x1} ${CY + 6}, ${x2} ${ROW_H - 6}, ${x2} ${ROW_H}`}
                fill="none"
                stroke={laneStroke(to)}
                strokeWidth="1.6"
              />
            );
          })
        : null}

      {/* Commit node ring / filled dot */}
      <circle
        cx={cx}
        cy={CY}
        r={row.isHead ? 4 : 3.3}
        fill={row.isHead || isIncoming || isOutgoing ? nodeColor : "var(--color-bg)"}
        stroke={nodeColor}
        strokeWidth={row.isHead ? "1.5" : "2"}
      />
    </svg>
  );
}
