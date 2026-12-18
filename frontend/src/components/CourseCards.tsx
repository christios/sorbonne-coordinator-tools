import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CalendarDays, ClipboardList, FileSpreadsheet, Globe, Plus, Search, Users, Wand2 } from "lucide-react";
import { useMemo, useState } from "react";
import { createPortal } from "react-dom";

import { CohortMenu } from "@/components/CohortMenu";
import { AddFromPortal } from "@/components/AddFromPortal";
import { InfoTip, TipButton, TipDo, TipHeading, TipPill, TipPoint, TipUsage } from "@/components/InfoTip";
import { CourseDetail, type SchemaNames } from "@/components/CourseDetail";
import { LabelledPicker } from "@/components/LabelledPicker";
import { WarningBanner, WarningRows, type WarningKind } from "@/components/WarningBanner";
import type { FillReport } from "@/components/FillBlock";
import { ScreenLoading } from "@/components/ScreenLoading";
import { TableFilterBar } from "@/components/TableFilterBar";
import { useCoursePrograms } from "@/components/useCoursePrograms";
import { useRemembered } from "@/components/useRemembered";
import { WorkbookTools } from "@/components/WorkbookTools";
import { usePageState } from "@/components/usePageState";
import { afterPlacement } from "@/services/afterPlacement";
import { buildCards, cardColumns, rowsPerPart, teaches, type Card, parentsOf } from "@/services/courseCards";
import { fetchActiveCourses, fetchActiveCrns, fetchActiveTeachers, fetchRegisterCheck, fetchTermCrns, fetchTermLinks } from "@/services/portalLists";
import { fetchPublication } from "@/services/publication";
import { clashName, clashesAcross, clashesIn, describeClashCoverage, missingFrom } from "@/services/publicationView";
import { ALL_COHORTS, type Cohort, fetchCourseCards } from "@/services/studentDatabase";
import { withProgrammeColumn } from "@/services/coursePrograms";
import { optionsFor, plainCellText } from "@/services/studentColumns";
import { COHORT, SCHEMA_TERM } from "@/services/remembered";
import { fetchCoursePlans, notMadeUpCuts, type CoursePlan } from "@/services/coursePlans";
import { fetchPlan } from "@/services/semesterPlans";
import { cohortsIn } from "@/services/semesterCohorts";
import { useSemesterYears } from "@/services/semesterYears";
import { applyFilters, type FilterModel } from "@/services/tableFilter";
import { fetchTimetableTerms } from "@/services/timetables";

/**
 * Groups & CRNs as the department's timetable request: one list of course cards.
 *
 * Every cohort, every semester, one card per course, narrowed by the same filter chips
 * and search box the tables have — and opened to show the sections inside. The sets those
 * sections sit in are the Group schema page's, one entry down the sidebar; the files are
 * at the foot of the list, since a course arrives in it.
 */
/**
 * One course in the list on the left: its code, its name, and what is wrong with it.
 *
 * The dot is the whole of the summary — red where a section has no CRN, amber where one
 * has nobody teaching it, green where there is nothing to do — because a list is read by
 * running down it, and a list of sentences is not read at all.
 */
function CourseLine({ card, chosen, onChoose }: { card: Card; chosen: boolean; onChoose: () => void }) {
  const rows = card.sets.flatMap((set) => set.rows).filter((row) => !row.section?.retired);
  const crnless = rows.filter((row) => !row.section?.crn).length;
  const unstaffed = rows.filter((row) => row.section?.crn && !row.section.teacherId && !row.section.teacher).length;
  const dot = crnless ? "bg-[#a6292f]" : unstaffed ? "bg-[#d99b1c]" : "bg-[#2e7d55]";

  return (
    <button
      type="button"
      onClick={onChoose}
      aria-current={chosen ? "true" : undefined}
      className={`flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left ${chosen ? "bg-[#e8edf3]" : "hover:bg-[#f6f8fb]"}`}
    >
      <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${dot}`} aria-hidden="true" title={crnless ? `${crnless} without a CRN` : unstaffed ? `${unstaffed} with nobody teaching` : "nothing missing"} />
      <span className="min-w-0 flex-1">
        <span className={`block truncate text-sm tabular-nums ${chosen ? "font-semibold text-[#1f4e79]" : "text-[#344054]"}`}>{card.code}</span>
        <span className="block truncate text-xs text-[#98a2b3]">{card.name || "untitled"}</span>
      </span>
      <span className="shrink-0 text-xs tabular-nums text-[#98a2b3]">{rows.length}</span>
    </button>
  );
}

export function CourseCards({
  cohorts,
  onShowStudents,
  onPlaceStudents,
  header,
}: {
  cohorts: Cohort[];
  onShowStudents?: (studentIds: string[]) => void;
  /** Off to the Cohorts page, on this cohort and these students: where placing is done. */
  onPlaceStudents?: (cohortId: string, studentIds: string[]) => void;
  /** The slot beside the page's title, where the cohort and the files go. */
  header?: HTMLElement | null;
}) {
  const client = useQueryClient();
  const catalogues = useQuery({ queryKey: ["course-cards"], queryFn: fetchCourseCards });
  const terms = useQuery({ queryKey: ["timetable-terms"], queryFn: fetchTimetableTerms, retry: false });
  // Which portal term each semester is, so a cohort with no sets yet is still found under its own.
  const links = useQuery({ queryKey: ["term-links"], queryFn: fetchTermLinks, retry: false });
  const yearOf = useSemesterYears();
  const teachers = useQuery({ queryKey: ["active-teachers"], queryFn: () => fetchActiveTeachers() });
  // The department's courses: a card's title, UE and parent CRN are read from here.
  const activeCourses = useQuery({ queryKey: ["active-courses"], queryFn: () => fetchActiveCourses() });
  // The register: what each CRN hangs from, which the workbook's Parent CRN column is.
  const registered = useQuery({ queryKey: ["active-crns"], queryFn: () => fetchActiveCrns() });
  /*
   * Which sections the registrar staffs differently from our planning — the server's
   * verdict, fetched once for the list rather than decided per card.
   *
   * `retry: false`, and an empty set when it cannot be had: a card that cannot reach this
   * shows no "Portal: …" line, which is the same thing it showed before there was one.
   * Being unable to check must not look like having checked.
   */
  const drift = useQuery({ queryKey: ["register-check", ""], queryFn: () => fetchRegisterCheck(), retry: false });
  const teacherDrift = useMemo(
    () => new Set((drift.data?.teacherDiffers ?? []).map((row) => row.crn)),
    [drift.data],
  );
  // A section's parent in its own semester: the registrar reuses CRN numbers term to term.
  const parentOf = useMemo(() => parentsOf(registered.data ?? [], links.data ?? {}), [registered.data, links.data]);
  const termName = (termId: string) => (terms.data ?? []).find((term) => term.id === termId)?.name ?? (termId ? "unknown semester" : "");
  // How the Group schema names every group and set, any cohort: what a row's group goes with (18 Dec 2026).
  const schemaNames = useMemo<SchemaNames>(() => {
    const groups = new Map<string, string>();
    const sets = new Map<string, string>();
    for (const scope of (catalogues.data ?? []).flatMap((held) => held.scopes)) {
      sets.set(scope.id, scope.code);
      for (const group of scope.groups) groups.set(group.id, `${scope.code} ${group.label}`.trim());
    }
    return { group: (id) => groups.get(id) ?? "", set: (id) => sets.get(id) ?? "" };
  }, [catalogues.data]);
  const cards = useMemo(() => buildCards(catalogues.data ?? [], termName, activeCourses.data ?? [], parentOf), [catalogues.data, terms.data, activeCourses.data, parentOf]); // eslint-disable-line react-hooks/exhaustive-deps
  const termIds = useMemo(() => [...new Set(cards.map((card) => card.termId).filter(Boolean))], [cards]);

  // What the platform makes of each semester, and what the portal lists for it: one
  // fetch per semester on the page, whichever cards are open.
  const publications = useQueries({
    queries: termIds.map((termId) => ({ queryKey: ["publication", termId], queryFn: () => fetchPublication(termId), retry: false })),
  });
  const portals = useQueries({
    queries: termIds.map((termId) => ({ queryKey: ["portal-crns", termId], queryFn: () => fetchTermCrns(termId), retry: false })),
  });
  const publicationOf = (termId: string) => publications[termIds.indexOf(termId)]?.data ?? null;
  const portalOf = (termId: string) => {
    const held = portals[termIds.indexOf(termId)]?.data;
    return held?.portalTermCode ? held : null;
  };

  const nameOf = (teacherId: string) => (teachers.data ?? []).find((teacher) => teacher.id === teacherId)?.fullName ?? "";
  // A Program filter after Course: the card's course's programme (Settings → Programmes).
  const coursePrograms = useCoursePrograms();
  const columns = useMemo(
    () => withProgrammeColumn(cardColumns(nameOf), coursePrograms, (card) => card.code, "code"),
    [teachers.data, coursePrograms], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const [filters, setFilters] = usePageState<FilterModel[]>("course-cards:filters", []);
  // The two panes fill the room under the toolbar, and each scrolls inside itself.
  const [query, setQuery] = usePageState("course-cards:search", "");
  /*
   * One cohort at a time.
   *
   * Every year's courses in one list read as a wall: the cohort is the unit the work is
   * done in, and the chip on each card was doing the job a picker should. Sets open to
   * every cohort stay on screen whichever is chosen, because they are everyone's.
   *
   * Remembered by this browser, and shared with Capacity and the Group schema: the year
   * being worked on is one answer, not one per page and not one per visit.
   */
  const [cohortId, setCohortId] = useRemembered(COHORT);
  /*
   * Or every cohort at once (user, 17 Dec 2026: "a global selector like in cohorts"): the same
   * two-way switch as the Cohorts page, beside the picker. Choosing a cohort brings the list
   * back to that one.
   */
  const [everywhere, setEverywhere] = usePageState("course-cards:everywhere", false);
  /*
   * Where each set's pill reads its hours (user, 17 Dec 2026): the Semester plan, what is
   * placed, unless asked for the course leads' weeks, as their course plans lay them out.
   */
  const [laidFrom, setLaidFrom] = usePageState<"plan" | "leads">("course-cards:laid-from", "plan");
  /*
   * And one semester at a time, chosen apart from the cohort: S1's and S2's cohorts in one
   * menu read as one list of years. The same choice as the Group schema's, since the
   * semester being set up is one answer for both pages.
   */
  const [termId] = useRemembered(SCHEMA_TERM);
  // Which course the detail is showing; empty until one is picked, and the first is shown.
  const [cardKey, setCardKey] = useState("");
  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const searched = needle ? cards.filter((card) => columns.some((column) => plainCellText(card, column).toLowerCase().includes(needle))) : cards;
    return applyFilters(searched, columns, filters);
  }, [cards, columns, filters, query]);

  const [tools, setTools] = useState(false);
  const [adding, setAdding] = useState(false);
  const [filled, setFilled] = useState<FillReport | null>(null);

  const refresh = () => {
    // What this page's own edits change — a CRN, a course joining the register, a card.
    client.invalidateQueries({ queryKey: ["course-cards"] });
    // The course plans read their hours from these rows, and their lead and weeks are set here.
    client.invalidateQueries({ queryKey: ["course-plans"] });
    client.invalidateQueries({ queryKey: ["active-courses"] });
    client.invalidateQueries({ queryKey: ["active-crns"] });
    // The Semester plan follows these rows: read again, so the next change is checked against it.
    client.invalidateQueries({ queryKey: ["plan"] });
    // And everything a change of placement changes, since Fill places students. The
    // register's verdict is in there: filling a group changes which sections those
    // students are expected to be registered in.
    afterPlacement(client);
  };
  /*
   * The semester chosen, or the first with courses on it; then its cohorts — those with
   * courses in it, and those whose portal terms include it, so a year just created for it
   * is there before it has a set — and the one chosen among them, or the first with
   * courses: landing on an empty year would look like the page had nothing at all.
   */
  const semesters = terms.data ?? [];
  const semester =
    semesters.find((term) => term.id === termId) ?? semesters.find((term) => cards.some((card) => card.termId === term.id)) ?? semesters[0] ?? null;
  const inSemester = (card: Card) => !semester || card.termId === semester.id;
  const portalTerm = semester ? (links.data?.[semester.id] ?? "") : "";
  // The semester's course plans: each card shows its course's hours, and where a row differs.
  const chosenPlans = useQuery({
    queryKey: ["course-plans", portalTerm],
    queryFn: () => fetchCoursePlans(portalTerm),
    enabled: Boolean(portalTerm),
    retry: false,
  });
  /*
   * The semester's Semester plan: for the pills, and — whichever the pills read — to say before a
   * change what it does to the classes placed there (18 Dec 2026). A semester with none reads the
   * leads' weeks, and asks nothing.
   */
  const semesterPlan = useQuery({
    queryKey: ["plan", portalTerm],
    queryFn: () => fetchPlan(portalTerm),
    enabled: Boolean(portalTerm),
    retry: false,
  });
  // A semester with no Semester plan reads the leads' weeks, and says so on the switch.
  const hoursFrom = laidFrom === "plan" && !semesterPlan.isError && portalTerm ? "plan" : "leads";
  /*
   * The full hours each class asks, and as placed what a period took that its course needn't make
   * up (17 Dec 2026): only the Semester plan itself lowers what is asked.
   */
  const placedFrom = useMemo(() => {
    if (hoursFrom !== "plan") return null;
    // While the plan is read, no pill rather than the leads' figures under the plan's name.
    if (!semesterPlan.data) return { plan: { sections: [], classes: [] }, cuts: new Map() };
    const byCode = new Map<string, CoursePlan>((chosenPlans.data?.courses ?? []).map((plan) => [plan.courseCode.toUpperCase(), plan]));
    return { plan: semesterPlan.data, cuts: notMadeUpCuts(semesterPlan.data, byCode) };
  }, [hoursFrom, semesterPlan.data, chosenPlans.data]);
  const semesterCohorts = semester
    ? cohortsIn(cohorts, { id: semester.id, portalTerm, year: yearOf(semester) }, (id) =>
        cards.some((card) => card.cohortId === id && inSemester(card)),
      )
    : cohorts;
  const chosen =
    semesterCohorts.find((cohort) => cohort.id === cohortId) ??
    semesterCohorts.find((cohort) => cards.some((card) => card.cohortId === cohort.id && inSemester(card))) ??
    semesterCohorts[0] ??
    null;

  if (catalogues.isLoading) return <ScreenLoading label="Loading the courses…" />;
  if (catalogues.error) return <p role="alert" className="text-sm text-[#a6292f]">{(catalogues.error as Error).message}</p>;

  /*
   * The chosen cohort's courses — or All cohorts', the languages, which belong to no year.
   * A cohort's list names All cohorts' courses at its foot, to open there: they were edited
   * from any cohort and called FYS's, and are now set up in the one place.
   */
  const everyone = chosen?.id === ALL_COHORTS;
  const acrossCohorts = everyone || everywhere ? [] : visible.filter((card) => inSemester(card) && card.cohortId === ALL_COHORTS);
  const byCohort = everywhere
    ? visible.filter((card) => inSemester(card))
    : visible.filter((card) => inSemester(card) && Boolean(chosen) && card.cohortId === chosen?.id);
  // With every cohort, the list goes cohort by cohort under its name, All cohorts last.
  const cohortGroups = everywhere
    ? [...new Set(byCohort.map((card) => card.cohortId))]
        .map((id) => ({ id, name: byCohort.find((card) => card.cohortId === id)?.cohortName ?? "", cards: byCohort.filter((card) => card.cohortId === id) }))
        .sort((left, right) => Number(left.id === ALL_COHORTS) - Number(right.id === ALL_COHORTS) || left.name.localeCompare(right.name))
    : [];
  /*
   * One course at a time.
   *
   * Fifteen boxes to open one by one, each opening onto a ten-column table that scrolled
   * sideways inside it, was not how the work is done. The names stand on the left with
   * what is wrong with each; everything a course has to say is said on the right, where
   * there is room to say it.
   */
  const listed = byCohort;
  const chosenCard = listed.find((card) => card.key === cardKey) ?? listed[0] ?? null;
  const shownPublication = chosenCard ? publicationOf(chosenCard.termId) : null;
  // All cohorts holds no student, so its course's clashes and gaps are every cohort's in it.
  const clashes =
    shownPublication && chosenCard
      ? chosenCard.cohortId === ALL_COHORTS
        ? clashesAcross(shownPublication, chosenCard.sets.flatMap((set) => set.rows.map((row) => row.group.id)))
        : clashesIn(shownPublication, chosenCard.cohortId)
      : null;
  const unassignedOf = (card: typeof chosenCard) =>
    card && shownPublication
      ? missingFrom(
          shownPublication,
          card.cohortId,
          card.sets.map((set) => set.scope.code),
        )
      : {};
  // Only the overlaps somebody is actually caught by; the rest are a constraint on the
  // fill, not a thing that has gone wrong.
  const trapped = (clashes ?? []).filter((clash) => clash.students.length);
  // What the clash counts on this page do not cover — said once, and used twice.
  const coverage = describeClashCoverage(shownPublication?.coverage);
  const caught = new Set(trapped.flatMap((clash) => clash.students));

  /*
   * What needs attention, counted rather than recited.
   *
   * The clashes used to be written out in full above the courses — five lines each,
   * twenty-two of them — which buried the page they were about. These are the same facts,
   * as counts that open.
   */
  const troubled = listed.flatMap((card) =>
    card.sets.flatMap((set) =>
      // Per part, because "Taught in another part" opens an empty one on purpose: the
      // half a coordinator has declared and not yet given a CRN is exactly the thing this
      // count exists to chase, and counting sections would never see it.
      set.rows
        .filter((row) => teaches(row))
        .flatMap((row) => rowsPerPart(row))
        .filter((row) => !row.section?.retired && !row.section?.crn)
        .map((row) => ({ card, set, row })),
    ),
  );
  const leftOver = Object.entries(unassignedOf(chosenCard)).flatMap(([code, from]) =>
    from.filter((each) => each.ids.length).map((each) => ({ code, ...each })),
  );
  const warnings: WarningKind[] = [
    troubled.length
      ? {
          id: "crn",
          severity: "serious" as const,
          label: `${troubled.length} section${troubled.length === 1 ? "" : "s"} without a CRN`,
          detail: (
            <WarningRows more={Math.max(0, troubled.length - 8)}>
              {troubled.slice(0, 8).map(({ card, set, row }) => (
                <li key={`${card.key}|${row.group.id}`} className="flex items-baseline gap-3 px-4 py-2">
                  <button type="button" onClick={() => setCardKey(card.key)} className="font-medium text-[#1f4e79] underline-offset-2 hover:underline">
                    {card.code}
                  </button>
                  <span className="text-[#667085]">{set.scope.code} {row.group.label}</span>
                </li>
              ))}
            </WarningRows>
          ),
        }
      : null,
    trapped.length
      ? {
          id: "clashes",
          /*
           * Two groups meeting at the same hour is not a fault: they are different classes
           * and most students are in one of them. It is only a fault for the students who
           * are in BOTH, who cannot attend either properly — so those are what is counted,
           * and a pair nobody is caught by is not mentioned. The fill planner still knows
           * about every overlap; it is what stops it creating more of these.
           */
          severity: "serious" as const,
          label: `${caught.size} student${caught.size === 1 ? " is" : "s are"} in two groups at the same hour`,
          detail: (
            <WarningRows more={Math.max(0, trapped.length - 8)}>
              {trapped.slice(0, 8).map((clash) => (
                <li key={clash.groups.map((group) => group.id).join("|")} className="flex flex-wrap items-baseline gap-x-3 px-4 py-2">
                  <span className="font-medium text-[#344054]">{clashName(clash)}</span>
                  <span className="text-xs text-[#98a2b3]">
                    {clash.windows.length} overlapping hour{clash.windows.length === 1 ? "" : "s"}
                  </span>
                  <span className="ml-auto text-xs text-[#a6292f]">
                    {clash.students.length} in both
                  </span>
                  {onShowStudents ? (
                    <button type="button" onClick={() => onShowStudents(clash.students)} className="text-xs font-semibold text-[#1f4e79] underline">
                      Show them
                    </button>
                  ) : null}
                </li>
              ))}
            </WarningRows>
          ),
        }
      : null,
    leftOver.length
      ? {
          id: "unplaced",
          severity: "caution" as const,
          label: `${leftOver.reduce((sum, each) => sum + each.ids.length, 0)} placements to make`,
          detail: (
            <WarningRows>
              {leftOver.map(({ code, ids, cohortId: whose, cohortName }) => (
                <li key={`${code}|${whose}`} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 py-2">
                  <span className="font-medium text-[#1f4e79]">{code}</span>
                  {everyone || everywhere ? <span className="font-medium text-[#344054]">{cohortName}</span> : null}
                  <span className="text-[#667085]">
                    {ids.length} student{ids.length === 1 ? "" : "s"} with no group
                  </span>
                  {onPlaceStudents && chosenCard ? (
                    <button
                      type="button"
                      onClick={() => onPlaceStudents(whose, ids)}
                      className="ml-auto text-xs font-semibold text-[#1f4e79] underline"
                    >
                      Place them
                    </button>
                  ) : null}
                </li>
              ))}
            </WarningRows>
          ),
        }
      : null,
  ].filter(Boolean) as WarningKind[];

  const pairs = [...new Set(byCohort.map((card) => `${card.cohortId}|${card.termId}`))];
  // The semester and the files on the page's title line; the cohort with the list it narrows.
  const controls = (
    <div className="flex flex-wrap items-center gap-2">
      {/* The semester is the header's, chosen there for every page. */}
      <button
        type="button"
        onClick={() => setTools(true)}
        className="inline-flex items-center gap-2 rounded-md border border-[#b7bec8] bg-white px-3 py-2 text-sm font-semibold text-[#344054] hover:bg-[#f8fafc]"
      >
        <FileSpreadsheet size={15} aria-hidden="true" /> Workbook and lists
      </button>
    </div>
  );

  return (
    <section className="flex flex-col lg:min-h-0 lg:flex-1">
      {/*
        * The cohort and the files sit on the page's own title line.
        *
        * They had a row to themselves, with a caption over the picker — some seventy
        * pixels of the screen spent on one dropdown and one button, and seventy pixels
        * the panes below did not get. The title line was half empty; they are on it.
        * Without a slot to put them in they stay where they were, so the page still
        * works on its own.
        */}
      {header ? createPortal(controls, header) : <div className="mb-3">{controls}</div>}

      {/* Which cohort, named above its picker as on the Cohorts page, over the list it narrows. */}
      <div className="mb-3 flex items-end gap-2">
        <LabelledPicker
          label="Cohort"
          hint={everywhere ? "showing every cohort" : undefined}
          beside={
            // One cohort, or all of them: the Cohorts page's switch, both answers in view.
            <div role="radiogroup" aria-label="One cohort or every cohort" className="inline-flex h-10 shrink-0 items-center rounded-md border border-[#b7bec8] bg-white p-0.5">
              {(
                [
                  { on: false, label: "This cohort", hint: "Only the chosen cohort's courses", Icon: Users },
                  { on: true, label: "Every cohort", hint: "Every cohort's courses in the semester, cohort by cohort", Icon: Globe },
                ] as const
              ).map(({ on, label, hint, Icon }) => (
                <button
                  key={label}
                  type="button"
                  role="radio"
                  aria-checked={everywhere === on}
                  aria-label={label}
                  title={hint}
                  onClick={() => setEverywhere(on)}
                  className={`inline-flex h-8 w-8 items-center justify-center rounded transition-colors ${
                    everywhere === on ? "bg-[#1f4e79] text-white" : "text-[#667085] hover:bg-[#f5f7fa] hover:text-[#344054]"
                  }`}
                >
                  <Icon size={15} aria-hidden="true" />
                </button>
              ))}
            </div>
          }
        >
          <CohortMenu
            align="start"
            cohorts={semesterCohorts}
            semesterId={semester?.id}
            value={everywhere ? "" : (chosen?.id ?? "")}
            onChange={(id) => {
              setCohortId(id);
              setEverywhere(false);
            }}
            placeholder={everywhere ? "Every cohort" : "No cohort yet"}
          />
        </LabelledPicker>
        <span className="pb-2.5">
          <InfoTip label="How this page works" title="How this page works">
            <TipDo>Give every group of every set its section: a CRN, a teacher and its hours.</TipDo>
            <TipHeading>Steps</TipHeading>
            <TipPoint step={1}>Pick a course on the left, red and amber dots first.</TipPoint>
            <TipPoint step={2}>Press a section card to fill in its CRN, teacher and hours.</TipPoint>
            <TipPoint step={3}>
              Say once what the course asks for each set, with <TipButton look="link">Say what TD asks for</TipButton>, rather than
              on every section.
            </TipPoint>
            <TipPoint step={4}>
              Put the students in groups: <TipButton icon={Wand2}>Fill TD</TipButton> for a whole set, or{" "}
              <TipButton look="warn" icon={AlertTriangle}>
                6 in no group
              </TipButton>{" "}
              for the few left over.
            </TipPoint>
            <TipPoint step={5}>
              Send the timetabler the workbook: <TipButton icon={FileSpreadsheet}>Workbook and lists</TipButton>, top right.
            </TipPoint>
            <TipUsage
              when={<>The registrar has opened FYS&apos;s <TipPill>MATH-009</TipPill> sections, and they have no CRN here yet.</>}
              todo={<>Open MATH-009, press <TipPill>TD 1</TipPill>, enter the portal&apos;s CRN and choose the teacher. Then the next one.</>}
              then={<>The course&apos;s dot turns green once every section has a CRN and a teacher.</>}
            />
          </InfoTip>
        </span>
      </div>

      {filled ? (
        <p className="mb-3 rounded-md border border-[#bfdcc6] bg-[#f4faf5] px-4 py-2.5 text-sm text-[#2f6b3d]">
          {filled.assigned} student{filled.assigned === 1 ? "" : "s"} placed in {filled.scopeCode}{filled.unplaced ? `; ${filled.unplaced} could not be placed` : ""}.
        </p>
      ) : null}

      <WarningBanner title="Needs attention" kinds={warnings} />

      {/*
        * The filter and the search sit directly over the list they narrow.
        *
        * They were above the warnings, two bands away from the thing they act on, which
        * made them read as the page's controls rather than the list's — and left the eye
        * to travel back down past a red banner to see what they had done.
        */}
      {/*
        * Standing off the header above it by as much as it stands off the panes below.
        *
        * It never scrolls away now, so a tight gap made it read as the last line of the
        * page's own heading rather than as the controls belonging to the list under it.
        */}
      <div className="mt-6 flex flex-wrap items-center gap-2">
        <TableFilterBar columns={columns} filters={filters} optionsFor={(column) => optionsFor(cards, column)} onChange={setFilters} />
        <span className="text-xs text-[#98a2b3]">
          {cards.length} course{cards.length === 1 ? "" : "s"}
          {visible.length !== cards.length ? `, ${visible.length} shown` : ""} · {pairs.length} cohort-semester{pairs.length === 1 ? "" : "s"}
        </span>
        {/*
          * How much of this semester the registrar has actually booked.
          *
          * It used to be said at the end of every Portal sync, where it was an amber
          * warning triangle on a run that had gone perfectly — sections with no room
          * booked yet are what September looks like, so the triangle was permanent and
          * therefore meaningless. It is a fact about this page: it is the error bar on
          * every clash count here, and it is silent once every section has hours.
          */}
        {coverage ? (
          <span className="text-xs text-[#98a2b3]" title="The portal's timetable, as last swept">
            · {coverage}
          </span>
        ) : null}
        {/*
          * Where each set's pill reads its hours, beside the search: the Semester plan, what is
          * placed (the default), or the course leads' weeks (17 Dec 2026).
          */}
        <div className="ml-auto flex w-full flex-wrap items-center justify-end gap-2 sm:w-auto">
          <span className="text-xs font-semibold text-[#667085]">Hours from</span>
          <div role="radiogroup" aria-label="Where the set pills read their hours" className="inline-flex h-9 items-center rounded-md border border-[#b7bec8] bg-white p-0.5 text-xs font-semibold">
            {(
              [
                {
                  value: "plan",
                  label: "Semester plan",
                  hint: semesterPlan.isError ? "This semester has no Semester plan yet" : "What is placed on the Semester plan",
                  Icon: CalendarDays,
                },
                // "Preferences" (user, 17 Dec 2026): the leads' weeks, as they gave them with their timetable preferences.
                { value: "leads", label: "Preferences", hint: "The weeks the course leads laid out in their timetable preferences", Icon: ClipboardList },
              ] as const
            ).map(({ value, label, hint, Icon }) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={hoursFrom === value}
                title={hint}
                disabled={value === "plan" && semesterPlan.isError}
                onClick={() => setLaidFrom(value)}
                className={`inline-flex h-7 items-center gap-1.5 rounded px-2.5 transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                  hoursFrom === value ? "bg-[#1f4e79] text-white" : "text-[#475467] hover:bg-[#f5f7fa]"
                }`}
              >
                <Icon size={14} aria-hidden="true" />
                {label}
              </button>
            ))}
          </div>
          <label className="relative block w-full sm:w-64">
            <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[#667085]" />
            <input aria-label="Search courses" type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search courses, teachers, CRNs" className="w-full rounded-md border border-[#cbd5e1] py-2 pl-9 pr-3 text-sm" />
          </label>
        </div>
      </div>

      {listed.length === 0 ? (
        <p className="mt-3 rounded-lg border border-dashed border-[#c8d0da] bg-white px-5 py-8 text-center text-sm text-[#667085]">
          {semester && !semesterCohorts.length
            ? `${semester.name} has no cohort yet. Create its cohorts on the Cohorts page, with its portal term${portalTerm ? ` (${portalTerm})` : ""}, then give them sets and courses on the Group schema.`
            : semester && chosen && !cards.some((card) => card.cohortId === chosen.id && inSemester(card))
              ? `${chosen.name} has no courses in ${semester.name} yet. Give it sets and courses on the Group schema.`
              : cards.length
                ? "No course matches the filters."
                : "No courses yet. Add one from the portal, or use the Group schema page to define a semester's sets and their courses."}
        </p>
      ) : (
        /*
          * Two panes, each scrolling inside itself, filling the room under the toolbar.
          *
          * The page used to scroll as one, which took the cohort, the warnings, the filter
          * and the search off the top of the screen the moment you looked down a long list
          * of courses — so choosing a different course meant scrolling back up to find the
          * list you were choosing from. Now nothing above them ever leaves.
          */
        <div className="mt-3 grid items-stretch gap-4 lg:min-h-0 lg:flex-1 lg:grid-cols-[16rem_1fr] lg:overflow-hidden lg:[grid-template-rows:minmax(0,1fr)]">
          <nav aria-label="Courses" className="relative rounded-lg border border-[#d9dee7] bg-white p-1.5 lg:min-h-0 lg:overflow-y-auto lg:overscroll-none">
            <p className="flex items-center gap-1 px-2.5 pb-1 pt-1 text-[11px] font-semibold uppercase tracking-wide text-[#8a94a4]">
              Courses
              <InfoTip label="How the course list works" title="The course list">
                <TipDo>Pick a course to see its sections on the right.</TipDo>
                <TipHeading>The dot beside each course</TipHeading>
                <TipPoint tone="good">Every section has a CRN and a teacher.</TipPoint>
                <TipPoint tone="caution">A section has its CRN, but nobody teaching it yet.</TipPoint>
                <TipPoint tone="serious">A section has no CRN yet.</TipPoint>
                <TipHeading>The number</TipHeading>
                <TipPoint>How many sections the course has, in every set.</TipPoint>
                <TipUsage
                  when={<><TipPill>MATH-009</TipPill> shows a red dot.</>}
                  todo={<>Open it and press the card marked <TipButton look="danger">no CRN</TipButton>; enter the CRN the portal gives.</>}
                  then={<>The dot turns amber until a teacher is chosen, then green.</>}
                />
              </InfoTip>
            </p>
            {everywhere
              ? cohortGroups.map((group) => (
                  <div key={group.id}>
                    <p className="px-2.5 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-wide text-[#8a94a4]">{group.name}</p>
                    {group.cards.map((card) => (
                      <CourseLine key={card.key} card={card} chosen={card.key === chosenCard?.key} onChoose={() => setCardKey(card.key)} />
                    ))}
                  </div>
                ))
              : byCohort.map((card) => (
                  <CourseLine key={card.key} card={card} chosen={card.key === chosenCard?.key} onChoose={() => setCardKey(card.key)} />
                ))}
            {byCohort.length === 0 && acrossCohorts.length === 0 ? (
              <p className="px-2.5 py-3 text-xs text-[#98a2b3]">No courses yet.</p>
            ) : null}
            {acrossCohorts.length ? (
              <>
                <p className="flex items-center gap-1 px-2.5 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-wide text-[#8a94a4]">
                  All cohorts
                  <InfoTip label="What the All cohorts courses are" title="All cohorts">
                    <TipDo>Pick one to open it on <b>All cohorts</b>, where its CRNs are filled in.</TipDo>
                    <TipPoint>Their sections are shared: one CRN serves the students of every cohort.</TipPoint>
                    <TipPoint>They belong to no cohort, so they are set up in one place.</TipPoint>
                    <TipUsage
                      when={<>The French <TipPill>A0-F1</TipPill> class needs its CRN.</>}
                      todo={<>Pick <TipPill>SCEN-101</TipPill> here, or <b>All cohorts</b> in the Cohort menu, and press A0-F1.</>}
                      then={<>Every cohort&apos;s students in A0-F1 share that one CRN.</>}
                    />
                  </InfoTip>
                </p>
                {acrossCohorts.map((card) => (
                  <CourseLine
                    key={card.key}
                    card={card}
                    chosen={false}
                    onChoose={() => {
                      setCohortId(ALL_COHORTS);
                      setCardKey(card.key);
                    }}
                  />
                ))}
              </>
            ) : null}
            {/*
              * Where a course comes from, at the foot of the list of them: a course arrives
              * in this list, so the way to bring one in belongs at the end of it. The files
              * do not — they are the cohort's, and they sit with the cohort picker.
              */}
            <div className="mt-2 flex items-center gap-1 border-t border-[#eef1f5] px-1 pt-2">
              <button
                type="button"
                onClick={() => setAdding(true)}
                className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2.5 py-2 text-left text-sm font-semibold text-[#1f4e79] hover:bg-[#f2f7fb]"
              >
                <Plus size={15} aria-hidden="true" /> Add from portal
              </button>
              <InfoTip label="What add from portal does" title="Add from portal">
                <TipDo>Bring in a course the portal has and this list doesn&apos;t.</TipDo>
                <TipPoint>Choose the cohort, the semester, and the course as the portal names it.</TipPoint>
                <TipPoint>Its CRNs come in with the portal&apos;s teacher already on them.</TipPoint>
                <TipPoint>Give each CRN its set and its group.</TipPoint>
                <TipUsage
                  when={<>The registrar created the <TipPill>SCEN-102</TipPill> Readiness CRNs, and FYS&apos;s list doesn&apos;t show the course yet.</>}
                  todo={<>Press <TipButton look="link" icon={Plus}>Add from portal</TipButton>: FYS, Semester 1, SCEN-102. Give each CRN its <TipPill>RDNS</TipPill> group.</>}
                  then={<>SCEN-102 joins the list with its CRNs and teachers filled in.</>}
                />
              </InfoTip>
            </div>
          </nav>

          {chosenCard ? (
            <CourseDetail
              key={chosenCard.key}
              card={chosenCard}
              cohort={cohorts.find((cohort) => cohort.id === chosenCard.cohortId) ?? null}
              teachers={teachers.data ?? []}
              portal={portalOf(chosenCard.termId)}
              teacherDrift={teacherDrift}
              unassigned={unassignedOf(chosenCard)}
              clashes={clashes}
              onPlaceStudents={onPlaceStudents}
              coursePlan={(chosenPlans.data?.courses ?? []).find((plan) => plan.courseCode.toUpperCase() === chosenCard.code.toUpperCase()) ?? null}
              coursePlanTerm={portalTerm}
              coursePlanWeeks={chosenPlans.data?.weeks ?? []}
              placedFrom={placedFrom}
              semesterPlan={semesterPlan.data?.semesterId === chosenCard.termId ? semesterPlan.data : null}
              schemaNames={schemaNames}
              onChanged={refresh}
              onFilled={(reportOfFill) => {
                setFilled(reportOfFill);
                refresh();
              }}
            />
          ) : null}
        </div>
      )}

      {adding ? <AddFromPortal open cohorts={cohorts} terms={terms.data ?? []} activeCourses={activeCourses.data ?? []} cohortShown={chosen?.id} semesterShown={semester?.id} onClose={() => setAdding(false)} onAdded={() => { setAdding(false); refresh(); }} /> : null}
      <WorkbookTools open={tools} cohorts={cohorts} terms={terms.data ?? []} cards={cards} teacherName={nameOf} cohortShown={chosen?.id} semesterShown={semester?.id} onClose={() => setTools(false)} />
    </section>
  );
}
