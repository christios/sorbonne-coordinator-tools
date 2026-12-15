import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, Download, FileSpreadsheet, FileText, Loader2 } from "lucide-react";
import { Popover } from "radix-ui";
import { useEffect, useState } from "react";

import { CohortMenu } from "@/components/CohortMenu";
import { InfoTip } from "@/components/InfoTip";
import { Modal } from "@/components/Modal";
import { SelectMenu } from "@/components/SelectMenu";
import { downloadAdmissionsList } from "@/services/admissionsExport";
import { downloadHandout, handoutName } from "@/services/studentHandout";
import { fetchCoursePlans, type CoursePlanSemester } from "@/services/coursePlans";
import { fetchActiveCourses, fetchActiveTeachers, fetchTermLinks } from "@/services/portalLists";
import { fieldHeld, namesHeld } from "@/services/rosterStore";
import { type CatalogueScope, type Cohort, fetchAssignmentMajors, fetchAssignments, fetchCatalogue, fetchEveryExemption, fetchMemberIds } from "@/services/studentDatabase";
import type { TimetableTerm } from "@/services/timetables";
import type { Card } from "@/services/courseCards";
import { fetchPlan, type Plan } from "@/services/semesterPlans";
import { fetchWishSemester, type WishSemester } from "@/services/teacherWishes";
import { briefOf, downloadBriefPdf, type WeeksFrom } from "@/services/timetableBrief";
import { downloadBriefWorkbook } from "@/services/timetableBriefWorkbook";
import { courseWordsOf, teacherWords, weekRows } from "@/services/timetableConstraints";
import { constraintTeachers, downloadTimetableWorkbook, requestSheets, sheetTitle, semesterLabel, shortSemester, type Told } from "@/services/timetableExport";
import { downloadWorkbook, labelIn, prefixOf, readingsFor, shortYear } from "@/services/workbookExport";
import { useSemesterShown } from "@/services/semesterYears";

/**
 * The files: the group workbook out, and the admissions list out.
 *
 * Both are one cohort's, for one semester, so the two are chosen here. Names come from
 * this browser, which is why the files are built here.
 *
 * Upload is off for now. It matched a workbook's blocks to the semester's by their code,
 * and created what it could not match — so a set renamed since the file was written came
 * back as a second set with the students re-placed into it, silently. Reading it back in
 * waits until it matches on something a rename cannot break. The route, the diff and the
 * review screen are untouched; only the way in is gone.
 */
/**
 * Where this cohort's own students are placed — and nobody else's.
 *
 * An assignment used to be filed under the cohort that owned the SET, so the languages filed
 * every language student in the department under Foundation Year, and all three exports
 * handed out a workbook, an admissions list and a student handout naming seventy-eight
 * people where Foundation Year had one to name. Placements are filed under the student's
 * own cohort now; the files still ask the records who is in the cohort.
 *
 * The records say who is in a cohort. The placements say where they sit.
 */
async function placementsOfMembers(
  cohortId: string,
  termId: string,
  scopes: CatalogueScope[],
): Promise<Record<string, Record<string, string>>> {
  /*
   * And of the semester chosen: its members, in its sets. A cohort is a year's, so its
   * placements and its members are both semesters'; a Semester 2 file listed the students
   * placed only in Semester 1, with nothing beside their names.
   */
  const [placements, members] = await Promise.all([fetchAssignments(cohortId), fetchMemberIds(cohortId, termId)]);
  const sets = new Set(scopes.map((scope) => scope.id));
  return Object.fromEntries(
    Object.entries(placements)
      .filter(([studentId]) => members.has(studentId))
      .map(([studentId, byScope]) => [studentId, Object.fromEntries(Object.entries(byScope).filter(([scopeId]) => sets.has(scopeId)))] as const)
      .filter(([, byScope]) => Object.keys(byScope).length > 0),
  );
}

/**
 * The courses each student is exempt from, by our own course id — for these blocks only.
 *
 * Every exemption, then kept to the courses in the file, rather than asking by cohort: an
 * exemption is filed wherever its course's set lives, and a file that asked the wrong
 * cohort would hand an exempt student their class number all the same. All three files
 * used to, for every exemption there was — the group still teaches the course, so its CRN
 * was found and written against somebody who does not take it.
 */
async function exemptionsIn(scopes: CatalogueScope[]): Promise<Record<string, string[]>> {
  const courses = new Set(scopes.flatMap((scope) => scope.courses.map((course) => course.id)));
  const held: Record<string, string[]> = {};
  for (const entry of await fetchEveryExemption()) {
    if (courses.has(entry.courseId)) (held[entry.studentId] ??= []).push(entry.courseId);
  }
  return held;
}

export function WorkbookTools({
  open,
  cohorts,
  terms,
  cards = [],
  teacherName = () => "",
  cohortShown = "",
  semesterShown = "",
  onClose,
}: {
  open: boolean;
  cohorts: Cohort[];
  terms: TimetableTerm[];
  /** Every cohort's course cards, which the timetable is built from. */
  cards?: Card[];
  /** An Active teacher's name, by id. */
  teacherName?: (teacherId: string) => string;
  /** The cohort and semester the page has on screen, which the files are made for unless changed here. */
  cohortShown?: string;
  semesterShown?: string;
  onClose: () => void;
}) {
  // The page's cohort and semester: it opened on the first cohort and Semester 1.
  const [cohortId, setCohortId] = useState(cohortShown || (cohorts[0]?.id ?? ""));
  const [termId, setTermId] = useState(semesterShown || (terms[0]?.id ?? ""));
  const shownOf = useSemesterShown();
  useEffect(() => {
    if (!cohortId && (cohortShown || cohorts[0])) setCohortId(cohortShown || cohorts[0].id);
    if (!termId && (semesterShown || terms[0])) setTermId(semesterShown || terms[0].id);
  }, [cohorts, terms, cohortId, termId, cohortShown, semesterShown]);
  // Every time it opens: the dialog stays mounted while the page moves to another semester.
  useEffect(() => {
    if (!open) return;
    if (cohortShown) setCohortId(cohortShown);
    if (semesterShown) setTermId(semesterShown);
  }, [open, cohortShown, semesterShown]);
  // Each file says its semester in its name: "L1-S2-groups.xlsx".
  const semesterTag = shortSemester(terms.find((candidate) => candidate.id === termId)?.name ?? "");
  const fileOf = (name: string, what: string) =>
    `${[name.replace(/[^A-Za-z0-9]+/g, "-"), semesterTag].filter(Boolean).join("-")}-${what}.xlsx`;
  const cohort = cohorts.find((candidate) => candidate.id === cohortId) ?? null;
  const catalogue = useQuery({ queryKey: ["catalogue", cohortId, termId, "own-only"], queryFn: () => fetchCatalogue(cohortId, termId, true), enabled: open && Boolean(cohortId && termId) });
  // The UE codes: the workbook keys its columns on the Sorbonne unit, and only the
  // department's course list knows which unit a registrar's course code stands for.
  const active = useQuery({ queryKey: ["active-courses"], queryFn: () => fetchActiveCourses(), enabled: open });
  const ueOf = (courseCode: string) =>
    (active.data ?? []).find((course) => course.courseCode.toUpperCase() === courseCode.toUpperCase())?.ue ?? "";
  // Who is teaching: the Active teacher chosen for the section, else the name its row carried.
  const teachers = useQuery({ queryKey: ["active-teachers"], queryFn: () => fetchActiveTeachers(), enabled: open });
  const teacherOf = (section: { teacher: string; teacherId?: string }) =>
    (section.teacherId ? (teachers.data ?? []).find((teacher) => teacher.id === section.teacherId)?.fullName : "") ||
    section.teacher;
  const scopes = catalogue.data?.scopes ?? [];
  /*
   * What a student is handed: their cohort's sets and All cohorts' — their language group.
   * The workbook stays the cohort's own sets, since reading it back leaves All cohorts'
   * alone; the list and the handout said nothing of the languages outside Foundation Year.
   */
  const everything = useQuery({
    queryKey: ["catalogue", cohortId, termId],
    queryFn: () => fetchCatalogue(cohortId, termId),
    enabled: open && Boolean(cohortId && termId),
  });
  const handedOut = everything.data?.scopes ?? scopes;
  const [exporting, setExporting] = useState<"" | "workbook" | "list" | "handout" | "timetable" | "brief">("");
  // The timetable is the one file here that can be every cohort's at once.
  const [everyCohort, setEveryCohort] = useState(false);
  const [heldNames, setHeldNames] = useState(0);
  useEffect(() => {
    if (!open) return;
    let live = true;
    void namesHeld().then((held) => live && setHeldNames(Object.keys(held).length));
    return () => {
      live = false;
    };
  }, [open]);

  const exportWorkbook = async () => {
    if (!cohort) return;
    setExporting("workbook");
    try {
      const held = await namesHeld();
      const programs = await fieldHeld("MAJOR_CODE_DESC");
      const placements = await placementsOfMembers(cohort.id, termId, scopes);
      // Which half each placement took, where a group is written as its halves.
      const majors = await fetchAssignmentMajors(cohort.id);
      const exempt = await exemptionsIn(scopes);
      const byScope = new Map(scopes.map((scope) => [scope.id, scope]));
      const students = Object.entries(placements)
        .map(([studentId, byScopeId]) => ({
          studentId,
          name: held[studentId] ?? "",
          program: programs[studentId] ?? "",
          exempt: exempt[studentId] ?? [],
          groups: Object.fromEntries(
            Object.entries(byScopeId).flatMap(([scopeId, groupId]) => {
              const scope = byScope.get(scopeId);
              const group = scope?.groups.find((candidate) => candidate.id === groupId);
              return scope && group ? [[scope.code, labelIn(group, scope, majors[studentId]?.[scopeId] ?? "")] as const] : [];
            }),
          ),
        }))
        .sort((left, right) => left.studentId.localeCompare(right.studentId));
      await downloadWorkbook(
        {
          cohortName: cohort.name,
          prefix: prefixOf(cohort.name),
          blocks: scopes.map((scope) => ({
            code: scope.code,
            name: scope.name,
            tab: scope.tab ?? "",
            groupColumn: scope.groupColumn ?? "",
            columnIndex: scope.columnIndex ?? 0,
            courses: scope.courses,
            groups: scope.groups.map((group) => ({ ...group, readings: readingsFor(group, scope) })),
          })),
          students,
          ueOf,
          teacherOf,
        },
        fileOf(cohort.name, "groups"),
      );
    } finally {
      setExporting("");
    }
  };

  const exportAdmissions = async () => {
    if (!cohort) return;
    setExporting("list");
    try {
      const held = await namesHeld();
      const placements = await placementsOfMembers(cohort.id, termId, handedOut);
      // Which major each placement took, so a student reads their major's own cells.
      const majors = await fetchAssignmentMajors(cohort.id);
      const exempt = await exemptionsIn(handedOut);
      await downloadAdmissionsList(
        {
          prefix: prefixOf(cohort.name),
          year: shortYear(cohort.term),
          scopes: handedOut,
          students: Object.entries(placements).map(([studentId, groups]) => ({
            studentId,
            name: held[studentId] ?? "",
            groups,
            majors: majors[studentId] ?? {},
            exempt: exempt[studentId] ?? [],
          })),
        },
        fileOf(cohort.name, "admissions"),
      );
    } finally {
      setExporting("");
    }
  };

  /*
   * The timetable: the workbook the timetabler gets — a sheet per cohort, the CRN table,
   * the teacher hours. It lived on every course card as "Timetable request", where it read
   * as that course's, and could only ever be the whole semester's. Here it is the chosen
   * cohort's, or every cohort's, for the chosen semester.
   */
  const termName = terms.find((candidate) => candidate.id === termId)?.name ?? "";
  const timetableCards = cards.filter(
    (card) => card.termId === termId && (everyCohort || card.cohortId === cohortId),
  );
  const client = useQueryClient();
  // What the timetable was built without, said under its button: "" once it had everything.
  const [timetableNote, setTimetableNote] = useState("");
  /*
   * What the teachers answered and what the leads laid out for the semester (27 Nov 2026), read
   * when the file is made so it is the latest. Kept by the portal term the semester is linked
   * to, or a plan's own. Either may fail to come — no request opened yet — and the file is then
   * made without it, which the line under the button says.
   */
  const heardFor = async (): Promise<{ told: Told; wishes: WishSemester | null; plans: CoursePlanSemester | null; missing: string[] }> => {
    const links = await client.fetchQuery({ queryKey: ["term-links"], queryFn: fetchTermLinks }).catch(() => ({}) as Record<string, string>);
    const code = links[termId] ?? (termId.startsWith("plan:") ? termId.slice(5) : "");
    if (!code) return { told: {}, wishes: null, plans: null, missing: ["teachers' answers", "course leads' weeks"] };
    const [wishes, plans] = await Promise.all([
      client.fetchQuery({ queryKey: ["wishes", code], queryFn: () => fetchWishSemester(code), staleTime: 0 }).catch(() => null as WishSemester | null),
      client.fetchQuery({ queryKey: ["course-plans", code], queryFn: () => fetchCoursePlans(code), staleTime: 0 }).catch(() => null as CoursePlanSemester | null),
    ]);
    const byTeacher = new Map((wishes?.teachers ?? []).map((teacher) => [teacher.teacherId, teacher]));
    const byCourse = new Map((plans?.courses ?? []).map((plan) => [plan.courseCode.toUpperCase(), plan]));
    return {
      told: {
        teacher: (teacherId) => {
          const teacher = byTeacher.get(teacherId);
          return teacher ? teacherWords(teacher, wishes?.collection ?? null, wishes?.calendar) : null;
        },
        course: (courseCode, type, crn) => courseWordsOf(byCourse.get(courseCode.toUpperCase()), type, crn),
      },
      wishes,
      plans,
      missing: [wishes?.collection ? "" : "teachers' answers", plans ? "" : "course leads' weeks"].filter(Boolean),
    };
  };
  /** The Timetable workbook's sheets, with what was heard folded in, or as typed without it. */
  const sheetsOf = (told: Told = {}) =>
    requestSheets(
      timetableCards,
      termId,
      termName,
      // The Degree column: the cohort's majors as the portal codes them, else its name.
      (id) => {
        const held = cohorts.find((candidate) => candidate.id === id);
        return held?.majors.join(" / ") || held?.name || "";
      },
      teacherName,
      // The sheet's own name, which each cohort answers for itself.
      (id) => cohorts.find((candidate) => candidate.id === id) ?? { name: "" },
      told,
    );
  const exportTimetable = async () => {
    setExporting("timetable");
    setTimetableNote("");
    try {
      const { told, plans, missing } = await heardFor();
      const sheets = sheetsOf(told);
      // One workbook a year, as the department's own file is named; a cohort's says whose.
      const year = shortYear((everyCohort ? cohorts.find((candidate) => candidate.term) : cohort)?.term ?? "");
      const whose = everyCohort || !cohort ? "" : `-${cohort.name.replace(/[^A-Za-z0-9]+/g, "-")}`;
      const tag = semesterTag ? `-${semesterTag}` : "";
      await downloadTimetableWorkbook(sheets, `Time-Tables-${year || "request"}${tag}${whose}.xlsx`, year, {
        teachers: missing.includes("teachers' answers") ? [] : constraintTeachers(sheets, told),
        weeks: weekRows(plans?.weeks ?? []),
        semester: termName,
      });
      setTimetableNote(missing.length ? `Made without the ${missing.join(" or the ")}: none could be read for this semester.` : "");
    } finally {
      setExporting("");
    }
  };

  /*
   * The timetabling brief (27 Nov 2026): the same classes as the timetable, as a PDF the
   * timetabling team reads — by course, then each teacher's constraints on a week. The team
   * agreed to it in place of reading the workbook. Since 2 Dec 2026 also as an Excel file of
   * the same brief, to filter and sort: the button asks which.
   */
  const [briefOpen, setBriefOpen] = useState(false);
  // Where the courses' weeks come from (15 Dec 2026): the leads' course plans, or the Semester plan.
  const [weeksFrom, setWeeksFrom] = useState<WeeksFrom>("leads");
  const exportBrief = async (as: "pdf" | "xlsx") => {
    setBriefOpen(false);
    setExporting("brief");
    setTimetableNote("");
    try {
      const { wishes, plans, missing } = await heardFor();
      // The Semester plan's settings: its weeks, breaks, holidays and periods, at the front.
      const links = await client.fetchQuery({ queryKey: ["term-links"], queryFn: fetchTermLinks }).catch(() => ({}) as Record<string, string>);
      const code = links[termId] ?? (termId.startsWith("plan:") ? termId.slice(5) : "");
      const plan = code
        ? await client.fetchQuery({ queryKey: ["plan", code], queryFn: () => fetchPlan(code), staleTime: 0 }).catch(() => null as Plan | null)
        : null;
      const brief = briefOf({
        sheets: sheetsOf(),
        semester: termName,
        scope: everyCohort || !cohort ? "All cohorts" : cohort.name,
        wishes,
        plans,
        plan,
        weeksFrom,
      });
      const whose = everyCohort || !cohort ? "All-cohorts" : cohort.name.replace(/[^A-Za-z0-9]+/g, "-");
      const name = `Timetabling-brief-${[semesterTag, whose, brief.weeksFrom === "plan" ? "Semester-plan" : ""].filter(Boolean).join("-")}`;
      if (as === "xlsx") await downloadBriefWorkbook(brief, `${name}.xlsx`);
      else await downloadBriefPdf(brief, `${name}.pdf`);
      setTimetableNote(missing.length ? `Made without the ${missing.join(" or the ")}: none could be read for this semester.` : "");
    } finally {
      setExporting("");
    }
  };

  /**
   * The file the students get, which is the only one of the three they will ever see.
   *
   * Their own names and programmes come from this browser's roster, as everything with a
   * name in it does; the groups and the CRNs come from the catalogue on screen.
   */
  const exportHandout = async () => {
    if (!cohort) return;
    setExporting("handout");
    try {
      const held = await namesHeld();
      const programs = await fieldHeld("MAJOR_CODE_DESC");
      const family = await fieldHeld("LAST_NAME");
      const first = await fieldHeld("FIRST_NAME");
      const placements = await placementsOfMembers(cohort.id, termId, handedOut);
      // Which half each placement took, so each student reads their own major's lectures.
      const majors = await fetchAssignmentMajors(cohort.id);
      const exempt = await exemptionsIn(handedOut);
      const labelOf = new Map(handedOut.flatMap((scope) => scope.groups.map((group) => [group.id, group.label] as const)));
      const students = Object.entries(placements).map(([studentId, byScopeId]) => ({
        majors: majors[studentId] ?? {},
        exempt: exempt[studentId] ?? [],
        studentId,
        // The registrar's own split where this browser has it, and the whole name where
        // it does not — the sheet promises the list is alphabetical by family name, so
        // something has to stand in that column.
        family: family[studentId] || held[studentId] || studentId,
        first: first[studentId] || "",
        programme: programs[studentId] ?? "",
        groups: Object.fromEntries(
          Object.entries(byScopeId).flatMap(([scopeId, groupId]) => {
            const label = labelOf.get(groupId);
            return label ? [[scopeId, label] as const] : [];
          }),
        ),
      }));
      const semester = semesterLabel(terms.find((term) => term.id === termId)?.name ?? "");
      await downloadHandout(
        { cohortName: cohort.name, semester, year: cohort.term, scopes: handedOut, students, teacherOf },
        handoutName(cohort.workbookTab || prefixOf(cohort.name), cohort.term, sheetTitle(cohort, semester)),
      );
    } finally {
      setExporting("");
    }
  };

  const ready = Boolean(cohort && termId);
  const button = "inline-flex items-center gap-2 rounded-md border border-[#b7bec8] bg-white px-3 py-2 text-sm font-semibold text-[#344054] hover:bg-[#f8fafc] disabled:opacity-50";

  return (
    <Modal open={open} title="Workbook and lists" onClose={onClose}>
      <div className="mb-4 grid gap-3 sm:grid-cols-2">
        <CohortMenu cohorts={cohorts} semesterId={termId} value={cohortId} onChange={setCohortId} />
        <SelectMenu label="Semester" value={termId} onChange={setTermId} placeholder="Choose a semester" options={terms.map((term) => ({ value: term.id, ...shownOf(term) }))} />
      </div>
      <p className="mb-3 text-xs text-[#98a2b3]">
        {ready ? `${scopes.length} group set${scopes.length === 1 ? "" : "s"} in this semester.` : "Choose a semester first — a workbook fills one semester."}{" "}
        {heldNames ? `Student names come from this browser's last portal pull, ${heldNames} held.` : "This browser holds no student names, so name columns come out blank."}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={exportWorkbook} disabled={!ready || exporting !== "" || scopes.length === 0} className={button}>
          {exporting === "workbook" ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Download size={16} aria-hidden="true" />}
          {exporting === "workbook" ? "Building…" : "Export workbook"}
        </button>
        <button type="button" onClick={exportAdmissions} disabled={!ready || exporting !== "" || scopes.length === 0} className={button}>
          {exporting === "list" ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Download size={16} aria-hidden="true" />}
          {exporting === "list" ? "Building…" : "Admissions list"}
        </button>
        <button type="button" onClick={exportHandout} disabled={!ready || exporting !== "" || scopes.length === 0} className={button}>
          {exporting === "handout" ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Download size={16} aria-hidden="true" />}
          {exporting === "handout" ? "Building…" : "Student handout"}
        </button>
        {/*
          * What each file is, beside the buttons that make them. It was a paragraph at the
          * foot of the dialog, read once and scrolled past every time after.
          */}
        <InfoTip label="About these files">
          The student handout is the one file here that students read: a row each, alphabetical by family name, with
          their CRN and teacher under a colour per set. Reading a workbook back in is off for now; the schema is edited
          on the Group schema page.
        </InfoTip>
      </div>
      {/*
        * The timetable on a line of its own, because it is the one file that can be more
        * than the chosen cohort's: the choice beside it says whose it is.
        */}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button type="button" onClick={exportTimetable} disabled={!termId || exporting !== "" || timetableCards.length === 0} className={button}>
          {exporting === "timetable" ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Download size={16} aria-hidden="true" />}
          {exporting === "timetable" ? "Building…" : "Timetable"}
        </button>
        <Popover.Root open={briefOpen} onOpenChange={setBriefOpen}>
          <Popover.Trigger asChild>
            <button type="button" disabled={!termId || exporting !== "" || timetableCards.length === 0} className={button}>
              {exporting === "brief" ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <Download size={16} aria-hidden="true" />}
              {exporting === "brief" ? "Building…" : "Timetabling brief"}
              <ChevronDown size={14} aria-hidden="true" />
            </button>
          </Popover.Trigger>
          {/* Not portalled: it stays inside the dialog, whose outside click would close it. */}
          <Popover.Content
            align="start"
            sideOffset={4}
            aria-label="Timetabling brief as"
            className="z-[100] w-72 rounded-md border border-[#d9dee7] bg-white p-1 shadow-lg"
          >
            {/* Where each course's weeks come from: what the leads answered, or the calendar as placed. */}
            <div className="px-2 pb-2 pt-1.5">
              <span className="block text-xs font-semibold text-[#344054]">Course weeks from</span>
              <div role="radiogroup" aria-label="Course weeks from" className="mt-1 flex rounded-md bg-[#f2f4f7] p-0.5">
                {[
                  { value: "leads" as const, label: "Leads' course plans", title: "Each CM, TD or TP's weeks as its course lead laid them out" },
                  { value: "plan" as const, label: "Semester plan", title: "Each class's weeks as placed on the Semester plan's calendar" },
                ].map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    role="radio"
                    aria-checked={weeksFrom === option.value}
                    title={option.title}
                    onClick={() => setWeeksFrom(option.value)}
                    className={`flex-1 whitespace-nowrap rounded px-2 py-1 text-xs font-semibold ${
                      weeksFrom === option.value ? "bg-white text-[#1f4e79] shadow-sm" : "text-[#667085] hover:text-[#344054]"
                    }`}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
              <span className="mt-1 block text-[11px] text-[#98a2b3]">
                {weeksFrom === "plan" ? "A row per class, each week as placed on the calendar." : "A row per CM, TD or TP, as each lead laid them out."}
              </span>
            </div>
            <div className="border-t border-[#eef1f5] pt-1" />
            {[
              { as: "pdf" as const, Icon: FileText, label: "PDF", hint: "To read and print: by course, then teachers" },
              { as: "xlsx" as const, Icon: FileSpreadsheet, label: "Excel", hint: "To filter and sort: classes week by week, teachers' hours" },
            ].map(({ as, Icon, label, hint }) => (
              <button
                key={as}
                type="button"
                onClick={() => void exportBrief(as)}
                className="flex w-full items-start gap-2 rounded px-2 py-1.5 text-left hover:bg-[#f2f7fb]"
              >
                <Icon size={16} className="mt-0.5 shrink-0 text-[#1f4e79]" aria-hidden="true" />
                <span>
                  <span className="block text-sm font-semibold text-[#344054]">{label}</span>
                  <span className="block text-xs text-[#667085]">{hint}</span>
                </span>
              </button>
            ))}
          </Popover.Content>
        </Popover.Root>
        <div role="radiogroup" aria-label="Whose timetable" className="inline-flex rounded-md border border-[#b7bec8] bg-white p-0.5 text-xs font-semibold">
          {[
            { every: false, label: cohort?.name ?? "This cohort" },
            { every: true, label: "All cohorts" },
          ].map(({ every, label }) => (
            <button
              key={label}
              type="button"
              role="radio"
              aria-checked={everyCohort === every}
              onClick={() => setEveryCohort(every)}
              className={`rounded px-2.5 py-1.5 ${everyCohort === every ? "bg-[#1f4e79] text-white" : "text-[#667085] hover:bg-[#f5f7fa]"}`}
            >
              {label}
            </button>
          ))}
        </div>
        <InfoTip label="About the timetable files">
          The workbook the timetabler gets: a sheet per cohort, the CRN table and the teacher hours. Teachers come from
          Active teachers; a section with none chosen keeps the portal&apos;s name. Each class also carries its
          teacher&apos;s answer from Timetable preferences (hard and soft constraints, limits, needs and note, never
          their reasons) and its course lead&apos;s weeks and exams; the Teacher constraints sheet lists every
          teacher&apos;s answer, and Teaching weeks dates the week numbers. The timetabling brief is the same
          classes as a PDF to read: the semester at a glance (weeks, breaks, holidays, periods), each course
          with its classes and its lead&apos;s weeks, then each teacher&apos;s constraints drawn on a week. As
          Excel, the same brief as tables to filter: Weeks, Dates, Classes (each class&apos;s sessions week by week),
          Courses, Teachers, and Teacher week (every teacher&apos;s hard and soft hours on one grid).
        </InfoTip>
        <span className="text-xs text-[#98a2b3]">
          {termId
            ? `${timetableCards.length} course${timetableCards.length === 1 ? "" : "s"} across ${new Set(timetableCards.map((card) => card.cohortId)).size} cohort(s).`
            : ""}
        </span>
        {timetableNote && <span role="status" className="w-full text-xs text-[#b54708]">{timetableNote}</span>}
      </div>
    </Modal>
  );
}
