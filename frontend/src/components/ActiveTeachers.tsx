import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ArrowRight, EyeOff, Link2, RotateCcw, Settings, Trash2, UserPlus, X } from "lucide-react";
import { useCallback, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { BringBackDialog, type DismissedGroup } from "@/components/BringBackDialog";

import { BringOverTeachers } from "@/components/BringOverTeachers";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { ClassChangesBanner } from "@/components/ClassChanges";
import { InfoTip } from "@/components/InfoTip";
import type { TeacherRef } from "@/components/TeacherRecord";
import { ListGrid, Pills, StatePill } from "@/components/ListGrid";
import { Modal } from "@/components/Modal";
import { usePortalSemester } from "@/components/PortalSemesterMenu";
import { ScreenLoading } from "@/components/ScreenLoading";
import { SelectionBar } from "@/components/SelectionActions";
import { AvailabilityCell, AvailabilityTabs, FreeWhenPicker, type Showing } from "@/components/TeacherAvailability";
import { TimetablesButton } from "@/components/TimetablesButton";
import { usePageState } from "@/components/usePageState";
import { useTeacherAvailability } from "@/components/useTeacherAvailability";
import {
  type ActiveCrn,
  type ActiveTeacher,
  type PartTimeMatch,
  type PartTimeTeacher,
  type UnnamedTeacher,
  type TeacherMatch,
  addActiveTeachers,
  fetchActiveTeachers,
  fetchPartTimeTeachers,
  fetchTeacherMatches,
  linkActiveTeacher,
  linkPartTimeTeacher,
  removeActiveTeacher,
} from "@/services/portalLists";
import { removeEach, stillSelected } from "@/services/bulkRemove";
import { buildCards, parentsOf } from "@/services/courseCards";
import { fetchActiveCourses, fetchActiveCrns, fetchFacilityHours, fetchTermLinks, splitCodes } from "@/services/portalLists";
import { KIND_WORDS, plannedTeachers, portalScheduleWarnings } from "@/services/portalSchedule";
import type { GridColumn } from "@/services/studentColumns";
import { fetchCourseCards } from "@/services/studentDatabase";
import { STATE_WORDS, breakWords, type Availability, type AvailabilityState, type FreeWindow } from "@/services/teacherAvailability";
import { sectionsTaughtBy } from "@/services/teacherLoad";
import { exportTeacherTimetables } from "@/services/timetableExports";
import { fetchTimetableTerms } from "@/services/timetables";
import { dismissalsByKey, fetchDismissals, setDismissal } from "@/services/warningDismissals";
import { useTicks } from "@/components/useTicks";
import { useGroupCohorts } from "@/services/groupCohorts";

/**
 * An Active teacher with what the planning has them teaching: the kinds of class their
 * sections are, the cohorts those sections belong to, and the portal's course codes split
 * apart so each is a value of its own rather than a sentence to read. And, while somebody
 * is asking who is free, their answer.
 */
type TeacherRow = ActiveTeacher & {
  teaches: string[];
  cohorts: string[];
  courseList: string[];
  availability?: Availability;
  /** Everything worth a coordinator's attention about them, each dismissible; see TeacherWarning. */
  warnings: TeacherWarning[];
};

/**
 * One warning on a teacher's row, of whichever kind.
 *
 * The first kind is the portal schedule's (services/portalSchedule): a teacher whose week on
 * the portal is not the week our planning gives them. Others join by being made in this
 * shape and given a colour, a filter word and a remedy below — the column, the dismissing
 * and the bring-back list take any kind as it comes.
 */
type TeacherWarning = {
  key: string;
  kind: string;
  label: string;
  sentence: string;
  dismissed: boolean;
  dismissedBy: string;
  dismissedAt: string;
};

const COLUMNS: GridColumn<TeacherRow>[] = [
  { id: "fullName", displayName: "Name", type: "text", accessor: (row) => row.fullName, required: true, defaultWidth: 220 },
  { id: "email", displayName: "E-mail", type: "text", accessor: (row) => row.email, defaultWidth: 240 },
  {
    id: "source",
    displayName: "Source",
    type: "option",
    accessor: (row) => (row.source === "both" ? "Portal and part-time DB" : row.source === "portal" ? "Portal" : "Part-time DB"),
    defaultWidth: 180,
  },
  { id: "type", displayName: "Type", type: "option", accessor: (row) => row.type, defaultWidth: 200, source: "portal" },
  { id: "category", displayName: "Category", type: "option", accessor: (row) => row.category, defaultWidth: 120, source: "portal" },
  { id: "department", displayName: "Dept.", type: "option", accessor: (row) => row.department, defaultWidth: 110, source: "portal" },
  {
    id: "planning",
    displayName: "In our planning",
    /*
     * Three states, not two. A boolean would say "not in our planning" about almost every
     * teacher in the department — 137 sections carry a written name and none carries a
     * chosen one — and read as a bug rather than as the backlog it is. The middle state is
     * the worklist: those names want joining to these rows.
     */
    type: "option",
    accessor: (row) =>
      row.linkedSections ? "Chosen on sections" : row.sections ? "Named, not chosen" : "No sections",
    defaultWidth: 160, source: "planning"
  },
  /*
   * Which kinds of class they take — CM, TD, TP — from the sections our planning names
   * them on. "Who lectures and who only runs tutorials" is a filter on this column.
   */
  {
    id: "teaches",
    // "Teaches" read as "what they teach", which is the Courses column. These are the
    // kinds of class. The id is untouched, so nobody's arranged table is rearranged.
    displayName: "Course types",
    type: "multiOption",
    accessor: (row) => row.teaches,
    display: (row) => row.teaches.join(", "),
    defaultWidth: 130,
    source: "planning",
  },
  /*
   * Which years they stand in front of, from our own planning rather than the portal.
   *
   * "Who teaches L1" was a question the department could only answer by opening every
   * teacher in turn. Live sections only, across every semester the planning holds — the
   * same sections the column beside it counts, so the two can never disagree.
   */
  {
    id: "cohorts",
    displayName: "Cohorts",
    type: "multiOption",
    accessor: (row) => row.cohorts,
    display: (row) => row.cohorts.join(", "),
    defaultWidth: 200,
    source: "planning",
  },
  {
    id: "sections",
    displayName: "Sections",
    type: "number",
    accessor: (row) => row.sections ?? 0,
    display: (row) => (row.sections ? String(row.sections) : ""),
    defaultWidth: 90, source: "planning"
  },
  /*
   * What is wrong about a teacher, as on Teacher hours: a pill per warning, dismissible for
   * everybody. The first kind came from Ahmed Menaa, given two Maths Readiness groups here
   * that were not on his portal schedule, because the registrar's timetable still had
   * Sachin Valera on both.
   */
  {
    id: "warnings",
    displayName: "Warnings",
    type: "multiOption",
    // What is still open, for the filter. A dismissed warning is a decision, not a problem.
    accessor: (row) => [
      ...new Set(row.warnings.filter((warning) => !warning.dismissed).map((warning) => WARNING_WORDS[warning.kind] ?? warning.kind)),
    ],
    defaultWidth: 260,
  },
  /*
   * The portal gives these as one comma-separated string. Split, each code is a value the
   * table can filter by — "everyone who teaches SCEN-101" is a tick rather than a search.
   */
  {
    id: "courses",
    displayName: "Courses",
    type: "multiOption",
    accessor: (row) => row.courseList,
    display: (row) => row.courseList.join(", "),
    defaultWidth: 220,
    source: "portal",
  },
  { id: "lastTerm", displayName: "Last term", type: "option", accessor: (row) => row.lastTerm, defaultWidth: 100, source: "portal" },
  { id: "rank", displayName: "Rank", type: "text", accessor: (row) => row.rank, defaultWidth: 180, source: "portal" },
  { id: "institution", displayName: "Institution", type: "text", accessor: (row) => row.institution, defaultWidth: 220, source: "portal" },
  { id: "portalTeacherId", displayName: "Portal ID", type: "text", accessor: (row) => row.portalTeacherId, defaultWidth: 110, source: "portal" },
  { id: "addedAt", displayName: "Added", type: "date", accessor: (row) => row.addedAt, display: (row) => row.addedAt.slice(0, 10), defaultWidth: 110 },
  { id: "addedBy", displayName: "Added by", type: "text", accessor: (row) => row.addedBy, defaultWidth: 200 },
];
const SHOWN = ["fullName", "email", "source", "type", "department", "teaches", "cohorts", "courses", "warnings", "lastTerm"];

const RANK: Record<AvailabilityState, number> = { free: 0, notTeaching: 1, busy: 2, unknown: 3 };

/*
 * Whether they are free in the window being asked about — only while one is, beside the
 * name, and not one that can be hidden: the list is narrowed by it, and a list narrowed by
 * a column nobody can see would be a list nobody can explain.
 */
const AVAILABILITY: GridColumn<TeacherRow> = {
  id: "availability",
  displayName: "Availability",
  type: "option",
  accessor: (row) => (row.availability ? STATE_WORDS[row.availability.state] : ""),
  sortValue: (row) => (row.availability ? RANK[row.availability.state] : 9),
  required: true,
  defaultWidth: 340,
  source: "registrar",
};
const ASKING_COLUMNS = [COLUMNS[0], AVAILABILITY, ...COLUMNS.slice(1)];

/** What the count line calls the rows when the list is narrowed to one answer. */
const SHOWING_WORDS: Record<AvailabilityState, string> = {
  free: "free",
  notTeaching: "not teaching that day,",
  busy: "busy",
  unknown: "unknown",
};

const NO_TEACHERS: ActiveTeacher[] = [];
const NO_CRNS: ActiveCrn[] = [];

const idOf = (row: TeacherRow) => row.id;

/** How many sections have chosen the teachers about to be removed. */
const chosenOn = (rows: ActiveTeacher[] | undefined, selected: ReadonlySet<string>) =>
  (rows ?? []).filter((row) => selected.has(row.id)).reduce((count, row) => count + (row.linkedSections ?? 0), 0);
const labelOf = (row: TeacherRow) => row.fullName || row.email || row.id;
const renderCell = (row: TeacherRow, column: GridColumn<TeacherRow>) => {
  if (column.id === "source") {
    return (
      <span className="flex flex-wrap gap-1">
        {row.portalTeacherId ? <StatePill tone="muted">Portal</StatePill> : null}
        {row.partTimeTeacherId ? <StatePill tone="muted">Part-time DB</StatePill> : null}
      </span>
    );
  }
  // The department's own reading is drawn in the department's colour; the portal's is quiet.
  if (column.id === "cohorts") return <Pills values={row.cohorts} tone="accent" />;
  if (column.id === "teaches") return <Pills values={row.teaches} tone="accent" />;
  if (column.id === "courses") return <Pills values={row.courseList} tone="muted" />;
  if (column.id === "availability") return <AvailabilityCell answer={row.availability} />;
  return undefined;
};

/** What the Warnings filter calls each kind. */
const WARNING_WORDS: Record<string, string> = { ...KIND_WORDS };

/**
 * Each kind's colour. The portal schedule's: red for a section the portal lacks, amber for
 * one it has wrongly, grey for one not timetabled at all.
 */
const WARNING_TONES: Record<string, string> = {
  not_on_portal: "bg-[#fdf3f3] text-[#a6292f]",
  portal_only: "bg-[#fdf6e3] text-[#8a6116]",
  not_timetabled: "bg-[#f2f4f7] text-[#667085]",
};

/** What a coordinator does about each. The portal schedule's three are the registrar's to put right. */
const WARNING_REMEDIES: Record<string, string> = {
  not_on_portal: "Ask the registrar to put them on these sections in the timetable.",
  portal_only: "Ask the registrar to take them off these sections in the timetable.",
  not_timetabled: "The registrar has not timetabled these yet. The next Portal sync picks the times up once they have.",
};

/**
 * The Warnings cell: a pill per warning, each dismissible for everybody until what it is
 * about changes — as on Teacher hours.
 */
function WarningsCell({
  row,
  showDismissed,
  onDecide,
}: {
  row: TeacherRow;
  showDismissed: boolean;
  onDecide: (key: string, dismissed: boolean) => void;
}) {
  const shown = row.warnings.filter((warning) => showDismissed || !warning.dismissed);
  if (!shown.length) return <span className="text-[#d5dce4]">—</span>;
  return (
    <span className="flex flex-wrap gap-1">
      {shown.map((warning) => (
        <span
          key={warning.key}
          title={
            warning.dismissed
              ? `${warning.sentence} — dismissed by ${warning.dismissedBy || "somebody"}`
              : `${warning.sentence}\n${WARNING_REMEDIES[warning.kind] ?? ""}`.trim()
          }
          className={`inline-flex max-w-full items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold ${
            warning.dismissed ? "bg-[#f2f4f7] text-[#98a2b3]" : (WARNING_TONES[warning.kind] ?? WARNING_TONES.not_on_portal)
          }`}
        >
          <span className="min-w-0 truncate">{warning.label}</span>
          {warning.dismissed && warning.dismissedBy ? (
            <span className="min-w-0 shrink truncate font-normal">· {warning.dismissedBy}</span>
          ) : null}
          <button
            type="button"
            aria-label={`${warning.dismissed ? "Restore" : "Dismiss"}: ${warning.sentence}`}
            title={warning.dismissed ? "Bring this warning back for everybody" : "Dismiss for everybody, until what it is about changes"}
            onClick={(event) => {
              event.stopPropagation();
              onDecide(warning.key, !warning.dismissed);
            }}
            className="-mr-1 shrink-0 rounded-full p-0.5 hover:bg-white/70"
          >
            {warning.dismissed ? <RotateCcw size={10} aria-hidden="true" /> : <X size={10} aria-hidden="true" />}
          </button>
        </span>
      ))}
    </span>
  );
}

/**
 * The department's own list of teachers.
 *
 * The portal lists every teacher the university has ever paid; the department deals
 * with a few dozen. They are chosen from the Teachers page, or brought from the
 * Part-time Teacher Database here — and a person on both sides is one row.
 */
export function ActiveTeachers({
  onOpenTeacher,
  header,
}: {
  onOpenTeacher?: (teacher: TeacherRef) => void;
  /** The slot on the page's title line, top right, where the semester goes. */
  header?: HTMLElement | null;
}) {
  const client = useQueryClient();
  // The semester the list is for: who is active in it, and the sections of it they teach.
  // The header's semester: chosen there for every page.
  const { semester, term } = usePortalSemester();
  const semesterSettings = (
    <button
      type="button"
      aria-label={`Active teachers settings for ${semester?.name ?? "this semester"}`}
      title="Settings: bring teachers over from another semester"
      disabled={!term}
      onClick={() => setBringing(true)}
      className="inline-flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-md border border-[#b7bec8] bg-white text-[#344054] hover:bg-[#f8fafc] disabled:opacity-50"
    >
      <Settings size={16} aria-hidden="true" />
    </button>
  );
  const active = useQuery({ queryKey: ["active-teachers", term], queryFn: () => fetchActiveTeachers(term) });
  // The banners above the list are about this semester: Semester 2's names on Semester 1 were a leak.
  const matches = useQuery({ queryKey: ["teacher-matches", term], queryFn: () => fetchTeacherMatches(term), retry: false });
  // The planning, for the Teaches column: which component types each teacher's sections are.
  const catalogues = useQuery({ queryKey: ["course-cards"], queryFn: fetchCourseCards });
  const terms = useQuery({ queryKey: ["timetable-terms"], queryFn: fetchTimetableTerms, retry: false });
  const courses = useQuery({ queryKey: ["active-courses"], queryFn: () => fetchActiveCourses() });
  const registered = useQuery({ queryKey: ["active-crns"], queryFn: () => fetchActiveCrns() });
  const linked = useQuery({ queryKey: ["term-links"], queryFn: fetchTermLinks, retry: false });
  const cards = useMemo(() => {
    const termName = (id: string) => (terms.data ?? []).find((term) => term.id === id)?.name ?? "";
    // A section's parent in its own semester: the registrar reuses CRN numbers term to term.
    const parentOf = parentsOf(registered.data ?? [], linked.data ?? {});
    return buildCards(catalogues.data ?? [], termName, courses.data ?? [], parentOf);
  }, [catalogues.data, terms.data, courses.data, registered.data, linked.data]);
  /*
   * The registrar's timetable, for the portal-schedule warnings: who it staffs each section
   * with, semester by semester. Only the terms that answered are compared — a term still
   * loading, or one that failed, says nothing rather than calling everything untimetabled.
   */
  const links = useQuery({ queryKey: ["term-links"], queryFn: fetchTermLinks, retry: false });
  const termCodes = useMemo(() => [...new Set(Object.values(links.data ?? {}).filter(Boolean))].sort(), [links.data]);
  const booked = useQueries({
    queries: termCodes.map((termCode) => ({
      queryKey: ["facility-hours", termCode],
      queryFn: () => fetchFacilityHours(termCode),
      retry: false,
    })),
  });
  // One value that moves when any term's answer does: the list of reads grows as terms link.
  const bookedAt = booked.map((read) => read.dataUpdatedAt).join("|");
  const registrar = useMemo(
    () => Object.fromEntries(termCodes.flatMap((termCode, index) => (booked[index]?.data ? [[termCode, booked[index].data]] : []))),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the answers, read through bookedAt
    [termCodes, bookedAt],
  );
  // Dismissed warnings are the department's, and the same list Cohorts and Teacher hours use.
  const dismissals = useQuery({ queryKey: ["warning-dismissals"], queryFn: fetchDismissals, retry: false });
  const decided = useMemo(() => dismissalsByKey(dismissals.data ?? []), [dismissals.data]);
  const decide = useMutation({
    mutationFn: async ({ keys, dismissed }: { keys: string[]; dismissed: boolean }) => {
      await Promise.all(keys.map((key) => setDismissal(key, dismissed)));
    },
    onSuccess: () => void client.invalidateQueries({ queryKey: ["warning-dismissals"] }),
  });
  const [showDismissed, setShowDismissed] = usePageState("active-teachers:show-dismissed", false);
  const [bringingBack, setBringingBack] = useState(false);

  /*
   * The semester on screen's cards, for the Teaches, Cohorts and Warnings columns. Every
   * semester's were read, so on Semester 2 a teacher showed Semester 1's cohorts and
   * Semester 1's timetable warnings. Free-when below still reads every card: it asks about
   * dates, which belong to one semester or the other on their own.
   */
  const semesterId = semester?.id ?? "";
  const shown = useMemo(() => (semesterId ? cards.filter((card) => card.termId === semesterId) : cards), [cards, semesterId]);
  // Whose each language group is, by the students in it: a language teacher teaches those cohorts.
  const groupCohorts = useGroupCohorts();
  const rows = useMemo<TeacherRow[]>(() => {
    const order = ["CM", "TD", "TP"];
    const teachers = active.data ?? [];
    const nameOf = new Map(teachers.map((teacher) => [teacher.id, teacher.fullName]));
    const planned = plannedTeachers(shown, links.data ?? {}, (id) => nameOf.get(id) ?? "");
    return teachers.map((teacher) => {
      const live = sectionsTaughtBy(shown, teacher.id, teacher.fullName, groupCohorts).filter((section) => !section.retired);
      const kinds = new Set(live.map((section) => section.component.toUpperCase()));
      const cohorts = new Set(live.flatMap((section) => section.cohorts).filter(Boolean));
      return {
        ...teacher,
        teaches: [...kinds].sort((a, b) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99)),
        cohorts: [...cohorts].sort((left, right) => left.localeCompare(right)),
        courseList: splitCodes(teacher.courses),
        warnings: [...portalScheduleWarnings({ teacher, cards: shown, links: links.data ?? {}, registrar, planned, decided })],
      };
    });
  }, [active.data, shown, links.data, registrar, decided, groupCohorts]);

  // The dismissed ones, teacher by teacher, for the count and the list "Bring back" opens.
  const dismissedGroups = useMemo<DismissedGroup[]>(
    () =>
      rows
        .map((row) => ({
          id: row.id,
          title: labelOf(row),
          items: row.warnings
            .filter((warning) => warning.dismissed)
            .map((warning) => ({
              key: warning.key,
              label: warning.label,
              detail: warning.sentence,
              by: warning.dismissedBy,
              at: warning.dismissedAt,
              tone: WARNING_TONES[warning.kind],
            })),
        }))
        .filter((group) => group.items.length)
        .sort((left, right) => left.title.localeCompare(right.title)),
    [rows],
  );
  const dismissedCount = dismissedGroups.reduce((sum, group) => sum + group.items.length, 0);
  const cell = useCallback(
    (row: TeacherRow, column: GridColumn<TeacherRow>) =>
      column.id === "warnings" ? (
        <WarningsCell
          row={row}
          showDismissed={showDismissed}
          onDecide={(key, dismissed) => decide.mutate({ keys: [key], dismissed })}
        />
      ) : (
        renderCell(row, column)
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mutate is stable
    [showDismissed],
  );

  /*
   * Who is free in a window of time, asked from the toolbar.
   *
   * The list narrows to one answer at a time — free first, since that is the question — and
   * the others are a press away, so "why is Samar not on it" is answered by the Busy pile
   * rather than by opening her record. Kept like the filters, for a detour's length, and the
   * "teaching that day" tick with it, since it is part of the question.
   */
  const [freeWhen, setFreeWhen] = usePageState<FreeWindow | null>("active-teachers:free-on", null);
  const [kept, setShowing] = usePageState<Showing>("active-teachers:free-showing", "free");
  // The pile of those not teaching that day only exists while the question asks about it.
  const showing: Showing = kept === "notTeaching" && !freeWhen?.teachingThatDay ? "free" : kept;
  const availability = useTeacherAvailability({
    window: freeWhen,
    teachers: active.data ?? NO_TEACHERS,
    cards,
    registered: registered.data ?? NO_CRNS,
    ready: !catalogues.isLoading && !registered.isLoading,
  });
  const asking = freeWhen !== null;
  const answered = asking && !availability.loading;
  const counts = useMemo(() => {
    const held: Record<AvailabilityState, number> = { free: 0, notTeaching: 0, busy: 0, unknown: 0 };
    for (const answer of availability.byId.values()) held[answer.state] += 1;
    return held;
  }, [availability.byId]);
  const listed = useMemo<TeacherRow[]>(() => {
    if (!asking) return rows;
    const withAnswers = rows.map((row) => ({ ...row, availability: availability.byId.get(row.id) }));
    return answered && showing !== "all" ? withAnswers.filter((row) => row.availability?.state === showing) : withAnswers;
  }, [rows, asking, answered, showing, availability.byId]);
  const noun = answered && showing !== "all" ? `${SHOWING_WORDS[showing]} of ${rows.length} teachers` : "teachers";

  const [selected, setSelected] = useTicks(term);
  const [picking, setPicking] = useState(false);
  const [bringing, setBringing] = useState(false);
  const [confirmRemove, setConfirmRemove] = useState(false);

  const refresh = () => {
    client.invalidateQueries({ queryKey: ["active-teachers"] });
    client.invalidateQueries({ queryKey: ["teacher-matches"] });
  };
  const link = useMutation({
    mutationFn: ({ activeId, portalTeacherId }: { activeId: string; portalTeacherId: string }) =>
      linkActiveTeacher(activeId, portalTeacherId),
    onSuccess: () => refresh(),
  });
  const linkPartTime = useMutation({
    /*
     * A list, because joining these is worth doing in one press.
     *
     * Unlike the portal direction, this changes nothing anybody reads: the portal profile
     * goes on leading the name, the address and the department, and all that arrives is the
     * tag saying the department also pays this person through a requisition. Eleven of the
     * forty-four on the real data want it, every one of them under the same name on both
     * sides — eleven presses to correct a tag is a chore, not a safeguard.
     *
     * In order and not at once: they are separate writes, and one that fails should not
     * take the ones before it with it.
     */
    mutationFn: async (joins: PartTimeMatch[]) => {
      for (const join of joins) await linkPartTimeTeacher(join.activeId, join.partTimeTeacherId);
    },
    onSettled: () => refresh(),
  });
  const add = useMutation({
    mutationFn: (input: { partTime?: PartTimeTeacher[]; portalTeacherIds?: string[] }) =>
      addActiveTeachers({ ...input, termCode: term }),
    onSuccess: () => {
      setPicking(false);
      refresh();
    },
  });
  const remove = useMutation({
    // From this semester alone: the record stays while another semester counts them.
    mutationFn: (ids: string[]) => removeEach(ids, (id) => removeActiveTeacher(id, term)),
    // Settled, not success: closing only on success is what left a live-looking button
    // over an error banner rendered underneath this dialog's own backdrop.
    onSettled: (_removed, error) => {
      setSelected(stillSelected(error));
      setConfirmRemove(false);
      refresh();
    },
  });

  const error =
    add.error?.message ?? remove.error?.message ?? link.error?.message ?? linkPartTime.error?.message ?? null;

  return (
    <section>
      {/*
        * Above everything, and before the table. The people a deleted class costs are the
        * ones on this page, and a warning under a grid of two dozen rows is a warning
        * nobody scrolls to.
        */}
      <ClassChangesBanner className="mb-3" term={term} />
      {error ? (
        <p role="alert" className="mb-3 rounded-md border border-[#e5b7b9] bg-[#fdf3f3] px-4 py-3 text-sm text-[#a6292f]">{error}</p>
      ) : null}
      {add.data ? (
        <p className="mb-3 rounded-md border border-[#bfdcc6] bg-[#f4faf5] px-4 py-2.5 text-sm text-[#2f6b3d]">
          {add.data.added} added{add.data.linked ? `, ${add.data.linked} joined to a teacher already here` : ""}
          {add.data.skipped ? `, ${add.data.skipped} already here` : ""}.
        </p>
      ) : null}

      <SameSomebody
        matches={matches.data?.matches ?? []}
        busy={link.isPending}
        onLink={(match) => link.mutate({ activeId: match.activeId, portalTeacherId: match.portalTeacherId })}
      />

      <AlsoPartTime
        matches={matches.data?.partTime ?? []}
        busy={linkPartTime.isPending}
        onLink={(joins) => linkPartTime.mutate(joins)}
      />

      <NotOnTheList
        gaps={matches.data?.unnamed ?? []}
        busy={add.isPending}
        onAdd={(ids) => add.mutate({ portalTeacherIds: ids })}
      />

      {/* What the answer could not see, once above the list rather than on every row. */}
      {asking && availability.failed ? (
        <p role="alert" className="mb-2 text-xs text-[#a6292f]">
          {availability.failed} Whoever it concerns is counted as unknown, not free.
        </p>
      ) : null}
      {answered && availability.breakWeek ? (
        <p className="mb-2 text-xs text-[#667085]">{breakWords(availability.breakWeek)}</p>
      ) : null}

      {active.isLoading ? (
        <ScreenLoading label="Loading active teachers…" />
      ) : active.error ? (
        <p role="alert" className="text-sm text-[#a6292f]">{(active.error as Error).message}</p>
      ) : (
        <ListGrid
          columns={asking ? ASKING_COLUMNS : COLUMNS}
          rows={listed}
          idOf={idOf}
          labelOf={labelOf}
          layoutKey="scen-columns:active-teachers:v1"
          presetKey="scen-copy-presets:active-teachers:v1"
          shown={SHOWN}
          initialSort={{ key: "fullName", ascending: true }}
          searchLabel="Search active teachers"
          noun={noun}
          selected={selected}
          onSelectedChange={setSelected}
          renderCell={cell}
          onRowClick={onOpenTeacher}
          empty={`Nobody active in ${semester?.name ?? "this semester"} yet. Bring teachers over from another semester in Settings, beside the semester, choose them on the Portal teachers page, or add them from the part-time database.`}
          toolbar={
            <>
              {/*
                * The semester's own settings — who is brought over into it from another — on the
                * title line where the page has one. The semester itself is the header's.
                */}
              {header ? createPortal(semesterSettings, header) : semesterSettings}
              <button
                type="button"
                onClick={() => setPicking(true)}
                className="inline-flex items-center gap-2 rounded-md bg-[#1f4e79] px-3 py-2 text-sm font-semibold text-white"
              >
                <UserPlus size={15} aria-hidden="true" /> Add from part-time database
              </button>
              <button
                type="button"
                disabled={selected.size === 0 || remove.isPending}
                onClick={() => setConfirmRemove(true)}
                className="inline-flex items-center gap-2 rounded-md border border-[#e5b7b9] bg-white px-3 py-2 text-sm font-semibold text-[#a6292f] hover:bg-[#fdf3f3] disabled:opacity-50"
              >
                <Trash2 size={15} aria-hidden="true" /> {selected.size ? `Remove ${selected.size}` : "Remove"}
              </button>
              <FreeWhenPicker
                window={freeWhen}
                onChange={(next) => {
                  setFreeWhen(next);
                  // A new question starts on its own answer, not on the pile the last one was left at.
                  if (next) setShowing("free");
                }}
              />
              {/* The dismissed warnings, as on Cohorts and Teacher hours: seen when asked for, brought back from a list. */}
              {dismissedCount ? (
                <div role="group" aria-label="Dismissed warnings" className="inline-flex gap-1 rounded-md border border-[#d3d9e2] bg-white p-1">
                  <button
                    type="button"
                    aria-pressed={showDismissed}
                    onClick={() => setShowDismissed((current) => !current)}
                    className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-semibold transition-colors ${
                      showDismissed ? "bg-[#1f4e79] text-white" : "text-[#667085] hover:bg-[#f6f8fb]"
                    }`}
                  >
                    <EyeOff size={12} aria-hidden="true" />
                    Dismissed
                    <span className={`tabular-nums font-normal ${showDismissed ? "text-white/75" : "text-[#98a2b3]"}`}>{dismissedCount}</span>
                  </button>
                  <button
                    type="button"
                    disabled={decide.isPending}
                    title={`Choose which of the ${dismissedCount} dismissed warning${dismissedCount === 1 ? "" : "s"} to bring back`}
                    onClick={() => setBringingBack(true)}
                    className="inline-flex items-center gap-1.5 rounded px-2.5 py-1 text-xs font-semibold text-[#667085] transition-colors hover:bg-[#f6f8fb] disabled:opacity-50"
                  >
                    <RotateCcw size={12} aria-hidden="true" />
                    Bring back
                  </button>
                </div>
              ) : null}
              {!asking ? null : availability.loading ? (
                <span className="text-sm text-[#667085]">Reading the portal&apos;s timetable…</span>
              ) : (
                <AvailabilityTabs
                  counts={counts}
                  total={rows.length}
                  teachingThatDay={Boolean(freeWhen?.teachingThatDay)}
                  showing={showing}
                  onShow={setShowing}
                />
              )}
            </>
          }
        />
      )}

      {bringingBack ? (
        <BringBackDialog
          groups={dismissedGroups}
          busy={decide.isPending}
          onClose={() => setBringingBack(false)}
          onBringBack={(keys) => decide.mutate({ keys, dismissed: false }, { onSuccess: () => setBringingBack(false) })}
        />
      ) : null}

      {/* The same bar the other lists float over their tables, for the one thing done to several. */}
      <SelectionBar count={selected.size} onClear={() => setSelected(new Set())}>
        <TimetablesButton
          make={() =>
            exportTeacherTimetables(
              client,
              (active.data ?? []).filter((row) => selected.has(row.id)).map((row) => ({ id: row.id, fullName: row.fullName })),
              // The semester on screen's classes, not both semesters' on one week.
              term,
            )
          }
        />
      </SelectionBar>

      <PartTimePicker
        open={picking}
        already={new Set((active.data ?? []).map((row) => row.partTimeTeacherId).filter(Boolean))}
        busy={add.isPending}
        onAdd={(records) => add.mutate({ partTime: records })}
        onClose={() => setPicking(false)}
      />

      <BringOverTeachers
        open={bringing}
        term={term}
        semesterName={semester?.name ?? "this semester"}
        onClose={() => setBringing(false)}
      />

      <ConfirmDialog
        open={confirmRemove}
        title={`Remove ${selected.size} from ${semester?.name ?? "this semester"}'s active teachers?`}
        /*
         * The sections are said out loud, because removing somebody clears them.
         *
         * A section that has chosen a teacher points at their row on this list, so removing
         * the row has to let those sections go — the alternative is a link to nothing, and a
         * link to nothing does not read as an empty one: the card falls back to whatever
         * name was typed on the row, which may be a year old, and goes on naming somebody
         * who was deliberately taken off.
         */
        description={
          chosenOn(active.data, selected)
            ? `They stay active in any other semester, in the portal's list and in the part-time database. ${chosenOn(active.data, selected)} ${
                chosenOn(active.data, selected) === 1 ? "section" : "sections"
              } of this semester ${chosenOn(active.data, selected) === 1 ? "has" : "have"} them chosen and will be left with no teacher chosen.`
            : "They stay active in any other semester, in the portal's list and in the part-time database; only this semester's list forgets them."
        }
        confirmLabel="Remove"
        busy={remove.isPending}
        onConfirm={() => remove.mutate([...selected])}
        onClose={() => setConfirmRemove(false)}
      />
    </section>
  );
}

/**
 * Teachers our own sections name, whom the department's list does not hold at all.
 *
 * The gap that costs the most, because nothing else shows it: a section carries a typed
 * name, nobody on the list answers to it, and every count on this page and the hours page
 * is quietly short by that person's teaching. Three of them on the real data, each one
 * letter or one surname from a portal profile — "Wafaa Ahmed" against the registrar's
 * "Wafa Ahmed", "Sarah Lotfi" against "Sara Lotfi".
 *
 * The candidate is a suggestion and nothing more. `names_agree` refuses these spellings on
 * purpose and still does; the server measures how close two names are only to put one in
 * front of a person, under a rule narrow enough to state in a sentence. A gap with no
 * candidate is still listed, because six sections taught by somebody nobody holds is worth
 * knowing even when the answer is not obvious.
 */
function NotOnTheList({
  gaps,
  busy,
  onAdd,
}: {
  gaps: UnnamedTeacher[];
  busy: boolean;
  onAdd: (portalTeacherIds: string[]) => void;
}) {
  if (!gaps.length) return null;
  const offered = gaps.filter((gap) => gap.portalTeacherId);
  return (
    <div className="mb-3 rounded-lg border border-[#e5b7b9] bg-[#fdf3f3] px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <p className="flex items-center gap-2 text-sm font-semibold text-[#a6292f]">
          <AlertTriangle size={15} aria-hidden="true" />
          {gaps.length} {gaps.length === 1 ? "teacher is" : "teachers are"} named on our sections and not on this list
          <InfoTip label="How a profile is offered">
            Where the portal has somebody by almost the same name, that profile is offered — a spelling is a
            suggestion, not proof.
          </InfoTip>
        </p>
        {offered.length > 1 ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => onAdd(offered.map((gap) => gap.portalTeacherId))}
            className="ml-auto inline-flex items-center gap-1.5 rounded-md bg-[#1f4e79] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#1a4267] disabled:opacity-50"
          >
            <UserPlus size={13} aria-hidden="true" /> Add all {offered.length}
          </button>
        ) : null}
      </div>
      {/* The warning's cost stays said; how a candidate is found is on the ⓘ. */}
      <p className="mt-1 text-xs text-[#a6292f]">Their teaching is missing from every count here and on Teacher hours.</p>
      <ul className="mt-2 divide-y divide-[#f0d9da]">
        {gaps.map((gap) => (
          <li key={gap.name} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2 text-sm">
            <span className="font-medium text-[#171717]">{gap.name}</span>
            <span className="text-xs text-[#98a2b3]">
              {gap.sections} {gap.sections === 1 ? "section" : "sections"}
            </span>
            {gap.portalTeacherId ? (
              <>
                <ArrowRight size={13} className="text-[#c98f92]" aria-hidden="true" />
                <span className="text-[#344054]">
                  {gap.portalName}
                  {gap.portalDepartment ? <span className="ml-1.5 text-xs text-[#98a2b3]">{gap.portalDepartment}</span> : null}
                </span>
                <span className="text-xs text-[#98a2b3]">{gap.portalEmail || "no address in the portal"}</span>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onAdd([gap.portalTeacherId])}
                  className="ml-auto inline-flex items-center gap-1.5 rounded-md border border-[#b7bec8] bg-white px-2.5 py-1 text-xs font-semibold text-[#1f4e79] hover:bg-[#f2f7fb] disabled:opacity-50"
                >
                  <UserPlus size={13} aria-hidden="true" /> Add them
                </button>
              </>
            ) : (
              <span className="ml-auto text-xs text-[#98a2b3]">Nobody in the portal is close enough to offer</span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * People the department pays through a requisition, on a row that only mentions the portal.
 *
 * The mirror of `SameSomebody`, and the case the real data is full of: the list gets filled
 * from the Teachers page, because the portal is where everybody is, and nothing then says
 * that a dozen of them have been in the part-time database all along. The row reads
 * "Portal", the part-time side goes unmentioned, and whoever is preparing requisitions has
 * to hold the overlap in their head.
 *
 * The names are matched here too, and for the same reason: the part-time database holds a
 * personal address or none at all, and the portal holds the university one it issued.
 * Joining says who is paid how — it changes nothing on screen, because the portal's profile
 * goes on leading the name, the address and the department.
 */
function AlsoPartTime({
  matches,
  busy,
  onLink,
}: {
  matches: PartTimeMatch[];
  busy: boolean;
  onLink: (joins: PartTimeMatch[]) => void;
}) {
  if (!matches.length) return null;
  return (
    <div className="mb-3 rounded-lg border border-[#cbd9e6] bg-[#f2f7fb] px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <p className="flex items-center gap-2 text-sm font-semibold text-[#1f4e79]">
          <Link2 size={15} aria-hidden="true" />
          {matches.length} {matches.length === 1 ? "teacher is" : "teachers are"} also in the part-time database
          <InfoTip label="What joining them does">
            They were chosen from the portal, so nothing here says they are also a part-time record. Joining the two adds
            the tag and changes nothing else — the portal&apos;s profile still leads.
          </InfoTip>
        </p>
        {matches.length > 1 ? (
          <button
            type="button"
            disabled={busy}
            onClick={() => onLink(matches)}
            className="ml-auto inline-flex items-center gap-1.5 rounded-md bg-[#1f4e79] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#1a4267] disabled:opacity-50"
          >
            <Link2 size={13} aria-hidden="true" /> Same person, all {matches.length}
          </button>
        ) : null}
      </div>
      <ul className="mt-2 divide-y divide-[#dce7f1]">
        {matches.map((match) => (
          <li key={match.activeId} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2 text-sm">
            <span className="font-medium text-[#171717]">{match.activeName}</span>
            <span className="text-xs text-[#98a2b3]">{match.activeEmail || "no address here"}</span>
            <ArrowRight size={13} className="text-[#7ba3c9]" aria-hidden="true" />
            <span className="text-[#344054]">{match.partTimeName}</span>
            <span className="text-xs text-[#98a2b3]">{match.partTimeEmail || "no address in the part-time database"}</span>
            <button
              type="button"
              disabled={busy}
              onClick={() => onLink([match])}
              className="ml-auto inline-flex items-center gap-1.5 rounded-md border border-[#b7bec8] bg-white px-2.5 py-1 text-xs font-semibold text-[#1f4e79] hover:bg-[#f2f7fb] disabled:opacity-50"
            >
              <Link2 size={13} aria-hidden="true" /> Same person
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * People who are probably on this list twice over, and the one press that says so.
 *
 * A teacher joins the portal's lists when they are first paid through it, which can be
 * months after the department started counting on them — and a sync writes the portal's
 * own tables and never touches ours, so nothing notices. Add them from the Teachers page
 * and there are two rows: the part-time one their sections are attached to, and a portal
 * one carrying everything the registrar knows. Neither says anything about the other.
 *
 * The names are matched, not the addresses, because the addresses are exactly what does
 * not match: somebody the portal has only just started paying is in the part-time database
 * under a personal address. And a name is not proof, so this offers and never acts.
 */
function SameSomebody({
  matches,
  busy,
  onLink,
}: {
  matches: TeacherMatch[];
  busy: boolean;
  onLink: (match: TeacherMatch) => void;
}) {
  if (!matches.length) return null;
  return (
    <div className="mb-3 rounded-lg border border-[#e5cf9f] bg-[#fdf9ee] px-4 py-3">
      <p className="flex items-center gap-2 text-sm font-semibold text-[#8a6116]">
        <AlertTriangle size={15} aria-hidden="true" />
        {matches.length} {matches.length === 1 ? "teacher is" : "teachers are"} now in the portal under their own
        profile
        <InfoTip label="What linking them does">
          They were brought from the part-time database before the portal listed them. Linking makes them one person, and
          the portal&apos;s profile counts from then on — its name, its address, its department.
        </InfoTip>
      </p>
      <ul className="mt-2 divide-y divide-[#f0e4c8]">
        {matches.map((match) => (
          <li key={match.activeId} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2 text-sm">
            <span className="font-medium text-[#171717]">{match.activeName}</span>
            <span className="text-xs text-[#98a2b3]">{match.activeEmail || "no address here"}</span>
            <ArrowRight size={13} className="text-[#c2a15c]" aria-hidden="true" />
            <span className="text-[#344054]">
              {match.portalName} <span className="tabular-nums text-xs text-[#98a2b3]">{match.portalTeacherId}</span>
            </span>
            <span className="text-xs text-[#98a2b3]">{match.portalEmail || "no address in the portal"}</span>
            {match.portalStatus === "not_in_portal" ? (
              <StatePill tone="muted">no longer in the portal</StatePill>
            ) : null}
            <button
              type="button"
              disabled={busy}
              onClick={() => onLink(match)}
              className="ml-auto inline-flex items-center gap-1.5 rounded-md border border-[#b7bec8] bg-white px-2.5 py-1 text-xs font-semibold text-[#1f4e79] hover:bg-[#f2f7fb] disabled:opacity-50"
            >
              <Link2 size={13} aria-hidden="true" /> Same person
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The part-time teacher database's records that are not active yet, to pick from. */
function PartTimePicker({
  open,
  already,
  busy,
  onAdd,
  onClose,
}: {
  open: boolean;
  already: Set<string>;
  busy: boolean;
  onAdd: (records: PartTimeTeacher[]) => void;
  onClose: () => void;
}) {
  const partTime = useQuery({ queryKey: ["part-time-teachers"], queryFn: fetchPartTimeTeachers, enabled: open });
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());

  const candidates = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return (partTime.data ?? [])
      .filter((record) => !already.has(record.id))
      .filter((record) => !needle || `${record.fullName} ${record.email}`.toLowerCase().includes(needle))
      .sort((left, right) => left.fullName.localeCompare(right.fullName));
  }, [partTime.data, already, query]);

  return (
    <Modal
      open={open}
      title="Add from the part-time teacher database"
      description="One whose e-mail is already on the list is joined to that row, not added twice."
      onClose={onClose}
      footer={
        <div className="flex items-center justify-end gap-3">
          <button type="button" onClick={onClose} className="text-sm font-semibold text-[#667085]">Cancel</button>
          <button
            type="button"
            disabled={picked.size === 0 || busy}
            onClick={() => onAdd((partTime.data ?? []).filter((record) => picked.has(record.id)))}
            className="rounded-md bg-[#1f4e79] px-4 py-2 text-sm font-semibold text-white disabled:bg-[#9ba8b5]"
          >
            Add {picked.size || ""}
          </button>
        </div>
      }
    >
      <input
        aria-label="Search the part-time database"
        type="search"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder="Search by name or e-mail"
        className="mb-3 w-full rounded-md border border-[#cbd5e1] px-3 py-2 text-sm"
      />
      {partTime.isLoading ? (
        <p className="text-sm text-[#667085]">Reading the part-time database…</p>
      ) : partTime.error ? (
        <p className="text-sm text-[#a6292f]">{(partTime.error as Error).message}</p>
      ) : candidates.length === 0 ? (
        <p className="text-sm text-[#667085]">Everyone in the part-time database is already active.</p>
      ) : (
        <ul className="max-h-80 divide-y divide-[#eef1f5] overflow-y-auto text-sm" aria-label="Part-time teachers">
          {candidates.map((record) => (
            <li key={record.id}>
              <label className="flex cursor-pointer items-center gap-3 px-1 py-2">
                <input
                  type="checkbox"
                  checked={picked.has(record.id)}
                  onChange={() =>
                    setPicked((current) => {
                      const next = new Set(current);
                      if (next.has(record.id)) next.delete(record.id);
                      else next.add(record.id);
                      return next;
                    })
                  }
                />
                <span className="font-semibold text-[#171717]">{record.fullName}</span>
                <span className="text-xs text-[#667085]">{record.email}</span>
              </label>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}
