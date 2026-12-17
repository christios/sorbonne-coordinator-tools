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

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, Download, FileStack, Search, TriangleAlert } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";

import { ClockHours } from "@/components/ClockHours";
import { Modal } from "@/components/Modal";
import { ApprovalTag } from "@/components/RequisitionApproval";
import { CardFigure, CardNote, KindPill, TeacherCard } from "@/components/RequisitionCard";
import { RequisitionLinesDiff } from "@/components/RequisitionLinesDiff";
import { RequisitionLinesTable } from "@/components/RequisitionLinesTable";
import { SelectMenu } from "@/components/SelectMenu";
import { useDraftSources, useSemesterDrafts } from "@/components/useRequisitionDrafts";
import { useRemembered } from "@/components/useRemembered";
import { SCHEMA_TERM } from "@/services/remembered";
import {
  changeWords,
  differenceWords,
  lineChanges,
  ownName,
  semesterLabel,
  type DraftDiffers,
  type DraftRow,
  type DraftSection,
} from "@/services/requisitionDrafts";
import {
  downloadRequisitionsById,
  saveRequisitions,
  type NewRequisition,
  type RewrittenRequisition,
} from "@/services/teachers";

type Choice = "extra" | "update" | "leave";

const CHOICE_ON = "bg-[#1f4e79] text-white";
const CHOICE_OFF = "bg-white text-[#344054] hover:bg-[#f2f7fb]";

/** A row a person can tick, and what it stands for once ticked. */
function tickable(row: DraftRow, choice: Choice | undefined): boolean {
  if (row.kind !== "differs") return true;
  return (choice === "extra" && Boolean(row.extra)) || (choice === "update" && Boolean(row.update));
}


/**
 * What Update filed does to the filed requisition, said first and then shown line by line in
 * colour (user, 16 Dec 2026: "it should be clearer what is being updated"). Only its course lines
 * change; everything else on it stays as filed.
 */
function UpdateChanges({ update }: { update: NonNullable<DraftDiffers["update"]> }) {
  const changes = lineChanges(update.requisition.content.courses, update.content.courses);
  const said = changeWords(changes);
  return (
    <div className="grid gap-1.5">
      <p className="text-xs text-[#344054]">
        <span className="font-semibold">Update filed rewrites &ldquo;{update.requisition.label}&rdquo;: </span>
        {said.length ? `${said.join("; ")}.` : "its course lines stay as they are."} Its contract dates, programme and other details stay
        as filed.
      </p>
      <RequisitionLinesDiff changes={changes} />
      {update.requisition.approvedAt ? <p className="text-xs font-semibold text-[#8a6116]">Updating it takes its HoD approval away.</p> : null}
    </div>
  );
}

/**
 * What the planning cannot say yet, each with where it is set: a shared group's level
 * (Group schema) and the programme of a course of neither programme (Settings → Programmes).
 * Nothing when everything is known.
 */
function Gaps({ sections, program, inset = false }: { sections: DraftSection[]; program: string; inset?: boolean }) {
  const levelless = [...new Set(sections.filter((section) => !section.level).map((section) => section.group || section.title))];
  const programless = program ? [] : [...new Set(sections.filter((section) => !section.program).map((section) => section.courseCode))];
  if (!levelless.length && !programless.length) return null;
  const list = (names: string[]) => names.join(", ");
  return (
    <div className={inset ? "px-5 pb-2.5" : ""}>
      <CardNote tone="attention">
        <ul className="grid gap-0.5">
          {levelless.length ? (
            <li>
              <span className="font-semibold">No level for {list(levelless)}:</span> set it in{" "}
              <a href="#/database/group-schema" className="font-semibold underline">
                Group schema
              </a>
              , All cohorts.
            </li>
          ) : null}
          {programless.length ? (
            <li>
              <span className="font-semibold">No programme for {list(programless)}:</span> choose one in{" "}
              <a href="#/settings/programmes" className="font-semibold underline">
                Settings → Programmes
              </a>
              , Each course.
            </li>
          ) : null}
        </ul>
      </CardNote>
    </div>
  );
}

/** The programmes a teacher's requisitions are for, each once: said under the name. */
function programmesOf(rows: DraftRow[]): string {
  const said = rows.map((row) => (row.kind === "new" ? row.content.program : row.kind === "filed" ? row.requisition.content.program : "")).filter(Boolean);
  return [...new Set(said)].join(" · ");
}

export function SemesterRequisitions({ className, onChanged }: { className: string; onChanged?: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={className}>
        <FileStack size={16} /> Export requisitions
      </button>
      {open ? <SemesterRequisitionsDialog onClose={() => setOpen(false)} onChanged={onChanged} /> : null}
    </>
  );
}

function SemesterRequisitionsDialog({ onClose, onChanged }: { onClose: () => void; onChanged?: () => void }) {
  const client = useQueryClient();
  // Read afresh every time the window opens (16 Dec 2026): nothing is drafted until that read is in.
  const sources = useDraftSources({ fresh: true });
  const { links, semesters } = sources;
  const [headerTerm] = useRemembered(SCHEMA_TERM);
  const fromHeader = useMemo(() => {
    const linked = links.data?.[headerTerm];
    return semesters.find((plan) => plan.semesterId === headerTerm || (linked && plan.termCode === linked))?.semesterId ?? "";
  }, [semesters, links.data, headerTerm]);
  const [chosen, setChosen] = useState("");
  const semesterId = chosen || fromHeader || semesters[semesters.length - 1]?.semesterId || "";
  const { plan, drafts } = useSemesterDrafts(sources, semesterId);
  const semesterName = plan ? semesterLabel(plan.name) : "";

  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  const [opened, setOpened] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState("");
  const [said, setSaid] = useState("");
  const anchor = useRef<string | null>(null);
  const seen = useRef<Set<string>>(new Set());

  // Another semester starts afresh.
  useEffect(() => {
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
  const shown = useMemo(
    () => (drafts?.teachers ?? []).filter((teacher) => !needle || teacher.name.toLowerCase().includes(needle)),
    [drafts, needle],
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
    // What the choice does is shown as it is made: the extra requisition, or the update line by line.
    if (choice !== "leave") setOpened((held) => new Set(held).add(key));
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

  const { loading, failed } = sources;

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
            disabled={loading || run.isPending || !savable}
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
            disabled={loading || run.isPending || !live.length}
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
              {needle ? "No teacher by that name." : "Groups & CRNs chooses no linked part-time teacher in this semester, and none has a requisition in it."}
            </p>
          ) : (
            <ul className="grid gap-3">
              {shown.map((teacher) => {
                // Amber while a difference waits for a choice.
                const waitingHere = teacher.rows.some((row) => row.kind === "differs" && !choices[row.key]);
                return (
                  <TeacherCard key={teacher.teacherId} name={teacher.name} caption={programmesOf(teacher.rows)} tone={waitingHere ? "attention" : "plain"}>
                    {teacher.rows.map((row) => (
                      <DraftLine
                        key={row.key}
                        row={row}
                        semester={semesterName}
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
                  </TeacherCard>
                );
              })}
            </ul>
          )}

          {drafts.undrafted.length ? (
            <section className="rounded-lg border border-dashed border-[#cbd5e1] bg-[#f8fafc] px-4 py-3">
              <h3 className="text-sm font-semibold text-[#344054]">Can't be drafted ({drafts.undrafted.length})</h3>
              <ul className="mt-1.5 grid gap-1 text-sm leading-5 text-[#475467]">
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
  semester,
  choice,
  ticked,
  opened,
  onTick,
  onChoose,
  onOpen,
}: {
  row: DraftRow;
  /** The semester's own name, "Semester 2": a requisition called so needn't say it again. */
  semester: string;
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
      <Chevron size={16} aria-hidden="true" />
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
      className="size-4 shrink-0 accent-[#1f4e79]"
    />
  );
  const details = (content: ReactNode) => <div className="grid gap-2 bg-[#fafbfc] px-5 pb-3 pt-1 sm:pl-[3.25rem]">{content}</div>;

  if (row.kind === "new" || row.kind === "filed") {
    const label = row.kind === "new" ? row.label : row.requisition.label;
    const lines = row.kind === "new" ? row.content.courses : row.requisition.content.courses;
    const unit =
      row.kind === "new" ? `${row.sections.length} section${row.sections.length === 1 ? "" : "s"}` : `${lines.length} line${lines.length === 1 ? "" : "s"}`;
    const own = ownName(label, semester);
    return (
      <div>
        <div className="flex items-center gap-2.5 py-2.5 pl-5 pr-4">
          {box(`Tick ${label}`)}
          {opener}
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
            <KindPill kind={row.kind} />
            {own ? <span className="text-sm font-medium text-[#344054]">{own}</span> : null}
            {/* Read only: approving is done in Approvals. */}
            {row.kind === "filed" ? <ApprovalTag requisition={row.requisition} /> : null}
          </div>
          <CardFigure hours={row.hours} unit={unit} />
        </div>
        {row.kind === "new" ? <Gaps sections={row.sections} program={row.content.program} inset /> : null}
        {opened ? details(<RequisitionLinesTable lines={lines} />) : null}
      </div>
    );
  }

  const options: { value: Choice; label: string }[] = [
    ...(row.extra ? [{ value: "extra" as const, label: "Extra hours" }] : []),
    ...(row.update ? [{ value: "update" as const, label: "Update filed" }] : []),
    { value: "leave", label: "Leave" },
  ];
  const chosenHours = choice === "extra" ? row.extra?.hours : choice === "update" ? row.update?.hours : undefined;
  return (
    <div className={choice ? "" : "bg-[#fdf9ee]"}>
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-2 py-2.5 pl-5 pr-4">
        {box("Tick this change")}
        {opener}
        <TriangleAlert size={15} className="shrink-0 text-[#c27c0e]" aria-hidden="true" />
        <span className="text-sm font-semibold text-[#7a5a1d]">{differenceWords(row)}</span>
        <span role="radiogroup" aria-label="What to do" className="inline-flex overflow-hidden rounded-md border border-[#b7bec8] bg-white text-xs font-semibold shadow-sm">
          {options.map((option, index) => (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={choice === option.value}
              onClick={() => onChoose(option.value)}
              className={`px-3 py-1.5 ${index ? "border-l border-[#b7bec8]" : ""} ${choice === option.value ? CHOICE_ON : CHOICE_OFF}`}
            >
              {option.label}
            </button>
          ))}
        </span>
        {!choice ? <span className="rounded-full bg-[#fbe7b8] px-2 py-0.5 text-xs font-semibold text-[#7a5a1d]">Choose what to do</span> : null}
        {chosenHours !== undefined ? (
          <span className="ml-auto">
            <CardFigure hours={chosenHours} unit={choice === "extra" ? "extra" : "after the update"} />
          </span>
        ) : null}
      </div>
      {opened
        ? details(
            choice === "update" && row.update ? (
              <UpdateChanges update={row.update} />
            ) : choice === "extra" && row.extra ? (
              <div className="grid gap-1.5">
                <p className="text-xs font-semibold text-[#344054]">A new requisition, &ldquo;{row.extra.label}&rdquo;, for what no filed one covers:</p>
                <RequisitionLinesTable lines={row.extra.content.courses} />
                <Gaps sections={row.extra.sections} program={row.extra.content.program} />
              </div>
            ) : (
              <p className="text-xs leading-5 text-[#475467]">
                {row.extra ? (
                  <>
                    <span className="font-semibold">Extra hours</span> makes a new requisition for what no filed one covers.{" "}
                  </>
                ) : null}
                {row.update ? (
                  <>
                    <span className="font-semibold">Update filed</span> rewrites the filed requisition&apos;s course lines from Groups &amp; CRNs.{" "}
                  </>
                ) : (
                  "With more than one requisition filed, none is rewritten. "
                )}
                <span className="font-semibold">Leave</span> changes nothing.
              </p>
            ),
          )
        : null}
    </div>
  );
}
