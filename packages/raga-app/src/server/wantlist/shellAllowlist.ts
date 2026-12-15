/**
 * Strict URL allowlist for Electron's `shell:openExternal` Main IPC handler.
 * Permits ONLY `https://` web URLs (e.g. Bandcamp search) and macOS System Settings
 * deep links (`x-apple.systempreferences:`) for Automation privacy permissions.
 */
export function isAllowedExternalUrl(rawUrl: string): boolean {
  if (typeof rawUrl !== "string" || rawUrl.trim().length === 0) {
    return false;
  }
  const trimmed = rawUrl.trim();
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "https:" || parsed.protocol === "x-apple.systempreferences:";
  } catch {
    return false;
  }
}
