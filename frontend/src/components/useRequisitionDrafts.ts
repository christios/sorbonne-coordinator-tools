/**
 * What a semester's requisitions are drafted from, and the drafts: Groups & CRNs' sections with
 * their chosen teachers, set against the requisitions already filed. Read the same way by Export
 * requisitions, which drafts them, and Approvals, which badges a requisition whose sections
 * changed in Groups & CRNs after it was filed (user, 16 Dec 2026), so the two never disagree.
 */

import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";

import { useCoursePrograms } from "@/components/useCoursePrograms";
import { loadSections, staffStatusOf } from "@/services/cohortLoads";
import { buildCards } from "@/services/courseCards";
import { programmeName } from "@/services/coursePrograms";
import { fetchActiveCourses, fetchActiveTeachers, fetchTermLinks } from "@/services/portalLists";
import { academicYearOfTerm, semesterDaysOf } from "@/services/requisitionCheck";
import { draftSemester, levelOfYear, programOfSection, semesterLabel, type DraftSection } from "@/services/requisitionDrafts";
import { fetchPlans } from "@/services/semesterPlans";
import { ALL_COHORTS, fetchCohorts, fetchCourseCards } from "@/services/studentDatabase";
import { listEveryRequisition, listTeachers } from "@/services/teachers";
import { fetchTimetableTerms } from "@/services/timetables";

/**
 * Everything the drafts read. `fresh` reads it all again as the caller opens, and says it is
 * still loading until that read is in: the app keeps what it read for up to 30 minutes, and a
 * colleague's change in Groups & CRNs a minute ago must not be drafted as it was before.
 */
export function useDraftSources({ fresh = false }: { fresh?: boolean } = {}) {
  const [openedAt] = useState(() => Date.now());
  const again = fresh ? ({ refetchOnMount: "always" } as const) : {};
  const catalogues = useQuery({ queryKey: ["course-cards"], queryFn: fetchCourseCards, ...again });
  const terms = useQuery({ queryKey: ["timetable-terms"], queryFn: fetchTimetableTerms, retry: false, ...again });
  const courses = useQuery({ queryKey: ["active-courses"], queryFn: () => fetchActiveCourses(), ...again });
  const actives = useQuery({ queryKey: ["active-teachers"], queryFn: () => fetchActiveTeachers(), ...again });
  const links = useQuery({ queryKey: ["term-links"], queryFn: fetchTermLinks, retry: false, ...again });
  const plans = useQuery({ queryKey: ["plans"], queryFn: fetchPlans, ...again });
  const cohorts = useQuery({ queryKey: ["cohorts"], queryFn: fetchCohorts, ...again });
  const teachers = useQuery({ queryKey: ["teachers"], queryFn: () => listTeachers(true), ...again });
  const every = useQuery({ queryKey: ["every-requisition"], queryFn: listEveryRequisition, ...again });
  const programs = useCoursePrograms();

  const reads = [catalogues, terms, courses, actives, links, plans, cohorts, teachers, every];
  // Still waiting on a read, or on the fresh one this opening asked for.
  const loading = reads.some((query) => query.isLoading || (fresh && query.isFetching && query.dataUpdatedAt < openedAt));
  const failed = [catalogues, actives, plans, teachers, every].find((query) => query.error)?.error as Error | undefined;

  // The semesters a requisition can be drafted for: those made on the Semesters page.
  const semesters = useMemo(() => [...(plans.data ?? [])].sort((left, right) => left.termCode.localeCompare(right.termCode)), [plans.data]);
  const cards = useMemo(() => {
    const termName = (id: string) => (terms.data ?? []).find((term) => term.id === id)?.name ?? "";
    return buildCards(catalogues.data ?? [], termName, courses.data ?? []);
  }, [catalogues.data, terms.data, courses.data]);

  return { actives, links, cohorts, teachers, every, programs, semesters, cards, loading, failed };
}

export type DraftSources = ReturnType<typeof useDraftSources>;

/** A semester's sections as a requisition lists them, and its drafts against what is filed. */
export function useSemesterDrafts(sources: DraftSources, semesterId: string) {
  const { actives, cohorts, teachers, every, programs, semesters, cards } = sources;
  const plan = semesters.find((entry) => entry.semesterId === semesterId) ?? null;

  const sections = useMemo<DraftSection[]>(() => {
    if (!plan) return [];
    const byId = new Map((cohorts.data ?? []).map((cohort) => [cohort.id, cohort]));
    return loadSections(cards, [plan.semesterId], actives.data ?? [], programs).map((line) => {
      // A cohort's own class is its year; a shared set's says its own, set in Group schema.
      const shared = line.cohortId === ALL_COHORTS;
      const level = levelOfYear(shared ? (line.groupLevel ?? "") : (byId.get(line.cohortId)?.yearLevel ?? ""));
      return {
        key: line.key,
        crn: line.crn,
        courseCode: line.courseCode,
        title: line.sectionName || line.courseName,
        level,
        group: line.groupLabel ?? "",
        shared,
        program: programOfSection(level, line.program ? programmeName(line.program, programs) : ""),
        kind: line.kind,
        hours: line.hours,
        teacherId: line.chosenTeacherId ?? "",
      };
    });
  }, [plan, cards, actives.data, programs, cohorts.data]);

  const drafts = useMemo(() => {
    if (!plan) return null;
    return draftSemester({
      sections,
      actives: (actives.data ?? []).map((active) => ({
        id: active.id,
        fullName: active.fullName,
        partTimeTeacherId: active.partTimeTeacherId,
        partTime: staffStatusOf(active) === "PT",
      })),
      teachers: teachers.data ?? [],
      filed: every.data?.items ?? [],
      semester: {
        id: plan.semesterId,
        label: semesterLabel(plan.name),
        academicYear: academicYearOfTerm(plan.termCode),
        requisitionFrom: plan.requisitionFrom ?? "",
        requisitionTo: plan.requisitionTo ?? "",
      },
      semesters: semesterDaysOf(semesters),
    });
  }, [plan, sections, actives.data, teachers.data, every.data, semesters]);

  return { plan, sections, drafts };
}
