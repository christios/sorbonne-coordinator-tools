/**
 * A semester's part-time requisitions, drafted from what Groups & CRNs gives each teacher.
 *
 * Christian's ask (16 Dec 2026): generate the part-time teachers' requisitions from what they
 * have been assigned, and export a semester's at once, ticking and unticking per teacher. As
 * settled with him:
 *
 * - A section counts for the teacher *chosen* on it in Groups & CRNs, never a written name,
 *   and only for a teacher linked to somebody in Part-time Teachers.
 * - One requisition per teacher per semester, labelled as the ones filed by hand ("Semester
 *   2"), a course line per section, its contract dates the semester's requisition period.
 * - A requisition already filed in the semester is never changed unasked. Where the planning
 *   now gives more or less than it pays for, he chooses: a new "Extra hours" requisition for
 *   what is not covered, a rewrite of the filed one, or leave it.
 *
 * Nothing here fetches or saves: it arranges what the dialog has read.
 */

import { clockHours } from "@/services/clockHours";
import type { CourseRow, RequisitionContent } from "@/services/requisitions";
import { requisitionCourseCode, semestersOfRequisition, type SemesterDays } from "@/services/requisitionCheck";
import type { TeacherRequisition } from "@/services/teachers";
import { splitCourseCode } from "@/services/timetableExport";

/** The fields every part-time requisition of the department carries, as filed by hand. */
export const PART_TIME_REQUISITION = {
  department: "Department of Sciences and Engineering",
  jobTitle: "Part Time Lecturer",
  employeeType: "PT" as const,
};

/** The approved form's programmes, in the words of its dropdown. */
export const REQUISITION_PROGRAMS = [
  "Foundation year in Sciences",
  "Bachelor in Mathematics, Specialization in Data Science for Artificial Intelligence",
  "Bachelor in Physics",
];

/** The form's levels, in its words. */
export const REQUISITION_LEVELS = ["Foundation Year", "L1", "L2", "L3", "M1", "M2", "Option Class"];

/** One section of the semester, as a requisition's course line will say it. */
export type DraftSection = {
  key: string;
  crn: string;
  courseCode: string;
  /** "Pre-Calculus 1 G.2-TD". */
  title: string;
  /** In the form's words: "Foundation Year", "L1"; "" when unknown. */
  level: string;
  /** Its group's label ("A1-G3"), and whether the group is a shared set's, whose level is its own. */
  group?: string;
  shared?: boolean;
  /** In the form's words; "" when the section belongs to no programme (the languages). */
  program: string;
  /** CM, TD, TP, or anything else. */
  kind: string;
  hours: number;
  /** The Active teacher chosen on it in Groups & CRNs; "" for nobody chosen. */
  teacherId: string;
};

/** A semester's own words and days. */
export type DraftSemester = {
  id: string;
  /** "Semester 2": a generated requisition's title. */
  label: string;
  academicYear: string;
  /** The requisition period from Semester settings; "" while unset. */
  requisitionFrom: string;
  requisitionTo: string;
};

export type DraftNew = {
  kind: "new";
  key: string;
  label: string;
  academicYear: string;
  content: RequisitionContent;
  hours: number;
  sections: DraftSection[];
};

export type DraftFiled = { kind: "filed"; key: string; requisition: TeacherRequisition; hours: number };

/**
 * The planning and the filed requisitions disagree. `extra` is a new requisition for what no
 * filed one covers (only when the planning gives more); `update` rewrites the filed one's
 * course lines from the planning (only when there is exactly one to rewrite).
 */
export type DraftDiffers = {
  kind: "differs";
  key: string;
  /** Hours the planning gives that no filed requisition covers, and hours paid for that it no longer gives. */
  more: number;
  fewer: number;
  extra: { label: string; academicYear: string; content: RequisitionContent; hours: number; sections: DraftSection[] } | null;
  update: { requisition: TeacherRequisition; content: RequisitionContent; hours: number } | null;
};

export type DraftRow = DraftNew | DraftFiled | DraftDiffers;

export type TeacherDraft = {
  /** The Part-time Teachers profile. */
  teacherId: string;
  name: string;
  rows: DraftRow[];
};

/** A teacher chosen on sections whose requisition cannot be drafted, and why. */
export type Undrafted = {
  key: string;
  name: string;
  sections: number;
  hours: number;
  reason: "not-linked" | "archived";
};

export type SemesterDrafts = {
  teachers: TeacherDraft[];
  undrafted: Undrafted[];
  /** Whether the semester's requisition period is set: nothing new is drafted until it is. */
  periodSet: boolean;
  /** Teachers who would get a new requisition once the period is set. */
  waitingForPeriod: number;
};

function round(value: number): number {
  return Math.round((value + Number.EPSILON) * 1_000) / 1_000;
}

function hoursOf(text: string): number {
  const match = String(text ?? "").match(/\d+(?:[.,]\d+)?/);
  return match ? Number(match[0].replace(",", ".")) : 0;
}

const sum = (values: number[]) => round(values.reduce((total, value) => total + value, 0));

/** "Semester 2" from "Semester 2 2026-27"; the name itself when it says no semester number. */
export function semesterLabel(name: string): string {
  const said = /semester\s*(\d)/i.exec(name);
  return said ? `Semester ${said[1]}` : name.trim();
}

/** The form's level for a cohort's year level: "FY" → "Foundation Year", "L2" → "L2"; "" for anything else. */
export function levelOfYear(yearLevel: string): string {
  const said = yearLevel.trim().toUpperCase();
  if (said === "FY" || said === "FYS" || said.startsWith("FOUNDATION")) return "Foundation Year";
  return REQUISITION_LEVELS.includes(said) ? said : "";
}

/**
 * The form's programme for a section: Foundation Year's classes are its own programme's;
 * the bachelor years' are the programme their course belongs to, by its short name
 * ("Mathematics", "Physics", from Settings → Programmes). "" for a course of neither.
 */
export function programOfSection(level: string, courseProgrammeName: string): string {
  if (level === "Foundation Year") return REQUISITION_PROGRAMS[0];
  const name = courseProgrammeName.trim().toLowerCase();
  if (!name) return "";
  return REQUISITION_PROGRAMS.find((program) => program.toLowerCase().includes(name)) ?? "";
}

function classTypeOf(kind: string): string {
  const said = kind.trim().toUpperCase();
  return ["CM", "TD", "TP"].includes(said) ? said : "Not Applicable";
}

/** The value with the most hours behind it; the first met on a tie; "" when there is none. */
function mostHours(entries: { value: string; hours: number }[]): string {
  const totals = new Map<string, number>();
  for (const { value, hours } of entries) if (value) totals.set(value, (totals.get(value) ?? 0) + hours);
  let best = "";
  for (const [value, hours] of totals) if (!best || hours > (totals.get(best) ?? 0)) best = value;
  return best;
}

let lineCount = 0;
const lineId = () => `draft-${Date.now().toString(36)}-${(lineCount++).toString(36)}`;

/** A section as a requisition's course line, for these hours. */
export function courseLine(section: DraftSection, hours: number, newId: () => string = lineId): CourseRow {
  const { subject, number } = splitCourseCode(section.courseCode);
  return {
    id: newId(),
    crn: section.crn,
    courseCode: section.courseCode,
    subjectCode: subject,
    courseNumber: number,
    level: section.level,
    title: section.title,
    hours: String(round(hours)),
    classType: classTypeOf(section.kind),
  };
}

/** A new requisition's content: the department's fields, the semester's dates, a line per section. */
export function draftContent(
  lines: { section: DraftSection; hours: number }[],
  semester: Pick<DraftSemester, "requisitionFrom" | "requisitionTo">,
  newId: () => string = lineId,
): RequisitionContent {
  return {
    ...PART_TIME_REQUISITION,
    program: mostHours(lines.map(({ section, hours }) => ({ value: section.program, hours }))),
    classType: mostHours(lines.map(({ section, hours }) => ({ value: classTypeOf(section.kind), hours }))) || "Not Applicable",
    contractFrom: semester.requisitionFrom,
    contractTo: semester.requisitionTo,
    courses: lines.map(({ section, hours }) => courseLine(section, hours, newId)),
    admin: [],
  };
}

/**
 * What the filed requisitions do not cover of the planning, and what they pay for that the
 * planning no longer gives.
 *
 * A filed line is matched to the section with its CRN first; a line with no CRN, or with a
 * CRN the planning does not have, is matched by its course code — requisitions written by
 * hand before the CRN was kept still count. Hours are spent as they are matched, so a
 * section paid for twice is not covered twice.
 */
export function coverage(
  sections: DraftSection[],
  filed: { content: { courses: CourseRow[] } }[],
): { uncovered: { section: DraftSection; hours: number }[]; more: number; fewer: number } {
  const plannedCrns = new Set(sections.map((section) => section.crn).filter(Boolean));
  const byCrn = new Map<string, number>();
  const byCode = new Map<string, number>();
  for (const requisition of filed) {
    for (const course of requisition.content.courses) {
      const hours = hoursOf(course.hours);
      const crn = (course.crn ?? "").trim();
      if (crn && plannedCrns.has(crn)) byCrn.set(crn, round((byCrn.get(crn) ?? 0) + hours));
      else {
        const code = requisitionCourseCode(course);
        byCode.set(code, round((byCode.get(code) ?? 0) + hours));
      }
    }
  }
  const take = (pool: Map<string, number>, key: string, wanted: number) => {
    const held = pool.get(key) ?? 0;
    const taken = Math.min(held, wanted);
    if (taken > 0) pool.set(key, round(held - taken));
    return taken;
  };
  const uncovered: { section: DraftSection; hours: number }[] = [];
  for (const section of sections) {
    let left = section.hours;
    if (section.crn) left = round(left - take(byCrn, section.crn, left));
    if (left > 0) left = round(left - take(byCode, section.courseCode.trim().toUpperCase().replace(/\s+/g, ""), left));
    if (left > 0) uncovered.push({ section, hours: left });
  }
  return {
    uncovered,
    more: sum(uncovered.map((entry) => entry.hours)),
    fewer: sum([...byCrn.values(), ...byCode.values()]),
  };
}

export function draftSemester(input: {
  sections: DraftSection[];
  /** Every Active teacher: who a chosen id names, and whether they are part-time. */
  actives: { id: string; fullName: string; partTimeTeacherId: string; partTime: boolean }[];
  /** Part-time Teachers' profiles, archived ones included. */
  teachers: { id: string; fullName: string; archivedAt: string | null }[];
  /** Every requisition, whole. */
  filed: TeacherRequisition[];
  semester: DraftSemester;
  semesters: SemesterDays[];
  newId?: () => string;
}): SemesterDrafts {
  const { sections, actives, teachers, filed, semester, semesters, newId = lineId } = input;
  const activeById = new Map(actives.map((active) => [active.id, active]));
  const profileById = new Map(teachers.map((teacher) => [teacher.id, teacher]));
  const periodSet = Boolean(semester.requisitionFrom && semester.requisitionTo);

  // Each Part-time Teachers profile's sections, through the Active teacher chosen on them.
  const byProfile = new Map<string, DraftSection[]>();
  const undrafted = new Map<string, Undrafted>();
  for (const section of sections) {
    if (!section.teacherId || !(section.hours > 0)) continue;
    const active = activeById.get(section.teacherId);
    if (!active) continue;
    const profile = active.partTimeTeacherId ? profileById.get(active.partTimeTeacherId) : undefined;
    const reason = !profile ? (active.partTime ? "not-linked" : null) : profile.archivedAt ? "archived" : null;
    if (reason) {
      const held = undrafted.get(active.id) ?? { key: active.id, name: profile?.fullName || active.fullName, sections: 0, hours: 0, reason };
      held.sections += 1;
      held.hours = round(held.hours + section.hours);
      undrafted.set(active.id, held);
      continue;
    }
    if (!profile) continue;
    byProfile.set(profile.id, [...(byProfile.get(profile.id) ?? []), section]);
  }

  // Each profile's requisitions filed in this semester, by their contract dates.
  const filedHere = new Map<string, TeacherRequisition[]>();
  for (const requisition of filed) {
    const profile = profileById.get(requisition.teacherId);
    if (!profile || profile.archivedAt) continue;
    const into = semestersOfRequisition({ academicYear: requisition.academicYear, ...requisition.content }, semesters);
    if (!into.includes(semester.id)) continue;
    filedHere.set(requisition.teacherId, [...(filedHere.get(requisition.teacherId) ?? []), requisition]);
  }

  let waitingForPeriod = 0;
  const drafts: TeacherDraft[] = [];
  for (const profileId of new Set([...byProfile.keys(), ...filedHere.keys()])) {
    const profile = profileById.get(profileId);
    if (!profile) continue;
    const mine = byProfile.get(profileId) ?? [];
    const theirs = [...(filedHere.get(profileId) ?? [])].sort((left, right) => left.createdAt.localeCompare(right.createdAt));
    const rows: DraftRow[] = [];
    if (!theirs.length) {
      if (!periodSet) waitingForPeriod += 1;
      else
        rows.push({
          kind: "new",
          key: `new:${profileId}`,
          label: semester.label,
          academicYear: semester.academicYear,
          content: draftContent(mine.map((section) => ({ section, hours: section.hours })), semester, newId),
          hours: sum(mine.map((section) => section.hours)),
          sections: mine,
        });
    } else {
      for (const requisition of theirs) {
        rows.push({
          kind: "filed",
          key: `filed:${requisition.id}`,
          requisition,
          hours: sum(requisition.content.courses.map((course) => hoursOf(course.hours))),
        });
      }
      const { uncovered, more, fewer } = coverage(mine, theirs);
      if (more > 0 || fewer > 0) {
        const extraLines = uncovered;
        const only = theirs.length === 1 ? theirs[0] : null;
        rows.push({
          kind: "differs",
          key: `differs:${profileId}`,
          more,
          fewer,
          extra:
            more > 0 && periodSet
              ? {
                  label: `${semester.label} - Extra hours`,
                  academicYear: semester.academicYear,
                  content: draftContent(extraLines, semester, newId),
                  hours: more,
                  sections: extraLines.map((entry) => entry.section),
                }
              : null,
          update: only
            ? {
                requisition: only,
                // Its other details stay as filed; the course lines are the planning's.
                content: { ...only.content, courses: mine.map((section) => courseLine(section, section.hours, newId)) },
                hours: sum(mine.map((section) => section.hours)),
              }
            : null,
        });
      }
    }
    if (rows.length) drafts.push({ teacherId: profileId, name: profile.fullName, rows });
  }
  drafts.sort((left, right) => left.name.localeCompare(right.name));
  return {
    teachers: drafts,
    undrafted: [...undrafted.values()].sort((left, right) => left.name.localeCompare(right.name)),
    periodSet,
    waitingForPeriod,
  };
}

// ------------------------------------------------------------------ what an update changes

/** A course line's field that can change when a filed requisition is updated. */
export type LineField = "crn" | "courseCode" | "level" | "title" | "hours" | "classType";

/**
 * One line of a filed requisition against the same line after the update (user, 16 Dec 2026: "it
 * should be clearer what is being updated"): kept as it was, changed (with the fields that did),
 * added by the planning, or removed because the planning no longer gives it.
 */
export type LineChange =
  | { kind: "same"; line: CourseRow }
  | { kind: "changed"; before: CourseRow; after: CourseRow; fields: LineField[] }
  | { kind: "added"; line: CourseRow }
  | { kind: "removed"; line: CourseRow };

const lineCode = (line: CourseRow) => requisitionCourseCode(line);
const lineType = (line: CourseRow) => (line.classType ?? "").trim().toUpperCase();
const lineCrn = (line: CourseRow) => (line.crn ?? "").trim();

/**
 * The lines of a filed requisition set against the lines it is updated to, in the order of the
 * update, the removed ones last. A line is the same line by its CRN; one without a CRN (written
 * by hand) by its course and type, then by its course alone, as the coverage reads them.
 */
export function lineChanges(before: CourseRow[], after: CourseRow[]): LineChange[] {
  const left = [...before];
  const takeWhere = (test: (line: CourseRow) => boolean) => {
    const at = left.findIndex(test);
    return at < 0 ? null : left.splice(at, 1)[0];
  };
  const changes: LineChange[] = after.map((line) => {
    const was =
      (lineCrn(line) ? takeWhere((old) => lineCrn(old) === lineCrn(line)) : null) ??
      takeWhere((old) => !lineCrn(old) && lineCode(old) === lineCode(line) && lineType(old) === lineType(line)) ??
      takeWhere((old) => !lineCrn(old) && lineCode(old) === lineCode(line));
    if (!was) return { kind: "added", line };
    const fields: LineField[] = [];
    if (lineCrn(was) !== lineCrn(line)) fields.push("crn");
    if (lineCode(was) !== lineCode(line)) fields.push("courseCode");
    if (was.level.trim() !== line.level.trim()) fields.push("level");
    if (was.title.trim() !== line.title.trim()) fields.push("title");
    if (Math.abs(hoursOf(was.hours) - hoursOf(line.hours)) > 0.001) fields.push("hours");
    if (lineType(was) !== lineType(line)) fields.push("classType");
    return fields.length ? { kind: "changed", before: was, after: line, fields } : { kind: "same", line };
  });
  return [...changes, ...left.map((line) => ({ kind: "removed" as const, line }))];
}

/** "PHYS-213 TD (24122)": a line as a sentence names it. */
function lineName(line: CourseRow): string {
  return [lineCode(line), lineType(line)].filter(Boolean).join(" ") + (lineCrn(line) ? ` (${lineCrn(line)})` : "");
}

/**
 * What an update does, in words, one item per line it touches: "PHYS-213 TD (24122): 15h → 20h",
 * "adds PHYS-310 TD (24125), 30h", "removes MATH-009 TD (24005), 20h". Nothing for lines it keeps.
 */
export function changeWords(changes: LineChange[]): string[] {
  return changes.flatMap((change) => {
    if (change.kind === "same") return [];
    if (change.kind === "added") return [`adds ${lineName(change.line)}, ${clockHours(hoursOf(change.line.hours))}`];
    if (change.kind === "removed") return [`removes ${lineName(change.line)}, ${clockHours(hoursOf(change.line.hours))}`];
    const { before, after } = change;
    const said = change.fields.map((field) =>
      field === "hours"
        ? `${clockHours(hoursOf(before.hours))} → ${clockHours(hoursOf(after.hours))}`
        : field === "level"
          ? `level ${before.level.trim() || "not set"} → ${after.level.trim() || "not set"}`
          : field === "classType"
            ? `type ${lineType(before) || "none"} → ${lineType(after) || "none"}`
            : field === "crn"
              ? `CRN ${lineCrn(before) || "none"} → ${lineCrn(after) || "none"}`
              : field === "courseCode"
                ? `course ${lineCode(before)} → ${lineCode(after)}`
                : "section renamed",
    );
    return [`${lineName(after)}: ${said.join(", ")}`];
  });
}

/** "The planning gives 21h more than filed", "9h less", "21h more and 9h less". */
export function differenceWords(row: Pick<DraftDiffers, "more" | "fewer">): string {
  const parts = [row.more > 0 ? `${clockHours(row.more)} more` : "", row.fewer > 0 ? `${clockHours(row.fewer)} less` : ""].filter(Boolean);
  return `The planning gives ${parts.join(" and ")} than filed`;
}

/**
 * For each Part-time Teachers profile whose sections changed in Groups & CRNs after its
 * requisitions were filed, what changed (user, 16 Dec 2026: Approvals badges them): line by line
 * when one requisition is filed, else the hours more or less. Nothing for the others.
 */
export function planningChanges(drafts: Pick<SemesterDrafts, "teachers"> | null): Map<string, string[]> {
  const changed = new Map<string, string[]>();
  for (const teacher of drafts?.teachers ?? []) {
    for (const row of teacher.rows) {
      if (row.kind !== "differs") continue;
      const lines = row.update ? changeWords(lineChanges(row.update.requisition.content.courses, row.update.content.courses)) : [];
      changed.set(teacher.teacherId, lines.length ? lines : [differenceWords(row)]);
    }
  }
  return changed;
}

/** "Extra hours" for "Semester 2 - Extra hours"; nothing for the semester's own name, which a window on that semester already says. */
export function ownName(label: string, semester: string): string {
  if (!semester || label === semester) return semester ? "" : label;
  return label.startsWith(`${semester} - `) ? label.slice(semester.length + 3) : label;
}
