/**
 * A semester planned by the department before the registrar books it.
 *
 * A plan holds the classes to place (one per CRN, with the hours asked for) and the series
 * each has been placed as: a weekday, an hour, a room, and the teaching weeks it repeats in.
 * The server works the dated classes out from the series and the semester's calendar, so
 * this side only ever draws `classes` and sends changes to `series`.
 */

import { apiFetch } from "@/services/http";
import { programCode } from "@/services/programmes";
import { minutesOf } from "@/services/weekSchedule";

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL ?? "http://localhost:8000";
const BASE = `${API_BASE_URL}/api/v1/plans`;

export type PlanSummary = {
  termCode: string;
  /** What the plan goes by as a semester of the app: "plan:262720". */
  semesterId: string;
  name: string;
  weekOne: string;
  weeks: number;
  /** The days part-time teachers' requisitions for the semester run; "" until set. Absent from an older server. */
  requisitionFrom?: string;
  requisitionTo?: string;
  sections: number;
  series: number;
};

export type Holiday = { date: string; label: string };

/**
 * A stretch of the semester binding everybody, beside the holidays: Ramadan, 8 Feb to 9 Mar.
 * Its days are the weekdays it covers, 1 being Monday. It carries any of four rules, each
 * optional, checked only for the classes dated inside it:
 *
 *   endsBy               the day ends by then: no class ends after it ("15:00")
 *   longest              no class longer, in minutes (90)
 *   blockFrom, blockTo   no classes between them ("12:15"–"12:45", the prayer); "" when off
 *   dailyMax             no teacher teaches more in a day, in minutes (240)
 *
 * and it may name teachers it is not for (`notFor`).
 *
 * A fifth rule changes the classes rather than checks them: `shorter`, a fixed cut per session
 * length (Ramadan, 7 Dec 2026) — a class that long, on a day of the period, ends that much earlier.
 *
 * A period from before there were four has only the hours with no classes.
 */
/** A teacher a period is not for: their Active teachers record, and their name as shown. */
export type PeriodTeacher = { id: string; name: string };

export type Period = {
  label: string;
  from: string;
  to: string;
  days: number[];
  endsBy?: string;
  longest?: number | null;
  blockFrom: string;
  blockTo: string;
  dailyMax?: number | null;
  /**
   * The teachers it is not for, whose classes it does not check: the department meeting binds
   * the full-time teachers, not the French teachers whose groups meet then (user, 2 Dec 2026).
   * Absent when it is for everybody.
   */
  notFor?: PeriodTeacher[];
  /**
   * The sessions it shortens, in minutes: `[{ length: 90, cut: 15 }]`, a 1h30 class ends 15 minutes
   * earlier. A length not listed is not cut. Absent when it shortens none. It shortens everybody's
   * classes, the teachers it is not for too: it says how long a class is, not a rule it is checked against.
   */
  shorter?: ShorterSession[];
  /** The icon it is shown by, chosen on the settings page by name: "moon-star" (7 Dec 2026). Absent for the clock. */
  icon?: string;
  /**
   * With `shorter`, the cohorts whose courses needn't make up what it takes (user, 9 Dec 2026:
   * Foundation Year doesn't). Their classes are shortened all the same; a course every one of whose
   * cohorts is here counts those sessions at their usual length. Absent when every course makes up.
   */
  noMakeUp?: PeriodCohort[];
};

/** A cohort a period names: its id, and its name as shown ("FYS"). */
export type PeriodCohort = { id: string; name: string };

/** Sessions this long are this much shorter in a period, both in minutes (7 Dec 2026). */
export type ShorterSession = { length: number; cut: number };

/** Where a class sits on Groups & CRNs: a group of a set of a cohort. */
export type Place = {
  cohortId: string;
  cohort: string;
  setId: string;
  /** The set's code: "TD", "CM", "LANG". */
  set: string;
  /** The set this one is nested in, if any: Philosophy tutorials inside the tutorials. */
  parentSetId: string;
  /** The languages: a set every cohort's students sit in. */
  openToAll: boolean;
  /** The set's only group, which every student of the cohort placed in it is in. */
  onlyGroup: boolean;
  groupId: string;
  group: string;
  /** For a group of a nested set: the parent set's groups it goes with. */
  parentGroupIds: string[];
  /** Groups to be scheduled at the same hour as this one, which so share no students. */
  parallelWith: string[];
  /** The sub-row it is for, when a major is taught the course apart from its group. */
  majorId: string;
  /** Whose majors it is for: the sub-rows it teaches, or the cohort's for a group with none. */
  majors: string[];
  /**
   * The groups it goes with in every set its set is linked to, at any depth, by set (18 Dec 2026):
   * TD-RDNS 4 goes with TD 4, which goes with CM A. Absent from a server older than this.
   */
  ancestors?: Record<string, string[]>;
  /** Groups it must never meet at the same time as, set on the Group schema (18 Dec 2026). */
  notWith?: string[];
};

/**
 * A class to place, as Groups & CRNs says it: a group of a set taught one of its courses.
 * The plan does not keep its own list; it is read from there each time the plan is opened.
 */
export type PlanSection = {
  id: string;
  crn: string;
  parentCrn: string;
  /** "MATH-002". */
  courseCode: string;
  /** As the department names it: "Elements of Calculus TD-G1". */
  title: string;
  ue: string;
  /** CM, TD, TP, Project. */
  component: string;
  /** Who it is for: ["L1"], or three years for a shared French group. */
  programmes: string[];
  /** "G1", "GA"; empty where the whole programme attends. */
  groupLabel: string;
  teacherName: string;
  /**
   * Their Active teachers record, when the section chose one: what their timetable wishes are
   * filed by. Empty for a name typed on the row and never chosen.
   */
  teacherId?: string;
  /** The hours asked for, where the request gives a number. */
  hours: number | null;
  /** The hours as the request wrote them: "60CM". */
  hoursSaid: string;
  /** How long one session lasts, as Groups & CRNs says it: "1.5". */
  duration: string;
  /** Every group it is taught to — more than one for a CRN that two cohorts share. */
  places: Place[];
  /** The Groups & CRNs cells it is, "group|course|sub-row|part": how a row there finds its class. */
  cells?: string[];
  /** Placed on the calendar but no longer on Groups & CRNs: it waits to be taken off. */
  gone: boolean;
  /**
   * Placed as a CRN that Groups & CRNs no longer has anywhere, cleared on its way to another group
   * (16 Dec 2026): kept with its placements until the CRN lands somewhere or is entered again.
   */
  crnKept?: boolean;
  /**
   * Needs no slot (18 Dec 2026): an internship, a project, a course taught online, marked so on
   * Groups & CRNs. Not among the classes still to place; placed anyway, it is shown like any other.
   */
  untimed?: boolean;
  comments: string;
  position: number;
  updatedAt: string;
  updatedBy: string;
};

/** What one week of a series can differ from the series by. */
export type Slot = {
  /** 1 is Monday. */
  weekday: number;
  startsAt: string;
  endsAt: string;
  room: string;
  /** Empty: the class's own teacher. */
  teacherName: string;
};

export type PlanSeries = Slot & {
  id: string;
  sectionId: string;
  weeks: number[];
  note: string;
  revision: number;
  moves: (Slot & { week: number })[];
  createdAt: string;
  createdBy: string;
  updatedAt: string;
  updatedBy: string;
};

/** One dated class, as the server works it out. */
export type PlanClass = Slot & {
  seriesId: string;
  sectionId: string;
  week: number;
  meetsOn: string;
  /** Changed on its own, apart from its series. */
  moved: boolean;
  /**
   * Ended earlier by a period with shorter sessions (Ramadan, 7 Dec 2026): its name, the minutes
   * taken off, and when the class ends as its series has it. `endsAt` is when it ends that day; a
   * change to the class is said in the series' own times, so the cut is never saved into them.
   */
  shortened?: { label: string; minutes: number; endsAt: string; icon?: string };
};

export type Plan = {
  termCode: string;
  semesterId: string;
  name: string;
  weekOne: string;
  weeks: number;
  /** The Mondays of the weeks without classes. */
  without: string[];
  holidays: Holiday[];
  /** Absent from a server older than the periods. */
  periods?: Period[];
  /** The days part-time teachers' requisitions for the semester run; "" until set (16 Dec 2026). */
  requisitionFrom?: string;
  requisitionTo?: string;
  updatedAt: string;
  updatedBy: string;
  sections: PlanSection[];
  series: PlanSeries[];
  classes: PlanClass[];
  /** Classes a holiday took away, with the holiday's name. */
  skipped: (PlanClass & { holiday: string })[];
};

export type PlanSettings = Pick<Plan, "name" | "weekOne" | "weeks" | "without" | "holidays" | "periods" | "requisitionFrom" | "requisitionTo">;

export type Scope = "one" | "following" | "all";

export type SeriesInput = Slot & { sectionId: string; weeks: number[]; note: string };

export type SeriesChanges = Partial<Slot> & { weeks?: number[]; note?: string };

async function answer<T>(response: Response): Promise<T> {
  if (!response.ok) {
    let detail = "That could not be saved. Try again in a moment.";
    try {
      const body = (await response.json()) as { detail?: unknown };
      if (typeof body.detail === "string" && body.detail.trim()) detail = body.detail;
    } catch {
      // the default sentence stands
    }
    throw new Error(detail);
  }
  return response.status === 204 ? (undefined as T) : ((await response.json()) as T);
}

function json(method: string, body: unknown): RequestInit {
  return { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
}

const at = (termCode: string) => `${BASE}/${encodeURIComponent(termCode)}`;

/** What a class from the plan's list carries when it is dragged onto the week. */
// Said as a clock says them, "2h45": the plan's, and since 15 Dec 2026 Teaching loads' and Active teachers'.
export { clockHours } from "@/services/clockHours";

export const SECTION_DRAG = "application/x-plan-section";

export async function fetchPlans(): Promise<PlanSummary[]> {
  return (await answer<{ plans: PlanSummary[] }>(await apiFetch(BASE))).plans;
}

export async function createPlan(termCode: string, name: string): Promise<Plan> {
  return answer(await apiFetch(BASE, json("POST", { termCode, name })));
}

/**
 * Move a Student Hub semester into Coordinator Tools, with its sets, students, weeks, pay
 * periods and short name, so it has the settings of a semester made here. The Hub is not
 * written to. An administrator's.
 */
export async function adoptSemester(termId: string, name: string): Promise<Plan> {
  return answer(await apiFetch(`${BASE}/adopt`, json("POST", { termId, name })));
}

/** Delete a semester made here and the classes placed in it; refused while a cohort has sets or students in it. */
export async function deletePlan(termCode: string): Promise<void> {
  return answer(await apiFetch(at(termCode), { method: "DELETE" }));
}

export async function fetchPlan(termCode: string): Promise<Plan> {
  return answer(await apiFetch(at(termCode)));
}

export async function settlePlan(termCode: string, settings: PlanSettings): Promise<Plan> {
  return answer(await apiFetch(`${at(termCode)}/settings`, json("PUT", settings)));
}

/** Take a class that is no longer on Groups & CRNs off the plan, with everywhere it was placed. */
export async function removeSection(termCode: string, sectionId: string): Promise<void> {
  return answer(await apiFetch(`${at(termCode)}/sections/${encodeURIComponent(sectionId)}`, { method: "DELETE" }));
}

/**
 * What a class's box calls its group, after the course code: "TD G1", "CM GA" — or, for one
 * of several parallel classes with no group of their own, its name ("French A0 F4"), since
 * "SCEN-101 · Language" eleven times over tells the eleven apart not at all. A class from
 * Groups & CRNs is called by its set and group, which is what its label already says: "TD 2".
 */
export function groupWords(section: PlanSection, parallel: boolean): string {
  if (section.places.length) return section.groupLabel;
  if (section.groupLabel) {
    return section.groupLabel.toUpperCase().startsWith(section.component.toUpperCase())
      ? section.groupLabel
      : `${section.component} ${section.groupLabel}`.trim();
  }
  return parallel ? section.title : section.component;
}

export async function placeClass(termCode: string, input: SeriesInput): Promise<PlanSeries> {
  return answer(await apiFetch(`${at(termCode)}/series`, json("POST", input)));
}

export async function changeClass(
  termCode: string,
  seriesId: string,
  change: { scope: Scope; week?: number; revision: number; changes: SeriesChanges },
): Promise<PlanSeries> {
  return answer(await apiFetch(`${at(termCode)}/series/${encodeURIComponent(seriesId)}`, json("PATCH", change)));
}

export async function removeClass(
  termCode: string,
  seriesId: string,
  remove: { scope: Scope; week?: number; revision: number },
): Promise<void> {
  const query = new URLSearchParams({ scope: remove.scope, revision: String(remove.revision) });
  if (remove.week !== undefined) query.set("week", String(remove.week));
  return answer(
    await apiFetch(`${at(termCode)}/series/${encodeURIComponent(seriesId)}?${query}`, { method: "DELETE" }),
  );
}

const LONGEST_SESSION = 8 * 60;
const pad = (value: number) => String(value).padStart(2, "0");

/**
 * When a class placed at `start` ends: one session as long as Groups & CRNs says, when it
 * says one number ("1.5"); `otherwise` when it says none, or two ("1, 2").
 */
export function endOf(section: PlanSection | undefined, start: string, otherwise: string): string {
  const said = section?.duration.trim() ?? "";
  const minutes = said ? Math.round(Number(said) * 60) : Number.NaN;
  if (!(minutes > 0 && minutes <= LONGEST_SESSION)) return otherwise;
  const end = Math.min(minutesOf(start) + minutes, 23 * 60 + 59);
  return `${pad(Math.floor(end / 60))}:${pad(end % 60)}`;
}

/** Hours of a class, from its two times. */
export function hoursOf(slot: Pick<Slot, "startsAt" | "endsAt">): number {
  return (minutesOf(slot.endsAt) - minutesOf(slot.startsAt)) / 60;
}

/** Hours placed for each class to place, holidays taken out. */
export function plannedHours(plan: Pick<Plan, "classes">): Map<string, number> {
  const held = new Map<string, number>();
  for (const entry of plan.classes) held.set(entry.sectionId, (held.get(entry.sectionId) ?? 0) + hoursOf(entry));
  return held;
}

/** "Weeks 1–5, 7, 9–14": a list of week numbers said the way a timetable says them. */
export function weeksSaid(weeks: number[]): string {
  if (!weeks.length) return "No weeks";
  const runs: string[] = [];
  let start = weeks[0];
  let previous = weeks[0];
  for (const week of [...weeks.slice(1), Number.NaN]) {
    if (week === previous + 1) {
      previous = week;
      continue;
    }
    runs.push(start === previous ? `${start}` : `${start}–${previous}`);
    start = week;
    previous = week;
  }
  return `${weeks.length === 1 ? "Week" : "Weeks"} ${runs.join(", ")}`;
}

/**
 * What a class is called in a box: its course and group, "MATH-002 · GA CM" — or, for a
 * class with no group of its own, its name, which says more than its type: "French A0 F4"
 * rather than eleven boxes reading "SCEN-101 · Language".
 */
export function sectionLabel(section: PlanSection | undefined): string {
  if (!section) return "A class";
  // A class from Groups & CRNs: its course, then its set and group, "MATH-002 · CM A".
  if (section.places.length) return [section.courseCode || section.title, section.groupLabel].filter(Boolean).join(" · ");
  if (!section.groupLabel) return section.title || section.courseCode;
  return [section.courseCode || section.title, `${section.groupLabel} ${section.component}`.trim()].filter(Boolean).join(" · ");
}

export const WEEKDAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/**
 * Whether the students of two groups of Groups & CRNs are the same ones, other ones, or may be.
 *
 * Said by how the sets are built, not by who has been placed yet, so it holds while a
 * semester is being planned:
 *
 *   - one group: the same students (a sub-row taught apart is the others' only when it is theirs,
 *     and two courses taught to other sub-rows of it are other students)
 *   - two groups of one set, or groups to be held at the same hour: never the same student
 *   - two cohorts: nobody in common, unless one of the sets is open to every cohort
 *   - two classes taught to majors none of which is the other's: nobody in common — FYS physics'
 *     TP and a maths-only TD-M (16 Dec 2026). A place naming no majors is everybody's.
 *   - a nested set's group and its parent set's: the same students when it goes with that group,
 *     none when it goes with another
 *   - two nested sets' groups going with groups of one parent set that have none in common: none
 *   - a set of one group holds the whole cohort, so its students are everybody's — unless it is
 *     nested, when it holds only its parent groups' students (FYS TP inside TD-P 1)
 *   - anything else — two sets that cut a cohort differently, a language group — may be
 */
export function studentsOf(a: Place, b: Place): "same" | "none" | "maybe" {
  // One group: its sub-rows taught apart, or courses taught to other sub-rows of it (L1's one lecture
  // group taught PHYS-119 for physics and MATH-160 for maths), are other students.
  if (a.groupId === b.groupId) return (a.majorId && b.majorId && a.majorId !== b.majorId) || !majorsMeet(a, b) ? "none" : "same";
  if (a.setId === b.setId || a.parallelWith.includes(b.groupId) || b.parallelWith.includes(a.groupId)) return "none";
  if (a.openToAll || b.openToAll) return "maybe";
  if (a.cohortId !== b.cohortId) return "none";
  if (!majorsMeet(a, b)) return "none";
  // One linked under the other's set, at any depth: by the groups of it that it goes with (18 Dec 2026).
  for (const [inner, outer] of [
    [a, b],
    [b, a],
  ]) {
    const held = inner.ancestors?.[outer.setId] ?? (inner.parentSetId === outer.setId ? inner.parentGroupIds : undefined);
    if (held?.length) return held.includes(outer.groupId) ? "same" : "none";
  }
  // Both linked under one set, however deep: none in common when they go with different groups of it.
  const above = a.ancestors ?? {};
  const theirs = b.ancestors ?? {};
  if (Object.keys(above).some((set) => above[set].length && theirs[set]?.length && !above[set].some((group) => theirs[set].includes(group)))) {
    return "none";
  }
  if (
    a.parentSetId &&
    a.parentSetId === b.parentSetId &&
    a.parentGroupIds.length &&
    b.parentGroupIds.length &&
    !a.parentGroupIds.some((group) => b.parentGroupIds.includes(group))
  ) {
    return "none";
  }
  const wholeCohort = (place: Place) => place.onlyGroup && !place.parentSetId;
  return wholeCohort(a) || wholeCohort(b) ? "same" : "maybe";
}

/**
 * Whether two places are taught to a major in common, by its code: a group with no sub-rows
 * says the cohort's codes ("MATH"), a sub-row its programme ("MATH - Mathematics"). A place
 * naming none — a shared set's — is everybody's.
 */
function majorsMeet(a: Place, b: Place): boolean {
  if (!a.majors.length || !b.majors.length) return true;
  const theirs = new Set(b.majors.map(programCode));
  return a.majors.some((major) => theirs.has(programCode(major)));
}

/**
 * Whether two classes may have students in common.
 *
 * For classes from Groups & CRNs, from how their sets and groups are built (`studentsOf`).
 *
 * Otherwise a guess, kept to what the labels can say. Two groups of the same course are
 * parallel — G1 and G2 of a tutorial, two French groups — unless one of them is for
 * everybody (the lecture beside its tutorials). Different courses share students when
 * either is for everybody, or both name the same group. A lecture group "GA" and a tutorial
 * "G1" are not counted: which tutorials sit under which lecture group is exactly what the
 * labels do not say.
 */
export function mayShareStudents(a: PlanSection, b: PlanSection): boolean {
  if (a.id === b.id) return false;
  if (a.places.length && b.places.length) {
    return a.places.some((one) => b.places.some((other) => studentsOf(one, other) !== "none"));
  }
  if (!a.programmes.some((programme) => b.programmes.includes(programme))) return false;
  if (a.courseCode && a.courseCode === b.courseCode) {
    return (!a.groupLabel) !== (!b.groupLabel) || (Boolean(a.groupLabel) && a.groupLabel === b.groupLabel);
  }
  return !a.groupLabel || !b.groupLabel || a.groupLabel === b.groupLabel;
}

/**
 * What a class collides with, among every class of the plan: the same teacher in two
 * places, the same room twice, and students who may be expected in both (see
 * `mayShareStudents`, which is why that one is said as "may").
 */
export type Clash = { kind: "teacher" | "room" | "students" | "apart"; with: PlanClass };

/**
 * Whether the Group schema keeps two places from meeting at once (user, 18 Dec 2026: Mathematics
 * Readiness 4 "Not at the same time as" TD 3): one's group, or a group it is nested under at any
 * depth — TD-M 3 holds TD 3's students — is among the other's, either way round.
 */
export function keptApart(a: Place, b: Place): boolean {
  const groupsOf = (place: Place) => [place.groupId, ...Object.values(place.ancestors ?? {}).flat()];
  const ofA = groupsOf(a);
  const ofB = groupsOf(b);
  return (a.notWith ?? []).some((group) => ofB.includes(group)) || (b.notWith ?? []).some((group) => ofA.includes(group));
}

export function clashesOf(plan: Plan): Map<PlanClass, Clash[]> {
  const sections = new Map(plan.sections.map((section) => [section.id, section]));
  const byDay = new Map<string, PlanClass[]>();
  for (const entry of plan.classes) {
    const list = byDay.get(entry.meetsOn) ?? [];
    list.push(entry);
    byDay.set(entry.meetsOn, list);
  }
  const found = new Map<PlanClass, Clash[]>();
  const note = (one: PlanClass, clash: Clash) => {
    const list = found.get(one) ?? [];
    if (!list.some((other) => other.kind === clash.kind && other.with === clash.with)) list.push(clash);
    found.set(one, list);
  };
  for (const day of byDay.values()) {
    for (let i = 0; i < day.length; i += 1) {
      for (let j = i + 1; j < day.length; j += 1) {
        const a = day[i];
        const b = day[j];
        if (a.sectionId === b.sectionId && a.seriesId === b.seriesId) continue;
        if (!(minutesOf(a.startsAt) < minutesOf(b.endsAt) && minutesOf(b.startsAt) < minutesOf(a.endsAt))) continue;
        const kinds: Clash["kind"][] = [];
        if (a.teacherName && a.teacherName.toLowerCase() === b.teacherName.toLowerCase()) kinds.push("teacher");
        if (a.room && a.room.toLowerCase() === b.room.toLowerCase()) kinds.push("room");
        const sa = sections.get(a.sectionId);
        const sb = sections.get(b.sectionId);
        // Kept apart on the Group schema: a clash of its own, said instead of "may share students".
        if (sa && sb && sa.places.some((one) => sb.places.some((other) => keptApart(one, other)))) kinds.push("apart");
        else if (sa && sb && mayShareStudents(sa, sb)) kinds.push("students");
        for (const kind of kinds) {
          note(a, { kind, with: b });
          note(b, { kind, with: a });
        }
      }
    }
  }
  return found;
}

/**
 * When a class drawn shortened by a period (Ramadan, 7 Dec 2026) ends as its series would have it,
 * for a time said on the calendar: moved or stretched there, it is saved at the full length its
 * shortened one comes from — a 1h15 Ramadan class dragged elsewhere is still a 1h30 class. A
 * length the period makes from none, or a class it doesn't shorten, is saved as said.
 */
/**
 * A change to a class a period shortens, with its usual end said along with it (9 Dec 2026): the
 * window and the calendar show a shortened class at its usual length, so it moves at that length —
 * one shortened by hand to the period's length (MATH-177's CM, saved at 1h45 in Ramadan) included,
 * which would otherwise keep the 1h45 it was saved at wherever it went. No change stays none.
 */
export function withUsualEnd(entry: Pick<PlanClass, "shortened">, changes: SeriesChanges, usualEnd: string): SeriesChanges {
  return entry.shortened && Object.keys(changes).length && !changes.endsAt ? { ...changes, endsAt: usualEnd } : changes;
}

export function uncutEnd(entry: Pick<PlanClass, "meetsOn" | "shortened">, startsAt: string, endsAt: string, periods: Period[] = []): string {
  if (!entry.shortened) return endsAt;
  const period = periods.find(
    (each) => each.label === entry.shortened?.label && each.shorter?.length && each.from <= entry.meetsOn && entry.meetsOn <= each.to,
  );
  const start = minutesOf(startsAt);
  const shown = minutesOf(endsAt) - start;
  const full = (period?.shorter ?? []).find((each) => each.length - each.cut === shown);
  if (!full) return endsAt;
  const end = start + full.length;
  return `${String(Math.floor(end / 60)).padStart(2, "0")}:${String(end % 60).padStart(2, "0")}`;
}
