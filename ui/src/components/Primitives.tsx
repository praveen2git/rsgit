import { useEffect, useRef } from "preact/hooks";
import type { ComponentChildren, JSX } from "preact";
import { X } from "lucide-preact";
import { dismissToast, toasts } from "../state/store";

export interface ButtonProps
  extends JSX.HTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "secondary" | "ghost" | "danger";
  size?: "sm" | "md" | "lg";
  loading?: boolean;
  disabled?: boolean;
  type?: "button" | "submit" | "reset";
  children: ComponentChildren;
}

export function Button({
  variant = "secondary",
  size = "md",
  loading = false,
  disabled = false,
  type = "button",
  className = "",
  children,
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      className={`wb-btn wb-btn-${size} wb-btn-${variant} ${className}`.trim()}
      {...rest}
    >
      {loading ? <span aria-hidden="true">...</span> : null}
      {children}
    </button>
  );
}

export interface InputProps extends JSX.HTMLAttributes<HTMLInputElement> {
  label?: string;
  error?: string | null;
  size?: "sm" | "md";
  value?: string;
  placeholder?: string;
  type?: string;
  required?: boolean;
  disabled?: boolean;
  min?: number | string;
  max?: number | string;
}

export function Input({
  label,
  error,
  size = "md",
  id,
  className = "",
  ...rest
}: InputProps) {
  const inputId = id || (label ? `inp-${label.toLowerCase().replace(/\W+/g, "-")}` : undefined);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--space-1)", width: "100%" }}>
      {label ? (
        <label
          htmlFor={inputId}
          style={{ fontSize: "var(--text-sm)", fontWeight: 500, color: "var(--color-text)" }}
        >
          {label}
        </label>
      ) : null}
      <input
        id={inputId}
        aria-label={!label ? rest["aria-label"] ?? rest.placeholder : undefined}
        aria-invalid={error ? "true" : undefined}
        className={`wb-input wb-input-${size} ${error ? "error" : ""} ${className}`.trim()}
        {...rest}
      />
      {error ? (
        <span role="alert" style={{ fontSize: "var(--text-xs)", color: "var(--color-danger)" }}>
          {error}
        </span>
      ) : null}
    </div>
  );
}

export function StatusPill({
  tone = "neutral",
  children,
}: {
  tone?: "neutral" | "accent" | "danger" | "success";
  children: ComponentChildren;
}) {
  return <span className={`wb-pill ${tone === "neutral" ? "" : tone}`}>{children}</span>;
}

export function DiffStatPill({
  additions,
  deletions,
}: {
  additions?: number;
  deletions?: number;
}) {
  if (additions === undefined && deletions === undefined) return null;
  const a = additions ?? 0;
  const d = deletions ?? 0;
  if (a === 0 && d === 0) return null;
  return (
    <span
      className="wb-mono"
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: "4px",
        fontSize: "10.5px",
        flexShrink: 0,
      }}
      aria-label={`+${a} additions, -${d} deletions`}
    >
      {a > 0 ? <span style={{ color: "var(--color-success)" }}>+{a}</span> : null}
      {d > 0 ? <span style={{ color: "var(--color-danger)" }}>-{d}</span> : null}
    </span>
  );
}

export function Modal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ComponentChildren;
}) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    if (containerRef.current && !containerRef.current.contains(document.activeElement)) {
      containerRef.current.focus();
    }
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  return (
    <div
      ref={containerRef}
      tabIndex={-1}
      className="wb-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onKeyDown={(e) => {
        if (e.key === "Escape") onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="wb-modal">
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            marginBottom: "var(--space-4)",
          }}
        >
          <h2 style={{ margin: 0, fontSize: "var(--text-lg)" }}>{title}</h2>
          <Button variant="ghost" size="sm" onClick={onClose} aria-label="Close modal">
            <X size={14} />
          </Button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function ToastStack() {
  if (toasts.value.length === 0) return null;
  return (
    <div className="wb-toast-stack" aria-live="polite">
      {toasts.value.map((t) => (
        <div
          key={t.id}
          className="wb-toast"
          style={{
            borderLeft: `3px solid var(--color-${
              t.kind === "error" ? "danger" : t.kind === "success" ? "success" : "accent"
            })`,
          }}
        >
          <span
            style={{
              flex: 1,
              minWidth: 0,
              overflowWrap: "anywhere",
              whiteSpace: "pre-wrap",
              maxHeight: "110px",
              overflowY: "auto",
            }}
          >
            {t.message}
          </span>
          <Button
            variant="ghost"
            size="sm"
            style={{ flexShrink: 0 }}
            onClick={() => dismissToast(t.id)}
            aria-label="Dismiss notification"
          >
            <X size={12} />
          </Button>
        </div>
      ))}
    </div>
  );
}
