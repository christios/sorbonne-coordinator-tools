/**
 * The Semester plan's weeks and the timetabling brief in one PDF (user, 15 Dec 2026: "allow me to
 * download timetable brief along with semester plan in one document from semester plan, taking
 * filters into account").
 *
 * The weeks come first, as the plan's own Export draws them; the brief follows on A4 portrait
 * pages, the page numbers running through both. The brief holds the classes the plan's filters
 * keep — a teacher filtered to is the brief of their classes and their constraints only — and
 * is built from what Groups & CRNs, the leads and the teachers said, as its own button builds it.
 */
import type { QueryClient } from "@tanstack/react-query";

import { buildCards, parentsOf } from "@/services/courseCards";
import { fetchCoursePlans, type CoursePlanSemester } from "@/services/coursePlans";
import { fetchActiveCourses, fetchActiveCrns, fetchActiveTeachers, fetchTermLinks } from "@/services/portalLists";
import { drawSemester, semesterFilename, semesterFooters, type ExportZoom, type SemesterExportInput } from "@/services/semesterPdf";
import type { Plan } from "@/services/semesterPlans";
import { fetchCohortsWithAll, fetchCourseCards } from "@/services/studentDatabase";
import { fetchWishSemester, type WishSemester } from "@/services/teacherWishes";
import { briefFooters, briefOf, drawBrief, type Brief, type WeeksFrom } from "@/services/timetableBrief";
import { requestSheets, type RequestSheet } from "@/services/timetableExport";
import { fetchTimetableTerms } from "@/services/timetables";

/** A class of Groups & CRNs as the plan's filters ask of it: by its CRN, or its course while it has none. */
export type BriefKeep = (row: { crn: string; courseCode: string }) => boolean;

/** The sheets' rows the filters keep, and the sheets left with none dropped. */
export function keptSheets(sheets: RequestSheet[], keep: BriefKeep): RequestSheet[] {
  return sheets
    .map((sheet) => ({ ...sheet, rows: sheet.rows.filter((row) => keep({ crn: row.crn, courseCode: row.courseCode || `${row.subject}-${row.courseNumber}` })) }))
    .filter((sheet) => sheet.rows.length > 0);
}

/**
 * The brief of a semester's plan: every cohort's classes of the semester, as Groups & CRNs holds
 * them, narrowed to what `keep` keeps. Read fresh, as the brief's own button reads it.
 */
export async function planBrief(
  client: QueryClient,
  input: { plan: Plan; semester: string; scope: string; weeksFrom: WeeksFrom; keep: BriefKeep },
): Promise<Brief> {
  const { plan } = input;
  const code = plan.termCode;
  const semesterId = plan.semesterId || `plan:${code}`;
  const quiet = <T,>(promise: Promise<T>, none: T) => promise.catch(() => none);
  const [catalogues, terms, courses, registered, links, teachers, cohorts, wishes, plans] = await Promise.all([
    client.fetchQuery({ queryKey: ["course-cards"], queryFn: fetchCourseCards }),
    quiet(client.fetchQuery({ queryKey: ["timetable-terms"], queryFn: fetchTimetableTerms }), []),
    quiet(client.fetchQuery({ queryKey: ["active-courses"], queryFn: () => fetchActiveCourses() }), []),
    quiet(client.fetchQuery({ queryKey: ["active-crns"], queryFn: () => fetchActiveCrns() }), []),
    quiet(client.fetchQuery({ queryKey: ["term-links"], queryFn: fetchTermLinks }), {} as Record<string, string>),
    quiet(client.fetchQuery({ queryKey: ["active-teachers"], queryFn: () => fetchActiveTeachers() }), []),
    quiet(client.fetchQuery({ queryKey: ["cohorts-with-all"], queryFn: fetchCohortsWithAll }), []),
    quiet(client.fetchQuery({ queryKey: ["wishes", code], queryFn: () => fetchWishSemester(code), staleTime: 0 }), null as WishSemester | null),
    quiet(client.fetchQuery({ queryKey: ["course-plans", code], queryFn: () => fetchCoursePlans(code), staleTime: 0 }), null as CoursePlanSemester | null),
  ]);
  const termName = (termId: string) => terms.find((term) => term.id === termId)?.name ?? "";
  const cards = buildCards(catalogues, termName, courses, parentsOf(registered, links));
  const teacherName = (teacherId: string) => teachers.find((teacher) => teacher.id === teacherId)?.fullName ?? "";
  const sheets = requestSheets(
    cards,
    semesterId,
    input.semester,
    (id) => {
      const held = cohorts.find((candidate) => candidate.id === id);
      return held?.majors.join(" / ") || held?.name || "";
    },
    teacherName,
    (id) => cohorts.find((candidate) => candidate.id === id) ?? { name: "" },
  );
  return briefOf({
    sheets: keptSheets(sheets, input.keep),
    semester: input.semester,
    scope: input.scope,
    wishes,
    plans,
    plan,
    weeksFrom: input.weeksFrom,
  });
}

/** The plan's weeks, then the brief: one file, its pages numbered through both. */
export async function buildPlanWithBriefPdf(input: SemesterExportInput, zoom: ExportZoom, brief: Brief): Promise<ArrayBuffer> {
  const { jsPDF } = await import("jspdf");
  // Compressed: uncompressed, a semester's plan and brief came to 2.5 MB (15 Dec 2026).
  const doc = new jsPDF({ unit: "pt", format: zoom.paper ?? "a4", orientation: "landscape", compress: true });
  drawSemester(doc, input, zoom);
  const weeks = doc.getNumberOfPages();
  doc.addPage("a4", "portrait");
  drawBrief(doc, brief);
  const total = doc.getNumberOfPages();
  semesterFooters(doc, input, zoom, 1, weeks, total);
  briefFooters(doc, brief, weeks + 1, total, total);
  return doc.output("arraybuffer");
}

/** "Semester-2-2026-27-plan-timetable-and-brief.pdf". */
export function planWithBriefFilename(input: Pick<SemesterExportInput, "semester" | "layout" | "source">): string {
  return semesterFilename(input).replace(/\.pdf$/, "-and-brief.pdf");
}

export async function downloadPlanWithBriefPdf(input: SemesterExportInput, zoom: ExportZoom, brief: Brief): Promise<void> {
  const blob = new Blob([await buildPlanWithBriefPdf(input, zoom, brief)], { type: "application/pdf" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = planWithBriefFilename(input);
  link.click();
  URL.revokeObjectURL(url);
}
