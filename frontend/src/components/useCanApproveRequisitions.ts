import { useQuery } from "@tanstack/react-query";

import { useStaffUser } from "@/components/useStaffUser";
import { fetchHeadOfDepartment } from "@/services/departmentRoles";

/**
 * Whether the person signed in may approve part-time requisitions: the Head of Department,
 * by the role in Students and Timetables or by being named in Settings. The server decides;
 * this only says whether to show Approve.
 */
export function useCanApproveRequisitions(): boolean {
  const me = useStaffUser();
  const head = useQuery({ queryKey: ["head-of-department"], queryFn: fetchHeadOfDepartment, retry: false, staleTime: 60_000 });
  if (!me) return false;
  if (me.apps?.database === "hod") return true;
  const named = (head.data?.email ?? "").trim().toLowerCase();
  return Boolean(named) && named === me.email.trim().toLowerCase();
}
