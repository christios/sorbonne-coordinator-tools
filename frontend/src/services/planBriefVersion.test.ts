import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";

import { planBrief } from "@/services/planBrief";
import type { Plan } from "@/services/semesterPlans";
import { EMPTY_REQUEST, EMPTY_SECTION, type CohortCatalogue } from "@/services/studentDatabase";

/** Groups & CRNs as it is today: TD 1's CRN has since changed to 23999. */
const today = vi.hoisted(() => ({ read: 0 }));

const catalogue = (crn: string): CohortCatalogue => ({
  cohort: { id: "c-fys", name: "FYS-S2", term: "2026-27" },
  scopes: [
    {
      id: "s-td", code: "TD", name: "Tutorials", note: "", termId: "plan:262720", kind: "shared", parentScopeId: "", openToAll: false,
      courses: [{ id: "td-math", code: "MATH-002", name: "Elements of Calculus", component: "TD", request: EMPTY_REQUEST }],
      groups: [
        { id: "td-1", label: "1", capacity: 33, note: "", parentGroupId: "", assigned: 30, crns: { "td-math": { ...EMPTY_SECTION, crn, teacherId: "t-ghantous", hours: "50", duration: "1.5" } } },
      ],
    },
  ],
});

vi.mock("@/services/studentDatabase", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/services/studentDatabase")>()),
  fetchCourseCards: async () => {
    today.read += 1;
    return [catalogue("23999")];
  },
  fetchCohortsWithAll: async () => [],
}));
vi.mock("@/services/portalLists", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/services/portalLists")>()),
  fetchActiveCourses: async () => [],
  fetchActiveCrns: async () => [],
  fetchTermLinks: async () => ({}),
  fetchActiveTeachers: async () => [{ id: "t-ghantous", fullName: "Samar Ghantous" }],
}));
vi.mock("@/services/timetables", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/services/timetables")>()),
  fetchTimetableTerms: async () => [{ id: "plan:262720", name: "Semester 2 2026-27" }],
}));
vi.mock("@/services/teacherWishes", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/services/teacherWishes")>()),
  fetchWishSemester: async () => {
    throw new Error("none");
  },
}));
vi.mock("@/services/coursePlans", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/services/coursePlans")>()),
  fetchCoursePlans: async () => {
    throw new Error("none");
  },
}));

const PLAN = {
  termCode: "262720",
  semesterId: "plan:262720",
  name: "Semester 2 2026-27",
  weekOne: "2027-01-25",
  weeks: 15,
  without: [],
  holidays: [],
  periods: [],
  sections: [],
  series: [],
  classes: [],
  skipped: [],
} as unknown as Plan;

const crnsOf = (brief: Awaited<ReturnType<typeof planBrief>>) =>
  JSON.stringify(brief.cohorts).match(/\b2\d{4}\b/g) ?? [];

describe("the brief of a version of the plan (18 Dec 2026)", () => {
  it("is built from the Groups & CRNs the version holds, not today's", async () => {
    const client = new QueryClient();
    const input = { plan: PLAN, semester: "Semester 2 2026-27", scope: "All cohorts", weeksFrom: "leads" as const, keep: () => true };

    const live = await planBrief(client, input);
    expect(today.read).toBe(1);
    expect(crnsOf(live)).toContain("23999");

    const kept = await planBrief(client, { ...input, catalogues: [catalogue("23223")] });
    // Today's Groups & CRNs not read again: the version's own stand in for them.
    expect(today.read).toBe(1);
    expect(crnsOf(kept)).toContain("23223");
    expect(crnsOf(kept)).not.toContain("23999");
    expect(JSON.stringify(kept.cohorts)).toContain("Samar Ghantous");
  });
});
