import { describe, expect, it } from "vitest";

import { dayWords, versionTitle, versionWhen, versionWords, type PlanVersion } from "@/services/planVersions";

const version = (fields: Partial<PlanVersion>): PlanVersion => ({
  id: "v1",
  kind: "named",
  name: "",
  why: "",
  day: "",
  createdAt: "2026-12-18T06:44:00+00:00",
  createdBy: "Christian Khairallah",
  placed: 664,
  expiresAt: "",
  canDelete: true,
  ...fields,
});

describe("a version of the Semester plan, in words (18 Dec 2026)", () => {
  it("is dated on the department's clock, with its year only when it isn't this year's", () => {
    const now = new Date("2026-12-18T12:00:00Z");
    // 06:44 UTC is 10:44 in Abu Dhabi.
    expect(versionWhen("2026-12-18T06:44:00+00:00", now)).toBe("18 Dec 10:44");
    expect(versionWhen("2025-12-18T06:44:00+00:00", now)).toBe("18 Dec 2025 10:44");
    expect(versionWhen("not a date", now)).toBe("");
    expect(dayWords("2026-12-18")).toBe("18 Dec");
  });

  it("is called by its name, or by why it was kept", () => {
    expect(versionTitle(version({ name: "Sent to the TT team, 18 Dec" }))).toBe("Sent to the TT team, 18 Dec");
    expect(versionTitle(version({ kind: "automatic", why: "Before set TD of FYS was deleted" }))).toBe("Before set TD of FYS was deleted");
    expect(versionTitle(version({ kind: "automatic", day: "2026-12-18" }))).toBe("Start of 18 Dec, before the day's first change");
  });

  it("is named over the calendar as the banner says it", () => {
    expect(versionWords(version({ name: "Sent to the TT team, 18 Dec" }))).toBe("version “Sent to the TT team, 18 Dec”");
    expect(versionWords(version({ kind: "automatic", why: "Before set TD of FYS was deleted" }))).toBe(
      "the version kept before set TD of FYS was deleted",
    );
    expect(versionWords(version({ kind: "automatic", day: "2026-12-18" }))).toBe("the version kept before the first change of 18 Dec");
  });
});
