/**
 * Part-time Teachers → Export requisitions: a semester's requisitions, drafted from Groups &
 * CRNs, ticked per teacher, saved to their profiles and downloaded as one zip of the approved
 * SUAD forms (user, 16 Dec 2026). See `requisitionDrafts.ts` for how each is drafted.
 *
 * Nothing is written until Save: the list is what would be saved. A requisition already filed
 * in the semester is shown as it stands; where the planning now differs, the row asks what to
 * do — an Extra hours requisition, a rewrite of the filed one, or leave it — and does nothing
 * until it is answered.
 */

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, Download, FileStack, Link2, Search } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type MouseEvent } from "react";

import { ClockHours } from "@/components/ClockHours";
import { Modal } from "@/components/Modal";
import { RequisitionApproval } from "@/components/RequisitionApproval";
import { useCanApproveRequisitions } from "@/components/useCanApproveRequisitions";
import { approvalLink, approvalState } from "@/services/requisitionApproval";
import { SelectMenu } from "@/components/SelectMenu";
import { useCoursePrograms } from "@/components/useCoursePrograms";
import { useRemembered } from "@/components/useRemembered";
import { clockHours } from "@/services/clockHours";
import { loadSections, staffStatusOf } from "@/services/cohortLoads";
import { buildCards } from "@/services/courseCards";
import { programmeName } from "@/services/coursePrograms";
import { fetchActiveCourses, fetchActiveTeachers, fetchTermLinks } from "@/services/portalLists";
import { SCHEMA_TERM } from "@/services/remembered";
import { academicYearOfTerm, semesterDaysOf } from "@/services/requisitionCheck";
import {
  draftSemester,
  levelOfYear,
  programOfSection,
  semesterLabel,
  type DraftDiffers,
  type DraftRow,
  type DraftSection,
} from "@/services/requisitionDrafts";
import type { CourseRow } from "@/services/requisitions";
import { fetchPlans } from "@/services/semesterPlans";
import { ALL_COHORTS, fetchCohorts, fetchCourseCards } from "@/services/studentDatabase";
import {
  downloadRequisitionsById,
  listEveryRequisition,
  listTeachers,
  saveRequisitions,
  type NewRequisition,
  type RewrittenRequisition,
} from "@/services/teachers";
import { fetchTimetableTerms } from "@/services/timetables";

type Choice = "extra" | "update" | "leave";

const PILL = "inline-flex items-center whitespace-nowrap rounded-md border px-2 py-0.5 text-xs font-semibold";
const NEW_PILL = `${PILL} border-[#b9d0e5] bg-[#f2f7fb] text-[#1f4e79]`;
const FILED_PILL = `${PILL} border-[#d0d5dd] bg-[#f8fafc] text-[#475467]`;
const CHOICE_ON = "bg-[#1f4e79] text-white";
const CHOICE_OFF = "bg-white text-[#344054] hover:bg-[#f2f7fb]";

/** A row a person can tick, and what it stands for once ticked. */
function tickable(row: DraftRow, choice: Choice | undefined): boolean {
  if (row.kind !== "differs") return true;
  return (choice === "extra" && Boolean(row.extra)) || (choice === "update" && Boolean(row.update));
}

/** "21h more than filed", "9h less", "21h more and 9h less". */
function differenceWords(row: DraftDiffers): string {
  const parts = [row.more > 0 ? `${clockHours(row.more)} more` : "", row.fewer > 0 ? `${clockHours(row.fewer)} less` : ""].filter(Boolean);
  return `The planning gives ${parts.join(" and ")} than filed`;
}

/**
 * What the planning cannot say yet, each with where it is set: a shared group's level
 * (Group schema) and the programme of a course of neither programme (Settings → Programmes).
 * Nothing when everything is known.
 */
function Gaps({ sections, program }: { sections: DraftSection[]; program: string }) {
  const levelless = [...new Set(sections.filter((section) => !section.level).map((section) => section.group || section.title))];
  const programless = program ? [] : [...new Set(sections.filter((section) => !section.program).map((section) => section.courseCode))];
  if (!levelless.length && !programless.length) return null;
  const list = (names: string[]) => names.join(", ");
  return (
    <ul className="ml-12 grid gap-0.5 rounded-md border border-[#f1d9a6] bg-[#fdf6e7] px-2.5 py-1.5 text-xs text-[#7a5a1d]">
      {levelless.length ? (
        <li>
          No level for {list(levelless)}: set it in{" "}
          <a href="#/database/group-schema" className="font-semibold underline">
            Group schema
          </a>
          , All cohorts.
        </li>
      ) : null}
      {programless.length ? (
        <li>
          No programme for {list(programless)}: choose one in{" "}
          <a href="#/settings/programmes" className="font-semibold underline">
            Settings → Programmes
          </a>
          , Each course.
        </li>
      ) : null}
    </ul>
  );
}

const CELL = "border-b border-[#eef1f5] px-2 py-1 align-top";

/** A requisition's course lines, as the form lists them. */
function LinesTable({ lines, muted = false }: { lines: CourseRow[]; muted?: boolean }) {
  if (!lines.length) return <p className="text-xs text-[#667085]">No course lines.</p>;
  return (
    <div className="overflow-x-auto rounded-md border border-[#e4e8ef] bg-white">
      <table className={`w-full border-separate border-spacing-0 text-xs ${muted ? "text-[#667085]" : "text-[#344054]"}`}>
        <thead>
          <tr className="bg-[#f8fafc] text-left text-[11px] font-semibold text-[#475467]">
            <th className={CELL}>CRN</th>
            <th className={CELL}>Code</th>
            <th className={CELL}>Level</th>
            <th className={CELL}>Section</th>
            <th className={`${CELL} text-right`}>Hours</th>
            <th className={CELL}>Type</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((line) => (
            <tr key={line.id}>
              <td className={`${CELL} tabular-nums`}>{line.crn}</td>
              <td className={`${CELL} whitespace-nowrap`}>{line.courseCode || [line.subjectCode, line.courseNumber].filter(Boolean).join("-")}</td>
              <td className={`${CELL} whitespace-nowrap`}>
                {line.level || <span className="font-semibold text-[#8a6116]">Not set</span>}
              </td>
              <td className={CELL}>{line.title}</td>
              <td className={`${CELL} text-right`}>
                <ClockHours hours={Number(String(line.hours).replace(",", ".")) || 0} />
              </td>
              <td className={CELL}>{line.classType}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function SemesterRequisitions({
  className,
  onChanged,
  linkedSemester = "",
  onLinkClosed,
}: {
  className: string;
  onChanged?: () => void;
  /** A semester a link asked for, opened on its requisitions waiting for approval. */
  linkedSemester?: string;
  onLinkClosed?: () => void;
}) {
  const [open, setOpen] = useState(Boolean(linkedSemester));
  useEffect(() => {
    if (linkedSemester) setOpen(true);
  }, [linkedSemester]);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={className}>
        <FileStack size={16} /> Export requisitions
      </button>
      {open ? (
        <SemesterRequisitionsDialog
          key={linkedSemester || "button"}
          initialSemester={linkedSemester}
          initialView={linkedSemester ? "waiting" : "all"}
          onClose={() => {
            setOpen(false);
            // The link has been followed: the address goes back to the page itself.
            if (linkedSemester) onLinkClosed?.();
          }}
          onChanged={onChanged}
        />
      ) : null}
    </>
  );
}

type View = "all" | "waiting";

/** A filed requisition the Head of Department has not approved, or approved before a change. */
function awaitsApproval(row: DraftRow): boolean {
  return row.kind === "filed" && approvalState(row.requisition) !== "approved";
}

function SemesterRequisitionsDialog({
  onClose,
  onChanged,
  initialSemester = "",
  initialView = "all",
}: {
  onClose: () => void;
  onChanged?: () => void;
  initialSemester?: string;
  initialView?: View;
}) {
  const client = useQueryClient();
  const catalogues = useQuery({ queryKey: ["course-cards"], queryFn: fetchCourseCards });
  const terms = useQuery({ queryKey: ["timetable-terms"], queryFn: fetchTimetableTerms, retry: false });
  const courses = useQuery({ queryKey: ["active-courses"], queryFn: () => fetchActiveCourses() });
  const actives = useQuery({ queryKey: ["active-teachers"], queryFn: () => fetchActiveTeachers() });
  const links = useQuery({ queryKey: ["term-links"], queryFn: fetchTermLinks, retry: false });
  const plans = useQuery({ queryKey: ["plans"], queryFn: fetchPlans });
  const cohorts = useQuery({ queryKey: ["cohorts"], queryFn: fetchCohorts });
  const teachers = useQuery({ queryKey: ["teachers"], queryFn: () => listTeachers(true) });
  const every = useQuery({ queryKey: ["every-requisition"], queryFn: listEveryRequisition });
  const programs = useCoursePrograms();
  const [headerTerm] = useRemembered(SCHEMA_TERM);

  // The semesters a requisition can be drafted for: those made on the Semesters page.
  const semesters = useMemo(() => [...(plans.data ?? [])].sort((left, right) => left.termCode.localeCompare(right.termCode)), [plans.data]);
  const fromHeader = useMemo(() => {
    const linked = links.data?.[headerTerm];
    return semesters.find((plan) => plan.semesterId === headerTerm || (linked && plan.termCode === linked))?.semesterId ?? "";
  }, [semesters, links.data, headerTerm]);
  // The Head of Department is who the link is for; they are not offered it.
  const canApprove = useCanApproveRequisitions();
  const [chosen, setChosen] = useState(initialSemester);
  const [view, setView] = useState<View>(initialView);
  // "copied" once the link is on the clipboard; "shown" where the browser refused it, so it can be copied by hand.
  const [shared, setShared] = useState<"" | "copied" | "shown">("");
  const semesterId = chosen || fromHeader || semesters[semesters.length - 1]?.semesterId || "";
  const plan = semesters.find((entry) => entry.semesterId === semesterId) ?? null;

  const termName = (id: string) => (terms.data ?? []).find((term) => term.id === id)?.name ?? "";
  const cards = useMemo(
    () => buildCards(catalogues.data ?? [], termName, courses.data ?? []),
    [catalogues.data, terms.data, courses.data], // eslint-disable-line react-hooks/exhaustive-deps
  );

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

  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  const [opened, setOpened] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState("");
  const [said, setSaid] = useState("");
  const anchor = useRef<string | null>(null);
  const seen = useRef<Set<string>>(new Set());

  // Another semester starts afresh.
  useEffect(() => {
    setShared("");
    setTicked(new Set());
    setChoices({});
    setOpened(new Set());
    setSaid("");
    seen.current = new Set();
    anchor.current = null;
  }, [semesterId]);
  // A new requisition starts ticked the first time it is drafted; a filed one never does.
  useEffect(() => {
    if (!drafts) return;
    const fresh = drafts.teachers.flatMap((teacher) => teacher.rows).filter((row) => !seen.current.has(row.key));
    if (!fresh.length) return;
    for (const row of fresh) seen.current.add(row.key);
    const starting = fresh.filter((row) => row.kind === "new").map((row) => row.key);
    if (starting.length) setTicked((held) => new Set([...held, ...starting]));
  }, [drafts]);

  const needle = search.trim().toLowerCase();
  const waitingCount = (drafts?.teachers ?? []).flatMap((teacher) => teacher.rows).filter(awaitsApproval).length;
  const shown = useMemo(
    () =>
      (drafts?.teachers ?? [])
        .filter((teacher) => !needle || teacher.name.toLowerCase().includes(needle))
        // Waiting for approval: each teacher's filed requisitions the HoD has still to approve.
        .map((teacher) => (view === "waiting" ? { ...teacher, rows: teacher.rows.filter(awaitsApproval) } : teacher))
        .filter((teacher) => teacher.rows.length),
    [drafts, needle, view],
  );
  const order = shown.flatMap((teacher) => teacher.rows).filter((row) => tickable(row, choices[row.key])).map((row) => row.key);
  // What is on screen: a save or a download only ever acts on rows the person can see.
  const allRows = shown.flatMap((teacher) => teacher.rows.map((row) => ({ teacher, row })));
  const live = allRows.filter(({ row }) => ticked.has(row.key) && tickable(row, choices[row.key]));
  const waiting = allRows.filter(({ row }) => row.kind === "differs" && !choices[row.key]).length;

  const toggle = (key: string, event: MouseEvent<HTMLInputElement>) => {
    const on = !ticked.has(key);
    const from = anchor.current ? order.indexOf(anchor.current) : -1;
    const to = order.indexOf(key);
    const range = event.shiftKey && from >= 0 && to >= 0 ? order.slice(Math.min(from, to), Math.max(from, to) + 1) : [key];
    setTicked((held) => {
      const next = new Set(held);
      for (const each of range) {
        if (on) next.add(each);
        else next.delete(each);
      }
      return next;
    });
    anchor.current = key;
  };
  const everyTicked = order.length > 0 && order.every((key) => ticked.has(key));
  const choose = (key: string, choice: Choice) => {
    setChoices((held) => ({ ...held, [key]: choice }));
    setTicked((held) => {
      const next = new Set(held);
      if (choice === "leave") next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const run = useMutation({
    mutationFn: async (download: boolean) => {
      const creates: NewRequisition[] = [];
      const updates: RewrittenRequisition[] = [];
      const filedIds: string[] = [];
      for (const { teacher, row } of live) {
        if (row.kind === "new") creates.push({ teacherId: teacher.teacherId, label: row.label, academicYear: row.academicYear, content: row.content });
        else if (row.kind === "filed") filedIds.push(row.requisition.id);
        else if (choices[row.key] === "extra" && row.extra) creates.push({ teacherId: teacher.teacherId, ...row.extra });
        else if (choices[row.key] === "update" && row.update)
          updates.push({ id: row.update.requisition.id, expectedRevision: row.update.requisition.revision, content: row.update.content });
      }
      const saved = creates.length || updates.length ? await saveRequisitions({ creates, updates }) : [];
      if (download) {
        const ids = [...new Set([...saved.map((entry) => entry.id), ...filedIds])];
        if (ids.length) await downloadRequisitionsById(ids, `Requisitions ${plan?.name ?? ""}`.trim());
        return { saved: saved.length, downloaded: ids.length };
      }
      return { saved: saved.length, downloaded: 0 };
    },
    onSuccess: ({ saved, downloaded }) => {
      setSaid(
        [
          saved ? `Saved ${saved} requisition${saved === 1 ? "" : "s"} to the teachers' profiles.` : "",
          downloaded ? `Downloaded ${downloaded} form${downloaded === 1 ? "" : "s"}.` : "",
        ]
          .filter(Boolean)
          .join(" ") || "Nothing ticked to save.",
      );
      setTicked(new Set());
      setChoices({});
      void client.invalidateQueries({ queryKey: ["every-requisition"] });
      void client.invalidateQueries({ queryKey: ["teacher-summary"] });
      void client.invalidateQueries({ queryKey: ["teacher-requisitions"] });
      void client.invalidateQueries({ queryKey: ["teacher-requisition"] });
      onChanged?.();
    },
  });
  const savable = live.filter(({ row }) => row.kind !== "filed").length;

  const loading = [catalogues, terms, courses, actives, links, plans, cohorts, teachers, every].some((query) => query.isLoading);
  const failed = [catalogues, actives, plans, teachers, every].find((query) => query.error)?.error as Error | undefined;

  return (
    <Modal
      open
      size="wide"
      title="Requisitions for a semester"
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
              options={semesters.map((entry) => ({ value: entry.semesterId, label: entry.name || entry.termCode }))}
            />
          </div>
          {plan?.requisitionFrom && plan.requisitionTo ? (
            <p className="pb-2 text-sm text-[#475467]">
              Requisition period {formatDay(plan.requisitionFrom)} to {formatDay(plan.requisitionTo)}, from Semester settings
            </p>
          ) : null}
          <div className="ml-auto flex flex-wrap items-center gap-2 pb-1">
            <div role="tablist" aria-label="Which requisitions" className="inline-flex overflow-hidden rounded-md border border-[#b7bec8] text-sm font-semibold">
              {(
                [
                  ["all", "Everything"],
                  ["waiting", `Waiting for approval (${waitingCount})`],
                ] as const
              ).map(([value, label], index) => (
                <button
                  key={value}
                  type="button"
                  role="tab"
                  aria-selected={view === value}
                  onClick={() => setView(value)}
                  className={`px-3 py-1.5 ${index ? "border-l border-[#b7bec8]" : ""} ${view === value ? CHOICE_ON : CHOICE_OFF}`}
                >
                  {label}
                </button>
              ))}
            </div>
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
                title="A link that opens this semester's requisitions waiting for approval"
                className="inline-flex items-center gap-1.5 rounded-md border border-[#b7bec8] bg-white px-3 py-1.5 text-sm font-semibold text-[#1f4e79] hover:bg-[#f2f7fb]"
              >
                <Link2 size={15} aria-hidden="true" /> {shared === "copied" ? "Link copied" : "Copy link for the HoD"}
              </button>
            ) : null}
          </div>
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
          {run.error ? (
            <span role="alert" className="mr-auto text-sm text-[#8f1f25]">
              {(run.error as Error).message}
            </span>
          ) : said ? (
            <span className="mr-auto text-sm text-[#2f6b3d]">{said}</span>
          ) : waiting ? (
            <span className="mr-auto text-sm text-[#8a6116]">
              {waiting} teacher{waiting === 1 ? "" : "s"} still need{waiting === 1 ? "s" : ""} your choice
            </span>
          ) : null}
          <button
            type="button"
            disabled={run.isPending || !savable}
            onClick={() => {
              setSaid("");
              run.mutate(false);
            }}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#b7bec8] bg-white px-3 py-2 text-sm font-semibold text-[#1f4e79] disabled:opacity-50"
          >
            Save to profiles{savable ? ` (${savable})` : ""}
          </button>
          <button
            type="button"
            disabled={run.isPending || !live.length}
            onClick={() => {
              setSaid("");
              run.mutate(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-md bg-[#1f4e79] px-3 py-2 text-sm font-semibold text-white disabled:opacity-50"
          >
            <Download size={15} aria-hidden="true" />
            {run.isPending ? "Preparing…" : `Save and download${live.length ? ` ${live.length}` : ""}`}
          </button>
        </div>
      }
    >
      {loading ? <p className="py-6 text-sm text-[#667085]">Reading the semester's sections and requisitions…</p> : null}
      {failed ? (
        <p role="alert" className="rounded-md border border-[#efc9cb] bg-[#fff5f5] px-3 py-2 text-sm text-[#8f1f25]">
          {failed.message}
        </p>
      ) : null}
      {!loading && !failed && !plan ? <p className="py-6 text-sm text-[#667085]">No semester has been made yet. Make one on the Semesters page.</p> : null}
      {!loading && !failed && drafts && plan ? (
        <div className="grid gap-3">
          {!drafts.periodSet ? (
            <p className="rounded-md border border-[#f1d9a6] bg-[#fdf6e7] px-3 py-2 text-sm text-[#7a5a1d]">
              {plan.name} has no requisition period yet, so nothing new is drafted
              {drafts.waitingForPeriod ? ` for its ${drafts.waitingForPeriod} teacher${drafts.waitingForPeriod === 1 ? "" : "s"}` : ""}. Set it in{" "}
              <a href="#/database/semesters" className="font-semibold underline">
                Semester settings
              </a>
              .
            </p>
          ) : null}
          <div className="flex flex-wrap items-center gap-3 border-b border-[#e4e8ef] pb-2">
            <label className="inline-flex items-center gap-2 text-sm text-[#344054]">
              <input
                type="checkbox"
                checked={everyTicked}
                disabled={!order.length}
                onChange={() => setTicked((held) => {
                  const next = new Set(held);
                  for (const key of order) {
                    if (everyTicked) next.delete(key);
                    else next.add(key);
                  }
                  return next;
                })}
              />
              Tick all
            </label>
            <span className="text-sm text-[#667085]">
              {live.length} of {allRows.filter(({ row }) => tickable(row, choices[row.key])).length} ticked
            </span>
            <label className="relative ml-auto block w-60">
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
          </div>

          {!shown.length ? (
            <p className="py-4 text-sm text-[#667085]">
              {needle
                ? "No teacher by that name."
                : view === "waiting"
                  ? "Nothing is waiting for approval in this semester."
                  : "Groups & CRNs chooses no linked part-time teacher in this semester, and none has a requisition in it."}
            </p>
          ) : (
            <ul className="grid">
              {shown.map((teacher) => (
                <li key={teacher.teacherId} className="border-b border-[#eef1f5] py-2.5 last:border-b-0">
                  <p className="text-sm font-semibold text-[#171717]">{teacher.name}</p>
                  <ul className="mt-1 grid gap-1">
                    {teacher.rows.map((row) => (
                      <DraftLine
                        key={row.key}
                        row={row}
                        choice={choices[row.key]}
                        ticked={ticked.has(row.key) && tickable(row, choices[row.key])}
                        opened={opened.has(row.key)}
                        onTick={(event) => toggle(row.key, event)}
                        onChoose={(choice) => choose(row.key, choice)}
                        onOpen={() =>
                          setOpened((held) => {
                            const next = new Set(held);
                            if (next.has(row.key)) next.delete(row.key);
                            else next.add(row.key);
                            return next;
                          })
                        }
                      />
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          )}

          {drafts.undrafted.length ? (
            <section className="rounded-md border border-[#e4e8ef] bg-[#f8fafc] px-3 py-2">
              <h3 className="text-sm font-semibold text-[#344054]">Can't be drafted ({drafts.undrafted.length})</h3>
              <ul className="mt-1 grid gap-0.5 text-sm text-[#475467]">
                {drafts.undrafted.map((entry) => (
                  <li key={entry.key}>
                    <span className="font-medium text-[#171717]">{entry.name}</span>, chosen on {entry.sections} section{entry.sections === 1 ? "" : "s"} (
                    <ClockHours hours={entry.hours} />
                    ),{" "}
                    {entry.reason === "not-linked" ? (
                      <>
                        isn't linked to anyone in Part-time Teachers.{" "}
                        <a href="#/database/active-teachers" className="font-semibold text-[#1f4e79] underline">
                          Link them on Active teachers
                        </a>
                      </>
                    ) : (
                      "is archived in Part-time Teachers."
                    )}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      ) : null}
    </Modal>
  );
}

function formatDay(iso: string): string {
  const day = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(day.getTime()) ? iso : day.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

function DraftLine({
  row,
  choice,
  ticked,
  opened,
  onTick,
  onChoose,
  onOpen,
}: {
  row: DraftRow;
  choice: Choice | undefined;
  ticked: boolean;
  opened: boolean;
  onTick: (event: MouseEvent<HTMLInputElement>) => void;
  onChoose: (choice: Choice) => void;
  onOpen: () => void;
}) {
  const canTick = tickable(row, choice);
  const Chevron = opened ? ChevronDown : ChevronRight;
  const opener = (
    <button type="button" onClick={onOpen} aria-expanded={opened} aria-label={opened ? "Hide the course lines" : "Show the course lines"} className="rounded p-0.5 text-[#667085] hover:bg-[#eef2f7]">
      <Chevron size={15} aria-hidden="true" />
    </button>
  );
  const box = (label: string) => (
    <input
      type="checkbox"
      aria-label={label}
      checked={ticked}
      disabled={!canTick}
      onClick={onTick}
      onChange={() => undefined}
      className="shrink-0"
    />
  );

  if (row.kind === "new") {
    return (
      <li className="grid gap-1 pl-1">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          {box(`Tick ${row.label}`)}
          {opener}
          <span className="text-sm font-medium text-[#171717]">{row.label}</span>
          <span className={NEW_PILL}>New</span>
          {row.content.program ? <span className="text-xs text-[#475467]">{row.content.program}</span> : null}
          <span className="ml-auto flex items-center gap-2 text-sm">
            <ClockHours hours={row.hours} className="font-semibold text-[#1f4e79]" />
            <span className="text-xs text-[#667085]">
              {row.sections.length} section{row.sections.length === 1 ? "" : "s"}
            </span>
          </span>
        </div>
        <Gaps sections={row.sections} program={row.content.program} />
        {opened ? (
          <div className="ml-12">
            <LinesTable lines={row.content.courses} />
          </div>
        ) : null}
      </li>
    );
  }

  if (row.kind === "filed") {
    const lines = row.requisition.content.courses;
    return (
      <li className="grid gap-1 pl-1">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          {box(`Tick ${row.requisition.label}`)}
          {opener}
          <span className="text-sm font-medium text-[#171717]">{row.requisition.label}</span>
          <span className={FILED_PILL}>Filed</span>
          <RequisitionApproval requisition={row.requisition} />
          <span className="ml-auto flex items-center gap-2 text-sm">
            <ClockHours hours={row.hours} className="font-semibold text-[#1f4e79]" />
            <span className="text-xs text-[#667085]">
              {lines.length} line{lines.length === 1 ? "" : "s"}
            </span>
          </span>
        </div>
        {opened ? (
          <div className="ml-12">
            <LinesTable lines={lines} />
          </div>
        ) : null}
      </li>
    );
  }

  const options: { value: Choice; label: string }[] = [
    ...(row.extra ? [{ value: "extra" as const, label: "Extra hours" }] : []),
    ...(row.update ? [{ value: "update" as const, label: "Update filed" }] : []),
    { value: "leave", label: "Leave" },
  ];
  const chosenHours = choice === "extra" ? row.extra?.hours : choice === "update" ? row.update?.hours : undefined;
  return (
    <li className={`grid gap-1 rounded-md pl-1 ${choice ? "" : "bg-[#fdf9ee] py-1"}`}>
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
        {box("Tick this change")}
        {opener}
        <span className="text-sm text-[#7a5a1d]">{differenceWords(row)}</span>
        <span role="radiogroup" aria-label="What to do" className="inline-flex overflow-hidden rounded-md border border-[#b7bec8] text-xs font-semibold">
          {options.map((option, index) => (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={choice === option.value}
              onClick={() => onChoose(option.value)}
              className={`px-2.5 py-1 ${index ? "border-l border-[#b7bec8]" : ""} ${choice === option.value ? CHOICE_ON : CHOICE_OFF}`}
            >
              {option.label}
            </button>
          ))}
        </span>
        {!choice ? <span className="text-xs font-semibold text-[#8a6116]">Choose what to do</span> : null}
        {chosenHours !== undefined ? (
          <span className="ml-auto text-sm">
            <ClockHours hours={chosenHours} className="font-semibold text-[#1f4e79]" />
          </span>
        ) : null}
      </div>
      {opened ? (
        <div className="ml-12 grid gap-2">
          {choice === "update" && row.update ? (
            <>
              <div>
                <p className="text-xs font-semibold text-[#667085]">Filed now</p>
                <LinesTable lines={row.update.requisition.content.courses} muted />
              </div>
              <div>
                <p className="text-xs font-semibold text-[#667085]">After the update</p>
                <LinesTable lines={row.update.content.courses} />
              </div>
              {row.update.requisition.approvedAt ? <p className="text-xs text-[#8a6116]">Updating it takes its HoD approval away.</p> : null}
            </>
          ) : choice === "extra" && row.extra ? (
            <div>
              <p className="text-xs font-semibold text-[#667085]">{row.extra.label}</p>
              <LinesTable lines={row.extra.content.courses} />
              <Gaps sections={row.extra.sections} program={row.extra.content.program} />
            </div>
          ) : (
            <p className="text-xs text-[#667085]">
              {row.extra ? "Extra hours makes a new requisition for what no filed one covers. " : ""}
              {row.update ? "Update filed rewrites the filed requisition's course lines from Groups & CRNs. " : ""}
              {!row.update ? "With more than one requisition filed, none is rewritten. " : ""}
              Leave changes nothing.
            </p>
          )}
        </div>
      ) : null}
    </li>
  );
}
