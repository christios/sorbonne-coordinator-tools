import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SemesterTimetable } from "@/components/SemesterTimetable";
import * as lists from "@/services/portalLists";
import * as database from "@/services/studentDatabase";
import { rememberProgrammeCodes } from "@/services/programmes";
import * as roster from "@/services/rosterStore";
import * as notes from "@/services/sessionChanges";
import * as termWeeks from "@/services/termWeeks";
import * as timetables from "@/services/timetables";
import type { TimetableTerm } from "@/services/timetables";

const TERM = { id: "term-1", name: "Semester 1", isPublished: true } as TimetableTerm;
const SPRING = { id: "term-2", name: "Semester 2", isPublished: false } as TimetableTerm;
const MONDAY = { meetsOn: "2026-09-07", startsAt: "08:30", endsAt: "10:00", room: "5.101" };

/** Three sections of two subjects, taught by two people. */
const CRNS = {
  "23436": { courseCode: "MATH-351", title: "Algebra", teacherName: "Grace Younes", status: "in_portal" },
  "22610": { courseCode: "PHYS-210", title: "Maths for Physics", teacherName: "Gianluca Mola", status: "in_portal" },
  "24092": { courseCode: "MATH-257", title: "Graphs", teacherName: "Grace Younes", status: "in_portal" },
  // Gone from the portal's list: not part of the week any more.
  "11111": { courseCode: "MATH-999", title: "Withdrawn", teacherName: "Nobody", status: "not_in_portal" },
};

function show(props: Partial<Parameters<typeof SemesterTimetable>[0]> = {}) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <SemesterTimetable termId="" {...props} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  // The filters, the zooms and the week are kept by the browser now; each test starts clean.
  window.localStorage.clear();
  window.sessionStorage.clear();
  vi.spyOn(termWeeks, "fetchTermWeeks").mockResolvedValue({});
  vi.spyOn(timetables, "fetchTimetableTerms").mockResolvedValue([SPRING, TERM]);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 8, 9, 10, 0, 0));
  vi.spyOn(notes, "fetchSessionChanges").mockResolvedValue([]);
  vi.spyOn(lists, "fetchTermCrns").mockResolvedValue({ portalTermCode: "262710", crns: CRNS });
  vi.spyOn(lists, "fetchActiveCrns").mockResolvedValue([]);
  vi.spyOn(lists, "fetchFacilitySections").mockResolvedValue({
    termCode: "262710",
    pulledAt: "2026-09-01T00:00:00+00:00",
    sections: [
      { crn: "23436", courseCode: "MATH-351", title: "Algebra", teacherName: "Grace Younes", state: "published", meetings: [MONDAY] },
      { crn: "22610", courseCode: "PHYS-210", title: "Maths for Physics", teacherName: "Gianluca Mola", state: "published", meetings: [MONDAY] },
      { crn: "24092", courseCode: "MATH-257", title: "Graphs", teacherName: "Grace Younes", state: "published", meetings: [MONDAY] },
    ],
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  rememberProgrammeCodes([]);
});

describe("a semester's whole week", () => {
  it("asks the registrar for every live section of the semester, and not the withdrawn one", async () => {
    show();

    expect(await screen.findByText("3 of 3")).toBeTruthy();
    // The one the portal no longer lists is not asked about at all.
    expect(lists.fetchFacilitySections).toHaveBeenCalledWith("262710", ["22610", "23436", "24092"]);
  });

  /** Compose a filter the way a table's is: pick the column, then the value. */
  const filterOn = async (column: string, value: string) => {
    fireEvent.click(screen.getByRole("button", { name: /^(Filter|Add filter)$/ }));
    fireEvent.click(await screen.findByRole("button", { name: column }));
    fireEvent.click(await screen.findByRole("combobox", { name: `${column} value` }));
    fireEvent.click(await screen.findByRole("option", { name: value }));
  };

  it("narrows with the tables' own filters, says so, and can be widened again", async () => {
    /*
     * The filters are part of the feature rather than a refinement of it: at the worst
     * hour of a real semester sixteen sections share one weekday and start time, which is
     * enough to see the shape of the hour and not enough to read a room off.
     */
    show();
    await screen.findByText("3 of 3");

    await filterOn("Subject", "MATH");

    expect(await screen.findByText("2 of 3")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Every section" }));
    expect(await screen.findByText("3 of 3")).toBeTruthy();
  });

  it("filters on a class's room, and draws only the classes in it", async () => {
    vi.spyOn(lists, "fetchFacilitySections").mockResolvedValue({
      termCode: "262710",
      pulledAt: "2026-09-01T00:00:00+00:00",
      sections: [
        { crn: "23436", courseCode: "MATH-351", title: "Algebra", teacherName: "Grace Younes", state: "published", meetings: [MONDAY, { ...MONDAY, meetsOn: "2026-09-09", room: "4.124" }] },
        { crn: "22610", courseCode: "PHYS-210", title: "Maths for Physics", teacherName: "Gianluca Mola", state: "published", meetings: [MONDAY] },
        { crn: "24092", courseCode: "MATH-257", title: "Graphs", teacherName: "Grace Younes", state: "published", meetings: [MONDAY] },
      ],
    });
    show();
    await screen.findByText("3 of 3");

    await filterOn("Room", "4.124");

    expect(await screen.findByText("1 of 3")).toBeTruthy();
    // Algebra's Wednesday in 4.124 is drawn; its Monday in 5.101 is not.
    expect(document.querySelector('[title*="4.124"]')).toBeTruthy();
    expect(document.querySelector('[title*="5.101"]')).toBeNull();
  });

  it("filters on a major, by the majors of the students placed in each class", async () => {
    // L2 splits its lectures by programme; Foundation Year's group is one for everybody.
    const course = (id: string, code: string) => ({ id, code, name: code, component: "CM", request: database.EMPTY_REQUEST });
    const group = (id: string, crns: Record<string, string>, program?: string) => ({
      id, label: id, capacity: 30, note: "", parentGroupId: "", assigned: 0,
      crns: Object.fromEntries(Object.entries(crns).map(([courseId, crn]) => [courseId, { ...database.EMPTY_SECTION, crn }])),
      majors: program ? [{ id: `${id}-major`, program, seats: 30, assigned: 0 }] : [],
    });
    const scope = (id: string, courses: ReturnType<typeof course>[], groups: ReturnType<typeof group>[]) => ({
      id, code: "CM", name: "Lectures", note: "", termId: "term-1", kind: "shared" as const, parentScopeId: "", openToAll: false, courses, groups,
    });
    vi.spyOn(database, "fetchCourseCards").mockResolvedValue([
      {
        cohort: { id: "l2", name: "L2-S1", term: "2026-27" },
        scopes: [
          scope("l2-cm", [course("alg", "MATH-351"), course("mfp", "PHYS-210")], [
            group("Mathematics", { alg: "23436" }, "MATH - Mathematics"),
            group("Physics", { mfp: "22610" }, "PHYS - Physics"),
          ]),
        ],
      },
      { cohort: { id: "fy", name: "FYS-S1", term: "2026-27" }, scopes: [scope("fy-cm", [course("gra", "MATH-257")], [group("1", { gra: "24092" })])] },
    ]);
    const placed: Record<string, Record<string, Record<string, string>>> = {
      l2: { A001: { "l2-cm": "Mathematics" }, A002: { "l2-cm": "Physics" } },
      // Open to both majors, and holding a physicist alone.
      fy: { A003: { "fy-cm": "1" } },
    };
    const subRows: Record<string, Record<string, Record<string, string>>> = {
      l2: { A001: { "l2-cm": "Mathematics-major" }, A002: { "l2-cm": "Physics-major" } },
    };
    vi.spyOn(database, "fetchAssignments").mockImplementation(async (cohortId) => placed[cohortId] ?? {});
    vi.spyOn(database, "fetchAssignmentMajors").mockImplementation(async (cohortId) => subRows[cohortId] ?? {});
    vi.spyOn(roster, "fieldHeld").mockResolvedValue({ A001: "MAT - Mathematics", A002: "PHYS - Physics", A003: "PHYS - Physics" });
    // As Settings → Programmes says it.
    rememberProgrammeCodes([{ code: "MAT", sameAs: "MATH" }]);
    show();
    await screen.findByText("3 of 3");

    fireEvent.click(screen.getByRole("button", { name: /^(Filter|Add filter)$/ }));
    // Named for whose it is, beside the course's programme (9 Dec 2026), its meaning under it in the menu.
    fireEvent.click(await screen.findByRole("button", { name: "Students' major Whose students sit in it" }));
    fireEvent.click(await screen.findByRole("combobox", { name: "Students' major value" }));
    // By code: the registrar's description is a label, and MAT is filed under MATH.
    expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual(["MATH", "PHYS"]);
    fireEvent.click(screen.getByRole("option", { name: "MATH" }));

    // The mathematicians' lecture only: Foundation Year's is open to them, but none sits in it.
    expect(await screen.findByText("1 of 3")).toBeTruthy();
    // And a line under the filters saying what the filter reads.
    expect(screen.getByRole("status").textContent).toContain("Students' major reads who sits the section, not its course");
  });

  it("keeps every language class under any cohort asked for, and reads only its own semester (9 Dec 2026)", async () => {
    // L1's lecture, and All cohorts' LANG: A1 holds an L1 student, A0 a Foundation Year one.
    const course = (id: string, code: string) => ({ id, code, name: code, component: "CM", request: database.EMPTY_REQUEST });
    const group = (id: string, crns: Record<string, string>) => ({
      id, label: id, capacity: 30, note: "", parentGroupId: "", assigned: 0,
      crns: Object.fromEntries(Object.entries(crns).map(([courseId, crn]) => [courseId, { ...database.EMPTY_SECTION, crn }])),
      majors: [],
    });
    const scope = (id: string, code: string, termId: string, courses: ReturnType<typeof course>[], groups: ReturnType<typeof group>[]) => ({
      id, code, name: code, note: "", termId, kind: "shared" as const, parentScopeId: "", openToAll: code === "LANG", courses, groups,
    });
    vi.spyOn(database, "fetchCourseCards").mockResolvedValue([
      { cohort: { id: database.ALL_COHORTS, name: "All cohorts", term: "" }, scopes: [
        scope("lang", "LANG", "term-1", [course("fr", "MATH-257"), course("fr0", "PHYS-210")], [group("A1", { fr: "24092" }), group("A0", { fr0: "22610" })]),
      ] },
      { cohort: { id: "fy", name: "FYS", term: "2026-27" }, scopes: [
        // Semester 2's, under a number Semester 1 gave L1's lecture: not this week's business.
        scope("fy-cm", "CM", "term-2", [course("alg2", "MATH-114")], [group("1", { alg2: "23436" })]),
      ] },
      { cohort: { id: "l1", name: "L1", term: "2026-27" }, scopes: [scope("l1-cm", "CM", "term-1", [course("alg", "MATH-351")], [group("1", { alg: "23436" })])] },
    ]);
    // Each placement filed under its student's own cohort; All cohorts holds nobody.
    const placed: Record<string, Record<string, Record<string, string>>> = {
      l1: { A001: { "l1-cm": "1", lang: "A1" } },
      fy: { A003: { lang: "A0" } },
    };
    vi.spyOn(database, "fetchAssignments").mockImplementation(async (cohortId) => placed[cohortId] ?? {});
    vi.spyOn(database, "fetchAssignmentMajors").mockResolvedValue({});
    vi.spyOn(roster, "fieldHeld").mockResolvedValue({});
    show();
    await screen.findByText("3 of 3");

    fireEvent.click(screen.getByRole("button", { name: /^(Filter|Add filter)$/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Cohort" }));
    fireEvent.click(await screen.findByRole("combobox", { name: "Cohort value" }));
    expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual(["FYS", "L1"]);
    fireEvent.click(screen.getByRole("option", { name: "L1" }));

    // L1's lecture and both French classes — A0 holds only a Foundation Year student, but the
    // languages are taught across the cohorts. Not Semester 2's FYS lecture.
    expect(await screen.findByText("3 of 3")).toBeTruthy();
  });

  it("searches the sections as a table does", async () => {
    show();
    await screen.findByText("3 of 3");

    fireEvent.change(screen.getByLabelText("Search sections"), { target: { value: "mola" } });

    expect(await screen.findByText("1 of 3")).toBeTruthy();
  });

  it("keeps its filters and zooms when you leave and come back", async () => {
    // They were the page's alone: a step to a CRN's record and back put every one to its default.
    const first = show();
    await screen.findByText("3 of 3");
    await filterOn("Subject", "MATH");
    expect(await screen.findByText("2 of 3")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Height of a class"), { target: { value: "0.4" } });
    first.unmount();

    show();

    expect(await screen.findByText("2 of 3")).toBeTruthy();
    expect((screen.getByLabelText("Height of a class") as HTMLInputElement).value).toBe("0.4");
  });

  it("numbers the week from the semester's Week 1, and jumps to any week", async () => {
    vi.spyOn(termWeeks, "fetchTermWeeks").mockResolvedValue({ "term-1": { weekOne: "2026-09-02", without: [] } });
    const first = show();

    // The classes meet on 7 September; Week 1 is the week of 2 September.
    const week = await screen.findByRole("combobox", { name: "Teaching week" });
    // The closed picker says the week and nothing else: a date beside it squeezed "Week 2" to "W".
    expect(week.textContent).toBe("Week 2");
    fireEvent.click(week);
    fireEvent.click(await screen.findByRole("option", { name: /Week 1/ }));
    expect(await screen.findByText("31 Aug 2026 – 4 Sep 2026")).toBeTruthy();

    // And coming back, in this tab, lands on the week you left.
    first.unmount();
    show();
    expect(await screen.findByText("31 Aug 2026 – 4 Sep 2026")).toBeTruthy();
  });

  it("says no week number where the semester has no Week 1", async () => {
    show();

    await screen.findByText("3 of 3");
    expect(screen.queryByRole("combobox", { name: "Teaching week" })).toBeNull();
  });

  describe("what it says it could not draw", () => {
    /** A register row, with only the fields the count reads spelled out. */
    const row = (crn: string, childCount: number, usedBy: number) =>
      ({ crn, courseCode: "MATH-100", childCount, usedBy }) as lists.ActiveCrn;

    /** Two sections nobody has swept: one a real class, one the course-level row above it. */
    function unswept() {
      vi.spyOn(lists, "fetchTermCrns").mockResolvedValue({
        portalTermCode: "262710",
        crns: {
          ...CRNS,
          "24001": { courseCode: "MATH-100", title: "Maths G.4-TD", teacherName: "", status: "in_portal" },
          "24248": { courseCode: "MATH-100", title: "Mathematics 1", teacherName: "", status: "in_portal" },
        },
      });
      vi.spyOn(lists, "fetchFacilitySections").mockResolvedValue({
        termCode: "262710",
        pulledAt: "2026-09-01T00:00:00+00:00",
        sections: [
          { crn: "24001", courseCode: "", title: "", teacherName: "", state: "unchecked", meetings: [] },
          { crn: "24248", courseCode: "", title: "", teacherName: "", state: "unchecked", meetings: [] },
        ],
      });
    }

    it("passes over a course-level row, which holds no hours of its own", async () => {
      // Thirty of these on a real semester, against eighteen sections genuinely missing:
      // counted, they made the honest number unreadable.
      unswept();
      vi.spyOn(lists, "fetchActiveCrns").mockResolvedValue([row("24001", 0, 1), row("24248", 4, 0)]);
      show();

      expect(await screen.findByRole("button", { name: /^1 section not drawn\. 1 never swept/ })).toBeTruthy();
    });

    it("counts a parent that is itself taught, whose absence from the week is real", async () => {
      unswept();
      vi.spyOn(lists, "fetchActiveCrns").mockResolvedValue([row("24001", 0, 1), row("24248", 4, 2)]);
      show();

      expect(await screen.findByRole("button", { name: /^2 sections not drawn\. 2 never swept/ })).toBeTruthy();
      // A mark on the row, not a line of words across it.
      expect(screen.queryByText(/not drawn/)).toBeNull();
    });
  });

  it("opens on the semester it is given, and has no semester menu of its own", async () => {
    // The header's menu is the only one: this page follows it.
    show({ termId: "term-2" });

    await waitFor(() => expect(lists.fetchTermCrns).toHaveBeenCalledWith("term-2"));
    expect(screen.queryByRole("combobox", { name: "Semester" })).toBeNull();
  });

  it("opens on the published semester when it is given none it knows", async () => {
    show();

    await waitFor(() => expect(lists.fetchTermCrns).toHaveBeenCalledWith("term-1"));
  });

  it("puts the filters on a row of their own, under the one the page steers by", async () => {
    show();
    await screen.findByText("3 of 3");

    const filter = screen.getByRole("button", { name: /^(Filter|Add filter)$/ });
    const search = screen.getByLabelText("Search sections");
    expect(filter.closest("div.mb-3")).toBeTruthy();
    expect(search.closest("div.mb-3")).toBeNull();
  });

  it("exports the whole semester, saying how many pages the size chosen will take", async () => {
    show();
    await screen.findByText("3 of 3");

    fireEvent.click(await screen.findByRole("button", { name: "Export" }));

    const dialog = await screen.findByRole("dialog", { name: "Export Semester 1" });
    // One week of classes: one page, A4, the week across its whole width.
    expect(within(dialog).getByRole("button", { name: "Export 1 page" })).toBeTruthy();
    expect(within(dialog).getByRole("group", { name: "Paper" })).toBeTruthy();
    expect(within(dialog).queryByRole("group", { name: /Width/ })).toBeNull();
    // The ceiling is the only choice: how many pages a week may take.
    expect(within(dialog).queryByLabelText("Height of a class on the page")).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "1" }));
    expect(within(dialog).getByRole("button", { name: "1" }).getAttribute("aria-pressed")).toBe("true");
    expect(within(dialog).getByRole("img", { name: /7 Sep – 11 Sep 2026/ })).toBeTruthy();
  });

  describe("the rooms", () => {
    const TWO_ROOMS: lists.FacilityTimetable = {
      termCode: "262710",
      pulledAt: "2026-09-01T00:00:00+00:00",
      sections: [
        { crn: "23436", courseCode: "MATH-351", title: "Algebra", teacherName: "Grace Younes", state: "published", meetings: [MONDAY] },
        // In Algebra's room at Algebra's hour: booked twice.
        { crn: "22610", courseCode: "PHYS-210", title: "Maths for Physics", teacherName: "Gianluca Mola", state: "published", meetings: [MONDAY] },
        { crn: "24092", courseCode: "MATH-257", title: "Graphs", teacherName: "Grace Younes", state: "published", meetings: [{ ...MONDAY, room: "4.124", meetsOn: "2026-09-08" }] },
      ],
    };

    it("draws a row per room, one day at a time", async () => {
      vi.spyOn(lists, "fetchFacilitySections").mockResolvedValue(TWO_ROOMS);
      show({ layout: "rooms" });

      expect(await screen.findByRole("heading", { name: "Rooms" })).toBeTruthy();
      // The clock says Wednesday 9 September; Monday is a press away.
      fireEvent.click(await screen.findByRole("button", { name: "Mon 7" }));
      // A row per room, each named down the side (the boxes say their room too).
      expect(document.querySelector('[title="4.124"]')).toBeTruthy();
      expect(document.querySelector('[title="5.101"]')).toBeTruthy();
      // Monday's two classes in 5.101, and they are booked into it at the same time.
      expect(document.querySelectorAll('[title*="same time as another class"]').length).toBe(2);
      // Tuesday's class is not Monday's.
      expect(document.querySelector('[title*="Graphs"]')).toBeNull();

      fireEvent.click(screen.getByRole("button", { name: "Next day" }));
      expect(document.querySelector('[title*="Graphs"]')).toBeTruthy();
    });

    it("lays the whole week along each room's row", async () => {
      vi.spyOn(lists, "fetchFacilitySections").mockResolvedValue(TWO_ROOMS);
      show({ layout: "rooms" });
      await screen.findByRole("heading", { name: "Rooms" });

      fireEvent.click(await screen.findByRole("button", { name: "Week" }));

      expect(await screen.findByText("7 Sep 2026 – 11 Sep 2026")).toBeTruthy();
      expect(document.querySelector('[title*="Graphs"]')).toBeTruthy();
      expect(document.querySelectorAll('[title*="Algebra"]').length).toBe(1);
    });
  });

  it("says plainly when the semester is not linked to a portal term", async () => {
    // Without a link the registrar has nothing filed under it, and a blank grid would read
    // as "nothing is taught" rather than "nobody has asked".
    vi.spyOn(lists, "fetchTermCrns").mockRejectedValue(new Error("no link"));
    show();

    expect(await screen.findByText(/not linked to a portal term/)).toBeTruthy();
  });
});
