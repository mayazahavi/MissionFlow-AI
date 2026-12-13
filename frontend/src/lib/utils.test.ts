import { describe, expect, it } from "vitest";

import { cn, formatDate, formatTime, initials, localDayStart } from "./utils";

describe("presentation utilities", () => {
  it("formats an instant in the event timezone", () => {
    const instant = "2026-06-18T09:00:00.000Z";
    expect(formatTime(instant, "UTC")).toBe("09:00");
    expect(formatDate(instant, "UTC")).toContain("Jun 18");
  });

  it("creates compact, uppercase initials", () => {
    expect(initials("Maya Cohen")).toBe("MC");
    expect(initials("Operations Control Team")).toBe("OC");
  });

  it("uses local calendar boundaries on short clock-change days", () => {
    const day = localDayStart("2026-03-27", "Asia/Jerusalem");
    const nextDay = localDayStart("2026-03-28", "Asia/Jerusalem");
    expect(nextDay - day).toBe(23 * 60 * 60 * 1000);
    expect(formatTime(new Date(day).toISOString(), "Asia/Jerusalem")).toBe("00:00");
  });

  it("resolves conflicting Tailwind classes predictably", () => {
    expect(cn("px-2", false && "hidden", "px-5")).toContain("px-5");
    expect(cn("px-2", "px-5")).not.toContain("px-2");
  });
});
