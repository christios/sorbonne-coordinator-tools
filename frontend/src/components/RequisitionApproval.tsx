/**
 * The Head of Department's approval of a part-time teacher's requisition (user, 16 Dec 2026).
 *
 * A tag, never a gate: a requisition downloads whatever it says. It reads "Not approved",
 * "HoD approved 14 Dec", or "Changed after approval" once a change to the courses, the hours
 * or the contract dates took an approval away. The approval's day is printed in the form's
 * Head of Department Date box.
 *
 * Only the Head of Department sees Approve and Undo: an account given the role in Students
 * and Timetables, or the person named Head of Department in Settings. The server checks the
 * same; this only decides what to show.
 */

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { BadgeCheck, Check, CircleDashed, TriangleAlert, Undo2 } from "lucide-react";

import { useCanApproveRequisitions } from "@/components/useCanApproveRequisitions";
import { approvalDay, approvalState } from "@/services/requisitionApproval";
import { setRequisitionApproval, type TeacherRequisition, type TeacherRequisitionSummary } from "@/services/teachers";

type Approval = Pick<TeacherRequisitionSummary, "id" | "approvedAt" | "approvedBy" | "approvalLapsedAt">;

const TAG = "inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-semibold";
const SMALL_BUTTON =
  "inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-[#b7bec8] bg-white px-2 py-0.5 text-xs font-semibold text-[#1f4e79] hover:bg-[#f2f7fb] disabled:opacity-50";

export function ApprovalTag({ requisition }: { requisition: Pick<Approval, "approvedAt" | "approvedBy" | "approvalLapsedAt"> }) {
  const state = approvalState(requisition);
  if (state === "approved") {
    return (
      <span className={`${TAG} border-[#b7dfc4] bg-[#edf8f1] text-[#1f6b3a]`} title={requisition.approvedBy ? `Approved by ${requisition.approvedBy}` : undefined}>
        <BadgeCheck size={12} aria-hidden="true" />
        HoD approved {approvalDay(requisition.approvedAt)}
      </span>
    );
  }
  if (state === "lapsed") {
    return (
      <span className={`${TAG} border-[#f1d9a6] bg-[#fdf6e7] text-[#8a6116]`} title={`Changed ${approvalDay(requisition.approvalLapsedAt)}, after it was approved`}>
        <TriangleAlert size={12} aria-hidden="true" />
        Changed after approval
      </span>
    );
  }
  return (
    <span className={`${TAG} border-[#d0d5dd] bg-[#f8fafc] text-[#475467]`}>
      <CircleDashed size={12} aria-hidden="true" />
      Not approved
    </span>
  );
}

/**
 * The tag, and for the Head of Department the button that changes it. `onChanged` hears the
 * requisition as saved, for a screen holding its own copy.
 */
export function RequisitionApproval({
  requisition,
  onChanged,
}: {
  requisition: Approval;
  onChanged?: (saved: TeacherRequisition) => void;
}) {
  const client = useQueryClient();
  const canApprove = useCanApproveRequisitions();
  const approved = approvalState(requisition) === "approved";
  const change = useMutation({
    mutationFn: (approve: boolean) => setRequisitionApproval(requisition.id, approve),
    onSuccess: (saved) => {
      client.setQueryData<TeacherRequisition | undefined>(["teacher-requisition", saved.id], (held) =>
        held ? { ...held, approvedAt: saved.approvedAt, approvedBy: saved.approvedBy, approvalLapsedAt: saved.approvalLapsedAt } : held,
      );
      void client.invalidateQueries({ queryKey: ["every-requisition"] });
      void client.invalidateQueries({ queryKey: ["teacher-requisitions", saved.teacherId] });
      onChanged?.(saved);
    },
  });
  return (
    <span className="relative z-10 inline-flex flex-wrap items-center gap-1.5">
      <ApprovalTag requisition={requisition} />
      {canApprove ? (
        <button
          type="button"
          disabled={change.isPending}
          onClick={(event) => {
            event.stopPropagation();
            change.mutate(!approved);
          }}
          className={SMALL_BUTTON}
        >
          {approved ? <Undo2 size={12} aria-hidden="true" /> : <Check size={12} aria-hidden="true" />}
          {approved ? "Undo approval" : "Approve"}
        </button>
      ) : null}
      {change.error ? (
        <span role="alert" className="text-xs text-[#8f1f25]">
          {(change.error as Error).message}
        </span>
      ) : null}
    </span>
  );
}
