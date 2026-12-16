import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TeachingLoads } from "@/components/TeachingLoads";
import * as coursePrograms from "@/services/coursePrograms";
import * as reductions from "@/services/hourReductions";
import type { ReductionYear } from "@/services/hourReductions";
import * as lists from "@/services/portalLists";
import type { ActiveCrn, ActiveTeacher } from "@/services/portalLists";
import * as sessionChanges from "@/services/sessionChanges";
import * as database from "@/services/studentDatabase";
import { EMPTY_REQUEST, EMPTY_SECTION, type CohortCatalogue } from "@/services/studentDatabase";
import * as timetables from "@/services/timetables";
import type { TimetableTerm } from "@/services/timetables";

/** A lecture of 50 hours in each of three semesters: this year's two, and last year's first. */
const lecture = (termId: string, crn: string) => ({
  id: `cm-${termId}`, code: "CM", name: "CM", note: "", termId, kind: "shared", parentScopeId: "", openToAll: false,
  courses: [{ id: `c-${termId}`, code: "MATH-001", name: "Pre-calculus", component: "CM", request: { ...EMPTY_REQUEST, hours: "50" } }],
  groups: [{ id: `g-${termId}`, label: "1", capacity: 120, note: "", parentGroupId: "", assigned: 0, crns: { [`c-${termId}`]: { ...EMPTY_SECTION, crn, teacherId: "act-1" } } }],
});
const CATALOGUES = [
  { cohort: { id: "fy", name: "Foundation Year", term: "2026-27" }, scopes: [lecture("s1", "22151"), lecture("s2", "24100"), lecture("old", "11111")] },
] as unknown as CohortCatalogue[];

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <TeachingLoads />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  vi.spyOn(database, "fetchCourseCards").mockResolvedValue(CATALOGUES);
  vi.spyOn(timetables, "fetchTimetableTerms").mockResolvedValue([
    { id: "old", name: "Semester 1 2025-26" },
    { id: "s1", name: "Semester 1 2026-27" },
    { id: "s2", name: "Semester 2 2026-27" },
  ] as TimetableTerm[]);
  vi.spyOn(lists, "fetchActiveCourses").mockResolvedValue([]);
  vi.spyOn(lists, "fetchActiveTeachers").mockResolvedValue([{ id: "act-1", fullName: "Bilal Maaz", type: "Full Time", source: "portal" } as ActiveTeacher]);
  vi.spyOn(lists, "fetchTermLinks").mockResolvedValue({ old: "252610", s1: "262710", s2: "262720" });
  vi.spyOn(lists, "fetchSemesterShortNames").mockResolvedValue({ s1: "S1", s2: "S2" });
  vi.spyOn(coursePrograms, "fetchCoursePrograms").mockResolvedValue({ programmes: [], courses: {} });
  // Bilal, full time, has 92 h of hour reductions: he owes 100 h of the 192.
  vi.spyOn(reductions, "fetchReductionYear").mockResolvedValue({
    year: "2026-2027",
    service: 192,
    rules: [],
    canChange: false,
    teachers: [
      { teacherId: "act-1", name: "Bilal Maaz", fullTime: true, head: false, year: "2026-2027", service: 192, serviceDefault: 192, ownService: false, items: [], total: 92, owed: 100, declaredAt: "", declaredBy: "", note: "" },
    ],
  } as ReductionYear);
  vi.spyOn(lists, "fetchActiveCrns").mockResolvedValue([]);
  // The semester chosen in the header.
  window.localStorage.setItem("scen-remembered:schema-term", "s2");
});
afterEach(() => vi.restoreAllMocks());

describe("Teaching loads", () => {
  it("covers both semesters of the chosen one's academic year, and no other year", async () => {
    show();

    expect(await screen.findByText("The academic year 2026-2027, as planned")).toBeTruthy();
    // 50 hours in each of this year's semesters; last year's lecture is not counted.
    const split = (await screen.findByText(/Who teaches the department/)).closest("section") as HTMLElement;
    expect(split.textContent).toContain("S1 · Semester 1");
    expect(split.textContent).toContain("S2 · Semester 2");
    expect(screen.getByText("Total").closest("tr")?.textContent).toContain("100");
    expect(screen.getByText("2 of 2 sections")).toBeTruthy();
  });

  it("shows each full-timer's teaching owed beside their year's hours", async () => {
    show();

    const teachers = (await screen.findByText("Each teacher in the department")).closest("section") as HTMLElement;
    // 100 h planned over the year, 100 h owed after his reductions.
    // The figure is styled in parts (16 Dec 2026), so the tag is found by its words on hover.
    const owed = await within(teachers).findByTitle(/^Owes 100h this year/);
    expect(owed.textContent).toContain("owes 100h");
    expect(owed.textContent).toContain("as owed");
  });

  it("opens a course's record from its name, and a section's from its CRN (user, 30 Nov 2026)", async () => {
    const row = (termCode: string, crn: string) =>
      ({
        id: `r-${termCode}-${crn}`, termCode, crn, courseCode: "MATH-001", parentCrn: "", courseTitle: "Pre-calculus",
        ue: "", mutualized: "unknown", portalTitle: "", teacherName: "", registered: 0, portalStatus: "in_portal",
        sequence: "", partOfTerm: "", credits: "", contactHours: "", parentTitle: "",
      }) as unknown as ActiveCrn;
    // S1's CRN is in the register; S2's number is too, but only as last year's section.
    vi.spyOn(lists, "fetchActiveCrns").mockResolvedValue([row("262710", "22151"), row("252610", "24100")]);
    vi.spyOn(lists, "fetchTermCrns").mockResolvedValue({ termCode: "262710", crns: [] } as never);
    vi.spyOn(lists, "fetchRegisterCheck").mockResolvedValue({ courses: [], crns: [], issues: [] } as never);
    vi.spyOn(lists, "fetchCrnStudents").mockResolvedValue([]);
    vi.spyOn(lists, "fetchChangeHistory").mockResolvedValue([]);
    vi.spyOn(lists, "fetchFacilitySections").mockResolvedValue({ termCode: "262710", sections: [], pulledAt: "" });
    vi.spyOn(sessionChanges, "fetchSessionChanges").mockResolvedValue([]);
    show();

    fireEvent.click(within(await screen.findByRole("group", { name: "Cohort" })).getByRole("button", { name: "Foundation Year" }));
    // Last year's section of the same number is not this one, so S2's CRN stays plain text.
    expect(await screen.findByRole("button", { name: "22151" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "24100" })).toBeNull();
    expect(screen.getByText("24100")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "22151" }));
    expect(await screen.findByRole("heading", { name: "CRN 22151" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /close/i }));

    fireEvent.click(screen.getAllByRole("button", { name: "Pre-calculus" })[0]);
    expect(await screen.findByRole("heading", { name: "MATH-001" })).toBeTruthy();
  });
});
