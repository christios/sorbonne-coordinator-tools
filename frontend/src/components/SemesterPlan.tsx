import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CalendarCheck, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, Download, History, Plus, Search } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { ConfirmDialog } from "@/components/ConfirmDialog";
import { DropWeeksDialog, PlanClassDialog, ScopeDialog, type ClassDraft } from "@/components/PlanDialogs";
import { FilterMenu, FilterPills } from "@/components/PanelFilter";
import { PeriodMark } from "@/components/PeriodMark";
import { PlanPreferencesCard } from "@/components/PlanPreferencesCard";
import { PlanVersionsDialog, VersionBanner } from "@/components/PlanVersions";
import { ProgrammeFilterWarning } from "@/components/ProgrammeFilterWarning";
import { PlanWishesPanel, WISH_VIEWS, type WishView } from "@/components/PlanWishesPanel";
import { ScreenLoading } from "@/components/ScreenLoading";
import { TeachingWeek } from "@/components/SectionTimetable";
import { SemesterExport } from "@/components/SemesterExport";
import { SortMenu } from "@/components/SortMenu";
import { TableFilterBar } from "@/components/TableFilterBar";
import { Zoom } from "@/components/TimelineZoom";
import { usePageState } from "@/components/usePageState";
import { PLAN_FILTERS, PLAN_SEARCH, PLAN_WEEK } from "@/services/semesterPlanLink";
import { useCoursePrograms } from "@/components/useCoursePrograms";
import { WeekTimeline, type GhostJudgement, type GridSlot, type Shade } from "@/components/WeekTimeline";
import { useKeptNumber } from "@/services/keptNumber";
import { programCode } from "@/services/programmes";
import { COURSE_PROGRAMME, STUDENTS_MAJOR, withProgrammeColumn } from "@/services/coursePrograms";
import { optionsFor, type GridColumn } from "@/services/studentColumns";
import { applyFilters, applyFiltersSparing, type FilterColumn, type FilterModel } from "@/services/tableFilter";
import { HEIGHT, WIDTH } from "@/services/timelineZoom";
import { useRooms } from "@/services/rooms";
import {
  SECTION_DRAG,
  WEEKDAY_NAMES,
  changeClass,
  clashesOf,
  endOf,
  uncutEnd,
  withUsualEnd,
  clockHours,
  fetchPlan,
  fetchPlans,
  groupWords,
  placeClass,
  plannedHours,
  removeClass,
  removeSection,
  sectionLabel,
  weeksSaid,
  type Clash,
  type PlanClass,
  type PlanSection,
  type PlanSeries,
  type Scope,
  type SeriesChanges,
} from "@/services/semesterPlans";
import { downloadVersionWorkbook, planBrief } from "@/services/planBrief";
import { fetchPlanVersion, versionWhen } from "@/services/planVersions";
import type { SemesterExportInput } from "@/services/semesterPdf";
import type { WeeksFrom } from "@/services/timetableBrief";
import {
  DAY_NAMES,
  assignColors,
  formatDayAndMonth,
  formatRoom,
  isoToday,
  minutesOf,
  mondayOf,
  parseIsoDate,
  shiftWeek,
  toIsoDate,
  weekLabel,
  weekStartOf,
  type CalendarCourse,
  type PlacedSession,
} from "@/services/weekSchedule";
import { judgeSlot } from "@/services/planJudge";

import {
  classPlanOf,
  coursePlanDrift,
  examClasses,
  orderWords,
  fetchCoursePlans,
  layoutWords,
  lengthWords,
  notMadeUpCuts,
  proposedWeeks,
  sessionsOf,
  type CoursePlan,
  type NotMadeUpCut,
  type PlanDrift,
} from "@/services/coursePlans";
import { periodDates } from "@/services/semesterSettings";
import { checkWishes, describeBlock, fetchWishSemester, isoPlus, mondayOfIso, periodShades, shadingFor, shorterWords } from "@/services/teacherWishes";
import { ClockHours } from "@/components/ClockHours";

/** A class that breaks none of its teacher's preferences. */
const NOTHING_BROKEN: ReadonlySet<string> = new Set();

/** "09:45", for 585 minutes into the day. */
const clockAt = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

/** A class as the filters read it: the class, and what its cohorts, majors, set and classes are. */
type PlanRow = {
  section: PlanSection;
  cohort: string[];
  majors: string[];
  subject: string;
  code: string;
  title: string;
  crn: string;
  set: string;
  group: string;
  staff: string;
  rooms: string[];
  days: string[];
  /** What is wrong with any of its classes: "Clash", "Breaks a constraint", "Breaks a preference". */
  problems: string[];
};

/** The calendar's Problems filter, worst first (user, 17 Dec 2026: "the filter that filters out slots"). */
const PROBLEMS = { clash: "Clash", must: "Breaks a constraint", would: "Breaks a preference" } as const;

/** The subject is the code's first segment: MATH-222 and MATH-351 are one subject. */
const subjectOf = (code: string) => (code.split("-", 1)[0] || code).toUpperCase();
/** "Mon", for a class's date. */
const dayOf = (date: string) => DAY_NAMES[parseIsoDate(date).getDay()];

const column = (id: string, displayName: string, type: GridColumn<PlanRow>["type"], accessor: (row: PlanRow) => unknown): GridColumn<PlanRow> => ({
  id,
  displayName,
  type,
  accessor,
  defaultWidth: 120,
});
/**
 * The Semester Timetable's filters, in its order and its words. A class can be for more than
 * one cohort — a CRN two cohorts share, a language group — so Cohort takes any of them.
 */
const COLUMNS: GridColumn<PlanRow>[] = [
  column("cohort", "Cohort", "multiOption", (row) => row.cohort),
  // The students', beside the course's programme: the two are told apart by name (9 Dec 2026).
  { ...column("majors", STUDENTS_MAJOR.displayName, "multiOption", (row) => row.majors), hint: STUDENTS_MAJOR.hint },
  column("subject", "Subject", "option", (row) => row.subject),
  column("code", "Course", "option", (row) => row.code),
  column("title", "Title", "text", (row) => row.title),
  column("crn", "CRN", "text", (row) => row.crn),
  column("set", "Set", "option", (row) => row.set),
  column("group", "Group", "option", (row) => row.group),
  column("staff", "Teacher", "option", (row) => row.staff),
  column("rooms", "Room", "multiOption", (row) => row.rooms),
  column("days", "Day", "multiOption", (row) => row.days),
  // A clash or a teacher's preference broken: the slots that have one, and only those (17 Dec 2026).
  column("problems", "Problems", "multiOption", (row) => row.problems),
];
/** The classes' own, for keeping a kept class's matching weeks only: its room, its day, what is wrong with it. */
const CLASS_COLUMNS: FilterColumn<{ rooms: string[]; days: string[]; problems: string[] }>[] = [
  { id: "rooms", displayName: "Room", type: "multiOption", accessor: (row) => row.rooms },
  { id: "days", displayName: "Day", type: "multiOption", accessor: (row) => row.days },
  { id: "problems", displayName: "Problems", type: "multiOption", accessor: (row) => row.problems },
];
const CLASS_OWN = new Set(CLASS_COLUMNS.map((each) => each.id));

/** The languages: a set open to every cohort is taught across them all, and no cohort, major or programme filter leaves them out. */
const acrossAll = (row: PlanRow) => row.section.places.some((place) => place.openToAll);

type TrayShow = "to-place" | "placed" | "over" | "no-teacher" | "no-crn" | "clashes" | "constraints" | "wishes" | "off-plan" | "untimed";
type TraySort = "groups" | "course" | "left" | "teacher" | "cohort";

const TRAY_SHOW: { value: TrayShow; label: string }[] = [
  { value: "to-place", label: "Still to place" },
  { value: "placed", label: "Fully placed" },
  // More hours on the calendar than Groups & CRNs asks for.
  { value: "over", label: "Over hours" },
  { value: "no-teacher", label: "No teacher" },
  { value: "no-crn", label: "No CRN" },
  // A clash with another class, any week: the same teacher, room or students (user, 17 Dec 2026).
  { value: "clashes", label: "Clashes" },
  // A teacher's hard constraint broken, any week; a preference alone is the next one.
  { value: "constraints", label: "Breaks a constraint" },
  { value: "wishes", label: "Breaks a preference" },
  // Placed in other weeks, or for other hours a week, than its course's plan says.
  { value: "off-plan", label: "Off the course plan" },
  // Marked on Groups & CRNs as needing no slot: an internship, a project, online (18 Dec 2026).
  { value: "untimed", label: "Not timetabled" },
];
const TRAY_SORT: { value: TraySort; label: string }[] = [
  // Groups & CRNs' own order: cohort, set, group, course.
  { value: "groups", label: "As on Groups & CRNs" },
  { value: "course", label: "Course" },
  { value: "left", label: "Most hours left" },
  { value: "teacher", label: "Teacher" },
  { value: "cohort", label: "Cohort" },
];

/** What is waiting on the scope question: a gesture or a form, and what it would change. */
type Pending =
  | { verb: "change"; entry: PlanClass; series: PlanSeries; changes: SeriesChanges }
  | { verb: "delete"; entry: PlanClass; series: PlanSeries };

const byNumber = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true });

function distinct(values: string[]): string[] {
  return [...new Set(values.filter(Boolean))].sort(byNumber);
}

/** The grid's key for a class to place: its CRN, or its own id until it has one. */
const keyOf = (section: PlanSection) => section.crn || section.id;

/** 1 for Monday, as the plan counts weekdays. */
const weekdayOf = (date: string) => ((parseIsoDate(date).getDay() + 6) % 7) + 1;

/** What a clash is, opening its line on a class's flag: "Clash · Same teacher as MATH-008 · TD-M 2 (10:30–12:00)". */
const CLASH_LINES: Record<Clash["kind"], string> = {
  teacher: "Same teacher as",
  room: "Same room as",
  students: "May share students with",
  // Kept apart on the Group schema (18 Dec 2026).
  apart: "Group schema: not at the same time as",
};

/** The Semester Timetable's buttons, so the two pages' controls look alike. */
const CONTROL =
  "inline-flex items-center gap-1.5 rounded-md border border-[#b7bec8] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#344054] hover:bg-[#f8fafc] disabled:opacity-50";
// The Semester Timetable's week arrows.
const STEP =
  "inline-flex h-7 items-center justify-center rounded-md border border-[#d9dee7] bg-white px-1.5 text-[#344054] hover:bg-[#f8fafc] disabled:opacity-40";

/**
 * A semester planned before the registrar books it, drawn on the Semester Timetable's own
 * grid: the days down the side, the hours across, the same boxes in the same colours, and
 * the same two zooms. What it adds is the drawing — see `editing` on `WeekTimeline`.
 *
 * One week at a time, narrowed with the Semester Timetable's own search and filter bar —
 * cohort, major, course, set, group, teacher, room, day. Beside it, the classes still to place, each with the hours
 * placed against the hours asked for — drag one onto the week to place it. Everything is
 * saved as it is done; several coordinators plan the same semester and each needs to see
 * the others' classes.
 *
 * The classes to place are Groups & CRNs': each group of a set taught each of its courses,
 * with its CRN, teacher and hours. They are set up there, and this page says when and where.
 */
export function SemesterPlan({
  termCode,
  onOpenGroups,
  onOpenSemesters,
}: {
  termCode: string;
  onOpenGroups?: () => void;
  /** Where a semester is made and its weeks are set: this page only picks one. */
  onOpenSemesters?: () => void;
}) {
  const client = useQueryClient();
  const plans = useQuery({ queryKey: ["plans"], queryFn: fetchPlans });
  // A plan is the semester `plan:<code>`, and may have a short name like any other.
  const chosen = termCode || plans.data?.[0]?.termCode || "";
  const plan = useQuery({
    queryKey: ["plan", chosen],
    queryFn: () => fetchPlan(chosen),
    enabled: Boolean(chosen),
    // Somebody else may be planning the same semester.
    refetchInterval: 30_000,
  });
  const { rooms, roomOf } = useRooms();
  /*
   * A version of the plan on the calendar instead of the live plan (18 Dec 2026): the plan and its
   * Groups & CRNs as they were, read-only, exported as they were. Never kept across a reload or
   * another semester: the live plan is what the page opens on.
   */
  const [viewing, setViewing] = useState("");
  const [versionsOpen, setVersionsOpen] = useState(false);
  const [workbookBusy, setWorkbookBusy] = useState(false);
  useEffect(() => setViewing(""), [chosen]);
  const version = useQuery({
    queryKey: ["plan-version", chosen, viewing],
    queryFn: () => fetchPlanVersion(chosen, viewing),
    enabled: Boolean(chosen && viewing),
    // A version never changes.
    staleTime: Infinity,
  });

  // The Semester Timetable's filters and search, kept the same way, and the week on screen.
  // Kept by these names so a pill on Groups & CRNs can open the page on one class (17 Dec 2026).
  const [filters, setFilters] = usePageState<FilterModel[]>(PLAN_FILTERS, []);
  const [query, setQuery] = usePageState(PLAN_SEARCH, "");
  const [week, setWeek] = usePageState<string>(PLAN_WEEK, "");
  // The list of classes to place: its own search, which of them, and in what order.
  const [traySearch, setTraySearch] = usePageState("semester-plan:tray-search", "");
  // Which of them: any number of filters, narrowing together.
  const [trayFilters, setTrayFilters] = usePageState<TrayShow[]>("semester-plan:tray-filters", []);
  const [traySort, setTraySort] = usePageState<TraySort>("semester-plan:tray-sort", "groups");
  const [widthZoom, setWidthZoom] = useKeptNumber("semester-plan:width", WIDTH);
  const [heightZoom, setHeightZoom] = useKeptNumber("semester-plan:height", HEIGHT);

  const [exportOpen, setExportOpen] = useState(false);
  const [dialog, setDialog] = useState<{ draft: ClassDraft; entry?: PlanClass; series?: PlanSeries } | null>(null);
  const [pending, setPending] = useState<Pending | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<{ entry: PlanClass; series: PlanSeries } | null>(null);
  // A save from the class window that takes placed classes off by unticking their weeks, asked first (18 Dec 2026).
  const [dropping, setDropping] = useState<{
    entry: PlanClass;
    series: PlanSeries;
    weeks: number[];
    going: PlanClass[];
    changes: SeriesChanges;
    /** The change without the weeks, for the one class the window was opened from. */
    alone: SeriesChanges | null;
  } | null>(null);
  const [takingOff, setTakingOff] = useState<PlanSection | null>(null);
  const [error, setError] = useState("");

  const data = viewing ? version.data : plan.data;
  // Nothing on a version is changed: no drawing, moving, placing or taking off.
  const readOnly = Boolean(viewing);
  const sectionsById = useMemo(() => new Map((data?.sections ?? []).map((section) => [section.id, section])), [data?.sections]);
  const seriesById = useMemo(() => new Map((data?.series ?? []).map((series) => [series.id, series])), [data?.series]);
  const clashes = useMemo(() => (data ? clashesOf(data) : new Map<PlanClass, Clash[]>()), [data]);
  const placed = useMemo(() => (data ? plannedHours(data) : new Map<string, number>()), [data]);

  /*
   * Timetable wishes: the teachers' answers for the semester, and what the plan breaks of
   * them — with the semester's periods binding everybody (Ramadan). A server without them
   * answers with an error, and the plan simply goes without.
   */
  const wishSemester = useQuery({
    queryKey: ["wishes", chosen],
    queryFn: () => fetchWishSemester(chosen),
    enabled: Boolean(chosen),
    retry: false,
    refetchInterval: 60_000,
  });
  const wishCheck = useMemo(
    () => (data ? checkWishes(data, wishSemester.data?.teachers ?? []) : null),
    [data, wishSemester.data],
  );
  // For a class's hover: each teacher's answer, and the preferences each placed class breaks.
  const wishRowOf = useMemo(
    () => new Map((wishSemester.data?.teachers ?? []).map((row) => [row.teacherId, row])),
    [wishSemester.data],
  );
  const brokenOf = useMemo(() => {
    const found = new Map<PlanClass, Set<string>>();
    for (const breach of wishCheck?.breaches ?? []) {
      if (breach.about !== "teacher") continue;
      for (const entry of breach.classes) found.set(entry, (found.get(entry) ?? new Set<string>()).add(breach.key));
    }
    return found;
  }, [wishCheck]);
  /*
   * The course plans: each course's hours and the weeks its lead laid them out in. Placing a
   * class proposes its weeks, and a class that keeps to other weeks or other hours a week is
   * flagged amber — nothing is refused. A server without them answers with an error, and the
   * plan goes without, as it does without wishes.
   */
  const coursePlans = useQuery({
    queryKey: ["course-plans", chosen],
    queryFn: () => fetchCoursePlans(chosen),
    enabled: Boolean(chosen),
    retry: false,
    refetchInterval: 60_000,
  });
  const coursePlanOf = useMemo(
    () => new Map<string, CoursePlan>((coursePlans.data?.courses ?? []).map((course) => [course.courseCode.toUpperCase(), course])),
    [coursePlans.data],
  );
  const drift = useMemo(() => (data ? coursePlanDrift(data, coursePlanOf) : new Map<string, PlanDrift>()), [data, coursePlanOf]);
  /*
   * What Ramadan takes off the classes whose course needn't make it up (FYS, L1, L2, L3; user
   * 16 Dec 2026): their total to place is that much less. Teacher hours and budgets keep it whole.
   */
  const excusedCuts = useMemo(() => (data ? notMadeUpCuts(data, coursePlanOf) : new Map<string, NotMadeUpCut>()), [data, coursePlanOf]);
  // The classes that are exams, as their course plans say (26 Nov 2026): tagged in their boxes.
  const exams = useMemo(() => (data ? examClasses(data, coursePlanOf) : new Set<PlanClass>()), [data, coursePlanOf]);
  // The teaching weeks the leads laid their courses out over, to say which run unevenly.
  const teachingWeeks = useMemo(() => (coursePlans.data?.weeks ?? []).map((week) => week.week), [coursePlans.data]);
  // Whose wishes are shaded: the class being moved, else the class last opened, else the teacher filtered to.
  const [held, setHeld] = useState("");
  const [picked, setPicked] = useState("");
  /*
   * The teacher of the class the pointer is on: their constraints shaded on the week while it
   * is there, as for a class opened (user, 9 Dec 2026). A moment's wait either way, so that
   * passing across the week does not flicker a teacher's shading in and out at every class.
   */
  const [hovered, setHovered] = useState("");
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hoverSoon = (teacherId: string) => {
    if (hoverTimer.current) clearTimeout(hoverTimer.current);
    hoverTimer.current = setTimeout(() => setHovered(teacherId), 120);
  };
  useEffect(() => () => {
    if (hoverTimer.current) clearTimeout(hoverTimer.current);
  }, []);
  // The class to place being dragged from the list, for the box that shows where it would land.
  const [dragging, setDragging] = useState("");
  /*
   * A drag from the list ends however the browser ends it — let go off the page, called off
   * with Escape, or its item drawn again under it — and the item then never hears its own
   * end. The page clears it all the same, so nothing stays picked up (9 Dec 2026).
   */
  const listDrag = useRef(false);
  useEffect(() => {
    const over = () => {
      if (!listDrag.current) return;
      listDrag.current = false;
      setHeld("");
      setDragging("");
    };
    // After the day's own drop has read what was dragged: the window hears it last.
    const dropped = () => setTimeout(over, 0);
    window.addEventListener("dragend", over);
    window.addEventListener("drop", dropped);
    // A new press means the last drag is over, whatever was missed.
    window.addEventListener("mousedown", over);
    return () => {
      window.removeEventListener("dragend", over);
      window.removeEventListener("drop", dropped);
      window.removeEventListener("mousedown", over);
    };
  }, []);
  // What the panel beside the week shows: the classes to place, or the teachers' wishes.
  const [side, setSide] = usePageState<"tray" | "wishes">("semester-plan:side", "tray");
  const [wishView, setWishView] = usePageState<WishView>("semester-plan:wish-view", "week");
  // The panel folded away, for the week to have the whole width.
  const [sideOpen, setSideOpen] = usePageState("semester-plan:side-open", true);

  const failed = (exc: Error) => {
    setError(exc.message);
    // A refusal for an old revision means the calendar is behind: show what is there now.
    void client.invalidateQueries({ queryKey: ["plan", chosen] });
  };
  /*
   * Closed only once the plan on screen has the change in it: cleared any sooner, a moved
   * class went back to where it was for the moment the plan took to be read again.
   */
  const done = async () => {
    await Promise.all([
      client.invalidateQueries({ queryKey: ["plan", chosen] }),
      client.invalidateQueries({ queryKey: ["plans"] }),
      // A big change keeps a version first.
      client.invalidateQueries({ queryKey: ["plan-versions", chosen] }),
    ]);
    setDialog(null);
    setPending(null);
    setConfirmDelete(null);
    setDropping(null);
    setTakingOff(null);
    setError("");
  };

  const place = useMutation({
    // Taught by the group's teacher on Groups & CRNs, so the series names nobody of its own.
    mutationFn: (draft: ClassDraft) => placeClass(chosen, { ...draft, teacherName: "" }),
    onSuccess: done,
    onError: (exc: Error) => setError(exc.message),
  });
  const change = useMutation({
    mutationFn: ({ series, scope, week: at, changes }: { series: PlanSeries; scope: Scope; week?: number; changes: SeriesChanges }) =>
      changeClass(chosen, series.id, { scope, week: at, revision: series.revision, changes }),
    onSuccess: done,
    onError: (exc: Error) => {
      setPending(null);
      setDropping(null);
      failed(exc);
    },
  });
  const remove = useMutation({
    mutationFn: ({ series, scope, week: at }: { series: PlanSeries; scope: Scope; week?: number }) =>
      removeClass(chosen, series.id, { scope, week: at, revision: series.revision }),
    onSuccess: done,
    onError: (exc: Error) => {
      setPending(null);
      setConfirmDelete(null);
      failed(exc);
    },
  });
  const takeOff = useMutation({
    mutationFn: (section: PlanSection) => removeSection(chosen, section.id),
    onSuccess: done,
    onError: (exc: Error) => {
      setTakingOff(null);
      failed(exc);
    },
  });

  /*
   * What the grid prints and how it paints, as the Semester Timetable does: one colour per
   * course, in the order the plan lists them, the course code in bold and the group after it.
   */
  const courses = useMemo(() => {
    const all = data?.sections ?? [];
    const colors = assignColors(all.map((section) => section.courseCode));
    const unlabelled = new Map<string, number>();
    for (const section of all) {
      if (!section.groupLabel) unlabelled.set(section.courseCode, (unlabelled.get(section.courseCode) ?? 0) + 1);
    }
    return new Map<string, CalendarCourse>(
      all.map((section) => [
        keyOf(section),
        {
          crn: section.crn,
          code: section.courseCode,
          title: section.title,
          label: section.courseCode || section.title,
          group: groupWords(section, (unlabelled.get(section.courseCode) ?? 0) > 1),
          staff: section.teacherName,
          tone: "solid",
          color: colors.get(section.courseCode) ?? "#1f4e79",
          openable: true,
        },
      ]),
    );
  }, [data?.sections]);

  /*
   * Every class with what can be asked of it, for the Semester Timetable's own filter bar:
   * the same filters, read the same way. The rooms and the days are the placed classes',
   * so a class is kept when any of its classes answers, and the week then shows only the
   * ones that do — asking for 5.111 shows Monday in 5.111, not the Wednesday elsewhere.
   */
  // What is wrong with one placed class, as the Problems filter says it.
  const problemsOf = useCallback(
    (entry: PlanClass): string[] => {
      const level = wishCheck?.flags.get(entry)?.level;
      return [
        ...((clashes.get(entry) ?? []).length ? [PROBLEMS.clash] : []),
        ...(level === "must" ? [PROBLEMS.must] : level ? [PROBLEMS.would] : []),
      ];
    },
    [clashes, wishCheck],
  );
  const rows = useMemo<PlanRow[]>(() => {
    const placedOf = new Map<string, PlanClass[]>();
    for (const entry of data?.classes ?? []) placedOf.set(entry.sectionId, [...(placedOf.get(entry.sectionId) ?? []), entry]);
    return (data?.sections ?? []).map((section) => {
      const classes = placedOf.get(section.id) ?? [];
      return {
        section,
        // Every cohort it is for: a language group, open to all, is in each cohort's week.
        cohort: section.programmes,
        majors: distinct(section.places.flatMap((place) => (place.majors ?? []).map(programCode))),
        subject: subjectOf(section.courseCode),
        code: section.courseCode,
        title: section.title,
        crn: section.crn,
        set: distinct(section.places.map((place) => place.set)).join(", ") || section.component,
        group: section.groupLabel,
        staff: section.teacherName,
        rooms: distinct(classes.map((entry) => formatRoom(entry.room))),
        days: distinct(classes.map((entry) => dayOf(entry.meetsOn))),
        problems: Object.values(PROBLEMS).filter((problem) => classes.some((entry) => problemsOf(entry).includes(problem))),
      };
    });
  }, [data?.classes, data?.sections, problemsOf]);
  // A Course programme filter beside the students' major, as the Semester Timetable has: by the course's programme.
  const coursePrograms = useCoursePrograms();
  const columns = useMemo(
    () => withProgrammeColumn(COLUMNS, coursePrograms, (row) => row.code, "majors", COURSE_PROGRAMME),
    [coursePrograms],
  );
  const searched = useMemo(() => {
    const words = query.trim().toLowerCase();
    if (!words) return rows;
    return rows.filter((row) =>
      [row.crn, row.code, row.title, row.staff, row.group, ...row.cohort, ...row.rooms].join(" ").toLowerCase().includes(words),
    );
  }, [rows, query]);
  const shownIds = useMemo(
    () => new Set(applyFiltersSparing(searched, columns, filters, acrossAll).map((row) => row.section.id)),
    [searched, columns, filters],
  );
  /*
   * The classes still to place answer every filter but the room and the day, which only a
   * placed class has: asking for 5.111 is how to plan 5.111, so its classes to place stay.
   */
  const placeableIds = useMemo(
    () =>
      new Set(
        applyFiltersSparing(
          searched,
          columns,
          filters.filter((filter) => filter.columnId !== "rooms" && filter.columnId !== "days"),
          acrossAll,
        ).map((row) => row.section.id),
      ),
    [searched, columns, filters],
  );
  const perClass = useMemo(() => filters.filter((filter) => CLASS_OWN.has(filter.columnId)), [filters]);
  const narrowed = filters.some((filter) => filter.values.length) || Boolean(query.trim());
  // One room asked for is the room a class drawn now is in.
  const oneRoom = perClass.find((filter) => filter.columnId === "rooms" && filter.values.length === 1)?.values[0] ?? "";

  const sectionShown = (section: PlanSection | undefined): boolean => Boolean(section && placeableIds.has(section.id));
  const classShown = (entry: PlanClass): boolean =>
    shownIds.has(entry.sectionId) &&
    (!perClass.some((filter) => filter.values.length) ||
      applyFilters([{ rooms: [formatRoom(entry.room)], days: [dayOf(entry.meetsOn)], problems: problemsOf(entry) }], CLASS_COLUMNS, perClass).length > 0);

  if (plans.isLoading || (chosen && plan.isLoading)) return <ScreenLoading label="Reading the plan…" />;
  if (viewing && version.isLoading) return <ScreenLoading label="Reading the version…" />;
  if (viewing && !version.data) {
    return (
      <section className="flex h-full min-h-0 flex-col gap-3">
        <p role="alert" className="rounded-md border border-[#e5b7b9] bg-[#fdf3f3] px-4 py-2 text-sm text-[#a6292f]">
          {version.isError ? (version.error as Error).message : "This version could not be read."}{" "}
          <button type="button" onClick={() => setViewing("")} className="font-semibold underline">
            Back to the live plan
          </button>
        </p>
      </section>
    );
  }

  // The semester is made, named and given its weeks on the Semesters page.
  const semestersLink = (words: string) =>
    onOpenSemesters ? (
      <button type="button" onClick={onOpenSemesters} className="font-semibold underline">
        {words}
      </button>
    ) : (
      words
    );

  if (!data) {
    return (
      <section className="flex h-full min-h-0 flex-col gap-3">
        <p className="text-sm text-[#667085]">
          {plan.isError ? (
            (plan.error as Error).message
          ) : (
            <>There is no semester to plan yet. Make one on the {semestersLink("Semesters")} page.</>
          )}
        </p>
      </section>
    );
  }

  if (!data.weekOne || !data.weeks) {
    return (
      <section className="flex h-full min-h-0 flex-col gap-3">
        <div className="rounded-lg border border-[#f0c36d] bg-[#fdf6e3] px-4 py-3 text-sm text-[#7a5d00]">
          Say when {data.name || data.termCode} starts and how many teaching weeks it has, in its Settings on the{" "}
          {semestersLink("Semesters")} page. Classes are placed by teaching week, so the calendar needs them first.
        </div>
      </section>
    );
  }

  /*
   * The week on screen, stepped through as the Semester Timetable steps: a week at a time,
   * the weeks without classes included, from Week 1 to the last teaching week. It opens on
   * this week while the semester is on, and on Week 1 before it starts.
   */
  const calendar = { weekOne: data.weekOne, without: data.without };
  const firstMonday = weekStartOf(1, calendar);
  const lastMonday = weekStartOf(data.weeks, calendar);
  const within = (when: Date | null) => (when && when >= firstMonday && when <= lastMonday ? when : null);
  const thisWeek = () => within(mondayOf(parseIsoDate(isoToday()))) ?? firstMonday;
  const monday = within(week ? mondayOf(parseIsoDate(week)) : null) ?? thisWeek();
  const goTo = (when: Date) => setWeek(toIsoDate(within(when) ?? (when < firstMonday ? firstMonday : lastMonday)));
  const sunday = shiftWeek(monday, 1);
  sunday.setDate(sunday.getDate() - 1);
  const inWeek = (date: string) => date >= toIsoDate(monday) && date <= toIsoDate(sunday);
  const shownClasses = data.classes.filter(classShown);
  const lost = data.skipped.filter((entry) => inWeek(entry.meetsOn) && classShown(entry));
  const holidays = data.holidays.filter((holiday) => inWeek(holiday.date));
  /*
   * The periods with shorter sessions this week (Ramadan, 7 Dec 2026): they have no hours to
   * shade, so a line above the week says them, and how many of the week's classes end earlier.
   */
  const shortening = (data.periods ?? []).filter(
    (period) => period.shorter?.length && period.from <= isoPlus(toIsoDate(monday), 6) && period.to >= toIsoDate(monday),
  );
  const shortenedHere = shownClasses.filter((entry) => entry.shortened && inWeek(entry.meetsOn)).length;

  /*
   * The classes as the grid draws them: the whole semester's, so the hours across the top
   * hold still from week to week, as on the Semester Timetable. Each carries what it clashes
   * with, in words, for its hover.
   */
  const classOf = new Map<PlacedSession, PlanClass>();
  // A class dragged and dropped, waiting on "this one, the following, or all?": drawn where it was dropped.
  const asked = pending?.verb === "change" ? pending : null;
  const sessions: PlacedSession[] = shownClasses.map((entry) => {
    const section = sectionsById.get(entry.sectionId);
    const its = clashes.get(entry) ?? [];
    const moving = asked && asked.entry.seriesId === entry.seriesId && asked.entry.week === entry.week ? asked.changes : null;
    const day = parseIsoDate(entry.meetsOn);
    if (moving?.weekday) day.setDate(day.getDate() + moving.weekday - entry.weekday);
    const session: PlacedSession = {
      crn: section ? keyOf(section) : entry.sectionId,
      termCode: data.termCode,
      date: toIsoDate(day),
      start: moving?.startsAt ?? entry.startsAt,
      // Moved, a class Ramadan shortens is said at its full length: drawn shortened still, as it will land.
      end: moving?.endsAt && entry.shortened ? clockAt(minutesOf(moving.endsAt) - entry.shortened.minutes) : (moving?.endsAt ?? entry.endsAt),
      room: moving?.room ?? entry.room,
      tentative: Boolean(moving),
      ...(exams.has(entry) ? { exam: true } : {}),
      // Ended earlier by Ramadan's shorter sessions (7 Dec 2026): a moon on the box, the words on hover.
      ...(entry.shortened
        ? {
            shortened: {
              said: `${entry.shortened.label}: ${entry.shortened.minutes} min shorter, usually until ${entry.shortened.endsAt}`,
              icon: entry.shortened.icon,
              // Its usual end, drawn dashed after it: from where it is drawn, so a class being moved keeps it.
              until: clockAt(minutesOf(moving?.endsAt ? clockAt(minutesOf(moving.endsAt) - entry.shortened.minutes) : entry.endsAt) + entry.shortened.minutes),
            },
          }
        : {}),
      clashes: its.length > 0,
      clashMust: its.length > 0,
      wish: (() => {
        const flag = wishCheck?.flags.get(entry);
        // Off its course's plan: amber, after any wish it breaks, on the same flag.
        const off = drift.get(entry.sectionId);
        // A clash: red, first, as the box a drag shows says it (user, 16 Dec 2026).
        const clashLines = its.map(
          (clash) => `Clash · ${CLASH_LINES[clash.kind]} ${sectionLabel(sectionsById.get(clash.with.sectionId))} (${clash.with.startsAt}–${clash.with.endsAt})`,
        );
        if (!flag && !off && !clashLines.length) return undefined;
        // A line each on the flag's hover: the clashes, the Musts and periods, then the course plan.
        return {
          level: clashLines.length ? "must" : (flag?.level ?? "would"),
          said: [...clashLines, ...(flag?.said ?? []), ...(off?.lines ?? [])].join("\n"),
        };
      })(),
    };
    classOf.set(session, entry);
    return session;
  });
  const entryOf = (session: PlacedSession) =>
    classOf.get(session) ??
    shownClasses.find((entry) => {
      const section = sectionsById.get(entry.sectionId);
      return entry.meetsOn === session.date && entry.startsAt === session.start && section && keyOf(section) === session.crn;
    });

  const allWeeks = Array.from({ length: data.weeks }, (_, index) => index + 1);
  const weekNo = allWeeks.find((n) => toIsoDate(weekStartOf(n, calendar)) === toIsoDate(monday)) ?? null;

  /*
   * Whose wishes the grid shades: the teacher of the class being moved, from the list or
   * across the week; else of the class the pointer is on; else of the class last opened,
   * until something is drawn; else the one teacher the plan is filtered to.
   */
  const wishTeachers = wishSemester.data?.teachers ?? [];
  const filteredTeacherName = filters.find((filter) => filter.columnId === "staff" && filter.values.length === 1)?.values[0] ?? "";
  const filteredTeacher = filteredTeacherName
    ? (data.sections.find((section) => section.teacherName === filteredTeacherName && section.teacherId)?.teacherId ?? "")
    : "";
  const focusId = held || hovered || picked || filteredTeacher;
  const focusRow = wishTeachers.find((row) => row.teacherId === focusId) ?? null;
  const focusName = focusRow?.name ?? data.sections.find((section) => section.teacherId === focusId)?.teacherName ?? "";
  const shading = (date: string): Shade[] => {
    const weekday = weekdayOf(date);
    const shades: Shade[] = [];
    // The semester's periods bind everybody, so they are always there in their weeks: the
    // hours with no classes, and the hours after the day ends. With a teacher in view, not
    // the periods that are not for them.
    for (const period of data.periods ?? []) {
      for (const stretch of periodShades(period, date, weekday, focusId)) shades.push({ ...stretch, tone: "period" });
    }
    if (focusRow?.wishes) {
      // The teacher's blocks as they stand that week: every week's, and the week's own on top.
      for (const stretch of shadingFor(focusRow.wishes, mondayOfIso(date))[weekday] ?? []) {
        shades.push({
          from: stretch.from,
          to: stretch.to,
          tone: stretch.kind === "constraint" ? "cant" : "prefer",
          title: `${focusRow.name}: ${describeBlock(stretch.block)}${stretch.block.comment ? ` — “${stretch.block.comment}”` : ""}`,
        });
      }
    }
    return shades;
  };
  const answeredIds = new Set(wishTeachers.filter((row) => row.wishes).map((row) => row.teacherId));
  /**
   * What would go wrong if a class sat at a slot of the week on screen: the one being moved
   * (which no longer clashes with itself), or the one dragged in from the list.
   */
  const judge = (slot: GridSlot, session: PlacedSession | null): GhostJudgement | null => {
    const entry = session ? entryOf(session) : undefined;
    const sectionId = entry?.sectionId ?? (session ? "" : dragging);
    if (!sectionId || weekNo === null) return null;
    const { problems, worst } = judgeSlot(data, wishTeachers, {
      sectionId,
      weekday: weekdayOf(slot.date),
      startsAt: slot.start,
      endsAt: slot.end,
      room: entry ? entry.room : oneRoom,
      weeks: [weekNo],
      replacing: entry ? { seriesId: entry.seriesId, weeks: [entry.week] } : undefined,
    });
    const clash = problems.some((problem) => problem.kind === "clash");
    return {
      worst,
      label: clash ? "Clash" : worst === "must" ? "Breaks a constraint" : worst ? "Breaks a preference" : "",
      said: problems.map((problem) => problem.said).join("\n"),
    };
  };
  /*
   * The weeks each class to place clashes in, breaks a teacher's constraint in, or only a
   * preference (user, 17 Dec 2026: "a filter for clashes or for broken constraints"): the list
   * filters by them, and each class says its weeks, a press away.
   */
  const weeksBy = (pairs: [string, number][]) => {
    const held = new Map<string, number[]>();
    for (const [sectionId, week] of pairs) held.set(sectionId, [...new Set([...(held.get(sectionId) ?? []), week])].sort((a, b) => a - b));
    return held;
  };
  const clashWeeks = weeksBy([...clashes].filter(([, its]) => its.length).map(([entry]) => [entry.sectionId, entry.week]));
  const flagged = [...(wishCheck?.flags ?? [])];
  const constraintWeeks = weeksBy(flagged.filter(([, flag]) => flag.level === "must").map(([entry]) => [entry.sectionId, entry.week]));
  const preferenceWeeks = weeksBy(flagged.filter(([, flag]) => flag.level !== "must").map(([entry]) => [entry.sectionId, entry.week]));
  const thisWeekBroken = (wishCheck?.breaches ?? []).filter((breach) => breach.week === weekNo).length;
  /**
   * A new class at a slot. Drawn on the grid, it is as long as it was drawn; dropped from the
   * list or added with +, as long as one session of it is on Groups & CRNs.
   */
  const draftFor = (sectionId: string, slot: GridSlot, drawn = false): ClassDraft => {
    const section = sectionsById.get(sectionId);
    const classPlan = section ? classPlanOf(section, coursePlanOf) : null;
    // With no duration on Groups & CRNs, one session as long as the course plan's.
    const lasting = section && !section.duration.trim() && classPlan ? { ...section, duration: String(classPlan.length) } : section;
    return {
      sectionId,
      weekday: weekdayOf(slot.date),
      startsAt: slot.start,
      endsAt: drawn ? slot.end : endOf(lasting, slot.start, slot.end),
      room: oneRoom,
      teacherName: "",
      // The weeks its course plan still has sessions for; every week when it has none laid out.
      weeks: (section && proposedWeeks(data, section, classPlan)) || allWeeks,
      note: "",
    };
  };
  const openClass = (entry: PlanClass) => {
    const series = seriesById.get(entry.seriesId);
    if (!series) return;
    setError("");
    setDialog({
      entry,
      series,
      draft: {
        sectionId: entry.sectionId,
        weekday: entry.weekday,
        startsAt: entry.startsAt,
        // As its series has it: a period's shorter sessions are the period's, never saved into the class (7 Dec 2026).
        endsAt: entry.shortened?.endsAt ?? entry.endsAt,
        room: entry.room,
        teacherName: "",
        weeks: series.weeks,
        note: series.note,
      },
    });
  };
  /** A change to one dated class: asked about when its series has more than one week. */
  const changeOne = (entry: PlanClass, series: PlanSeries, changes: SeriesChanges) => {
    if (series.weeks.length === 1) {
      change.mutate({ series, scope: "all", changes });
      return;
    }
    setPending({ verb: "change", entry, series, changes });
  };
  const save = (draft: ClassDraft) => {
    if (!dialog?.entry || !dialog.series) {
      place.mutate(draft);
      return;
    }
    const { entry, series } = dialog;
    const own: SeriesChanges = {};
    // Compared with the class as its series has it, its full length in Ramadan too.
    const before = { ...entry, endsAt: entry.shortened?.endsAt ?? entry.endsAt };
    for (const key of ["weekday", "startsAt", "endsAt", "room"] as const) {
      if (draft[key] !== before[key]) Object.assign(own, { [key]: draft[key] });
    }
    const weeksChanged = draft.weeks.join() !== series.weeks.join();
    const noteChanged = draft.note !== series.note;
    // Moved, a class a period shortens goes at its usual length, as the window shows it (9 Dec 2026).
    const moved = withUsualEnd(entry, own, draft.endsAt);
    if (weeksChanged || noteChanged) {
      const changes: SeriesChanges = { ...moved, ...(weeksChanged ? { weeks: draft.weeks } : {}), ...(noteChanged ? { note: draft.note } : {}) };
      /*
       * Weeks unticked that have classes on the calendar take those classes off, and the window
       * read as "the weeks this change is for" took a weekly class down to the one week it was
       * opened from (live, 18 Dec 2026). Asked first; adding weeks is not.
       */
      const going = weeksChanged
        ? (data?.classes ?? []).filter((each) => each.seriesId === series.id && !draft.weeks.includes(each.week)).sort((a, b) => a.week - b.week)
        : [];
      if (going.length) {
        const alone = draft.weeks.length === 1 && draft.weeks[0] === entry.week && Object.keys(moved).length
          ? { ...moved, ...(noteChanged ? { note: draft.note } : {}) }
          : null;
        setDropping({ entry, series, weeks: draft.weeks, going, changes, alone });
        return;
      }
      change.mutate({ series, scope: "all", changes });
    } else if (Object.keys(moved).length) {
      changeOne(entry, series, moved);
    } else {
      setDialog(null);
    }
  };
  const askDelete = () => {
    if (!dialog?.entry || !dialog.series) return;
    if (dialog.series.weeks.length > 1) setPending({ verb: "delete", entry: dialog.entry, series: dialog.series });
    else setConfirmDelete({ entry: dialog.entry, series: dialog.series });
  };

  const toPlace = data.sections.filter(sectionShown);
  const placeable = toPlace.filter((section) => !section.gone);
  /*
   * The list beside the week: the page's filters, then its own search, which of the classes
   * (still to place, fully placed, missing a teacher or a CRN), and its own order. A class
   * gone from Groups & CRNs heads it whatever is chosen: it needs somebody to act.
   */
  // The hours a class is to have placed: Groups & CRNs', less what a period takes that its course needn't make up.
  const hoursAsked = (section: PlanSection) => (section.hours ? Math.max(0, section.hours - (excusedCuts.get(section.id)?.hours ?? 0)) : 0);
  const hoursLeft = (section: PlanSection) => hoursAsked(section) - (placed.get(section.id) ?? 0);
  // A class marked as needing no slot is never still to place, nor counted as placed (18 Dec 2026).
  const stillToPlace = (section: PlanSection) =>
    !section.untimed && (hoursLeft(section) > 0.01 || (!section.hours && !placed.get(section.id)));
  const trayWords = traySearch.trim().toLowerCase();
  const trayFound = (section: PlanSection) =>
    !trayWords ||
    [section.courseCode, section.title, section.groupLabel, section.crn, section.teacherName, ...section.programmes]
      .join(" ")
      .toLowerCase()
      .includes(trayWords);
  const keeps = (show: TrayShow, section: PlanSection) =>
    show === "to-place"
      ? stillToPlace(section)
      : show === "placed"
        ? !section.untimed && !stillToPlace(section)
        : show === "over"
          ? hoursAsked(section) > 0 && hoursLeft(section) < -0.01
          : show === "no-teacher"
          ? !section.teacherName
          : show === "no-crn"
            ? !section.crn
            : show === "off-plan"
              ? drift.has(section.id)
              : show === "untimed"
                ? Boolean(section.untimed)
              : show === "clashes"
                ? clashWeeks.has(section.id)
                : show === "constraints"
                  ? constraintWeeks.has(section.id)
                  : preferenceWeeks.has(section.id);
  const keepsAll = (shows: TrayShow[], section: PlanSection) => shows.every((show) => keeps(show, section));
  const trayKept = (section: PlanSection) => keepsAll(trayFilters, section);
  // How many each would leave with the others chosen: the page's filters and the search still apply.
  const found = placeable.filter(trayFound);
  const trayCounts = Object.fromEntries(
    TRAY_SHOW.map((option) => [
      option.value,
      found.filter((section) => keepsAll([...trayFilters.filter((each) => each !== option.value), option.value], section)).length,
    ]),
  ) as Record<TrayShow, number>;
  const toggleTray = (show: TrayShow) =>
    setTrayFilters((current) => (current.includes(show) ? current.filter((each) => each !== show) : [...current, show]));
  const byCourse = (a: PlanSection, b: PlanSection) =>
    byNumber(a.courseCode, b.courseCode) || byNumber(a.groupLabel, b.groupLabel) || a.position - b.position;
  const trayOrder: Record<TraySort, (a: PlanSection, b: PlanSection) => number> = {
    groups: (a, b) => a.position - b.position,
    course: byCourse,
    left: (a, b) => hoursLeft(b) - hoursLeft(a) || byCourse(a, b),
    // Nobody named yet goes last, not first.
    teacher: (a, b) =>
      Number(!a.teacherName) - Number(!b.teacherName) || byNumber(a.teacherName, b.teacherName) || byCourse(a, b),
    cohort: (a, b) => byNumber(a.programmes.join(), b.programmes.join()) || a.position - b.position,
  };
  const trayShown = [
    ...toPlace.filter((section) => section.gone && trayFound(section)),
    ...placeable.filter((section) => trayFound(section) && trayKept(section)).sort(trayOrder[traySort]),
  ];

  /*
   * The PDF for the timetabling team: the Semester Timetable's own export, fed the plan's
   * classes instead of the portal's, for whatever the filters show.
   */
  const exportSections = new Map<string, SemesterExportInput["sections"][number]>();
  for (const entry of shownClasses) {
    const section = sectionsById.get(entry.sectionId);
    if (!section) continue;
    const held =
      exportSections.get(section.id) ??
      ({
        crn: section.crn,
        courseCode: section.courseCode,
        title: section.title,
        teacher: section.teacherName,
        group: courses.get(keyOf(section))?.group ?? "",
        meetings: [],
        notes: [],
      } satisfies SemesterExportInput["sections"][number]);
    held.meetings.push({ meetsOn: entry.meetsOn, startsAt: entry.startsAt, endsAt: entry.endsAt, room: entry.room });
    exportSections.set(section.id, held);
  }
  const roomSeats: Record<string, number> = {};
  for (const entry of shownClasses) {
    const seats = entry.room ? roomOf(entry.room)?.seats : null;
    if (seats !== null && seats !== undefined) roomSeats[entry.room] = seats;
  }
  /*
   * The version on the calendar, if one is: its files say so in their heading and name, "Semester
   * 2 2026-27 · version: Sent to the TT team, 18 Dec".
   */
  const viewedVersion = viewing ? version.data : undefined;
  const exportName = viewedVersion
    ? `${data.name || data.termCode} · ${
        viewedVersion.version.kind === "named"
          ? `version: ${viewedVersion.version.name}`
          : `version of ${versionWhen(viewedVersion.version.createdAt)}`
      }`
    : data.name || data.termCode;
  const versionWorkbook = async () => {
    if (!viewedVersion) return;
    setWorkbookBusy(true);
    setError("");
    try {
      const missing = await downloadVersionWorkbook(client, {
        plan: viewedVersion,
        semester: data.name || data.termCode,
        catalogues: viewedVersion.catalogues,
        versionName: viewedVersion.version.kind === "named" ? viewedVersion.version.name : versionWhen(viewedVersion.version.createdAt),
      });
      if (missing.length) setError(`The workbook was made without the ${missing.join(" or the ")}: none could be read for this semester.`);
    } catch (exc) {
      setError((exc as Error).message);
    } finally {
      setWorkbookBusy(false);
    }
  };
  /*
   * The timetabling brief of the classes the filters show, for the Export window to add after
   * the weeks in one file (user, 15 Dec 2026). A class of Groups & CRNs is found by its CRN, or
   * by its course while it has none; with no filter on, every class of the semester.
   */
  const briefOfShown = (weeksFrom: WeeksFrom) => {
    const shown = data.sections.filter((section) => shownIds.has(section.id));
    const crns = new Set(shown.map((section) => section.crn).filter(Boolean));
    const codes = new Set(shown.filter((section) => !section.crn).map((section) => section.courseCode.toUpperCase()));
    return planBrief(client, {
      plan: data,
      semester: exportName,
      // A version's brief is its own Groups & CRNs', as they were.
      catalogues: viewedVersion?.catalogues,
      // No count: the window counts the classes placed, the brief also those still to place.
      scope: narrowed ? "As filtered on the Semester plan" : "All cohorts",
      weeksFrom,
      keep: narrowed ? (row) => (row.crn ? crns.has(row.crn) : codes.has(row.courseCode.toUpperCase())) : () => true,
    });
  };
  const exportInput: SemesterExportInput = {
    semester: exportName,
    layout: "days",
    sections: [...exportSections.values()],
    roomSeats,
    weekOne: calendar,
    source: "plan",
  };

  return (
    /*
     * The page is exactly the screen and the grid scrolls inside it, as the Semester
     * Timetable's does: the controls and the week are what you steer by, so they stay put.
     */
    <section className="flex h-full min-h-0 flex-col">
      {/* The Semester Timetable's two rows: what you steer by, then its filter bar. */}
      <div className="mb-2 flex shrink-0 flex-wrap items-center gap-3">
        <h2 className="flex shrink-0 items-center gap-2 text-lg font-semibold text-[#171717]">
          <CalendarCheck size={18} aria-hidden="true" /> Semester plan
        </h2>
        <div className="flex flex-wrap items-center gap-1.5">
          <button type="button" aria-label="Previous week" disabled={monday <= firstMonday} onClick={() => goTo(shiftWeek(monday, -1))} className={STEP}>
            <ChevronLeft size={14} aria-hidden="true" />
          </button>
          <button type="button" onClick={() => goTo(thisWeek())} className={`${STEP} px-2 text-xs font-semibold`}>
            Current week
          </button>
          <button type="button" aria-label="Next week" disabled={monday >= lastMonday} onClick={() => goTo(shiftWeek(monday, 1))} className={STEP}>
            <ChevronRight size={14} aria-hidden="true" />
          </button>
          <TeachingWeek shown={monday} weekOne={calendar} sessions={sessions} until={lastMonday} onGo={goTo} />
          <span className="text-xs font-semibold text-[#344054]">{weekLabel(monday, sessions)}</span>
        </div>
        <div className="flex w-full flex-wrap items-center gap-2 sm:ml-auto sm:w-auto sm:justify-end">
          <label className="relative block w-full sm:w-64">
            <Search size={15} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[#667085]" aria-hidden="true" />
            <input
              type="search"
              aria-label="Search classes"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search"
              className="w-full rounded-md border border-[#d3d9e2] bg-white py-1.5 pl-8 pr-2 text-sm"
            />
          </label>
          <Zoom label="Width" value={widthZoom} {...WIDTH} onChange={setWidthZoom} />
          <Zoom label="Height" value={heightZoom} {...HEIGHT} onChange={setHeightZoom} />
          <button type="button" onClick={() => setExportOpen(true)} className={CONTROL}>
            <Download size={14} aria-hidden="true" /> Export
          </button>
          <button type="button" onClick={() => setVersionsOpen(true)} className={CONTROL}>
            <History size={14} aria-hidden="true" /> Versions
          </button>
          <span className="text-xs text-[#98a2b3]">{`${shownIds.size} of ${data.sections.length}`}</span>
          {narrowed ? (
            <button
              type="button"
              onClick={() => {
                setFilters([]);
                setQuery("");
              }}
              className="text-xs font-semibold text-[#1f4e79] underline"
            >
              Every class
            </button>
          ) : null}
        </div>
      </div>
      {viewedVersion ? (
        <VersionBanner
          version={viewedVersion.version}
          onBack={() => {
            setViewing("");
            setError("");
          }}
          onWorkbook={() => void versionWorkbook()}
          workbookBusy={workbookBusy}
        />
      ) : null}
      {error && !dialog ? (
        <p role="alert" className="mb-2 shrink-0 rounded-md border border-[#e5b7b9] bg-[#fdf3f3] px-4 py-2 text-sm text-[#a6292f]">
          {error}
        </p>
      ) : null}
      {shortening.length ? (
        <p data-shortening="" className="mb-2 flex shrink-0 items-start gap-2 rounded-md border border-[#9ccfc4] bg-[#f1f9f7] px-4 py-2 text-sm text-[#1f6f62]">
          <PeriodMark name={shortening[0].icon} size={15} className="mt-0.5 shrink-0" />
          <span>
            {shortening.map((period) => `${period.label}, ${periodDates(period)}: sessions shorter (${shorterWords(period.shorter ?? [])}).`).join(" ")}
            {shortenedHere
              ? ` ${shortenedHere} class${shortenedHere === 1 ? "" : "es"} this week end${shortenedHere === 1 ? "s" : ""} earlier, marked with this icon.`
              : ""}
          </span>
        </p>
      ) : null}
      {holidays.length || lost.length ? (
        <p className="mb-2 shrink-0 rounded-md border border-[#f0c36d] bg-[#fdf6e3] px-4 py-2 text-sm text-[#7a5d00]">
          {holidays.map((holiday) => `${formatDayAndMonth(holiday.date)}: ${holiday.label || "holiday"}, no classes.`).join(" ")}
          {lost.length
            ? ` Not held: ${lost.map((entry) => `${sectionLabel(sectionsById.get(entry.sectionId))} (${WEEKDAY_NAMES[entry.weekday - 1]} ${entry.startsAt})`).join("; ")}.`
            : ""}
        </p>
      ) : null}

      {/* The filters, over the week; the banners sit above them. */}
      <div className="mb-3 flex shrink-0 items-end gap-3">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <TableFilterBar columns={columns} filters={filters} optionsFor={(column) => optionsFor(rows, column)} onChange={setFilters} />
        </div>
      </div>
      {/* While the students' major or the course programme narrows the week: what it leaves out (9 Dec 2026). */}
      <ProgrammeFilterWarning
        rows={searched}
        columns={columns}
        filters={filters}
        setup={coursePrograms}
        majorsOf={(row) => row.majors}
        codeOf={(row) => row.code}
        noun={{ one: "class", many: "classes" }}
        noMajor="their group names no major on Groups & CRNs"
        alwaysShown={{ test: acrossAll, words: "The languages stay: they are taught across every cohort and major." }}
      />

      <div className="flex min-h-0 flex-1 gap-3">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <WeekTimeline
            fills
            timeCursor
            weekStart={monday}
            sessions={sessions}
            courses={courses}
            today={isoToday()}
            widthZoom={widthZoom}
            heightZoom={heightZoom}
            squeeze={{ width: widthZoom <= WIDTH.min }}
            atLeast={{ startMinute: 8 * 60, endMinute: 19 * 60 }}
            seatsOf={(room) => roomOf(room)?.seats ?? null}
            shading={shading}
            // The teacher's preferences on a class's hover (user, 9 Dec 2026), once the semester asks for them.
            about={
              wishSemester.data?.collection
                ? (session) => {
                    const entry = entryOf(session);
                    const section = entry ? sectionsById.get(entry.sectionId) : undefined;
                    if (!entry || !section) return null;
                    return (
                      <PlanPreferencesCard
                        teacherName={section.teacherName}
                        teacher={section.teacherId ? (wishRowOf.get(section.teacherId) ?? null) : null}
                        monday={mondayOfIso(entry.meetsOn)}
                        broken={brokenOf.get(entry) ?? NOTHING_BROKEN}
                      />
                    );
                  }
                : undefined
            }
            onHover={
              wishSemester.data?.collection
                ? (session) => {
                    const entry = session ? entryOf(session) : undefined;
                    hoverSoon(entry ? (sectionsById.get(entry.sectionId)?.teacherId ?? "") : "");
                  }
                : undefined
            }
            editing={readOnly ? undefined : {
              onHold: (session) => {
                const entry = session ? entryOf(session) : undefined;
                setHeld(entry ? (sectionsById.get(entry.sectionId)?.teacherId ?? "") : "");
              },
              onDraw: (slot) => {
                setError("");
                setPicked("");
                // Narrowed to one class to place, a drawn slot is that class.
                setDialog({ draft: draftFor(placeable.length === 1 ? placeable[0].id : "", slot, true) });
              },
              onOpen: (session) => {
                const entry = entryOf(session);
                if (!entry) return;
                setPicked(sectionsById.get(entry.sectionId)?.teacherId ?? "");
                openClass(entry);
              },
              onMove: (session, slot) => {
                const entry = entryOf(session);
                const series = entry ? seriesById.get(entry.seriesId) : undefined;
                if (!entry || !series) return;
                const changes: SeriesChanges = {};
                const weekday = weekdayOf(slot.date);
                // A class Ramadan shortens is moved at its full length: the period cuts it again where it lands (7 Dec 2026).
                const end = uncutEnd(entry, slot.start, slot.end, data.periods);
                if (weekday !== entry.weekday) changes.weekday = weekday;
                if (slot.start !== entry.startsAt) changes.startsAt = slot.start;
                if (end !== (entry.shortened?.endsAt ?? entry.endsAt)) changes.endsAt = end;
                if (Object.keys(changes).length) changeOne(entry, series, withUsualEnd(entry, changes, end));
              },
              dropType: SECTION_DRAG,
              carrying: dragging || undefined,
              // At the class's own length, as it will be placed.
              dropSlot: (slot) => (dragging ? { ...slot, end: endOf(sectionsById.get(dragging), slot.start, slot.end) } : null),
              judge,
              onDrop: (sectionId, slot) => {
                setError("");
                setDragging("");
                setDialog({ draft: draftFor(sectionId, slot) });
              },
            }}
          />
          {focusId && focusName ? (
            <p className="mt-1.5 flex shrink-0 flex-wrap items-center gap-x-2 text-xs text-[#667085]">
              {focusRow?.wishes ? (
                <>
                  <span className="font-semibold text-[#344054]">{focusName}&rsquo;s preferences:</span>
                  <span className="inline-flex items-center gap-1">
                    <span className="inline-block h-2.5 w-3 rounded-sm border border-[#a6292f]/40 bg-[#a6292f]/[0.15]" /> constraint
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="inline-block h-2.5 w-3 rounded-sm border border-[#b88a00]/40 bg-[#e9bd3a]/[0.25]" /> preference
                  </span>
                  {focusRow.wishes.status === "draft" ? <span>(a draft)</span> : null}
                </>
              ) : (
                <span>{focusName} hasn&rsquo;t given their preferences for this semester.</span>
              )}
              {!held && !hovered && picked ? (
                <button type="button" onClick={() => setPicked("")} className="font-semibold text-[#1f4e79] underline">
                  Hide
                </button>
              ) : null}
            </p>
          ) : (
            <p className="mt-1.5 shrink-0 text-xs text-[#667085]">
              {readOnly
                ? "A version is read-only. Go back to the live plan to change anything."
                : "Drag along a day to place a class, or drop one from the list. Drag a class to move it, its right-hand end to change its length; click it to open it."}
            </p>
          )}
        </div>

        {!sideOpen ? (
          // Folded away: a rail with the way back, and the two counts to open either tab.
          <aside className="hidden min-h-0 w-10 shrink-0 flex-col items-center gap-2 rounded-lg border border-[#d9dee7] bg-white py-2 lg:flex" aria-label="Side panel, folded">
            <button
              type="button"
              aria-label="Show the side panel"
              title="Show the side panel"
              onClick={() => setSideOpen(true)}
              className="rounded p-1 text-[#667085] hover:bg-[#f2f4f7] hover:text-[#344054]"
            >
              <ChevronsLeft size={16} aria-hidden="true" />
            </button>
            {(
              [
                { value: "tray", title: "Classes to place", count: toPlace.length, alarm: false },
                { value: "wishes", title: "Teachers' constraints broken this week", count: thisWeekBroken, alarm: thisWeekBroken > 0 },
              ] as const
            ).map((tab) => (
              <button
                key={tab.value}
                type="button"
                title={tab.title}
                aria-label={`${tab.title}: ${tab.count}`}
                onClick={() => {
                  setSide(tab.value);
                  setSideOpen(true);
                }}
                className={`rounded-full px-1.5 text-[11px] font-semibold tabular-nums ${
                  tab.alarm ? "bg-[#fdf3f3] text-[#a6292f]" : "bg-[#f2f4f7] text-[#667085]"
                }`}
              >
                {tab.count}
              </button>
            ))}
          </aside>
        ) : (
        <aside className="hidden min-h-0 w-[28rem] shrink-0 flex-col lg:flex" aria-label={side === "wishes" ? "Teachers' constraints" : "Classes to place"}>
          <div className="flex min-h-0 flex-1 flex-col rounded-lg border border-[#d9dee7] bg-white">
          {/*
            * Beside the week: the classes to place, or what the plan does to the teachers' wishes.
            * Two tabs on one line, the one open underlined, each with its count in a pill; the
            * wishes' three views beside them; and the fold, for the week to have the whole width.
            */}
          <div className="flex shrink-0 items-center gap-1.5 border-b border-[#e4e8ef] pr-1">
          <div role="tablist" aria-label="Beside the week" className="flex">
            {(
              [
                {
                  value: "tray",
                  label: "To place",
                  title: "Classes to place",
                  count: trayShown.length !== toPlace.length ? `${trayShown.length} of ${toPlace.length}` : String(toPlace.length),
                  alarm: false,
                },
                { value: "wishes", label: "Constraints", title: "Teachers' constraints broken this week", count: String(thisWeekBroken), alarm: thisWeekBroken > 0 },
              ] as const
            ).map((tab) => {
              const on = side === tab.value;
              return (
                <button
                  key={tab.value}
                  type="button"
                  role="tab"
                  id={`plan-side-${tab.value}`}
                  aria-selected={on}
                  aria-controls="plan-side-panel"
                  title={tab.title}
                  onClick={() => setSide(tab.value)}
                  className={`-mb-px flex items-center justify-center gap-1.5 whitespace-nowrap border-b-2 px-2.5 py-2 text-sm font-semibold ${
                    on ? "border-[#1f4e79] text-[#1f4e79]" : "border-transparent text-[#667085] hover:bg-[#f8fafc] hover:text-[#344054]"
                  }`}
                >
                  {tab.label}
                  <span
                    className={`rounded-full px-1.5 text-[11px] tabular-nums ${
                      tab.alarm ? "bg-[#fdf3f3] text-[#a6292f]" : on ? "bg-[#e8edf3] text-[#1f4e79]" : "bg-[#f2f4f7] text-[#667085]"
                    }`}
                  >
                    {tab.count}
                  </span>
                </button>
              );
            })}
          </div>
          <button
            type="button"
            aria-label="Fold the side panel away"
            title="Fold the side panel away"
            onClick={() => setSideOpen(false)}
            className={`ml-auto shrink-0 rounded p-1 text-[#667085] hover:bg-[#f2f4f7] hover:text-[#344054]`}
          >
            <ChevronsRight size={16} aria-hidden="true" />
          </button>
          </div>
          <div id="plan-side-panel" role="tabpanel" aria-labelledby={`plan-side-${side}`} className="flex min-h-0 flex-1 flex-col">
          {side === "wishes" ? (
            <div className="shrink-0 border-b border-[#eef1f5] px-3 py-2">
            <div role="group" aria-label="Which constraints" className="flex rounded-md bg-[#f2f4f7] p-0.5">
              {WISH_VIEWS.map((option) => {
                const on = wishView === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setWishView(option.value)}
                    className={`flex-1 whitespace-nowrap rounded px-1 py-0.5 text-[11px] font-semibold ${
                      on ? "bg-white text-[#1f4e79] shadow-sm" : "text-[#667085] hover:text-[#344054]"
                    }`}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
            </div>
          ) : null}
          {side === "wishes" ? (
            <PlanWishesPanel
              check={wishCheck}
              collection={wishSemester.data?.collection ?? null}
              week={weekNo}
              view={wishView}
              onFocus={(teacherId) => setPicked(teacherId)}
              failed={wishSemester.isError ? "The teachers' preferences could not be read." : undefined}
            />
          ) : (
          <>
          <div className="grid shrink-0 gap-2 border-b border-[#eef1f5] px-3 py-2.5">
            {/* The search, and the order as an icon beside it rather than a row of its own. */}
            <div className="flex items-center gap-1.5">
              <label className="relative block min-w-0 flex-1">
                <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[#667085]" aria-hidden="true" />
                <input
                  type="search"
                  aria-label="Search classes to place"
                  value={traySearch}
                  onChange={(event) => setTraySearch(event.target.value)}
                  placeholder="Course, group, CRN, teacher"
                  className="w-full rounded-md border border-[#d3d9e2] bg-white py-1.5 pl-8 pr-2 text-sm"
                />
              </label>
              <SortMenu value={traySort} options={TRAY_SORT} onChange={setTraySort} />
              <FilterMenu options={TRAY_SHOW.map((option) => ({ ...option, count: trayCounts[option.value] }))} chosen={trayFilters} onToggle={toggleTray} />
            </div>
            <FilterPills
              shortcut={{ label: "Still to place", count: trayCounts["to-place"] }}
              on={trayFilters.includes("to-place")}
              onShortcut={() => toggleTray("to-place")}
              pills={trayFilters
                .filter((show) => show !== "to-place")
                .map((show) => ({ key: show, label: TRAY_SHOW.find((option) => option.value === show)?.label ?? show, onRemove: () => toggleTray(show) }))}
            />
          </div>
          <ul className="min-h-0 flex-1 divide-y divide-[#f2f4f7] overflow-y-auto">
            {trayShown.map((section) => {
              const course = courses.get(keyOf(section));
              const doneHours = placed.get(section.id) ?? 0;
              const asked = hoursAsked(section);
              const excused = excusedCuts.get(section.id);
              const share = asked ? Math.min(1, doneHours / asked) : doneHours ? 1 : 0;
              const over = asked > 0 && doneHours > asked + 0.01;
              const facts = [section.courseCode, section.crn ? `CRN ${section.crn}${section.crnKept ? ", no longer on Groups & CRNs" : ""}` : "no CRN yet", section.teacherName || "no teacher yet"];
              if (section.gone) {
                return (
                  <li key={section.id} className="bg-[#fdf3f3] px-3 py-2">
                    <p className="truncate text-sm font-semibold text-[#a6292f]" title={section.title}>
                      {sectionLabel(section)}
                    </p>
                    <p className="text-xs text-[#a6292f]">
                      No longer on Groups & CRNs, but still on the calendar (<ClockHours hours={doneHours} /> placed).
                    </p>
                    {readOnly ? null : (
                      <button
                        type="button"
                        onClick={() => {
                          setError("");
                          setTakingOff(section);
                        }}
                        className="mt-1 text-xs font-semibold text-[#a6292f] underline"
                      >
                        Take it off the plan
                      </button>
                    )}
                  </li>
                );
              }
              return (
                <li
                  key={section.id}
                  draggable={!readOnly}
                  onDragStart={(event) => {
                    if (readOnly) return;
                    event.dataTransfer.setData(SECTION_DRAG, section.id);
                    event.dataTransfer.effectAllowed = "copyMove";
                    listDrag.current = true;
                    setHeld(section.teacherId ?? "");
                    setDragging(section.id);
                  }}
                  onDragEnd={() => {
                    listDrag.current = false;
                    setHeld("");
                    setDragging("");
                  }}
                  // Never a word of it selected: a drag that starts on selected text carries the text, not the class.
                  className={`select-none px-3 py-2 hover:bg-[#f8fafc] ${readOnly ? "" : "cursor-grab active:cursor-grabbing"}`}
                >
                  <div className="flex items-start gap-2">
                    <span className="mt-1 h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: course?.color ?? "#1f4e79" }} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold text-[#344054]" title={section.title}>
                        {section.places.length ? sectionLabel(section) : section.title || section.courseCode}
                      </p>
                      <p className="truncate text-xs text-[#667085]">
                        {(section.places.length ? facts.slice(1) : facts).filter(Boolean).join(" · ")}
                      </p>
                      <TrayCoursePlan
                        section={section}
                        coursePlanOf={coursePlanOf}
                        teachingWeeks={teachingWeeks}
                        off={drift.get(section.id)?.lines ?? null}
                      />
                      <TrayIssueWeeks label="Clash" tone="clash" weeks={clashWeeks.get(section.id)} onWeek={(week) => goTo(weekStartOf(week, calendar))} />
                      <TrayIssueWeeks label="Breaks a constraint" tone="must" weeks={constraintWeeks.get(section.id)} onWeek={(week) => goTo(weekStartOf(week, calendar))} />
                      {wishSemester.data?.collection && section.teacherId && !answeredIds.has(section.teacherId) ? (
                        <span className="mt-0.5 inline-block rounded-full bg-[#f2f4f7] px-1.5 text-[11px] text-[#667085]">
                          no preferences
                        </span>
                      ) : null}
                      {section.untimed && !doneHours ? (
                        // No slot to find: said where its hours would be, not a bar at nought.
                        <p className="mt-1 text-xs text-[#667085]" title="Marked on Groups & CRNs as needing no slot: an internship, a project, a course taught online. It can still be placed, should it meet after all.">
                          Not timetabled{asked ? <> · <ClockHours hours={asked} /></> : null}
                        </p>
                      ) : (
                      <div className="mt-1 flex items-center gap-2">
                        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[#eef1f5]">
                          <div className={`h-full ${over ? "bg-[#d92d20]" : share >= 1 ? "bg-[#2f6b3d]" : "bg-[#1f4e79]"}`} style={{ width: `${share * 100}%` }} />
                        </div>
                        <span className={`shrink-0 text-xs tabular-nums ${over ? "font-semibold text-[#a6292f]" : "text-[#667085]"}`}>
                          <ClockHours hours={doneHours} />
                          {asked ? (
                            <>
                              {" of "}
                              {excused ? (
                                <span
                                  className="inline-flex items-center gap-0.5"
                                  title={`${clockHours(section.hours ?? 0)} less ${clockHours(excused.hours)} that ${excused.label} takes: no need to make it up for ${excused.for.join(", ")}`}
                                >
                                  <PeriodMark name={excused.icon} size={11} className="text-[#1f6f62]" />
                                  <ClockHours hours={asked} />
                                  {/* The class's actual hours beside them (user, 17 Dec 2026): "48h of ◷48h (50h)". */}
                                  <span className="ml-0.5 text-[#98a2b3]">
                                    (<ClockHours hours={section.hours ?? 0} />)
                                  </span>
                                </span>
                              ) : (
                                <ClockHours hours={asked} />
                              )}
                            </>
                          ) : null}
                        </span>
                      </div>
                      )}
                    </div>
                    {readOnly ? null : (
                    <button
                      type="button"
                      aria-label={`Place ${section.places.length ? sectionLabel(section) : section.title || section.courseCode}`}
                      onClick={() => {
                        setError("");
                        setDialog({ draft: draftFor(section.id, { date: toIsoDate(monday), start: "08:30", end: "10:00" }) });
                      }}
                      className="rounded p-1 text-[#1f4e79] hover:bg-[#e8edf3]"
                    >
                      <Plus size={15} />
                    </button>
                    )}
                  </div>
                </li>
              );
            })}
            {!trayShown.length ? (
              <li className="px-3 py-4 text-sm text-[#667085]">
                {data.sections.length ? (
                  toPlace.length ? (
                    "No class here matches."
                  ) : (
                    "Nothing here to place."
                  )
                ) : (
                  <>
                    No classes yet. They come from Groups & CRNs: give {data.name || "this semester"}&rsquo;s cohorts their
                    sets, courses and groups there, and each group&rsquo;s classes appear here to place.
                    {onOpenGroups ? (
                      <button type="button" onClick={onOpenGroups} className="mt-2 block font-semibold text-[#1f4e79] underline">
                        Open Groups & CRNs
                      </button>
                    ) : null}
                  </>
                )}
              </li>
            ) : null}
          </ul>
          </>
          )}
          </div>
          </div>
        </aside>
        )}
      </div>

      {dialog ? (
        <PlanClassDialog
          open
          plan={data}
          rooms={rooms.map((room) => room.code)}
          initial={dialog.draft}
          wishTeachers={wishSemester.data?.collection ? wishTeachers : undefined}
          coursePlan={(() => {
            const section = sectionsById.get(dialog.draft.sectionId);
            const classPlan = section ? classPlanOf(section, coursePlanOf, teachingWeeks) : null;
            if (!section || !classPlan) return null;
            const laid = sessionsOf(classPlan.weeks) > 0;
            const own = Object.keys(classPlan.lengths).length ? ` (${lengthWords(classPlan.lengths, clockHours)})` : "";
            return {
              words: `${classPlan.component}${classPlan.part ? ` part ${classPlan.part}` : ""} ${laid ? layoutWords(classPlan.weeks).toLowerCase() : "(weeks not laid out yet)"}, sessions of ${clockHours(classPlan.length)}${own}`,
              weeks: laid ? proposedWeeks(data, section, classPlan, dialog.series?.id ?? "") : null,
              length: classPlan.length,
              lengths: classPlan.lengths,
              uneven: classPlan.uneven ?? null,
              exams: classPlan.exams,
              order: (() => {
                const course = coursePlanOf.get(section.courseCode.toUpperCase());
                return course ? orderWords(course) : [];
              })(),
            };
          })()}
          editing={
            dialog.entry && dialog.series
              ? {
                  week: dialog.entry.week,
                  meetsOn: dialog.entry.meetsOn,
                  shortened: dialog.entry.shortened ? { ...dialog.entry.shortened, endsOn: dialog.entry.endsAt } : undefined,
                  seriesWeeks: dialog.series.weeks.length,
                  seriesId: dialog.series.id,
                  updatedBy: dialog.series.updatedBy,
                  updatedAt: dialog.series.updatedAt,
                }
              : undefined
          }
          busy={place.isPending || change.isPending}
          error={error}
          onSave={save}
          onDelete={dialog.entry ? askDelete : undefined}
          onClose={() => {
            setDialog(null);
            setError("");
          }}
        />
      ) : null}
      {pending ? (
        <ScopeDialog
          open
          verb={pending.verb}
          when={`${WEEKDAY_NAMES[pending.entry.weekday - 1]} ${formatDayAndMonth(pending.entry.meetsOn)}`}
          week={pending.entry.week}
          firstWeek={pending.series.weeks[0]}
          count={pending.series.weeks.length}
          movedApart={pending.series.moves.length}
          busy={change.isPending || remove.isPending}
          onChoose={(scope) => {
            const at = scope === "all" ? undefined : pending.entry.week;
            if (pending.verb === "change") change.mutate({ series: pending.series, scope, week: at, changes: pending.changes });
            else remove.mutate({ series: pending.series, scope, week: at });
          }}
          onClose={() => setPending(null)}
        />
      ) : null}
      {dropping ? (
        <DropWeeksDialog
          open
          name={sectionLabel(sectionsById.get(dropping.entry.sectionId))}
          weeks={dropping.series.weeks}
          kept={dropping.weeks}
          going={dropping.going.map((each) => ({ week: each.week, when: `${WEEKDAY_NAMES[each.weekday - 1].slice(0, 3)} ${formatDayAndMonth(each.meetsOn)}` }))}
          onlyThis={
            dropping.alone
              ? { week: dropping.entry.week, when: `${WEEKDAY_NAMES[dropping.entry.weekday - 1].slice(0, 3)} ${formatDayAndMonth(dropping.entry.meetsOn)}` }
              : undefined
          }
          busy={change.isPending}
          onKeepEditing={() => setDropping(null)}
          onOnlyThis={() =>
            dropping.alone && change.mutate({ series: dropping.series, scope: "one", week: dropping.entry.week, changes: dropping.alone })
          }
          onTakeOff={() => change.mutate({ series: dropping.series, scope: "all", changes: dropping.changes })}
        />
      ) : null}
      <ConfirmDialog
        open={Boolean(takingOff)}
        title="Take this class off the plan?"
        description={
          takingOff
            ? `${sectionLabel(takingOff)} is no longer on Groups & CRNs. Every class of it placed on the calendar comes off, for everybody.`
            : ""
        }
        confirmLabel="Take it off"
        busy={takeOff.isPending}
        onConfirm={() => takingOff && takeOff.mutate(takingOff)}
        onClose={() => setTakingOff(null)}
      />
      <ConfirmDialog
        open={Boolean(confirmDelete)}
        title="Delete this class?"
        description={
          confirmDelete
            ? `${sectionLabel(sectionsById.get(confirmDelete.entry.sectionId))}, ${weeksSaid(confirmDelete.series.weeks)}. It comes off the plan for everybody.`
            : ""
        }
        confirmLabel="Delete"
        busy={remove.isPending}
        onConfirm={() => confirmDelete && remove.mutate({ series: confirmDelete.series, scope: "all" })}
        onClose={() => setConfirmDelete(null)}
      />
      <PlanVersionsDialog
        open={versionsOpen}
        termCode={data.termCode}
        semester={data.name || data.termCode}
        viewing={viewing}
        onView={(versionId) => {
          setViewing(versionId);
          setVersionsOpen(false);
          setError("");
          // Nothing half-done on the live plan carries over onto a version.
          setDialog(null);
          setPending(null);
        }}
        onClose={() => setVersionsOpen(false)}
      />
      <SemesterExport
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        input={exportInput}
        shown={`${exportSections.size} of ${data.sections.length} classes`}
        brief={briefOfShown}
      />
    </section>
  );
}

/**
 * A class's share of its course's plan, in the list of classes to place: the weeks its lead
 * laid its component out in and one session's length — and, amber, that what is placed of it
 * does not keep to them.
 */
function TrayCoursePlan({
  section,
  coursePlanOf,
  teachingWeeks,
  off,
}: {
  section: PlanSection;
  coursePlanOf: Map<string, CoursePlan>;
  teachingWeeks: number[];
  off: string[] | null;
}) {
  const classPlan = classPlanOf(section, coursePlanOf, teachingWeeks);
  if (!classPlan) return null;
  const laid = sessionsOf(classPlan.weeks) > 0;
  return (
    <p data-course-plan={section.id} className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[11px] text-[#475467]">
      <span className="truncate" title={`Course plan: ${classPlan.component}${classPlan.part ? ` part ${classPlan.part}` : ""}, ${clockHours(classPlan.hours)}${classPlan.component === "CM" ? "" : " a group"}`}>
        Course plan · {laid ? layoutWords(classPlan.weeks) : "weeks not laid out yet"} · <ClockHours hours={classPlan.length} />
        {Object.keys(classPlan.lengths).length ? ` (${lengthWords(classPlan.lengths, clockHours)})` : ""}
      </span>
      {off ? (
        <span title={off.join("\n")} className="rounded-full bg-[#fdf6e3] px-1.5 font-semibold text-[#8a6116]">
          off the plan
        </span>
      ) : null}
      {Object.keys(classPlan.exams ?? {}).length ? (
        // A week of it holds an exam (26 Nov 2026): that week's class is tagged Exam once placed.
        <span
          title={`Exam in ${weeksSaid(Object.keys(classPlan.exams ?? {}).map(Number).sort((a, b) => a - b)).toLowerCase()}`}
          className="rounded-full bg-[#f4f0fd] px-1.5 font-semibold text-[#53389e]"
        >
          exam
        </span>
      ) : null}
      {classPlan.uneven ? (
        // The lead's weeks run unevenly: the weeks proposed for it are bunched up, on purpose or not.
        <span
          title={`${classPlan.uneven.words}.\n${classPlan.uneven.reason ? `The lead's reason: ${classPlan.uneven.reason}` : "No reason given."}`}
          className="rounded-full border border-[#e5b454] px-1.5 font-semibold text-[#8a6116]"
        >
          uneven
        </span>
      ) : null}
    </p>
  );
}

/**
 * A class's weeks with a clash or a broken constraint, on its line in the list (17 Dec 2026):
 * "Clash in weeks 3 · 7", each week pressed to show it.
 */
function TrayIssueWeeks({ label, tone, weeks, onWeek }: { label: string; tone: "clash" | "must"; weeks: number[] | undefined; onWeek: (week: number) => void }) {
  if (!weeks?.length) return null;
  const look = tone === "clash" ? "text-[#b42318]" : "text-[#a15c07]";
  return (
    <p data-issue={tone} className={`mt-0.5 flex flex-wrap items-center gap-x-1 text-[11px] font-semibold ${look}`}>
      <AlertTriangle size={11} aria-hidden="true" />
      {label} in week{weeks.length === 1 ? "" : "s"}
      {weeks.map((week, at) => (
        <span key={week} className="inline-flex items-center">
          {at ? <span aria-hidden="true" className="mr-1 font-normal text-[#98a2b3]">·</span> : null}
          <button type="button" onClick={() => onWeek(week)} title={`Show week ${week}`} className="underline-offset-2 hover:underline">
            {week}
          </button>
        </span>
      ))}
    </p>
  );
}
