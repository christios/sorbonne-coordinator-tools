/**
 * Part-time Teachers → Approvals: the Head of Department's approval of a semester's saved
 * requisitions, in a modal of its own, apart from Export requisitions (user, 16 Dec 2026).
 *
 * Everybody sees where each requisition stands. Only the Head of Department approves, one by
 * one or every waiting one at once; a coordinator copies the link that opens this modal on the
 * semester, to send to the Head of Department. An approval is saved as it is pressed, never
 * blocks a download, and goes when the requisition's courses, hours or dates change.
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BadgeCheck, ChevronDown, ChevronRight, Link2, Search, TriangleAlert } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { ClockHours } from "@/components/ClockHours";
import { Modal } from "@/components/Modal";
import { RequisitionApproval } from "@/components/RequisitionApproval";
import { RequisitionLinesTable } from "@/components/RequisitionLinesTable";
import { SelectMenu } from "@/components/SelectMenu";
import { useCanApproveRequisitions } from "@/components/useCanApproveRequisitions";
import { useDraftSources, useSemesterDrafts } from "@/components/useRequisitionDrafts";
import { useRemembered } from "@/components/useRemembered";
import { fetchTermLinks } from "@/services/portalLists";
import { SCHEMA_TERM } from "@/services/remembered";
import { approvalLink, semesterApprovals } from "@/services/requisitionApproval";
import { planningChanges } from "@/services/requisitionDrafts";
import { fetchPlans } from "@/services/semesterPlans";
import { listEveryRequisition, listTeachers, setRequisitionApproval } from "@/services/teachers";

type View = "waiting" | "all";

/** What the button and the modal both read: the semesters, the header's one, every requisition. */
function useApprovalSources(open: boolean) {
  const plans = useQuery({ queryKey: ["plans"], queryFn: fetchPlans });
  const links = useQuery({ queryKey: ["term-links"], queryFn: fetchTermLinks, retry: false });
  const teachers = useQuery({ queryKey: ["teachers"], queryFn: () => listTeachers(true) });
  // While the modal is open, approvals made elsewhere (the Head of Department's own screen) show up on their own.
  const every = useQuery({ queryKey: ["every-requisition"], queryFn: listEveryRequisition, refetchInterval: open ? 20_000 : false });
  const [headerTerm] = useRemembered(SCHEMA_TERM);
  const semesters = useMemo(() => [...(plans.data ?? [])].sort((left, right) => left.termCode.localeCompare(right.termCode)), [plans.data]);
  const fromHeader = useMemo(() => {
    const linked = links.data?.[headerTerm];
    return semesters.find((plan) => plan.semesterId === headerTerm || (linked && plan.termCode === linked))?.semesterId ?? "";
  }, [semesters, links.data, headerTerm]);
  return { plans, teachers, every, semesters, fallback: fromHeader || semesters[semesters.length - 1]?.semesterId || "" };
}

export function RequisitionApprovals({
  className,
  linkedSemester = "",
  onLinkClosed,
}: {
  className: string;
  /** A semester the Head of Department's link asked for: the modal opens on it. */
  linkedSemester?: string;
  onLinkClosed?: () => void;
}) {
  const [open, setOpen] = useState(Boolean(linkedSemester));
  useEffect(() => {
    if (linkedSemester) setOpen(true);
  }, [linkedSemester]);
  const sources = useApprovalSources(open);
  // The button counts what waits in the semester the header is on.
  const entries = semesterApprovals(sources.every.data?.items ?? [], sources.teachers.data ?? [], sources.semesters, sources.fallback);
  const waiting = entries.filter((entry) => entry.waiting).length;
  // And the requisitions whose sections changed in Groups & CRNs since they were filed (16 Dec 2026).
  const drafting = useDraftSources();
  const { drafts } = useSemesterDrafts(drafting, sources.fallback);
  const changedTeachers = useMemo(() => planningChanges(drafts), [drafts]);
  const changed = entries.filter((entry) => changedTeachers.has(entry.requisition.teacherId)).length;
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={className}>
        <BadgeCheck size={16} /> Approvals
        {waiting ? (
          <span className="rounded-full bg-[#fdf6e7] px-1.5 text-xs font-semibold text-[#8a6116]" title={`${waiting} waiting for approval`}>
            {waiting}
          </span>
        ) : null}
        {changed ? (
          <span
            data-changed=""
            className="rounded-full bg-[#fdf3f3] px-1.5 text-xs font-semibold text-[#a6292f]"
            title={`${changed} requisition${changed === 1 ? "" : "s"} no longer match${changed === 1 ? "es" : ""} Groups & CRNs`}
          >
            {changed} changed
          </span>
        ) : null}
      </button>
      {open ? (
        <ApprovalsDialog
          key={linkedSemester || "button"}
          initialSemester={linkedSemester || sources.fallback}
          sources={sources}
          onClose={() => {
            setOpen(false);
            // The link has been followed: the address goes back to the page itself.
            if (linkedSemester) onLinkClosed?.();
          }}
        />
      ) : null}
    </>
  );
}

const TAB_ON = "bg-[#1f4e79] text-white";
const TAB_OFF = "bg-white text-[#344054] hover:bg-[#f2f7fb]";

function ApprovalsDialog({
  initialSemester,
  sources,
  onClose,
}: {
  initialSemester: string;
  sources: ReturnType<typeof useApprovalSources>;
  onClose: () => void;
}) {
  const client = useQueryClient();
  const canApprove = useCanApproveRequisitions();
  const [chosen, setChosen] = useState(initialSemester);
  const semesterId = chosen || sources.fallback;
  const plan = sources.semesters.find((entry) => entry.semesterId === semesterId) ?? null;
  const [view, setView] = useState<View>("waiting");
  const [search, setSearch] = useState("");
  const [opened, setOpened] = useState<Set<string>>(new Set());
  // "copied" once the link is on the clipboard; "shown" where the browser refused it, so it can be copied by hand.
  const [shared, setShared] = useState<"" | "copied" | "shown">("");
  useEffect(() => setShared(""), [semesterId]);

  const entries = useMemo(
    () => semesterApprovals(sources.every.data?.items ?? [], sources.teachers.data ?? [], sources.semesters, semesterId),
    [sources.every.data, sources.teachers.data, sources.semesters, semesterId],
  );
  // What changed in Groups & CRNs since each teacher's requisitions were filed, read afresh as it opens.
  const drafting = useDraftSources({ fresh: true });
  const { drafts } = useSemesterDrafts(drafting, semesterId);
  const changedTeachers = useMemo(() => planningChanges(drafts), [drafts]);
  const waitingCount = entries.filter((entry) => entry.waiting).length;
  const needle = search.trim().toLowerCase();
  const shown = entries.filter((entry) => (view === "all" || entry.waiting) && (!needle || entry.teacher.toLowerCase().includes(needle)));
  const shownWaiting = shown.filter((entry) => entry.waiting);

  const approveAll = useMutation({
    mutationFn: async (ids: string[]) => {
      for (const id of ids) await setRequisitionApproval(id, true);
      return ids.length;
    },
    onSettled: () => {
      void client.invalidateQueries({ queryKey: ["every-requisition"] });
      void client.invalidateQueries({ queryKey: ["teacher-requisitions"] });
      void client.invalidateQueries({ queryKey: ["teacher-requisition"] });
    },
  });

  const loading = [sources.plans, sources.teachers, sources.every].some((query) => query.isLoading);
  const failed = [sources.plans, sources.teachers, sources.every].find((query) => query.error)?.error as Error | undefined;

  return (
    <Modal
      open
      size="wide"
      title="Approvals"
      onClose={onClose}
      header={
        <div className="flex flex-wrap items-end gap-3">
          <div className="w-64">
            <SelectMenu
              label="Semester"
              value={semesterId}
              onChange={(value) => setChosen(value)}
              searchable
              searchPlaceholder="Search semesters"
              options={sources.semesters.map((entry) => ({ value: entry.semesterId, label: entry.name || entry.termCode }))}
            />
          </div>
          <div role="tablist" aria-label="Which requisitions" className="mb-0.5 inline-flex overflow-hidden rounded-md border border-[#b7bec8] text-sm font-semibold">
            {(
              [
                ["waiting", `Waiting for approval (${waitingCount})`],
                ["all", `All (${entries.length})`],
              ] as const
            ).map(([value, label], index) => (
              <button
                key={value}
                type="button"
                role="tab"
                aria-selected={view === value}
                onClick={() => setView(value)}
                className={`px-3 py-1.5 ${index ? "border-l border-[#b7bec8]" : ""} ${view === value ? TAB_ON : TAB_OFF}`}
              >
                {label}
              </button>
            ))}
          </div>
          {/* The Head of Department is who the link is for; they are not offered it. */}
          {plan && !canApprove ? (
            <button
              type="button"
              onClick={() => {
                const writing = navigator.clipboard?.writeText(approvalLink(plan.semesterId));
                if (!writing) setShared("shown");
                else
                  writing.then(
                    () => setShared("copied"),
                    () => setShared("shown"),
                  );
              }}
              title="A link that opens this semester's approvals"
              className="mb-0.5 ml-auto inline-flex items-center gap-1.5 rounded-md border border-[#b7bec8] bg-white px-3 py-1.5 text-sm font-semibold text-[#1f4e79] hover:bg-[#f2f7fb]"
            >
              <Link2 size={15} aria-hidden="true" /> {shared === "copied" ? "Link copied" : "Copy link for the HoD"}
            </button>
          ) : null}
          {shared === "shown" && plan ? (
            <label className="flex w-full items-center gap-2 text-sm text-[#475467]">
              <span className="shrink-0">Copy this link for the HoD:</span>
              <input
                readOnly
                autoFocus
                aria-label="Link for the HoD"
                value={approvalLink(plan.semesterId)}
                onFocus={(event) => event.currentTarget.select()}
                className="h-8 min-w-0 flex-1 rounded-md border border-[#cbd5e1] bg-[#f8fafc] px-2 text-xs text-[#344054]"
              />
            </label>
          ) : null}
        </div>
      }
      footer={
        <div className="flex flex-wrap items-center justify-end gap-3">
          {approveAll.error ? (
            <span role="alert" className="mr-auto text-sm text-[#8f1f25]">
              {(approveAll.error as Error).message}
            </span>
          ) : approveAll.isSuccess ? (
            <span className="mr-auto text-sm text-[#2f6b3d]">
              Approved {approveAll.data} requisition{approveAll.data === 1 ? "" : "s"}.
            </span>
          ) : null}
          {canApprove ? (
            <button
              type="button"
              disabled={approveAll.isPending || !shownWaiting.length}
              onClick={() => approveAll.mutate(shownWaiting.map((entry) => entry.requisition.id))}
              className="inline-flex items-center gap-1.5 rounded-md bg-[#1f4e79] px-3 py-2 text-sm font-semibold text-white disabled:opacity-50"
            >
              <BadgeCheck size={15} aria-hidden="true" />
              {approveAll.isPending ? "Approving…" : `Approve all waiting${shownWaiting.length ? ` (${shownWaiting.length})` : ""}`}
            </button>
          ) : null}
        </div>
      }
    >
      {loading ? <p className="py-6 text-sm text-[#667085]">Reading the semester's requisitions…</p> : null}
      {failed ? (
        <p role="alert" className="rounded-md border border-[#efc9cb] bg-[#fff5f5] px-3 py-2 text-sm text-[#8f1f25]">
          {failed.message}
        </p>
      ) : null}
      {!loading && !failed ? (
        <div className="grid gap-3">
          <label className="relative block w-60 self-end justify-self-end">
            <Search size={15} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[#667085]" aria-hidden="true" />
            <input
              type="search"
              aria-label="Search teachers"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search teachers"
              className="h-9 w-full rounded-md border border-[#cbd5e1] bg-white pl-8 pr-3 text-sm"
            />
          </label>
          {!shown.length ? (
            <p className="py-4 text-sm text-[#667085]">
              {needle
                ? "No teacher by that name."
                : view === "waiting"
                  ? `Nothing is waiting for approval in ${plan?.name ?? "this semester"}.`
                  : `No requisition is saved in ${plan?.name ?? "this semester"} yet.`}
            </p>
          ) : (
            <ul className="grid">
              {shown.map(({ requisition, teacher, hours }) => {
                const isOpen = opened.has(requisition.id);
                const Chevron = isOpen ? ChevronDown : ChevronRight;
                const lines = requisition.content.courses;
                return (
                  <li key={requisition.id} className="grid gap-1.5 border-b border-[#eef1f5] py-2.5 last:border-b-0">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                      <button
                        type="button"
                        aria-expanded={isOpen}
                        aria-label={isOpen ? "Hide the course lines" : "Show the course lines"}
                        onClick={() =>
                          setOpened((held) => {
                            const next = new Set(held);
                            if (next.has(requisition.id)) next.delete(requisition.id);
                            else next.add(requisition.id);
                            return next;
                          })
                        }
                        className="rounded p-0.5 text-[#667085] hover:bg-[#eef2f7]"
                      >
                        <Chevron size={15} aria-hidden="true" />
                      </button>
                      <span className="text-sm font-semibold text-[#171717]">{teacher}</span>
                      <span className="text-sm text-[#475467]">{requisition.label}</span>
                      <RequisitionApproval requisition={requisition} />
                      {changedTeachers.has(requisition.teacherId) ? (
                        <span data-changed="" className="inline-flex items-center gap-1 rounded-md border border-[#efc9cb] bg-[#fdf3f3] px-2 py-0.5 text-xs font-semibold text-[#a6292f]">
                          <TriangleAlert size={12} aria-hidden="true" /> Groups &amp; CRNs changed
                        </span>
                      ) : null}
                      <span className="ml-auto flex items-center gap-2 text-sm">
                        <ClockHours hours={hours} className="font-semibold text-[#1f4e79]" />
                        <span className="text-xs text-[#667085]">
                          {lines.length} line{lines.length === 1 ? "" : "s"}
                        </span>
                      </span>
                    </div>
                    {changedTeachers.has(requisition.teacherId) ? (
                      <p className="ml-8 text-xs text-[#a6292f]">
                        Since it was filed: {(changedTeachers.get(requisition.teacherId) ?? []).join("; ")}. Update it from Export requisitions.
                      </p>
                    ) : null}
                    {isOpen ? (
                      <div className="ml-8">
                        <RequisitionLinesTable lines={lines} />
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ) : null}
    </Modal>
  );
}
