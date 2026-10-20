/**
 * The sentence a person reads for a refusal they caused, by the reason the
 * API handed back, or `fallback` for one with no reason this app words.
 */
export function refusalCopy(body: unknown, fallback: string): string {
  const reason: unknown =
    typeof body === "object" && body !== null ? Reflect.get(body, "reason") : undefined;
  switch (reason) {
    case "last_method":
      return "Add another sign-in method before disconnecting this one.";
    case "current_session":
      return "Use Sign out to end the session on this device.";
    case "current_session_required":
      return "Sign in again before changing other devices.";
    case "rate_limited":
      return "Too many attempts. Please wait and try again.";
    default:
      return fallback;
  }
}

/** A short browser and system label for a device, with a neutral fallback. */
export function deviceLabel(agent: string | null): string {
  if (!agent) return "Unknown device";
  const browser = /Edg\//.test(agent)
    ? "Edge"
    : /Firefox\//.test(agent)
      ? "Firefox"
      : /Chrome\//.test(agent)
        ? "Chrome"
        : /Safari\//.test(agent)
          ? "Safari"
          : "Browser";
  const system = /Android/.test(agent)
    ? "Android"
    : /iPhone|iPad/.test(agent)
      ? "iOS"
      : /Windows/.test(agent)
        ? "Windows"
        : /Macintosh|Mac OS X/.test(agent)
          ? "macOS"
          : /Linux/.test(agent)
            ? "Linux"
            : null;
  return system ? `${browser} on ${system}` : browser;
}

/** How long ago a device was active; an invalid time never shows as a misleading date. */
export function lastActive(value: string, now: number = Date.now()): string {
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return "Activity time unavailable";
  const minutes = Math.max(0, Math.floor((now - time) / 60_000));
  if (minutes < 1) return "Active just now";
  if (minutes < 60) return `Active ${minutes} ${minutes === 1 ? "minute" : "minutes"} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `Active ${hours} ${hours === 1 ? "hour" : "hours"} ago`;
  const days = Math.floor(hours / 24);
  return `Active ${days} ${days === 1 ? "day" : "days"} ago`;
}
