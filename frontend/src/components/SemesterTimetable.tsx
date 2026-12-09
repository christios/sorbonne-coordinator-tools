import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarRange, DoorOpen, Download, Search, TriangleAlert } from "lucide-react";
import { Tooltip } from "radix-ui";
import { useMemo, useState } from "react";

import { CrnRecord } from "@/components/CrnRecord";
import { ScreenLoading } from "@/components/ScreenLoading";
import { RoomsEditor } from "@/components/RoomsEditor";
import { SemesterExport } from "@/components/SemesterExport";
import { SectionTimetable, type TimetableEntry } from "@/components/SectionTimetable";
import { ProgrammeFilterWarning } from "@/components/ProgrammeFilterWarning";
import { TableFilterBar } from "@/components/TableFilterBar";
import { usePageState } from "@/components/usePageState";
import { useCoursePrograms } from "@/components/useCoursePrograms";
import { Zoom } from "@/components/TimelineZoom";
import { useKeptNumber } from "@/services/keptNumber";
import { HEIGHT, WIDTH } from "@/services/timelineZoom";
import { buildCards, cardSubRows, rowsPerPart, subRowLabel, teaches } from "@/services/courseCards";
import { fetchActiveCrns, fetchFacilitySections, fetchTermCrns, type ActiveCrn, registerRow } from "@/services/portalLists";
import { optionsFor, type GridColumn } from "@/services/studentColumns";
import { applyFilters, applyFiltersSparing, type FilterColumn, type FilterModel } from "@/services/tableFilter";
import { DAY_NAMES, formatRoom, parseIsoDate } from "@/services/weekSchedule";
import { programCode } from "@/services/programmes";
import { COURSE_PROGRAMME, STUDENTS_MAJOR, withProgrammeColumn } from "@/services/coursePrograms";
import { fieldHeld } from "@/services/rosterStore";
import { ALL_COHORTS, fetchAssignmentMajors, fetchAssignments, fetchCourseCards } from "@/services/studentDatabase";
import { fetchTermWeeks } from "@/services/termWeeks";
import { fetchSessionChanges } from "@/services/sessionChanges";
import { useRooms } from "@/services/rooms";
import type { SemesterExportInput } from "@/services/semesterPdf";
import { fetchTimetableTerms, type TimetableTerm } from "@/services/timetables";

/*
 * On a phone a week one screen wide is a column of slivers — "MATH-" and "SCEN" — so it
 * opens three and a half screens wide there, readable, and scrolls sideways under the
 * days, which stay put. Only where this browser has not chosen a width of its own.
 */
const widthStart = () => (typeof window !== "undefined" && window.innerWidth < 640 ? 3.5 : WIDTH.start);

/** A section as the filters read it: the entry, and what its cohort, majors, set and classes are. */
type SectionRow = TimetableEntry & {
  cohorts: string[];
  majors: string[];
  subject: string;
  set: string;
  rooms: string[];
  days: string[];
  /** A language group: All cohorts' set, taught across every cohort and major. */
  acrossAll: boolean;
};

/** The subject is the code's first segment: MATH-222 and MATH-351 are one subject. */
const subjectOf = (code: string) => (code.split("-", 1)[0] || code).toUpperCase();
/** "Mon", for a class's date. */
const dayOf = (date: string) => DAY_NAMES[parseIsoDate(date).getDay()];

const column = (id: string, displayName: string, type: GridColumn<SectionRow>["type"], accessor: (row: SectionRow) => unknown): GridColumn<SectionRow> => ({
  id,
  displayName,
  type,
  accessor,
  defaultWidth: 120,
});
/** Everything a section can be filtered on, the way a table's columns can. */
const COLUMNS: GridColumn<SectionRow>[] = [
  // Several for a language class: the cohorts whose students sit in it.
  column("cohort", "Cohort", "multiOption", (row) => row.cohorts),
  // The students', beside the course's programme: the two are told apart by name (9 Dec 2026).
  { ...column("majors", STUDENTS_MAJOR.displayName, "multiOption", (row) => row.majors), hint: STUDENTS_MAJOR.hint },
  column("subject", "Subject", "option", (row) => row.subject),
  column("code", "Course", "option", (row) => row.code),
  column("title", "Title", "text", (row) => row.title),
  column("crn", "CRN", "text", (row) => row.crn),
  column("set", "Set", "option", (row) => row.set),
  column("group", "Group", "option", (row) => row.group ?? ""),
  column("staff", "Teacher", "option", (row) => row.staff ?? ""),
  column("rooms", "Room", "multiOption", (row) => row.rooms),
  column("days", "Day", "multiOption", (row) => row.days),
];
/** The two that are the classes' own, for keeping a kept section's matching classes only. */
const CLASS_COLUMNS: FilterColumn<{ rooms: string[]; days: string[] }>[] = [
  { id: "rooms", displayName: "Room", type: "multiOption", accessor: (row) => row.rooms },
  { id: "days", displayName: "Day", type: "multiOption", accessor: (row) => row.days },
];

/**
 * `scope id|group id -> who is placed there, and on which sub-row`, from each cohort's
 * placements and their sub-rows, read in that order. Out here so it is the same function
 * every render, which is what lets the queries keep its answer until theirs change.
 */
function placedByGroup(reads: { data?: Record<string, Record<string, string>> }[]) {
  // `cohort` is the cohort's place in the reads — the one it is filed under, its own.
  const byGroup = new Map<string, { studentId: string; subRow: string; cohort: number }[]>();
  for (let index = 0; index < reads.length; index += 2) {
    const subRowsOf = reads[index + 1]?.data ?? {};
    for (const [studentId, byScope] of Object.entries(reads[index].data ?? {})) {
      for (const [scopeId, groupId] of Object.entries(byScope)) {
        const key = `${scopeId}|${groupId}`;
        byGroup.set(key, [
          ...(byGroup.get(key) ?? []),
          { studentId, subRow: subRowsOf[studentId]?.[scopeId] ?? "", cohort: index / 2 },
        ]);
      }
    }
  }
  return byGroup;
}

/**
 * A whole semester's week, as a page rather than a card.
 *
 * Every other calendar here answers "when is this ONE thing taught" — a student's week, a
 * teacher's, a CRN's — and fits in a card beside other cards. None of them answers the
 * question a coordinator asks while moving a class: what else is in that hour. That
 * question is about the whole department at once, and the whole department does not fit in
 * a card, so this takes the page.
 *
 * Three things follow from the scale, and each was a correction to a first version that
 * treated this like the small calendars:
 *
 * - **Stacked, not side by side.** Sixteen sections share the worst hour of a real
 *   semester. Side by side that is sixteen coloured slivers; stacked, each keeps the full
 *   width of its day and gives up height, which the zoom gives back.
 * - **Zoom on both axes.** With stacking, height is the currency — an hour has to be able
 *   to grow until its classes are readable, and the week scrolls rather than shrinking to
 *   fit.
 * - **The boxes open.** A class on any other calendar here opens its CRN; there is no
 *   reason this one should be the exception, and it is the calendar you are most likely to
 *   be looking at when you want to know what a section actually is.
 */
export function SemesterTimetable({
  layout = "days",
  termId,
}: {
  /** Days down the side — the Timetable page — or rooms, for the Rooms page. */
  layout?: Layout;
  /** The semester the address names; the published one when it names none we know. */
  termId: string;
}) {
  const terms = useQuery({ queryKey: ["timetable-terms"], queryFn: fetchTimetableTerms });
  const all = terms.data ?? [];
  if (terms.isLoading) return <ScreenLoading label="Loading semesters…" />;
  if (terms.isError) {
    return (
      <p role="alert" className="text-sm text-[#a6292f]">
        {terms.error.message}
      </p>
    );
  }
  if (all.length === 0) return <p className="text-sm text-[#667085]">The Student Hub holds no semester yet.</p>;
  const term = all.find((candidate) => candidate.id === termId) ?? all.find((candidate) => candidate.isPublished) ?? all[0];
  // Keyed on the semester, so one semester's week and coverage never carry into another's.
  return <SemesterWeek key={term.id} layout={layout} term={term} />;
}

type Layout = "days" | "rooms";

function SemesterWeek({ layout, term }: { layout: Layout; term: TimetableTerm }) {
  const client = useQueryClient();
  const rooms = layout === "rooms";
  /*
   * The filters and the zooms, kept by this browser.
   *
   * They were the page's alone, so a step to a CRN's record or another page and back put
   * every one of them to its default — the cohort, the teachers, the height an hour needs
   * to be readable, all chosen again. A preference, not a fact about the department:
   * this browser's, as the cohort picker's is.
   */
  // The filters and the search are the tables' own, kept ten minutes like theirs.
  const kept = rooms ? "rooms" : "semester-timetable";
  const [filters, setFilters] = usePageState<FilterModel[]>(`${kept}:filters`, []);
  const [query, setQuery] = usePageState(`${kept}:search`, "");
  // A room's whole week along one line, or one day with room to read every box.
  const [span, setSpan] = usePageState<"day" | "week">("rooms:span", "day");
  const [widthZoom, setWidthZoom] = useKeptNumber("semester-timetable:width", { ...WIDTH, start: widthStart() });
  const [heightZoom, setHeightZoom] = useKeptNumber("semester-timetable:height", HEIGHT);
  const [showingCrn, setShowingCrn] = useState<ActiveCrn | null>(null);
  // Where the week's arrows and dates go, so they cost no row of their own.
  const [navSlot, setNavSlot] = useState<HTMLDivElement | null>(null);
  // What the sweep could not draw. The grid hides the sentences that usually say so, and
  // silence about it would read as a complete week.
  const [missing, setMissing] = useState<{ unasked: string[]; gone: string[]; unbooked: string[] }>({
    unasked: [],
    gone: [],
    unbooked: [],
  });

  // Where this semester's Week 1 is, from Settings → Semesters, so the week says its number.
  const weeks = useQuery({ queryKey: ["term-weeks"], queryFn: fetchTermWeeks, retry: false, staleTime: 60_000 });

  const held = useQuery({
    queryKey: ["term-crns", term.id],
    queryFn: () => fetchTermCrns(term.id),
    retry: false,
  });
  // The department's own list, so a box knows whether there is a record behind it to open.
  const register = useQuery({ queryKey: ["active-crns", ""], queryFn: () => fetchActiveCrns(), retry: false });
  // Read in this semester's term: the registrar reuses CRN numbers from term to term.
  const inRegister = (crn: string) => registerRow(register.data ?? [], crn, held.data?.portalTermCode ?? "");

  /*
   * Course-level rows, which are not classes and are never drawn.
   *
   * A mutualized course keeps one row of its own that the real sections hang from. Nobody
   * registers into it, so the sweep never asks the registrar about it, so it lands among
   * the ones the grid could not draw — thirty of them on a semester where eighteen sections
   * are genuinely missing. Counting those made the honest number unreadable.
   *
   * `childCount` alone is not enough to set one aside: a row that both parents others and
   * is itself taught somewhere on a card IS a class, and its absence from the week is a
   * real absence. Only a parent that teaches nobody is passed over.
   */
  const passedOver = useMemo(() => {
    const rows = register.data ?? [];
    return new Set(rows.filter((row) => row.childCount > 0 && row.usedBy === 0).map((row) => row.crn));
  }, [register.data]);
  const notDrawn = useMemo(() => {
    const keep = (crns: string[]) => crns.filter((crn) => !passedOver.has(crn));
    const [unasked, gone, unbooked] = [keep(missing.unasked), keep(missing.gone), keep(missing.unbooked)];
    const setAside = missing.unasked.length + missing.gone.length + missing.unbooked.length
      - (unasked.length + gone.length + unbooked.length);
    return { unasked, gone, unbooked, setAside, total: unasked.length + gone.length + unbooked.length };
  }, [missing, passedOver]);

  /*
   * Which group of ours each section stands for — "TD 3", "CM 1 · Physics".
   *
   * Walked out of the cards rather than asked for, because a CRN is a cell of the matrix
   * and nothing indexes the matrix by it; the CRN record does the same walk for the same
   * reason. Worth the read: on a grid of the whole department the group is the second
   * thing you want after the course, ahead of the room and well ahead of the hour, which
   * the box's own position already tells you.
   */
  const catalogues = useQuery({ queryKey: ["course-cards"], queryFn: fetchCourseCards, retry: false });
  /*
   * And the majors of the students placed in it, by code — PHYS, MATH.
   *
   * Who is placed where is the server's; what each of them majors in is the registrar's
   * word and lives in this browser alone, as the names do. A class of a sub-row counts the
   * students on the sub-rows it teaches; one of a group with none counts everybody in the
   * group. A section nobody is placed in has no major, and neither does a student this
   * browser holds nothing for.
   */
  // The cohorts of students: All cohorts' placements are each filed under one of them already.
  const cohortsRead = useMemo(
    () => (catalogues.data ?? []).map((catalogue) => catalogue.cohort).filter((cohort) => cohort.id !== ALL_COHORTS),
    [catalogues.data],
  );
  const cohortIds = cohortsRead.map((cohort) => cohort.id);
  const placed = useQueries({
    queries: cohortIds.flatMap((cohortId) => [
      { queryKey: ["assignments", cohortId], queryFn: () => fetchAssignments(cohortId), retry: false },
      { queryKey: ["assignment-majors", cohortId], queryFn: () => fetchAssignmentMajors(cohortId), retry: false },
    ]),
    combine: placedByGroup,
  });
  const programmes = useQuery({
    queryKey: ["field-held", "MAJOR_CODE_DESC"],
    queryFn: () => fieldHeld("MAJOR_CODE_DESC"),
    staleTime: 60_000,
  });
  const { groupOf, cohortOf, majorsOf, acrossAll } = useMemo(() => {
    const majorOf = programmes.data ?? {};
    const groups = new Map<string, string>();
    const across = new Set<string>();
    const whose = new Map<string, Set<string>>();
    const majors = new Map<string, Set<string>>();
    const everyCohort = cohortsRead.map((cohort) => cohort.name);
    /*
     * Only this semester's sets. The registrar reuses CRN numbers from term to term, so a
     * Semester 2 section numbered like a Semester 1 language group was called FYS's and
     * given that group's name.
     */
    for (const card of buildCards(catalogues.data ?? [], () => "", []).filter((card) => !card.termId || card.termId === term.id)) {
      for (const set of card.sets) {
        for (const row of set.rows.filter((entry) => teaches(entry)).flatMap((entry) => rowsPerPart(entry))) {
          const crn = row.section?.crn;
          if (!crn) continue;
          // Every group a CRN is taught to adds its students' majors; the first names it.
          const subRows = cardSubRows(row).map((major) => major.id);
          const students = (placed.get(`${set.scope.id}|${row.group.id}`) ?? []).filter(
            (student) => !subRows.length || !student.subRow || subRows.includes(student.subRow),
          );
          const codes = students.map((student) => programCode(majorOf[student.studentId] ?? "")).filter(Boolean);
          majors.set(crn, new Set([...(majors.get(crn) ?? []), ...codes]));
          /*
           * Whose class it is: its set's cohort — or, for All cohorts' sets, the cohorts of
           * the students in it. A1-G1 is FYS's, L1's, L2's and L3's; a language group nobody
           * is placed in yet could be anybody's, so it is every cohort's.
           */
          const placedCohorts = students.map((student) => cohortsRead[student.cohort]?.name ?? "").filter(Boolean);
          const these = card.cohortId !== ALL_COHORTS ? [card.cohortName] : placedCohorts.length ? placedCohorts : everyCohort;
          // Its course too, so a section of it the portal lists but no group holds yet is a language all the same.
          if (card.cohortId === ALL_COHORTS) across.add(crn).add(`code:${card.code.toUpperCase()}`);
          whose.set(crn, new Set([...(whose.get(crn) ?? []), ...these]));
          if (groups.has(crn)) continue;
          groups.set(crn, `${set.scope.code} ${subRowLabel(row.group.label, row.major?.program ?? "", (row.group.majors ?? []).length)}`.trim());
        }
      }
    }
    return { groupOf: groups, cohortOf: whose, majorsOf: majors, acrossAll: across };
  }, [catalogues.data, cohortsRead, placed, programmes.data, term.id]);

  const all = useMemo<TimetableEntry[]>(() => {
    const crns = held.data?.crns ?? {};
    const termCode = held.data?.portalTermCode ?? "";
    return Object.entries(crns)
      .filter(([, course]) => course.status === "in_portal")
      .map(([crn, course]) => ({
        termCode,
        crn,
        code: course.courseCode,
        title: course.title,
        staff: course.teacherName,
        group: groupOf.get(crn) ?? "",
        // Not shown in the box — it is the filter's business, and the group already says
        // most of it — but carried so the filter has something to read.
        // One colour per COURSE, so a course's sections read as one thing across the week.
        colorKey: course.courseCode,
      }));
  }, [held.data, groupOf]);

  /*
   * Every section with what can be asked of it, for the same filter bar the tables have.
   *
   * The rooms and the weekdays are the classes', read from the same sweep the grid draws:
   * a section is kept when any of its classes answers, and the grid then draws only the
   * classes that do — asking for 5.111 shows Monday in 5.111, not the Wednesday elsewhere.
   */
  const termCode = held.data?.portalTermCode ?? "";
  const meetings = useQuery({
    queryKey: ["facility-sections", termCode, all.map((entry) => entry.crn).sort().join(",")],
    queryFn: () => fetchFacilitySections(termCode, all.map((entry) => entry.crn).sort()),
    enabled: Boolean(termCode) && all.length > 0,
    retry: false,
  });
  const classesOf = useMemo(
    () => new Map((meetings.data?.sections ?? []).map((section) => [section.crn, section.meetings])),
    [meetings.data],
  );
  const rows = useMemo<SectionRow[]>(
    () =>
      all.map((entry) => {
        const classes = classesOf.get(entry.crn) ?? [];
        return {
          ...entry,
          cohorts: [...(cohortOf.get(entry.crn) ?? [])].sort(),
          majors: [...(majorsOf.get(entry.crn) ?? [])].sort(),
          subject: subjectOf(entry.code),
          set: (entry.group ?? "").split(" ", 1)[0] ?? "",
          rooms: [...new Set(classes.map((meeting) => formatRoom(meeting.room)).filter(Boolean))],
          days: [...new Set(classes.map((meeting) => dayOf(meeting.meetsOn)))],
          acrossAll: acrossAll.has(entry.crn) || acrossAll.has(`code:${entry.code.toUpperCase()}`),
        };
      }),
    [all, classesOf, cohortOf, majorsOf, acrossAll],
  );
  // A Course programme filter beside the students' major: by the course's programme, where the major is the students'.
  const coursePrograms = useCoursePrograms();
  const columns = useMemo(
    () => withProgrammeColumn(COLUMNS, coursePrograms, (row) => row.code, "majors", COURSE_PROGRAMME),
    [coursePrograms],
  );
  const searched = useMemo(() => {
    const words = query.trim().toLowerCase();
    if (!words) return rows;
    return rows.filter((row) =>
      [row.crn, row.code, row.title, row.staff ?? "", row.group ?? "", ...row.cohorts, ...row.rooms]
        .join(" ")
        .toLowerCase()
        .includes(words),
    );
  }, [rows, query]);
  // The language groups answer every cohort, major and programme asked for (user, 9 Dec 2026).
  const shown = useMemo(() => applyFiltersSparing(searched, columns, filters, (row) => row.acrossAll), [searched, columns, filters]);
  // The classes of a kept section that the room and weekday filters keep.
  const perClass = useMemo(() => filters.filter((filter) => filter.columnId === "rooms" || filter.columnId === "days"), [filters]);
  const sessionFilter = useMemo(
    () =>
      perClass.some((filter) => filter.values.length)
        ? (session: { room: string; date: string }) =>
            applyFilters([{ rooms: [formatRoom(session.room)], days: [dayOf(session.date)] }], CLASS_COLUMNS, perClass).length > 0
        : undefined,
    [perClass],
  );
  const narrowed = filters.some((filter) => filter.values.length) || Boolean(query.trim());

  /*
   * The export: what is on the page, every week of it. The notes — cancelled, covered —
   * are read only once somebody asks for the file; the grid reads its own.
   */
  const [exporting, setExporting] = useState(false);
  const [editingRooms, setEditingRooms] = useState(false);
  /*
   * How many the registrar has in each section, and how many each room seats: a class
   * with more students than its room is marked on the week and in the file.
   */
  const { roomOf } = useRooms();
  const registeredBy = useMemo(
    () => new Map((register.data ?? []).filter((row) => row.termCode === termCode).map((row) => [row.crn, row.registered] as const)),
    [register.data, termCode],
  );
  const registeredOf = useMemo(() => (crn: string) => registeredBy.get(crn) ?? null, [registeredBy]);
  const notes = useQuery({
    queryKey: ["session-changes", termCode],
    queryFn: () => fetchSessionChanges(termCode),
    enabled: exporting && Boolean(termCode),
    retry: false,
  });
  const exportInput = useMemo<SemesterExportInput>(() => {
    const swept = new Map((meetings.data?.sections ?? []).map((section) => [section.crn, section]));
    const roomSeats: Record<string, number> = {};
    for (const section of meetings.data?.sections ?? []) {
      for (const meeting of section.meetings) {
        const seats = meeting.room ? roomOf(meeting.room)?.seats : null;
        if (seats !== null && seats !== undefined) roomSeats[meeting.room] = seats;
      }
    }
    return {
      semester: term.name,
      roomSeats,
      layout: rooms ? (span === "day" ? "rooms-day" : "rooms-week") : "days",
      weekOne: weeks.data?.[term.id],
      sweptAt: meetings.data?.pulledAt,
      sections: shown.map((row) => {
        const section = swept.get(row.crn);
        return {
          crn: row.crn,
          registered: registeredBy.get(row.crn),
          courseCode: row.code,
          title: row.title,
          teacher: row.staff || section?.teacherName || "",
          group: row.group ?? "",
          meetings: (section?.meetings ?? []).filter(
            (meeting) =>
              !sessionFilter ||
              sessionFilter({ date: meeting.meetsOn, room: meeting.room }),
          ),
          notes: (notes.data ?? [])
            .filter((note) => note.crn === row.crn)
            .map((note) => ({
              meetsOn: note.meetsOn,
              startsAt: note.startsAt,
              kind: note.kind,
              coverTeacherName: note.coverTeacherName,
              note: note.note,
            })),
        };
      }),
    };
  }, [meetings.data, notes.data, rooms, sessionFilter, shown, span, term.id, term.name, weeks.data, roomOf, registeredBy]);

  return (
    /*
     * The page is exactly the screen and the grid scrolls inside it.
     *
     * The controls and the week's dates are what you steer by, so they stay put; a page
     * that scrolled as a whole took them off the top of the screen the moment you looked
     * at Friday.
     */
    <section className="flex h-full min-h-0 flex-col">
      <div className="mb-2 flex shrink-0 flex-wrap items-center gap-3">
        <h2 className="flex shrink-0 items-center gap-2 text-lg font-semibold text-[#171717]">
          {rooms ? <DoorOpen size={18} aria-hidden="true" /> : <CalendarRange size={18} aria-hidden="true" />}
          {rooms ? "Rooms" : "Semester Timetable"}
        </h2>
        {/*
          * Everything you steer by on one row, pushed to the right; the filters get the row
          * under it, where a long run of them has the whole width to grow into.
          */}
        <div ref={setNavSlot} className="min-w-0 max-w-full shrink-0" />
        <div className="flex w-full flex-wrap items-center gap-2 sm:ml-auto sm:w-auto sm:justify-end">
          <label className="relative block w-full sm:w-64">
            <Search size={15} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[#667085]" aria-hidden="true" />
            <input
              type="search"
              aria-label="Search sections"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search"
              className="w-full rounded-md border border-[#d3d9e2] bg-white py-1.5 pl-8 pr-2 text-sm"
            />
          </label>
          {rooms ? (
            <span role="group" aria-label="Across the page" className="inline-flex overflow-hidden rounded-md border border-[#d3d9e2]">
              {(["day", "week"] as const).map((choice) => (
                <button
                  key={choice}
                  type="button"
                  aria-pressed={span === choice}
                  onClick={() => setSpan(choice)}
                  className={`border-l border-[#d3d9e2] px-2.5 py-1.5 text-xs font-semibold first:border-l-0 ${
                    span === choice ? "bg-[#1f4e79] text-white" : "bg-white text-[#344054] hover:bg-[#f8fafc]"
                  }`}
                >
                  {choice === "day" ? "Day" : "Week"}
                </button>
              ))}
            </span>
          ) : null}
          <Zoom label="Width" value={widthZoom} {...WIDTH} onChange={setWidthZoom} />
          <Zoom label="Height" value={heightZoom} {...HEIGHT} onChange={setHeightZoom} />
          <button
            type="button"
            onClick={() => setExporting(true)}
            disabled={!meetings.data}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#b7bec8] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#344054] hover:bg-[#f8fafc] disabled:opacity-50"
          >
            <Download size={14} aria-hidden="true" /> Export
          </button>
          {/* The rooms' seats, kept here where the rooms are looked at. */}
          {rooms ? (
            <button
              type="button"
              onClick={() => setEditingRooms(true)}
              className="inline-flex items-center gap-1.5 rounded-md border border-[#b7bec8] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#344054] hover:bg-[#f8fafc]"
            >
              <DoorOpen size={14} aria-hidden="true" /> Rooms &amp; seats
            </button>
          ) : null}
          <span className="inline-flex items-center gap-1.5 text-xs text-[#98a2b3]">
            {`${shown.length} of ${all.length}`}
            {notDrawn.total ? (
              <Warning
                label={`${notDrawn.total} section${notDrawn.total === 1 ? "" : "s"} not drawn`}
                lines={[
                  notDrawn.unasked.length
                    ? `${notDrawn.unasked.length} never swept from the portal — run a portal sync.`
                    : "",
                  notDrawn.gone.length ? `${notDrawn.gone.length} the portal has stopped answering for.` : "",
                  notDrawn.unbooked.length ? `${notDrawn.unbooked.length} the portal has booked no hours for.` : "",
                  notDrawn.setAside
                    ? `${notDrawn.setAside} course-level row${notDrawn.setAside === 1 ? " is" : "s are"} not counted — they hold no hours of their own.`
                    : "",
                ].filter(Boolean)}
              />
            ) : null}
          </span>
          {narrowed ? (
            <button
              type="button"
              onClick={() => {
                setFilters([]);
                setQuery("");
              }}
              className="text-xs font-semibold text-[#1f4e79] underline"
            >
              Every section
            </button>
          ) : null}
        </div>
      </div>
      <div className="mb-3 flex shrink-0 flex-wrap items-center gap-2">
        <TableFilterBar columns={columns} filters={filters} optionsFor={(column) => optionsFor(rows, column)} onChange={setFilters} />
      </div>
      {/* While the students' major or the course programme narrows the week: what it leaves out (9 Dec 2026). */}
      <ProgrammeFilterWarning
        rows={searched}
        columns={columns}
        filters={filters}
        setup={coursePrograms}
        majorsOf={(row) => row.majors}
        codeOf={(row) => row.code}
        noun={{ one: "section", many: "sections" }}
        noMajor="nobody is placed in them yet, or this browser does not hold their students' records"
        alwaysShown={{ test: (row) => row.acrossAll, words: "The languages stay: they are taught across every cohort and major." }}
      />

      {held.isError ? (
        <p className="rounded-md border border-[#e8d9ac] bg-[#fdf9ee] px-4 py-3 text-sm text-[#8a6116]">
          This semester is not linked to a portal term, so the portal has nothing to show for it.
        </p>
      ) : (
        <SectionTimetable
          fills
          entries={shown}
          sessionFilter={sessionFilter}
          registeredOf={registeredOf}
          daysDown
          byRoom={rooms ? span : undefined}
          onCoverage={setMissing}
          navInto={navSlot}
          widthZoom={widthZoom}
          heightZoom={heightZoom}
          squeeze={{ width: widthZoom <= WIDTH.min }}
          weekOne={weeks.data?.[term.id]}
          keepWeekAs={`semester:${term.id}`}
          title={term.name}
          openable={(crn) => Boolean(inRegister(crn))}
          onOpenCrn={(crn) => setShowingCrn(inRegister(crn))}
          emptyMessage={
            all.length
              ? "Nothing matches those filters."
              : "No section of this semester has been swept from the portal's timetable yet."
          }
        />
      )}

      {editingRooms ? (
        <RoomsEditor
          portalRooms={(meetings.data?.sections ?? []).flatMap((section) => section.meetings.map((meeting) => meeting.room))}
          onClose={() => setEditingRooms(false)}
        />
      ) : null}

      {exporting ? (
        <SemesterExport
          open
          onClose={() => setExporting(false)}
          input={exportInput}
          shown={`${shown.length} of ${all.length} sections`}
        />
      ) : null}

      {showingCrn ? (
        <CrnRecord
          open
          row={showingCrn}
          siblings={(register.data ?? []).filter(
            (entry) => entry.courseCode === showingCrn.courseCode && entry.termCode === showingCrn.termCode,
          )}
          onClose={() => setShowingCrn(null)}
          onSaved={() => void client.invalidateQueries({ queryKey: ["active-crns"] })}
        />
      ) : null}
    </section>
  );
}

/**
 * What the grid could not draw, as one mark that explains itself on hover.
 *
 * It was a line of amber words — "18 not drawn" — on the row the page steers by, read
 * every time the eye went to the zooms and needed only when somebody wonders why a class
 * is missing. The mark says there is something to know; the hover says what.
 */
function Warning({ label, lines }: { label: string; lines: string[] }) {
  return (
    <Tooltip.Provider delayDuration={100}>
      <Tooltip.Root>
        <Tooltip.Trigger asChild>
          <button type="button" aria-label={`${label}. ${lines.join(" ")}`} className="rounded p-0.5 text-[#b7791f] hover:bg-[#fdf3e1]">
            <TriangleAlert size={15} aria-hidden="true" />
          </button>
        </Tooltip.Trigger>
        <Tooltip.Portal>
          <Tooltip.Content
            side="bottom"
            align="end"
            sideOffset={6}
            collisionPadding={12}
            className="z-[100] w-72 rounded-lg border border-[#d9dee7] bg-white p-3 text-xs leading-5 text-[#475467] shadow-lg"
          >
            <p className="font-semibold text-[#171717]">{label}</p>
            <ul className="mt-1 space-y-0.5">
              {lines.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </Tooltip.Content>
        </Tooltip.Portal>
      </Tooltip.Root>
    </Tooltip.Provider>
  );
}
