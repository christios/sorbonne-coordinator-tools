/** Where a requisition stands with the Head of Department (16 Dec 2026). See `RequisitionApproval`. */

import type { TeacherRequisitionSummary } from "@/services/teachers";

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
