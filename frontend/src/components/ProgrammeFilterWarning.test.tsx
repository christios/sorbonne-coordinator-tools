import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ProgrammeFilterWarning } from "@/components/ProgrammeFilterWarning";
import { COURSE_PROGRAMME, STUDENTS_MAJOR, withProgrammeColumn, type CoursePrograms } from "@/services/coursePrograms";
import type { GridColumn } from "@/services/studentColumns";
import type { FilterModel } from "@/services/tableFilter";

type Row = { code: string; majors: string[] };
const SETUP: CoursePrograms = {
  programmes: [
    { code: "MATH", name: "Mathematics", officialName: "", registrarName: "Mathematics", aliases: [], prefixes: ["MATH", "CPSC"] },
    { code: "PHYS", name: "Physics", officialName: "", registrarName: "Physics", aliases: [], prefixes: ["PHYS"] },
  ],
  courses: {},
};
const COLUMNS: GridColumn<Row>[] = withProgrammeColumn(
  [{ id: "majors", ...STUDENTS_MAJOR, type: "multiOption", accessor: (row) => row.majors, defaultWidth: 120 }],
  SETUP,
  (row) => row.code,
  "majors",
  COURSE_PROGRAMME,
);
// MATH-114 is a Mathematics course both majors sit; SCEN-101 is a language group, open to all.
const ROWS: Row[] = [
  { code: "MATH-114", majors: ["MATH", "PHYS"] },
  { code: "MATH-115", majors: ["MATH"] },
  { code: "PHYS-126", majors: ["MATH", "PHYS"] },
  { code: "SCEN-101", majors: [] },
];
const warn = (filters: FilterModel[]) =>
  render(
    <ProgrammeFilterWarning
      rows={ROWS}
      columns={COLUMNS}
      filters={filters}
      setup={SETUP}
      majorsOf={(row) => row.majors}
      codeOf={(row) => row.code}
      noun={{ one: "class", many: "classes" }}
      noMajor="their group names no major"
    />,
  );

describe("the warning under the students' major and the course programme (user, 9 Dec 2026)", () => {
  it("names the two filters for what they read, each with its line in the menu", () => {
    expect(COLUMNS.map((column) => [column.displayName, column.hint])).toEqual([
      ["Students' major", "Whose students sit in it"],
      ["Course programme", "The programme its course is in, by the course code"],
    ]);
  });

  it("says nothing while neither narrows the page", () => {
    const { container } = warn([{ columnId: "cohort", type: "multiOption", operator: "include", values: ["L1"] }]);
    expect(container.textContent).toBe("");
  });

  it("says what Course programme leaves out: the other programmes' courses its students share", () => {
    warn([{ columnId: "programme", type: "option", operator: "is", values: ["Physics"] }]);
    expect(screen.getByRole("status").textContent).toBe(
      "Course programme reads the course, not who sits it: only courses in Physics are shown. 1 class PHYS students also sit is left out, other programmes' courses they share, such as MATH-114. Filter by Students' major PHYS to see every class they sit.",
    );
  });

  it("says what Students' major shows, and the classes with no major it leaves out", () => {
    warn([{ columnId: "majors", type: "multiOption", operator: "include", values: ["PHYS"] }]);
    expect(screen.getByRole("status").textContent).toBe(
      "Students' major reads who sits the class, not its course: every class PHYS students sit is shown, 1 of them other programmes' courses they share, such as MATH-114. 1 class with no major is left out too, such as SCEN-101: their group names no major.",
    );
  });

  it("leaves the languages out of its counts on the plan, and says they stay", () => {
    render(
      <ProgrammeFilterWarning
        rows={ROWS}
        columns={COLUMNS}
        filters={[{ columnId: "majors", type: "multiOption", operator: "include", values: ["PHYS"] }]}
        setup={SETUP}
        majorsOf={(row) => row.majors}
        codeOf={(row) => row.code}
        noun={{ one: "class", many: "classes" }}
        noMajor="their group names no major"
        alwaysShown={{ test: (row) => row.code === "SCEN-101", words: "The languages stay: they are taught across every cohort and major." }}
      />,
    );
    expect(screen.getByRole("status").textContent).toBe(
      "Students' major reads who sits the class, not its course: every class PHYS students sit is shown, 1 of them other programmes' courses they share, such as MATH-114." +
        "The languages stay: they are taught across every cohort and major.",
    );
  });
});
