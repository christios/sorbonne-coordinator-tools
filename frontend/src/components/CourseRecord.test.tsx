import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CourseRecord } from "@/components/CourseRecord";
import * as coursePlans from "@/services/coursePlans";
import * as lists from "@/services/portalLists";
import * as sessionChanges from "@/services/sessionChanges";
import * as database from "@/services/studentDatabase";
import * as timetables from "@/services/timetables";

const EMPTY_CHECK = {
  gone: [], arrived: [], unregistered: [], teacherDiffers: [], teacherUnnamed: [],
  collides: [], settledCollisions: [], swept: true,
} as unknown as lists.RegisterCheck;

const CATALOGUE: database.CohortCatalogue[] = [
  {
    cohort: { id: "c3", name: "L3-S1", term: "2026-27" },
    scopes: [
      {
        id: "s-cm", code: "CM", name: "Lectures", note: "", termId: "term-1", kind: "shared",
        parentScopeId: "", openToAll: false,
        courses: [{ id: "cm-alg", code: "MATH-351", name: "Algebra & Cryptography", component: "CM", request: database.EMPTY_REQUEST }],
        groups: [
          {
            id: "cm-a", label: "Mathematics", capacity: 0, note: "", parentGroupId: "", assigned: 8,
            crns: {
              "cm-alg": {
                ...database.EMPTY_SECTION,
                crn: "23436", teacher: "Grace Younes", hours: "15",
                parts: [
                  { ...database.EMPTY_PART, part: 1, crn: "23436", teacher: "Grace Younes", hours: "15" },
                  { ...database.EMPTY_PART, part: 2, crn: "24311", teacher: "Sudarshan Shinde", hours: "15" },
                ],
              },
            },
          },
        ],
      },
    ],
  },
];

function show(courseCode = "MATH-351") {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <CourseRecord open courseCode={courseCode} onClose={() => {}} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.spyOn(lists, "fetchActiveCourses").mockResolvedValue([
    { id: "a1", courseCode: "MATH-351", title: "Algebra & Cryptography", ue: "LU3MA276", mutualized: "", addedAt: "", addedBy: "", crnCount: 2, portalCrnCount: 2, termCount: 1, lastTerm: "262710", portalParentCrn: "24264" },
  ] as never);
  vi.spyOn(lists, "fetchActiveCrns").mockResolvedValue([
    { id: "1", termCode: "262710", crn: "23436", courseCode: "MATH-351", parentCrn: "24264", courseTitle: "", ue: "", mutualized: "", portalTitle: "" },
    { id: "2", termCode: "262710", crn: "24311", courseCode: "MATH-351", parentCrn: "24264", courseTitle: "", ue: "", mutualized: "", portalTitle: "" },
  ] as never);
  vi.spyOn(lists, "fetchTermCrns").mockResolvedValue({
    portalTermCode: "262710",
    crns: {
      "23436": { courseCode: "MATH-351", title: "", teacherName: "Grace Younes", status: "in_portal" },
      "24311": { courseCode: "MATH-351", title: "", teacherName: "Sudarshan Shinde", status: "in_portal" },
    },
  } as never);
  vi.spyOn(lists, "fetchRegisterCheck").mockResolvedValue(EMPTY_CHECK);
  vi.spyOn(sessionChanges, "fetchSessionChanges").mockResolvedValue([]);
  vi.spyOn(lists, "fetchFacilitySections").mockImplementation(async (termCode, crns) => ({
    termCode,
    pulledAt: "",
    sections: crns.map((crn) => ({
      crn, courseCode: "MATH-351", title: "", teacherName: "", state: "published" as const,
      meetings: [{ meetsOn: "2026-09-07", startsAt: "08:30", endsAt: "10:00", room: "5.101" }],
    })),
  }));
  vi.spyOn(lists, "fetchActiveTeachers").mockResolvedValue([
    { id: "t-younes", fullName: "Grace Younes" },
  ] as never);
  vi.spyOn(database, "fetchCourseCards").mockResolvedValue(CATALOGUE);
  vi.spyOn(timetables, "fetchTimetableTerms").mockResolvedValue([
    { id: "term-1", name: "Semester 1" } as unknown as timetables.TimetableTerm,
  ]);
});
afterEach(() => vi.restoreAllMocks());

describe("a course, in full", () => {
  it("shows every CRN the register holds, with the portal's word beside ours", async () => {
    show();

    /*
     * Scoped to the card AND awaited inside it. The headings are static and resolve while
     * every query is still in flight, and the CRNs appear in two cards at once — the
     * register's and the one saying where we teach it — which is the point of both.
     */
    const register = (await screen.findByText("In the register")).closest("section") as HTMLElement;
    expect(await within(register).findByText("23436")).toBeTruthy();
    expect(within(register).getByText("24311")).toBeTruthy();
    // The portal's word arrives after the register's, because it is asked for the term
    // the register says these CRNs are in.
    expect(await within(register).findByText("Grace Younes")).toBeTruthy();
  });

  it("shows where it is taught, down to the group and the stretch", async () => {
    /*
     * A course was the only thing on these pages with no place of its own: its CRNs were a
     * filtered register, where it is taught was a card on another page, and what was wrong
     * with it was a line in a banner naming it in passing.
     */
    show();

    const taught = (await screen.findByText("Where we teach it")).closest("section") as HTMLElement;
    expect(await within(taught).findByText("L3-S1")).toBeTruthy();
    // The group once per stretch of teaching, which is what a handover looks like here.
    expect(within(taught).getAllByText("Mathematics")).toHaveLength(2);
    expect(within(taught).getByText("Grace Younes")).toBeTruthy();
    expect(within(taught).getByText("Sudarshan Shinde")).toBeTruthy();
    expect(within(taught).getByText(/part 2 of 2/)).toBeTruthy();
  });

  it("draws every section's week, one colour per CRN, named by the group that teaches it", async () => {
    show();

    const card = (await screen.findByText("When it meets")).closest("section") as HTMLElement;
    expect(await within(card).findAllByLabelText(/CRN 2\d+/)).toHaveLength(2);
    // Both halves of the handover are the same group, so the legend tells them apart by CRN.
    const legend = within(card).getByLabelText("Legend");
    expect(within(legend).getAllByText("CM Mathematics")).toHaveLength(2);
    expect(within(legend).getByText("CRN 24311")).toBeTruthy();
  });

  it("says plainly when nothing is wrong with it", async () => {
    show();

    expect(await screen.findByText(/Nothing\. Every CRN it holds is registered/)).toBeTruthy();
  });

  it("shows only the differences that name this course", async () => {
    // The banner it replaces named a course in passing among everyone else's.
    vi.spyOn(lists, "fetchRegisterCheck").mockResolvedValue({
      ...EMPTY_CHECK,
      unregistered: [
        { crn: "23436", courseCode: "MATH-351" },
        { crn: "99999", courseCode: "PHYS-303" },
      ],
    } as unknown as lists.RegisterCheck);

    show();

    const line = await screen.findByText(/23436 — on a card, and registered nowhere/);
    const wrong = line.closest("section") as HTMLElement;
    expect(within(wrong).queryByText(/99999/)).toBeNull();
  });

  it("says where to start for a course that is in no register and on no card", async () => {
    vi.spyOn(lists, "fetchActiveCrns").mockResolvedValue([]);
    vi.spyOn(database, "fetchCourseCards").mockResolvedValue([]);

    show("PHYS-999");

    expect(await screen.findByText(/Take the course in on Active CRNs/)).toBeTruthy();
    expect(screen.getByText(/Add it to a set on Group schema/)).toBeTruthy();
  });
});

describe("the course's own facts", () => {
  it("is where the UE is written, not read off a section", async () => {
    // Every CRN of a course has the same UE, so there is no such thing as changing it for
    // one of them. It was editable from a CRN's dialog, which said the opposite.
    const save = vi.spyOn(lists, "updateActiveCourse").mockResolvedValue(undefined as never);
    show();

    const field = await screen.findByLabelText("UE of MATH-351");
    expect((field as HTMLInputElement).value).toBe("LU3MA276");

    fireEvent.change(field, { target: { value: "LU3MA300" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      // The name is not sent: it is the portal's, and follows it on every sync.
      expect(save).toHaveBeenCalledWith("a1", { ue: "LU3MA300", mutualized: "", coefficient: "" }),
    );
  });

  it("is where the coefficient the teaching-load sheet lists is written", async () => {
    const save = vi.spyOn(lists, "updateActiveCourse").mockResolvedValue(undefined as never);
    show();

    fireEvent.change(await screen.findByLabelText("Coefficient of MATH-351"), { target: { value: "15" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(save).toHaveBeenCalledWith("a1", { ue: "LU3MA276", mutualized: "", coefficient: "15" }));
  });

  it("will not save until something has changed", async () => {
    show();

    await screen.findByLabelText("UE of MATH-351");
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("has nothing to say about a course the register does not hold", async () => {
    show("MATH-999");

    expect(await screen.findByText(/nothing to say about it yet/)).toBeTruthy();
  });
});

describe("who teaches each group of it", () => {
  it("names the teacher somebody chose for the section, not only the one typed on it", async () => {
    // Choosing an Active teacher fills the id and leaves the written name empty, so a card
    // reading the written name alone showed a dash for every section anybody had staffed.
    vi.spyOn(database, "fetchCourseCards").mockResolvedValue([
      {
        ...CATALOGUE[0],
        scopes: [
          {
            ...CATALOGUE[0].scopes[0],
            groups: [
              {
                ...CATALOGUE[0].scopes[0].groups[0],
                crns: {
                  "cm-alg": {
                    ...database.EMPTY_SECTION,
                    crn: "23436", teacher: "", teacherId: "t-younes", hours: "15",
                    parts: [{ ...database.EMPTY_PART, part: 1, crn: "23436", teacher: "", teacherId: "t-younes", hours: "15" }],
                  },
                },
              },
            ],
          },
        ],
      },
    ] as never);
    show();

    const taught = (await screen.findByText("Where we teach it")).closest("section") as HTMLElement;
    expect(await within(taught).findByText("Grace Younes")).toBeTruthy();
  });
});

describe("the one course record, wherever it is opened (23 Nov 2026)", () => {
  it("sets the course's plan at its top: its facts and lead, each set's hours, what else it asks", async () => {
    vi.spyOn(lists, "fetchTermLinks").mockResolvedValue({ "term-1": "262710" });
    vi.spyOn(coursePlans, "fetchCoursePlans").mockResolvedValue({
      termCode: "262710",
      weeks: [],
      courses: [
        {
          courseCode: "MATH-351", title: "Algebra & Cryptography", coefficient: "", active: true,
          components: {
            CM: { hours: 30, length: 1.5, issue: "", source: "sections", exceptions: [] },
            TD: { hours: null, length: null, issue: "", source: "", exceptions: [] },
            TP: { hours: null, length: null, issue: "", source: "", exceptions: [] },
          },
          hoursUpdatedAt: "", hoursUpdatedBy: "", leadId: "", leadName: "", leadSetAt: "", leadSetBy: "",
          weeks: {}, note: "", answeredAt: "", answeredBy: "", answerSource: "",
        },
      ],
    });
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <CourseRecord open courseCode="MATH-351" planTerm="262710" planSemesterName="Semester 1" onClose={() => {}} />
      </QueryClientProvider>,
    );

    expect(await screen.findByText("Course plan · Semester 1")).toBeTruthy();
    expect(await screen.findByLabelText("UE of MATH-351")).toBeTruthy();
    expect(await screen.findByRole("combobox", { name: "Lead of MATH-351" })).toBeTruthy();
    // The CM set's hours, typed here; its sections' 30 h offered until they are.
    expect(((await screen.findByRole("textbox", { name: "Hours for CM" })) as HTMLInputElement).placeholder).toBe("30");
    // Beside each set, its CRNs and what else it asks, each opening a dialog of its own (30 Nov 2026).
    expect(screen.getByRole("button", { name: "The CRNs of CM" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "What else CM asks" }));
    expect(await screen.findByRole("heading", { name: "MATH-351 · CM" })).toBeTruthy();
  });
});
