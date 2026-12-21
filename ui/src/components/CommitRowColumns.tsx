import { journalOptions, repoStatus, type GraphRow } from "../state/store";
import {
  authorBadgeColor,
  authorInitials,
  formatHumanTime,
  formatPersonDisplay,
} from "../utils/format";
import { StatusPill } from "./Primitives";

export function CommitRowColumns({
  row,
  prevRow,
  maxRefs = 4,
}: {
  row: GraphRow;
  prevRow?: GraphRow | null;
  maxRefs?: number;
}) {
  const opts = journalOptions.value;
  const headBranch = repoStatus.value?.branch;
  const useCommitter = opts.personColumn === "committer";
  const personName = useCommitter ? row.committer || row.author : row.author;
  const personEmail = useCommitter ? row.committerEmail || row.authorEmail : row.authorEmail;
  const prevPerson = prevRow
    ? useCommitter
      ? prevRow.committer || prevRow.author
      : prevRow.author
    : "";
  const isSameAsPrev = Boolean(opts.onlyIfChanged && prevPerson && prevPerson === personName);
  const emphasizeSubject =
    row.isHead || row.syncKind === "incoming" || row.syncKind === "outgoing";

  return (
    <>
      {opts.showBranchLabels
        ? row.refs.slice(0, maxRefs).map((r) => {
            const isRemoteRef = r.includes("/") && (r.startsWith("origin/") || r.startsWith("upstream/"));
            const isCurrentHead = Boolean(row.isHead && headBranch && r === headBranch);
            if (isCurrentHead) {
              return (
                <span
                  key={r}
                  className="wb-pill"
                  style={{
                    background: "var(--color-accent)",
                    color: "var(--color-on-accent)",
                    fontWeight: 700,
                    flexShrink: 0,
                  }}
                >
                  &#9654; {r}
                </span>
              );
            }
            return (
              <StatusPill key={r} tone={isRemoteRef ? "success" : "neutral"}>
                {r}
              </StatusPill>
            );
          })
        : null}

      {opts.showIdColumn ? (
        <span
          className="wb-mono"
          style={{
            fontSize: "11px",
            color: "var(--color-text-muted)",
            flexShrink: 0,
            width: "56px",
          }}
        >
          {row.shortOid}
        </span>
      ) : null}

      <span
        style={{
          fontWeight: emphasizeSubject ? 600 : 400,
          color: row.syncKind === "incoming" ? "var(--color-diff-add-text)" : "inherit",
          flex: 1,
          minWidth: 0,
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
        }}
      >
        {row.compactedCount && row.compactedCount > 1 ? (
          <span
            className="wb-pill"
            style={{ marginRight: "6px", fontSize: "10px", padding: "0 5px" }}
            title={`${row.compactedCount} linear commits compacted`}
          >
            &times;{row.compactedCount}
          </span>
        ) : null}
        {row.subject}
      </span>

      {opts.personColumn !== "neither" ? (
        opts.authorFormat === "avatar" ? (
          <span
            className="wb-author-badge"
            style={{
              background: row.syncKind === "incoming" ? "var(--color-success)" : authorBadgeColor(personName),
              opacity: isSameAsPrev ? 0.28 : 1,
            }}
            title={personEmail ? `${personName} <${personEmail}>` : personName}
          >
            {authorInitials(personName)}
          </span>
        ) : (
          <span
            title={personEmail ? `${personName} <${personEmail}>` : personName}
            style={{
              fontSize: "11.5px",
              color: "var(--color-text-muted)",
              width: opts.authorFormat === "full_email" ? "195px" : "128px",
              textAlign: "right",
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
              flexShrink: 0,
            }}
          >
            {isSameAsPrev ? "" : formatPersonDisplay(personName, personEmail, opts.authorFormat)}
          </span>
        )
      ) : null}

      {opts.showDateColumn ? (
        <span
          style={{
            color: "var(--color-text-muted)",
            fontSize: "11px",
            width: "126px",
            textAlign: "right",
            flexShrink: 0,
            fontVariantNumeric: "tabular-nums",
          }}
        >
          {formatHumanTime(row.authoredAt)}
        </span>
      ) : null}
    </>
  );
}
