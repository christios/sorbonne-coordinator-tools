import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Blocks, BookCopy, BookMarked, BookOpen, CalendarCheck, CalendarDays, CalendarHeart, CalendarRange, Clock3, DoorOpen, Contact, GaugeCircle, GraduationCap, ListChecks, ListTree, Megaphone, UserCheck, Users, Scale, Hourglass } from "lucide-react";
import { Globe, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import { ActiveCourses } from "@/components/ActiveCourses";
import { ActiveTeachers } from "@/components/ActiveTeachers";
import { TeacherWishesPage } from "@/components/TeacherWishesPage";
import { HourReductionsPage } from "@/components/HourReductionsPage";
import { AnnouncementEditor } from "@/components/AnnouncementEditor";
import { CohortsPage } from "@/components/CohortsPage";
import { TeacherDatabase } from "@/components/TeacherDatabase";
import { GroupSchema } from "@/components/GroupSchema";
import { InfoTip } from "@/components/InfoTip";
import { CapacityPage } from "@/components/CapacityPage";
import { TeacherHours } from "@/components/TeacherHours";
import { TeachingLoads } from "@/components/TeachingLoads";
import { TeacherRecord, type TeacherRef } from "@/components/TeacherRecord";
import { CourseCards } from "@/components/CourseCards";
import { DiscrepancyRulesEditor } from "@/components/DiscrepancyRulesEditor";
import { PlatformNotConfigured } from "@/components/PlatformNotConfigured";
import { CoursePlansPage } from "@/components/CoursePlansPage";
import { PortalCourses } from "@/components/PortalCourses";
import { PortalTeachers } from "@/components/PortalTeachers";
import { ScreenLoading } from "@/components/ScreenLoading";
import { SemesterList } from "@/components/SemesterList";
import { SemesterPlan } from "@/components/SemesterPlan";
import { SemesterTimetable } from "@/components/SemesterTimetable";
import { StaffMenu } from "@/components/StaffMenu";
import { StudentRoster } from "@/components/StudentRoster";
import { SidePane } from "@/components/SidePane";
import { leave } from "@/services/leaveGuard";
import { placeOf, rememberPlace } from "@/services/lastPlace";
import { ViewBar } from "@/components/ViewBar";
import { usePageState } from "@/components/usePageState";
import { useRemembered } from "@/components/useRemembered";
import { useStaffUser } from "@/components/useStaffUser";
import { detailFromLocation, locationFor, pageFromLocation, type SettingsSection } from "@/routes/toolRoute";
import { fetchCohorts, fetchCohortsWithAll, fetchDiscrepancyRules, fetchStudents, fetchViews } from "@/services/studentDatabase";
import { fetchTimetableStatus } from "@/services/timetables";
import { SCHEMA_TERM } from "@/services/remembered";

// Two families of page in one pane: what this application knows about students, and what
// the Student Hub shows them. They belong together because they are the same job —
// the CRNs a cohort is taught in are the CRNs its timetable is built from. Settings → Roles
// lists them too, to choose which a role sees.
export const PAGES = [
  /*
   * Registrar validation: every page here holds what the department believes against what
   * the registrar's portal says — the students, the cohorts they were put in, the courses
   * they are registered in, and the staff teaching them.
   */
  /*
   * A family a label (user, 8 Dec 2026): the label is never pressed, and every page is a row
   * under it. The first page of each of the first three families is the portal's own list,
   * pulled by Portal sync, so it is named for the portal and wears the sync arrows; the
   * department's own lists beside it are the Active ones.
   */
  { id: "students", name: "Portal students", icon: Users, group: "Students", badge: RefreshCw },
  // Beside Portal students, in the same family.
  // Both halves of the registrar check: whether admissions still agrees with us about who
  // a student is, and whether the registrar registered them in the sections we placed them
  // in. Course Registration was a page of its own; it was the same table over the same
  // students, so it is a filter on this one now.
  { id: "cohorts", name: "Cohorts", icon: ListChecks, group: "Students" },
  { id: "courses", name: "Portal courses", icon: BookOpen, group: "Courses", badge: RefreshCw },
  // The department's own register: one row per CRN, not per course. It was called Active
  // courses, which is what it was taken in by — a course brings its CRNs with it — but not
  // what it lists, and a UE or a teacher read as a fact of the row it sat on.
  { id: "active-courses", name: "Active CRNs", icon: BookMarked, group: "Courses" },
  // The course once, per semester: its hours, its lead and the lead's weeks (18 Nov 2026).
  { id: "course-plans", name: "Active courses", icon: BookCopy, group: "Courses" },
  { id: "teachers", name: "Portal teachers", icon: GraduationCap, group: "Teachers", badge: RefreshCw },
  // The department's own list, chosen from the portal's or brought from the part-time database.
  { id: "active-teachers", name: "Active teachers", icon: UserCheck, group: "Teachers" },
  // The part-time teachers' own records: profiles, requisitions, time sheets. It was an
  // application of its own beside this one, which put half of what is known about a
  // teacher behind a different front door.
  { id: "part-time-teachers", name: "Part-time Teachers", icon: Contact, group: "Teachers" },
  // When each teacher can and can't teach, collected once a semester for the Semester plan.
  { id: "teacher-preferences", name: "Timetable preferences", icon: CalendarHeart, group: "Teachers" },
  // Where a semester is made and managed; the pages under it pick one.
  { id: "semesters", name: "Semesters", icon: CalendarDays, group: "Semesters" },
  // The department's own timetable, drawn before the registrar books it: the source a
  // semester starts from, sent to the timetabling team and later held against the portal.
  { id: "plan", name: "Semester plan", icon: CalendarCheck, group: "Semesters" },
  // The department's whole week, one semester at a time. It was a screen opened from a
  // row of the list; it is where an afternoon of moving classes is spent, so it is a page.
  { id: "timetable", name: "Semester Timetable", icon: CalendarRange, group: "Semesters" },
  // The same week with the rooms down the side: what is in a room, and when it is free.
  { id: "rooms", name: "Rooms", icon: DoorOpen, group: "Semesters" },
  // The timetable request itself: the sections a semester is taught in, and how full they
  // are. It is what the semester above it publishes, not a check against the registrar.
  { id: "groups", name: "Groups & CRNs", icon: ListTree, group: "Groups & CRNs" },
  // The shape those CRNs are hung on: the sets a cohort is split into and the groups
  // inside them. It was a dialog; it is the most consequential thing here, so it is a page.
  { id: "group-schema", name: "Group schema", icon: Blocks, group: "Groups & CRNs" },
  // How full every group is: the Capacity sheet the workbooks carried, kept live.
  { id: "capacity", name: "Capacity", icon: GaugeCircle, group: "Groups & CRNs" },
  // What every teacher is carrying: the workbook's Teacher Hours sheet, on a page. It
  // belongs to the request rather than to the teacher list, which is why it sits here.
  { id: "teacher-hours", name: "Teacher hours", icon: Clock3, group: "Groups & CRNs" },
  { id: "announcements", name: "Announcements", icon: Megaphone, group: "Groups & CRNs" },
  /*
   * Budget: what the department's teaching costs and who owes it. The two pages were under
   * Teachers and Groups & CRNs; they answer the same question for the same people — the
   * Head of Department and the budget — so they sit together (16 November 2026).
   */
  // What each full-timer is let off teaching this year, and what they still owe of 192 h.
  { id: "hour-reductions", name: "Hour reductions", icon: Hourglass, group: "Budget" },
  // The department's teaching-load workbook, cohort by cohort over the year: every course
  // and section, and how the hours split between full-timers, part-timers, visiting
  // professors and PhDs.
  { id: "teaching-loads", name: "Teaching loads", icon: Scale, group: "Budget" },
] as const;

export type PageId = (typeof PAGES)[number]["id"];

/**
 * Pages kept but left out of the menu. The Student Hub is hidden for now (6 November 2026):
 * Announcements only ever edited the Hub. Its address still opens it.
 */
export const HIDDEN_PAGES = new Set<PageId>(["announcements"]);

/**
 * Pages that were folded into another one, and the address that still points at them.
 *
 * A link somebody sent, or a tab left open, must not land on Students as though it had
 * asked for nothing. Course Registration is now the register half of Cohorts, so that is
 * where its address goes.
 */
const MOVED: Record<string, PageId> = { registrations: "cohorts", teachers: "part-time-teachers" };

/**
 * A semester's week used to open inside Semesters, as "semesters/timetable:<id>"; it is
 * the Timetable page now. A kept link, and the place this browser remembers, still land
 * on that semester's week.
 */
function movedWeek(page: PageId, detail: string): { page: PageId; detail: string } {
  if (page === "semesters" && detail.startsWith("timetable:")) {
    return { page: "timetable", detail: detail.slice("timetable:".length) };
  }
  return { page, detail };
}

/** The page the address names, or the one to open when it names none we know. */
function pageOf(hash: string): PageId {
  const named = pageFromLocation(hash);
  if (PAGES.some((candidate) => candidate.id === named)) return named as PageId;
  return MOVED[named] ?? "students";
}

// A blurb is optional: the Students page explains itself through the view picker.

/** The pages whose panes fill the screen rather than letting the page scroll. */
const FILLS = new Set<PageId>(["groups", "group-schema", "part-time-teachers", "teacher-preferences", "hour-reductions"]);

const TITLES: Record<PageId, { title: string; blurb?: string }> = {
  students: {
    title: "Portal students",
  },
  groups: {
    title: "Groups & CRNs",
    blurb: "The timetable request: every course, its sections, who teaches them and what the timetable is asked for.",
  },
  cohorts: {
    title: "Cohorts",
  },
  "group-schema": {
    title: "Group schema",
    blurb: "The shape of a semester before the CRNs: which sets a cohort is split into, which courses each set carries, and the groups inside them.",
  },
  "part-time-teachers": {
    title: "Part-time Teachers",
    blurb: "Teacher profiles, their recruitment requests, and the links to their time sheets.",
  },
  "teaching-loads": {
    title: "Teaching loads",
    blurb: "Every cohort's courses and sections over the academic year, who teaches each, and how the hours split between full-timers, part-timers, visiting professors and PhDs.",
  },
  "teacher-hours": {
    title: "Teacher hours",
    blurb: "What every teacher is carrying this semester — the count the timetable workbook has always shown, and the hours nobody is teaching yet.",
  },
  capacity: {
    title: "Capacity",
    blurb: "How full every group is: its seats, who is in it, and where there is room. Each bar is the group's own seats — the line is the last one — so what spills past it is over.",
  },
  courses: {
    title: "Portal courses",
    blurb: "The term's CRNs as the portal lists them — what everything else checks against, so keep the department's filter synced. Add the courses the department deals with to Active CRNs; a course brings its CRNs with it.",
  },
  "active-courses": {
    title: "Active CRNs",
    blurb: "The department's own register: every CRN it answers for, what the portal says about each, and the parent CRN its sections hang from. A course's own facts — its UE, whether it is mutualized — live on the course.",
  },
  "course-plans": {
    title: "Active courses",
    blurb: "Every course the department teaches this semester, once: its CM, TD and TP hours, the teacher who leads it, and the weeks the lead laid its sessions out in. The Semester plan proposes and checks those weeks.",
  },
  teachers: {
    title: "Portal teachers",
    blurb: "The portal's staff list, pulled by filter — choose the teachers the department deals with and add them to Active teachers. Personal contact details never leave the portal.",
  },
  "active-teachers": {
    title: "Active teachers",
    blurb: "The department's own list: chosen from the portal, or brought from the Part-time Teacher Database.",
  },
  "hour-reductions": {
    title: "Hour reductions",
    blurb: "What each full-time teacher is let off teaching this year — research through SAFIR, and the department's own — and what is left of their 192 hours.",
  },
  "teacher-preferences": {
    title: "Timetable preferences",
    blurb: "When each teacher can't teach this semester, and when they'd rather not. The Semester plan shades and flags them.",
  },
  semesters: {
    title: "Semesters",
    blurb: "What the Student Hub holds, and whether students can see it yet.",
  },
  plan: {
    title: "Semester plan",
    blurb: "The semester as the department plans it, before the registrar books it: place each class on the week and repeat it over the teaching weeks.",
  },
  timetable: { title: "Semester Timetable" },
  rooms: { title: "Rooms" },
  announcements: {
    title: "Announcements",
    blurb: "The notice strip above the students' timetable.",
  },
};

/**
 * Students and their timetables — one application, because they are one job.
 *
 * It keeps student ids, the cohorts they belong to, and the groups those cohorts assign
 * them into; and it uploads and publishes the semester timetables students look up. It
 * holds no names: those arrive from the registrar extension and stay in the browser.
 *
 * The timetables themselves are not stored here either. They live in the SCEN Student
 * Platform, so the semester pages need that connection configured and say so when it is
 * missing — while the roster pages, which are this application's own, carry on regardless.
 */
export function StudentDatabase({ onOpenSettings }: { onOpenSettings?: (section: SettingsSection) => void } = {}) {
  /*
   * The pages this person's role sees (9 Dec 2026): a Head of Programme the Semester plan, say.
   * Chosen in Settings → Roles; an admin of the app sees every page. A page left out is not in
   * the sidebar, and an address naming it lands on the first page the role does see.
   */
  const user = useStaffUser();
  const seen = user?.pages ?? null;
  const sees = useCallback((id: PageId) => !seen || seen.includes(id), [seen]);
  const offered = PAGES.filter(({ id }) => !HIDDEN_PAGES.has(id) && sees(id));
  const landing = offered[0]?.id ?? null;
  const cohorts = useQuery({ queryKey: ["cohorts"], queryFn: fetchCohorts });
  const views = useQuery({ queryKey: ["views"], queryFn: fetchViews });
  /*
   * The page lives in the address, not only in state.
   *
   * It was state alone, so every reload — and every press of the back button — dropped
   * the coordinator on Students however deep in the work they were, and a link to a page
   * could not be sent to anybody. The address is now the truth, and the sidebar writes to
   * it rather than to a variable.
   */
  const [page, setPage] = useState<PageId>(
    () => movedWeek(pageOf(window.location.hash), detailFromLocation(window.location.hash)).page,
  );
  // And All cohorts after them, for the two pages the shared sets are set up on.
  const withAll = useQuery({
    queryKey: ["cohorts", "with-all"],
    queryFn: fetchCohortsWithAll,
    enabled: page === "group-schema" || page === "groups",
  });
  /*
   * And what is open WITHIN the page — the week of one semester, say.
   *
   * In the address for the same reasons the page is, and remembered per page besides: the
   * address says where you are now, and the memory says where you were on the page you are
   * returning to. Without the memory, stepping to Students and back put a coordinator in
   * front of the semester list again, however long they had spent in the week they had
   * open.
   */
  const [detail, setDetail] = useState<string>(
    () => movedWeek(pageOf(window.location.hash), detailFromLocation(window.location.hash)).detail,
  );

  useEffect(() => {
    const follow = () => {
      const where = movedWeek(pageOf(window.location.hash), detailFromLocation(window.location.hash));
      setPage(where.page);
      setDetail(where.detail);
    };
    window.addEventListener("hashchange", follow);
    return () => window.removeEventListener("hashchange", follow);
  }, []);

  const openPage = useCallback(
    (asked: PageId, at?: string) => {
      // A page the role does not see is not opened, from a link inside another page either.
      if (!sees(asked)) return;
      // Where this page was left, unless the coordinator is already on it: pressing the
      // page you are on is how you ask for its front door, and a memory that overrode that
      // would leave no way back to the list but the open screen's own.
      const where = movedWeek(asked, at ?? (asked === page ? "" : placeOf(asked)));
      const next = where.page;
      const back = where.detail;
      if (at !== undefined) rememberPlace(next, back);
      setPage(next);
      setDetail(back);
      // Replace rather than push: which page you are on inside a tool is where you are, not
      // a step in a journey, and pushing would make Back walk every page you had glanced at
      // on the way. replaceState also changes the address without navigating, so nothing
      // remounts underneath the choice.
      window.history.replaceState(null, "", `#${locationFor("database", next, back)}`);
    },
    [page, sees],
  );
  // Landed on a page the role does not see (a link, the place this browser remembers): on to
  // the first one it does.
  useEffect(() => {
    if (landing && !sees(page)) openPage(landing, "");
  }, [landing, page, sees, openPage]);

  /** Say what is now open within this page: written to the address, and remembered. */
  const openDetail = useCallback(
    (next: string) => {
      setDetail(next);
      rememberPlace(page, next);
      window.history.replaceState(null, "", `#${locationFor("database", page, next)}`);
    },
    [page],
  );
  // What the address named on arrival is worth remembering too, or a link followed and
  // then stepped away from would be forgotten the moment it was left.
  useEffect(() => {
    if (detail) rememberPlace(page, detail);
  }, [page, detail]);

  /*
   * The semester every page is on — chosen in the header, or in any page's own menu.
   *
   * The week pages and the plan say theirs in the address, so a link still opens the week it
   * names. With none said they show this one; a semester picked on them becomes every page's;
   * and a change made in the header while one of them is open moves it along.
   */
  const [semesterInView, setSemesterInView] = useRemembered(SCHEMA_TERM);
  const onWeeks = page === "timetable" || page === "rooms";
  const planOf = (termId: string) => (termId.startsWith("plan:") ? termId.slice("plan:".length) : "");
  const followed = useRef(semesterInView);
  useEffect(() => {
    if (followed.current === semesterInView) return;
    followed.current = semesterInView;
    if (onWeeks && detail && detail !== semesterInView) openDetail(semesterInView);
    if (page === "plan" && detail && planOf(semesterInView) && detail !== planOf(semesterInView)) {
      openDetail(planOf(semesterInView));
    }
  }, [semesterInView, onWeeks, page, detail, openDetail]);
  // A week or plan the address names is the semester in view, as if it had been picked.
  useEffect(() => {
    if (onWeeks && detail && detail !== followed.current) setSemesterInView(detail);
    if (page === "plan" && detail && `plan:${detail}` !== followed.current) setSemesterInView(`plan:${detail}`);
    // Only when the address moves: the header's own changes are the effect above's.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, detail]);
  const client = useQueryClient();
  /*
   * Set when the Groups page sends somebody here: the Students table opens on exactly them.
   *
   * Cleared again the moment the table has them, because it is a handover and not a
   * setting — see StudentRoster's `onPreselectTaken`.
   */
  const [preselect, setPreselect] = useState<string[]>([]);
  // Set when a cohort's member count is pressed: the Students table filters to that cohort.
  const [filterCohort] = useState("");
  const onPlatform = page === "semesters" || page === "timetable" || page === "rooms" || page === "announcements";
  const status = useQuery({
    queryKey: ["timetable-status"],
    queryFn: fetchTimetableStatus,
    enabled: onPlatform || page === "groups",
  });

  const [viewId, setViewId] = usePageState("students:view", "");
  /*
   * A page that wants the whole width, not the reading column.
   *
   * Every page here is a column of text and tables, so the shell caps it at a comfortable
   * reading width and pads it. The semester's week is neither: it is one wide picture, and
   * every pixel the shell keeps for margins is a pixel of Friday afternoon. It asks, the
   * shell gives, and it gives it back on the way out.
   */
  const fullBleed = page === "timetable" || page === "rooms" || page === "plan";
  // The slot beside the page's title, for a page with controls of its own to put there.
  const [pageHeader, setPageHeader] = useState<HTMLDivElement | null>(null);
  // The teacher whose record is open, whichever list or page asked for it.
  const [teacherRecord, setTeacherRecord] = useState<TeacherRef | null>(null);
  // A cohort and some of its students, when Groups & CRNs sends them to be placed. Held
  // only until the cohort's table has them; kept longer, it narrowed that cohort again
  // every time the coordinator came back round to it.
  const [cohortFocus, setCohortFocus] = useState<{ cohortId: string; studentIds: string[] } | null>(null);
  // The shared rules sit at the page's title, apart from any one cohort's.
  const [sharedRulesOpen, setSharedRulesOpen] = useState(false);
  const rules = useQuery({ queryKey: ["discrepancy-rules"], queryFn: fetchDiscrepancyRules, enabled: page === "cohorts" });
  const sharedCount = (rules.data ?? []).filter((rule) => !rule.cohortId).length;

  const available = views.data ?? [];
  // Land on a view rather than on nothing, and recover if the chosen one is deleted.
  useEffect(() => {
    if (!available.length) return;
    if (!available.some((candidate) => candidate.id === viewId)) setViewId(available[0].id);
  }, [available, viewId, setViewId]);

  /*
   * The two student lists the pages need, fetched before either page asks. The Students
   * page wants the chosen portal filter's students and the Cohorts page wants everyone;
   * each fetched only when its page opened, so the first switch between them paid for a
   * list of three thousand rows over the network — the pause a coordinator saw as the
   * page taking a second to appear. Same keys and staleness as the pages' own queries,
   * so this is the same fetch, made earlier.
   */
  useEffect(() => {
    // Not for a role that sees neither list: a Head of Programme has no use for three thousand rows.
    if (!sees("students") && !sees("cohorts")) return;
    void client.prefetchQuery({ queryKey: ["students", ""], queryFn: () => fetchStudents(""), staleTime: 5 * 60_000 });
    if (viewId) {
      void client.prefetchQuery({
        queryKey: ["students", viewId],
        queryFn: () => fetchStudents(viewId),
        staleTime: 5 * 60_000,
      });
    }
  }, [client, viewId, sees]);

  const knownCohorts = cohorts.data ?? [];
  const settingUp = withAll.data ?? knownCohorts;

  if (!landing) {
    return (
      <p className="m-6 rounded-lg border border-[#d9dee7] bg-white px-6 py-10 text-center text-sm text-[#475467]">
        Your role sees no page of Students and Timetables yet. An administrator chooses them in Settings → Roles.
      </p>
    );
  }
  // On its way to the first page the role sees: nothing of a page it does not.
  if (!sees(page)) return null;

  return (
    <div className="flex min-h-0 flex-1">
      <SidePane
        label="Students and timetables pages"
        heading="Students and timetables"
        items={offered.map(({ id, name, icon, group, ...rest }) => ({ id, name, icon, group, ...rest }))}
        activeId={page}
        // Through the leave guard: a page holding unsaved work asks first (8 Dec 2026).
        onSelect={(id) => leave(() => openPage(id as PageId))}
        // Who is signed in, and their settings, belong at the foot of whichever pane is
        // on screen — inside a tool that is this one, not the launcher's.
        footer={<StaffMenu variant="sidebar" onOpenSettings={onOpenSettings} />}
      />

      <div className="min-w-0 flex-1 overflow-y-auto">
        {/*
          * A column as tall as the screen, for the two pages that fill it.
          *
          * Groups & CRNs and Group schema put their panes at the foot of this column and
          * let them take whatever is left, so the cohort, the warnings, the filter and the
          * search stay where they are while each pane scrolls inside itself. That needs a
          * definite height to divide up — `min-h-full` would let the column grow to its
          * content and leave the panes nothing to fill — so only those two get it, and
          * only from `lg`, where the panes are side by side. Narrower than that they are
          * stacked, and two stacked panes sharing one screen's height is two slivers; the
          * page scrolls instead, as every other page here does at every width.
          */}
        <div
          className={`flex flex-col ${
            fullBleed ? "h-full w-full p-3" : "w-full page-gutters [--page-cap:86rem] [--page-pad:1rem] sm:[--page-pad:1.5rem] py-3 max-lg:pb-16"
          } ${fullBleed ? "" : FILLS.has(page) ? "min-h-full lg:h-full" : "min-h-full"}`}
        >
          <header
            className={`flex flex-wrap items-end justify-between gap-4 ${
              fullBleed ? "hidden" : FILLS.has(page) ? "pb-3" : "pb-5"
            }`}
          >
            {/*
              * Every page keeps its blurb to an ⓘ beside the title.
              *
              * It was a line of grey under the title on the pages that scroll, and a tooltip on
              * the title only where the panes fill the screen. Either way it is a sentence read
              * once, and every line above the page's own content is a line that content does
              * not get — so it sits one hover away on every page alike.
              */}
            <div className="flex items-center gap-1.5">
              <h2 className="text-2xl font-semibold text-[#171717]">{TITLES[page].title}</h2>
              {TITLES[page].blurb ? (
                <InfoTip label={`About ${TITLES[page].title}`}>{TITLES[page].blurb}</InfoTip>
              ) : null}
            </div>

            {page === "students" ? (
              <ViewBar views={available} viewId={viewId} onChoose={setViewId} />
            ) : null}
            {/*
              * Filled by the page below: Groups & CRNs puts its semester, cohort and files here,
              * the Cohorts page its semester — beside Global rules, one group on the right.
              */}
            <div className="flex flex-wrap items-center gap-2">
              <div ref={setPageHeader} className="empty:hidden" />
              {page === "cohorts" ? (
                <button
                  type="button"
                  onClick={() => setSharedRulesOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-[#b7bec8] bg-white px-3 py-2 text-sm font-semibold text-[#344054] hover:bg-[#f8fafc]"
                >
                  <Globe size={15} aria-hidden="true" />
                  Global rules
                  <span className="tabular-nums text-xs font-normal text-[#98a2b3]">{sharedCount}</span>
                </button>
              ) : null}
            </div>

          </header>

          {/*
            * StudentRoster is deliberately not keyed on the view.
            *
            * A key there remounted the whole table whenever the view changed, throwing
            * away the column arrangement, the filters, the sort and the scroll position,
            * and putting a full-screen loader over a list React Query already had in
            * hand. It now keeps its shape and swaps its rows; the one thing that must not
            * carry across a view — the selection — is cleared inside it.
            */}
          {page === "students" && !cohorts.isLoading && !views.isLoading ? (
            available.length ? (
              <StudentRoster
                cohorts={knownCohorts}
                viewId={viewId}
                preselect={preselect}
                onPreselectTaken={() => setPreselect([])}
                filterCohort={filterCohort}
              />
            ) : (
              <p className="text-sm text-[#667085]">
                No views yet. Make one to say which students the portal should be asked for.
              </p>
            )
          ) : null}
          {page === "students" && (cohorts.isLoading || views.isLoading) ? (
            <ScreenLoading label="Loading…" />
          ) : null}
          {page === "capacity" ? <CapacityPage /> : null}
          {page === "teaching-loads" ? (
            <TeachingLoads onOpenTeacher={setTeacherRecord} />
          ) : null}
          {page === "teacher-hours" ? (
            <TeacherHours onOpenTeacher={setTeacherRecord} />
          ) : null}
          {page === "courses" ? <PortalCourses header={pageHeader} /> : null}
          {page === "active-courses" ? (
            <ActiveCourses
              onShowStudents={(ids: string[]) => {
                setPreselect(ids);
                openPage("students");
              }}
            />
          ) : null}
          {page === "course-plans" ? <CoursePlansPage /> : null}
          {page === "teachers" ? <PortalTeachers onOpenTeacher={setTeacherRecord} header={pageHeader} /> : null}
          {page === "active-teachers" ? <ActiveTeachers onOpenTeacher={setTeacherRecord} header={pageHeader} /> : null}
          {page === "teacher-preferences" ? <TeacherWishesPage header={pageHeader} /> : null}
          {page === "hour-reductions" ? <HourReductionsPage /> : null}
          {page === "part-time-teachers" ? (
            // A link to a semester's requisitions waiting for approval opens them: "approve:plan:262720".
            <TeacherDatabase header={pageHeader} detail={detail} onDetail={openDetail} />
          ) : null}
          {page === "group-schema" && withAll.isLoading ? <ScreenLoading label="Loading cohorts…" /> : null}
          {page === "group-schema" && !withAll.isLoading ? (
            <GroupSchema cohorts={settingUp} onOpenGroups={() => openPage("groups")} />
          ) : null}
          {page === "groups" && withAll.isLoading ? <ScreenLoading label="Loading cohorts…" /> : null}
          {page === "cohorts" && !cohorts.isLoading ? (
            <CohortsPage cohorts={knownCohorts} focus={cohortFocus} onFocusTaken={() => setCohortFocus(null)} />
          ) : null}
          {page === "cohorts" ? (
            <DiscrepancyRulesEditor open={sharedRulesOpen} scope={{ kind: "shared" }} onClose={() => setSharedRulesOpen(false)} />
          ) : null}
          {page === "cohorts" && cohorts.isLoading ? <ScreenLoading label="Loading cohorts…" /> : null}
          {page === "groups" && !withAll.isLoading ? (
            <CourseCards
              cohorts={settingUp}
              header={pageHeader}
              onShowStudents={(ids: string[]) => {
                setPreselect(ids);
                openPage("students");
              }}
              onPlaceStudents={(cohortId: string, ids: string[]) => {
                setCohortFocus({ cohortId, studentIds: ids });
                openPage("cohorts");
              }}
            />
          ) : null}

          {teacherRecord ? (
            <TeacherRecord open teacher={teacherRecord} onClose={() => setTeacherRecord(null)} />
          ) : null}

          {onPlatform && status.isLoading ? (
            <ScreenLoading label="Checking the Student Hub connection…" />
          ) : null}
          {onPlatform && page !== "semesters" && !status.isLoading && !status.data?.configured ? <PlatformNotConfigured /> : null}
          {/* Semesters are made and managed here, whether or not the Student Hub is connected. */}
          {page === "semesters" && !status.isLoading ? (
            <SemesterList
              host={status.data?.host ?? null}
              hub={Boolean(status.data?.configured)}
              onOpenWeek={(termId) => openPage("timetable", termId)}
              onOpenPlan={(termCode) => openPage("plan", termCode)}
            />
          ) : null}
          {(page === "timetable" || page === "rooms") && status.data?.configured ? (
            <SemesterTimetable
              layout={page === "rooms" ? "rooms" : "days"}
              termId={detail || semesterInView}
            />
          ) : null}
          {page === "announcements" && status.data?.configured ? <AnnouncementEditor /> : null}
          {page === "plan" ? (
            <SemesterPlan
              termCode={detail || planOf(semesterInView)}
              onOpenGroups={() => openPage("groups")}
              onOpenSemesters={() => openPage("semesters")}
            />
          ) : null}
        </div>
      </div>
    </div>
  );
}

