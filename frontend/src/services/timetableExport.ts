/**
 * The timetabler's workbook, written from the cards.
 *
 * `Time-Tables-26-27.xlsx` is the department's request to the timetabler: a sheet per
 * cohort and semester with one row per section, a CRN table, and teacher hours. It was
 * kept by hand; the cards hold everything it says, so it is written from them — the same
 * columns in the same order, the heading rows the scripts of the group-assignment cycle
 * read it by, and the retired sections marked the way they always were.
 */

import type { Card, SectionRow } from "@/services/courseCards";
import { filled } from "@/services/courseRequest";
import { anticipatedOf, rowsPerPart } from "@/services/courseCards";
import { hoursColumn, teacherLoads } from "@/services/teacherLoad";

export { hoursColumn } from "@/services/teacherLoad";
import { SPREADSHEET_TYPE, columnLetter } from "@/services/workbookExport";
import { ALL_COHORTS } from "@/services/studentDatabase";
import type { ConstraintLine, CourseWords, TeacherWords } from "@/services/timetableConstraints";

/**
 * What the timetabler is told beyond the cards (27 Nov 2026): a teacher's answer to the
 * Timetable preferences request, by their Active teacher id, and a class's share of its
 * course lead's plan, by its course code, type and CRN. Either may be missing.
 */
export type Told = {
  teacher?: (teacherId: string) => TeacherWords | null;
  course?: (courseCode: string, type: string, crn: string) => CourseWords | null;
};

export const REQUEST_COLUMNS = [
  "Course Name",
  "Degree",
  "UE",
  "CRN",
  "Parent CRN",
  "Subject",
  "Course Number",
  "Total Teaching Hours",
  "Teaching Type",
  "Room Preference",
  "Teacher",
  "Time Preference",
  "Day Preference",
  "Constraints",
  "Weeks & Sessions per Week",
  "Duration (hr/session)",
  "Anticipated Students",
  "Comments",
] as const;

export type RequestRow = {
  courseName: string;
  degree: string;
  ue: string;
  crn: string;
  parentCrn: string;
  subject: string;
  courseNumber: string;
  hours: string;
  type: string;
  roomPref: string;
  teacher: string;
  /** The Active teacher this row was resolved from, when there is one. Not a column. */
  teacherId: string;
  timePref: string;
  dayPref: string;
  constraints: string;
  weeks: string;
  duration: string;
  anticipated: number | "";
  comments: string;
  /** A group that was retired, kept on the sheet with a comment saying so. Not a column. */
  retired: boolean;
  /** The course it is a class of, its title and the group's label, for the timetabling brief. Not columns. */
  courseCode?: string;
  courseTitle?: string;
  group?: string;
  /** Whether the course is taught to both degrees at once, as Active courses says. Not a column. */
  mutualized?: "yes" | "no" | "";
};

export type RequestSheet = {
  /** The tab: FYS-S1, BSc-L1-S1 — within Excel's 31 characters. */
  title: string;
  heading: string;
  semester: string;
  rows: RequestRow[];
};

/** "MATH-001" or "MATH001" → subject MATH, number 001. */
export function splitCourseCode(code: string): { subject: string; number: string } {
  const match = code.trim().match(/^([A-Za-z]+)[-\s]?(\w*)$/);
  return match ? { subject: match[1].toUpperCase(), number: match[2] } : { subject: code, number: "" };
}

/** "Pre-calculus 1 G.2-TD": the workbook's way of naming a section. */
export function sectionName(card: Card, row: SectionRow): string {
  const type = row.course.component || row.scope.code;
  return `${card.name || card.code} G.${row.group.label}-${type}`;
}

/**
 * The sheets of one semester: a sheet per cohort that has sections in it, rows in the
 * order the cards show them. A section with no CRN and not retired is still a row —
 * the timetabler is the one who needs to know it is coming.
 */
export function requestSheets(
  cards: Card[],
  termId: string,
  termName: string,
  cohortDegree: (cohortId: string) => string,
  teacherName: (teacherId: string) => string,
  /** The cohort record, for the name of its sheet and the heading above it. */
  cohortNamed: (cohortId: string) => { name: string; workbookTab?: string; firstSemester?: number } = () => ({ name: "" }),
  heard: Told = {},
): RequestSheet[] {
  // Every group of the semester by id, for the "in parallel with" note on a row.
  const labelOfGroup = groupLabelsOf(cards);
  const byCohort = new Map<string, { name: string; rows: RequestRow[] }>();
  for (const card of cards) {
    if (card.termId !== termId) continue;
    const held = byCohort.get(card.cohortId) ?? { name: card.cohortName, rows: [] };
    const code = splitCourseCode(card.code);
    /*
     * One class however many groups hold its CRN. L1's CM lectures are one CRN under both
     * "1 Mathematics" and "1 Physics", and the timetabler books one room for all of them:
     * the class's seats are every holder's added up, said on the first line of that CRN
     * and left blank on the others, so nobody is counted twice.
     */
    const classOf = new Map<string, number>();
    for (const set of card.sets) {
      for (const row of set.rows.flatMap((entry) => rowsPerPart(entry))) {
        const crn = row.section?.crn.trim();
        if (!crn || row.section?.retired || (row.sharedCell && !row.firstSubRow)) continue;
        classOf.set(crn, (classOf.get(crn) ?? 0) + anticipatedOf(row));
      }
    }
    const told = new Set<string>();
    for (const set of card.sets) {
      /*
       * One line per PART of each section. A course handed from one professor to another
       * at mid-semester is two stretches of teaching under a CRN each, and the timetabler
       * is being sent a request per CRN — so the sheet carries both, and the hours on each
       * belong to the person named on it.
       */
      for (const row of set.rows.flatMap((entry) => rowsPerPart(entry))) {
        // A shared cell is one class however many sub-rows show it: one line, on the first.
        if (row.sharedCell && !row.firstSubRow) continue;
        // What this group says, and what its course said for every group that says nothing.
        const section = row.section ? filled(row.section, set.course.request) : null;
        if (!section) continue;
        const crn = section.crn.trim();
        const type = row.course.component || row.scope.code;
        /*
         * What the teacher answered and what the lead laid out, after what was typed here
         * (27 Nov 2026). The lead's weeks take the place of the typed ones; everything else
         * is added to what the row already said.
         */
        const answer = section.teacherId ? (heard.teacher?.(section.teacherId) ?? null) : null;
        const plan = heard.course?.(card.code, type, crn) ?? null;
        const joined = (...said: string[]) => said.map((each) => each.trim()).filter(Boolean).join("\n");
        const comments = [section.comments, section.retired ? "Retired group" : "", answer?.note ? `Teacher's note: ${answer.note}` : ""]
          .filter(Boolean)
          .join("; ");
        const anticipated = !crn ? anticipatedOf(row) : told.has(crn) ? 0 : (classOf.get(crn) ?? anticipatedOf(row));
        if (crn) told.add(crn);
        held.rows.push({
          courseName: sectionName(card, row),
          // All cohorts' classes — the languages — are every degree's.
          degree: card.cohortId === ALL_COHORTS ? "All cohorts" : cohortDegree(card.cohortId),
          ue: card.ue,
          crn: section.crn,
          // The register's answer for this very CRN: a course may hang from more than one.
          parentCrn: row.parentCrn,
          subject: code.subject,
          courseNumber: code.number,
          hours: section.hours,
          type,
          roomPref: joined(section.roomPref, answer?.needs ? `Teacher's needs: ${answer.needs}` : ""),
          teacher: section.teacherId ? teacherName(section.teacherId) || section.teacher : section.teacher,
          teacherId: section.teacherId,
          timePref: joined(section.timePref, answer?.time ?? ""),
          dayPref: joined(section.dayPref, answer?.day ?? ""),
          constraints: [section.constraints, parallelNote(row.group, labelOfGroup), apartNote(row.group, labelOfGroup), plan?.order ?? ""]
            .filter(Boolean)
            .join("; "),
          weeks: plan?.weeks || section.sessionsPerWeek || section.weeks,
          duration: section.duration,
          // The class's seats, not a number typed beside them — see anticipatedOf.
          anticipated: anticipated || "",
          retired: section.retired,
          comments,
          courseCode: card.code,
          courseTitle: card.name,
          group: row.group.label,
          mutualized: card.active?.mutualized ?? "",
        });
      }
    }
    byCohort.set(card.cohortId, held);
  }
  // All cohorts' sheet after the years', and called ALL: it is no year's.
  const ordered = [...byCohort.entries()].sort(
    ([left], [right]) => Number(left === ALL_COHORTS) - Number(right === ALL_COHORTS),
  );
  return ordered.map(([cohortId, held]) => {
    const cohort = cohortId === ALL_COHORTS ? { name: held.name, workbookTab: "ALL" } : cohortNamed(cohortId);
    return {
      title: sheetTitle({ ...cohort, name: cohort.name || held.name }, termName),
      heading: held.name,
      semester: termName,
      rows: held.rows,
    };
  });
}

/**
 * The sheet's name in the workbook: "BSc-L2-S3".
 *
 * Both halves are the cohort's own answer, because neither is derivable. "Foundation Year
 * for Science" initialises to FYFS, not FYS; the MSc's tab carries an acronym of its
 * programme that appears nowhere in its name; and Licence 2's first semester is called S3
 * because the workbook numbers across the degree rather than within the year. A cohort
 * that has not been asked falls back to its initials and the semester's own number, which
 * is what this did before anybody could answer.
 */
export function sheetTitle(
  cohort: { name: string; workbookTab?: string; firstSemester?: number },
  termName: string,
): string {
  // A cohort already named the way a tab is — "L1-S1", "FYS-S1" — is its own tab. Taken
  // for initials it lost letters ("FYS" became "F"), and numbered again it said its
  // semester twice, or "US" for a semester this page could not name.
  const named = cohort.name.trim();
  if (!cohort.workbookTab?.trim() && /^[A-Za-z0-9]+(?:-[A-Za-z0-9]+)*-S\d+$/i.test(named)) return named.slice(0, 31);
  const prefix = cohort.workbookTab?.trim() || sheetPrefix(cohort.name);
  const within = Number(termName.match(/semester\s*(\d+)/i)?.[1] ?? 0);
  const first = cohort.firstSemester ?? 0;
  const numbered = first > 0 && within > 0 ? `S${first + within - 1}` : shortSemester(termName);
  return `${prefix}-${numbered}`.slice(0, 31);
}

/** "Foundation Year" → "FY", "BSc L1" → "BSC-L1": a tab name the way the workbook has them. */
export function sheetPrefix(cohortName: string): string {
  const words = cohortName.split(/[^A-Za-z0-9]+/).filter(Boolean);
  const initials = words.filter((word) => !/^[A-Za-z]\d+$/.test(word)).map((word) => word[0].toUpperCase()).join("");
  const years = words.filter((word) => /^[A-Za-z]\d+$/.test(word)).map((word) => word.toUpperCase());
  return [initials, ...years].filter(Boolean).join("-") || "SHEET";
}

/** "Physics & Maths — First Year, Semester 1" → "S1"; anything else, its initials. */
export function shortSemester(termName: string): string {
  const match = termName.match(/semester\s*(\d+)/i);
  if (match) return `S${match[1]}`;
  return termName
    .split(/\s+/)
    .map((word) => word[0] ?? "")
    .join("")
    .toUpperCase()
    .slice(0, 6);
}

/**
 * Hours per teacher per sheet and per type, the way the workbook's Teacher Hours sheet has
 * them — the same count the Teacher hours page reads, so the sheet and the screen cannot
 * come apart. What the sheet leaves out is the hours nobody is teaching yet, which the
 * page shows because they are the point of looking.
 */
export function teacherHours(sheets: RequestSheet[]): { teacher: string; bySheet: number[]; byType: Record<string, number>; total: number }[] {
  return teacherLoads(sheets)
    .filter((load) => load.teacherId || load.teacher)
    .map(({ teacher, bySheet, byType, total }) => ({ teacher, bySheet, byType, total }));
}

/*
 * The workbook's own livery, taken from `Time-Tables-26-27.xlsx` itself.
 *
 * A file the timetabler already knows how to read is worth more than a tidier one. These
 * are the colours, fonts, heights and rules that file uses — the navy title band, the
 * lighter band under it that the column headings repeat, Arial 10 throughout, and a thin
 * grey rule around every cell — so what this writes can be opened beside last year's and
 * not look like a different document.
 */
export const TITLE_FILL = "FF1F3864";
export const BAND_FILL = "FF305496";
/** The Teacher Hours sheet's own title and heading blues, a shade off the others. Theirs, not a slip of ours. */
const HOURS_FILL = "FF1F4E78";
const HOURS_HEADER_FILL = "FF4472C4";
export const GRID = "FFC4CAD3";
export const WHITE = "FFFFFFFF";
export const BODY_FONT = { name: "Arial", size: 10 };

/** How each column of a request sheet is set, in the order of REQUEST_COLUMNS. */
const COLUMN_STYLE: { width?: number; align: "left" | "center"; wrap?: boolean }[] = [
  { width: 49.1, align: "left", wrap: true }, // Course Name
  { width: 20.3, align: "left", wrap: true }, // Degree
  { width: 10.9, align: "left" }, // UE
  { width: 9, align: "center" }, // CRN
  { align: "center" }, // Parent CRN
  { align: "center" }, // Subject
  { width: 11, align: "center" }, // Course Number
  { width: 20, align: "center" }, // Total Teaching Hours
  { width: 15, align: "center" }, // Teaching Type
  { width: 20, align: "left", wrap: true }, // Room Preference
  { width: 22, align: "left" }, // Teacher
  { width: 28, align: "left", wrap: true }, // Time Preference
  { width: 24, align: "left", wrap: true }, // Day Preference
  { align: "left", wrap: true }, // Constraints
  { width: 26, align: "left", wrap: true }, // Weeks & Sessions per Week
  { width: 14, align: "center" }, // Duration (hr/session)
  { width: 12, align: "center" }, // Anticipated Students
  { width: 51.4, align: "left" }, // Comments
];

/** "Physics & Maths — First Year, Semester 1" → "Semester 1", which is all the sheet says. */
export function semesterLabel(termName: string): string {
  const match = termName.match(/semester\s*\d+/i);
  if (!match) return termName;
  return match[0].charAt(0).toUpperCase() + match[0].slice(1).toLowerCase();
}

/**
 * A CRN or a course number as the workbook holds it: a number where it is one.
 *
 * "001" is not 1 — the leading zeros are the course number — so only a string that comes
 * back unchanged from being a number is written as one.
 */
export function asNumber(value: string | number): string | number {
  const text = String(value);
  return text && String(Number(text)) === text ? Number(text) : text;
}

/** The thin grey rule the request sheets draw around every cell. */
export function ruled(argb = GRID) {
  return (["top", "left", "bottom", "right"] as const).reduce(
    (edges, side) => ({ ...edges, [side]: { style: "thin" as const, color: { argb } } }),
    {},
  );
}

type Cell = {
  value: unknown;
  font?: unknown;
  fill?: unknown;
  alignment?: unknown;
  border?: unknown;
};

function band(cell: Cell, text: string, { fill, size }: { fill: string; size: number }): void {
  cell.value = text;
  cell.font = { ...BODY_FONT, size, bold: true, color: { argb: WHITE } };
  cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: fill } };
  cell.alignment = { vertical: "middle" };
}

/** A teacher of the file and their answer, for the Teacher constraints sheet. */
export type TeacherConstraints = { teacher: string; answer: string; lines: ConstraintLine[] };

/** The sheets beyond the cards' (27 Nov 2026), each left out when it has nothing to say. */
export type WorkbookExtras = {
  /** Every teacher named on the file's rows, with their answer or "No answer yet". */
  teachers?: TeacherConstraints[];
  /** The semester's teaching weeks with their Mondays, so "week 8" on a row has a date. */
  weeks?: { week: string; monday: string; note: string }[];
  /** "Semester 2 2026-27", for the sheets' bands. */
  semester?: string;
};

/**
 * The teachers the file names, by their Active teacher id, each with what they answered: the
 * Teacher constraints sheet's rows, alphabetical. A teacher with no answer is listed as such,
 * so the timetabler knows the silence is not a "no constraints".
 */
export function constraintTeachers(sheets: RequestSheet[], heard: Told): TeacherConstraints[] {
  const named = new Map<string, string>();
  for (const row of sheets.flatMap((sheet) => sheet.rows)) {
    if (row.teacherId && !row.retired && !named.has(row.teacherId)) named.set(row.teacherId, row.teacher);
  }
  return [...named.entries()]
    .map(([teacherId, teacher]) => {
      const words = heard.teacher?.(teacherId) ?? null;
      return words
        ? { teacher, answer: words.answer, lines: words.lines }
        : { teacher, answer: "No answer yet", lines: [] };
    })
    .sort((left, right) => left.teacher.localeCompare(right.teacher));
}

export async function buildTimetableWorkbook(sheets: RequestSheet[], academicYear = "", extras: WorkbookExtras = {}): Promise<ArrayBuffer> {
  const ExcelJS = await import("exceljs");
  const book = new ExcelJS.Workbook();
  book.created = new Date();
  const last = columnLetter(REQUEST_COLUMNS.length);

  const heading = (cell: Cell, text: string) => {
    cell.value = text;
    cell.font = { ...BODY_FONT, bold: true, color: { argb: WHITE } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: BAND_FILL } };
    cell.alignment = { wrapText: true, vertical: "middle", horizontal: "center" };
  };

  for (const sheet of sheets) {
    const ws = book.addWorksheet(sheet.title, { views: [{ state: "frozen", ySplit: 4, showGridLines: false }] });

    // The two bands the file opens with: the cohort, then the semester it is for.
    ws.mergeCells(`A1:${last}1`);
    band(ws.getCell(1, 1), sheet.heading, { fill: TITLE_FILL, size: 16 });
    ws.mergeCells(`A2:${last}2`);
    band(ws.getCell(2, 1), semesterLabel(sheet.semester), { fill: BAND_FILL, size: 12 });
    ws.getRow(1).height = 25.5;
    ws.getRow(2).height = 19.5;
    // Row 3 is a rule of white space, not an empty row somebody forgot to delete.
    ws.getRow(3).height = 6;

    REQUEST_COLUMNS.forEach((column, index) => heading(ws.getCell(4, index + 1), column));
    ws.getRow(4).height = 33.75;

    sheet.rows.forEach((row, at) => {
      const values = [
        row.courseName, row.degree, row.ue, row.crn ? asNumber(row.crn) : "", row.parentCrn ? asNumber(row.parentCrn) : "",
        row.subject, row.courseNumber ? asNumber(row.courseNumber) : "", asNumber(row.hours), row.type, row.roomPref,
        row.teacher, row.timePref, row.dayPref, row.constraints, row.weeks, asNumber(row.duration), row.anticipated,
        row.comments,
      ];
      values.forEach((value, index) => {
        const cell = ws.getCell(5 + at, index + 1);
        const style = COLUMN_STYLE[index];
        cell.value = value === "" ? null : value;
        cell.font = { ...BODY_FONT };
        cell.alignment = { horizontal: style.align, vertical: "middle", wrapText: style.wrap ?? false };
        cell.border = ruled();
      });
    });

    COLUMN_STYLE.forEach((style, index) => {
      if (style.width) ws.getColumn(index + 1).width = style.width;
    });
    ws.autoFilter = { from: { row: 4, column: 1 }, to: { row: 4 + sheet.rows.length, column: REQUEST_COLUMNS.length } };
  }

  const table = book.addWorksheet("CRN-Table", { views: [{ showGridLines: false }] });
  table.mergeCells("A1:C1");
  band(table.getCell(1, 1), "Master Course List — All Programs", { fill: TITLE_FILL, size: 16 });
  table.getRow(1).height = 25.5;
  table.mergeCells("A2:C2");
  table.getCell(2, 1).value = "Every section of this semester, by CRN, as the request sheets have them. Written out as values rather than the lookups the hand-kept file used, so it opens the same anywhere.";
  table.getCell(2, 1).font = { ...BODY_FONT, size: 8, italic: true, color: { argb: "FF666666" } };
  table.getCell(2, 1).alignment = { wrapText: true, vertical: "middle" };
  table.getRow(2).height = 33.95;
  ["CRN", "Course Name", "Teacher"].forEach((column, index) => heading(table.getCell(3, index + 1), column));
  table.getRow(3).height = 33.75;
  const all = sheets.flatMap((sheet) => sheet.rows).filter((row) => row.crn).sort((left, right) => left.crn.localeCompare(right.crn, undefined, { numeric: true }));
  all.forEach((row, at) => {
    [asNumber(row.crn), row.courseName, row.teacher].forEach((value, index) => {
      const cell = table.getCell(4 + at, index + 1);
      cell.value = value;
      cell.font = { ...BODY_FONT };
      cell.alignment = { horizontal: "center", vertical: "middle" };
      cell.border = ruled();
    });
  });
  [12, 55, 26].forEach((width, index) => {
    table.getColumn(index + 1).width = width;
  });

  /*
   * The last two sheets are set in Calibri, not Arial, and their headings are a lighter
   * blue. That is how the file is — they were made at a different time from the request
   * sheets — and a coordinator opening ours beside theirs should not find the difference.
   */
  const hours = book.addWorksheet("Teacher Hours");
  const columns = ["Teacher", ...sheets.map((sheet) => hoursColumn(sheet.title)), "CM", "TD", "TP", "Total"];
  hours.mergeCells(1, 1, 1, Math.max(columns.length, 2));
  const title = hours.getCell(1, 1);
  title.value = academicYear ? `Teacher Hours — ${academicYear}` : "Teacher Hours";
  title.font = { name: "Calibri", size: 14, bold: true, color: { argb: WHITE } };
  title.fill = { type: "pattern", pattern: "solid", fgColor: { argb: HOURS_FILL } };
  title.alignment = { vertical: "middle" };
  hours.getRow(1).height = 18.95;
  hours.getCell(2, 1).value = "Totals from the timetable sheets. Hours without a classified CM / TD / TP type are counted in the total and in no type column.";
  hours.getCell(2, 1).font = { name: "Calibri", size: 11, italic: true, color: { argb: "FF666666" } };
  columns.forEach((column, index) => {
    const cell = hours.getCell(3, index + 1);
    cell.value = column;
    cell.font = { name: "Calibri", size: 11, bold: true, color: { argb: WHITE } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: HOURS_HEADER_FILL } };
    cell.alignment = { horizontal: "center" };
  });
  const types = ["CM", "TD", "TP"];
  teacherHours(sheets).forEach((entry, at) => {
    const values = [entry.teacher, ...entry.bySheet, ...types.map((type) => entry.byType[type] ?? 0), entry.total];
    values.forEach((value, index) => {
      const cell = hours.getCell(4 + at, index + 1);
      cell.value = value;
      cell.font = { name: "Calibri", size: 11 };
      cell.alignment = { horizontal: index === 0 ? "left" : "center" };
      cell.border = ruled("FF000000");
    });
  });
  hours.getColumn(1).width = 30;
  for (let column = 2; column <= columns.length; column += 1) hours.getColumn(column).width = 13.3;

  const professors = book.addWorksheet("Professor List");
  heading(professors.getCell(1, 1), "Professor");
  professors.getRow(1).height = 15.95;
  teacherHours(sheets).forEach((entry, at) => {
    professors.getCell(2 + at, 1).value = entry.teacher;
    professors.getCell(2 + at, 1).font = { name: "Calibri", size: 11 };
  });
  professors.getColumn(1).width = 30;

  /*
   * The two sheets added on 27 Nov 2026, after the file's own so nothing that reads it by
   * position moves: each teacher's whole answer, and the weeks the rows count in. Set like the
   * request sheets — the navy band, Arial 10, the grey rule.
   */
  const listSheet = (title: string, intro: string, columns: { name: string; width: number; wrap?: boolean }[], rows: string[][]) => {
    const ws = book.addWorksheet(title, { views: [{ state: "frozen", ySplit: 3, showGridLines: false }] });
    const end = columnLetter(columns.length);
    ws.mergeCells(`A1:${end}1`);
    band(ws.getCell(1, 1), extras.semester ? `${title} — ${extras.semester}` : title, { fill: TITLE_FILL, size: 16 });
    ws.getRow(1).height = 25.5;
    ws.mergeCells(`A2:${end}2`);
    ws.getCell(2, 1).value = intro;
    ws.getCell(2, 1).font = { ...BODY_FONT, size: 8, italic: true, color: { argb: "FF666666" } };
    ws.getCell(2, 1).alignment = { wrapText: true, vertical: "middle" };
    ws.getRow(2).height = 33.95;
    columns.forEach((column, index) => heading(ws.getCell(3, index + 1), column.name));
    ws.getRow(3).height = 33.75;
    rows.forEach((values, at) => {
      values.forEach((value, index) => {
        const cell = ws.getCell(4 + at, index + 1);
        cell.value = value === "" ? null : value;
        cell.font = { ...BODY_FONT };
        cell.alignment = { horizontal: "left", vertical: "middle", wrapText: columns[index].wrap ?? false };
        cell.border = ruled();
      });
    });
    columns.forEach((column, index) => {
      ws.getColumn(index + 1).width = column.width;
    });
    ws.autoFilter = { from: { row: 3, column: 1 }, to: { row: 3 + rows.length, column: columns.length } };
  };

  if (extras.teachers?.length) {
    listSheet(
      "Teacher constraints",
      "Each teacher's answer to the Timetable preferences request. Hard constraint: can't teach then. Soft constraint: would rather not, keep it free if possible. The same lines are on each of their classes, under Time Preference and Day Preference.",
      [
        { name: "Teacher", width: 26 },
        { name: "Kind", width: 16 },
        { name: "When", width: 46, wrap: true },
        { name: "Weeks", width: 24 },
        { name: "Answer", width: 30 },
      ],
      extras.teachers.flatMap((entry) =>
        entry.lines.length
          ? entry.lines.map((line) => [entry.teacher, line.kind, line.when, line.weeks, entry.answer])
          : [[entry.teacher, "", "", "", entry.answer]],
      ),
    );
  }

  if (extras.weeks?.length) {
    listSheet(
      "Teaching weeks",
      "The semester's teaching weeks, as the rows count them: \"weeks 2–14\" are these weeks. A week off has no number.",
      [
        { name: "Week", width: 12 },
        { name: "Monday", width: 14 },
        { name: "Note", width: 46, wrap: true },
      ],
      extras.weeks.map((week) => [week.week, week.monday, week.note]),
    );
  }

  return book.xlsx.writeBuffer() as Promise<ArrayBuffer>;
}

export async function downloadTimetableWorkbook(sheets: RequestSheet[], filename: string, academicYear = "", extras: WorkbookExtras = {}): Promise<void> {
  const blob = new Blob([await buildTimetableWorkbook(sheets, academicYear, extras)], { type: SPREADSHEET_TYPE });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

/** `group id -> "TD 1"`, over every set on the cards. */
export function groupLabelsOf(cards: Card[]): (groupId: string) => string {
  const held = new Map<string, string>();
  for (const card of cards) {
    for (const set of card.sets) {
      for (const row of set.rows) held.set(row.group.id, `${set.scope.code} ${row.group.label}`);
    }
  }
  return (groupId: string) => held.get(groupId) ?? "";
}

/** "Not at the same time as TD 3", or nothing: a constraint the timetabler reads (18 Dec 2026). */
export function apartNote(group: { notWith?: string[] }, labelOf: (groupId: string) => string): string {
  const names = (group.notWith ?? []).map(labelOf).filter(Boolean);
  return names.length ? `Not at the same time as ${names.join(", ")}` : "";
}

/** "In parallel with TD 2, PHIL-TD 1", or nothing. The timetabler reads it as a constraint. */
export function parallelNote(group: { parallelWith?: string[] }, labelOf: (groupId: string) => string): string {
  const names = (group.parallelWith ?? []).map(labelOf).filter(Boolean);
  return names.length ? `In parallel with ${names.join(", ")}` : "";
}
