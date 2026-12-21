import { signal } from "@preact/signals";

/**
 * In-memory session bearer token.
 * Guardrail: extracted from URL hash (#token=...) on boot and immediately
 * stripped via history.replaceState so it never hits server logs, Referer
 * headers, or browser history.
 */
export const sessionToken = signal<string>("");

export function initSessionTokenFromHash(): void {
  const hash = window.location.hash;
  if (!hash) return;

  const trimmed = hash.startsWith("#") ? hash.slice(1) : hash;
  const params = new URLSearchParams(trimmed);
  const tok = params.get("token");
  if (tok) {
    sessionToken.value = tok;
    params.delete("token");
    const nextHash = params.toString();
    const cleanUrl =
      window.location.pathname +
      window.location.search +
      (nextHash ? `#${nextHash}` : "");
    window.history.replaceState(null, "", cleanUrl);
  }
}

export function setManualToken(token: string): void {
  sessionToken.value = token.trim();
}
