import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { GroupSchema } from "@/components/GroupSchema";
import * as portal from "@/services/portalLists";
import { COHORT, SCHEMA_TERM } from "@/services/remembered";
import * as roster from "@/services/rosterStore";
import * as semesterPlans from "@/services/semesterPlans";
import * as database from "@/services/studentDatabase";
import * as timetables from "@/services/timetables";
import type { TimetableTerm } from "@/services/timetables";

const cohort = (over: Partial<database.Cohort> = {}): database.Cohort =>
  ({
    id: "cohort-1", name: "L1-S1", term: "2026-27", notes: "", majors: ["MATH", "PHYS"], terms: [],
    yearLevel: "", workbookTab: "", firstSemester: 0, allowedCodes: [], memberCount: 0, scopeCount: 1,
    createdAt: "", updatedAt: "", ...over,
  }) as database.Cohort;

/** One set, one group, and whatever sub-rows the test is about. */
const catalogue = (programs: string[]) => ({
  scopes: [
    {
      id: "s-opt", code: "OPT-TD", name: "Optics", note: "", termId: "term-1", kind: "shared",
      parentScopeId: "", openToAll: false, cohortId: "cohort-1",
      courses: [{ id: "c1", code: "PHYS-118", name: "Geometric Optics", component: "TD", request: database.EMPTY_REQUEST }],
      groups: [
        {
          id: "g1", label: "1", capacity: 0, note: "", program: "", parentGroupId: "", assigned: 0, crns: {},
          majors: programs.map((program, at) => ({ id: `m${at}`, program, seats: 0, assigned: 0 })),
        },
      ],
    },
  ],
}) as unknown as { scopes: database.CatalogueScope[] };

/** Two students, on the two programmes the department actually reads. */
const HELD = { A001: "MATH - Mathematics", A002: "PHYS - Physics" };

function shown(cohorts: database.Cohort[] = [cohort()]) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <GroupSchema cohorts={cohorts} />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  window.localStorage.setItem(`scen-remembered:${COHORT}`, "cohort-1");
  window.localStorage.setItem(`scen-remembered:${SCHEMA_TERM}`, "term-1");
  vi.spyOn(timetables, "fetchTimetableTerms").mockResolvedValue([{ id: "term-1", name: "Semester 1" } as TimetableTerm]);
  vi.spyOn(portal, "fetchActiveCourses").mockResolvedValue([]);
  vi.spyOn(roster, "fieldHeld").mockResolvedValue(HELD);
});

afterEach(() => {
  window.localStorage.clear();
  vi.restoreAllMocks();
});

describe("a sub-row that matches nobody", () => {
  it("says so, and names the group and the programme", async () => {
    vi.spyOn(database, "fetchCatalogue").mockResolvedValue(catalogue(["CHEM - Chemistry"]));

    shown();

    expect(await screen.findByText("1 set has a sub-row no student is on")).toBeTruthy();
  });

  it("stays quiet while the sub-row is one somebody reads", async () => {
    vi.spyOn(database, "fetchCatalogue").mockResolvedValue(catalogue(["PHYS - Physics"]));

    shown();

    expect(await screen.findByText(/1 set · 1 group/)).toBeTruthy();
    expect(screen.queryByText(/sub-row no student is on/)).toBeNull();
  });

  it("stays quiet after the registrar rewords the description", async () => {
    // The reason the code decides: "PHYS - Physics" and "PHYS - Physics (BSc)" are one
    // programme, and a sub-row written before the rewording must go on matching.
    vi.spyOn(database, "fetchCatalogue").mockResolvedValue(catalogue(["PHYS - Physics (BSc)"]));

    shown();

    expect(await screen.findByText(/1 set · 1 group/)).toBeTruthy();
    expect(screen.queryByText(/sub-row no student is on/)).toBeNull();
  });

  it("judges nothing at all when this browser has pulled nobody", async () => {
    vi.spyOn(roster, "fieldHeld").mockResolvedValue({});
    vi.spyOn(database, "fetchCatalogue").mockResolvedValue(catalogue(["CHEM - Chemistry"]));

    shown();

    expect(await screen.findByText(/1 set · 1 group/)).toBeTruthy();
    expect(screen.queryByText(/sub-row no student is on/)).toBeNull();
  });
});

describe("a cohort expecting a major nobody is on", () => {
  it("names the cohort and says the rule is catching nobody", async () => {
    vi.spyOn(database, "fetchCatalogue").mockResolvedValue(catalogue(["PHYS - Physics"]));

    shown([cohort({ majors: ["MATH", "ECMG"] })]);

    expect(await screen.findByText("L1-S1 expects a major no student is on")).toBeTruthy();
  });

  it("stays quiet for a cohort whose codes are written the registrar's long way", async () => {
    vi.spyOn(database, "fetchCatalogue").mockResolvedValue(catalogue(["PHYS - Physics"]));

    shown([cohort({ majors: ["MATH - Mathematics", "PHYS - Physics"] })]);

    expect(await screen.findByText(/1 set · 1 group/)).toBeTruthy();
    expect(screen.queryByText(/expects a major no student is on/)).toBeNull();
  });
});

describe("linking a set to another", () => {
  const td = {
    id: "s-td", code: "TD", name: "", note: "", termId: "term-1", kind: "shared", parentScopeId: "", openToAll: false,
    cohortId: "cohort-1", courses: [],
    groups: ["1", "2", "3"].map((label) => ({
      id: `td-${label}`, label, capacity: 0, note: "", parentGroupId: "", assigned: 0, crns: {},
    })),
  };
  const philosophy = (linked: boolean) => ({
    id: "s-phil", code: "PHIL-TD", name: "", note: "", termId: "term-1",
    kind: linked ? "nested" : "shared", parentScopeId: linked ? "s-td" : "", openToAll: false, cohortId: "cohort-1",
    courses: [],
    groups: [{ id: "phil-2", label: "2", capacity: 0, note: "", parentGroupId: "", parentGroupIds: [], assigned: 0, crns: {} }],
  });
  const withSets = (linked: boolean) =>
    ({ scopes: [philosophy(linked), td] }) as unknown as { scopes: database.CatalogueScope[] };

  it("is one choice — the set it is linked to — where there used to be a kind and an 'inside'", async () => {
    vi.spyOn(database, "fetchCatalogue").mockResolvedValue(withSets(false));
    const update = vi.spyOn(database, "updateScope").mockResolvedValue(undefined as never);
    shown();

    fireEvent.click(await screen.findByRole("combobox", { name: "The set this one is linked to" }));
    fireEvent.click(await screen.findByRole("option", { name: "TD" }));

    await waitFor(() =>
      expect(update).toHaveBeenCalledWith("s-phil", expect.objectContaining({ kind: "nested", parentScopeId: "s-td" })),
    );
    expect(screen.queryByRole("combobox", { name: "Kind of set" })).toBeNull();
  });

  it("lets a group go with several groups of that set", async () => {
    vi.spyOn(database, "fetchCatalogue").mockResolvedValue(withSets(true));
    const update = vi.spyOn(database, "updateGroup").mockResolvedValue(undefined);
    shown();

    // Going with none is going with any (18 Dec 2026): no warning.
    expect((await screen.findByRole("combobox", { name: "The groups 2 goes with" })).textContent).toContain("Any group");
    expect(screen.queryByText(/nobody can be placed here/)).toBeNull();
    fireEvent.click(await screen.findByRole("combobox", { name: "The groups 2 goes with" }));
    fireEvent.click(await screen.findByRole("option", { name: "2" }));

    await waitFor(() =>
      expect(update).toHaveBeenCalledWith("phil-2", expect.objectContaining({ parentGroupIds: ["td-2"] })),
    );
  });

  it("shows a set's link when the set it is linked to is itself linked, and never offers a loop (18 Dec 2026)", async () => {
    // Foundation Year: PHIL-TD in TD, then TD linked to CM. The menu showed nothing.
    const cm = { ...td, id: "s-cm", code: "CM", groups: [{ ...td.groups[0], id: "cm-a", label: "A" }] };
    const tdInCm = { ...td, kind: "nested", parentScopeId: "s-cm" };
    vi.spyOn(database, "fetchCatalogue").mockResolvedValue(
      { scopes: [philosophy(true), tdInCm, cm] } as unknown as { scopes: database.CatalogueScope[] },
    );
    shown();

    const menu = await screen.findByRole("combobox", { name: "The set this one is linked to" });
    expect(menu.textContent).toContain("TD · linked to CM");
    fireEvent.click(menu);
    const offered = within(await screen.findByRole("listbox")).getAllByRole("option").map((option) => option.textContent);
    expect(offered).toEqual(["Not linked", "TD · linked to CM", "CM"]);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });

    // TD's own menu leaves out PHIL-TD, which is linked under it.
    fireEvent.click(screen.getByRole("button", { name: /^TD\b/ }));
    fireEvent.click(await screen.findByRole("combobox", { name: "The set this one is linked to" }));
    expect(within(await screen.findByRole("listbox")).getAllByRole("option").map((option) => option.textContent)).toEqual(["Not linked", "CM"]);
  });

  it("keeps a group from meeting at the same time as another, any set (18 Dec 2026)", async () => {
    vi.spyOn(database, "fetchCatalogue").mockResolvedValue(withSets(true));
    const update = vi.spyOn(database, "updateGroup").mockResolvedValue(undefined);
    shown();

    expect(await screen.findByRole("button", { name: "What not at the same time as does" })).toBeTruthy();
    fireEvent.click(await screen.findByRole("combobox", { name: "Groups 2 is never at the same time as" }));
    fireEvent.click(await screen.findByRole("option", { name: "TD 3" }));

    await waitFor(() => expect(update).toHaveBeenCalledWith("phil-2", expect.objectContaining({ notWith: ["td-3"] })));
  });

  it("says which major a group takes first", async () => {
    vi.spyOn(database, "fetchCatalogue").mockResolvedValue(withSets(true));
    const update = vi.spyOn(database, "updateGroup").mockResolvedValue(undefined);
    shown();

    // On TD, whose groups are nobody's in particular until one is marked.
    fireEvent.click(await screen.findByRole("button", { name: /^TD\b/ }));
    // Its column says what it does, one hover away.
    expect(await screen.findByRole("button", { name: "What First for does" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "What sub-rows are" })).toBeTruthy();
    fireEvent.click(await screen.findByRole("combobox", { name: "The major 3 takes first" }));
    fireEvent.click(within(await screen.findByRole("listbox")).getByRole("option", { name: "PHYS - Physics" }));

    await waitFor(() => expect(update).toHaveBeenCalledWith("td-3", expect.objectContaining({ firstFor: "PHYS - Physics" })));
  });
});

describe("adding a set", () => {
  it("is refused in a semester linked to no portal term, and says where to link it", async () => {
    vi.spyOn(database, "fetchCatalogue").mockResolvedValue(catalogue(["PHYS - Physics"]));
    vi.spyOn(portal, "fetchTermLinks").mockResolvedValue({});
    shown();

    fireEvent.change(await screen.findByLabelText("New set"), { target: { value: "TP" } });

    expect(await screen.findByText(/Link this semester to a portal term on the Semesters page/)).toBeTruthy();
    expect((screen.getByRole("button", { name: /Set$/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("is offered in a semester linked to a portal term", async () => {
    vi.spyOn(database, "fetchCatalogue").mockResolvedValue(catalogue(["PHYS - Physics"]));
    vi.spyOn(portal, "fetchTermLinks").mockResolvedValue({ "term-1": "262710" });
    shown();

    fireEvent.change(await screen.findByLabelText("New set"), { target: { value: "TP" } });

    await waitFor(() => expect((screen.getByRole("button", { name: /Set$/ }) as HTMLButtonElement).disabled).toBe(false));
    expect(screen.queryByText(/Link this semester to a portal term/)).toBeNull();
  });
});


describe("the courses a set is offered", () => {
  it("are the ones active in the semester on screen", async () => {
    // Every semester's were offered, so a course chosen for Semester 1 only could be put on
    // a Semester 2 set.
    vi.spyOn(database, "fetchCatalogue").mockResolvedValue(catalogue(["PHYS - Physics"]));
    vi.spyOn(portal, "fetchTermLinks").mockResolvedValue({ "term-1": "262710" });
    shown();

    await waitFor(() => expect(portal.fetchActiveCourses).toHaveBeenCalledWith("262710"));
  });
});

describe("choosing a sub-row's major", () => {
  /** Another cohort's set, whose group already splits by major. */
  const elsewhere = [
    {
      cohort: { id: "cohort-2", name: "L2", term: "2026-27" },
      scopes: [
        {
          id: "s-other", code: "CM", name: "", note: "", termId: "term-1", kind: "shared", parentScopeId: "",
          openToAll: false, cohortId: "cohort-2", courses: [],
          groups: [
            {
              id: "g-other", label: "1", capacity: 0, note: "", program: "", parentGroupId: "", assigned: 0, crns: {},
              firstFor: "CHEM - Chemistry",
              majors: [{ id: "m-other", program: "MATH - Mathematics", seats: 0, assigned: 0 }],
            },
          ],
        },
      ],
    },
  ] as unknown as database.CohortCatalogue[];

  it("offers the majors the schema already uses when no students are synced, and says why", async () => {
    vi.spyOn(roster, "fieldHeld").mockResolvedValue({});
    vi.spyOn(database, "fetchCatalogue").mockResolvedValue(catalogue(["PHYS - Physics"]));
    vi.spyOn(database, "fetchCourseCards").mockResolvedValue(elsewhere);

    shown();

    expect(await screen.findByText(/No students are synced in this browser/)).toBeTruthy();
    fireEvent.click(await screen.findByRole("combobox", { name: "Add a sub-row to 1" }));
    await waitFor(() =>
      expect(screen.getAllByRole("option").map((option) => option.textContent?.trim())).toEqual([
        "CHEM - Chemistry",
        "MATH - Mathematics",
        "Another major…",
      ]),
    );
  });

  it("types a major the schema has never used, after Another major…", async () => {
    vi.spyOn(roster, "fieldHeld").mockResolvedValue({});
    vi.spyOn(database, "fetchCatalogue").mockResolvedValue(catalogue(["PHYS - Physics"]));
    vi.spyOn(database, "fetchCourseCards").mockResolvedValue(elsewhere);
    const added = vi.spyOn(database, "addMajor").mockResolvedValue({} as never);

    shown();

    await screen.findByText(/No students are synced in this browser/);
    fireEvent.click(await screen.findByRole("combobox", { name: "Add a sub-row to 1" }));
    fireEvent.click(await screen.findByRole("option", { name: "Another major…" }));
    const box = await screen.findByRole("textbox", { name: "Add a sub-row to 1" });
    fireEvent.change(box, { target: { value: "BIO - Biology" } });
    fireEvent.keyDown(box, { key: "Enter" });

    await waitFor(() => expect(added).toHaveBeenCalledWith("g1", { program: "BIO - Biology", seats: 0 }));
  });

  it("offers only the synced students' majors when there are some, with nothing to type", async () => {
    vi.spyOn(database, "fetchCatalogue").mockResolvedValue(catalogue([]));
    const everywhere = vi.spyOn(database, "fetchCourseCards").mockResolvedValue(elsewhere);

    shown();

    fireEvent.click(await screen.findByRole("combobox", { name: "Add a sub-row to 1" }));
    expect(screen.getAllByRole("option").map((option) => option.textContent?.trim())).toEqual(["MATH - Mathematics", "PHYS - Physics"]);
    expect(screen.queryByText(/No students are synced in this browser/)).toBeNull();
    expect(everywhere).not.toHaveBeenCalled();
  });
});

describe("the languages, on All cohorts", () => {
  const lang = {
    id: "s-lang", code: "LANG", name: "Languages", note: "", termId: "term-1", kind: "shared",
    parentScopeId: "", openToAll: true, cohortId: database.ALL_COHORTS,
    courses: [{ id: "fr", code: "SCEN-101", name: "French", component: "TD", request: database.EMPTY_REQUEST }],
    groups: [{ id: "a1", label: "A1-G1", capacity: 30, note: "", program: "", parentGroupId: "", assigned: 22, crns: {}, majors: [] }],
  };
  const everyone = cohort({ id: database.ALL_COHORTS, name: "All cohorts", everyone: true, term: "" });

  it("are shown on a cohort's page to read, with the way to where they are changed", async () => {
    vi.spyOn(portal, "fetchTermLinks").mockResolvedValue({ "term-1": "262710" });
    const read = vi.spyOn(database, "fetchCatalogue").mockImplementation(async (cohortId) =>
      cohortId === database.ALL_COHORTS
        ? ({ scopes: [lang] } as unknown as { scopes: database.CatalogueScope[] })
        : ({ scopes: [...catalogue([]).scopes, lang] } as unknown as { scopes: database.CatalogueScope[] }),
    );
    shown([cohort(), everyone]);

    fireEvent.click(await screen.findByRole("button", { name: /LANG/ }));
    // To read: no tick, no bin, and the editing happens elsewhere.
    expect(await screen.findByText(/belongs to none of them/)).toBeTruthy();
    expect(screen.queryByRole("checkbox", { name: "Open to every cohort" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Remove LANG" })).toBeNull();
    // Nor counted in L1's totals: 1 set, its own.
    expect(screen.getByText(/^1 set · /)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Edit on All cohorts/ }));

    await waitFor(() => expect(read).toHaveBeenCalledWith(database.ALL_COHORTS, "term-1"));
    expect(await screen.findByRole("button", { name: "Remove LANG" })).toBeTruthy();
    expect(screen.getByText("Open to every cohort")).toBeTruthy();
  });
});

describe("a change that reaches classes placed on the Semester plan (18 Dec 2026)", () => {
  const plan = {
    termCode: "262720", semesterId: "plan:262720", name: "Semester 2", weekOne: "", weeks: 15, without: [], holidays: [],
    updatedAt: "", updatedBy: "", series: [], skipped: [],
    sections: [
      {
        id: "p1", crn: "23930", parentCrn: "", courseCode: "PHYS-118", title: "Geometric Optics", ue: "", component: "TD",
        programmes: ["L1-S1"], groupLabel: "OPT-TD 1", teacherName: "", hours: 20, hoursSaid: "20", duration: "2",
        places: [], cells: ["g1|c1||1"], gone: false, comments: "", position: 0, updatedAt: "", updatedBy: "",
      },
    ],
    classes: [1, 2].map((week) => ({
      seriesId: "x", sectionId: "p1", week, meetsOn: "", moved: false, weekday: 2, startsAt: "08:00", endsAt: "10:00", room: "", teacherName: "",
    })),
  } as unknown as semesterPlans.Plan;

  beforeEach(() => {
    window.localStorage.setItem(`scen-remembered:${SCHEMA_TERM}`, "plan:262720");
    vi.spyOn(timetables, "fetchTimetableTerms").mockResolvedValue([{ id: "plan:262720", name: "Semester 2" } as TimetableTerm]);
    vi.spyOn(database, "fetchCatalogue").mockResolvedValue(catalogue([]));
  });

  const ready = async () => {
    const read = vi.spyOn(semesterPlans, "fetchPlan").mockResolvedValue(plan);
    shown();
    await screen.findByRole("button", { name: "Remove PHYS-118 from OPT-TD" });
    await waitFor(() => expect(read).toHaveBeenCalledWith("262720"));
  };

  it("asks before taking a course off a set whose class is placed, and leaves it when told not to", async () => {
    const drop = vi.spyOn(database, "deleteCourse").mockResolvedValue(undefined);
    await ready();

    fireEvent.click(screen.getByRole("button", { name: "Remove PHYS-118 from OPT-TD" }));
    const asking = await screen.findByRole("dialog", { name: "Remove PHYS-118 from OPT-TD?" });
    expect(asking.textContent).toContain("PHYS-118 OPT-TD 1");
    expect(asking.textContent).toContain("2 classes on the calendar");
    expect(asking.textContent).toContain("Stays on the calendar, marked “No longer on Groups & CRNs”, until someone takes it off the plan.");
    fireEvent.click(within(asking).getByRole("button", { name: "Don't change it" }));
    expect(drop).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Remove PHYS-118 from OPT-TD" }));
    fireEvent.click(within(await screen.findByRole("dialog", { name: "Remove PHYS-118 from OPT-TD?" })).getByRole("button", { name: "Remove it" }));
    await waitFor(() => expect(drop).toHaveBeenCalledWith("c1", expect.anything()));
  });

  it("asks before renaming a group whose class is placed, and puts the name back when told not to", async () => {
    const update = vi.spyOn(database, "updateGroup").mockResolvedValue(undefined);
    await ready();

    const label = screen.getByRole("textbox", { name: "Label of 1" }) as HTMLInputElement;
    fireEvent.change(label, { target: { value: "A" } });
    fireEvent.blur(label);
    const asking = await screen.findByRole("dialog", { name: "Rename OPT-TD 1 to OPT-TD A?" });
    expect(asking.textContent).toContain("Called PHYS-118 OPT-TD A on the plan.");
    fireEvent.click(within(asking).getByRole("button", { name: "Don't change it" }));
    expect(update).not.toHaveBeenCalled();
    expect(label.value).toBe("1");
  });

  it("asks nothing in a semester whose classes have nothing placed", async () => {
    const drop = vi.spyOn(database, "deleteCourse").mockResolvedValue(undefined);
    const read = vi.spyOn(semesterPlans, "fetchPlan").mockResolvedValue({ ...plan, classes: [] });
    shown();
    await waitFor(() => expect(read).toHaveBeenCalled());
    fireEvent.click(await screen.findByRole("button", { name: "Remove PHYS-118 from OPT-TD" }));
    await waitFor(() => expect(drop).toHaveBeenCalledWith("c1", expect.anything()));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
