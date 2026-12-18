import { describe, expect, it } from "vitest";

import { STRANDED, merged, whenRegrouped, whenRemoved, whenRenamed, whenRowSaved } from "@/services/planImpact";
import type { Place, PlanClass, PlanSection } from "@/services/semesterPlans";

function place(groupId: string, more: Partial<Place> = {}): Place {
  return {
    cohortId: "fys",
    cohort: "FYS",
    setId: "td-opt",
    set: "TD-OPT",
    parentSetId: "",
    openToAll: false,
    onlyGroup: false,
    groupId,
    group: groupId,
    parentGroupIds: [],
    parallelWith: [],
    majorId: "",
    majors: [],
    ...more,
  };
}

function section(id: string, more: Partial<PlanSection> = {}): PlanSection {
  return {
    id,
    crn: "",
    parentCrn: "",
    courseCode: "PHYS-015",
    title: "",
    ue: "",
    component: "TD",
    programmes: ["FYS"],
    groupLabel: "TD-OPT A",
    teacherName: "",
    hours: 20,
    hoursSaid: "20",
    duration: "2",
    places: [place("A")],
    cells: ["A|phys||1"],
    gone: false,
    comments: "",
    position: 0,
    updatedAt: "",
    updatedBy: "",
    ...more,
  } as PlanSection;
}

function classes(sectionId: string, count: number): PlanClass[] {
  return Array.from({ length: count }, (_, index) => ({
    seriesId: `${sectionId}-s`,
    sectionId,
    week: index + 1,
    meetsOn: "",
    moved: false,
    weekday: 4,
    startsAt: "13:30",
    endsAt: "15:30",
    room: "",
    teacherName: "",
  }));
}

// TD-OPT A (CRN 23930) placed 5 times; TD-OPT B (23931) not placed; CM shared by A and B placed twice.
const plan = {
  sections: [
    section("a", { crn: "23930", cells: ["A|phys||1"] }),
    section("b", { crn: "23931", groupLabel: "TD-OPT B", cells: ["B|phys||1"], places: [place("B")] }),
    section("cm", { crn: "23683", component: "CM", groupLabel: "CM A", cells: ["CMA|phys-cm||1", "CMB|phys-cm||1"], places: [place("CMA"), place("CMB")] }),
    section("old", { crn: "24113", groupLabel: "TD-OPT 1", cells: ["GONE|phys||1"], gone: true }),
  ],
  classes: [...classes("a", 5), ...classes("cm", 2), ...classes("old", 3)],
};

const cellA = { groupId: "A", courseId: "phys", majorId: "", part: 1 };

describe("what a change does to the Semester plan", () => {
  it("says nothing for classes with nothing placed, or already gone", () => {
    expect(whenRemoved(plan, (cell) => cell.groupId === "B", "TD-OPT B")).toEqual([]);
    expect(whenRemoved(plan, (cell) => cell.groupId === "GONE", "TD-OPT 1")).toEqual([]);
  });

  it("leaves a placed class with no row on the calendar, marked", () => {
    const [touch] = whenRemoved(plan, (cell) => cell.groupId === "A", "TD-OPT A");
    expect(touch.section.id).toBe("a");
    expect(touch.effect).toBe("stranded");
    expect(touch.says).toEqual([STRANDED]);
    expect(touch.classes).toBe(5);
    expect(touch.hours).toBe(10);
  });

  it("keeps a class shared by two groups for the one that stays", () => {
    const [touch] = whenRemoved(plan, (cell) => cell.groupId === "CMB", "CM B");
    expect(touch.effect).toBe("changes");
    expect(touch.says[0]).toBe("Stays on the plan for its other groups; CM B comes off it.");
  });

  it("names a class as the plan will after a rename", () => {
    const [touch] = whenRenamed(plan, (cell) => cell.groupId === "A", (label) => label.replace("TD-OPT", "OPT"));
    expect(touch.says).toEqual(["Called PHYS-015 OPT A on the plan."]);
    expect(whenRenamed(plan, (cell) => cell.groupId === "A", (label) => label)).toEqual([]);
  });

  it("says the clashes are checked again when who shares its students changes", () => {
    const [touch] = whenRegrouped(plan, (cell) => cell.groupId === "A", "TD-OPT A goes with CM A, not ALL 1.");
    expect(touch.says).toEqual(["TD-OPT A goes with CM A, not ALL 1.", "The plan checks again which classes may share its students."]);
  });

  describe("saving a row", () => {
    it("asks nothing when only what the plan does not read changes", () => {
      expect(whenRowSaved(plan, { cell: cellA, rowName: "TD-OPT A", crn: { from: "23930", to: "23930" } })).toEqual([]);
    });

    it("says a cleared CRN keeps its classes until it is entered elsewhere", () => {
      const [touch] = whenRowSaved(plan, { cell: cellA, rowName: "TD-OPT A", crn: { from: "23930", to: "" } });
      expect(touch.effect).toBe("waits");
      expect(touch.says[0]).toBe("Keeps CRN 23930 and its classes, marked, until 23930 is entered on another row.");
    });

    it("says a new CRN no other row has is only a new number on the plan", () => {
      const [touch] = whenRowSaved(plan, { cell: cellA, rowName: "TD-OPT A", crn: { from: "23930", to: "24999" } });
      expect(touch.effect).toBe("changes");
      expect(touch.says).toEqual(["CRN 24999 on the plan, not 23930."]);
    });

    it("strands the row's own class when it takes a CRN another class already is", () => {
      const touches = whenRowSaved(plan, { cell: cellA, rowName: "TD-OPT A", crn: { from: "23930", to: "23931" } });
      expect(touches.map((each) => [each.section.id, each.effect])).toEqual([["a", "stranded"]]);
    });

    it("says the classes of a CRN on its way to this row come with it, and those of one still held elsewhere are shared", () => {
      const kept = { ...plan, sections: plan.sections.map((each) => (each.id === "cm" ? { ...each, crnKept: true } : each)) };
      const empty = { groupId: "C", courseId: "phys", majorId: "", part: 1 };
      expect(whenRowSaved(kept, { cell: empty, rowName: "TD-OPT C", crn: { from: "", to: "23683" } })[0]).toMatchObject({ effect: "moves" });
      expect(whenRowSaved(plan, { cell: empty, rowName: "TD-OPT C", crn: { from: "", to: "23683" } })[0]).toMatchObject({ effect: "shared" });
    });

    it("says the teacher, hours and session length a placed class changes to, in clock hours", () => {
      const [touch] = whenRowSaved(plan, {
        cell: cellA,
        rowName: "TD-OPT A",
        teacher: { from: "Ahmed Menaa", to: "Bilal Maaz" },
        hours: { from: "20", to: "22.5" },
        duration: { from: "2", to: "1.5" },
      });
      expect(touch.says).toEqual([
        "Taught by Bilal Maaz, not Ahmed Menaa: its clashes and preferences are checked against Bilal Maaz's.",
        "Hours to place: 22h30, not 20h.",
        "Sessions of 1h30, not 2h: the classes placed keep their times until they are moved on the plan.",
      ]);
    });

    it("says a placed class marked as needing no slot keeps what is placed, and one timetabled again is back to place", () => {
      const [off] = whenRowSaved(plan, { cell: cellA, rowName: "TD-OPT A", untimed: { from: false, to: true } });
      expect(off.says).toEqual([
        "Marked as needing no slot: it leaves the classes still to place. What is placed stays on the calendar; delete it there if it does not meet.",
      ]);
      const [on] = whenRowSaved(plan, { cell: cellA, rowName: "TD-OPT A", untimed: { from: true, to: false } });
      expect(on.says).toEqual(["Timetabled again: it is back among the classes still to place."]);
      expect(whenRowSaved(plan, { cell: cellA, rowName: "TD-OPT A", untimed: { from: true, to: true } })).toEqual([]);
    });

    it("strands the class of a part taken off or retired", () => {
      expect(whenRowSaved(plan, { cell: cellA, rowName: "TD-OPT A", removed: true })[0].effect).toBe("stranded");
    });
  });

  it("says each class once, the gravest effect first", () => {
    const one = whenRegrouped(plan, (cell) => cell.groupId === "A", "Linked.");
    const two = whenRemoved(plan, (cell) => cell.groupId === "A", "TD-OPT A");
    const [touch] = merged([...one, ...two]);
    expect(touch.effect).toBe("stranded");
    expect(touch.says).toContain(STRANDED);
    expect(merged([...one, ...two])).toHaveLength(1);
  });
});
