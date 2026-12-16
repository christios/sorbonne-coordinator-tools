import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { SemesterRequisitions } from "@/components/SemesterRequisitions";
import * as cohortLoads from "@/services/cohortLoads";
import type { LoadSection } from "@/services/cohortLoads";
import * as semesterPlans from "@/services/semesterPlans";
import * as teachers from "@/services/teachers";
import type { TeacherRequisition } from "@/services/teachers";

// Plain functions, not vi.fn: restoring the spies between tests would empty a vi.fn.
vi.mock("@/services/studentDatabase", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/services/studentDatabase")>()),
  fetchCourseCards: async () => ([]),
  fetchCohorts: async () => ([{ id: "fy", name: "FYS", yearLevel: "FY" }]),
  fetchAssignments: async () => ({}),
}));
vi.mock("@/services/portalLists", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/services/portalLists")>()),
  fetchActiveCourses: async () => ([]),
  fetchTermLinks: async () => ({}),
  fetchActiveTeachers: async () => ([
    { id: "a-jane", fullName: "Jane Doe", partTimeTeacherId: "pt-jane", type: "Part-Time", staffStatus: "PT" },
    { id: "a-sam", fullName: "Sam Lee", partTimeTeacherId: "pt-sam", type: "Part-Time", staffStatus: "PT" },
    { id: "a-alex", fullName: "Alex Moreau", partTimeTeacherId: "", type: "Part-Time", staffStatus: "PT" },
  ]),
}));
vi.mock("@/services/timetables", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/services/timetables")>()),
  fetchTimetableTerms: async () => ([]),
}));
vi.mock("@/components/useCoursePrograms", () => ({
  useCoursePrograms: () => ({ programmes: [], courses: {} }),
}));
vi.mock("@/services/departmentRoles", () => ({
  fetchHeadOfDepartment: async () => ({ activeTeacherId: "", fullName: "", email: "", updatedAt: "", updatedBy: "", updatedByName: "" }),
}));

const S2 = {
  termCode: "262720",
  semesterId: "plan:262720",
  name: "Semester 2 2026-27",
  weekOne: "2027-01-25",
  weeks: 15,
  requisitionFrom: "2027-01-25",
  requisitionTo: "2027-05-31",
  sections: 0,
  series: 0,
};

function line(overrides: Partial<LoadSection>): LoadSection {
  return {
    key: `k-${Math.random()}`,
    termId: "plan:262720",
    cohortId: "fy",
    cardKey: "card",
    courseCode: "MATH-001",
    courseName: "Pre-Calculus 1",
    program: "",
    label: "TD 2",
    crn: "24001",
    teacherId: "a-jane",
    chosenTeacherId: "a-jane",
    groupId: "g2",
    sectionName: "Pre-Calculus 1 G.2-TD",
    teacher: "Jane Doe",
    status: "PT",
    kind: "TD",
    hours: 50,
    students: 30,
    ...overrides,
  };
}

const filedForSam: TeacherRequisition = {
  id: "req-sam",
  teacherId: "pt-sam",
  label: "Semester 2",
  academicYear: "2026-2027",
  revision: 2,
  createdAt: "2026-12-01T00:00:00Z",
  updatedAt: "2026-12-01T00:00:00Z",
  approvedAt: "2026-12-14T08:00:00Z",
  approvedBy: "hod@sorbonne.ae",
  approvalLapsedAt: "",
  content: {
    department: "Department of Sciences and Engineering",
    program: "Foundation year in Sciences",
    jobTitle: "Part Time Lecturer",
    classType: "TD",
    employeeType: "PT",
    contractFrom: "2027-01-25",
    contractTo: "2027-05-31",
    courses: [{ id: "c1", crn: "24005", courseCode: "MATH-009", subjectCode: "MATH", courseNumber: "009", level: "Foundation Year", title: "Linear Algebra G.1-TD", hours: "20", classType: "TD" }],
    admin: [],
  },
};

function setUp(plan = S2) {
  vi.spyOn(semesterPlans, "fetchPlans").mockResolvedValue([plan]);
  vi.spyOn(teachers, "listTeachers").mockResolvedValue([
    { id: "pt-jane", fullName: "Jane Doe", folderId: null, email: "", phone: "", notes: "", archivedAt: null, createdAt: "", updatedAt: "" },
    { id: "pt-sam", fullName: "Sam Lee", folderId: null, email: "", phone: "", notes: "", archivedAt: null, createdAt: "", updatedAt: "" },
  ]);
  vi.spyOn(teachers, "listEveryRequisition").mockResolvedValue({ items: [filedForSam], canApprove: false });
  vi.spyOn(cohortLoads, "loadSections").mockReturnValue([
    line({ crn: "24001", sectionName: "Pre-Calculus 1 G.2-TD" }),
    line({ crn: "24002", sectionName: "Pre-Calculus 1 G.5-TD", hours: 21.5 }),
    line({ crn: "24005", courseCode: "MATH-009", sectionName: "Linear Algebra G.1-TD", hours: 20, teacherId: "a-sam", chosenTeacherId: "a-sam" }),
    line({ crn: "24006", courseCode: "MATH-009", sectionName: "Linear Algebra G.4-TD", hours: 20, teacherId: "a-sam", chosenTeacherId: "a-sam" }),
    line({ crn: "24010", teacherId: "a-alex", chosenTeacherId: "a-alex", hours: 12 }),
    // A written name alone: nobody chosen, never drafted.
    line({ crn: "24011", teacherId: "a-jane", chosenTeacherId: "", hours: 99 }),
  ]);
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <SemesterRequisitions className="" />
    </QueryClientProvider>,
  );
}

const ticked = (box: HTMLElement) => (box as HTMLInputElement).checked;

beforeEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
});

describe("Export requisitions", () => {
  it("drafts a new requisition from the chosen sections, ticked, and shows a filed one unticked", async () => {
    setUp();
    fireEvent.click(screen.getByRole("button", { name: /Export requisitions/ }));
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByText("Jane Doe");

    const jane = within(dialog).getByText("Jane Doe").closest("li") as HTMLElement;
    expect(within(jane).getByText("New")).toBeTruthy();
    // The hours as a clock says them, drawn by ClockHours.
    expect(jane.querySelector('[data-hours="71h30"]')).toBeTruthy();
    expect(within(jane).getByText("2 sections")).toBeTruthy();
    expect(ticked(within(jane).getByRole("checkbox", { name: "Tick Semester 2" }))).toBe(true);

    const sam = within(dialog).getByText("Sam Lee").closest("li") as HTMLElement;
    expect(within(sam).getByText("Filed")).toBeTruthy();
    expect(within(sam).getByText(/HoD approved/)).toBeTruthy();
    expect(ticked(within(sam).getByRole("checkbox", { name: "Tick Semester 2" }))).toBe(false);
    expect(within(sam).getByText("The planning gives 20h more than filed")).toBeTruthy();
    expect(within(sam).getByText("Choose what to do")).toBeTruthy();

    // Nothing the planning cannot say is left unsaid: a level it does not know is flagged.
    expect(within(jane).queryByText(/To fill in after saving/)).toBeNull();

    // Somebody chosen but not linked to Part-time Teachers is named, not drafted.
    expect(within(dialog).getByText(/Can't be drafted/)).toBeTruthy();
    expect(within(dialog).getByText("Alex Moreau")).toBeTruthy();
  });

  it("opens a requisition to its course lines", async () => {
    setUp();
    fireEvent.click(screen.getByRole("button", { name: /Export requisitions/ }));
    const dialog = await screen.findByRole("dialog");
    const jane = (await within(dialog).findByText("Jane Doe")).closest("li") as HTMLElement;
    fireEvent.click(within(jane).getByRole("button", { name: "Show the course lines" }));
    const table = within(jane).getByRole("table");
    expect(within(table).getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual(["CRN", "Code", "Level", "Section", "Hours", "Type"]);
    const rows = within(table)
      .getAllByRole("row")
      .slice(1)
      .map((row) => within(row).getAllByRole("cell").map((cell) => cell.textContent));
    expect(rows).toEqual([
      ["24001", "MATH-001", "Foundation Year", "Pre-Calculus 1 G.2-TD", "50h", "TD"],
      ["24002", "MATH-001", "Foundation Year", "Pre-Calculus 1 G.5-TD", "21h30", "TD"],
    ]);
  });

  it("saves the ticked new requisition and an extra-hours one, then downloads them with the filed one ticked", async () => {
    setUp();
    const save = vi.spyOn(teachers, "saveRequisitions").mockResolvedValue([
      { ...filedForSam, id: "new-jane", teacherId: "pt-jane" },
      { ...filedForSam, id: "new-sam-extra", label: "Semester 2 - Extra hours" },
    ]);
    const download = vi.spyOn(teachers, "downloadRequisitionsById").mockResolvedValue();
    fireEvent.click(screen.getByRole("button", { name: /Export requisitions/ }));
    const dialog = await screen.findByRole("dialog");
    const sam = (await within(dialog).findByText("Sam Lee")).closest("li") as HTMLElement;

    fireEvent.click(within(sam).getByRole("radio", { name: "Extra hours" }));
    fireEvent.click(within(sam).getByRole("checkbox", { name: "Tick Semester 2" }));
    fireEvent.click(within(dialog).getByRole("button", { name: /Save and download 3/ }));

    await waitFor(() => expect(download).toHaveBeenCalled());
    const sent = save.mock.calls[0][0];
    expect(sent.updates).toEqual([]);
    expect(sent.creates.map((entry) => [entry.teacherId, entry.label, entry.content.courses.map((course) => course.crn)])).toEqual([
      ["pt-jane", "Semester 2", ["24001", "24002"]],
      ["pt-sam", "Semester 2 - Extra hours", ["24006"]],
    ]);
    expect(sent.creates[0].content).toMatchObject({ contractFrom: "2027-01-25", contractTo: "2027-05-31", jobTitle: "Part Time Lecturer" });
    expect(download.mock.calls[0]).toEqual([["new-jane", "new-sam-extra", "req-sam"], "Requisitions Semester 2 2026-27"]);
    expect(await within(dialog).findByText(/Saved 2 requisitions to the teachers' profiles. Downloaded 3 forms./)).toBeTruthy();
  });

  it("rewrites the filed requisition when Update filed is chosen", async () => {
    setUp();
    const save = vi.spyOn(teachers, "saveRequisitions").mockResolvedValue([filedForSam]);
    fireEvent.click(screen.getByRole("button", { name: /Export requisitions/ }));
    const dialog = await screen.findByRole("dialog");
    const sam = (await within(dialog).findByText("Sam Lee")).closest("li") as HTMLElement;
    // Jane's new one is not wanted this time.
    const jane = within(dialog).getByText("Jane Doe").closest("li") as HTMLElement;
    fireEvent.click(within(jane).getByRole("checkbox", { name: "Tick Semester 2" }));

    fireEvent.click(within(sam).getByRole("radio", { name: "Update filed" }));
    // The second opener is the change's; the first is the filed requisition's.
    fireEvent.click(within(sam).getAllByRole("button", { name: "Show the course lines" })[1]);
    expect(within(sam).getByText("Updating it takes its HoD approval away.")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Save to profiles (1)" }));

    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save.mock.calls[0][0].creates).toEqual([]);
    expect(save.mock.calls[0][0].updates).toMatchObject([{ id: "req-sam", expectedRevision: 2 }]);
    expect(save.mock.calls[0][0].updates[0].content.courses.map((course) => course.crn)).toEqual(["24005", "24006"]);
  });

  it("drafts nothing new until the semester has a requisition period", async () => {
    setUp({ ...S2, requisitionFrom: "", requisitionTo: "" });
    fireEvent.click(screen.getByRole("button", { name: /Export requisitions/ }));
    const dialog = await screen.findByRole("dialog");
    expect(await within(dialog).findByText(/has no requisition period yet, so nothing new is drafted for its 1 teacher/)).toBeTruthy();
    expect(within(dialog).getByRole("link", { name: "Semester settings" }).getAttribute("href")).toBe("#/database/semesters");
    expect(within(dialog).queryByText("New")).toBeNull();
  });

  it("ticks a run of rows with Shift", async () => {
    setUp();
    fireEvent.click(screen.getByRole("button", { name: /Export requisitions/ }));
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByText("Jane Doe");
    const boxes = within(dialog).getAllByRole("checkbox", { name: "Tick Semester 2" });
    // Untick Jane's, then Shift-tick Sam's filed one: both come on together.
    fireEvent.click(boxes[0]);
    expect(ticked(boxes[0])).toBe(false);
    fireEvent.click(boxes[1], { shiftKey: true });
    expect(ticked(boxes[0])).toBe(true);
    expect(ticked(boxes[1])).toBe(true);
  });

  it("says where to set a shared group's level and a course's programme when they are missing", async () => {
    setUp();
    vi.spyOn(cohortLoads, "loadSections").mockReturnValue([
      line({ crn: "23934", cohortId: "all-cohorts", courseCode: "SCEN-101", groupLabel: "A1-G3", groupLevel: "", sectionName: "French A1 G.A1-G3-TD", hours: 21 }),
      line({ crn: "23935", cohortId: "all-cohorts", courseCode: "SCEN-101", groupLabel: "A0-F1", groupLevel: "Foundation Year", sectionName: "French A0 G.A0-F1-TD", hours: 21 }),
    ]);
    fireEvent.click(screen.getByRole("button", { name: /Export requisitions/ }));
    const dialog = await screen.findByRole("dialog");
    const jane = (await within(dialog).findByText("Jane Doe")).closest("li") as HTMLElement;

    // The group with a level gives it; the other is named, with where to set it.
    expect(within(jane).getByText(/No level for A1-G3/)).toBeTruthy();
    expect(within(jane).getByRole("link", { name: "Group schema" }).getAttribute("href")).toBe("#/database/group-schema");
    // Its Foundation Year line gives the requisition a programme, so none is asked for.
    expect(within(jane).queryByText(/No programme for/)).toBeNull();
  });

  it("names the course whose programme is missing, and where to choose it", async () => {
    setUp();
    vi.spyOn(cohortLoads, "loadSections").mockReturnValue([
      line({ crn: "23934", cohortId: "all-cohorts", courseCode: "SCEN-101", groupLabel: "A1-G3", groupLevel: "L1", sectionName: "French A1 G.A1-G3-TD", hours: 21 }),
    ]);
    fireEvent.click(screen.getByRole("button", { name: /Export requisitions/ }));
    const dialog = await screen.findByRole("dialog");
    const jane = (await within(dialog).findByText("Jane Doe")).closest("li") as HTMLElement;
    expect(within(jane).getByText(/No programme for SCEN-101/)).toBeTruthy();
    expect(within(jane).getByRole("link", { name: "Settings → Programmes" }).getAttribute("href")).toBe("#/settings/programmes");
    expect(within(jane).queryByText(/No level for/)).toBeNull();
  });

  it("opens from the HoD's link on the semester's requisitions waiting for approval", async () => {
    vi.spyOn(semesterPlans, "fetchPlans").mockResolvedValue([S2]);
    vi.spyOn(teachers, "listTeachers").mockResolvedValue([
      { id: "pt-jane", fullName: "Jane Doe", folderId: null, email: "", phone: "", notes: "", archivedAt: null, createdAt: "", updatedAt: "" },
      { id: "pt-sam", fullName: "Sam Lee", folderId: null, email: "", phone: "", notes: "", archivedAt: null, createdAt: "", updatedAt: "" },
    ]);
    const waitingOne = { ...filedForSam, id: "req-jane", teacherId: "pt-jane", approvedAt: "", approvedBy: "" };
    vi.spyOn(teachers, "listEveryRequisition").mockResolvedValue({ items: [filedForSam, waitingOne], canApprove: true });
    vi.spyOn(cohortLoads, "loadSections").mockReturnValue([]);
    const closed = vi.fn();
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <SemesterRequisitions className="" linkedSemester="plan:262720" onLinkClosed={closed} />
      </QueryClientProvider>,
    );

    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByText("Jane Doe");
    expect(within(dialog).getByRole("tab", { name: "Waiting for approval (1)" }).getAttribute("aria-selected")).toBe("true");
    // Sam's is approved already, so only Jane's waits.
    expect(within(dialog).queryByText("Sam Lee")).toBeNull();
    // Nothing hidden is saved or downloaded from here: only the one waiting row counts.
    expect(within(dialog).getByRole("button", { name: /Save to profiles/ }).hasAttribute("disabled")).toBe(true);
    fireEvent.click(within(dialog).getByRole("tab", { name: "Everything" }));
    expect(within(dialog).getByText("Sam Lee")).toBeTruthy();

    fireEvent.click(within(dialog).getByRole("button", { name: "Close" }));
    expect(closed).toHaveBeenCalled();
  });

  it("copies the link that opens the semester's approvals", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(window.navigator, "clipboard", { value: { writeText }, configurable: true });
    setUp();
    fireEvent.click(screen.getByRole("button", { name: /Export requisitions/ }));
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByText("Jane Doe");
    fireEvent.click(within(dialog).getByRole("button", { name: /Copy link for the HoD/ }));
    await waitFor(() => expect(writeText).toHaveBeenCalled());
    expect(writeText.mock.calls[0][0]).toMatch(/#\/database\/part-time-teachers\/approve:plan:262720$/);
    expect(await within(dialog).findByText("Link copied")).toBeTruthy();
  });

  it("shows the link to copy by hand where the browser refuses the clipboard", async () => {
    Object.defineProperty(window.navigator, "clipboard", { value: { writeText: vi.fn().mockRejectedValue(new Error("denied")) }, configurable: true });
    setUp();
    fireEvent.click(screen.getByRole("button", { name: /Export requisitions/ }));
    const dialog = await screen.findByRole("dialog");
    await within(dialog).findByText("Jane Doe");
    fireEvent.click(within(dialog).getByRole("button", { name: /Copy link for the HoD/ }));
    const field = (await within(dialog).findByRole("textbox", { name: "Link for the HoD" })) as HTMLInputElement;
    expect(field.value).toMatch(/#\/database\/part-time-teachers\/approve:plan:262720$/);
  });
});
