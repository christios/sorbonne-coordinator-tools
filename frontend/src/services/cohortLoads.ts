/**
 * Teacher hours cohort by cohort: the department's teaching-load sheet, drawn from the plan.
 *
 * The department kept this by hand — a workbook tab per cohort listing every course and
 * its sections, who teaches each and for how many hours, and under it how the cohort's
 * hours split between full-timers, part-timers, visiting professors and PhD students or
 * postdocs. That split is what the Head of Department and the budget ask about. It is
 * the same plan Teacher hours already reads, turned the other way: by course and section
 * rather than by teacher, and over the academic year rather than one semester.
 *
 * Read exactly as the timetable workbook's rows are (`requestSheets`): a section's own
 * answers over its course's, one line per part of a handover, retired groups left out,
 * and a class several sub-rows share counted once. So a teacher's hours here add up to
 * what the By teacher table says they are.
 */

import { cardSeats, rowsPerPart, subRowLabel, type Card } from "@/services/courseCards";
import { filled } from "@/services/courseRequest";
import { NO_COURSE_PROGRAMS, programmeOf, type CoursePrograms } from "@/services/coursePrograms";
import type { ActiveTeacher } from "@/services/portalLists";
import { ALL_COHORTS } from "@/services/studentDatabase";

export type StaffStatus = "FT" | "PHD" | "VP" | "PT";

/** The statuses, in the order the sheet lists them. */
export const STAFF_STATUSES: { status: StaffStatus; label: string; long: string }[] = [
  { status: "FT", label: "FT", long: "Full-time" },
  { status: "PHD", label: "PhD/Pdoc", long: "PhD student or postdoc" },
  { status: "VP", label: "VP", long: "Visiting professor" },
  { status: "PT", label: "PT", long: "Part-time" },
];

/** Where a section's hours go in the split: a status, a teacher nobody has given one, or nobody yet. */
export type Bucket = StaffStatus | "UNSET" | "NOBODY";
export const BUCKETS: Bucket[] = ["FT", "PHD", "VP", "PT", "UNSET", "NOBODY"];

export function bucketLabel(bucket: Bucket): string {
  if (bucket === "UNSET") return "No status yet";
  if (bucket === "NOBODY") return "Nobody yet";
  return STAFF_STATUSES.find((entry) => entry.status === bucket)?.label ?? bucket;
}

/**
 * What the portal's type reads as, when the department has not said.
 *
 * A local professional assignment is paid by the hour, as a part-timer is; a flying
 * professional assignment is somebody sent from Paris, as a visiting professor is. A
 * teacher only the part-time database knows is a part-timer.
 */
export function statusFromPortal(type: string, source = ""): StaffStatus | "" {
  const said = type.trim().toLowerCase();
  if (!said) return source === "part-time" ? "PT" : "";
  if (said.includes("visiting") || said.includes("flying")) return "VP";
  if (said.startsWith("full")) return "FT";
  if (said.includes("part") || said.includes("local")) return "PT";
  return "";
}

/** What a teacher is for the budget: the department's word where it has given one, the portal's otherwise. */
export function staffStatusOf(teacher: Pick<ActiveTeacher, "type"> & Partial<ActiveTeacher> | null | undefined): StaffStatus | "" {
  if (!teacher) return "";
  const said = (teacher.staffStatus ?? "").toUpperCase();
  if (STAFF_STATUSES.some((entry) => entry.status === said)) return said as StaffStatus;
  return statusFromPortal(teacher.type ?? "", teacher.source ?? "");
}

export type LoadKind = "CM" | "TD" | "TP" | "OTHER";
export const LOAD_KINDS: LoadKind[] = ["CM", "TD", "TP", "OTHER"];

/** One line of the sheet: a part of a section, its teacher, its hours. */
export type LoadSection = {
  key: string;
  termId: string;
  cohortId: string;
  /** The course card it is under: one per cohort, semester and course code. */
  cardKey: string;
  courseCode: string;
  courseName: string;
  /** The course's student programme ("MATH"), which the page can be narrowed to; "" for none. */
  program: string;
  /** "TD 1", "CM 1 · Physics", with the part when a section is handed over. */
  label: string;
  crn: string;
  teacherId: string;
  /**
   * The teacher chosen on the section in Groups & CRNs, and nobody for a written name alone:
   * what a part-time teacher's requisition is drafted from (16 Dec 2026). Absent from older rows.
   */
  chosenTeacherId?: string;
  /** Its group's id and label. */
  groupId?: string;
  groupLabel?: string;
  /** A shared group's own level ("L1"), set in Group schema; "" until set. */
  groupLevel?: string;
  /** "Pre-Calculus 1 G.2-TD": the section as the timetable workbook names it. */
  sectionName?: string;
  /** Empty when nobody teaches it yet. */
  teacher: string;
  status: StaffStatus | "";
  kind: LoadKind;
  hours: number;
  /** Placed in the group, less any exempt from this course. */
  students: number;
};

export type LoadCourse = { card: Card; coefficient: string; sections: LoadSection[] };

/** Hours by bucket, for one semester or the year. */
export type Split = Record<Bucket, number>;

export type CohortLoad = {
  cohortId: string;
  cohortName: string;
  /** The year's semesters this cohort has courses in, in order, each with its courses. */
  semesters: { termId: string; courses: LoadCourse[] }[];
  /** By semester id, and "year". */
  split: Record<string, Split>;
  kinds: Record<LoadKind, number>;
  /** Who teaches how many of its hours over the year, most first. Nobody-yet is in the split, not here. */
  teachers: { teacherId: string; teacher: string; status: StaffStatus | ""; hours: number }[];
};

const emptySplit = (): Split => ({ FT: 0, PHD: 0, VP: 0, PT: 0, UNSET: 0, NOBODY: 0 });

export const bucketOf = (section: Pick<LoadSection, "teacher" | "status">): Bucket =>
  !section.teacher.trim() ? "NOBODY" : section.status || "UNSET";

export const splitTotal = (split: Split): number => BUCKETS.reduce((sum, bucket) => sum + split[bucket], 0);

/**
 * Every cohort of the year as one (user, 25 Nov 2026): what Teaching loads' "All cohorts" tab
 * lists — every course of every cohort, the years' and the shared sets' alike — where it used
 * to list the shared sets alone. Each semester keeps its courses in the order of the cohorts
 * they come from; the split, the CM/TD/TP hours and each teacher's hours are added up.
 */
export function everyCohortLoad(loads: CohortLoad[], cohortId: string, cohortName: string, termIds: string[]): CohortLoad | null {
  if (!loads.length) return null;
  const semesters = new Map<string, LoadCourse[]>();
  const split: Record<string, Split> = {};
  const kinds: Record<LoadKind, number> = { CM: 0, TD: 0, TP: 0, OTHER: 0 };
  const byTeacher = new Map<string, CohortLoad["teachers"][number]>();
  for (const load of loads) {
    for (const semester of load.semesters) semesters.set(semester.termId, [...(semesters.get(semester.termId) ?? []), ...semester.courses]);
    for (const [id, part] of Object.entries(load.split)) {
      split[id] ??= emptySplit();
      for (const bucket of BUCKETS) split[id][bucket] += part[bucket];
    }
    for (const kind of Object.keys(kinds) as LoadKind[]) kinds[kind] += load.kinds[kind];
    for (const teacher of load.teachers) {
      const key = teacher.teacherId || teacher.teacher.toLowerCase();
      const held = byTeacher.get(key) ?? { ...teacher, hours: 0 };
      held.hours += teacher.hours;
      byTeacher.set(key, held);
    }
  }
  return {
    cohortId,
    cohortName,
    semesters: [...semesters.entries()]
      .sort(([left], [right]) => termIds.indexOf(left) - termIds.indexOf(right))
      .map(([termId, courses]) => ({ termId, courses })),
    split,
    kinds,
    teachers: [...byTeacher.values()].sort((left, right) => right.hours - left.hours || left.teacher.localeCompare(right.teacher)),
  };
}

function kindOf(component: string): LoadKind {
  const said = component.trim().toUpperCase();
  return said === "CM" || said === "TD" || said === "TP" ? said : "OTHER";
}

/** Every line of the given semesters' cards, in the order the cards and their sets come. */
export function loadSections(
  cards: Card[],
  termIds: string[],
  teachers: ActiveTeacher[],
  programs: CoursePrograms = NO_COURSE_PROGRAMS,
): LoadSection[] {
  const byId = new Map(teachers.map((teacher) => [teacher.id, teacher]));
  const byName = new Map(teachers.map((teacher) => [teacher.fullName.trim().toLowerCase(), teacher]));
  const lines: LoadSection[] = [];
  for (const card of cards) {
    if (!termIds.includes(card.termId)) continue;
    const program = programmeOf(card.code, programs);
    for (const set of card.sets) {
      for (const row of set.rows.flatMap((entry) => rowsPerPart(entry))) {
        // A shared cell is one class however many sub-rows show it: counted on the first.
        if (row.sharedCell && !row.firstSubRow) continue;
        const section = row.section ? filled(row.section, set.course.request) : null;
        if (!section || section.retired) continue;
        const record = (section.teacherId && byId.get(section.teacherId)) || byName.get(section.teacher.trim().toLowerCase());
        const teacher = (section.teacherId ? byId.get(section.teacherId)?.fullName : "") || section.teacher;
        const group = subRowLabel(row.group.label, row.major?.program ?? "", (row.group.majors ?? []).length);
        const part = (row.parts ?? 1) > 1 ? ` · part ${row.partNumber ?? 1}` : "";
        lines.push({
          key: `${card.key}|${set.scope.id}|${row.group.id}|${row.major?.id ?? ""}|${section.part}`,
          termId: card.termId,
          cohortId: card.cohortId,
          cardKey: card.key,
          courseCode: card.code,
          courseName: card.name || card.code,
          program,
          label: `${set.scope.code} ${group}`.trim() + part,
          crn: section.crn.trim(),
          teacherId: record?.id ?? section.teacherId,
          chosenTeacherId: section.teacherId && byId.has(section.teacherId) ? section.teacherId : "",
          groupId: row.group.id,
          groupLabel: row.group.label,
          groupLevel: row.group.level ?? "",
          sectionName: `${card.name || card.code} G.${row.group.label}-${row.course.component || row.scope.code}`,
          teacher: teacher.trim(),
          status: staffStatusOf(record),
          kind: kindOf(row.course.component || row.scope.code),
          hours: Number(section.hours) || 0,
          students: Math.max(0, cardSeats(row).placed - (row.exempt ?? 0)),
        });
      }
    }
  }
  return lines;
}

/**
 * One block per cohort with anything planned in these semesters, in the cards' order.
 *
 * `keep` narrows it to the sections a search or the filters leave, and everything is then
 * counted on those alone — the split, the CM/TD/TP hours, each teacher's — so the figures
 * always describe the lines on the screen.
 */
export function cohortLoads(
  cards: Card[],
  termIds: string[],
  teachers: ActiveTeacher[],
  keep: (section: LoadSection) => boolean = () => true,
  programs: CoursePrograms = NO_COURSE_PROGRAMS,
): CohortLoad[] {
  const lines = loadSections(cards, termIds, teachers, programs).filter(keep);
  const cohorts = new Map<string, CohortLoad>();
  for (const card of cards) {
    if (!termIds.includes(card.termId)) continue;
    const sections = lines.filter((line) => line.cardKey === card.key);
    if (!sections.length) continue;
    const cohort =
      cohorts.get(card.cohortId) ??
      {
        cohortId: card.cohortId,
        cohortName: card.cohortName,
        semesters: [],
        split: {},
        kinds: { CM: 0, TD: 0, TP: 0, OTHER: 0 },
        teachers: [],
      };
    let semester = cohort.semesters.find((entry) => entry.termId === card.termId);
    if (!semester) {
      semester = { termId: card.termId, courses: [] };
      cohort.semesters.push(semester);
    }
    semester.courses.push({ card, coefficient: card.active?.coefficient ?? "", sections });
    cohorts.set(card.cohortId, cohort);
  }
  for (const cohort of cohorts.values()) {
    cohort.semesters.sort((left, right) => termIds.indexOf(left.termId) - termIds.indexOf(right.termId));
    const year = emptySplit();
    const byTeacher = new Map<string, CohortLoad["teachers"][number]>();
    for (const semester of cohort.semesters) {
      const split = emptySplit();
      for (const section of semester.courses.flatMap((course) => course.sections)) {
        split[bucketOf(section)] += section.hours;
        year[bucketOf(section)] += section.hours;
        cohort.kinds[section.kind] += section.hours;
        if (!section.teacher) continue;
        const key = section.teacherId || section.teacher.toLowerCase();
        const held = byTeacher.get(key) ?? { teacherId: section.teacherId, teacher: section.teacher, status: section.status, hours: 0 };
        held.hours += section.hours;
        byTeacher.set(key, held);
      }
      cohort.split[semester.termId] = split;
    }
    cohort.split.year = year;
    cohort.teachers = [...byTeacher.values()].sort((left, right) => right.hours - left.hours || left.teacher.localeCompare(right.teacher));
  }
  /*
   * All cohorts — the languages — on a line of its own after the years, counted once in
   * the department and in no year's figures. Its hours used to be Foundation Year's,
   * because the set sat on FYS's row.
   */
  return [...cohorts.values()].sort(
    (left, right) => Number(left.cohortId === ALL_COHORTS) - Number(right.cohortId === ALL_COHORTS),
  );
}

/** The department: every cohort's split added up, by semester and for the year. */
export function departmentSplit(cohorts: CohortLoad[], termIds: string[]): Record<string, Split> {
  const total: Record<string, Split> = Object.fromEntries([...termIds, "year"].map((id) => [id, emptySplit()]));
  for (const cohort of cohorts) {
    for (const [id, split] of Object.entries(cohort.split)) {
      for (const bucket of BUCKETS) total[id][bucket] += split[bucket];
    }
  }
  return total;
}

/** The department's CM, TD, TP and other hours: every cohort's added up. */
export function departmentKinds(cohorts: CohortLoad[]): Record<LoadKind, number> {
  const total: Record<LoadKind, number> = { CM: 0, TD: 0, TP: 0, OTHER: 0 };
  for (const cohort of cohorts) for (const kind of LOAD_KINDS) total[kind] += cohort.kinds[kind];
  return total;
}

/** Each teacher's hours over every cohort they teach in, most first, with the cohorts named. */
export function departmentTeachers(cohorts: CohortLoad[]): (CohortLoad["teachers"][number] & { cohorts: string[] })[] {
  const byTeacher = new Map<string, CohortLoad["teachers"][number] & { cohorts: string[] }>();
  for (const cohort of cohorts) {
    for (const teacher of cohort.teachers) {
      const key = teacher.teacherId || teacher.teacher.toLowerCase();
      const held = byTeacher.get(key) ?? { ...teacher, hours: 0, cohorts: [] };
      held.hours += teacher.hours;
      held.cohorts.push(cohort.cohortName);
      byTeacher.set(key, held);
    }
  }
  return [...byTeacher.values()].sort((left, right) => right.hours - left.hours || left.teacher.localeCompare(right.teacher));
}

/**
 * "16%" of a total, or "" when there is nothing to share. Whole percents, as the sheet
 * reads — and "<1%" for a share too small to round to one, which "0%" would read as none.
 */
export function shareOf(hours: number, total: number): string {
  if (total <= 0) return "";
  const percent = (hours / total) * 100;
  return hours > 0 && percent < 0.5 ? "<1%" : `${Math.round(percent)}%`;
}
