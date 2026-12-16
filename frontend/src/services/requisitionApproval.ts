/** Where a requisition stands with the Head of Department (16 Dec 2026). See `RequisitionApproval`. */

import { semesterDaysOf, semestersOfRequisition } from "@/services/requisitionCheck";
import { totalTeachingHours } from "@/services/requisitions";
import type { PlanSummary } from "@/services/semesterPlans";
import type { TeacherRequisition, TeacherRequisitionSummary } from "@/services/teachers";

export type ApprovalState = "approved" | "lapsed" | "none";

export function approvalState(requisition: Pick<TeacherRequisitionSummary, "approvedAt" | "approvalLapsedAt">): ApprovalState {
  if (requisition.approvedAt) return "approved";
  return requisition.approvalLapsedAt ? "lapsed" : "none";
}

/** "14 Dec", in Abu Dhabi, for a stored moment; "" for none. */
export function approvalDay(stamp: string | undefined): string {
  if (!stamp) return "";
  const moment = new Date(stamp);
  if (Number.isNaN(moment.getTime())) return "";
  return moment.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Asia/Dubai" });
}

/**
 * The address detail that opens a semester's requisitions waiting for approval on Part-time
 * Teachers: "#/database/part-time-teachers/approve:plan:262720" — the link sent to the Head
 * of Department.
 */
export const APPROVE = "approve:";

export function approvalLink(semesterId: string, at: Pick<Location, "origin" | "pathname"> = window.location): string {
  return `${at.origin}${at.pathname}#/database/part-time-teachers/${APPROVE}${semesterId}`;
}

export type SemesterApproval = { requisition: TeacherRequisition; teacher: string; hours: number; waiting: boolean };

/**
 * A semester's saved requisitions, placed by their contract dates as everywhere else, waiting
 * ones first, then by teacher. Archived teachers' are left out: nobody approves for them.
 */
export function semesterApprovals(
  requisitions: TeacherRequisition[],
  teachers: { id: string; fullName: string; archivedAt: string | null }[],
  plans: Pick<PlanSummary, "semesterId" | "termCode" | "weekOne" | "weeks">[],
  semesterId: string,
): SemesterApproval[] {
  const days = semesterDaysOf(plans);
  const byId = new Map(teachers.map((teacher) => [teacher.id, teacher]));
  return requisitions
    .filter((requisition) => {
      const teacher = byId.get(requisition.teacherId);
      if (!teacher || teacher.archivedAt) return false;
      return semestersOfRequisition({ academicYear: requisition.academicYear, ...requisition.content }, days).includes(semesterId);
    })
    .map((requisition) => ({
      requisition,
      teacher: byId.get(requisition.teacherId)?.fullName ?? "",
      hours: totalTeachingHours(requisition.content.courses),
      waiting: approvalState(requisition) !== "approved",
    }))
    .sort((left, right) => Number(right.waiting) - Number(left.waiting) || left.teacher.localeCompare(right.teacher) || left.requisition.label.localeCompare(right.requisition.label));
}
