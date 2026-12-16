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
