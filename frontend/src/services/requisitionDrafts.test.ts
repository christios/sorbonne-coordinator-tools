import { describe, expect, it } from "vitest";

import {
  changeWords,
  coverage,
  planningChanges,
  draftSemester,
  lineChanges,
  levelOfYear,
  programOfSection,
  semesterLabel,
  type DraftSection,
  type DraftSemester,
} from "@/services/requisitionDrafts";
import type { CourseRow } from "@/services/requisitions";
import type { SemesterDays } from "@/services/requisitionCheck";
import type { TeacherRequisition } from "@/services/teachers";

const S2: DraftSemester = {
  id: "plan:262720",
  label: "Semester 2",
  academicYear: "2026-2027",
  requisitionFrom: "2027-01-25",
  requisitionTo: "2027-05-31",
};
const SEMESTERS: SemesterDays[] = [
  { id: "plan:262710", academicYear: "2026-2027", from: "2026-08-31", to: "2026-12-20" },
  { id: "plan:262720", academicYear: "2026-2027", from: "2027-01-25", to: "2027-05-16" },
];
const FOUNDATION = "Foundation year in Sciences";
const PHYSICS = "Bachelor in Physics";

let counter = 0;
const newId = () => `line-${counter++}`;

function section(overrides: Partial<DraftSection> = {}): DraftSection {
  return {
    key: `s-${counter++}`,
    crn: "24000",
    courseCode: "MATH-001",
    title: "Pre-Calculus 1 G.2-TD",
    level: "Foundation Year",
    program: FOUNDATION,
    kind: "TD",
    hours: 50,
    teacherId: "active-jane",
    ...overrides,
  };
}

const ACTIVES = [
  { id: "active-jane", fullName: "Jane Doe", partTimeTeacherId: "pt-jane", partTime: true },
  { id: "active-sam", fullName: "Sam Lee", partTimeTeacherId: "pt-sam", partTime: true },
  { id: "active-alex", fullName: "Alex Moreau", partTimeTeacherId: "", partTime: true },
  { id: "active-lama", fullName: "Lama Full", partTimeTeacherId: "", partTime: false },
  { id: "active-old", fullName: "Old Timer", partTimeTeacherId: "pt-old", partTime: true },
];
const TEACHERS = [
  { id: "pt-jane", fullName: "Jane Doe", archivedAt: null },
  { id: "pt-sam", fullName: "Sam Lee", archivedAt: null },
  { id: "pt-old", fullName: "Old Timer", archivedAt: "2026-10-01T00:00:00Z" },
];

function filed(teacherId: string, courses: { crn?: string; courseCode?: string; hours: string }[], overrides: Partial<TeacherRequisition> = {}): TeacherRequisition {
  return {
    id: `req-${counter++}`,
    teacherId,
    label: "Semester 2",
    academicYear: "2026-2027",
    revision: 3,
    createdAt: `2026-12-0${(counter % 9) + 1}T00:00:00Z`,
    updatedAt: "2026-12-10T00:00:00Z",
    approvedAt: "",
    content: {
      department: "Department of Sciences and Engineering",
      program: FOUNDATION,
      jobTitle: "Part Time Lecturer",
      classType: "TD",
      employeeType: "PT",
      contractFrom: "2027-01-25",
      contractTo: "2027-05-31",
      courses: courses.map((course, index) => ({
        id: `c${index}`,
        crn: course.crn ?? "",
        courseCode: course.courseCode ?? "MATH-001",
        subjectCode: "MATH",
        courseNumber: "001",
        level: "Foundation Year",
        title: "Pre-Calculus",
        hours: course.hours,
        classType: "TD",
      })),
      admin: [],
    },
    ...overrides,
  };
}

const draft = (sections: DraftSection[], requisitions: TeacherRequisition[] = [], semester = S2) =>
  draftSemester({ sections, actives: ACTIVES, teachers: TEACHERS, filed: requisitions, semester, semesters: SEMESTERS, newId });

describe("words", () => {
  it("names a generated requisition by the semester's number", () => {
    expect(semesterLabel("Semester 2 2026-27")).toBe("Semester 2");
    expect(semesterLabel("Summer school")).toBe("Summer school");
  });

  it("says a cohort's year in the form's levels", () => {
    expect(levelOfYear("FY")).toBe("Foundation Year");
    expect(levelOfYear("L2")).toBe("L2");
    expect(levelOfYear("")).toBe("");
  });

  it("gives Foundation Year's classes its own programme and the bachelor years' their course's", () => {
    expect(programOfSection("Foundation Year", "Mathematics")).toBe(FOUNDATION);
    expect(programOfSection("L1", "Mathematics")).toBe(
      "Bachelor in Mathematics, Specialization in Data Science for Artificial Intelligence",
    );
    expect(programOfSection("L2", "Physics")).toBe(PHYSICS);
    // The languages belong to neither.
    expect(programOfSection("L1", "")).toBe("");
  });
});

describe("a teacher with nothing filed", () => {
  it("gets one requisition with a line per chosen section", () => {
    const result = draft([
      section({ crn: "24001", title: "Pre-Calculus 1 G.2-TD" }),
      section({ crn: "24002", title: "Pre-Calculus 1 G.5-TD", hours: 21.5 }),
    ]);

    expect(result.teachers).toHaveLength(1);
    const [row] = result.teachers[0].rows;
    expect(row.kind).toBe("new");
    if (row.kind !== "new") return;
    expect(row.label).toBe("Semester 2");
    expect(row.academicYear).toBe("2026-2027");
    expect(row.hours).toBe(71.5);
    expect(row.content).toMatchObject({
      department: "Department of Sciences and Engineering",
      program: FOUNDATION,
      jobTitle: "Part Time Lecturer",
      classType: "TD",
      employeeType: "PT",
      contractFrom: "2027-01-25",
      contractTo: "2027-05-31",
      admin: [],
    });
    expect(row.content.courses.map((line) => [line.crn, line.subjectCode, line.courseNumber, line.level, line.title, line.hours, line.classType])).toEqual([
      ["24001", "MATH", "001", "Foundation Year", "Pre-Calculus 1 G.2-TD", "50", "TD"],
      ["24002", "MATH", "001", "Foundation Year", "Pre-Calculus 1 G.5-TD", "21.5", "TD"],
    ]);
  });

  it("takes the programme and the type of class with the most hours", () => {
    const result = draft([
      section({ program: PHYSICS, level: "L2", kind: "CM", hours: 30, courseCode: "PHYS-216" }),
      section({ program: FOUNDATION, kind: "TD", hours: 20 }),
      section({ program: FOUNDATION, kind: "TD", hours: 20 }),
    ]);
    const [row] = result.teachers[0].rows;
    if (row.kind !== "new") throw new Error("expected a new requisition");
    expect(row.content.program).toBe(FOUNDATION);
    expect(row.content.classType).toBe("TD");
  });

  it("leaves the programme blank for a teacher of languages alone", () => {
    const [row] = draft([section({ program: "", courseCode: "SCEN-101", level: "L1" })]).teachers[0].rows;
    if (row.kind !== "new") throw new Error("expected a new requisition");
    expect(row.content.program).toBe("");
  });

  it("drafts nothing new until the semester's requisition period is set", () => {
    const result = draft([section()], [], { ...S2, requisitionFrom: "", requisitionTo: "" });
    expect(result.periodSet).toBe(false);
    expect(result.waitingForPeriod).toBe(1);
    expect(result.teachers).toEqual([]);
  });
});

describe("who counts", () => {
  it("counts only a chosen teacher, and only a part-timer linked to an active profile", () => {
    const result = draft([
      section({ teacherId: "" }),
      section({ teacherId: "active-alex", hours: 12 }),
      section({ teacherId: "active-alex", hours: 9 }),
      section({ teacherId: "active-lama" }),
      section({ teacherId: "active-old", hours: 4 }),
      section({ teacherId: "active-sam" }),
    ]);
    expect(result.teachers.map((teacher) => teacher.name)).toEqual(["Sam Lee"]);
    expect(result.undrafted).toEqual([
      { key: "active-alex", name: "Alex Moreau", sections: 2, hours: 21, reason: "not-linked" },
      { key: "active-old", name: "Old Timer", sections: 1, hours: 4, reason: "archived" },
    ]);
  });

  it("lists teachers by name", () => {
    const result = draft([section({ teacherId: "active-sam" }), section({ teacherId: "active-jane" })]);
    expect(result.teachers.map((teacher) => teacher.name)).toEqual(["Jane Doe", "Sam Lee"]);
  });
});

describe("a teacher with a requisition filed in the semester", () => {
  it("shows it filed, and nothing more when it covers the planning", () => {
    const requisition = filed("pt-jane", [{ crn: "24001", hours: "50" }]);
    const result = draft([section({ crn: "24001" })], [requisition]);
    expect(result.teachers[0].rows.map((row) => row.kind)).toEqual(["filed"]);
  });

  it("ignores requisitions filed for another semester", () => {
    const autumn = filed("pt-jane", [{ crn: "23001", hours: "50" }], {
      content: { ...filed("pt-jane", []).content, contractFrom: "2026-08-31", contractTo: "2026-12-31", courses: [] },
    });
    const result = draft([section()], [autumn]);
    expect(result.teachers[0].rows.map((row) => row.kind)).toEqual(["new"]);
  });

  it("offers an extra-hours requisition for what is not covered, and a rewrite of the filed one", () => {
    const requisition = filed("pt-jane", [{ crn: "24001", hours: "40" }]);
    const result = draft([section({ crn: "24001", hours: 50 }), section({ crn: "24002", hours: 21, title: "G.5-TD" })], [requisition]);
    const differs = result.teachers[0].rows.find((row) => row.kind === "differs");
    if (differs?.kind !== "differs") throw new Error("expected a difference");
    expect(differs.more).toBe(31);
    expect(differs.fewer).toBe(0);
    expect(differs.extra?.label).toBe("Semester 2 - Extra hours");
    expect(differs.extra?.content.courses.map((line) => [line.crn, line.hours])).toEqual([
      ["24001", "10"],
      ["24002", "21"],
    ]);
    expect(differs.update?.requisition.id).toBe(requisition.id);
    expect(differs.update?.content.courses.map((line) => [line.crn, line.hours])).toEqual([
      ["24001", "50"],
      ["24002", "21"],
    ]);
    // The rewrite keeps everything else as filed.
    expect(differs.update?.content.contractTo).toBe("2027-05-31");
  });

  it("offers only the rewrite when the planning gives fewer hours", () => {
    const requisition = filed("pt-jane", [{ crn: "24001", hours: "50" }, { crn: "24009", hours: "20" }]);
    const differs = draft([section({ crn: "24001" })], [requisition]).teachers[0].rows.find((row) => row.kind === "differs");
    if (differs?.kind !== "differs") throw new Error("expected a difference");
    expect(differs.more).toBe(0);
    expect(differs.fewer).toBe(20);
    expect(differs.extra).toBeNull();
    expect(differs.update).not.toBeNull();
  });

  it("does not offer a rewrite when two requisitions share the semester", () => {
    const first = filed("pt-jane", [{ crn: "24001", hours: "40" }]);
    const second = filed("pt-jane", [{ crn: "24001", hours: "5" }], { label: "Semester 2 - Extra hours" });
    const rows = draft([section({ crn: "24001", hours: 50 })], [first, second]).teachers[0].rows;
    expect(rows.filter((row) => row.kind === "filed")).toHaveLength(2);
    const differs = rows.find((row) => row.kind === "differs");
    if (differs?.kind !== "differs") throw new Error("expected a difference");
    expect(differs.more).toBe(5);
    expect(differs.update).toBeNull();
    expect(differs.extra?.content.courses.map((line) => line.hours)).toEqual(["5"]);
  });

  it("still lists a teacher the planning no longer gives anything", () => {
    const requisition = filed("pt-jane", [{ crn: "24001", hours: "50" }]);
    const rows = draft([], [requisition]).teachers[0].rows;
    expect(rows.map((row) => row.kind)).toEqual(["filed", "differs"]);
  });

  it("says, for Approvals, what changed in Groups & CRNs since a teacher's requisitions were filed (16 Dec 2026)", () => {
    // One filed: line by line. Its group cancelled: the line goes.
    const one = draft([section({ crn: "24001" })], [filed("pt-jane", [{ crn: "24001", hours: "50" }, { crn: "24009", hours: "20" }])]);
    const said = planningChanges(one).get("pt-jane") ?? [];
    expect(said.filter((words) => /^removes .*\(24009\), 20h$/.test(words))).toHaveLength(1);
    expect(said.some((words) => words.startsWith("adds"))).toBe(false);
    // Two filed: no line to set against another, so the hours.
    const two = draft([section({ crn: "24001", hours: 50 })], [filed("pt-jane", [{ crn: "24001", hours: "40" }]), filed("pt-jane", [{ crn: "24001", hours: "5" }], { label: "Semester 2 - Extra hours" })]);
    expect(planningChanges(two).get("pt-jane")).toEqual(["The planning gives 5h more than filed"]);
    // Nothing changed: nothing said.
    expect(planningChanges(draft([section({ crn: "24001" })], [filed("pt-jane", [{ crn: "24001", hours: "50" }])])).size).toBe(0);
  });
});

describe("coverage", () => {
  it("matches a line without a CRN by its course code, spending hours once", () => {
    const result = coverage(
      [section({ crn: "24001", hours: 50 }), section({ crn: "24002", hours: 50 })],
      [filed("pt-jane", [{ courseCode: "MATH-001", hours: "50 TD" }])],
    );
    expect(result.more).toBe(50);
    expect(result.uncovered.map((entry) => entry.section.crn)).toEqual(["24002"]);
    expect(result.fewer).toBe(0);
  });

  it("counts a filed CRN the planning no longer has against the course", () => {
    const result = coverage([section({ crn: "24005", hours: 50 })], [filed("pt-jane", [{ crn: "24001", hours: "50" }])]);
    expect(result.more).toBe(0);
    expect(result.fewer).toBe(0);
  });
});

describe("what Update filed changes, line by line (16 Dec 2026)", () => {
  const row = (over: Partial<CourseRow>): CourseRow => ({
    id: over.crn ?? "x",
    crn: "",
    courseCode: "PHYS-213",
    subjectCode: "PHYS",
    courseNumber: "213",
    level: "L2",
    title: "Electromagnetism G.Physics-TD",
    hours: "15",
    classType: "TD",
    ...over,
  });

  it("keeps, changes, adds and removes lines, matched by CRN, and says what changes", () => {
    const before = [row({ crn: "24121", classType: "CM", title: "Electromagnetism G.Physics-CM" }), row({ crn: "24122" }), row({ crn: "21151", courseCode: "PHYS-307", hours: "30" })];
    const after = [row({ crn: "24121", classType: "CM", title: "Electromagnetism G.Physics-CM" }), row({ crn: "24122", hours: "20" }), row({ crn: "24125", courseCode: "PHYS-310", hours: "30" })];
    const changes = lineChanges(before, after);
    expect(changes.map((change) => change.kind)).toEqual(["same", "changed", "added", "removed"]);
    expect(changes[1]).toMatchObject({ kind: "changed", fields: ["hours"] });
    expect(changeWords(changes)).toEqual(["PHYS-213 TD (24122): 15h → 20h", "adds PHYS-310 TD (24125), 30h", "removes PHYS-307 TD (21151), 30h"]);
  });

  it("finds a line written by hand without a CRN by its course and type, and says the CRN it gets", () => {
    const changes = lineChanges([row({ crn: "", level: "" })], [row({ crn: "24122" })]);
    expect(changes).toMatchObject([{ kind: "changed", fields: ["crn", "level"] }]);
    expect(changeWords(changes)).toEqual(["PHYS-213 TD (24122): CRN none → 24122, level not set → L2"]);
  });
});
