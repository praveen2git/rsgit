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

const bootParams = new URLSearchParams(window.location.hash.slice(1));

/** Set when this window was opened by openLogWindow; null in the main window. */
export const logWindowTarget =
  bootParams.has("log") && bootParams.has("commit")
    ? { repoId: bootParams.get("log")!, commit: bootParams.get("commit")! }
    : null;

/** Opens the Log in its own window. The desktop shell catches this URL and creates a native window. */
export function openLogWindow(repoId: string, commit: string): void {
  const params = new URLSearchParams({ token: sessionToken.value, log: repoId, commit });
  window.open(`${window.location.origin}/#${params}`, "_blank", "popup,width=1380,height=860");
}

export function setManualToken(token: string): void {
  sessionToken.value = token.trim();
}
