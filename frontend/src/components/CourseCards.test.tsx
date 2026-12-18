import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CourseCards } from "@/components/CourseCards";
import { readPageState } from "@/components/usePageState";
import * as coursePlans from "@/services/coursePlans";
import * as lists from "@/services/portalLists";
import * as publication from "@/services/publication";
import * as semesterPlans from "@/services/semesterPlans";
import { EMPTY_REQUEST } from "@/services/studentDatabase";
import * as database from "@/services/studentDatabase";
import { EMPTY_SECTION } from "@/services/studentDatabase";
import * as timetables from "@/services/timetables";

const COHORT: database.Cohort = {
  id: "c1", name: "Foundation Year", term: "2026-27", notes: "", majors: [], terms: [], yearLevel: "", workbookTab: "", firstSemester: 0, allowedCodes: [],
  memberCount: 12, scopeCount: 2, createdAt: "", updatedAt: "",
};

const CATALOGUES: database.CohortCatalogue[] = [
  {
    cohort: { id: "c1", name: "Foundation Year", term: "2026-27" },
    scopes: [
      {
        id: "s-td", code: "TD", name: "Tutorials", note: "", termId: "term-1", kind: "shared", parentScopeId: "", openToAll: false,
        courses: [
          { id: "td-math", code: "MATH001", name: "Pre-calculus 1", component: "TD", request: EMPTY_REQUEST },
          { id: "td-algo", code: "MATH011", name: "Algorithms", component: "TD", request: EMPTY_REQUEST },
        ],
        groups: [
          { id: "td-1", label: "1", capacity: 33, note: "", parentGroupId: "", assigned: 30, crns: { "td-math": { ...EMPTY_SECTION, crn: "23223", teacherId: "act-1", hours: "50" }, "td-algo": { ...EMPTY_SECTION, crn: "23652" } } },
          { id: "td-2", label: "2", capacity: 33, note: "", parentGroupId: "", assigned: 31, crns: { "td-math": { ...EMPTY_SECTION, crn: "23224" } } },
        ],
      },
    ],
  },
];

beforeEach(() => {
  vi.spyOn(database, "fetchCourseCards").mockResolvedValue(CATALOGUES);
  vi.spyOn(timetables, "fetchTimetableTerms").mockResolvedValue([
    { id: "term-1", name: "Semester 1", slug: "s1", isPublished: false, courseCount: 1, sessionCount: 1, studentCount: 1 } as unknown as timetables.TimetableTerm,
  ]);
  vi.spyOn(lists, "fetchActiveTeachers").mockResolvedValue([
    { id: "act-1", portalTeacherId: "A001", partTimeTeacherId: "", fullName: "Samar Ghantous", email: "", source: "portal", addedAt: "", addedBy: "", teacherStatus: "", category: "", type: "", lastTerm: "", department: "", rank: "", courses: "", institution: "", portalStatus: "" },
    { id: "act-2", portalTeacherId: "A002", partTimeTeacherId: "", fullName: "Jad Tarsissi", email: "", source: "portal", addedAt: "", addedBy: "", teacherStatus: "", category: "", type: "", lastTerm: "", department: "", rank: "", courses: "", institution: "", portalStatus: "" },
  ]);
  vi.spyOn(lists, "fetchActiveCourses").mockResolvedValue([
    { id: "a1", courseCode: "MATH001", title: "Pre-calculus 1", ue: "UL1MA001", mutualized: "" as const, addedAt: "", addedBy: "", crnCount: 3, portalCrnCount: 3, termCount: 1, lastTerm: "262710", portalParentCrn: "24226" },
  ]);
  vi.spyOn(lists, "fetchTermCrns").mockResolvedValue({
    portalTermCode: "262710",
    crns: {
      "23223": { courseCode: "MATH001", title: "", teacherName: "Samar Ghantous", status: "in_portal" },
      "23224": { courseCode: "MATH001", title: "", teacherName: "", status: "in_portal" },
      "23999": { courseCode: "MATH001", title: "", teacherName: "Jad Tarsissi", status: "in_portal" },
    },
  });
  vi.spyOn(publication, "fetchPublication").mockResolvedValue({
    cohorts: [{ cohortId: "c1", cohort: "Foundation Year", students: 12, studentsResolved: 10, unassigned: { TD: ["A9", "A10"] }, warnings: [], clashes: [], isReady: false }],
    validation: { "td-1|MATH001": { status: "matched", detail: "" } },
    unmatchedCrns: 0, sections: 40, resolved: { students: 10, enrolments: 20 }, isReady: false, coverage: { linked: true, portalTermCode: "262710", pulledAt: "now", asked: 2, timetabled: 2, blind: [], hubReachable: null },
  });
});

afterEach(() => vi.restoreAllMocks());

function show(onPlaceStudents?: (cohortId: string, ids: string[]) => void) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <CourseCards cohorts={[COHORT]} onPlaceStudents={onPlaceStudents} />
    </QueryClientProvider>,
  );
}

describe("the course cards", () => {
  it("lists the courses, and shows the chosen one in full", async () => {
    show();

    // The list is names and a count; the first course is shown without being asked for.
    const courses = await screen.findByRole("navigation", { name: "Courses" });
    // The list is the courses, and the way to bring one in sits under them. The files are
    // the cohort's rather than the list's, so they live up beside the cohort picker.
    // The ⓘ buttons explain the list; they are not entries in it.
    const names = within(courses)
      .getAllByRole("button")
      .filter((item) => !/^(How|What) /.test(item.getAttribute("aria-label") ?? ""))
      .map((item) => item.textContent ?? "");
    expect(names.slice(0, 2).map((name) => name.slice(0, 7))).toEqual(["MATH001", "MATH011"]);
    expect(names.slice(2)).toEqual([" Add from portal"]);
    expect(screen.getByRole("button", { name: /Workbook and lists/ })).toBeTruthy();
    expect(screen.getByText("2 courses · 1 cohort-semester")).toBeTruthy();

    const detail = screen.getByRole("heading", { name: "MATH001" }).closest("section") as HTMLElement;
    expect(detail.textContent).toContain("Foundation Year · Semester 1");
    expect(await within(detail).findByText("Samar Ghantous")).toBeTruthy();
    expect(detail.textContent).not.toContain("Not on the active list");

    // Algorithms is not on the active list, and its own page says so.
    fireEvent.click(within(courses).getByText("MATH011"));
    expect(await screen.findByText("Not on the active list")).toBeTruthy();
  });

  it("changes a CRN and a teacher through the section's dialog", async () => {
    const saveCrn = vi.spyOn(database, "setGroupCrn").mockResolvedValue(undefined);
    const saveDetails = vi.spyOn(database, "updateSection").mockResolvedValue();
    show();

    expect(await screen.findByText("2 in no group")).toBeTruthy();
    const row = await screen.findByLabelText("Edit TD 2 MATH001");
    expect(row.textContent).toContain("23224");
    fireEvent.click(row);

    // The CRN is chosen from the portal's list for this course; the teacher from Active teachers.
    fireEvent.click(await screen.findByRole("combobox", { name: "CRN for TD 2 MATH001" }));
    fireEvent.click(await screen.findByRole("option", { name: /23999/ }));
    fireEvent.click(screen.getByRole("combobox", { name: "Teacher for TD 2 MATH001" }));
    fireEvent.click(await screen.findByRole("option", { name: "Jad Tarsissi" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    // Part 1: the section is taught by one person start to finish, which is the ordinary
    // case. A course handed over at mid-semester writes each half to a part of its own.
    await waitFor(() =>
      expect(saveCrn).toHaveBeenCalledWith("td-2", "td-math", { crn: "23999", teacher: "", part: 1 , majorId: "" }),
    );
    await waitFor(() => expect(saveDetails).toHaveBeenCalledWith("td-2", "td-math", expect.objectContaining({ teacherId: "act-2" })));
  });

  it("keeps the teacher a CRN brings from its old group when none is chosen here (16 Dec 2026)", async () => {
    vi.spyOn(database, "setGroupCrn").mockResolvedValue({ saved: true, teacherId: "act-2" });
    const saveDetails = vi.spyOn(database, "updateSection").mockResolvedValue();
    show();

    fireEvent.click(await screen.findByLabelText("Edit TD 2 MATH001"));
    fireEvent.click(await screen.findByRole("combobox", { name: "CRN for TD 2 MATH001" }));
    fireEvent.click(await screen.findByRole("option", { name: /23999/ }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(saveDetails).toHaveBeenCalledWith("td-2", "td-math", expect.objectContaining({ teacherId: "act-2" })));
  });

  it("sets a group's seats from its card, for every course of the set, and writes no empty section", async () => {
    const resize = vi.spyOn(database, "updateGroup").mockResolvedValue();
    const saveCrn = vi.spyOn(database, "setGroupCrn").mockResolvedValue(undefined);
    const saveDetails = vi.spyOn(database, "updateSection").mockResolvedValue();
    show();

    // TD 2 holds nothing for Algorithms yet: offered as a section to add.
    const courses = await screen.findByRole("navigation", { name: "Courses" });
    fireEvent.click(within(courses).getByText("MATH011"));
    fireEvent.click(await screen.findByRole("button", { name: "2" }));
    const seats = await screen.findByLabelText("Seats for TD 2");
    expect((seats as HTMLInputElement).value).toBe("33");
    fireEvent.change(seats, { target: { value: "28" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(resize).toHaveBeenCalledWith("td-2", expect.objectContaining({ label: "2", capacity: 28, note: "" })),
    );
    expect(saveCrn).not.toHaveBeenCalled();
    expect(saveDetails).not.toHaveBeenCalled();
  });

  it("says on the card when a course is taught to both degrees at once", async () => {
    vi.spyOn(lists, "fetchActiveCourses").mockResolvedValue([
      { id: "a1", courseCode: "MATH001", title: "Pre-calculus 1", ue: "UL1MA001", mutualized: "yes" as const, addedAt: "", addedBy: "", crnCount: 3, portalCrnCount: 3, termCount: 1, lastTerm: "262710", portalParentCrn: "24226" },
    ]);

    show();

    const said = await screen.findByText("Mutualized");
    // Said here, changed on the course's own record, which the sheet by its name opens (23 Nov 2026).
    expect(said.getAttribute("title")).toMatch(/course's own record: press the sheet by its name/);
    expect(screen.getByRole("button", { name: /^Edit MATH001: its facts, what it asks, its lead and its weeks$/ })).toBeTruthy();
  });

  it("says nothing about mutualization until somebody has said", async () => {
    show();
    await screen.findByRole("heading", { name: "MATH001" });

    // Unanswered is not the same as "one degree only", so the page stays quiet.
    expect(screen.queryByText(/Mutualized|One degree only/)).toBeNull();
  });

  it("says what a row does differently, and its seats", async () => {
    show();

    // TD 1 says 50 h, TD 2 none: no figure the set shares, so each row says its own —
    // and a row without hours says so, rather than saying nothing.
    const one = (await screen.findByLabelText("Edit TD 1 MATH001")) as HTMLElement;
    expect(one.textContent).toContain("50 h");
    // No "expected" beside the seats: the class's seats are what the timetabler expects.
    expect(within(one).queryByLabelText(/expected$/)).toBeNull();
    expect(within(one).getByTitle("30 of 33 seats taken")).toBeTruthy();

    const two = screen.getByLabelText("Edit TD 2 MATH001") as HTMLElement;
    expect(two.textContent).toContain("no hours");
    expect(within(two).getByTitle("31 of 33 seats taken")).toBeTruthy();
  });

  it("says every row's own figures and note in the row, even where the set shares them (24 Nov 2026)", async () => {
    // Lifted to the set's line for a while when most agreed; the user wanted them in every row.
    const same = { hours: "50", duration: "1.5", comments: "Mutualized with Maths" };
    const shared = structuredClone(CATALOGUES);
    for (const group of shared[0].scopes[0].groups) {
      group.crns["td-math"] = { ...group.crns["td-math"], ...same } as database.Section;
    }
    vi.spyOn(database, "fetchCourseCards").mockResolvedValue(shared);
    show();

    for (const name of ["Edit TD 1 MATH001", "Edit TD 2 MATH001"]) {
      const row = (await screen.findByLabelText(name)) as HTMLElement;
      // Hours and session length in their own pills and columns (25 Nov 2026), and all of them together on hover.
      expect(within(row).getByText("50 h")).toBeTruthy();
      expect(within(row).getByText("1.5h sessions")).toBeTruthy();
      expect(within(row).getByTitle("50 h · 1.5 h sessions")).toBeTruthy();
      expect(within(row).getByTitle("Mutualized with Maths")).toBeTruthy();
    }
  });

  it("sends the students a set has not placed to the page where placing happens", async () => {
    const place = vi.fn();
    show(place);

    fireEvent.click(await screen.findByRole("button", { name: /2 in no group/ }));

    // The cohort as well as the people: the Cohorts page is one cohort at a time.
    expect(place).toHaveBeenCalledWith("c1", ["A9", "A10"]);
  });

  it("narrows by search the way the tables do", async () => {
    show();
    await screen.findByRole("heading", { name: "MATH001" });

    fireEvent.change(screen.getByLabelText("Search courses"), { target: { value: "algo" } });

    const courses = screen.getByRole("navigation", { name: "Courses" });
    expect(within(courses).queryByText("MATH001")).toBeNull();
    expect(within(courses).getByText("MATH011")).toBeTruthy();
    expect(screen.getByText("2 courses, 1 shown · 1 cohort-semester")).toBeTruthy();
  });
});


describe("the clash count says what it could not see", () => {
  it("stands on the page, whether or not anything has clashed", async () => {
    /*
     * Not having asked the registrar is not a fault and cannot be cleared from this page.
     * But a count with nothing beside it reads as the whole truth about the semester, when
     * it may be a tenth of it.
     *
     * On the page rather than inside the clash warning, and not opened to be read: it is
     * the error bar on every count here, including the zero. It used to be said at the end
     * of a Portal sync instead, where it was an amber triangle on a run that had gone
     * perfectly — sections nobody has booked a room for yet are what September looks like.
     */
    vi.spyOn(publication, "fetchPublication").mockResolvedValue({
      cohorts: [{
        cohortId: "c1", cohort: "Foundation Year", students: 12, studentsResolved: 10,
        unassigned: {}, warnings: [], isReady: false,
        clashes: [{ groups: [{ id: "td-1", scopeId: "s", scopeCode: "TD", label: "1" }], windows: [], students: ["A1"] }],
      }],
      validation: {}, unmatchedCrns: 0, sections: 40,
      coverage: { linked: true, portalTermCode: "262710", pulledAt: "now", asked: 120, timetabled: 110, blind: ["1", "2"], hubReachable: null },
      resolved: { students: 10, enrolments: 20 }, isReady: false,
    } as never);

    show();

    expect(await screen.findByText(/110 of 120 sections have hours/)).toBeTruthy();
  });

  it("says nothing when the registrar has answered for every section", async () => {
    // Silence is the point: a note that is always there is not read when it matters.
    vi.spyOn(publication, "fetchPublication").mockResolvedValue({
      cohorts: [],
      validation: {}, unmatchedCrns: 0, sections: 40,
      coverage: { linked: true, portalTermCode: "262710", pulledAt: "now", asked: 120, timetabled: 120, blind: [], hubReachable: null },
      resolved: { students: 10, enrolments: 20 }, isReady: true,
    } as never);

    show();

    expect(await screen.findByText(/2 courses/)).toBeTruthy();
    expect(screen.queryByText(/sections have hours/)).toBeNull();
  });
});

describe("a section taught in more than one stretch", () => {
  /** MATH-351: Grace Younes to late October, Sudarshan Shinde after it, a CRN each. */
  const split = (over: Partial<database.Section> = {}): database.Section => ({
    ...database.EMPTY_SECTION,
    crn: "23436",
    teacher: "Grace Younes",
    hours: "15",
    weeks: "1-8",
    parts: [
      { ...database.EMPTY_PART, part: 1, crn: "23436", teacher: "Grace Younes", hours: "15", weeks: "1-8" },
      { ...database.EMPTY_PART, part: 2, crn: "24311", teacher: "Sudarshan Shinde", hours: "15", weeks: "7-14" },
    ],
    ...over,
  });

  /** The same catalogue, with TD 1's MATH001 replaced by the section given. */
  const withSection = (section: database.Section): database.CohortCatalogue[] => [
    {
      ...CATALOGUES[0],
      scopes: [
        {
          ...CATALOGUES[0].scopes[0],
          groups: CATALOGUES[0].scopes[0].groups.map((group) =>
            group.id === "td-1" ? { ...group, crns: { ...group.crns, "td-math": section } } : group,
          ),
        },
      ],
    },
  ];

  it("keeps both halves on one card, because they are one group teaching one course", async () => {
    /*
     * They were two cards briefly, and that split the group's seats, its roster and its
     * fullness away from half of its own teaching. The card is the section; the parts are
     * stretches of it.
     */
    vi.spyOn(database, "fetchCourseCards").mockResolvedValue(withSection(split()));

    show();

    const card = (await screen.findByRole("article", { name: "TD 1 MATH001" })) as HTMLElement;
    expect(within(card).getByText("23436")).toBeTruthy();
    expect(within(card).getByText("24311")).toBeTruthy();
    expect(within(card).getByText("Grace Younes")).toBeTruthy();
    expect(within(card).getByText("Sudarshan Shinde")).toBeTruthy();
    // The group's own facts, once — not once per stretch.
    expect(within(card).getAllByTitle(/seats taken/)).toHaveLength(1);
  });

  /** Algebra 2's CM: 30 h then 15 h, against a course asking 45 h in 2 h sessions. */
  const algebra = (second: string): database.CohortCatalogue[] => {
    const catalogue = withSection(
      split({
        parts: [
          { ...database.EMPTY_PART, part: 1, crn: "23904", teacher: "Sudarshan Shinde", hours: "30" },
          { ...database.EMPTY_PART, part: 2, crn: "23905", teacher: "Grace Younes", hours: second },
        ],
      }),
    );
    catalogue[0].scopes[0].courses[0] = { ...catalogue[0].scopes[0].courses[0], request: { ...database.EMPTY_REQUEST, hours: "45", duration: "2" } };
    return catalogue;
  };

  it("numbers the parts under the group's own line, which says whether their hours add up (25 Nov 2026)", async () => {
    vi.spyOn(database, "fetchCourseCards").mockResolvedValue(algebra("15"));
    show();

    const card = (await screen.findByRole("article", { name: "TD 1 MATH001" })) as HTMLElement;
    expect(within(card).getByText("2 parts")).toBeTruthy();
    // Words, not one more hours pill like the parts' own (8 Dec 2026).
    const total = within(card).getByTitle("Its parts make 45 h, what the course asks");
    expect(total.textContent).toBe("Total45 h");
    expect(total.className).not.toMatch(/rounded-full/);
    for (const [number, hours] of [["1", "30 h"], ["2", "15 h"]]) {
      const part = within(card).getByRole("button", { name: `Edit TD 1 MATH001, part ${number}` });
      expect(within(part).getByTitle(`Part ${number}`).textContent).toBe(number);
      expect(within(part).getByText(hours)).toBeTruthy();
      // A part takes the course's session length, though not its hours: its share is its own.
      expect(within(part).getByText("2h sessions")).toBeTruthy();
    }
    // The group's name, seats and roster once, on its own line, not on part 1's.
    expect(within(card).getAllByRole("button", { name: /Who is in TD 1/ })).toHaveLength(1);
  });

  it("says in amber when the parts' hours don't make what the course asks", async () => {
    vi.spyOn(database, "fetchCourseCards").mockResolvedValue(algebra("10"));
    show();

    const card = (await screen.findByRole("article", { name: "TD 1 MATH001" })) as HTMLElement;
    expect(within(card).getByTitle("Its parts make 40 h — the course asks 45 h").textContent).toBe("Total40 h of 45 h");
  });

  it("opens the half that was pressed, not whichever came first", async () => {
    // Each half is a different CRN with a different name and different weeks, so pressing
    // the second must not open the first professor's row.
    vi.spyOn(database, "fetchCourseCards").mockResolvedValue(withSection(split()));

    show();
    fireEvent.click(await screen.findByRole("button", { name: /Edit TD 1 MATH001, part 2/ }));

    // The weeks are what tell the two halves apart in the form; the CRN is chosen from a
    // list, so it has no display value of its own to read.
    expect(await screen.findByDisplayValue("7-14")).toBeTruthy();
  });

  it("removes a part whose CRN is cleared, and writes nothing back over it (25 Nov 2026)", async () => {
    // The details used to be written after the CRN was cleared, which put the part straight
    // back as "no CRN" with its teacher and hours: a part could not be taken off at all.
    vi.spyOn(database, "fetchCourseCards").mockResolvedValue(withSection(split()));
    const saveCrn = vi.spyOn(database, "setGroupCrn").mockResolvedValue(undefined);
    const saveDetails = vi.spyOn(database, "updateSection").mockResolvedValue();
    show();

    fireEvent.click(await screen.findByRole("button", { name: /Edit TD 1 MATH001, part 2/ }));
    expect(await screen.findByText(/Clearing it removes this part; the other part stays\./)).toBeTruthy();
    fireEvent.click(screen.getByRole("combobox", { name: "CRN for TD 1 MATH001" }));
    fireEvent.click(await screen.findByRole("option", { name: "None yet" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(saveCrn).toHaveBeenCalledWith("td-1", "td-math", { crn: "", part: 2, majorId: "" }));
    expect(saveCrn).toHaveBeenCalledTimes(1);
    expect(saveDetails).not.toHaveBeenCalled();
  });

  it("keeps a section taught start to finish whose CRN is cleared, waiting for its CRN", async () => {
    // The user's call (25 Nov 2026): a whole section without a CRN is one the portal has not
    // made yet, so its teacher and hours stay. Only a part comes off when its CRN is cleared.
    const saveCrn = vi.spyOn(database, "setGroupCrn").mockResolvedValue(undefined);
    const saveDetails = vi.spyOn(database, "updateSection").mockResolvedValue();
    show();

    fireEvent.click(await screen.findByLabelText("Edit TD 1 MATH001"));
    expect(await screen.findByText(/With no CRN, the section stays, waiting for one\./)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Remove this part" })).toBeNull();
    fireEvent.click(screen.getByRole("combobox", { name: "CRN for TD 1 MATH001" }));
    fireEvent.click(await screen.findByRole("option", { name: "None yet" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(saveDetails).toHaveBeenCalledWith("td-1", "td-math", expect.objectContaining({ part: 1, teacherId: "act-1", hours: "50" })),
    );
    expect(saveCrn).toHaveBeenCalledWith("td-1", "td-math", { crn: "", teacher: "", part: 1, majorId: "" });
  });

  it("removes a part added by mistake, which has no CRN to clear", async () => {
    vi.spyOn(database, "fetchCourseCards").mockResolvedValue(
      withSection(split({ parts: [split().parts[0], { ...database.EMPTY_PART, part: 2 }] })),
    );
    const saveCrn = vi.spyOn(database, "setGroupCrn").mockResolvedValue(undefined);
    const saveDetails = vi.spyOn(database, "updateSection").mockResolvedValue();
    show();

    fireEvent.click(await screen.findByRole("button", { name: /Edit TD 1 MATH001, part 2/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Remove this part" }));
    const confirm = await screen.findByRole("dialog", { name: "Remove this part?" });
    expect(confirm.textContent).toContain("no CRN yet");
    expect(confirm.textContent).toContain("The other part stays as it is.");
    fireEvent.click(within(confirm).getByRole("button", { name: "Remove the part" }));

    await waitFor(() => expect(saveCrn).toHaveBeenCalledWith("td-1", "td-math", { crn: "", part: 2, majorId: "" }));
    expect(saveDetails).not.toHaveBeenCalled();
  });

  /** "Taught in another part" is chosen where taught or not is, then saved (9 Dec 2026). */
  const handOver = () => {
    fireEvent.click(screen.getByRole("radio", { name: /^Taught in another part/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Save and add part / }));
  };

  it("asks a group with no sub-rows whether the course is handed over, beside Taught (9 Dec 2026)", async () => {
    // The handover was a button at the foot of the card, and a group with no sub-rows had no
    // section at all: the choice now sits with Taught, and Save says what it will do.
    show();
    fireEvent.click(await screen.findByLabelText("Edit TD 1 MATH001"));
    const choice = await screen.findByRole("radiogroup", { name: /Whose cell/ });
    expect(within(choice).getAllByRole("radio").map((radio) => (radio.closest("label")?.textContent ?? "").split(/The|Handed/)[0])).toEqual([
      "Taught",
      "Taught in another part",
    ]);
    expect((within(choice).getByRole("radio", { name: /^Taught(?! in)/ }) as HTMLInputElement).checked).toBe(true);
    expect(screen.getByRole("button", { name: "Save" })).toBeTruthy();
    fireEvent.click(within(choice).getByRole("radio", { name: /^Taught in another part/ }));
    expect(screen.getByRole("button", { name: "Save and add part 2" })).toBeTruthy();
    fireEvent.click(within(choice).getByRole("radio", { name: /^Taught(?! in)/ }));
    expect(screen.getByRole("button", { name: "Save" })).toBeTruthy();
  });

  it("asks nothing on a part another one follows, on a group with no sub-rows", async () => {
    vi.spyOn(database, "fetchCourseCards").mockResolvedValue(withSection(split()));
    show();
    fireEvent.click(await screen.findByRole("button", { name: /Edit TD 1 MATH001, part 1/ }));
    await screen.findByRole("combobox", { name: "CRN for TD 1 MATH001" });
    expect(screen.queryByRole("radiogroup", { name: /Whose cell/ })).toBeNull();
  });

  it("numbers a new part past the highest one held, so it never lands on one that is there", async () => {
    // Part 1 of two taken off: what is left is part 2, and a new part numbered by the count
    // ("part 2") would have been written over it.
    const second = split().parts[1];
    vi.spyOn(database, "fetchCourseCards").mockResolvedValue(
      withSection(split({ part: 2, crn: second.crn, teacher: second.teacher, weeks: second.weeks, parts: [second] })),
    );
    const saveDetails = vi.spyOn(database, "updateSection").mockResolvedValue();
    show();

    fireEvent.click(await screen.findByLabelText("Edit TD 1 MATH001"));
    expect(await screen.findByDisplayValue("7-14")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Remove this part" })).toBeNull();
    handOver();

    await waitFor(() => expect(saveDetails).toHaveBeenCalledWith("td-1", "td-math", expect.objectContaining({ part: 3 })));
  });

  /** TD 2 holds nothing for Algorithms yet: "Add a section in" offers it, as PHYS-213's lab was. */
  const openSpare = async () => {
    const courses = await screen.findByRole("navigation", { name: "Courses" });
    fireEvent.click(within(courses).getByText("MATH011"));
    fireEvent.click(await screen.findByRole("button", { name: "2" }));
    await screen.findByRole("combobox", { name: "Teacher for TD 2 MATH011" });
  };
  const partsWritten = (spy: { mock: { calls: unknown[][] } }) =>
    spy.mock.calls.map(([, , input]) => (input as { part: number }).part);

  it("writes part 1 before part 2 on a section nobody has started (9 Dec 2026)", async () => {
    // It wrote part 2 alone: the card showed one part where two were asked for, and pressing
    // again made parts 2 and 3 with no part 1, as PHYS-213's lab held on live.
    const saveDetails = vi.spyOn(database, "updateSection").mockResolvedValue();
    vi.spyOn(database, "setGroupCrn").mockResolvedValue(undefined);
    show();
    await openSpare();

    handOver();

    await waitFor(() => expect(partsWritten(saveDetails)).toEqual([1, 2]));
    // Both empty, waiting for a CRN and a teacher each.
    expect(saveDetails).toHaveBeenNthCalledWith(1, "td-2", "td-algo", expect.objectContaining({ part: 1, teacherId: "", hours: "" }));
    expect(saveDetails).toHaveBeenNthCalledWith(2, "td-2", "td-algo", expect.objectContaining({ part: 2, teacherId: "" }));
  });

  it("keeps the teacher chosen before the next part is asked for", async () => {
    // Only the new part was written: a teacher picked, then "Taught in another part", was lost.
    const saveDetails = vi.spyOn(database, "updateSection").mockResolvedValue();
    vi.spyOn(database, "setGroupCrn").mockResolvedValue(undefined);
    show();
    await openSpare();

    fireEvent.click(screen.getByRole("combobox", { name: "Teacher for TD 2 MATH011" }));
    fireEvent.click(await screen.findByRole("option", { name: "Jad Tarsissi" }));
    handOver();

    await waitFor(() => expect(partsWritten(saveDetails)).toEqual([1, 2]));
    expect(saveDetails).toHaveBeenNthCalledWith(1, "td-2", "td-algo", expect.objectContaining({ part: 1, teacherId: "act-2" }));
  });
});

describe("a set whose groups hold one major each", () => {
  /**
   * One set carrying a Maths course and a Physics course, with a group for each programme
   * — the shape of every L2 and L3 set. The matrix asks all four cells for a CRN until the
   * groups say, through their sub-rows, which courses they are not taught.
   */
  const byMajor = (said: boolean): database.CohortCatalogue[] => [
    {
      cohort: { id: "c1", name: "Foundation Year", term: "2026-27" },
      scopes: [
        {
          id: "s-cm", code: "CM", name: "Lectures", note: "", termId: "term-1", kind: "shared",
          parentScopeId: "", openToAll: false,
          courses: [
            { id: "c-math", code: "MATH001", name: "Analysis", component: "CM", request: EMPTY_REQUEST },
            { id: "c-phys", code: "PHYS001", name: "Mechanics", component: "CM", request: EMPTY_REQUEST },
          ],
          groups: [
            {
              id: "g-math", label: "Mathematics", capacity: 0, note: "", parentGroupId: "", assigned: 8,
              crns: { "c-math": { ...EMPTY_SECTION, crn: "23436" } },
              majors: said ? [{ id: "m-math", program: "Mathematics", seats: 0, assigned: 8 }] : [],
              byMajor: said ? { "m-math": { "c-phys": { ...EMPTY_SECTION, majorId: "m-math", notTaught: true } } } : {},
            },
            {
              id: "g-phys", label: "Physics", capacity: 0, note: "", parentGroupId: "", assigned: 9,
              crns: { "c-phys": { ...EMPTY_SECTION, crn: "23437" } },
              majors: said ? [{ id: "m-phys", program: "Physics", seats: 0, assigned: 9 }] : [],
              byMajor: said ? { "m-phys": { "c-math": { ...EMPTY_SECTION, majorId: "m-phys", notTaught: true } } } : {},
            },
          ],
        },
      ],
    },
  ];

  it("reports the empty cells while nobody has said which sub-row is not taught what", async () => {
    // Two blanks, because as far as the page knows both groups teach both courses.
    vi.spyOn(database, "fetchCourseCards").mockResolvedValue(byMajor(false));

    show();

    expect(await screen.findByRole("button", { name: /2 sections without a CRN/ })).toBeTruthy();
  });

  it("stops reporting them once each sub-row says what it is not taught", async () => {
    /*
     * The Physics group is not short a CRN for the Maths course. Counted on production the
     * day the tags were written: 25 such cells in L2-S1 and 20 in L3-S1, every one of them
     * a section the page said was missing and nobody intended to teach.
     */
    vi.spyOn(database, "fetchCourseCards").mockResolvedValue(byMajor(true));

    show();

    expect(await screen.findByText(/2 courses/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /sections without a CRN/ })).toBeNull();
  });

  it("keeps a group that is not taught the course pressable, so it can be taught again", async () => {
    vi.spyOn(database, "fetchCourseCards").mockResolvedValue(byMajor(true));
    const saveCrn = vi.spyOn(database, "setGroupCrn").mockResolvedValue(undefined);
    vi.spyOn(database, "updateSection").mockResolvedValue();
    show();

    // On Analysis, the Physics group is not taught it: no card, but it is still there.
    await screen.findByLabelText("Edit CM Mathematics MATH001");
    fireEvent.click(screen.getByRole("button", { name: "Physics" }));
    const choice = await screen.findByRole("radiogroup", { name: /Whose cell/ });
    expect((within(choice).getByRole("radio", { name: /^Not taught/ }) as HTMLInputElement).checked).toBe(true);

    fireEvent.click(within(choice).getByRole("radio", { name: /^Taught(?! in)/ }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    // The sub-row's word is taken back; the group's own section shows through again.
    await waitFor(() => expect(saveCrn).toHaveBeenCalledWith("g-phys", "c-math", { crn: "", part: 1, majorId: "m-phys" }));
  });

  it("asks a group with one sub-row only whether it is taught, in words that fit any department", async () => {
    vi.spyOn(database, "fetchCourseCards").mockResolvedValue(byMajor(true));
    show();

    fireEvent.click(await screen.findByLabelText("Edit CM Mathematics MATH001"));
    const choice = await screen.findByRole("radiogroup", { name: /Whose cell/ });
    expect(within(choice).getAllByRole("radio").map((radio) => (radio.closest("label")?.textContent ?? "").split(/The|No |Handed/)[0])).toEqual([
      "Taught",
      "Taught in another part",
      "Not taught",
    ]);
    expect((within(choice).getByRole("radio", { name: /^Taught(?! in)/ }) as HTMLInputElement).checked).toBe(true);
    // No programme's name on a button, and no department's word for a shared class.
    expect(choice.textContent).not.toMatch(/Mathematics|mutuali/i);
  });
});

describe("the languages, on All cohorts", () => {
  const EVERYONE: database.Cohort = { ...COHORT, id: database.ALL_COHORTS, name: "All cohorts", term: "", everyone: true, memberCount: 0 };
  const L1: database.Cohort = { ...COHORT, id: "c2", name: "L1" };

  beforeEach(() => {
    vi.spyOn(database, "fetchCourseCards").mockResolvedValue([
      ...CATALOGUES,
      {
        cohort: { id: database.ALL_COHORTS, name: "All cohorts", term: "" },
        scopes: [
          {
            id: "s-lang", code: "LANG", name: "Languages", note: "", termId: "term-1", kind: "shared", parentScopeId: "", openToAll: true,
            courses: [{ id: "fr", code: "SCEN-101", name: "Languages", component: "TD", request: EMPTY_REQUEST }],
            groups: [{ id: "a1", label: "A1-G1", capacity: 30, note: "", parentGroupId: "", assigned: 20, crns: { fr: { ...EMPTY_SECTION, crn: "23302" } } }],
          },
        ],
      },
    ]);
    // Each cohort is asked who is missing from LANG; All cohorts holds nobody to miss.
    vi.spyOn(publication, "fetchPublication").mockResolvedValue({
      cohorts: [
        { cohortId: "c1", cohort: "Foundation Year", students: 12, studentsResolved: 10, unassigned: { TD: ["A9"], LANG: ["A9"] }, warnings: [], clashes: [], isReady: false },
        { cohortId: "c2", cohort: "L1", students: 5, studentsResolved: 5, unassigned: { LANG: ["B1", "B2"] }, warnings: [], clashes: [], isReady: false },
        { cohortId: database.ALL_COHORTS, cohort: "All cohorts", students: 0, studentsResolved: 0, unassigned: {}, warnings: [], clashes: [], isReady: true },
      ],
      validation: {},
      unmatchedCrns: 0, sections: 40, resolved: { students: 10, enrolments: 20 }, isReady: false, coverage: { linked: true, portalTermCode: "262710", pulledAt: "now", asked: 2, timetabled: 2, blind: [], hubReachable: null },
    });
  });

  it("are listed under a cohort's courses, and open on All cohorts", async () => {
    window.localStorage.setItem("scen-remembered:cohort", "c1");
    const place = vi.fn();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <CourseCards cohorts={[COHORT, L1, EVERYONE]} onPlaceStudents={place} />
      </QueryClientProvider>,
    );

    const courses = await screen.findByRole("navigation", { name: "Courses" });
    expect(within(courses).getByText("All cohorts")).toBeTruthy();
    // Foundation Year's own course is the one open; the languages are not its.
    expect(screen.getByRole("heading", { name: "MATH001" })).toBeTruthy();

    fireEvent.click(within(courses).getByText("SCEN-101"));

    const detail = (await screen.findByRole("heading", { name: "SCEN-101" })).closest("section") as HTMLElement;
    expect(detail.textContent).toContain("All cohorts · Semester 1");
    // Who is missing, cohort by cohort, each sent to their own cohort's page.
    fireEvent.click(within(detail).getByRole("button", { name: /L1 · 2 in no group/ }));
    expect(place).toHaveBeenCalledWith("c2", ["B1", "B2"]);
    window.localStorage.clear();
  });
});

describe("hours set for the course, and a card's own (23 Nov 2026)", () => {
  it("shows the course's hours on a card with none of its own, and warns on a card whose own differ", async () => {
    const asked = structuredClone(CATALOGUES);
    asked[0].scopes[0].courses[0].request = { ...EMPTY_REQUEST, hours: "45", duration: "1.5" };
    vi.spyOn(database, "fetchCourseCards").mockResolvedValue(asked);
    show();

    // TD 1 says 50 h of its own, against the course's 45 h: kept, and warned about.
    const own = (await screen.findByRole("button", { name: /^Edit TD 1 MATH001$/ })) as HTMLElement;
    expect(own.textContent).toContain("50 h");
    expect(within(own).getByTitle(/Its own 50 h — the course asks 45 h/)).toBeTruthy();
    // TD 2 says nothing: the course's 45 h, marked as the course's.
    const follows = screen.getByRole("button", { name: /^Edit TD 2 MATH001$/ }) as HTMLElement;
    expect(follows.textContent).toContain("45 h");
    expect(within(follows).getByTitle(/45 h, from what the course asks/)).toBeTruthy();
    expect(follows.textContent).not.toContain("the course asks 45 h");
    // Each row says its sessions, the course's 1.5 h.
    expect(own.textContent).toContain("1.5h sessions");
    expect(follows.textContent).toContain("1.5h sessions");
  });
});

describe("each row says how much of its course its lead's weeks lay out, under Preferences (8 Dec, on the rows since 17 Dec 2026)", () => {
  const weeks = (from: number, to: number) => Object.fromEntries(Array.from({ length: to - from + 1 }, (_, at) => [String(from + at), 1]));
  const plan = (laid: Record<string, number> | null): coursePlans.CoursePlan => ({
    courseCode: "MATH001",
    title: "Pre-calculus 1",
    coefficient: "",
    active: true,
    components: { CM: { hours: null, length: null }, TD: { hours: 30, length: 2 }, TP: { hours: null, length: null } },
    hoursUpdatedAt: "",
    hoursUpdatedBy: "",
    leadId: "lead",
    leadName: "Samar Ghantous",
    leadSetAt: "",
    leadSetBy: "",
    weeks: laid ? { TD: laid } : {},
    note: "",
    answeredAt: laid ? "2026-11-24T08:00:00Z" : "",
    answeredBy: laid ? "Samar Ghantous" : "",
    answerSource: laid ? "lead" : "",
  });
  const showWith = async (course: coursePlans.CoursePlan) => {
    vi.spyOn(lists, "fetchTermLinks").mockResolvedValue({ "term-1": "262710" });
    vi.spyOn(coursePlans, "fetchCoursePlans").mockResolvedValue({ termCode: "262710", weeks: [], courses: [course] });
    show();
    // The page reads the Semester plan unless asked for the leads' weeks (17 Dec 2026).
    fireEvent.click(await screen.findByRole("radio", { name: /Preferences/ }));
  };
  const rowOf = (group: string) => screen.getByRole("button", { name: new RegExp(`^Edit TD ${group} MATH001$`) });

  it("ticks each row when the weeks make the hours, and says nothing of it on the set's line", async () => {
    await showWith(plan(weeks(1, 15)));
    await screen.findAllByRole("button", { name: /Laid out/ });
    for (const group of ["1", "2"]) {
      const tag = within(rowOf(group)).getByRole("button", { name: /Laid out/ });
      expect(tag.getAttribute("aria-label")).toBe("Laid out 30h of 30h");
      expect(tag.className).toMatch(/22663f/);
    }
    expect(screen.getAllByRole("button", { name: /Laid out/ })).toHaveLength(2);
  });

  it("says how far off in amber when they don't", async () => {
    await showWith(plan(weeks(1, 12)));
    await screen.findAllByRole("button", { name: /Laid out/ });
    const tag = within(rowOf("1")).getByRole("button", { name: /Laid out/ });
    expect(tag.getAttribute("aria-label")).toBe("Laid out 24h of 30h");
    expect(tag.className).toMatch(/7a5410/);
  });

  it("says when the lead hasn't laid them out yet", async () => {
    await showWith(plan(null));
    await screen.findAllByRole("button", { name: /Not laid out yet/ });
    const tag = within(rowOf("2")).getByRole("button", { name: /Not laid out yet/ });
    expect(tag.title).toBe("Waiting for Samar Ghantous to lay it out. Open the course to see its weeks.");
  });
});

describe("each row's pill reads the Semester plan, or the course leads' weeks on asking (17 Dec 2026)", () => {
  const place = { cohortId: "c1", cohort: "Foundation Year", setId: "s-td", set: "TD", parentSetId: "", openToAll: false } as semesterPlans.Place;
  // TD 1 found by its cell; TD 2 by its CRN alone.
  const section = (id: string, crn: string, group: string, hours: number, cells?: string[]) =>
    ({ id, crn, parentCrn: "", courseCode: "MATH001", title: "Pre-calculus 1", ue: "", component: "TD", programmes: [], groupLabel: `TD ${group}`, teacherName: "", hours, hoursSaid: String(hours), duration: "2h", places: [place], ...(cells ? { cells } : {}), gone: false, comments: "", position: 0, updatedAt: "", updatedBy: "" }) as semesterPlans.PlanSection;
  // A 2h class in week `week` for the section.
  const lesson = (sectionId: string, week: number) =>
    ({ seriesId: `x-${sectionId}`, sectionId, week, meetsOn: "", moved: false, weekday: 1, startsAt: "08:00", endsAt: "10:00", room: "", teacherName: "" }) as semesterPlans.PlanClass;
  const planWith = (classes: semesterPlans.PlanClass[]) =>
    ({ termCode: "262710", semesterId: "term-1", name: "Semester 1", weekOne: "2026-09-07", weeks: 15, without: [], holidays: [], updatedAt: "", updatedBy: "", sections: [section("p1", "23223", "1", 30, ["td-1|td-math||1"]), section("p2", "23224", "2", 30)], series: [], classes, skipped: [] }) as semesterPlans.Plan;
  const course: coursePlans.CoursePlan = {
    courseCode: "MATH001", title: "Pre-calculus 1", coefficient: "", active: true,
    components: { CM: { hours: null, length: null }, TD: { hours: 30, length: 2 }, TP: { hours: null, length: null } },
    hoursUpdatedAt: "", hoursUpdatedBy: "", leadId: "lead", leadName: "Samar Ghantous", leadSetAt: "", leadSetBy: "",
    weeks: { TD: Object.fromEntries(Array.from({ length: 15 }, (_, at) => [String(at + 1), 1])) }, note: "",
    answeredAt: "2026-11-24T08:00:00Z", answeredBy: "Samar Ghantous", answerSource: "lead",
  };
  const teachingWeeks: coursePlans.TeachingWeek[] = Array.from({ length: 15 }, (_, at) => ({ week: at + 1, monday: "", holidays: [] }));
  const showPlan = (plan: semesterPlans.Plan | Error) => {
    vi.spyOn(lists, "fetchTermLinks").mockResolvedValue({ "term-1": "262710" });
    vi.spyOn(coursePlans, "fetchCoursePlans").mockResolvedValue({ termCode: "262710", weeks: teachingWeeks, courses: [course] });
    if (plan instanceof Error) vi.spyOn(semesterPlans, "fetchPlan").mockRejectedValue(plan);
    else vi.spyOn(semesterPlans, "fetchPlan").mockResolvedValue(plan);
    show();
  };
  const weeks = (sectionId: string, count: number) => Array.from({ length: count }, (_, at) => lesson(sectionId, at + 1));
  const rowOf = (group: string) => screen.getByRole("button", { name: new RegExp(`^Edit TD ${group} MATH001$`) });
  const pillOf = (group: string) => within(rowOf(group)).getByRole("link", { name: /placed/i });

  it("gives each row its own class's hours, by its cell or its CRN, and the set's line none", async () => {
    showPlan(planWith([...weeks("p1", 15), ...weeks("p2", 10)]));
    await screen.findAllByRole("link", { name: /Placed/ });
    expect(pillOf("1").getAttribute("aria-label")).toBe("Placed 30h of 30h");
    // Its own look: the plan's calendar, a bar, the figures.
    expect(pillOf("1").textContent).toBe("30h of 30h");
    expect(pillOf("1").className).toMatch(/22663f/);
    expect(pillOf("1").getAttribute("href")).toBe("#/database/plan");
    expect(pillOf("2").getAttribute("aria-label")).toBe("Placed 20h of 30h");
    expect(pillOf("2").className).toMatch(/7a5410/);
    expect(pillOf("2").title).toContain("TD 2 (23224): 20h of 30h");
    expect(screen.getAllByRole("link", { name: /Placed/ })).toHaveLength(2);
    expect(screen.getByRole("radio", { name: /Semester plan/ }).getAttribute("aria-checked")).toBe("true");
  });

  it("opens the Semester plan filtered to the row's class, on the first week it is placed", async () => {
    const dated = (sectionId: string, week: number) => ({ ...lesson(sectionId, week), meetsOn: `2026-09-${String(week * 7).padStart(2, "0")}` });
    showPlan(planWith([dated("p2", 3), dated("p2", 2)]));
    await screen.findAllByRole("link", { name: /Placed/ });
    window.localStorage.removeItem("scen-page:semester-plan:week");
    fireEvent.click(pillOf("2"));
    expect(readPageState("semester-plan:filters")).toEqual([
      { columnId: "code", type: "option", operator: "is", values: ["MATH001"] },
      { columnId: "group", type: "option", operator: "is", values: ["TD 2"] },
    ]);
    expect(readPageState("semester-plan:search")).toBe("");
    expect(readPageState("semester-plan:week")).toBe("2026-09-14");
  });

  it("says when a row's class is not placed yet", async () => {
    showPlan(planWith(weeks("p1", 15)));
    await screen.findAllByRole("link", { name: /Placed/ });
    expect(pillOf("2").textContent).toBe("Not placed yet");
  });

  it("asks before a save that changes a class placed on the Semester plan, and saves once told to (18 Dec 2026)", async () => {
    const saveDetails = vi.spyOn(database, "updateSection").mockResolvedValue();
    showPlan(planWith(weeks("p1", 15)));
    await screen.findAllByRole("link", { name: /Placed/ });
    fireEvent.click(rowOf("1"));
    fireEvent.change(await screen.findByLabelText("Hours for TD 1 MATH001"), { target: { value: "20" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    const asking = await screen.findByRole("dialog", { name: "Save TD 1 MATH001?" });
    expect(asking.textContent).toContain("A class already placed on the Semester plan changes with it.");
    expect(asking.textContent).toContain("MATH001 TD 1");
    expect(asking.textContent).toContain("15 classes on the calendar");
    expect(asking.textContent).toContain("Hours to place: 20h, not 30h.");
    expect(saveDetails).not.toHaveBeenCalled();

    // Kept as it was: nothing written, the row's dialog still open.
    fireEvent.click(within(asking).getByRole("button", { name: "Don't change it" }));
    expect(screen.queryByRole("dialog", { name: "Save TD 1 MATH001?" })).toBeNull();
    expect(saveDetails).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Save TD 1 MATH001?" })).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(saveDetails).toHaveBeenCalledWith("td-1", "td-math", expect.objectContaining({ hours: "20" })));
  });

  it("saves without asking when the row's class has nothing placed", async () => {
    const saveDetails = vi.spyOn(database, "updateSection").mockResolvedValue();
    showPlan(planWith(weeks("p1", 15)));
    await screen.findAllByRole("link", { name: /Placed/ });
    fireEvent.click(rowOf("2"));
    fireEvent.change(await screen.findByLabelText("Hours for TD 2 MATH001"), { target: { value: "20" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(saveDetails).toHaveBeenCalledWith("td-2", "td-math", expect.objectContaining({ hours: "20" })));
    expect(screen.queryByRole("dialog", { name: /^Save TD 2/ })).toBeNull();
  });

  it("says a row whose class needs no slot is not timetabled, and its dialog says so for the row alone (18 Dec 2026)", async () => {
    const saveDetails = vi.spyOn(database, "updateSection").mockResolvedValue();
    const plan = planWith([]);
    plan.sections = plan.sections.map((each) => (each.id === "p2" ? { ...each, untimed: true } : each));
    showPlan(plan);
    await screen.findAllByRole("link", { name: /Not placed yet|Not timetabled/ });
    expect(within(rowOf("2")).getByRole("link").textContent).toBe("Not timetabled");
    expect(pillOf("1").textContent).toBe("Not placed yet");

    fireEvent.click(rowOf("1"));
    fireEvent.click(await screen.findByRole("combobox", { name: "Whether TD 1 MATH001 is timetabled" }));
    fireEvent.click(await screen.findByRole("option", { name: "Not timetabled" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(saveDetails).toHaveBeenCalledWith("td-1", "td-math", expect.objectContaining({ timetabled: "no" })));
  });

  it("switches to the course leads' weeks, under Preferences", async () => {
    showPlan(planWith([]));
    await screen.findAllByRole("link", { name: /Not placed yet/ });
    fireEvent.click(screen.getByRole("radio", { name: /Preferences/ }));
    expect((await within(rowOf("1")).findByRole("button", { name: /Laid out/ })).getAttribute("aria-label")).toBe("Laid out 30h of 30h");
    expect(screen.queryByRole("link", { name: /placed/i })).toBeNull();
  });

  it("opens the course's week by week from the same place: the plan, or the lead's weeks under Preferences", async () => {
    showPlan(planWith([...weeks("p1", 15), ...weeks("p2", 10)]));
    await screen.findAllByRole("link", { name: /Placed/ });
    fireEvent.click(screen.getByRole("button", { name: /^Edit MATH001: its facts/ }));
    expect(await screen.findByRole("table", { name: "MATH001 on the Semester plan, week by week" })).toBeTruthy();
    expect(screen.getByText("Week by week · Semester plan")).toBeTruthy();
    expect(screen.queryByRole("table", { name: "MATH001 sessions week by week" })).toBeNull();
  });

  it("counts the full hours, and as placed the time Ramadan takes where the course needn't make it up", async () => {
    // TD 1 has 15 classes of 2h, the last 15 minutes short in Ramadan: 29h45 placed of the full 30h.
    const short = { ...lesson("p1", 15), endsAt: "09:45", shortened: { label: "Ramadan", minutes: 15, endsAt: "10:00" } };
    const excused = { ...course, notMadeUp: [{ label: "Ramadan", weeks: [15], for: ["Foundation Year"] }] } as coursePlans.CoursePlan;
    vi.spyOn(lists, "fetchTermLinks").mockResolvedValue({ "term-1": "262710" });
    vi.spyOn(coursePlans, "fetchCoursePlans").mockResolvedValue({ termCode: "262710", weeks: teachingWeeks, courses: [excused] });
    vi.spyOn(semesterPlans, "fetchPlan").mockResolvedValue(planWith([...weeks("p1", 14), short, ...weeks("p2", 15)]));
    show();
    await screen.findAllByRole("link", { name: /Placed/ });
    expect(pillOf("1").getAttribute("aria-label")).toBe("Placed 30h of 30h");
    expect(pillOf("1").title).toContain("TD 1 (23223): 30h of 30h (29h45 placed + 15 min that Ramadan takes, no need to make it up)");
  });

  it("reads the leads' weeks when the semester has no Semester plan", async () => {
    showPlan(new Error("No plan"));
    expect((await within(await screen.findByRole("button", { name: /^Edit TD 1 MATH001$/ })).findByRole("button", { name: /Laid out/ })).getAttribute("aria-label")).toBe("Laid out 30h of 30h");
    const planSide = screen.getByRole("radio", { name: /Semester plan/ }) as HTMLButtonElement;
    expect(planSide.disabled).toBe(true);
    expect(planSide.title).toBe("This semester has no Semester plan yet");
  });
});

describe("every cohort at once, like the Cohorts page (17 Dec 2026)", () => {
  const L1: database.Cohort = { ...COHORT, id: "c2", name: "L1" };
  const withL1: database.CohortCatalogue[] = [
    ...CATALOGUES,
    {
      cohort: { id: "c2", name: "L1", term: "2026-27" },
      scopes: [
        {
          id: "s-cm", code: "CM", name: "Lectures", note: "", termId: "term-1", kind: "shared", parentScopeId: "", openToAll: false,
          courses: [{ id: "cm-phys", code: "PHYS101", name: "Mechanics", component: "CM", request: EMPTY_REQUEST }],
          groups: [{ id: "cm-1", label: "1", capacity: 90, note: "", parentGroupId: "", assigned: 80, crns: { "cm-phys": { ...EMPTY_SECTION, crn: "24001" } } }],
        },
      ],
    },
  ];
  const showBoth = () => {
    vi.spyOn(database, "fetchCourseCards").mockResolvedValue(withL1);
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <CourseCards cohorts={[COHORT, L1]} />
      </QueryClientProvider>,
    );
  };
  const listed = () =>
    within(screen.getByRole("navigation", { name: "Courses" }))
      .getAllByRole("button")
      .map((item) => (item.textContent ?? "").slice(0, 7))
      .filter((name) => /^[A-Z]{4}\d{3}$/.test(name));

  it("lists one cohort's courses, then every cohort's under each name", async () => {
    showBoth();
    await screen.findByRole("navigation", { name: "Courses" });
    expect(listed()).toEqual(["MATH001", "MATH011"]);

    fireEvent.click(screen.getByRole("radio", { name: "Every cohort" }));
    const nav = screen.getByRole("navigation", { name: "Courses" });
    expect(listed()).toEqual(["MATH001", "MATH011", "PHYS101"]);
    expect(within(nav).getByText("Foundation Year")).toBeTruthy();
    expect(within(nav).getByText("L1")).toBeTruthy();
    expect(screen.getByText("showing every cohort")).toBeTruthy();

    // Back to one cohort.
    fireEvent.click(screen.getByRole("radio", { name: "This cohort" }));
    expect(listed()).toEqual(["MATH001", "MATH011"]);
  });
});

describe("what the Group schema says of a row's group (18 Dec 2026)", () => {
  it("shows the groups it goes with, runs in parallel with, the major it takes first, and its set's link", async () => {
    const linked: database.CohortCatalogue[] = [
      {
        ...CATALOGUES[0],
        scopes: [
          {
            ...CATALOGUES[0].scopes[0],
            groups: CATALOGUES[0].scopes[0].groups.map((group) =>
              group.id === "td-1" ? { ...group, parallelWith: ["opt-1"], firstFor: "PHYS - Physics", notWith: ["opt-2"] } : group,
            ),
          },
          {
            id: "s-opt", code: "OPT-TD", name: "", note: "", termId: "term-1", kind: "nested", parentScopeId: "s-td", openToAll: false,
            courses: [{ id: "opt-math", code: "MATH001", name: "Pre-calculus 1", component: "TD", request: EMPTY_REQUEST }],
            groups: [
              { id: "opt-1", label: "A", capacity: 20, note: "", parentGroupId: "", parentGroupIds: ["td-1", "td-2"], assigned: 0, crns: { "opt-math": { ...EMPTY_SECTION, crn: "23930" } } },
              { id: "opt-2", label: "B", capacity: 20, note: "", parentGroupId: "", parentGroupIds: [], assigned: 0, crns: { "opt-math": { ...EMPTY_SECTION, crn: "23931" } } },
            ],
          },
        ],
      },
    ];
    vi.spyOn(database, "fetchCourseCards").mockResolvedValue(linked);
    show();

    const one = await screen.findByRole("button", { name: "Edit TD 1 MATH001" });
    expect(within(one).getByText("In parallel with OPT-TD A")).toBeTruthy();
    expect(within(one).getByText("First for Physics")).toBeTruthy();
    expect(within(one).getByText("Not at the same time as OPT-TD B")).toBeTruthy();
    expect(within(screen.getByRole("button", { name: "Edit OPT-TD A MATH001" })).getByText("Goes with TD 1, TD 2")).toBeTruthy();
    // A group of a linked set that goes with none goes with any (18 Dec 2026): nothing to say.
    expect(within(screen.getByRole("button", { name: "Edit OPT-TD B MATH001" })).queryByText(/Goes with/)).toBeNull();
    expect(screen.getByText("Linked to TD")).toBeTruthy();
    // A group the schema says nothing more of has no pill.
    expect(within(screen.getByRole("button", { name: "Edit TD 2 MATH001" })).queryByText(/Goes with|In parallel|First for/)).toBeNull();
  });
});

describe("the CRN menu of a section", () => {
  it("names each CRN as the portal does beside its number (8 Dec 2026)", async () => {
    vi.spyOn(lists, "fetchTermCrns").mockResolvedValue({
      portalTermCode: "262710",
      crns: {
        "23223": { courseCode: "MATH001", title: "Pre-calculus 1 G1 TD", teacherName: "Samar Ghantous", status: "in_portal" },
        "23224": { courseCode: "MATH001", title: "Pre-calculus 1 G2 TD", teacherName: "", status: "in_portal" },
        "23999": { courseCode: "MATH001", title: "", teacherName: "Jad Tarsissi", status: "in_portal" },
      },
    });
    show();

    fireEvent.click(await screen.findByLabelText("Edit TD 2 MATH001"));
    fireEvent.click(await screen.findByRole("combobox", { name: "CRN for TD 2 MATH001" }));
    // The name in a pill beside the number; the teacher in grey after it.
    const first = await screen.findByRole("option", { name: /^23223/ });
    expect(within(first).getByText("Pre-calculus 1 G1 TD").className).toMatch(/rounded-full/);
    expect(within(first).getByText("Samar Ghantous")).toBeTruthy();
    expect(within(screen.getByRole("option", { name: /^23224/ })).getByText("Pre-calculus 1 G2 TD")).toBeTruthy();
    // A CRN the portal gives no name keeps its number alone.
    expect(screen.getByRole("option", { name: /^23999/ }).querySelector(".rounded-full")).toBeNull();
  });
});
