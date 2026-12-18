import { describe, expect, it } from "vitest";

import { buildCards, parentsOf } from "@/services/courseCards";
import type { ActiveCrn } from "@/services/portalLists";
import { ALL_COHORTS, EMPTY_REQUEST, EMPTY_SECTION, type CohortCatalogue } from "@/services/studentDatabase";
import { REQUEST_COLUMNS, apartNote, asNumber, buildTimetableWorkbook, groupLabelsOf, hoursColumn, parallelNote, requestSheets, sectionName, semesterLabel, sheetPrefix, sheetTitle, shortSemester, splitCourseCode, teacherHours } from "@/services/timetableExport";

const FYS: CohortCatalogue = {
  cohort: { id: "c1", name: "Foundation Year", term: "2026-27" },
  scopes: [
    {
      id: "s-td", code: "TD", name: "Tutorials", note: "", termId: "term-1", kind: "shared", parentScopeId: "", openToAll: false,
      courses: [{ id: "td-math", code: "MATH001", name: "Pre-calculus 1", component: "TD", request: EMPTY_REQUEST }],
      groups: [
        { id: "td-1", label: "1", capacity: 33, note: "", parentGroupId: "", assigned: 33, crns: { "td-math": { ...EMPTY_SECTION, crn: "23223", teacherId: "t-ghantous", hours: "50", sessionsPerWeek: "2 sessions - weeks 2 to 14", duration: "1.5", anticipated: 33, constraints: "Should NOT be in parallel with G.2", comments: "Mutualized with Maths" } } },
        { id: "td-7", label: "7", capacity: 30, note: "", parentGroupId: "", assigned: 0, crns: { "td-math": { ...EMPTY_SECTION, crn: "23899", teacher: "TBD", hours: "50", retired: true } } },
      ],
    },
  ],
};

const termName = (id: string) => (id === "term-1" ? "Physics & Maths — First Year, Semester 1" : id);
const nameOf = (id: string) => ({ "t-ghantous": "Samar Ghantous" })[id] ?? "";
// Semester 1's register, read in the cards' own semester.
const PARENTS = parentsOf(
  [
    { termCode: "262710", crn: "23223", parentCrn: "24226" },
    { termCode: "262710", crn: "23899", parentCrn: "24226" },
  ] as ActiveCrn[],
  { "term-1": "262710" },
);
const ACTIVE = [
  { id: "a1", courseCode: "MATH001", title: "Pre-calculus 1", ue: "UL1MA001", mutualized: "" as const, addedAt: "", addedBy: "", crnCount: 2, portalCrnCount: 2, termCount: 1, lastTerm: "262710", portalParentCrn: "24226" },
];

describe("what the workbook's own cells say", () => {
  it("keeps a leading zero, which is a course number and not a small integer", () => {
    expect(asNumber("100")).toBe(100);
    expect(asNumber("001")).toBe("001");
    expect(asNumber("")).toBe("");
  });

  it("says only the semester in the band under the cohort's name", () => {
    expect(semesterLabel("Physics & Maths — First Year, Semester 1")).toBe("Semester 1");
    expect(semesterLabel("Michaelmas")).toBe("Michaelmas");
  });

  it("names a sheet's column on Teacher Hours the way that sheet is known", () => {
    expect(hoursColumn("BSc-L2-S3")).toBe("BSc L2");
    expect(hoursColumn("FYS-S1")).toBe("FYS");
  });
});

describe("the sheet's name", () => {
  const cohort = { name: "BSc Mathematics & Physics — Licence 2", workbookTab: "BSc-L2", firstSemester: 3 };

  it("is the cohort's own tab and its own numbering", () => {
    // Licence 2's first semester is S3: the workbook numbers across the degree.
    expect(sheetTitle(cohort, "Semester 1")).toBe("BSc-L2-S3");
    expect(sheetTitle(cohort, "Physics & Maths, Semester 2")).toBe("BSc-L2-S4");
  });

  it("falls back to initials and the semester's own number where nobody has said", () => {
    expect(sheetTitle({ name: "Foundation Year" }, "Semester 1")).toBe("FY-S1");
    // A tab without a numbering still numbers from the semester itself.
    expect(sheetTitle({ name: "Foundation Year", workbookTab: "FYS" }, "Semester 1")).toBe("FYS-S1");
  });

  it("is the cohort's name when it is already named like a tab, semester and all", () => {
    expect(sheetTitle({ name: "FYS-S1" }, "Semester 1 2026-27")).toBe("FYS-S1");
    expect(sheetTitle({ name: "L1-S1", firstSemester: 0 }, "unknown semester")).toBe("L1-S1");
    // And the Teacher hours column names the cohort, not the semester the page is already in.
    expect(hoursColumn(sheetTitle({ name: "FYS-S1" }, "Semester 1"))).toBe("FYS");
    expect(hoursColumn(sheetTitle({ name: "L2-S1" }, "Semester 1"))).toBe("L2");
  });
});

describe("the request sheets", () => {
  it("write a silent section out with what its course asked for", () => {
    const asked = { ...EMPTY_REQUEST, hours: "36", weeks: "2-14", anticipated: 30, roomPref: "Amphitheatre", teacherId: "t-ghantous" };
    const cards = buildCards(
      [{ ...FYS, scopes: [{ ...FYS.scopes[0], courses: [{ ...FYS.scopes[0].courses[0], request: asked }] }] }],
      termName,
      ACTIVE,
      PARENTS,
    );

    const [sheet] = requestSheets(cards, "term-1", termName("term-1"), () => "Foundation Year for Sciences", nameOf);

    // G.1 says its own hours and keeps them, and still takes the room its course asked for.
    expect(sheet.rows[0]).toMatchObject({ hours: "50", anticipated: 33, roomPref: "Amphitheatre" });
    // G.7 says almost nothing, so the course answers for it.
    expect(sheet.rows[1]).toMatchObject({ hours: "50", anticipated: 30, roomPref: "Amphitheatre", weeks: "2-14" });
    // G.7's row already carries a name from the workbook, unconfirmed as it is, so the
    // course does not speak over it.
    expect(sheet.rows[1].teacher).toBe("TBD");
  });

  it("expect each class's seats, not a number typed beside them, and a shared CRN's once", () => {
    const shared = { ...EMPTY_SECTION, crn: "22135", hours: "30", anticipated: 999 };
    const cards = buildCards(
      [
        {
          ...FYS,
          scopes: [
            {
              ...FYS.scopes[0],
              groups: [
                // One lecture under two groups: the timetabler books one room for 120.
                { id: "cm-maths", label: "1 Mathematics", capacity: 100, note: "", parentGroupId: "", assigned: 91, crns: { "td-math": shared } },
                { id: "cm-phys", label: "1 Physics", capacity: 20, note: "", parentGroupId: "", assigned: 18, crns: { "td-math": { ...shared, anticipated: 0 } } },
                { id: "td-3", label: "3", capacity: 40, note: "", parentGroupId: "", assigned: 36, crns: { "td-math": { ...EMPTY_SECTION, crn: "23300", anticipated: 30 } } },
              ],
            },
          ],
        },
      ],
      termName,
      ACTIVE,
      PARENTS,
    );

    const [sheet] = requestSheets(cards, "term-1", termName("term-1"), () => "Foundation Year for Sciences", nameOf);

    expect(sheet.rows.map((row) => [row.crn, row.anticipated])).toEqual([
      ["22135", 120],
      ["22135", ""],
      ["23300", 40],
    ]);
  });

  it("send a shared lecture once even when the first sub-row has a class of its own", () => {
    const cards = buildCards(
      [
        {
          ...FYS,
          scopes: [
            {
              ...FYS.scopes[0],
              groups: [
                {
                  id: "cm-1", label: "1", capacity: 0, note: "", parentGroupId: "", assigned: 0,
                  majors: [
                    { id: "m-maths", program: "MATH - Mathematics", seats: 90, assigned: 80 },
                    { id: "m-phys", program: "PHYS - Physics", seats: 20, assigned: 18 },
                    { id: "m-chem", program: "CHEM - Chemistry", seats: 10, assigned: 9 },
                  ],
                  crns: { "td-math": { ...EMPTY_SECTION, crn: "22100", hours: "30" } },
                  byMajor: { "m-maths": { "td-math": { ...EMPTY_SECTION, crn: "22101", hours: "30", majorId: "m-maths" } } },
                },
              ],
            },
          ],
        },
      ],
      termName,
      ACTIVE,
      PARENTS,
    );

    const [sheet] = requestSheets(cards, "term-1", termName("term-1"), () => "Foundation Year for Sciences", nameOf);

    // Mathematics' own class, then the one the physicists and chemists share — once, for 30.
    expect(sheet.rows.map((row) => [row.crn, row.anticipated])).toEqual([
      ["22101", 90],
      ["22100", 30],
    ]);
  });

  it("write one row per section in the workbook's columns, with the retired ones marked", () => {
    const cards = buildCards([FYS], termName, ACTIVE, PARENTS);

    const [sheet] = requestSheets(cards, "term-1", termName("term-1"), () => "Foundation Year for Sciences", nameOf);

    expect(sheet.title).toBe("FY-S1");
    expect(sheet.rows).toHaveLength(2);
    expect(sheet.rows[0]).toMatchObject({
      courseName: "Pre-calculus 1 G.1-TD", crn: "23223", subject: "MATH", courseNumber: "001",
      hours: "50", type: "TD", teacher: "Samar Ghantous", weeks: "2 sessions - weeks 2 to 14", duration: "1.5", anticipated: 33,
      constraints: "Should NOT be in parallel with G.2", comments: "Mutualized with Maths",
    });
    expect(sheet.rows[1]).toMatchObject({ courseName: "Pre-calculus 1 G.7-TD", teacher: "TBD", comments: "Retired group" });
  });

  it("names a section and splits a course code the way the workbook does", () => {
    expect(splitCourseCode("MATH-001")).toEqual({ subject: "MATH", number: "001" });
    expect(splitCourseCode("CPSC100")).toEqual({ subject: "CPSC", number: "100" });
    expect(shortSemester("Physics & Maths — First Year, Semester 2")).toBe("S2");
    expect(sheetPrefix("Foundation Year")).toBe("FY");
    expect(sheetPrefix("BSc L1")).toBe("B-L1");
    expect(sheetPrefix("L2")).toBe("L2");
    const [card] = buildCards([FYS], termName, ACTIVE, PARENTS);
    expect(sectionName(card, card.sets[0].rows[0])).toBe("Pre-calculus 1 G.1-TD");
  });

  it("totals hours per teacher, leaving TBD out", () => {
    const sheets = requestSheets(buildCards([FYS], termName), "term-1", "Semester 1", () => "", nameOf);

    expect(teacherHours(sheets)).toEqual([{ teacher: "Samar Ghantous", bySheet: [50], byType: { TD: 50 }, total: 50 }]);
  });

  it("is the workbook: a sheet per cohort with the header on row 4, the CRN table, teacher hours, the list", async () => {
    const sheets = requestSheets(buildCards([FYS], termName, ACTIVE, PARENTS), "term-1", "Semester 1", () => "FYS", nameOf);
    const buffer = await buildTimetableWorkbook(sheets);
    const ExcelJS = await import("exceljs");
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(buffer);

    expect(book.worksheets.map((sheet) => sheet.name)).toEqual(["FY-S1", "CRN-Table", "Teacher Hours", "Professor List"]);
    const sheet = book.getWorksheet("FY-S1")!;
    expect(sheet.getRow(4).values).toEqual([undefined, ...REQUEST_COLUMNS]);
    expect(sheet.getRow(5).values).toEqual([undefined, "Pre-calculus 1 G.1-TD", "FYS", "UL1MA001", 23223, 24226, "MATH", "001", 50, "TD", undefined, "Samar Ghantous", undefined, undefined, "Should NOT be in parallel with G.2", "2 sessions - weeks 2 to 14", 1.5, 33, "Mutualized with Maths"]);
    expect(book.getWorksheet("CRN-Table")!.getRow(4).values).toEqual([undefined, 23223, "Pre-calculus 1 G.1-TD", "Samar Ghantous"]);
    expect(book.getWorksheet("Teacher Hours")!.getRow(4).values).toEqual([undefined, "Samar Ghantous", 50, 0, 50, 0, 50]);
  });
});

describe("groups that must run in parallel", () => {
  it("travel to the timetabler as a constraint naming the other groups, and say nothing otherwise", () => {
    const labelOf = (id: string) => ({ "g-td2": "TD 2", "g-phil1": "PHIL-TD 1" })[id] ?? "";
    expect(parallelNote({ parallelWith: ["g-td2", "g-phil1", "gone"] }, labelOf)).toBe("In parallel with TD 2, PHIL-TD 1");
    expect(parallelNote({ parallelWith: [] }, labelOf)).toBe("");
    expect(parallelNote({}, labelOf)).toBe("");
  });

  it("and groups kept apart travel the same way (18 Dec 2026)", () => {
    const labelOf = (id: string) => ({ "g-td3": "TD 3" })[id] ?? "";
    expect(apartNote({ notWith: ["g-td3"] }, labelOf)).toBe("Not at the same time as TD 3");
    expect(apartNote({}, labelOf)).toBe("");
  });

  it("names a group by its set and label, over every card", () => {
    const cards = [
      { sets: [{ scope: { code: "TD" }, rows: [{ group: { id: "g1", label: "1" } }, { group: { id: "g2", label: "2" } }] }] },
      { sets: [{ scope: { code: "PHIL-TD" }, rows: [{ group: { id: "g3", label: "1" } }] }] },
    ] as never;
    const labelOf = groupLabelsOf(cards);
    expect([labelOf("g2"), labelOf("g3"), labelOf("nope")]).toEqual(["TD 2", "PHIL-TD 1", ""]);
  });
});

describe("All cohorts' sheet", () => {
  it("comes after the years', is called ALL, and is every degree's", () => {
    const languages: CohortCatalogue = {
      cohort: { id: ALL_COHORTS, name: "All cohorts", term: "" },
      scopes: [
        {
          id: "s-lang", code: "LANG", name: "Languages", note: "", termId: "term-1", kind: "shared", parentScopeId: "", openToAll: true,
          courses: [{ id: "fr", code: "SCEN-101", name: "Languages", component: "TD", request: EMPTY_REQUEST }],
          groups: [{ id: "a1", label: "A1-G1", capacity: 30, note: "", parentGroupId: "", assigned: 20, crns: { fr: { ...EMPTY_SECTION, crn: "23302" } } }],
        },
      ],
    };
    const cards = buildCards([languages, FYS], termName);

    const sheets = requestSheets(cards, "term-1", "Semester 1", () => "Foundation Year for Sciences", nameOf);

    expect(sheets.map((sheet) => sheet.title)).toEqual(["FY-S1", "ALL-S1"]);
    expect(sheets[1].rows[0].degree).toBe("All cohorts");
  });
});
