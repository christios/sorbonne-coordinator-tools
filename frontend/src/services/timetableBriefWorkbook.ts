/**
 * The timetabling brief as an Excel file (2 Dec 2026), beside the PDF: the same brief, so the two
 * never disagree, laid out as tables the timetabling team can filter and sort.
 *
 * The user took the proposal as it stood: Weeks (the semester at a glance), Dates (each holiday
 * and period for everybody, a rule a column), Classes (a row per class with its sessions week by
 * week), Courses (what is said of a course rather than a class), Teachers (a row per line of an
 * answer, a block a row per day) and Teacher week (a row per teacher, half an hour a column, hard
 * red and soft yellow). As in the PDF, a teacher's reasons are never written.
 *
 * Set like the Timetable workbook: the navy title band, Arial 10, the thin grey rule.
 */

import type { Cell, Workbook, Worksheet } from "exceljs";

import {
  cellParts,
  cellWords,
  offDueWords,
  weeksFromWords,
  type Brief,
  type BriefClass,
  type BriefCourse,
  type BriefDate,
  type BriefStrip,
  type BriefWeek,
} from "@/services/timetableBrief";
import { BAND_FILL, BODY_FONT, GRID, TITLE_FILL, WHITE, asNumber, ruled } from "@/services/timetableExport";
import { DAY_NAMES, DAY_SHORT, clockOf, isoPlus, isoWeekday } from "@/services/teacherWishes";
import { formatDayAndMonth } from "@/services/weekSchedule";
import { SPREADSHEET_TYPE, columnLetter } from "@/services/workbookExport";

// The PDF's colours, as Excel writes them.
const HARD = "FFD9646A";
const HARD_LIGHT = "FFECB2B5";
const SOFT = "FFE9BD3A";
const SOFT_LIGHT = "FFF4DE9D";
const BREAK = "FFE4E7EC";
const HOLIDAY = "FFFDE9C4";
const PERIOD = "FFE3EEDA";
const SESSION = "FFDCE8F5";
const EXAM = "FFF9D2AE";
const EXAM_INK = "FF9A3412";
const MUTED = "FF667085";
const OPERATOR = "FF98A2B3";
const OWN = "FF8A6116";
const HARD_INK = "FFA6292F";
const NAVY = "FF1F3864";

const DATE_FORMAT = "ddd d mmm yyyy";
/** The rows above a table: the title band, a line of how to read it, the headings. */
const HEAD = 3;

type Column = { name: string; width: number; wrap?: boolean; center?: boolean; date?: boolean };
type Value = string | number | Date | null;
type Row = {
  values: Value[];
  /** A rule above the row: medium between two courses or teachers, thick between two cohorts. */
  rule?: "medium" | "thick";
  style?: (cell: Cell, index: number) => void;
};

const solid = (argb: string) => ({ type: "pattern" as const, pattern: "solid" as const, fgColor: { argb } });

/** An ISO day as a date Excel sorts and filters, at midnight UTC as Excel counts days. */
function excelDate(iso: string): Date | null {
  if (!iso) return null;
  const [year, month, day] = iso.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}

/** "Tue 30 Mar – Thu 1 Apr", "Wed 31 Mar". */
function spanWords(from: string, to: string): string {
  const day = (iso: string) => `${DAY_SHORT[isoWeekday(iso)]} ${formatDayAndMonth(iso)}`;
  return !to || to === from ? day(from) : `${day(from)} – ${day(to)}`;
}

/** The week's Monday, a break's included. */
const mondayOf = (week: BriefWeek) => ("number" in week ? week.monday : week.off);

/** The holidays and periods a week touches, from its Monday to its Sunday. */
function datesIn(brief: Brief, monday: string, kind: BriefDate["kind"]): BriefDate[] {
  if (!monday) return [];
  const sunday = isoPlus(monday, 6);
  return brief.dates.filter((date) => date.kind === kind && date.from <= sunday && date.to >= monday);
}

/** A week's holidays in words, from the Semester plan, else as the brief's weeks hold them. */
function holidayWords(brief: Brief, week: BriefWeek): string {
  const dated = datesIn(brief, mondayOf(week), "Holiday");
  if (dated.length) return dated.map((date) => `${date.name} (${spanWords(date.from, date.to)})`).join("\n");
  return brief.dates.length ? "" : week.holidays.join("\n");
}

const periodWords = (brief: Brief, week: BriefWeek) =>
  datesIn(brief, mondayOf(week), "Period")
    .map((date) => `${date.name} (${spanWords(date.from, date.to)})`)
    .join("\n");

/** A sheet with its band, its line of how to read it, its headings: the rows are the caller's. */
function sheetOf(book: Workbook, brief: Brief, title: string, intro: string, width: number, freeze: { x?: number; y?: number } = {}): Worksheet {
  const ws = book.addWorksheet(title, {
    views: [{ state: "frozen", xSplit: freeze.x ?? 0, ySplit: freeze.y ?? HEAD, showGridLines: false }],
    // Printed, a sheet is landscape and one page wide, its headings on every page.
    pageSetup: { orientation: "landscape", paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
  });
  ws.pageSetup.printTitlesRow = `${freeze.y ?? HEAD}:${freeze.y ?? HEAD}`;
  const end = columnLetter(width);
  ws.mergeCells(`A1:${end}1`);
  const band = ws.getCell(1, 1);
  band.value = `${title} — ${[brief.semester, brief.scope].filter(Boolean).join(" · ")}`;
  band.font = { ...BODY_FONT, size: 16, bold: true, color: { argb: WHITE } };
  band.fill = solid(TITLE_FILL);
  band.alignment = { vertical: "middle" };
  ws.getRow(1).height = 25.5;
  ws.mergeCells(`A2:${end}2`);
  const line = ws.getCell(2, 1);
  line.value = intro;
  line.font = { ...BODY_FONT, size: 9, italic: true, color: { argb: MUTED } };
  line.alignment = { wrapText: true, vertical: "middle" };
  ws.getRow(2).height = 40;
  return ws;
}

function heading(cell: Cell, text: string) {
  cell.value = text;
  cell.font = { ...BODY_FONT, bold: true, color: { argb: WHITE } };
  cell.fill = solid(BAND_FILL);
  cell.alignment = { wrapText: true, vertical: "middle", horizontal: "center" };
  cell.border = ruled();
}

/** A plain table under the band: headings on row 3, a filter on every column. */
function table(ws: Worksheet, columns: Column[], rows: Row[], headerRow = HEAD) {
  columns.forEach((column, index) => {
    heading(ws.getCell(headerRow, index + 1), column.name);
    ws.getColumn(index + 1).width = column.width;
  });
  ws.getRow(headerRow).height = 33.75;
  rows.forEach((row, at) => {
    row.values.forEach((value, index) => {
      const column = columns[index];
      const cell = ws.getCell(headerRow + 1 + at, index + 1);
      cell.value = value === "" ? null : value;
      cell.font = { ...BODY_FONT };
      cell.alignment = { horizontal: column.center ? "center" : "left", vertical: "top", wrapText: column.wrap ?? false };
      if (column.date && value) cell.numFmt = DATE_FORMAT;
      const border = ruled() as Record<string, unknown>;
      if (row.rule && at) border.top = { style: row.rule, color: { argb: NAVY } };
      cell.border = border;
      row.style?.(cell, index);
    });
  });
  ws.autoFilter = { from: { row: headerRow, column: 1 }, to: { row: headerRow + Math.max(rows.length, 1), column: columns.length } };
}

/** A line in place of a table that has nothing to show. */
function nothing(ws: Worksheet, text: string) {
  const cell = ws.getCell(HEAD + 1, 1);
  cell.value = text;
  cell.font = { ...BODY_FONT, italic: true, color: { argb: MUTED } };
}

// ------------------------------------------------------------------ the sheets

function weeksSheet(book: Workbook, brief: Brief) {
  const lastDay = Math.max(...brief.grid.days);
  const columns: Column[] = [
    { name: "Week", width: 9, center: true },
    { name: "Monday", width: 17, date: true },
    { name: DAY_NAMES[lastDay] ?? "Last day", width: 17, date: true },
    { name: "Holidays", width: 42, wrap: true },
    { name: "Periods for everybody", width: 42, wrap: true },
  ];
  const intro = [
    brief.calendar ? `${brief.calendar}.` : "",
    "A row per week from Week 1 to the last; a break has no number. Each holiday and period, with its rules, is on the Dates sheet.",
    `Made ${brief.made}.`,
    weeksFromWords(brief.weeksFrom),
    brief.missing.length ? `Made without the ${brief.missing.join(" or the ")}: none could be read for this semester.` : "",
  ]
    .filter(Boolean)
    .join(" ");
  const ws = sheetOf(book, brief, "Weeks", intro, columns.length);
  table(
    ws,
    columns,
    brief.weeks.map((week) => {
      const monday = mondayOf(week);
      const off = !("number" in week);
      const holidays = holidayWords(brief, week);
      return {
        values: [off ? "Break" : week.number, excelDate(monday), monday ? excelDate(isoPlus(monday, lastDay - 1)) : null, holidays, periodWords(brief, week)],
        style: (cell, index) => {
          if (off) {
            cell.fill = solid(BREAK);
            cell.font = { ...BODY_FONT, italic: true, color: { argb: MUTED } };
          } else if (index === 3 && holidays) cell.fill = solid(HOLIDAY);
          else if (index === 4 && cell.value) cell.fill = solid(PERIOD);
          if (index === 0 && !off) cell.font = { ...BODY_FONT, bold: true };
        },
      };
    }),
  );
  if (!brief.weeks.length) nothing(ws, "No weeks: the semester has no Week 1 yet.");
}

function datesSheet(book: Workbook, brief: Brief) {
  const columns: Column[] = [
    { name: "Kind", width: 10 },
    { name: "Name", width: 28, wrap: true },
    { name: "From", width: 17, date: true },
    { name: "To", width: 17, date: true },
    { name: "Days", width: 12 },
    { name: "Day ends by", width: 12, center: true },
    { name: "Longest class", width: 12, center: true },
    { name: "No classes between", width: 16, center: true },
    { name: "Most hours a day for a teacher", width: 16, center: true },
    { name: "Shorter sessions", width: 22, wrap: true },
  ];
  const ws = sheetOf(
    book,
    brief,
    "Dates",
    "Every holiday (no classes) and every period for everybody (its rules bind every class on its days), earliest first. A holiday of several days is one row. A period's rule left blank does not apply.",
    columns.length,
  );
  table(
    ws,
    columns,
    brief.dates.map((date) => ({
      values: [
        date.kind,
        date.name,
        excelDate(date.from),
        excelDate(date.to),
        date.days,
        date.endsBy,
        date.longest,
        date.between,
        date.dailyMax,
        date.shorter,
      ],
      style: (cell, index) => {
        if (index === 0) cell.fill = solid(date.kind === "Holiday" ? HOLIDAY : PERIOD);
      },
    })),
  );
  if (!brief.dates.length) nothing(ws, "No holidays or periods are set in the Semester plan's settings.");
}

/** The row of a course's weeks a class follows: its own, else its component's only one. */
function stripOf(course: BriefCourse, entry: BriefClass): BriefStrip | null {
  if (!entry.rowKey) return null;
  const own = course.strip.find((row) => row.key === entry.rowKey);
  if (own) return own;
  const component = entry.rowKey.split(":")[0];
  const alike = course.strip.filter((row) => row.key.split(":")[0] === component);
  return alike.length === 1 ? alike[0] : null;
}

function leadsWeeks(course: BriefCourse, strip: BriefStrip | null): string {
  if (course.placed) return strip ? "Placed" : "Not placed yet";
  if (course.laidOut) return strip ? "Laid out" : "Laid out, not for this class";
  return course.typed.length ? `Not laid out. Typed: ${course.typed.join("; ")}` : "Not laid out yet";
}

const mutualizedWord = (said: BriefCourse["mutualized"]) => (said === "yes" ? "Yes" : said === "no" ? "No" : "");

/**
 * A week's sessions as rich text, as the PDF sets them: how many in bold — of the class's usual
 * length, in its Session column — and a session of another length with its length, in brown; the
 * × and + smaller and grey; then E for an exam.
 */
function sessionsText(held: BriefStrip["cells"][string]) {
  const runs = cellParts(held.lengths, held.usual).map((part) => ({
    text: part.text,
    font: {
      ...BODY_FONT,
      size: part.role === "count" ? 10 : part.role === "length" ? 9 : 8,
      bold: part.role === "count",
      italic: false,
      color: { argb: part.role === "operator" ? OPERATOR : held.exams ? EXAM_INK : part.odd ? OWN : NAVY },
    },
  }));
  if (held.exams) runs.push({ text: ` E${held.exams > 1 ? ` × ${held.exams}` : ""}`, font: { ...BODY_FONT, bold: true, italic: false, color: { argb: EXAM_INK } } });
  return { richText: runs };
}

/** The Classes sheet's Laid out column, from 0. */
const LAID_OUT = 7;

function classesSheet(book: Workbook, brief: Brief) {
  const before: Column[] = [
    { name: "Cohort", width: 14, wrap: true },
    { name: "Course", width: 11 },
    { name: "Title", width: 24, wrap: true },
    { name: "Class", width: 8, center: true },
    { name: "CRN", width: 8, center: true },
    { name: "Teacher", width: 22, wrap: true },
    { name: "Hours", width: 7, center: true },
    { name: brief.weeksFrom === "plan" ? "Placed (h)" : "Laid out (h)", width: 9, center: true },
    { name: "Session (h)", width: 9, center: true },
    { name: "Students", width: 9, center: true },
  ];
  const weekColumns: Column[] = brief.weeks.map((week) => {
    const monday = mondayOf(week);
    const dated = monday ? `\n${formatDayAndMonth(monday)}` : "";
    return "number" in week ? { name: `W${week.number}${dated}`, width: 8.5, center: true } : { name: `Break${dated}`, width: 6.5, center: true };
  });
  const after: Column[] = [
    { name: "Lead", width: 20, wrap: true },
    { name: "Mutualized", width: 11, center: true },
    { name: brief.weeksFrom === "plan" ? "On the Semester plan" : "Lead's weeks", width: 22, wrap: true },
    { name: "Notes on Groups & CRNs", width: 44, wrap: true },
  ];
  const columns = [...before, ...weekColumns, ...after];
  const first = before.length;
  const ws = sheetOf(
    book,
    brief,
    "Classes",
    `A row per class, by cohort then course. Each week column holds how many sessions that class has that week, ${brief.weeksFrom === "plan" ? "as placed on the Semester plan" : "as its course lead laid them out"}, each of the length under Session (h): 2 is two sessions. A session of another length is shown with it, in brown: 1 + 1 × 3h is one usual session and one of 3 h. In a week of shorter sessions (Ramadan, on the Dates sheet; its week heading's comment says so) the usual session is the shorter one. Orange with E: an exam that week (the Courses sheet says which session). Grey: a break. ${brief.weeksFrom === "plan" ? "Placed" : "Laid out"}: the hours those sessions add up to, red when not what the course is due. A week heading's comment names its holidays and periods.`,
    columns.length,
    { x: 5 },
  );
  const rows: Row[] = [];
  for (const [cohortAt, cohort] of brief.cohorts.entries()) {
    for (const [courseAt, course] of cohort.courses.entries()) {
      for (const [classAt, entry] of course.classes.entries()) {
        const strip = stripOf(course, entry);
        const cells = brief.weeks.map((week) => ("number" in week ? strip?.cells[String(week.number)] : undefined));
        rows.push({
          rule: classAt ? undefined : courseAt || !cohortAt ? "medium" : "thick",
          values: [
            cohort.name,
            course.code,
            course.title,
            entry.label,
            entry.crn ? asNumber(entry.crn) : "",
            entry.teacher,
            entry.hours ? asNumber(entry.hours) : "",
            strip ? strip.laidOut : "",
            entry.length ? asNumber(entry.length) : "",
            entry.students,
            // The plain words; the cell is then set as rich text, as the PDF sets it.
            ...cells.map((cell) => (cell?.lengths.length ? `${cellWords(cell.lengths, cell.usual)}${cell.exams ? " E" : ""}` : "")),
            course.lead,
            mutualizedWord(course.mutualized),
            leadsWeeks(course, strip),
            entry.notes,
          ],
          style: (cell, index) => {
            if (index === LAID_OUT && strip) {
              const off = offDueWords(strip);
              if (off) {
                cell.font = { ...BODY_FONT, bold: true, color: { argb: HARD_INK } };
                cell.note = off;
              }
              return;
            }
            const at = index - first;
            if (at < 0 || at >= brief.weeks.length) return;
            const held = cells[at];
            if (!("number" in brief.weeks[at])) cell.fill = solid(BREAK);
            else if (held?.lengths.length) {
              cell.fill = solid(held.exams ? EXAM : SESSION);
              cell.value = sessionsText(held);
            }
          },
        });
      }
    }
  }
  table(ws, columns, rows);
  // The week headings: breaks grey, a week with a holiday amber, its holidays and periods in a comment.
  brief.weeks.forEach((week, at) => {
    const cell = ws.getCell(HEAD, first + 1 + at);
    const holidays = holidayWords(brief, week);
    const periods = periodWords(brief, week);
    if (!("number" in week)) {
      cell.fill = solid("FF98A2B3");
    } else if (holidays) {
      cell.fill = solid("FFB7791F");
    }
    const shorter = "number" in week && week.shorter ? `Shorter sessions: ${week.shorter}` : "";
    const said = [holidays && `Holidays: ${holidays.replace(/\n/g, "; ")}`, periods && `Periods: ${periods.replace(/\n/g, "; ")}`, shorter].filter(Boolean).join("\n");
    if (said) cell.note = said;
  });
  ws.getRow(HEAD).height = 30;
  if (!rows.length) nothing(ws, "No classes in this semester.");
}

function coursesSheet(book: Workbook, brief: Brief) {
  const columns: Column[] = [
    { name: "Cohort", width: 14, wrap: true },
    { name: "Course", width: 11 },
    { name: "Title", width: 28, wrap: true },
    { name: "Lead", width: 20, wrap: true },
    { name: "Mutualized", width: 11, center: true },
    { name: "Classes", width: 8, center: true },
    { name: "Exams", width: 36, wrap: true },
    { name: "Order asked for", width: 30, wrap: true },
    { name: "Why the weeks are uneven", width: 32, wrap: true },
    { name: "Lead's note", width: 40, wrap: true },
    { name: brief.weeksFrom === "plan" ? "On the Semester plan" : "Lead's weeks", width: 26, wrap: true },
  ];
  const ws = sheetOf(
    book,
    brief,
    "Courses",
    "A row per course: what its lead said of the course as a whole. Mutualized: taught to the mathematicians and the physicists at once. The weeks themselves are on the Classes sheet.",
    columns.length,
    { x: 2 },
  );
  const rows: Row[] = brief.cohorts.flatMap((cohort, cohortAt) =>
    cohort.courses.map((course, courseAt) => ({
      rule: courseAt || !cohortAt ? undefined : ("thick" as const),
      values: [
        cohort.name,
        course.code,
        course.title,
        course.lead,
        mutualizedWord(course.mutualized),
        course.classes.length,
        course.exams.join("\n"),
        course.order.replace(/^In a week with both: /, ""),
        course.paceReason,
        course.leadNote,
        course.placed
          ? course.laidOut
            ? "Placed"
            : "Not placed yet"
          : course.laidOut
            ? "Laid out"
            : course.typed.length
              ? `Not laid out. Typed: ${course.typed.join("; ")}`
              : "Not laid out yet",
      ],
    })),
  );
  table(ws, columns, rows);
  if (!rows.length) nothing(ws, "No courses in this semester.");
}

const KIND_FILL: Record<string, string> = { Hard: HARD_LIGHT, "Hard limit": HARD_LIGHT, Soft: SOFT_LIGHT, "Soft limit": SOFT_LIGHT };

function teachersSheet(book: Workbook, brief: Brief) {
  const columns: Column[] = [
    { name: "Teacher", width: 24, wrap: true },
    { name: "Status", width: 22, wrap: true },
    { name: "Teaches", width: 40, wrap: true },
    { name: "Kind", width: 12 },
    { name: "Day", width: 7, center: true },
    { name: "From", width: 8, center: true },
    { name: "To", width: 8, center: true },
    { name: "Weeks", width: 24, wrap: true },
    { name: "Details", width: 46, wrap: true },
  ];
  const ws = sheetOf(
    book,
    brief,
    "Teachers",
    "Each teacher of these classes and their answer to the Timetable preferences request, a row per line; a block of several days is a row per day. Hard: can't teach then. Soft: would rather not, keep it free if possible. A limit holds all semester. Status says whether the answer was sent or is still a draft.",
    columns.length,
    { x: 1 },
  );
  const rows: Row[] = brief.teachers.flatMap((teacher) =>
    teacher.rows.map((line, at) => ({
      rule: at ? undefined : ("medium" as const),
      values: [teacher.name, teacher.answer, teacher.classes.join(", "), line.kind, line.day, line.from, line.to, line.weeks, line.details],
      style: (cell: Cell, index: number) => {
        if (index === 3 && KIND_FILL[line.kind]) cell.fill = solid(KIND_FILL[line.kind]);
        if (index === 3 && line.kind.startsWith("Hard")) cell.font = { ...BODY_FONT, bold: true };
        if (line.kind === "No answer yet" && index >= 1) cell.font = { ...BODY_FONT, italic: true, color: { argb: MUTED } };
        if (index === 2 && at) cell.font = { ...BODY_FONT, color: { argb: MUTED } };
      },
    })),
  );
  table(ws, columns, rows);
  if (!rows.length) nothing(ws, "No teacher is named on these classes.");
}

/**
 * Every teacher's week on one grid: a row each, half an hour a column, day after day. Each
 * cell takes the strongest block over it — hard every week, hard from a later week, soft, soft
 * later — and the first cell of a block says its exact hours and weeks in a comment.
 */
function teacherWeekSheet(book: Workbook, brief: Brief) {
  const { days, firstHour, lastHour } = brief.grid;
  const slots: number[] = [];
  for (let hour = firstHour; hour < lastHour; hour += 0.5) slots.push(hour);
  const lead = 2;
  const width = lead + days.length * slots.length;
  const ws = sheetOf(
    book,
    brief,
    "Teacher week",
    "A row per teacher, half an hour a column. Red: hard, can't teach then. Yellow: soft, would rather not. Lighter: only from a later week on. A block's first cell has a comment with its exact hours and weeks. One-week blocks and limits are on the Teachers sheet.",
    width,
    { x: lead, y: HEAD + 1 },
  );
  // Teacher and Status head the hours' row, where the filter goes; the days' row above is band.
  heading(ws.getCell(HEAD, 1), "");
  heading(ws.getCell(HEAD, 2), "");
  heading(ws.getCell(HEAD + 1, 1), "Teacher");
  heading(ws.getCell(HEAD + 1, 2), "Status");
  ws.getColumn(1).width = 24;
  ws.getColumn(2).width = 20;
  const columnOf = (dayAt: number, slotAt: number) => lead + 1 + dayAt * slots.length + slotAt;
  days.forEach((day, dayAt) => {
    ws.mergeCells(HEAD, columnOf(dayAt, 0), HEAD, columnOf(dayAt, slots.length - 1));
    heading(ws.getCell(HEAD, columnOf(dayAt, 0)), DAY_NAMES[day]);
    slots.forEach((hour, slotAt) => {
      ws.getColumn(columnOf(dayAt, slotAt)).width = 2.4;
      if (hour % 1 !== 0) return;
      const last = Math.min(slotAt + 1, slots.length - 1);
      if (last > slotAt) ws.mergeCells(HEAD + 1, columnOf(dayAt, slotAt), HEAD + 1, columnOf(dayAt, last));
      const cell = ws.getCell(HEAD + 1, columnOf(dayAt, slotAt));
      heading(cell, String(hour));
      cell.font = { ...BODY_FONT, size: 8, bold: true, color: { argb: WHITE } };
    });
  });
  ws.getRow(HEAD).height = 18;
  ws.getRow(HEAD + 1).height = 15;

  const edge = (slotAt: number) =>
    slotAt === 0
      ? { style: "medium" as const, color: { argb: NAVY } }
      : slots[slotAt] % 1 === 0
        ? { style: "thin" as const, color: { argb: GRID } }
        : { style: "hair" as const, color: { argb: GRID } };

  brief.teachers.forEach((teacher, at) => {
    const rowNumber = HEAD + 2 + at;
    const name = ws.getCell(rowNumber, 1);
    name.value = teacher.name;
    name.font = { ...BODY_FONT };
    name.border = ruled();
    const status = ws.getCell(rowNumber, 2);
    status.value = teacher.answer;
    status.font = { ...BODY_FONT, size: 9, italic: !teacher.words, color: { argb: MUTED } };
    status.border = ruled();
    ws.getRow(rowNumber).height = 16;
    days.forEach((day, dayAt) => {
      // The strongest block over each half hour, and the comment on a block's first.
      const strength = slots.map(() => 0);
      const notes = slots.map(() => [] as string[]);
      for (const block of teacher.blocks) {
        if (!block.days.includes(day)) continue;
        const later = block.fromWeek !== null;
        const weight = (block.hard ? 3 : 1) + (later ? 0 : 1);
        let opened = false;
        slots.forEach((hour, slotAt) => {
          if (block.from >= hour + 0.5 || block.to <= hour) return;
          strength[slotAt] = Math.max(strength[slotAt], weight);
          if (!opened) {
            notes[slotAt].push(
              `${block.hard ? "Hard" : "Soft"} ${DAY_SHORT[day]} ${clockOf(block.from)}–${clockOf(block.to)}${later ? `, from week ${block.fromWeek}` : ", whole semester"}`,
            );
            opened = true;
          }
        });
      }
      slots.forEach((_, slotAt) => {
        const cell = ws.getCell(rowNumber, columnOf(dayAt, slotAt));
        const fill = [null, SOFT_LIGHT, SOFT, HARD_LIGHT, HARD][strength[slotAt]];
        if (fill) cell.fill = solid(fill);
        if (notes[slotAt].length) cell.note = notes[slotAt].join("\n");
        cell.border = {
          left: edge(slotAt),
          top: { style: "thin", color: { argb: GRID } },
          bottom: { style: "thin", color: { argb: GRID } },
        };
      });
    });
  });
  if (brief.teachers.length) {
    ws.autoFilter = { from: { row: HEAD + 1, column: 1 }, to: { row: HEAD + 1 + brief.teachers.length, column: 2 } };
  } else {
    ws.getCell(HEAD + 2, 1).value = "No teacher is named on these classes.";
  }
}

export async function buildBriefWorkbook(brief: Brief): Promise<ArrayBuffer> {
  const ExcelJS = await import("exceljs");
  const book = new ExcelJS.Workbook();
  book.created = new Date();
  book.title = `Timetabling brief — ${brief.semester}`;
  weeksSheet(book, brief);
  datesSheet(book, brief);
  classesSheet(book, brief);
  coursesSheet(book, brief);
  teachersSheet(book, brief);
  teacherWeekSheet(book, brief);
  return book.xlsx.writeBuffer() as Promise<ArrayBuffer>;
}

export async function downloadBriefWorkbook(brief: Brief, filename: string): Promise<void> {
  const blob = new Blob([await buildBriefWorkbook(brief)], { type: SPREADSHEET_TYPE });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}
