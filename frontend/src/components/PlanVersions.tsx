import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Download, Eye, FileSpreadsheet, History, Save, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";

import { ConfirmDialog } from "@/components/ConfirmDialog";
import { InfoTip, TipButton, TipDo, TipHeading, TipPage, TipPoint, TipUsage } from "@/components/InfoTip";
import { Modal } from "@/components/Modal";
import {
  deletePlanVersion,
  fetchPlanVersions,
  savePlanVersion,
  versionTitle,
  versionWhen,
  versionWords,
  type PlanVersion,
} from "@/services/planVersions";

/** The page's own button, as the Semester Timetable's look. */
const CONTROL =
  "inline-flex items-center gap-1.5 rounded-md border border-[#b7bec8] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#344054] hover:bg-[#f8fafc] disabled:opacity-50";

/** "664 classes on the calendar". */
const placedWords = (placed: number | null) =>
  placed === null ? "" : `${placed.toLocaleString("en-GB")} class${placed === 1 ? "" : "es"} on the calendar`;

/** What a version is and how to use one, in the page's bubble style. */
function VersionsTip() {
  return (
    <InfoTip label="How versions work" title="Versions of the plan">
      <TipDo>
        Press <TipButton icon={Save} look="solid">Save version</TipButton> before you send the plan anywhere, and name it for
        what it was for.
      </TipDo>
      <TipPoint tone="info">
        A version holds the calendar and <TipPage name="Groups & CRNs" /> together, as they were at that moment: the classes, their
        CRNs, teachers and hours.
      </TipPoint>
      <TipPoint tone="info">
        <TipButton icon={Eye}>View</TipButton> shows it on the calendar, read-only. Export from there makes its PDF with the brief;
        the brief&rsquo;s teachers&rsquo; preferences and course plans are today&rsquo;s.
      </TipPoint>
      <TipHeading>Kept automatically, for 30 days</TipHeading>
      <TipPoint>Before the day&rsquo;s first change to the plan or to its Groups &amp; CRNs.</TipPoint>
      <TipPoint>
        Before a big change: a set, group or course deleted, classes taken off the plan, the semester settings saved. One for a
        run of deletions by one person.
      </TipPoint>
      <TipHeading>Saved ones</TipHeading>
      <TipPoint>Kept until whoever saved one, or a platform administrator, deletes it.</TipPoint>
      <TipUsage
        when={<>FYS classes are missing from the calendar this morning.</>}
        todo={<>Open the version kept before their deletion, or the day&rsquo;s first, and view it.</>}
        then={<>You see where each class was, and can place them again.</>}
      />
    </InfoTip>
  );
}

/**
 * The plan's versions: save one under a name, view one on the calendar, delete a named one of
 * your own (an administrator, anybody's). Automatic ones are listed after, and go by themselves.
 */
export function PlanVersionsDialog({
  open,
  termCode,
  semester,
  viewing,
  onView,
  onClose,
}: {
  open: boolean;
  termCode: string;
  /** "Semester 2 2026-27". */
  semester: string;
  /** The version on the calendar now, if any. */
  viewing: string;
  onView: (versionId: string) => void;
  onClose: () => void;
}) {
  const client = useQueryClient();
  const listed = useQuery({
    queryKey: ["plan-versions", termCode],
    queryFn: () => fetchPlanVersions(termCode),
    enabled: open && Boolean(termCode),
    staleTime: 0,
  });
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [deleting, setDeleting] = useState<PlanVersion | null>(null);
  const save = useMutation({
    mutationFn: () => savePlanVersion(termCode, name),
    onSuccess: async () => {
      setName("");
      setError("");
      await client.invalidateQueries({ queryKey: ["plan-versions", termCode] });
    },
    onError: (exc: Error) => setError(exc.message),
  });
  const remove = useMutation({
    mutationFn: (version: PlanVersion) => deletePlanVersion(termCode, version.id),
    onSuccess: async () => {
      setDeleting(null);
      setError("");
      await client.invalidateQueries({ queryKey: ["plan-versions", termCode] });
    },
    onError: (exc: Error) => {
      setDeleting(null);
      setError(exc.message);
    },
  });

  const versions = listed.data ?? [];
  const named = versions.filter((version) => version.kind === "named");
  const automatic = versions.filter((version) => version.kind === "automatic");
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (name.trim()) save.mutate();
  };

  const row = (version: PlanVersion) => {
    const on = version.id === viewing;
    const facts = [
      versionWhen(version.createdAt),
      version.createdBy ? `by ${version.createdBy}` : "",
      placedWords(version.placed),
      version.expiresAt ? `kept until ${versionWhen(version.expiresAt).replace(/ \d\d:\d\d$/, "")}` : "",
    ].filter(Boolean);
    return (
      <li key={version.id} data-version={version.id} className={`flex items-start gap-3 px-3 py-2 ${on ? "bg-[#f1f6fb]" : ""}`}>
        <div className="min-w-0 flex-1">
          <p className="break-words text-sm font-semibold text-[#344054]">{versionTitle(version)}</p>
          <p className="break-words text-xs text-[#667085]">{facts.join(" · ")}</p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            disabled={on}
            onClick={() => onView(version.id)}
            className={CONTROL}
            aria-label={`View ${versionTitle(version)}`}
          >
            <Eye size={13} aria-hidden="true" /> {on ? "On the calendar" : "View"}
          </button>
          {version.canDelete ? (
            <button
              type="button"
              onClick={() => setDeleting(version)}
              className="inline-flex items-center gap-1 rounded p-1 text-xs font-semibold text-[#a6292f] hover:bg-[#fdf3f3]"
              aria-label={`Delete ${versionTitle(version)}`}
              title="Delete this version"
            >
              <Trash2 size={13} aria-hidden="true" />
            </button>
          ) : null}
        </div>
      </li>
    );
  };

  return (
    <>
      <Modal
        open={open}
        title={`Versions of ${semester}`}
        onClose={onClose}
        header={
          <p className="flex items-center gap-1.5 text-sm text-[#475467]">
            <VersionsTip />
            The calendar and Groups &amp; CRNs together, as they were.
          </p>
        }
      >
        <form onSubmit={submit} className="flex flex-wrap items-center gap-2">
          <label className="min-w-0 flex-1">
            <span className="sr-only">Name of the version</span>
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={160}
              placeholder="Sent to the TT team, 18 Dec"
              className="w-full rounded-md border border-[#d3d9e2] bg-white px-2.5 py-1.5 text-sm"
            />
          </label>
          <button
            type="submit"
            disabled={!name.trim() || save.isPending}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#1f4e79] px-3 py-1.5 text-sm font-semibold text-white hover:bg-[#1a4368] disabled:opacity-50"
          >
            <Save size={14} aria-hidden="true" /> {save.isPending ? "Saving…" : "Save version"}
          </button>
        </form>
        {error ? (
          <p role="alert" className="mt-2 rounded-md border border-[#e5b7b9] bg-[#fdf3f3] px-3 py-2 text-sm text-[#a6292f]">
            {error}
          </p>
        ) : null}
        {listed.isLoading ? <p className="mt-4 text-sm text-[#667085]">Reading the versions…</p> : null}
        {listed.isError ? <p className="mt-4 text-sm text-[#a6292f]">{(listed.error as Error).message}</p> : null}
        {listed.data ? (
          <div className="mt-4 grid gap-4">
            <section aria-label="Saved versions">
              <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-[#667085]">Saved</h3>
              {named.length ? (
                <ul className="divide-y divide-[#f2f4f7] rounded-md border border-[#e4e8ef]">{named.map(row)}</ul>
              ) : (
                <p className="text-sm text-[#667085]">None saved yet. Name one above before you send the plan anywhere.</p>
              )}
            </section>
            <section aria-label="Versions kept automatically">
              <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-[#667085]">Kept automatically, for 30 days</h3>
              {automatic.length ? (
                <ul className="divide-y divide-[#f2f4f7] rounded-md border border-[#e4e8ef]">{automatic.map(row)}</ul>
              ) : (
                <p className="text-sm text-[#667085]">None yet: one is kept before the day&rsquo;s first change.</p>
              )}
            </section>
          </div>
        ) : null}
      </Modal>
      <ConfirmDialog
        open={Boolean(deleting)}
        title="Delete this version?"
        description={deleting ? `“${versionTitle(deleting)}”, ${versionWhen(deleting.createdAt)}. It can’t be viewed or exported again.` : ""}
        confirmLabel="Delete"
        busy={remove.isPending}
        onConfirm={() => deleting && remove.mutate(deleting)}
        onClose={() => setDeleting(null)}
      />
    </>
  );
}

/**
 * Over the calendar while a version is on it: which version, that it can't be changed, and the
 * way back. Its workbook is here too, beside the page's Export, which makes the version's PDF.
 */
export function VersionBanner({
  version,
  onBack,
  onWorkbook,
  workbookBusy = false,
}: {
  version: PlanVersion;
  onBack: () => void;
  /** The timetabling workbook of the version's Groups & CRNs. */
  onWorkbook?: () => void;
  workbookBusy?: boolean;
}) {
  return (
    <div
      role="status"
      data-version-banner=""
      className="mb-2 flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 rounded-md border border-[#9fbfdc] bg-[#f1f6fb] px-4 py-2 text-sm text-[#1f4e79]"
    >
      <History size={15} className="shrink-0" aria-hidden="true" />
      <span className="min-w-0 flex-1 break-words">
        Viewing {versionWords(version)}, {versionWhen(version.createdAt)}
        {version.createdBy ? `, by ${version.createdBy}` : ""}. Read-only.{" "}
        <span className="text-[#475467]">
          <Download size={12} className="inline align-[-1px]" aria-hidden="true" /> Export makes this version&rsquo;s PDF.
        </span>
      </span>
      {onWorkbook ? (
        <button type="button" onClick={onWorkbook} disabled={workbookBusy} className={CONTROL}>
          <FileSpreadsheet size={14} aria-hidden="true" /> {workbookBusy ? "Making the workbook…" : "Timetabling workbook"}
        </button>
      ) : null}
      <button type="button" onClick={onBack} className="inline-flex items-center gap-1 font-semibold underline">
        <ArrowLeft size={14} aria-hidden="true" /> Back to the live plan
      </button>
    </div>
  );
}
