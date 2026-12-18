/**
 * The student record, the cohorts it can be put in, and a cohort's groups and CRNs.
 *
 * Our side holds a student id, a status and a cohort — nothing else. Names belong to the
 * registrar extension and stay in the browser, so nothing here ever sends one.
 */

import { apiFetch } from "@/services/http";
import type { Operation, WorkbookPreview } from "@/services/workbookReview";

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? "http://localhost:8000";

/**
 * All cohorts: the sets every cohort's students are placed in — the languages — and nobody's
 * cohort. LANG sat on Foundation Year's row until 17 Nov 2026 and went wherever FYS went;
 * it is this row's now, which holds sets and never students.
 */
export const ALL_COHORTS = "all-cohorts";

export type Cohort = {
  id: string;
  name: string;
  /** All cohorts: holds the sets every cohort shares, and no student of its own. */
  everyone?: boolean;
  term: string;
  notes: string;
  /**
   * What the cohort expects of its students, as the portal codes it: the majors and the
   * portal terms it spans, and a year level. Empty means no expectation on that count.
   */
  majors: string[];
  terms: string[];
  /** "BSc-L2" — what this cohort's sheet is called in the timetable workbook. */
  workbookTab: string;
  /** The number that workbook gives this cohort's first semester: 3 for Licence 2. */
  firstSemester: number;
  yearLevel: string;
  /**
   * What is always allowed outside our groups — sport, a language taught by another
   * department — as course codes ("ENGL-101") or subjects ("SPRT", every SPRT course).
   * A registration in anything else that is in no group of the student's is an *outside*
   * verdict of the register, until a coordinator approves it on their record.
   */
  allowedCodes: string[];
  /**
   * The Teams channels these students belong in, spelled as Teams spells them — their
   * year's and "SCEN Students". None means the cohort is not compared against the roster
   * sync at all.
   */
  teamsChannels?: string[];
  /** Its students in all, and in each semester by its id: L1 holds 109 in Semester 1 and in Semester 2. */
  memberCount: number;
  memberCounts?: Record<string, number>;
  scopeCount: number;
  createdAt: string;
  updatedAt: string;
};

export type CatalogueCourse = {
  id: string;
  code: string;
  name: string;
  component: string;
  /** What this course asks of the timetable, for every section of it in this set. */
  request: Request;
};

/**
 * What the timetable is asked for — said by a course, or by one section of it.
 *
 * The same eleven answers either way, because they are the same questions: how many hours
 * in all, spread how, for how many students, in what sort of room, avoiding what. A
 * course answers once for its whole set; a section answers for itself where it differs.
 */
export type Request = {
  /** An Active teacher's id, or "" when nobody has been chosen. */
  teacherId: string;
  hours: string;
  sessionsPerWeek: string;
  duration: string;
  weeks: string;
  anticipated: number;
  roomPref: string;
  dayPref: string;
  timePref: string;
  constraints: string;
  comments: string;
  /**
   * A slot on the Semester plan (18 Dec 2026): "no" for an internship, a project, a course taught
   * online; "yes", on a section only, timetabled where its course is not; "" for a course
   * timetabled, a section as its course.
   */
  timetabled: string;
};

export const EMPTY_REQUEST: Request = {
  teacherId: "",
  hours: "",
  sessionsPerWeek: "",
  duration: "",
  weeks: "",
  anticipated: 0,
  roomPref: "",
  dayPref: "",
  timePref: "",
  constraints: "",
  comments: "",
  timetabled: "",
};

/**
 * One stretch of a section's teaching: a CRN, and everything asked of that row.
 *
 * `part` is 1 for a section taught by one person from the first week to the last, which is
 * nearly all of them. A course handed from one professor to another at mid-semester is
 * published by the registrar as a CRN per half, and carries a part for each.
 */
export type SectionPart = Request & {
  part: number;
  crn: string;
  teacher: string;
  /** Marked rather than deleted: the fill skips it and the workbook says so. */
  retired: boolean;
  /** Whose cell this is: a sub-row's, or the whole group's when blank. */
  majorId: string;
  /** A sub-row's word that it is not taught this course at all. */
  notTaught: boolean;
};

/**
 * One section: what one group holds for one course.
 *
 * The first part's fields stand at the top level and `parts` lists every one of them, the
 * first included. A section with one part therefore reads exactly as it did before parts
 * existed — which is why nothing that shows a section's CRN or teacher had to change to go
 * on being right about it. Anything that needs EVERY CRN of a section — what a student is
 * expected to be registered in, whose hours these are, what the registrar is asked about —
 * reads `parts`.
 */
export type Section = SectionPart & {
  parts: SectionPart[];
  /**
   * How many of the group's students do not take this course — see `Exemption`.
   *
   * On the section rather than on the group: they are still in the group and still take
   * everything else in the set, so it is this one class that teaches fewer, and this one
   * room that can be booked smaller.
   */
  exempt: number;
};

export const EMPTY_PART: SectionPart = { ...EMPTY_REQUEST, part: 1, crn: "", teacher: "", retired: false, majorId: "", notTaught: false };

/**
 * An empty section, whose `parts` is deliberately EMPTY rather than a list of one.
 *
 * Because this is spread — `{ ...EMPTY_SECTION, crn, retired }` — and a `parts` holding a
 * copy of the blank part would survive that spread untouched, so the section would say one
 * thing at the top level and the opposite in its own list. `partsOf` treats an empty list
 * as "this object is its own only part", which makes every such spread self-consistent.
 */
export const EMPTY_SECTION: Section = { ...EMPTY_PART, parts: [], exempt: 0 };

/**
 * Every part of a section, in order.
 *
 * A section the server built always carries at least one. Anything else — a section built
 * by hand, or one from a caller that predates parts — is its own only part, which is what
 * an empty or absent `parts` means here.
 */
export function partsOf(section: SectionPart | Section | null | undefined): SectionPart[] {
  if (!section) return [];
  const parts = (section as Section).parts;
  return parts?.length ? parts : [section];
}

/**
 * One sub-row of a group: a major it holds, in the registrar's words, with its seats.
 *
 * A group with sub-rows is one thing a student is placed in — once — and under it each
 * major has its own seats and its own reading of the cells: a CRN of its own for a course,
 * or "not taught" it. A mutualized lecture is one shared cell under both. A group with no
 * sub-rows is exactly what a group was, which is every group in Foundation Year.
 */
export type CatalogueMajor = {
  id: string;
  program: string;
  seats: number;
  /** How many sit on this sub-row. */
  assigned: number;
};

export type CatalogueGroup = {
  id: string;
  label: string;
  /** The seats: what the sub-rows add up to, or the group's own number when it has none. */
  capacity: number;
  note: string;
  /** For a group of a nested set: the first group of the parent set it goes with. */
  parentGroupId: string;
  /**
   * Every group of the parent set it goes with: Philosophy 2 with TD 2 and TD 3. A student
   * in one of those may sit here. Absent from older readings, which said `parentGroupId`.
   */
  parentGroupIds?: string[];
  /**
   * The major this group takes first, in the registrar's words — L1's TD 3, opened for the
   * physicists. A preference, not a wall: others sit here once the rest are full.
   */
  firstFor?: string;
  /**
   * A shared (All cohorts) group's level in the requisition form's words: "Foundation Year",
   * "L1". Blank until set, and for a cohort's own groups, which take its year. Absent from
   * older readings.
   */
  level?: string;
  /** The majors this group holds. Empty for a group that is one thing for everybody. */
  majors?: CatalogueMajor[];
  /** `major id -> course id -> section`: a sub-row's own cells, over the shared ones in `crns`. */
  byMajor?: Record<string, Record<string, Section>>;
  /** The groups this one must be scheduled at the same hour as. Ids, any set of the cohort. */
  parallelWith?: string[];
  /** Groups it must never meet at the same time as, any set of the semester; kept on both (18 Dec 2026). */
  notWith?: string[];
  /** How many of the cohort's students sit in this group. */
  assigned: number;
  /** course id -> the section that group holds for it. */
  crns: Record<string, Section>;
};

/** A group set is plain — numbered across whatever courses it carries — or nested inside another. */
export type ScopeKind = "shared" | "nested";

/** A block of components taught in parallel groups — Foundation Year TD, Languages A1. */
export type CatalogueScope = {
  id: string;
  code: string;
  name: string;
  note: string;
  /** The Student Hub semester this block belongs to. */
  termId?: string;
  kind: ScopeKind;
  /** For a nested set, the set it sits inside. */
  parentScopeId: string;
  /**
   * True for a set the whole department shares. Languages are the case: A1-G1 holds
   * first, second and third years at once, because the level decides the group and the
   * degree does not. Such a set takes any student, and counts all of them.
   */
  openToAll: boolean;
  /**
   * Whose row this is. A shared set has to live under some cohort and belongs to none of
   * them, so a page asking for the shared sets too can tell them apart from its own.
   */
  cohortId?: string;
  /** The student tab this block's column lives on in the workbook it came from. */
  tab?: string;
  /** What that column is called there: "TD group", "Readiness group". */
  groupColumn?: string;
  /** Which column it was, so blocks sharing a tab come back in the order they were in. */
  columnIndex?: number;
  courses: CatalogueCourse[];
  groups: CatalogueGroup[];
};

export type Catalogue = { scopes: CatalogueScope[] };

/** One cohort's catalogue, with the cohort named, as the cards page reads them all at once. */
export type CohortCatalogue = Catalogue & { cohort: { id: string; name: string; term: string } };

export async function fetchCourseCards(): Promise<CohortCatalogue[]> {
  return (await request<{ cohorts: CohortCatalogue[] }>(`${BASE}/course-cards`)).cohorts;
}

const BASE = "/api/v1/student-database";

async function readError(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { detail?: unknown };
    if (typeof body.detail === "string" && body.detail.trim()) return body.detail;
  } catch {
    // fall through to the generic message
  }
  return "That could not be saved. Try again in a moment.";
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await apiFetch(`${API_BASE_URL}${path}`, init);
  if (!response.ok) throw new Error(await readError(response));
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

function send<T>(path: string, method: string, body: unknown, signal?: AbortSignal): Promise<T> {
  return request<T>(path, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
}

export async function fetchCohorts(): Promise<Cohort[]> {
  return (await request<{ cohorts: Cohort[] }>(`${BASE}/cohorts`)).cohorts;
}

/** The cohorts and, after them, All cohorts: for the pages the shared sets are set up on. */
export async function fetchCohortsWithAll(): Promise<Cohort[]> {
  return (await request<{ cohorts: Cohort[] }>(`${BASE}/cohorts?with_all=true`)).cohorts;
}

export type CohortInput = {
  name: string;
  term?: string;
  notes?: string;
  majors?: string[];
  terms?: string[];
  yearLevel?: string;
  workbookTab?: string;
  firstSemester?: number;
  allowedCodes?: string[];
  /**
   * Left out, the server keeps the channels as they are; [] clears them. Deliberately not
   * in `COHORT_DEFAULTS`: a default would blank them on every save that did not name them.
   */
  teamsChannels?: string[];
};

const COHORT_DEFAULTS = {
  term: "",
  notes: "",
  majors: [],
  terms: [],
  yearLevel: "",
  workbookTab: "",
  firstSemester: 0,
  allowedCodes: [],
};

/**
 * Whether a cohort's allowed list covers a course — the same reading the register makes.
 *
 * An entry is a whole code ("SPRT-101") or a subject ("SPRT", which covers every SPRT
 * course).
 */
export function allows(allowed: string[], courseCode: string): boolean {
  const code = courseCode.trim().toUpperCase();
  if (!code) return false;
  const subject = code.split("-", 1)[0];
  return allowed.some((entry) => entry === code || entry === subject);
}

export function createCohort(input: CohortInput): Promise<Cohort> {
  return send<Cohort>(`${BASE}/cohorts`, "POST", { ...COHORT_DEFAULTS, ...input });
}

export function updateCohort(cohortId: string, input: CohortInput): Promise<Cohort> {
  return send<Cohort>(`${BASE}/cohorts/${cohortId}`, "PATCH", { ...COHORT_DEFAULTS, ...input });
}

/** What counts as a discrepancy between the portal and a cohort. Shared by every coordinator. */
export type DiscrepancyRule = {
  id: string;
  field: string;
  kind: "changed" | "changed_to" | "is" | "is_not" | "differs" | "belongs";
  values: string[];
  /** The cohort the rule is for; empty for every cohort. */
  cohortId: string;
};

export async function fetchDiscrepancyRules(): Promise<DiscrepancyRule[]> {
  // The full API address, like every other call here: a relative path reaches the
  // dev server in local development and comes back as index.html.
  const response = await apiFetch(`${API_BASE_URL}${BASE}/discrepancy-rules`);
  if (!response.ok) throw new Error("The rules could not be loaded.");
  return ((await response.json()) as { rules: DiscrepancyRule[] }).rules;
}

/** The whole set, replaced: the page edits them as one list. */
export async function saveDiscrepancyRules(
  rules: Omit<DiscrepancyRule, "id">[] | DiscrepancyRule[],
): Promise<DiscrepancyRule[]> {
  return (await send<{ rules: DiscrepancyRule[] }>(`${BASE}/discrepancy-rules`, "PUT", { rules })).rules;
}

export function deleteCohort(cohortId: string): Promise<void> {
  return request<void>(`${BASE}/cohorts/${cohortId}`, { method: "DELETE" });
}

/** What removing a cohort from one semester would take with it, counted before anybody asks. */
export type SemesterReach = {
  termId: string;
  /** Its students that semester. */
  members: number;
  sets: { code: string; openToAll: boolean; groups: number; placements: number; others: number }[];
  groups: number;
  placements: number;
  /** Placements of OTHER cohorts' students in its sets — the languages, open to every cohort. */
  othersPlacements: number;
  /** Its students' placements in ANOTHER cohort's set that semester — the languages — which go when they leave it. */
  sharedSets: string[];
  sharedPlacements: number;
  /** The other semesters it still holds students, sets or placements in, by id. */
  otherSemesters: string[];
};

export function fetchSemesterReach(cohortId: string, termId: string): Promise<SemesterReach> {
  return request<SemesterReach>(`${BASE}/cohorts/${cohortId}/semester-reach?termId=${encodeURIComponent(termId)}`);
}

/** The cohort out of one semester — its students and its sets there — and out of no other. */
export function removeCohortFromSemester(cohortId: string, termId: string): Promise<SemesterReach> {
  return send<SemesterReach>(`${BASE}/cohorts/${cohortId}/remove-from-semester`, "POST", { termId });
}

/**
 * The sets this cohort's students are taught in.
 *
 * The sets open to every cohort — the languages — come by default, and `ownOnly` leaves
 * them out. The default used to be the other way round and was the wrong way round: a
 * reader that forgot to ask for them reported the cohort as though its students took no
 * language at all, which went wrong three times before the default was flipped.
 *
 * `ownOnly` is for a cohort's own paperwork rather than its students: the course cards and
 * the timetable workbook, both of which would otherwise carry the languages four times over.
 */
export function fetchCatalogue(cohortId: string, termId?: string, ownOnly = false): Promise<Catalogue> {
  // A cohort's blocks are defined per semester, so asking without one would show both
  // semesters' "TD" at once, meaning different things.
  const query = new URLSearchParams();
  if (termId) query.set("term_id", termId);
  // The sets open to every cohort as well — the department's, not this cohort's.
  if (ownOnly) query.set("own_only", "true");
  const asked = query.toString();
  return request<Catalogue>(`${BASE}/cohorts/${cohortId}/catalogue${asked ? `?${asked}` : ""}`);
}

export type PlacementReport = {
  assigned: number;
  /** Ids the block's cohort does not hold. They were not placed. */
  skipped: string[];
};

/**
 * Put students in one group of one block, or take them out of it with a null group.
 *
 * A student holds at most one group per block, so this replaces rather than adds — which
 * is what makes their enrolment the union of their blocks rather than a pile of history.
 */
export function assignStudents(
  scopeId: string,
  studentIds: string[],
  groupId: string | null,
  /** The sub-row each takes, where the group has sub-rows: `student id -> major id`. */
  majors: Record<string, string> = {},
): Promise<PlacementReport> {
  return send<PlacementReport>(`${BASE}/scopes/${scopeId}/assignments`, "PUT", { studentIds, groupId, majors });
}

/**
 * Write a whole fill — `group id -> student ids` — in one go, all of it or none of it.
 *
 * The fill was planned in the browser, where the names and programmes it ordered by are
 * held; only ids and group ids travel.
 */
export function placeStudents(
  scopeId: string,
  placements: Record<string, string[]>,
  /** The sub-row each student takes in the group they were put in. */
  majors: Record<string, string> = {},
): Promise<PlacementReport> {
  return send<PlacementReport>(`${BASE}/scopes/${scopeId}/placements`, "PUT", { placements, majors });
}

/** Who is in which group, as `{student id: {scope id: group id}}`. */
/**
 * The student ids this cohort's own records claim, which is not who its assignments name.
 *
 * An assignment is filed under the cohort that owns the SET, so a set open to every cohort
 * — the languages — files every language student in the department under whichever cohort
 * happens to hold that set. Anything asking "who is in this cohort" has to ask the records,
 * not the placements.
 */
/** A cohort's students — in one semester when `termId` is said, else in any. */
export async function fetchMemberIds(cohortId: string, termId = ""): Promise<Set<string>> {
  const term = termId ? `?term=${encodeURIComponent(termId)}` : "";
  const payload = await request<{ members: { studentId: string }[] }>(`${BASE}/cohorts/${cohortId}/members${term}`);
  return new Set(payload.members.map((member) => member.studentId));
}

/**
 * Which of a cohort's members the Teams roster sync last saw outside one of its channels.
 *
 * `known` is false whenever there is no answer to give — the sync never reported, or its
 * last reading had no channel by that name — and `reason` says which, because "nobody is
 * missing" and "we have never been told" would otherwise look alike.
 */
export type TeamsChannelCheck = {
  known: boolean;
  reason: "" | "no_channel" | "never_synced" | "channel_not_in_sync";
  /** The channel as the cohort names it. */
  channel: string;
  /** How many addresses the reading listed for the channel. Only when known. */
  listed?: number;
  missing: { studentId: string; address: string }[];
  /** When the reading was taken, as the sync said. Only when known. */
  syncedAt?: string;
};

/** A cohort's channels checked one by one, and the channels a cohort could be given. */
export type TeamsCheck = {
  /** When the last reading was taken; "" when the sync has never reported. */
  syncedAt: string;
  /** Every channel the last reading holds — what the cohort's settings offer. */
  offered: string[];
  /** One per channel the cohort names, in its order. */
  channels: TeamsChannelCheck[];
};

/** Which of a cohort's members Teams did not list, in one semester when `termId` is said. */
export function fetchTeamsCheck(cohortId: string, termId = ""): Promise<TeamsCheck> {
  const term = termId ? `?term=${encodeURIComponent(termId)}` : "";
  return request<TeamsCheck>(`${BASE}/cohorts/${cohortId}/teams-check${term}`);
}

/**
 * Every cohort's placements together, `student id -> {scope id: group id}`. A placement is
 * filed under its student's own cohort, so this is every student's every group — what a
 * fill of All cohorts' sets needs to keep its candidates off the hours they already have.
 */
export async function everyCohortsAssignments(): Promise<Record<string, Record<string, string>>> {
  const cohorts = await fetchCohorts();
  const reads = await Promise.all(cohorts.map((cohort) => fetchAssignments(cohort.id)));
  const merged: Record<string, Record<string, string>> = {};
  for (const read of reads) {
    for (const [student, placed] of Object.entries(read)) merged[student] = { ...(merged[student] ?? {}), ...placed };
  }
  return merged;
}

export async function fetchAssignments(cohortId: string): Promise<Record<string, Record<string, string>>> {
  const payload = await request<{ assignments: Record<string, Record<string, string>> }>(
    `${BASE}/cohorts/${cohortId}/assignments`,
  );
  return payload.assignments;
}

/** Which sub-row each placement took, as `{student id: {scope id: major id}}`; only the ones that took one. */
export async function fetchAssignmentMajors(cohortId: string): Promise<Record<string, Record<string, string>>> {
  const payload = await request<{ majors?: Record<string, Record<string, string>> }>(
    `${BASE}/cohorts/${cohortId}/assignments`,
  );
  return payload.majors ?? {};
}

/**
 * What one workbook would change, without changing any of it.
 *
 * One file, both halves: the Reference sheet says what the blocks are, the student tabs say
 * who is in them. They were two uploads and are one, because they were always one document.
 */
export function previewWorkbook(
  cohortId: string,
  termId: string,
  file: File,
): Promise<WorkbookPreview> {
  const body = new FormData();
  body.set("term_id", termId);
  body.set("workbook", file);
  return request<WorkbookPreview>(`${BASE}/cohorts/${cohortId}/workbook/preview`, {
    method: "POST",
    body,
  });
}

export type WorkbookApplied = {
  courses: number;
  groups: number;
  cells: number;
  placements: number;
};

/** Carry out the rows that were ticked, and only those. */
export function applyWorkbook(
  cohortId: string,
  termId: string,
  operations: Operation[],
): Promise<WorkbookApplied> {
  return send<WorkbookApplied>(`${BASE}/cohorts/${cohortId}/workbook/apply`, "POST", {
    termId,
    operations,
  });
}

export function addScope(
  cohortId: string,
  input: {
    code: string;
    name?: string;
    note?: string;
    termId?: string;
    kind?: ScopeKind;
    parentScopeId?: string;
    openToAll?: boolean;
  },
): Promise<{ id: string }> {
  // The semester matters: a block added without one is invisible to the page that made it.
  return send<{ id: string }>(`${BASE}/cohorts/${cohortId}/scopes`, "POST", {
    name: "",
    note: "",
    termId: "",
    ...input,
  });
}

export function updateScope(
  scopeId: string,
  input: { code: string; name: string; note: string; kind?: ScopeKind; parentScopeId?: string; openToAll?: boolean },
): Promise<void> {
  return send<void>(`${BASE}/scopes/${scopeId}`, "PATCH", input);
}

/**
 * One place up or down the order a cohort's sets are read in.
 *
 * Which is the order Groups & CRNs draws them in, and the order the workbooks write them,
 * because everything downstream takes the catalogue's word for it.
 */
export function moveScope(scopeId: string, by: -1 | 1): Promise<void> {
  return send<void>(`${BASE}/scopes/${scopeId}/move`, "POST", { by });
}

/** What carrying a set into another semester made there. */
export type CarriedSet = { scopeId: string; courses: number; groups: number; exemptions: number };

/** The exemptions carrying a set would bring, by reason, and how many stay behind. */
export type CarryPreview = { exemptions: number; reasons: { reason: string; count: number }[]; stayBehind: number };

export function fetchCarryPreview(scopeId: string, termId: string): Promise<CarryPreview> {
  return request<CarryPreview>(`${BASE}/scopes/${scopeId}/carry-preview?termId=${encodeURIComponent(termId)}`);
}

/** The set made again in another semester: courses, groups and — when asked — exemptions; not CRNs or placements. */
export function carryScope(scopeId: string, termId: string, exemptions = true): Promise<CarriedSet> {
  return send<CarriedSet>(`${BASE}/scopes/${scopeId}/carry`, "POST", { termId, exemptions });
}

export function deleteScope(scopeId: string): Promise<void> {
  return request<void>(`${BASE}/scopes/${scopeId}`, { method: "DELETE" });
}

export function addCourse(
  scopeId: string,
  input: { code: string; name?: string; component?: string },
): Promise<{ id: string }> {
  return send<{ id: string }>(`${BASE}/scopes/${scopeId}/courses`, "POST", {
    name: "",
    component: "",
    ...input,
  });
}

export function deleteCourse(courseId: string): Promise<void> {
  return request<void>(`${BASE}/courses/${courseId}`, { method: "DELETE" });
}

/** The groups of the parent set a group goes with, whichever way the reading said it. */
export function parentsOf(group: Pick<CatalogueGroup, "parentGroupId" | "parentGroupIds">): string[] {
  if (group.parentGroupIds?.length) return group.parentGroupIds;
  return group.parentGroupId ? [group.parentGroupId] : [];
}

/**
 * Whether a student holding `theirs` in the set a group's set is linked to may sit in it: one of
 * the groups it goes with, or any at all when it goes with none (user, 18 Dec 2026: TD-RDNS 4 goes
 * with TD 1, 2 and 4, while TD-RDNS 1–3 take anybody). Left empty used to mean nobody.
 */
export function goesWith(group: Pick<CatalogueGroup, "parentGroupId" | "parentGroupIds">, theirs: string | undefined): boolean {
  const parents = parentsOf(group);
  return parents.length === 0 || (Boolean(theirs) && parents.includes(theirs ?? ""));
}

export function addGroup(
  scopeId: string,
  input: { label: string; capacity?: number; note?: string; parentGroupId?: string; parentGroupIds?: string[]; firstFor?: string },
): Promise<{ id: string }> {
  return send<{ id: string }>(`${BASE}/scopes/${scopeId}/groups`, "POST", {
    capacity: 0,
    note: "",
    ...input,
  });
}

export function updateGroup(
  groupId: string,
  input: {
    label: string;
    capacity: number;
    note: string;
    parentGroupId?: string;
    parentGroupIds?: string[];
    firstFor?: string;
    parallelWith?: string[];
    /** Left out, the group keeps its level; "" clears it. */
    level?: string;
    /** Left out, the group keeps them; the server keeps the other side in step. */
    notWith?: string[];
  },
): Promise<void> {
  return send<void>(`${BASE}/groups/${groupId}`, "PATCH", input);
}

export function deleteGroup(groupId: string): Promise<void> {
  return request<void>(`${BASE}/groups/${groupId}`, { method: "DELETE" });
}

export function updateCourse(
  courseId: string,
  input: { code: string; name: string; component: string },
): Promise<void> {
  return send<void>(`${BASE}/courses/${courseId}`, "PATCH", input);
}

/** One more sub-row on a group: a major it holds, and how many seats it has for it. */
export function addMajor(groupId: string, input: { program: string; seats?: number }): Promise<{ id: string }> {
  return send<{ id: string }>(`${BASE}/groups/${groupId}/majors`, "POST", { seats: 0, ...input });
}

export function updateMajor(majorId: string, input: { program: string; seats: number }): Promise<void> {
  return send<void>(`${BASE}/majors/${majorId}`, "PATCH", input);
}

/** Take a sub-row off. Its own cells go; the students on it stay in the group, on no sub-row. */
export function removeMajor(majorId: string): Promise<void> {
  return request<void>(`${BASE}/majors/${majorId}`, { method: "DELETE" });
}

/** "MATH - Mathematics" as the registrar spells it → "Mathematics", for a label. */
export function shortProgram(program: string): string {
  const parts = program.split(" - ");
  return (parts.length > 1 ? parts.slice(1).join(" - ") : program).trim();
}

/**
 * The section a student on one sub-row is taught for a course: the sub-row's own cell
 * over the group's shared one. Null when there is none, or when the sub-row is not taught
 * the course at all — which is what a cell marked `notTaught` says.
 */
export function sectionFor(group: CatalogueGroup, majorId: string, courseId: string): Section | null {
  const own = majorId ? group.byMajor?.[majorId]?.[courseId] : undefined;
  if (own) return own.notTaught ? null : own;
  return group.crns[courseId] ?? null;
}

/**
 * What the course asks of the timetable, as against what each of its sections asks.
 *
 * Nothing is pushed into the sections: they keep whatever they say, blank included, and
 * the workbook is where a blank is answered by the course's own line.
 */
export function updateCourseRequest(courseId: string, input: Request): Promise<void> {
  return send<void>(`${BASE}/courses/${courseId}/request`, "PATCH", input);
}

/**
 * Everything the workbook says about one PART of a section but its CRN, which setGroupCrn
 * sets. Part 1 unless said otherwise, which is the section itself for all but a handover.
 */
export function updateSection(
  groupId: string,
  courseId: string,
  input: Omit<SectionPart, "crn" | "teacher" | "part" | "majorId" | "notTaught"> & { part?: number; majorId?: string },
): Promise<void> {
  return send<void>(`${BASE}/groups/${groupId}/courses/${courseId}`, "PATCH", { part: 1, majorId: "", ...input });
}

/**
 * One part of one cell. An empty CRN clears that part, not the whole section.
 *
 * `majorId` names the sub-row the cell belongs to — blank is the whole group's — and
 * `notTaught` is a sub-row's word that it is not taught the course at all.
 */
export function setGroupCrn(
  groupId: string,
  courseId: string,
  input: { crn: string; teacher?: string; part?: number; majorId?: string; notTaught?: boolean },
): Promise<{ saved: boolean; teacherId?: string } | undefined> {
  // `teacherId`: the teacher a CRN entered on a section nobody teaches brought from its old group (16 Dec 2026).
  return send<{ saved: boolean; teacherId?: string } | undefined>(`${BASE}/groups/${groupId}/courses/${courseId}`, "PUT", {
    teacher: "",
    part: 1,
    majorId: "",
    notTaught: false,
    ...input,
  });
}

/**
 * A student who is in the group and does not take one of the courses its set teaches.
 *
 * Credit from elsewhere, a course already passed, a waiver. Held on the server and not as
 * a dismissed warning, because a dismissal lives in one browser: this is the department's
 * decision and the next person to open the page has to see it.
 */
export type Exemption = {
  studentId: string;
  courseId: string;
  courseCode: string;
  scopeId: string;
  scopeCode: string;
  termId: string;
  reason: string;
};

/** One student's leave to take a course outside our groups, this term — signed and dated. */
export type Approval = {
  studentId: string;
  termCode: string;
  courseCode: string;
  note: string;
  approvedBy: string;
  approvedByName: string;
  approvedAt: string;
};

export async function fetchApprovals(studentId: string): Promise<Approval[]> {
  const answer = await request<{ approvals: Approval[] }>(`${BASE}/students/${encodeURIComponent(studentId)}/approvals`);
  return answer.approvals;
}

export function setApproval(studentId: string, termCode: string, courseCode: string, note = ""): Promise<Approval> {
  return send<Approval>(
    `${BASE}/students/${encodeURIComponent(studentId)}/approvals/${encodeURIComponent(termCode)}/${encodeURIComponent(courseCode)}`,
    "PUT",
    { note },
  );
}

export function clearApproval(studentId: string, termCode: string, courseCode: string): Promise<void> {
  return request<void>(
    `${BASE}/students/${encodeURIComponent(studentId)}/approvals/${encodeURIComponent(termCode)}/${encodeURIComponent(courseCode)}`,
    { method: "DELETE" },
  );
}

/**
 * One thing the server saw happen to a student: a cohort move, a placement or removal, a
 * registration that appeared or went, an approval made or undone. Signed where a
 * coordinator did it; unsigned where the registrar's pull did.
 */
export type HistoryLine = {
  id: string;
  kind: "cohort" | "placed" | "removed" | "registered" | "dropped" | "approved" | "unapproved";
  detail: {
    from?: string;
    to?: string;
    fromProgram?: string;
    program?: string;
    scopeCode?: string;
    /** The semester a placement or a cohort change was made in; missing on lines older than 10 Nov 2026. */
    termId?: string;
    termCode?: string;
    crn?: string;
    courseCode?: string;
  };
  author: string;
  authorName: string;
  at: string;
};

export async function fetchStudentHistory(studentId: string): Promise<HistoryLine[]> {
  const answer = await request<{ entries: HistoryLine[] }>(`${BASE}/students/${encodeURIComponent(studentId)}/history`);
  return answer.entries;
}

/**
 * The sentence a history line reads as, without its date or its signature — led by its
 * semester where the line knows it and `semesterName` can name it: a cohort is a year's,
 * and "TD: placed in 2" said nothing about which of its semesters.
 */
export function describeHistory(line: HistoryLine, semesterName: (termId: string) => string = () => ""): string {
  const said = sayHistory(line);
  const semester = line.detail.termId ? semesterName(line.detail.termId) : "";
  return semester ? `${semester} · ${said}` : said;
}

function sayHistory(line: HistoryLine): string {
  const { detail } = line;
  const group = (label?: string, program?: string) => [label, program ? `(${program})` : ""].filter(Boolean).join(" ");
  switch (line.kind) {
    case "cohort":
      if (!detail.to) return `Left ${detail.from || "their cohort"}`;
      return detail.from ? `Moved from ${detail.from} to ${detail.to}` : `Added to ${detail.to}`;
    case "placed":
      return detail.from
        ? `${detail.scopeCode}: moved from ${group(detail.from, detail.fromProgram)} to ${group(detail.to, detail.program)}`
        : `${detail.scopeCode}: placed in ${group(detail.to, detail.program)}`;
    case "removed":
      return `${detail.scopeCode}: taken out of ${group(detail.from, detail.fromProgram)}`;
    case "registered":
      return `Registered in ${detail.courseCode || "a course"} (${detail.crn})`;
    case "dropped":
      return `No longer registered in ${detail.courseCode || "a course"} (${detail.crn})`;
    case "approved":
      return `${detail.courseCode} approved outside the groups`;
    case "unapproved":
      return `Approval of ${detail.courseCode} withdrawn`;
  }
}

export async function fetchExemptions(cohortId: string): Promise<Exemption[]> {
  const answer = await request<{ exemptions: Exemption[] }>(`${BASE}/cohorts/${encodeURIComponent(cohortId)}/exemptions`);
  return answer.exemptions;
}

/** Every student's exemptions, for the tables that filter on what a student does not take. */
export async function fetchEveryExemption(): Promise<Exemption[]> {
  return (await request<{ exemptions: Exemption[] }>(`${BASE}/exemptions`)).exemptions;
}

export function setExemption(studentId: string, courseId: string, reason = ""): Promise<void> {
  return send<void>(`${BASE}/students/${encodeURIComponent(studentId)}/exemptions/${courseId}`, "PUT", { reason });
}

export function clearExemption(studentId: string, courseId: string): Promise<void> {
  return request<void>(`${BASE}/students/${encodeURIComponent(studentId)}/exemptions/${courseId}`, {
    method: "DELETE",
  });
}

/** A student's cohort in one semester: L1 in Semester 1, and L1 in Semester 2 once rolled over. */
export type StudentCohort = {
  id: string;
  name: string;
  /** When they were placed in it; empty for a placement made before this was kept. */
  since: string;
  /** The semester, by the app's id for it — the one a set names. */
  termId: string;
};

/**
 * One student, as our side knows them: an id, a status, and their cohort in each semester.
 *
 * A cohort is a year's — L1 — and holds its students semester by semester; a student is in
 * one cohort per semester. `cohorts` is every semester's; `cohortId`, `cohortName` and
 * `cohortSince` are the semester on screen's — see `inSemester` — so a page about one
 * semester reads a student as it always did.
 */
export type Student = {
  studentId: string;
  /** What the last full sync found. */
  status: "in_portal" | "not_in_portal";
  cohorts: StudentCohort[];
  cohortId: string | null;
  cohortName: string;
  /** When they were placed in that cohort; empty for a placement made before this was kept. */
  cohortSince: string;
  firstSeenAt: string;
  lastSeenAt: string;
  /** The blocks this student sits in, labelled — one entry per (semester, block). */
  /** `groupId` is what the Meets column joins on: a label cannot find a group's sections. */
  groups: {
    termId: string;
    scopeCode: string;
    groupLabel: string;
    /** The sub-row they took, as the registrar spells the programme; empty on a plain group. */
    major?: string;
    /** How many sub-rows the group has, so a label names theirs only where there is another. */
    subRows?: number;
    groupId?: string;
    /** A set open to every cohort — the languages — which a move may keep. */
    openToAll?: boolean;
    /** The cohort the placement is filed under: a move drops only the cohort it leaves. */
    cohortId?: string;
  }[];
};

/** Their cohort in one semester, if any. */
export function cohortIn(student: Pick<Student, "cohorts">, termId: string): StudentCohort | null {
  return student.cohorts.find((held) => held.termId === termId) ?? null;
}

/** Whether they are in this cohort — in one semester, or in any. */
export function isIn(student: Pick<Student, "cohorts">, cohortId: string, termId?: string): boolean {
  // All cohorts' sets take anybody a cohort holds that semester: Fill LANG offers them all.
  const whose = (held: StudentCohort) => cohortId === ALL_COHORTS || held.id === cohortId;
  return student.cohorts.some((held) => whose(held) && (termId === undefined || held.termId === termId));
}

/** The cohort a student is read as in when no semester is named: the one they joined last. */
export function latestCohort(cohorts: StudentCohort[]): StudentCohort | null {
  return [...cohorts].sort((left, right) => right.since.localeCompare(left.since) || left.name.localeCompare(right.name))[0] ?? null;
}

/** The student as one membership has them: `cohortId` and the rest are that membership. */
function seenAs<T extends Student>(student: T, held: StudentCohort | null): T {
  return { ...student, cohortId: held?.id ?? null, cohortName: held?.name ?? "", cohortSince: held?.since ?? "" };
}

/**
 * Students as one semester sees them: their cohort in it, or none.
 *
 * With no semester named, each reads as the cohort they joined last.
 */
export function inSemester<T extends Student>(students: T[], termId?: string): T[] {
  if (termId === undefined) return students.map((student) => seenAs(student, latestCohort(student.cohorts)));
  return students.map((student) => seenAs(student, cohortIn(student, termId)));
}

/**
 * Their groups and nothing of another semester, for a list about one semester.
 *
 * A student's groups are kept per set and a set is one semester's, but every list showed
 * all of them: in Semester 2, before anybody was placed there, each student still read as
 * "CM A · TD 1 · LANG A0-F1" — their Semester 1 groups, untagged, since one semester's
 * groups carry no semester name. So a new Semester 2 cohort looked as though it had
 * inherited them. With no semester named, nothing is taken away.
 */
export function withGroupsIn<T extends Student>(students: T[], termId?: string): T[] {
  if (!termId) return students;
  return students.map((student) => ({ ...student, groups: (student.groups ?? []).filter((group) => group.termId === termId) }));
}

/**
 * Students as one cohort has them — in one semester when it is named — for a page about
 * that cohort: a group's roster, a fill. Somebody not in it reads as in none.
 */
export function asMemberOf<T extends Student>(students: T[], cohortId: string, termId?: string): T[] {
  return students.map((student) => {
    const inTerm = student.cohorts.filter((held) => termId === undefined || held.termId === termId);
    // Read from All cohorts — a language group's roster — a student is in their own cohort.
    if (cohortId === ALL_COHORTS) return seenAs(student, latestCohort(inTerm));
    return seenAs(student, inTerm.find((held) => held.id === cohortId) ?? null);
  });
}

export type SyncReport = {
  seen: number;
  added: number;
  missing: number;
  syncedAt: string;
};

/**
 * A view: a named population, and the filter that fixes what it asks the portal.
 *
 * The filter is set when the view is made and never afterwards — that is what makes "no
 * longer in the portal" mean something, because the question has not changed underneath
 * the answer. A different question is a different view.
 */
export type StudentView = {
  id: string;
  name: string;
  description: string;
  filter: Record<string, string[]>;
  /** How many students this view still returns, and how many it has stopped returning. */
  held: number;
  gone: number;
  lastSyncedAt: string;
  /** Who ran that sync, by address, and by the name Settings gives them. */
  lastSyncedBy?: string;
  lastSyncedByName?: string;
  createdAt: string;
  updatedBy: string;
};

export async function fetchViews(): Promise<StudentView[]> {
  return (await request<{ views: StudentView[] }>(`${BASE}/views`)).views;
}

/** Administrators only: a new view fixes a population, and its filter cannot change. */
export function createView(input: {
  name: string;
  description?: string;
  filter: Record<string, string[]>;
}): Promise<StudentView> {
  return send<StudentView>(`${BASE}/views`, "POST", { description: "", ...input });
}

/** Administrators only: this takes the record of who the view returned with it. */
export function deleteView(viewId: string): Promise<void> {
  return request<void>(`${BASE}/views/${viewId}`, { method: "DELETE" });
}

/** The students, each read as the cohort they joined last until a page names its semester (`inSemester`). */
export async function fetchStudents(viewId = ""): Promise<Student[]> {
  const path = viewId ? `${BASE}/students?view=${encodeURIComponent(viewId)}` : `${BASE}/students`;
  const { students } = await request<{ students: Omit<Student, "cohortId" | "cohortName" | "cohortSince">[] }>(path);
  return inSemester(students.map((student) => ({ ...student, cohorts: student.cohorts ?? [], cohortId: null, cohortName: "", cohortSince: "" })));
}

/**
 * Tell the server which ids this view's filter just returned.
 *
 * A sync is a census of that view's population, so an id the view held and the pull did
 * not return has left it. Nothing else writes to a view's membership.
 */
export async function syncView(viewId: string, studentIds: string[], signal?: AbortSignal): Promise<SyncReport> {
  return send<SyncReport>(`${BASE}/views/${viewId}/sync`, "POST", { studentIds }, signal);
}

/**
 * Put students in a cohort for one semester, or out of theirs with null.
 *
 * A student is in one cohort per semester: this replaces their cohort of that semester
 * only. Moving somebody into L2 in Semester 2 leaves them in L1 in Semester 1, and their
 * Semester 1 groups with it.
 */
export async function setCohort(
  studentIds: string[],
  cohortId: string | null,
  /** The semester, by the app's id for it. */
  termId: string,
  /** Keep the placements in sets open to every cohort. The languages are not the cohort's. */
  keepShared = false,
): Promise<number> {
  const body = await send<{ moved: number }>(`${BASE}/students/cohort`, "POST", { studentIds, cohortId, termId, keepShared });
  return body.moved;
}

/** What rolling a cohort over did: the cohort, who joined it there, and who was already elsewhere. */
export type RollOver = { cohort: Cohort; added: number; skipped: string[] };

/**
 * Carry a cohort's students from one semester into another: L1's Semester 1 into its Semester 2.
 *
 * Nobody leaves the first semester, and their groups there stay. Rolling over again adds
 * whoever has joined since; a student already in another cohort of that semester is left
 * where they are, and named.
 */
export function rollOverCohort(cohortId: string, fromTermId: string, toTermId: string): Promise<RollOver> {
  return send<RollOver>(`${BASE}/cohorts/${cohortId}/roll-over`, "POST", { fromTermId, toTermId });
}

/**
 * A group nobody should be placed into any more.
 *
 * Retirement is recorded on the SECTION, not the group: a group of a set that carries
 * several courses holds one section per course, and retiring one of them says nothing
 * about the group. It is retired only when every section it holds is.
 *
 * The length guard is load-bearing, not defensive. `add_group` writes no sections at all,
 * so a group created a moment ago holds none — and `every()` over an empty list is true,
 * which would quietly hide every brand-new group from the fill and the placement dialog.
 */
export function groupIsRetired(group: Pick<CatalogueGroup, "crns">): boolean {
  // Down to the part: a group whose first half is retired and whose second half still runs
  // is a group that still teaches, and hiding it from the fill would strand its students.
  const parts = Object.values(group.crns ?? {}).flatMap((section) => partsOf(section));
  return parts.length > 0 && parts.every((part) => part.retired);
}
