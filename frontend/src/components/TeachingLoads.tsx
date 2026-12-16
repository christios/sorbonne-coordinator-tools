import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useMemo, useState } from "react";

import { CohortLoads, type TeachingOwed } from "@/components/CohortLoads";
import { CourseRecord } from "@/components/CourseRecord";
import { CrnRecord } from "@/components/CrnRecord";
import { ScreenLoading } from "@/components/ScreenLoading";
import type { TeacherRef } from "@/components/TeacherRecord";
import { useCoursePrograms } from "@/components/useCoursePrograms";
import { useRemembered } from "@/components/useRemembered";
import { buildCards } from "@/services/courseCards";
import { fetchReductionYear } from "@/services/hourReductions";
import { fetchActiveCourses, fetchActiveCrns, fetchActiveTeachers, fetchTermLinks, type ActiveCrn } from "@/services/portalLists";
import { SCHEMA_TERM } from "@/services/remembered";
import { useSemesterShown } from "@/services/semesterYears";
import { fetchCourseCards } from "@/services/studentDatabase";
import { academicYearOfTerm } from "@/services/teacherHoursRows";
import { fetchTimetableTerms } from "@/services/timetables";

/**
 * Teaching loads: the department's teaching-load workbook, drawn from the plan.
 *
 * The workbook was kept by hand, a tab per cohort — every course and its sections, who
 * teaches each and for how many hours, and under it how the cohort's hours split between
 * full-timers, part-timers, visiting professors and PhD students or postdocs, which is
 * what the Head of Department and the budget ask about. Here it is cohort by cohort over
 * the academic year of the semester chosen in the header, with the department added up.
 *
 * A page of its own under Groups & CRNs rather than a view of Teacher hours: that page is
 * one semester, teacher by teacher, and this is a year, course by course.
 */
export function TeachingLoads({
  onOpenTeacher,
}: {
  onOpenTeacher?: (teacher: TeacherRef) => void;
}) {
  const catalogues = useQuery({ queryKey: ["course-cards"], queryFn: fetchCourseCards });
  const terms = useQuery({ queryKey: ["timetable-terms"], queryFn: fetchTimetableTerms, retry: false });
  const courses = useQuery({ queryKey: ["active-courses"], queryFn: () => fetchActiveCourses() });
  const teachers = useQuery({ queryKey: ["active-teachers"], queryFn: () => fetchActiveTeachers() });
  const links = useQuery({ queryKey: ["term-links"], queryFn: fetchTermLinks, retry: false });
  // The register, every semester's, so a section's CRN opens its record.
  const crns = useQuery({ queryKey: ["active-crns"], queryFn: () => fetchActiveCrns(), retry: false });
  const client = useQueryClient();
  // The course record opened from a course line, with the semester that line is in.
  const [showingCourse, setShowingCourse] = useState<{ code: string; termId: string } | null>(null);
  const [showingCrn, setShowingCrn] = useState<ActiveCrn | null>(null);
  // The department's programmes and which courses count as each (Settings → Programmes).
  const programs = useCoursePrograms();
  const shownOf = useSemesterShown();
  // The semester every page is on, chosen in the header.
  const [termId] = useRemembered(SCHEMA_TERM);

  const termName = (id: string) => (terms.data ?? []).find((term) => term.id === id)?.name ?? "";
  // A semester as the portal numbers it: linked, or a plan's own ("plan:262720"); "" when neither.
  const portalOf = (id: string) => links.data?.[id] ?? (id.startsWith("plan:") ? id.slice(5) : "");
  /*
   * A section is its semester and its CRN: the same number can come back another year, so
   * the register's row is the one in the section's semester — any, while that is unknown.
   */
  const inRegister = (crn: string, termId: string) => {
    const portal = portalOf(termId);
    return (crns.data ?? []).find((row) => row.crn === crn && (!portal || row.termCode === portal)) ?? null;
  };
  const cards = useMemo(
    () => buildCards(catalogues.data ?? [], termName, courses.data ?? []),
    [catalogues.data, terms.data, courses.data], // eslint-disable-line react-hooks/exhaustive-deps
  );
  // Every semester, in the portal's order, so the one chosen is shown even before it has sections.
  const termIds = useMemo(() => {
    const known = (terms.data ?? []).map((term) => term.id);
    const planned = [...new Set(cards.map((card) => card.termId).filter(Boolean))];
    return [...known, ...planned.filter((id) => !known.includes(id))];
  }, [cards, terms.data]);
  const chosenTerm = termIds.includes(termId) ? termId : (termIds[0] ?? "");
  const academicYear = academicYearOfTerm(links.data?.[chosenTerm] ?? "");
  /*
   * Each full-timer's teaching owed this year, after their hour reductions, read from the
   * semester's year — what Budget → Hour reductions shows. Nobody's while it loads.
   */
  const portalTerm = links.data?.[chosenTerm] ?? "";
  const reductions = useQuery({
    queryKey: ["hour-reductions", portalTerm],
    queryFn: () => fetchReductionYear(portalTerm),
    enabled: Boolean(portalTerm),
    retry: false,
  });
  const owed = useMemo<TeachingOwed>(
    () =>
      Object.fromEntries(
        (reductions.data?.teachers ?? [])
          .filter((teacher) => teacher.fullTime)
          .map((teacher) => [
            teacher.teacherId,
            { owed: teacher.owed, service: teacher.service, reductions: teacher.total, pending: teacher.pending ?? 0 },
          ]),
      ),
    [reductions.data],
  );
  // The semesters of the chosen one's year; the chosen one alone when it has no year.
  const yearTermIds = useMemo(
    () =>
      academicYear
        ? termIds.filter((id) => academicYearOfTerm(links.data?.[id] ?? "") === academicYear)
        : [chosenTerm].filter(Boolean),
    [academicYear, termIds, links.data, chosenTerm],
  );
  /*
   * Each semester as the page names it — "S1 · Semester 1" — in a function that stays the
   * same while the names do, so the page's search does not recount on every render.
   */
  const labelsKey = JSON.stringify(
    Object.fromEntries(
      termIds.map((id) => {
        const shown = shownOf({ id, name: termName(id) });
        return [id, shown.short ? `${shown.short} · ${shown.label}` : shown.label];
      }),
    ),
  );
  const labels = useMemo(() => JSON.parse(labelsKey) as Record<string, string>, [labelsKey]);
  const termLabel = useCallback((id: string) => labels[id] ?? "", [labels]);

  if (catalogues.isLoading || teachers.isLoading) return <ScreenLoading label="Adding up the year…" />;
  if (catalogues.error) return <p role="alert" className="text-sm text-[#a6292f]">{(catalogues.error as Error).message}</p>;

  return (
    <section>
      <div className="mb-4 flex flex-wrap items-center gap-4">
        {/* The semester is the header's, chosen there for every page. */}
        <p className="text-sm text-[#475467]">
          {academicYear ? `The academic year ${academicYear}, as planned` : `${termName(chosenTerm)}, as planned`}
        </p>
      </div>
      <CohortLoads
        cards={cards}
        termIds={yearTermIds}
        termLabel={termLabel}
        teachers={teachers.data ?? []}
        programs={programs}
        owed={owed}
        onOpenTeacher={onOpenTeacher}
        onOpenCourse={(code, termId) => setShowingCourse({ code, termId })}
        crnOpenable={(crn, termId) => Boolean(inRegister(crn, termId))}
        onOpenCrn={(crn, termId) => setShowingCrn(inRegister(crn, termId))}
      />

      {showingCourse ? (
        <CourseRecord
          open
          courseCode={showingCourse.code}
          planTerm={portalOf(showingCourse.termId) || undefined}
          planSemesterName={termName(showingCourse.termId) || undefined}
          onClose={() => setShowingCourse(null)}
        />
      ) : null}
      {showingCrn ? (
        <CrnRecord
          open
          row={showingCrn}
          siblings={(crns.data ?? []).filter((row) => row.courseCode === showingCrn.courseCode && row.termCode === showingCrn.termCode)}
          onClose={() => setShowingCrn(null)}
          onSaved={() => void client.invalidateQueries({ queryKey: ["active-crns"] })}
          onShowCourse={(code) => {
            const termId = Object.keys(links.data ?? {}).find((id) => links.data?.[id] === showingCrn.termCode) ?? "";
            setShowingCrn(null);
            setShowingCourse({ code, termId });
          }}
        />
      ) : null}
    </section>
  );
}
