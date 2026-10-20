import { describe, expect, it } from "vitest";

import { deviceLabel, lastActive, refusalCopy } from "./account.ts";

describe("deviceLabel", () => {
  it.each([
    [null, "Unknown device"],
    ["Mozilla/5.0 (Windows NT 10.0) Chrome/120 Edg/120", "Edge on Windows"],
    ["Mozilla/5.0 (X11; Linux x86_64; rv:120.0) Firefox/120.0", "Firefox on Linux"],
    ["Mozilla/5.0 (Linux; Android 14) Chrome/120 Mobile", "Chrome on Android"],
    ["Mozilla/5.0 (iPad; CPU OS 17) Version/17 Safari/604", "Safari on iOS"],
    ["Mozilla/5.0 (Macintosh; Mac OS X 14) Version/17 Safari/605", "Safari on macOS"],
    ["curl/8.0", "Browser"],
  ])("names %s as %s", (agent, label) => {
    expect(deviceLabel(agent)).toBe(label);
  });
});

describe("lastActive", () => {
  const NOW = Date.parse("2026-10-11T12:00:00Z");
  it.each([
    ["2026-10-11T12:00:30Z", "Active just now"],
    ["2026-10-11T11:59:00Z", "Active 1 minute ago"],
    ["2026-10-11T11:15:00Z", "Active 45 minutes ago"],
    ["2026-10-11T11:00:00Z", "Active 1 hour ago"],
    ["2026-10-11T02:00:00Z", "Active 10 hours ago"],
    ["2026-10-10T12:00:00Z", "Active 1 day ago"],
    ["2026-10-01T12:00:00Z", "Active 10 days ago"],
    ["not a time", "Activity time unavailable"],
  ])("says %s as %s", (value, text) => {
    expect(lastActive(value, NOW)).toBe(text);
  });
});

describe("refusalCopy", () => {
  it("words a known reason and falls back for anything else", () => {
    expect(refusalCopy({ reason: "last_method" }, "x")).toBe(
      "Add another sign-in method before disconnecting this one.",
    );
    for (const body of [null, "text", { reason: "something_new" }, {}]) {
      expect(refusalCopy(body, "Fallback.")).toBe("Fallback.");
    }
  });
});
