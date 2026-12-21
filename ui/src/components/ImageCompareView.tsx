import { useState } from "preact/hooks";
import type { ImageCompareResponse } from "../state/store";
import { Button } from "./Primitives";

export const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|svg|bmp|ico)$/i;

export function isImageFilePath(path: string): boolean {
  return IMAGE_EXT_RE.test(path);
}

/**
 * Shared Image Compare renderer supporting Side-by-Side, Wipe slider, and Alpha Blend overlay.
 */
export function ImageCompareView({
  imageCompare,
  targetPath,
  maxHeight = "60vh",
  showLabels = false,
}: {
  imageCompare: ImageCompareResponse;
  targetPath: string;
  maxHeight?: string;
  showLabels?: boolean;
}) {
  const [imageMode, setImageMode] = useState<"side_by_side" | "wipe" | "alpha">("side_by_side");
  const [sliderPct, setSliderPct] = useState(50);

  return (
    <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column", background: "var(--color-bg)" }}>
      <div
        style={{
          display: "flex",
          alignItems: "center",
          flexWrap: "wrap",
          gap: "8px",
          padding: "6px var(--space-3)",
          borderBottom: "1px solid var(--wb-gutter)",
          background: "var(--color-surface)",
          fontSize: "12px",
        }}
      >
        <span style={{ fontWeight: 600 }}>Image Compare:</span>
        {(
          [
            ["side_by_side", "Side-by-Side"],
            ["wipe", "Wipe"],
            ["alpha", "Alpha Blend"],
          ] as const
        ).map(([id, label]) => (
          <Button
            key={id}
            size="sm"
            variant={imageMode === id ? "primary" : "secondary"}
            onClick={() => setImageMode(id)}
          >
            {label}
          </Button>
        ))}
        {imageMode !== "side_by_side" ? (
          <label style={{ display: "inline-flex", alignItems: "center", gap: "8px", marginLeft: "10px" }}>
            <span>{imageMode === "wipe" ? `Wipe ${sliderPct}%` : `Opacity ${sliderPct}%`}</span>
            <input
              type="range"
              aria-label={imageMode === "wipe" ? "Image wipe position" : "Image blend opacity"}
              min={0}
              max={100}
              value={sliderPct}
              onInput={(e) => setSliderPct(Number((e.target as HTMLInputElement).value))}
            />
          </label>
        ) : null}
      </div>
      <div style={{ flex: 1, minHeight: 0, overflow: "auto", padding: "16px", display: "flex", alignItems: "center", justifyContent: "center" }}>
        {imageMode === "side_by_side" ? (
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "16px", width: "100%", height: "100%", alignItems: "center" }}>
            <div style={{ textAlign: "center" }}>
              {showLabels ? (
                <div style={{ fontSize: "11px", color: "var(--color-text-muted)", marginBottom: "6px" }}>
                  {imageCompare.leftLabel}
                </div>
              ) : null}
              {imageCompare.leftDataUri ? (
                <img
                  src={imageCompare.leftDataUri}
                  alt={`${targetPath} (${imageCompare.leftLabel})`}
                  style={{ maxWidth: "100%", maxHeight, objectFit: "contain", border: "1px solid var(--color-border)" }}
                />
              ) : (
                <div style={{ color: "var(--color-text-muted)", fontSize: "12px" }}>
                  No previous image ({imageCompare.leftLabel})
                </div>
              )}
            </div>
            <div style={{ textAlign: "center" }}>
              {showLabels ? (
                <div style={{ fontSize: "11px", color: "var(--color-text-muted)", marginBottom: "6px" }}>
                  {imageCompare.rightLabel}
                </div>
              ) : null}
              {imageCompare.rightDataUri ? (
                <img
                  src={imageCompare.rightDataUri}
                  alt={`${targetPath} (${imageCompare.rightLabel})`}
                  style={{ maxWidth: "100%", maxHeight, objectFit: "contain", border: "1px solid var(--color-border)" }}
                />
              ) : (
                <div style={{ color: "var(--color-text-muted)", fontSize: "12px" }}>Image deleted</div>
              )}
            </div>
          </div>
        ) : (
          <div style={{ position: "relative", maxWidth: "100%", maxHeight, border: "1px solid var(--color-border)" }}>
            {imageCompare.leftDataUri ? (
              <img
                src={imageCompare.leftDataUri}
                alt={`${targetPath} base`}
                style={{ display: "block", maxWidth: "100%", maxHeight, objectFit: "contain" }}
              />
            ) : null}
            {imageCompare.rightDataUri ? (
              <img
                src={imageCompare.rightDataUri}
                alt={`${targetPath} updated`}
                style={{
                  position: imageCompare.leftDataUri ? "absolute" : "static",
                  inset: 0,
                  maxWidth: "100%",
                  maxHeight,
                  objectFit: "contain",
                  opacity: imageMode === "alpha" ? sliderPct / 100 : 1,
                  clipPath: imageMode === "wipe" ? `inset(0 ${100 - sliderPct}% 0 0)` : undefined,
                }}
              />
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}
