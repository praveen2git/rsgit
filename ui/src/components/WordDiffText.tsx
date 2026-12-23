import type { WordSegment } from "../utils/wordDiff";

/** Line text with its changed words marked. The colour comes from the line's own kind. */
export function WordDiffText({
  text,
  segments,
  kind,
  format = (t) => t,
}: {
  text: string;
  segments?: WordSegment[];
  kind?: "add" | "del";
  format?: (text: string) => string;
}) {
  if (!segments) return <>{format(text)}</>;
  return (
    <>
      {segments.map((s, i) =>
        s.changed ? (
          <mark key={i} className={`wb-word-${kind}`}>{format(s.text)}</mark>
        ) : (
          format(s.text)
        )
      )}
    </>
  );
}
