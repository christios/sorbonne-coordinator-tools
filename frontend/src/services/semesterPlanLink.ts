import { writePageState } from "@/components/usePageState";
import type { FilterModel } from "@/services/tableFilter";

/** What the Semester plan keeps between visits: its filters, its search and the week on screen. */
export const PLAN_FILTERS = "semester-plan:filters";
export const PLAN_SEARCH = "semester-plan:search";
export const PLAN_WEEK = "semester-plan:week";

/**
 * The Semester plan opened on one class (user, 17 Dec 2026: "when clicking on the pill and it
 * takes you to semester plan, let me land on semester plan with the correct filter(s)"): its
 * course and its group in the filters, no search, and the first week it is placed in. Written
 * before the page opens, which reads them as it starts.
 */
export function openPlanOn(target: { courseCode: string; group: string; firstOn?: string }): void {
  const filters: FilterModel[] = [
    { columnId: "code", type: "option", operator: "is", values: [target.courseCode] },
    ...(target.group ? [{ columnId: "group", type: "option" as const, operator: "is", values: [target.group] }] : []),
  ];
  writePageState(PLAN_FILTERS, filters);
  writePageState(PLAN_SEARCH, "");
  if (target.firstOn) writePageState(PLAN_WEEK, target.firstOn);
}
