import { AlertTriangle } from "lucide-react";

import { COURSE_PROGRAMME, STUDENTS_MAJOR, programmeOf, type CoursePrograms } from "@/services/coursePrograms";
import type { GridColumn } from "@/services/studentColumns";
import { applyFilters, type FilterModel } from "@/services/tableFilter";

/** The operators that keep what they name: the others keep the rest, and need no warning. */
const KEEPING = new Set(["is", "is any of", "include", "include any of", "include all of"]);

const byNumber = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });

/** "A", "A or B", "A, B or C". */
function listed(values: string[], last: "or" | "and" = "or"): string {
  if (values.length < 2) return values[0] ?? "";
  return `${values.slice(0, -1).join(", ")} ${last} ${values[values.length - 1]}`;
}

/**
 * While the students' major or the course programme narrows the Semester plan or the Semester
 * Timetable, a banner under the filters says what it reads and what that leaves out (user,
 * 9 Dec 2026). The two part on a shared course — MATH-114 CM 1 is a Mathematics course sat by
 * MATH and PHYS students — so Course programme: Physics hides classes Physics students sit, and
 * a week checked that way for clashes is missing some.
 */
export function ProgrammeFilterWarning<T>({
  rows,
  columns,
  filters,
  setup,
  majorsOf,
  codeOf,
  noun,
  noMajor,
  alwaysShown,
}: {
  /** The rows the search keeps, before any filter. */
  rows: T[];
  columns: GridColumn<T>[];
  filters: FilterModel[];
  setup: CoursePrograms;
  majorsOf: (row: T) => string[];
  codeOf: (row: T) => string;
  /** What a row is called on the page: class, or section. */
  noun: { one: string; many: string };
  /** Why a row has no major, on this page: "nobody is placed in them yet". */
  noMajor: string;
  /** Rows neither filter leaves out on this page — the languages on the plan — and the line that says so. */
  alwaysShown?: { test: (row: T) => boolean; words: string };
}) {
  const major = filters.find((filter) => filter.columnId === "majors" && filter.values.length);
  const programme = filters.find((filter) => filter.columnId === "programme" && filter.values.length);
  if (!major && !programme) return null;
  // Counted against what every other filter keeps, so the numbers are of this week's question.
  const answering = applyFilters(
    rows,
    columns,
    filters.filter((filter) => filter !== major && filter !== programme),
  );
  // Rows the two filters never leave out are neither counted as missed nor as shown by them.
  const base = alwaysShown ? answering.filter((row) => !alwaysShown.test(row)) : answering;
  const stays = alwaysShown && answering.some((row) => alwaysShown.test(row)) ? alwaysShown.words : "";
  const count = (list: T[]) => `${list.length} ${list.length === 1 ? noun.one : noun.many}`;
  const are = (list: T[]) => (list.length === 1 ? "is" : "are");
  const examples = (list: T[]) => listed([...new Set(list.map(codeOf).filter(Boolean))].sort(byNumber).slice(0, 3), "and");
  const lines: string[] = [];

  if (programme) {
    const names = programme.values.map((name) => (name === "No programme" ? "no programme" : name));
    if (KEEPING.has(programme.operator)) {
      const kept = new Set(applyFilters(base, columns, [programme]));
      const codes = programme.values
        .map((name) => setup.programmes.find((each) => each.name === name)?.code ?? "")
        .filter(Boolean);
      // What these programmes' students sit that is another programme's course.
      const missed = base.filter((row) => !kept.has(row) && majorsOf(row).some((code) => codes.includes(code)));
      lines.push(
        `${COURSE_PROGRAMME.displayName} reads the course, not who sits it: only courses in ${listed(names)} are shown.` +
          (missed.length
            ? ` ${count(missed)} ${listed(codes)} students also sit ${are(missed)} left out, other programmes' courses they share, such as ${examples(missed)}. Filter by ${STUDENTS_MAJOR.displayName} ${listed(codes)} to see every ${noun.one} they sit.`
            : ""),
      );
    } else {
      lines.push(`${COURSE_PROGRAMME.displayName} reads the course, not who sits it.`);
    }
  }

  if (major) {
    if (KEEPING.has(major.operator)) {
      const codes = major.values;
      const kept = applyFilters(base, columns, [major]);
      const shared = kept.filter((row) => !codes.includes(programmeOf(codeOf(row), setup)));
      const none = base.filter((row) => !majorsOf(row).length);
      const who = major.operator === "include all of" ? `${listed(codes, "and")} students all` : `${listed(codes)} students`;
      lines.push(
        `${STUDENTS_MAJOR.displayName} reads who sits the ${noun.one}, not its course: every ${noun.one} ${who} sit is shown` +
          (shared.length ? `, ${shared.length} of them other programmes' courses they share, such as ${examples(shared)}.` : ".") +
          (none.length ? ` ${count(none)} with no major ${are(none)} left out too, such as ${examples(none)}: ${noMajor}.` : ""),
      );
    } else {
      lines.push(`${STUDENTS_MAJOR.displayName} reads who sits the ${noun.one}, not its course.`);
    }
  }

  if (stays) lines.push(stays);

  return (
    <div
      role="status"
      data-programme-warning=""
      className="mb-2 flex shrink-0 items-start gap-2 rounded-md border border-[#f0c36d] bg-[#fdf6e3] px-4 py-2 text-sm text-[#7a5d00]"
    >
      <AlertTriangle size={15} className="mt-0.5 shrink-0" aria-hidden="true" />
      <span className="grid gap-0.5">
        {lines.map((line) => (
          <span key={line}>{line}</span>
        ))}
      </span>
    </div>
  );
}
